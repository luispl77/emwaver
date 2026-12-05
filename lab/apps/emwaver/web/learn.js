// Learning a key: the sampler on the IR receive pin, decoded while it runs. No DOM; test/transport.test.mjs drives it
// against the fake board.
//
// IR_RX is emw.irRxPin() (PA0 on the EMWaver board), sampled 1 bit per tick (main.c EMW_OP_SAMPLE). The receiver module's output is
// active low: idle reads 1, a burst of carrier reads 0. The idle level is taken from the first lane rather than
// assumed, so a board wired the other way round still decodes.

import { PIN, LANE } from './emw.js';
import { fromBytes } from './timings.js';
import { decodeCapture } from './ir.js';

export const LEARN_TICK_US = 10;   // 100 kHz sampling: 694 frames/s on USB, half the Sub-GHz sampler's load

const now = () => (globalThis.performance ? performance.now() : Date.now());

export class Learner {
  constructor(emw, { tickUs = LEARN_TICK_US, quietMs = 160, maxBurstMs = 1500, timeoutMs = 30000 } = {}) {
    Object.assign(this, { emw, tickUs, quietMs, maxBurstMs, timeoutMs });
    this.state = 'off';   // off | listening | active | done
  }

  async start() {
    this.lanes = 0; this.total = 0;              // lanes / bytes read so far
    this.idle = -1;                              // idle byte, 0xFF or 0x00
    this.chunks = []; this.startByte = -1; this.lastActive = -1;
    this.t0 = now(); this.result = null; this.pulses = null;
    await this.emw.sampleStart({ pin: this.emw.irRxPin ? this.emw.irRxPin() : PIN.IR_RX, tickUs: this.tickUs });
    this.state = 'listening';
  }

  get elapsedMs() { return now() - this.t0; }

  // Pull what arrived since the last poll. -> state; 'done' means call stop().
  poll() {
    if (this.state !== 'listening' && this.state !== 'active') return this.state;
    const bytes = this.emw.sampledSince(this.lanes);
    this.lanes += bytes.length / LANE;
    if (bytes.length) {
      if (this.idle < 0) { let ones = 0; for (let i = 0; i < 8; i++) ones += (bytes[0] >> i) & 1; this.idle = ones >= 4 ? 0xff : 0x00; }
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === this.idle) continue;
        const at = this.total + i;
        if (this.startByte < 0) { this.startByte = Math.max(0, at - 1); this.state = 'active'; }
        this.lastActive = at;
      }
      if (this.startByte >= 0) {
        const from = Math.max(0, this.startByte - this.total);
        this.chunks.push(from ? bytes.subarray(from) : bytes);
      }
      this.total += bytes.length;
    }
    const usPerByte = 8 * this.tickUs;
    if (this.state === 'active') {
      const quiet = ((this.total - 1 - this.lastActive) * usPerByte) / 1000;
      const burst = ((this.total - this.startByte) * usPerByte) / 1000;
      if (quiet >= this.quietMs || burst >= this.maxBurstMs) this.state = 'done';
    } else if (this.elapsedMs > this.timeoutMs) this.state = 'done';
    return this.state;
  }

  // Stop the sampler and decode. -> {protocol, code, ...} | {protocol:'RAW', pulses, ...} | null (nothing heard)
  async stop() {
    if (this.state === 'off') return null;
    try { await this.emw.sampleStop(); } catch { /* unplugged: decode what we have */ }
    if (this.state !== 'done') this.poll();
    this.state = 'off';
    if (this.startByte < 0) return null;
    const n = this.chunks.reduce((s, c) => s + c.length, 0), buf = new Uint8Array(n);
    let o = 0; for (const c of this.chunks) { buf.set(c, o); o += c.length; }
    const raw = fromBytes(buf, this.tickUs);
    this.pulses = this.idle === 0xff ? raw.map((x) => -x) : raw;   // + = carrier seen
    this.result = decodeCapture(this.pulses);
    return this.result;
  }
}
