// Infrared protocols: render a key to signed-µs pulses, decode captured pulses back to a key, and map a key to the
// address/command fields people know. Framework-free ES module, shared by the page and test/ir.test.mjs.
//
// A key is {protocol, code}: the frame as it goes on the air, its bits MSB-first in hex, under the protocol names
// of the EMWaver IR database (NEC, NECx2, SONY15, REC80, RC6, ...). render() is a port of
// android/.../signal/IrProtocol.java, the reference, and is held to docs/ir-protocol-vectors.json (every render and
// reject vector, byte for byte). Timings are IrpTransmogrifier's (docs/ir-protocols.md). Added here, not in the Java:
// SONY12 ({40k,600}<1,-1|2,-1>(4,-1,F:7,D:5)), stored as its 12 air bits in 3 hex digits, and real RC5
// ({36k,msb,889}<1,-1|-1,1>(1,~F:1:6,T:1,D:5,F:6)), stored as its 14 air bits in 4 hex digits. The database's own
// "RC5" codes are still refused with the Java's reason (they are not RC5 frames: no start bit).
// Pulses: positive = mark (carrier on), negative = space; no trailing gap, as the Java renders.

export class UnsupportedCode extends Error {}
const fail = (msg) => { throw new UnsupportedCode(msg); };

// ---------------------------------------------------------------- specs (IrProtocol.java)
const spec = (carrierHz, unitUs, leadM, leadS, zm, zs, om, os, trailer, bits, align) =>
  ({ carrierHz, unitUs, leadMarkUs: leadM * unitUs, leadSpaceUs: leadS * unitUs, zm, zs, om, os, trailer, bits, align });
const NEC = spec(38400, 564, 16, 8, 1, 1, 1, 3, true, 32, 'as-is');
const NECX = spec(38400, 564, 8, 8, 1, 1, 1, 3, true, 32, 'as-is');
const PIONEER = spec(40000, 564, 16, 8, 1, 1, 1, 3, true, 32, 'as-is');
const JVC = spec(37900, 527, 16, 8, 1, 1, 1, 3, true, 16, 'as-is');
const SONY12 = spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 12, 'as-is');
const SONY15 = spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 15, 'top15');
const SONY20 = spec(40000, 600, 4, 1, 1, 1, 2, 1, false, 20, 'as-is');
const SHARP = spec(38000, 264, 0, 0, 1, 3, 1, 7, true, 15, 'top15');
const KASEIKYO = spec(37000, 432, 8, 4, 1, 1, 1, 3, true, 48, 'as-is');

// IRP frame periods (^Nm), used only to space repeated frames.
const PERIOD_US = { NEC: 108000, NEC2: 108000, Medion: 108000, NECx1: 108000, NECx2: 108000, Pioneer: 108000,
  JVC: 59080, SONY12: 45000, SONY15: 45000, SONY20: 45000, Sharp: 67000, Denon: 67000, Proton: 63000,
  Samsung36: 108000, RC5: 113778, RC6: 107000 };
const GAP_AFTER_US = { REC80: 173 * 432 };   // Kaseikyo: a fixed gap, not a period

// Signed-µs builder; merges same-sign neighbours (Manchester halves) like IrProtocol.Pulses.
class Pulses {
  constructor() { this.a = []; }
  mark(us) { this.add(us); }
  space(us) { this.add(-us); }
  add(us) {
    if (!us) return;
    const n = this.a.length;
    if (n && (this.a[n - 1] > 0) === (us > 0)) this.a[n - 1] += us; else this.a.push(us);
  }
}

const hexBits = (hex) => [...hex].flatMap((c) => { const v = parseInt(c, 16); return [8, 4, 2, 1].map((m) => (v & m ? 1 : 0)); });
const bitsHex = (bits) => { const b = [...bits]; while (b.length % 4) b.unshift(0); let s = ''; for (let i = 0; i < b.length; i += 4) s += ((b[i] << 3) | (b[i + 1] << 2) | (b[i + 2] << 1) | b[i + 3]).toString(16); return s.toUpperCase(); };

