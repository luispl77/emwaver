/*
 * Workspace file HTTP endpoints, mounted on the relay's HTTP server alongside
 * the auth/device/agent routes so the /air page shares one origin. This is the
 * successor to /api/scripts and /api/signals: one per-user directory tree on
 * disk (files/store.ts) holds every file type.
 *
 *   GET    /api/files                     -> { files: FileEntry[], quota: QuotaInfo }
 *   GET    /api/files/<path>              -> { file: { path, name, size, mtime, body } }  (base64)
 *   PUT    /api/files/<path>   { body }   -> { file: FileEntry }   create-or-overwrite
 *   DELETE /api/files/<path>              -> { ok: true } / 404
 *   POST   /api/files/rename { from, to } -> { file: FileEntry } / 404 / 409
 *
 * `body` is base64 over the wire (JSON has no binary type). Listing returns
 * metadata only, never bytes. Every route requires the emwaver_session cookie
 * (401 otherwise) and provisions the workspace on first touch (seed + legacy
 * migration). Unlike the old scripts/signals routes, writes are open to every
 * signed-in user — the entitlement only picks the quota tier, and blowing the
 * free quota answers a soft 402 upsell rather than an error.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { getEmwaverEntitlement } from "../db/core.ts";
import { ensureWorkspace } from "./seed.ts";
import {
  FileExistsError,
  FileTooLargeError,
  InvalidPathError,
  QuotaExceededError,
  MAX_FILE_BYTES,
  getQuota,
  listAll,
  readFile,
  removeFile,
  renameFile,
  writeFile,
} from "./store.ts";

// base64 inflates by ~4/3; allow for that plus the JSON envelope.
const MAX_JSON_BYTES = Math.ceil(MAX_FILE_BYTES * 1.4) + 16 * 1024;

const QUOTA_UPSELL = "your workspace is full — upgrade to Plus or Max for more space";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

/** Decode a base64 body field. Returns null when malformed so the caller can
 *  answer 400 rather than storing garbage. */
function decodeBody(value: unknown): Buffer | null {
  if (typeof value !== "string") return null;
  const buf = Buffer.from(value, "base64");
  if (value.length > 0 && buf.length === 0) return null;
  return buf;
}

/** Map a thrown store/DB error to a JSON response. */
function sendError(res: ServerResponse, error: unknown, context: string): void {
  if (error instanceof InvalidPathError) {
    sendJson(res, 400, { error: "invalid file path" });
    return;
  }
  if (error instanceof QuotaExceededError) {
    // Soft gate, not a failure: the free tier ran out of space.
    sendJson(res, 402, { error: QUOTA_UPSELL, upsell: true });
    return;
  }
  if (error instanceof FileTooLargeError) {
    sendJson(res, 413, { error: "file too large" });
    return;
  }
  if (error instanceof FileExistsError) {
    sendJson(res, 409, { error: "a file with that name already exists" });
    return;
  }
  console.error(`[emwaver files] ${context} failed`, error);
  sendJson(res, 503, { error: "file storage unavailable" });
}

/** Auth + workspace provisioning shared by every route. Returns the uid, or
 *  null after already writing the 401/503 response. */
async function requireUser(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return null;
  }
  try {
    await ensureWorkspace(user.uid);
  } catch (error) {
    sendError(res, error, "ensure workspace");
    return null;
  }
  return user.uid;
}

/** The entitlement only widens the quota; a DB hiccup should degrade to the
 *  free tier, not fail the write. No DATABASE_URL (local bench) = free tier. */
async function isEntitled(uid: string): Promise<boolean> {
  if (!(process.env.DATABASE_URL ?? "").trim()) return false;
  try {
    return (await getEmwaverEntitlement(uid)).pro;
  } catch (error) {
    console.error("[emwaver files] entitlement lookup failed; using free quota", error);
    return false;
  }
}

async function handleList(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const uid = await requireUser(req, res);
  if (!uid) return;
  try {
    const [files, quota] = await Promise.all([listAll(uid), isEntitled(uid).then((pro) => getQuota(uid, pro))]);
    sendJson(res, 200, { files, quota });
  } catch (error) {
    sendError(res, error, "list");
  }
}

async function handleRead(req: IncomingMessage, res: ServerResponse, relPath: string): Promise<void> {
  const uid = await requireUser(req, res);
  if (!uid) return;
  try {
    const found = await readFile(uid, relPath);
    if (!found) {
      sendJson(res, 404, { error: "file not found" });
      return;
    }
    sendJson(res, 200, { file: { ...found.entry, body: found.body.toString("base64") } });
  } catch (error) {
    sendError(res, error, "read");
  }
}

async function handleWrite(req: IncomingMessage, res: ServerResponse, relPath: string): Promise<void> {
  const uid = await requireUser(req, res);
  if (!uid) return;
  let parsed: { body?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { body?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const body = decodeBody(parsed.body);
  if (!body) {
    sendJson(res, 400, { error: "file body must be base64" });
    return;
  }
  try {
    const entitled = await isEntitled(uid);
    const file = await writeFile(uid, relPath, body, { entitled });
    sendJson(res, 200, { file });
  } catch (error) {
    sendError(res, error, "write");
  }
}

async function handleDelete(req: IncomingMessage, res: ServerResponse, relPath: string): Promise<void> {
  const uid = await requireUser(req, res);
  if (!uid) return;
  try {
    const removed = await removeFile(uid, relPath);
    if (!removed) {
      sendJson(res, 404, { error: "file not found" });
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    sendError(res, error, "delete");
  }
}

async function handleRename(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const uid = await requireUser(req, res);
  if (!uid) return;
  let parsed: { from?: unknown; to?: unknown };
  try {
    parsed = (await readJsonBody(req, 16 * 1024)) as { from?: unknown; to?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  if (typeof parsed.from !== "string" || typeof parsed.to !== "string") {
    sendJson(res, 400, { error: "from and to paths are required" });
    return;
  }
  try {
    const file = await renameFile(uid, parsed.from, parsed.to);
    if (!file) {
      sendJson(res, 404, { error: "file not found" });
      return;
    }
    sendJson(res, 200, { file });
  } catch (error) {
    sendError(res, error, "rename");
  }
}

/**
 * Dispatch /api/files routes. Returns true if the request was handled, false
 * to fall through to the next handler / static serving.
 */
export function handleFilesHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/files") {
    if (method === "GET") {
      void handleList(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  if (path === "/api/files/rename") {
    if (method === "POST") {
      void handleRename(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  if (path.startsWith("/api/files/")) {
    // Everything after the prefix is a workspace-relative path; decode each
    // segment (the client encodes them) and let the store validate.
    let relPath: string;
    try {
      relPath = path
        .slice("/api/files/".length)
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/");
    } catch {
      sendJson(res, 400, { error: "invalid file path" });
      return true;
    }
    if (method === "GET") {
      void handleRead(req, res, relPath);
      return true;
    }
    if (method === "PUT") {
      void handleWrite(req, res, relPath);
      return true;
    }
    if (method === "DELETE") {
      void handleDelete(req, res, relPath);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  return false;
}
