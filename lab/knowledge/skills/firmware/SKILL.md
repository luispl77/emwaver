---
name: firmware
description: Building firmware here and flashing it from your own page over WebUSB — toolchain, Black Pill F411 facts, DfuSe, what never to do. Read before any firmware work.
---

# Firmware in the lab

## The loop, all of it yours

1. Write the firmware in `<app>/fw/<target>/` (your folder holds all the apps; each is `<app>/`) and build it with `make`. Start from a template in
   `/src/emwaver/lab/templates/` when one fits: `blackpill-rfid` is a working F411 CDC + DfuSe + RC522 base. The output has to be a raw `.bin`
   (`arm-none-eabi-objcopy -O binary`). Check its size against the part's flash and RAM.
2. `make` copies the `.bin` into `<app>/web/fw/<target>.bin`. The lab serves `web/` as it is at
   `/app/<app>/`, so the page fetches `fw/<target>.bin` with no build step.
3. Your page flashes it:
   - A "Connect" button calls `navigator.usb.requestDevice({filters:[{vendorId:0x0483, productId:0xdf11}]})`.
   - Run DfuSe on the device you get back.
   - Once Chrome has been granted the bootloader, `navigator.usb.getDevices()` returns it with no click.
4. After the reset, the board's USB CDC port appears. A page button calls `navigator.serial.requestPort()`.
   Read the port, show the lines, and POST them to `/api/stream?name=<app>`; they land in
   `<app>/workspace/streams/<app>.log`, which you `tail -f | grep` in an attach.

## Toolchain (STM32)

- `arm-none-eabi-gcc` (14.2), `-objcopy`, `-size`, `-objdump` and `make` are on PATH. A wrapper points gcc
  at newlib.
- **F411:** `-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard`.
- **F042:** `-mcpu=cortex-m0 -mthumb`.
- The network is open, but nothing else of this machine is reachable. Fetch ST's sources with git,
  pinned to a tag, with a `vendor.sh` that `make` runs (copy the template's), or write register-level code:
  - `STMicroelectronics/cmsis_device_f4`
  - `STMicroelectronics/stm32f4xx_hal_driver`
  - the USB device library from `STMicroelectronics/STM32CubeF4`

  Write the versions you used in the folder's README. `vendor/` and `build/` never go into a template.
- **Read-only reference:** `/src/emwaver/stm/emwaver-firmware`.
  - `Core/Inc/emw_proto.h` is the EMWaver opcode contract.
  - `Core/Src/emw_mfrc522.c` is the RC522 driver, on PA3–PA7.
  - Its USB is MIDI. Lab boards should use CDC, which Web Serial opens on any OS with no driver.

## STM32 ROM DFU (DfuSe) over WebUSB

`/src/emwaver/web/lib/emwaver/dfu.ts` works for the F042. It is TypeScript; port it to plain JS in
`web/` and adapt it:

- Find the interface by class `0xFE`, subclass `0x01`, then claim it. `wIndex` is that interface's number.
- After every DNLOAD, poll GETSTATUS until the state leaves `dnBUSY`, then sleep `bwPollTimeout`. A single
  sleep isn't enough.
- **Commands go to block 0:**
  - `0x21` + LE32 address sets the address pointer.
  - `0x41` + LE32 address erases the sector holding that address.
  - `0x41` on its own is a mass erase. It's slow on an F411, so erase sectors instead.
- **Data:** block `2 + i` writes 2048 bytes at `pointer + i*2048`.
- **Verify:** send ABORT, set the pointer again, then UPLOAD blocks `2 + i`. If UPLOAD stalls, report
  "not verified" instead of failing.
- **Leave:** set the pointer to the image base, send a zero-length DNLOAD to block 0, then GETSTATUS. The
  board resets, and the error that follows means it worked.

## Black Pill F411

- 25 MHz HSE. Run at 96 MHz with PLL M=25 N=192 P=2 Q=4, which gives USB its 48 MHz.
- USB FS on PA11/PA12, LED on PC13 (active low), KEY button on PA0.
- **Flash sectors:** 0–3 are 16 KB (0x08000000–0x0800FFFF), 4 is 64 KB, 5–7 are 128 KB. Erase only the
  sectors the image covers.
- **ROM DFU:** hold BOOT0, tap NRST, release BOOT0. It should appear as `0483:df11`. If it doesn't, PA10
  is floating: ask for 10k from A10 to GND.
- **DFU from firmware, with no buttons:**
  1. Keep a magic word in a RAM section that isn't zeroed, and reset.
  2. First thing at startup, before clocks or peripherals, check for the word.
  3. If it's there, set MSP from `*(uint32_t*)0x1FFF0000` and jump to `*(uint32_t*)0x1FFF0004`.

## Never

- **Option bytes** and read-out protection: never write them.
- **The bootloader:** never erase it.
- **Wiring:** never guess it. If AGENTS.md doesn't match what the firmware needs, ask.
- **Board output:** don't wake yourself on every line it prints, and don't poll a log in a loop.