function bitsOf(sp, hex) {
  if (sp.align === 'top15') {
    if (hex.length !== 4) fail('expected 4 hex digits, got ' + hex.length);
    return hexBits(hex).slice(0, 15);
  }
  if (hex.length * 4 !== sp.bits) fail('expected ' + sp.bits + ' bits, got ' + hex.length * 4);
  return hexBits(hex);
}

function emit(out, bits, unit, zm, zs, om, os) {
  for (const one of bits) { out.mark((one ? om : zm) * unit); out.space((one ? os : zs) * unit); }
}
const valBits = (v, n) => Array.from({ length: n }, (_, i) => (v >>> (n - 1 - i)) & 1);

function pulse(sp, hex) {
  const out = new Pulses();
  if (sp.leadMarkUs > 0) { out.mark(sp.leadMarkUs); out.space(sp.leadSpaceUs); }
  emit(out, bitsOf(sp, hex), sp.unitUs, sp.zm, sp.zs, sp.om, sp.os);
  if (sp.trailer) out.mark(sp.unitUs);
  return { pulsesUs: out.a, carrierHz: sp.carrierHz };
}

function proton(hex) {   // {38.5k,500}<1,-1|1,-3>(16,-8,D:8,1,-8,F:8,1)
  if (hex.length !== 4) fail('Proton expects 16 bits, got ' + hex.length * 4);
  const u = 500, v = parseInt(hex, 16), out = new Pulses();
  out.mark(16 * u); out.space(8 * u);
  emit(out, valBits(v >>> 8, 8), u, 1, 1, 1, 3);
  out.mark(u); out.space(8 * u);
  emit(out, valBits(v & 255, 8), u, 1, 1, 1, 3);
  out.mark(u);
  return { pulsesUs: out.a, carrierHz: 38500 };
}

function samsung36(hex) {   // {37.9k,560,33%}<1,-1|1,-3>(4500u,-4500u,D:8,S:8,1,-9,E:4,F:8,~F:8,1)
  if (hex.length !== 7) fail('Samsung36 expects 28 stored bits, got ' + hex.length * 4);
  const u = 560, v = parseInt(hex, 16), ds = (v >>> 12) & 0xffff, e = (v >>> 8) & 15, f = v & 255, out = new Pulses();
  out.mark(4500); out.space(4500);
  emit(out, valBits(ds, 16), u, 1, 1, 1, 3);
  out.mark(u); out.space(9 * u);
  emit(out, valBits(e, 4), u, 1, 1, 1, 3);
  emit(out, valBits(f, 8), u, 1, 1, 1, 3);
  emit(out, valBits(~f & 255, 8), u, 1, 1, 1, 3);
  out.mark(u);
  return { pulsesUs: out.a, carrierHz: 37900 };
}

function rc6(hex, toggle = 0) {   // {36k,444,msb}<-1,1|1,-1>(6,-2,1:1,0:3,<-2,2|2,-2>(T:1),D:8,F:8)
  if (hex.length !== 4) fail('RC6 expects 16 bits, got ' + hex.length * 4);
  const u = 444, v = parseInt(hex, 16), out = new Pulses();
  const man = (b) => { if (b) { out.mark(u); out.space(u); } else { out.space(u); out.mark(u); } };
  out.mark(6 * u); out.space(2 * u);
  man(1); man(0); man(0); man(0);
  if (toggle & 1) { out.mark(2 * u); out.space(2 * u); } else { out.space(2 * u); out.mark(2 * u); }
  for (let i = 15; i >= 0; i--) man((v >>> i) & 1);
  return { pulsesUs: out.a, carrierHz: 36000 };
}

