---
name: rp2040
description: Raspberry Pi Pico / Pico W / Pico 2 (RP2040, RP2350) — compile a .uf2 with arduino-cli (arduino-pico core) here, flash from the app's page by writing it to the RPI-RP2 drive (File System Access) after a 1200-baud reboot over Web Serial, run and read its USB serial. Read before any Pico work.
---

# Raspberry Pi Pico (RP2040) in the lab

**Start from the template:** `/src/emwaver/lab/templates/rp2040-pico/`, a Pico app: blink the on-board LED (GP25), a
line a second on USB serial, echo, a page that flashes and shows the console. Proven on a real Raspberry Pi Pico
(core 6.3.1, `rpipico`); `rpipicow` and `rpipico2` compile here and have not been flashed on hardware yet. Copy the
template into `<app>/` (your folder holds all the person's apps; every path below is inside `<app>/`) and keep
`web/uf2.js`, `web/pico.js`, `web/serial.js`, `web/auto.js` and `web/log.js` unless something is wrong with them.

## 1. Compile

- `arduino-cli` is on PATH with the `rp2040:rp2040` core **6.3.1** (Earle Philhower's arduino-pico; installed from
  `https://github.com/earlephilhower/arduino-pico/releases/download/global/package_rp2040_index.json`), with its
  `pqt-gcc`, `pqt-picotool`, `pqt-elf2uf2`, `pqt-pioasm` tools. Data/user folders are already set. `arduino-cli lib
  install <name>` works; never `core install`. There is no pico-sdk or cmake here: write Arduino sketches (the core
  gives you the pico-sdk underneath: `#include "pico/stdlib.h"`, `hardware/pio.h`, `pico/multicore.h` all work).
- A sketch is `<app>/fw/<sketch>/<sketch>.ino`. Build with **`<app>/fw/build.sh [sketch] [fqbn]`** (from the
  template): compiles into `<app>/workspace/build/` (kept; first build ~15 s, then a few seconds), checks the UF2
  and copies it to `<app>/web/fw/<sketch>.uf2`, which the page writes.
- **FQBNs:** `rp2040:rp2040:rpipico` (default; Pico, 2 MB flash), `rp2040:rp2040:rpipicow` (Pico W; `LED_BUILTIN` is on
  the Wi-Fi chip and still works), `rp2040:rp2040:rpipico2` / `rpipico2w` (Pico 2, **RP2350**: UF2 family
  `0xe48bff59`, BOOTSEL drive `RP2350`, USB `2e8a:000f`; the template's page and `uf2.js` already check the family
  against the drive). `arduino-cli board listall rp2040` lists ~200 others (Pimoroni, Adafruit Feather, SparkFun,
  Seeed XIAO RP2040, WIZnet…). Options go after the FQBN: `rp2040:rp2040:rpipico:flash=2097152_0,usbstack=tinyusb`
  (`arduino-cli board details -b rp2040:rp2040:rpipico` lists them). Keep the default USB stack (pico-sdk CDC).
- **Which board:** USB `2e8a:0003` is any RP2040 in BOOTSEL (the drive says so in `INFO_UF2.TXT`), `2e8a:000a` an RP2040
  running a pico-sdk/arduino-pico CDC program, `2e8a:000f` an RP2350 in BOOTSEL. These say "RP2040", not which
  board: ask what is printed on it (Pico, Pico W, a Seeed XIAO, a clone) before you pick the FQBN. For an unknown
  clone with 4 MB or 16 MB flash the generic `rp2040:rp2040:generic` with `flash=…` works.
- **Pins:** the Arduino number is the GP number (`pinMode(25, OUTPUT)` = GP25). Pico LED is GP25; Pico 2 also GP25;
  Pico W's LED is not a GPIO, `LED_BUILTIN` handles it. 3.3 V logic, pins are **not** 5 V tolerant. `Serial` is
  USB CDC; `Serial1` is UART0 (GP0/GP1), `Serial2` UART1.
- The `.uf2` is the one. `.bin` and `.elf` are in the compile's output dir only; `build.sh` does not copy them.
  The UF2 holds flash from `0x10000000` with the second-stage bootloader included: a single file replaces everything.
- Read the size line (`Sketch uses … of 2093056`). Write the core version and libraries in `fw/README.md`.

## 2. Flash: the RPI-RP2 drive, from the page

- The RP2 ROM bootloader (cannot be erased, so the board cannot be bricked by this) appears as a USB mass storage
  drive `RPI-RP2` (`RP2350` on Pico 2) when BOOTSEL is held at power-up. A file of UF2 blocks written to it is
  flashed as it arrives, and the board reboots into it by itself. No driver, no udev rule, any OS.
- `web/pico.js` `flashUf2(bytes)`: `showDirectoryPicker({id:'rpi-rp2', mode:'readwrite'})` (needs a click; the person
  picks the drive and presses *Edit files*), reads `INFO_UF2.TXT` to be sure it is the right drive and chip, writes
  `emwaver.uf2` in 64 KB chunks. **An error at `close()` is the normal ending**: the drive vanishes mid-close, so the
  page treats "write failed, then the drive is gone" as success. Chrome/Edge desktop only (no Firefox, Safari, mobile).
  Chrome may refuse some system folders on Windows: a removable drive root is allowed, if it complains say so and
  use the fallback, the page's *Download blink.uf2* link and drag-and-drop onto the drive.
- **Getting into BOOTSEL:** the first time (a blank board, or one running something else such as MicroPython):
  unplug, hold **BOOTSEL**, plug in, release. After that, from the page without buttons: the template's
  *Reboot to BOOTSEL* opens the sketch's serial port at **1200 baud** and closes it (`rebootToBootsel`); arduino-pico
  restarts into the ROM bootloader. This works while an arduino-pico sketch (any one built with this core)
  is running and has called `Serial.begin()`. A pico-sdk/MicroPython board in `2e8a:000a`/`2e8a:0005` needs the button.
- **Not done: WebUSB PICOBOOT** (the ROM's vendor interface, what `picotool` speaks). On Windows the RP2040 ROM
  has no WinUSB descriptor, so Chrome cannot open it without Zadig, and on Linux it needs a udev rule; the drive
  route needs neither. Do not build it unless the person asks.
- **It flashes by itself:** on load `web/auto.js` hashes `fw/*.uf2`; if this page has not flashed it and the running
  Pico's port (`2e8a`) is granted, it does the 1200-baud reboot to BOOTSEL, then writes to the drive handle kept from
  the last flash when write permission is still granted, else shows a one-tap **Flash now** (the Pico may need one tap
  per browser session). Keep `web/auto.js`, the checkbox and `storeDrive`; never ask for Flash after the first time
  except that tap. Set `app.json` `"device"` to
  `{"serial": [{"usbVendorId": 11914}], "drive": {"name": "RPI-RP2", "file": "INFO_UF2.TXT"}}` (change `name` to
  `RP2350` for Pico 2). With nothing granted the page posts `emw-need-device` (`serial`) to the Lab once per image
  and flashes on `emw-granted`. Picking the board is the Lab's Connect board button, not the page's.

## 3. Run: the serial console and the way back to you

- After the reboot the board is `2e8a:000a`, a CDC serial port. The page finds it again by `navigator.serial.getPorts()`
  (permission is kept per board serial), opens it (`web/serial.js`; the baud rate is ignored by USB CDC), shows the
  lines, has a send box and POSTs what the board prints to `/api/stream?name=<app>` (`web/log.js`).
- The USB port re-enumerates at every reboot, so the page's connection drops after flash or reset: it reopens it.
  Opening the port does **not** reset the board (unlike an Uno). Opening at 1200 baud **does** reboot to BOOTSEL:
  never use that baud rate for a console.
- It lands in `<app>/workspace/streams/<app>.log`. Attach `tail -f <app>/workspace/streams/<app>.log | grep
  --line-buffered '<what matters>'` to be woken by the lines that matter, never by every line, and never poll.
- Output printed in `setup()` before the page opens the port is lost; print on a button/command or periodically.

## Never

- Flash a UF2 built for another chip family (RP2040 ↔ RP2350): `uf2.js` refuses it, do not remove that.
- Use `core install` or touch the shared core; guess wiring or which board is on the desk: ask, and say exactly which
  GP pin goes where. 3.3 V parts from 3V3(OUT) only; do not feed 5 V to a GP pin.
- Open the console at 1200 baud (it is the reboot-to-BOOTSEL signal), or poll the log in a loop.
