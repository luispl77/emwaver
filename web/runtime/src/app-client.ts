/*
 * EMWaver app transport — the browser side of the link.
 *
 * Connects to the relay's /app endpoint, sends ASCII CLI commands as SysEx
 * superframes, and resolves the device's status reply. The same class runs in
 * the browser (global WebSocket) and in Node (global WebSocket on Node >= 22),
 * so it backs both the real web runtime and the bench harness.
 *
 * Command/response is request/response and serialized: one in flight at a time,
 * which matches how .emw scripts drive the device (gpio.write, etc.).
 */

import { encodePacket, decodeSuperframe, decodeResponse, hasCommand, LANE_SIZE, type DeviceResponse } from "./protocol.ts";

export interface AppClientOptions {
  url: string; // e.g. ws://127.0.0.1:3922
  id: string;
  onLog?: (line: string) => void;
  /** Called with each 18-byte stream lane received from the device (sampler capture). */
  onStreamLane?: (lane: Uint8Array) => void;
}

export class AppClient {
  private ws?: WebSocket;
  private paired = false;
  private pairedWaiters: Array<() => void> = [];
  private pending: Array<(r: DeviceResponse) => void> = [];
  private readonly log: (line: string) => void;
  private readonly opts: AppClientOptions;
  /** Stream-lane callback; can be reassigned after construction. */
  onStreamLane?: (lane: Uint8Array) => void;

  constructor(opts: AppClientOptions) {
    this.opts = opts;
    this.log = opts.onLog ?? (() => {});
    this.onStreamLane = opts.onStreamLane;
  }

  connect(): Promise<void> {
    const target = `${this.opts.url}/app?id=${encodeURIComponent(this.opts.id)}`;
    const ws = new WebSocket(target);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    return new Promise((resolve, reject) => {
      ws.addEventListener("open", () => {
        this.log(`app connected to relay as id=${this.opts.id}`);
        resolve();
      });
      ws.addEventListener("error", () => reject(new Error("app relay connection failed")));
      ws.addEventListener("message", (ev) => this.onMessage(ev.data));
      ws.addEventListener("close", () => {
        this.paired = false;
        this.log("app disconnected from relay");
      });
    });
  }

  /** Resolve once the device is present and the relay has paired us. */
  waitForPaired(timeoutMs = 5000): Promise<void> {
    if (this.paired) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("timed out waiting for device to pair")), timeoutMs);
      this.pairedWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  /** Send a binary command packet ([op, sub, args...]) and await the reply.
   * This is the primitive the .emw bootstrap library calls via __emwSendPacket. */
  sendPacket(packet: Uint8Array, timeoutMs = 5000): Promise<DeviceResponse> {
    const ws = this.ws;
    if (!ws || ws.readyState !== ws.OPEN) {
      return Promise.reject(new Error("app not connected"));
    }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("command timed out")), timeoutMs);
      this.pending.push((r) => {
        clearTimeout(t);
        resolve(r);
      });
      ws.send(encodePacket(packet));
    });
  }

  close(): void {
    this.ws?.close();
  }

  private onMessage(data: unknown): void {
    if (typeof data === "string") {
      try {
        const msg = JSON.parse(data) as { type?: string };
        if (msg.type === "paired") {
          this.paired = true;
          this.pairedWaiters.splice(0).forEach((w) => w());
        } else if (msg.type === "peer-offline") {
          this.paired = false;
          this.log("device went offline");
        }
      } catch {
        /* ignore non-JSON control frames */
      }
      return;
    }
    const frame = decodeSuperframe(new Uint8Array(data as ArrayBuffer));
    if (!frame) {
      this.log("dropped malformed response superframe");
      return;
    }

    // The firmware sends command responses and stream data in separate frames:
    // a response fills the command lane (status byte) and zeroes the stream lane;
    // a sampler frame zeroes the command lane and carries 18 sample bytes. So we
    // route by the command lane and forward EVERY non-command frame as stream
    // data — sample bytes are legitimately all-zero (idle-low pin) and must not
    // be dropped.
    if (hasCommand(frame)) {
      const waiter = this.pending.shift();
      if (waiter) waiter(decodeResponse(frame));
    } else {
      this.onStreamLane?.(frame.subarray(LANE_SIZE, LANE_SIZE * 2));
    }
  }
}
