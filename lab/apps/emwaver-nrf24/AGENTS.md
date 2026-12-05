# EMWaver 2.4 GHz app (web)

An nRF24L01+ module on the EMWaver board's expansion header (CN1), in the browser: scan the 2.4 GHz band (channels
0..125 = 2400..2525 MHz, live bar chart, peak hold, Wi-Fi channels 1/6/11 marked), read and write the radio's
registers, set up the radio (channel, data rate, power, address) and send/receive packets between two EMWavers. One of
the Library's EMWaver apps (#68535): lab/apps/emwaver does IR and Sub-GHz, emwaver-gpio the header GPIO, emwaver-rfid
the RC522, this one the nRF24. Board: STM32F042, firmware 1.0.5 or newer, Web MIDI port "EMWaver". The board is
"EMWaver", never "Link".

## Wiring (CN1 pins 1-8: GND, 3.3V, PB6, PA14, SCK, MOSI, MISO, PB7)
CN1 is the nRF24L01+ module pinout, so the module plugs straight in, pin 1 on pin 1: GND 1, VCC 2 (3.3 V only),
CE 3 (PB6), CSN 4 (PA14), SCK 5, MOSI 6, MISO 7 (SPI1, shared with the CC1101), IRQ 8 (PB7, not used: STATUS is
polled).

## Firmware (lab/templates/emwaver-f042/fw/emwaver, 1.0.5)
- nRF24 op 0xA0 (Core/Inc/emw_proto.h, Core/Src/emw_nrf24.c, main.c `case EMW_OP_NRF24`):
  - INIT `A0 00 [csn ce]` -> OK status. `A0 00` = CSN PA14, CE PB6 (= `A0 00 0E 16`). Probes by writing SETUP_AW 1
    then 3 and reading each back; ERR when nothing answers (pins released, CSN pulled up). Leaves CONFIG 0x0C, CE low.
  - XFER `A0 01 n bytes[n]` -> OK rx[n]: one CSN-low SPI transaction (n 1..16), bytes[0] the command, rx[0] STATUS.
    Register read = `0x00|reg` + n dummies, write = `0x20|reg` + data; payloads `A0`/`61`, flush `E1`/`E2`, NOP `FF`.
    A payload is at most 15 bytes here (one request lane).
  - CE `A0 02 0|1|2` -> OK: low, high, or a 20 us pulse (one PTX packet). Only CE 1 leaves CE high (Listen).
  - SCAN `A0 03 passes` (0..32, 0 = 1) -> OK {126, 8}, then 8 stream frames `C2 i <16 counts>`: counts[ch] = passes
    with RPD set (carrier >= -64 dBm) on RF_CH ch. Per channel: CE low, RF_CH, CE high, 170 us, CE low, read RPD. About
    30 ms a pass; CONFIG and RF_CH are put back, CE ends low. emw.js chunked() collects the frames.
  - Every op but INIT answers ERR until an INIT found the chip.
- SPI1 stays mode 0 at 750 kHz (fine for both chips); the CC1101's CS (PA4) stays high. From 1.0.5 PA14 (SWCLK,
  pulled down after reset) is pulled up at boot so a header module is deselected while the CC1101 is probed.
- Older firmware: the shell's firmware line says so and offers the update (web/update.js, binary in web/fw/emwaver/,
  same bytes as every other EMWaver app's web/fw/emwaver/).

## Files
- web/index.html, app.js  shell (from emwaver-rfid): connection, board picker, firmware line + update, router, lock, modal.
- web/emw.js              the EMWaver app's emw.js plus OP.NRF24 and chunked() (tagged stream replies).
- web/nrf24.js            Nrf24 class: the only place nRF24 bytes are built (init, xfer, registers, ce, scan, setup,
                          send, listen/poll); REGS (name, width, meaning), RATES, POWERS.
- web/update.js, dfu.js   firmware update (DFU) from the bundled manifest, used by the firmware line and Settings.
- web/tabs/scan.js        Scan: live sweeps (Start/Stop, One sweep), canvas chart (now, peak hold, Wi-Fi 1/6/11),
                          busiest and quietest channels, "Use the quietest channel" -> Radio.
- web/tabs/radio.js       Radio: Module (INIT, pins), Channel and address (setup), Send (ack/no ack), Receive (Listen, poll 150 ms),
                          Registers (read all, write one with read-back).
- web/tabs/settings.js    theme, passes per sweep, firmware, erase app data.
Tab ids scan · radio · settings, lock owner = tab id (scanning holds 'scan', listening holds 'radio'); ctx as
lab/apps/emwaver/AGENTS.md plus nrf, nrfReady(), updater.

Self-contained (the Library copies one app folder): emw.js, dfu.js, log.js, style.css are copies from
lab/apps/emwaver/web (via emwaver-rfid). Keep them in step. Plain ES modules, no build step, no CDN.

## Rules
- The link uses auto-acknowledge on pipe 0 (TX_ADDR = RX_ADDR_P0) and dynamic payloads; both boards need the same
  channel, data rate and address. "Send only to devices you own" stays in the Send hint.
- Never leave CE high: Listen is the one state that holds it, and Stop, a scan, a send or leaving the page drop it.
- Same look as the EMWaver app: style.css tokens only, literal colours only in its two theme blocks (the chart reads
  them in scan.js palette()); hints in tooltips.
- Shots with a fake board: .vidwork/nrf24/design_shots.mjs + fakeboard.js.
