# EMWaver Lab — spec (draft)

**Status: draft for Luís to review, 2026-10-13. Nothing in here is built yet.**
Section 2 lists the decisions that need an answer before work starts.

## 1. What it is

A page on the emwaver site where we plug a board into a computer and, from the
browser:

1. **Flash** it with any firmware image we have built.
2. **Talk** to it through small browser apps written against that firmware.
3. **Run experiments** and keep the results.

It starts with one board and one app: a **Black Pill (STM32F401/F411) wired to an
RC522 module**, and an **RFID reader** app. After that, each new firmware we build
is one more catalogue entry, and each new thing we want to do with a board is one
more app.

It is a development bench, not a product surface. The iOS and Android apps stay
the product. Nothing here is linked from the public navigation until we decide
it should be.

### What it is not

- **Not an in-browser compiler.** Firmware is built on a dev machine with `make`
  and committed as an image, the way `firmware/emwaver.bin` already is. The lab
  flashes images; it does not build them. (It also flashes a local `.bin` you
  pick, for builds that are not committed yet.)
- **Not a backend.** The site stays a static export: no API, no accounts, no
  database. Firmware images are static files. Experiment results stay in the
  browser and export as files.
- **Not the `.emw` script engine coming back.** Apps are hardcoded screens against
  fixed opcodes.

## 2. Decisions needed

| # | Question | Recommendation |
|---|---|---|
| 1 | **How do browser apps talk to a running board?** | WebUSB for the Black Pill, Web MIDI for existing EMWaver boards, one protocol over both. See 4.2. |
| 2 | **Which Black Pill?** F401CCU6 or F411CEU6 | One image that runs on both (84 MHz, F401 limits). Confirm which board is on the desk so the first bring-up is against the right one. |
| 3 | **RC522 wiring** | The table in 5.1 — same MCU pins as the RFID Waver, so the driver is shared unchanged. |
| 4 | **Route name** | `/lab`. Unlisted and `noindex` until we say otherwise. |
| 5 | **USB identity for lab firmware** | Needs a VID/PID. The current firmware borrows ST's `0483:5740`. For the lab I propose the pid.codes test pair `1209:0001`, with a real allocation before anything leaves the bench. |
| 6 | **Does `/flash` stay?** | Yes, unchanged for end users. The lab reuses its DFU code. |

## 3. What exists today

| Piece | State |
|---|---|
| `web/app/flash` + `web/lib/emwaver/dfu.ts` | WebUSB DfuSe flasher, working, F042 only (mass erase, one image) |
| `stm/emwaver-firmware` | F042 firmware; MFRC522 driver and `0x90` RFID opcodes added today, **not yet run on hardware** |
| `tools/emw-cli` | macOS debug CLI over CoreMIDI, **not yet run against a board** |
| `firmware/emwaver.bin` | Committed image, **now older than the firmware source** (predates the RFID opcodes) |
| Black Pill firmware | Does not exist |
| Lab page | Does not exist |

The GPIO Waver plugged in today did not enumerate (the Mac saw it on the CC line
but never on the data lines), so the F042 RFID path is still unproven. The Black
Pill route does not depend on fixing that.

## 4. Architecture

```
            firmware/catalog.json + images          (committed)
                       │  build step copies + hashes
                       ▼
   ┌──────────────────────── /lab (static page) ────────────────────────┐
   │  Catalogue  →  Flasher (WebUSB DFU)                                │
   │                                                                    │
   │  Connect    →  Transport ── WebUSB bulk  (lab firmware)            │
   │                          └─ Web MIDI     (EMWaver product boards)  │
   │                    │                                               │
   │                    ▼  36-byte frames, same opcodes                 │
   │  Apps:  Console · RFID reader · (next ones)                        │
   └────────────────────────────────────────────────────────────────────┘
```

### 4.1 Firmware catalogue

`firmware/catalog.json` is the list of everything flashable. One entry per image:

```json
{
  "id": "blackpill-rc522",
  "name": "Black Pill + RC522",
  "mcu": "STM32F401CC / STM32F411CE",
  "image": "blackpill-rc522.bin",
  "address": "0x08000000",
  "erase": "sectors",
  "transport": "webusb",
  "apps": ["console", "rfid"],
  "source": "stm/blackpill-firmware",
  "builtFrom": "<commit>"
}
```

- `web/scripts/copy-firmware.mjs` already copies `emwaver.bin` into the static
  export and writes its SHA-256. It grows to do the same for every catalogue
  entry and emit `public/firmware/catalog.json`.
