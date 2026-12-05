// Scan: the 2.4 GHz band as the nRF24 hears it. Each sweep is one SCAN op (nrf24.js): the firmware tunes channels
// 0..125 (2400..2525 MHz), listens 170 us on each and reads RPD (a carrier at -64 dBm or more), `passes` times over,
// and answers with 126 counts. The chart shows the share of passes that heard a carrier, a peak-hold tick per channel,
// and where Wi-Fi channels 1, 6 and 11 sit (22 MHz wide around 2412, 2437, 2462 MHz).
import { CHANNELS, mhz } from '../nrf24.js';

const WIFI = [[1, 2412], [6, 2437], [11, 2462]];
const PASSES = [1, 2, 4, 8, 16];
function fit(c) {
  const k = devicePixelRatio || 1, w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k);
  if (!w || !h) return 0;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return k;
}

export default {
  id: 'scan', title: 'Scan',
  mount(section, ctx) {
    const { nrf, emw } = ctx;
    section.classList.add('sc');
    section.innerHTML = `
<header class="vh"><h1>Scan</h1></header>

<div class="block">
  <h2>2.4 GHz band <span class="chip" id="sc-chip">Idle</span></h2>
  <div class="row sc-ctl">
    <button type="button" class="primary" id="sc-go" title="Sweep the band again and again until you stop it">Start</button>
    <button type="button" id="sc-once" title="One sweep of channels 0 to 125">One sweep</button>
    <button type="button" id="sc-clear" title="Forget the peak-hold ticks and the last sweep">Clear</button>
    <label class="inline sc-passes" title="Each pass listens once on every channel (about 30 ms). More passes: a steadier picture, slower sweeps.">Passes
      <select id="sc-passes" aria-label="Passes per sweep">${PASSES.map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
  </div>
  <div class="sc-plotwrap">
    <canvas id="sc-plot" class="sc-plot" role="img" aria-label="Carrier seen per channel, 2400 to 2525 MHz"></canvas>
    <div class="sc-tip" id="sc-tip" hidden></div>
  </div>
  <div class="sc-legend">
    <span><i class="sw now"></i>Now: share of passes with a carrier</span>
    <span><i class="sw peak"></i>Peak hold</span>
    <span><i class="sw wifi"></i>Wi-Fi 1 · 6 · 11</span>
  </div>
  <p class="status" id="sc-status"></p>
</div>

<div class="block">
  <h2>Channels</h2>
  <dl class="fields sc-fields">
    <div title="The channels where a carrier was heard most often, averaged over every sweep since Clear"><dt>Busiest</dt><dd id="sc-busy">—</dd></div>
    <div title="The middle of the widest stretch where nothing was heard: a good channel for your own link"><dt>Quietest</dt><dd id="sc-quiet">—</dd></div>
    <div><dt>Sweeps</dt><dd id="sc-n">0</dd></div>
    <div title="Time per sweep, the USB round trip included"><dt>Sweep time</dt><dd id="sc-ms">—</dd></div>
  </dl>
  <div class="row">
    <button type="button" id="sc-use" disabled title="Set the quietest channel on the Radio tab">Use the quietest channel</button>
  </div>
  <p class="note">The nRF24 only says whether a carrier above about -64 dBm was there, so this is a map of who is busy where,
    not a power meter. Wi-Fi, Bluetooth, wireless mice and microwave ovens all show here.</p>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const status = (m, c = '') => ctx.status($('sc-status'), m, c);
    const last = ctx.saved('scan', null) || {};
    let cur = Array.isArray(last.cur) && last.cur.length === CHANNELS ? last.cur : null;
    let peak = Array.isArray(last.peak) && last.peak.length === CHANNELS ? last.peak : new Array(CHANNELS).fill(0);
    let avg = Array.isArray(last.avg) && last.avg.length === CHANNELS ? last.avg : new Array(CHANNELS).fill(0);   // mean of every sweep
    let sweeps = last.sweeps || 0, ms = 0, running = false, busy = false, visible = false, hover = -1;

    // ---- the chart
    const PC = { font: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace' };
    function palette() {   // the chart's colours from style.css; read again on every theme change
      const cs = getComputedStyle(document.documentElement), cv = (n) => cs.getPropertyValue(n).trim();
      Object.assign(PC, { label: cv('--dim'), grid: cv('--plot-major'), bar: cv('--acc'), peak: cv('--warn'),
        wifi: cv('--acc-soft'), wifiLine: cv('--line3'), hover: cv('--fire') });
    }
    palette();
    addEventListener('emw-theme', () => { palette(); draw(); });
    let geo = null;
    function draw() {
      const c = $('sc-plot'), k = fit(c); if (!k) return;
      const g = c.getContext('2d'), W = c.width, H = c.height;
      g.clearRect(0, 0, W, H);
      const L = 34 * k, R = 8 * k, T = 18 * k, B = 22 * k, pw = W - L - R, ph = H - T - B;
      const bw = pw / CHANNELS, x = (ch) => L + ch * bw, y = (v) => T + ph - v * ph;
      geo = { L, bw, k };
      g.font = `${10.5 * k}px ${PC.font}`; g.lineWidth = 1;
      // Wi-Fi channels 1/6/11: 22 MHz around the centre (ch = MHz - 2400)
      for (const [n, f] of WIFI) {
        const a = x(f - 2400 - 11), b = x(f - 2400 + 11 + 1);
        g.fillStyle = PC.wifi; g.fillRect(a, T, b - a, ph);
        g.fillStyle = PC.label; g.textAlign = 'center'; g.fillText(`Wi-Fi ${n}`, (a + b) / 2, T - 6 * k);
      }
      // grid: 0 / 50 / 100 %
      g.textAlign = 'right';
      for (const v of [0, 0.5, 1]) {
        g.strokeStyle = PC.grid; g.beginPath(); g.moveTo(L, Math.round(y(v)) + 0.5); g.lineTo(W - R, Math.round(y(v)) + 0.5); g.stroke();
        g.fillStyle = PC.label; g.fillText(`${v * 100}%`, L - 6 * k, y(v) + 4 * k);
      }
      // MHz axis
      g.textAlign = 'center';
      for (let f = 2400; f <= 2525; f += 25) {
        const xx = x(f - 2400) + bw / 2;
        g.strokeStyle = PC.grid; g.beginPath(); g.moveTo(xx, T + ph); g.lineTo(xx, T + ph + 4 * k); g.stroke();
        g.fillStyle = PC.label; g.fillText(String(f), Math.min(Math.max(xx, L + 14 * k), W - R - 14 * k), H - 6 * k);
      }
      g.textAlign = 'right'; g.fillText('MHz', W - R, T - 6 * k);
      if (hover >= 0) { g.fillStyle = PC.hover; g.fillRect(x(hover), T, bw, ph); }
      // bars: now
      if (cur) {
        const gap = bw > 4 * k ? 1 * k : 0;
        for (let ch = 0; ch < CHANNELS; ch++) {
          const v = cur[ch]; if (!v) continue;
          g.fillStyle = PC.bar;
          g.fillRect(x(ch) + gap / 2, y(v), Math.max(1, bw - gap), T + ph - y(v));
        }
      }
      // peak hold ticks
      g.fillStyle = PC.peak;
      for (let ch = 0; ch < CHANNELS; ch++) { const v = peak[ch]; if (v) g.fillRect(x(ch), Math.round(y(v)) - k, Math.max(1, bw), 2 * k); }
      if (!cur && !peak.some(Boolean)) {
        g.fillStyle = PC.label; g.textAlign = 'center'; g.font = `${12 * k}px ${PC.font}`;
        g.fillText('Press Start to sweep channels 0 to 125', L + pw / 2, T + ph / 2);
      }
    }
    let tipX = 0;
    function tip(ch, px) {
      const t = $('sc-tip');
      if (ch < 0) { t.hidden = true; return; }
      if (px == null) px = tipX; else tipX = px;
      const pct = (v) => `${Math.round((v || 0) * 100)}%`;
      t.innerHTML = `<b>ch ${ch}</b> · ${mhz(ch)} MHz<br>now ${cur ? pct(cur[ch]) : '—'} · peak ${pct(peak[ch])}`;
      t.hidden = false;
      const wrap = $('sc-plot').getBoundingClientRect();
      t.style.left = `${Math.min(Math.max(px - wrap.left + 10, 4), wrap.width - t.offsetWidth - 4)}px`;
    }
    function pointer(e) {
      if (!geo) return;
      const r = $('sc-plot').getBoundingClientRect(), xx = (e.clientX - r.left) * geo.k;
      const ch = Math.floor((xx - geo.L) / geo.bw);
      hover = ch >= 0 && ch < CHANNELS ? ch : -1;
      tip(hover, e.clientX); draw();
    }
    $('sc-plot').addEventListener('pointermove', pointer);
    $('sc-plot').addEventListener('pointerdown', pointer);
    $('sc-plot').addEventListener('pointerleave', () => { hover = -1; tip(-1); draw(); });
    new ResizeObserver(() => draw()).observe($('sc-plot'));

    // ---- the numbers under the chart
    function quietest() {
      let best = [-1, 0], run = 0;
      for (let ch = 0; ch <= CHANNELS; ch++) {
        if (ch < CHANNELS && !peak[ch] && !(cur && cur[ch])) { run++; continue; }
        if (run > best[1]) best = [ch - run, run];
        run = 0;
      }
      return best[1] ? { from: best[0], to: best[0] + best[1] - 1, mid: best[0] + (best[1] >> 1) } : null;
    }
    function numbers() {
      const busyCh = avg.map((v, ch) => [v, ch]).filter(([v]) => v > 0).sort((a, b) => b[0] - a[0]).slice(0, 3);
      $('sc-busy').textContent = busyCh.length ? busyCh.map(([v, ch]) => `${ch} (${mhz(ch)})`).join(', ') : sweeps ? 'nothing heard' : '—';
      const q = sweeps ? quietest() : null;
      $('sc-quiet').textContent = q ? `${q.mid} (${mhz(q.mid)} MHz), clear ${q.from}–${q.to}` : sweeps ? 'every channel heard something' : '—';
      $('sc-n').textContent = String(sweeps);
      $('sc-ms').textContent = ms ? `${Math.round(ms)} ms` : '—';
      $('sc-use').disabled = !q;
      $('sc-use').dataset.ch = q ? String(q.mid) : '';
    }

    function ui() {
      const ok = ctx.nrfReady(), lk = ctx.locked(), other = lk && lk.owner !== 'scan' ? lk : null;
      $('sc-go').textContent = running ? 'Stop' : 'Start';
      $('sc-go').className = running ? 'primary stop' : 'primary';
      $('sc-go').disabled = !ok || !!other;
      $('sc-once').disabled = !ok || !!other || running || busy;
      $('sc-passes').value = String(PASSES.includes(Number(ctx.settings.passes)) ? ctx.settings.passes : 4);
      const chip = $('sc-chip');
      chip.textContent = running ? 'Scanning' : other ? 'Board busy' : nrf.found === false ? 'No module' : 'Idle';
      chip.className = 'chip ' + (running ? 'ok' : nrf.found === false ? 'bad' : '');
      if (other && !running) status(`The board is busy (${other.label}). Stop that first.`, 'warn');
    }

    async function sweep() {
      const passes = Number(ctx.settings.passes) || 4, t0 = performance.now();
      const counts = await nrf.scan(passes);
      ms = performance.now() - t0;
      cur = Array.from(counts, (n) => Math.min(1, n / passes));
      peak = peak.map((p, ch) => Math.max(p, cur[ch]));
      sweeps++;
      avg = avg.map((a, ch) => a + (cur[ch] - a) / sweeps);
      ctx.save('scan', { cur, peak, avg, sweeps });
      draw(); numbers(); if (hover >= 0) tip(hover, null);
    }
    function failed(e) {
      const none = nrf.found === false;
      status(none ? 'No nRF24 module answered. Check that it sits fully on CN1, pin 1 (GND) to pin 1, and that the board has firmware 1.0.5.'
        : 'The sweep failed: ' + ctx.errText(e), 'bad');
      ctx.log('nrf24: scan failed: ' + ctx.errText(e));
    }
    async function loop() {
      if (!ctx.lock('scan', 'Scanning 2.4 GHz')) return;
      running = true; ui(); status('Sweeping channels 0 to 125…', 'warn');
      ctx.log(`nrf24: scan start, ${ctx.settings.passes} passes`);
      try {
        while (running && visible && ctx.nrfReady()) await sweep();
        status(`Stopped after ${sweeps} sweeps.`, '');
      } catch (e) { failed(e); }
      running = false; ctx.unlock('scan'); ui();
    }
    $('sc-go').onclick = () => { if (running) { running = false; ui(); } else loop(); };
    $('sc-once').onclick = async () => {
      if (!ctx.lock('scan', 'Scanning 2.4 GHz')) return;
      busy = true; ui(); status('One sweep…', 'warn');
      try { await sweep(); status(`Swept 126 channels in ${Math.round(ms)} ms.`, 'ok'); ctx.log('nrf24: one sweep'); } catch (e) { failed(e); }
      busy = false; ctx.unlock('scan'); ui();
    };
    $('sc-clear').onclick = () => { peak = new Array(CHANNELS).fill(0); avg = new Array(CHANNELS).fill(0); cur = null; sweeps = 0; ms = 0; ctx.save('scan', null); draw(); numbers(); status(''); };
    $('sc-passes').onchange = () => ctx.setSetting('passes', Number($('sc-passes').value));
    $('sc-use').onclick = () => { const ch = Number($('sc-use').dataset.ch); if (ch >= 0) ctx.go('radio', { channel: ch }); };

    ctx.on('lock', ui);
    ctx.on('settings', ui);
    nrf.addEventListener('change', ui);
    ui(); numbers();
    return {
      show() { visible = true; ui(); requestAnimationFrame(draw); },
      hide() { visible = false; running = false; hover = -1; tip(-1); },
      conn() { ctx.needBoard(section); if (!emw.ready) { running = false; status(''); } ui(); },
    };
  },
};
