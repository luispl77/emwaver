# STM Firmware Workspace (`/stm`)

This folder contains the STM32 firmware source projects and helper scripts used to build/export firmware artifacts for EMWaver (a **Luís Marnoto** project).

The platform supports multiple MCU board targets. This workspace currently contains the STM32F042 firmware; additional STM targets, if added in the future, should live as separate projects within this workspace.

If you only read one thing first, read:
- `emwaver-firmware/Core/Src/main.c` (runtime behavior + protocol handling)
- `emwaver-firmware/USB_DEVICE/App/usbd_midi_if.c` (USB transport framing)
- `emwaver-firmware/Core/Inc/emw_proto.h` (opcode contract)

---

## 1) Scope and role in the repo

`/stm` is the **firmware-authoring workspace** for EMWaver supported boards. The current active project targets the STM32F042G6Ux (EMWaver board). It is responsible for:

- Device-side command execution (CC1101 radio, sampler, PWM, retransmit).
- USB MIDI SysEx transport (fixed 64-byte USB packets).
- Streaming modes used for high-rate sampling/retransmit behavior.
- Device metadata endpoints (firmware version, device name, signed identity reads).
- Building/exporting `.elf` and `.bin` artifacts for app bundling.

This folder does **not** own host app, desktop MCP, or product runtime logic; it is strictly MCU-side firmware and build helpers.

### Board-specific notes (STM32F042 — EMWaver board)

**MCU note:** the EMWaver board (coming soon) uses **STM32F042G6Ux**. The notes below are specific to this target.
- CubeMX/datasheet show many pins have timer alternate-functions (e.g. PB7 can expose TIM16/TIM17 complementary outputs on some configs), but **current firmware PWM support is limited to TIM2 on PA0–PA3** (see firmware `tim2_channel_from_pin`).
- Expanding PWM to more pins requires firmware work: mapping additional timers/channels + correct AF selection + managing peripheral conflicts.

**CubeMX pin→timer notes (STM32F042G6Ux):**
- A0 → TIM2 CH1
- A1 → TIM2 CH2
- A2 → TIM2 CH3
- A3 → TIM3 CH4
- A4 → TIM14 CH1
- A5 → TIM2 CH1
- A6 → TIM16 CH1, TIM3 CH1
- A7 → TIM14 CH1, TIM17 CH1, TIM1 CH1N, TIM3 CH2
- B6 → TIM16 CH1N
- B7 → TIM17 CH1N
- B8 → TIM16 CH1

**EMWaver board connector notes:**
- CN1 (2×4) exposes VCC/GND + SPI (`NSS`, `SCK`, `MOSI`, `MISO`) + GPIO (`GDO0`, `GDO1`, `GDO2`) and aligns with common CC1101-style 2×4 module headers.
- U4 (1×8) exposes `VCC`, `PB6`, `BOOT0`, `MISO`, `MOSI`, `NSS1`, `SCL`, `PB7` and aligns with common RC522-style 1×8 module headers.

**Important dev workflow:** app updaters flash a **`.bin`**, not firmware `.elf` directly.
The one script that produces a consumed artifact is
`emwaver-firmware/build_android_asset.sh`, which objcopies the Release `.elf` and
copies it to `android/app/src/main/assets/dfu/ir.dfu`. iOS has no counterpart:
updates go through ROM DFU, which iOS cannot drive (section 11).

---

## 2) Current structure

- `emwaver-firmware/` — active STM32CubeIDE firmware project, and the only firmware
  project there is. The per-board `emwaver-{ism,gpio,ir,rfid}-firmware/` layout is gone.
- `.gitignore` — keeps generated build metadata while preserving canonical build dirs and `.elf` artifact in-repo.

Inside `emwaver-firmware/`:

- `Core/`
  - `Src/main.c` — primary firmware logic and opcode dispatcher.
  - `Src/stm32f0xx_it.c` — IRQ handlers (TIM3 + USB are critical).
  - `Src/stm32f0xx_hal_msp.c` — peripheral pin/clock MSP init.
  - `Inc/main.h` — pin defines and shared declarations.
  - `Inc/emw_proto.h` — binary command protocol constants.
  - `Inc/emwaver_usb_io.h` — transport alias layer.
