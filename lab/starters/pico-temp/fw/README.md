# Chip thermometer firmware (Raspberry Pi Pico)

Pico (RP2040), FQBN `rp2040:rp2040:rpipico`. `temp/temp.ino` reads the chip's internal temperature sensor
(`analogReadTemp()`, averaged over 32 readings), prints `temp <°C>` every `<ms>` on the USB serial port (CDC) and
flashes `LED_BUILTIN` (GP25) for 40 ms on each reading. Protocol in `../AGENTS.md`. It measures the chip, not the
air: expect a few degrees above room temperature.

Core: **rp2040:rp2040 6.3.1** (Earle Philhower's arduino-pico; `arduino-cli core list`), GCC and picotool from its
`pqt-*` tools. No libraries.

**Not yet run on hardware**: built and checked against a fake board in a headless browser only.

## Build

    fw/build.sh                                  # = arduino-cli compile -b rp2040:rp2040:rpipico … temp/
    fw/build.sh temp rp2040:rp2040:rpipicow      # Pico W: LED on the Wi-Fi chip (also runs on a plain Pico)
    fw/build.sh temp rp2040:rp2040:rpipico2      # Pico 2 (RP2350): a different chip, UF2 family 0xe48bff59

It prints `Sketch uses 56032 bytes (2%) of program storage space. Maximum is 2093056 bytes.` (globals 8948 bytes),
checks the UF2 (`uf2: 284 blocks, 0x10000000..0x10011c00, family RP2040`) and copies it to `../web/fw/temp.uf2`
(145408 bytes), which the page writes to the board. No warnings from the sketch with `--warnings all`. The Pico W
build is 315028 bytes (the Wi-Fi chip's firmware comes with it), a 664576-byte UF2.

The `.uf2` in `web/fw/` is the plain-Pico build. On a Pico W it reads the temperature fine but the LED stays dark
(GP25 is the Wi-Fi chip's SPI select there, left alone with the chip unpowered).

## Flashing (the page)

The ROM bootloader shows the board as a USB drive called `RPI-RP2` when it is started with BOOTSEL held. Any file
written to it with UF2 blocks is flashed, and the board restarts into it. `web/pico.js` does this with the File
System Access API (`showDirectoryPicker`, the person picks the drive once per flash). A running arduino-pico sketch
is sent back to BOOTSEL by opening its serial port at 1200 baud and closing it (`rebootToBootsel`). `web/uf2.js`
checks the file (magic numbers, family id RP2040 against the drive's `INFO_UF2.TXT` Board-ID) before writing.