- The page re-hashes each image after download and refuses to flash on mismatch,
  as `/flash` does now.
- **Adding a firmware** = build it, drop the `.bin` in `firmware/`, add an entry.
  No page code changes unless it needs a new app.
- `erase` matters: the F042 takes a mass erase; the F4 has 16/64/128 KB sectors
  and should erase only the ones the image covers. `dfu.ts` gains a sector-erase
  path; the F042 path is untouched.

### 4.2 Talking to a running board

The protocol does not change: a **36-byte frame** = 18-byte command lane
(`[opcode, args…]` → `[status, payload…]`) + 18-byte stream lane, exactly as
`emw_proto.h` defines it. What differs per board is how the frame crosses USB.

| | Lab firmware (Black Pill) | Product firmware (F042 boards) |
|---|---|---|
| USB interface | vendor-specific, two bulk endpoints | class-compliant USB-MIDI |
| Browser API | **WebUSB** | **Web MIDI** (SysEx) |
| Frame on the wire | 36 raw bytes | 36 bytes, 7-bit encoded in SysEx |

Why two: Chrome refuses to let WebUSB claim audio-class interfaces, and USB-MIDI
is audio class. So a page cannot reach the product firmware over WebUSB at all —
that firmware is MIDI because iOS requires it. Web MIDI reaches it fine.

For new lab firmware there is no iOS constraint, so it uses plain WebUSB: no
SysEx encoding, no MIDI permission prompt, and the same API the flasher uses.

The page hides this behind one `Transport` interface (`send(request) →
response`, plus a stream callback). Apps never know which is underneath, so the
RFID reader works on a Black Pill and on an RFID Waver alike.

*Alternative considered:* make the Black Pill speak USB-MIDI too, reusing the
existing class code and the `emw` CLI as-is. Less new firmware, but every future
lab firmware inherits the 7-bit SysEx tunnel for no reason. Say so if you prefer
it — it is a smaller first step.

### 4.3 Apps

An app is a React component given a connected `Transport`. The catalogue entry
says which apps a firmware supports; the page shows those once a board connects
and answers `BOARD_GET`.

v1 apps:

- **Console** — send any opcode as hex, see the reply; named shortcuts for the
  core ones (version, board, UID, enter DFU). Every exchange is logged with a
  timestamp. This is the tool for firmware that has no app yet.
- **RFID reader** — section 6.

## 5. Black Pill + RC522 firmware

New project `stm/blackpill-firmware/`, built with `make` like the F042 one.

### 5.1 Wiring

Standard RC522 breakout, powered from the Black Pill's **3V3** pin (not 5 V).

| RC522 pin | Black Pill pin | Note |
|---|---|---|
| SDA (SS) | PA4 | chip select, idles high |
| SCK | PA5 | SPI1 |
| MOSI | PA7 | SPI1 |
| MISO | PA6 | SPI1 |
| RST | PA3 | low = power-down |
| IRQ | — | unused, the driver polls |
| 3.3V / GND | 3V3 / G | |

These are the same MCU pins the RFID Waver uses, deliberately: `emw_mfrc522.c` is
compiled into both firmwares from one source file.

Board facts used: 25 MHz crystal, USB on PA11/PA12, LED on PC13 (blinks fast if
the clock fails to start, since USB cannot report anything at that point).

### 5.2 What is shared and what is new

| Shared with `stm/emwaver-firmware` (same files, not copies) | New for the Black Pill |
|---|---|
| `emw_proto.h` opcode contract | clock, GPIO, SPI init for the F4 |
| `emw_mfrc522.c/.h` driver | USB vendor interface (bulk in/out) |
| ST USB device core library | USB low-level glue for the F4's OTG core |
| RFID opcode dispatcher (moved out of `main.c` so both call it) | small `main.c`: core opcodes + RFID |

ST's F4 HAL and CMSIS device files get vendored (the subset used, about what the
F0 project already carries). They are BSD-3-Clause, same as the F0 ones in the
tree.

### 5.3 Opcodes in v1

`VERSION`, `BOARD_GET` (answers `blackpill-f401` or `blackpill-f411`, read from
the chip ID), `HARDWARE_UID_GET`, `ENTER_DFU`, and the whole `0x90` RFID group
(INIT, FIELD, SELECT, READ, STAGE, WRITE). Nothing else — no sampler, PWM or
CC1101 on this board until an experiment needs them.

### 5.4 Entering the bootloader

On the F042, `ENTER_DFU` erases the start of flash, which is destructive. The F4
does not need that: the firmware sets a flag, resets, and jumps to the ROM
bootloader. So on the Black Pill, **"Update" from the page is one click and
non-destructive** — no BOOT0 button, and a cancelled flash leaves the old
firmware intact.

