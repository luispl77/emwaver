/*
 * EMWaver .emw engine — the browser runtime for the canonical scripts.
 *
 * Mirrors the per-platform ScriptEngine: a tiny CommonJS module system whose
 * leaves are the .emw bootstrap modules (emw-jsx, emw-ui, emw-gpio, emw-protocol,
 * ...), bottoming out at a native bridge the platform provides. The single
 * device-touching primitive is __emwSendPacket(packet, timeoutMs); here it is
 * wired to the outbound-wss transport (AppClient.sendPacket), so the SAME
 * scripts that run on the native apps run in the browser against an EMWaver Air.
 *
 * The UI layer (__emwJSX / __emwUI / __emwRender) builds a plain node tree
 * ({ type, props, children }); a host renderer (React in the browser, the bench
 * here) turns it into a view and dispatches events back into the script.
 */

import { transpile } from "./transpiler.ts";
import { EMW_OPCODES } from "../opcodes.ts";
import { STATUS_OK } from "../protocol.ts";

export interface UiNode {
  type: string;
  props: Record<string, unknown>;
  children?: UiNode[];
}

export interface EngineOptions {
  /** Resolve an .emw module name (e.g. "emw-gpio") to its source. */
  loadModule: (name: string) => string;
  /** Send a binary command packet to the device; resolves to [status, ...payload]. */
  sendPacket: (packet: Uint8Array) => Promise<{ status: number; payload: Uint8Array }>;
  /** Called whenever the script renders a new UI tree. */
  onRender?: (root: UiNode) => void;
  onLog?: (line: string) => void;
  boardType?: string;
}
interface ModuleRecord {
  exports: Record<string, unknown>;
  loaded: boolean;
}

function uiNode(type: string, props?: Record<string, unknown>): UiNode {
  const raw = Array.isArray(props?.children) ? (props!.children as unknown[]) : undefined;
  const children = raw
    ? (raw.filter((c) => c !== null && c !== undefined && c !== false) as UiNode[])
    : undefined;
  const rest = { ...(props ?? {}) };
  delete (rest as Record<string, unknown>).children;
  return { type, props: rest, children };
}

const UI_FACTORY_NAMES = [
  "column", "row", "card", "text", "button", "tile", "slider", "logViewer",
  "scroll", "textField", "textEditor", "picker", "toggle", "grid", "plot",
  "modal", "spacer", "divider", "progress", "buffer",
];

export class Engine {
  private readonly modules = new Map<string, ModuleRecord>();
  private readonly timers = new Set<ReturnType<typeof setInterval>>();
  private readonly opts: EngineOptions;
  private readonly log: (line: string) => void;
  private latestRoot: UiNode | null = null;
  private stopped = false;
  private samplerBuf: number[] = [];
  private samplerMaxBytes = 0;
  private samplerActive = false;

  constructor(opts: EngineOptions) {
    this.opts = opts;
    this.log = opts.onLog ?? (() => {});
  }

  get root(): UiNode | null {
    return this.latestRoot;
  }

  /** Run a top-level script (its source, not a module name). */
  run(source: string): void {
    this.evaluate("<entry>", source, { exports: {}, loaded: false });
  }

