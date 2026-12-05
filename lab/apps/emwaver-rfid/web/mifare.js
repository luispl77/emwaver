// MIFARE Classic helpers: hex, card types, sector trailers and their access bits, the dump and its two file formats.
// (The hex/type/access-bit helpers follow the Black Pill RFID app's mifare.js.)

export const hex = (u8) => Array.from(u8 || [], (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
export const spaced = (h) => String(h || '').replace(/(..)(?!$)/g, '$1 ');
export function fromHex(s) {
  s = String(s || '').replace(/[\s:,-]/g, '');
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) return null;
  return Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
}
export const ascii = (u8) => Array.from(u8 || [], (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('');

export const BLOCKS_1K = 64;
export const DEFAULT_KEY = 'FFFFFFFFFFFF';

// SAK -> what is on the reader. Only MIFARE Classic answers the READ/WRITE of this firmware (it authenticates first).
export function cardType(sak) {
  const s = sak & 0x7f;
  if (s === 0x08) return { name: 'MIFARE Classic 1K', classic: true };   // 0x88 (Infineon) masks to 0x08 too
  if (s === 0x09) return { name: 'MIFARE Mini', classic: true };
  if (s === 0x18) return { name: 'MIFARE Classic 4K (first 1K here)', classic: true };
  if (s === 0x10 || s === 0x11) return { name: 'MIFARE Plus (Classic mode)', classic: true };
  if (s === 0x00) return { name: 'Ultralight or NTAG (not MIFARE Classic)', classic: false };
  if (s === 0x20) return { name: 'ISO 14443-4 card (DESFire, bank or ID card)', classic: false };
  return { name: `Unknown (SAK ${sak.toString(16).padStart(2, '0').toUpperCase()})`, classic: false };
}

export const sectorOf = (block) => block >> 2;
export const isTrailer = (block) => block % 4 === 3;

// Trailer bytes 6..8 hold the access bits, each stored twice (once inverted). A trailer that fails this check locks
// its sector for good, so such a write is refused whatever the user ticks.
export function accessBitsValid(t) {
  const b6 = t[6], b7 = t[7], b8 = t[8];
  const c1 = b7 >> 4, c2 = b8 & 15, c3 = b8 >> 4;
  const n1 = b6 & 15, n2 = b6 >> 4, n3 = b7 & 15;
  return ((~c1 & 15) === n1) && ((~c2 & 15) === n2) && ((~c3 & 15) === n3);
}

// A dump as this app keeps it (localStorage) and exports it as JSON. blocks[i] is 32 hex digits or null (not read).
export function newDump(card, keyHex, keyType) {
  return { format: 'emwaver-rfid-dump', version: 1, created: new Date().toISOString(), uid: hex(card.uid), atqa: hex(card.atqa),
    sak: card.sak, type: cardType(card.sak).name, key: keyHex, keyType, blocks: new Array(BLOCKS_1K).fill(null),
    sectors: Array.from({ length: BLOCKS_1K / 4 }, (_, s) => ({ sector: s, ok: false, error: null })),
    note: 'Key A never reads back from a sector trailer (zeros here); Key B only where the access bits allow.' };
}

// .mfd: the 1024-byte raw image other MIFARE tools read (block 0 first). Blocks not read are zeros. The card never
// returns Key A, so a trailer gets the key this dump authenticated with put back in its slot (A: bytes 0-5, B: 10-15).
export function toMfd(d) {
  const out = new Uint8Array(BLOCKS_1K * 16), key = fromHex(d.key);
  d.blocks.forEach((h, i) => {
    const b = fromHex(h);
    if (!b || b.length !== 16) return;
    if (isTrailer(i) && key && key.length === 6) b.set(key, d.keyType === 'B' ? 10 : 0);
    out.set(b, i * 16);
  });
  return out;
}

export const dumpName = (d, ext) => `mifare-${d.uid}-${d.created.slice(0, 19).replace(/[-:T]/g, '')}.${ext}`;
