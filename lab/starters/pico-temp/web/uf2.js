// UF2 (https://github.com/microsoft/uf2): 512-byte blocks, each carrying up to 476 bytes of payload for one flash address.
// check(buf) refuses anything the RP2 boot ROM would silently ignore or that is for another chip.
export const FAMILY = { RP2040: 0xE48BFF56, RP2350_ARM_S: 0xE48BFF59, RP2350_RISCV: 0xE48BFF5A, ABSOLUTE: 0xE48BFF57, DATA: 0xE48BFF58 };
const NAMES = Object.fromEntries(Object.entries(FAMILY).map(([k, v]) => [v, k]));

export function check(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length === 0 || u8.length % 512) throw new Error(`not a UF2: ${u8.length} bytes is not a multiple of 512`);
  const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const families = new Set(); let lo = 0xFFFFFFFF, hi = 0;
  const n = u8.length / 512;
  for (let i = 0; i < n; i++) {
    const o = i * 512;
    if (v.getUint32(o, true) !== 0x0A324655 || v.getUint32(o + 4, true) !== 0x9E5D5157 || v.getUint32(o + 508, true) !== 0x0AB16F30)
      throw new Error(`not a UF2: bad magic in block ${i}`);
    const flags = v.getUint32(o + 8, true), addr = v.getUint32(o + 12, true), size = v.getUint32(o + 16, true);
    if (flags & 1) continue;                                 // "not main flash": skipped by the bootloader
    if (flags & 0x2000) families.add(v.getUint32(o + 28, true));
    lo = Math.min(lo, addr); hi = Math.max(hi, addr + size);
  }
  return { blocks: n, lo, hi, families: [...families], familyNames: [...families].map((f) => NAMES[f] || '0x' + f.toString(16)) };
}

// what the drive says about itself: INFO_UF2.TXT has "Board-ID: RPI-RP2" (RP2040) or "RP2350"
export function chipOfBoardId(text) {
  const id = /Board-ID:\s*(\S+)/i.exec(text)?.[1] || '';
  if (/RPI-RP2/i.test(id)) return { id, chip: 'RP2040' };
  if (/RP2350/i.test(id)) return { id, chip: 'RP2350' };
  return { id, chip: null };
}
export function fits(chip, info) {
  if (!chip) return true;
  const want = chip === 'RP2040' ? [FAMILY.RP2040] : [FAMILY.RP2350_ARM_S, FAMILY.RP2350_RISCV, FAMILY.ABSOLUTE];
  return info.families.length === 0 || info.families.some((f) => want.includes(f));
}
