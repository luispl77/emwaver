# ESP32 DevKit blink + echo

Classic ESP32 DevKit (ESP32-WROOM-32, 4 MB flash), FQBN `esp32:esp32:esp32`. `blink/blink.ino` blinks the LED on
GPIO 2 at 1 Hz, prints `emwaver esp32 alive <n>` every second at 115200 baud and answers every line it receives
with `echo: <line>`. A generic `esp32:esp32:esp32` has no `LED_BUILTIN`, so the pin is set in the sketch.

Core: **esp32:esp32 3.3.12** (`arduino-cli core list`). No libraries.

## Build

    fw/build.sh            # = arduino-cli compile -b esp32:esp32:esp32 --build-path <tmp> --output-dir <tmp> blink/

It prints `Sketch uses 272336 bytes (20%) of program storage space. Maximum is 1310720 bytes.` (globals 22140 bytes)
and copies only what the page flashes into `../web/fw/`, plus `manifest.json` (offset, size, MD5 of each part)
which the page reads:

| file | offset | what it is |
|---|---|---|
| `bootloader.bin` | `0x1000` | second-stage bootloader (`blink.ino.bootloader.bin`); 0x1000 on a classic ESP32 (0x0 on S3/C3) |
| `partitions.bin` | `0x8000` | partition table (`blink.ino.partitions.bin`, default scheme: app0 at 0x10000) |
| `boot_app0.bin`  | `0xe000` | otadata, selects app0 (copied from the core's `tools/partitions/`) |
| `app.bin`        | `0x10000` | the sketch (`blink.ino.bin`) |

The offsets come from the core's own `flash_args` (the list the Arduino IDE's upload uses), not from this script.
The core also makes `blink.ino.merged.bin`, all of the above in one image for `0x0`, padded to the full 4 MB:
the separate parts are ~300 KB instead, so the page does not use it. Flash mode / frequency / size are written
as `keep` (the images already carry the header the core built: dio, 80m, 4MB).

Core 3.3.x also "exports" ~22 MB (elf, map, merged image, sdkconfig) into `blink/build/` on every compile;
`build.sh` deletes it. If you compile by hand, delete it too, and never `--output-dir` straight into `web/fw`.

## Flashing (the page)

`web/esp.js` drives esptool-js 0.7.0 (`web/vendor/esptool.js`, Apache-2.0, `LICENSE` beside it): `main()` resets
into the ROM over DTR/RTS, uploads the stub and switches to the chosen speed; `writeFlash` writes the four parts
compressed (data as `Uint8Array`) and checks each by MD5; then the page pulses EN through RTS itself, because
0.7.0's `after('hard_reset')` does not pull EN low on a USB-UART bridge. If connecting fails: hold BOOT, tap EN,
release BOOT, press Flash again. eFuses, flash encryption and secure boot are never touched.