const RC5_REJECT = 'RC5 codes in this database are not RC5 frames';
function rc5(hex, toggle) {   // 14 air bits; a one is space-then-mark. The leading half (idle) is not emitted.
  if (hex.length !== 4) fail(RC5_REJECT);
  let v = parseInt(hex, 16);
  if (v >= 0x4000 || !(v & 0x2000)) fail(RC5_REJECT);
  if (toggle != null) v = (v & ~0x800) | ((toggle & 1) << 11);
  const u = 889, out = new Pulses();
  for (let i = 13; i >= 0; i--) {
    if ((v >>> i) & 1) { if (out.a.length) out.space(u); out.mark(u); } else { out.mark(u); out.space(u); }
  }
  return { pulsesUs: out.a, carrierHz: 36000 };
}

// The protocols render() takes, with a human label.
export const PROTOCOLS = {
  NEC: 'NEC', NEC2: 'NEC2', Medion: 'NEC (Medion)', NECx1: 'NECx1', NECx2: 'NECx2', Pioneer: 'Pioneer', JVC: 'JVC',
  SONY12: 'Sony 12-bit', SONY15: 'Sony 15-bit', SONY20: 'Sony 20-bit', Sharp: 'Sharp', Denon: 'Denon',
  REC80: 'Kaseikyo', Proton: 'Proton', Samsung36: 'Samsung36', RC5: 'RC5', RC6: 'RC6', RAW: 'Raw',
};

// {protocol, code} -> {pulsesUs, carrierHz}. Throws UnsupportedCode rather than guess (the reject vectors).
export function render(protocol, codeHex, { toggle } = {}) {
  const name = (protocol == null ? '' : String(protocol)).trim();
  const hex = (codeHex == null ? '' : String(codeHex)).trim().toUpperCase();
  if (!hex || !/^[0-9A-F]+$/.test(hex)) fail('not a hex code: ' + codeHex);
  switch (name) {
    case 'NEC': case 'NEC2': case 'Medion': return pulse(NEC, hex);
    case 'NECx1': case 'NECx2': return pulse(NECX, hex);
    case 'Pioneer': return pulse(PIONEER, hex);
    case 'JVC': return pulse(JVC, hex);
    case 'SONY12': return pulse(SONY12, hex);
    case 'SONY15': return pulse(SONY15, hex);
    case 'SONY20': return pulse(SONY20, hex);
    case 'Sharp': case 'Denon': return pulse(SHARP, hex);
    case 'REC80':
      if (hex.length !== 12) fail('REC80 code is ' + hex.length * 4 + ' bits, not a complete 48-bit Kaseikyo frame');
      return pulse(KASEIKYO, hex);
    case 'Proton': return proton(hex);
    case 'Samsung36': return samsung36(hex);
    case 'RC5': return rc5(hex, toggle);
    case 'RC6': return rc6(hex, toggle || 0);
    default: return fail('unsupported protocol: ' + name);
  }
}

// What a key sends when pressed: `frames` copies spaced at the protocol's period. Sony receivers act on a repeated
// frame, so Sony sends 3 by default (IRP `*`); everything else sends one, as the old apps did.
export const defaultFrames = (protocol) => (/^SONY/.test(protocol) ? 3 : 1);
export function transmission(key, { frames, toggle } = {}) {
  let one, carrierHz;
  if (key.protocol === 'RAW') {
    one = (key.pulses || []).filter((x) => Number.isFinite(x) && x !== 0).map((x) => Math.round(x));
    carrierHz = key.carrierHz || 38000;
  } else ({ pulsesUs: one, carrierHz } = render(key.protocol, key.code, { toggle }));
  if (!one.length) fail('This key has nothing to send.');
  const n = Math.max(1, Math.min(10, frames ?? defaultFrames(key.protocol)));
  const len = one.reduce((s, x) => s + Math.abs(x), 0);
  const gap = GAP_AFTER_US[key.protocol] || Math.max(PERIOD_US[key.protocol] ? PERIOD_US[key.protocol] - len : 0, 20000);
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i) { if (out[out.length - 1] < 0) out[out.length - 1] -= gap; else out.push(-gap); }
    out.push(...one);
  }
  return { pulsesUs: out, carrierHz, frames: n };
}

