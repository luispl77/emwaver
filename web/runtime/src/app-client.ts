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

import {
  encodeCommandFrame,
  encodeTextFrame,
  encodeTxDataFrame,
  encodeOtaDataFrame,
  parseFrame,
  parseResponsePayload,
  parseTxCredit,
  parseOtaProgress,
  FRAME_TYPE_STREAM,
  FRAME_TYPE_TX_CREDIT,
  FRAME_TYPE_OTA_PROGRESS,
  type DeviceResponse,
} from "./protocol.ts";

export interface AppClientOptions {
  url: string; // e.g. ws://127.0.0.1:3922
  id: string;
  onLog?: (line: string) => void;
  /** Called with each stream-frame payload received from the device (sampler capture). */
  onStreamLane?: (lane: Uint8Array) => void;
  /** Called with cumulative bytes consumed from each tx-credit frame (retransmission). */
  onTxCredit?: (consumed: number, ringCount: number) => void;
  /** Called with (received, phase) from each ota-progress frame (OTA update). */
  onOtaProgress?: (received: number, phase: number) => void;
  /** Called with the round-trip time (ms) of each completed text/ping round-trip. */
  onRtt?: (ms: number) => void;
}

export class AppClient {
  private ws?: WebSocket;
  private paired = false;
  private pairedWaiters: Array<() => void> = [];
  /** One waiter per in-flight request; receives the raw control-frame payload. */
  private pending: Array<(payload: Uint8Array) => void> = [];
  private readonly log: (line: string) => void;
  private readonly opts: AppClientOptions;
  /** Stream-lane callback; can be reassigned after construction. */
  onStreamLane?: (lane: Uint8Array) => void;
  /** Transmit-credit callback; can be reassigned after construction. */
  onTxCredit?: (consumed: number, ringCount: number) => void;
  /** OTA-progress callback; can be reassigned after construction. */
  onOtaProgress?: (received: number, phase: number) => void;
  /** Round-trip-time callback; can be reassigned after construction. */
  onRtt?: (ms: number) => void;
  /** Most recent text/ping round-trip time in ms (undefined until first reply). */
  private lastRttMs?: number;

  constructor(opts: AppClientOptions) {
    this.opts = opts;
    this.log = opts.onLog ?? (() => {});
    this.onStreamLane = opts.onStreamLane;
    this.onTxCredit = opts.onTxCredit;
    this.onOtaProgress = opts.onOtaProgress;
    this.onRtt = opts.onRtt;
  }

  /** Last observed browser↔relay↔device round-trip in ms, or undefined. */
  getLastRttMs(): number | undefined {
    return this.lastRttMs;
  }

  /** Whether the relay currently reports us paired with a device. */
  isPaired(): boolean {
    return this.paired;
  }

  /** Record a completed round-trip and notify any listener. */
  private noteRtt(startMs: number): void {
    const ms = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startMs;
    this.lastRttMs = ms;
    this.onRtt?.(ms);
  }

