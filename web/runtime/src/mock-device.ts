/*
 * Mock EMWaver Air — a software stand-in for the real firmware.
 *
 * It speaks the exact outbound-wss contract the firmware will speak: dials the
 * relay's /device endpoint, receives typed WS control frames (binary opcode
 * packets during migration, or UTF-8 CLI text), runs a tiny GPIO model, and
 * replies with a typed control frame. This lets the web app and relay be
 * developed and tested end-to-end with no hardware on the bench.
 *
 * Only the GPIO verbs needed for blink.emw are implemented here; the real
 * firmware reuses its full command registry.
 */

import {
  parseFrame,
  encodeFrame,
  encodeTextFrame,
  FRAME_TYPE_CONTROL,
  FRAME_TYPE_CONTROL_TEXT,
  STATUS_OK,
  STATUS_ERR,
} from "./protocol.ts";
import { EMW_OPCODES as OP } from "./opcodes.ts";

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
  /** Count of HIGH/LOW writes the device has applied (lets tests see blinking). */
  gpioWrites = 0;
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
    const parsed = parseFrame(new Uint8Array(data as ArrayBuffer));
    if (!parsed) {
      this.log("dropped empty frame");
      return;
    }
    if (parsed.type === FRAME_TYPE_CONTROL) {
      this.dispatch(parsed.payload); // legacy binary opcode packet (dual-path)
    } else if (parsed.type === FRAME_TYPE_CONTROL_TEXT) {
      this.dispatchText(new TextDecoder().decode(parsed.payload).trim());
    }
    // stream frames are device->app only; ignore anything else
  }

  /** Reply to a binary command: control frame of [status, payload...]. */
  private reply(status: number, payload?: Uint8Array): void {
    const body = new Uint8Array(1 + (payload?.length ?? 0));
    body[0] = status;
    if (payload) body.set(payload, 1);
    this.ws?.send(encodeFrame(FRAME_TYPE_CONTROL, body));
  }

  /** Reply to a text command: control-text frame carrying "OK ..."/"ERR ...". */
  private replyText(line: string): void {
    this.ws?.send(encodeTextFrame(line));
  }

  private dispatch(packet: Uint8Array): void {
    const op = packet[0];
    const sub = packet[1];
    if (op === OP.EMW_OP_GPIO) {
      this.handleGpio(sub, packet[2]);
      return;
    }
    this.log(`unknown opcode 0x${op.toString(16)}`);
    this.reply(STATUS_ERR);
  }

  // Minimal text-CLI subset mirroring command_registry.c, enough to validate the
  // text round-trip on the bench. The real firmware reuses its full registry.
  private dispatchText(line: string): void {
    const tokens = line.split(/\s+/).filter(Boolean);
    const verb = tokens[0];
    if (verb === "version") {
      this.replyText("OK mock");
      return;
    }
    if (verb === "gpio") {
      const action = tokens[1];
      const pin = this.parsePin(tokens.slice(2));
      if (pin === undefined || !this.validPin(pin)) {
        this.replyText("ERR bad pin");
        return;
      }
      const g = this.gpio(pin);
      switch (action) {
        case "high":
          g.direction = "output";
          g.level = 1;
          this.gpioWrites++;
          this.log(`GPIO${pin} = HIGH`);
          this.replyText("OK 1");
          return;
        case "low":
          g.direction = "output";
          g.level = 0;
          this.gpioWrites++;
          this.log(`GPIO${pin} = LOW`);
          this.replyText("OK 0");
          return;
        case "read":
          this.replyText(`OK ${g.level}`);
          return;
        case "in":
          g.direction = "input";
          this.replyText("OK");
          return;
        case "out":
          g.direction = "output";
          this.replyText("OK");
          return;
        default:
          this.replyText("ERR unknown gpio action");
          return;
      }
    }
    this.log(`unknown text command: ${line}`);
    this.replyText("ERR unknown command");
  }

  /** Pin from a trailing positional ("4") or a --pin=4 flag. */
  private parsePin(args: string[]): number | undefined {
    for (const a of args) {
      const flag = a.match(/^--pin=(\d+)$/);
      if (flag) return Number(flag[1]);
      if (/^\d+$/.test(a)) return Number(a);
    }
    return undefined;
  }

  private validPin(pin: number): boolean {
    return Number.isInteger(pin) && pin >= 0 && pin <= 48;
  }

  private gpio(pin: number): GpioState {
    let s = this.gpios.get(pin);
    if (!s) {
      s = { direction: "input", level: 0 };
      this.gpios.set(pin, s);
    }
    return s;
  }

  private handleGpio(sub: number, pin: number): void {
    if (!Number.isInteger(pin) || pin < 0 || pin > 48) {
      this.reply(STATUS_ERR);
      return;
    }
    const g = this.gpio(pin);
    switch (sub) {
      case OP.EMW_GPIO_IN:
        g.direction = "input";
        this.reply(STATUS_OK);
        return;
      case OP.EMW_GPIO_OUT:
        g.direction = "output";
        this.reply(STATUS_OK);
        return;
      case OP.EMW_GPIO_HIGH:
        g.direction = "output";
        g.level = 1;
        this.gpioWrites++;
        this.log(`GPIO${pin} = HIGH`);
        this.reply(STATUS_OK, Uint8Array.of(1));
        return;
      case OP.EMW_GPIO_LOW:
        g.direction = "output";
        g.level = 0;
        this.gpioWrites++;
        this.log(`GPIO${pin} = LOW`);
        this.reply(STATUS_OK, Uint8Array.of(0));
        return;
      case OP.EMW_GPIO_READ:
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
