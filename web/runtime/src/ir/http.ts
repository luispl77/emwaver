/*
 * Infrared HTTP endpoints, mounted on the relay's HTTP server alongside the
 * auth/device/files/agent routes so the static /air page shares one origin. This
 * is the Node half of the Infrared workspace: it fronts two upstreams.
 *
 *   1. IRDB (the crowd-sourced remote database) over the jsDelivr CDN — browse
 *      brands, device types, and per-remote code files (see ir/irdb.ts):
 *        GET /api/ir/brands                          -> { brands: [...] }
 *        GET /api/ir/brands/:brand/devices           -> { deviceTypes: [...] }
 *        GET /api/ir/devices?brand=                  -> { deviceTypes: [...] }
 *        GET /api/ir/codes?brand=&type=[&device=&sub=]
 *              with device/sub -> { codes: [CodeRow] }
 *              without         -> { files: [CodeFile] }
 *
 *   2. The IrpTransmogrifier sidecar (Java, internal-only, at IR_SERVICE_URL) —
 *      render a protocol code to microsecond pulses, and decode captured pulses
 *      back to a protocol. EMWaver reaches it with a single trusted service URL;
 *      the browser never sees the sidecar:
 *        POST /api/ir/render  { protocol, params:{D,S,F} | device/subdevice/function }
 *                             -> { protocol, frequencyHz, introUs, repeatUs, endingUs, repeatCount }
 *        POST /api/ir/decode  { frequencyHz?, timingsUs[] } -> { protocol, params }
 *        GET  /api/ir/health  -> { available, ... }
 *
 * When IR_SERVICE_URL is unset (local bench) or the sidecar is unreachable, the
 * render/decode routes degrade to a clear 503 rather than an error — mirroring
 * the agent route's graceful degradation — so the rest of /air keeps working.
 * IRDB routes need no sidecar; they only depend on the public CDN.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getIrServiceUrl } from "../server-env.ts";
import { listBrands, listDeviceTypes, listCodeFiles, fetchCodes } from "./irdb.ts";

const MAX_REQUEST_BYTES = 256 * 1024;
const SIDECAR_TIMEOUT_MS = 15_000;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_REQUEST_BYTES): Promise<unknown> {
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

/** POST to the sidecar with a timeout. Returns the parsed body + status, or null
 *  when the service is unset or unreachable (caller answers 503). */
