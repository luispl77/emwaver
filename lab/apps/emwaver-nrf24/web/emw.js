// Copied from the EMWaver app (lab/apps/emwaver/web/emw.js, via emwaver-rfid) so this app stands alone in the Library.
// Keep it in step with the original. Two additions, both for fw 1.0.5: OP.NRF24 (0xA0, wrapped in nrf24.js) and
// chunked(), which collects a reply streamed in tagged chunks like READ_ALL's (the nRF24 SCAN, tag 0xC2).
//
// EMWaver over Web MIDI: the same binary protocol the iOS and Android apps speak, framed the way the firmware
// expects it. Framework-free ES module; no DOM use outside Emw (the codec is shared with test/ and the fake device).
//
// Wire format (stm/emwaver-firmware/USB_DEVICE/App/usbd_midi_if.c header and :92-115, :330-349;
// ios/EMWaver/Managers/UsbMidiSysex.swift):
//   one frame = 36 raw bytes = 18-byte cmd lane + 18-byte stream lane
//   7-bit packing: 6 groups of [prefix, up to 7 bytes], prefix bit j = MSB of byte j  -> 42 bytes
//   SysEx: F0 7D 'E' 'M' 'W' <42> F7 = 48 MIDI bytes = exactly 16 USB-MIDI event packets = one 64-byte USB transfer.
// The firmware drops any OUT transfer that is not exactly 64 bytes, so every frame is ONE output.send() of 48 bytes.
// Request: cmd lane [opcode, args...]. Response: cmd lane [status, payload...], status 0x80 OK / 0x81 ERR
// (Core/Inc/emw_proto.h). A non-zero cmd lane below 0x80 is MIDI_Print text. Stream lane: sampler data while
// sampling, "BS" + u16 BE buffer level during replay, 0xC1-tagged chunks after CC1101 READ_ALL.

export const LANE = 18, FRAME = 36, ENCODED = 42, SYSEX_LEN = 48;
export const STATUS_OK = 0x80, STATUS_ERR = 0x81;
const HEADER = [0xf0, 0x7d, 0x45, 0x4d, 0x57];   // F0, 0x7D (non-commercial id), 'E' 'M' 'W'

export const OP = { VERSION: 0x01, RESET: 0x02, NAME_GET: 0x04, NAME_SET: 0x05, ENTER_DFU: 0x06, UID_GET: 0x08,
  BOARD_GET: 0x09, CC1101: 0x50, SAMPLE: 0x60, PWM: 0x70, TRANSMIT: 0x80, RFID: 0x90, NRF24: 0xa0 };
export const CC = { INIT: 0x00, READ: 0x01, WRITE: 0x02, STROBE: 0x03, READ_ALL: 0x04, GET_RF: 0x05, SET_FREQ: 0x06,
  SET_MOD: 0x07, SET_DRATE: 0x08, SET_BW: 0x09, SET_DEV: 0x0a, SET_POWER: 0x0b, PRESET: 0x0c, PKT_SEND: 0x0d,
  PKT_RECV: 0x0e, GDO_ASYNC: 0x0f, GDO0_DRIVE: 0x10 };