- `USB_DEVICE/`
  - `App/usbd_midi.c` — USB MIDI class implementation/descriptors.
  - `App/usbd_midi_if.c` — EMWaver frame decode/encode and RX/TX queues.
  - `App/usb_device.c` — USB stack bootstrap.
  - `Target/usbd_conf.c` — low-level PCD/HAL glue and IRQ priority setup.
- `Drivers/` + `Middlewares/` — vendored HAL/CMSIS/USB device sources.
- `Release/` — committed generated make build tree and resulting `emwaver-firmware.elf`.
- `STM32F042G6UX_FLASH.ld` — linker script.
- `emwaver-firmware.ioc` — STM32CubeMX project definition.

---

## 3) Firmware architecture (runtime)

### 3.1 Boot and init path

`main()` performs:
1. optional dev-only forced DFU (`EMW_FORCE_DFU_ON_BOOT`, default off),
2. HAL reset/init,
3. system clock setup (HSI48),
4. peripheral init (`GPIO`, `TIM2`, `TIM1`, USB, `TIM3`, `SPI1`),
5. infinite loop:
   - drains sampler ring if sampling mode is active,
   - processes one 18-byte command lane when available,
   - emits command responses as 36-byte superframes (command lane + stream lane).

### 3.2 Core execution model

The firmware processes **18-byte command lanes** received over USB MIDI.

- Request lane: `[opcode, args...]`.
- Response lane: `[status, payload...]`.
- Status values are in `emw_proto.h`:
  - `0x80` OK
  - `0x81` ERR

For streaming modes, command responses can be **piggybacked** onto outgoing stream frames via `pending_cmd_lane`.

### 3.3 Two-lane frame model

Decoded frame size: **36 bytes** (`EMW_SUPERFRAME_SIZE`).

- Lane 0 (bytes 0..17): command lane.
- Lane 1 (bytes 18..35): stream lane.

Transport layer maps this to a fixed USB transaction (details in section 4).

---

## 4) USB transport contract (device-side)

Implemented mainly in `USB_DEVICE/App/usbd_midi_if.c`.

### 4.1 Fixed USB packet rule

One firmware frame is transported in exactly one USB OUT transfer of 64 bytes.

- 16 USB-MIDI event packets × 4 bytes each = 64 bytes.
- MIDI payload reconstructed to 48 bytes SysEx.

Expected fixed SysEx bytes:

`F0 7D 'E' 'M' 'W' <42 encoded bytes> F7`

Validation failure causes packet drop.

### 4.2 7-bit packing

42 encoded bytes decode to 36 raw bytes via prefix/MSB grouping.

- each prefix byte stores MSBs for up to 7 following bytes,
- decoded output split into cmd lane + stream lane.

### 4.3 Buffer modes (`EMW_Buffer_Type`)

Defined in `usbd_midi_if.h`:

- `EMW_BUFFER_PACKET` — default command packet mode.
- `EMW_BUFFER_CIRCULAR` — retransmit streaming mode; stream lane appended to circular RX buffer.
- `EMW_BUFFER_DOUBLE` — sampling mode using ISR ring lanes.

### 4.4 TX behavior

- `MIDI_SendResponsePkt_FS` — blocking send with timeout.
- `MIDI_TrySendResponsePkt_FS` — non-blocking try-send.
- `MIDI_PollTx_FS` + `MIDI_QueueStatusPacket_FS` — delayed “BS” status packet emission.
- USB debug counters tracked: ok/busy/timeout/fail/rx.

---

## 5) Interrupt and timing model

### 5.1 TIM3 as hot-path tick source

`TIM3_IRQHandler` bypasses generic HAL IRQ dispatch for performance and calls `EMW_TIM3_Tick_ISR()` directly.

Rationale in code:
- 5µs tick target on 48MHz core,
- keep ISR minimal.

`EMW_TIM3_Tick_ISR()` dispatches to:
- `ISR_Sampler_raw()` in sampling mode,
- `ISR_Sampler_writing()` in retransmit mode.

### 5.2 USB IRQ priority

In `usbd_conf.c`:
- TIM3 kept at higher preemption priority,
- USB set lower so high-rate timing path remains deterministic.

---

## 6) Command protocol (implemented opcodes)

Opcode constants are in `Core/Inc/emw_proto.h`; handling is in `Core/Src/main.c`.

## 6.1 System

- `EMW_OP_VERSION (0x01)` → returns `[major, minor, patch]` from firmware constants.
- `EMW_OP_RESET (0x02)` → ACK then system reset.
- `EMW_OP_ENTER_DFU (0x06)` → destructive ROM DFU path (erase first flash pages + reset).

