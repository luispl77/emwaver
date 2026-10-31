# ESP8266 NodeMCU / Wemos D1 mini blink + echo

ESP8266 boards with an ESP-12E/F module (4 MB flash): NodeMCU v2 (CP2102) / v3 (CH340, 1a86:7523) and the Wemos /
LOLIN D1 mini (CH340). FQBN `esp8266:esp8266:nodemcuv2` by default; `FQBN=esp8266:esp8266:d1_mini fw/build.sh` for a
D1 mini (same flash layout, same header, same upload recipe: either image runs on either board). `blink/blink.ino`
blinks `LED_BUILTIN` (GPIO 2, the module's blue LED, active low) at 1 Hz, prints `emwaver esp8266 alive <n>` every
second at 115200 baud and answers every line it receives with `echo: <line>`.

Core: **esp8266:esp8266 3.1.2** (`arduino-cli core list`). No libraries. Board defaults: 4MB (FS:2MB OTA:~1019KB),
dio, 40 MHz, "Only Sketch" erase.

## Build

    fw/build.sh            # = arduino-cli compile -b esp8266:esp8266:nodemcuv2 --build-path ../workspace/build/... blink/

The core prints its own size table (code in flash 236948 / 1048576 bytes, IRAM 60267 / 65536, RAM 28240 / 80192).
`build.sh` copies only what the page flashes into `../web/fw/`, plus `manifest.json` (offset, size, MD5) which the
page reads:

| file | offset | what it is |
|---|---|---|
| `app.bin` | `0x0` | `blink.ino.bin`: the core's eboot loader (first 4 KB) + the sketch image at 0x1000, one file |

The offset is not hard-coded: `build.sh` reads the core's own upload recipe (`tools.esptool.upload.pattern` in
platform.txt, via `arduino-cli compile --show-properties`), which for 3.1.x is
`upload.py --chip esp8266 … write_flash 0x0 <build>/<sketch>.ino.bin` — exactly what the Arduino IDE uploads. Unlike
the ESP32 there is no partition table, no separate bootloader and no otadata.

The image is made by the core's `tools/elf2bin.py`: header `e9 02 02 40` = 2 segments, mode dio, size 4MB (`0x40`) |
40 MHz (`0x0`); the app image at 0x1000 carries the same two bytes; a CRC of the whole file is stored at 0x1010
(length) / 0x1014 (crc). The page therefore writes with flash mode / frequency / size `keep`: changing the header
would also invalidate that CRC (eboot does not check it at boot, `ESP.checkFlashCRC()` does).

## Flashing (the page)

`web/esp.js` drives esptool-js 0.7.0 (`web/vendor/esptool.js`, Apache-2.0, `LICENSE` beside it; byte-identical to the
esp32-devkit copy): `main()` resets into the ROM over DTR/RTS, detects the chip by the magic register (0x40001000 =
0xfff0c101 → `ESP8266`, described as `ESP8266EX` or `ESP8285`), uploads esptool's ESP8266 stub and switches to the
chosen speed (the ROM itself has no baud change and no MD5); anything other than an ESP8266 is refused before a byte
is written. `writeFlash` writes the one image compressed (data as `Uint8Array`) and checks it by the stub's MD5;
then the page pulses RST through RTS itself, because 0.7.0's `after('hard_reset')` does not pull it low on a
USB-UART bridge. Only the sketch area is written: Wi-Fi settings and the file system at the end of the flash stay.

If connecting fails: NodeMCU — hold FLASH, tap RST, release FLASH; D1 mini (no FLASH button) — connect D3 (GPIO 0)
to GND, tap RST, remove the wire; then press Flash again.

## Console

On every reset the ESP8266 ROM prints its boot lines (`ets Jan  8 2013,rst cause:2, boot mode:(3,6)` …) at 74880
baud — 115200 × 26/40, the ROM assumes a 40 MHz crystal and these boards have 26 MHz. At 115200 they arrive as a
short burst of garbage before `emwaver esp8266 boot`; that is normal. The page's console baud selector has 74880 to
read them (reset cause after a crash or watchdog reset).