export const SAMPLE = { START: 0x00, STOP: 0x01 };
export const TRANSMIT = { START: 0x00, STOP: 0x01 };
export const PRESET = { OOK_RX: 0, OOK_TX: 1, PKT_RX: 2, PKT_TX: 3, IDLE: 4 };
export const MOD = { '2-FSK': 0, GFSK: 1, 'ASK/OOK': 3, '4-FSK': 4, MSK: 7 };
export const POWER_DBM = [-30, -20, -15, -10, 0, 5, 7, 10];   // SET_POWER index -> dBm (emw_cc1101.c:151)
export const PKT_MAX = 14;                                     // CC1101_PKT_MAX: 18-byte lane - op, sub, len, +1
export const STROBE = { SRES: 0x30, SCAL: 0x33, SRX: 0x34, STX: 0x35, SIDLE: 0x36, SFRX: 0x3a, SFTX: 0x3b, SNOP: 0x3d };
export const REG = { SYNC1: 0x04, SYNC0: 0x05, PKTLEN: 0x06, MDMCFG2: 0x12, LQI: 0x33, RSSI: 0x34, MARCSTATE: 0x35 };
export const SNAPSHOT_TAG = 0xc1, SNAPSHOT_SIZE = 69;           // 47 config + 14 status + 8 PATABLE (bytes 61..68)
// Pins are encoded 0..15 = PA0..PA15, 16..31 = PB0..PB15 (main.c decode_encoded_pin).
// The EMWaver board: IR receiver on PA0, IR LED on PA1 (hardware/emwaver-link/README.md; measured 5 Dec 2026 with two
// boards facing each other: send on PA1 -> the other's PA0 decodes NEC; every other pairing reads nothing).
// The old Infrared Waver: IR_RX PA1 (its Core/Inc/main.h:66), IR LED PA2.
export const PIN = { GDO0: 2, IR_TX_EMWAVER: 1, IR_TX_INFRARED: 2, IR_RX_EMWAVER: 0, IR_RX_INFRARED: 1, IR_RX: 0 };
// The transmit stream glitches at a 5 µs tick (marks split or stretched, measured board to board); 10 µs is clean.
export const TX_TICK_US = 10;
export const BOARDS = { emwaver: 'EMWaver', 'ism-waver': 'ISM Waver', 'infrared-waver': 'Infrared Waver', 'rfid-waver': 'RFID Waver' };

// ---------------------------------------------------------------- codec

export function encode7(frame) {
  if (frame.length !== FRAME) throw new RangeError('frame must be 36 bytes');
  const out = new Uint8Array(ENCODED);
  let o = 0;
  for (let i = 0; i < FRAME; i += 7) {
    let prefix = 0;
    const n = Math.min(7, FRAME - i), at = o++;
    for (let j = 0; j < n; j++) { const b = frame[i + j]; if (b & 0x80) prefix |= 1 << j; out[o++] = b & 0x7f; }
    out[at] = prefix & 0x7f;
  }
  return out;
}

export function decode7(enc) {
  const out = new Uint8Array(FRAME);
  let i = 0, o = 0;
  while (i < enc.length && o < FRAME) {
    const prefix = enc[i++] & 0x7f;
    for (let j = 0; j < 7 && o < FRAME; j++) {
      if (i >= enc.length) return null;
      out[o++] = (enc[i++] & 0x7f) | (prefix & (1 << j) ? 0x80 : 0);
    }
  }
  return o === FRAME ? out : null;
}

export function makeFrame(cmd, stream) {
  const f = new Uint8Array(FRAME);
  if (cmd) { if (cmd.length > LANE) throw new RangeError('command longer than 18 bytes'); f.set(cmd, 0); }
  if (stream) { if (stream.length > LANE) throw new RangeError('stream lane longer than 18 bytes'); f.set(stream, LANE); }
  return f;
}

export function encodeSysex(frame) {
  const s = new Uint8Array(SYSEX_LEN);
  s.set(HEADER, 0); s.set(encode7(frame), 5); s[SYSEX_LEN - 1] = 0xf7;
  return s;
}

// -> { cmd, stream } (two 18-byte lanes) or null when it is not an EMWaver frame.
export function decodeSysex(sysex) {
  if (!sysex || sysex.length < 7 || sysex[0] !== 0xf0 || sysex[sysex.length - 1] !== 0xf7) return null;
  for (let i = 1; i < 5; i++) if (sysex[i] !== HEADER[i]) return null;
  const f = decode7(sysex.subarray(5, sysex.length - 1));
  return f ? { cmd: f.subarray(0, LANE), stream: f.subarray(LANE, FRAME), frame: f } : null;
}

