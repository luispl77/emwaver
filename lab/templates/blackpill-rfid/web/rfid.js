import { link } from './link.js';
import { logLine } from './log.js';
import { hex, fromHex, STATUS, KEY_A, KEY_B, cardType, isTrailer, accessBitsValid } from './mifare.js';

const $ = (id) => document.getElementById(id);
const OP_VERSION = 0x01, OP_BOARD = 0x09, OP_RFID = 0x90;
const R_INIT = 0, R_SELECT = 2, R_READ = 3, R_STAGE = 4, R_WRITE = 5;
const DEFAULT_KEY = 'FFFFFFFFFFFF';

let card = null;          // last scan { uid, atqa, sak, type }
let dump = null;          // last dump (JSON-able)
let busy = false;

const rfidReq = (sub, ...args) => link.request(Uint8Array.of(OP_RFID, sub, ...args));
const errText = (r) => (r.payload[0] in STATUS ? STATUS[r.payload[0]] : `error 0x${r.status.toString(16)} / ${r.payload[0]}`);

function status(msg, cls = '') { const e = $('rfid-status'); e.textContent = msg; e.className = 'status ' + cls; }
function setBusy(b) { busy = b; refreshButtons(); }
function refreshButtons() {
  const c = link.connected && !busy;
  $('btn-rfid-check').disabled = !c;
  $('btn-rfid-scan').disabled = !c;
  $('btn-rfid-dump').disabled = !c || !card || !card.type.blocks;
  $('btn-rfid-save').disabled = !dump;
  $('btn-rfid-write').disabled = !c;
  $('btn-uid-write').disabled = !c;
  $('rfid-hint').textContent = link.connected ? '' : 'Open the serial port in step 2 first.';
}
link.onChange(() => { if (!link.connected) { card = null; $('card-info').textContent = 'No card scanned.'; } refreshButtons(); });

function keyList() {
  const keys = [];
  for (const line of $('rfid-keys').value.split(/\n/)) {
    const t = line.trim(); if (!t) continue;
    const k = fromHex(t);
    if (!k || k.length !== 6) throw new Error(`Bad key "${t}": need 12 hex digits.`);
    keys.push(k);
  }
  if (!keys.length) keys.push(fromHex(DEFAULT_KEY));
  return keys;
}

// ---- reader check ----
$('btn-rfid-check').onclick = async () => {
  setBusy(true);
  try {
    const v = await link.request(Uint8Array.of(OP_VERSION));
    const b = await link.request(Uint8Array.of(OP_BOARD));
    const z = b.ok ? [...b.payload].indexOf(0) : 0;
    const board = b.ok ? new TextDecoder().decode(b.payload.slice(0, z < 0 ? 17 : z)) : '?';
    const i = await rfidReq(R_INIT);
    if (i.ok) status(`Reader OK: RC522 VersionReg 0x${i.payload[0].toString(16)} · board "${board}" · firmware ${v.payload[0]}.${v.payload[1]}.${v.payload[2]}.`, 'ok');
    else status(`No RC522 answered (VersionReg read 0x${i.payload[0].toString(16).padStart(2, '0')}). Check the wiring: SDA→PA4, SCK→PA5, MOSI→PA7, MISO→PA6, RST→PA3, 3V3, GND. Board says "${board}".`, 'bad');
    logLine(`rfid: check board=${board} init=${i.ok ? 'ok' : 'fail'} ver=0x${i.payload[0].toString(16)}`);
  } catch (e) { status(e.message, 'bad'); logLine('rfid: check error ' + e.message); }
  finally { setBusy(false); }
};

