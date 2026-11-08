// node --test lab/apps/emwaver/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as E from '../web/emw.js';
import * as T from '../web/timings.js';
import { FakeEmwaver, fakeMidiAccess } from './fake-device.mjs';

const H = (s) => Uint8Array.from(s.trim().split(/\s+/).map((x) => parseInt(x, 16)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timeout'); await sleep(5); } };

// ---------------------------------------------------------------- framing, against usbd_midi_if.c and the Swift tests

test('all-zero frame encodes to header + 42 zeros + F7 (UsbMidiSysexTests.testEncodeZerosIsExpected)', () => {
  const sx = E.encodeSysex(new Uint8Array(36));
  assert.equal(sx.length, 48);
  assert.deepEqual([...sx.subarray(0, 5)], [0xf0, 0x7d, 0x45, 0x4d, 0x57]);
  assert.equal(sx[47], 0xf7);
  assert.ok(sx.subarray(5, 47).every((b) => b === 0));
  assert.deepEqual([...E.decodeSysex(sx).frame], new Array(36).fill(0));
});

test('prefix bits carry the MSBs (UsbMidiSysexTests.testEncodeSetsPrefixBitsForHighBytes)', () => {
  const f = new Uint8Array(36); f[0] = 0x80; f[2] = 0xff; f[6] = 0x81; f[18] = 0x82;
  const p = E.encodeSysex(f).subarray(5, 47);
  assert.equal(p[0], 0x45); assert.equal(p[1], 0x00); assert.equal(p[3], 0x7f); assert.equal(p[7], 0x01);
  assert.equal(p[16], 0x10); assert.equal(p[21], 0x02);
  assert.deepEqual([...E.decodeSysex(E.encodeSysex(f)).frame], [...f]);
});

test('wrong header is rejected (testDecodeRejectsWrongHeader)', () => {
  const sx = E.encodeSysex(new Uint8Array(36)); sx[2] = 0;
  assert.equal(E.decodeSysex(sx), null);
});

test('random frames round-trip; every encoded byte is 7-bit', () => {
  for (let n = 0; n < 500; n++) {
    const f = Uint8Array.from({ length: 36 }, () => (Math.random() * 256) | 0);
    const sx = E.encodeSysex(f);
    assert.ok(sx.subarray(1, 47).every((b) => b < 0x80));
    assert.deepEqual([...E.decodeSysex(sx).frame], [...f]);
    assert.deepEqual([...E.usbToSysex(E.sysexToUsb(sx))], [...sx]);
  }
});

test('VERSION request and response, byte for byte', () => {
  const req = E.encodeSysex(E.makeFrame([E.OP.VERSION], null));
  assert.deepEqual([...req], [...H('f0 7d 45 4d 57 00 01' + ' 00'.repeat(40) + ' f7')]);
  const usb = E.sysexToUsb(req);   // usbd_midi_if.c:343-349: CIN 4 x15, CIN 7 last, exactly 64 bytes
  assert.equal(usb.length, 64);
  assert.deepEqual([...usb.subarray(0, 8)], [...H('04 f0 7d 45 04 4d 57 00')]);
  assert.deepEqual([...usb.subarray(60)], [...H('07 00 00 f7')]);
  // firmware 1.0.2 answers [0x80, 1, 0, 2]: group 0 has one high byte -> prefix 0x01
  const resp = H('f0 7d 45 4d 57 01 00 01 00 02 00 00 00' + ' 00'.repeat(34) + ' f7');
  assert.equal(resp.length, 48);
  const d = E.decodeSysex(resp);
  assert.deepEqual([...d.cmd.subarray(0, 4)], [0x80, 1, 0, 2]);
  assert.ok(E.isZero(d.stream));
});

test('TRANSMIT ack (OK + u16 LE 512) and a BS lane decode as the firmware sends them', () => {
  const ack = E.decodeSysex(E.encodeSysex(E.makeFrame([0x80, 0x00, 0x02], null)));
  assert.equal(ack.cmd[1] | (ack.cmd[2] << 8), 512);
  const bs = E.decodeSysex(E.encodeSysex(E.makeFrame(null, [0x42, 0x53, 0x01, 0x2c])));
  assert.equal(E.parseBs(bs.stream), 300);   // big-endian
  assert.equal(E.parseBs(new Uint8Array(18)), -1);
});

test('accumulator: split, merged and interleaved real-time bytes', () => {
  const a = E.encodeSysex(E.makeFrame([1], null)), b = E.encodeSysex(E.makeFrame([9], [1, 2, 3]));
  const acc = new E.SysexAccumulator();
  assert.equal(acc.feed(a.subarray(0, 20)).length, 0);
  const out = acc.feed(Uint8Array.from([...a.subarray(20), 0xf8, ...b]));
  assert.equal(out.length, 2);
  assert.deepEqual([...out[0]], [...a]); assert.deepEqual([...out[1]], [...b]);
});

test('rssi conversion matches the CC1101 datasheet', () => {
  assert.equal(E.rssiDbm(0x80), -138); assert.equal(E.rssiDbm(0x7f), -10.5); assert.equal(E.rssiDbm(0xd8), -94);
});

// ---------------------------------------------------------------- timings, against the shared fixture

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('../../../../docs/timings-vectors.json', import.meta.url)), 'utf8'));
const toHex = (u) => Array.from(u, (b) => b.toString(16).padStart(2, '0')).join('');
test('Timings.toBytes matches docs/timings-vectors.json', () => {
  for (const v of fixture.toBytes) assert.equal(toHex(T.toBytes(v.pulsesUs, v.periodUs, v.maxBytes)), v.expectedHex.toLowerCase(), v.name);
});
test('Timings.fromBytes matches the fixture', () => {
  for (const v of fixture.fromBytes) {
    const buf = Uint8Array.from((v.bufferHex.match(/../g) || []).map((x) => parseInt(x, 16)));
    assert.deepEqual(T.fromBytes(buf, v.periodUs), v.expectedPulsesUs, v.name);
  }
});
test('Timings.parse / format match the fixture', () => {
  for (const v of fixture.parse) assert.deepEqual(T.parse(v.text), v.expectedPulsesUs, v.name);
  for (const v of fixture.format) assert.equal(T.format(v.pulsesUs), v.expectedText, v.name);
});
test('float division follows the Java reference (knownDivergences)', () => {
  const v = fixture.knownDivergences[0];
  const b = T.toBytes(v.pulsesUs, v.periodUs, v.maxBytes);
  assert.equal(b.length, 126); assert.equal(b[125], 0x01);
});

