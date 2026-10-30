// node --test lab/tests/flashers/*.test.mjs  (from the repo root)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseIntelHex, flash, StkError } from '../../templates/arduino-uno/web/stk500.js';
import { FakeOptiboot } from './fake-optiboot.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const HEX = readFileSync(root + 'lab/templates/arduino-uno/web/fw/blink.ino.hex', 'utf8');

// Independent reference parse of the HEX (types 00/01 only, which is what avr-objcopy writes for a 328P).
function refParse(text) {
  const out = new Map();
  for (const l of text.split(/\r?\n/)) {
    if (!l.startsWith(':')) continue;
    const n = parseInt(l.substr(1, 2), 16), a = parseInt(l.substr(3, 4), 16), t = parseInt(l.substr(7, 2), 16);
    if (t === 0) for (let i = 0; i < n; i++) out.set(a + i, parseInt(l.substr(9 + 2 * i, 2), 16));
  }
  return out;
}

test('parseIntelHex reads the compiled blink.ino.hex', () => {
  const { data } = parseIntelHex(HEX);
  const ref = refParse(HEX);
  assert.equal(data.length, Math.max(...ref.keys()) + 1);
  for (const [a, v] of ref) assert.equal(data[a], v, `byte 0x${a.toString(16)}`);
  assert.ok(data.length > 1000 && data.length < 32256, `size ${data.length}`);
});

test('parseIntelHex: gaps 0xFF, 02/04 records, errors', () => {
  const rec = (addr, type, bytes) => {
    const b = [bytes.length, addr >> 8, addr & 0xff, type, ...bytes];
    const cs = (256 - (b.reduce((s, x) => s + x, 0) & 0xff)) & 0xff;
    return ':' + [...b, cs].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
  };
  const eof = ':00000001FF';
  const { data } = parseIntelHex([rec(0, 0, [1, 2]), rec(4, 0, [5]), eof].join('\n'));
  assert.deepEqual([...data], [1, 2, 0xff, 0xff, 5]);
  // extended segment 0x0010 → base 0x100
  assert.equal(parseIntelHex([rec(0, 2, [0x00, 0x10]), rec(2, 0, [0xaa]), eof].join('\n')).data[0x102], 0xaa);
  // extended linear 0x0001 → base 0x10000: past a 32 KB flash, rejected clearly
  assert.throws(() => parseIntelHex([rec(0, 4, [0x00, 0x01]), rec(0, 0, [1]), eof].join('\n')), /past the end of flash/);
  assert.throws(() => parseIntelHex(rec(0, 0, [1])), /no end-of-file/);
  assert.throws(() => parseIntelHex(':0100000001FF\n' + eof), /bad checksum/);
  assert.throws(() => parseIntelHex([rec(0, 0x07, [1]), eof].join('\n')), /unsupported record type/);
  assert.throws(() => parseIntelHex('hello\n' + eof), /not an Intel HEX record/);
});

test('flash the real blink.ino.hex into a fake Optiboot: byte-for-byte, verified', async () => {
  const dev = new FakeOptiboot();
  const { data } = parseIntelHex(HEX);
  const progress = []; const log = [];
  const out = await flash(dev, data, { baudRate: 115200, onProgress: (p) => progress.push(p), log: (s) => log.push(s) });
  assert.equal(out.part, 'ATmega328P');
  assert.equal(out.verified, true);
  const ref = refParse(HEX);
  for (const [a, v] of ref) assert.equal(dev.flash[a], v, `flash 0x${a.toString(16)}`);
  for (let a = 0; a < data.length; a++) assert.equal(dev.flash[a], data[a]);
  for (let a = Math.ceil(data.length / 128) * 128; a < 32768; a++) assert.equal(dev.flash[a], 0xff, 'untouched above image');
  const pages = Math.ceil(data.length / 128);
  assert.equal(dev.log.filter((l) => l.startsWith('prog')).length, pages);
  assert.equal(dev.log.filter((l) => l.startsWith('read')).length, pages);
  assert.equal(dev.log.filter((l) => l !== 'app').at(-1), 'leave');
  assert.deepEqual(progress.at(-1), { phase: 'verify', done: 2 * pages, total: 2 * pages });
  assert.equal(dev.readable, null, 'port closed again');
  console.log(`    flashed ${data.length} bytes, ${pages} pages; log: ${log.join(' | ')}`);
});

test('old Nano bootloader at 57600', async () => {
  const dev = new FakeOptiboot({ baudRate: 57600 });
  const { data } = parseIntelHex(HEX);
  await flash(dev, data, { baudRate: 57600, maxSize: 30720 });
  for (let a = 0; a < data.length; a++) assert.equal(dev.flash[a], data[a]);
});

test('wrong baud rate: clear no-answer error, port closed', async () => {
  const dev = new FakeOptiboot({ baudRate: 57600 });
  const t0 = Date.now();
  await assert.rejects(flash(dev, new Uint8Array([1, 2, 3]), { baudRate: 115200, syncAttempts: 4 }),
    (e) => e instanceof StkError && /no answer from the bootloader after 4 GET_SYNC attempts/.test(e.message));
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(dev.readable, null);
});

test('dead device times out with a clear error', async () => {
  const dev = new FakeOptiboot({ dead: true });
  const t0 = Date.now();
  await assert.rejects(flash(dev, new Uint8Array(200), { syncAttempts: 5 }),
    (e) => { console.log('    error: ' + e.message); return e instanceof StkError && /no answer from the bootloader/.test(e.message); });
  const ms = Date.now() - t0;
  assert.ok(ms > 900 && ms < 3000, `took ${ms} ms`);
  assert.equal(dev.readable, null, 'port closed after failure');
});

test('verify catches a bad read-back', async () => {
  const dev = new FakeOptiboot({ corruptRead: 300 });
  const { data } = parseIntelHex(HEX);
  await assert.rejects(flash(dev, data), /verify failed at 0x12c/);
  assert.equal(dev.left, false, 'did not leave progmode as if it succeeded');
});

test('unknown signature and oversize image are refused before writing', async () => {
  const dev = new FakeOptiboot({ signature: [0x1e, 0x98, 0x01] });   // ATmega2560
  await assert.rejects(flash(dev, new Uint8Array(10)), /unknown chip signature 1e9801/);
  assert.equal(dev.log.filter((l) => l.startsWith('prog')).length, 0);
  const dev2 = new FakeOptiboot();
  await assert.rejects(flash(dev2, new Uint8Array(32300), { maxSize: 32256 }), /more than the 32256 bytes/);
  assert.equal(dev2.log.filter((l) => l.startsWith('prog')).length, 0);
});
