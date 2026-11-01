---
name: esp8266
description: ESP8266 boards (NodeMCU v2/v3, Wemos D1 mini; ESP-12E/F, 4 MB) — compile with arduino-cli here, flash from the app's page over Web Serial with esptool-js, run and read its serial. Read before any ESP8266 work.
---

# ESP8266 in the lab

**Start from the template:** `/src/emwaver/lab/templates/esp8266-nodemcu/`: blink on GPIO 2 (active low), a line a
second at 115200, echo, a page that flashes and shows the console. Compiled here on the lab's toolchain and flashed
end to end in a browser against a simulated ESP8266 ROM; not yet on a real board, so the first real flash is a
test: say so to the person. Copy it into `<app>/` (every path below is inside `<app>/`) and keep `web/esp.js`,
`web/md5.js`, `web/serial.js`, `web/log.js` and `web/vendor/` as they are unless something is wrong with them.

## 1. Compile

- `arduino-cli` is on PATH with the `esp8266:esp8266` core **3.1.2**; its folders and board index URLs are set.
  `arduino-cli lib install <name>` works (libraries land in your home); never `core install`.
- A sketch is `<app>/fw/<sketch>/<sketch>.ino`. Build with **`<app>/fw/build.sh [sketch]`**: FQBN
  `esp8266:esp8266:nodemcuv2` by default, `FQBN=esp8266:esp8266:d1_mini fw/build.sh` for a D1 mini
  (`arduino-cli board listall esp8266` for others). It compiles into `<app>/workspace/build/` and writes
  `<app>/web/fw/app.bin` + `manifest.json`.
- **The image:** one file, `<sketch>.ino.bin`, written at **0x0**: the core's bootloader (eboot) in the first 4 KB,
  the sketch from 0x1000. The offset comes from the core's own upload recipe. Its header already says dio, 40 MHz,
  4 MB, and a checksum covers the file, so the page writes with flash mode/frequency/size `keep`; never rewrite the
  header.
- Read the size line (about 1 MB of program space on the default 4 MB layout, 80 KB of RAM). `LED_BUILTIN` is
  GPIO 2 on both boards, lit when LOW. Write the core version and libraries in `fw/README.md`.

## 2. Flash: esptool-js over Web Serial, from the page

- `web/vendor/esptool.js` is esptool-js **0.7.0** (Apache-2.0). It detects the ESP8266 by register 0x40001000
  (0xfff0c101; the ESP8266 has no security-info command), uploads its stub, then switches speed and MD5-checks
  what it wrote. The page refuses any chip that is not an ESP8266 before writing.
- `writeFlash` data must be a `Uint8Array`; `after('hard_reset')` does not reset a USB-serial board in 0.7.0, so
  `esp.js` pulses reset through RTS itself. Keep both.
- Speed: 460800 by default (921600 and 115200 selectable). A CH340 that fails at 460800: try 115200.
- **Getting into the ROM loader:** NodeMCU and D1 mini reset into it by DTR/RTS on their own. If connecting fails:
  hold **FLASH** (GPIO 0), tap **RST**, release FLASH, press Flash again.
- **Which port:** `1a86:7523` is a CH340 (most NodeMCU v3 and D1 mini clones; Nanos use it too), `10c4:ea60` a
  CP2102 (NodeMCU v2). Ask what the board says on it rather than guessing.
- **It flashes by itself.** The template flashes on load when the image changed and a device is granted: the Lab
  reloads the page whenever anything under `web/` changes (a new `fw/app.bin` included); `web/auto.js` hashes the
  image (SHA-256), compares it with `localStorage['emw.flashed.<path>']`, and if a granted port
  (`navigator.serial.getPorts()` filtered by `FILTERS`) is plugged in it flashes, once per image, then reopens the
  console. Keep `web/auto.js` (the same file in every template), the "Flash automatically" checkbox (`#auto-flash`),
  the `#auto-status` banner, and `markFlashed(hash)` after a successful flash. Never tell the person to press Flash
  after the first time: say the board flashes by itself when plugged in.
- **Granting the board:** `app.json` `"device"` holds the picker filters the Lab shell uses for its Connect board
  (decimal numbers, the same as `FILTERS` in `web/app.js`: change both together). With no granted board the page
  posts `{type:'emw-need-device', kind:'serial', why}` to the shell once per image; after a grant the shell posts
  `{type:'emw-granted'}` and the page flashes. The page's own Connect stays as the fallback in its own tab.

## 3. Run: the serial console and the way back to you

- The page reopens the port at 115200 (`web/serial.js`), shows the lines, has a send box, and POSTs what the board
  prints to `/api/stream?name=<app>` (`web/log.js`). On every reset the ROM prints a few lines at **74880** baud,
  which show as garbage at 115200: normal. The console's 74880 option reads them (the reset cause).
- It lands in `<app>/workspace/streams/<app>.log`. Attach `tail -f <app>/workspace/streams/<app>.log | grep
  --line-buffered '<what matters>'` to be woken by the lines that matter, never by every line, and never poll.

## Never

- Erase the whole flash unless the person asks, or rewrite the image header's flash settings.
- Guess wiring or which board is on the desk: ask, and say exactly which pin goes where. 3.3 V logic only: GPIO
  pins are not 5 V tolerant; GPIO 0, 2 and 15 decide the boot mode, so keep them free of parts that pull them the
  wrong way at reset.
