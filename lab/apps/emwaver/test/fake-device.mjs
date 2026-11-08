// A fake EMWaver for tests and screenshots: the firmware's replies (stm/emwaver-firmware/Core/Src/main.c) for the
// opcodes the web app uses, behind a Web MIDI shim. Runs in node and in the browser (no imports but the codec).
// Every host frame goes through the same 64-byte USB packing the firmware parses (usbd_midi_if.c:86-107), so a frame
// that would be dropped on the wire is dropped here too.

import { LANE, FRAME, OP, CC, SAMPLE, TRANSMIT, STATUS_OK, STATUS_ERR, SNAPSHOT_SIZE, encodeSysex, decodeSysex,
  makeFrame, sysexToUsb, usbToSysex, isZero, u32le } from '../web/emw.js';

const RING = 512;
const rd32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export class FakeEmwaver {
  constructor(opts = {}) {
    this.board = opts.board || 'ism-waver';
    this.version = opts.version || [1, 0, 2];
    this.devName = opts.name ?? 'EMWaver';
    this.legacyTransmit = !!opts.legacyTransmit;   // pre-2026-11-08 firmware: TRANSMIT_START answers only at the end
    this.signal = opts.signal || defaultSignal;    // level(t_us) the sampler sees on GDO0
    this.packetEveryMs = opts.packetEveryMs ?? 1500;
    this.onsysex = null;                           // device -> host
    this.regs = new Uint8Array(0x40);
    this.patable = new Uint8Array(8);
    this.rf = { freq: 433920000, drate: 100000, bw: 812000, dev: 47607, mod: 3, power: 10 };
    this.marc = 0x01; this.preset = 4;
    this.ready = false; this.packet = null;
    this.mode = 'packet';                          // packet | double (sampling) | circular (replay)
    this.ring = []; this.played = []; this.received = 0; this.sent = [];
    this.log = []; this.rxQueue = []; this.lastPacketAt = 0;
    this.unplugged = false;
  }

  // ---- transport
  receive(sysex) {
    if (this.unplugged) return;
    if (sysex.length !== 48) { this.log.push('drop: not one 64-byte transfer'); return; }
    const s = usbToSysex(sysexToUsb(sysex));
    const f = s && decodeSysex(s);
    if (!f) { this.log.push('drop: bad header'); return; }
    this.received++;
    if (this.mode === 'circular') {
      for (let i = 0; i < LANE; i++) {
        if (this.ring.length >= RING - 1) { this.overflow = (this.overflow || 0) + 1; break; }
        this.ring.push(f.stream[i]);
      }
      this.bsPending = true; this._pollTx();
    }
    if (!isZero(f.cmd) && !this.ready) { this.packet = f.cmd.slice(); this.ready = true; setTimeout(() => this._dispatch(), 1); }
  }
  _emitFrame(frame) {
    const sx = usbToSysex(sysexToUsb(encodeSysex(frame)));   // what the host's USB-MIDI stack reassembles
    setTimeout(() => { if (!this.unplugged) this.onsysex?.(sx); }, 0);
  }
  _ok(payload = [], stream = null) { this._reply(STATUS_OK, payload, stream); }
  _err() { this._reply(STATUS_ERR, []); }
  _reply(status, payload, stream = null) {
    const lane = [status, ...payload].slice(0, LANE);
    if (this.mode === 'double' || this.mode === 'circular') { this.pending = lane; return; }   // piggybacked
    this._emitFrame(makeFrame(lane, stream));
  }
  _pollTx() {   // MIDI_PollTx_FS: one BS frame with the latest level, carrying a pending response if any
    if (!this.bsPending) return;
    this.bsPending = false;
    const n = this.ring.length;
    const frame = makeFrame(this.pending || null, [0x42, 0x53, n >> 8, n & 255]);
    this.pending = null;
    this._emitFrame(frame);
  }
  _consume() { this.ready = false; this.packet = null; }

  // ---- command loop (main.c switch)
  _dispatch() {
    const p = this.packet; if (!p) return;
    const op = p[0];
    this.log.push('op ' + op.toString(16) + ' ' + (p[1] ?? 0).toString(16));
    switch (op) {
      case 0x00: this._ok(); break;
      case OP.VERSION: this._ok(this.version); break;
      case OP.BOARD_GET: this._ok([...this.board].map((c) => c.charCodeAt(0))); break;
      case OP.NAME_GET: this._ok([...this.devName].map((c) => c.charCodeAt(0))); break;
      case OP.UID_GET: this._ok([0x31, 0x00, 0x27, 0x00, 0x0e, 0x51, 0x30, 0x34, 0x33, 0x34, 0x38, 0x39]); break;
      case OP.ENTER_DFU: this._ok(); this._consume(); this.inDfu = true; setTimeout(() => this.unplug?.(), 20); return;
      case OP.CC1101: this._cc1101(p); break;
      case OP.SAMPLE: this._sample(p); break;
      case OP.TRANSMIT: this._transmit(p); return;   // consumes itself when the replay ends
      default: this._err();
    }
    this._consume();
  }

  _cc1101(p) {
    if (!(this.board === 'ism-waver' || this.board === 'emwaver')) return this._err();
    const sub = p[1];
    switch (sub) {
      case CC.INIT: return this._ok([0x00, 0x14]);
      case CC.READ: return this._ok([this._readReg(p[2])]);
      case CC.WRITE: this.regs[p[2] & 0x3f] = p[3]; if ((p[2] & 0x3f) === 0x3e) this.patable[0] = p[3]; return this._ok();
      case CC.STROBE: {
        const c = p[2] & 0x3f;
        if (c === 0x34) this.marc = 0x0d; else if (c === 0x36) this.marc = 0x01; else if (c === 0x35) this.marc = 0x13;
        return this._ok([0x0f]);
      }
      case CC.READ_ALL: {
        const snap = new Uint8Array(SNAPSHOT_SIZE);
        snap.set(this.regs.subarray(0, 47), 0);
        for (let i = 0; i < 14; i++) snap[47 + i] = this._readReg(0x30 + i);
        snap.set(this.patable, 61);
        this._ok([SNAPSHOT_SIZE, 5]);
        for (let i = 0; i < 5; i++) {
          const st = new Uint8Array(LANE); st[0] = 0xc1; st[1] = i;
          st.set(snap.subarray(i * 16, Math.min(SNAPSHOT_SIZE, i * 16 + 16)), 2);
          this._emitFrame(makeFrame(null, st));
        }
        return;
      }
      case CC.GET_RF: {
        const r = this.rf;
        return this._ok([...u32le(r.freq), ...u32le(r.drate), (r.bw / 1000) & 255, (r.bw / 1000) >> 8,
          Math.round(r.dev / 100) & 255, Math.round(r.dev / 100) >> 8, r.mod, r.power & 255, this.marc]);
      }
      case CC.SET_FREQ: this.rf.freq = rd32(p, 2); this.marc = 0x01; return this._ok();
      case CC.SET_MOD: this.rf.mod = p[2] & 7; this.regs[0x12] = (this.regs[0x12] & 0x8f) | ((p[2] & 7) << 4); return this._ok();
      case CC.SET_DRATE: this.rf.drate = rd32(p, 2); return this._ok();
      case CC.SET_BW: this.rf.bw = rd32(p, 2); return this._ok();
      case CC.SET_DEV: this.rf.dev = rd32(p, 2); return this._ok();
      case CC.SET_POWER: {
        if (p[2] > 7) return this._err();
        this.rf.power = [-30, -20, -15, -10, 0, 5, 7, 10][p[2]];
        this.patable.fill(0); this.patable[this.rf.mod === 3 ? 1 : 0] = [0x12, 0x0e, 0x1d, 0x34, 0x60, 0x84, 0xc8, 0xc0][p[2]];
        return this._ok();
      }
      case CC.PRESET: {
        if (p[2] > 4) return this._err();
        this.preset = p[2];
        if (p[2] !== 4) Object.assign(this.rf, { freq: 433920000, drate: 100000, mod: 3, power: 10 });
        this.regs[0x06] = p[2] === 2 || p[2] === 3 ? 14 : this.regs[0x06];
        this.marc = p[2] === 0 || p[2] === 2 ? 0x0d : p[2] === 1 ? 0x13 : 0x01;
        return this._ok();
      }
      case CC.PKT_SEND: {
        const len = p[2];
        if (len === 0 || len > 14) return this._err();
        this.sent.push(Array.from(p.subarray(3, 3 + len)));
        this.marc = 0x01;
        return this._ok();
      }
      case CC.PKT_RECV: {
        const t = Date.now();
        if (this.marc === 0x0d && this.packetEveryMs && t - this.lastPacketAt > this.packetEveryMs) {
          this.lastPacketAt = t;
          const len = Math.min(this.regs[0x06] || 14, 14);
          const data = Array.from({ length: len }, (_, i) => (0xa5 + i * 17 + (t >> 4)) & 255);
          return this._ok([len, 0xd8, 0x80 | 0x12, ...data]);
        }
        return this._ok([0, 0, 0]);
      }
      case CC.GDO_ASYNC: case CC.GDO0_DRIVE: return this._ok();
      default: return this._err();
    }
  }

  _readReg(a) {
    const addr = a & 0x3f;
    if (addr === 0x30) return 0x00;            // PARTNUM
    if (addr === 0x31) return 0x14;            // VERSION
    if (addr === 0x34) {                       // RSSI: noise near -100 dBm, a burst every ~2 s
      const t = Date.now() % 2000, dbm = t < 300 ? -48 + Math.random() * 6 : -104 + Math.random() * 6;
      const v = Math.round((dbm + 74) * 2); return v < 0 ? v + 256 : v;
    }
    if (addr === 0x35) return this.marc;
    return this.regs[addr];
  }

  // ---- sampler (main.c EMW_OP_SAMPLE + try_send_sampling_superframe)
  _sample(p) {
    if (p[1] === SAMPLE.START) {
      if (p[2] > 31) return this._err();
      this.tickUs = Math.max(5, p[3] || 5);
      this.mode = 'double'; this.sampleIdx = 0;
      this._ok();                     // pending: rides on the first sample frame
      const laneUs = LANE * 8 * this.tickUs, t0 = Date.now();
      let lanes = 0;
      this.sampleTimer = setInterval(() => {
        const due = Math.floor(((Date.now() - t0) * 1000) / laneUs);
        for (; lanes < due; lanes++) {
          const lane = new Uint8Array(LANE);
          for (let b = 0; b < LANE * 8; b++) {
            const tUs = (this.sampleIdx++) * this.tickUs;
            if (this.signal(tUs)) lane[b >> 3] |= 1 << (b & 7);
          }
          this._emitFrame(makeFrame(this.pending || null, lane));
          this.pending = null;
        }
      }, 5);
      return;
    }
    if (p[1] === SAMPLE.STOP) {
      clearInterval(this.sampleTimer); this.sampleTimer = 0;
      this.mode = 'packet';
      return this._ok();
    }
    this._err();
  }

  // ---- replay (main.c EMW_OP_TRANSMIT, 2026-11-08: OK + u16 ring first, plain OK when the ring runs dry)
  _transmit(p) {
    if (p[1] === TRANSMIT.STOP) { this._ok(); this._consume(); return; }
    if (p[1] !== TRANSMIT.START || p[2] > 3) { this._err(); this._consume(); return; }
    this.txConfig = { pin: p[2], duty: p[3] || 50, hz: rd32(p, 4), tick: Math.max(5, p[8] || 5) };
    this.ring = []; this.played = []; this.overflow = 0;
    this.mode = 'circular';
    if (!this.legacyTransmit) this._emitFrame(makeFrame([STATUS_OK, RING & 255, RING >> 8], null));   // sent directly
    const laneMs = (LANE * 8 * this.txConfig.tick) / 1000, t0 = Date.now();
    let started = false, tPlay = 0, playedBytes = 0;
    this.txTimer = setInterval(() => {
      const t = Date.now();
      if (!started) {
        if (this.ring.length >= 250 || t - t0 > 2000) { started = true; tPlay = t; } else return;
      }
      const due = Math.floor(((t - tPlay) / laneMs) * LANE);
      while (playedBytes < due && this.ring.length) { this.played.push(this.ring.shift()); playedBytes++; }
      if (!this.ring.length) {   // while (bytes available != 0) ... ended
        clearInterval(this.txTimer);
        this.mode = 'packet'; this.ring = [];
        this._emitFrame(makeFrame([STATUS_OK], null));
        this._consume();
      }
    }, 2);
  }

  unplugHard() { this.unplugged = true; clearInterval(this.sampleTimer); clearInterval(this.txTimer); }
}