## 6.2 Device identity and naming

- `EMW_OP_IDENTITY_GET (0x07)`
  - reads signed identity blob from flash page at `0x08007800`.
  - supports:
    - `which=0` device id (16 bytes)
    - `which=1` proof chunk (16 bytes per chunk, 4 chunks total)
  - validates magic/version/length fields before returning data.
- `EMW_OP_HARDWARE_UID_GET (0x08)`
  - returns the STM32 factory-programmed 96-bit unique device identifier (12 bytes).
  - current implementation reads `HAL_GetUIDw0/1/2()` and returns the three 32-bit words in little-endian byte order.
  - intended use: local diagnostics and board/runtime metadata where needed. It must not be used as an activation, ownership, or device-limit gate for local hardware control.
- `EMW_OP_BOARD_GET (0x09)`
  - returns `emwaver` (the merged board), `ism-waver` or `infrared-waver`.
  - every board is the same MCU running the same firmware, so the slug is decided at boot by probes, not by a build flag: first a CC1101 (PARTNUM `0x00` / VERSION `0x14`); then, if a radio answered, PA0 is read with the internal pull-up on. The merged board wires PA0 to `IR_TX`, which carries the IR MOSFET gate's 5.1 kΩ pull-down, so PA0 reads low. On the ISM Waver PA0 is unconnected and reads high. PA0 is returned to a floating input afterwards.
  - the slug picks the IR transmit pin in both apps: PA0 (TIM2 CH1) on `emwaver`, PA2 (TIM2 CH3) on the Infrared Waver. On a radio board PA2 is GDO0, so IR must never be sent there.
  - **hardware dependency:** this needs PA0 wired to `IR_TX` on the merged board. The 2026-10-09 layout does not have that yet (see `hardware/merged-board/README.md` §0). Until it does, the merged board reads as `ism-waver`.
- `EMW_OP_NAME_GET (0x04)`
  - reads user device name from `0x08007C00` (up to 32 bytes).
- `EMW_OP_NAME_SET (0x05)`
  - erases name page and writes halfword chunks from command lane payload.

## 6.3 CC1101 (`EMW_OP_CC1101`, `0x50`) — ISM Waver only

Replaces the generic `SPI_XFER` that used to sit at `0x50`. The register map, RF
maths and preset sequences run on-device (`Core/Src/emw_cc1101.c`), so a full
register sweep is one round trip rather than ~75.

Every subcommand returns `ERR` on a board where no CC1101 answered at boot.

| Sub | Name | Request | Response |
| --- | --- | --- | --- |
| `0x00` | `INIT` | — | `partnum, version` (expect `0x00`, `0x14`) |
| `0x01` | `READ` | `addr` | `value` |
| `0x02` | `WRITE` | `addr, value` | — |
| `0x03` | `STROBE` | `cmd` | chip status byte |
| `0x04` | `READ_ALL` | — | `total, chunkCount`, then the snapshot over the stream lane |
| `0x05` | `GET_RF` | — | 15 bytes, see below |
| `0x06` | `SET_FREQ` | `u32 Hz` | — |
| `0x07` | `SET_MOD` | `mod` (2FSK=0 GFSK=1 ASK=3 4FSK=4 MSK=7) | — |
| `0x08` | `SET_DRATE` | `u32 bps` | — |
| `0x09` | `SET_BW` | `u32 Hz` | — |
| `0x0A` | `SET_DEV` | `u32 Hz` | — |
| `0x0B` | `SET_POWER` | `index 0..7` | — |
| `0x0C` | `PRESET` | `id` | — |
| `0x0D` | `PKT_SEND` | `len, data…` | — |
| `0x0E` | `PKT_RECV` | — | `len, rssi, lqi, payload…` |
| `0x0F` | `GDO_ASYNC` | `0\|1` | — |
| `0x10` | `GDO0_DRIVE` | `0\|1` | — |

`SET_POWER` indexes `{-30, -20, -15, -10, 0, 5, 7, 10}` dBm; firmware picks the PA
table for whichever band the radio is currently tuned to.

`PRESET` ids: `0` OOK_RX, `1` OOK_TX, `2` PKT_RX, `3` PKT_TX, `4` IDLE. The OOK
presets configure 433.92 MHz ASK/OOK at 100 kbps with asynchronous serial on
GDO0 — the raw capture/replay path the sampler reads.

