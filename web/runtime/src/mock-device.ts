/*
 * Mock EMWaver Air — a software stand-in for the real firmware.
 *
 * It speaks the exact outbound-wss contract the firmware will speak: dials the
 * relay's /device endpoint, receives SysEx command superframes, parses the
 * ASCII command lane the same way command_registry.c does (verb + args), runs a
 * tiny GPIO model, and replies with a status superframe. This lets the web app
 * and relay be developed and tested end-to-end with no hardware on the bench.
 *
 * Only the GPIO verbs needed for blink.emw are implemented here; the real
 * firmware reuses its full command registry.
 */

import {
  decodeSuperframe,
  readCommandLane,
  encodeResponse,
  STATUS_OK,
  STATUS_ERR,
} from "./protocol.ts";

export interface MockDeviceOptions {
  url: string; // e.g. ws://127.0.0.1:3922
  id: string;
  boardType?: string; // reported to detectBoardType() style queries
  onLog?: (line: string) => void;
}

interface GpioState {
  direction: "input" | "output";
  level: 0 | 1;
}

export class MockDevice {
  private ws?: WebSocket;
  private readonly gpios = new Map<number, GpioState>();
  private readonly log: (line: string) => void;
  private readonly opts: MockDeviceOptions;
  readonly boardType: string;

  constructor(opts: MockDeviceOptions) {
    this.opts = opts;
    this.boardType = opts.boardType ?? "esp32s3";
    this.log = opts.onLog ?? (() => {});
  }

  /** Connect to the relay and start serving until close(). */
  connect(): Promise<void> {
    const target = `${this.opts.url}/device?id=${encodeURIComponent(this.opts.id)}`;
    const ws = new WebSocket(target);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    return new Promise((resolve, reject) => {
      ws.addEventListener("open", () => {
        this.log(`device connected to relay as id=${this.opts.id}`);
        resolve();
      });
      ws.addEventListener("error", () => reject(new Error("device relay connection failed")));
      ws.addEventListener("message", (ev) => this.onMessage(ev.data));
      ws.addEventListener("close", () => this.log("device disconnected from relay"));
    });
  }

  close(): void {
    this.ws?.close();
  }

  /** Inspect GPIO state (used by the bench to assert blink toggled a pin). */
  gpioLevel(pin: number): 0 | 1 | undefined {
    return this.gpios.get(pin)?.level;
  }

  private onMessage(data: unknown): void {
    if (typeof data === "string") return; // relay control frames
    const sysex = new Uint8Array(data as ArrayBuffer);
    const frame = decodeSuperframe(sysex);
    if (!frame) {
      this.log("dropped malformed superframe");
      return;
    }
    const text = readCommandLane(frame);
    if (text.length === 0) return; // stream-only frame, nothing for blink
    this.dispatch(text);
  }

  private reply(status: number, payload?: Uint8Array): void {
    this.ws?.send(encodeResponse(status, payload));
  }

  private dispatch(text: string): void {
    const tokens = text.trim().split(/\s+/);
    const verb = tokens[0];
    const sub = tokens[1];

    if (verb === "gpio") {
      this.handleGpio(sub, tokens.slice(2));
      return;
    }
    this.log(`unknown command "${text}"`);
    this.reply(STATUS_ERR);
  }

  private gpio(pin: number): GpioState {
    let s = this.gpios.get(pin);
    if (!s) {
      s = { direction: "input", level: 0 };
      this.gpios.set(pin, s);
    }
    return s;
  }

  private handleGpio(sub: string, args: string[]): void {
    const pin = Number(args[0]);
    if (!Number.isInteger(pin) || pin < 0 || pin > 48) {
      this.reply(STATUS_ERR);
      return;
    }
    const g = this.gpio(pin);
    switch (sub) {
      case "in":
        g.direction = "input";
        this.reply(STATUS_OK);
        return;
      case "out":
        g.direction = "output";
        this.reply(STATUS_OK);
        return;
      case "high":
        g.direction = "output";
        g.level = 1;
        this.log(`GPIO${pin} = HIGH`);
        this.reply(STATUS_OK, Uint8Array.of(1));
        return;
      case "low":
        g.direction = "output";
        g.level = 0;
        this.log(`GPIO${pin} = LOW`);
        this.reply(STATUS_OK, Uint8Array.of(0));
        return;
      case "read":
        this.reply(STATUS_OK, Uint8Array.of(g.level));
        return;
      default:
        this.reply(STATUS_ERR);
    }
  }
}

// Standalone: connect a mock device to a running relay.
if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.RELAY_URL ?? "ws://127.0.0.1:3922";
  const id = process.env.DEVICE_ID ?? "bench-air";
  const dev = new MockDevice({ url, id, onLog: (l) => console.log(`[device] ${l}`) });
  dev.connect().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
