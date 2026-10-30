---
name: stm32
description: STM32 boards (Black Pill F411 first) — compile with arm-none-eabi-gcc and make here, flash from the app's page over WebUSB DfuSe, run and read its USB serial. Proven on hardware. Read before any STM32 work.
---

# STM32 in the lab (proven on a Black Pill F411, 2026-10-13)

**Start from the template:** `/src/emwaver/lab/templates/blackpill-rfid/`. It is a working F411 app, confirmed on
hardware: USB CDC console, DFU from firmware (no buttons), DfuSe flasher in the page (`web/dfu.js`), RC522 on top.
Copy it into `<app>/`, keep what the app needs and delete the rest. Your folder holds all the person's apps; every
path below is inside `<app>/`.

## 1. Compile

- `arm-none-eabi-gcc` 14.2, `-objcopy`, `-size`, `-objdump` and `make` are on PATH; gcc already finds newlib.
  - **F411:** `-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard`.
  - **F042:** `-mcpu=cortex-m0 -mthumb`.
- Firmware lives in `<app>/fw/<target>/`. `cd <app>/fw/<target> && make`: the template's Makefile builds
  `build/<target>.bin` (raw, `objcopy -O binary`) and copies it to `<app>/web/fw/<target>.bin`, where the page
  fetches it. Read the `-size` line against the part: F411 512 KB flash / 128 KB RAM.
- ST's sources are fetched pinned by `vendor.sh`, which `make` runs when `vendor/` is missing (copy the
  template's): `STMicroelectronics/cmsis_device_f4`, `stm32f4xx_hal_driver`, the USB device library from
  `STM32CubeF4`. Or write register-level code. Write the versions in the folder's README. `vendor/` and `build/`
  never go into a template.
- **Read-only reference:** `/src/emwaver/stm/emwaver-firmware` (admins only): `Core/Inc/emw_proto.h` is the
  EMWaver opcode contract, `Core/Src/emw_mfrc522.c` the RC522 driver. Its USB is MIDI; lab boards use CDC, which
  Web Serial opens on any OS with no driver. The template carries verbatim copies of both.

## 2. Flash: STM32 ROM DFU (DfuSe) over WebUSB, from the page

- The page's Flash button calls `navigator.usb.requestDevice({filters:[{vendorId:0x0483, productId:0xdf11}]})`;
  once Chrome has been granted the bootloader, `navigator.usb.getDevices()` returns it with no click.
- `web/dfu.js` in the template is the flasher. Its rules, if you change it:
  - Find the interface by class `0xFE`, subclass `0x01`, claim it; `wIndex` is its number.
  - After every DNLOAD poll GETSTATUS until the state leaves `dnBUSY`, then sleep `bwPollTimeout`.
  - Block 0 commands: `0x21` + LE32 sets the address pointer; `0x41` + LE32 erases the sector holding it. Erase
    only the sectors the image covers (a mass erase is slow on an F411).
  - Data: block `2 + i` writes 2048 bytes at `pointer + i*2048`. Verify with ABORT, pointer, UPLOAD; if UPLOAD
    stalls, say "not verified" rather than failing.
  - Leave: pointer to the image base, a zero-length DNLOAD to block 0, GETSTATUS. The board resets; the error
    that follows means it worked.
- **Getting into DFU:**
  - The first time: hold **BOOT0**, tap **NRST**, release BOOT0. It appears as `0483:df11`. If it doesn't, PA10
    is floating: ask for 10k from A10 to GND.
  - After that, from firmware with no buttons (the template's `dfu` command): a magic word in `.noinit` RAM,
    reset, and first thing in `main` (before clocks) set MSP from `*(uint32_t*)0x1FFF0000` and jump to
    `*(uint32_t*)0x1FFF0004`.

## 3. Run: the serial console and the way back to you

- After the reset the board's USB CDC port appears (`0483:5740` in the template). A page button calls
  `navigator.serial.requestPort()`; read the port, show the lines (the template's `link.js` splits text from
  binary frames), and POST them to `/api/stream?name=<app>` (`log.js`).
- They land in `<app>/workspace/streams/<app>.log`. Attach `tail -f <app>/workspace/streams/<app>.log | grep
  --line-buffered '<what matters>'` to be woken by the lines that matter, never by every line, and never poll.
- Ask the person to press Connect and do the thing; then read the log, don't guess what it printed.

## Black Pill F411 facts

- 25 MHz HSE. 96 MHz with PLL M=25 N=192 P=2 Q=4, which gives USB its 48 MHz.
- USB FS on PA11/PA12, LED on PC13 (active low), KEY button on PA0.
- Flash sectors: 0–3 are 16 KB (0x08000000–0x0800FFFF), 4 is 64 KB, 5–7 are 128 KB.

## Never

- Write option bytes or read-out protection, or erase the bootloader.
- Guess wiring: if AGENTS.md doesn't say it, ask, and say exactly which pin goes where. 3.3 V parts from 3V3 only.
- Wake yourself on every line the board prints, or poll a log in a loop.
