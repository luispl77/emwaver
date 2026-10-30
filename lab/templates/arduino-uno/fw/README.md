# Arduino Uno / Nano blink + echo

ATmega328P (Uno, Nano), FQBN `arduino:avr:uno`. `blink/blink.ino` blinks `LED_BUILTIN` (pin 13) at 1 Hz, prints
`emwaver avr alive <n>` every second at 115200 baud and answers every line it receives with `echo: <line>`.

Core: **arduino:avr 1.8.8** (`arduino-cli core list`). No libraries.

## Build

    fw/build.sh                                       # = arduino-cli compile -b arduino:avr:uno … blink/
    fw/build.sh blink arduino:avr:nano:cpu=atmega328old   # a Nano with the old 2 KB bootloader

It prints `Sketch uses 2290 bytes (7%) of program storage space. Maximum is 32256 bytes.` (globals 279 bytes) and
copies `blink.ino.hex` to `../web/fw/blink.ino.hex`, which the page flashes.

Outputs of the compile: `blink.ino.hex` is Intel HEX of the application only (from 0x0000) — that is the one.
`blink.ino.with_bootloader.hex/.bin` also contain Optiboot at the top of flash: **never** flash those through the
bootloader. `.elf` is for debugging, `.eep` is EEPROM content (empty here).

## Flashing (the page)

`web/stk500.js` talks STK500v1 to the bootloader over Web Serial: reset by DTR/RTS low → 250 ms → high, `GET_SYNC`
until `0x14 0x10`, read the signature (ATmega328P `1e950f`), `ENTER_PROGMODE`, then per 128-byte page `LOAD_ADDRESS`
(word address, lo hi) + `PROG_PAGE`, read every page back with `READ_PAGE` and compare, `LEAVE_PROGMODE` (the
sketch starts). Uno / new Nano: Optiboot at 115200 (max sketch 32256 bytes); old Nano: 57600 (max 30720). If the
chosen rate gets no answer the page tries the other once. Fuses, lock bits, EEPROM and the bootloader are never
touched. Not for a Mega 2560 (STK500v2) or a Leonardo/Micro (AVR109).
