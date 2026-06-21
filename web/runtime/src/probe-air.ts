/*
 * Bring-up probe: act as the /app peer against a real EMWaver Air over the
 * relay, drive a blink-style gpio sequence as typed control frames, and print
 * each reply with its round-trip latency. A no-browser way to confirm the
 * firmware responds over the relay.
 *
 *   RELAY_URL=ws://<relay-host>:3922 DEVICE_ID=air-<mac> node src/probe-air.ts
 */
export {}; // module scope so top-level names don't clash with probe-tx.ts
// Uses the global WebSocket (Node >= 22), same as app-client.ts / mock-device.ts.
const url = process.env.RELAY_URL ?? "ws://127.0.0.1:3922";
const id = process.env.DEVICE_ID ?? "bench-air";
const PIN = Number(process.env.PIN ?? 2);

const MODE = process.env.PROBE ?? "binary"; // "binary" | "text"

function gpioFrame(sub: number, pin: number): Uint8Array {
  const f = new Uint8Array(1 + 18);
  f[0] = 0x01;
  f[1] = 0x10;
  f[2] = sub;
  f[3] = pin;
  return f;
}

function textFrame(cmd: string): Uint8Array {
  const body = new TextEncoder().encode(cmd);
  const f = new Uint8Array(1 + body.length);
  f[0] = 0x03;
  f.set(body, 1);
  return f;
}

const ws = new WebSocket(`${url}/app?id=${encodeURIComponent(id)}`);
ws.binaryType = "arraybuffer";

// Blink-style sequence. Send next only after the previous reply lands, measuring
// round-trip latency — exactly how the engine's serialized sendPacket drives it.
const binSeq: Array<[string, number]> = [
  ["out", 0x01],
  ["high", 0x03],
  ["low", 0x04],
  ["high", 0x03],
  ["low", 0x04],
];
const textSeq: string[] = [
  "version",
  `gpio out --pin=${PIN}`,
  `gpio high --pin=${PIN}`,
  `gpio read --pin=${PIN}`,
  `gpio low --pin=${PIN}`,
  `adc read --pin=${PIN}`,
  "spi xfer --cs=4 --rx=1 --tx=00", // Phase C: must dispatch, not "ERR unsupported signature"
];
const seqLen = MODE === "text" ? textSeq.length : binSeq.length;
let i = 0;
let sentAt = 0;

function sendNext(): void {
  if (i >= seqLen) {
    console.log(`[probe] ${MODE} sequence complete — firmware round-trips fine`);
    ws.close();
    process.exit(0);
  }
  sentAt = Date.now();
  if (MODE === "text") {
    console.log(`[probe] -> ${textSeq[i]}`);
    ws.send(textFrame(textSeq[i]));
  } else {
    const [name, sub] = binSeq[i];
    console.log(`[probe] -> gpio ${name} ${PIN}`);
    ws.send(gpioFrame(sub, PIN));
  }
}

ws.addEventListener("open", () => console.log(`[probe] connected to ${url} as /app id=${id}`));
ws.addEventListener("message", (ev: MessageEvent) => {
  if (typeof ev.data === "string") {
    console.log(`[probe] control: ${ev.data}`);
    try {
      if (JSON.parse(ev.data).type === "paired") sendNext();
    } catch {}
    return;
  }
  const bytes = new Uint8Array(ev.data as ArrayBuffer);
  const dt = Date.now() - sentAt;
  const type = bytes[0];
  const payload = bytes.subarray(1);
  if (type === 0x03) {
    console.log(`[probe] <- (${dt}ms) text: "${new TextDecoder().decode(payload)}"`);
  } else {
    console.log(`[probe] <- (${dt}ms) ${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ")}`);
  }
  i++;
  sendNext();
});
ws.addEventListener("error", () => console.error("[probe] error"));

setTimeout(() => {
  console.log("[probe] TIMEOUT — did not complete sequence");
  ws.close();
  process.exit(1);
}, 15000);
