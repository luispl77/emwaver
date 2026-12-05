// Settings: the theme, the recording limit of Capture, and erasing what this app keeps in the browser.
// Values live in ctx.settings (app.js) and reach the tabs by the 'settings' event.
import { SignalStore } from './sampler-store.js';

const THEME = [['system', 'Match system'], ['time', 'By time of day (light 07–19)'], ['light', 'Light'], ['dark', 'Dark']];
const BUFFER = [[1048576, '1 MB (~80 seconds)'], [786432, '768 KB (~60 seconds)'], [524288, '512 KB (~40 seconds)'],
  [393216, '384 KB (~30 seconds)'], [262144, '256 KB (~20 seconds)'], [131072, '128 KB (~10 seconds)'], [0, 'No limit']];

export default {
  id: 'settings', title: 'Settings',
  mount(section, ctx) {
    const s = ctx.settings;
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
        <h2>Capture</h2>
        <div class="set">
          <div title="A recording stops at this size (5 µs per sample: 25 KB a second)."><b>Recording limit</b></div>
          <select id="st-buffer" aria-label="Recording limit">${BUFFER.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
        </div>
      </div>
      <div class="block">
        <h2>Data</h2>
        <div class="set"><div title="Signals and settings stay in this browser and are never sent anywhere."><b>Stored on this device</b><p id="st-size">—</p></div>
          <button type="button" class="small danger" id="st-wipe">Erase app data</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    async function size() {
      let n = 0;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(`emw.${app}.`)) n += (localStorage.getItem(k) || '').length; } } catch {}
      try { for (const r of await store.list()) n += r.size || 0; } catch {}
      $('st-size').textContent = n ? `About ${n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB'} of signals and settings.` : 'Nothing yet.';
    }
    const app = location.pathname.split('/')[2] || 'app', store = new SignalStore(ctx);
    function render() {
      $('st-theme').value = THEME.some(([v]) => v === s.theme) ? s.theme : 'system';
      $('st-buffer').value = String(BUFFER.some(([v]) => v === Number(s.bufferLimit)) ? s.bufferLimit : 393216);
      size();
    }
    $('st-theme').onchange = () => ctx.setSetting('theme', $('st-theme').value);
    $('st-buffer').onchange = () => ctx.setSetting('bufferLimit', Number($('st-buffer').value));
    $('st-wipe').onclick = async () => {
      const ok = await ctx.ask({ title: 'Erase app data?', text: 'Deletes every saved signal and setting of this app in this browser. Export what you want to keep first.', ok: 'Erase', danger: true });
      if (!ok) return;
      try { for (const k of Object.keys(localStorage)) if (k.startsWith(`emw.${app}.`)) localStorage.removeItem(k); } catch {}
      const dbs = new Set([`emw.${app}`, `emw.${app}.sampler`]);
      try { for (const d of (await indexedDB.databases?.()) || []) if (d.name === `emw.${app}` || d.name?.startsWith(`emw.${app}.`)) dbs.add(d.name); } catch {}
      for (const n of dbs) { try { indexedDB.deleteDatabase(n); } catch {} }
      ctx.log('app data erased'); location.reload();
    };
    ctx.on('settings', render);
    render();
    return { show: render };
  },
};
