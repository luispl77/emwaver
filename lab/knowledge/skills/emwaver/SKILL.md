---
name: emwaver
description: The EMWaver board (STM32F042G6U6 + E07-400M10S CC1101-class 433 MHz radio + IR, USB-C), the one board EMWaver builds for (the older F042 boards it shares its firmware with are covered too) — a page-only app over USB-MIDI on the stock firmware first; firmware changes compiled here with arm-none-eabi-gcc and make, flashed from the page over WebUSB ROM DFU. Read before any work on an EMWaver board.
---

# The EMWaver board in the lab

The EMWaver board is the one EMWaver builds for: STM32F042G6U6 (48 MHz, native USB on USB-C), an EBYTE
E07-400M10S CC1101-class 433 MHz radio with its antenna (PA2 GDO0, PA3 GDO2, PA4 NSS, PA5 SCK, PA6 MISO, PA7 MOSI),
an IR receiver on PA0 (`IR_RX`) and an IR LED driver on PA1 (`IR_TX`), PB6/PB7 exposed where routed, and an onboard
boot/DFU switch (BOOT0). It talks USB-MIDI and is updated over WebUSB ROM DFU. Its README, schematic and pinout are in
`/src/emwaver/hardware/emwaver-link/`. The older F042 boards (EMWaver Core, ISM Waver, Infrared Waver, GPIO Waver +
RFID Waver) run the same firmware and are in the table at the end, for people who already have one.

**Start from the template:** `/src/emwaver/lab/templates/emwaver-f042/`. A working starter: connects over Web MIDI,
shows board, firmware and chip ID, one live control (433.92 MHz signal level on radio boards, receive only), a log, and
the firmware update over WebUSB ROM DFU, shown only when the image in the app differs from the board's version.
`web/emw.js` (protocol driver), `web/dfu.js` (F042 ROM DFU), `web/timings.js` (pulse lists) and `web/log.js` are
tested copies: use them as they are. Copy the template into `<app>/`, keep what the app needs, build the person's
controls in `web/app.js`. Your folder holds all the person's apps; every path below is inside `<app>/`.

Every EMWaver board is the same MCU running **one firmware** (1.0.3). The firmware tells the boards apart at boot and
answers `BOARD_GET` with a slug: `emwaver` (merged board), `ism-waver`, `infrared-waver` or `rfid-waver`. Read
`emw.info.board` after connecting and adapt the page to it; never ask the person which board when the slug says it.

## 1. First choice: a page-only app on the stock firmware

Most projects need no firmware change. The board speaks a fixed binary protocol (`fw/emwaver/Core/Inc/emw_proto.h`,
dispatched in the `switch (opcode)` of `fw/emwaver/Core/Src/main.c`). What the stock firmware does:

- **Core:** `VERSION` 0x01 -> [major, minor, patch]; `RESET` 0x02; `NAME_GET`/`NAME_SET` 0x04/0x05 (up to 16 bytes
  per set, kept in the last flash page); `ENTER_DFU` 0x06 (section 3); `HARDWARE_UID_GET` 0x08 (96-bit chip ID, for
  display only, never as a licence or ownership check); `BOARD_GET` 0x09.
- **CC1101 radio, 0x50** (`emwaver`, `ism-waver`; ERR elsewhere): `INIT` (partnum, version), `READ`/`WRITE`
  register, `STROBE`, `READ_ALL` (69-byte snapshot over the stream lane), `GET_RF` (decoded frequency, data rate,
  bandwidth, deviation, modulation, power, MARCSTATE), `SET_FREQ`, `SET_MOD` (2-FSK, GFSK, ASK/OOK, 4-FSK, MSK),
  `SET_DRATE`, `SET_BW`, `SET_DEV`, `SET_POWER` (index 0..7 = -30..+10 dBm), `PRESET` (OOK_RX, OOK_TX, PKT_RX,
  PKT_TX, IDLE), `PKT_SEND` (up to 14 bytes), `PKT_RECV` (len, RSSI, LQI, payload), `GDO_ASYNC`, `GDO0_DRIVE`.
  A preset resets the radio to 433.92 MHz / 100 kbps / ASK: apply the person's settings after it, never before.
  RSSI: `emw.rssi()` (register 0x34) once the radio is in RX.