// ---------------------------------------------------------------- the device class against the fake firmware

async function connect(opts = {}) {
  const dev = new FakeEmwaver(opts), access = fakeMidiAccess(dev);
  const emw = new E.Emw();
  await emw.start(access);
  await until(() => emw.state === 'ready');
  return { dev, access, emw };
}

test('connects by port name, confirms with VERSION + BOARD, ignores other ports', async () => {
  const { emw } = await connect();
  assert.deepEqual(emw.info.version, [1, 0, 2]);
  assert.equal(emw.info.board, 'ism-waver');
  assert.equal(emw.info.name, 'EMWaver');
  assert.equal(emw.output.name, 'EMWaver');
});

test('hot-plug: unplug drops to none and fails the pending call, replug reconnects', async () => {
  const { emw, access } = await connect();
  access.unplug();
  assert.equal(emw.state, 'none');
  await assert.rejects(emw.call([E.OP.VERSION], { timeout: 200 }));
  access.plug();
  await until(() => emw.state === 'ready');
});

test('serial queue: concurrent calls get their own answers', async () => {
  const { emw } = await connect();
  const [v, b, s] = await Promise.all([emw.version(), emw.board(), emw.radioState()]);
  assert.deepEqual(v, [1, 0, 2]); assert.equal(b, 'ism-waver'); assert.equal(s.frequencyHz, 433920000);
});

test('radio config round trip through GET_RF', async () => {
  const { emw, dev } = await connect();
  await emw.preset(E.PRESET.PKT_RX);
  await emw.setFrequency(868.35e6); await emw.setDataRate(2400); await emw.setBandwidth(203000);
  await emw.setDeviation(20000); await emw.setModulation(E.MOD.GFSK); await emw.setPowerIndex(5);
  const s = await emw.radioState();
  assert.equal(s.frequencyHz, 868350000); assert.equal(s.dataRateBps, 2400); assert.equal(s.bandwidthKHz, 203);
  assert.equal(s.deviationHz, 20000); assert.equal(s.modulation, 1); assert.equal(s.powerDbm, 5);
  assert.ok(dev.log.length > 8);
});