// ---- scan ----
async function scanOnce() {
  const r = await rfidReq(R_SELECT);
  if (!r.ok) return { err: errText(r) };
  const p = r.payload;
  const c = { atqa: hex(p.slice(0, 2)), uid: hex(p.slice(2, 6)), sak: p[6] };
  c.type = cardType(c.sak);
  return { card: c };
}
function showCard(c) {
  $('card-info').innerHTML = '';
  const t = document.createElement('div');
  t.innerHTML = `<b>UID</b> <code>${c.uid.toUpperCase()}</code> · <b>SAK</b> <code>${c.sak.toString(16).padStart(2, '0')}</code> · <b>ATQA</b> <code>${c.atqa}</code><br>${c.type.name}`;
  $('card-info').appendChild(t);
}
$('btn-rfid-scan').onclick = async () => {
  setBusy(true);
  try {
    const s = await scanOnce();
    if (s.err) { card = null; $('card-info').textContent = 'No card scanned.'; status('Scan: ' + s.err + '. Hold the card flat on the reader.', 'bad'); logLine('rfid: scan ' + s.err); }
    else { card = s.card; showCard(card); status('Card found.', 'ok'); logLine(`rfid: scan uid=${card.uid} sak=${card.sak.toString(16)}`); }
  } catch (e) { status(e.message, 'bad'); logLine('rfid: scan error ' + e.message); }
  finally { setBusy(false); }
};

// ---- dump ----
const sectorOf = (b) => (b < 128 ? b >> 2 : 32 + ((b - 128) >> 4));
$('btn-rfid-dump').onclick = async () => {
  setBusy(true); dump = null; $('dump-grid').textContent = '';
  try {
    const s = await scanOnce();
    if (s.err) throw new Error('Scan: ' + s.err);
    card = s.card; showCard(card);
    const keys = keyList();
    const sectors = card.type.blocks / 4;
    const out = { format: 'emwaver-lab-mifare-dump', version: 1, created: new Date().toISOString(), uid: card.uid, atqa: card.atqa, sak: card.sak, cardType: card.type.name, sectors: [],
      note: 'Block 3 of each sector is the key trailer; the card never returns Key A (reads as zeros), so it cannot be restored from this file alone.' };
    let okBlocks = 0;
    for (let sec = 0; sec < sectors; sec++) {
      status(`Reading sector ${sec} / ${sectors - 1}…`);
      const first = sec * 4;
      let found = null, firstData = null, lastErr = '';
      outer: for (const key of keys) for (const kt of [KEY_A, KEY_B]) {
        const r = await rfidReq(R_READ, first, kt, ...key);
        if (r.ok) { found = { key, kt }; firstData = r.payload.slice(0, 16); break outer; }
        lastErr = errText(r);
        if (r.payload[0] === 1) throw new Error('Card left the reader during the dump. Keep it on the antenna and try again.');
      }
      const entry = { sector: sec, keyType: found ? (found.kt === KEY_A ? 'A' : 'B') : null, key: found ? hex(found.key) : null, blocks: [null, null, null, null], error: found ? null : lastErr };
      if (found) {
        entry.blocks[0] = hex(firstData); okBlocks++;
        for (let i = 1; i < 4; i++) {
          const r = await rfidReq(R_READ, first + i, found.kt, ...found.key);
          if (r.ok) { entry.blocks[i] = hex(r.payload.slice(0, 16)); okBlocks++; }
          else if (r.payload[0] === 1) throw new Error('Card left the reader during the dump.');
        }
      }
      out.sectors.push(entry);
      renderDump(out);
    }
    dump = out; renderDump(out);
    const bad = sectors - out.sectors.filter((x) => x.key).length;
    status(`Dump done: ${okBlocks} of ${card.type.blocks} blocks read${bad ? `, ${bad} sector(s) need another key (add it under Keys)` : ''}.`, bad ? '' : 'ok');
    logLine(`rfid: dump uid=${card.uid} blocks=${okBlocks}/${card.type.blocks}`);
  } catch (e) { status(e.message, 'bad'); logLine('rfid: dump error ' + e.message); if ($('dump-grid').childElementCount) { /* keep partial */ } }
  finally { setBusy(false); }
};

