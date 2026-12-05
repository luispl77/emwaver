// Pins: the CN1 header drawn as it sits on the board, and per free pin (PB6, PA14, PB7) one of three modes:
//   Probe   SAMPLE 0x60 at 5 µs, streamed live: level, edge count, frequency and duty over the last half second,
//           and the last 20 ms on a small scope. One pin at a time (the sampler is one stream); takes the board lock.
//   Output  High / Low as PWM WRITE duty 4095 / 0 (the firmware turns those into a push-pull level), routed pins only.
//   PWM     PWM WRITE (Hz, duty), STOP drives the pin low. Routed pins only: PB6 TIM16 CH1N, PB7 TIM17 CH1N (pins.js).
// Output and PWM commands also go through while a probe or a Capture recording runs (the firmware piggybacks their
// answers on the sample stream), so PB6 can drive a wire that PB7 probes.
import { BitBuf, Scope } from './sampler-scope.js';
import { HEADER, GPIO, PWM_ROUTE, hasPwm, pinName, pinLabel, pwmWrite, pwmStop } from '../pins.js';

const TICK = 5;                         // µs per sample
const WINDOW = 100000;                  // samples in the frequency / duty window (0.5 s)
const TRACE_BYTES = 500;                // the live trace: 4000 samples = 20 ms
const HZ_MIN = 1, HZ_MAX = 4000000;
const MODES = [['probe', 'Probe'], ['output', 'Output'], ['pwm', 'PWM']];

const fmtHz = (hz) => (hz >= 1e6 ? `${+(hz / 1e6).toFixed(3)} MHz` : hz >= 1000 ? `${+(hz / 1000).toFixed(hz >= 1e5 ? 1 : 2)} kHz` : `${+hz.toFixed(hz >= 100 ? 0 : hz >= 10 ? 1 : 2)} Hz`);
const fmtPct = (f) => `${+(f * 100).toFixed(f >= 0.1 && f <= 0.9 ? 0 : 1)}%`;

