---
name: esp32
description: ESP32 boards (classic DevKit first; S3/C3 notes) — compile with arduino-cli here, flash from the app's page over Web Serial with esptool-js, run and read its serial. Read before any ESP32 work.
---

# ESP32 in the lab

**Start from the template:** `/src/emwaver/lab/templates/esp32-devkit/`, a classic ESP32 DevKit (ESP32-WROOM-32,
4 MB) app: blink on GPIO 2, a line a second at 115200, echo, a page that flashes and shows the console.
Compiled here on the lab's toolchain and flashed end to end in a browser against a simulated ESP32 ROM; not yet on
a real board, so the first real flash is a test: say so to the person. Copy it into `<app>/` (your folder holds
all the person's apps; every path below is inside `<app>/`) and keep `web/esp.js`, `web/md5.js`, `web/serial.js`,
`web/log.js` and `web/vendor/` as they are unless something is wrong with them.

## 1. Compile

- `arduino-cli` is on PATH with the `esp32:esp32` core **3.3.12** installed; its data, user and download folders
  are already set. `arduino-cli lib install <name>` works (libraries land in your home); never `core install`.
- A sketch is `<app>/fw/<sketch>/<sketch>.ino`. Build with **`<app>/fw/build.sh [sketch]`** (from the template):
  - It compiles for `esp32:esp32:esp32` into `<app>/workspace/build/` (kept, so a rebuild compiles only what
    changed; a first build takes a minute or more, so run it once and read the output rather than retrying).
  - It copies exactly what the page flashes into `<app>/web/fw/` and writes `manifest.json`, the offsets taken
    from the core's own `flash_args`: `bootloader.bin` @0x1000, `partitions.bin` @0x8000, `boot_app0.bin`
    @0xe000, `app.bin` @0x10000, each with its size and MD5.
  - It deletes the ~22 MB core 3.3 writes into `<sketch>/build/`. If you compile by hand, delete it too, and
    never `--output-dir` straight into `web/fw` (the 4 MB merged image and the elf would land there).
- Read the size line (`Sketch uses … of 1310720`). Write the core version and libraries in `fw/README.md`.
- **Other ESP32s:** change `FQBN` in build.sh: `esp32:esp32:esp32s3`, `esp32:esp32:esp32c3`
  (`arduino-cli board listall esp32` for the rest). On S3/C3 the bootloader goes at **0x0**, not 0x1000:
  flash_args says so, and the page's chip check (`ESP32`) must be changed to the chip you build for.
- A generic `esp32:esp32:esp32` has no `LED_BUILTIN`: use the board's pin (2 on most DevKits).

## 2. Flash: esptool-js over Web Serial, from the page

- `web/vendor/esptool.js` is Espressif's **esptool-js 0.7.0** bundle (Apache-2.0, `LICENSE` beside it), one
  ES module. `web/esp.js` is the flash sequence, `flashEsp32(port, files, {...})`:
  `new Transport(port, false)` → `new ESPLoader({transport, baudrate, romBaudrate: 115200, terminal})` →
  `await loader.main()` (it opens the port itself, so close it first) → check `loader.chip.CHIP_NAME` →
  `writeFlash({fileArray: [{data: Uint8Array, address}], flashMode/Freq/Size: 'keep', compress: true,
  calculateMD5Hash})` → `transport.disconnect()` → reset.
- **0.7.0 facts that bite:** `writeFlash` data must be a `Uint8Array` (a string is refused); `after('hard_reset')`
  does not pull EN low on a USB-serial DevKit, so `esp.js` pulses EN through RTS itself (DTR off, RTS on 120 ms,
  off). Keep that.
- **The bootloader goes in at 40 MHz** (`bootAt40` in esp.js, keep it): some flash chips (the EMWaver Air's
  ESP32-S3) cannot be read at the 80 MHz arduino-cli builds in. The flash then verifies by MD5 yet the ROM prints
  `Invalid image block, can't boot` in a loop. If you see that on serial, check the bootloader went through bootAt40.
- **Matching the chip to an image:** the ROM reports e.g. `ESP32-S3 (QFN56) (revision v0.2)`. Compare the name
  before ` (`; never pick the first image whose name it merely starts with (`ESP32-S3…` starts with `ESP32`, and
  that flashed a classic ESP32 image onto an S3).
- **The EMWaver Air** (ESP32-S3-MINI-1-N8): flash and serial through its CH343 port (`1a86:55d4`, "USB Single
  Serial"), not the native `303a:4009`. Arduino `Serial` (UART0) comes out there at 115200. Its only LEDs: white on
  IO1 (shared with the radio's GDO0) and red on the IR receive line. There is no free user LED.
- **Getting into the ROM loader:** most DevKits are reset into it by DTR/RTS on their own. If connecting fails:
  ask the person to hold **BOOT**, tap **EN/RST**, release BOOT, and press Flash again.
- **Which port:** `10c4:ea60` is a CP210x (almost always an ESP32 DevKit); `1a86:7523`/`1a86:55d4` a
  CH340/CH9102; `303a:*` an S3/C3 on its native USB, which re-enumerates after the reset, so the console has to
  pick the port again.
- **It flashes by itself.** The template flashes on load when the image changed and a device is granted: the Lab
  reloads the page whenever anything under `web/` changes (a new `fw/` build included); `web/auto.js` hashes all the
  parts (SHA-256), compares that with `localStorage['emw.flashed.<path>']`, and if a granted port
  (`navigator.serial.getPorts()` filtered by `FILTERS`) is plugged in it flashes, once per image, then reopens the
  console. Keep `web/auto.js` (the same file in every template), the "Flash automatically" checkbox (`#auto-flash`),
  the `#auto-status` banner, and `markFlashed(hash)` after a successful flash. Never tell the person to press Flash
  after the first time: say the board flashes by itself when plugged in.
- **Granting the board:** `app.json` `"device"` holds the picker filters the Lab shell uses for its Connect board
  (decimal numbers, the same as `FILTERS` in `web/app.js`: change both together). With no granted board the page
  posts `{type:'emw-need-device', kind:'serial', why}` to the shell once per image; after a grant the shell posts
  `{type:'emw-granted'}` and the page flashes. The page's own Connect stays as the fallback in its own tab.

## 3. Run: the serial console and the way back to you

- After the flash the page reopens the port at 115200 (`web/serial.js`), shows the lines, has a send box, and
  POSTs what the board prints to `/api/stream?name=<app>` (`web/log.js`).
- It lands in `<app>/workspace/streams/<app>.log`. Attach `tail -f <app>/workspace/streams/<app>.log | grep
  --line-buffered '<what matters>'` to be woken by the lines that matter, never by every line, and never poll.
- Wi-Fi, BLE and HTTP from the ESP32 itself are firmware like any other; the page still only talks to it over
  the serial port (or Web Bluetooth, if you build a GATT service for it).

## Never

- Touch eFuses, flash encryption or secure boot, or write `esptool` commands that do (`burn_efuse`, `write_flash
  --encrypt`).
- Erase the whole flash unless the person asks: the parts at their offsets are enough.
- Guess wiring or which board is on the desk: ask, and say exactly which pin goes where. 3.3 V logic only.
