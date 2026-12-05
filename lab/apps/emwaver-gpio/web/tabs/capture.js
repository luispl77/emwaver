// Capture: record a header pin at 5 µs per sample, look at it, keep it. The EMWaver app's Sampler (tabs/sampler.js
// there, itself the Android SamplerFragment) on the three free pins of CN1, without the radio.
//
// Board side (fw main.c): SAMPLE 0x60 START (pin, tickUs) streams 1 bit per tick, LSB first, 18 bytes per frame, the pin
// an input with pull-down. TRANSMIT 0x80 START takes pins 0..3 only (PA0-PA3 through TIM2, main.c:1557), so on
// firmware 1.0.3 no header pin can replay: Retransmit stays off (pins.js TX_PINS) and never sends a command the
// firmware refuses. The replay path is kept whole (10 µs tick, emw.replay) for a firmware that routes a header pin.

import { LANE } from '../emw.js';
import * as Timings from '../timings.js';
import { BitBuf, Scope, fmtUs } from './sampler-scope.js';
import { SignalStore } from './sampler-store.js';
import { icon } from '../icons.js';
import { GPIO, canReplay, pinLabel } from '../pins.js';

const TICK = 5;          // µs per sample (the EMWaver app's Sampler)
const TX_TICK = 10;      // µs per sample on retransmit (emw.js TX_TICK_US: 5 µs glitches, measured board to board)
const TIMINGS_SHOWN = 200000;
const PLACE = 'No samples yet. Pick a pin and press Record.';

const normName = (raw) => { let n = String(raw ?? '').trim(); if (!n) n = 'signal.raw'; if (!/\.raw$/i.test(n)) n += '.raw'; return n.replace(/[\\/]/g, '_'); };
const kb = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(2)} MB`);
const when = (ms) => { const d = new Date(ms); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };

export default {
  id: 'capture', title: 'Capture',

  mount(section, ctx) {
    const emw = ctx.emw;
    section.classList.add('sm');
    section.innerHTML = `
<header class="vh"><h1>Capture</h1></header>

<div class="block sm-trace">
  <div class="sm-head">
    <h2>Pin</h2>
    <div class="pills sm-pins" id="sm-pins" role="radiogroup" aria-label="Header pin">${GPIO.map((p) =>
      `<button type="button" role="radio" data-pin="${p.code}" title="CN1 pin ${p.n}">${p.name}<small>${p.n}</small></button>`).join('')}</div>
    <span class="sm-name" id="sm-name">No signal</span>
  </div>
  <canvas id="sm-chart" aria-label="Captured signal. Pinch or use the wheel to zoom, drag to pan, double-tap to fit." title="Pinch or wheel to zoom · drag to pan · tap to measure · double-tap to fit"></canvas>
  <div class="sm-zoom">
    <button type="button" class="small" id="sm-zout" aria-label="Zoom out" title="Zoom out">−</button>
    <button type="button" class="small" id="sm-zin" aria-label="Zoom in" title="Zoom in">+</button>
    <button type="button" class="small" id="sm-zfit" title="Show the whole capture">Fit</button>
    <p class="sm-metrics2" id="sm-metrics2"></p>
  </div>
  <div class="sm-transport">
    <button type="button" class="primary" id="sm-record">${icon('record', 'sm-ico rec')}Record</button>
    <button type="button" id="sm-stop" disabled>${icon('stop', 'sm-ico stp')}Stop</button>
  </div>
  <progress id="sm-prog" max="1" value="0" hidden></progress>
  <p class="status" id="sm-status"></p>
</div>

<div class="block">
  <h2>Signal</h2>
  <div class="sm-actions">
    <button type="button" id="sm-timings">Get timings</button>
    <span class="sm-sendw" id="sm-sendw"><button type="button" id="sm-send">Retransmit</button></span>
    <button type="button" id="sm-save">Save</button>
    <button type="button" id="sm-new">New</button>
    <button type="button" id="sm-rename">Rename</button>
    <button type="button" id="sm-delete" class="danger">Delete</button>
    <button type="button" id="sm-import" title="Load a .raw file (1 bit per sample, 5 µs, LSB first)">Import .raw</button>
    <button type="button" id="sm-export">Export .raw</button>
    <button type="button" id="sm-clear">Clear buffer</button>
  </div>
  <ul class="sm-list" id="sm-list" aria-label="Saved signals"></ul>