// A 433 MHz fixed-code remote: 24 bits, 350/1050 us PWM, 11 ms sync gap, repeated; silence between presses.
export function defaultSignal(tUs) {
  const press = tUs % 600000; if (press > 200000) return 0;
  const frameUs = 24 * 1400 + 11200, t = press % frameUs;
  if (t >= 24 * 1400) return t < 24 * 1400 + 350 ? 1 : 0;
  const bit = Math.floor(t / 1400), code = 0x5a3c96, one = (code >> (23 - bit)) & 1, inBit = t % 1400;
  return inBit < (one ? 1050 : 350) ? 1 : 0;
}

// ---- Web MIDI shim: navigator.requestMIDIAccess() look-alike wired to a FakeEmwaver.
export function fakeMidiAccess(dev, { portName = 'EMWaver', plugged = true, extraPorts = true } = {}) {
  const inputs = new Map(), outputs = new Map();
  const access = { inputs, outputs, sysexEnabled: true, onstatechange: null };
  const fire = (port) => access.onstatechange?.({ port });
  let n = 0;
  const makePorts = () => {
    n++;
    const input = { id: 'emw-in-' + n, name: portName, manufacturer: 'EMWaver', type: 'input', state: 'connected', connection: 'closed',
      onmidimessage: null, open() { this.connection = 'open'; return Promise.resolve(this); }, close() { return Promise.resolve(this); } };
    const output = { id: 'emw-out-' + n, name: portName, manufacturer: 'EMWaver', type: 'output', state: 'connected', connection: 'closed',
      open() { this.connection = 'open'; return Promise.resolve(this); }, close() { return Promise.resolve(this); },
      send(data) { if (this.state === 'connected') dev.receive(Uint8Array.from(data)); } };
    dev.onsysex = (sx) => input.onmidimessage?.({ data: sx, timeStamp: 0 });
    return { input, output };
  };
  let cur = null;
  access.plug = () => {
    if (cur) return;
    dev.unplugged = false; dev.inDfu = false; dev.mode = 'packet'; dev.ready = false;
    cur = makePorts(); inputs.set(cur.input.id, cur.input); outputs.set(cur.output.id, cur.output);
    fire(cur.input); fire(cur.output);
  };
  access.unplug = () => {
    if (!cur) return;
    dev.unplugHard();
    cur.input.state = cur.output.state = 'disconnected';
    inputs.delete(cur.input.id); outputs.delete(cur.output.id);
    const c = cur; cur = null; fire(c.input); fire(c.output);
  };
  dev.unplug = access.unplug;
  if (extraPorts) {   // a port that must not be picked
    const thru = { id: 'thru', name: 'Midi Through Port-0', type: 'input', state: 'connected', onmidimessage: null, open: async () => {} };
    const thruOut = { id: 'thru-o', name: 'Midi Through Port-0', type: 'output', state: 'connected', open: async () => {}, send() { throw new Error('wrong port'); } };
    inputs.set(thru.id, thru); outputs.set(thruOut.id, thruOut);
  }
  if (plugged) access.plug();
  return access;
}