// ---------------------------------------------------------------- decoding captured pulses

// Receiver modules stretch marks and shrink spaces by 50-150 µs; 30% (at least 160 µs) covers that and still keeps
// the 1/3 and 3/7 unit classes apart.
const near = (x, t) => Math.abs(x - t) <= Math.max(t * 0.3, 160);

// Frames are cut at spaces longer than this. Above Samsung36's 5.04 ms mid-frame gap, below Sony's ~6 ms minimum gap.
export const FRAME_GAP_US = 5500;
export function splitFrames(pulses, gapUs = FRAME_GAP_US) {
  const frames = []; let cur = [];
  for (const p of pulses) {
    if (p < 0 && (-p > gapUs || !cur.length)) { if (cur.length) frames.push(cur); cur = []; continue; }
    cur.push(p);
  }
  if (cur.length) frames.push(cur);
  return frames.map((f) => (f[f.length - 1] < 0 ? f.slice(0, -1) : f)).filter((f) => f.length);
}

// Pulse-distance bits from index i (a mark): n x (mark, space) then the trailer mark. -> {bits, i after trailer}
function readPD(fr, i, n, unit, zs, os) {
  const bits = [];
  for (let k = 0; k < n; k++, i += 2) {
    const m = fr[i], s = -fr[i + 1];
    if (!(m > 0) || !near(m, unit) || !(s > 0)) return null;
    if (near(s, zs * unit)) bits.push(0); else if (near(s, os * unit)) bits.push(1); else return null;
  }
  if (!(fr[i] > 0) || !near(fr[i], unit)) return null;
  return { bits, i: i + 1 };
}
const lead = (fr, m, s) => fr.length > 2 && fr[0] > 0 && near(fr[0], m) && fr[1] < 0 && near(-fr[1], s);

// Signed pulses -> one level per unit (1 = mark), or null when a pulse is not a whole number of units.
function units(fr, unit) {
  const out = [];
  for (const p of fr) {
    const d = Math.abs(p), k = Math.round(d / unit);
    if (k < 1 || Math.abs(d - k * unit) > unit * 0.35) return null;
    for (let j = 0; j < k; j++) out.push(p > 0 ? 1 : 0);
  }
  return out;
}

