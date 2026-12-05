// Sampler: record a pin at 5 µs per sample, look at it, send it back.
// Port of android/.../ui/sampler/SamplerFragment.java (+ fragment_sampler.xml, raw_mode_menu.xml, dialog_timings.xml,
// NativeBuffer.compressDataBits, the Sampler settings in root_preferences.xml).
//
// Board side (stm/emwaver-firmware Core/Src/main.c): SAMPLE 0x60 START (pin, tickUs) streams 1 bit per tick, LSB first,
// 18 bytes per frame; TRANSMIT 0x80 START (pin 0..3 only, duty %, u32 PWM Hz, tickUs) plays a byte stream back through
// TIM2 on PA0..PA3, the PWM carrier gated by the bits. The tick is clamped to >= 5 µs on the device; both use 5 µs,
// as the Android app does.
//
// The Android Sampler does not touch the radio (the ISM screen's Init RX / Init TX do). Here, with A2 (GDO0) picked,
// the tab can put the CC1101 in OOK receive for a recording and OOK transmit for a send (the firmware's OOK presets,
// which also hand PA2 to the right side: the radio drives GDO0 in RX, the MCU in TX), then back to idle. Off, it
// leaves the radio as the Sub-GHz tab set it, as Android does.

import { PRESET, STROBE, LANE } from '../emw.js';
import * as Timings from '../timings.js';
import { BitBuf, Scope, fmtUs } from './sampler-scope.js';
import { SignalStore } from './sampler-store.js';

const TICK = 5;          // µs per sample (SamplerFragment: final int tickUs = 5)
const TX_TICK = 10;      // µs per sample on retransmit (emw.js TX_TICK_US)
const GDO0 = 2;
// SamplerFragment.STM32_PINS. The A0/A1 labels are frozen as the firmware/Android name them (project memory
// "Pin labels on hold"): do not swap them.
const PINS = [
  ['A0 (IR_RX)', 0], ['A1 (IR_TX)', 1], ['A2 (GDO0)', 2], ['A3 (GDO2)', 3], ['A4 (NSS)', 4], ['A5 (SCK)', 5],
  ['A6 (MISO)', 6], ['A7 (MOSI)', 7], ['A13 (SWCLK)', 13], ['A14 (SWDIO)', 14],
  ['B6 (UART TX / I2C SCL)', 22], ['B7 (UART RX / I2C SDA)', 23],
];
const DEFAULT_FREQ = 38000, DEFAULT_DUTY = 100;
const TIMINGS_SHOWN = 200000;   // characters put in the dialog; Copy and Download always take all of them