- **Sampler, 0x60:** `START (pin, tickUs)` streams a 1-bit trace of any PA/PB pin (min 5 µs per sample, 18 bytes
  per frame; input with pull-down, no pull on PA1), `STOP`. `emw.sampleStart/sampleStop`. This is also the only way
  to read a pin level on the stock firmware.
- **PWM, 0x70:** `FREQ (u32 Hz)`, `WRITE (pin, u16 duty 0..4095, u32 Hz)`, `STOP (pin)`. Routes: TIM2 on PA0, PA1,
  PA2 (and PA5), TIM14 on PA4, TIM16 on PA6/PB8 (PB6 complement), TIM17 on PA7 (PB7 complement); PA3 is not
  routable (TIM3 is the sampler's tick). `duty 0` drives the pin low and `4095` high as a plain push-pull output:
  that is the stock **digital output**. Never on PA5/PA6/PA7 on a board whose SPI is in use (radio, RFID), PB8 is
  BOOT0. There is no `emw.js` wrapper: `emw.call([0x70, 1, pin, d & 255, d >> 8, ...u32le(hz)])`.
- **Transmit, 0x80:** `START (pin 0..3 = PA0..PA3, duty %, u32 carrier Hz, tickUs)` replays a captured bit
  stream, credit-paced, gating a TIM2 carrier: raw OOK replay and IR. `emw.replay(bytes, …)`;
  IR from a signed-µs pulse list: `emw.sendPulses(pulses, { pin, carrierHz: 38000, tickUs: 10, toBytes: Timings.toBytes })`.
  **Send at tickUs 10, not 5** (measured board to board, 5 Dec 2026): at 5 µs the stream cannot keep up and marks come
  out split or stretched (IR stops decoding, 433 frames break); at 10 µs every frame decodes. Sample at 5 µs if you
  like, but resample to 10 µs before replaying (`Timings.toBytes(Timings.fromBytes(bytes, 5), 10, n)`).
- **RFID, 0x90** (`rfid-waver`; ERR elsewhere): `INIT` (MFRC522 version), `FIELD`, `SELECT` (ATQA, 4-byte UID, SAK),
  `READ (block, keyType 0x60|0x61, key[6])` -> 16 bytes, `STAGE (data[16])` then `WRITE (block, keyType, key[6])`.
  MIFARE Classic, 4-byte UIDs. ERR carries a code in payload byte 0 (1 no card, 2 protocol, 3 UID check,
  4 7/10-byte UID, 5 auth failed, 6 card NAK): use `emw.request([...])` to see it (`call` drops it). Full screen
  spec and dump format: `/src/emwaver/docs/rfid-gpio-waver.md`.
- **Not in the stock firmware:** generic GPIO read/write, ADC, UART, I2C, generic SPI (removed with the script
  engine), driving PB0 (the ISM Waver's 315/433 switch), Gen1a magic-card commands. These need a firmware change.

**Transport rules** (`emw.js` keeps them; keep them if you go around it): one frame = one 48-byte SysEx
(`F0 7D 'E' 'M' 'W' <42 packed bytes> F7`) in one `output.send()` = one 64-byte USB transfer; anything else is
dropped by the firmware. One command in flight: the firmware holds one pending request and drops a second, so every
call goes through `emw.js`'s queue. Request lane 18 bytes `[opcode, args…]`, response `[0x80 OK | 0x81 ERR, up to
17 bytes]`.

**Where it runs:** Web MIDI with SysEx — Chrome or Edge on a computer, Chrome on Android. Port name "EMWaver"
(USB 0483:5740 while running). `app.json` `"device": {"midi": [{"name": "EMWaver"}], "usb": [{"vendorId": 1155, "productId": 57105}]}`: the Lab's
Connect board asks for MIDI (the default for a MIDI board); `usb` is only the DFU bootloader's picker filter, used when
the page asks for it during an update. The page posts `{type:'emw-need-device', kind:'midi'|'usb', why}` when it lacks
one and reconnects on `emw-granted`.
iPhone: only inside the EMWaver iPhone app, which sets `window.emwNative` and gives pages Web MIDI over Core MIDI (no
WebUSB, so no updates there). It is not in the App Store build yet: do not promise iPhone use. With neither Web MIDI
nor WebUSB the page says so (the template does) and you tell the person, in one line, to open the app in Chrome or
Edge on a computer or Chrome on Android with the board plugged in there.

## 2. Firmware changes, only when the stock protocol cannot do the job

- Source: `fw/emwaver/` (a copy of `stm/emwaver-firmware` 1.0.3). Add an opcode to `Core/Inc/emw_proto.h`, handle
  it in the `switch (opcode)` in `Core/Src/main.c`, answer with `command_send_ok(buf, len)` /
  `command_send_err(NULL)` (17-byte payload at most), and add the call to `web/app.js` with `emw.call([...])`.
- `cd <app>/fw/emwaver && make`: `arm-none-eabi-gcc` (`-mcpu=cortex-m0 -mthumb`) builds `build/emwaver.bin`, copies
  it to `<app>/web/fw/emwaver/emwaver.bin` with a fresh `manifest.json` (size, SHA-256, version), and prints the
  budget. ST's HAL and CMSIS are fetched pinned by `vendor.sh` into `vendor/` the first time (`cmsis_device_f0`
  v2.3.7, `stm32f0xx_hal_driver` v1.7.7, `cmsis_core` v5.4.0_cm0); `vendor/` and `build/` never go into a template.
  The stock source built this way is byte-identical to the released 1.0.3 image.
- **Bump `EMWAVER_FIRMWARE_VERSION_*` in `Core/Src/main.c` with every build that changes behaviour.** The page offers
  the update only when the board's `VERSION` differs from the manifest's.
- **The budget is the hard limit.** 32 KB flash, but the last 1 KB page (0x08007C00) is the device name, so the
  image must stay under 31,744 bytes (`make` fails past it); 6 KB RAM. Stock uses 28,828 bytes of flash (about
  2.9 KB free) and 4,920 of RAM. A small opcode fits; anything bigger means removing a feature the person's board
  does not use, and saying which: the RFID driver (`emw_mfrc522.c` and the 0x90 case, about 2 KB) on a board with
  no RFID Waver; the CC1101 driver (`emw_cc1101*.c` and 0x50, 2.4 KB or more) on an Infrared Waver; `READ_ALL`; the
  TIM14/16/17 PWM routes. Read the `-size` line after every build and tell the person what was removed.
- Keep the TIM3 tick ISR (`EMW_TIM3_Tick_ISR`) light and TIM3 to itself: sampling and replay depend on it.
- Test what you can here (`make test` runs the RF-maths checks); the board itself is only in the person's hands.

## 3. Flash: STM32 ROM DFU over WebUSB (0483:df11), from the page

- The template's Firmware card does it all; keep its order. Fetch `fw/emwaver/manifest.json` and the image, check
  size, SHA-256 and `checkImage` **first**; then confirm with the person; then send `ENTER_DFU`; then flash.
- **`ENTER_DFU` is destructive by design:** it erases the first four flash pages and resets, so the ROM bootloader
  starts (0483:df11, "STM32 BOOTLOADER") and the board stays there, with no firmware, until it is flashed. So send it
  only from a click, right before flashing, with the image already verified, and only where `navigator.usb` exists
  and `window.emwNative` does not. Never on load, never automatically, never from an iPhone.
- After the reset, a bootloader this browser was allowed before shows up in `navigator.usb.getDevices()` by itself
  and flashing starts; otherwise `requestDfuDevice()` opens Chrome's picker. If the click's permission ran out while
  the board restarted, the template shows "Select STM32 BOOTLOADER" (one more tap) and posts `emw-need-device` kind
  `usb`. `web/dfu.js` erases only the 1 KB pages the image covers (the name page survives), writes, reads back
  (reports "not verified" when read-back is unavailable), and leaves; the board restarts and comes back on MIDI.
- **A board stuck in update mode** (an interrupted update, or a blank chip, which the F042 also boots into DFU) has no
  MIDI port: the template's "Board stuck in update mode? Find it" picks the bootloader and writes the image.
- **The first time**, if the board has no working firmware and does not show up as STM32 BOOTLOADER: hold the
  board's BOOT/DFU switch (BOOT0 high) while plugging it in. The EMWaver board, ISM Waver, Infrared Waver and GPIO Waver have an
  onboard boot switch (GPIO Waver: BOOT0 is also U2 pin 3); on the EMWaver Core, BOOT0 is on the 1x8 header (U4); the
  merged board's is unconfirmed. Ask the person to do exactly that.
- `web/fw/emwaver/emwaver.bin` is what gets written; the Lab reloads the page when it changes.
- The template's update flow is tested against a simulated board and bootloader, not yet on a real one through the
  Lab: on a person's first update, tell them it is the first real test and read the log.

## 4. Run: the log and the way back to you

- The page logs through `web/log.js`: shown on the page and POSTed to `/api/stream?name=<app>`, landing in
  `<app>/workspace/streams/<app>.log`. Log what the board answered (versions, slugs, values, errors), not every frame.
- Attach `tail -f <app>/workspace/streams/<app>.log | grep --line-buffered '<what matters>'` to be woken by the
  lines that matter, never by every line, and never poll. Ask the person to press the button and do the thing; read
  the log, don't guess what the board said.
- Check the page yourself before handing it over (a headless run with `navigator.requestMIDIAccess` stubbed by a
  small fake that answers the opcodes you use, as `main.c` would). A page checked only that way is "tested against a
  simulated board", never "tested on hardware".

## Boards and pins

From the board READMEs and schematics in `/src/emwaver/hardware/`; "unconfirmed" means the sources disagree or say
nothing, so check the schematic PDF or ask the person before building on it. MCU on every board: STM32F042G6U6,
48 MHz, USB on PA11/PA12. No board has a user LED on an MCU pin that the sources confirm (the LEDs on the EMWaver board, ISM
Waver and Infrared Waver are power, GDO0 and IR indicators).

| Board (`BOARD_GET`) | What is wired | Notes |
| --- | --- | --- |
| **EMWaver board** (hardware/emwaver-link; should read as `ism-waver`) | E07 / CC1101-class module: PA2 GDO0, PA3 GDO2, PA4 NSS, PA5-PA7 SPI; IR: PA0 IR_RX, PA1 IR_TX (README and schematic agree); PB6, PB7 exposed where routed | Its PA0 is the IR receiver's output, which idles high, so by the firmware's probe it is `ism-waver` (not seen on hardware) and the stock apps send no IR. IR on the stock firmware: capture with the sampler on pin 0, send with TRANSMIT on pin 1, carrier 38 kHz, duty 50, tick 10 µs: **confirmed on hardware 5 Dec 2026** (two boards facing each other decode NEC both ways; the other pin pairings read nothing). |
| **EMWaver** merged board (`emwaver`) | PA0 IR_TX (TIM2 CH1), PA1 IR_RX, PA2 GDO0, PA3 GDO2, PA4 NSS, PA5 SCK, PA6 MISO, PA7 MOSI (CC1101, 433 MHz) | In design, not ordered. On the 2026-10-09 layout IR is **not wired to the MCU**; until it is, it answers `ism-waver` and has no IR. |
| **ISM Waver** (`ism-waver`) | CC1101: PA2 GDO0, PA3 GDO2, PA4 NSS, PA5 SCK, PA6 MISO (GDO1), PA7 MOSI; PB0 VCTL | 315 and 433 MHz paths; the firmware drives VCTL low = 433 MHz and has no opcode to change it, so 315 MHz needs a firmware change (VCTL high = 315 is unconfirmed). PA2 is GDO0: never send IR there. |
| **EMWaver Core** (should read as `infrared-waver`; with a CC1101 module on CN1, `ism-waver`) | IR receiver + IR LED driver; CN1 2x4 (VCC, GND, NSS, SCK, MOSI, MISO, GDO0, GDO2-style) and U4 1x8 (VCC, PB6, BOOT0, MISO, MOSI, NSS, SCL, PB7) headers; PA4 NSS, PA5-PA7 SPI, PB6/PB7 | **IR pins unconfirmed:** its README says PA1 IR_RX / PA2 IR_TX, its schematic labels PA0 IR_RX / PA1 IR_TX. The firmware sends IR on PA2 for `infrared-waver`. Check the schematic with the person before IR work; header pin order is not confirmed either. |
| **Infrared Waver** (`infrared-waver`) | PA1 IR_RX (receiver, active low, sampled with no pull), PA2 IR_TX (TIM2 CH3, AO3400A LED driver); onboard DFU switch | README, schematic and firmware agree. Transmit at low duty first. |
| **GPIO Waver** (`infrared-waver` alone, `rfid-waver` with the RFID Waver) | U4 1x7: 1 PA7 MOSI, 2 PA6 MISO, 3 PA5 SCK, 4 PA4 NSS, 5 PA3, 6 GND, 7 +5V. U2 1x8: 1 PA2, 2 VCC 3.3 V, 3 BOOT0, 4 PB7, 5 PB6, 6 PA14 SWCLK, 7 PA13 SWDIO, 8 GND. Pin 1 is the dotted end. | From `docs/rfid-gpio-waver.md` (schematic). Stock outputs: PA2, PA4, PB6, PB7 via PWM 0/4095 (PA3 input only, through the sampler). UART/I2C/ADC on these pins need firmware. 3.3 V logic. |
| **RFID Waver** on GPIO Waver (`rfid-waver`) | MFRC522: H1 mates U4 — PA7 MOSI, PA6 MISO, PA5 SCK, PA4 SDA/NSS, PA3 RST (low = power-down), GND, +5V; H2-1 IRQ on PA2 (not used) | Firmware drives RST high on PA3 (unconfirmed on hardware); H1 pins 6/7 unconfirmed in the render. Don't drive PA2 as an output on this pair. |

**Known label mismatch, left as it is:** the native apps' Sampler lists "A0 (IR_RX)" and "A1 (IR_TX)" (the EMWaver board and
Core schematics' naming), while the firmware receives IR on PA1 (`main.h` `IR_RX_Pin`) and sends on PA0 (`emwaver`)
or PA2 (`infrared-waver`). The labels are frozen on purpose: don't "fix" them, and in your page name pins by PAx and
by what the person's board slug and its schematic say.

## Never

- Write option bytes or read-out protection (RDP), or touch the "Option Bytes" DFU alternate; never erase the system
  bootloader (it is ROM; `dfu.js` only writes Internal Flash).
- Send `ENTER_DFU` without the verified image ready to flash and WebUSB present, or from anywhere but a person's click.
- Guess wiring: if the table above or the board's README/schematic doesn't say it, ask, and say exactly which pin goes
  where. 3.3 V logic on every MCU pin.
- Claim something was tested on hardware when it ran only against the fake device.
- Transmit on any frequency, power or duty other than what the person asked for; what may be sent where is
  local radio law, the person's responsibility to know and yours to mention once.
- Wake yourself on every line the board prints, or poll a log in a loop.