const DECODERS = [
  (fr) => (fr.length === 3 && near(fr[0], 9024) && near(-fr[1], 2256) && near(fr[2], 564) ? { repeat: true } : null),
  (fr) => { const r = lead(fr, 9024, 4512) && readPD(fr, 2, 32, 564, 1, 3); return r && r.i === fr.length ? { protocol: 'NEC', code: bitsHex(r.bits) } : null; },
  (fr) => { const r = lead(fr, 4512, 4512) && readPD(fr, 2, 32, 564, 1, 3); return r && r.i === fr.length ? { protocol: 'NECx2', code: bitsHex(r.bits) } : null; },
  (fr) => {   // Samsung36: 16 bits, 1, -9, 20 bits, 1
    const a = lead(fr, 4500, 4500) && readPD(fr, 2, 16, 560, 1, 3);
    if (!a || !(fr[a.i] < 0) || !near(-fr[a.i], 9 * 560)) return null;
    const b = readPD(fr, a.i + 1, 20, 560, 1, 3);
    if (!b || b.i !== fr.length) return null;
    const f = b.bits.slice(4, 12), nf = b.bits.slice(12);
    if (f.some((x, i) => x === nf[i])) return null;
    return { protocol: 'Samsung36', code: bitsHex([...a.bits, ...b.bits.slice(0, 12)]).padStart(7, '0') };
  },
  (fr) => {   // Proton: 8 bits, 1, -8, 8 bits, 1
    const a = lead(fr, 8000, 4000) && readPD(fr, 2, 8, 500, 1, 3);
    if (!a || !(fr[a.i] < 0) || !near(-fr[a.i], 4000)) return null;
    const b = readPD(fr, a.i + 1, 8, 500, 1, 3);
    return b && b.i === fr.length ? { protocol: 'Proton', code: bitsHex([...a.bits, ...b.bits]) } : null;
  },
  (fr) => { const r = lead(fr, 8432, 4216) && readPD(fr, 2, 16, 527, 1, 3); return r && r.i === fr.length ? { protocol: 'JVC', code: bitsHex(r.bits) } : null; },
  (fr) => { const r = lead(fr, 3456, 1728) && readPD(fr, 2, 48, 432, 1, 3); return r && r.i === fr.length ? { protocol: 'REC80', code: bitsHex(r.bits) } : null; },
  (fr) => {   // Sharp / Denon: no leader, 15 bits at 264 µs, spaces 3 / 7 units
    const r = readPD(fr, 0, 15, 264, 3, 7);
    return r && r.i === fr.length ? { protocol: 'Sharp', code: bitsHex([...r.bits, 0]) } : null;
  },
  (fr) => {   // Sony: 4,-1 then pulse-width bits (mark 1 or 2 units, space 1 unit); 12, 15 or 20 of them
    if (!lead(fr, 2400, 600)) return null;
    const bits = [];
    for (let i = 2; i < fr.length; i += 2) {
      const m = fr[i], s = fr[i + 1];
      if (!(m > 0)) return null;
      if (near(m, 600)) bits.push(0); else if (near(m, 1200)) bits.push(1); else return null;
      if (s !== undefined && !(s < 0 && near(-s, 600))) return null;
    }
    if (bits.length === 12) return { protocol: 'SONY12', code: bitsHex(bits).padStart(3, '0') };
    if (bits.length === 15) return { protocol: 'SONY15', code: bitsHex([...bits, 0]).padStart(4, '0') };
    if (bits.length === 20) return { protocol: 'SONY20', code: bitsHex(bits).padStart(5, '0') };
    return null;
  },
  (fr) => {   // RC6 mode 0, 16 bits
    const L = units(fr, 444);
    if (!L || L.length > 52) return null;
    while (L.length < 52) L.push(0);
    const at = (i) => L[i];
    for (let i = 0; i < 6; i++) if (!at(i)) return null;
    if (at(6) || at(7)) return null;
    const bit = (i) => (at(i) === 1 && at(i + 1) === 0 ? 1 : at(i) === 0 && at(i + 1) === 1 ? 0 : -1);
    if (bit(8) !== 1 || bit(10) !== 0 || bit(12) !== 0 || bit(14) !== 0) return null;
    const t = at(16) && at(17) && !at(18) && !at(19) ? 1 : !at(16) && !at(17) && at(18) && at(19) ? 0 : -1;
    if (t < 0) return null;
    const bits = [];
    for (let i = 20; i < 52; i += 2) { const b = bit(i); if (b < 0) return null; bits.push(b); }
    return { protocol: 'RC6', code: bitsHex(bits), toggle: t };
  },
  (fr) => {   // RC5: the idle half of the start bit is not seen
    const L = units(fr, 889);
    if (!L) return null;
    L.unshift(0);
    if (L.length > 28) return null;
    while (L.length < 28) L.push(0);
    const bits = [];
    for (let i = 0; i < 28; i += 2) {
      if (L[i] === 0 && L[i + 1] === 1) bits.push(1); else if (L[i] === 1 && L[i + 1] === 0) bits.push(0); else return null;
    }
    if (!bits[0]) return null;
    return { protocol: 'RC5', code: bitsHex(bits).padStart(4, '0'), toggle: bits[2] };
  },
];

// One frame (starting with a mark, no trailing gap) -> {protocol, code[, toggle]} | {repeat:true} | null.
export function decodeFrame(fr) {
  for (const d of DECODERS) { const r = d(fr); if (r) return r; }
  return null;
}

