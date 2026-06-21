/*
 * User script storage HTTP endpoints (Slice 6), mounted on the relay's HTTP
 * server alongside the auth/account/device routes so the /air page shares one
 * origin.
 *
 *   GET    /api/scripts            -> { scripts: [{ id, name, body, updatedAt }] }
 *   POST   /api/scripts            { name, body } -> create  (201)
 *   PUT    /api/scripts/:id        { name?, body? } -> update (200) / 404
 *   DELETE /api/scripts/:id        -> { ok: true } (200) / 404
 *
 * All routes are auth-gated by the same emwaver_session HMAC cookie the other
 * routes use (getSessionUserFromCookieHeader); signed-out callers get 401.
 *
 * Plan gate: storage (create/update) is the Plus/Max "file storage" feature, so
 * writes require the emwaver entitlement (pro). A non-entitled signed-in user
 * gets a 402 with an upsell payload, NOT a hard error — reading built-ins and
 * running locally never touch this endpoint, so free/anonymous use is unaffected.
 * Listing/reading/deleting one's own saved files stays available to any signed-in
 * user (so a downgraded user can still see and clean up their files).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { getEmwaverEntitlement } from "../db/core.ts";
import {
  ScriptNameConflict,
  createScript,
  deleteScript,
  listScripts,
  updateScript,
  MAX_SCRIPT_BODY_BYTES,
  MAX_SCRIPT_NAME_LEN,
} from "../db/scripts.ts";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_SCRIPT_BODY_BYTES + 16 * 1024): Promise<unknown> {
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

function normName(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_SCRIPT_NAME_LEN) : "";
}

function bodyTooLarge(body: string): boolean {
  return Buffer.byteLength(body, "utf8") > MAX_SCRIPT_BODY_BYTES;
}

/** Map a thrown DB error to a JSON response, masking transients as 503. */
function sendError(res: ServerResponse, error: unknown, context: string): void {
  if (error instanceof ScriptNameConflict) {
    sendJson(res, 409, { error: error.message });
    return;
  }
  console.error(`[emwaver scripts] ${context} failed`, error);
  sendJson(res, 503, { error: "script storage unavailable" });
}

async function handleList(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const scripts = await listScripts(user.uid);
    sendJson(res, 200, { scripts });
  } catch (error) {
    sendError(res, error, "list");
  }
}

async function handleCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  let entitled = false;
  try {
    entitled = (await getEmwaverEntitlement(user.uid)).pro;
  } catch (error) {
    sendError(res, error, "entitlement");
    return;
  }
  if (!entitled) {
    // Soft gate: a clear upsell, not a failure. The client renders this as a
    // "saving needs Plus/Max" prompt while local running keeps working.
    sendJson(res, 402, { error: "saving scripts requires Plus or Max", upsell: true });
    return;
  }
  let parsed: { name?: unknown; body?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { name?: unknown; body?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const name = normName(parsed.name);
  const body = typeof parsed.body === "string" ? parsed.body : "";
  if (!name) {
    sendJson(res, 400, { error: "a script name is required" });
    return;
  }
  if (bodyTooLarge(body)) {
    sendJson(res, 413, { error: "script body too large" });
    return;
  }
  try {
    const script = await createScript(user.uid, name, body);
    sendJson(res, 201, { script });
  } catch (error) {
    sendError(res, error, "create");
  }
}

async function handleUpdate(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  let entitled = false;
  try {
    entitled = (await getEmwaverEntitlement(user.uid)).pro;
  } catch (error) {
    sendError(res, error, "entitlement");
    return;
  }
  if (!entitled) {
    sendJson(res, 402, { error: "saving scripts requires Plus or Max", upsell: true });
    return;
  }
  let parsed: { name?: unknown; body?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { name?: unknown; body?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const patch: { name?: string; body?: string } = {};
  if (parsed.name !== undefined) {
    const name = normName(parsed.name);
    if (!name) {
      sendJson(res, 400, { error: "script name cannot be empty" });
      return;
    }
    patch.name = name;
  }
  if (parsed.body !== undefined) {
    if (typeof parsed.body !== "string") {
      sendJson(res, 400, { error: "body must be a string" });
      return;
    }
    if (bodyTooLarge(parsed.body)) {
      sendJson(res, 413, { error: "script body too large" });
      return;
    }
    patch.body = parsed.body;
  }
  try {
    const script = await updateScript(user.uid, id, patch);
    if (!script) {
      sendJson(res, 404, { error: "script not found" });
      return;
    }
    sendJson(res, 200, { script });
  } catch (error) {
    sendError(res, error, "update");
  }
}

async function handleDelete(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const removed = await deleteScript(user.uid, id);
    if (!removed) {
      sendJson(res, 404, { error: "script not found" });
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    sendError(res, error, "delete");
  }
}

/**
 * Dispatch /api/scripts routes. Returns true if the request was handled, false
 * to fall through to the next handler / static serving.
 */
export function handleScriptsHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/scripts") {
    if (method === "GET") {
      void handleList(req, res);
      return true;
    }
    if (method === "POST") {
      void handleCreate(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  const match = /^\/api\/scripts\/([^/]+)$/.exec(path);
  if (match) {
    const id = decodeURIComponent(match[1]);
    if (method === "PUT") {
      void handleUpdate(req, res, id);
      return true;
    }
    if (method === "DELETE") {
      void handleDelete(req, res, id);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  return false;
}