async function callSidecar(
  path: string,
  payload: unknown,
): Promise<{ status: number; body: unknown } | null> {
  const base = getIrServiceUrl();
  if (!base) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SIDECAR_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---- IRDB (CDN) routes ----

async function handleBrands(res: ServerResponse): Promise<void> {
  try {
    sendJson(res, 200, { brands: await listBrands() });
  } catch (error) {
    console.error("[emwaver ir] list brands failed", error);
    sendJson(res, 502, { error: "irdb unavailable" });
  }
}

async function handleDeviceTypes(res: ServerResponse, brand: string): Promise<void> {
  if (!brand) {
    sendJson(res, 400, { error: "brand is required" });
    return;
  }
  try {
    sendJson(res, 200, { deviceTypes: await listDeviceTypes(brand) });
  } catch (error) {
    console.error("[emwaver ir] list device types failed", error);
    sendJson(res, 502, { error: "irdb unavailable" });
  }
}

async function handleCodes(res: ServerResponse, params: URLSearchParams): Promise<void> {
  const brand = (params.get("brand") ?? "").trim();
  const type = (params.get("type") ?? "").trim();
  if (!brand || !type) {
    sendJson(res, 400, { error: "brand and type are required" });
    return;
  }
  const device = (params.get("device") ?? "").trim();
  const sub = (params.get("sub") ?? params.get("subdevice") ?? "").trim();
  try {
    // No device -> list the available code files for this brand+type.
    if (!device) {
      sendJson(res, 200, { files: await listCodeFiles(brand, type) });
      return;
    }
    // subdevice defaults to -1 (IRDB's "no subdevice") when omitted.
    const codes = await fetchCodes(brand, type, device, sub || "-1");
    sendJson(res, 200, { codes });
  } catch (error) {
    console.error("[emwaver ir] fetch codes failed", error);
    sendJson(res, 502, { error: "irdb unavailable" });
  }
}

// ---- Sidecar (IrpTransmogrifier) routes ----

/** Assemble the sidecar render params. Accepts either an explicit {D,S,F} map or
 *  IRDB's device/subdevice/function triple; either way S is dropped when < 0
 *  (IRDB encodes "no subdevice" as -1, which the protocols don't take). */
function buildRenderParams(b: Record<string, unknown>): Record<string, number> {
  const params: Record<string, number> = {};
  const src = b.params && typeof b.params === "object" ? (b.params as Record<string, unknown>) : null;
  const put = (key: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    const n = Number(value);
    if (Number.isFinite(n)) params[key] = n;
  };
  if (src) {
    put("D", src.D);
    put("S", src.S);
    put("F", src.F);
  } else {
    put("D", b.device);
    put("S", b.subdevice);
    put("F", b.function);
  }
  if (params.S !== undefined && params.S < 0) delete params.S;
  return params;
}

async function handleRender(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = (await readJsonBody(req)) as Record<string, unknown>;
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const protocol = typeof body.protocol === "string" ? body.protocol.trim() : "";
  if (!protocol) {
    sendJson(res, 400, { error: "protocol is required" });
    return;
  }
  const params = buildRenderParams(body);
  const repeatCount = typeof body.repeatCount === "number" ? body.repeatCount : 1;

  const result = await callSidecar("/render", { protocol, params, repeatCount });
  if (!result) {
    sendJson(res, 503, { error: "ir service unavailable" });
    return;
  }
  if (result.status === 400) {
    // Surface the sidecar's render error (unknown protocol / bad params) verbatim.
    sendJson(res, 400, result.body ?? { error: "render failed" });
    return;
  }
  if (result.status < 200 || result.status >= 300) {
    console.error("[emwaver ir] render sidecar status", result.status);
    sendJson(res, 502, { error: "ir render failed" });
    return;
  }
  sendJson(res, 200, result.body);
}

async function handleDecode(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = (await readJsonBody(req)) as Record<string, unknown>;
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const timingsUs = Array.isArray(body.timingsUs) ? body.timingsUs : null;
  if (!timingsUs) {
    sendJson(res, 400, { error: "timingsUs must be an array" });
    return;
  }
  const payload: Record<string, unknown> = { timingsUs };
  if (typeof body.frequencyHz === "number") payload.frequencyHz = body.frequencyHz;

  const result = await callSidecar("/decode", payload);
  if (!result) {
    sendJson(res, 503, { error: "ir service unavailable" });
    return;
  }
  // The sidecar always answers 200 (a non-match is {protocol:null,params:{}});
  // pass its body straight through.
  sendJson(res, 200, result.body ?? { protocol: null, params: {} });
}

async function handleHealth(res: ServerResponse): Promise<void> {
  const base = getIrServiceUrl();
  if (!base) {
    sendJson(res, 200, { available: false });
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SIDECAR_TIMEOUT_MS);
  try {
    const r = await fetch(`${base}/healthz`, { signal: ctrl.signal });
    const body = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    sendJson(res, 200, { available: Boolean(r.ok && body?.ok), ...(body ?? {}) });
  } catch {
    sendJson(res, 200, { available: false });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Dispatch /api/ir routes. Returns true if the request was handled, false to
 * fall through to the next handler / static serving.
 */
export function handleIrHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/\/$/, "") || "/";

  if (!path.startsWith("/api/ir")) return false;

  if (path === "/api/ir/brands") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleBrands(res);
    return true;
  }

  // GET /api/ir/brands/:brand/devices
  const brandDevices = path.match(/^\/api\/ir\/brands\/([^/]+)\/devices$/);
  if (brandDevices) {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    let brand: string;
    try {
      brand = decodeURIComponent(brandDevices[1]);
    } catch {
      sendJson(res, 400, { error: "invalid brand" });
      return true;
    }
    void handleDeviceTypes(res, brand);
    return true;
  }

  if (path === "/api/ir/devices") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleDeviceTypes(res, (url.searchParams.get("brand") ?? "").trim());
    return true;
  }

  if (path === "/api/ir/codes") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleCodes(res, url.searchParams);
    return true;
  }

  if (path === "/api/ir/render") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleRender(req, res);
    return true;
  }

  if (path === "/api/ir/decode") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleDecode(req, res);
    return true;
  }

  if (path === "/api/ir/health") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleHealth(res);
    return true;
  }

  return false;
}
