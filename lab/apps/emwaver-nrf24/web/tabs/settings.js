// Settings: the theme, passes per sweep, the board's firmware and its update (update.js, the EMWaver app's DFU flow),
// and erasing what this app keeps in the browser (last scan, link, received packets, registers, settings:
// localStorage only).
import { mountUpdate } from '../update.js';
import { FW_NRF24 } from '../nrf24.js';

const THEME = [['system', 'Match system'], ['time', 'By time of day (light 07–19)'], ['light', 'Light'], ['dark', 'Dark']];
const PASSES = [[1, '1 (fastest, about 40 ms)'], [2, '2'], [4, '4 (about 130 ms)'], [8, '8'], [16, '16 (steadiest, about 0.5 s)']];

export default {
  id: 'settings', title: 'Settings',
  mount(section, ctx) {
    const s = ctx.settings, { emw } = ctx, up = ctx.updater;
    section.innerHTML = `
      <header class="vh"><h1>Settings</h1></header>
      <div class="block">
        <h2>Appearance</h2>
        <div class="set">
          <div><b>Theme</b></div>
          <select id="st-theme" aria-label="Theme">${THEME.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Scan</h2>
        <div class="set">
          <div title="Each pass listens once on all 126 channels (about 30 ms on the board). The chart shows the share of passes that heard a carrier."><b>Passes per sweep</b><p>More passes: a steadier picture, fewer sweeps a second.</p></div>
          <select id="st-passes" aria-label="Passes per sweep">${PASSES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Firmware <span class="chip" id="st-fwchip" hidden></span></h2>
        <dl class="kv">
          <dt>On the board</dt><dd id="st-fw">—</dd>
          <dt>Bundled</dt><dd id="st-bundled">—</dd>
          <dt title="The nRF24 op (0xA0) came in ${FW_NRF24}">nRF24 needs</dt><dd>${FW_NRF24} or newer</dd>
        </dl>
        <div id="st-upd"></div>
      </div>
      <div class="block">
        <h2>Data</h2>
        <div class="set"><div title="The last scan, the link settings, received packets, registers and the settings stay in this browser and are never sent anywhere."><b>Stored on this device</b><p id="st-size">—</p></div>
          <button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    const app = location.pathname.split('/')[2] || 'app';
    mountUpdate($('st-upd'), ctx, up);

    function size() {
      let n = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(`emw.${app}.`)) n += (localStorage.getItem(k) || '').length; } } catch {}
      $('st-size').textContent = n ? `About ${Math.max(1, Math.round(n / 1000))} KB: last scan, link, packets, registers, settings.` : 'Nothing yet.';
    }
    function fw() {
      const info = emw.ready ? emw.info : null, b = up.state.bundled, c = up.cmp(info);
      $('st-fw').textContent = info ? info.versionText : '—';
      $('st-bundled').textContent = b ? b.version : '—';
      const chip = $('st-fwchip');
      chip.hidden = !(info && b);
      chip.textContent = c < 0 ? 'Update available' : c === 0 ? 'Up to date' : 'Newer';
      chip.className = 'chip ' + (c < 0 ? 'warn' : 'ok');
    }
    function render() {
      $('st-theme').value = THEME.some(([v]) => v === s.theme) ? s.theme : 'system';
      $('st-passes').value = String(PASSES.some(([v]) => v === Number(s.passes)) ? s.passes : 4);
      size(); fw();
    }
    $('st-theme').onchange = () => ctx.setSetting('theme', $('st-theme').value);
    $('st-passes').onchange = () => ctx.setSetting('passes', Number($('st-passes').value));
    $('st-wipe').onclick = async () => {
      const ok = await ctx.ask({ title: 'Erase app data?', text: 'Deletes the last scan, the link settings, received packets, registers and the settings of this app in this browser.', ok: 'Erase', danger: true });
      if (!ok) return;
      try { for (const k of Object.keys(localStorage)) if (k.startsWith(`emw.${app}.`)) localStorage.removeItem(k); } catch {}
      ctx.log('app data erased'); location.reload();
    };
    ctx.on('settings', render);
    ctx.on('update', fw);
    render();
    return { show: render, conn: () => { ctx.needBoard(section); fw(); } };
  },
};
