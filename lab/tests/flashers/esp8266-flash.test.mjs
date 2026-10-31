// node --test lab/tests/flashers/*.test.mjs  (from the repo root)
// Runs the esp8266-nodemcu template's esp.js (vendored esptool-js 0.7.0) against a fake ESP8266 and checks the
// fake's flash against the committed image, plus the manifest / image facts the page relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { FakeESP8266 } from './fake-esp8266.mjs';
import { FakeESP32 } from './fake-esp32.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const T = root + 'lab/templates/esp8266-nodemcu/', WEB = T + 'web/';
const { flashEsp } = await import(WEB + 'esp.js');
const { md5hex } = await import(WEB + 'md5.js');
const man = JSON.parse(readFileSync(WEB + 'fw/manifest.json', 'utf8'));
const files = man.parts.map((p) => ({ data: new Uint8Array(readFileSync(WEB + 'fw/' + p.file)), address: Number(p.offset) }));

async function readFor(port, ms, baudRate = 115200) {   // what the board prints in the next ms, read the way the page's console does
  await port.open({ baudRate });
  const r = port.readable.getReader(); const chunks = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const res = await Promise.race([r.read(), new Promise((ok) => setTimeout(() => ok(null), end - Date.now()))]);
    if (res && !res.done) chunks.push(...res.value);
  }
  await r.cancel(); r.releaseLock();
  return { bytes: Uint8Array.from(chunks), text: new TextDecoder().decode(Uint8Array.from(chunks)), close: () => port.close() };
}

test('manifest: one image at 0x0, as the core\'s upload recipe writes it; header dio/40m/4MB; vendored files match esp32-devkit', () => {
  assert.equal(man.chip, 'ESP8266');
  assert.equal(man.fqbn, 'esp8266:esp8266:nodemcuv2');
  assert.match(man.core, /^esp8266:esp8266 3\.1\.2$/);
  assert.deepEqual(man.parts.map((p) => [p.file, p.offset]), [['app.bin', '0x0']]);
  assert.deepEqual([man.flashMode, man.flashFreq, man.flashSize], ['keep', 'keep', 'keep']);
  assert.deepEqual(readdirSync(WEB + 'fw').sort(), ['app.bin', 'manifest.json'], 'web/fw holds only what is flashed (no elf/map)');
  const b = readFileSync(WEB + 'fw/app.bin');
  assert.equal(b.length, man.parts[0].size);
  assert.equal(createHash('md5').update(b).digest('hex'), man.parts[0].md5);
  assert.equal(md5hex(new Uint8Array(b)), man.parts[0].md5);
  // eboot image at 0x0: magic, mode byte 2 = dio, byte 3 = size 4MB (0x40, esptool-js ESP8266 FLASH_SIZES['4MB']) | 40m (0)
  assert.deepEqual([b[0], b[2], b[3]], [0xe9, 0x02, 0x40], 'eboot header e9 .. 02 40');
  assert.equal(b[0x1000], 0xe9, 'app image at 0x1000 inside the file');
  assert.deepEqual([b[0x1002], b[0x1003]], [0x02, 0x40], 'app header carries the same flash params');
  assert.deepEqual(man.image, { flashMode: 'dio', flashFreq: '40m', flashSize: '4MB' });
  // elf2bin's CRC over the whole file (eboot's crc32 variant), stored at 0x1010 (length) / 0x1014 (crc)
  assert.equal(b.readUInt32LE(0x1010), b.length, 'CRC length word = file length');
  const z = Buffer.from(b); z.writeUInt32LE(0, 0x1010); z.writeUInt32LE(0, 0x1014);
  let crc = 0xffffffff;
  for (const byte of z) for (let m = 0x80; m; m >>= 1) { const bit = ((crc >>> 31) ^ (byte & m ? 1 : 0)) & 1; crc = (crc << 1) >>> 0; if (bit) crc = (crc ^ 0x04c11db7) >>> 0; }
  assert.equal(b.readUInt32LE(0x1014), crc, 'image CRC intact: any change to the header bytes would break it');
  assert.ok(b.length <= 1024 * 1024, 'fits the 1 MB sketch area of the 4M2M layout');
  for (const f of ['vendor/esptool.js', 'vendor/LICENSE', 'md5.js', 'serial.js', 'log.js']) {
    assert.ok(readFileSync(WEB + f).equals(readFileSync(root + 'lab/templates/esp32-devkit/web/' + f)), f + ' is the same file as in esp32-devkit');
  }
  const app = JSON.parse(readFileSync(T + 'app.json', 'utf8'));
  assert.equal(app.title, 'ESP8266 NodeMCU');
  assert.equal(app.board, 'ESP8266 NodeMCU / Wemos D1 mini (ESP-12E/F, 4 MB)');
});

