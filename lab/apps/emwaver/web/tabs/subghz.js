// Sub-GHz: the Android app's radio screen (ui/ism/IsmFragment.java + fragment_ism.xml) — the CC1101 card (frequency,
// data rate, bandwidth, deviation, modulation, TX power; Init RX / Init TX; read all registers), GDO0 manual keying, and
// the register table (47 config, 14 status, PATABLE; tap a value to write it) — plus the spectrum scan and the watch of
// one frequency from the Sub-GHz scanner web app.
import { PRESET, POWER_DBM, MOD, STROBE } from '../emw.js';

const CONFIG = ['IOCFG2', 'IOCFG1', 'IOCFG0', 'FIFOTHR', 'SYNC1', 'SYNC0', 'PKTLEN', 'PKTCTRL1', 'PKTCTRL0', 'ADDR', 'CHANNR', 'FSCTRL1',
  'FSCTRL0', 'FREQ2', 'FREQ1', 'FREQ0', 'MDMCFG4', 'MDMCFG3', 'MDMCFG2', 'MDMCFG1', 'MDMCFG0', 'DEVIATN', 'MCSM2', 'MCSM1', 'MCSM0',
  'FOCCFG', 'BSCFG', 'AGCCTRL2', 'AGCCTRL1', 'AGCCTRL0', 'WOREVT1', 'WOREVT0', 'WORCTRL', 'FREND1', 'FREND0', 'FSCAL3', 'FSCAL2',
  'FSCAL1', 'FSCAL0', 'RCCTRL1', 'RCCTRL0', 'FSTEST', 'PTEST', 'AGCTEST', 'TEST2', 'TEST1', 'TEST0'];   // 0x00..0x2E
const STATUS = ['PARTNUM', 'VERSION', 'FREQEST', 'LQI', 'RSSI', 'MARCSTATE', 'WORTIME1', 'WORTIME0', 'PKTSTATUS', 'VCO_VC_DAC',
  'TXBYTES', 'RXBYTES', 'RCCTRL1_STATUS', 'RCCTRL0_STATUS'];   // 0x30..0x3D
const MODS = [['2-FSK', MOD['2-FSK']], ['GFSK', MOD.GFSK], ['ASK/OOK', MOD['ASK/OOK']], ['4-FSK', MOD['4-FSK']], ['MSK', MOD.MSK]];
const MOD_NAME = Object.fromEntries(MODS.map(([n, v]) => [v, n]));
const MARC = { 0: 'SLEEP', 1: 'IDLE', 2: 'XOFF', 8: 'STARTCAL', 12: 'ENDCAL', 13: 'RX', 14: 'RX_END', 15: 'RX_RST', 17: 'RX overflow',
  18: 'FSTXON', 19: 'TX', 20: 'TX_END', 21: 'RXTX_SWITCH', 22: 'TX underflow' };
const BANDS = [[300, 348], [387, 464], [779, 928]];
const bandOf = (mhz) => BANDS.findIndex(([a, b]) => mhz >= a && mhz <= b);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hx = (v) => (v & 255).toString(16).toUpperCase().padStart(2, '0');
function fit(c) {
  const k = devicePixelRatio || 1, w = Math.round(c.clientWidth * k), h = Math.round(c.clientHeight * k);
  if (!w || !h) return 0;
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return k;
}

