# RFID Waver and GPIO Waver

RFID Waver (MFRC522, 13.56 MHz) docks onto GPIO Waver (the bare STM32F042 USB
board). Together they are the MIFARE Classic reader/writer that cloned cards from
the Android app in 2025, and that capability is coming back — **on iOS and Android
only**. The macOS `emw` command-line tool is a debugging aid, not a product.

This reverses the earlier "RFID is removed and not coming back" line in
`CLAUDE.md` (decision: Luís, 2026-10-13). The rest of that list stands: no script
engine, no generic GPIO/ADC/UART/I2C opcodes, no peripheral server. RFID returns as
**one dedicated opcode group plus a hardcoded screen**, the way every other
capability ships.

## Firmware: the same one, extended

There is no separate RFID firmware. `stm/emwaver-firmware/` gains:

- `Core/Src/emw_mfrc522.c` / `Core/Inc/emw_mfrc522.h` — the MFRC522 driver,
  ported from the `emwaver-rfid-firmware` project (`MFRC522.c`, last in tree at
  `fca4737c`; first written in `96e4ec0a`). Same chip sequence as before.
- `EMW_OP_RFID` (`0x90`) in `emw_proto.h`, dispatched in `main.c`.
- Boot probe: with no CC1101 answering, the firmware tries the MFRC522 and
  `BOARD_GET` reports `rfid-waver`. The `0x90` group errors on any other board.

Cost: **+2,144 bytes flash** (28,356 / 32,768, 4,412 free), +16 bytes RAM.

### What changed from the 2025 driver

| Old (`emwaver-rfid-firmware`) | Now |
|---|---|
| ASCII CDC command line (`rfid read --block=… --auth=… --key=…`) | binary opcodes over USB-MIDI, like everything else |
| spin-count timeout (`i = 2000`) | 30 ms wall-clock deadline |
| write ACK never checked (`// || (recvBits != 4)` commented out) | both write ACK nibbles checked; NAK is its own status |
| `MI_OK/MI_ERR`, reply was a bare string | `mfrc522_status_t`, carried in the ERR payload |
| silent on 7/10-byte UIDs | `ERR_UNSUPPORTED` |
| `RESET` driven low, never raised | RST driven high at init |

### Opcodes (`0x90`)

Every block transaction is self-contained on the device (REQA → anticollision →
select → authenticate → transfer → halt). The host holds no card state, so a card
leaving the field mid-sequence cannot wedge anything.

| Sub | Name | Request (after `[0x90, sub]`) | OK payload |
|---|---|---|---|
| `00` | INIT | — | MFRC522 version (`91`/`92`/`B2`) |
| `01` | FIELD | `on` (0/1) | — |
| `02` | SELECT | — | ATQA[2], UID[4], SAK |
| `03` | READ | `block`, `keyType`, `key[6]` | 16 bytes |
| `04` | STAGE | `data[16]` | — |
| `05` | WRITE | `block`, `keyType`, `key[6]` | — |

`keyType` is `0x60` (key A) or `0x61` (key B). A write is 26 bytes of arguments
against a 16-byte request lane, hence STAGE then WRITE. ERR carries one payload
byte: `1` no card, `2` protocol/collision, `3` UID check, `4` 7/10-byte UID,
`5` auth failed, `6` card NAK.

### What the app has to build

Cloning is app-side orchestration over those opcodes: read blocks 0–63 (1K) with
the keys the user has, keep the dump, then write it to a blank card. Things to
remember from the 2025 version:

- **Magic cards.** Writing block 0 only works on "magic" cards. Gen2 / CUID cards
  take a normal authenticated write to block 0, which `WRITE` already does. Gen1a
  cards need the unauthenticated `0x40`/`0x43` backdoor sequence — **not
  implemented**; add it as a sub-opcode if those cards matter.
- **Sector trailers.** Blocks 3, 7, 11, … hold the keys and access bits. Writing a
  bad trailer bricks the sector, so the screen should confirm before touching one.
- **Keys.** Factory `FFFFFFFFFFFF` was the default and what the old screen used.
  Everything else is the user's to supply.
- Use it on cards you own or are authorised to copy.

## Pins

Both boards use the same STM32F042G6U6. The schematics are the authority
(`hardware/gpio-waver/Schematic_GPIO_WAVER_2026-03-26.pdf`,
`hardware/rfid-waver/Schematic_RFID_WAVER_2026-03-26.pdf`); pin 1 is the dotted end
on both headers.

