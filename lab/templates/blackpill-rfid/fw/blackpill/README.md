# Black Pill F411 bring-up firmware

STM32F411CEU6, 25 MHz HSE -> 96 MHz, USB CDC (0483:5740), LED PC13 blinks at 2 Hz,
`tick N uptime=… ms` every second. Commands over serial: `ping`, `info`, `dfu`, `help`.
`dfu` reboots into the ROM bootloader without BOOT0 (magic word in `.noinit` RAM, checked first thing in `main`).

v0.2 adds the EMWaver frame and the RC522. Wiring: SDA PA4, SCK PA5, MISO PA6, MOSI PA7, RST PA3 (3V3 only).
Byte-stream framing (this lab's definition; emw_proto.h only specifies the 36-byte frame): `0xA5 0x5A` + cmd lane[18] +
stream lane[18], both directions. Request cmd lane = `[opcode, args…]`, response = `[0x80|0x81, payload…]`; an RFID error
carries the mfrc522_status_t byte; `RFID_INIT` error carries the VersionReg value read.
`src/emw_mfrc522.{c,h}` and `src/emw_proto.h` are verbatim copies of the product firmware; `src/compat/main.h` + `src/hal_compat.c`
give the driver its HAL SPI/GPIO calls at register level (SPI1 /32 = 3 MHz).

Build: `make` -> `build/blackpill.bin`, copied to the app's `web/fw/blackpill.bin`, which the page flashes.

Vendor sources, fetched by `./vendor.sh` (which `make` runs when `vendor/` is missing), pinned and pruned to what is built:
- cmsis_device_f4 v2.6.9, cmsis_core v5.9.0_20250520
- stm32f4xx_hal_driver v1.8.5 (PCD + LL USB only; HAL_GetTick/HAL_Delay/HAL_RCC_GetHCLKFreq are provided in main.c)
- STM32CubeF4 v1.28.3 USB device library (Core + CDC class)

Confirmed on hardware 2026-10-13 (flash, CDC, 96 MHz).
