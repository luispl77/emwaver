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
  hasCommand,
  encodeResponse,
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
    const sysex = new Uint8Array(data as ArrayBuffer);
    const frame = decodeSuperframe(sysex);
    if (!frame) {
      this.log("dropped malformed superframe");
      return;
    }
    if (!hasCommand(frame)) return; // stream-only frame, nothing for blink
    this.dispatch(readCommandLane(frame));
  }

  private reply(status: number, payload?: Uint8Array): void {
    this.ws?.send(encodeResponse(status, payload));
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
