/*
 * EMWaver pairing relay.
 *
 * The linchpin of the new architecture. An EMWaver Air cannot accept inbound
 * connections (it sits behind NAT on a home network), so it dials OUT to the
 * relay and parks a long-lived socket. The browser also connects out to the
 * relay. The relay pairs the two by device id and becomes a transparent byte
 * pipe between them — it never parses the EMWaver superframe.
 *
 * This is a minimal, single-process reference implementation for bench testing
 * (one device + one app per id). The production relay is stateful and per-device
 * (Cloudflare Durable Object or a dedicated ws service); the wire contract here
 * is exactly what that will implement.
 *
 *   device:  ws://host:PORT/device?id=<deviceId>
 *   app:     ws://host:PORT/app?id=<deviceId>
 *
 * Control plane (JSON text frames, relay <-> endpoint):
 *   { "type": "hello",  "role": "device"|"app", "id": "<deviceId>" }  (relay -> endpoint on connect)
 *   { "type": "paired" }                                              (relay -> both when both present)
 *   { "type": "peer-offline" }                                        (relay -> survivor when peer drops)
 *
 * A second endpoint for an already-occupied role is treated as a reconnection:
 * the stale socket is evicted and the newcomer takes over (last-writer-wins), so
 * a reset device or reloaded browser always re-pairs.
 *
 * Data plane: binary frames are forwarded verbatim to the paired peer.
 */

import { WebSocketServer, WebSocket } from "ws";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { writeFile, readFile, stat } from "node:fs";
import { join, normalize, extname } from "node:path";
import { handleAuthHttp } from "./auth/http.ts";
import { handleDevicesHttp } from "./devices/http.ts";
import { handleScriptsHttp } from "./scripts/http.ts";
import { handleSignalsHttp } from "./signals/http.ts";
import { handleFilesHttp } from "./files/http.ts";
import { handleAgentHttp } from "./agent/http.ts";
import { handleStoreHttp } from "./store/http.ts";
import { handleIrHttp } from "./ir/http.ts";
import { setPresenceProvider } from "./relay-presence.ts";

interface Pair {
  device?: WebSocket;
  app?: WebSocket;
}

// Dev-only "buffer bridge": a shared scratch slot for the captured sampler
// waveform, ridden in over plain HTTP on the relay's port (the /air page can't
// host an API route — it's a static export). The browser PUTs its capture and
// GETs an injected buffer; tooling reads/writes the same. Mirrored to /tmp.
let debugBuffer = new Uint8Array(0);
const DEBUG_BUFFER_FILE = "/tmp/emw-capture.bin";

// CORS + CORP so the cross-origin-isolated (COEP: require-corp) /air page can
// fetch these from a different origin than the relay.
function setCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type");
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
}

function handleDebugHttp(req: IncomingMessage, res: ServerResponse): void {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store" });
    res.end(Buffer.from(debugBuffer));
    return;
  }
  if (req.method === "PUT") {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      debugBuffer = new Uint8Array(Buffer.concat(chunks));
      writeFile(DEBUG_BUFFER_FILE, Buffer.from(debugBuffer), () => {});
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, bytes: debugBuffer.length }));
    });
    return;
  }
  res.writeHead(405);
  res.end();
}

// Control slot: a one-shot command the browser polls and acts on (e.g.
// "release-serial" so a CLI flash can grab /dev/...). Monotonic seq lets the
// browser fire each command exactly once.
let controlSeq = 0;
let controlCmd = "";

function handleDebugControl(req: IncomingMessage, res: ServerResponse): void {
  setCors(res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ seq: controlSeq, cmd: controlCmd }));
    return;
  }
  if (req.method === "PUT") {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      controlCmd = Buffer.concat(chunks).toString("utf8").trim();
      controlSeq++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, seq: controlSeq, cmd: controlCmd }));
    });
    return;
  }
  res.writeHead(405);
  res.end();
}

