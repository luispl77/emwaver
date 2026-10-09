# EMWaver

EMWaver is a proprietary **IR + Sub-GHz specialist** by **Luís Marnoto**: a
pocket-sized board that plugs into a phone, and the iOS and Android apps that
drive it.

## How It Works

```text
iPhone / Android app
  -> USB-C, class-compliant USB-MIDI
  -> STM32F042 board (CC1101 433 MHz + IR)
```

That is the whole stack. There is no relay, no WebSocket, no Wi-Fi, no cloud
account, and no scripting language.

**USB-MIDI is what makes this work.** A class-compliant MIDI device is
recognised by iOS through Core MIDI with no MFi chip and no certification, and
by Android with no driver. It is the one USB device class a phone will talk to
freely, so a $10 board can be a first-class iPhone accessory.

The apps are fully local and make **no network calls at all**. Remote codes are
bundled in the apps and rendered to microsecond pulses on-device; remotes,
captured signals and device control never leave the phone. [emwaver.ai](https://emwaver.ai)
serves the public pages and the WebUSB flasher, and nothing else.

## The Device

One board, two jobs:

- **Infrared** — browse 14,847 remotes by brand, press a key to transmit, or
  learn a key off a real remote. The catalogue ships inside the app; nothing is
  fetched.
- **Sub-GHz** — CC1101 on 433 MHz: raw capture and replay, manual carrier
  keying, the full register model, and fixed-length packet mode.

The shipping board merges the two existing prototypes (the Infrared Waver and
the dual-band ISM Waver) into a single 433 MHz + IR design with no GPIO headers
and a USB-C plug that seats directly in a phone. It is the only device. It is
in design and not yet ordered, and its EasyEDA source is in
[`hardware/merged-board`](hardware/merged-board/README.md).

Development runs on the two prototype boards, whose design files are in
[`hardware/`](hardware/README.md).

## Firmware

One firmware for both boards, in [`stm/emwaver-firmware`](stm/README.md). It
speaks a binary opcode protocol over a 48-byte SysEx mini-frame and owns the
CC1101 register maths, so the apps issue one opcode where they used to issue
dozens of SPI transfers. `BOARD_GET` distinguishes the boards by probing for a
radio at boot rather than by a build flag.

```sh
cd stm/emwaver-firmware
make        # build + report the flash budget
make test   # host-run checks of the CC1101 RF encoders
```

Flashing goes through the STM32 ROM bootloader — there is no room on the MCU for
a bootloader of our own — driven from [emwaver.ai/flash](https://emwaver.ai/flash)
over WebUSB. That works in Chrome on desktop and on Android; iOS cannot access
USB devices at all, so recovery from an iPhone is not possible.

## Repository Map

| Path | Purpose |
| --- | --- |
| `ios/` | iOS app (SwiftUI, Core MIDI) |
| `android/` | Android app (Java, platform MIDI APIs) |
| `stm/` | STM32F042 firmware — the shared target for both boards |
| `web/` | emwaver.ai: public pages and the WebUSB flasher |
| `hardware/` | Hardware design archive |
| `docs/` | Planning and technical notes |

## License

EMWaver is proprietary software and hardware collateral.

Copyright (c) 2026 Luís Marnoto Lopes. All rights reserved.