export default {
  id: 'gpio', title: 'Pins',

  mount(section, ctx) {
    const emw = ctx.emw;
    section.classList.add('gp');
    const cell = (p) => {
      const tip = p.kind === 'gpio' ? `${p.name} · CN1 pin ${p.n}${hasPwm(p.code) ? ` · PWM ${PWM_ROUTE[p.code]}` : ' · probe only (no PWM route)'}`
        : p.kind === 'spi' ? `${p.name} (${p.port}) · CN1 pin ${p.n} · SPI, shared with the radio: not usable`
        : `${p.name} · CN1 pin ${p.n}`;
      const inner = `<span class="gp-num">${p.n}</span><b>${p.name}</b><small class="gp-st" id="gp-st-${p.n}">${p.kind === 'spi' ? 'SPI (radio)' : p.kind === 'power' ? 'Power' : ''}</small><i class="gp-hole${p.n === 1 ? ' sq' : ''}" id="gp-hole-${p.n}"></i>`;
      const cls = `gp-pin ${p.kind} ${p.n % 2 ? 'top' : 'bot'}`;
      return p.kind === 'gpio'
        ? `<button type="button" class="${cls}" role="radio" data-code="${p.code}" title="${tip}">${inner}</button>`
        : `<div class="${cls}" title="${tip}">${inner}</div>`;
    };
    const order = [1, 3, 5, 7, 2, 4, 6, 8].map((n) => HEADER.find((p) => p.n === n));
    section.innerHTML = `
<header class="vh"><h1>Pins</h1></header>

<div class="block gp-top">
  <div class="gp-hdr" id="gp-hdr" role="radiogroup" aria-label="CN1 expansion header">
    <span class="gp-body" aria-hidden="true"></span>
    <span class="gp-tag" aria-hidden="true">CN1</span>
    ${order.map(cell).join('')}
  </div>
</div>

<div class="block">
  <h2><span id="gp-title">PB6</span><span class="chip" id="gp-chip">Idle</span></h2>
  <div class="pills gp-modes" id="gp-modes" role="radiogroup" aria-label="Mode">${MODES.map(([v, t]) => `<button type="button" role="radio" data-mode="${v}">${t}</button>`).join('')}</div>

  <div id="gp-probe" class="gp-panel">
    <dl class="fields gp-fields">
      <div><dt>Level</dt><dd id="gp-level">—</dd></div>
      <div><dt>Edges</dt><dd id="gp-edges">—</dd></div>
      <div title="From the rising edges of the last 0.5 s. Sampled every 5 µs: above about 20 kHz it is coarse."><dt>Frequency</dt><dd id="gp-freq">—</dd></div>
      <div title="Share of high samples in the last 0.5 s."><dt>Duty</dt><dd id="gp-duty">—</dd></div>
    </dl>
    <canvas id="gp-trace" class="gp-trace" aria-label="The last 20 ms of the probed pin" title="The last 20 ms"></canvas>
    <div class="row">
      <button type="button" class="primary" id="gp-pstart">Start probe</button>
      <button type="button" id="gp-cap" title="Record this pin in Capture">Capture…</button>
    </div>
  </div>

  <div id="gp-output" class="gp-panel" hidden>
    <div class="gp-seg" role="radiogroup" aria-label="Level">
      <button type="button" role="radio" id="gp-low" data-level="0">Low</button>
      <button type="button" role="radio" id="gp-high" data-level="1">High</button>
    </div>
  </div>

  <div id="gp-pwm" class="gp-panel" hidden>
    <div class="grid2">
      <label class="f">Frequency <span class="unit"><input id="gp-hz" inputmode="numeric" autocomplete="off" placeholder="1000"><em>Hz</em></span></label>
      <label class="f">Duty <span class="unit"><input id="gp-duty-in" inputmode="decimal" autocomplete="off" placeholder="50"><em>%</em></span></label>
    </div>
    <input type="range" id="gp-duty-r" class="gp-range" min="0" max="100" step="1" aria-label="Duty">
    <div class="row">
      <button type="button" class="primary" id="gp-pwm-go">Start PWM</button>
      <button type="button" id="gp-pwm-stop" title="Stops the timer and drives the pin low">Stop</button>
    </div>
  </div>
  <p class="status" id="gp-status"></p>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const statusEl = $('gp-status');
    const status = (m, c = '') => ctx.status(statusEl, m, c);

    // ---------------------------------------------------------------- per-pin state (mode, level, Hz, duty kept per browser)
    const savedPins = ctx.saved('gp.pins', {}) || {};
    const pins = {};
    for (const p of GPIO) {
      const s = savedPins[p.code] || {};
      pins[p.code] = { mode: s.mode && (s.mode === 'probe' || hasPwm(p.code)) ? s.mode : 'probe', hz: Number(s.hz) || 1000,
        duty: Number.isFinite(Number(s.duty)) ? Math.max(0, Math.min(100, Number(s.duty))) : 50, active: null, level: 0 };
    }
    const persist = () => ctx.save('gp.pins', Object.fromEntries(Object.entries(pins).map(([k, v]) => [k, { mode: v.mode, hz: v.hz, duty: v.duty }])));
    let sel = ctx.saved('gp.sel', GPIO[0].code);
    if (!pins[sel]) sel = GPIO[0].code;
    let busy = false;   // a PWM command in flight

    // ---------------------------------------------------------------- probe
    const traceBuf = new BitBuf();
    const scope = new Scope($('gp-trace'), traceBuf, { tickUs: TICK });
    scope.placeholder = 'Start the probe to see the pin';
    let probe = null;   // { code, timer, total, last, edges, chunks: [], tail: Uint8Array, stopping }

    function resetReadout() {
      for (const id of ['gp-level', 'gp-edges', 'gp-freq', 'gp-duty']) $(id).textContent = '—';
      $('gp-level').className = '';
    }
    function digest(bytes) {
      const P = probe;
      let n = 0, highs = 0, rises = 0, first = -1, last = -1, lv = P.last;
      for (let i = 0; i < bytes.length; i++) {
        const v = bytes[i];
        if ((v === 0 && lv === 0) || (v === 255 && lv === 1)) { n += 8; if (v) highs += 8; continue; }
        for (let b = 0; b < 8; b++) {
          const bit = (v >> b) & 1;
          if (lv < 0) lv = bit;
          else if (bit !== lv) {
            P.edges++;
            if (bit) { rises++; const at = P.total + n; if (first < 0) first = at; last = at; }
            lv = bit;
          }
          n++; if (bit) highs++;
        }
      }
      P.total += n; P.last = lv;
      if (n) P.chunks.push({ n, highs, rises, first, last });
      let sum = 0;
      for (let i = P.chunks.length - 1; i >= 0; i--) { sum += P.chunks[i].n; if (sum > WINDOW && i > 0) { P.chunks.splice(0, i); break; } }
      // the trace: the last TRACE_BYTES bytes
      if (bytes.length >= TRACE_BYTES) P.tail = bytes.slice(bytes.length - TRACE_BYTES);
      else if (bytes.length) { const t = new Uint8Array(Math.min(TRACE_BYTES, P.tail.length + bytes.length)); t.set(P.tail.subarray(P.tail.length - (t.length - bytes.length)), 0); t.set(bytes, t.length - bytes.length); P.tail = t; }
    }
    function readout() {
      const P = probe; if (!P) return;
      let n = 0, highs = 0, rises = 0, first = -1, last = -1;
      for (const c of P.chunks) { n += c.n; highs += c.highs; rises += c.rises; if (c.first >= 0) { if (first < 0) first = c.first; last = c.last; } }
      const lvl = $('gp-level');
      lvl.textContent = P.last < 0 ? '—' : P.last ? 'High' : 'Low';
      lvl.className = P.last === 1 ? 'hi' : '';
      $('gp-edges').textContent = P.edges.toLocaleString();
      $('gp-freq').textContent = rises >= 2 && last > first ? fmtHz((rises - 1) / ((last - first) * TICK * 1e-6)) : n ? (rises ? '< 2 Hz' : 'Steady') : '—';
      $('gp-duty').textContent = n ? fmtPct(highs / n) : '—';
      traceBuf.set(P.tail); scope.reset();
      paintPad(P.code);
    }
    function pull() {
      if (!probe || probe.stopping) return;
      if (!emw.ready || !emw.sampling) { stopProbe('gone'); return; }
      const bytes = emw.sampleTake();
      if (bytes.length) digest(bytes);
      readout();
    }
    async function startProbe() {
      const code = sel;
      if (probe || !emw.ready) return;
      if (!ctx.lock('gpio', `Probing ${pinName(code)}`)) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); ui(); return; }
      probe = { code, timer: 0, total: 0, last: -1, edges: 0, chunks: [], tail: new Uint8Array(0), stopping: false };
      resetReadout(); traceBuf.clear(); scope.placeholder = 'Waiting for samples…'; scope.reset();
      status(''); ui();
      try { await emw.sampleStart({ pin: code, tickUs: TICK }); }
      catch (e) {
        probe = null; ctx.unlock('gpio');
        status('Could not start the probe: ' + ctx.errText(e), 'bad'); ctx.log('pins: probe start failed: ' + ctx.errText(e));
        scope.placeholder = 'Start the probe to see the pin'; scope.redraw(); ui(); return;
      }
      pins[code].active = 'probe';
      ctx.log(`pins: probing ${pinLabel(code)}`);
      probe.timer = setInterval(pull, Math.max(20, Number(ctx.settings.refreshMs) || 50));
      ui();
    }
    async function stopProbe(why = 'user') {
      if (!probe || probe.stopping) return;
      probe.stopping = true; clearInterval(probe.timer); ui();
      let err = null;
      if (why !== 'gone') { try { await emw.sampleStop(); } catch (e) { err = e; } }
      const P = probe; probe = null;
      ctx.unlock('gpio');
      if (pins[P.code].active === 'probe') pins[P.code].active = 'input';
      scope.placeholder = 'Start the probe to see the pin';
      ctx.log(`pins: probe ${pinName(P.code)} stopped (${why}) after ${(P.total * TICK / 1e6).toFixed(1)} s, ${P.edges} edges`);
      if (why === 'gone') status('The board went away.', 'bad');
      else if (err) status('Stop was not confirmed: ' + ctx.errText(err), 'bad');
      ui();
    }

    // ---------------------------------------------------------------- output / PWM
    async function send(code, what, fn) {
      if (busy || !emw.ready) return;
      if (probe && probe.code === code) await stopProbe('switch');
      busy = true; ui();
      try { await fn(); status(''); }
      catch (e) { status(`${what} failed: ${ctx.errText(e)}`, 'bad'); ctx.log(`pins: ${what} on ${pinName(code)} failed: ${ctx.errText(e)}`); }
      busy = false; ui();
    }
    const setLevel = (code, level) => send(code, level ? 'High' : 'Low', async () => {
      await pwmWrite(emw, code, level ? 4095 : 0, 0);
      Object.assign(pins[code], { active: level ? 'high' : 'low', level });
      ctx.log(`pins: ${pinName(code)} ${level ? 'high' : 'low'}`);
    });
    function readPwm() {
      const hz = Number(String($('gp-hz').value).trim() || pins[sel].hz);
      const duty = Number(String($('gp-duty-in').value).replace(',', '.').trim() || pins[sel].duty);
      const okHz = Number.isInteger(hz) && hz >= HZ_MIN && hz <= HZ_MAX, okDuty = Number.isFinite(duty) && duty >= 0 && duty <= 100;
      $('gp-hz').classList.toggle('err', !okHz); $('gp-duty-in').classList.toggle('err', !okDuty);
      if (!okHz) throw new Error(`frequency must be a whole number from ${HZ_MIN} to ${HZ_MAX.toLocaleString()} Hz`);
      if (!okDuty) throw new Error('duty must be 0 to 100 %');
      return { hz, duty };
    }
    const startPwm = (code) => {
      let v; try { v = readPwm(); } catch (e) { status('PWM: ' + e.message + '.', 'bad'); return; }
      Object.assign(pins[code], v); persist();
      return send(code, 'PWM', async () => {
        await pwmWrite(emw, code, (v.duty / 100) * 4095, v.hz);
        pins[code].active = v.duty <= 0 ? 'low' : v.duty >= 100 ? 'high' : 'pwm';
        ctx.log(`pins: ${pinName(code)} PWM ${v.hz} Hz ${v.duty}%`);
      });
    };
    const stopPwm = (code) => send(code, 'Stop', async () => {
      await pwmStop(emw, code);
      pins[code].active = 'low';
      ctx.log(`pins: ${pinName(code)} PWM stopped (low)`);
    });

    // ---------------------------------------------------------------- drawing
    function stateText(code) {
      const s = pins[code];
      if (probe && probe.code === code) return probe.last < 0 ? 'Probe' : probe.last ? 'Probe · H' : 'Probe · L';
      return s.active === 'high' ? 'High' : s.active === 'low' ? 'Low' : s.active === 'pwm' ? `PWM ${fmtHz(s.hz)}` : s.active === 'input' ? 'Input' : 'Idle';
    }
    function paintPad(code) {
      const p = GPIO.find((x) => x.code === code), hole = $('gp-hole-' + p.n), s = pins[code];
      const lv = probe && probe.code === code ? probe.last : s.active === 'high' ? 1 : s.active === 'low' ? 0 : -1;
      hole.classList.toggle('hi', lv === 1); hole.classList.toggle('pw', s.active === 'pwm' && !(probe && probe.code === code));
      hole.classList.toggle('live', !!(probe && probe.code === code));
      $('gp-st-' + p.n).textContent = stateText(code);
      if (code === sel) {
        const chip = $('gp-chip'); chip.textContent = stateText(code);
        chip.className = 'chip' + (probe && probe.code === code ? ' ok' : s.active === 'high' || s.active === 'pwm' ? ' warn' : '');
      }
    }
    function ui() {
      const ready = emw.ready, s = pins[sel], routed = hasPwm(sel), lk = ctx.locked();
      if (!routed && s.mode !== 'probe') s.mode = 'probe';
      for (const b of section.querySelectorAll('.gp-pin.gpio')) {
        const on = Number(b.dataset.code) === sel;
        b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
      }
      $('gp-title').textContent = pinLabel(sel);
      for (const b of $('gp-modes').querySelectorAll('button')) {
        const m = b.dataset.mode, on = m === s.mode;
        b.setAttribute('aria-checked', String(on));
        b.disabled = m !== 'probe' && !routed;
        b.title = m !== 'probe' && !routed ? `${pinName(sel)} has no timer route in firmware 1.0.3: probe and capture only` : '';
      }
      $('gp-probe').hidden = s.mode !== 'probe'; $('gp-output').hidden = s.mode !== 'output'; $('gp-pwm').hidden = s.mode !== 'pwm';
      // probe
      const mine = probe && probe.code === sel, other = lk && lk.owner !== 'gpio' ? lk : null;
      const ps = $('gp-pstart');
      ps.textContent = mine ? 'Stop probe' : probe ? `Stop ${pinName(probe.code)}, probe ${pinName(sel)}` : 'Start probe';
      ps.classList.toggle('stop', !!mine);
      ps.disabled = !ready || !!other || (probe && probe.stopping) || busy;
      ps.title = other ? `The board is busy: ${other.label}` : '';
      $('gp-cap').disabled = !!probe;
      // output
      for (const b of [$('gp-low'), $('gp-high')]) {
        const lv = Number(b.dataset.level), on = (s.active === 'high' && lv === 1) || (s.active === 'low' && lv === 0);
        b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on));
        b.disabled = !ready || busy || !routed;
      }
      // pwm
      const go = $('gp-pwm-go');
      go.textContent = s.active === 'pwm' ? 'Update' : 'Start PWM';
      go.disabled = $('gp-pwm-stop').disabled = !ready || busy || !routed;
      for (const g of GPIO) paintPad(g.code);
    }
    function fillPwm() {
      const s = pins[sel];
      $('gp-hz').value = String(s.hz); $('gp-duty-in').value = String(s.duty); $('gp-duty-r').value = String(s.duty);
      $('gp-hz').classList.remove('err'); $('gp-duty-in').classList.remove('err');
    }
    function select(code) {
      if (!pins[code]) return;
      sel = code; ctx.save('gp.sel', code);
      status(''); fillPwm();
      if (!probe || probe.code !== code) { resetReadout(); traceBuf.clear(); scope.reset(); }
      ui();
    }

    // ---------------------------------------------------------------- wiring
    $('gp-hdr').onclick = (e) => { const b = e.target.closest('button.gp-pin'); if (b) select(Number(b.dataset.code)); };
    $('gp-hdr').addEventListener('keydown', (e) => {   // arrows move between the three pins (a radio group)
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      const i = GPIO.findIndex((p) => p.code === sel), d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
      const next = GPIO[(i + d + GPIO.length) % GPIO.length].code;
      select(next); section.querySelector(`.gp-pin[data-code="${next}"]`)?.focus(); e.preventDefault();
    });
    $('gp-modes').onclick = (e) => {
      const b = e.target.closest('button[data-mode]'); if (!b || b.disabled) return;
      pins[sel].mode = b.dataset.mode; persist(); status(''); ui();
    };
    $('gp-pstart').onclick = async () => {
      if (probe && probe.code === sel) { await stopProbe('user'); return; }
      if (probe) await stopProbe('switch');
      startProbe();
    };
    $('gp-cap').onclick = () => ctx.go('capture', { pin: sel });
    $('gp-low').onclick = () => setLevel(sel, 0);
    $('gp-high').onclick = () => setLevel(sel, 1);
    $('gp-pwm-go').onclick = () => startPwm(sel);
    $('gp-pwm-stop').onclick = () => stopPwm(sel);
    let live = 0;
    $('gp-duty-r').oninput = () => {
      $('gp-duty-in').value = $('gp-duty-r').value;
      if (pins[sel].active !== 'pwm') return;   // while PWM runs, the output follows the slider (the last value always lands)
      const code = sel, tryIt = () => { if (busy) live = setTimeout(tryIt, 60); else if (sel === code) startPwm(code); };
      clearTimeout(live); live = setTimeout(tryIt, 120);
    };
    $('gp-duty-in').onchange = () => { const v = Number($('gp-duty-in').value.replace(',', '.')); if (v >= 0 && v <= 100) $('gp-duty-r').value = String(v); };
    for (const id of ['gp-hz', 'gp-duty-in']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') startPwm(sel); });

    ctx.on('lock', ui);
    fillPwm(); ui();

    return {
      show() { scope.setVisible(true); ctx.needBoard(section); ui(); },
      hide() { scope.setVisible(false); if (probe) stopProbe('left'); },
      conn(state) {
        if (state !== 'ready') {
          if (probe) stopProbe('gone');
          for (const p of Object.values(pins)) p.active = null;   // a new or replugged board starts idle
        }
        ctx.needBoard(section); ui();
      },
    };
  },
};