const pinLabel = (enc) => (PINS.find((p) => p[1] === enc) || ['pin ' + enc])[0];
// SamplerFragment.normalizeSignalName
const normName = (raw) => { let n = String(raw ?? '').trim(); if (!n) n = 'signal.raw'; if (!/\.raw$/i.test(n)) n += '.raw'; return n.replace(/[\\/]/g, '_'); };
const kb = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const when = (ms) => { const d = new Date(ms); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
const inBand = (mhz) => (mhz >= 300 && mhz <= 348) || (mhz >= 387 && mhz <= 464) || (mhz >= 779 && mhz <= 928);

export default {
  id: 'sampler', title: 'Sampler', icon: '∿',

  mount(section, ctx) {
    const emw = ctx.emw;
    section.classList.add('sm');
    section.innerHTML = `
<header class="vh"><h1>Sampler</h1><p>Capture edges on a pin, look at them, send them back.</p></header>

<div class="block sm-trace">
  <div class="sm-head">
    <h2>Capture</h2>
    <span class="sm-name" id="sm-name">No signal</span>
    <span class="sm-dev" id="sm-device">Device: —</span>
  </div>
  <canvas id="sm-chart" aria-label="Captured signal. Pinch or use the wheel to zoom, drag to pan, double-tap to fit."></canvas>
  <div class="sm-zoom">
    <button type="button" class="small" id="sm-zout" aria-label="Zoom out" title="Zoom out">−</button>
    <button type="button" class="small" id="sm-zin" aria-label="Zoom in" title="Zoom in">+</button>
    <button type="button" class="small" id="sm-zfit" title="Show the whole capture">Fit</button>
    <span class="sm-hint">Pinch or wheel to zoom · drag to pan · tap to measure · double-tap to fit</span>
  </div>
  <p class="sm-metrics" id="sm-metrics">bytes=0  samples=0  view=0..0  bins=0  bits/bin=0.0</p>
  <p class="sm-metrics2" id="sm-metrics2"></p>
  <div class="sm-transport">
    <button type="button" class="primary" id="sm-record"><i class="sm-ico rec"></i>Record</button>
    <button type="button" id="sm-stop" disabled><i class="sm-ico stp"></i>Stop</button>
  </div>
  <progress id="sm-prog" max="1" value="0" hidden></progress>
  <p class="status" id="sm-status"></p>
</div>

<div class="sm-cols">
  <div class="block">
    <h2>Source</h2>
    <label class="f">Pin <select id="sm-pin">${PINS.map(([l, v]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
    <div id="sm-radio" class="sm-radio" hidden>
      <label class="sm-check"><input type="checkbox" id="sm-radio-on"><span>Set the radio for me: OOK receive while recording, OOK transmit while retransmitting, idle after</span></label>
      <label class="f" id="sm-mhz-f">Radio frequency <span class="unit"><input id="sm-mhz" inputmode="decimal" autocomplete="off"><em>MHz</em></span></label>
    </div>
    <button type="button" id="sm-send" class="sm-wide">Retransmit</button>
    <p class="note" id="sm-send-note"></p>
  </div>

  <div class="block">
    <h2 id="sm-pwm-label">Carrier</h2>
    <p class="note">PWM carrier (IR): at 50% the marks are sent as a carrier at Freq; at 100% they are sent flat (radio, logic).</p>
    <div class="grid2">
      <label class="f" id="sm-freq-f">Freq · Hz <input id="sm-freq" inputmode="numeric" placeholder="38000" autocomplete="off"></label>
      <label class="f">Duty · % <select id="sm-duty"><option value="100">100%</option><option value="50">50%</option></select></label>
    </div>
  </div>
</div>

<div class="block">
  <h2>Signal</h2>
  <button type="button" id="sm-timings" class="sm-wide">Get timings</button>
  <div class="sm-actions">
    <button type="button" id="sm-save">Save Signal</button>
    <button type="button" id="sm-new">New Signal</button>
    <button type="button" id="sm-rename">Rename Signal</button>
    <button type="button" id="sm-delete" class="danger">Delete Signal</button>
    <button type="button" id="sm-import">Load from Storage</button>
    <button type="button" id="sm-export">Export .raw</button>
    <button type="button" id="sm-clear">Clear Buffer</button>
  </div>
  <ul class="sm-list" id="sm-list" aria-label="Saved signals"></ul>
</div>

<dialog class="sheet sm-tsheet" id="sm-tdlg">
  <h2>Timings</h2>
  <p class="note" id="sm-tsum"></p>
  <pre id="sm-ttext" tabindex="0"></pre>
  <p class="status" id="sm-tstatus"></p>
  <div class="row">
    <button type="button" id="sm-tclose">Cancel</button>
    <button type="button" id="sm-tdl">Download</button>
    <button type="button" id="sm-tcopy" class="primary">Copy</button>
  </div>
</dialog>`;

    const $ = (id) => section.querySelector('#' + id);
    const el = {};
    for (const id of ['name', 'device', 'chart', 'zout', 'zin', 'zfit', 'metrics', 'metrics2', 'record', 'stop', 'prog', 'status',
      'pin', 'radio', 'radio-on', 'mhz', 'mhz-f', 'send', 'send-note', 'freq', 'freq-f', 'duty', 'timings', 'save', 'new', 'rename',
      'delete', 'import', 'export', 'clear', 'list', 'tdlg', 'tsum', 'ttext', 'tstatus', 'tclose', 'tdl', 'tcopy']) el[id] = $('sm-' + id);

    const buf = new BitBuf();
    const store = new SignalStore(ctx);
    let name = null, dirty = false, signals = [];
    let rec = null, send = null, shown = false, timingsFull = '';

    const status = (msg, cls = '') => ctx.status(el.status, msg, cls);
    const scope = new Scope(el.chart, buf, { tickUs: TICK, onDraw: metrics });

    // ---------------------------------------------------------------- persisted choices (SamplerFragment prefs)
    const savedPin = ctx.saved('sm.pin', 0);
    el.pin.value = String(PINS.some((p) => p[1] === savedPin) ? savedPin : 0);
    el.freq.value = String(ctx.saved('sm.freq', DEFAULT_FREQ));
    el.duty.value = String(ctx.saved('sm.duty', DEFAULT_DUTY) === 50 ? 50 : 100);
    el['radio-on'].checked = ctx.saved('sm.radio', true);
    el.mhz.value = String(ctx.saved('sm.mhz', 433.92));

    const curPin = () => Number(el.pin.value);

    // ---------------------------------------------------------------- readouts
    function metrics() {
      const bytes = buf.len, total = bytes * 8;
      const a = Math.max(0, Math.min(total, Math.floor(scope.v0))), b = Math.max(0, Math.min(total, Math.floor(scope.v1)));
      const bins = scope.bins || 0, bpb = bins ? (b - a) / bins : 0;
      // SamplerFragment.updateMetricsLabel, same format
      el.metrics.textContent = `bytes=${bytes}  samples=${total}  view=${a}..${b}  bins=${bins}  bits/bin=${bpb.toFixed(1)}`;
      el.metrics2.textContent = total
        ? `${fmtUs((b - a) * TICK)} in view of ${fmtUs(total * TICK)} · ${TICK} µs per sample${scope.pulseLegend ? ' · ' + scope.pulseLegend : ''}`
        : `${TICK} µs per sample`;
    }
    function title() {
      el.name.textContent = name ? name + (dirty ? '*' : '') : (dirty && buf.len ? 'Unsaved capture*' : 'No signal');
      el.name.classList.toggle('dirty', dirty);
    }
    function ui() {
      const ready = emw.ready, lk = ctx.locked(), other = lk && lk.owner !== 'sampler' ? lk : null;
      const pin = curPin(), txPin = pin >= 0 && pin <= 3;
      el.device.textContent = ready ? 'Device: STM32 (USB)' : 'Device: —';
      el.record.disabled = !ready || !!rec || !!send || !!other;
      el.stop.disabled = !rec || rec.stopping;
      el.stop.classList.toggle('primary', !!rec); el.stop.classList.toggle('stop', !!rec);
      el.record.classList.toggle('on', !!rec);
      el.send.textContent = send ? 'Stop retransmitting' : 'Retransmit';
      el.send.classList.toggle('primary', !!send); el.send.classList.toggle('stop', !!send);
      el.send.disabled = send ? false : (!ready || !!rec || !!other || !buf.len || !txPin);
      el['send-note'].textContent = !txPin ? 'Retransmit works on A0–A3 only (the TIM2 outputs). Record works on every pin.'
        : other ? `The board is busy: ${other.label}.`
        : !buf.len ? 'Record or load a signal to retransmit it.'
        : pin === GDO0 && !el['radio-on'].checked ? 'Sent on GDO0 as the radio is set now: use Init TX in Sub-GHz first. Only devices you own.'
        : `Sends ${buf.len * 8} samples (${fmtUs(buf.len * 8 * TICK)}) on ${pinLabel(pin)}. Only devices you own.`;
      el.radio.hidden = pin !== GDO0;
      el['mhz-f'].hidden = !el['radio-on'].checked;
      const duty100 = Number(el.duty.value) === 100;
      el.freq.disabled = duty100; el['freq-f'].classList.toggle('off', duty100);
      const busy = !!rec;
      for (const b of [el.save, el.new, el.rename, el.delete, el.import, el.export, el.clear, el.timings]) b.disabled = busy;
      if (!busy) {
        el.rename.disabled = el.delete.disabled = !name;
        el.save.disabled = el.export.disabled = el.timings.disabled = !buf.len;
      }
      for (const b of el.list.querySelectorAll('button')) b.disabled = busy;
      title();
    }

    // ---------------------------------------------------------------- working buffer
    let workT = 0;
    const keepWork = () => { clearTimeout(workT); workT = setTimeout(() => store.saveWork({ bytes: buf.copy(), name, dirty, tickUs: TICK }), 300); };
    function setBuffer(bytes, newName, isDirty) {
      buf.set(bytes || new Uint8Array(0));
      name = newName; dirty = isDirty;
      scope.placeholder = 'No samples yet. Pick a pin and press Record.';
      scope.reset(); ui(); keepWork();
    }

    // ---------------------------------------------------------------- radio (A2 / GDO0 only)
    function readMhz() {
      const v = Number(String(el.mhz.value).replace(',', '.'));
      if (!Number.isFinite(v) || !inBand(v)) { el.mhz.classList.add('err'); throw new Error('Radio frequency: the CC1101 tunes 300–348, 387–464 and 779–928 MHz.'); }
      el.mhz.classList.remove('err'); return v;
    }
    async function radio(tx, mhz) {
      await emw.preset(tx ? PRESET.OOK_TX : PRESET.OOK_RX);   // 433.92 MHz ASK, async serial on GDO0, then SRX / STX
      if (Math.abs(mhz - 433.92) > 0.0005) { await emw.setFrequency(Math.round(mhz * 1e6)); await emw.ccStrobe(tx ? STROBE.STX : STROBE.SRX); }
    }
    const idle = async () => { try { await emw.preset(PRESET.IDLE); } catch { /* unplugged */ } };

    // ---------------------------------------------------------------- record / stop
    function appendCapture(chunk) {
      const limit = Number(ctx.settings.bufferLimit) || 0;
      if (limit > 0 && buf.len + chunk.length > limit) chunk = chunk.subarray(0, Math.max(0, limit - buf.len));
      if (!chunk.length) return;
      if (rec.invert) { const c = new Uint8Array(chunk.length); for (let i = 0; i < c.length; i++) c[i] = ~chunk[i]; chunk = c; }
      buf.append(chunk);
    }
    function pull() {
      if (!rec || rec.stopping) return;
      if (!emw.ready || !emw.sampling) { stopRecording('gone'); return; }
      const chunk = emw.sampledSince(rec.lanes);
      if (chunk.length) { const was = buf.len; rec.lanes += chunk.length / LANE; appendCapture(chunk); scope.grew(); if (!was) title(); }
      const limit = Number(ctx.settings.bufferLimit) || 0, secs = (performance.now() - rec.t0) / 1000;
      if (limit > 0) { el.prog.hidden = false; el.prog.value = Math.min(1, buf.len / limit); }
      status(`Recording on ${pinLabel(rec.pin)}… ${secs.toFixed(1)} s, ${kb(buf.len)}${limit > 0 ? ' of ' + kb(limit) : ''} (${fmtUs(buf.len * 8 * TICK)} of signal).`, 'warn');
      if (limit > 0 && buf.len >= limit) stopRecording('limit');
    }
    function startTimer() { clearInterval(rec.timer); rec.timer = setInterval(pull, Math.max(10, Number(ctx.settings.refreshMs) || 50)); }

    async function startRecording() {
      if (rec || send) return;
      if (!emw.ready) { status('Connect the EMWaver first.', 'bad'); return; }
      const pin = curPin(), useRadio = pin === GDO0 && el['radio-on'].checked;
      let mhz = 0;
      if (useRadio) { try { mhz = readMhz(); } catch (e) { status(e.message, 'bad'); return; } }
      if (!ctx.lock('sampler', 'Recording')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); ui(); return; }
      // SamplerFragment.startRecording: clear the buffer, invert per the setting, SAMPLE START (pin, 5 µs)
      rec = { pin, useRadio, invert: !!ctx.settings.invertCapture, lanes: 0, t0: performance.now(), timer: 0, stopping: false };
      buf.clear(); dirty = true;
      scope.placeholder = 'Recording… waiting for samples'; scope.reset();
      ui(); status('Starting…', 'warn');
      try {
        if (useRadio) await radio(false, mhz);
        await emw.sampleStart({ pin, tickUs: TICK });
      } catch (e) {
        const r = rec; rec = null;
        if (r.useRadio) await idle();
        ctx.unlock('sampler');
        status('Could not start recording: ' + ctx.errText(e), 'bad'); ctx.log('sampler: start failed: ' + ctx.errText(e));
        scope.placeholder = 'No samples yet. Pick a pin and press Record.'; scope.redraw(); ui();
        return;
      }
      rec.t0 = performance.now();
      ctx.log(`sampler: recording ${pinLabel(pin)}, ${TICK} µs per sample${rec.invert ? ', inverted' : ''}${useRadio ? `, radio OOK RX ${mhz} MHz` : ''}`);
      status('Recording started', 'warn');
      startTimer(); ui();
    }

    async function stopRecording(why = 'user') {
      if (!rec || rec.stopping) return;
      rec.stopping = true; clearInterval(rec.timer); ui();
      let err = null;
      if (why !== 'gone') {
        try {
          const all = await emw.sampleStop();
          if (all && all.length > rec.lanes * LANE) appendCapture(all.subarray(rec.lanes * LANE));   // what came after the last pull
        } catch (e) { err = e; }
      }
      if (rec.useRadio && emw.ready) await idle();
      const r = rec; rec = null;
      ctx.unlock('sampler');
      el.prog.hidden = true;
      scope.placeholder = 'Nothing was captured.'; scope.grew();
      const got = `${(buf.len * 8).toLocaleString()} samples, ${fmtUs(buf.len * 8 * TICK)}`;
      ctx.log(`sampler: stopped (${why}) after ${buf.len} bytes on ${pinLabel(r.pin)}`);
      if (why === 'limit') status('Recording stopped: Buffer size limit reached. You can change this limit in Settings.', 'warn');
      else if (why === 'gone') status(`The board went away while recording. Kept what arrived: ${got}.`, 'bad');
      else if (err) status(`Stop was not confirmed (${ctx.errText(err)}). Kept ${got}.`, 'bad');
      else status(`Recording stopped: ${got}.`, 'ok');
      dirty = true; ui(); keepWork();
    }

    // ---------------------------------------------------------------- retransmit
    async function retransmit() {
      if (send) { send.abort.abort(); return; }
      if (rec) return;
      if (!emw.ready) { status('Connect the EMWaver first.', 'bad'); return; }
      if (!buf.len) { status('No samples to retransmit', 'bad'); return; }
      const pin = curPin();
      if (pin < 0 || pin > 3) { status('STM32 retransmit supports A0–A3 only', 'bad'); return; }
      const duty = Number(el.duty.value) === 50 ? 50 : 100;
      let hz = 0;
      if (duty !== 100) {
        const t = String(el.freq.value).trim();
        hz = t ? Number(t) : DEFAULT_FREQ;
        if (!Number.isInteger(hz) || hz < 1 || hz > 4000000) { el.freq.classList.add('err'); status('Invalid PWM frequency', 'bad'); return; }
        el.freq.classList.remove('err');
        ctx.save('sm.freq', hz);
      }
      const useRadio = pin === GDO0 && el['radio-on'].checked;
      let mhz = 0;
      if (useRadio) { try { mhz = readMhz(); } catch (e) { status(e.message, 'bad'); return; } }
      if (!ctx.lock('sampler', 'Sending')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); ui(); return; }
      const bytes = buf.copy(), n = bytes.length * 8;
      send = { abort: new AbortController() }; ui();
      el.prog.hidden = false; el.prog.value = 0;
      try {
        if (useRadio) await radio(true, mhz);
        status(`Retransmitting ${n.toLocaleString()} samples on ${pinLabel(pin)}…`, 'warn');
        // Captured at 5 µs, sent at 10 µs: the board's transmit stream glitches at 5 µs (measured board to board).
        const out = TX_TICK === TICK ? bytes : Timings.toBytes(Timings.fromBytes(bytes, TICK), TX_TICK, bytes.length);
        const r = await emw.replay(out, { pin, dutyPercent: duty, carrierHz: hz, tickUs: TX_TICK, signal: send.abort.signal,
          onProgress: (f) => { el.prog.value = f; } });
        ctx.log(`sampler: retransmit ${pinLabel(pin)} duty ${duty}%${hz ? ' ' + hz + ' Hz' : ''}: ${r.sent}/${r.lanes} lanes${r.underrun ? ', UNDERRUN' : ''}${r.finished ? '' : ', no end OK'}${r.aborted ? ', stopped' : ''}`);
        if (r.underrun) throw new Error('The board ran out of data mid-send (the page could not keep up). Keep this tab in front and try again.');
        el.prog.value = 1;
        status(r.aborted ? 'Retransmit stopped.' : `Retransmitted ${n.toLocaleString()} samples (${fmtUs(n * TICK)}) on ${pinLabel(pin)}.`, 'ok');
      } catch (e) { status('Retransmit failed: ' + ctx.errText(e), 'bad'); ctx.log('sampler: retransmit failed: ' + ctx.errText(e)); }
      if (useRadio && emw.ready) await idle();
      send = null; ctx.unlock('sampler'); ui();
      setTimeout(() => { if (!send && !rec) el.prog.hidden = true; }, 1500);
    }

    // ---------------------------------------------------------------- saved signals (raw_mode_menu)
    async function refreshList() {
      try { signals = await store.list(); } catch (e) { signals = []; status('Could not read the saved signals: ' + ctx.errText(e), 'bad'); }
      el.list.innerHTML = signals.length ? signals.map((s) => `<li${s.name === name ? ' class="cur"' : ''}>
        <button type="button" data-name="${ctx.esc(s.name)}"><b>${ctx.esc(s.name)}</b>
        <small>${kb(s.size)} · ${fmtUs(s.size * 8 * (s.tickUs || TICK))}${s.savedAt ? ' · ' + when(s.savedAt) : ''}</small></button></li>`).join('')
        : '<li class="sm-empty">No saved signals yet. Record one, then Save Signal.</li>';
      ui();
    }
    const newSignalName = () => { let i = 1; while (signals.some((s) => s.name === `signal${i}.raw`)) i++; return `signal${i}.raw`; };

    async function loadSignal(n, { quiet = false } = {}) {
      if (n === name && !dirty) return;
      if (!quiet && dirty && buf.len) {
        const ok = await ctx.ask({ title: 'Discard the capture?', text: `The current capture is not saved. Load ${n} anyway?`, ok: 'Discard', danger: true });
        if (ok !== true && !ok) return;
      }
      let rec_;
      try { rec_ = await store.get(n); } catch (e) { status('Failed to load signal: ' + ctx.errText(e), 'bad'); return; }
      if (!rec_) { status('Signal file not found', 'bad'); refreshList(); return; }
      if (!rec_.bytes || !rec_.bytes.length) { status('Signal file is empty', 'bad'); return; }
      setBuffer(rec_.bytes, n, false);
      ctx.save('sm.last', n);
      refreshList();
      if (!quiet) status('Signal loaded', 'ok');
    }

    async function saveSignal() {
      if (!buf.len) { status('Buffer is empty', 'bad'); return; }
      const def = newSignalName();
      const v = await ctx.ask({ title: 'Save Signal', text: 'Enter a name for the signal:', input: true, value: def, ok: 'Save' });
      if (v == null || v === false) return;
      const n = normName(typeof v === 'string' && v.trim() ? v : def);
      if (signals.some((s) => s.name === n) && n !== name) {
        const ok = await ctx.ask({ title: 'Replace Signal', text: `${n} already exists. Replace it?`, ok: 'Replace', danger: true });
        if (!ok) return;
      }
      try { await store.put(n, buf.view(), TICK); }
      catch (e) { status('Failed to save signal: ' + ctx.errText(e), 'bad'); return; }
      name = n; dirty = false; ctx.save('sm.last', n);
      await refreshList(); keepWork();
      status('Signal saved: ' + n, 'ok'); ctx.log(`sampler: saved ${n} (${buf.len} bytes)`);
    }

    function newSignal() {
      setBuffer(new Uint8Array(0), null, false);
      ctx.save('sm.last', null); refreshList();
      status('New signal ready', 'ok');
    }

    function clearBuffer() {
      buf.clear(); dirty = true;
      scope.placeholder = 'No samples yet. Pick a pin and press Record.';
      scope.reset(); ui(); keepWork();
      status('Buffer cleared', 'ok');
    }

    async function renameSignal() {
      if (!name) { status('No signal loaded', 'bad'); return; }
      const v = await ctx.ask({ title: 'Rename Signal', text: 'Enter a new name:', input: true, value: name.replace(/\.raw$/i, ''), ok: 'Rename' });
      if (v == null || v === false) return;
      if (typeof v !== 'string' || !v.trim()) { status('Name cannot be empty', 'bad'); return; }
      const n = normName(v);
      if (n === name) { status('Name unchanged', ''); return; }
      try { await store.rename(name, n); } catch (e) { status(e.message === 'A signal with this name already exists' ? e.message : 'Failed to rename signal: ' + ctx.errText(e), 'bad'); return; }
      ctx.log(`sampler: renamed ${name} -> ${n}`);
      name = n; ctx.save('sm.last', n);
      await refreshList(); keepWork();
      status('Signal renamed', 'ok');
    }

    async function deleteSignal() {
      if (!name) { status('No signal loaded', 'bad'); return; }
      const target = name;
      const ok = await ctx.ask({ title: 'Delete Signal', text: `Delete ${target}?`, ok: 'Delete', danger: true });
      if (!ok) return;
      const idx = signals.findIndex((s) => s.name === target);
      try { await store.remove(target); } catch (e) { status('Failed to delete signal: ' + ctx.errText(e), 'bad'); return; }
      ctx.log('sampler: deleted ' + target);
      // SamplerFragment.deleteSignalByName: the next one in the list (or the first), else none
      const rest = signals.filter((s) => s.name !== target);
      const next = rest.length ? (idx >= 0 && idx < rest.length ? rest[idx] : rest[0]).name : null;
      if (next) { dirty = false; await loadSignal(next, { quiet: true }); }
      else { name = null; dirty = false; ctx.save('sm.last', null); await refreshList(); keepWork(); }
      status('Signal deleted', 'ok');
    }

    async function importSignal() {
      const f = await ctx.pickFile('.raw,.bin,application/octet-stream');
      if (!f) return;
      let bytes;
      try { bytes = new Uint8Array(await f.arrayBuffer()); } catch (e) { status('Failed to import signal: ' + ctx.errText(e), 'bad'); return; }
      if (!bytes.length) { status('Selected file is empty', 'bad'); return; }
      const n = normName(f.name || newSignalName());
      try { await store.put(n, bytes, TICK); } catch (e) { status('Failed to import signal: ' + ctx.errText(e), 'bad'); return; }
      setBuffer(bytes, n, false); ctx.save('sm.last', n);
      await refreshList();
      status('Signal imported: ' + n, 'ok'); ctx.log(`sampler: imported ${n} (${bytes.length} bytes)`);
    }

    function exportSignal() {
      if (!buf.len) { status('Buffer is empty', 'bad'); return; }
      const n = name || newSignalName();
      ctx.download(n, new Blob([buf.copy()], { type: 'application/octet-stream' }));
      status(`Exported ${n} (${kb(buf.len)}).`, 'ok');
    }

    // ---------------------------------------------------------------- timings (dialog_timings)
    function getTimings() {
      if (!buf.len) { status('Buffer is empty', 'bad'); return; }
      const pulses = Timings.fromBytes(buf.view(), TICK);
      if (!pulses.length) { status('Unable to compute timings', 'bad'); return; }
      timingsFull = Timings.format(pulses);
      const marks = pulses.filter((p) => p > 0).length;
      el.tsum.textContent = `${pulses.length.toLocaleString()} pulses (${marks.toLocaleString()} high), ${fmtUs(buf.len * 8 * TICK)} at ${TICK} µs per sample. `
        + 'Microseconds: positive = high (mark), negative = low (space).'
        + (timingsFull.length > TIMINGS_SHOWN ? ' The list is long: the start is shown here, Copy and Download take all of it.' : '');
      el.ttext.textContent = timingsFull.length > TIMINGS_SHOWN ? timingsFull.slice(0, timingsFull.lastIndexOf(' ', TIMINGS_SHOWN)) + ' …' : timingsFull;
      ctx.status(el.tstatus, '', '');
      el.tdlg.showModal();
      el.ttext.scrollTop = 0;
    }
    async function copyTimings() {
      try { await navigator.clipboard.writeText(timingsFull); ctx.status(el.tstatus, 'Timings copied to clipboard', 'ok'); return; } catch { /* fall back */ }
      try {
        const ta = document.createElement('textarea'); ta.value = timingsFull; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        el.tdlg.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove();
        ctx.status(el.tstatus, ok ? 'Timings copied to clipboard' : 'This browser would not copy: use Download.', ok ? 'ok' : 'bad');
      } catch { ctx.status(el.tstatus, 'This browser would not copy: use Download.', 'bad'); }
    }

    // ---------------------------------------------------------------- wiring
    el.record.onclick = startRecording;
    el.stop.onclick = () => stopRecording('user');
    el.send.onclick = retransmit;
    el.timings.onclick = getTimings;
    el.save.onclick = saveSignal;
    el.new.onclick = async () => {
      if (dirty && buf.len) { const ok = await ctx.ask({ title: 'New Signal', text: 'The current capture is not saved. Start a new signal anyway?', ok: 'Discard', danger: true }); if (!ok) return; }
      newSignal();
    };
    el.rename.onclick = renameSignal;
    el.delete.onclick = deleteSignal;
    el.import.onclick = importSignal;
    el.export.onclick = exportSignal;
    el.clear.onclick = clearBuffer;
    el.list.onclick = (e) => { const b = e.target.closest('button[data-name]'); if (b && !rec) loadSignal(b.dataset.name); };
    el.zin.onclick = () => scope.zoom(0.5, 0.5);
    el.zout.onclick = () => scope.zoom(2, 0.5);
    el.zfit.onclick = () => scope.reset();
    el.pin.onchange = () => { ctx.save('sm.pin', curPin()); ui(); };
    el.duty.onchange = () => { ctx.save('sm.duty', Number(el.duty.value)); ui(); };
    el.freq.onchange = () => { const v = Number(el.freq.value); if (Number.isInteger(v) && v >= 1) { el.freq.classList.remove('err'); ctx.save('sm.freq', v); } };
    el['radio-on'].onchange = () => { ctx.save('sm.radio', el['radio-on'].checked); ui(); };
    el.mhz.onchange = () => { try { ctx.save('sm.mhz', readMhz()); } catch (e) { status(e.message, 'bad'); } };
    el.tclose.onclick = () => el.tdlg.close();
    el.tcopy.onclick = copyTimings;
    el.tdl.onclick = () => ctx.download((name || 'signal').replace(/\.raw$/i, '') + '-timings.txt', timingsFull + '\n');
    el.tdlg.addEventListener('click', (e) => { if (e.target === el.tdlg) el.tdlg.close(); });   // tap outside closes
    // Keyboard on the chart: arrows pan, +/- zoom, 0 fits (desktop)
    el.chart.tabIndex = 0;
    el.chart.addEventListener('keydown', (e) => {
      const k = e.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') { scope.pan((k === 'ArrowLeft' ? -0.2 : 0.2) * scope.span); e.preventDefault(); }
      else if (k === '+' || k === '=') { scope.zoom(0.5); e.preventDefault(); }
      else if (k === '-') { scope.zoom(2); e.preventDefault(); }
      else if (k === '0' || k === 'Escape') { scope.reset(); e.preventDefault(); }
    });

    ctx.on('lock', ui);
    ctx.on('settings', () => { if (rec && !rec.stopping) startTimer(); ui(); });

    // Restore: the working buffer from before a reload, else the last selected signal (loadLastSelectedSignal).
    scope.placeholder = 'No samples yet. Pick a pin and press Record.';
    (async () => {
      await refreshList();
      let work = null;
      try { work = await store.loadWork(); } catch { /* none */ }
      if (work && work.bytes && (work.bytes.length || work.dirty)) {
        buf.set(work.bytes); name = work.name && signals.some((s) => s.name === work.name) ? work.name : null; dirty = !!work.dirty;
        scope.reset(); await refreshList();
        if (buf.len) status(dirty ? 'Showing your last capture (not saved yet).' : `Showing ${name || 'your last capture'}.`, '');
      } else {
        const last = ctx.saved('sm.last', null);
        if (last && signals.some((s) => s.name === last)) await loadSignal(last, { quiet: true });
      }
      ui();
    })();
    ui();

    return {
      // arg (optional, from another tab): { bytes: Uint8Array } or { pulses: signed µs[] }, plus name
      show(arg) {
        shown = true; scope.setVisible(true); ctx.needBoard(section); ui();
        if (arg && !rec && (arg.bytes || arg.pulses)) {
          const bytes = arg.bytes || Timings.toBytes(arg.pulses, TICK, 1 << 20);
          setBuffer(bytes, null, true);
          status(`Loaded ${arg.name ? arg.name + ' ' : ''}into the Sampler (not saved yet).`, '');
        }
      },
      hide() { shown = false; scope.setVisible(false); if (el.tdlg.open) el.tdlg.close(); },
      conn() { ctx.needBoard(section); ui(); },
    };
  },
};
