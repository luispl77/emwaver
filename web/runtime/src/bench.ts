/*
 * End-to-end bench for the EMWaver Air link — no hardware required.
 *
 * Spins up the relay, a mock EMWaver Air, and an app client in one process,
 * then drives the same GPIO sequence blink.emw drives:
 *   gpio out 2  ->  gpio high 2  ->  gpio low 2  -> ... (a few blink cycles)
 *
 * Asserts every reply is OK and that the device's modeled pin actually toggled.
 * This proves the full path:  app -> relay -> device -> relay -> app.
 *
 * Run:  node src/bench.ts
 */

import { startRelay } from "./relay.ts";
import { MockDevice } from "./mock-device.ts";
import { AppClient } from "./app-client.ts";
import { EMW_OPCODES as OP } from "./opcodes.ts";

const PIN = 2;
const CYCLES = 3;

const gpioOut = (pin: number) => Uint8Array.of(OP.EMW_OP_GPIO, OP.EMW_GPIO_OUT, pin);
const gpioHigh = (pin: number) => Uint8Array.of(OP.EMW_OP_GPIO, OP.EMW_GPIO_HIGH, pin);
const gpioLow = (pin: number) => Uint8Array.of(OP.EMW_OP_GPIO, OP.EMW_GPIO_LOW, pin);

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

async function main(): Promise<void> {
  const relay = await startRelay(0); // ephemeral port
  const url = `ws://127.0.0.1:${relay.port}`;
  const id = "bench-air";
  console.log(`[bench] relay up on ${url}`);

  const device = new MockDevice({ url, id, onLog: (l) => console.log(`[device] ${l}`) });
  const app = new AppClient({ url, id, onLog: (l) => console.log(`[app] ${l}`) });

  await device.connect();
  await app.connect();
  await app.waitForPaired();
  console.log("[bench] paired");

  const outResp = await app.sendPacket(gpioOut(PIN));
  assert(outResp.ok, "gpio out should be OK");

  for (let i = 0; i < CYCLES; i++) {
    const hi = await app.sendPacket(gpioHigh(PIN));
    assert(hi.ok, "gpio high should be OK");
    assert(hi.payload[0] === 1, "gpio high should report level 1");
    assert(device.gpioLevel(PIN) === 1, "device pin should be HIGH");

    const lo = await app.sendPacket(gpioLow(PIN));
    assert(lo.ok, "gpio low should be OK");
    assert(lo.payload[0] === 0, "gpio low should report level 0");
    assert(device.gpioLevel(PIN) === 0, "device pin should be LOW");

    console.log(`[bench] blink cycle ${i + 1}/${CYCLES} ok`);
  }

  // Negative path: an unknown opcode must come back as an error status.
  const bad = await app.sendPacket(Uint8Array.of(0x99, 0x00, 0x00));
  assert(!bad.ok, "unknown opcode should report error");
  console.log("[bench] error path ok");

  // Text control path (the migration target): the same blink over the CLI.
  const ver = await app.sendText("version");
  assert(ver.startsWith("OK"), "version should reply OK");

  const tOut = await app.sendText(`gpio out ${PIN}`);
  assert(tOut.startsWith("OK"), "text gpio out should be OK");
  const tHigh = await app.sendText(`gpio high ${PIN}`);
  assert(tHigh.trim() === "OK 1", "text gpio high should reply 'OK 1'");
  assert(device.gpioLevel(PIN) === 1, "device pin should be HIGH (text)");
  const tLow = await app.sendText(`gpio low --pin=${PIN}`);
  assert(tLow.trim() === "OK 0", "text gpio low should reply 'OK 0'");
  assert(device.gpioLevel(PIN) === 0, "device pin should be LOW (text)");
  const tErr = await app.sendText("bogus command");
  assert(tErr.startsWith("ERR"), "unknown text command should reply ERR");
  console.log("[bench] text control path ok");

  app.close();
  device.close();
  await relay.close();
  console.log("\n[bench] PASS — blink round-trip over the relay works end to end");
}

main().catch((e) => {
  console.error(`\n[bench] FAIL — ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
