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
import { STATUS_OK } from "../protocol.ts";

export interface UiNode {
  type: string;
  props: Record<string, unknown>;
  children?: UiNode[];
}

export interface DeviceResponse {
  status: number;
  payload: Uint8Array;
}

export interface EngineOptions {
  /** Resolve an .emw module name (e.g. "emw-gpio") to its source. */
  loadModule: (name: string) => string;
  /**
   * Text-CLI transport — the single device-touching primitive. Send a CLI
   * command string ("gpio high 4") and resolve to the decoded response.
   * sendTextSync (worker, backed by SharedArrayBuffer + Atomics.wait) is
   * preferred so the canonical sync scripts (cc1101, rfid, rfm69, gpio.read)
   * run unchanged; sendText is the async fallback (e.g. the node bench).
   */
  sendText?: (cmd: string) => Promise<DeviceResponse>;
  sendTextSync?: (cmd: string) => DeviceResponse;
  /**
   * Bulk retransmission transport. Hand off a waveform buffer to be streamed to
   * the device (credit-paced on the main thread); onDone fires when the device
   * has clocked it all out. Wired by the worker host; absent on the node bench.
   */
  startTransmit?: (
    bytes: Uint8Array,
    opts: { pin: number; pwm?: boolean; freqHz?: number; dutyPercent?: number },
    onDone: (err?: string) => void,
  ) => void;
  /** Called whenever the script renders a new UI tree. */
  onRender?: (root: UiNode) => void;
  onLog?: (line: string) => void;
  boardType?: string;
  /**
   * Workspace file access backing the script-visible FS module (and
   * Sampler.saveBytesFile). Paths are workspace-relative ("signals/gate.raw").
   * Calls are synchronous from the script's point of view — the worker host
   * backs them with the SharedArrayBuffer fs transport while the main thread
   * talks to /api/files. Absent (node bench, no worker fs channel) the FS
   * binding degrades to inert stubs.
   */
  fs?: {
    readDir(path: string): string[];
    readBytes(path: string): Uint8Array;
    readText(path: string): string;
    writeBytes(path: string, bytes: Uint8Array): void;
    writeText(path: string, text: string): void;
    remove(path: string): void;
    ensureDir(path: string): void;
  };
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
    if (this.stopped) return;
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers.clear();
    // Release the device sampler if this script left it recording — otherwise
    // the firmware stays sampling_active and rejects the next `sample start`
    // (e.g. re-running the script mid-recording bricked Record until a manual
    // Stop). Best-effort: with the sync transport this blocks ~one round trip.
    if (this.samplerActive) {
      this.samplerActive = false;
      const sendText = this.opts.sendTextSync ?? this.opts.sendText;
      try {
        const r = sendText?.("sample stop");
        if (r instanceof Promise) r.catch(() => {});
      } catch {
        // link already gone — nothing to release
      }
    }
  }

  /** Feed a raw 18-byte stream lane from the device into the Sampler buffer. */
  feedStreamLane(lane: Uint8Array): void {
    if (!this.samplerActive) return;
    const cap = this.samplerMaxBytes > 0 ? this.samplerMaxBytes : Infinity;
    for (let i = 0; i < lane.length && this.samplerBuf.length < cap; i++) {
      this.samplerBuf.push(lane[i]);
    }
  }

  /** Snapshot of the captured sampler buffer (debug buffer bridge). */
  dumpSamplerBuffer(): Uint8Array {
    return new Uint8Array(this.samplerBuf);
  }

  /** Replace the sampler buffer and refresh the live view (debug buffer bridge).
   * Re-emits the last render so a plot bound to the buffer redraws immediately. */
  loadSamplerBuffer(bytes: Uint8Array): void {
    this.samplerBuf = Array.from(bytes);
    if (this.latestRoot) this.opts.onRender?.(this.latestRoot);
  }

  /**
   * Bin the captured sampler buffer (1 bit per sample, LSB-first) into a
   * 0/255 square-wave plot over [xMin, xMax]. This is the web-side equivalent
   * of the native "samplerBits" Plot data source. When the range spans more
   * samples than bins, each bin reports high if ANY sample in it is high, so
   * narrow pulses survive downsampling.
   */
  buildSamplerPlot(xMin: number, xMax: number, bins: number): {
    xMin: number;
    xMax: number;
    dataX: number[];
    dataY: number[];
  } {
    const totalBits = this.samplerBuf.length * 8;
    let lo = Math.max(0, Math.floor(isFinite(xMin) ? xMin : 0));
    let hi = Math.min(totalBits, Math.ceil(isFinite(xMax) ? xMax : totalBits));
    if (!(hi > lo)) { lo = 0; hi = totalBits; }

    const dataX: number[] = [];
    const dataY: number[] = [];
    const span = hi - lo;
    if (span <= 0) return { xMin: lo, xMax: hi, dataX, dataY };

    const n = Math.max(1, Math.min(Math.floor(bins) || 400, 6000));
    const bitAt = (k: number): number => (this.samplerBuf[k >> 3] >> (k & 7)) & 1;
    const step = span / n;

    if (step <= 1) {
      for (let k = lo; k < hi; k++) {
        dataX.push(k);
        dataY.push(bitAt(k) ? 255 : 0);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const a = lo + Math.floor(i * step);
        const b = Math.min(hi, lo + Math.floor((i + 1) * step));
        let high = 0;
        for (let k = a; k < b; k++) { if (bitAt(k)) { high = 1; break; } }
        dataX.push(a);
        dataY.push(high ? 255 : 0);
      }
    }
    return { xMin: lo, xMax: hi, dataX, dataY };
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
    ];
    const paramValues = [
      moduleObj,
      moduleObj.exports,
      this.require,
      ...Object.values(bridge),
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
    // Prefer the synchronous text transport; `await` on a sync value is a no-op,
    // so this works whether sendTextSync (worker) or sendText (async) is set.
    const sendText = this.opts.sendTextSync ?? this.opts.sendText;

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

      if (!sendText) throw new Error("Sampler.start: no text transport configured");
      void tickUs; // the `sample start` text verb takes only --pin; period is firmware-default
      // The firmware rejects `sample start` while a previous session is still
      // sampling (a killed worker or closed panel can leave it that way), so
      // clear that state first — Record must be idempotent.
      try {
        await sendText("sample stop");
      } catch {
        // ignore — starting is what matters
      }
      const resp = await sendText(`sample start --pin=${pin}`);
      if (resp.status !== STATUS_OK) {
        this.samplerActive = false;
        throw new Error("Sampler.start: device returned error");
      }
      return { id: "1" };
    };

    const stop = async (recordId: unknown): Promise<void> => {
      void recordId;
      this.samplerActive = false;
      if (sendText) await sendText("sample stop");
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

    const transmitBufferStart = (bytes: Uint8Array | number[], opts2: {
      pin: number;
      dutyPercent?: number;
      freqHz?: number;
      tickUs?: number;
      onDone?: () => void;
    }): void => {
      const startTx = this.opts.startTransmit;
      if (!startTx) {
        throw new Error("Sampler.transmitBufferStart: no transmit transport configured");
      }
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      // The sampler replays through the carrier (IR / OOK), matching the legacy
      // transmit path; freq/duty default firmware-side when unset.
      startTx(
        data,
        { pin: opts2.pin & 0xff, pwm: true, freqHz: opts2.freqHz, dutyPercent: opts2.dutyPercent },
        (err) => {
          if (err) this.log(`transmit error: ${err}`);
          if (opts2.onDone) opts2.onDone();
        },
      );
    };

    const saveBytesFile = (path: string): void => {
      const fs = this.opts.fs;
      if (!fs) throw new Error("Sampler.saveBytesFile: FS not available on this runtime");
      fs.writeBytes(path, new Uint8Array(this.samplerBuf));
    };

    const buildSignedRawTimings = (opts2: { samplePeriodUs?: number }): string => {
      const periodUs = opts2?.samplePeriodUs ?? 10;
      const bits: number[] = [];
      for (const byte of this.samplerBuf) {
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
    const fs = this.opts.fs;
    if (!fs) {
      // No workspace access (node bench): inert stubs. appDataDir "" makes the
      // canonical scripts' file sections no-op cleanly.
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
    return {
      // Scripts' app-data folder maps to the workspace signals/ directory, so
      // sampler.emw's signalsDir() lands where the SignalPicker looks.
      appDataDir: () => "signals",
      ensureDir: (path: string) => fs.ensureDir(String(path)),
      readDir: (path: string) => fs.readDir(String(path)),
      join: (a: string, b: string) => (a ? a + "/" + b : b),
      readBytes: (path: string) => fs.readBytes(String(path)),
      readText: (path: string) => fs.readText(String(path)),
      writeText: (path: string, text: string) => fs.writeText(String(path), String(text)),
      remove: (path: string) => fs.remove(String(path)),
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

    const toBytes = (resp: DeviceResponse): Uint8Array => {
      const out = new Uint8Array(1 + resp.payload.length);
      out[0] = resp.status;
      out.set(resp.payload, 1);
      return out;
    };
    // __emwSendText: the single device-touching primitive. With a synchronous
    // transport (worker) it blocks and returns [status, ...payload] bytes inline
    // so sync scripts work unchanged; otherwise it returns a Promise (node bench).
    const sendTextSync = this.opts.sendTextSync;
    const sendTextAsync = this.opts.sendText;
    const sendText = sendTextSync
      ? (cmd: string, timeoutMs?: number): Uint8Array => {
          void timeoutMs;
          return toBytes(sendTextSync(cmd));
        }
      : async (cmd: string, timeoutMs?: number): Promise<Uint8Array> => {
          void timeoutMs;
          if (!sendTextAsync) throw new Error("no text transport configured");
          return toBytes(await sendTextAsync(cmd));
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
      __emwSendText: sendText,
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
