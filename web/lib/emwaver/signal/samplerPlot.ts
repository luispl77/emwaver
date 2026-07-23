/*
 * Signal DSP for the timing chart.
 *
 * A capture is a packed buffer of 1 bit per sample, LSB-first, taken at a fixed
 * device tick (µs per sample). The chart is a *timing diagram*: it works in real
 * time (µs) off the run-length structure of the signal — the marks and spaces —
 * not a per-sample square wave indexed by sample number. `extractEdges` turns the
 * bit buffer into its transitions once; `runAt`/`levelAt` answer "what pulse is
 * under the cursor" for measurement. `buildSamplerPlot` remains as a bounded
 * fallback for pathological (near-noise) captures with more edges than pixels.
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

export interface Edges {
  /** Level (0/1) of the very first sample. */
  firstLevel: number;
  /** Sample indices where the level flips, strictly increasing, in (0, total). */
  transitions: number[];
  /** Total sample count. */
  total: number;
}

/** Run-length encode the packed buffer into its level transitions (once). */
export function extractEdges(buffer: Uint8Array): Edges {
  const total = buffer.length * 8;
  const transitions: number[] = [];
  if (total === 0) return { firstLevel: 0, transitions, total };
  const bitAt = (k: number): number => (buffer[k >> 3] >> (k & 7)) & 1;
  let prev = bitAt(0);
  const firstLevel = prev;
  for (let k = 1; k < total; k += 1) {
    const b = bitAt(k);
    if (b !== prev) {
      transitions.push(k);
      prev = b;
    }
  }
  return { firstLevel, transitions, total };
}

/** Count of transitions at or before sample `s` (binary search). */
function countUpTo(transitions: number[], s: number): number {
  let lo = 0;
  let hi = transitions.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (transitions[mid] <= s) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First transition index strictly greater than sample `s` (binary search). */
export function firstTransitionAfter(transitions: number[], s: number): number {
  return countUpTo(transitions, s);
}

/** Level (0/1) at a sample. */
export function levelAt(edges: Edges, sample: number): number {
  const c = countUpTo(edges.transitions, Math.floor(sample));
  return (edges.firstLevel ^ (c & 1)) & 1;
}

export interface Run {
  /** First sample of the run (inclusive). */
  start: number;
  /** One past the last sample of the run (exclusive). */
  end: number;
  /** 1 = mark (high/on), 0 = space (low/off). */
  level: number;
}

/** The pulse (run of constant level) that contains `sample`. */
export function runAt(edges: Edges, sample: number): Run | null {
  const { transitions, total, firstLevel } = edges;
  if (total <= 0) return null;
  const s = Math.max(0, Math.min(total - 1, Math.floor(sample)));
  const c = countUpTo(transitions, s);
  const start = c === 0 ? 0 : transitions[c - 1];
  const end = c < transitions.length ? transitions[c] : total;
  const level = (firstLevel ^ (c & 1)) & 1;
  return { start, end, level };
}

/*
 * Fallback: bin a packed sample buffer into a 0/1 square wave over [xMin, xMax].
 * A bin reads high if ANY sample in it is high, so narrow pulses survive. Used
 * only when a window holds more transitions than we want to draw as exact steps.
 */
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
      dataY.push(bitAt(k) ? 1 : 0);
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
      dataY.push(high);
    }
  }
  return { xMin: lo, xMax: hi, dataX, dataY };
}