// What the USB layer does underneath Web MIDI, kept here so tests can check the 64-byte rule against the firmware:
// 16 event packets, CIN 0x4 (SysEx continues) x15 then CIN 0x7 (ends with 3 bytes) - usbd_midi_if.c:343-349.
export function sysexToUsb(sysex) {
  if (sysex.length !== SYSEX_LEN) throw new RangeError('EMWaver SysEx is 48 bytes');
  const u = new Uint8Array(64);
  for (let i = 0; i < 16; i++) { u[i * 4] = i === 15 ? 0x07 : 0x04; u.set(sysex.subarray(i * 3, i * 3 + 3), i * 4 + 1); }
  return u;
}
// The firmware's receive side (usbd_midi_if.c:86-107): exactly 64 bytes, header byte of each packet ignored.
export function usbToSysex(u) {
  if (u.length !== 64) return null;
  const s = new Uint8Array(SYSEX_LEN);
  for (let i = 0; i < 16; i++) s.set(u.subarray(i * 4 + 1, i * 4 + 4), i * 3);
  return s[0] === 0xf0 && s[47] === 0xf7 ? s : null;
}

// Web MIDI normally hands over one complete F0..F7 per event; this also copes with a stack that splits or merges them
// (the same job as UsbMidiSysexAccumulator in the Swift).
export class SysexAccumulator {
  constructor() { this.buf = []; this.on = false; }
  feed(bytes) {
    const out = [];
    for (const b of bytes) {
      if (b === 0xf0) { this.buf = []; this.on = true; }
      if (!this.on) continue;
      if (b >= 0x80 && b !== 0xf0 && b !== 0xf7 && b < 0xf8) { this.on = false; this.buf = []; continue; }   // a status byte aborts SysEx
      if (b >= 0xf8) continue;   // real-time bytes may be interleaved
      this.buf.push(b);
      if (b === 0xf7) { out.push(Uint8Array.from(this.buf)); this.buf = []; this.on = false; }
    }
    return out;
  }
}