### Who drives GDO0

GDO0 is PA2 and both ends of that net can drive it: in async RX the CC1101 puts
demodulated data out on it, in async TX the CC1101 reads it and the carrier is
gated by its level. So the MCU pin direction is not cosmetic, and the firmware
owns it rather than the apps:

- `PRESET OOK_RX` puts PA2 back to an input — the modem is driving.
- `PRESET OOK_TX` makes PA2 a push-pull output and drives it low, carrier off.
- `GDO_ASYNC 1` also releases PA2, for the same reason.

`GDO0_DRIVE` then only writes a level, and **errors** if PA2 is not currently an
MCU output. That refusal is the point: forcing the pin would put two push-pull
drivers on one wire whenever the radio happens to be in RX. Manual OOK keying is
therefore always `PRESET OOK_TX` first, then `GDO0_DRIVE 1` / `GDO0_DRIVE 0` —
which is what `cc1101.emw`'s `initTxAsk433()` + `toggleCarrier()` did host-side
on the ESP32.

`GET_RF` response layout:

```
[0..3]   carrier Hz          u32 LE
[4..7]   data rate bps       u32 LE
[8..9]   RX bandwidth kHz    u16 LE
[10..11] deviation Hz / 100  u16 LE
[12]     modulation          MDMCFG2 bits 6:4
[13]     TX power dBm        int8
[14]     MARCSTATE
```

### `READ_ALL` and the stream lane

A snapshot is 69 bytes (47 config + 14 status + 8 PATABLE), far past the 17-byte
command response payload, so it goes out over the stream lane — the same path
the sampler uses. The command lane answers first with `{total, chunkCount}`,
then five frames follow:

```
stream[0]    = 0xC1   (EMW_STREAM_TAG_CC1101_SNAPSHOT)
stream[1]    = chunk index
stream[2..17] = up to 16 payload bytes
```

The CC1101 PATABLE is write-only, so those 8 bytes are the firmware's shadow
copy of the last value written.

### Removed opcodes

`GPIO (0x10)`, `ADC (0x20)`, `UART (0x30)`, `I2C (0x40)`, the generic
`SPI_XFER (0x50)` and `HELP (0x03)` were deleted when the script engine was
dropped. Nothing outside a user script ever drove them, and the CC1101 is now
addressed directly. Deleting them recovered about 4 KB of flash.

## 6.4 Sampling (`EMW_OP_SAMPLE`, `0x60`)

Subcommands:
- `START`, `STOP`.

`START` behavior:
- configures selected pin as input,
- optional `tick_us` (minimum enforced 5µs),
- switches USB buffer mode to `DOUBLE`,
- starts TIM3 update IRQ,
- ISR packs sampled bits into 18-byte stream lanes,
- lanes are queued in bounded ring (`SAMPLER_RING_LANES=16`).

Overflow behavior:
- uses overflow lane + dropped-lane counter to avoid overwriting unsent data.

## 6.5 PWM (`EMW_OP_PWM`, `0x70`)

Subcommands:
- `FREQ`, `WRITE`, `STOP`.

`WRITE` accepts 12-bit value (`0..4095`) plus optional Hz.

Pin routing is dynamic and includes timers beyond TIM2:
- TIM2: PA0/PA1/PA2/PA5,
- TIM14: PA4,
- TIM16: PA6/PB8 (+ PB6 complement),
- TIM17: PA7 (+ PB7 complement).

Important conflict policy:
- TIM3 PWM routes intentionally excluded from mapping to avoid collisions with sampler/retransmit tick ISR.

Edge behavior:
- `value==0` => force pin low as GPIO,
- `value>=4095` => force pin high as GPIO,
- otherwise configure AF and start PWM route.

## 6.6 Retransmit (`EMW_OP_TRANSMIT`, `0x80`)

Subcommands:
- `START`, `STOP`.

`START`:
- selects TIM2 channel from pin index 0..3 (PA0..PA3),
- optional duty %, optional PWM Hz, optional tick_us,
- switches RX to circular mode and consumes incoming stream bits,
- TIM3 ISR toggles timer channel output enable according to incoming bits.

When done:
- stops TIM3,
- restores packet mode,
- stops selected PWM channel,
- flushes/frees RX buffer.

---

## 7) Pin/peripheral map in current firmware

### 7.1 Base peripheral setup

