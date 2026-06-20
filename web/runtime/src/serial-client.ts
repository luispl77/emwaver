/*
 * EMWaver USB-CDC transport — the browser side over Web Serial.
 *
 * Talks to the firmware's USB-CDC control transport (CONFIG_EMWAVER_USB_CDC),
 * which carries the exact same 48-byte SysEx superframe as the relay and MIDI
 * paths. So this reuses protocol.ts encodePacket/decodeSuperframe verbatim; the
 * only differences from AppClient are the pipe (a SerialPort instead of a
 * WebSocket) and the response framing.
 *
 * Response framing note: the *real firmware* (init.c send_binary_ok and every
 * transport's send_cmd_response) emits a command lane of [status, payload...]
 * with NO explicit length byte — unlike protocol.ts decodeResponse, which adds
 * one for the mock-device bench. This client therefore decodes the real layout:
 * status = frame[0], payload = frame[1..]. Callers slice the bytes they expect.
 *
 * Request/response is serialized (one in flight), matching how provisioning and
 * .emw scripts drive the device.
 */

import {
  encodePacket,
  decodeSuperframe,
  SYSEX_BYTES,
  SYSEX_START,
  SYSEX_END,
  STATUS_OK,
} from "./protocol.ts";

export interface SerialResponse {
  status: number;
  ok: boolean;
  /** Command-lane bytes after the status byte (17 bytes, NUL-padded). */
  payload: Uint8Array;
}

export interface SerialClientOptions {
  baudRate?: number;
  onLog?: (line: string) => void;
}

export class SerialClient {
  private port?: SerialPort;
  private reader?: ReadableStreamDefaultReader<Uint8Array>;
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private readLoop?: Promise<void>;
  private closed = false;
  private pending: Array<(r: SerialResponse) => void> = [];
  private readonly frame = new Uint8Array(SYSEX_BYTES);
  private frameLen = 0;
  private readonly log: (line: string) => void;
  private readonly baudRate: number;

  constructor(opts: SerialClientOptions = {}) {
    this.log = opts.onLog ?? (() => {});
    this.baudRate = opts.baudRate ?? 115200;
  }

  /** True when Web Serial is available (Chromium-based browsers, https/localhost). */
  static isSupported(): boolean {
    return typeof navigator !== "undefined" && "serial" in navigator;
  }

  /** Prompt the user to pick a port, or reuse an already-granted one. */
  async open(existing?: SerialPort): Promise<void> {
    if (!SerialClient.isSupported()) {
      throw new Error("Web Serial is not available in this browser");
    }
    const port = existing ?? (await navigator.serial.requestPort());
    await port.open({ baudRate: this.baudRate });
    this.port = port;
    this.closed = false;

    if (!port.readable || !port.writable) {
      throw new Error("serial port has no readable/writable stream");
    }
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    this.readLoop = this.runReadLoop();
    this.log(`serial port opened @ ${this.baudRate} baud`);
  }

  /** Send a binary command packet ([op, sub, args...]) and await the reply. */
  sendPacket(packet: Uint8Array, timeoutMs = 5000): Promise<SerialResponse> {
    const writer = this.writer;
    if (!writer) return Promise.reject(new Error("serial not open"));
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        // Drop the matching waiter so a late frame doesn't satisfy the next call.
        const i = this.pending.indexOf(waiter);
        if (i >= 0) this.pending.splice(i, 1);
        reject(new Error("serial command timed out"));
      }, timeoutMs);
      const waiter = (r: SerialResponse) => {
        clearTimeout(t);
        resolve(r);
      };
      this.pending.push(waiter);
      writer.write(encodePacket(packet)).catch((e) => {
        clearTimeout(t);
        const i = this.pending.indexOf(waiter);
        if (i >= 0) this.pending.splice(i, 1);
        reject(e instanceof Error ? e : new Error(String(e)));
      });
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    try {
      await this.reader?.cancel();
    } catch {
      /* ignore */
    }
    try {
      this.reader?.releaseLock();
      this.writer?.releaseLock();
    } catch {
      /* ignore */
    }
    await this.readLoop?.catch(() => {});
    try {
      await this.port?.close();
    } catch {
      /* ignore */
    }
    this.port = undefined;
    this.reader = undefined;
    this.writer = undefined;
  }

  /** The underlying SerialPort, so a flasher can reuse the granted permission. */
  getPort(): SerialPort | undefined {
    return this.port;
  }

  private async runReadLoop(): Promise<void> {
    const reader = this.reader;
    if (!reader) return;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done || this.closed) break;
        if (value) {
          for (const b of value) this.feedByte(b);
        }
      }
    } catch (e) {
      if (!this.closed) this.log(`serial read loop ended: ${String(e)}`);
    }
  }

  // CDC is a raw byte stream: frame on the SysEx start (0xF0) and accept a fixed
  // 48-byte envelope ending in 0xF7, the same framing the firmware RX uses.
  private feedByte(b: number): void {
    if (this.frameLen === 0 && b !== SYSEX_START) return; // resync
    this.frame[this.frameLen++] = b;
    if (this.frameLen === SYSEX_BYTES) {
      if (this.frame[SYSEX_BYTES - 1] === SYSEX_END) this.dispatchFrame();
      this.frameLen = 0;
    }
  }

  private dispatchFrame(): void {
    const decoded = decodeSuperframe(this.frame.slice());
    if (!decoded) {
      this.log("dropped malformed response superframe");
      return;
    }
    const status = decoded[0];
    const resp: SerialResponse = {
      status,
      ok: status === STATUS_OK,
      payload: decoded.subarray(1), // real firmware: no explicit length byte
    };
    const waiter = this.pending.shift();
    if (waiter) waiter(resp);
  }
}
