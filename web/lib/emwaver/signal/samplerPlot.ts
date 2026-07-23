/*
 * Bin a packed sample buffer (1 bit per sample, LSB-first) into a 0/255
 * square-wave plot over [xMin, xMax] in sample units.
 *
 * Ported verbatim from Engine.buildSamplerPlot (runtime.ts). When a bin spans
 * more than one sample it reports high if ANY sample in it is high, so narrow
 * pulses survive downsampling. This replaces the worker-side "samplerBits" plot
 * source — the hardcoded SignalPlot now bins on the main thread directly.
 */

export interface SamplerPlotData {
  xMin: number;
  xMax: number;
  dataX: number[];
  dataY: number[];
}

/** Total number of samples (bits) held in a packed buffer. */
export function totalBits(buffer: Uint8Array): number {
  return buffer.length * 8;
}

export function buildSamplerPlot(
  buffer: Uint8Array,
  xMin: number,
  xMax: number,
  bins: number,
): SamplerPlotData {
  const total = buffer.length * 8;
  let lo = Math.max(0, Math.floor(isFinite(xMin) ? xMin : 0));
  let hi = Math.min(total, Math.ceil(isFinite(xMax) ? xMax : total));
  if (!(hi > lo)) {
    lo = 0;
    hi = total;
  }

  const dataX: number[] = [];
  const dataY: number[] = [];
  const span = hi - lo;
  if (span <= 0) return { xMin: lo, xMax: hi, dataX, dataY };

  const n = Math.max(1, Math.min(Math.floor(bins) || 400, 6000));
  const bitAt = (k: number): number => (buffer[k >> 3] >> (k & 7)) & 1;
  const step = span / n;

  if (step <= 1) {
    for (let k = lo; k < hi; k += 1) {
      dataX.push(k);
      dataY.push(bitAt(k) ? 255 : 0);
    }
  } else {
    for (let i = 0; i < n; i += 1) {
      const a = lo + Math.floor(i * step);
      const b = Math.min(hi, lo + Math.floor((i + 1) * step));
      let high = 0;
      for (let k = a; k < b; k += 1) {
        if (bitAt(k)) {
          high = 1;
          break;
        }
      }
      dataX.push(a);
      dataY.push(high ? 255 : 0);
    }
  }
  return { xMin: lo, xMax: hi, dataX, dataY };
}
