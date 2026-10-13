---
name: firmware
description: Building, flashing and talking to a microcontroller from the lab — target.json, fw_build, device_flash, the device bridge and its limits. Read before any firmware work.
---

# Firmware in the lab

## The loop

1. Write the firmware in `fw/<target>/`, with a `target.json` beside it.
2. `fw_build(target)`. Fix compiler errors until it builds; check the size against the part's flash and RAM.
3. `device_list()`. You need a lab page open and the board connected. If it isn't, say on the board
   exactly what to plug in or pick, then wait for the `[device]` turn.
4. `device_flash(target)`. The page fetches the image, checks its sha256 and writes it.
5. `device_watch(device, "<boot banner regex>")`, then wait. Read `device_log` to see what it printed.
6. Talk to it with `device_send`. Its answers land in the log.

## target.json

```json
{
  "name": "Black Pill F411 + RC522",
  "mcu": "STM32F411CEU6",
  "build": "make",
  "image": "build/blackpill.bin",
  "flash": {"method": "dfuse", "address": "0x08000000", "erase": "sectors"},
  "usb": {"run": "0483:5740", "dfu": "0483:df11"}
}
```

- **`build`** runs with bash in `fw/<target>/`.
- **`image`** is a raw `.bin` (`arm-none-eabi-objcopy -O binary`), not an ELF or a HEX.
- **`flash.method`:** `dfuse` (STM32 ROM DFU over WebUSB) is the one that exists today.
- **`flash.erase`:**
  - `sectors` erases only what the image covers, and suits F4 parts.
  - `mass` wipes the whole chip, and is what the F042 needs.
- **`usb`** says which VID:PID the page should look for in run mode and in the bootloader.

## Toolchain (STM32)

- `arm-none-eabi-gcc` is on PATH. A wrapper points it at newlib, so `-mcpu`/`-mfpu`/`-mfloat-abi` pick the
  right multilib on their own.
- **F411:** `-mcpu=cortex-m4 -mthumb -mfpu=fpv4-sp-d16 -mfloat-abi=hard`.
- **F042:** `-mcpu=cortex-m0 -mthumb`.
- `arm-none-eabi-objcopy`, `-size` and `-objdump` sit beside it.
- There is no HAL on the machine. Either fetch ST's sources into `fw/<target>/vendor/` with git, pinned to a
  tag (STMicroelectronics/cmsis_device_f4, stm32f4xx_hal_driver, and the STM32_USB_Device_Library from
  STM32CubeF4 for USB CDC), or write register-level code. Either way, commit the version you used in the
  folder's README.
- The EMWaver product firmware at `/src/emwaver/stm/emwaver-firmware` is read-only reference:
  - `Core/Inc/emw_proto.h` is the opcode contract.
  - `Core/Src/emw_mfrc522.c` is the RC522 driver, pins PA3–PA7.
  - Its USB is MIDI. Lab boards use CDC instead, so Web Serial reaches them on any OS with no driver.

## Black Pill F411

- 25 MHz HSE. Run at 96 MHz with PLL M=25 N=192 P=2 Q=4, so USB gets its 48 MHz.
- USB FS on PA11/PA12, the LED on PC13 (active low), and the KEY button on PA0.
- **ROM DFU:** hold BOOT0, tap NRST, release BOOT0. If it doesn't enumerate as `0483:df11`, PA10 is
  floating: ask for 10k from A10 to GND.
- **Getting into DFU from firmware without a button:** set a magic word in RAM that survives reset, reset,
  then at startup jump to the system memory bootloader at `0x1FFF0000` (MSP from `0x1FFF0000`, PC from
  `0x1FFF0004`). Do this before clocks and peripherals are set up. Old firmware stays intact until the new
  image is written.
- **Flash sectors:** 0–3 are 16 KB (0x08000000–0x0800FFFF), 4 is 64 KB, 5–7 are 128 KB. A 40 KB image
  erases sectors 0–2.

## Never

- **Option bytes** and read-out protection: never write them.
- **The bootloader:** never erase it.
- **Wiring:** never guess it. If the AGENTS.md table doesn't match what the firmware needs, ask.
- **Lines and polling:** don't wake yourself per line, and don't poll the log in a loop. Watch a pattern instead.
