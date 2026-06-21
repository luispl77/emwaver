/*
 * End-to-end engine bench — runs the REAL blink.emw, unchanged.
 *
 * Loads the canonical scripts straight from assets/default-scripts/ (blink.emw
 * plus the emw-jsx / emw-ui / emw-gpio / emw-protocol bootstrap modules), runs
 * them in the browser engine, and drives them against a mock EMWaver Air over
 * the pairing relay. It then simulates a tap on the rendered "Start" button and
 * verifies the device pin actually starts toggling.
 *
 * This proves the whole vision in software: the same script the native apps run
 * drives a device through emwaver.ai's engine + cloud relay, no rewrite.
 *
 * Run:  node src/engine-bench.ts
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { startRelay } from "./relay.ts";
import { MockDevice } from "./mock-device.ts";
import { AppClient } from "./app-client.ts";
import { parseTextResponse } from "./protocol.ts";
import { Engine, findNode, type UiNode } from "./engine/runtime.ts";

const here = dirname(fileURLToPath(import.meta.url));
const scriptsDir = join(here, "../../../assets/default-scripts");

function loadModule(name: string): string {
  // Module name -> .emw file. blink imports emw-jsx, emw-ui, emw-gpio;
  // emw-gpio imports emw-protocol.
  return readFileSync(join(scriptsDir, `${name}.emw`), "utf8");
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main(): Promise<void> {
  const relay = await startRelay(0);
  const url = `ws://127.0.0.1:${relay.port}`;
  const id = "bench-air";
  console.log(`[bench] relay up on ${url}`);

  const device = new MockDevice({ url, id, boardType: "esp32s3", onLog: (l) => console.log(`[device] ${l}`) });
  const app = new AppClient({ url, id, onLog: (l) => console.log(`[app] ${l}`) });

  await device.connect();
  await app.connect();
  await app.waitForPaired();
  console.log("[bench] paired");

  const engine = new Engine({
    loadModule,
    sendPacket: (packet) => app.sendPacket(packet),
    sendText: async (cmd) => parseTextResponse(await app.sendText(cmd)),
    boardType: "esp32s3",
    onRender: () => {},
    onLog: (l) => console.log(`[engine] ${l}`),
  });

  // Run the real blink.emw unchanged.
  engine.run(loadModule("blink"));
  console.log("[bench] blink.emw evaluated and rendered");

  const root = engine.root;
  assert(root !== null, "blink should have rendered a UI tree");
  assert(root!.type === "column", "blink root should be a Column");

  // Find the Start/Stop button and tap it, exactly like a user would.
  const button = findNode(root, (n) => n.type === "button" && n.props.id === "blink.toggle");
  assert(button !== null, "blink should render a toggle button");
  assert(button!.props.label === "Start", "button should read Start before blinking");

  const before = device.gpioWrites;
  (button!.props.onTap as () => void)();
  console.log("[bench] tapped Start; letting it blink...");

  // blink's default period is 250 ms; wait for a few toggles.
  await sleep(900);
  engine.stop();

  const toggles = device.gpioWrites - before;
  console.log(`[bench] device applied ${toggles} GPIO writes while blinking`);
  assert(toggles >= 2, "device pin should have toggled at least twice");
  assert(device.gpioLevel(0) !== undefined, "device should have driven the default pin (GPIO0)");

  app.close();
  device.close();
  await relay.close();
  console.log("\n[bench] PASS — real blink.emw ran in the engine and blinked the device over the relay");
}

main().catch((e) => {
  console.error(`\n[bench] FAIL — ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