export default {
  id: 'subghz', title: 'Sub-GHz', icon: '◉',
  mount(section, ctx) {
    const { emw, esc } = ctx;
    const sp = { from: '433.0', to: '434.8', step: '100', watch: '433.920', ...ctx.saved('sg.spectrum', {}) };
    section.innerHTML = `
      <header class="vh"><h1>Sub-GHz</h1></header>

      <div class="block">
        <h2>Radio <span class="state" id="sg-marc"></span></h2>
        <div class="sg-tiles">
          <button type="button" class="sg-tile" id="sg-f"><b>—</b><span>MHz · carrier</span></button>
          <button type="button" class="sg-tile" id="sg-dr"><b>—</b><span>kBaud</span></button>
          <button type="button" class="sg-tile" id="sg-bw"><b>—</b><span>Bandwidth · kHz</span></button>
          <button type="button" class="sg-tile" id="sg-dev"><b>—</b><span>Deviation · kHz</span></button>
        </div>
        <div class="grid2">
          <label class="f">Modulation<select id="sg-mod">${MODS.map(([n, v]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
          <label class="f" title="TX power updates the PA table: PATABLE[0], and PATABLE[1] for ASK/OOK.">TX power<select id="sg-pow">${POWER_DBM.map((d, i) => `<option value="${i}">${d > 0 ? '+' : ''}${d} dBm</option>`).join('')}</select></label>
        </div>
        <h3 class="sg-sub">Preset · 433.92 ASK/OOK</h3>
        <div class="row">
          <button type="button" id="sg-rx">Init RX</button>
          <button type="button" id="sg-tx">Init TX</button>
          <button type="button" id="sg-load">Read all registers</button>
        </div>
        <div class="status" id="sg-status"></div>
      </div>

      <div class="block">
        <h2>Manual keying <span class="sg-pin">GDO0 · PA2</span></h2>
        <div class="row"><button type="button" id="sg-low" title="Carrier off">Low</button><button type="button" id="sg-high" title="Transmits the carrier. Available after Init TX.">High</button><span class="state" id="sg-gdo"></span></div>
        <p class="note">High transmits the carrier (after Init TX). Transmit only where you are allowed to.</p>
      </div>

      <div class="block">
        <h2>Spectrum</h2>
        <div class="grid2 three">
          <label class="f">From<span class="unit"><input id="sg-from" inputmode="decimal" value="${esc(sp.from)}"><em>MHz</em></span></label>
          <label class="f">To<span class="unit"><input id="sg-to" inputmode="decimal" value="${esc(sp.to)}"><em>MHz</em></span></label>
          <label class="f">Step<select id="sg-step">${[25, 50, 100, 200, 500].map((s) => `<option value="${s}">${s} kHz</option>`).join('')}</select></label>
        </div>
        <div class="row"><button type="button" class="primary" id="sg-scan" title="Signal strength across the band, listening only. A remote, sensor or beacon shows as a peak while it sends.">Scan</button><label class="inline"><input type="checkbox" id="sg-loop"> Repeat</label></div>
        <canvas id="sg-plot" class="sg-plot" aria-label="Signal strength by frequency"></canvas>
        <div class="note" id="sg-peak">No scan yet.</div>
        <h3 class="sg-sub">Watch one frequency</h3>
        <div class="row">
          <label class="f sg-inline">Frequency<span class="unit"><input id="sg-wf" inputmode="decimal" value="${esc(sp.watch)}"><em>MHz</em></span></label>
          <button type="button" id="sg-watch">Watch</button>
          <span class="sg-now" id="sg-now"></span>
        </div>
        <canvas id="sg-wplot" class="sg-plot" aria-label="Signal strength over time"></canvas>
        <div class="status" id="sg-sstatus"></div>
      </div>

      <div class="block">
        <h2>Registers</h2>
        <div class="row"><button type="button" class="small" id="sg-load2" title="Values are what the radio holds now. Tap a configuration value to write it (hex); status registers are read-only.">Read all registers</button><button type="button" class="small" id="sg-export" disabled>Export</button><span class="state" id="sg-rtime"></span></div>
        <h3 class="sg-sub" title="Tap a value to write it (hex)">Configuration · tap to write</h3><div class="sg-regs" id="sg-cfg"></div>
        <h3 class="sg-sub">Status · read-only</h3><div class="sg-regs" id="sg-stat"></div>
        <h3 class="sg-sub">PA table</h3><div class="sg-regs" id="sg-pa"></div>
        <div class="status" id="sg-rstatus"></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    $('sg-step').value = String(sp.step);
    const st = (id, m, c) => ctx.status($(id), m, c);
    let rf = null, regs = null, job = '';

    function cannot() {
      if (!emw.ready) return 'Plug in your EMWaver first.';
      const l = ctx.locked(); if (l && l.owner !== 'subghz') return `The board is busy (${l.label}). Stop that first.`;
      if (job) return 'Stop the scan or watch first.';
      return '';
    }

    // ---- the radio card
    function renderCard() {
      const t = (id, v) => { $(id).querySelector('b').textContent = v; };
      t('sg-f', rf ? (rf.frequencyHz / 1e6).toFixed(3) : '—');
      t('sg-dr', rf ? (rf.dataRateBps / 1000).toFixed(rf.dataRateBps < 10000 ? 3 : 1) : '—');
      t('sg-bw', rf ? String(rf.bandwidthKHz) : '—');
      t('sg-dev', rf ? (rf.deviationHz / 1000).toFixed(1) : '—');
      if (rf) { $('sg-mod').value = String(rf.modulation); const pi = POWER_DBM.indexOf(rf.powerDbm); if (pi >= 0) $('sg-pow').value = String(pi); }
      $('sg-marc').innerHTML = rf ? `· <b>${esc(MARC[rf.marcState & 0x1f] || '0x' + hx(rf.marcState))}</b>` : '';
    }
    async function loadCard() { try { rf = await emw.radioState(); } catch (e) { rf = null; st('sg-status', 'Could not read the radio: ' + ctx.errText(e), 'bad'); } renderCard(); }

    // A setting written over SPI leaves the CC1101 idle (measured: MARCSTATE RX 0x0D -> IDLE 0x01 after SET_FREQ):
    // put it back in RX or TX when it was there, so changing a tile does not silently stop receiving or sending.
    async function keepState(fn) {
      let was = 0; try { was = (await emw.ccRead(0x35)) & 0x1f; } catch {}
      await fn();
      if (was === 0x0d) await emw.ccStrobe(STROBE.SRX); else if (was === 0x13) await emw.ccStrobe(STROBE.STX);
    }
    async function edit(id, title, unit, cur, apply) {
      const why = cannot(); if (why) { st('sg-status', why, 'warn'); return; }
      const v = await ctx.ask({ title: 'Edit ' + title, text: unit, input: true, value: cur, ok: 'Set' });
      if (v == null) return;
      const n = Number(String(v).replace(',', '.'));
      if (!Number.isFinite(n) || n <= 0) { st('sg-status', `${title}: type a number.`, 'bad'); return; }
      try { await keepState(() => apply(n)); ctx.log(`sub-ghz: ${title} ${n}`); await loadCard(); st('sg-status', `${title} set.`, 'ok'); if (regs) loadRegs(); }
      catch (e) { st('sg-status', `${title}: ${ctx.errText(e)}`, 'bad'); }
    }
    $('sg-f').onclick = () => edit('sg-f', 'frequency', 'MHz. The CC1101 tunes 300–348, 387–464 and 779–928 MHz.', rf ? (rf.frequencyHz / 1e6).toFixed(3) : '433.920', async (mhz) => {
      if (bandOf(mhz) < 0) throw new Error('outside the CC1101 bands (300–348, 387–464, 779–928 MHz).');
      await emw.setFrequency(Math.round(mhz * 1e6));
      ctx.save('sg.mhz', mhz);
    });
    $('sg-dr').onclick = () => edit('sg-dr', 'data rate', 'kBaud, 0.6 to 500.', rf ? String(rf.dataRateBps / 1000) : '', async (k) => {
      if (k < 0.6 || k > 500) throw new Error('0.6 to 500 kBaud.');
      await emw.setDataRate(Math.round(k * 1000));
    });
    $('sg-bw').onclick = () => edit('sg-bw', 'bandwidth', 'Receive filter bandwidth in kHz, 58 to 812 (the nearest step is used).', rf ? String(rf.bandwidthKHz) : '', async (k) => {
      if (k < 50 || k > 850) throw new Error('58 to 812 kHz.');
      await emw.setBandwidth(Math.round(k * 1000));
    });
    $('sg-dev').onclick = () => edit('sg-dev', 'deviation', 'FSK deviation in kHz, 1.6 to 380.', rf ? (rf.deviationHz / 1000).toFixed(1) : '', async (k) => {
      if (k < 1.5 || k > 381) throw new Error('1.6 to 380 kHz.');
      await emw.setDeviation(Math.round(k * 1000));
    });
    async function modPower() {   // modulation first: it decides which PA table slot the power lands in
      const why = cannot(); if (why) { st('sg-status', why, 'warn'); renderCard(); return; }
      const m = Number($('sg-mod').value), p = Number($('sg-pow').value);
      try { await keepState(async () => { await emw.setModulation(m); await emw.setPowerIndex(p); }); ctx.log(`sub-ghz: ${MOD_NAME[m]} ${POWER_DBM[p]} dBm`); st('sg-status', `${MOD_NAME[m]}, ${POWER_DBM[p]} dBm.`, 'ok'); await loadCard(); if (regs) loadRegs(); }
      catch (e) { st('sg-status', 'Failed to update modulation/power: ' + ctx.errText(e), 'bad'); }
    }
    $('sg-mod').onchange = modPower; $('sg-pow').onchange = modPower;
    async function preset(tx) {
      const why = cannot(); if (why) { st('sg-status', why, 'warn'); return; }
      try {
        await emw.preset(tx ? PRESET.OOK_TX : PRESET.OOK_RX);
        const mhz = Number(ctx.saved('sg.mhz', 433.92)) || 433.92;   // the frequency you set stays across Init RX/TX
        if (Math.abs(mhz - 433.92) > 0.0005) { await emw.setFrequency(Math.round(mhz * 1e6)); await emw.ccStrobe(tx ? STROBE.STX : STROBE.SRX); }
        st('sg-status', `Init ${tx ? 'TX' : 'RX'}: ${mhz.toFixed(3)} MHz ASK/OOK.`, 'ok'); ctx.log(`sub-ghz: init ${tx ? 'TX' : 'RX'}`);
        $('sg-gdo').textContent = tx ? 'Keying allowed (low)' : '';
        await loadCard(); if (regs) loadRegs();
      } catch (e) { st('sg-status', `Init ${tx ? 'TX' : 'RX'} failed: ${ctx.errText(e)}`, 'bad'); }
    }
    $('sg-rx').onclick = () => preset(false);
    $('sg-tx').onclick = () => preset(true);

    // ---- GDO0
    async function gdo(high) {
      const why = cannot(); if (why) { st('sg-status', why, 'warn'); return; }
      try { await emw.gdo0Drive(high); $('sg-gdo').innerHTML = `GDO0 <b>${high ? 'high: carrier on' : 'low: off'}</b>`; ctx.log('sub-ghz: GDO0 ' + (high ? 'high' : 'low')); }
      catch (e) { $('sg-gdo').textContent = 'GDO0 refused: run Init TX first.'; }
    }
    $('sg-low').onclick = () => gdo(false);
    $('sg-high').onclick = () => gdo(true);

    // ---- registers
    function renderRegs() {
      const cell = (name, addr, v, editable) => `<button type="button" class="sg-reg${editable ? '' : ' ro'}" data-a="${addr}" data-n="${esc(name)}"${editable ? '' : ' tabindex="-1"'}>
        <span>${esc(name)}</span><small>0x${hx(addr)}</small><b>${v == null ? '--' : hx(v)}</b></button>`;
      $('sg-cfg').innerHTML = CONFIG.map((n, i) => cell(n, i, regs?.config[i], true)).join('');
      $('sg-stat').innerHTML = STATUS.map((n, i) => cell(n, 0x30 + i, regs?.status[i], false)).join('');
      $('sg-pa').innerHTML = Array.from({ length: 8 }, (_, i) => cell('PA_TABLE' + i, 0x3e, regs?.patable[i], i === 0)).join('');
      $('sg-export').disabled = !regs;
    }
    async function loadRegs() {
      const why = cannot(); if (why) { st('sg-rstatus', why, 'warn'); return; }
      st('sg-rstatus', 'Reading the registers…', 'warn');
      try {
        const s = await emw.readAll();
        regs = { config: Array.from(s.config), status: Array.from(s.status), patable: Array.from(s.patable), at: Date.now() };
      } catch (e) {   // the snapshot command failed: one register at a time, as the Android app reads them
        try {
          const config = [], status = [];
          for (let i = 0; i < CONFIG.length; i++) config.push(await emw.ccRead(i));
          for (let i = 0; i < STATUS.length; i++) status.push(await emw.ccRead(0x30 + i));
          regs = { config, status, patable: [await emw.ccRead(0x3e), null, null, null, null, null, null, null], at: Date.now() };
        } catch (e2) { st('sg-rstatus', 'Could not read the registers: ' + ctx.errText(e2), 'bad'); return; }
      }
      $('sg-rtime').textContent = 'Read ' + new Date(regs.at).toLocaleTimeString();
      st('sg-rstatus', '', ''); renderRegs();
    }
    $('sg-load').onclick = async () => { await loadCard(); await loadRegs(); };
    $('sg-load2').onclick = $('sg-load').onclick;
    section.querySelector('.sg-regs#sg-cfg').parentElement.addEventListener('click', async (e) => {
      const b = e.target.closest('.sg-reg'); if (!b || b.classList.contains('ro')) return;
      const why = cannot(); if (why) { st('sg-rstatus', why, 'warn'); return; }
      const addr = Number(b.dataset.a), name = b.dataset.n, cur = b.querySelector('b').textContent;
      const v = await ctx.ask({ title: 'Edit ' + name, text: `Register 0x${hx(addr)}. A hex byte, 00 to FF.`, input: true, value: cur === '--' ? '' : cur, ok: 'Write', maxlength: 2 });
      if (v == null) return;
      if (!/^[0-9a-f]{1,2}$/i.test(v.trim())) { st('sg-rstatus', `${name}: type a hex byte, 00 to FF.`, 'bad'); return; }
      const val = parseInt(v, 16);
      try {
        await emw.ccWrite(addr, val);
        const back = await emw.ccRead(addr);
        if (addr === 0x3e) regs.patable[0] = back; else regs.config[addr] = back;
        renderRegs(); await loadCard();
        st('sg-rstatus', back === val ? `${name} = ${hx(val)}.` : `${name}: wrote ${hx(val)}, the radio reads back ${hx(back)}.`, back === val ? 'ok' : 'warn');
        ctx.log(`sub-ghz: ${name} (0x${hx(addr)}) <- ${hx(val)}, reads ${hx(back)}`);
      } catch (e) { st('sg-rstatus', `${name}: ${ctx.errText(e)}`, 'bad'); }
    });
    $('sg-export').onclick = () => {
      if (!regs) return;
      const lines = ['# EMWaver CC1101 registers, ' + new Date(regs.at).toISOString(), '# name, address, value'];
      CONFIG.forEach((n, i) => lines.push(`${n},0x${hx(i)},0x${hx(regs.config[i])}`));
      STATUS.forEach((n, i) => lines.push(`${n},0x${hx(0x30 + i)},0x${hx(regs.status[i])}`));
      regs.patable.forEach((v, i) => lines.push(`PA_TABLE${i},0x3E,${v == null ? '' : '0x' + hx(v)}`));
      ctx.download('emwaver-cc1101-registers.csv', lines.join('\n') + '\n');
    };

    // ---- spectrum (tune + RSSI per step) and watch (RSSI in a loop), as the Sub-GHz scanner app
    let pts = [], wpts = [], stop = false;
    const PC = { font: 'ui-monospace,"SF Mono",Menlo,Consolas,monospace' };
    function palette() {   // the plots' colours from style.css; read again on every theme change
      const cs = getComputedStyle(document.documentElement), cv = (n) => cs.getPropertyValue(n).trim();
      Object.assign(PC, { label: cv('--dim'), grid: cv('--plot-major'), trace: cv('--acc'), watch: cv('--ok') });
    }
    palette();
    addEventListener('emw-theme', () => { palette(); plotScan(); plotWatch(); });
    function plotScan() {
      if (pts.length) { const pk = pts.reduce((a, b) => (b[1] > a[1] ? b : a)); $('sg-peak').textContent = `${pts.length} points. Strongest: ${pk[0].toFixed(3)} MHz at ${pk[1]} dBm.`; }
      const c = $('sg-plot'), k = fit(c); if (!k) return;
      const g = c.getContext('2d'), W = c.width, H = c.height;
      g.clearRect(0, 0, W, H);
      const L = 34 * k, lo = -120, hi = -20, y = (d) => H - 20 * k - (Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo) * (H - 30 * k);
      g.font = `${11 * k}px ${PC.font}`; g.fillStyle = PC.label; g.strokeStyle = PC.grid; g.lineWidth = 1;
      for (let d = lo; d <= hi; d += 20) { g.beginPath(); g.moveTo(L, y(d)); g.lineTo(W, y(d)); g.stroke(); g.fillText(d, 2 * k, y(d) + 4 * k); }
      if (!pts.length) return;
      const f0 = Number($('sg-from').value), f1 = Number($('sg-to').value), span = Math.max(f1 - f0, 0.001);
      const x = (f) => L + (f - f0) / span * (W - L - 6 * k);
      g.strokeStyle = PC.trace; g.lineWidth = 1.5 * k; g.beginPath();
      pts.forEach(([f, d], i) => { i ? g.lineTo(x(f), y(d)) : g.moveTo(x(f), y(d)); }); g.stroke();
      g.fillStyle = PC.label; g.fillText(f0.toFixed(3) + ' MHz', L, H - 4 * k); g.textAlign = 'right'; g.fillText(f1.toFixed(3), W - 4 * k, H - 4 * k); g.textAlign = 'left';
    }
    function plotWatch() {
      const c = $('sg-wplot'), k = fit(c); if (!k) return;
      const g = c.getContext('2d'), W = c.width, H = c.height;
      g.clearRect(0, 0, W, H);
      const L = 34 * k, lo = -120, hi = -20, y = (d) => H - 8 * k - (Math.max(lo, Math.min(hi, d)) - lo) / (hi - lo) * (H - 16 * k);
      g.font = `${11 * k}px ${PC.font}`; g.fillStyle = PC.label; g.strokeStyle = PC.grid; g.lineWidth = 1;
      for (let d = lo; d <= hi; d += 20) { g.beginPath(); g.moveTo(L, y(d)); g.lineTo(W, y(d)); g.stroke(); g.fillText(d, 2 * k, y(d) + 4 * k); }
      if (!wpts.length) return;
      g.strokeStyle = PC.watch; g.lineWidth = 1.5 * k; g.beginPath();
      wpts.forEach((d, i) => { const xx = L + i / 400 * (W - L - 6 * k); i ? g.lineTo(xx, y(d)) : g.moveTo(xx, y(d)); }); g.stroke();
    }
    const keepSp = () => { sp.from = $('sg-from').value; sp.to = $('sg-to').value; sp.step = $('sg-step').value; sp.watch = $('sg-wf').value; ctx.save('sg.spectrum', sp); };
    // A scan or watch retunes the radio; put back the frequency you set (seen on the board: 434.800 left after a scan).
    async function restoreFreq() {
      const mhz = Number(ctx.saved('sg.mhz', 433.92)) || 433.92;
      await emw.setFrequency(Math.round(mhz * 1e6));
    }
    async function scan() {
      if (job === 'scan') { stop = true; return; }
      const why = cannot(); if (why) { st('sg-sstatus', why, 'warn'); return; }
      const a = Number(String($('sg-from').value).replace(',', '.')), b = Number(String($('sg-to').value).replace(',', '.')), step = Number($('sg-step').value);
      if (!(bandOf(a) >= 0 && bandOf(a) === bandOf(b) && b > a)) { st('sg-sstatus', 'Scan from and to inside one band (300–348, 387–464 or 779–928 MHz), from below to.', 'bad'); return; }
      if (!ctx.lock('subghz', 'Scanning the spectrum')) { st('sg-sstatus', `The board is busy (${ctx.locked().label}).`, 'warn'); return; }
      keepSp(); job = 'scan'; stop = false; ui(); st('sg-sstatus', '', '');
      try {
        do {
          pts = []; plotScan();
          await emw.preset(PRESET.OOK_RX);
          const n = Math.floor(((b - a) * 1000) / step + 1e-6);
          for (let i = 0; i <= n && !stop && emw.ready; i++) {
            const f = a + (i * step) / 1000;
            await emw.setFrequency(Math.round(f * 1e6));
            await emw.ccStrobe(STROBE.SRX);
            await sleep(1);
            pts.push([+f.toFixed(4), +(await emw.rssi()).toFixed(1)]); plotScan();
          }
          if ($('sg-loop').checked && !stop) await sleep(150);
        } while ($('sg-loop').checked && !stop && emw.ready);
      } catch (e) { st('sg-sstatus', 'Scan stopped: ' + ctx.errText(e), 'bad'); }
      try { await emw.preset(PRESET.IDLE); await restoreFreq(); } catch {}
      job = ''; ctx.unlock('subghz'); ui(); loadCard();
    }
    async function watch() {
      if (job === 'watch') { stop = true; return; }
      const why = cannot(); if (why) { st('sg-sstatus', why, 'warn'); return; }
      const mhz = Number(String($('sg-wf').value).replace(',', '.'));
      if (bandOf(mhz) < 0) { $('sg-wf').classList.add('err'); st('sg-sstatus', 'The CC1101 tunes 300–348, 387–464 and 779–928 MHz.', 'bad'); return; }
      $('sg-wf').classList.remove('err');
      if (!ctx.lock('subghz', 'Watching ' + mhz + ' MHz')) { st('sg-sstatus', `The board is busy (${ctx.locked().label}).`, 'warn'); return; }
      keepSp(); job = 'watch'; stop = false; wpts = []; ui(); plotWatch(); st('sg-sstatus', '', '');
      try {
        await emw.preset(PRESET.OOK_RX);
        if (Math.abs(mhz - 433.92) > 0.0005) { await emw.setFrequency(Math.round(mhz * 1e6)); await emw.ccStrobe(STROBE.SRX); }
        while (!stop && emw.ready) {
          const d = await emw.rssi();
          wpts.push(d); if (wpts.length > 400) wpts.shift();
          $('sg-now').textContent = d.toFixed(1) + ' dBm'; plotWatch();
          await sleep(15);
        }
      } catch (e) { st('sg-sstatus', 'Watch stopped: ' + ctx.errText(e), 'bad'); }
      try { await emw.preset(PRESET.IDLE); await restoreFreq(); } catch {}
      job = ''; ctx.unlock('subghz'); ui(); loadCard();
    }
    $('sg-scan').onclick = scan;
    $('sg-watch').onclick = watch;

    function ui() {
      const off = !emw.ready;
      for (const id of ['sg-rx', 'sg-tx', 'sg-load', 'sg-load2', 'sg-low', 'sg-high', 'sg-mod', 'sg-pow', 'sg-f', 'sg-dr', 'sg-bw', 'sg-dev']) $(id).disabled = off || !!job;
      $('sg-scan').disabled = off || job === 'watch'; $('sg-scan').textContent = job === 'scan' ? 'Stop' : 'Scan'; $('sg-scan').classList.toggle('stop', job === 'scan');
      $('sg-watch').disabled = off || job === 'scan'; $('sg-watch').textContent = job === 'watch' ? 'Stop' : 'Watch'; $('sg-watch').classList.toggle('stop', job === 'watch');
    }
    renderCard(); renderRegs(); ui();
    addEventListener('resize', () => { plotScan(); plotWatch(); });
    let loadedOnce = false;
    return {
      conn(s) { if (s !== 'ready') { stop = true; rf = null; renderCard(); } ui(); if (s === 'ready' && !section.hidden && !ctx.locked()) { loadCard(); loadedOnce = true; } },
      show() { ui(); plotScan(); plotWatch(); if (emw.ready && !ctx.locked() && !job) { loadCard(); if (!loadedOnce || !regs) loadRegs(); loadedOnce = true; } },
    };
  },
};
