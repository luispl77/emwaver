# EMWaver

**[emwaver.ai](https://emwaver.ai)** — describe the electronics you want, plug in a microcontroller board, and EMWaver writes the firmware and control app, compiles it, and flashes it from the desktop app (macOS, Windows, Linux) or any Chromium browser.

This repository holds the open-source EMWaver hardware designs (STM32F042 + CC1101 433 MHz + IR), STM32 USB-MIDI firmware, cross-platform desktop app, native iOS and Android apps, microcontroller skills, Library web apps, and the EMWaver Lab web shell.

Join the community on [Discord](https://discord.gg/WyUrBt7jtX).

## Supported Hardware

- **Arduino (AVR)** — Uno, Nano, Mega (Web Serial / STK500)
- **ESP32 & ESP8266** — Wi-Fi, BLE, GPIO, sensors (Web Serial / esptool)
- **STM32** — Black Pill (STM32F411/F401), STM32F042 (WebUSB DFU)
- **Raspberry Pi Pico** — RP2040 / RP2350 (UF2 / Web Serial)
- **EMWaver board** — open-hardware pocket USB-C board (STM32F042 + CC1101 433 MHz radio + IR RX/TX) communicating over class-compliant **USB-MIDI** with no drivers and no MFi chip

## Repository Layout

- `hardware/` — EasyEDA schematics, PCB layouts, Gerbers, BOMs, and CAD enclosures for the EMWaver board family (see `/device` and the separate in-design Unified board at `/device/unified`).
- `stm/` — STM32F042 USB-MIDI firmware (IR transmit/receive, CC1101 Sub-GHz, pulse sampler, packet mode).
- `desktop/` — Electron desktop app for macOS (Apple Silicon & Intel), Windows, and Linux with built-in USB/serial/MIDI picker and remembered device grants (`emwaver.ai/download`).
- `ios/` — Native iOS app (Core MIDI over USB-C, Remotes, Sampler, Sub-GHz, Packet).
- `android/` — Native Android app (USB-MIDI, Remotes, Sampler, Sub-GHz, Packet).
- `lab/` — EMWaver Lab web shell:
  - `lab/knowledge/` — Microcontroller build/flash skills (`arduino`, `esp32`, `esp8266`, `stm32`, `rp2040`, `emwaver`) and agent prompts.
  - `lab/templates/` & `lab/apps/` — Starter apps, Library apps, and the browser EMWaver USB-MIDI app.
  - `lab/ui/` — Landing page, workspace UI, `/device`, `/learn`, `/blog`, `/pricing`, `/terms`, `/privacy`.
  - `lab/os-ui/` — React workspace chat component source.
  - `lab/main.py`, `lab/host.py`, `lab/hostrun.py` — HTTP API, sandboxed runner, multi-currency billing, and personal/per-app agent shell.
- `docs/` — IR protocol vectors, timing references, hardware notes, and architecture docs.
- `scripts/` — Media rendering, IR database import, and tooling helpers.

## Note on the Hosted Agent Runtime (`KERNEL_DIR`)

The hardware designs, STM32 firmware, native iOS/Android apps, MCU skills (`lab/knowledge/`), starter & Library web apps (`lab/templates/`, `lab/apps/`), and static pages are completely standalone.

The hosted AI backend in `lab/` (`lab/run.sh`, `lab/hostrun.py`, `lab/os-ui/build.mjs`) is a shell against our private agent runtime, supplied externally via the `KERNEL_DIR` environment variable and not included in this repository.

## License

MIT — see [LICENSE](LICENSE).
