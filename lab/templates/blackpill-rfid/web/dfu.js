// STM32 ROM DFU (DfuSe) over WebUSB. Ported from emwaver web/lib/emwaver/dfu.ts and adapted
// for the F4 family: sector erase (no mass erase) driven by the memory map the bootloader reports.
// Only the "Internal Flash" alternate is ever used - option bytes / OTP alternates are never touched.

export const DFU_VID = 0x0483;
export const DFU_PID = 0xdf11;
export const FLASH_BASE = 0x08000000;

const DNLOAD = 0x01, UPLOAD = 0x02, GETSTATUS = 0x03, CLRSTATUS = 0x04, ABORT = 0x06;
const ST_DNBUSY = 4, ST_MANIFEST = 7, ST_ERROR = 10;
const CMD_SET_ADDRESS = 0x21, CMD_ERASE = 0x41;
const BLOCK = 2048;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class DfuError extends Error {}

export const webusbAvailable = () => 'usb' in navigator;

export function requestDfuDevice() {
  return navigator.usb.requestDevice({ filters: [{ vendorId: DFU_VID, productId: DFU_PID }] });
}

export async function grantedDfuDevices() {
  const all = await navigator.usb.getDevices();
  return all.filter((d) => d.vendorId === DFU_VID && d.productId === DFU_PID);
}

// "@Internal Flash  /0x08000000/04*016Kg,01*064Kg,03*128Kg" -> [{start,size}, ...]
export function parseMemoryMap(name) {
  const m = /\/0x([0-9a-fA-F]+)\/(.+)$/.exec(name || '');
  if (!m) return null;
  let addr = parseInt(m[1], 16);
  const sectors = [];
  for (const part of m[2].split(',')) {
    const g = /^(\d+)\*(\d+)([KM ]?)/.exec(part.trim());
    if (!g) return null;
    const size = parseInt(g[2], 10) * (g[3] === 'K' ? 1024 : g[3] === 'M' ? 1048576 : 1);
    for (let i = 0; i < parseInt(g[1], 10); i++) { sectors.push({ start: addr, size }); addr += size; }
  }
  return sectors;
}

// STM32F411 fallback if the string cannot be read: 4x16K, 1x64K, 3x128K.
function defaultMap() {
  const s = []; let a = FLASH_BASE;
  for (const sz of [16, 16, 16, 16, 64, 128, 128, 128]) { s.push({ start: a, size: sz * 1024 }); a += sz * 1024; }
  return s;
}

export class DfuSession {
  constructor(device, ifaceNumber, altSetting, sectors) {
    this.dev = device; this.itf = ifaceNumber; this.alt = altSetting; this.sectors = sectors;
  }

  static async open(device) {
    await device.open();
    if (device.configuration === null) await device.selectConfiguration(1);
    let found = null;
    for (const cfg of device.configurations) {
      for (const itf of cfg.interfaces) {
        for (const alt of itf.alternates) {
          if (alt.interfaceClass === 0xfe && alt.interfaceSubclass === 0x01 && /internal flash/i.test(alt.interfaceName || '')) {
            found = { itf: itf.interfaceNumber, alt: alt.alternateSetting, name: alt.interfaceName };
          }
        }
      }
    }
    if (!found) {
      // names unreadable: alternate 0 of the first DFU interface is Internal Flash on STM32 ROM DFU
      for (const cfg of device.configurations)
        for (const itf of cfg.interfaces)
          for (const alt of itf.alternates)
            if (!found && alt.interfaceClass === 0xfe && alt.interfaceSubclass === 0x01 && alt.alternateSetting === 0)
              found = { itf: itf.interfaceNumber, alt: 0, name: alt.interfaceName || '' };
    }
    if (!found) throw new DfuError('No DFU interface on this device.');
    await device.claimInterface(found.itf);
    await device.selectAlternateInterface(found.itf, found.alt);
    const sectors = parseMemoryMap(found.name) || defaultMap();
    const s = new DfuSession(device, found.itf, found.alt, sectors);
    s.name = found.name;
    const st = await s.status();
    if (st.state === ST_ERROR) await s.clear();
    return s;
  }

  async close() {
    try { await this.dev.releaseInterface(this.itf); } catch {}
    try { await this.dev.close(); } catch {}
  }

  async status() {
    const r = await this.dev.controlTransferIn({ requestType: 'class', recipient: 'interface', request: GETSTATUS, value: 0, index: this.itf }, 6);
    if (r.status !== 'ok' || !r.data || r.data.byteLength < 6) throw new DfuError('No DFU status from the device.');
    const d = r.data;
    return { status: d.getUint8(0), poll: d.getUint8(1) | (d.getUint8(2) << 8) | (d.getUint8(3) << 16), state: d.getUint8(4) };
  }

