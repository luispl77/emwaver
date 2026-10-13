// EMWaver frame over the CDC byte stream: 0xA5 0x5A + 36 bytes (cmd lane 18 + stream lane 18).
// Text (the console) and binary packets share the port; 0xA5 is not ASCII so they never collide.
export const SYNC0 = 0xa5, SYNC1 = 0x5a, LANE = 18, FRAME = 36;

export class Demux {
  constructor(onText, onFrame) {
    this.onText = onText; this.onFrame = onFrame;
    this.state = 0; this.buf = new Uint8Array(FRAME); this.n = 0; this.t0 = 0;
    this.dec = new TextDecoder();
  }
  feed(bytes) {
    let text = [];
    const flush = () => { if (text.length) { this.onText(this.dec.decode(Uint8Array.from(text), { stream: true })); text = []; } };
    for (const c of bytes) {
      if (this.state !== 0 && performance.now() - this.t0 > 500) this.state = 0;   // stalled half packet
      if (this.state === 0) {
        if (c === SYNC0) { flush(); this.state = 1; this.t0 = performance.now(); } else text.push(c);
      } else if (this.state === 1) {
        if (c === SYNC1) { this.state = 2; this.n = 0; } else { this.state = 0; if (c === SYNC0) { this.state = 1; this.t0 = performance.now(); } else text.push(c); }
      } else {
        this.buf[this.n++] = c;
        if (this.n === FRAME) { this.state = 0; this.onFrame(this.buf.slice()); }
      }
    }
    flush();
  }
}

export class LinkError extends Error {}

class Link {
  constructor() { this.writer = null; this.waiter = null; this.chain = Promise.resolve(); this.listeners = new Set(); }
  get connected() { return !!this.writer; }
  onChange(fn) { this.listeners.add(fn); }
  setWriter(fn) { this.writer = fn; if (!fn && this.waiter) { this.waiter.reject(new LinkError('Serial port closed.')); this.waiter = null; } this.listeners.forEach((f) => f(!!fn)); }
  frame(frame) {   // called by the demux for each full frame
    if (this.waiter) { const w = this.waiter; this.waiter = null; clearTimeout(w.timer); w.resolve(frame); }
  }
  // Send [opcode, args...]; resolves { ok, status, payload(17 bytes) }. One request at a time.
  request(cmd, timeoutMs = 1500) {
    const run = async () => {
      if (!this.writer) throw new LinkError('Serial port is not open.');
      const pkt = new Uint8Array(2 + FRAME); pkt[0] = SYNC0; pkt[1] = SYNC1; pkt.set(cmd, 2);
      const reply = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this.waiter = null; reject(new LinkError('No answer from the board.')); }, timeoutMs);
        this.waiter = { resolve, reject, timer };
      });
      reply.catch(() => {});
      await this.writer(pkt);
      const f = await reply;
      return { ok: f[0] === 0x80, status: f[0], payload: f.slice(1, LANE) };
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }
}
export const link = new Link();
