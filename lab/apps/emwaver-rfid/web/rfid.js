// The RC522 (MFRC522) on the EMWaver board, through the firmware's RFID opcode group (fw Core/Inc/emw_proto.h,
// EMW_OP_RFID 0x90; Core/Src/emw_mfrc522.c). Firmware 1.0.4 or newer: INIT takes the reader's NSS and RST pins.
//
//   INIT   90 00 cs rst          -> OK version (0x91 / 0x92 / 0xB2), ERR when nothing answers. cs, rst encoded
//                                   PA0-15 = 0-15, PB0-15 = 16-31 (WIRING below): a stock RC522 module in the side
//                                   header U4 (1x8) is 90 00 0D 16 (NSS PA13 = U4-8, RST PB6 = U4-2); a module wired by
//                                   jumpers to CN1 is 90 00 16 17 (NSS PB6 = pin 3, RST PB7 = pin 8). INIT switches the
//                                   antenna field on.
//   FIELD  90 01 on              -> OK
//   SELECT 90 02                 -> OK atqa[2] uid[4] sak       (wakes the card, anticollision, select)
//   READ   90 03 block kt key[6] -> OK data[16]                 (select, authenticate, read, halt: self-contained)
//   STAGE  90 04 data[16]        -> OK                          (the next WRITE's data: it does not fit one request)
//   WRITE  90 05 block kt key[6] -> OK                          (select, authenticate, write the staged block, halt)
// kt: 0x60 key A, 0x61 key B. An ERR of SELECT/READ/WRITE carries one byte, the driver's status (STATUS below).
// SCK/MOSI/MISO are SPI1, shared with the CC1101 (its CS, PA4, stays high meanwhile; the firmware sees to it).
import { OP, STATUS_OK, STATUS_ERR, EmwError } from './emw.js';

export const SUB = { INIT: 0x00, FIELD: 0x01, SELECT: 0x02, READ: 0x03, STAGE: 0x04, WRITE: 0x05 };
// The two ways an RC522 is wired (Settings > Reader wiring). `side`: a stock 8-pin RC522 module plugs straight into U4,
// the 1x8 header on the board's side edge (U4: 1 3.3V, 2 PB6, 3 GND, 4 PB7, 5 MISO, 6 MOSI, 7 SCK, 8 PA13). PA13 (SWDIO)
// is pulled up at reset, so the module's NSS is high while the CC1101 is probed on the same bus: 1.0.4 is enough.
// `jumpers`: a loose module on jumper wires to the 2x4 header CN1.
export const WIRING = {
  side: { cs: 13, rst: 22, fw: '1.0.4', title: 'RC522 on the side header (1x8)', pins: 'NSS PA13 (pin 8), RST PB6 (pin 2)' },
  jumpers: { cs: 22, rst: 23, fw: '1.0.4', title: 'Wired by jumpers (CS PB6, RST PB7)', pins: 'NSS PB6 (pin 3), RST PB7 (pin 8)' },
};
export const wiringOf = (id) => WIRING[id] || WIRING.side;
export const FW_RFID = '1.0.4';   // the oldest firmware with pin-select INIT (both wirings)
export const KEY_A = 0x60, KEY_B = 0x61;
// mfrc522_status_t (emw_mfrc522.h)
export const STATUS = { 1: 'No card answered', 2: 'Protocol or collision error (one card at a time)', 3: 'The UID check byte did not match',
  4: 'A 7- or 10-byte UID: not supported', 5: 'Authentication failed: wrong key', 6: 'The card refused the command' };
export const NOTAG = 1, AUTH = 5;

const vnum = (v) => (Array.isArray(v) ? v : String(v || '').split('.').map(Number)).slice(0, 3).reduce((a, x) => a * 256 + (Number(x) || 0), 0);
export const fwAtLeast = (info, want) => !!info && vnum(info.version || info.versionText) >= vnum(want);

// Reader chip from VersionReg (0x37).
export function chipName(v) {
  return v === 0x91 ? 'MFRC522 v1.0' : v === 0x92 ? 'MFRC522 v2.0' : v === 0xb2 ? 'MFRC522-compatible' : 'unknown';
}

export class RfidError extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

export class Rfid extends EventTarget {
  constructor(emw, wiring = () => 'side') {
    super();
    this.emw = emw;
    this.wiring = wiring;   // () -> a WIRING id, read at every INIT
    this.version = null;   // VersionReg after a good INIT, 0 after a failed one, null before any
    this.field = false;
    emw.addEventListener('change', () => { if (!emw.ready && this.version !== null) { this.version = null; this.field = false; this._emit(); } });
  }
  get found() { return !!this.version; }
  _emit() { this.dispatchEvent(new Event('change')); }

  async req(sub, ...args) {
    const r = await this.emw.request([OP.RFID, sub, ...args], { timeout: 1500 });
    if (r[0] === STATUS_OK) return r.subarray(1);
    if (r[0] === STATUS_ERR) throw new RfidError(STATUS[r[1]] || 'The board refused the command.', r[1] || 0);
    throw new EmwError('Unexpected status 0x' + r[0].toString(16), 'status');
  }

  async init() {
    try {
      const w = wiringOf(this.wiring());
      const p = await this.req(SUB.INIT, w.cs, w.rst);
      this.version = p[0]; this.field = true;
      return p[0];
    } catch (e) {
      if (e instanceof RfidError) { this.version = 0; this.field = false; this._emit(); throw new RfidError('No reader found', 0); }
      throw e;
    } finally { this._emit(); }
  }
  // INIT once per connection, before the first card command.
  async ensure() { if (!this.found) await this.init(); }
  // The wiring changed: the next command INITs again on the new pins.
  forget() { if (this.version !== null) { this.version = null; this.field = false; this._emit(); } }

  async setField(on) { await this.ensure(); await this.req(SUB.FIELD, on ? 1 : 0); this.field = !!on; this._emit(); }

  async select() {
    await this.ensure();
    const p = await this.req(SUB.SELECT);
    return { atqa: [p[0], p[1]], uid: [p[2], p[3], p[4], p[5]], sak: p[6] };
  }

  async read(block, kt, key) {
    await this.ensure();
    return Uint8Array.from((await this.req(SUB.READ, block, kt, ...key)).subarray(0, 16));
  }

  async write(block, kt, key, data) {
    await this.ensure();
    if (data.length !== 16) throw new RfidError('A block is 16 bytes.');
    await this.req(SUB.STAGE, ...data);
    await this.req(SUB.WRITE, block, kt, ...key);
  }
}