### GPIO Waver — headers

**U4 (1×7)** — the RFID/SPI header:

| Pin | Net | MCU |
|---|---|---|
| 1 | SPI1_MOSI | PA7 |
| 2 | SPI1_MISO | PA6 |
| 3 | SPI1_SCK | PA5 |
| 4 | SPI1_NSS | PA4 |
| 5 | USART2_RX | PA3 |
| 6 | GND | — |
| 7 | +5V (VBUS after the D15 diode) | — |

**U2 (1×8):**

| Pin | Net | MCU |
|---|---|---|
| 1 | USART2_TX | PA2 |
| 2 | VCC (3.3 V) | — |
| 3 | BOOT0 | BOOT0 |
| 4 | USART1_RX | PB7 |
| 5 | USART1_TX | PB6 |
| 6 | SYS_SWCLK | PA14 |
| 7 | SYS_SWDIO | PA13 |
| 8 | GND | — |

USB is on PA11 (D−) / PA12 (D+). The 3.3 V rail is an NCP114 from +5V. The DFU
switch pulls BOOT0 high.

### RFID Waver — headers

**H1 (1×7)** mates U4 pin for pin; **H2 (1×8)** mates U2 and only pin 1 is used.

| Header pin | Net | MFRC522 | Firmware |
|---|---|---|---|
| H1-1 | MOSI | MOSI | PA7, SPI1 |
| H1-2 | MISO | MISO | PA6, SPI1 |
| H1-3 | SCK | SCK | PA5, SPI1 |
| H1-4 | SDA | SDA (NSS) | PA4, GPIO output, idles high |
| H1-5 | RST | NRSTPD | PA3, GPIO output — **low = power-down**; also pulled to VCC by R1 (10k) |
| H1-6 / H1-7 | GND / +5V | — | — |
| H2-1 | IRQ | IRQ | PA2 — wired, **not used** (the driver polls) |

SPI is mode 0, 48 MHz / 64 = 750 kHz. The MFRC522 runs from its own 27.12 MHz
crystal and a local NCP114 3.3 V rail; the antenna is `TX1`/`TX2` through the
matching network (L3/L4 2.2 µH, C-values in the BOM) — do not change the geometry
without retuning.

### Same pins on other boards

PA4/PA5/PA6/PA7 are the CC1101's SPI bus on the ISM Waver, which is why one
firmware serves both: the boot probe asks which chip answers.

### Open points to confirm on hardware

1. **H1 pins 6/7.** The schematic render shows a single +5V symbol across both;
   U4 has GND on pin 6. Mated boards worked in 2025, so this is almost certainly
   rendering, but check the PCB PDF before anyone builds a cable.
2. **RST.** The 2025 firmware drove `PB6` as "RESET" and never raised it — that
   pin came from a copied CubeMX file and is not on the RFID Waver. The chip ran
   because R1 pulls RST high. The new driver drives **PA3**, which is what the
   schematic wires. If INIT ever reports no chip, probe H1-5 first.
3. **IRQ on PA2** is also USART2_TX and, on the merged board, TIM2_CH3 / GDO0.
   Fine while unused; do not configure PA2 as an output on this board.

## `emw` — macOS debug tool

`tools/emw-cli/` — a SwiftPM package, CoreMIDI, same SysEx codec as the apps.

```sh
cd tools/emw-cli && swift build -c release
.build/release/emw ports
.build/release/emw board              # rfid-waver
.build/release/emw rfid init          # MFRC522 version 0x92
.build/release/emw rfid select        # ATQA / UID / SAK
.build/release/emw rfid read 4 --key A --keyhex FFFFFFFFFFFF
.build/release/emw rfid dump          # blocks 0..63
.build/release/emw raw 90 02          # any opcode, hex
```

Not a product surface and nothing in the apps depends on it.

## Status

| Piece | State |
|---|---|
| Firmware driver + opcodes | builds; **not run on hardware** |
| `emw` CLI | builds; codec cross-checked, **not run against a board** |
| iOS / Android RFID screen | not started |
| Gen1a magic-card backdoor | not started |

The next step is bring-up: flash an RFID Waver, run `emw rfid init` then
`select` then `read`, and only then build the screens against a proven protocol.
