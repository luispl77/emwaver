# EMWaver — Current State

Contributor orientation for the repository as it exists today.

## What EMWaver Is

EMWaver is a proprietary IR + Sub-GHz specialist by Luís Marnoto: a pocket-sized
board on a USB-C plug, plus the two native phone apps that drive it.

```text
iOS / Android app  ->  USB-MIDI over USB-C  ->  STM32F042 firmware  ->  CC1101 433 MHz + IR
```

- **One device.** An STM32F042G6U6 board with a CC1101 433 MHz radio and IR
  receive/transmit. The shipping board merges the two prototypes (Infrared
  Waver, dual-band ISM Waver) into one design: 433 MHz only, IR in the freed
  space, no GPIO headers.
- **Two clients.** The iOS app and the Android app *are* the product. There is
  no desktop app and no browser control panel.
- **One transport.** Class-compliant USB-MIDI. This is the whole reason the
  product works: iOS accepts a class-compliant MIDI device through Core MIDI
  with no MFi chip and no certification, and Android needs no driver. No Wi-Fi,
  no Bluetooth, no relay, no pairing.
- **Five screens, both platforms.** Home (connection, board, firmware version,
  terminal), Remotes, Sampler, Sub-GHz, Packet.
- **Fully offline, no accounts, no backend.** Neither app makes a network call
  of any kind. The remote catalogue — 14,847 remotes, 358,572 codes — is bundled
  in the app, protocol frames are rendered to microsecond pulses on-device, and
  remotes, captured signals and device state never leave the phone. There is
  nothing to be offline *from*: no server, no API, no account, no sync. Adding
  one back is a product decision, not a refactor.

## Supported Platforms

| Platform | Surface | Status |
|----------|---------|--------|
| iOS / iPadOS | Native SwiftUI app, Core MIDI | Active; held from release until the apps are ready |
| Android | Native Java app, `android.media.midi` | Active; held from release until the apps are ready |

There are no macOS, Windows, or Linux apps. Mobile is the only client surface.

## Architecture Boundaries

Device capability belongs in **firmware**, not in the apps. The CC1101 register
maths lives on the device precisely so the two apps do not each carry a copy to
drift from — a new radio feature is a new opcode, not a new byte-assembly
helper. The apps orchestrate; they never sit in a microsecond timing path.

Both apps must stay behaviourally identical. A change to one is incomplete until
the other matches.

`Timings` exists twice — `android/…/signal/Timings.java` and
`ios/EMWaver/Managers/Timings.swift` — and must stay byte-identical. Change both
together and hold them to the shared fixture at `docs/timings-vectors.json`,
where the Java is the reference.

### Removed, and not coming back

The `.emw` script engine, the AI agent, the Stripe store, the WebSocket relay
and pairing, Continual sign-in, the browser `/air` workspaces, the ESP32-S3 Air
as the product board, and general-purpose GPIO/ADC/UART/I2C device commands.
RFID is returning on iOS/Android as a dedicated opcode group (see
`docs/rfid-gpio-waver.md`). New capability ships as a hardcoded screen in the two apps and a
dedicated opcode in firmware — never as user scripts, and never as another
peripheral server.

The `esp/` and `firmware/` trees were deleted from the working tree on
2026-08-08. They remain in git history, and that is where they stay.

## Repo Layout

```text
emwaver/
├── android/          Native Android app (Java, android.media.midi)
├── ios/              Native iOS/iPadOS app (SwiftUI, Core MIDI)
├── stm/              STM32F042 firmware workspace
├── web/              emwaver.ai: public pages and the /flash WebUSB tool
├── hardware/         Hardware design archive
├── scripts/          Repo tooling
├── videos/           Product video assets
└── docs/             Contributor and planning docs
```

## Firmware Constraints

The target is the STM32F042G6U6 only: **32 KB flash, 6 KB RAM**, both close to
full. `make` prints the budget after every build — treat a regression as a
defect. Integer maths only; there is no FPU. Updates go through the ROM DFU
bootloader and are destructive, which is why iOS cannot flash.

## Documentation Routing

User documentation lives on the website: https://emwaver.ai/docs/

Contributor docs stay close to the subsystem they describe; prefer the local
folder README for implementation details.

| Doc | Purpose |
|-----|---------|
| `CLAUDE.md` | Repo-wide product policies and contribution guardrails |
| `docs/CURRENT.md` | Current-state orientation |
| `docs/PLANNING.md` | Active priorities and next steps |
| `docs/SCHEDULE.md` | Short-term execution tracker |
| `docs/RELEASES.md` | Release state |
| `docs/rfid-gpio-waver.md` | RFID Waver / GPIO Waver pins, firmware opcodes, `emw` debug tool |
| `docs/timings-vectors.json` | Shared Timings conformance fixture (Java is the reference) |
| `docs/reference-scripts/` | Historical `.emw` scripts — reference only, deliberately preserved |