- USB FS: USB peripheral with remap support (PA11/PA12 remap enabled in MSP).
- SPI1: PA5 SCK, PA6 MISO, PA7 MOSI.
- TIM2 PWM channels configured for PA0..PA3 usage.
- TIM3: base timer for 5µs-class ISR tick.
- IR RX pin define: `PA1` (`IR_RX_Pin`) in `main.h`.
- RFID NSS define: `PA4` (`NSS_RFID_Pin`) in `main.h`.
- PB0 configured as `VCTL` output and driven low early in GPIO init.

### 7.2 Dynamic multiplexing caveat

PA5/PA6/PA7 are permanently SPI1 (AF0) for the CC1101. PA0..PA3 are shared
between the sampler, the retransmit path, and TIM2 PWM, and are reconfigured per
command. PB0 is `VCTL`, driven low at boot to select the 433 MHz antenna path on
the dual-band ISM Waver (a no-op on a single-band board).

---

## 8) Flash layout used by firmware

- `0x08000000` start of application flash.
- `0x08007C00` user device name page.

DFU entry routine intentionally erases early flash pages (starting at app base) so ROM empty-check falls into system DFU bootloader.

---

## 9) Build and artifact flow

## 9.1 The build

```
cd stm/emwaver-firmware
make          # -> build/emwaver-firmware.{elf,bin,hex}, then prints the budget
make size     # flash/RAM against the 32 KB / 6 KB part
make test     # host-run checks of the CC1101 RF encoders
make clean
```

`Makefile` is hand-maintained and portable. The STM32CubeIDE project
(`emwaver-firmware.ioc`, `.cproject`) is still the place to change pin/peripheral
configuration, but its generated `Debug/`/`Release/` make trees are gitignored:
they hardcode absolute paths from whichever machine last opened the project, and
the committed copies had drifted out of sync with the source list.

## 9.2 Flash budget

The STM32F042G6U6 has 32 KB of flash and 6 KB of RAM, and `make` prints usage
against both after every build. This is the binding constraint on the update
architecture — see section 10.

## 9.3 Firmware artifact

`build/emwaver-firmware.bin` is what the DFU flow writes at `0x08000000`.

---

## 10) Important implementation constraints

1. **Transport contract is strict**: fixed 64-byte USB transaction and fixed-size SysEx payload.
2. **Command lane size is fixed**: 18 bytes, so payload-heavy commands are constrained.
3. **Sampling/retransmit are ISR-sensitive**: avoid adding heavy logic in TIM3 path.
4. **TIM3 reserved for high-rate tick**: avoid repurposing TIM3 PWM routes in current architecture.
5. **DFU entry is destructive**: `EMW_OP_ENTER_DFU` intentionally wipes app start pages, so every update today is a full re-flash and cannot run on iOS.
6. **Flash is the hard limit**: about 6.3 KB free. A USB-MIDI bootloader (the thing that would make routine updates work from a phone) needs roughly 8 KB, so it does not fit on this MCU — see section 11.

---

## 11) Known drift / maintenance notes

- **The bootloader does not fit.** Deleting GPIO/ADC/UART/I2C and the generic SPI
  transfer recovered about 4 KB, but adding the CC1101 driver spent most of it
  back. Current usage is roughly 26.4 KB of 32 KB, leaving about 6.3 KB — short
  of the ~8 KB a self-update path needs. Until that is resolved (a larger-flash
  MCU on the merged board, or external staging flash), every update goes through
  destructive ROM DFU, which does not work on iOS.
- `stm/build_android_assets.sh` and `stm/update_firmware_bins.sh` were **deleted**
  rather than repaired. The first fanned out over four `emwaver-*-firmware/`
  directories that no longer exist, so it failed on its first line. The second
  copied a `.bin` to `firmware/`, `windows/` and `apple/` — all three now gone —
  and it ran `mkdir -p` on each, so running it would have recreated deleted trees
  rather than failing. Nothing consumed the `emwaver.bin` it produced. The build
  is `make` (section 9); the one consumed artifact comes from
  `emwaver-firmware/build_android_asset.sh`.

---

## 12) Suggested documentation maintenance rule for this folder

When firmware behavior changes (new opcode, pin map change, timing/ISR behavior change, transport framing change), update in same PR:

1. `Core/Inc/emw_proto.h` (protocol constants),
2. `Core/Src/main.c` (implementation),
3. this `stm/README.md` sections 6/7/10.

That keeps host and firmware teams aligned on the real contract.
