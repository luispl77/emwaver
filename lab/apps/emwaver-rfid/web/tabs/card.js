// Card: what is on the reader (SELECT: UID, ATQA, SAK; once or polled), one block, or the whole MIFARE Classic 1K
// with one key (READ per block: the firmware selects, authenticates, reads and halts each time), exported as JSON or a
// 1024-byte .mfd. A dump row opens the Write tab with that block. Only cards you own.
import { NOTAG, AUTH } from '../rfid.js';
import { hex, ascii, cardType, isTrailer, newDump, toMfd, dumpName, BLOCKS_1K } from '../mifare.js';
import { keyHtml, bindKey } from './key.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const grouped = (h) => (h ? h.replace(/(.{8})(?!$)/g, '$1 ') : '');

export default {
  id: 'card', title: 'Card',

  mount(section, ctx) {
    const { rfid } = ctx;
    section.classList.add('cd');
    section.innerHTML = `
<header class="vh"><h1>Card</h1></header>

<div class="block">
  <h2>On the reader <span class="chip" id="cd-chip">No card read</span></h2>
  <dl class="fields cd-fields">
    <div><dt>UID</dt><dd id="cd-uid">—</dd></div>
    <div><dt>ATQA</dt><dd id="cd-atqa">—</dd></div>
    <div><dt>SAK</dt><dd id="cd-sak">—</dd></div>
    <div class="wide"><dt>Type</dt><dd id="cd-type">—</dd></div>
  </dl>
  <div class="row">
    <button type="button" class="primary" id="cd-read" title="Asks once for the card on the reader">Read card</button>
    <label class="inline cd-sw" title="Keeps asking for a card, a few times a second, while this tab is open"><span class="switch"><input type="checkbox" id="cd-auto" aria-label="Auto-read"><span></span></span>Auto-read</label>
  </div>
  <p class="status" id="cd-status"></p>
</div>

<div class="block">
  <h2>Key</h2>
  ${keyHtml('cd')}
</div>

<div class="block">
  <h2>Blocks</h2>
  <div class="row cd-one">
    <label class="inline" for="cd-blk">Block</label>
    <input id="cd-blk" class="cd-num" inputmode="numeric" autocomplete="off" value="4" aria-label="Block number" title="0 to 63">
    <button type="button" id="cd-rblk">Read block</button>
  </div>
  <pre id="cd-one" class="cd-out" hidden></pre>
  <div class="row">
    <button type="button" id="cd-dump" title="Reads all 64 blocks of a MIFARE Classic 1K with the key above">Dump 1K</button>
    <button type="button" id="cd-json" title="The dump as JSON: UID, type, key, every block">Export JSON</button>
    <button type="button" id="cd-mfd" title="The 1024-byte raw image other MIFARE tools read. Blocks not read are zeros; each trailer gets the key used put back in its slot (the card never returns key A).">Export .mfd</button>
  </div>
  <progress id="cd-prog" max="1" value="0" hidden></progress>
  <p class="status" id="cd-dstatus"></p>
  <p class="cd-meta" id="cd-meta" hidden></p>
  <div class="cd-grid" id="cd-grid" role="list"></div>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const status = (m, c = '') => ctx.status($('cd-status'), m, c);
    const dstatus = (m, c = '') => ctx.status($('cd-dstatus'), m, c);
    const key = bindKey(section, ctx, 'cd');

    let card = ctx.saved('card', null);   // { uid, atqa, sak } as arrays
    let present = null;                   // true / false after the last ask, null before
    let dump = ctx.saved('dump', null);
    let job = '';                         // 'read' | 'block' | 'dump'
    let auto = false, visible = false, pollGen = 0;

    function showCard() {
      const t = card ? cardType(card.sak) : null;
      $('cd-uid').textContent = card ? hex(card.uid) : '—';
      $('cd-atqa').textContent = card ? hex(card.atqa) : '—';
      $('cd-sak').textContent = card ? hex([card.sak]) : '—';
      $('cd-type').textContent = t ? t.name : '—';
      const chip = $('cd-chip');
      chip.textContent = present === true ? 'Card present' : present === false ? 'No card' : card ? 'Last card read' : 'No card read';
      chip.className = 'chip ' + (present === true ? 'ok' : present === false ? '' : '');
    }

    function ui() {
      const ok = ctx.rfidReady(), lk = ctx.locked(), other = lk && lk.owner !== 'card' ? lk : null, idle = ok && !other && !job;
      $('cd-read').disabled = !idle || auto;
      $('cd-auto').disabled = !ok || !!other || job === 'dump';
      $('cd-auto').checked = auto;
      $('cd-rblk').disabled = !idle;
      $('cd-blk').disabled = !ok || job === 'dump';
      $('cd-dump').textContent = job === 'dump' ? 'Stop' : 'Dump 1K';
      $('cd-dump').classList.toggle('stop', job === 'dump');
      $('cd-dump').disabled = job === 'dump' ? false : !idle;
      $('cd-json').disabled = $('cd-mfd').disabled = !dump || job === 'dump';
      key.disable(!ok || job === 'dump');
      const why = other ? `The board is busy: ${other.label}` : '';
      for (const b of [$('cd-read'), $('cd-rblk'), $('cd-dump')]) { b.dataset.tip ??= b.title; b.title = why || b.dataset.tip; }
    }

    function describe(e) {
      const m = ctx.errText(e);
      return e && e.status === NOTAG && !rfid.field ? m + ' (the antenna field is off: Reader tab)' : m;
    }

    // ---------------------------------------------------------------- read the card once / auto-read
    async function readOnce(quiet = false) {
      try {
        card = await rfid.select(); present = true; ctx.save('card', card);
        if (!quiet) { status(`${cardType(card.sak).name}, UID ${hex(card.uid)}.`, 'ok'); ctx.log(`rfid: card uid ${hex(card.uid)} atqa ${hex(card.atqa)} sak ${hex([card.sak])}`); }
        else status('');
        return true;
      } catch (e) {
        present = e.status === NOTAG ? false : present;
        if (e.status === NOTAG) status(quiet ? '' : 'No card answered. Hold it flat on the reader.', quiet ? '' : 'warn');
        else status(describe(e), 'bad');
        if (!quiet && e.status !== NOTAG) ctx.log('rfid: read card: ' + ctx.errText(e));
        return false;
      } finally { showCard(); }
    }
    $('cd-read').onclick = async () => { job = 'read'; ui(); await readOnce(false); job = ''; ui(); };

    async function pollLoop(gen) {
      let last = '';
      while (auto && gen === pollGen && visible && ctx.rfidReady()) {
        if (!job) {
          const found = await readOnce(true);
          const now = found ? hex(card.uid) : '';
          if (now !== last) { if (now) ctx.log(`rfid: card ${now} on the reader`); last = now; }
        }
        await sleep(Math.max(150, Number(ctx.settings.pollMs) || 400));
      }
      if (gen === pollGen) stopAuto();
    }
    function startAuto() {
      if (!ctx.lock('card', 'Reading cards')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); auto = false; ui(); return; }
      auto = true; ui(); pollLoop(++pollGen);
    }
    function stopAuto() { auto = false; pollGen++; if (job !== 'dump') ctx.unlock('card'); ui(); }
    $('cd-auto').onchange = () => ($('cd-auto').checked ? startAuto() : stopAuto());

    // ---------------------------------------------------------------- one block
    function blockNo() {
      const n = Number($('cd-blk').value);
      if (!Number.isInteger(n) || n < 0 || n >= BLOCKS_1K) throw new Error('The block is 0 to 63 (MIFARE Classic 1K).');
      return n;
    }
    $('cd-rblk').onclick = async () => {
      let n, k;
      try { n = blockNo(); k = key.get(); } catch (e) { status(e.message, 'bad'); return; }
      job = 'block'; ui();
      try {
        const data = await rfid.read(n, k.kt, k.key);
        const h = hex(data);
        $('cd-one').hidden = false;
        $('cd-one').textContent = `Block ${n}  ${grouped(h)}  ${ascii(data)}`;
        status(`Block ${n} read with key ${k.type}.${isTrailer(n) ? ' A trailer: key A always reads as zeros.' : ''}`, 'ok');
        ctx.log(`rfid: block ${n} = ${h}`);
      } catch (e) { status(`Block ${n}: ${describe(e)}.`, e.status === NOTAG ? 'warn' : 'bad'); ctx.log(`rfid: block ${n}: ${ctx.errText(e)}`); }
      job = ''; ui();
    };

    // ---------------------------------------------------------------- dump
    let stopDump = false;
    $('cd-dump').onclick = async () => {
      if (job === 'dump') { stopDump = true; return; }
      let k;
      try { k = key.get(); } catch (e) { dstatus(e.message, 'bad'); return; }
      if (!ctx.lock('card', 'Dumping a card')) { dstatus(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); return; }
      job = 'dump'; stopDump = false; ui();
      const prog = $('cd-prog'); prog.hidden = false; prog.value = 0;
      try {
        if (!await readOnce(false)) throw new Error('Put the card on the reader first.');
        const t = cardType(card.sak);
        if (!t.classic) throw new Error(`${t.name}: only MIFARE Classic cards can be dumped here.`);
        const d = newDump(card, k.hex, k.type);
        dump = d; renderDump();
        let read = 0, left = false;
        for (let s = 0; s < BLOCKS_1K / 4 && !left && !stopDump; s++) {
          dstatus(`Reading sector ${s} of 15…`, 'warn');
          for (let i = 0; i < 4; i++) {
            const b = s * 4 + i;
            try { d.blocks[b] = hex(await rfid.read(b, k.kt, k.key)); read++; d.sectors[s].ok = true; }
            catch (e) {
              if (e.status === NOTAG) { left = true; d.sectors[s].error = 'card left'; break; }
              if (e.status === AUTH) { d.sectors[s].error = 'wrong key'; d.sectors[s].ok = false; break; }   // the rest of the sector needs the same key
              d.sectors[s].error = ctx.errText(e);
            }
            prog.value = (b + 1) / BLOCKS_1K;
          }
          ctx.save('dump', d); renderDump();
        }
        const bad = d.sectors.filter((x) => x.error === 'wrong key').length;
        if (left) dstatus(`The card left the reader: ${read} of 64 blocks read and kept. Hold it still and dump again.`, 'bad');
        else if (stopDump) dstatus(`Stopped: ${read} of 64 blocks read and kept.`, 'warn');
        else dstatus(`Dump done: ${read} of 64 blocks${bad ? `; ${bad} sector${bad > 1 ? "s need" : " needs"} another key` : ''}.`, bad ? 'warn' : 'ok');
        ctx.log(`rfid: dump ${d.uid}: ${read}/64 blocks, key ${k.type}${bad ? `, ${bad} sectors refused the key` : ''}${left ? ', card left' : ''}`);
      } catch (e) { dstatus(describe(e), 'bad'); ctx.log('rfid: dump: ' + ctx.errText(e)); }
      job = ''; prog.hidden = true;
      if (!auto) ctx.unlock('card');
      ui();
    };

    function renderDump() {
      const g = $('cd-grid'), m = $('cd-meta');
      if (!dump) { g.innerHTML = ''; m.hidden = true; return; }
      m.hidden = false;
      m.textContent = `UID ${dump.uid} · ${dump.type} · key ${dump.keyType} ${dump.key} · ${dump.created.slice(0, 16).replace('T', ' ')}`;
      let html = '';
      for (const s of dump.sectors) {
        const st = s.error ? s.error : s.ok ? `key ${dump.keyType}` : '';
        html += `<div class="cd-sec${s.error ? ' bad' : ''}" role="listitem">Sector ${s.sector}${st ? ` · ${ctx.esc(st)}` : ''}</div>`;
        for (let i = 0; i < 4; i++) {
          const b = s.sector * 4 + i, h = dump.blocks[b], tr = isTrailer(b);
          const body = !h ? '<span class="miss">not read</span>' : tr
            ? `<span class="ka">${grouped(h.slice(0, 12))}</span> <span class="ac">${h.slice(12, 20)}</span> <span class="kb">${h.slice(20)}</span>`
            : grouped(h);
          const tip = tr ? 'Sector trailer: key A (always zeros here), access bits, key B' : b === 0 ? 'Manufacturer block: UID, check byte, SAK, ATQA' : 'Data block';
          html += `<button type="button" class="cd-row${tr ? ' tr' : ''}${b === 0 ? ' mf' : ''}" data-b="${b}" role="listitem" title="${tip}. Open in Write.">
            <span class="n">${b}</span><code>${body}</code><span class="as">${h ? ctx.esc(ascii(Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)))) : ''}</span></button>`;
        }
      }
      g.innerHTML = html;
    }
    $('cd-grid').onclick = (e) => {
      const r = e.target.closest('.cd-row'); if (!r || job === 'dump') return;
      const b = Number(r.dataset.b);
      ctx.go('write', { block: b, data: dump?.blocks[b] || '' });
    };

    $('cd-json').onclick = () => { if (dump) ctx.download(dumpName(dump, 'json'), JSON.stringify(dump, null, 2), 'application/json'); };
    $('cd-mfd').onclick = () => { if (dump) ctx.download(dumpName(dump, 'mfd'), toMfd(dump)); };

    ctx.on('lock', ui);
    rfid.addEventListener('change', ui);
    showCard(); renderDump(); ui();
    return {
      show() { visible = true; ui(); },
      hide() { visible = false; if (auto) stopAuto(); },
      conn() { ctx.needBoard(section); if (!ctx.rfidReady() && auto) stopAuto(); present = null; showCard(); ui(); },
    };
  },
};
