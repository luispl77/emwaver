// STK500v1 flasher (Optiboot on an Uno, ATmegaBOOT on an old Nano) over a Web Serial port.
// Writes and verifies the application flash only: no fuses, no lock bits, no EEPROM, never the bootloader.
//
//   import { parseIntelHex, flash } from './stk500.js';
//   const { data } = parseIntelHex(hexText);
//   await flash(port, data, { baudRate: 115200, onProgress: (p) => …, log: (s) => … });
//
// `port` is a SerialPort that is NOT open; flash() opens it at baudRate and closes it before returning.

export class StkError extends Error { constructor(m) { super(m); this.name = 'StkError'; } }

const INSYNC = 0x14, OK = 0x10, NOSYNC = 0x15, EOP = 0x20;
const GET_SYNC = 0x30, ENTER_PROGMODE = 0x50, LEAVE_PROGMODE = 0x51, LOAD_ADDRESS = 0x55,
  PROG_PAGE = 0x64, READ_PAGE = 0x74, READ_SIGN = 0x75;

// Signatures this flasher knows: page size in bytes, flash size in bytes.
export const PARTS = {
  '1e950f': { name: 'ATmega328P', page: 128, flash: 32768 },
  '1e9514': { name: 'ATmega328', page: 128, flash: 32768 },
  '1e9406': { name: 'ATmega168', page: 128, flash: 16384 },
  '1e940b': { name: 'ATmega168P', page: 128, flash: 16384 },
};

const hex2 = (b) => b.toString(16).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Intel HEX ----------
// Record types: 00 data, 01 end, 02 extended segment address, 04 extended linear address,
// 03/05 start address (ignored: the AVR always starts at 0). Gaps are filled with 0xFF.
export function parseIntelHex(text, maxSize = 32768) {
  const mem = new Uint8Array(maxSize).fill(0xff);
  let base = 0, end = 0, sawEof = false, records = 0;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const at = `HEX line ${i + 1}`;
    if (sawEof) throw new StkError(`${at}: data after the end-of-file record`);
    if (line[0] !== ':' || line.length < 11 || line.length % 2 === 0 || !/^:[0-9a-fA-F]+$/.test(line)) throw new StkError(`${at}: not an Intel HEX record`);
    const b = new Uint8Array((line.length - 1) / 2);
    for (let j = 0; j < b.length; j++) b[j] = parseInt(line.substr(1 + 2 * j, 2), 16);
    const n = b[0], addr = (b[1] << 8) | b[2], type = b[3];
    if (b.length !== n + 5) throw new StkError(`${at}: length byte says ${n}, record has ${b.length - 5}`);
    if (b.reduce((s, x) => (s + x) & 0xff, 0) !== 0) throw new StkError(`${at}: bad checksum`);
    records++;
    if (type === 0x00) {
      const a = base + addr;
      if (a + n > maxSize) throw new StkError(`${at}: data at 0x${a.toString(16)} is past the end of flash (0x${maxSize.toString(16)})`);
      mem.set(b.subarray(4, 4 + n), a);
      end = Math.max(end, a + n);
    } else if (type === 0x01) sawEof = true;
    else if (type === 0x02) base = ((b[4] << 8) | b[5]) * 16;
    else if (type === 0x04) base = ((b[4] << 8) | b[5]) * 65536;
    else if (type === 0x03 || type === 0x05) { /* start address: not used on AVR */ }
    else throw new StkError(`${at}: unsupported record type 0x${hex2(type)}`);
  }
  if (!sawEof) throw new StkError('HEX file has no end-of-file record (truncated?)');
  if (!end) throw new StkError('HEX file has no data');
  return { data: mem.slice(0, end), records };
}

// ---------- byte pipe with timeouts ----------
class Wire {
  constructor(port) {
    this.port = port; this.buf = []; this.wake = null; this.closed = false;
    this.reader = port.readable.getReader();
    this.pumping = this.pump();
  }
  async pump() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        for (const x of value) this.buf.push(x);
        if (this.wake) this.wake();
      }
    } catch (e) { this.error = e; }
    this.closed = true; if (this.wake) this.wake();
  }
  clear() { this.buf.length = 0; }
  async write(bytes) {
    const w = this.port.writable.getWriter();
    try { await w.write(bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes)); } finally { w.releaseLock(); }
  }
  async read(n, ms, what) {
    const end = Date.now() + ms;
    while (this.buf.length < n) {
      if (this.closed) throw new StkError(`serial port closed while waiting for the reply to ${what}`);
      const left = end - Date.now();
      if (left <= 0) throw new StkError(`no reply to ${what} within ${ms} ms (got ${this.buf.length} of ${n} bytes)`);
      await new Promise((r) => { const t = setTimeout(r, left); this.wake = () => { clearTimeout(t); this.wake = null; r(); }; });
    }
    return Uint8Array.from(this.buf.splice(0, n));
  }
  async close() {
    try { await this.reader.cancel(); } catch {}
    await this.pumping;
    try { this.reader.releaseLock(); } catch {}
  }
}