function renderDump(d) {
  const g = $('dump-grid'); g.textContent = '';
  for (const s of d.sectors) {
    const h = document.createElement('div'); h.className = 'sec';
    h.textContent = `Sector ${s.sector}` + (s.key ? ` · key ${s.keyType} ${s.key.toUpperCase()}` : ` · ${s.error || 'not read'}`);
    g.appendChild(h);
    s.blocks.forEach((b, i) => {
      const n = s.sector * 4 + i;
      const row = document.createElement('div');
      row.className = 'blk' + (b ? '' : ' miss') + (i === 3 ? ' trl' : '');
      row.innerHTML = `<span>${String(n).padStart(2, ' ')}</span><code>${b ? b.replace(/(.{2})/g, '$1 ').trim().toUpperCase() : '-- no data --'}</code>`;
      row.title = 'Click to load into the write form';
      row.onclick = () => { $('wr-block').value = n; if (b) $('wr-data').value = b.toUpperCase(); if (s.key) { $('wr-keytype').value = s.keyType; $('wr-key').value = s.key.toUpperCase(); } };
      g.appendChild(row);
    });
  }
}

$('btn-rfid-save').onclick = () => {
  if (!dump) return;
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `mifare-${dump.uid}-${dump.created.slice(0, 19).replace(/[:T]/g, '')}.json`;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
};

// ---- write a block ----
const dlg = $('confirm-dlg');
function askConfirm({ title, lines, word }) {
  return new Promise((resolve) => {
    $('cf-title').textContent = title;
    const ul = $('cf-lines'); ul.textContent = '';
    for (const l of lines) { const li = document.createElement('li'); li.textContent = l; ul.appendChild(li); }
    const inp = $('cf-input'); inp.value = ''; inp.hidden = !word;
    $('cf-word').textContent = word ? `Type ${word} to confirm:` : '';
    const ok = $('cf-ok'); ok.disabled = !!word;
    inp.oninput = () => { ok.disabled = inp.value.trim() !== word; };
    dlg.onclose = () => resolve(dlg.returnValue === 'ok');
    dlg.returnValue = 'cancel';
    dlg.showModal();
  });
}

// Shared by "Write block" and "Set UID": validates, scans, asks for confirmation, writes, reads back.
async function writeBlock({ block, data, key, kt, intro = [] }) {
  const trailer = isTrailer(block);
  if (trailer && !accessBitsValid(data)) throw new Error('Refused: the access bits (bytes 6–8) of this trailer are inconsistent. Writing it would lock the sector permanently.');

  const s = await scanOnce();               // confirm which card is on the reader right now
  if (s.err) throw new Error('Scan before write: ' + s.err);
  card = s.card; showCard(card);

  const lines = [...intro, `Card UID ${card.uid.toUpperCase()} (${card.type.name})`, `Write block ${block} using key ${kt === KEY_A ? 'A' : 'B'}`, `New data: ${hex(data).toUpperCase().replace(/(.{2})/g, '$1 ').trim()}`, 'Only write cards you own or are authorised to test.'];
  let word = null;
  if (block === 0) { lines.push('Block 0 holds the UID / manufacturer data. Ordinary cards refuse this write; a wrong value on a writable card can make it unusable.'); word = 'BLOCK0'; }
  if (trailer) { lines.push('This is a sector trailer: it holds both keys and the access bits. A wrong key or access value can lock the sector permanently.'); word = 'TRAILER'; }
  const yes = await askConfirm({ title: block === 0 ? 'Write block 0?' : trailer ? 'Write a sector trailer?' : `Write block ${block}?`, lines, word });
  if (!yes) { status('Write cancelled.'); return false; }

  status(`Writing block ${block}…`);
  const st = await rfidReq(R_STAGE, ...data);
  if (!st.ok) throw new Error('Board refused the staged data.');
  const w = await rfidReq(R_WRITE, block, kt, ...key);
  if (!w.ok) { logLine(`rfid: write block ${block} failed: ${errText(w)}`); throw new Error('Write failed: ' + errText(w)); }
  const rb = await rfidReq(R_READ, block, kt, ...key);
  if (!rb.ok) { status(`Block ${block} written; read-back failed (${errText(rb)}), so it is not verified.`); logLine(`rfid: write block ${block} ok, readback failed`); return true; }
  const got = rb.payload.slice(0, 16);
  const from = trailer ? 6 : 0;                 // Key A never reads back from a trailer
  let same = true; for (let i = from; i < 16; i++) if (got[i] !== data[i]) same = false;
  status(same ? `Block ${block} written and verified${trailer ? ' (key A is not readable, so bytes 6–15 were compared)' : ''}.` : `Block ${block} written, but the read-back differs: ${hex(got).toUpperCase()}`, same ? 'ok' : 'bad');
  logLine(`rfid: write block ${block} ${same ? 'verified' : 'MISMATCH'}`);
  return same;
}

