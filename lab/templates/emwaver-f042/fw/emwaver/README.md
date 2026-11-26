# EMWaver firmware (STM32F042G6U6)

A copy of `stm/emwaver-firmware` at firmware 1.0.3: Core/, USB_DEVICE/, Middlewares/ (ST USB device library as
CubeMX generated it), the linker script, the RF-maths test and a Makefile adapted for the Lab. One image runs on every
EMWaver board; `BOARD_GET` tells them apart at boot (CC1101 probe, then the PA0 strap, then an MFRC522 probe).

- `make` -> `build/emwaver.bin`, copied to `../../web/fw/emwaver/emwaver.bin` with a new `manifest.json`
  (size, SHA-256, version read from `Core/Src/main.c`), then the flash/RAM budget.
- ST's HAL and CMSIS are fetched by `vendor.sh` into `vendor/` the first time (pinned to what the product firmware
  carries): `cmsis_device_f0` v2.3.7, `stm32f0xx_hal_driver` v1.7.7, `cmsis_core` v5.4.0_cm0. Built this way the
  stock source gives the same bytes as the released 1.0.3 image (SHA-256 136c57c6…c445cd, 28,828 bytes).
- Budget: 32 KB flash, but the image must end below the device-name page at 0x08007C00 (31,744 bytes); 6 KB RAM.
  Stock uses 28,828 / 4,920.
- Opcodes: `Core/Inc/emw_proto.h`; dispatcher: the `switch (opcode)` in `Core/Src/main.c`; USB-MIDI framing:
  `USB_DEVICE/App/usbd_midi_if.c`.
- Bump `EMWAVER_FIRMWARE_VERSION_*` in `Core/Src/main.c` with every change: the page offers the update only when the
  board's version differs from the manifest's.
- `vendor/` and `build/` never go into a template.
