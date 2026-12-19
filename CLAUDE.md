# EMWaver Repository Guide

EMWaver (`emwaver.ai`) is an open-source electronics workbench by **Luís Marnoto**: describe what you want to build, plug in an Arduino, ESP32, ESP8266, STM32, Raspberry Pi Pico, or EMWaver board, and build & flash straight from the browser.

## Key Directories

- `hardware/` — Open-hardware EasyEDA schematics, PCBs, BOMs, and enclosures.
- `stm/` — STM32F042 USB-MIDI firmware for the EMWaver IR + 433 MHz board.
- `ios/` — Native iOS app (Core MIDI over USB-C).
- `android/` — Native Android app (USB-MIDI).
- `lab/` — EMWaver Lab web shell (`main.py`, `host.py`, `hostrun.py`, `ui/`, `os-ui/`, `knowledge/`, `templates/`, `apps/`).
- `docs/` — Protocol specs (`ir-protocols.md`, `ir-protocol-vectors.json`, `timings-vectors.json`, `lab.md`).

## Running `lab/` Locally (With Private Runtime)

`lab/` expects `KERNEL_DIR` (default `lab/kernel`, gitignored) pointing to the agent runtime checkout:

```bash
KERNEL_DIR=/path/to/kernel node lab/os-ui/build.mjs
KERNEL_DIR=/path/to/kernel LAB_STATE=/path/to/state ./lab/run.sh
```

Required environment variables for production operation (`LAB_ADMINS`, `LAB_ACCESS_TEAM`, `LAB_ACCESS_AUD`, `KERNEL_DIR`) are supplied externally by the service manager and never committed to this repository.

## Principles

- Keep `lab/knowledge/skills/` accurate and verified against real toolchains (ARM GCC, `arduino-cli`, `esptool`, `dfu-util`, UF2).
- Never commit API keys, credentials, personal emails, or deployment secrets.
- Hardware files, firmware, native apps, and MCU skills are licensed under MIT (`LICENSE`).