$('btn-rfid-write').onclick = async () => {
  if (busy) return;
  setBusy(true);
  try {
    const block = parseInt($('wr-block').value, 10);
    if (!(block >= 0 && block < 64)) throw new Error('Block must be 0–63 (the first 1K).');
    const data = fromHex($('wr-data').value);
    if (!data || data.length !== 16) throw new Error('Data must be exactly 16 bytes (32 hex digits).');
    const key = fromHex($('wr-key').value);
    if (!key || key.length !== 6) throw new Error('Key must be 6 bytes (12 hex digits).');
    await writeBlock({ block, data, key, kt: $('wr-keytype').value === 'B' ? KEY_B : KEY_A });
  } catch (e) { status(e.message, 'bad'); logLine('rfid: write error ' + e.message); }
  finally { setBusy(false); }
};

// ---- set the UID of a magic card ----
// Works on "Gen2 / CUID" magic cards, which accept an ordinary authenticated write of block 0.
// "Gen1a / UID" cards need a backdoor command sequence that this app deliberately does not send.
$('btn-uid-write').onclick = async () => {
  if (busy) return;
  setBusy(true);
  try {
    const uid = fromHex($('uid-new').value);
    if (!uid || uid.length !== 4) throw new Error('UID must be 4 bytes (8 hex digits).');
    if (uid[0] === 0x88) throw new Error('A first byte of 88 is the cascade tag; 4-byte UIDs cannot start with it.');
    const key = fromHex($('uid-key').value);
    if (!key || key.length !== 6) throw new Error('Key must be 6 bytes (12 hex digits).');
    const kt = $('uid-keytype').value === 'B' ? KEY_B : KEY_A;

    // Keep whatever else the card has in block 0 (SAK, ATQA, manufacturer data); change UID + BCC only.
    const r = await rfidReq(R_READ, 0, kt, ...key);
    if (!r.ok) throw new Error('Could not read block 0 first: ' + errText(r) + '. Check the key (new magic cards use FFFFFFFFFFFF).');
    const cur = r.payload.slice(0, 16);
    const next = Uint8Array.from(cur);
    next.set(uid, 0);
    next[4] = uid[0] ^ uid[1] ^ uid[2] ^ uid[3];
    const old = hex(cur.slice(0, 4)).toUpperCase();
    if (hex(cur) === hex(next)) { status(`The card already has UID ${old}.`, 'ok'); return; }
    const intro = [`Change UID ${old} → ${hex(uid).toUpperCase()} (BCC ${next[4].toString(16).padStart(2, '0').toUpperCase()}); the other 11 bytes of block 0 stay as they are.`];
    const done = await writeBlock({ block: 0, data: next, key, kt, intro });
    if (done) {
      const s = await scanOnce();
      if (s.card) { card = s.card; showCard(card); status(s.card.uid === hex(uid) ? `UID is now ${s.card.uid.toUpperCase()} (verified by a fresh scan).` : `Block 0 written but the card still reports UID ${s.card.uid.toUpperCase()}. This is not a writable (Gen2) magic card.`, s.card.uid === hex(uid) ? 'ok' : 'bad'); }
    }
  } catch (e) { status(e.message, 'bad'); logLine('rfid: uid error ' + e.message); }
  finally { setBusy(false); }
};

$('rfid-keys').value = DEFAULT_KEY;
$('wr-key').value = DEFAULT_KEY;
$('uid-key').value = DEFAULT_KEY;
refreshButtons();
