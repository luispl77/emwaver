/*
 * Signal timing conversions — the bridge between the device's packed capture
 * buffer (1 bit per sample, LSB-first, 8 samples/byte) and human/IR-friendly
 * signed-microsecond pulse lists.
 *
 * Ported verbatim from the legacy .emw layer so behaviour is byte-identical:
 *   - parseTimings / timingsToBytes  ← assets/default-scripts/sampler.emw
 *   - bytesToSignedTimings           ← runtime.ts Sampler.buildSignedRawTimings
 *
 * These same conversions turn IrpTransmogrifier-rendered IR pulses (µs on/off
 * durations) into a transmittable sample buffer for the retransmit path.
 */

/** Parse a whitespace/comma-separated signed-µs pulse list into numbers (zeros dropped). */
export function parseTimings(text: string): number[] {
  return String(text || "")
    .split(/[\s,]+/g)
    .map((token) => parseInt(token, 10))
    .filter((n) => isFinite(n) && n !== 0);
}

/**
 * Quantize a signed-µs pulse list into the device's packed sample bytes at
 * `periodUs` per sample. Positive = high (carrier gated on), negative = low.
 * Bounded to `maxBytes`. Mirror of sampler.emw `timingsToBytes`.
 */
export function timingsToBytes(pulsesUs: number[], periodUs: number, maxBytes: number): Uint8Array {
  const period = Math.max(1, periodUs);
  const maxBits = maxBytes * 8;
  let total = 0;
  for (let idx = 0; idx < pulsesUs.length; idx += 1) {
    total += Math.max(0, Math.round(Math.abs(pulsesUs[idx]) / period));
    if (total >= maxBits) {
      total = maxBits;
      break;
    }
  }
  const out = new Uint8Array(Math.ceil(total / 8));
  let bit = 0;
  for (let i0 = 0; i0 < pulsesUs.length && bit < total; i0 += 1) {
    const us = pulsesUs[i0];
    const high = us > 0;
    let run = Math.max(0, Math.round(Math.abs(us) / period));
    run = Math.min(run, total - bit);
    if (high) {
      for (let j = 0; j < run; j += 1) {
        const index = bit + j;
        out[index >> 3] |= 1 << (index & 7);
      }
    }
    bit += run;
  }
  return out;
}

/**
 * Run-length encode a packed sample buffer (LSB-first) into a signed-µs pulse
 * list string: positive = high run, negative = low run. Mirror of runtime.ts
 * `buildSignedRawTimings`. Inverse-ish of timingsToBytes (lossy by tick size).
 */
export function bytesToSignedTimings(buffer: Uint8Array, periodUs: number): string {
  const period = Math.max(1, periodUs);
  const bits: number[] = [];
  for (const byte of buffer) {
    for (let b = 0; b < 8; b += 1) bits.push((byte >> b) & 1);
  }
  if (bits.length === 0) return "";

  const pulses: number[] = [];
  let current = bits[0];
  let run = 1;
  for (let i = 1; i < bits.length; i += 1) {
    if (bits[i] === current) {
      run += 1;
    } else {
      pulses.push(current ? run * period : -(run * period));
      current = bits[i];
      run = 1;
    }
  }
  pulses.push(current ? run * period : -(run * period));
  return pulses.join(" ");
}
