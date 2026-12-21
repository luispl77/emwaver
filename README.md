<picture>
    <source media="(prefers-color-scheme: dark)" srcset="/.github/assets/dark_theme_banner.png">
    <source media="(prefers-color-scheme: light)" srcset="/.github/assets/light_theme_banner.png">
    <img
        alt="EMWaver — Open-source 433 MHz + IR USB-C board and browser workbench"
        src="/.github/assets/light_theme_banner.png">
</picture>

# EMWaver

- [EMWaver Official Website](https://emwaver.ai) - Plug in a board, describe what you want, and EMWaver writes the firmware and control app, compiles it, and flashes it over USB with no installs.
- [EMWaver Desktop App](https://emwaver.ai/download) - Standalone app for macOS (Apple Silicon & Intel), Windows, and Linux with a native USB/serial/MIDI picker and remembered device grants.
- [EMWaver Mobile Apps](https://emwaver.ai/mobile) - Drive the EMWaver board from your phone over USB-C: [iOS App Store](https://apps.apple.com/app/id6747035939), [TestFlight beta](https://testflight.apple.com/join/b93xkUS5), and [Android closed testing](https://play.google.com/apps/testing/com.emwaver.emwaverandroidapp).
- [Device & Open Hardware](https://emwaver.ai/device) - Schematics, PCB layouts, Gerbers, BOMs, pick-and-place files, printable cases, and the next-revision [Unified board](https://emwaver.ai/device/unified) in design.
- [Learn & Guides](https://emwaver.ai/learn) - Five short lessons covering USB-MIDI, infrared remotes, 433 MHz signals, capture/replay, and building your own app.

# The Device

EMWaver is an open-hardware pocket USB-C board with a **433 MHz CC1101 radio** and **infrared RX/TX**, powered by an **STM32F042G6U6** microcontroller. It talks over class-compliant **USB-MIDI** — no drivers on desktop or Android, and no MFi chip on iPhone.

<table>
  <tr>
    <td align="center" width="33%">
      <img src="/lab/ui/landing/board-top.webp" alt="EMWaver board in its clear case showing the 433 MHz radio module, antenna, 2x4 header, IR parts, and USB-C" width="100%" /><br />
      <sub><b>EMWaver board</b><br />433 MHz radio, IR RX/TX, 2&times;4 header, clear case</sub>
    </td>
    <td align="center" width="33%">
      <img src="/hardware/emwaver-link/catalog/images/IMG_0184.webp" alt="EMWaver board plugged directly into a phone over USB-C running the app" width="100%" /><br />
      <sub><b>Direct USB-C to phone</b><br />Class-compliant USB-MIDI, no drivers or MFi chip</sub>
    </td>
    <td align="center" width="33%">
      <img src="/lab/ui/device-catalog/hardware/unified/emwaver-board.webp" alt="EMWaver Unified PCB layout rendered from EasyEDA source" width="100%" /><br />
      <sub><b>Unified board (in design)</b><br />Discrete CC1101 + IR layout from EasyEDA source</sub>
    </td>
  </tr>
</table>

## Hardware Specs

| Component | Spec |
| --- | --- |
| Microcontroller | STM32F042G6U6, 48 MHz, 32 KB Flash, 6 KB RAM, native USB |
| Radio | 433 MHz CC1101 (`EBYTE E07-400M10S`) |
| Infrared | IRM-H638T receiver and IR LED |
| Expansion header | 2&times;4 header: `GND`, `3.3V`, `PB6`, `PA14`, `SPI`, `PB7` |
| Connector | USB-C (direct to computer or phone) |
| Transport | Class-compliant USB-MIDI SysEx (64-byte USB packets) |

## Open Hardware Files

The entire design is open under MIT — study how it is built or have one fabricated:

- [Schematic (PDF)](/hardware/emwaver-link/Schematic_EMWAVER_LINK_2026-03-26.pdf)
- [PCB layout (PDF)](/hardware/emwaver-link/PCB_PCB_EMWAVER_LINK_2026-03-26.pdf)
- [Gerbers (ZIP)](/hardware/emwaver-link/Gerber_EMWAVER_LINK_PCB_EMWAVER_LINK_2026-03-26.zip)
- [Bill of materials (CSV)](/hardware/emwaver-link/BOM_EMWAVER_LINK_2026-03-26.csv)
- [Pick and place (CSV)](/hardware/emwaver-link/PickAndPlace_PCB_EMWAVER_LINK_2026-03-26.csv)
- [Printable case (STL)](/hardware/emwaver-link/EMWAVER_LINK_CASE.stl)
- [Open in EasyEDA](https://easyeda.com/editor#project_id=ff8874c19a5b45968e60fea450903b20) · [OSHWLab project](https://oshwlab.com/maarnotto/stm32usb-c_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy_copy)

> **Unified board (in design):** A separate next-revision board merging 433 MHz and infrared with a discrete CC1101 chip is documented in [`hardware/merged-board/`](/hardware/merged-board/README.md). EasyEDA is the single source of truth; the board is not yet ordered.

# The App

Open **[emwaver.ai/lib/emwaver](https://emwaver.ai/lib/emwaver/)** in any Chromium browser, in **[EMWaver Desktop](https://emwaver.ai/download)**, or in the native **[iOS](https://apps.apple.com/app/id6747035939)** / **[Android](https://play.google.com/apps/testing/com.emwaver.emwaverandroidapp)** apps to control the EMWaver board directly over USB-MIDI.

<table>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/lab/ui/landing/app/remotes-dark-d.webp">
        <img src="/lab/ui/landing/app/remotes-light-d.webp" alt="Remotes tab showing a Samsung TV remote key grid" width="100%" />
      </picture>
      <p align="center"><b>Remotes</b><br /><sub>Learn the keys of your own remote, or pick one of 14,847 ready-made ones.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/lab/ui/landing/app/sampler-dark-d.webp">
        <img src="/lab/ui/landing/app/sampler-light-d.webp" alt="Sampler tab showing a recorded 433 MHz remote waveform" width="100%" />
      </picture>
      <p align="center"><b>Sampler</b><br /><sub>Record any pin raw, zoom into the signal, and send it back.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/lab/ui/landing/app/subghz-dark-d.webp">
        <img src="/lab/ui/landing/app/subghz-light-d.webp" alt="Sub-GHz tab showing a 433 to 434.8 MHz scan" width="100%" />
      </picture>
      <p align="center"><b>Sub-GHz</b><br /><sub>Every CC1101 setting, and a scan that shows what is sending.</sub></p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="/lab/ui/landing/app/packet-dark-d.webp">
        <img src="/lab/ui/landing/app/packet-light-d.webp" alt="Packet tab showing modem settings, receive, and transmit controls" width="100%" />
      </picture>
      <p align="center"><b>Packet</b><br /><sub>Receive and send radio packets with your own modem settings.</sub></p>
    </td>
  </tr>
</table>

# Supported Hardware

Beyond the EMWaver board itself, EMWaver Lab includes toolchain skills, Library apps, and browser/desktop flashers for the most common microcontroller families:

| Family | Boards | Transport / Flasher |
| --- | --- | --- |
| **EMWaver** | EMWaver board (STM32F042 + CC1101 433 MHz + IR) | Web MIDI (control) · WebUSB DFU (firmware update) |
| **Arduino (AVR)** | Uno, Nano, Mega | Web Serial / STK500 |
| **ESP32 & ESP8266** | ESP32 DevKit, NodeMCU, Wemos D1 (Wi-Fi, BLE, GPIO, sensors) | Web Serial / esptool |
| **STM32** | Black Pill (`STM32F411` / `F401`), `STM32F042` | WebUSB DFU |
| **Raspberry Pi Pico** | RP2040 / RP2350 (Pico, Pico W, Pico 2, Pico 2 W) | UF2 / Web Serial |

Full hardware archive and ancestor boards (Infrared Waver, ISM Waver, GPIO Waver, RFID Waver, and more) live in [`hardware/`](/hardware/README.md).

# Contributing

Our goal is to build a practical, open ecosystem around EMWaver hardware, firmware, and browser tools. Ideas, bug reports, hardware fixes, and pull requests are welcome.

## I need help

Check the [Learn guides](https://emwaver.ai/learn) and [Device pages](https://emwaver.ai/device) first. If you still have a question or want to share a build, join our [Discord Server](https://discord.gg/WyUrBt7jtX).

## I want to report an issue

Check existing [Issues](https://github.com/luispl77/emwaver/issues) before opening a new one. Include your board model, platform (Desktop, Chromium browser, iOS, or Android), app or firmware version, and clear steps to reproduce.

## I want to propose a new feature

Open an issue describing the workflow or hardware capability you want to add and which part of the stack it touches (`hardware/`, `stm/`, `desktop/`, `ios/`, `android/`, or `lab/`). You can also discuss ideas in [Discord](https://discord.gg/WyUrBt7jtX).

## I want to contribute code

1. Confirm your contribution fits the repository layout below and is compatible with the [MIT License](/LICENSE).
2. Keep hardware changes synced with their EasyEDA source files (see [`hardware/README.md`](/hardware/README.md)).
3. Run the relevant checks locally (firmware build/tests, Desktop syntax check, Android unit tests, or iOS polyfill tests).
4. Open a [Pull Request](https://github.com/luispl77/emwaver/pulls) with a short description of what changed and how you tested it.

# Development

The EMWaver stack spans embedded **C** (STM32F042 firmware), **JavaScript / Electron** (Desktop app), **Swift / SwiftUI** (iOS shell), **Java / Gradle** (Android shell), and **Python / JavaScript / HTML** (EMWaver Lab web shell, skills, and Library apps).

## Requirements

Supported development platforms:

- **macOS** (Apple Silicon & Intel) — required for building the iOS app in Xcode
- **Windows 10/11** (x64)
- **Linux** (Ubuntu / Debian / Arch x64) — add your user to `dialout` (or `uucp`) for serial/USB access

Toolchains depending on what you build:

- **STM32 firmware:** `arm-none-eabi-gcc`, `make`, and a C compiler for native unit tests
- **Desktop app:** Node.js 20+ and npm
- **Android app:** JDK + Android SDK / Android Studio
- **iOS app:** Xcode (iOS 17+ target) and Node.js for JS polyfill tests

## Cloning source code

```shell
git clone https://github.com/luispl77/emwaver.git
cd emwaver
```

## Building STM32 firmware

The portable Makefile builds the STM32F042G6U6 firmware without STM32CubeIDE:

```shell
cd stm/emwaver-firmware
make          # builds build/emwaver-firmware.{elf,bin,hex}
make size     # prints flash/RAM budget (32 KB / 6 KB)
make test     # runs native CC1101 math tests
```

## Flashing STM32 firmware

Put the EMWaver board into the STM32 ROM bootloader (DFU mode), plug it in over USB-C, and update it from:

- **Desktop / Chromium browser:** open [emwaver.ai/lib/emwaver](https://emwaver.ai/lib/emwaver/) and run the firmware update flow over WebUSB DFU.
- **Android (`2.1.1+`):** run firmware update directly in the Android app over native WebUSB DFU.

iOS has no WebUSB access, so firmware updates run from a computer or Android.

## Running EMWaver Desktop

```shell
cd desktop
npm install
npm start     # opens https://emwaver.ai inside Electron
```

Build installers:

```shell
npm run dist:mac     # macOS .dmg + .zip (arm64, x64)
npm run dist:win     # Windows NSIS installer (x64)
npm run dist:linux   # Linux .AppImage + .deb (x64)
```

## Building mobile apps

Android unit tests (no emulator or device required):

```shell
cd android
./gradlew :app:testDebugUnitTest
```

iOS Web MIDI polyfill test (runs under Node, no Mac required):

```shell
node ios/scripts/test-midi-polyfill.cjs
```

Open `ios/EMWaver.xcodeproj` in Xcode to build and run on iPhone (iOS 17+).

## Documentation

- [Hardware archive](/hardware/README.md) - Prototype boards, build files, and ordering checklist
- [Unified board design](/hardware/merged-board/README.md) - Discrete CC1101 + IR board specification and EasyEDA source
- [STM32 firmware](/stm/README.md) - Pinouts, USB-MIDI SysEx transport, opcodes, and firmware notes
- [Desktop app](/desktop/README.md) - Electron wrapper, USB/serial picker, signing, and Linux udev notes
- [iOS app](/ios/README.md) - Native shell, Core MIDI bridge, and App Store architecture
- [Android app](/android/README.md) - USB-MIDI/DFU shell, unit tests, and protocol details
- [IR protocols](/docs/ir-protocols.md) - Protocol notes and timing vectors
- [EMWaver Lab architecture](/docs/lab.md) - Web shell, skills, and sandbox layout

## Note on the hosted agent runtime (`KERNEL_DIR`)

The hardware designs, STM32 firmware, Desktop app, native iOS and Android apps, MCU skills (`lab/knowledge/`), starter and Library web apps (`lab/templates/`, `lab/apps/`), and static pages are completely standalone.

The hosted AI backend in `lab/` (`lab/run.sh`, `lab/hostrun.py`, `lab/os-ui/build.mjs`) is a shell against a private agent runtime supplied externally via the `KERNEL_DIR` environment variable and is not included in this repository.

# Project structure

- `hardware/` - EasyEDA schematics, PCB layouts, Gerbers, BOMs, pick-and-place CSVs, and printable cases for the EMWaver board family
- `stm/` - STM32F042G6U6 USB-MIDI firmware (IR TX/RX, CC1101 433 MHz radio, pulse sampler, packet mode) and native tests
- `desktop/` - Cross-platform Electron app for macOS, Windows, and Linux with native USB/serial/MIDI picker
- `ios/` - Native SwiftUI iOS shell with Core MIDI bridge over USB-C
- `android/` - Native Android shell with USB-MIDI and WebUSB DFU bridges
- `lab/` - EMWaver Lab web shell:
  - `lab/knowledge/` - Microcontroller build/flash skills (`arduino`, `esp32`, `esp8266`, `stm32`, `rp2040`, `emwaver`) and agent prompts
  - `lab/templates/` - Starter projects for supported MCU families
  - `lab/apps/` - Library web apps and the browser EMWaver USB-MIDI app
  - `lab/ui/` - Landing page, workspace UI, `/device`, `/learn`, `/blog`, `/download`, `/mobile`, `/pricing`, `/terms`, `/privacy`
  - `lab/os-ui/` - React workspace chat component source
  - `lab/main.py`, `lab/host.py`, `lab/hostrun.py` - HTTP API, sandboxed runner, billing, and agent shell
- `docs/` - IR protocol vectors, timing references, hardware notes, and architecture docs
- `scripts/` - Media rendering, IR database import, and tooling helpers
- `tools/` - Supporting utilities
- `.github/` - GitHub Actions CI workflows and README banner assets

Also see the `README.md` files inside those directories for further details.

# Links

- Website: [emwaver.ai](https://emwaver.ai)
- Desktop app: [emwaver.ai/download](https://emwaver.ai/download)
- Mobile apps: [emwaver.ai/mobile](https://emwaver.ai/mobile)
- App Store (iOS): [apps.apple.com/app/id6747035939](https://apps.apple.com/app/id6747035939)
- TestFlight (iOS beta): [testflight.apple.com/join/b93xkUS5](https://testflight.apple.com/join/b93xkUS5)
- Google Play (Android beta): [play.google.com/apps/testing/com.emwaver.emwaverandroidapp](https://play.google.com/apps/testing/com.emwaver.emwaverandroidapp)
- Discord: [discord.gg/WyUrBt7jtX](https://discord.gg/WyUrBt7jtX)
- Releases: [github.com/luispl77/emwaver/releases](https://github.com/luispl77/emwaver/releases)
- License: [MIT](LICENSE)