  /** Stop all timers started by every(); call when unmounting the script. */
  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers.clear();
  }

  /** Feed a raw 18-byte stream lane from the device into the Sampler buffer. */
  feedStreamLane(lane: Uint8Array): void {
    if (!this.samplerActive) return;
    const cap = this.samplerMaxBytes > 0 ? this.samplerMaxBytes : Infinity;
    for (let i = 0; i < lane.length && this.samplerBuf.length < cap; i++) {
      this.samplerBuf.push(lane[i]);
    }
  }

  private require = (name: string): Record<string, unknown> => {
    const cached = this.modules.get(name);
    if (cached?.loaded) return cached.exports;
    const record: ModuleRecord = cached ?? { exports: {}, loaded: false };
    this.modules.set(name, record);
    const source = this.opts.loadModule(name);
    this.evaluate(name, source, record);
    record.loaded = true;
    return record.exports;
  };

  private evaluate(name: string, source: string, record: ModuleRecord): void {
    const code = transpile(stripNumericSeparators(source));
    const moduleObj = { exports: record.exports };

    const bridge = this.makeBridge();
    const paramNames = [
      "module",
      "exports",
      "require",
      ...Object.keys(bridge),
      ...Object.keys(EMW_OPCODES),
    ];
    const paramValues = [
      moduleObj,
      moduleObj.exports,
      this.require,
      ...Object.values(bridge),
      ...Object.values(EMW_OPCODES),
    ];

    try {
      // eslint-disable-next-line no-new-func
      const fn = new Function(...paramNames, code);
      fn(...paramValues);
    } catch (e) {
      throw new Error(`error evaluating ${name}: ${e instanceof Error ? e.message : e}`);
    }
    record.exports = moduleObj.exports as Record<string, unknown>;
  }

  private makeSamplerBinding(): Record<string, unknown> {
    const sendPacket = this.opts.sendPacket;

    const start = async (opts: {
      pin: number;
      clearBefore?: boolean;
      periodUs?: number;
      maxBytes?: number;
    }): Promise<{ id: string }> => {
      const pin = opts.pin & 0xff;
      const tickUs = (opts.periodUs ?? 10) & 0xff;
      const maxBytes = opts.maxBytes ?? 0;

      if (opts.clearBefore) {
        this.samplerBuf = [];
      }
      this.samplerMaxBytes = maxBytes;
      this.samplerActive = true;

      const pkt = new Uint8Array([EMW_OPCODES.EMW_OP_SAMPLE, EMW_OPCODES.EMW_SAMPLE_START, pin, tickUs]);
      const resp = await sendPacket(pkt);
      if (resp.status !== STATUS_OK) {
        this.samplerActive = false;
        throw new Error("Sampler.start: device returned error");
      }
      return { id: "1" };
    };

    const stop = async (recordId: unknown): Promise<void> => {
      void recordId;
      this.samplerActive = false;
      const pkt = new Uint8Array([EMW_OPCODES.EMW_OP_SAMPLE, EMW_OPCODES.EMW_SAMPLE_STOP]);
      await sendPacket(pkt);
    };

    const getBytes = (): Uint8Array => {
      return new Uint8Array(this.samplerBuf);
    };

    const setBytes = (bytes: Uint8Array | number[]): void => {
      const arr = bytes instanceof Uint8Array ? Array.from(bytes) : bytes;
      this.samplerBuf = arr.slice();
    };

    const lenBytes = (): number => {
      return this.samplerBuf.length;
    };

    const clear = (): void => {
      this.samplerBuf = [];
    };

    const sliceBytes = (start: number, end: number): Uint8Array => {
      return new Uint8Array(this.samplerBuf.slice(start, end));
    };

    const transmitBufferStart = (_bytes: Uint8Array, _opts2: {
      pin: number;
      dutyPercent?: number;
      freqHz?: number;
      tickUs?: number;
      onDone?: () => void;
    }): void => {
      throw new Error("Sampler.transmitBufferStart: retransmit not yet supported on web runtime");
    };

    const saveBytesFile = (_path: string): void => {
      throw new Error("Sampler.saveBytesFile: FS not available on web runtime");
    };

    const buildSignedRawTimings = (opts2: { samplePeriodUs?: number }): string => {
      const periodUs = opts2?.samplePeriodUs ?? 10;
      const bits: number[] = [];
      for (const byte of engine.samplerBuf) {
        for (let b = 0; b < 8; b++) {
          bits.push((byte >> b) & 1);
        }
      }
      const pulses: number[] = [];
      if (bits.length === 0) return "";
      let current = bits[0];
      let run = 1;
      for (let i = 1; i < bits.length; i++) {
        if (bits[i] === current) {
          run++;
        } else {
          pulses.push(current ? run * periodUs : -(run * periodUs));
          current = bits[i];
          run = 1;
        }
      }
      pulses.push(current ? run * periodUs : -(run * periodUs));
      return pulses.join(" ");
    };

    return {
      start,
      stop,
      getBytes,
      setBytes,
      lenBytes,
      clear,
      sliceBytes,
      transmitBufferStart,
      saveBytesFile,
      buildSignedRawTimings,
    };
  }

  private makeFsBinding(): Record<string, unknown> {
    return {
      appDataDir: () => "",
      ensureDir: () => {},
      readDir: () => [],
      join: (a: string, b: string) => (a ? a + "/" + b : b),
      readBytes: () => new Uint8Array(),
      readText: () => "",
      writeText: () => {},
      remove: () => {},
    };
  }

  private makeBridge(): Record<string, unknown> {    const ui: Record<string, (props?: Record<string, unknown>) => UiNode> = {};
    for (const fname of UI_FACTORY_NAMES) ui[fname] = (props) => uiNode(fname, props);

    const jsx = {
      h: (tag: unknown, props: Record<string, unknown> | null, ...children: unknown[]): UiNode => {
        const p: Record<string, unknown> = { ...(props ?? {}) };
        if (children.length) p.children = children;
        if (typeof tag === "function") return (tag as (props: Record<string, unknown>) => UiNode)(p);
        return uiNode(String(tag), p);
      },
    };

    const render = (node: UiNode): void => {
      this.latestRoot = node;
      this.opts.onRender?.(node);
    };

    const sendPacket = async (packet: Uint8Array, timeoutMs?: number): Promise<Uint8Array> => {
      void timeoutMs;
      const resp = await this.opts.sendPacket(packet);
      const out = new Uint8Array(1 + resp.payload.length);
      out[0] = resp.status;
      out.set(resp.payload, 1);
      return out;
    };

    const every = (ms: number, fn: () => void): { stop: () => void } => {
      if (this.stopped) return { stop: () => {} };
      const handle = setInterval(() => {
        try {
          fn();
        } catch (e) {
          this.log(`every() callback error: ${e instanceof Error ? e.message : e}`);
        }
      }, Math.max(1, ms));
      this.timers.add(handle);
      return {
        stop: () => {
          clearInterval(handle);
          this.timers.delete(handle);
        },
      };
    };

    const device = {
      boardType: () => this.opts.boardType ?? "esp32s3",
      name: () => "EMWaver Air",
    };

    const sampler = this.makeSamplerBinding();
    const fs = this.makeFsBinding();

    return {
      __emwJSX: jsx,
      __emwRender: render,
      __emwUI: ui,
      __emwSendPacket: sendPacket,
      __emwPayload: (resp: Uint8Array) => resp.subarray(1),
      __emwAssertOk: (resp: Uint8Array) => {
        if (!resp || resp[0] !== STATUS_OK) throw new Error("device returned error status");
        return resp;
      },
      __emwWriteU16LE: (out: Uint8Array, offset: number, value: number) => {
        out[offset] = value & 0xff;
        out[offset + 1] = (value >> 8) & 0xff;
        return offset + 2;
      },
      __emwWriteU32LE: (out: Uint8Array, offset: number, value: number) => {
        out[offset] = value & 0xff;
        out[offset + 1] = (value >> 8) & 0xff;
        out[offset + 2] = (value >> 16) & 0xff;
        out[offset + 3] = (value >> 24) & 0xff;
        return offset + 4;
      },
      every,
      device,
      console,
      Sampler: sampler,
      SamplerSignals: {},
      FS: fs,
    };
  }
}

function stripNumericSeparators(source: string): string {
  // Some JS engines reject 26_000_000; the native engines strip these too.
  return String(source).replace(/(\d)_(?=\d)/g, "$1");
}

/** Walk a rendered UI tree and return the first node matching a predicate. */
export function findNode(root: UiNode | null, pred: (n: UiNode) => boolean): UiNode | null {
  if (!root) return null;
  if (pred(root)) return root;
  for (const child of root.children ?? []) {
    const found = findNode(child, pred);
    if (found) return found;
  }
  return null;
}
