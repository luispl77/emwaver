// node --test lab/tests/flashers/*.test.mjs  (from the repo root)
// Runs the template's esp.js (vendored esptool-js 0.7.0) against a fake ESP32 and checks the fake's flash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { FakeESP32 } from './fake-esp32.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const WEB = root + 'lab/templates/esp32-devkit/web/';
const { flashEsp32 } = await import(WEB + 'esp.js');
const { md5hex } = await import(WEB + 'md5.js');
const man = JSON.parse(readFileSync(WEB + 'fw/manifest.json', 'utf8'));
const files = man.parts.map((p) => ({ data: new Uint8Array(readFileSync(WEB + 'fw/' + p.file)), address: Number(p.offset) }));

async function readFor(port, ms) {   // what the board prints in the next ms, read the way the page's console does
  await port.open({ baudRate: 115200 });
  const r = port.readable.getReader(); let text = ''; const dec = new TextDecoder();
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const res = await Promise.race([r.read(), new Promise((ok) => setTimeout(() => ok(null), end - Date.now()))]);
    if (res && !res.done) text += dec.decode(res.value);
  }
  await r.cancel(); r.releaseLock(); return { text, close: () => port.close() };
}

test('flash the built ESP32 parts at 921600: byte-for-byte, MD5-verified, board boots the app', { timeout: 60000 }, async () => {
  const dev = new FakeESP32({ md5: md5hex });
  const log = []; let last = 0;
  const out = await flashEsp32(dev, files, { baudrate: 921600, log: (s) => log.push(s), onProgress: (f) => { assert.ok(f >= last - 1e-9 && f <= 1 + 1e-9); last = f; } });
  assert.match(out.chip, /^ESP32/);
  assert.ok(Math.abs(last - 1) < 1e-9, 'progress reached 100%');
  for (const f of files) assert.deepEqual(dev.flash.subarray(f.address, f.address + f.data.length), f.data, 'flash at 0x' + f.address.toString(16));
  assert.deepEqual(dev.writes.map((w) => w.offset), [0x1000, 0x8000, 0xe000, 0x10000]);
  assert.equal(log.filter((l) => /Hash of data verified/.test(l)).length, 4, 'MD5 verified for all four parts');
  assert.ok(dev.events.includes('stub') && dev.events.includes('baud 921600'), dev.events.join(','));
  assert.equal(dev.events.at(-1), 'boot:app', 'reset into the app after flashing: ' + dev.events.join(','));
  assert.equal(dev.readable, null, 'port closed again');
  const { text, close } = await readFor(dev, 700);
  await close();
  assert.match(text, /emwaver esp32 alive \d+/);
  console.log('    events: ' + dev.events.join(', '));
  console.log('    log tail: ' + log.slice(-6).join(' | '));
});

test('board that does not auto-reset: clear failure telling to hold BOOT', { timeout: 60000 }, async () => {
  const dev = new FakeESP32({ md5: md5hex, autoReset: false });
  const t0 = Date.now();
  await assert.rejects(flashEsp32(dev, files.slice(0, 1), { baudrate: 115200 }), (e) => { console.log('    error: ' + e.message.split('\n')[0] + ` (${Date.now() - t0} ms)`); return /connect/i.test(e.message); });
  assert.equal(dev.readable, null, 'port closed after failure');
  // after the person holds BOOT and taps EN, the same call works
  dev.pressReset({ boot: true });
  const out = await flashEsp32(dev, files.slice(0, 1), { baudrate: 115200 });
  assert.match(out.chip, /^ESP32/);
  assert.deepEqual(dev.flash.subarray(0x1000, 0x1000 + files[0].data.length), files[0].data);
});

test('wrong chip is refused before writing', { timeout: 60000 }, async () => {
  const dev = new FakeESP32({ md5: md5hex });
  await assert.rejects(flashEsp32(dev, files, { chipName: 'ESP32-S3' }), /this firmware is for ESP32-S3, the board is ESP32/);
  assert.equal(dev.writes.length, 0);
});
