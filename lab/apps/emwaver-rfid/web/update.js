// Firmware update over WebUSB DFU: the EMWaver app's Home tab flow (lab/apps/emwaver/web/tabs/home.js, "firmware
// update"), moved into a module so the shell's firmware line and Settings share one job. Writes fw/emwaver/emwaver.bin
// after checking it against fw/emwaver/manifest.json (size, SHA-256) and dfu.js checkImage(). Same steps and wording:
// a board waiting in update mode is written first; else the connected board restarts into update mode (ENTER_DFU),
// Chrome asks for STM32 BOOTLOADER the first time, the image is written and read back.
// State goes out as ctx.emit('update', state); mountUpdate(el, ctx, up) draws the button, progress and status.
import { flash as dfuFlash, requestDfuDevice, grantedDfuDevices, checkImage } from './dfu.js';
import { versionCmp } from './emw.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeUpdater(ctx) {
  const { emw } = ctx;
  const st = { bundled: null, busy: false, needPick: false, progress: -1, msg: '', cls: '' };
  const changed = () => ctx.emit('update', { ...st });
  const say = (msg, cls = '') => { st.msg = msg; st.cls = cls; changed(); };
  const canUpdate = 'usb' in navigator && !ctx.native;
  let pending = null;

  fetch('fw/emwaver/manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((m) => { st.bundled = m; changed(); }).catch(() => {});

  async function loadImage() {
    const m = st.bundled || await (await fetch('fw/emwaver/manifest.json', { cache: 'no-store' })).json();
    const r = await fetch('fw/emwaver/' + m.file, { cache: 'no-store' });
    if (!r.ok) throw new Error(`fw/emwaver/${m.file}: HTTP ${r.status}`);
    const fw = new Uint8Array(await r.arrayBuffer());
    if (fw.length !== m.size) throw new Error(`The firmware file is ${fw.length} bytes, the manifest says ${m.size}.`);
    if (crypto.subtle && m.sha256) {
      const hx = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', fw)), (b) => b.toString(16).padStart(2, '0')).join('');
      if (hx !== m.sha256) throw new Error('The firmware file does not match its checksum.');
    }
    const bad = checkImage(fw); if (bad) throw new Error(bad);
    return { fw, m };
  }

  async function writeTo(device) {
    st.busy = true; st.progress = 0; changed();
    try {
      const res = await dfuFlash(device, pending.fw, ({ phase, done, total }) => {
        st.progress = phase === 'erase' ? 0.15 * done / total : phase === 'write' ? 0.15 + 0.6 * done / total : 0.75 + 0.25 * done / total;
        say(phase === 'erase' ? 'Erasing…' : phase === 'write' ? 'Writing…' : 'Checking…', 'warn');
      }, (l) => ctx.log('dfu: ' + l));
      st.progress = 1;
      say(`Done: firmware ${pending.m.version} written${res.verified ? ' and checked' : ''}. The board restarts and reconnects by itself.`, 'ok');
      ctx.log('update done');
    } catch (e) {
      say('Update failed: ' + ctx.errText(e) + ' Leave it plugged in and press Update firmware again.', 'bad');
      ctx.log('update failed: ' + ctx.errText(e));
    }
    st.busy = false; st.needPick = false; ctx.unlock('update'); changed();
    setTimeout(() => { if (!st.busy) { st.progress = -1; changed(); } }, 4000);
  }

  async function pickAndWrite() {
    let dev = (await grantedDfuDevices())[0];
    if (!dev) {
      try { dev = await requestDfuDevice(); } catch (e) {
        say(e.name === 'NotFoundError' ? 'No bootloader picked. Press Select STM32 BOOTLOADER when it shows in the list.'
          : 'The board is in update mode. Tap Select STM32 BOOTLOADER.', 'warn');
        st.needPick = true; changed(); return;
      }
    }
    await writeTo(dev);
  }

  async function run() {
    if (st.busy) return;
    if (ctx.locked() && ctx.locked().owner !== 'update') { say(`The board is busy (${ctx.locked().label}). Stop that first.`, 'warn'); return; }
    try { pending = await loadImage(); } catch (e) { say(ctx.errText(e), 'bad'); return; }
    const was = emw.info?.versionText;
    let waiting = null; try { waiting = (await grantedDfuDevices())[0] || null; } catch {}
    const restart = emw.ready && !waiting;
    const ok = await ctx.ask({ title: 'Update firmware?', ok: 'Update',
      text: waiting ? `A board is waiting in update mode. This writes firmware ${pending.m.version} to it${emw.ready ? '; the board connected now is left as it is' : ''}. Keep it plugged in until it says done.`
        : restart ? `The board restarts into update mode; this replaces its firmware${was ? ` (${was})` : ''} with ${pending.m.version}. Keep it plugged in until it says done.`
        : `No board is connected. If yours is in update mode, Chrome asks you to pick STM32 BOOTLOADER and firmware ${pending.m.version} is written to it. Keep it plugged in until it says done.` });
    if (!ok) return;
    ctx.lock('update', 'Updating firmware');
    if (waiting) { say('Writing to the board in update mode…', 'warn'); await writeTo(waiting); return; }
    if (restart) {
      say('Restarting the board into update mode…', 'warn'); ctx.log('enter update mode');
      try { await emw.enterDfu(); } catch (e) { ctx.log('enter update mode: ' + ctx.errText(e) + ' (it may have restarted anyway)'); }
      await sleep(1200);
    } else say('No board on MIDI: looking for one already in update mode…', 'warn');
    await pickAndWrite();
    if (st.needPick) return;   // waiting for the tap; the lock stays
    ctx.unlock('update');
  }

  // < 0: the board is older than the bundled image.
  const cmp = (info) => (info && st.bundled ? versionCmp(info.version, st.bundled.version.split('.').map(Number)) : 0);
  return { state: st, canUpdate, run, pick: pickAndWrite, cmp };
}

// The update controls: Update firmware, Select STM32 BOOTLOADER (when Chrome needs the tap), progress, status.
export function mountUpdate(el, ctx, up, { primary = false } = {}) {
  el.innerHTML = `<div class="row upd-row">
      <button type="button" class="${primary ? 'primary' : ''}" data-u="run" title="Writes the firmware bundled with this app. The board restarts into update mode, Chrome asks you to pick STM32 BOOTLOADER the first time, and the new firmware is written. Keep it plugged in until it says done. Also recovers a board stuck in update mode.">Update firmware</button>
      <button type="button" class="primary" data-u="pick" hidden>Select STM32 BOOTLOADER</button>
    </div>
    <progress max="1" value="0" hidden></progress>
    <p class="status"></p>`;
  const run = el.querySelector('[data-u="run"]'), pick = el.querySelector('[data-u="pick"]'), prog = el.querySelector('progress'), stat = el.querySelector('.status');
  run.onclick = () => up.run();
  pick.onclick = () => up.pick();
  const render = () => {
    const s = up.state;
    run.disabled = s.busy || !up.canUpdate;
    run.closest('.row').title = up.canUpdate ? '' : 'Firmware updates need Chrome or Edge with WebUSB (not the iPhone app).';
    pick.hidden = !s.needPick;
    prog.hidden = s.progress < 0; prog.value = Math.max(0, s.progress);
    ctx.status(stat, s.msg, s.cls);
  };
  ctx.on('update', render);
  render();
}
