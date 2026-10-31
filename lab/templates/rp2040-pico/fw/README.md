# Raspberry Pi Pico (RP2040) blink + echo

Pico (RP2040), FQBN `rp2040:rp2040:rpipico`. `blink/blink.ino` blinks `LED_BUILTIN` (GP25) at 1 Hz, prints
`emwaver rp2040 alive <n>` every second on the USB serial port (CDC) and answers every line it receives with
`echo: <line>`.

Core: **rp2040:rp2040 6.3.1** (Earle Philhower's arduino-pico; `arduino-cli core list`), GCC and picotool from its
`pqt-*` tools. No libraries.

## Build

    fw/build.sh                                  # = arduino-cli compile -b rp2040:rp2040:rpipico … blink/
    fw/build.sh blink rp2040:rp2040:rpipicow     # Pico W (LED_BUILTIN is on the Wi-Fi chip, still works)
    fw/build.sh blink rp2040:rp2040:rpipico2     # Pico 2 (RP2350): a different chip, UF2 family 0xe48bff59

It prints `Sketch uses 54728 bytes (2%) of program storage space. Maximum is 2093056 bytes.`, checks the UF2 and
copies it to `../web/fw/blink.uf2`, which the page writes to the board. The first build of a new app takes ~15 s.

## Flashing (the page)

The ROM bootloader shows the board as a USB drive called `RPI-RP2` when it is started with BOOTSEL held. Any file
written to it with UF2 blocks is flashed, and the board restarts into it. `web/pico.js` does this with the File
System Access API (`showDirectoryPicker`, the person picks the drive once per flash). A running arduino-pico sketch
is sent back to BOOTSEL by opening its serial port at 1200 baud and closing it (`rebootToBootsel`). `web/uf2.js`
checks the file (magic numbers, family id RP2040 against the drive's `INFO_UF2.TXT` Board-ID) before writing.