for (const secInfoReply of ['invalid', 'echo']) {
  test(`flash the built image at 460800 (ROM refuses GET_SECURITY_INFO ${secInfoReply === 'echo' ? 'with the same opcode' : 'with another opcode'}): byte-for-byte, MD5-verified, boots`, { timeout: 60000 }, async () => {
    const dev = new FakeESP8266({ md5: md5hex, secInfoReply });
    const log = []; let last = 0;
    const out = await flashEsp(dev, files, { chipName: 'ESP8266', baudrate: 460800, log: (s) => log.push(s), onProgress: (f) => { assert.ok(f >= last - 1e-9 && f <= 1 + 1e-9); last = f; } });
    assert.equal(out.chip, 'ESP8266EX');
    assert.ok(Math.abs(last - 1) < 1e-9, 'progress reached 100%');
    assert.deepEqual(dev.flash.subarray(0, files[0].data.length), files[0].data, 'flash at 0x0 == app.bin');
    assert.ok(dev.flash.subarray(files[0].data.length).every((x) => x === 0xff), 'nothing written past the image');
    assert.deepEqual(dev.writes, [{ offset: 0, size: files[0].data.length }]);
    assert.ok(log.some((l) => /Not changing the image/.test(l)), 'flash params kept: esptool-js left the header alone');
    assert.equal(log.filter((l) => /Hash of data verified/.test(l)).length, 1, 'MD5 verified');
    assert.ok(log.some((l) => /Crystal is 26MHz/.test(l)) && log.some((l) => /MAC: 18:fe:34:c3:d4:a6/.test(l)), log.join(' | '));
    assert.ok(dev.events.includes('stub') && dev.events.includes('baud 460800'), dev.events.join(','));
    assert.ok(dev.events.includes('rom unsupported 0x14'), 'esptool-js asked GET_SECURITY_INFO and fell back to the magic register');
    assert.equal(dev.events.at(-1), 'boot:app', 'reset into the app after flashing: ' + dev.events.join(','));
    assert.equal(dev.readable, null, 'port closed again');
    const { text, close } = await readFor(dev, 700);
    await close();
    assert.match(text, /emwaver esp8266 alive \d+/);
    if (secInfoReply === 'invalid') {
      console.log('    events: ' + dev.events.join(', '));
      console.log('    log: ' + log.filter((l) => !/^Writing at/.test(l)).join(' | '));
    }
  });
}

// the page's Reset button: RST low through RTS with DTR off, then released (opening the port raises both: no reset)
const rst = async (d) => { await d.setSignals({ dataTerminalReady: false, requestToSend: true }); await d.setSignals({ dataTerminalReady: false, requestToSend: false }); };

test('console: ROM boot lines are garbage at 115200 and readable at 74880; the sketch is readable at 115200; echo works', { timeout: 30000 }, async () => {
  const dev = new FakeESP8266({ md5: md5hex });
  dev.flash.set(files[0].data, 0);
  await dev.open({ baudRate: 74880 }); await rst(dev);
  const r74 = dev.readable.getReader(); let t74 = '';
  const until = Date.now() + 300;
  while (Date.now() < until) { const res = await Promise.race([r74.read(), new Promise((ok) => setTimeout(() => ok(null), until - Date.now()))]); if (res && !res.done) t74 += new TextDecoder().decode(res.value); }
  await r74.cancel(); r74.releaseLock(); await dev.close();
  assert.match(t74, /ets Jan {2}8 2013,rst cause:2, boot mode:\(3,6\)/, 'ROM text at 74880');
  assert.doesNotMatch(t74, /emwaver esp8266 alive/, 'the sketch at 115200 is not readable at 74880');

  await dev.open({ baudRate: 115200 }); await rst(dev);
  const r = dev.readable.getReader(); const w = dev.writable.getWriter();
  let got = []; const end = Date.now() + 700;
  setTimeout(() => w.write(new TextEncoder().encode('hello 8266\n')), 400);
  while (Date.now() < end) { const res = await Promise.race([r.read(), new Promise((ok) => setTimeout(() => ok(null), end - Date.now()))]); if (res && !res.done) got.push(...res.value); }
  w.releaseLock(); await r.cancel(); r.releaseLock(); await dev.close();
  const t = new TextDecoder().decode(Uint8Array.from(got));
  assert.doesNotMatch(t, /ets Jan/, 'ROM text is not readable at 115200');
  assert.ok(got.slice(0, 40).some((x) => x >= 0x80), 'it arrives as garbage bytes');
  assert.match(t, /emwaver esp8266 alive \d+/);
  assert.match(t, /echo: hello 8266/);
});

test('board that does not auto-reset: clear failure; after FLASH+RST the same call works', { timeout: 60000 }, async () => {
  const dev = new FakeESP8266({ md5: md5hex, autoReset: false });
  dev.flash.set(files[0].data, 0); dev.pressReset();   // running the old sketch
  const t0 = Date.now();
  await assert.rejects(flashEsp(dev, files, { chipName: 'ESP8266', baudrate: 115200 }), (e) => { console.log('    error: ' + e.message.split('\n')[0] + ` (${Date.now() - t0} ms)`); return /Failed to connect/i.test(e.message); });
  assert.equal(dev.readable, null, 'port closed after failure');
  assert.equal(dev.writes.length, 0);
  dev.pressReset({ boot: true });   // hold FLASH (GPIO0 low), tap RST
  const out = await flashEsp(dev, files, { chipName: 'ESP8266', baudrate: 115200 });
  assert.equal(out.chip, 'ESP8266EX');
  assert.deepEqual(dev.flash.subarray(0, files[0].data.length), files[0].data);
});

test('wrong chip is refused before writing, both ways', { timeout: 60000 }, async () => {
  const esp32 = new FakeESP32({ md5: md5hex });
  await assert.rejects(flashEsp(esp32, files, { chipName: 'ESP8266' }), /this firmware is for ESP8266, the board is ESP32/);
  assert.equal(esp32.writes.length, 0);
  assert.equal(esp32.readable, null);
  const e8266 = new FakeESP8266({ md5: md5hex });
  await assert.rejects(flashEsp(e8266, files, { chipName: 'ESP32' }), /this firmware is for ESP32, the board is ESP8266EX/);
  assert.equal(e8266.writes.length, 0);
  await assert.rejects(flashEsp(e8266, files, {}), /chipName is required/);
});