// One command: write it, expect INSYNC, nData bytes, OK.
async function cmd(wire, bytes, what, nData = 0, ms = 500) {
  await wire.write(bytes);
  const s = await wire.read(1, ms, what);
  if (s[0] === NOSYNC) throw new StkError(`${what}: bootloader answered NOSYNC (0x15) — it lost the command framing`);
  if (s[0] !== INSYNC) throw new StkError(`${what}: expected INSYNC 0x14, got 0x${hex2(s[0])} — wrong baud rate or not a STK500v1 bootloader?`);
  const data = await wire.read(nData + 1, ms, what);
  if (data[nData] !== OK) throw new StkError(`${what}: expected OK 0x10, got 0x${hex2(data[nData])}`);
  return data.subarray(0, nData);
}

async function sync(wire, attempts, log) {
  for (let i = 1; i <= attempts; i++) {
    wire.clear();
    await wire.write([GET_SYNC, EOP]);
    try {
      const r = await wire.read(2, 200, 'GET_SYNC');
      if (r[0] === INSYNC && r[1] === OK) {
        await sleep(20); wire.clear();                       // drop answers to earlier attempts
        await cmd(wire, [GET_SYNC, EOP], 'GET_SYNC', 0, 300);  // and prove the framing once more
        log(`in sync after ${i} attempt${i > 1 ? 's' : ''}`);
        return;
      }
    } catch (e) { if (!(e instanceof StkError)) throw e; }
    await sleep(50);
  }
  throw new StkError(`no answer from the bootloader after ${attempts} GET_SYNC attempts — check the baud rate (Uno 115200, old Nano 57600), the port, or press RESET just before Flash`);
}

// Reset into the bootloader: DTR/RTS low → 250 ms → high (the auto-reset capacitor pulses RESET).
export async function resetBoard(port) {
  await port.setSignals({ dataTerminalReady: false, requestToSend: false });
  await sleep(250);
  await port.setSignals({ dataTerminalReady: true, requestToSend: true });
  await sleep(50);
}

export async function flash(port, image, { baudRate = 115200, onProgress = () => {}, log = () => {}, syncAttempts = 12, verify = true, maxSize } = {}) {
  if (!(image instanceof Uint8Array) || !image.length) throw new StkError('nothing to flash');
  await port.open({ baudRate });
  let wire = null;
  try {
    log(`port open at ${baudRate} baud; resetting the board`);
    await resetBoard(port);
    wire = new Wire(port);
    await sync(wire, syncAttempts, log);

    const sig = await cmd(wire, [READ_SIGN, EOP], 'READ_SIGN', 3);
    const sigHex = Array.from(sig, hex2).join('');
    const part = PARTS[sigHex];
    if (!part) throw new StkError(`unknown chip signature ${sigHex}: this flasher only knows ${Object.values(PARTS).map((p) => p.name).join(', ')}`);
    log(`chip ${part.name} (signature ${sigHex})`);
    const limit = maxSize || part.flash;
    if (image.length > limit) throw new StkError(`image is ${image.length} bytes, more than the ${limit} bytes available below the bootloader`);

    await cmd(wire, [ENTER_PROGMODE, EOP], 'ENTER_PROGMODE');
    const P = part.page, pages = Math.ceil(image.length / P), total = pages * (verify ? 2 : 1);
    let done = 0;
    const page = (i) => { const p = new Uint8Array(P).fill(0xff); p.set(image.subarray(i * P, (i + 1) * P)); return p; };
    const loadAddr = (byteAddr, what) => { const w = byteAddr >> 1; return cmd(wire, [LOAD_ADDRESS, w & 0xff, (w >> 8) & 0xff, EOP], what); };

    for (let i = 0; i < pages; i++) {
      const a = i * P;
      await loadAddr(a, `LOAD_ADDRESS 0x${a.toString(16)}`);
      const pkt = new Uint8Array(5 + P);
      pkt.set([PROG_PAGE, P >> 8, P & 0xff, 0x46]); pkt.set(page(i), 4); pkt[4 + P] = EOP;
      await cmd(wire, pkt, `PROG_PAGE 0x${a.toString(16)}`, 0, 1000);
      onProgress({ phase: 'write', done: ++done, total });
    }
    log(`wrote ${image.length} bytes in ${pages} pages of ${P}`);

    if (verify) {
      for (let i = 0; i < pages; i++) {
        const a = i * P;
        await loadAddr(a, `LOAD_ADDRESS 0x${a.toString(16)}`);
        const got = await cmd(wire, [READ_PAGE, P >> 8, P & 0xff, 0x46, EOP], `READ_PAGE 0x${a.toString(16)}`, P, 1000);
        const want = page(i);
        for (let j = 0; j < P; j++) {
          if (got[j] !== want[j]) throw new StkError(`verify failed at 0x${(a + j).toString(16)}: wrote 0x${hex2(want[j])}, read 0x${hex2(got[j])}`);
        }
        onProgress({ phase: 'verify', done: ++done, total });
      }
      log('verified: flash matches the image');
    }

    await cmd(wire, [LEAVE_PROGMODE, EOP], 'LEAVE_PROGMODE');
    log('left programming mode; the sketch starts');
    return { part: part.name, bytes: image.length, pages, verified: verify };
  } finally {
    if (wire) await wire.close();
    try { await port.close(); } catch {}
  }
}
