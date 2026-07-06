/*
 * Per-user workspace file store: real directories on the server's disk, one
 * folder per user (named by their core.users uuid) holding ALL their files —
 * scripts/ (.emw), signals/ (.raw/.txt), and anything else within the path
 * rules. This replaces the Postgres-blob storage (emwaver.scripts /
 * emwaver.signals); those tables migrate in via files/seed.ts and retire.
 *
 * The root comes from EMWAVER_USER_FILES_DIR (a compose volume in production,
 * ./.data/user-files in dev). Disk state is consistent because the relay is a
 * single-replica, single-process deployment — the in-process quota cache below
 * leans on that.
 *
 * Path rules (workspace-relative POSIX paths):
 *   - each segment matches ^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$ (no leading dot,
 *     which also hides internal markers like the `.ready` seed sentinel)
 *   - depth <= 6 segments, total length <= 512, no "..", no backslashes
 *   - the resolved absolute path must stay inside the user's directory
 *
 * Quotas are totals per user (free vs Plus/Max tier); the per-file cap is the
 * same for both tiers. Over-quota maps to the soft 402 upsell, not an error.
 */
import { mkdir, readdir, rename, rm, stat, writeFile as fsWriteFile, readFile as fsReadFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

export const MAX_FILE_BYTES = 2 * 1024 * 1024; // per file, both tiers
const FREE_QUOTA_BYTES = 20 * 1024 * 1024;
const FREE_QUOTA_FILES = 300;
const PRO_QUOTA_BYTES = 512 * 1024 * 1024;
const PRO_QUOTA_FILES = 10_000;

const MAX_PATH_LEN = 512;
const MAX_PATH_DEPTH = 6;
const SEGMENT_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}$/;

export type FileEntry = {
  /** Workspace-relative POSIX path, e.g. "signals/gate.raw". */
  path: string;
  /** Final path segment. */
  name: string;
  size: number;
  /** ISO mtime. */
  mtime: string;
};

export type QuotaInfo = {
  usedBytes: number;
  maxBytes: number;
  fileCount: number;
  maxFiles: number;
};

export class InvalidPathError extends Error {}
export class QuotaExceededError extends Error {
  constructor() {
    super("workspace storage quota exceeded");
  }
}
export class FileTooLargeError extends Error {
  constructor() {
    super("file too large");
  }
}
export class FileExistsError extends Error {
  constructor() {
    super("a file with that name already exists");
  }
}

function envInt(name: string, fallback: number): number {
  const raw = Number.parseInt((process.env[name] ?? "").trim(), 10);
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}

export function getUserFilesRoot(): string {
  const configured = (process.env.EMWAVER_USER_FILES_DIR ?? "").trim();
  return resolve(configured || join(process.cwd(), ".data/user-files"));
}

export function quotaLimits(entitled: boolean): { maxBytes: number; maxFiles: number } {
  return entitled
    ? { maxBytes: envInt("EMWAVER_PRO_QUOTA_BYTES", PRO_QUOTA_BYTES), maxFiles: PRO_QUOTA_FILES }
    : { maxBytes: envInt("EMWAVER_FREE_QUOTA_BYTES", FREE_QUOTA_BYTES), maxFiles: FREE_QUOTA_FILES };
}

/** The user's workspace directory. uid is a core.users uuid — reject anything
 *  else so a forged uid can never traverse. */
export function userDir(uid: string): string {
  if (!/^[0-9a-fA-F-]{32,40}$/.test(uid)) throw new InvalidPathError("bad user id");
  return join(getUserFilesRoot(), uid.toLowerCase());
}

/** Validate a workspace-relative path and split it into segments. Throws
 *  InvalidPathError on anything outside the rules. */
export function normalizeRelPath(relPath: string): string[] {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.length > MAX_PATH_LEN) {
    throw new InvalidPathError("invalid path");
  }
  if (relPath.includes("\\") || relPath.includes("\0")) throw new InvalidPathError("invalid path");
  const segments = relPath.split("/").filter((s) => s.length > 0);
  if (segments.length === 0 || segments.length > MAX_PATH_DEPTH) throw new InvalidPathError("invalid path");
  for (const segment of segments) {
    if (!SEGMENT_RE.test(segment) || segment === "." || segment === "..") {
      throw new InvalidPathError(`invalid path segment: ${segment}`);
    }
  }
  return segments;
}

/** Resolve a workspace-relative path to an absolute path, confined to the
 *  user's directory. The belt (segment rules) makes escape impossible; the
 *  suspenders (prefix check on the resolved path) make that assumption safe. */
export function safeResolve(uid: string, relPath: string): { abs: string; rel: string } {
  const base = userDir(uid);
  const segments = normalizeRelPath(relPath);
  const abs = resolve(base, ...segments);
  if (abs !== base && !abs.startsWith(base + sep)) throw new InvalidPathError("invalid path");
  return { abs, rel: segments.join("/") };
}

// ---- usage accounting ----
// Walk-and-sum once per uid, then keep the numbers current incrementally on
// every mutation. Honest under the single-replica/single-process deployment;
// a process restart just re-walks on first touch.
const usageCache = new Map<string, { bytes: number; files: number }>();

