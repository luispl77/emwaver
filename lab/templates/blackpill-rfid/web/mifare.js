// MIFARE Classic helpers: hex, access-bit check, card types, status names.
export const hex = (u8) => Array.from(u8, (b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(s) {
  s = s.replace(/[\s:,-]/g, '');
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) return null;
  return Uint8Array.from(s.match(/../g) || [], (h) => parseInt(h, 16));
}
export const STATUS = { 1: 'no card answered', 2: 'protocol/collision error', 3: 'UID check failed', 4: '7/10-byte UID not supported', 5: 'authentication failed (wrong key)', 6: 'card refused (NAK)' };
export const KEY_A = 0x60, KEY_B = 0x61;

export function cardType(sak) {
  const s = sak & 0x7f;
  if (s === 0x08) return { name: 'MIFARE Classic 1K', blocks: 64 };
  if (s === 0x09) return { name: 'MIFARE Mini', blocks: 20 };
  if (s === 0x18) return { name: 'MIFARE Classic 4K (only the first 1K is dumped)', blocks: 64 };
  if (s === 0x00) return { name: 'Ultralight / NTAG (not MIFARE Classic)', blocks: 0 };
  return { name: `unknown (SAK 0x${sak.toString(16)})`, blocks: 0 };
}

export const isTrailer = (block) => block < 128 && block % 4 === 3;

// Trailer bytes 6..8 hold the access bits, each nibble stored twice (inverted). A trailer that fails
// this check can lock the whole sector for good, so such writes are refused.
export function accessBitsValid(t) {
  const b6 = t[6], b7 = t[7], b8 = t[8];
  const c1 = b7 >> 4, c2 = b8 & 15, c3 = b8 >> 4;
  const n1 = b6 & 15, n2 = b6 >> 4, n3 = b7 & 15;
  return ((~c1 & 15) === n1) && ((~c2 & 15) === n2) && ((~c3 & 15) === n3);
}
