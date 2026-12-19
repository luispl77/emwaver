---
name: arduino
description: Arduino AVR boards (Uno, Nano first) — compile with arduino-cli here, flash from the app's page over Web Serial with STK500v1, run and read its serial. Read before any Arduino Uno/Nano/AVR work (ESP32 has its own skill, esp32).
---

# Arduino (AVR) in the lab

**Start from the template:** `/src/emwaver/lab/templates/arduino-uno/`, an Uno / Nano (ATmega328P) app: blink on
pin 13, a line a second at 115200, echo, a page that flashes over STK500v1 and shows the console. Compiled here on
the lab's toolchain and flashed end to end in a browser against a simulated Optiboot; not yet on a real board, so
the first real flash is a test: say so to the person. Copy it into `<app>/` (your folder holds all the person's
apps; every path below is inside `<app>/`) and keep `web/stk500.js`, `web/serial.js` and `web/log.js` as they are
unless something is wrong with them.

## 1. Compile

- `arduino-cli` is on PATH with the `arduino:avr` core **1.8.8** installed; its data, user and download folders
  are already set. `arduino-cli lib install <name>` works (libraries land in your home); never `core install`.
- A sketch is `<app>/fw/<sketch>/<sketch>.ino`. Build with **`<app>/fw/build.sh [sketch] [fqbn]`** (from the
  template). It compiles into `<app>/workspace/build/` and copies `<sketch>.ino.hex` to `<app>/web/fw/`, which
  the page flashes. A build takes seconds.
- **FQBNs:** `arduino:avr:uno` (default), `arduino:avr:nano`, `arduino:avr:nano:cpu=atmega328old` (a Nano with the
  old bootloader at 57600). `arduino-cli board listall <word>` finds others.
- **The HEX:** `<sketch>.ino.hex` is the application only, from 0x0000: that is the one. Never flash the
  `with_bootloader` files through the bootloader.
- Read the size line: Uno max 32256 bytes (Optiboot), old Nano 30720; 2048 bytes of RAM. Write the core version and
  libraries in `fw/README.md`.

## 2. Flash: STK500v1 over Web Serial, from the page

- `web/stk500.js`: `parseIntelHex(text)` and `flash(port, image, {baudRate, onProgress, log, verify})`. It resets
  the board by DTR/RTS (low, 250 ms, high), sends `GET_SYNC` until `0x14 0x10`, reads the signature (ATmega328P
  `1e950f`), `ENTER_PROGMODE`, then per 128-byte page `LOAD_ADDRESS` (a **word** address, lo hi) + `PROG_PAGE`,
  reads every page back with `READ_PAGE` and compares, and `LEAVE_PROGMODE` (the sketch starts).
- **Baud:** Uno and new Nano: Optiboot at 115200. Old Nano: 57600. The page offers both and tries the other once
  when the chosen one gets no answer.
- **Which port:** `2341:0043` is a genuine Uno (16U2); `1a86:7523` a CH340, usually a Nano clone (try 57600, then
  115200) though some ESP32 boards use it too; `0403:6001` an FTDI. If you can't tell, ask what the board says on it.
- **Not this protocol:** the Mega 2560 is STK500v2; a Leonardo, Micro or anything with a 32u4 is AVR109 after a
  1200-baud touch and comes back as a different port. Say so before you start, and say that it is untested here.
- **It flashes by itself.** The template flashes on load when the image changed and a device is granted: the Lab
  reloads the page whenever anything under `web/` changes (a new `fw/blink.ino.hex` included); `web/auto.js` hashes
  the image (SHA-256), compares it with `localStorage['emw.flashed.<path>']`, and if a granted port
  (`navigator.serial.getPorts()` filtered by `FILTERS`) is plugged in it flashes, once per image, then reopens the
  console. Keep `web/auto.js` (the same file in every template), the "Flash automatically" checkbox (`#auto-flash`),
  the `#auto-status` banner, and `markFlashed(hash)` after a successful flash. Never tell the person to press Flash
  after the first time: say the board flashes by itself when plugged in.
- **Granting the board:** `app.json` `"device"` holds the picker filters the Lab shell uses for its Connect board
  (decimal numbers, the same as `FILTERS` in `web/app.js`: change both together). With no granted board the page
  posts `{type:'emw-need-device', kind:'serial', why}` to the shell once per image; after a grant the shell posts
  `{type:'emw-granted'}` and the page flashes. The page's own Connect stays as the fallback in its own tab.

## 3. Run: the serial console and the way back to you

- The page opens the port at 115200 (`web/serial.js`), shows the lines, has a send box, and POSTs what the board
  prints to `/api/stream?name=<app>` (`web/log.js`). Opening the port resets an Uno (DTR): the sketch starts over.
- It lands in `<app>/workspace/streams/<app>.log`. Attach `tail -f <app>/workspace/streams/<app>.log | grep
  --line-buffered '<what matters>'` to be woken by the lines that matter, never by every line, and never poll.

## Never

- Touch fuses, lock bits or the bootloader, or flash a `with_bootloader` image.
- Guess wiring or which board is on the desk: ask, and say exactly which pin goes where. An Uno is 5 V logic:
  say so before wiring a 3.3 V module to it.
