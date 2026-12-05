// Sampler scope: the packed capture buffer (1 bit per tick, LSB first, as the firmware streams it) and the chart.
// Port of the Android Sampler's NativeBuffer.compressDataBits (min/max binning: a bin that holds both levels is drawn
// as a band) on a <canvas>, with a block summary so a 1 MB capture still bins in well under a frame.

const BLK = 16;            // bytes per summary block (128 samples)
const LOW = 1, HIGH = 2;   // flag bits: the range holds a 0 / a 1

// ---------------------------------------------------------------- buffer

export class BitBuf {
  constructor() { this.bytes = new Uint8Array(4096); this.len = 0; this.sum = new Uint8Array(256); }
  get bits() { return this.len * 8; }
  view() { return this.bytes.subarray(0, this.len); }
  copy() { return this.bytes.slice(0, this.len); }
  clear() { this.len = 0; }
  set(u8) { this.len = 0; this.append(u8); }
  append(u8) {
    if (!u8 || !u8.length) return;
    const need = this.len + u8.length;
    if (need > this.bytes.length) {
      let cap = this.bytes.length; while (cap < need) cap *= 2;
      const nb = new Uint8Array(cap); nb.set(this.bytes.subarray(0, this.len)); this.bytes = nb;
    }
    const from = this.len;
    this.bytes.set(u8, from); this.len = need;
    const nBlk = Math.ceil(need / BLK);
    if (nBlk > this.sum.length) {
      let cap = this.sum.length; while (cap < nBlk) cap *= 2;
      const ns = new Uint8Array(cap); ns.set(this.sum); this.sum = ns;
    }
    for (let k = Math.floor(from / BLK); k < nBlk; k++) {
      let f = 0;
      const a = k * BLK, b = Math.min(need, a + BLK);
      for (let i = a; i < b && f !== 3; i++) { const v = this.bytes[i]; f |= v === 0 ? LOW : v === 255 ? HIGH : 3; }
      this.sum[k] = f;
    }
  }
  bit(i) { return (this.bytes[i >> 3] >> (i & 7)) & 1; }

  // LOW | HIGH flags of the samples [a, b).
  flags(a, b) {
    const B = this.bytes, S = this.sum, full = this.len;
    let f = 0, i = a;
    while (i < b && (i & 7)) { f |= this.bit(i) ? HIGH : LOW; i++; }
    while (i + 8 <= b) {
      const by = i >> 3;
      if (by % BLK === 0 && i + BLK * 8 <= b && by + BLK <= full) { f |= S[by / BLK]; i += BLK * 8; }
      else { const v = B[by]; f |= v === 0 ? LOW : v === 255 ? HIGH : 3; i += 8; }
      if (f === 3) return 3;
    }
    while (i < b) { f |= this.bit(i) ? HIGH : LOW; i++; if (f === 3) return 3; }
    return f;
  }

  // First sample after i whose level differs from sample i (or end).
  nextChange(i, end = this.bits) {
    if (i >= end) return end;
    const v = this.bit(i), same = v ? 255 : 0, sf = v ? HIGH : LOW, B = this.bytes;
    let j = i + 1;
    while (j < end && (j & 7)) { if (this.bit(j) !== v) return j; j++; }
    while (j + 8 <= end) {
      const by = j >> 3;
      if (by % BLK === 0 && j + BLK * 8 <= end && by + BLK <= this.len && this.sum[by / BLK] === sf) { j += BLK * 8; continue; }
      if (B[by] === same) { j += 8; continue; }
      break;
    }
    while (j < end) { if (this.bit(j) !== v) return j; j++; }
    return end;
  }
  // First sample of the run that holds sample i.
  runStart(i, start = 0) {
    if (i <= start) return start;
    const v = this.bit(i), same = v ? 255 : 0, B = this.bytes;
    let j = i;
    while (j > start && (j & 7)) { if (this.bit(j - 1) !== v) return j; j--; }
    while (j - 8 >= start && B[(j >> 3) - 1] === same) j -= 8;
    while (j > start) { if (this.bit(j - 1) !== v) return j; j--; }
    return start;
  }
}

// ---------------------------------------------------------------- formatting

