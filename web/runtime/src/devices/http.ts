/*
 * Device registry HTTP endpoints (Slice 3), mounted on the relay's HTTP server
 * alongside the auth/account routes so the /air page shares one origin.
 *
 *   GET  /api/devices            -> { devices: [{ deviceId, name, online, ... }] }
 *   POST /api/devices            { deviceId, name? } -> register/upsert (and rename)
 *
 * Both routes are auth-gated by the same emwaver_session HMAC cookie the auth
 * routes use (getSessionUserFromCookieHeader). Signed-out callers get 401, which
 * is how the client falls back to the legacy manual-id behavior.
 *
 * Presence (online/offline) is read from the relay's in-memory pairing map via
 * relay-presence; the registry table only holds the durable owner↔device mapping.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { listDevices, upsertDevice } from "../db/devices.ts";
import { onlineDeviceIds } from "../relay-presence.ts";

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = 16 * 1024): Promise<unknown> {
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

// device ids are the firmware's `air-<6 hex>` shape; keep the manual-entry path
// honest and reject anything that can't be a real id.
const DEVICE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

function withPresence(device: { deviceId: string }, online: Set<string>) {
  return { ...device, online: online.has(device.deviceId) };
}

async function handleList(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  try {
    const [devices, online] = await Promise.all([
      listDevices(user.uid),
      Promise.resolve(onlineDeviceIds()),
    ]);
    sendJson(res, 200, { devices: devices.map((d) => withPresence(d, online)) });
  } catch (error) {
    console.error("[emwaver devices] list failed", error);
    sendJson(res, 503, { error: "device registry unavailable" });
  }
}

async function handleRegister(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  let body: { deviceId?: unknown; name?: unknown };
  try {
    body = (await readJsonBody(req)) as { deviceId?: unknown; name?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const deviceId = typeof body.deviceId === "string" ? body.deviceId.trim() : "";
  if (!deviceId || !DEVICE_ID_RE.test(deviceId)) {
    sendJson(res, 400, { error: "valid deviceId is required" });
    return;
  }
  // name is optional; an empty/whitespace name is treated as "no change".
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const name = rawName ? rawName.slice(0, 120) : null;
  try {
    const device = await upsertDevice(user.uid, deviceId, name);
    sendJson(res, 200, { device: withPresence(device, onlineDeviceIds()) });
  } catch (error) {
    console.error("[emwaver devices] register failed", error);
    sendJson(res, 503, { error: "device registry unavailable" });
  }
}

/**
 * Dispatch /api/devices routes. Returns true if the request was handled, false
 * to fall through to the next handler / static serving.
 */
export function handleDevicesHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/devices") {
    if (method === "GET") {
      void handleList(req, res);
      return true;
    }
    if (method === "POST") {
      void handleRegister(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  return false;
}