BOOT0 + reset remains the fallback for a blank or broken board.

## 6. RFID reader app (v1)

One screen:

- **Card** — Scan: ATQA, UID, SAK, and the card type they imply. Optional
  auto-poll while the tab is open.
- **Read** — one block, or the whole card (64 blocks for a 1K). Key A or B, key
  as 12 hex digits, default `FFFFFFFFFFFF`. Blocks that fail show *why* (no card,
  wrong key, NAK) using the firmware's status codes, not a generic error.
- **Dump view** — sector-grouped hex, trailer blocks and the UID block marked.
- **Write** — one block from hex input. Writing a sector trailer or block 0 asks
  for confirmation, because a bad trailer bricks the sector.
- **Clone** — write a saved dump to the card in the field, data blocks first,
  with a per-block result list. Block 0 only succeeds on Gen2/CUID magic cards.
- **Save / load** — dumps export as `.json` (with UID, keys used, timestamp) and
  raw `.mfd`. Stored in the browser only.

Not in v1: key recovery of any kind, Gen1a magic-card backdoor writes, 7-byte
UID cards (Ultralight/NTAG/DESFire). The firmware reports those as unsupported
rather than misreading them.

Use is limited to cards we own or are authorised to test; the page says so.

## 7. Web layout

```
web/app/lab/page.tsx            shell, noindex
web/app/lab/LabClient.tsx       catalogue · flash · connect · app tabs
web/app/lab/apps/Console.tsx
web/app/lab/apps/RfidReader.tsx
web/lib/emwaver/dfu.ts          + sector erase, + non-F042 targets
web/lib/emwaver/lab/transport.ts   Transport interface
web/lib/emwaver/lab/webusb.ts      bulk transport
web/lib/emwaver/lab/webmidi.ts     SysEx transport
web/lib/emwaver/lab/device.ts      typed opcodes (core + RFID)
web/lib/emwaver/lab/catalog.ts     manifest types + hash check
firmware/catalog.json           the list
```

Chrome or Edge on desktop only (WebUSB and Web MIDI). Styling follows the
existing site tokens and the `/flash` page.

## 8. Repo policy changes this implies

`CLAUDE.md` currently says there is "no browser control panel" and lists RFID
among things removed. RFID was already reversed today. If this spec is accepted,
`CLAUDE.md` and `docs/CURRENT.md` get:

- `/lab` named as a development bench, explicitly not a product surface;
- `stm/blackpill-firmware/` and `firmware/catalog.json` in the repo map;
- the rule that lab firmware reuses the opcode contract instead of inventing one.

The "site holds no state, serves no API" rule is unchanged and the lab obeys it.

## 9. Order of work

| Step | Output | Proves |
|---|---|---|
| 1 | Black Pill firmware builds; flashed with `dfu-util`; enumerates | clock + USB on the F4 |
| 2 | Console app over WebUSB: `VERSION`, `BOARD_GET` round-trip | transport end to end |
| 3 | `rfid init` / `select` / `read` against a real card | the MFRC522 driver on hardware, for the first time |
| 4 | Catalogue + flasher in `/lab`, sector erase, one-click update | flashing from the page |
| 5 | RFID reader app: dump, write, clone, save | the first real experiment |
| 6 | Web MIDI transport; same app against an RFID Waver | one app, two boards |
| 7 | Rebuild `firmware/emwaver.bin` once step 6 passes | the committed F042 image is honest again |

Steps 1–3 need the Black Pill and RC522 on the desk. Step 7 is deliberately
last: the F042 image should not be replaced with RFID-enabled firmware until
that firmware has read a card.

## 10. Risks

- **Black Pill DFU entry is known to be flaky** on some boards (the ROM
  bootloader can misdetect its interface when PA10 floats). If BOOT0 + reset does
  not enumerate, a pull-down on PA10 is the usual fix.
- **Windows needs a driver binding** for both the ROM bootloader (Zadig, as
  `/flash` already notes) and a vendor WebUSB interface. macOS and Linux need
  nothing. The firmware can advertise WinUSB itself later.
- **Clone RC522 modules vary.** Some report an unknown version byte or have poor
  range. The firmware accepts the three known versions; the console shows the
  raw byte so an odd module is diagnosable.
- **Unlisted is not private.** Once deployed, `/lab` is reachable by anyone with
  the URL. It can only act on a board physically plugged into that person's
  computer, but the firmware images are public downloads.
