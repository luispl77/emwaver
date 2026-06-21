/*
 * Bring-up probe for AIR retransmission: act as the /app peer over the relay,
 * arm `transmit start`, then stream a known N-KiB pattern as tx-data (0x04)
 * frames paced by the device's tx-credit (0x05) frames, and verify the device
 * clocks the whole buffer out (cumulative consumed reaches N) without the credit
 * window ever overflowing the ring. A no-browser check of the firmware TX path.
 *
 *   RELAY_URL=ws://127.0.0.1:3922 DEVICE_ID=air-<mac> PIN=5 BYTES=8192 \
 *     node src/probe-tx.ts
 */
export {}; // make this a module so its top-level names don't clash with probe-air.ts

const url = process.env.RELAY_URL ?? "ws://127.0.0.1:3922";
const id = process.env.DEVICE_ID ?? "bench-air";
const PIN = Number(process.env.PIN ?? 5);
const CHUNK = Number(process.env.CHUNK ?? 1024);
const PWM = (process.env.PWM ?? "1") !== "0"; // PWM=0 -> raw GPIO (visible square wave)
const FREQ = Number(process.env.FREQ ?? 38000);
const DUTY = Number(process.env.DUTY ?? 50);
const PATTERN = process.env.PATTERN ?? "counter"; // "counter" | "square"
// Square wave: at the 10us tick, 1 bit = 10us, so 1 s high = 12500 bytes of 0xFF.
const SECONDS = Number(process.env.SECONDS ?? 1); // half-period, seconds
const CYCLES = Number(process.env.CYCLES ?? 3);
const HALF = Math.round((SECONDS * 1_000_000) / 10 / 8); // bytes per half-period

const enc = new TextEncoder();
const dec = new TextDecoder();

function textFrame(cmd: string): Uint8Array {
  const body = enc.encode(cmd);
  const f = new Uint8Array(1 + body.length);
  f[0] = 0x03;
  f.set(body, 1);
  return f;
}
function txDataFrame(bytes: Uint8Array): Uint8Array {
  const f = new Uint8Array(1 + bytes.length);
  f[0] = 0x04;
  f.set(bytes, 1);
  return f;
}

// Build the waveform: a file payload (e.g. a captured IR buffer), a counter
// ramp (loopback-comparable), or a slow square wave you can watch on an LED.
let payload: Uint8Array;
const FILE = process.env.FILE;
const REPEAT = Number(process.env.REPEAT ?? 1);
if (FILE) {
  const { readFileSync } = await import("node:fs");
  const one = new Uint8Array(readFileSync(FILE));
  payload = new Uint8Array(one.length * REPEAT);
  for (let r = 0; r < REPEAT; r++) payload.set(one, r * one.length);
} else if (PATTERN === "square") {
  payload = new Uint8Array(HALF * 2 * CYCLES);
  for (let c = 0; c < CYCLES; c++) {
    payload.fill(0xff, (2 * c) * HALF, (2 * c + 1) * HALF); // high half
    // low half stays 0x00
  }
} else {
  const total = Number(process.env.BYTES ?? 8192);
  payload = new Uint8Array(total);
  for (let i = 0; i < total; i++) payload[i] = i & 0xff;
}
const TOTAL = payload.length;

const ws = new WebSocket(`${url}/app?id=${encodeURIComponent(id)}`);
ws.binaryType = "arraybuffer";

let ringsize = 0;
let sent = 0;
let consumed = 0;
let maxInflight = 0;
let started = false;
let startedAt = 0;
const pendingText: Array<(line: string) => void> = [];

function sendText(cmd: string): Promise<string> {
  return new Promise((resolve) => {
    pendingText.push(resolve);
    ws.send(textFrame(cmd));
  });
}

function pump(): void {
  while (sent < TOTAL) {
    const windowSpace = consumed + ringsize - sent;
    if (windowSpace <= 0) break;
    const len = Math.min(CHUNK, TOTAL - sent, windowSpace);
    ws.send(txDataFrame(payload.subarray(sent, sent + len)));
    sent += len;
  }
  maxInflight = Math.max(maxInflight, sent - consumed);
}

async function run(): Promise<void> {
  const startCmd = `transmit start --pin=${PIN}` + (PWM ? ` --pwm --freq=${FREQ} --duty=${DUTY}` : "");
  console.log(`[probe-tx] ${startCmd} (${PATTERN}, ${TOTAL} bytes)`);
  const line = await sendText(startCmd);
  if (!(line === "OK" || line.startsWith("OK "))) {
    console.error(`[probe-tx] transmit start failed: "${line}"`);
    process.exit(1);
  }
  const hex = line.slice(2).trim().split(/\s+/).filter(Boolean);
  ringsize = hex.length >= 2 ? parseInt(hex[0], 16) | (parseInt(hex[1], 16) << 8) : 0;
  console.log(`[probe-tx] transmit start -> ring ${ringsize} bytes; streaming ${TOTAL} bytes`);
  if (ringsize <= 0) {
    console.error("[probe-tx] device did not report a ring size");
    process.exit(1);
  }
  started = true;
  startedAt = Date.now();
  pump();
}

ws.addEventListener("open", () => console.log(`[probe-tx] connected as /app id=${id}`));
ws.addEventListener("message", (ev: MessageEvent) => {
  if (typeof ev.data === "string") {
    try {
      if (JSON.parse(ev.data).type === "paired") void run();
    } catch {}
    return;
  }
  const b = new Uint8Array(ev.data as ArrayBuffer);
  const type = b[0];
  const payloadBytes = b.subarray(1);
  if (type === 0x03) {
    const resolve = pendingText.shift();
    if (resolve) resolve(dec.decode(payloadBytes));
    return;
  }
  if (type === 0x05) {
    consumed =
      (payloadBytes[0] | (payloadBytes[1] << 8) | (payloadBytes[2] << 16) | (payloadBytes[3] << 24)) >>> 0;
    if (sent - consumed > ringsize) {
      console.error(`[probe-tx] OVERFLOW: inflight ${sent - consumed} > ring ${ringsize}`);
      process.exit(1);
    }
    if (consumed >= TOTAL) {
      const dt = Date.now() - startedAt;
      const rate = ((TOTAL / dt) * 1000) / 1024;
      console.log(
        `[probe-tx] DONE: consumed ${consumed}/${TOTAL} in ${dt}ms (${rate.toFixed(1)} KiB/s), ` +
          `max inflight ${maxInflight}/${ringsize} — no overflow, no underrun stall`,
      );
      void sendText("transmit stop").then(() => {
        ws.close();
        process.exit(0);
      });
      return;
    }
    pump();
  }
});
ws.addEventListener("error", () => {
  console.error("[probe-tx] ws error");
  process.exit(1);
});

setTimeout(() => {
  console.error(
    `[probe-tx] TIMEOUT: started=${started} sent=${sent} consumed=${consumed} ring=${ringsize}`,
  );
  process.exit(1);
}, 60000);