  async clear() {
    await this.dev.controlTransferOut({ requestType: 'class', recipient: 'interface', request: CLRSTATUS, value: 0, index: this.itf });
  }

  async abort() {
    await this.dev.controlTransferOut({ requestType: 'class', recipient: 'interface', request: ABORT, value: 0, index: this.itf });
  }

  async dnload(block, data) {
    const r = await this.dev.controlTransferOut({ requestType: 'class', recipient: 'interface', request: DNLOAD, value: block, index: this.itf }, data);
    if (r.status !== 'ok') throw new DfuError(`DNLOAD to block ${block} rejected.`);
  }

  // GETSTATUS until the device leaves dnBUSY (sleeping bwPollTimeout between polls).
  async idle(what) {
    const deadline = Date.now() + 60000;
    let s = await this.status();
    while (s.state === ST_DNBUSY || s.state === ST_MANIFEST) {
      if (Date.now() > deadline) throw new DfuError(`Still busy after ${what}.`);
      await sleep(Math.max(s.poll, 5));
      s = await this.status();
    }
    if (s.state === ST_ERROR || s.status !== 0) {
      try { await this.clear(); } catch {}
      throw new DfuError(`Device error ${s.status} during ${what}.`);
    }
  }

  async setAddress(addr) {
    await this.dnload(0, Uint8Array.of(CMD_SET_ADDRESS, addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, (addr >>> 24) & 255));
    await this.idle('set address');
  }

  async eraseSector(addr) {
    await this.dnload(0, Uint8Array.of(CMD_ERASE, addr & 255, (addr >> 8) & 255, (addr >> 16) & 255, (addr >>> 24) & 255));
    await this.idle('erase');
  }

  async readBlock(i, len) {
    try {
      const r = await this.dev.controlTransferIn({ requestType: 'class', recipient: 'interface', request: UPLOAD, value: 2 + i, index: this.itf }, len);
      if (r.status !== 'ok' || !r.data) return null;
      return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength);
    } catch { return null; }
  }

  async leave() {
    try { await this.setAddress(FLASH_BASE); } catch {}
    try { await this.dnload(0, undefined); await this.status(); } catch { /* the board reset: that is success */ }
  }
}

// Erase only the sectors the image covers, write, verify, reset into the application.
export async function flash(device, fw, onProgress = () => {}, log = () => {}) {
  const s = await DfuSession.open(device);
  try {
    log(`DFU memory: ${s.name || '(unnamed)'}`);
    const end = FLASH_BASE + fw.byteLength;
    const last = s.sectors[s.sectors.length - 1];
    if (end > last.start + last.size) throw new DfuError('Image is larger than the flash.');
    const toErase = s.sectors.filter((x) => x.start < end && x.start + x.size > FLASH_BASE);
    let n = 0;
    for (const sec of toErase) {
      onProgress({ phase: 'erase', done: n, total: toErase.length });
      log(`erase sector @0x${sec.start.toString(16)} (${sec.size / 1024} KB)`);
      await s.eraseSector(sec.start);
      n++;
    }
    await s.setAddress(FLASH_BASE);
    const blocks = Math.ceil(fw.byteLength / BLOCK);
    for (let i = 0; i < blocks; i++) {
      const chunk = fw.subarray(i * BLOCK, Math.min((i + 1) * BLOCK, fw.byteLength));
      await s.dnload(2 + i, chunk);
      await s.idle('write');
      onProgress({ phase: 'write', done: i + 1, total: blocks });
    }
    log(`wrote ${fw.byteLength} bytes`);
    let verified = true;
    await s.abort();
    await s.setAddress(FLASH_BASE);
    for (let i = 0; i < blocks; i++) {
      const exp = fw.subarray(i * BLOCK, Math.min((i + 1) * BLOCK, fw.byteLength));
      const got = await s.readBlock(i, exp.byteLength);
      if (!got) { verified = false; log('read-back not supported by this bootloader: not verified'); break; }
      for (let k = 0; k < exp.byteLength; k++)
        if (got[k] !== exp[k]) throw new DfuError(`Verify failed at 0x${(FLASH_BASE + i * BLOCK + k).toString(16)}`);
      onProgress({ phase: 'verify', done: i + 1, total: blocks });
    }
    if (verified) log('verified');
    await s.leave();
    return { verified };
  } finally {
    await s.close();
  }
}