export const isZero = (lane) => { for (const b of lane) if (b) return false; return true; };
// "BS" + big-endian u16 (usbd_midi_if.c MIDI_SendStatusPacket_FS; NativeBufferRust.parseBsStatus).
export const parseBs = (s) => (s && s.length >= 4 && s[0] === 0x42 && s[1] === 0x53 ? (s[2] << 8) | s[3] : -1);
export const u32le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const rd16 = (b, o) => b[o] | (b[o + 1] << 8);
const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
// CC1101 RSSI register -> dBm (datasheet: two's complement, 0.5 dB steps, 74 dB offset).
export const rssiDbm = (raw) => (raw >= 128 ? raw - 256 : raw) / 2 - 74;
export const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
export const versionCmp = (a, b) => { for (let i = 0; i < 3; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };

export class EmwError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => (globalThis.performance ? performance.now() : Date.now());
const PORT_RE = /emwaver/i;

// ---------------------------------------------------------------- device

// Events: 'change' (state/info), 'text' (MIDI_Print), 'bs' (buffer level), 'log' ({detail: line}).
export class Emw extends EventTarget {
  constructor({ log } = {}) {
    super();
    this.access = null; this.input = null; this.output = null; this.pick = 0;
    this.state = 'off';          // off | none | connecting | ready | silent
    this.info = null;            // { version: [a,b,c], versionText, board, name }
    this.bufferLevel = -1; this.bsAt = 0;
    this._acc = new SysexAccumulator();
    this._waiter = null;         // the one response the serial queue is waiting for
    this._chain = Promise.resolve();
    this._quietUntil = 0;
    this._sampling = null; this._sampleStopping = false;
    this._snap = null; this._chunks = null;
    this._log = log || (() => {});
    this._onMsg = (e) => this._onMidi(e.data);
  }

  static supported() { return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'; }

  // Ask for MIDI with SysEx (the browser prompts the first time), then follow ports as they come and go.
  async start(access = null) {
    if (this.access) return;
    this.access = access || await navigator.requestMIDIAccess({ sysex: true });
    this.access.onstatechange = () => { this._scan(); this.dispatchEvent(new Event('ports')); };
    this.state = 'none'; this._emit();
    this._scan();
  }

  get ready() { return this.state === 'ready'; }

  _emit() { this.dispatchEvent(new Event('change')); }
  log(line) { this._log(line); this.dispatchEvent(Object.assign(new Event('log'), { detail: line })); }

  // Every board plugged in, as { input, output } pairs. Two boards have the same port name ("EMWaver"), so the k-th
  // input of a name goes with the k-th output of that name (checked on two real boards: the other pairing is silent).
  pairs() {
    if (!this.access) return [];
    const pick = (map) => [...map.values()].filter((p) => PORT_RE.test(p.name || '') && p.state !== 'disconnected');
    const ins = pick(this.access.inputs), outs = pick(this.access.outputs), seen = {}, list = [];
    for (const o of outs) {
      const k = seen[o.name] = (seen[o.name] ?? -1) + 1;
      const i = ins.filter((x) => x.name === o.name)[k];
      if (i) list.push({ input: i, output: o });
    }
    if (!list.length && ins.length && outs.length) list.push({ input: ins[0], output: outs[0] });
    return list;
  }

  _find() {
    const list = this.pairs();
    return list[Math.min(this.pick || 0, list.length - 1)] || null;
  }

  // Switch to the n-th board of pairs() (only when more than one is plugged in).
  use(n) { this.pick = n; if (this.input) this._drop('switched'); this._scan(); }

  _scan() {
    if (!this.access) return;
    const alive = (p, map) => p && map.get(p.id) && map.get(p.id).state !== 'disconnected';
    if (this.input && (!alive(this.input, this.access.inputs) || !alive(this.output, this.access.outputs))) this._drop('unplugged');
    if (!this.input) { const f = this._find(); if (f) this._open(f.input, f.output); }
  }

  _drop(why) {
    if (this.input) { try { this.input.onmidimessage = null; } catch {} try { this.input.removeEventListener?.('midimessage', this._onMsg); } catch {} }
    this.input = this.output = null; this.info = null; this._sampling = null;
    if (this._waiter) { const w = this._waiter; this._waiter = null; clearTimeout(w.timer); w.reject(new EmwError('Board unplugged.', 'gone')); }
    this.state = 'none'; this.log('board ' + why); this._emit();
  }

  async _open(input, output) {
    this.input = input; this.output = output; this._acc = new SysexAccumulator();
    input.onmidimessage = this._onMsg;
    try { await input.open?.(); await output.open?.(); } catch {}
    this.state = 'connecting'; this._emit();
    this.log(`port "${input.name}" found, asking the firmware`);
    // VERSION then BOARD confirm it is our firmware; a board that is still booting gets a few tries.
    for (let attempt = 0; attempt < 4 && this.input === input; attempt++) {
      try {
        const v = await this.call([OP.VERSION], { timeout: 700 });
        const board = await this.board();
        let name = '';
        try { name = await this.name(); } catch {}
        this.info = { version: [v[0], v[1], v[2]], versionText: `${v[0]}.${v[1]}.${v[2]}`, board, name };
        this.state = 'ready'; this.log(`connected: fw ${this.info.versionText}, board ${board}${name ? ', name ' + name : ''}`); this._emit();
        return;
      } catch (e) { if (e.code === 'gone') return; await sleep(300); }
    }
    if (this.input === input) { this.state = 'silent'; this.log('the EMWaver port does not answer'); this._emit(); }
  }

  // Unplug/replug is the usual fix; this re-runs discovery without it.
  retry() { if (this.input) this._drop('reset by user'); this._scan(); }

  sendFrame(cmd, stream) {
    if (!this.output) throw new EmwError('No board.', 'gone');
    this.output.send(encodeSysex(makeFrame(cmd, stream)));   // one 48-byte SysEx = one 64-byte USB transfer
  }

  _onMidi(data) {
    for (const sx of this._acc.feed(data)) {
      const f = decodeSysex(sx);
      if (f) this._onFrame(f.cmd, f.stream);
    }
  }

  _onFrame(cmd, stream) {
    const resp = cmd[0] >= 0x80;
    if (this._sampling) {
      // While sampling every frame carries a sample lane, zeros included (a zero lane is 144 samples of silence),
      // and SAMPLE START's OK rides on the first one. Only the STOP answer comes on a frame of its own.
      if (!(resp && this._sampleStopping)) this._sampling.push(stream.slice());
    } else if (!isZero(stream)) {
      const bs = parseBs(stream);
      if (this._chunks && stream[0] === this._chunks.tag) {
        const c = this._chunks, off = stream[1] * 16, n = Math.min(16, c.buf.length - off);
        if (n > 0) { c.buf.set(stream.subarray(2, 2 + n), off); c.got.add(stream[1]); c.tick?.(); }
      } else if (stream[0] === SNAPSHOT_TAG && this._snap) {
        const off = stream[1] * 16, n = Math.min(16, SNAPSHOT_SIZE - off);
        if (n > 0) { this._snap.buf.set(stream.subarray(2, 2 + n), off); this._snap.got.add(stream[1]); this._snap.tick?.(); }
      } else if (bs >= 0) { this.bufferLevel = bs; this.bsAt = now(); this.dispatchEvent(new Event('bs')); }
    }
    if (resp) {
      const w = this._waiter;
      if (w) { this._waiter = null; clearTimeout(w.timer); w.resolve(cmd.slice()); }
      else this.log('unexpected response ' + hex(cmd.subarray(0, 4)) + ' (dropped)');
    } else if (!isZero(cmd)) {
      let t = ''; for (const b of cmd) { if (!b) break; t += String.fromCharCode(b); }
      this.dispatchEvent(Object.assign(new Event('text'), { detail: t }));
    }
  }

  // One command at a time: the firmware holds one pending lane and drops a second (usbd_midi_if.c:145).
  _exclusive(fn) {
    const run = this._chain.then(async () => {
      const q = this._quietUntil - now(); if (q > 0) await sleep(q);
      return fn();
    });
    this._chain = run.catch(() => {});
    return run;
  }

  _expect(timeout) {
    let w;
    const p = new Promise((resolve, reject) => { w = { resolve, reject, timer: 0 }; });
    if (timeout !== Infinity) w.timer = setTimeout(() => {
      if (this._waiter === w) this._waiter = null;
      this._quietUntil = now() + 150;   // a late answer must not be taken for the next command's
      w.reject(new EmwError('No response from the board.', 'timeout'));
    }, timeout);
    this._waiter = w;
    return p;
  }

  // Raw round trip: the whole 18-byte response lane, status included.
  request(bytes, { timeout = 2000 } = {}) {
    return this._exclusive(async () => {
      if (!this.output) throw new EmwError('No board.', 'gone');
      const p = this._expect(timeout);
      this.sendFrame(bytes, null);
      return p;
    });
  }

  // Payload of an OK (the lane minus the status byte; zero padded to 17 bytes), or throws on ERR / silence.
  async call(bytes, opts) {
    const r = await this.request(bytes, opts);
    if (r[0] === STATUS_OK) return r.subarray(1);
    if (r[0] === STATUS_ERR) throw new EmwError('The board refused the command.', 'rejected');
    throw new EmwError('Unexpected status 0x' + r[0].toString(16), 'status');
  }

  // ---- core
  async version() { const p = await this.call([OP.VERSION]); return [p[0], p[1], p[2]]; }
  async board() { return text(await this.call([OP.BOARD_GET])); }
  async name() { return text(await this.call([OP.NAME_GET])); }
  async uid() { return hex(await this.call([OP.UID_GET])).replace(/ /g, '').slice(0, 24).toUpperCase(); }
  hasRadio() { const b = this.info?.board; return b === 'ism-waver' || b === 'emwaver'; }
  // README 6.2: IR goes out on PA0 on the merged board, PA2 on the Infrared Waver; on an ISM Waver PA2 is GDO0, so none.
  irTxPin() { const b = this.info?.board; return b === 'emwaver' ? PIN.IR_TX_EMWAVER : b === 'infrared-waver' ? PIN.IR_TX_INFRARED : -1; }
  irRxPin() { return this.info?.board === 'infrared-waver' ? PIN.IR_RX_INFRARED : PIN.IR_RX_EMWAVER; }
  // Destructive: erases the first flash pages and resets into the ROM DFU bootloader (emw_proto.h).
  async enterDfu() { return this.call([OP.ENTER_DFU], { timeout: 800 }); }
  // NAME_SET: [op, len, ascii...], at most 16 bytes, kept in the board's flash (main.c EMW_OP_NAME_SET).
  async setName(name) {
    const raw = Array.from(String(name), (c) => c.charCodeAt(0)).filter((c) => c >= 0x20 && c < 0x7f).slice(0, 16);
    await this.call([OP.NAME_SET, raw.length, ...raw]);
    if (this.info) { this.info.name = String.fromCharCode(...raw).trim(); this._emit(); }
  }
  async reset() { return this.call([OP.RESET], { timeout: 800 }); }
  gdo0Drive(high) { return this.cc(CC.GDO0_DRIVE, high ? 1 : 0); }   // only after preset OOK_TX (the firmware refuses otherwise)

  // ---- CC1101 (0x50); the register maths runs on the device
  cc(sub, ...args) { return this.call([OP.CC1101, sub, ...args]); }
  async ccInit() { const p = await this.cc(CC.INIT); return { partnum: p[0], version: p[1] }; }
  async ccRead(addr) { return (await this.cc(CC.READ, addr))[0]; }
  ccWrite(addr, v) { return this.cc(CC.WRITE, addr, v); }
  async ccStrobe(cmd) { return (await this.cc(CC.STROBE, cmd))[0]; }
  setFrequency(hz) { return this.cc(CC.SET_FREQ, ...u32le(Math.round(hz))); }
  setModulation(mod) { return this.cc(CC.SET_MOD, mod); }
  setDataRate(bps) { return this.cc(CC.SET_DRATE, ...u32le(Math.round(bps))); }
  setBandwidth(hz) { return this.cc(CC.SET_BW, ...u32le(Math.round(hz))); }
  setDeviation(hz) { return this.cc(CC.SET_DEV, ...u32le(Math.round(hz))); }
  setPowerIndex(i) { return this.cc(CC.SET_POWER, i); }
  preset(id) { return this.cc(CC.PRESET, id); }
  gdoAsync(on) { return this.cc(CC.GDO_ASYNC, on ? 1 : 0); }
  async rssi() { return rssiDbm(await this.ccRead(REG.RSSI)); }
  async radioState() {
    const p = await this.cc(CC.GET_RF);
    return { frequencyHz: rd32(p, 0), dataRateBps: rd32(p, 4), bandwidthKHz: rd16(p, 8), deviationHz: rd16(p, 10) * 100,
      modulation: p[12], powerDbm: p[13] >= 128 ? p[13] - 256 : p[13], marcState: p[14] };
  }
  // PKT_SEND waits on the device for the radio to drain (emw_cc1101.c:407), hence the longer timeout.
  async packetSend(bytes) {
    const b = Array.from(bytes).slice(0, PKT_MAX);
    if (!b.length) throw new EmwError('Nothing to send.', 'empty');
    return this.call([OP.CC1101, CC.PKT_SEND, b.length, ...b], { timeout: 4000 });
  }
  async packetReceive() {
    const p = await this.cc(CC.PKT_RECV);
    const len = Math.min(p[0], PKT_MAX);
    return len ? { data: p.slice(3, 3 + len), rssi: rssiDbm(p[1]), lqi: p[2] & 0x7f, crcOk: !!(p[2] & 0x80) } : null;
  }
  // 69 bytes: the OK carries {total, chunks}, then the chunks come tagged on the stream lane.
  readAll(timeout = 1500) {
    return this._exclusive(async () => {
      const snap = { buf: new Uint8Array(SNAPSHOT_SIZE), got: new Set(), tick: null };
      this._snap = snap;
      try {
        const p = this._expect(2000);
        this.sendFrame([OP.CC1101, CC.READ_ALL], null);
        const r = await p;
        if (r[0] !== STATUS_OK) throw new EmwError('The board refused the command.', 'rejected');
        const chunks = r[2] || 5;
        const t0 = now();
        while (snap.got.size < chunks) {
          if (now() - t0 > timeout) throw new EmwError(`Register snapshot incomplete (${snap.got.size}/${chunks}).`, 'timeout');
          await new Promise((res) => { snap.tick = res; setTimeout(res, 50); });
        }
        return { bytes: snap.buf, config: snap.buf.subarray(0, 47), status: snap.buf.subarray(47, 61), patable: snap.buf.subarray(61, 69) };
      } finally { this._snap = null; }
    });
  }

  // A command whose OK carries {total, chunks} and whose data follows on the stream lane as [tag, index, 16 bytes]
  // frames (main.c send_stream_chunks). `wait` is how long the board may take before the OK (an nRF24 SCAN runs
  // first, about 30 ms a pass). Returns the `total` bytes.
  chunked(bytes, tag, { wait = 2000, timeout = 1500 } = {}) {
    return this._exclusive(async () => {
      const c = { tag, buf: new Uint8Array(256), got: new Set(), tick: null };
      this._chunks = c;
      try {
        const p = this._expect(wait);
        this.sendFrame(bytes, null);
        const r = await p;
        if (r[0] !== STATUS_OK) throw new EmwError('The board refused the command.', 'rejected');
        const total = r[1], chunks = r[2] || Math.ceil(total / 16);
        const t0 = now();
        while (c.got.size < chunks) {
          if (now() - t0 > timeout) throw new EmwError(`Reply incomplete (${c.got.size}/${chunks} parts).`, 'timeout');
          await new Promise((res) => { c.tick = res; setTimeout(res, 50); });
        }
        return c.buf.slice(0, total);
      } finally { this._chunks = null; }
    });
  }

  // ---- sampler: 1 bit per tick, LSB first, 18 bytes per frame
  async sampleStart({ pin = PIN.GDO0, tickUs = 5 } = {}) {
    this._sampling = []; this._sampleStopping = false;
    try { await this.call([OP.SAMPLE, SAMPLE.START, pin, tickUs]); }
    catch (e) { this._sampling = null; throw e; }
  }
  get sampledBytes() { return this._sampling ? this._sampling.length * LANE : 0; }
  // Lanes captured so far, from lane `from` on (the Infrared app decodes while it samples).
  sampledSince(from = 0) {
    const lanes = this._sampling || [], n = Math.max(0, lanes.length - from), out = new Uint8Array(n * LANE);
    for (let i = 0; i < n; i++) out.set(lanes[from + i], i * LANE);
    return out;
  }
  get sampling() { return !!this._sampling; }
  async sampleStop() {
    this._sampleStopping = true;
    try { await this.call([OP.SAMPLE, SAMPLE.STOP]); }
    finally {
      const lanes = this._sampling || [];
      this._sampling = null; this._sampleStopping = false;
      const out = new Uint8Array(lanes.length * LANE);
      lanes.forEach((l, i) => out.set(l, i * LANE));
      this._lastCapture = out;
    }
    return this._lastCapture;
  }

  // ---- replay: credit-paced stream into the device's ring (Android USBService.transmitBuffer, NativeBuffer profile).
  // Firmware (main.c TRANSMIT_START): OK + u16 LE ring size straight away, prefill wait for 250 bytes (max 2 s), play
  // until the ring is empty, then a plain OK = done. Older firmware sends only the final OK; that is handled too.
  replay(bytes, { pin = PIN.GDO0, dutyPercent = 100, carrierHz = 0, tickUs = 5, onProgress, signal } = {}) {
    return this._exclusive(async () => {
      if (!this.output) throw new EmwError('No board.', 'gone');
      if (!bytes || !bytes.length) throw new EmwError('Nothing to send.', 'empty');
      const lanes = Math.ceil(bytes.length / LANE);
      const laneMs = (LANE * 8 * Math.max(5, tickUs)) / 1000;   // 0.72 ms at 5 us
      const flow = laneMs * (125 / 720), HIGH = 300, LOW = 200;  // 125 us nudge per 720 us lane, thresholds in bytes
      this.bufferLevel = -1; this.bsAt = 0;

      let p = this._expect(600);
      this.sendFrame([OP.TRANSMIT, TRANSMIT.START, pin, dutyPercent, ...u32le(carrierHz), tickUs], null);
      let ring = 512, legacy = false;
      try {
        const r = await p;
        if (r[0] !== STATUS_OK) throw new EmwError('The board refused to replay.', 'rejected');
        const n = r[1] | (r[2] << 8);
        if (n) ring = n; else legacy = true;   // an empty OK this early would be an old build answering late
      } catch (e) { if (e.code !== 'timeout') throw e; legacy = true; this._quietUntil = 0; }
      if (legacy && !this._waiter) this.log('replay: no early OK from the firmware, streaming anyway (old firmware?)');

      let doneLane = null;
      const done = this._expect(Infinity).then((r) => { doneLane = r; return r; }, () => null);
      const lane = (i) => bytes.subarray(i * LANE, Math.min((i + 1) * LANE, bytes.length));
      let sent = 0, sentSinceBs = 0, lastBsAt = 0, underrun = false;
      const send = (i) => { this.sendFrame(null, lane(i)); sent++; sentSinceBs++; };
      const estimate = () => {   // bytes queued on the device: last report + sent since - played since
        if (this.bufferLevel < 0) return sent * LANE;
        if (this.bsAt !== lastBsAt) { lastBsAt = this.bsAt; sentSinceBs = 0; }
        return this.bufferLevel + sentSinceBs * LANE - ((now() - this.bsAt) / laneMs) * LANE;
      };
      const prefill = Math.min(lanes, Math.floor(Math.min(ring - 2 * LANE, 252) / LANE));
      for (let i = 0; i < prefill; i++) send(i);
      let deadline = now() + laneMs, i = prefill, lastTick = now();
      while (i < lanes) {
        if (signal?.aborted || !this.output) break;
        if (doneLane) { underrun = true; break; }   // the device ran dry and ended the replay early
        const t = now();
        let burst = 0;
        while (i < lanes && deadline <= t && burst < 48) {
          if (estimate() > ring - 3 * LANE) { deadline = t + laneMs; break; }   // never overrun the ring
          send(i++); burst++;
          deadline += laneMs;
          const lvl = this.bufferLevel;
          if (lvl > HIGH) deadline += flow; else if (lvl >= 0 && lvl < LOW) deadline -= flow;
        }
        if (deadline < t - 20 * laneMs) deadline = t - 20 * laneMs;   // after a stalled timer, catch up but not unbounded
        if (onProgress && t - lastTick > 100) { lastTick = t; onProgress(i / lanes, this.bufferLevel); }
        // Each buffer-status report from the board also wakes the loop: a tab in the background has its timers held to
        // about once a second, MIDI input is not, so the board's own reports keep the stream fed (measured: a 13 s IR
        // replay from a background tab ran dry at lane 5009 of 9098 on timers alone).
        await new Promise((res) => {
          let t = 0;
          const wake = () => { clearTimeout(t); this.removeEventListener('bs', wake); res(); };
          this.addEventListener('bs', wake);
          t = setTimeout(wake, Math.max(1, Math.min(4, deadline - now())));
        });
      }
      onProgress?.(i / lanes, this.bufferLevel);
      const left = Math.max(0, estimate());
      const wait = (left / LANE) * laneMs + 2500;
      let finished = !!doneLane;
      if (!finished) finished = !!(await Promise.race([done, sleep(wait).then(() => null)]));
      if (!finished) {
        if (this._waiter) { const w = this._waiter; this._waiter = null; w.reject(new EmwError('gone', 'timeout')); }
        this._quietUntil = now() + 200;
      }
      return { lanes, sent, ring, legacy, finished, underrun, aborted: !!signal?.aborted };
    });
  }

  // IR / any carrier-gated replay from a signed-us pulse list; quantised exactly as the apps do (Timings.toBytes).
  async sendPulses(pulsesUs, { pin, carrierHz = 38000, dutyPercent = 50, tickUs = 10, toBytes, signal } = {}) {   // 10 µs: 5 µs garbles (measured)
    const bytes = toBytes(pulsesUs, tickUs, 64 * 1024);
    return this.replay(bytes, { pin, dutyPercent, carrierHz, tickUs, signal });
  }
}

function text(p) { let s = ''; for (const b of p) { if (!b) break; s += String.fromCharCode(b); } return s.trim(); }
