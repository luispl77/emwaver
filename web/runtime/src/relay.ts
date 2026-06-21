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
import type { IncomingMessage } from "node:http";

interface Pair {
  device?: WebSocket;
  app?: WebSocket;
}

export interface RelayHandle {
  port: number;
  close: () => Promise<void>;
}

function send(ws: WebSocket | undefined, msg: unknown): void {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

export function startRelay(port = 3922, host = "127.0.0.1"): Promise<RelayHandle> {
  const pairs = new Map<string, Pair>();
  const wss = new WebSocketServer({ port, host });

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

  return new Promise((resolve) => {
    wss.on("listening", () => {
      const addr = wss.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        port: boundPort,
        close: () =>
          new Promise<void>((res) => {
            for (const pair of pairs.values()) {
              pair.device?.close();
              pair.app?.close();
            }
            wss.close(() => res());
          }),
      });
    });
  });
}

// Allow `node src/relay.ts` to run a standalone relay for manual testing.
// Binds 0.0.0.0 by default so a LAN device (EMWaver Air) can dial in; override
// with HOST=127.0.0.1 for loopback-only.
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.env.PORT ?? 3922);
  const host = process.env.HOST ?? "0.0.0.0";
  startRelay(port, host).then((h) => {
    console.log(`[relay] listening on ws://${host}:${h.port} (/device, /app)`);
  });
}