</div>

<dialog class="sheet sm-tsheet" id="sm-tdlg">
  <h2>Timings</h2>
  <p class="note" id="sm-tsum"></p>
  <pre id="sm-ttext" tabindex="0"></pre>
  <p class="status" id="sm-tstatus"></p>
  <div class="row">
    <button type="button" id="sm-tclose">Close</button>
    <button type="button" id="sm-tdl">Download</button>
    <button type="button" id="sm-tcopy" class="primary">Copy</button>
  </div>
</dialog>`;

    const $ = (id) => section.querySelector('#' + id);
    const el = {};
    for (const id of ['name', 'chart', 'zout', 'zin', 'zfit', 'metrics2', 'record', 'stop', 'prog', 'status', 'pins',
      'send', 'sendw', 'timings', 'save', 'new', 'rename', 'delete', 'import', 'export', 'clear', 'list',
      'tdlg', 'tsum', 'ttext', 'tstatus', 'tclose', 'tdl', 'tcopy']) el[id] = $('sm-' + id);

    const buf = new BitBuf();
    const store = new SignalStore(ctx);
    let name = null, dirty = false, signals = [];
    let rec = null, send = null, timingsFull = '';

    const status = (msg, cls = '') => ctx.status(el.status, msg, cls);
    const scope = new Scope(el.chart, buf, { tickUs: TICK, onDraw: metrics });

    let pin = ctx.saved('sm.pin', GPIO[0].code);
    if (!GPIO.some((p) => p.code === pin)) pin = GPIO[0].code;

    // ---------------------------------------------------------------- readouts
    function metrics() {
      const total = buf.len * 8;
      const a = Math.max(0, Math.min(total, Math.floor(scope.v0))), b = Math.max(0, Math.min(total, Math.floor(scope.v1)));
      el.metrics2.textContent = total
        ? `${fmtUs((b - a) * TICK)} of ${fmtUs(total * TICK)} · ${TICK} µs/sample${scope.pulseLegend ? ' · ' + scope.pulseLegend : ''}`
        : `${TICK} µs/sample`;
    }
    function title() {
      el.name.textContent = name ? name + (dirty ? '*' : '') : (dirty && buf.len ? 'Unsaved capture*' : 'No signal');
      el.name.classList.toggle('dirty', dirty);
    }
    function ui() {
      const ready = emw.ready, lk = ctx.locked(), other = lk && lk.owner !== 'capture' ? lk : null;
      for (const b of el.pins.querySelectorAll('button')) {
        const on = Number(b.dataset.pin) === pin;
        b.setAttribute('aria-checked', String(on)); b.disabled = !!rec || !!send;
      }
      el.record.disabled = !ready || !!rec || !!send || !!other;
      el.record.title = other ? `The board is busy: ${other.label}` : '';
      el.stop.disabled = !rec || rec.stopping;
      el.stop.classList.toggle('primary', !!rec); el.stop.classList.toggle('stop', !!rec);
      el.record.classList.toggle('on', !!rec);
      const tx = canReplay(pin);
      el.send.textContent = send ? 'Stop sending' : 'Retransmit';
      el.send.classList.toggle('primary', !!send); el.send.classList.toggle('stop', !!send);
      el.send.disabled = send ? false : (!ready || !!rec || !!other || !buf.len || !tx);
      el.sendw.title = send ? '' : !tx ? 'Firmware 1.0.3 replays on PA0–PA3 only: no header pin can send a capture back.'
        : !buf.len ? 'Record or load a signal first.' : `Sends it on ${pinLabel(pin)} at ${TX_TICK} µs per sample. Only to devices you own.`;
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
    const keepWork = () => { clearTimeout(workT); workT = setTimeout(() => store.saveWork({ bytes: buf.copy(), name, dirty, tickUs: TICK, pin }), 300); };
    function setBuffer(bytes, newName, isDirty) {
      buf.set(bytes || new Uint8Array(0));
      name = newName; dirty = isDirty;
      scope.placeholder = PLACE;
      scope.reset(); ui(); keepWork();
    }

    // ---------------------------------------------------------------- record / stop
    function appendCapture(chunk) {
      const limit = Number(ctx.settings.bufferLimit) || 0;
      if (limit > 0 && buf.len + chunk.length > limit) chunk = chunk.subarray(0, Math.max(0, limit - buf.len));
      if (!chunk.length) return;
      buf.append(chunk);
    }
    function pull() {
      if (!rec || rec.stopping) return;
      if (!emw.ready || !emw.sampling) { stopRecording('gone'); return; }
      const chunk = emw.sampledSince(rec.lanes);
      if (chunk.length) { const was = buf.len; rec.lanes += chunk.length / LANE; appendCapture(chunk); scope.grew(); if (!was) title(); }
      const limit = Number(ctx.settings.bufferLimit) || 0, secs = (performance.now() - rec.t0) / 1000;
      if (limit > 0) { el.prog.hidden = false; el.prog.value = Math.min(1, buf.len / limit); }
      status(`Recording ${pinLabel(rec.pin)}… ${secs.toFixed(1)} s, ${kb(buf.len)}${limit > 0 ? ' of ' + kb(limit) : ''}.`, 'warn');
      if (limit > 0 && buf.len >= limit) stopRecording('limit');
    }
    function startTimer() { clearInterval(rec.timer); rec.timer = setInterval(pull, Math.max(10, Number(ctx.settings.refreshMs) || 50)); }

    async function startRecording() {
      if (rec || send) return;
      if (!emw.ready) { status('Connect the EMWaver first.', 'bad'); return; }
      if (!ctx.lock('capture', 'Recording')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); ui(); return; }
      rec = { pin, lanes: 0, t0: performance.now(), timer: 0, stopping: false };
      buf.clear(); dirty = true; name = null;
      scope.placeholder = 'Recording… waiting for samples'; scope.reset();
      ui(); status('Starting…', 'warn');
      try { await emw.sampleStart({ pin, tickUs: TICK }); }
      catch (e) {
        rec = null; ctx.unlock('capture');
        status('Could not start recording: ' + ctx.errText(e), 'bad'); ctx.log('capture: start failed: ' + ctx.errText(e));
        scope.placeholder = PLACE; scope.redraw(); ui();
        return;
      }
      rec.t0 = performance.now();
      ctx.log(`capture: recording ${pinLabel(pin)}, ${TICK} µs per sample`);
      startTimer(); ui();
    }

    async function stopRecording(why = 'user') {
      if (!rec || rec.stopping) return;
      rec.stopping = true; clearInterval(rec.timer); ui();
      let err = null;
      if (why !== 'gone') {
        try {
          const all = await emw.sampleStop();
          if (all && all.length > rec.lanes * LANE) appendCapture(all.subarray(rec.lanes * LANE));
        } catch (e) { err = e; }
      }
      const r = rec; rec = null;
      ctx.unlock('capture');
      el.prog.hidden = true;
      scope.placeholder = 'Nothing was captured.'; scope.grew();
      const got = `${(buf.len * 8).toLocaleString()} samples, ${fmtUs(buf.len * 8 * TICK)}`;
      ctx.log(`capture: stopped (${why}) after ${buf.len} bytes on ${pinLabel(r.pin)}`);
      if (why === 'limit') status('Stopped at the recording limit (Settings).', 'warn');
      else if (why === 'gone') status(`The board went away while recording. Kept what arrived: ${got}.`, 'bad');
      else if (err) status(`Stop was not confirmed (${ctx.errText(err)}). Kept ${got}.`, 'bad');
      else status(`Recorded ${got} on ${pinLabel(r.pin)}.`, 'ok');
      dirty = true; ui(); keepWork();
    }

    // ---------------------------------------------------------------- retransmit (only on a pin TRANSMIT accepts)
    async function retransmit() {
      if (send) { send.abort.abort(); return; }
      if (rec || !emw.ready || !buf.len || !canReplay(pin)) return;
      if (!ctx.lock('capture', 'Sending')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); ui(); return; }
      const bytes = buf.copy(), n = bytes.length * 8;
      send = { abort: new AbortController() }; ui();
      el.prog.hidden = false; el.prog.value = 0;
      try {
        status(`Sending ${n.toLocaleString()} samples on ${pinLabel(pin)}…`, 'warn');
        const out = TX_TICK === TICK ? bytes : Timings.toBytes(Timings.fromBytes(bytes, TICK), TX_TICK, bytes.length);
        const r = await emw.replay(out, { pin, dutyPercent: 100, carrierHz: 0, tickUs: TX_TICK, signal: send.abort.signal,
          onProgress: (f) => { el.prog.value = f; } });
        ctx.log(`capture: retransmit ${pinLabel(pin)}: ${r.sent}/${r.lanes} lanes${r.underrun ? ', UNDERRUN' : ''}${r.finished ? '' : ', no end OK'}${r.aborted ? ', stopped' : ''}`);
        if (r.underrun) throw new Error('The board ran out of data mid-send. Keep this tab in front and try again.');
        el.prog.value = 1;
        status(r.aborted ? 'Stopped.' : `Sent ${fmtUs(n * TICK)} on ${pinLabel(pin)}.`, 'ok');
      } catch (e) { status('Retransmit failed: ' + ctx.errText(e), 'bad'); ctx.log('capture: retransmit failed: ' + ctx.errText(e)); }
      send = null; ctx.unlock('capture'); ui();
      setTimeout(() => { if (!send && !rec) el.prog.hidden = true; }, 1500);
    }

    // ---------------------------------------------------------------- saved signals
    async function refreshList() {
      try { signals = await store.list(); } catch (e) { signals = []; status('Could not read the saved signals: ' + ctx.errText(e), 'bad'); }
      el.list.innerHTML = signals.length ? signals.map((s) => `<li${s.name === name ? ' class="cur"' : ''}>
        <button type="button" data-name="${ctx.esc(s.name)}"><b>${ctx.esc(s.name)}</b>
        <small>${kb(s.size)} · ${fmtUs(s.size * 8 * (s.tickUs || TICK))}${s.savedAt ? ' · ' + when(s.savedAt) : ''}</small></button></li>`).join('')
        : '<li class="sm-empty">No saved signals.</li>';
      ui();
    }
    const newSignalName = () => { let i = 1; while (signals.some((s) => s.name === `signal${i}.raw`)) i++; return `signal${i}.raw`; };

    async function loadSignal(n, { quiet = false } = {}) {
      if (n === name && !dirty) return;
      if (!quiet && dirty && buf.len) {
        const ok = await ctx.ask({ title: 'Discard the capture?', text: `The current capture is not saved. Load ${n} anyway?`, ok: 'Discard', danger: true });
        if (!ok) return;
      }
      let r;
      try { r = await store.get(n); } catch (e) { status('Could not load the signal: ' + ctx.errText(e), 'bad'); return; }
      if (!r) { status('Signal not found.', 'bad'); refreshList(); return; }
      if (!r.bytes || !r.bytes.length) { status('That signal is empty.', 'bad'); return; }
      setBuffer(r.bytes, n, false);
      ctx.save('sm.last', n);
      refreshList();
      if (!quiet) status(`Loaded ${n}.`, 'ok');
    }

    async function saveSignal() {
      if (!buf.len) return;
      const def = name || newSignalName();
      const v = await ctx.ask({ title: 'Save signal', text: 'Name', input: true, value: def.replace(/\.raw$/i, ''), ok: 'Save' });
      if (!v) return;
      const n = normName(v);
      if (signals.some((s) => s.name === n) && n !== name) {
        const ok = await ctx.ask({ title: 'Replace signal?', text: `${n} already exists.`, ok: 'Replace', danger: true });
        if (!ok) return;
      }
      try { await store.put(n, buf.view(), TICK); }
      catch (e) { status('Could not save the signal: ' + ctx.errText(e), 'bad'); return; }
      name = n; dirty = false; ctx.save('sm.last', n);
      await refreshList(); keepWork();
      status('Saved ' + n, 'ok'); ctx.log(`capture: saved ${n} (${buf.len} bytes)`);
    }

    function clearBuffer() {
      buf.clear(); dirty = true;
      scope.placeholder = PLACE;
      scope.reset(); ui(); keepWork();
      status('');
    }

    async function renameSignal() {
      if (!name) return;
      const v = await ctx.ask({ title: 'Rename signal', text: 'New name', input: true, value: name.replace(/\.raw$/i, ''), ok: 'Rename' });
      if (!v) return;
      const n = normName(v);
      if (n === name) return;
      try { await store.rename(name, n); } catch (e) { status(e.message === 'A signal with this name already exists' ? e.message + '.' : 'Could not rename: ' + ctx.errText(e), 'bad'); return; }
      ctx.log(`capture: renamed ${name} -> ${n}`);
      name = n; ctx.save('sm.last', n);
      await refreshList(); keepWork();
      status('Renamed to ' + n, 'ok');
    }

    async function deleteSignal() {
      if (!name) return;
      const target = name;
      const ok = await ctx.ask({ title: 'Delete signal?', text: target, ok: 'Delete', danger: true });
      if (!ok) return;
      const idx = signals.findIndex((s) => s.name === target);
      try { await store.remove(target); } catch (e) { status('Could not delete: ' + ctx.errText(e), 'bad'); return; }
      ctx.log('capture: deleted ' + target);
      const rest = signals.filter((s) => s.name !== target);
      const next = rest.length ? (idx >= 0 && idx < rest.length ? rest[idx] : rest[0]).name : null;
      if (next) { dirty = false; await loadSignal(next, { quiet: true }); }
      else { name = null; dirty = false; ctx.save('sm.last', null); await refreshList(); keepWork(); }
      status('Deleted ' + target, 'ok');
    }

    async function importSignal() {
      const f = await ctx.pickFile('.raw,.bin,application/octet-stream');
      if (!f) return;
      let bytes;
      try { bytes = new Uint8Array(await f.arrayBuffer()); } catch (e) { status('Could not read the file: ' + ctx.errText(e), 'bad'); return; }
      if (!bytes.length) { status('That file is empty.', 'bad'); return; }
      const n = normName(f.name || newSignalName());
      try { await store.put(n, bytes, TICK); } catch (e) { status('Could not import: ' + ctx.errText(e), 'bad'); return; }
      setBuffer(bytes, n, false); ctx.save('sm.last', n);
      await refreshList();
      status('Imported ' + n, 'ok'); ctx.log(`capture: imported ${n} (${bytes.length} bytes)`);
    }

    function exportSignal() {
      if (!buf.len) return;
      const n = name || newSignalName();
      ctx.download(n, new Blob([buf.copy()], { type: 'application/octet-stream' }));
      status(`Exported ${n} (${kb(buf.len)}).`, 'ok');
    }

    // ---------------------------------------------------------------- timings
    function getTimings() {
      if (!buf.len) return;
      const pulses = Timings.fromBytes(buf.view(), TICK);
      if (!pulses.length) return;
      timingsFull = Timings.format(pulses);
      const highs = pulses.filter((p) => p > 0).length;
      el.tsum.textContent = `${pulses.length.toLocaleString()} pulses (${highs.toLocaleString()} high), ${fmtUs(buf.len * 8 * TICK)}. µs: + high, − low.`;
      el.tsum.title = timingsFull.length > TIMINGS_SHOWN ? 'The start is shown; Copy and Download take all of it.' : '';
      el.ttext.textContent = timingsFull.length > TIMINGS_SHOWN ? timingsFull.slice(0, timingsFull.lastIndexOf(' ', TIMINGS_SHOWN)) + ' …' : timingsFull;
      ctx.status(el.tstatus, '', '');
      el.tdlg.showModal();
      el.ttext.scrollTop = 0;
    }
    async function copyTimings() {
      try { await navigator.clipboard.writeText(timingsFull); ctx.status(el.tstatus, 'Copied.', 'ok'); return; } catch { /* fall back */ }
      try {
        const ta = document.createElement('textarea'); ta.value = timingsFull; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        el.tdlg.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove();
        ctx.status(el.tstatus, ok ? 'Copied.' : 'This browser would not copy: use Download.', ok ? 'ok' : 'bad');
      } catch { ctx.status(el.tstatus, 'This browser would not copy: use Download.', 'bad'); }
    }

    // ---------------------------------------------------------------- wiring
    el.record.onclick = startRecording;
    el.stop.onclick = () => stopRecording('user');
    el.send.onclick = retransmit;
    el.timings.onclick = getTimings;
    el.save.onclick = saveSignal;
    el.new.onclick = async () => {
      if (dirty && buf.len) { const ok = await ctx.ask({ title: 'Discard the capture?', text: 'The current capture is not saved.', ok: 'Discard', danger: true }); if (!ok) return; }
      setBuffer(new Uint8Array(0), null, false); ctx.save('sm.last', null); refreshList(); status('');
    };
    el.rename.onclick = renameSignal;
    el.delete.onclick = deleteSignal;
    el.import.onclick = importSignal;
    el.export.onclick = exportSignal;
    el.clear.onclick = clearBuffer;
    el.list.onclick = (e) => { const b = e.target.closest('button[data-name]'); if (b && !rec) loadSignal(b.dataset.name); };
    el.pins.onclick = (e) => { const b = e.target.closest('button[data-pin]'); if (!b || rec || send) return; pin = Number(b.dataset.pin); ctx.save('sm.pin', pin); ui(); };
    el.zin.onclick = () => scope.zoom(0.5, 0.5);
    el.zout.onclick = () => scope.zoom(2, 0.5);
    el.zfit.onclick = () => scope.reset();
    el.tclose.onclick = () => el.tdlg.close();
    el.tcopy.onclick = copyTimings;
    el.tdl.onclick = () => ctx.download((name || 'signal').replace(/\.raw$/i, '') + '-timings.txt', timingsFull + '\n');
    el.tdlg.addEventListener('click', (e) => { if (e.target === el.tdlg) el.tdlg.close(); });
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

    // Restore: the working buffer from before a reload, else the last selected signal.
    scope.placeholder = PLACE;
    (async () => {
      await refreshList();
      let work = null;
      try { work = await store.loadWork(); } catch { /* none */ }
      if (work && work.bytes && (work.bytes.length || work.dirty)) {
        buf.set(work.bytes); name = work.name && signals.some((s) => s.name === work.name) ? work.name : null; dirty = !!work.dirty;
        scope.reset(); await refreshList();
      } else {
        const last = ctx.saved('sm.last', null);
        if (last && signals.some((s) => s.name === last)) await loadSignal(last, { quiet: true });
      }
      ui();
    })();
    ui();

    return {
      // arg (optional, from the Pins tab): { pin } picks that header pin
      show(arg) {
        scope.setVisible(true); ctx.needBoard(section);
        if (arg && arg.pin != null && !rec && !send && GPIO.some((p) => p.code === arg.pin)) { pin = arg.pin; ctx.save('sm.pin', pin); }
        ui();
      },
      hide() { scope.setVisible(false); if (el.tdlg.open) el.tdlg.close(); },
      conn() { ctx.needBoard(section); ui(); },
    };
  },
};