async function walkUsage(uid: string): Promise<{ bytes: number; files: number }> {
  const cached = usageCache.get(uid);
  if (cached) return cached;
  const usage = { bytes: 0, files: 0 };
  const entries = await listAll(uid);
  for (const entry of entries) {
    usage.bytes += entry.size;
    usage.files += 1;
  }
  usageCache.set(uid, usage);
  return usage;
}

function bumpUsage(uid: string, deltaBytes: number, deltaFiles: number): void {
  const usage = usageCache.get(uid);
  if (!usage) return; // next read re-walks
  usage.bytes = Math.max(0, usage.bytes + deltaBytes);
  usage.files = Math.max(0, usage.files + deltaFiles);
}

export async function getQuota(uid: string, entitled: boolean): Promise<QuotaInfo> {
  const usage = await walkUsage(uid);
  const limits = quotaLimits(entitled);
  return { usedBytes: usage.bytes, fileCount: usage.files, maxBytes: limits.maxBytes, maxFiles: limits.maxFiles };
}

// ---- operations ----

/** Recursively list every file in the user's workspace (dot-entries skipped —
 *  they're internal markers, invisible to the API). Missing dir = empty. */
export async function listAll(uid: string): Promise<FileEntry[]> {
  const base = userDir(uid);
  const out: FileEntry[] = [];
  async function walk(dirAbs: string, dirRel: string): Promise<void> {
    let names: string[];
    try {
      names = await readdir(dirAbs);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const name of names.sort()) {
      if (name.startsWith(".")) continue;
      const abs = join(dirAbs, name);
      const rel = dirRel ? `${dirRel}/${name}` : name;
      const info = await stat(abs);
      if (info.isDirectory()) {
        await walk(abs, rel);
      } else if (info.isFile()) {
        out.push({ path: rel, name, size: info.size, mtime: info.mtime.toISOString() });
      }
    }
  }
  await walk(base, "");
  return out;
}

/** Read one file's bytes, or null when it doesn't exist. */
export async function readFile(uid: string, relPath: string): Promise<{ entry: FileEntry; body: Buffer } | null> {
  const { abs, rel } = safeResolve(uid, relPath);
  try {
    const info = await stat(abs);
    if (!info.isFile()) return null;
    const body = await fsReadFile(abs);
    return {
      entry: { path: rel, name: rel.split("/").pop() ?? rel, size: info.size, mtime: info.mtime.toISOString() },
      body,
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function statSize(abs: string): Promise<number | null> {
  try {
    const info = await stat(abs);
    return info.isFile() ? info.size : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Create-or-overwrite a file (parents auto-created; temp+rename so readers
 * never see a torn write). Enforces the per-file cap and the caller's quota
 * tier. `skipQuota` exists for the seeder, whose writes are ours, not the
 * user's.
 */
export async function writeFile(
  uid: string,
  relPath: string,
  body: Buffer,
  opts: { entitled: boolean; skipQuota?: boolean },
): Promise<FileEntry> {
  const { abs, rel } = safeResolve(uid, relPath);
  if (body.length > MAX_FILE_BYTES) throw new FileTooLargeError();

  const previousSize = await statSize(abs);
  if (!opts.skipQuota) {
    const quota = await getQuota(uid, opts.entitled);
    const bytesAfter = quota.usedBytes - (previousSize ?? 0) + body.length;
    const filesAfter = quota.fileCount + (previousSize === null ? 1 : 0);
    if (bytesAfter > quota.maxBytes || filesAfter > quota.maxFiles) throw new QuotaExceededError();
  }

  await mkdir(dirname(abs), { recursive: true });
  const tmp = join(dirname(abs), `.tmp-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  await fsWriteFile(tmp, body);
  await rename(tmp, abs);
  bumpUsage(uid, body.length - (previousSize ?? 0), previousSize === null ? 1 : 0);

  const info = await stat(abs);
  return { path: rel, name: rel.split("/").pop() ?? rel, size: info.size, mtime: info.mtime.toISOString() };
}

/** Delete a file. Returns false when it didn't exist. */
export async function removeFile(uid: string, relPath: string): Promise<boolean> {
  const { abs } = safeResolve(uid, relPath);
  const size = await statSize(abs);
  if (size === null) return false;
  await rm(abs);
  bumpUsage(uid, -size, -1);
  return true;
}

/** Rename/move a file within the workspace. Throws FileExistsError when the
 *  target already exists (renames never clobber silently). Returns null when
 *  the source doesn't exist. */
export async function renameFile(uid: string, fromRel: string, toRel: string): Promise<FileEntry | null> {
  const from = safeResolve(uid, fromRel);
  const to = safeResolve(uid, toRel);
  const fromSize = await statSize(from.abs);
  if (fromSize === null) return null;
  if ((await statSize(to.abs)) !== null) throw new FileExistsError();
  await mkdir(dirname(to.abs), { recursive: true });
  await rename(from.abs, to.abs);
  const info = await stat(to.abs);
  return { path: to.rel, name: to.rel.split("/").pop() ?? to.rel, size: info.size, mtime: info.mtime.toISOString() };
}

/** Ensure a directory exists inside the workspace (used by the engine FS
 *  binding's ensureDir and by the seeder). */
export async function ensureDir(uid: string, relPath: string): Promise<void> {
  const { abs } = safeResolve(uid, relPath);
  await mkdir(abs, { recursive: true });
}
