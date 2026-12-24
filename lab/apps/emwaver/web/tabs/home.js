// Home: the Android app's EMWaver screen (ui/emwaver/EMWaverFragment.java + fragment_emwaver.xml) and its first-run
// welcome (WelcomeActivity): the device card (state, board, name, firmware and its status), firmware update over
// WebUSB DFU, and the terminal (EmwTerminal.java: the same closed command set, nothing forwarded raw), plus the log.
import { Emw, BOARDS, versionCmp, MOD, POWER_DBM, PRESET, PIN } from '../emw.js';
import { flash as dfuFlash, requestDfuDevice, grantedDfuDevices, checkImage } from '../dfu.js';
import { restore } from '../log.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const h2 = (v) => '0x' + (v & 255).toString(16).toUpperCase().padStart(2, '0');
const pinName = (p) => (p < 0 ? 'none' : p < 16 ? 'PA' + p : 'PB' + (p - 16));
const MOD_NAME = Object.fromEntries(Object.entries(MOD).map(([k, v]) => [v, k]));

const HELP = `version                     firmware version
board                       board type
name [<new name>]           read or set the device name
uid                         MCU unique id
reset                       restart the device
dfu                         enter update mode (the board then needs Update firmware)

cc1101 init                 probe the radio
cc1101 read <addr>          read a register (hex or decimal)
cc1101 write <addr> <val>   write a register
cc1101 strobe <cmd>         issue a command strobe
cc1101 rf                   decoded radio state
cc1101 freq <hz|mhz>        set the carrier
cc1101 mod <2fsk|gfsk|ask|4fsk|msk>
cc1101 drate <bps>          set the data rate
cc1101 bw <hz>              set RX bandwidth
cc1101 dev <hz>             set deviation
cc1101 power <dbm>          -30 -20 -15 -10 0 5 7 10
cc1101 async <on|off>       route demodulated OOK to GDO0
cc1101 gdo0 <high|low>      key GDO0 by hand (after preset ook_tx)

preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>
sample start [pin] [tickUs] / sample stop
clear                       clear this terminal
help`;

class Usage extends Error {}
function need(parts, n, usage) { if (parts.length < n) throw new Usage('usage: ' + usage); }
function num(t) {
  let s = String(t).trim().toLowerCase(), neg = false;
  if (s.startsWith('-')) { neg = true; s = s.slice(1); }
  const v = s.startsWith('0x') ? parseInt(s.slice(2), 16) : /^\d+$/.test(s) ? parseInt(s, 10) : NaN;
  if (!Number.isFinite(v)) throw new Usage('not a number: ' + t);
  return neg ? -v : v;
}
function freqHz(t) {   // "433920000", "433.92", "433.92mhz" are the same carrier
  let s = String(t).trim().toLowerCase().replace('hz', '');
  const mhz = s.endsWith('m'); if (mhz) s = s.slice(0, -1);
  const v = Number(s);
  if (!Number.isFinite(v)) throw new Usage('not a frequency: ' + t);
  return Math.round(mhz || v < 1000 ? v * 1e6 : v);
}
function modOf(t) {
  const m = { '2fsk': 0, fsk: 0, gfsk: 1, ask: 3, ook: 3, 'ask/ook': 3, '4fsk': 4, msk: 7 }[String(t).toLowerCase()];
  if (m === undefined) throw new Usage('unknown modulation: ' + t);
  return m;
}
function onOff(t) { const s = String(t).toLowerCase(); if (s === 'on' || s === '1' || s === 'true') return true; if (s === 'off' || s === '0' || s === 'false') return false; throw new Usage('expected on or off: ' + t); }
function highLow(t) { const s = String(t).toLowerCase(); if (s === 'high' || s === '1') return true; if (s === 'low' || s === '0') return false; throw new Usage('expected high or low: ' + t); }
function powerIndex(dbm) { const i = POWER_DBM.indexOf(dbm); if (i < 0) throw new Usage('power must be one of ' + POWER_DBM.join(' ')); return i; }