export function fmtUs(us, digits) {
  const a = Math.abs(us);
  if (a < 1000) return `${+us.toFixed(digits ?? 0)} µs`;
  if (a < 1e6) return `${+(us / 1000).toFixed(digits ?? (a < 1e4 ? 3 : 2))} ms`;
  return `${+(us / 1e6).toFixed(digits ?? 3)} s`;
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw)), n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

// ---------------------------------------------------------------- scope

const C = { grid: '#18202b', gridMajor: '#222c3a', axis: '#2b3340', text: '#6b7686', trace: '#4cc2ff',
  band: 'rgba(76,194,255,0.42)', label: '#9aa6b8', cursor: '#ffd479', empty: '#5d6878', tip: 'rgba(12,15,19,0.92)' };
let themed = false;
function theme() {   // the palette from style.css custom properties, read once (the fallbacks above stay if one is missing)
  if (themed) return; themed = true;
  const s = getComputedStyle(document.documentElement), v = (n, d) => s.getPropertyValue(n).trim() || d;
  Object.assign(C, { grid: v('--plot-grid', C.grid), gridMajor: v('--plot-major', C.gridMajor), axis: v('--line2', C.axis), text: v('--dim', C.text),
    trace: v('--acc', C.trace), band: v('--plot-band', C.band), label: v('--mut', C.label), cursor: v('--warn', C.cursor), empty: v('--dim', C.empty), tip: v('--plot-tip', C.tip) });
}
const MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,monospace';

export class Scope {
  // opts: { tickUs, onView(view) }  view = { v0, v1 } in samples
  constructor(canvas, buf, opts = {}) {
    theme();
    this.cv = canvas; this.buf = buf; this.tickUs = opts.tickUs || 5; this.onView = opts.onView || (() => {});
    this.onDraw = opts.onDraw || (() => {});
    this.v0 = 0; this.v1 = 0; this.fit = true; this.follow = true;
    this.placeholder = 'No samples yet';
    this.cursor = null;          // sample index under the pointer / last tap
    this.bins = 0; this.pulseLegend = '';
    this.dirty = true; this.visible = true; this._raf = 0;
    this._ptr = new Map(); this._gesture = null; this._lastTap = 0;
    this._bind();
    this._ro = new ResizeObserver(() => this.redraw());
    this._ro.observe(canvas);
  }

  get total() { return this.buf.bits; }
  get span() { return this.v1 - this.v0; }

  // After the buffer grew: keep fitting, keep following the tail, or leave a zoomed view where it is.
  grew() {
    const T = this.total;
    if (this.fit) { this.v0 = 0; this.v1 = T; }
    else if (this.follow) { const w = this.span; this.v1 = T; this.v0 = Math.max(0, T - w); }
    this.redraw();
  }
  reset() { this.fit = true; this.follow = true; this.v0 = 0; this.v1 = this.total; this.cursor = null; this.redraw(); this.onView(this); }

  _clamp() {
    const T = this.total;
    if (!T) { this.v0 = this.v1 = 0; this.fit = true; return; }
    const minW = Math.min(T, 16);
    let w = Math.max(minW, Math.min(T, this.v1 - this.v0));
    if (this.v0 < 0) this.v0 = 0;
    if (this.v0 + w > T) this.v0 = T - w;
    this.v1 = this.v0 + w;
    this.fit = this.v0 <= 0 && this.v1 >= T;
    this.follow = this.v1 >= T;
  }
  zoom(f, cx = 0.5) {   // f < 1 zooms in; cx = fraction of the plot width that stays put
    if (!this.total) return;
    const w = this.span, at = this.v0 + w * cx, nw = w * f;
    this.v0 = at - nw * cx; this.v1 = this.v0 + nw; this._clamp(); this.redraw(); this.onView(this);
  }
  pan(dSamples) {
    if (!this.total) return;
    const w = this.span; this.v0 += dSamples; this.v1 = this.v0 + w; this._clamp(); this.redraw(); this.onView(this);
  }

  redraw() {
    this.dirty = true;
    if (!this._raf && this.visible) this._raf = requestAnimationFrame(() => { this._raf = 0; if (this.dirty) this.draw(); });
  }
  setVisible(on) { this.visible = on; if (on) this.redraw(); }