// A whole capture -> the key it carries. {protocol, code, frames (how many frames agreed)} or, when nothing decodes,
// {protocol:'RAW', pulses, carrierHz: 38000}: the first burst (up to a 20 ms gap) as measured.
export function decodeCapture(pulses) {
  const frames = splitFrames(pulses);
  let best = null, count = 0;
  for (const f of frames) {
    const r = decodeFrame(f);
    if (!r || r.repeat) continue;
    if (!best) { best = r; count = 1; } else if (r.protocol === best.protocol && sameCode(r, best)) count++;
  }
  if (best) return { protocol: best.protocol, code: best.code, frames: count, ...(best.toggle != null ? { toggle: best.toggle } : {}) };
  const burst = splitFrames(pulses, 20000)[0] || [];
  return burst.length >= 2 ? { protocol: 'RAW', pulses: burst.slice(0, 1024), carrierHz: 38000 } : null;
}
const sameCode = (a, b) => (a.protocol === 'RC5' ? (parseInt(a.code, 16) & ~0x800) === (parseInt(b.code, 16) & ~0x800) : a.code === b.code);

// ---------------------------------------------------------------- fields (address / command)

const rev = (v, n) => { let r = 0; for (let i = 0; i < n; i++) r |= ((v >>> i) & 1) << (n - 1 - i); return r >>> 0; };
const h2 = (v, w = 2) => '0x' + v.toString(16).toUpperCase().padStart(w, '0');
const bytes = (hex) => (hex.match(/../g) || []).map((x) => parseInt(x, 16));
const hexOf = (arr) => arr.map((b) => (b & 255).toString(16).toUpperCase().padStart(2, '0')).join('');
const range = (v, max, what) => { if (!Number.isInteger(v) || v < 0 || v > max) fail(`${what} must be 0..${max} (0x${max.toString(16).toUpperCase()}).`); return v; };