export default {
  id: 'home', title: 'Home', icon: '⌂',
  mount(section, ctx) {
    const { emw, esc } = ctx;
    const native = !!window.emwNative;
    section.innerHTML = `
      <header class="vh"><h1>Home</h1></header>
      <div class="welcome" id="hm-welcome" hidden>
        <h2>Welcome to EMWaver</h2>
        <p class="note">A pocket USB-C board for 433 MHz radio and infrared, receive and transmit. No pairing, drivers or accounts.</p>
        <ol><li>Plug the EMWaver in.</li><li>${native ? 'It connects automatically over USB-C MIDI.' : 'Your browser asks once for MIDI access: allow it.'}</li><li>Pick a tab: Remotes for infrared, Sampler and Sub-GHz for 433 MHz, Packet for radio packets.</li></ol>
        <div class="row"><button type="button" class="primary" id="hm-start">Get started</button><a class="note" href="/learn" target="_top">Documentation and setup</a></div>
      </div>

      <div class="block">
        <h2>Device <span class="chip" id="hm-chip">No board</span> <select id="hm-which" class="small" hidden aria-label="Board"></select></h2>
        <dl class="kv">
          <dt>Board</dt><dd id="hm-board">—</dd>
          <dt>Name</dt><dd><span id="hm-name">—</span> <button type="button" class="small" id="hm-rename" hidden>Rename</button></dd>
          <dt>Firmware</dt><dd><span id="hm-fw">—</span> <span class="chip" id="hm-fwchip" hidden></span></dd>
          <dt>Bundled</dt><dd id="hm-bundled">—</dd>
          <dt>Unique id</dt><dd id="hm-uid">—</dd>
          <dt>Radio</dt><dd id="hm-radio">—</dd>
          <dt>IR send</dt><dd id="hm-tx">—</dd>
          <dt>IR receive</dt><dd id="hm-rx">—</dd>
        </dl>
        <div class="hint" id="hm-hint" hidden></div>
        <div class="row">
          <button type="button" id="hm-connect" title="Plug the EMWaver into this phone or computer; it is found by itself (your browser asks once for MIDI access; none in the EMWaver iPhone or Android apps).">Connect EMWaver</button>
          <button type="button" id="hm-probe" disabled>Probe radio</button>
          <button type="button" id="hm-reset" disabled>Restart board</button>
        </div>
        <div class="status" id="hm-status"></div>
      </div>

      <div class="block" id="hm-upd">
        <h2>Firmware update</h2>
        <div class="row">
          <button type="button" id="hm-update" title="Writes the firmware bundled with this app. The board restarts into update mode, you allow STM32 BOOTLOADER the first time, and the new firmware is written. Keep it plugged in until it says done. Also recovers a board stuck in update mode.">Update firmware</button>
          <button type="button" class="primary" id="hm-pick" hidden>Select STM32 BOOTLOADER</button>
        </div>
        <progress id="hm-prog" max="1" value="0" hidden></progress>
        <div class="status" id="hm-ustatus"></div>
      </div>

      <div class="block term">
        <h2>Terminal</h2>
        <pre id="hm-term" aria-live="polite">Type help for the commands.\n</pre>
        <form id="hm-form" autocomplete="off">
          <input id="hm-in" placeholder="cc1101 rf" spellcheck="false" autocapitalize="off" aria-label="Command">
          <button type="submit" class="primary" id="hm-run">Run</button>
        </form>
        <div class="chips" id="hm-chips"></div>
      </div>

      <div class="block">
        <h2>Log</h2>
        <pre id="hm-log" class="log tall" aria-live="polite"></pre>
        <div class="row"><button type="button" class="small" id="hm-logclear">Clear</button><button type="button" class="small" id="hm-logsave">Save log</button></div>
      </div>`;
    const $ = (id) => section.querySelector('#' + id);
    const canUpdate = 'usb' in navigator;
    $('hm-upd').hidden = !canUpdate;

    // ---- welcome (first run, as WelcomeActivity)
    $('hm-welcome').hidden = !!ctx.saved('hm.welcomed', false);
    $('hm-start').onclick = () => { ctx.save('hm.welcomed', true); $('hm-welcome').hidden = true; };

    // ---- log
    const logEl = $('hm-log');
    logEl.textContent = ctx.logLines.join('\n') + (ctx.logLines.length ? '\n' : '');
    restore(logEl, 80);
    ctx.on('log', (line) => {
      logEl.textContent += line + '\n';
      if (logEl.textContent.length > 30000) logEl.textContent = logEl.textContent.slice(-20000);
      logEl.scrollTop = logEl.scrollHeight;
    });
    $('hm-logclear').onclick = () => { logEl.textContent = ''; };
    $('hm-logsave').onclick = () => ctx.download(`emwaver-log-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.txt`, logEl.textContent);

    // ---- device card
    let bundled = null, uidText = '', radioText = '';
    fetch('fw/emwaver/manifest.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((m) => { bundled = m; render(); }).catch(() => {});
    const chip = (el, text, cls) => { el.textContent = text; el.className = 'chip ' + cls; el.hidden = !text; };

    function render() {
      const s = emw.state, ready = emw.ready, info = emw.info;
      chip($('hm-chip'), { ready: 'Connected', connecting: 'Connecting…', silent: 'Not answering', none: 'No board', off: 'Not connected' }[s] || s,
        ready ? 'ok' : s === 'silent' ? 'bad' : s === 'connecting' ? 'warn' : '');
      $('hm-board').textContent = info ? (BOARDS[info.board] || info.board) : '—';
      $('hm-name').textContent = ready ? (info.name || '(unset)') : '—';
      $('hm-rename').hidden = !ready;
      $('hm-fw').textContent = info?.versionText || '—';
      $('hm-bundled').textContent = bundled ? bundled.version : '—';
      $('hm-uid').textContent = ready ? (uidText || '…') : '—';
      $('hm-radio').textContent = ready ? (radioText || '…') : '—';
      $('hm-tx').textContent = ready ? pinName(emw.irTxPin()) + ', PWM carrier' : '—';
      $('hm-rx').textContent = ready ? pinName(emw.irRxPin()) + ', sampler' : '—';
      const hint = $('hm-hint');
      if (ready && bundled) {
        const cmp = versionCmp(info.version, bundled.version.split('.').map(Number));
        chip($('hm-fwchip'), cmp < 0 ? 'Update available' : cmp === 0 ? 'Up to date' : 'Newer', cmp < 0 ? 'warn' : 'ok');
        hint.hidden = cmp >= 0;
        hint.className = 'hint warn';
        hint.textContent = cmp < 0 ? `Firmware ${info.versionText} is older than ${bundled.version} bundled here.${canUpdate ? ' Update it below.' : ''}` : '';
      } else { $('hm-fwchip').hidden = true; hint.hidden = true; }
      if (!ready && emw.access && (emw.state === 'none' || emw.state === 'silent')) {
        const seen = emw.portNames ? emw.portNames() : [];
        if (emw.state === 'silent') {
          hint.hidden = false; hint.className = 'hint warn';
          hint.textContent = `MIDI port opened (${seen.join(', ') || 'unknown'}), but the board did not answer SysEx. Try unplugging and replugging, or use the EMWaver native app on mobile.`;
        } else if (seen.length) {
          hint.hidden = false; hint.className = 'hint warn';
          hint.textContent = `MIDI granted, no EMWaver board matched yet. Ports seen: ${seen.join(', ')}.`;
        }
      }
      if (info && info.board !== 'emwaver' && ready) {
        hint.hidden = false; hint.className = 'hint warn';
        hint.textContent = `This is a ${BOARDS[info.board] || info.board}, not an EMWaver board: some tabs will not work with it.`;
      }
      const n = emw.pairs ? emw.pairs().length : 0, which = $('hm-which');
      which.hidden = n < 2;
      if (n > 1 && which.options.length !== n) which.innerHTML = Array.from({ length: n }, (_, i) => `<option value="${i}">Board ${i + 1} of ${n}</option>`).join('');
      if (n > 1) which.value = String(Math.min(emw.pick || 0, n - 1));
      which.disabled = busy || !!ctx.locked();
      $('hm-connect').textContent = emw.access ? 'Reconnect' : 'Connect EMWaver';
      $('hm-connect').disabled = !Emw.supported() || busy;
      $('hm-probe').disabled = !ready || busy;
      $('hm-reset').disabled = !ready || busy;
      $('hm-update').disabled = busy;
      $('hm-run').disabled = !ready;
    }

    async function onReady() {
      uidText = ''; radioText = ''; render();
      try { uidText = await emw.uid(); } catch (e) { uidText = 'not available'; }
      try {
        const r = await emw.radioState();
        radioText = `CC1101 · ${(r.frequencyHz / 1e6).toFixed(3)} MHz · ${MOD_NAME[r.modulation] ?? 'mod ' + r.modulation}`;
      } catch { radioText = 'CC1101 (press Probe radio)'; }
      render();
    }

    $('hm-connect').onclick = () => { if (!emw.access) ctx.startMidi(); else emw.retry(); };
    $('hm-rename').onclick = async () => {
      const v = await ctx.ask({ title: 'Device name', text: 'Kept on the board, up to 16 letters (plain ASCII).', input: true, value: emw.info?.name || '', maxlength: 16, ok: 'Save' });
      if (v == null) return;
      try { await emw.setName(v); ctx.status($('hm-status'), `Name set to “${emw.info.name}”.`, 'ok'); ctx.log('name set: ' + emw.info.name); }
      catch (e) { ctx.status($('hm-status'), 'Could not set the name: ' + ctx.errText(e), 'bad'); }
      render();
    };
    $('hm-probe').onclick = async () => {
      if (ctx.locked()) { ctx.status($('hm-status'), `The board is busy (${ctx.locked().label}). Stop that first.`, 'warn'); return; }
      try {
        const { partnum, version } = await emw.ccInit();
        const ok = partnum === 0x00 && version === 0x14;
        radioText = `CC1101 · partnum ${h2(partnum)} · version ${h2(version)}${ok ? '' : ' (unexpected)'}`;
        ctx.status($('hm-status'), ok ? 'Radio answers: CC1101 ready.' : 'The radio answered with unexpected ids.', ok ? 'ok' : 'warn');
        ctx.log('cc1101 init: ' + radioText);
      } catch (e) { radioText = 'no answer'; ctx.status($('hm-status'), 'The radio does not answer: ' + ctx.errText(e), 'bad'); }
      render();
    };
    $('hm-reset').onclick = async () => {
      if (!await ctx.ask({ title: 'Restart the board?', text: 'It reconnects by itself in a second or two.', ok: 'Restart' })) return;
      try { await emw.reset(); } catch { /* it restarts before or as it answers */ }
      ctx.log('board restart'); ctx.status($('hm-status'), 'Restarting…', 'warn');
      setTimeout(() => { emw.retry(); ctx.status($('hm-status'), ''); }, 1500);
    };

    // ---- firmware update over WebUSB DFU (as the Infrared remote app; tested on the real board)
    let busy = false, pending = null;
    async function loadImage() {
      const m = bundled || await (await fetch('fw/emwaver/manifest.json', { cache: 'no-store' })).json();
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
      const prog = $('hm-prog'); prog.hidden = false; prog.value = 0;
      busy = true; render();
      window.emwTrack?.('dfu', 'dfu_start', { meta: { target: String(pending?.m?.version || ''), from: String(emw.info?.versionText || '') } });
      try {
        const res = await dfuFlash(device, pending.fw, ({ phase, done, total }) => {
          prog.value = phase === 'erase' ? 0.15 * done / total : phase === 'write' ? 0.15 + 0.6 * done / total : 0.75 + 0.25 * done / total;
          ctx.status($('hm-ustatus'), phase === 'erase' ? 'Erasing…' : phase === 'write' ? 'Writing…' : 'Checking…', 'warn');
        }, (l) => ctx.log('dfu: ' + l));
        prog.value = 1;
        ctx.status($('hm-ustatus'), `Done: firmware ${pending.m.version} written${res.verified ? ' and checked' : ''}. The board restarts and reconnects by itself.`, 'ok');
        ctx.log('update done');
        window.emwTrack?.('dfu', 'dfu_ok', { meta: { target: String(pending?.m?.version || ''), verified: !!res.verified } });
      } catch (e) {
        ctx.status($('hm-ustatus'), 'Update failed: ' + ctx.errText(e) + ' Leave it plugged in and press Update firmware again.', 'bad');
        ctx.log('update failed: ' + ctx.errText(e));
        window.emwTrack?.('dfu', 'dfu_fail', { msg: ctx.errText(e), meta: { target: String(pending?.m?.version || '') } });
      }
      busy = false; $('hm-pick').hidden = true; ctx.unlock('home'); render();
    }
    async function pickAndWrite() {
      let dev = (await grantedDfuDevices())[0];
      if (!dev) {
        try { dev = await requestDfuDevice(); }
        catch (e) {
          ctx.status($('hm-ustatus'), e.name === 'NotFoundError' ? 'No bootloader picked. Press Select STM32 BOOTLOADER when it shows in the list.'
            : 'The board is in update mode. Tap Select STM32 BOOTLOADER.', 'warn');
          $('hm-pick').hidden = false; return;
        }
      }
      await writeTo(dev);
    }
    $('hm-update').onclick = async () => {
      if (busy) return;
      if (ctx.locked() && ctx.locked().owner !== 'home') { ctx.status($('hm-ustatus'), `The board is busy (${ctx.locked().label}). Stop that first.`, 'warn'); return; }
      try { pending = await loadImage(); } catch (e) { ctx.status($('hm-ustatus'), ctx.errText(e), 'bad'); return; }
      const was = emw.info?.versionText;
      // A board already waiting in update mode (a fresh one, or one whose update stopped half way) is written first,
      // without restarting the board connected over MIDI: with two boards plugged in, that is the one that needs it.
      let waiting = null; try { waiting = (await grantedDfuDevices())[0] || null; } catch {}
      const restart = emw.ready && !waiting;
      const ok = await ctx.ask({ title: 'Update firmware?', ok: 'Update',
        text: waiting ? `A board is waiting in update mode. This writes firmware ${pending.m.version} to it${emw.ready ? '; the board connected now is left as it is' : ''}. Keep it plugged in until it says done.`
          : restart ? `The board restarts into update mode; this replaces its firmware${was ? ` (${was})` : ''} with ${pending.m.version}. Keep it plugged in until it says done.`
          : `No board is connected. If yours is in update mode, ${native ? 'Android asks to allow STM32 BOOTLOADER' : 'Chrome asks you to pick STM32 BOOTLOADER'} and firmware ${pending.m.version} is written to it. Keep it plugged in until it says done.` });
      if (!ok) return;
      ctx.lock('home', 'Updating firmware');
      if (waiting) { ctx.status($('hm-ustatus'), 'Writing to the board in update mode…', 'warn'); await writeTo(waiting); return; }
      if (restart) {
        ctx.status($('hm-ustatus'), 'Restarting the board into update mode…', 'warn'); ctx.log('enter update mode');
        try { await emw.enterDfu(); } catch (e) { ctx.log('enter update mode: ' + ctx.errText(e) + ' (it may have restarted anyway)'); }
        await sleep(1200);
      } else ctx.status($('hm-ustatus'), 'No board on MIDI: looking for one already in update mode…', 'warn');
      await pickAndWrite();
      if (!$('hm-pick').hidden) return;   // waiting for the tap; the lock stays
      ctx.unlock('home');
    };
    $('hm-pick').onclick = () => pickAndWrite();
    emw.addEventListener('ports', () => render());
    $('hm-which').onchange = () => { emw.use(Number($('hm-which').value)); ctx.log(`switched to board ${Number($('hm-which').value) + 1}`); };

    // ---- terminal (EmwTerminal.java)
    const term = $('hm-term'), input = $('hm-in');
    const history = ctx.saved('hm.history', []); let hpos = history.length;
    const out = (t) => { term.textContent += t + '\n'; if (term.textContent.length > 40000) term.textContent = term.textContent.slice(-30000); term.scrollTop = term.scrollHeight; };

    async function run(line) {
      const parts = line.trim().split(/\s+/), verb = parts[0].toLowerCase();
      switch (verb) {
        case 'help': case '?': return HELP;
        case 'clear': term.textContent = ''; return null;
        case 'version': return emw.info ? `${(await emw.version()).join('.')}` : 'no board';
        case 'board': return await emw.board();
        case 'uid': return await emw.uid();
        case 'name':
          if (parts.length === 1) { const n = await emw.name(); return n || '(unset)'; }
          await emw.setName(line.trim().slice(4).trim()); return 'ok';
        case 'reset': try { await emw.reset(); } catch {} setTimeout(() => emw.retry(), 1500); return 'resetting';
        case 'dfu': {
          const ok = await ctx.ask({ title: 'Enter update mode?', text: 'The board erases its firmware start and waits in update mode until you press Update firmware.', ok: 'Enter update mode', danger: true });
          if (!ok) return 'cancelled';
          try { await emw.enterDfu(); } catch {}
          return 'entering update mode: press Update firmware above to write the firmware back';
        }
        case 'cc1101': return cc1101(parts);
        case 'preset': {
          need(parts, 2, 'preset <ook_rx|ook_tx|pkt_rx|pkt_tx|idle>');
          const id = { ook_rx: PRESET.OOK_RX, ook_tx: PRESET.OOK_TX, pkt_rx: PRESET.PKT_RX, pkt_tx: PRESET.PKT_TX, idle: PRESET.IDLE }[parts[1].toLowerCase()];
          if (id === undefined) return 'unknown preset: ' + parts[1];
          await emw.preset(id); return 'ok';
        }
        case 'sample': {
          need(parts, 2, 'sample <start|stop>');
          const a = parts[1].toLowerCase();
          if (a === 'stop') {
            if (!emw.sampling) return 'not sampling';
            const bytes = await emw.sampleStop(); ctx.unlock('home');
            let ones = 0; for (const b of bytes) for (let i = 0; i < 8; i++) ones += (b >> i) & 1;
            return `ok: ${bytes.length} bytes (${bytes.length * 8} samples), ${ones} high`;
          }
          if (a === 'start') {
            if (!ctx.lock('home', 'Terminal sampling')) return `the board is busy (${ctx.locked().label})`;
            const pin = parts.length > 2 ? num(parts[2]) : PIN.GDO0, tick = parts.length > 3 ? num(parts[3]) : 5;
            try { await emw.sampleStart({ pin, tickUs: tick }); } catch (e) { ctx.unlock('home'); throw e; }
            return `sampling pin ${pin} (${pinName(pin)}) at ${tick} us/bit — sample stop to end`;
          }
          return 'usage: sample <start|stop>';
        }
        default: return `unknown command: ${verb} (try help)`;
      }
    }
    async function cc1101(parts) {
      need(parts, 2, 'cc1101 <init|read|write|strobe|rf|freq|mod|drate|bw|dev|power|async|gdo0>');
      const sub = parts[1].toLowerCase();
      switch (sub) {
        case 'init': { const { partnum, version } = await emw.ccInit(); return `partnum ${h2(partnum)}  version ${h2(version)}${partnum === 0 && version === 0x14 ? '  (ok)' : '  (unexpected)'}`; }
        case 'read': { need(parts, 3, 'cc1101 read <addr>'); const a = num(parts[2]); return `${h2(a)} = ${h2(await emw.ccRead(a))}`; }
        case 'write': need(parts, 4, 'cc1101 write <addr> <value>'); await emw.ccWrite(num(parts[2]), num(parts[3])); return 'ok';
        case 'strobe': need(parts, 3, 'cc1101 strobe <cmd>'); return 'status ' + h2(await emw.ccStrobe(num(parts[2])));
        case 'rf': {
          const s = await emw.radioState();
          return `${(s.frequencyHz / 1e6).toFixed(5)} MHz  ${MOD_NAME[s.modulation] ?? s.modulation}  ${s.dataRateBps} bps  bw ${s.bandwidthKHz} kHz  dev ${(s.deviationHz / 1000).toFixed(1)} kHz  ${s.powerDbm >= 0 ? '+' : ''}${s.powerDbm} dBm  marc ${h2(s.marcState)}`;
        }
        case 'freq': need(parts, 3, 'cc1101 freq <hz|mhz>'); await emw.setFrequency(freqHz(parts[2])); return 'ok';
        case 'mod': need(parts, 3, 'cc1101 mod <2fsk|gfsk|ask|4fsk|msk>'); await emw.setModulation(modOf(parts[2])); return 'ok';
        case 'drate': need(parts, 3, 'cc1101 drate <bps>'); await emw.setDataRate(num(parts[2])); return 'ok';
        case 'bw': need(parts, 3, 'cc1101 bw <hz>'); await emw.setBandwidth(num(parts[2])); return 'ok';
        case 'dev': need(parts, 3, 'cc1101 dev <hz>'); await emw.setDeviation(num(parts[2])); return 'ok';
        case 'power': need(parts, 3, 'cc1101 power <dbm>'); await emw.setPowerIndex(powerIndex(num(parts[2]))); return 'ok';
        case 'async': need(parts, 3, 'cc1101 async <on|off>'); await emw.gdoAsync(onOff(parts[2])); return 'ok';
        case 'gdo0': need(parts, 3, 'cc1101 gdo0 <high|low>'); await emw.gdo0Drive(highLow(parts[2])); return 'ok';
        default: return 'unknown cc1101 subcommand: ' + sub;
      }
    }
    async function submit(line) {
      line = line.trim(); if (!line) return;
      if (history[history.length - 1] !== line) { history.push(line); if (history.length > 50) history.shift(); ctx.save('hm.history', history); }
      hpos = history.length;
      out('> ' + line);
      const verb = line.split(/\s+/)[0].toLowerCase();
      if (!emw.ready && !['help', '?', 'clear'].includes(verb)) { out('error: no board connected'); return; }
      try { const r = await run(line); if (r != null) out(r); }
      catch (e) { out('error: ' + (e instanceof Usage ? e.message : ctx.errText(e))); }
    }
    $('hm-form').onsubmit = (e) => { e.preventDefault(); const v = input.value; input.value = ''; submit(v); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' && hpos > 0) { hpos--; input.value = history[hpos]; e.preventDefault(); }
      else if (e.key === 'ArrowDown') { hpos = Math.min(history.length, hpos + 1); input.value = history[hpos] || ''; e.preventDefault(); }
    });
    $('hm-chips').innerHTML = ['help', 'version', 'cc1101 rf', 'cc1101 init', 'name', 'uid'].map((c) => `<button type="button" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    $('hm-chips').onclick = (e) => { const b = e.target.closest('button[data-c]'); if (b) submit(b.dataset.c); };

    render();
    return {
      conn(s) { if (s === 'ready') onReady(); else render(); },
      show() { render(); },
    };
  },
};
