# EMWaver RFID app (web)

An RC522 (MFRC522) reader module on the EMWaver board's side header (U4), in the browser: find the reader, read a
MIFARE Classic card (UID, one block, the whole 1K), export the dump (JSON, .mfd), write a block. One of the Library's
EMWaver apps (#68535): the main EMWaver app (lab/apps/emwaver) does IR and Sub-GHz, emwaver-gpio the header GPIO, this one
the RC522 module. Board: STM32F042, firmware 1.0.4 or newer, Web MIDI port "EMWaver".

## Wiring
Two wirings, picked in Settings > Reader wiring (settings.wiring; rfid.js WIRING, reader.js TO draws it):
- `side` (default): a stock 8-pin RC522 module (SDA, SCK, MOSI, MISO, IRQ, GND, RST, 3.3V) plugs straight into U4, the
  1x8 right-angle female header on the board's side edge. U4 pins 1-8: 3.3V, PB6, GND, PB7, MISO, MOSI, SCK, PA13, so the
  module sits turned with its 3.3V end at pin 1: 3.3V -> U4-1, RST -> U4-2 (PB6), GND -> U4-3, IRQ -> U4-4 (PB7, not
  used: the firmware polls), MISO -> U4-5, MOSI -> U4-6, SCK -> U4-7 (the CC1101's SPI1 bus), SDA/NSS -> U4-8 (PA13).
  INIT `90 00 0D 16`. Firmware 1.0.4 is enough: PA13 (SWDIO) has a pull-up at reset, so the module's NSS is high
  while the CC1101 is probed.
- `jumpers`: a loose RC522 module on jumper wires to the 2x4 header CN1 (pins 1-8: GND, 3.3V, PB6, PA14, SCK, MOSI,
  MISO, PB7): SDA(NSS) -> CN1-3 PB6, RST -> CN1-8 PB7, SCK/MOSI/MISO -> CN1-5/6/7, 3.3V -> CN1-2, GND -> CN1-1,
  IRQ not connected. INIT `90 00 16 17`, firmware 1.0.4.
A stored setting `header` (an earlier, made-up module on CN1) is read as `side` (app.js, on load).
Never 5 V. Changing the wiring forgets the reader (rfid.forget()): the next command INITs on the new pins, and the
firmware releases the old pins first.

## Firmware (lab/templates/emwaver-f042/fw/emwaver; the bundled build is 1.0.5)
- RFID op 0x90, subs INIT 00, FIELD 01, SELECT 02, READ 03, STAGE 04, WRITE 05 (Core/Inc/emw_proto.h).
- INIT with pins: `90 00 0D 16` = NSS PA13 (13), RST PB6 (22), the side header; `90 00 16 17` = NSS PB6 (22),
  RST PB7 (23), the jumper wiring. `90 00` alone re-inits on the pins in use (PA4/PA3 from
  boot, the RFID Waver wiring). The firmware refuses cs == rst, pins above PB15, and PA2-PA7 while a CC1101 answers.
- SPI is shared with the CC1101: its CS (PA4) stays high and its SO is 3-state (IOCFG1 0x2E); SPI1 is fixed mode 0,
  750 kHz, so nothing is reconfigured between the two chips.
- 1.0.3 has no pin-select INIT: the app shows the firmware line (ctx.fwNeeded() for
  the chosen wiring) and offers the update (web/update.js, the EMWaver app's
  DFU flow, binary in web/fw/emwaver/, same bytes as lab/apps/emwaver/web/fw/emwaver/).
- ERR payload = mfrc522_status_t: 1 no card, 2 protocol, 3 UID check, 4 unsupported, 5 auth, 6 NAK (web/rfid.js STATUS).

## Files
- web/index.html, app.js  shell (from emwaver-gpio): connection, board picker, firmware line + update, router, lock, modal.
- web/rfid.js             Rfid class: the only place RFID bytes are built (init/field/select/read/write).
- web/mifare.js           hex helpers, card type from SAK, trailer + access-bit checks, dump model, .mfd export.
- web/update.js           firmware update (DFU) from the bundled manifest, used by the firmware line and Settings.
- web/tabs/reader.js      Reader: wiring drawing, Find reader, chip version, RF field.
- web/tabs/card.js        Card: read UID, auto-read, read a block, dump 1K (stoppable), export.
- web/tabs/write.js       Write: one block, confirm before writing, read-back compare.
- web/tabs/key.js         shared key (hex + Key A/B), saved and synced between tabs.
- web/tabs/settings.js    theme, auto-read pace, firmware, erase app data.
Tab ids reader · card · write · settings, lock owner = tab id; ctx as lab/apps/emwaver/AGENTS.md plus rfid, rfidReady(), updater.

Self-contained (the Library copies one app folder): emw.js, dfu.js, log.js, style.css are copies from
lab/apps/emwaver/web (style.css via emwaver-gpio). Keep them in step. Plain ES modules, no build step, no CDN.

## Rules
- Never WRITE without the confirm dialog; never to a sector trailer unless "Allow sector trailer writes" is ticked and
  the access bits check out (a bad trailer locks the sector for good). Block 0 is read-only on genuine cards.
- Same look as the EMWaver app: style.css tokens only, literal colours only in its two theme blocks; hints in tooltips.
- Shots with a fake board: .vidwork/rfid/design_shots.mjs + fakeboard.js.