  connect(): Promise<void> {
    const target = `${this.opts.url}/app?id=${encodeURIComponent(this.opts.id)}`;
    const ws = new WebSocket(target);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    // The browser↔relay (/app) leg is independent of the device↔relay (/device)
    // leg: the device can be connected to the relay while this socket still fails
    // to open (relay unreachable, TLS/proxy reject, wrong origin). The browser's
    // `error` event carries no detail, so we settle on `close` instead — its
    // code/reason is the only real diagnostic the platform hands us.
    return new Promise((resolve, reject) => {
      let settled = false;
      ws.addEventListener("open", () => {
        settled = true;
        this.log(`app connected to relay as id=${this.opts.id}`);
        resolve();
      });
      ws.addEventListener("message", (ev) => this.onMessage(ev.data));
      ws.addEventListener("close", (ev) => {
        this.paired = false;
        if (!settled) {
          // Closed before it ever opened: the /app handshake never completed.
          settled = true;
          const detail = ev.reason ? `: ${ev.reason}` : "";
          reject(
            new Error(
              `could not open relay /app link as id=${this.opts.id} (closed before open, code ${ev.code}${detail})`,
            ),
          );
          return;
        }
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
      const waiter = (payload: Uint8Array) => {
        clearTimeout(t);
        resolve(parseResponsePayload(payload));
      };
      const t = setTimeout(() => {
        this.dropPending(waiter);
        reject(new Error("command timed out"));
      }, timeoutMs);
      this.pending.push(waiter);
      ws.send(encodeCommandFrame(packet));
    });
  }

  /** Send a text CLI command (e.g. "gpio high --pin=4") and await the text reply. */
  sendText(command: string, timeoutMs = 5000): Promise<string> {
    const ws = this.ws;
    if (!ws || ws.readyState !== ws.OPEN) {
      return Promise.reject(new Error("app not connected"));
    }
    const startMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    return new Promise((resolve, reject) => {
      const waiter = (payload: Uint8Array) => {
        clearTimeout(t);
        this.noteRtt(startMs);
        resolve(new TextDecoder().decode(payload));
      };
      const t = setTimeout(() => {
        this.dropPending(waiter);
        reject(new Error("command timed out"));
      }, timeoutMs);
      this.pending.push(waiter);
      ws.send(encodeTextFrame(command));
    });
  }

  /** Measure browser↔relay↔device round-trip latency with a lightweight text
   * command the device always answers. Returns the RTT in ms; updates
   * getLastRttMs()/onRtt as a side effect. Reuses the text round-trip so no new
   * wire protocol is introduced. */
  async pingDevice(timeoutMs = 5000): Promise<number> {
    const before = typeof performance !== "undefined" ? performance.now() : Date.now();
    await this.sendText("version", timeoutMs);
    // sendText already recorded the RTT via noteRtt; mirror that value.
    return this.lastRttMs ?? (typeof performance !== "undefined" ? performance.now() : Date.now()) - before;
  }

  /** Send bulk transmit data (a tx-data 0x04 frame). Fire-and-forget: it carries
   * no reply — flow control is the device's tx-credit (0x05) frames. */
  sendTxData(bytes: Uint8Array): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== ws.OPEN) {
      throw new Error("app not connected");
    }
    ws.send(encodeTxDataFrame(bytes));
  }

  /** Send a chunk of firmware image bytes (an ota-data 0x06 frame). Fire-and-
   * forget; the device acks each chunk with an ota-progress (0x07) frame, which
   * paces the next chunk and drives the progress UI. */
  sendOtaData(bytes: Uint8Array): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== ws.OPEN) {
      throw new Error("app not connected");
    }
    ws.send(encodeOtaDataFrame(bytes));
  }

  /** Remove a timed-out waiter so a late reply can't satisfy it and desync the
   * FIFO (every later command would then read the previous one's response). */
  private dropPending(waiter: (payload: Uint8Array) => void): void {
    const i = this.pending.indexOf(waiter);
    if (i >= 0) this.pending.splice(i, 1);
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
    const parsed = parseFrame(new Uint8Array(data as ArrayBuffer));
    if (!parsed) {
      this.log("dropped empty frame");
      return;
    }

    // Stream frames carry bulk sample data device->app; everything else is a
    // control frame (binary or text response) that satisfies the next in-flight
    // request. The frame type is authoritative, so all-zero sample bytes (an
    // idle-low pin) are no longer ambiguous with an empty response.
    if (parsed.type === FRAME_TYPE_STREAM) {
      this.onStreamLane?.(parsed.payload);
      return;
    }
    if (parsed.type === FRAME_TYPE_TX_CREDIT) {
      const credit = parseTxCredit(parsed.payload);
      this.onTxCredit?.(credit.consumed, credit.ringCount);
      return;
    }
    if (parsed.type === FRAME_TYPE_OTA_PROGRESS) {
      const prog = parseOtaProgress(parsed.payload);
      this.onOtaProgress?.(prog.received, prog.phase);
      return;
    }
    const waiter = this.pending.shift();
    if (waiter) waiter(parsed.payload);
  }
}
