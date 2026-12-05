// Settings: the theme, how the reader is wired, auto-read pace, the board's firmware and its update (update.js, the
// EMWaver app's DFU flow), and erasing what this app keeps in the browser (key, last card, last dump, settings:
// localStorage only).
import { mountUpdate } from '../update.js';
import { WIRING, wiringOf } from '../rfid.js';

const THEME = [['system', 'Match system'], ['time', 'By time of day (light 07–19)'], ['light', 'Light'], ['dark', 'Dark']];
const POLL = [[250, 'Fast (4 a second)'], [400, 'Normal (2–3 a second)'], [1000, 'Slow (once a second)']];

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
        <h2>Reader</h2>
        <div class="set">
          <div title="Which pins the RC522 is on. A standard RC522 module plugs straight into the 1x8 header on the side of the EMWaver; a loose module on a breadboard is wired to CN1 by jumpers."><b>Reader wiring</b><p id="st-wpins">—</p></div>
          <select id="st-wiring" aria-label="Reader wiring">${Object.entries(WIRING).map(([v, w]) => `<option value="${v}">${w.title}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Card</h2>
        <div class="set">
          <div title="How often Auto-read asks for a card"><b>Auto-read pace</b></div>
          <select id="st-poll" aria-label="Auto-read pace">${POLL.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Firmware <span class="chip" id="st-fwchip" hidden></span></h2>
        <dl class="kv">
          <dt>On the board</dt><dd id="st-fw">—</dd>
          <dt>Bundled</dt><dd id="st-bundled">—</dd>
          <dt title="RFID INIT with the reader's pins came in 1.0.4; both wirings work on 1.0.4">RFID needs</dt><dd id="st-need">—</dd>
        </dl>
        <div id="st-upd"></div>
      </div>
      <div class="block">
        <h2>Data</h2>
        <div class="set"><div title="The key, the last card and dump, and the settings stay in this browser and are never sent anywhere."><b>Stored on this device</b><p id="st-size">—</p></div>
          <button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    const app = location.pathname.split('/')[2] || 'app';
    mountUpdate($('st-upd'), ctx, up);

    function size() {
      let n = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(`emw.${app}.`)) n += (localStorage.getItem(k) || '').length; } } catch {}
      $('st-size').textContent = n ? `About ${Math.max(1, Math.round(n / 1000))} KB: key, last card and dump, settings.` : 'Nothing yet.';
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
      $('st-poll').value = String(POLL.some(([v]) => v === Number(s.pollMs)) ? s.pollMs : 400);
      const w = wiringOf(s.wiring);
      $('st-wiring').value = WIRING[s.wiring] ? s.wiring : 'side';
      $('st-wpins').textContent = w.pins;
      $('st-need').textContent = `${w.fw} or newer`;
      size(); fw();
    }
    $('st-theme').onchange = () => ctx.setSetting('theme', $('st-theme').value);
    $('st-poll').onchange = () => ctx.setSetting('pollMs', Number($('st-poll').value));
    $('st-wiring').onchange = () => ctx.setSetting('wiring', $('st-wiring').value);
    $('st-wipe').onclick = async () => {
      const ok = await ctx.ask({ title: 'Erase app data?', text: 'Deletes the key, the last card and dump, and the settings of this app in this browser. Export a dump you want to keep first.', ok: 'Erase', danger: true });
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
