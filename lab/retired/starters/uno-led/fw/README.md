# LED blinker firmware (Arduino Uno / Nano)

ATmega328P (Uno, Nano), FQBN `arduino:avr:uno`. `led/led.ino` drives `LED_BUILTIN` (pin 13) in a pattern (steady,
blink, heartbeat, SOS) at a set period, controlled over serial at 115200 baud; the protocol is in `../AGENTS.md`.
Settings survive a reset (EEPROM bytes 0–5).

Core: **arduino:avr 1.8.8** (`arduino-cli core list`). No libraries (EEPROM.h ships with the core).

**Not yet run on hardware**: built and checked against a fake board in a headless browser only.

## Build

    fw/build.sh                                      # = arduino-cli compile -b arduino:avr:uno … led/
    fw/build.sh led arduino:avr:nano:cpu=atmega328old   # a Nano with the old 2 KB bootloader

It prints `Sketch uses 3844 bytes (11%) of program storage space. Maximum is 32256 bytes.` (globals 318 bytes, 15%)
and copies `led.ino.hex` to `../web/fw/led.ino.hex`, which the page flashes. No warnings from the sketch with
`--warnings all` (only the core's own `unused parameter` ones in new.cpp).

Outputs of the compile: `led.ino.hex` is Intel HEX of the application only (from 0x0000) — that is the one.
`led.ino.with_bootloader.hex/.bin` also contain Optiboot at the top of flash: **never** flash those through the
bootloader. `.elf` is for debugging, `.eep` is EEPROM content (empty here).

## Flashing (the page)

`web/stk500.js` talks STK500v1 to the bootloader over Web Serial: reset by DTR/RTS low → 250 ms → high, `GET_SYNC`
until `0x14 0x10`, read the signature (ATmega328P `1e950f`), `ENTER_PROGMODE`, then per 128-byte page `LOAD_ADDRESS`
(word address, lo hi) + `PROG_PAGE`, read every page back with `READ_PAGE` and compare, `LEAVE_PROGMODE` (the
sketch starts). Uno / new Nano: Optiboot at 115200 (max sketch 32256 bytes); old Nano: 57600 (max 30720). If the
chosen rate gets no answer the page tries the other once. Fuses, lock bits and the bootloader are never touched;
flashing does not erase EEPROM, so the saved settings stay. Not for a Mega 2560 (STK500v2) or a Leonardo/Micro (AVR109).

## LED pin on other boards

Genuine Uno / Nano and the common clones wire the **L** LED to pin 13 (PB5). Pin 13 is also SPI SCK: a shield using
SPI makes the LED flicker. Some clones have no L LED or a very dim one; the page still shows the state the firmware
drives.
