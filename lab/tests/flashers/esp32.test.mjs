// node --test lab/tests/flashers/*.test.mjs  (from the repo root)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const WEB = root + 'lab/templates/esp32-devkit/web/';

test('vendored esptool.js is one self-contained ES module with what app.js uses', async () => {
  const src = readFileSync(WEB + 'vendor/esptool.js', 'utf8');
  assert.ok(!/(^|[;}\n])\s*import\s*[{*"'\w]/.test(src), 'no static import statements');
  assert.ok(!/\bimport\(/.test(src), 'no dynamic import()');
  assert.ok(!/require\(/.test(src), 'no require()');
  const m = await import(WEB + 'vendor/esptool.js');
  assert.equal(typeof m.ESPLoader, 'function');
  assert.equal(typeof m.Transport, 'function');
  for (const f of ['main', 'writeFlash', 'after']) assert.equal(typeof m.ESPLoader.prototype[f], 'function', 'ESPLoader.' + f);
  for (const f of ['connect', 'disconnect', 'setRTS', 'setDTR']) assert.equal(typeof m.Transport.prototype[f], 'function', 'Transport.' + f);
  // constructing with a dummy port works the way app.js does it, and picks up baudrate / romBaudrate
  const t = new m.Transport({ getInfo: () => ({}) }, false);
  const l = new m.ESPLoader({ transport: t, baudrate: 921600, romBaudrate: 115200, terminal: { clean() {}, write() {}, writeLine() {} } });
  assert.equal(l.baudrate, 921600); assert.equal(l.romBaudrate, 115200);
  // writeFlash in 0.7.0 wants Uint8Array data (not binary strings): it rejects a string before touching the port
  await assert.rejects(l.writeFlash({ fileArray: [{ data: 'abc', address: 0x1000 }], flashMode: 'keep', flashFreq: 'keep', flashSize: 'keep', eraseAll: false, compress: true }), /must be a Uint8Array/);
  // esptool-js 0.7.0's package/bundle.js (npm pack esptool-js@0.7.0), byte for byte
  assert.equal(createHash('sha256').update(readFileSync(WEB + 'vendor/esptool.js')).digest('hex'), '00ebe6fb0b202976d3e2a3c6b9a6bd438c26a81d2af6739c95ac276a64c1a84e', 'vendored file == esptool-js 0.7.0 bundle.js');
  assert.match(readFileSync(WEB + 'vendor/LICENSE', 'utf8'), /Apache License/);
});

test('md5.js matches node crypto', async () => {
  const { md5hex } = await import(WEB + 'md5.js');
  for (const n of [0, 1, 55, 56, 63, 64, 65, 1000, 4096, 100003]) {
    const b = new Uint8Array(randomBytes(n));
    assert.equal(md5hex(b), createHash('md5').update(b).digest('hex'), `len ${n}`);
  }
});

test('manifest.json matches the files build.sh produced', async () => {
  const man = JSON.parse(readFileSync(WEB + 'fw/manifest.json', 'utf8'));
  assert.equal(man.chip, 'ESP32');
  assert.equal(man.fqbn, 'esp32:esp32:esp32');
  assert.match(man.core, /^esp32:esp32 3\.3\.12$/);
  const want = { 'bootloader.bin': 0x1000, 'partitions.bin': 0x8000, 'boot_app0.bin': 0xe000, 'app.bin': 0x10000 };
  assert.deepEqual(Object.fromEntries(man.parts.map((p) => [p.file, Number(p.offset)])), want);
  const files = readdirSync(WEB + 'fw').filter((f) => f !== 'manifest.json').sort();
  assert.deepEqual(files, Object.keys(want).sort(), 'web/fw holds only what is flashed (no merged 4 MB image, no elf/map)');
  const { md5hex } = await import(WEB + 'md5.js');
  let end = 0;
  for (const p of man.parts) {
    const b = readFileSync(WEB + 'fw/' + p.file);
    assert.equal(b.length, p.size, p.file + ' size');
    assert.equal(createHash('md5').update(b).digest('hex'), p.md5, p.file + ' md5');
    assert.equal(md5hex(new Uint8Array(b)), p.md5);
    assert.ok(Number(p.offset) >= end, 'parts do not overlap'); end = Number(p.offset) + b.length;
  }
  const rd = (f) => readFileSync(WEB + 'fw/' + f);
  assert.equal(rd('bootloader.bin')[0], 0xe9, 'bootloader is an ESP image');
  assert.equal(rd('app.bin')[0], 0xe9, 'app is an ESP image');
  assert.equal(rd('partitions.bin').readUInt16LE(0), 0x50aa, 'partition table magic');
  // the app partition in the table starts at 0x10000 (where app.bin goes)
  const pt = rd('partitions.bin'); const apps = [];
  for (let o = 0; o + 32 <= pt.length && pt.readUInt16LE(o) === 0x50aa; o += 32) apps.push({ type: pt[o + 2], off: pt.readUInt32LE(o + 4), label: pt.subarray(o + 12, o + 28).toString().replace(/\0.*$/, '') });
  assert.ok(apps.some((e) => e.type === 0 && e.off === 0x10000), 'an app partition at 0x10000: ' + JSON.stringify(apps));
  assert.ok(end <= 4 * 1024 * 1024);
});
