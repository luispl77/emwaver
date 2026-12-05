// Packed sample buffer (1 bit per tick, LSB first) <-> signed-microsecond pulse list (+ mark, - space).
// A port of android/.../signal/Timings.java, which is the reference (CLAUDE.md §3, docs/timings-vectors.json):
// the division is done in 32-bit float as Java does (Math.abs(us) / (float) period), so the fixture's
// "tobytes-float-vs-double" vector gives Java's answer here, not Swift's. test/timings.test.mjs holds it to the fixture.

const f32 = Math.fround;
// Java: Math.round(Math.abs(us) / (float) period) for ints that fit a float exactly.
const runOf = (us, period) => Math.max(0, Math.round(f32(f32(Math.abs(us)) / f32(period))));

export function toBytes(pulsesUs, periodUs, maxBytes) {
  const period = Math.max(1, periodUs | 0), maxBits = maxBytes * 8;
  let total = 0;
  for (const us of pulsesUs) {
    total += runOf(us, period);
    if (total >= maxBits) { total = maxBits; break; }
  }
  const out = new Uint8Array((total + 7) >> 3);
  let bit = 0;
  for (const us of pulsesUs) {
    if (bit >= total) break;
    const run = Math.min(runOf(us, period), total - bit);
    if (us > 0) for (let j = 0; j < run; j++) { const i = bit + j; out[i >> 3] |= 1 << (i & 7); }
    bit += run;
  }
  return out;
}

export function fromBytes(buffer, periodUs) {
  const period = Math.max(1, periodUs | 0);
  if (!buffer || !buffer.length) return [];
  const bits = buffer.length * 8, out = [];
  let cur = buffer[0] & 1, run = 1;
  for (let i = 1; i < bits; i++) {
    const v = (buffer[i >> 3] >> (i & 7)) & 1;
    if (v === cur) run++;
    else { out.push(cur ? run * period : -(run * period)); cur = v; run = 1; }
  }
  out.push(cur ? run * period : -(run * period));
  return out;
}

// "9000 -4500 560 -560" (spaces and/or commas) -> ints, zeros and non-numbers dropped, as Integer.parseInt would.
export function parse(text) {
  if (text == null) return [];
  const out = [];
  for (const tok of String(text).trim().split(/[\s,]+/)) {
    if (!/^[+-]?\d+$/.test(tok)) continue;
    const v = Number(tok);
    if (v > 2147483647 || v < -2147483648) continue;
    if (v !== 0) out.push(v);
  }
  return out;
}

export const format = (pulsesUs) => pulsesUs.join(' ');
