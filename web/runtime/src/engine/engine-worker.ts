/// <reference lib="webworker" />
/*
 * Engine worker — runs the .emw engine off the main thread so __emwSendPacket
 * can block (Atomics.wait) for a synchronous device reply. The main thread owns
 * the WebSocket relay and fulfills each request over the SharedArrayBuffer.
 *
 * Messages in:  init | run | event | stream | tx-done | dump-buffer | load-buffer
 * Messages out: tx-text | tx-start | render | log | buffer (debug bridge)
 */

import { Engine, type UiNode, type DeviceResponse } from "./runtime.ts";
import { EMW_MODULE_SOURCES } from "../../../lib/emwaver/emwModuleSources.ts";
import { armRequest, awaitResponse, controlView, dataView } from "./sync-transport.ts";

type Handler = (arg?: unknown) => void;

// Renderer event name -> the .emw prop that carries its handler.
const EVENT_PROPS: Record<string, string[]> = {
  tap: ["onTap"],
  change: ["onChange"],
  select: ["onSelect"],
  submit: ["onSubmit"],
  viewport: ["onViewport", "onViewportChange"],
};

interface SerializedNode {
  type: string;
  props: Record<string, unknown>;
  children?: SerializedNode[];
  __id: number;
  __events: string[];
}

let ctl: Int32Array | null = null;
let data: Uint8Array | null = null;
let engine: Engine | null = null;
let boardType = "esp32s3";
let handlers = new Map<number, Record<string, Handler>>();
// Pending retransmissions: id -> onDone. The main thread owns the credit-paced
// send and posts tx-done when the device has clocked out the whole buffer.
let txSessions = new Map<number, (err?: string) => void>();
let txSeq = 0;

const post = (msg: unknown, transfer?: Transferable[]) =>
  (self as unknown as Worker).postMessage(msg, transfer ?? []);

// Surface any uncaught failure to the main thread with a readable message,
// instead of a bare "worker crashed" ErrorEvent.
self.addEventListener("error", (e) => {
  const ev = e as ErrorEvent;
  post({
    type: "error",
    message: `worker error: ${ev.message || ev.error} @ ${ev.filename}:${ev.lineno}:${ev.colno}`,
  });
});
self.addEventListener("unhandledrejection", (e) => {
  const reason = (e as PromiseRejectionEvent).reason;
  post({ type: "error", message: `worker rejection: ${reason?.message ?? reason}` });
});

// Synchronous transport: post the command string; the main thread sends it as a
// control-text frame and writes the decoded [status, payload] reply back, then
// Atomics.wait unblocks here so sync scripts get the reply inline.
function sendTextSync(cmd: string): DeviceResponse {
  if (!ctl || !data) throw new Error("transport not initialized");
  armRequest(ctl);
  post({ type: "tx-text", text: cmd });
  return awaitResponse(ctl, data);
}

// Hand a waveform buffer to the main thread for credit-paced streaming. We copy
// before transferring so the script's own buffer stays valid.
function startTransmit(
  bytes: Uint8Array,
  opts: { pin: number; pwm?: boolean; freqHz?: number; dutyPercent?: number },
  onDone: (err?: string) => void,
): void {
  const id = ++txSeq;
  txSessions.set(id, onDone);
  const copy = bytes.slice();
  post({ type: "tx-start", id, bytes: copy, opts }, [copy.buffer]);
}

// Strip functions from the UI tree, assign stable ids, and record which events
// each node handles so the main-thread renderer can dispatch back to us.
function serialize(node: UiNode, counter: { n: number }): SerializedNode {
  const id = counter.n++;
  const props = node.props ?? {};
  const outProps: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    if (typeof value !== "function") outProps[key] = value;
  }

  const events: string[] = [];
  const nodeHandlers: Record<string, Handler> = {};
  for (const [event, propNames] of Object.entries(EVENT_PROPS)) {
    for (const propName of propNames) {
      const fn = props[propName];
      if (typeof fn === "function") {
        events.push(event);
        nodeHandlers[event] = fn as Handler;
        break;
      }
    }
  }
  if (events.length) handlers.set(id, nodeHandlers);

  // The browser has no native sampler Plot widget; bin the buffer here.
  if (node.type === "plot" && outProps.source === "samplerBits" && engine) {
    outProps.__plotData = engine.buildSamplerPlot(
      Number(outProps.xMin ?? 0),
      Number(outProps.xMax ?? 1),
      Number(outProps.bins ?? 400),
    );
  }

  const children = node.children?.map((child) => serialize(child, counter));
  return { type: node.type, props: outProps, children, __id: id, __events: events };
}

// Run a script. When `body` is provided it is the live editor buffer (a user
// file or an edited built-in) and runs verbatim; otherwise `name` resolves to a
// bundled entry script. Either way, imports still resolve from the bundled
// EMW_MODULE_SOURCES so the emw-* libraries are always available.
function runScript(name: string, body?: string): void {
  engine?.stop();
  handlers = new Map();
  txSessions = new Map();
  const src = body != null ? body : EMW_MODULE_SOURCES[name];
  if (src == null) {
    post({ type: "error", message: `unknown .emw script: ${name}` });
    return;
  }
  engine = new Engine({
    loadModule: (modName) => {
      const moduleSrc = EMW_MODULE_SOURCES[modName];
      if (moduleSrc == null) throw new Error(`unknown .emw module: ${modName}`);
      return moduleSrc;
    },
    sendTextSync,
    startTransmit,
    boardType,
    onRender: (root) => {
      handlers = new Map();
      post({ type: "render", root: serialize(root, { n: 0 }) });
    },
    onLog: (line) => post({ type: "log", line }),
  });
  try {
    engine.run(src);
  } catch (e) {
    post({ type: "error", message: e instanceof Error ? e.message : String(e) });
  }
}

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data as Record<string, unknown>;
  try {
    switch (msg.type) {
      case "init": {
        const sab = msg.sab as SharedArrayBuffer;
        ctl = controlView(sab);
        data = dataView(sab);
        if (typeof msg.boardType === "string") boardType = msg.boardType;
        break;
      }
      case "run":
        runScript(String(msg.script), typeof msg.body === "string" ? msg.body : undefined);
        break;
      case "event": {
        const handler = handlers.get(Number(msg.id))?.[String(msg.event)];
        if (handler) handler(msg.value);
        break;
      }
      case "stream":
        engine?.feedStreamLane(msg.lane as Uint8Array);
        break;
      case "dump-buffer": {
        // Debug buffer bridge: hand the captured sampler buffer to main, which
        // mirrors it to the dev-only /api/debug/buffer route.
        const bytes = engine?.dumpSamplerBuffer() ?? new Uint8Array();
        post({ type: "buffer", bytes }, [bytes.buffer]);
        break;
      }
      case "load-buffer":
        // Debug buffer bridge: load a buffer pushed in via the route and refresh.
        engine?.loadSamplerBuffer(msg.bytes as Uint8Array);
        break;
      case "tx-done": {
        const cb = txSessions.get(Number(msg.id));
        txSessions.delete(Number(msg.id));
        if (cb) cb(typeof msg.error === "string" ? msg.error : undefined);
        break;
      }
      case "stop":
        engine?.stop();
        engine = null;
        txSessions = new Map();
        break;
    }
  } catch (e) {
    post({
      type: "error",
      message: `worker ${String(msg.type)} failed: ${
        e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e)
      }`,
    });
  }
};
