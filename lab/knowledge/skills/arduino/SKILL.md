---
name: arduino
description: Arduino (AVR) and ESP32 boards — compiling sketches with arduino-cli here and flashing them from your page over Web Serial (STK500 for an Uno/Nano, esptool-js for an ESP32). Read before any Arduino or ESP32 work.
---

# Arduino and ESP32 in the lab

## Build: arduino-cli

`arduino-cli` is on PATH. The environment already points its data, user and download directories at
`$LAB_STATE/arduino`. That folder is yours: `arduino-cli lib install <name>` and `core install` work. The
cores already installed are `arduino:avr` and `esp32:esp32`.

- Each sketch lives in its own folder, named after it: `<app>/fw/<sketch>/<sketch>.ino` (your folder holds all the apps; each is `<app>/`).
- **Compile:** `arduino-cli compile -b <fqbn> --output-dir ../../web/fw <sketch>/`. The build lands where the
  page fetches it. Read the size line it prints.
- **FQBNs:**
  - `arduino:avr:uno`, `arduino:avr:nano` (`arduino:avr:nano:cpu=atmega328old` for the old bootloader at
    57600), `arduino:avr:mega`, `arduino:avr:leonardo`.
  - `esp32:esp32:esp32` (a classic DevKit), `esp32:esp32:esp32s3`, `esp32:esp32:esp32c3`.
  - `arduino-cli board listall <word>` finds others.
- **Outputs:**
  - AVR gives `<sketch>.ino.hex`, which is Intel HEX for the application only. Never flash the
    `with_bootloader` files.
  - ESP32 (core 3.3) gives `<sketch>.ino.merged.bin`: bootloader, partitions and app in one image, written at
    `0x0`. It is padded to the whole flash (4 MB), so flash it with `compress: true`, or write the parts:
    `<sketch>.ino.bootloader.bin` (0x1000 on a classic ESP32, 0x0 on S3/C3), `.partitions.bin` at 0x8000 and
    `<sketch>.ino.bin` at 0x10000.
  - A generic `esp32:esp32:esp32` has no `LED_BUILTIN`; use the board's pin (2 on most DevKits) or pick its own FQBN.
- Write the core version (`arduino-cli core list`) and any libraries into the sketch folder's README.

## Which board is on the desk

A person's first message may start with `Board connected: … (vid:pid, Web Serial)`. Map it like this:

- `2341:0043` is an Uno (STK500v1 at 115200). `1a86:7523` is a CH340, which is usually a Nano clone (try
  57600, the old bootloader, then 115200) or an ESP32 board.
- `10c4:ea60` is a CP210x, almost always an ESP32 DevKit. `303a:*` is an ESP32-S3 or C3 on its native USB.
- If you can't tell, ask what the board says on it rather than guessing.

## Flash an AVR (Uno, Nano): STK500v1 over Web Serial

You write this in the page. It is about 150 lines.

1. Open the port at the bootloader's baud rate. Reset into the bootloader with
   `port.setSignals({dataTerminalReady:false, requestToSend:false})`, wait 250 ms, then set both `true`. The
   bootloader then listens for about a second.
2. Send `GET_SYNC` (`0x30 0x20`) until it answers `0x14 0x10`. Try a few times, 50 ms apart.
3. Send `ENTER_PROGMODE` (`0x50 0x20`).
4. For each 128-byte page:
   - `LOAD_ADDRESS` is `0x55 lo hi 0x20`. The address is a **word** address, so divide the byte address by 2.
   - `PROG_PAGE` is `0x64 sizeHi sizeLo 0x46 <data> 0x20`.
   - Every reply is `0x14 … 0x10`.
5. Verify with `READ_PAGE` (`0x74 sizeHi sizeLo 0x46 0x20`), then send `LEAVE_PROGMODE` (`0x51 0x20`). The
   board starts the sketch.
6. Parse the Intel HEX in the page. Data records are type 00, and type 01 is the end. Fill gaps with `0xFF`.

**Not this protocol:** the Mega 2560 uses STK500v2. The Leonardo, and anything with a 32u4, uses AVR109 after a
1200-baud touch, and comes back as a different port. Say so before you start.

## Flash an ESP32: esptool-js

- Espressif's `esptool-js` (Apache-2.0) is the flasher. Vendor it into the page:
  1. Run `npm pack esptool-js@<version>` in `<app>/workspace/`.
  2. Copy `package/bundle.js` (one ES module, no imports) to `<app>/web/vendor/esptool.js`, and keep its `LICENSE`
     beside it.
  3. Read the package README for the API of the version you took. It changes between versions.
- The 0.x shape is:
  1. `new Transport(port, true)`
  2. `new ESPLoader({transport, baudrate: 921600, terminal})`
  3. `await loader.main()`, which returns the chip name
  4. `await loader.writeFlash({fileArray: [{data, address: 0}], flashSize: 'keep', compress: true, reportProgress})`
  5. `await loader.after()`
- **Reset:** most DevKits reset into the ROM loader on their own (DTR/RTS). If `main()` times out, ask the person
  to hold **BOOT**, tap **EN/RST**, and release BOOT.
- **Native-USB S3/C3 boards** re-enumerate after the reset. Choose the port again after flashing to read the
  serial output.

## The rest is the same as STM32

- Device output goes to `/api/stream?name=<app>`, and you attach `tail -f | grep` to the log.
- A person picks the port. You say exactly what to press.
- Never erase or overwrite a bootloader. On an AVR that means never writing the `with_bootloader` image, and
  never touching fuses. On an ESP32 it means never touching eFuses or flash encryption.