// The forms the Send screen offers: fields -> {protocol, code}. `inverse` keys are what describe() gives back.
export const FORMS = [
  { id: 'NEC', label: 'NEC', fields: [['address', 0xff], ['command', 0xff]],
    code: ({ address: d, command: f }) => ({ protocol: 'NEC', code: hexOf([rev(d, 8), rev(~d & 255, 8), rev(f, 8), rev(~f & 255, 8)]) }) },
  { id: 'NECext', label: 'NEC extended (16-bit address)', fields: [['address', 0xffff], ['command', 0xff]],
    code: ({ address: a, command: f }) => ({ protocol: 'NEC', code: hexOf([rev(a & 255, 8), rev(a >> 8, 8), rev(f, 8), rev(~f & 255, 8)]) }) },
  { id: 'Samsung', label: 'Samsung (NECx2)', fields: [['address', 0xff], ['command', 0xff]],
    code: ({ address: d, command: f }) => ({ protocol: 'NECx2', code: hexOf([rev(d, 8), rev(d, 8), rev(f, 8), rev(~f & 255, 8)]) }) },
  { id: 'Samsung36', label: 'Samsung36', fields: [['address', 0xff], ['subaddress', 0xff], ['command', 0xff]],
    code: ({ address: d, subaddress: s, command: f }) => ({ protocol: 'Samsung36',
      code: ((rev(d, 8) << 20 | rev(s, 8) << 12 | rev(f, 8)) >>> 0).toString(16).toUpperCase().padStart(7, '0') }) },
  { id: 'SONY12', label: 'Sony SIRC 12-bit', fields: [['address', 31], ['command', 127]],
    code: ({ address: d, command: f }) => ({ protocol: 'SONY12', code: (rev(f, 7) << 5 | rev(d, 5)).toString(16).toUpperCase().padStart(3, '0') }) },
  { id: 'SONY15', label: 'Sony SIRC 15-bit', fields: [['address', 0xff], ['command', 127]],
    code: ({ address: d, command: f }) => ({ protocol: 'SONY15', code: ((rev(f, 7) << 8 | rev(d, 8)) << 1).toString(16).toUpperCase().padStart(4, '0') }) },
  { id: 'SONY20', label: 'Sony SIRC 20-bit', fields: [['address', 31], ['extended', 0xff], ['command', 127]],
    code: ({ address: d, extended: s, command: f }) => ({ protocol: 'SONY20', code: ((rev(f, 7) << 13) | (rev(d, 5) << 8) | rev(s, 8)).toString(16).toUpperCase().padStart(5, '0') }) },
  { id: 'RC5', label: 'Philips RC5', fields: [['address', 31], ['command', 127]],
    code: ({ address: d, command: f }) => ({ protocol: 'RC5', code: ((1 << 13) | ((((f >> 6) & 1) ^ 1) << 12) | (d << 6) | (f & 63)).toString(16).toUpperCase().padStart(4, '0') }) },
  { id: 'RC6', label: 'Philips RC6 (mode 0)', fields: [['address', 0xff], ['command', 0xff]],
    code: ({ address: d, command: f }) => ({ protocol: 'RC6', code: hexOf([d, f]) }) },
  { id: 'Panasonic', label: 'Panasonic (Kaseikyo)', fields: [['address', 0xff], ['subaddress', 0xff], ['command', 0xff]],
    code: ({ address: d, subaddress: s, command: f }) => ({ protocol: 'REC80', code: hexOf([0x40, 0x04, rev(d, 8), rev(s, 8), rev(f, 8), rev(d ^ s ^ f, 8)]) }) },
  { id: 'JVC', label: 'JVC', fields: [['address', 0xff], ['command', 0xff]],
    code: ({ address: d, command: f }) => ({ protocol: 'JVC', code: hexOf([rev(d, 8), rev(f, 8)]) }) },
  { id: 'RAW', label: 'Raw timings', fields: [] },
];
export const formById = (id) => FORMS.find((f) => f.id === id);

export function encodeForm(id, values) {
  const form = formById(id);
  if (!form || !form.code) fail('unknown form: ' + id);
  const v = {};
  for (const [name, max] of form.fields) v[name] = range(values[name], max, name[0].toUpperCase() + name.slice(1));
  return form.code(v);
}