test('packets: send goes out as PKT_SEND, receive decodes len/rssi/lqi', async () => {
  const { emw, dev } = await connect({ packetEveryMs: 1 });
  await emw.packetSend([0xde, 0xad, 0xbe, 0xef]);
  assert.deepEqual(dev.sent[0], [0xde, 0xad, 0xbe, 0xef]);
  await emw.preset(E.PRESET.PKT_RX);
  await emw.ccWrite(E.REG.PKTLEN, 6);
  await sleep(5);
  const p = await emw.packetReceive();
  assert.equal(p.data.length, 6); assert.equal(p.rssi, -94); assert.equal(p.lqi, 0x12); assert.ok(p.crcOk);
  await assert.rejects(() => emw.packetSend([]));
});

test('READ_ALL assembles the 69-byte snapshot from tagged stream lanes', async () => {
  const { emw } = await connect();
  await emw.setPowerIndex(7);
  const s = await emw.readAll();
  assert.equal(s.bytes.length, 69);
  assert.equal(s.status[0], 0x00); assert.equal(s.status[1], 0x14);
  assert.equal(s.patable[1], 0xc0);
});

test('no radio: CC1101 calls are refused', async () => {
  const { emw } = await connect({ board: 'infrared-waver' });
  assert.equal(emw.hasRadio(), false); assert.equal(emw.irTxPin(), 2);
  await assert.rejects(emw.radioState(), /refused/);
});

test('sampler keeps every lane, zeros included, and the START OK on the first sample frame', async () => {
  const { emw, dev } = await connect({ signal: (t) => (t >= 100000 && t < 100400 ? 1 : 0) });
  await emw.sampleStart({ pin: 2, tickUs: 5 });
  await sleep(300);
  const bytes = await emw.sampleStop();
  assert.ok(bytes.length > 300 * 25 * 0.6, 'about 25 bytes per ms: ' + bytes.length);
  assert.equal(bytes.length % 18, 0);
  const pulses = T.fromBytes(bytes, 5);
  assert.equal(pulses[0], -100000);   // the 100 ms of silence before the mark survived, zero lanes and all
  assert.equal(pulses[1], 400);
  assert.equal(dev.mode, 'packet');
  assert.deepEqual(await emw.version(), [1, 0, 2]);   // the link is back to command mode
});

for (const legacy of [false, true]) {
  test(`replay streams the exact bytes, paced into the 512-byte ring (${legacy ? 'old firmware: OK only at the end' : 'OK + ring first'})`, async () => {
    const { emw, dev } = await connect({ legacyTransmit: legacy });
    const bytes = T.toBytes([9000, -4500, ...Array.from({ length: 64 }, (_, i) => (i % 2 ? -560 : 560)), -20000], 5, 65536);
    const r = await emw.replay(bytes, { pin: 2, dutyPercent: 100, carrierHz: 0, tickUs: 5 });
    assert.ok(r.finished, 'final OK seen'); assert.equal(r.legacy, legacy); assert.equal(r.underrun, false);
    assert.equal(dev.overflow, 0, 'ring never overflowed');
    const padded = new Uint8Array(Math.ceil(bytes.length / 18) * 18); padded.set(bytes);
    assert.deepEqual(dev.played.slice(0, padded.length), [...padded]);
    assert.deepEqual(dev.txConfig, { pin: 2, duty: 100, hz: 0, tick: 5 });
    assert.deepEqual(await emw.version(), [1, 0, 2]);
  });
}

test('IR: pulses go out at the protocol carrier on the board IR pin', async () => {
  const { emw, dev } = await connect({ board: 'emwaver' });
  assert.equal(emw.irTxPin(), 0);
  const r = await emw.sendPulses([9000, -4500, 560, -560, 560, -40000], { pin: emw.irTxPin(), carrierHz: 38000, toBytes: T.toBytes });
  assert.ok(r.finished);
  assert.deepEqual(dev.txConfig, { pin: 0, duty: 50, hz: 38000, tick: 5 });
});

test('a timed-out request does not steal the next answer', async () => {
  const { emw, dev } = await connect();
  const orig = dev._dispatch.bind(dev);
  let slow = true;
  dev._dispatch = () => { if (slow) { slow = false; setTimeout(orig, 250); } else orig(); };
  await assert.rejects(emw.call([E.OP.VERSION], { timeout: 100 }), /No response/);
  await sleep(200);
  assert.equal(await emw.board(), 'ism-waver');
});