  _geom() {
    const r = this.cv.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1);
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (this.cv.width !== Math.round(W * dpr) || this.cv.height !== Math.round(H * dpr)) { this.cv.width = Math.round(W * dpr); this.cv.height = Math.round(H * dpr); }
    const L = 20, R = W - 8, T = 10, B = H - 22;
    return { W, H, dpr, L, R, T, B, yHi: T + 16, yLo: B - 12 };
  }
  _xOf(s, g) { return g.L + (s - this.v0) / this.span * (g.R - g.L); }
  _sOf(clientX) {
    const r = this.cv.getBoundingClientRect(), g = { L: 20, R: r.width - 8 };
    const fx = Math.max(0, Math.min(1, (clientX - r.left - g.L) / (g.R - g.L)));
    return { s: this.v0 + fx * this.span, fx };
  }

  draw() {
    this.dirty = false;
    try { this._draw(); } finally { this.onDraw(this); }
  }
  _draw() {
    const g = this._geom(), x = this.cv.getContext('2d');
    x.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
    x.clearRect(0, 0, g.W, g.H);
    const T = this.total;
    if (!T) {
      this._grid(x, g, null);
      x.fillStyle = C.empty; x.font = '13px system-ui,sans-serif'; x.textAlign = 'center';
      x.fillText(this.placeholder, (g.L + g.R) / 2, (g.T + g.B) / 2 + 4); x.textAlign = 'left';
      this.bins = 0; this.pulseLegend = '';
      return;
    }
    if (this.v1 <= this.v0 || this.v1 > T) this._clamp();
    if (this.fit) { this.v0 = 0; this.v1 = T; }
    this._grid(x, g, true);
    const s0 = Math.floor(this.v0), s1 = Math.min(T, Math.ceil(this.v1)), plotW = g.R - g.L;
    const bins = Math.max(1, Math.round(plotW));
    this.bins = bins;
    const yOf = (b) => (b ? g.yHi : g.yLo);
    x.lineWidth = 1.5; x.strokeStyle = C.trace; x.lineJoin = 'miter';
    const perPx = (s1 - s0) / plotW;
    const runs = [];
    if (perPx <= 2) {
      // Exact: one step per run.
      x.beginPath();
      let i = s0, first = true, n = 0;
      while (i < s1) {
        const j = this.buf.nextChange(i, s1), b = this.buf.bit(i);
        const xa = this._xOf(i, g), xb = this._xOf(j, g), y = yOf(b);
        if (first) { x.moveTo(Math.max(g.L, xa), y); first = false; } else x.lineTo(xa, y);
        x.lineTo(Math.min(g.R, xb), y);
        if (n++ < 4000) runs.push([i, j, b]);
        i = j;
      }
      x.stroke();
    } else {
      // Min/max bins: a bin with both levels is a band; single-level bins join up as steps.
      x.beginPath(); x.fillStyle = C.band;
      let cur = -1;
      const bandRects = [];
      for (let k = 0; k < bins; k++) {
        const a = Math.floor(this.v0 + k * perPx), b = Math.min(s1, Math.floor(this.v0 + (k + 1) * perPx));
        if (b <= a) continue;
        const f = this.buf.flags(a, b), xa = g.L + k, xb = g.L + k + 1;
        if (f === 3) {
          bandRects.push(xa);
          const lastBit = this.buf.bit(b - 1);
          if (cur < 0) x.moveTo(xb, yOf(lastBit)); else { x.lineTo(xa, yOf(cur)); x.moveTo(xb, yOf(lastBit)); }
          cur = lastBit;
        } else {
          const lv = f === HIGH ? 1 : 0;
          if (cur < 0) x.moveTo(xa, yOf(lv)); else if (lv !== cur) { x.lineTo(xa, yOf(cur)); x.lineTo(xa, yOf(lv)); }
          x.lineTo(xb, yOf(lv)); cur = lv;
        }
      }
      x.stroke();
      for (const xa of bandRects) x.fillRect(xa, g.yHi, 1, g.yLo - g.yHi);
      if (perPx < 400) {   // runs are still few enough to label at this zoom
        let i = s0, n = 0;
        while (i < s1 && n < 4000) { const j = this.buf.nextChange(i, s1); runs.push([i, j, this.buf.bit(i)]); i = j; n++; }
        if (n >= 4000) runs.length = 0;
      }
    }
    // Widths over the wide pulses (µs), and Android's legend when exactly one pulse is in view.
    x.font = '11px ' + MONO; x.textAlign = 'center'; x.fillStyle = C.label;
    for (const [a, b, lv] of runs) {
      if (a <= s0 && s0 > 0 || b >= s1 && s1 < T) continue;   // cut by the view edge: the width shown would be wrong
      const xa = this._xOf(a, g), xb = this._xOf(b, g);
      if (xb - xa < 46) continue;
      x.fillText(fmtUs((b - a) * this.tickUs), (xa + xb) / 2, lv ? g.yHi - 5 : g.yLo - 6);
    }
    x.textAlign = 'left';
    const highs = runs.filter((r) => r[2] === 1 && r[0] > s0 && r[1] < s1);
    this.pulseLegend = runs.length && highs.length === 1 && runs.every((r) => r[2] === 0 || r === highs[0])
      ? `Pulse Length: ${highs[0][1] - highs[0][0]} samples` : '';
    if (this.cursor != null && this.cursor >= this.v0 && this.cursor < this.v1) this._drawCursor(x, g);
  }

  _grid(x, g, data) {
    x.lineWidth = 1;
    // Graticule: 10 columns of a fixed pixel pitch read like a scope; the time ticks below carry the numbers.
    const span = data ? this.span : 1000, plotW = g.R - g.L;
    const usSpan = span * this.tickUs, step = niceStep(usSpan / Math.max(2, plotW / 88));
    x.strokeStyle = C.grid; x.beginPath();
    for (let i = 1; i < 4; i++) { const y = Math.round(g.T + (g.B - g.T) * i / 4) + 0.5; x.moveTo(g.L, y); x.lineTo(g.R, y); }
    x.stroke();
    x.fillStyle = C.text; x.font = '10px ' + MONO;
    if (data) {
      const t0 = this.v0 * this.tickUs, first = Math.ceil(t0 / step) * step;
      x.strokeStyle = C.gridMajor; x.beginPath();
      const labels = [];
      for (let t = first; t <= t0 + usSpan + 1e-9; t += step) {
        const px = Math.round(g.L + (t - t0) / usSpan * plotW) + 0.5;
        x.moveTo(px, g.T); x.lineTo(px, g.B); labels.push([px, t]);
      }
      x.stroke();
      x.textAlign = 'center';
      // One unit for every label on screen, with as many decimals as the step needs (0.5 s, 1 s, 1.5 s …).
      const [div, unit] = step >= 1e5 ? [1e6, 's'] : step >= 100 ? [1000, 'ms'] : [1, 'µs'];
      const dig = Math.max(0, Math.ceil(-Math.log10(step / div) - 1e-9));
      for (const [px, t] of labels) if (px > g.L + 14 && px < g.R - 14) x.fillText(`${+(t / div).toFixed(dig)} ${unit}`, px, g.H - 7);
      x.textAlign = 'left';
    }
    x.strokeStyle = C.axis; x.beginPath();
    x.moveTo(g.L + 0.5, g.T); x.lineTo(g.L + 0.5, g.B); x.moveTo(g.L, g.B + 0.5); x.lineTo(g.R, g.B + 0.5); x.stroke();
    x.fillText('1', 6, g.yHi + 4); x.fillText('0', 6, g.yLo + 4);
  }

  _drawCursor(x, g) {
    const s = Math.floor(this.cursor), px = Math.round(this._xOf(s + 0.5, g)) + 0.5;
    x.strokeStyle = C.cursor; x.globalAlpha = 0.7; x.beginPath(); x.moveTo(px, g.T); x.lineTo(px, g.B); x.stroke(); x.globalAlpha = 1;
    const a = this.buf.runStart(s), b = this.buf.nextChange(s), lv = this.buf.bit(s);
    const txt = `${lv ? 'high' : 'low'} ${fmtUs((b - a) * this.tickUs)} · at ${fmtUs(s * this.tickUs)} · sample ${s}`;
    x.font = '11px ' + MONO;
    const w = x.measureText(txt).width + 12, bx = Math.min(Math.max(g.L + 2, px - w / 2), g.R - w);
    x.fillStyle = C.tip; x.fillRect(bx, g.T, w, 18);
    x.strokeStyle = C.axis; x.strokeRect(bx + 0.5, g.T + 0.5, w - 1, 17);
    x.fillStyle = C.cursor; x.fillText(txt, bx + 6, g.T + 13);
  }

  // ---- pointer: drag pans, two fingers pinch, wheel zooms (shift / horizontal wheel pans), double tap fits
  _bind() {
    const c = this.cv;
    c.style.touchAction = 'pan-y';   // vertical page scroll stays with the browser; pinch and sideways drags are ours
    c.addEventListener('pointerdown', (e) => {
      if (!this.total) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      try { c.setPointerCapture(e.pointerId); } catch { /* synthetic or already gone */ }
      this._ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: performance.now() });
      this._startGesture();
    });
    c.addEventListener('pointermove', (e) => {
      const p = this._ptr.get(e.pointerId);
      if (!p) { if (e.pointerType === 'mouse' && this.total) { this.cursor = this._sOf(e.clientX).s; this.redraw(); } return; }
      p.x = e.clientX; p.y = e.clientY;
      if (Math.abs(p.x - p.x0) > 4) p.moved = true;
      this._moveGesture();
    });
    const up = (e) => {
      const p = this._ptr.get(e.pointerId);
      if (!p) return;
      this._ptr.delete(e.pointerId);
      if (e.type === 'pointerup' && !p.moved && this._ptr.size === 0 && !this._gesture?.wasPinch) {
        const now = performance.now();
        if (now - this._lastTap < 320) { this._lastTap = 0; this.reset(); }
        else { this._lastTap = now; this.cursor = this._sOf(e.clientX).s; this.redraw(); }
      }
      this._startGesture();
    };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !this._ptr.size) { this.cursor = null; this.redraw(); } });
    c.addEventListener('wheel', (e) => {
      if (!this.total) return;
      e.preventDefault();
      const { fx } = this._sOf(e.clientX), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit, dy = e.shiftKey ? 0 : e.deltaY * unit;
      if (Math.abs(dx) > Math.abs(dy)) { const r = c.getBoundingClientRect(); this.pan(dx / r.width * this.span); }
      else this.zoom(Math.exp(dy * 0.0018), fx);
    }, { passive: false });
    c.addEventListener('dblclick', (e) => { e.preventDefault(); this.reset(); });
  }
  _startGesture() {
    const pts = [...this._ptr.values()];
    const wasPinch = this._gesture?.wasPinch && pts.length > 0;
    if (!pts.length) { this._gesture = null; return; }
    if (pts.length === 1) this._gesture = { kind: 'pan', x: pts[0].x, v0: this.v0, wasPinch };
    else {
      const [a, b] = pts, r = this.cv.getBoundingClientRect();
      const mid = (a.x + b.x) / 2, d = Math.max(10, Math.abs(a.x - b.x));
      const fx = Math.max(0, Math.min(1, (mid - r.left - 20) / (r.width - 28)));
      this._gesture = { kind: 'pinch', d, fx, at: this.v0 + fx * this.span, w: this.span, wasPinch: true };
    }
  }
  _moveGesture() {
    const G = this._gesture; if (!G) return;
    const pts = [...this._ptr.values()], r = this.cv.getBoundingClientRect(), plotW = r.width - 28;
    if (G.kind === 'pan' && pts.length === 1) {
      const w = this.span;
      this.v0 = G.v0 - (pts[0].x - G.x) / plotW * w; this.v1 = this.v0 + w;
      this._clamp(); this.redraw(); this.onView(this);
    } else if (G.kind === 'pinch' && pts.length >= 2) {
      const [a, b] = pts, d = Math.max(10, Math.abs(a.x - b.x)), mid = (a.x + b.x) / 2;
      const fx = Math.max(0, Math.min(1, (mid - r.left - 20) / plotW));
      const nw = G.w * (G.d / d);
      this.v0 = G.at - fx * nw; this.v1 = this.v0 + nw;
      this._clamp(); this.redraw(); this.onView(this);
    }
  }
}