// {protocol, code} -> {form, values, label, parts:[[name, text]], text}: what the key means, for the screens.
// form/values are set when a Send form produces exactly this code (so a learned key can be edited there).
export function describe(key) {
  const p = key.protocol, c = String(key.code || '').toUpperCase();
  const out = (form, values, label, parts, note = '') => ({ form, values, label, parts, note,
    text: [label, ...parts.map(([n, t]) => `${n} ${t}`)].join(' · ') });
  try {
    if (p === 'RAW') return out(null, null, 'Raw', [['pulses', String((key.pulses || []).length)]]);
    render(p, c);   // throws for what cannot be sent
    const b = bytes(c);
    switch (p) {
      case 'NEC': case 'NEC2': case 'Medion': case 'Pioneer': case 'NECx1': case 'NECx2': {
        const d = rev(b[0], 8), s = rev(b[1], 8), f = rev(b[2], 8), nf = rev(b[3], 8);
        const chk = nf === (~f & 255) ? '' : 'command check byte ' + h2(nf);
        if (/^NECx/.test(p)) {
          if (d === s && !chk) return out('Samsung', { address: d, command: f }, 'Samsung', [['address', h2(d)], ['command', h2(f)]]);
          return out(null, null, PROTOCOLS[p], [['address', h2(d)], ['sub', h2(s)], ['command', h2(f)]], chk);
        }
        const lbl = p === 'Pioneer' ? 'Pioneer' : 'NEC';
        if (s === (~d & 255)) return out(lbl === 'NEC' && !chk ? 'NEC' : null, { address: d, command: f }, lbl, [['address', h2(d)], ['command', h2(f)]], chk);
        return out(lbl === 'NEC' && !chk ? 'NECext' : null, { address: s << 8 | d, command: f }, lbl + ' ext', [['address', h2(s << 8 | d, 4)], ['command', h2(f)]], chk);
      }
      case 'Samsung36': {
        const v = parseInt(c, 16), d = rev((v >>> 20) & 255, 8), s = rev((v >>> 12) & 255, 8), e = (v >>> 8) & 15, f = rev(v & 255, 8);
        return out(e ? null : 'Samsung36', { address: d, subaddress: s, command: f }, 'Samsung36', [['address', h2(d)], ['sub', h2(s)], ...(e ? [['ext', h2(rev(e, 4), 1)]] : []), ['command', h2(f)]]);
      }
      case 'SONY12': case 'SONY15': case 'SONY20': {
        const bits = hexBits(c).slice(p === 'SONY12' ? 0 : 0, p === 'SONY12' ? 12 : p === 'SONY15' ? 15 : 20);
        const num = (a) => a.reduce((x, y) => (x << 1) | y, 0);
        const f = rev(num(bits.slice(0, 7)), 7);
        if (p === 'SONY20') {
          const d = rev(num(bits.slice(7, 12)), 5), s = rev(num(bits.slice(12)), 8);
          return out('SONY20', { address: d, extended: s, command: f }, 'Sony 20-bit', [['address', h2(d)], ['ext', h2(s)], ['command', h2(f)]]);
        }
        const nd = p === 'SONY12' ? 5 : 8, d = rev(num(bits.slice(7, 7 + nd)), nd);
        return out(p, { address: d, command: f }, PROTOCOLS[p], [['address', h2(d)], ['command', h2(f)]]);
      }
      case 'RC5': {
        const v = parseInt(c, 16), d = (v >> 6) & 31, f = (v & 63) | ((((v >> 12) & 1) ^ 1) << 6);
        return out('RC5', { address: d, command: f }, 'RC5', [['address', h2(d)], ['command', h2(f)]]);
      }
      case 'RC6': return out('RC6', { address: b[0], command: b[1] }, 'RC6', [['address', h2(b[0])], ['command', h2(b[1])]]);
      case 'REC80': {
        if (b[0] === 0x40 && b[1] === 0x04) {
          const d = rev(b[2], 8), s = rev(b[3], 8), f = rev(b[4], 8), x = rev(b[5], 8);
          if (x === (d ^ s ^ f)) return out('Panasonic', { address: d, subaddress: s, command: f }, 'Panasonic', [['address', h2(d)], ['sub', h2(s)], ['command', h2(f)]]);
        }
        return out(null, null, 'Kaseikyo', [['vendor', h2(rev(b[0], 8) | rev(b[1], 8) << 8, 4)], ['data', c.slice(4)]]);
      }
      case 'JVC': return out('JVC', { address: rev(b[0], 8), command: rev(b[1], 8) }, 'JVC', [['address', h2(rev(b[0], 8))], ['command', h2(rev(b[1], 8))]]);
      case 'Proton': return out(null, null, 'Proton', [['address', h2(rev(b[0], 8))], ['command', h2(rev(b[1], 8))]]);
      case 'Sharp': case 'Denon': {
        const bits = hexBits(c).slice(0, 15), num = (a) => a.reduce((x, y) => (x << 1) | y, 0);
        const d = rev(num(bits.slice(0, 5)), 5), f = rev(num(bits.slice(5, 13)), 8);
        return out(null, null, 'Sharp / Denon', [['address', h2(d)], ['command', h2(f)]]);
      }
      default: return out(null, null, PROTOCOLS[p] || p, [['code', c]]);
    }
  } catch (e) {
    return { form: null, values: null, label: PROTOCOLS[p] || p || '?', parts: [['code', c]], text: `${p} ${c}`, note: e.message, bad: true };
  }
}
