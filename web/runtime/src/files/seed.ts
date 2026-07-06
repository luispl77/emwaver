/*
 * Workspace provisioning: create a user's directory the first time we see them,
 * copy in the bundled entry scripts, and migrate any legacy Postgres-stored
 * files (emwaver.scripts / emwaver.signals) into the tree. Runs lazily from the
 * /api/files choke point and fire-and-forget at sign-in, so it covers brand-new
 * users and existing users alike with one idempotent code path.
 *
 * Layout produced:
 *   <root>/<uid>/scripts/<name>.emw       seeded defaults + migrated scripts
 *   <root>/<uid>/signals/<name>.raw       migrated signal captures
 *   <root>/<uid>/signals/<name>.meta.json migrated non-empty signal meta
 *   <root>/<uid>/.ready                   marker: seeded + migrated, skip next time
 *
 * Ordering matters: seeds are written first, migrated user files after, so a
 * user's own script named like a default wins the collision. `.ready` is only
 * written when everything succeeded — a transient DB failure just means the
 * next request retries the whole ensure (seed writes are idempotent
 * overwrites). A server with no DATABASE_URL configured (local bench) skips
 * migration rather than retrying forever.
 */
import { access, mkdir, writeFile as fsWriteFile } from "node:fs/promises";
import { join } from "node:path";
import { EMW_MODULE_SOURCES } from "../../../lib/emwaver/emwModuleSources.ts";
import { listScripts } from "../db/scripts.ts";
import { getSignal, listSignals } from "../db/signals.ts";
import { userDir, writeFile } from "./store.ts";

/** Entry scripts every new workspace starts with. Filtered against the bundled
 *  sources so a listed-but-missing script (rfm69 today) can't seed an empty
 *  file. Never the emw-* engine modules — imports resolve from the bundle. */
const SEED_ENTRY_SCRIPTS = ["blink", "gpio", "sampler", "cc1101", "rfm69", "rfid", "hello"];

const READY_MARKER = ".ready";

function seedSources(): Array<{ name: string; body: string }> {
  return SEED_ENTRY_SCRIPTS.flatMap((name) => {
    const body = EMW_MODULE_SOURCES[name];
    return typeof body === "string" && body.length > 0 ? [{ name, body }] : [];
  });
}

/** Reduce a legacy DB name (free-form text) to a valid path segment. */
function sanitizeSegment(raw: string, fallback: string): string {
  let name = raw.trim().replace(/[^A-Za-z0-9._ -]+/g, "_");
  name = name.replace(/^[._ -]+/, "").slice(0, 120).trim();
  return name || fallback;
}

/** Split "name.ext" keeping a known extension so dedupe suffixes land before
 *  it ("gate (2).raw", not "gate.raw (2)"). */
function splitExt(name: string, extensions: string[]): { base: string; ext: string } {
  const lower = name.toLowerCase();
  for (const ext of extensions) {
    if (lower.endsWith(ext) && name.length > ext.length) {
      return { base: name.slice(0, -ext.length), ext: name.slice(-ext.length) };
    }
  }
  return { base: name, ext: "" };
}

function dedupe(name: string, taken: Set<string>, extensions: string[]): string {
  const { base, ext } = splitExt(name, extensions);
  let candidate = base + ext;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) {
    candidate = `${base} (${n})${ext}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** Whether the DB is configured at all. Without DATABASE_URL there is nothing
 *  to migrate (local bench / static preview) — don't fail the ensure over it. */
function databaseConfigured(): boolean {
  return Boolean((process.env.DATABASE_URL ?? "").trim());
}

async function migrateLegacyScripts(uid: string): Promise<void> {
  // Dedupe only among the migrated set: a legacy script whose name matches a
  // seeded default is meant to overwrite it (user data wins the collision).
  const taken = new Set<string>();
  const scripts = await listScripts(uid);
  for (const script of scripts) {
    const base = sanitizeSegment(script.name.replace(/\.emw$/i, ""), `script-${script.id.slice(0, 8)}`);
    const name = dedupe(`${base}.emw`, taken, [".emw"]);
    await writeFile(uid, `scripts/${name}`, Buffer.from(script.body, "utf8"), { entitled: true, skipQuota: true });
  }
}

async function migrateLegacySignals(uid: string): Promise<void> {
  const taken = new Set<string>();
  for (const info of await listSignals(uid)) {
    const record = await getSignal(uid, info.id);
    if (!record) continue;
    const isText = /\.txt$/i.test(record.name);
    const ext = isText ? ".txt" : ".raw";
    const base = sanitizeSegment(record.name.replace(/\.(raw|txt)$/i, ""), `signal-${record.id.slice(0, 8)}`);
    const name = dedupe(`${base}${ext}`, taken, [".raw", ".txt"]);
    await writeFile(uid, `signals/${name}`, record.body, { entitled: true, skipQuota: true });
    if (record.meta && Object.keys(record.meta).length > 0) {
      const metaName = name.slice(0, -ext.length) + ".meta.json";
      await writeFile(uid, `signals/${metaName}`, Buffer.from(JSON.stringify(record.meta, null, 2), "utf8"), {
        entitled: true,
        skipQuota: true,
      });
    }
  }
}

// One in-flight ensure per uid so concurrent requests (page load fires several
// /api/files calls) can't double-seed.
const inflight = new Map<string, Promise<void>>();

async function ensureWorkspaceInner(uid: string): Promise<void> {
  const dir = userDir(uid);
  const marker = join(dir, READY_MARKER);
  try {
    await access(marker);
    return; // provisioned already
  } catch {
    // fall through and provision
  }

  await mkdir(join(dir, "scripts"), { recursive: true });
  await mkdir(join(dir, "signals"), { recursive: true });

  for (const seed of seedSources()) {
    await writeFile(uid, `scripts/${seed.name}.emw`, Buffer.from(seed.body, "utf8"), { entitled: true, skipQuota: true });
  }

  if (databaseConfigured()) {
    await migrateLegacyScripts(uid);
    await migrateLegacySignals(uid);
  }

  await fsWriteFile(marker, `${new Date().toISOString()}\n`, "utf8");
}

/**
 * Make sure the user's workspace exists, seeded and migrated. Cheap after the
 * first call (one stat). Throws on failure so HTTP callers can 503; sign-in
 * calls it fire-and-forget.
 */
export function ensureWorkspace(uid: string): Promise<void> {
  const existing = inflight.get(uid);
  if (existing) return existing;
  const run = ensureWorkspaceInner(uid).finally(() => {
    inflight.delete(uid);
  });
  inflight.set(uid, run);
  return run;
}
