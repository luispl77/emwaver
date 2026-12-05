# EMWaver firmware (STM32F042G6U6)

A copy of `stm/emwaver-firmware` at firmware 1.0.3, plus the Lab's 1.0.4 and 1.0.5 changes (below): Core/, USB_DEVICE/,
Middlewares/ (ST USB device library as CubeMX generated it), the linker script, the RF-maths test and a Makefile adapted for the Lab. One image runs on every
EMWaver board; `BOARD_GET` tells them apart at boot (CC1101 probe, then the PA0 strap, then an MFRC522 probe).

- `make` -> `build/emwaver.bin`, copied to `../../web/fw/emwaver/emwaver.bin` with a new `manifest.json`
  (size, SHA-256, version read from `Core/Src/main.c`), then the flash/RAM budget.
- ST's HAL and CMSIS are fetched by `vendor.sh` into `vendor/` the first time (pinned to what the product firmware
  carries): `cmsis_device_f0` v2.3.7, `stm32f0xx_hal_driver` v1.7.7, `cmsis_core` v5.4.0_cm0. Built this way the
  stock source gives the same bytes as the released 1.0.3 image (SHA-256 136c57c6…c445cd, 28,828 bytes).
- Budget: 32 KB flash, but the image must end below the device-name page at 0x08007C00 (31,744 bytes); 6 KB RAM.
  Stock 1.0.3 uses 28,828 / 4,920; 1.0.4 uses 29,508 / 4,940; 1.0.5 uses 30,500 / 4,956 (1,244 bytes free).
- 1.0.4 (Lab, 2026-12-05; SHA-256 1c5fc8a1…1a1948, 29,508 bytes, built with the box's ARM GCC 14.2.1): RFID INIT takes
  optional (cs, rst) pins, `90 00 16 17` = an RC522 on the EMWaver's CN1 header (NSS PB6, RST PB7), sharing SPI1 with
  the CC1101; TRANSMIT accepts pins past PA3 (not PA4-PA7): flat at 100% duty, carrier on TIM16/TIM17 routes (PB6, PB7);
  the RC522's SELECT sends WUPA (with one retry) so a card halted by the previous READ/WRITE answers. See `emw_proto.h`. To get the stock bytes back, build the 1.0.3 source.
- 1.0.5 (Lab, 2026-12-05; SHA-256 5ffaae8d…197c8e59 — full hash in `web/fw/emwaver/manifest.json` — 30,500 bytes, same
  toolchain): CN1 is the nRF24L01+ module pinout (1 GND, 2 3.3V, 3 PB6, 4 PA14, 5 SCK, 6 MOSI, 7 MISO, 8 PB7), so
  - new op `0xA0` NRF24 (`Core/Src/emw_nrf24.c`): INIT `A0 00 [csn ce]` (default CSN PA14, CE PB6; probes SETUP_AW),
    XFER `A0 01 n bytes` (one CSN-low SPI transaction, n <= 16), CE `A0 02 0|1|2` (low/high/20 us pulse), SCAN
    `A0 03 passes` (RPD sweep of channels 0..125, `passes` <= 32, ~30 ms a pass, 126 counts back as 8 stream frames
    tagged 0xC2 — `send_stream_chunks()`, shared with the CC1101 READ_ALL). SPI1 stays mode 0 / 750 kHz for both chips.
  - PA14 (SWCLK, pulled down after reset) is pulled up at boot (`MX_GPIO_Init`), so a header module's CSN/NSS is high
    while the CC1101 is probed; SWD still works until an INIT makes PA14 a GPIO output.
  - RFID INIT with new pins releases the old ones (CS to a pulled-up input, RST to an input; never PA4), and a failed
    INIT leaves a header NSS pulled up. The EMWaver RFID module on CN1 is `90 00 0E 16` (NSS PA14, RST PB6).
- Building here: the 1.0.4 and 1.0.5 images were built from a copy of this folder with `Drivers` linked to
  `stm/emwaver-firmware/Drivers` and `LAB_ARM=~/.local/arm-gcc/root/usr PATH=lab/bin:$LAB_ARM/bin:$PATH make`
  (lab/bin/arm-none-eabi-gcc is the wrapper that points the box's GCC at its newlib). A clean rebuild gives the same
  SHA-256.
- Opcodes: `Core/Inc/emw_proto.h`; dispatcher: the `switch (opcode)` in `Core/Src/main.c`; USB-MIDI framing:
  `USB_DEVICE/App/usbd_midi_if.c`.
- Bump `EMWAVER_FIRMWARE_VERSION_*` in `Core/Src/main.c` with every change: the page offers the update only when the
  board's version differs from the manifest's.
- `vendor/` and `build/` never go into a template.