export interface RelayHandle {
  port: number;
  close: () => Promise<void>;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

// Serve the Next.js static export (out-emwaver/) from the same origin as the
// relay. Cross-origin isolation (COOP same-origin + COEP require-corp) is set on
// HTML documents so the /air control panel can use SharedArrayBuffer; all other
// subresources are same-origin and therefore pass the COEP check without CORP.
function serveStatic(req: IncomingMessage, res: ServerResponse, staticDir: string): void {
  let urlPath = decodeURIComponent((req.url ?? "/").split("?")[0]);
  // Map directory routes (trailingSlash export) to their index.html.
  if (urlPath.endsWith("/")) urlPath += "index.html";
  // Resolve safely inside staticDir; reject path traversal.
  const resolved = normalize(join(staticDir, urlPath));
  if (!resolved.startsWith(staticDir)) {
    res.writeHead(403);
    res.end();
    return;
  }

  // Only the /air control panel needs cross-origin isolation (COOP same-origin +
  // COEP require-corp) for the SharedArrayBuffer engine worker. The rest of the
  // site hosts the account UI, whose Firebase sign-in opens a popup that a strict
  // COOP same-origin would sever — so those pages get same-origin-allow-popups.
  const isAirRoute = urlPath === "/air" || urlPath.startsWith("/air/");

  const sendFile = (filePath: string): void => {
    readFile(filePath, (err, data) => {
      if (err) {
        // Fall back to the directory's index.html (e.g. /air -> /air/index.html).
        if (!filePath.endsWith("index.html")) {
          sendFile(join(filePath, "index.html"));
          return;
        }
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("404");
        return;
      }
      const ext = extname(filePath).toLowerCase();
      const headers: Record<string, string> = {
        "content-type": MIME[ext] ?? "application/octet-stream",
        // Every same-origin asset is embeddable under the document's COEP.
        "Cross-Origin-Resource-Policy": "same-origin",
      };
      if (ext === ".html") {
        if (isAirRoute) {
          headers["Cross-Origin-Opener-Policy"] = "same-origin";
          headers["Cross-Origin-Embedder-Policy"] = "require-corp";
        } else {
          // Allow the Firebase sign-in popup to message its opener back.
          headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups";
        }
        headers["cache-control"] = "no-cache";
      } else if (ext === ".js" || ext === ".mjs") {
        // The engine worker (engine-worker.js) must carry COEP so its own context
        // is cross-origin-isolated and can use SharedArrayBuffer; without it the
        // worker throws on init and the page reports a bare "worker crashed".
        headers["Cross-Origin-Embedder-Policy"] = "require-corp";
        headers["cache-control"] = "public, max-age=3600";
      } else {
        headers["cache-control"] = "public, max-age=3600";
      }
      res.writeHead(200, headers);
      res.end(data);
    });
  };

  stat(resolved, (err, st) => {
    if (!err && st.isDirectory()) {
      sendFile(join(resolved, "index.html"));
    } else {
      sendFile(resolved);
    }
  });
}

function send(ws: WebSocket | undefined, msg: unknown): void {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

export function startRelay(port = 3922, host = "127.0.0.1", staticDir?: string): Promise<RelayHandle> {
  const pairs = new Map<string, Pair>();
  // Expose a presence snapshot to the /api/devices endpoint: a device id is
  // "online" when its `/device` slot holds an open socket. Read live each call so
  // the snapshot always reflects the current pairing map.
  setPresenceProvider(() => {
    const live = new Set<string>();
    for (const [id, pair] of pairs) {
      if (pair.device && pair.device.readyState === pair.device.OPEN) live.add(id);
    }
    return live;
  });
  // One HTTP server carries the WebSocket upgrade (relay data plane), the
  // /debug/* dev endpoints, and — when staticDir is set — the static /air export
  // (so a single Container App serves the page and the relay on one origin).
  const httpServer = createServer((req, res) => {
    const path = (req.url ?? "").split("?")[0];
    if (path === "/debug/buffer" || path === "/debug/buffer/") {
      handleDebugHttp(req, res);
      return;
    }
    if (path === "/debug/control" || path === "/debug/control/") {
      handleDebugControl(req, res);
      return;
    }
    if (path === "/healthz") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("ok");
      return;
    }
    // Auth/account API shares the relay origin so the /air page's cookies work
    // without CORS. Returns true once it has taken over the response.
    if (path.startsWith("/api/")) {
      if (handleDevicesHttp(req, res)) return;
      if (handleScriptsHttp(req, res)) return;
      if (handleSignalsHttp(req, res)) return;
      if (handleFilesHttp(req, res)) return;
      if (handleAgentHttp(req, res)) return;
      if (handleStoreHttp(req, res)) return;
      if (handleIrHttp(req, res)) return;
      if (handleAuthHttp(req, res)) return;
    }
    if (staticDir) {
      serveStatic(req, res, staticDir);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const wss = new WebSocketServer({ server: httpServer });

  function maybePaired(pair: Pair): void {
    if (pair.device && pair.app) {
      send(pair.device, { type: "paired" });
      send(pair.app, { type: "paired" });
    }
  }

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url ?? "/", "ws://relay");
    const role = url.pathname === "/device" ? "device" : url.pathname === "/app" ? "app" : null;
    const id = url.searchParams.get("id");

    if (!role || !id) {
      send(ws, { type: "error", reason: "expected /device or /app with ?id=" });
      ws.close();
      return;
    }

    let pair = pairs.get(id);
    if (!pair) {
      pair = {};
      pairs.set(id, pair);
    }

    if (pair[role]) {
      // A new endpoint for an occupied slot is almost always a reconnection: a
      // reset device (or reloaded browser) leaves a half-open socket the relay
      // can't tell is dead, since TCP delivers no FIN/RST. Rejecting the newcomer
      // would strand the live endpoint forever — so evict the stale socket and
      // let the newcomer take over (last-writer-wins). Its `drop` handler
      // self-guards via the `pair[role] === ws` check below, so terminating it
      // here won't disturb the slot we're about to claim or signal the peer.
      console.log(`[relay] ${role} reconnect: evicting stale socket id=${id}`);
      try {
        pair[role]!.terminate();
      } catch {
        /* already gone */
      }
    }

    pair[role] = ws;
    send(ws, { type: "hello", role, id });
    console.log(`[relay] ${role} connected: id=${id}`);
    maybePaired(pair);
    if (pair.device && pair.app) console.log(`[relay] paired id=${id} (device + app)`);

    ws.on("message", (data: Buffer, isBinary: boolean) => {
      const peer = role === "device" ? pair!.app : pair!.device;
      if (!peer || peer.readyState !== peer.OPEN) return;
      if (isBinary) peer.send(data, { binary: true });
      // Control-plane text from endpoints is not forwarded; the relay owns it.
    });

    const drop = () => {
      // If we've already been replaced by a reconnecting endpoint, stay silent:
      // the slot now belongs to the newcomer and the peer is still paired to it.
      if (pair![role] !== ws) return;
      pair![role] = undefined;
      const peer = role === "device" ? pair!.app : pair!.device;
      send(peer, { type: "peer-offline" });
      if (!pair!.device && !pair!.app) pairs.delete(id);
    };
    ws.on("close", drop);
    ws.on("error", drop);
  });

  // Heartbeat: ping every connected socket so neither leg (device<->ingress,
  // app<->ingress) idles out. Azure Container Apps' ingress closes a WebSocket
  // with no frames for a couple of minutes; a periodic server ping keeps the
  // device's long-lived relay socket alive (peers auto-pong). Without this the
  // Air silently drops and reconnects mid-session, so commands intermittently
  // time out. 25 s is comfortably under the ingress idle window.
  const HEARTBEAT_MS = 25_000;
  const heartbeat = setInterval(() => {
    for (const pair of pairs.values()) {
      for (const ws of [pair.device, pair.app]) {
        if (ws && ws.readyState === ws.OPEN) {
          try {
            ws.ping();
          } catch {
            /* socket going away; its close handler will clean up */
          }
        }
      }
    }
  }, HEARTBEAT_MS);

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const addr = httpServer.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        port: boundPort,
        close: () =>
          new Promise<void>((res) => {
            clearInterval(heartbeat);
            setPresenceProvider(null);
            for (const pair of pairs.values()) {
              pair.device?.close();
              pair.app?.close();
            }
            wss.close(() => httpServer.close(() => res()));
          }),
      });
    });
  });
}

// Allow `node src/relay.ts` to run a standalone relay for manual testing.
// Binds 0.0.0.0 by default so a LAN device (EMWaver Air) can dial in; override
// with HOST=127.0.0.1 for loopback-only.
// Run a standalone relay only when this file is the entrypoint (`node
// src/relay.ts`). The basename check matters because esbuild bundles this module
// into dist/server.mjs; a plain `import.meta.url === argv[1]` test would also
// fire there and double-bind the port (server.ts already calls startRelay).
if (/[/\\]relay\.(ts|js|mjs)$/.test(process.argv[1] ?? "")) {
  const port = Number(process.env.PORT ?? 3922);
  const host = process.env.HOST ?? "0.0.0.0";
  const staticDir = process.env.STATIC_DIR; // serve the /air export if provided
  startRelay(port, host, staticDir).then((h) => {
    console.log(
      `[relay] listening on :${h.port} (/device, /app${staticDir ? ", static " + staticDir : ""})`,
    );
  });
}
