// Write: one 16-byte block of a MIFARE Classic 1K (STAGE then WRITE: the firmware selects, authenticates, writes, halts),
// after a confirm step that names the card on the reader, the block and the data; then read back and compared.
// Sector trailers (blocks 3, 7, … 63) hold both keys and the access bits: never written unless "Allow sector trailer
// writes" is ticked, and never with access bits that do not check out (that locks the sector for good).
import { NOTAG } from '../rfid.js';
import { hex, fromHex, cardType, isTrailer, accessBitsValid, BLOCKS_1K } from '../mifare.js';
import { keyHtml, bindKey } from './key.js';

const grouped = (h) => String(h || '').replace(/(.{8})(?!$)/g, '$1 ');

export default {
  id: 'write', title: 'Write',

  mount(section, ctx) {
    const { rfid } = ctx;
    section.classList.add('wr');
    section.innerHTML = `
<header class="vh"><h1>Write</h1></header>

<div class="block">
  <h2>Key</h2>
  ${keyHtml('wr')}
</div>

<div class="block">
  <h2>Block</h2>
  <div class="row wr-one">
    <label class="inline" for="wr-blk">Block</label>
    <input id="wr-blk" class="wr-num" inputmode="numeric" autocomplete="off" value="4" aria-label="Block number" title="0 to 63. Block 0 is the manufacturer block; 3, 7, 11 … 63 are sector trailers.">
    <span class="chip" id="wr-kind"></span>
    <button type="button" id="wr-load" title="Reads this block from the card into the field below">Load from card</button>
  </div>
  <label class="f">Data <textarea id="wr-data" rows="2" spellcheck="false" autocomplete="off" autocapitalize="characters" placeholder="00112233 44556677 8899AABB CCDDEEFF"></textarea></label>
  <p class="state" id="wr-count"></p>
  <label class="inline wr-allow" title="Sector trailers hold key A, the access bits and key B. A wrong key or access value locks the sector for good."><input type="checkbox" id="wr-trailer">Allow sector trailer writes</label>
  <div class="row">
    <button type="button" class="primary" id="wr-go">Write block…</button>
  </div>
  <p class="status" id="wr-status"></p>
</div>`;

    const $ = (id) => section.querySelector('#' + id);
    const status = (m, c = '') => ctx.status($('wr-status'), m, c);
    const key = bindKey(section, ctx, 'wr');
    let busy = false;
    const form = ctx.saved('wr.form', { block: 4, data: '' });
    $('wr-blk').value = form.block; $('wr-data').value = grouped(form.data);

    const blockNo = () => { const n = Number($('wr-blk').value); return Number.isInteger(n) && n >= 0 && n < BLOCKS_1K ? n : -1; };
    const dataBytes = () => fromHex($('wr-data').value);

    function ui() {
      const ok = ctx.rfidReady(), lk = ctx.locked(), other = lk && lk.owner !== 'write' ? lk : null;
      const n = blockNo(), d = dataBytes(), tr = n >= 0 && isTrailer(n);
      $('wr-kind').textContent = n < 0 ? '0 to 63' : n === 0 ? 'Manufacturer block' : tr ? 'Sector trailer' : `Sector ${n >> 2}`;
      $('wr-kind').className = 'chip ' + (n < 0 ? 'bad' : tr || n === 0 ? 'warn' : '');
      $('wr-blk').classList.toggle('err', n < 0);
      const len = d ? d.length : -1;
      $('wr-count').textContent = len < 0 ? 'Hex digits only' : `${len} of 16 bytes`;
      $('wr-data').classList.toggle('err', len !== 16 && $('wr-data').value.trim() !== '');
      const blocked = tr && !$('wr-trailer').checked;
      $('wr-go').disabled = !ok || busy || !!other || n < 0 || len !== 16 || blocked;
      $('wr-go').title = other ? `The board is busy: ${other.label}` : blocked ? 'A sector trailer: tick Allow sector trailer writes first.' : 'Asks before writing';
      $('wr-load').disabled = !ok || busy || !!other || n < 0;
      $('wr-trailer').disabled = busy;
      key.disable(!ok || busy);
    }
    const keep = () => ctx.save('wr.form', { block: Number($('wr-blk').value) || 0, data: hex(dataBytes() || []) });
    $('wr-blk').oninput = () => { keep(); ui(); };
    $('wr-data').oninput = () => { keep(); ui(); };
    $('wr-data').onblur = () => { const d = dataBytes(); if (d) $('wr-data').value = grouped(hex(d)); };
    $('wr-trailer').onchange = ui;

    $('wr-load').onclick = async () => {
      const n = blockNo(); let k;
      try { k = key.get(); } catch (e) { status(e.message, 'bad'); return; }
      busy = true; ui();
      try {
        const d = await rfid.read(n, k.kt, k.key);
        $('wr-data').value = grouped(hex(d)); keep();
        status(`Block ${n} loaded from the card.${isTrailer(n) ? ' Key A reads as zeros: put the real key in before writing.' : ''}`, 'ok');
      } catch (e) { status(`Block ${n}: ${ctx.errText(e)}.`, e.status === NOTAG ? 'warn' : 'bad'); }
      busy = false; ui();
    };

    $('wr-go').onclick = async () => {
      const n = blockNo(), data = dataBytes(), tr = isTrailer(n);
      let k;
      try { k = key.get(); } catch (e) { status(e.message, 'bad'); return; }
      if (n < 0 || !data || data.length !== 16) return;
      if (tr && !$('wr-trailer').checked) { status('A sector trailer: tick Allow sector trailer writes first.', 'bad'); return; }
      if (tr && !accessBitsValid(data)) { status('Refused: the access bits (bytes 6 to 8) do not check out. Written, they would lock the sector for good.', 'bad'); return; }
      if (!ctx.lock('write', 'Writing a block')) { status(`The board is busy: ${ctx.locked()?.label || 'another job'}.`, 'warn'); return; }
      busy = true; ui();
      try {
        let card;
        try { card = await rfid.select(); } catch (e) { throw new Error(e.status === NOTAG ? 'No card on the reader.' : ctx.errText(e)); }
        const t = cardType(card.sak);
        if (!t.classic) throw new Error(`${t.name}: only MIFARE Classic blocks can be written here.`);
        const lines = [`Card ${hex(card.uid)}, ${t.name}.`, `Block ${n} with key ${k.type} ${k.hex}.`, `New data: ${grouped(hex(data))}`];
        if (n === 0) lines.push('Block 0 holds the UID and manufacturer data: ordinary cards refuse this write.');
        if (tr) lines.push('This is a sector trailer: a wrong key or access value locks the sector for good.');
        lines.push('Only write cards you own.');
        const yes = await ctx.ask({ title: tr ? 'Write a sector trailer?' : `Write block ${n}?`, text: lines.join('\n'), ok: 'Write', danger: true });
        if (!yes) { status('Not written.'); return; }
        status(`Writing block ${n}…`, 'warn');
        await rfid.write(n, k.kt, k.key, data);
        ctx.log(`rfid: wrote block ${n} of ${hex(card.uid)}`);
        let back = null;
        try { back = await rfid.read(n, k.kt, k.key); } catch (e) { status(`Block ${n} written; the read-back failed (${ctx.errText(e)}), so it is not checked.`, 'warn'); return; }
        const from = tr ? 6 : 0, to = tr ? 10 : 16;   // a trailer: key A never reads back, key B only if the access bits allow
        let same = true; for (let i = from; i < to; i++) if (back[i] !== data[i]) same = false;
        status(same ? `Block ${n} written and read back${tr ? ' (access bits compared)' : ''}.` : `Block ${n} written, but it reads back as ${hex(back)}.`, same ? 'ok' : 'bad');
        ctx.log(`rfid: block ${n} read back ${same ? 'the same' : 'DIFFERENT: ' + hex(back)}`);
      } catch (e) { status('Not written: ' + ctx.errText(e), 'bad'); ctx.log('rfid: write: ' + ctx.errText(e)); }
      finally { busy = false; ctx.unlock('write'); ui(); }
    };

    ctx.on('lock', ui);
    rfid.addEventListener('change', ui);
    ui();
    return {
      show(arg) {
        if (arg && Number.isInteger(arg.block)) {
          $('wr-blk').value = arg.block;
          if (arg.data) $('wr-data').value = grouped(arg.data);
          $('wr-trailer').checked = false; keep();
        }
        ui();
      },
      conn() { ctx.needBoard(section); ui(); },
    };
  },
};
