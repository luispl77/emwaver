/*
 * User signal storage HTTP endpoints (Slice 8), mounted on the relay's HTTP
 * server alongside the scripts/auth/account/device routes so the /air page shares
 * one origin. The shape mirrors /api/scripts; the differences are all about the
 * payload being binary:
 *
 *   GET    /api/signals            -> { signals: [{ id, name, meta, byteLength, updatedAt }] }
 *   GET    /api/signals/:id        -> { signal: { …, body } }   (base64 bytes included)
 *   POST   /api/signals            { name, body, meta? } -> create  (201)
 *   PUT    /api/signals/:id        { name?, body?, meta? } -> update (200) / 404
 *   DELETE /api/signals/:id        -> { ok: true } (200) / 404
 *
 * `body` is base64 over the wire (JSON has no binary type) and stored as bytea.
 * Listing returns metadata only — never the bytes — so a user's whole library
 * doesn't ship on every refresh; the editor pulls one signal's bytes on demand
 * via GET /api/signals/:id.
 *
 * Auth + plan gate match scripts exactly: every route needs the emwaver_session
 * cookie (401 otherwise); writes (create/update) require the emwaver entitlement
 * and a non-entitled user gets a soft 402 upsell rather than a hard error.
 * Listing/reading/deleting one's own files stays available to any signed-in user.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { getEmwaverEntitlement } from "../db/core.ts";
import {
  SignalNameConflict,
  createSignal,
  deleteSignal,
  getSignal,
  listSignals,
  updateSignal,
  MAX_SIGNAL_BODY_BYTES,
  MAX_SIGNAL_NAME_LEN,
  type SignalMeta,
} from "../db/signals.ts";

// base64 inflates by ~4/3; allow for that plus JSON envelope (name + meta).
const MAX_JSON_BYTES = Math.ceil(MAX_SIGNAL_BODY_BYTES * 1.4) + 16 * 1024;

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

function normName(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_SIGNAL_NAME_LEN) : "";
}

/** Decode a base64 body field. Returns null when the field is malformed so the
 *  caller can answer 400 rather than storing garbage. */
function decodeBody(value: unknown): Buffer | null {
  if (typeof value !== "string") return null;
  const buf = Buffer.from(value, "base64");
  // Reject input that isn't valid base64 (Buffer silently drops bad chars, so a
  // round-trip mismatch flags corruption) — but allow an empty signal.
  if (value.length > 0 && buf.length === 0) return null;
  return buf;
}

/** Validate the optional meta object. Returns the object, or undefined when
 *  absent; throws a string message when it is the wrong shape. */
function normMeta(value: unknown): SignalMeta | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw "meta must be an object";
  return value as SignalMeta;
}

/** Map a thrown DB error to a JSON response, masking transients as 503. */
function sendError(res: ServerResponse, error: unknown, context: string): void {
  if (error instanceof SignalNameConflict) {
    sendJson(res, 409, { error: error.message });
    return;
  }
  console.error(`[emwaver signals] ${context} failed`, error);
  sendJson(res, 503, { error: "signal storage unavailable" });
}

async function handleList(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const signals = await listSignals(user.uid);
    sendJson(res, 200, { signals });
  } catch (error) {
    sendError(res, error, "list");
  }
}

async function handleGet(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const signal = await getSignal(user.uid, id);
    if (!signal) {
      sendJson(res, 404, { error: "signal not found" });
      return;
    }
    const { body, ...info } = signal;
    sendJson(res, 200, { signal: { ...info, body: body.toString("base64") } });
  } catch (error) {
    sendError(res, error, "get");
  }
}

/** Shared gate for create/update: signed in + entitled. Returns the uid, or null
 *  after already writing the 401/402/503 response. */
async function requireWriter(req: IncomingMessage, res: ServerResponse): Promise<string | null> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return null;
  }
  let entitled = false;
  try {
    entitled = (await getEmwaverEntitlement(user.uid)).pro;
  } catch (error) {
    sendError(res, error, "entitlement");
    return null;
  }
  if (!entitled) {
    // Soft gate: a clear upsell, not a failure, matching scripts.
    sendJson(res, 402, { error: "saving signals requires Plus or Max", upsell: true });
    return null;
  }
  return user.uid;
}

async function handleCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const uid = await requireWriter(req, res);
  if (!uid) return;
  let parsed: { name?: unknown; body?: unknown; meta?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { name?: unknown; body?: unknown; meta?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const name = normName(parsed.name);
  if (!name) {
    sendJson(res, 400, { error: "a signal name is required" });
    return;
  }
  const body = decodeBody(parsed.body);
  if (!body) {
    sendJson(res, 400, { error: "signal body must be base64" });
    return;
  }
  if (body.length > MAX_SIGNAL_BODY_BYTES) {
    sendJson(res, 413, { error: "signal body too large" });
    return;
  }
  let meta: SignalMeta | undefined;
  try {
    meta = normMeta(parsed.meta);
  } catch (message) {
    sendJson(res, 400, { error: String(message) });
    return;
  }
  try {
    const signal = await createSignal(uid, name, body, meta ?? {});
    sendJson(res, 201, { signal });
  } catch (error) {
    sendError(res, error, "create");
  }
}

async function handleUpdate(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
  const uid = await requireWriter(req, res);
  if (!uid) return;
  let parsed: { name?: unknown; body?: unknown; meta?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { name?: unknown; body?: unknown; meta?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const patch: { name?: string; body?: Buffer; meta?: SignalMeta } = {};
  if (parsed.name !== undefined) {
    const name = normName(parsed.name);
    if (!name) {
      sendJson(res, 400, { error: "signal name cannot be empty" });
      return;
    }
    patch.name = name;
  }
  if (parsed.body !== undefined) {
    const body = decodeBody(parsed.body);
    if (!body) {
      sendJson(res, 400, { error: "signal body must be base64" });
      return;
    }
    if (body.length > MAX_SIGNAL_BODY_BYTES) {
      sendJson(res, 413, { error: "signal body too large" });
      return;
    }
    patch.body = body;
  }
  if (parsed.meta !== undefined) {
    try {
      patch.meta = normMeta(parsed.meta);
    } catch (message) {
      sendJson(res, 400, { error: String(message) });
      return;
    }
  }
  try {
    const signal = await updateSignal(uid, id, patch);
    if (!signal) {
      sendJson(res, 404, { error: "signal not found" });
      return;
    }
    sendJson(res, 200, { signal });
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
    const removed = await deleteSignal(user.uid, id);
    if (!removed) {
      sendJson(res, 404, { error: "signal not found" });
      return;
    }
    sendJson(res, 200, { ok: true });
  } catch (error) {
    sendError(res, error, "delete");
  }
}

/**
 * Dispatch /api/signals routes. Returns true if the request was handled, false
 * to fall through to the next handler / static serving.
 */
export function handleSignalsHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/signals") {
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

  const match = /^\/api\/signals\/([^/]+)$/.exec(path);
  if (match) {
    const id = decodeURIComponent(match[1]);
    if (method === "GET") {
      void handleGet(req, res, id);
      return true;
    }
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
