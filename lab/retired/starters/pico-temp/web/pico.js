// Raspberry Pi Pico (RP2040) flashing from the page, no driver and no tool:
//  1. rebootToBootsel(port): a 1200-baud "touch" on the running sketch's USB serial port makes the arduino-pico
//     core reset into the ROM bootloader (the RPI-RP2 drive appears). A blank board or a first flash: hold BOOTSEL
//     while plugging in.
//  2. flashUf2(bytes): the person picks the RPI-RP2 drive (File System Access API); the page writes the .uf2 into it.
//     The boot ROM flashes each block as it arrives and reboots by itself after the last: the drive disappears
//     while the browser is still closing the file, so an error at the end is expected and is how success looks.
import { check, chipOfBoardId, fits } from './uf2.js';

export const PICO_VID = 0x2e8a;       // Raspberry Pi
export const PID_BOOTSEL = 0x0003;    // RP2040 ROM (RPI-RP2 drive); RP2350 is 0x000f
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function rebootToBootsel(port) {
  await port.open({ baudRate: 1200 });
  await sleep(150);
  try { await port.close(); } catch { /* the board is already gone */ }
}

async function driveGone(dir) {
  try { for await (const _ of dir.values()) break; return false; } catch { return true; }
}

// dir: a drive handle kept from an earlier flash (storedDrive) whose readwrite permission is granted; without it the
// person picks the drive. Resolves { rebooted, dir } (keep dir with storeDrive for the next, automatic, flash).
export async function flashUf2(bytes, { dir = null, log = () => {}, onProgress = () => {} } = {}) {
  if (!dir && !('showDirectoryPicker' in window)) throw new Error('this browser cannot write to a drive (File System Access API): use Chrome or Edge on a desktop, or drag the .uf2 file onto the RPI-RP2 drive');
  const info = check(bytes);
  log(`uf2: ${info.blocks} blocks, 0x${info.lo.toString(16)}..0x${info.hi.toString(16)}, ${info.familyNames.join(', ') || 'no family id'}`);
  if (!dir) {
    try { dir = await showDirectoryPicker({ id: 'rpi-rp2', mode: 'readwrite', startIn: 'desktop' }); }
    catch (e) { if (e.name === 'AbortError') throw new Error('no drive selected'); throw e; }
  }
  let boardId = { id: '', chip: null };
  try {
    const f = await (await dir.getFileHandle('INFO_UF2.TXT')).getFile();
    boardId = chipOfBoardId(await f.text());
  } catch { throw new Error(`"${dir.name}" is not the board's drive (no INFO_UF2.TXT in it). Pick the drive called RPI-RP2 (or RP2350)`); }
  log(`drive "${dir.name}", Board-ID ${boardId.id || '?'}`);
  if (!fits(boardId.chip, info)) throw new Error(`this UF2 is for ${info.familyNames.join('/')} but the drive is a ${boardId.chip}: build for the right board`);

  onProgress({ phase: 'write', done: 0, total: bytes.length });
  let w;
  try {
    const fh = await dir.getFileHandle('emwaver.uf2', { create: true });
    w = await fh.createWritable();
    const CH = 64 * 1024;                                    // whole blocks per write
    for (let o = 0; o < bytes.length; o += CH) {
      await w.write(bytes.subarray(o, Math.min(o + CH, bytes.length)));
      onProgress({ phase: 'write', done: Math.min(o + CH, bytes.length), total: bytes.length });
    }
    await w.close();
    log('file closed; waiting for the board to reboot');
  } catch (e) {
    await sleep(1500);
    if (await driveGone(dir)) { log(`drive went away (${e.name}): the board rebooted`); return { rebooted: true, dir }; }
    throw new Error('write failed: ' + e.message);
  }
  await sleep(1500);
  return { rebooted: await driveGone(dir), dir };
}

// The RPI-RP2 drive handle, kept in IndexedDB so a later page load can write to it again. Writing needs the
// readwrite permission: queryPermission() says whether it is still granted (often only within one browser session);
// requestPermission() needs a tap.
function idb() {
  return new Promise((ok, bad) => {
    const r = indexedDB.open('emw-pico', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('h');
    r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
  });
}
export async function storeDrive(dir) {
  try { const db = await idb(); await new Promise((ok, bad) => { const t = db.transaction('h', 'readwrite'); t.objectStore('h').put(dir, location.pathname); t.oncomplete = ok; t.onerror = () => bad(t.error); }); } catch {}
}
export async function storedDrive() {
  try { const db = await idb(); return await new Promise((ok) => { const q = db.transaction('h').objectStore('h').get(location.pathname); q.onsuccess = () => ok(q.result || null); q.onerror = () => ok(null); }); } catch { return null; }
}
// Is the board's drive mounted (INFO_UF2.TXT readable through dir)? Polls for up to ms after a reboot into BOOTSEL.
export async function driveReady(dir, ms = 0) {
  const end = Date.now() + ms;
  for (;;) {
    try { await dir.getFileHandle('INFO_UF2.TXT'); return true; } catch {}
    if (Date.now() >= end) return false;
    await sleep(500);
  }
}

// after a reboot the sketch's serial port comes back as 2e8a:000a (permission is kept per board)
export async function findRunningPort(timeoutMs = 12000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const p of await navigator.serial.getPorts()) {
      const i = p.getInfo();
      if (i.usbVendorId === PICO_VID && i.usbProductId !== PID_BOOTSEL) return p;
    }
    await sleep(500);
  }
  return null;
}
