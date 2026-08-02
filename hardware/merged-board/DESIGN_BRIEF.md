# EMWaver unified board — design brief

For the engineer drawing the schematic and layout. This describes what the
board is, every block it needs, where each circuit comes from, and the
constraints that are not negotiable. Everything here is derived from two
working prototypes whose schematics are in this repo — this board is a merge of
them, not a new design.

Reference designs, both `Drawn By: Luís Marnoto`, both EasyEDA:

- [`hardware/ism-waver/Schematic_ISM_WAVER_2026-03-26.pdf`](../ism-waver/Schematic_ISM_WAVER_2026-03-26.pdf) — MCU, USB, power, CC1101, RF matching
- [`hardware/infrared-waver/Schematic_INFRARED_WAVER_2026-03-26.pdf`](../infrared-waver/Schematic_INFRARED_WAVER_2026-03-26.pdf) — IR transmit and receive

---

## 1. What the product is

A pocket board that plugs into a phone's USB-C port and gives it two radios:
**433 MHz sub-GHz** (capture and replay a garage remote, a gate, a 433 socket)
and **infrared** (act as a TV/appliance remote). Native iOS and Android apps
drive it.

The board is a **USB device that enumerates as class-compliant USB-MIDI**. That
is the whole reason the product exists: iOS talks to a class-compliant MIDI
device through Core MIDI with no MFi chip and no Apple certification, and
Android needs no driver. Nothing about the USB block may compromise this — no
hubs, no composite oddities, no vendor-specific-only interface.

There is no Wi-Fi, no Bluetooth, no battery, no display, and no expansion
header. It is bus-powered and it is meant to be small enough to leave plugged
in or forget in a pocket.

## 2. Fixed constraints

| | |
| --- | --- |
| MCU | **STM32F042G6U6** (UFQFPN-28). Not substitutable — the firmware is written for it and fits its 32 KB flash with ~6 KB spare. |
| Radio | **TI CC1101**, 433 MHz only |
| Transport | USB 2.0 full-speed, device only, bus-powered |
| Supply | 3.3 V from VBUS via LDO; the IR emitter runs from VBUS directly |
| Bands | **433 MHz only.** The 315 MHz branch and its RF switches are deleted. |
| Expansion | none — no GPIO/SPI/UART/I2C headers of any kind |

**On that last row:** this board's design principle is subtraction. No headers,
no user scripting, no add-on boards. EMWaver's advantage is being a powerful
radio tool that is *ultra-portable*, and extensibility costs exactly that. If a
change does not make the device smaller or better at its two radio jobs, it is
the kind of thing this iteration exists to remove.

## 3. Blocks

### 3.1 MCU and USB

Carry over unchanged from the ISM Waver.

- **U: STM32F042G6U6**, LCSC `C961597`, UFQFPN-28.
- `VDDA` (pin 5) and `VDD` to VCC (3.3 V); `VSS` to GND.
- `PB8-BOOT0` (pin 1) to the boot switch — see §3.3.
- **`PF0-OSC_IN` / `PF1-OSC_OUT` are unused.** The MCU runs from its internal
  48 MHz HSI48 with USB clock recovery. Do not add an MCU crystal; the only
  crystal on the board is the CC1101's 26 MHz.
- **USB uses the PA9/PA10 → PA11/PA12 pin remap.** On the 28-pin package,
  D−/D+ come out on the pins labelled PA9/PA10 in the symbol, marked
  `[PA11]`/`[PA12]`. Firmware sets the SYSCFG remap bit. Keep this exactly as
  the ISM Waver has it.
- **USB-C connector.** The prototypes use LCSC `C168690`, drawn in the
  schematic as *"USB-C male (FS, Sink mode)"*, with `CC1` pulled to GND through
  **5.1 kΩ** (Rd — declares us a sink). See open item (a) about plug vs
  receptacle.
- D+/D− as a matched 90 Ω differential pair, kept short, no stubs, referenced
  to solid ground.

### 3.2 Power

From the ISM Waver / Infrared Waver, identical on both.

- **U3: NCP114AMX330TBG**, LCSC `C603494`, UDFN-4. IN = VBUS, OUT = VCC 3.3 V,
  EN tied to VBUS.
- 1 µF on VBUS, 1 µF on VCC, placed at the regulator.
- Note the IR emitter is **not** on VCC — see §3.6.

### 3.3 Boot / DFU switch

Firmware updates go through the STM32 ROM bootloader — there is no room on this
part for a bootloader of our own — so BOOT0 must be user-reachable.

- **SW: MINI MSK12C02** slide switch, LCSC `C2681570`.
- Common to `BOOT0`; one throw to VCC, the other to GND through **5.1 kΩ**.
- Must be operable with the board in its case.

### 3.4 CC1101 radio

Carry over from the ISM Waver exactly, minus the band switching.

- **CC1101RGPR**, LCSC `C29953`, QFN-20 4×4.
- SPI to the MCU: `SCLK`, `SO(GDO1)`→MISO, `MOSI`, `CSn`→NSS, plus `GDO0` and
  `GDO2`.
- **`R171 = 56 kΩ` on RBIAS to GND.** This sets the internal bias current and
  is not optional.
- `DCOUPL` decoupled with **100 nF** (C51).
- Supply decoupling as drawn: AVDD 220 pF ∥ 10 nF ∥ 220 pF ∥ 10 nF
  (C151/C141/C111/C91), DGUARD 220 pF (C181), DVDD 100 nF (C41). Place each at
  its pin.
- **Crystal: 26 MHz**, LCSC `C164046` (TAXM26M4RDBCC), with **15 pF** load caps
  each side (C81, C101). Keep the loop tight and guard it with ground.

### 3.5 433 MHz matching network and antenna

Take the ISM Waver's **433 branch verbatim** and delete the 315 branch. The
CC1101's RF port is differential; this network is balun + match + harmonic
filter in one.

```
RF_P → L121 27nH ─┬─ C121 3.9pF ─ L122 22nH ─┬─ L123 27nH ─┬─ C125 220pF → ANTENNA
                  │                          │             │
              C124 220pF                 C122 8.2pF    C123 5.6pF
                  │                          │             │
                 GND                        GND           GND

RF_N → L131 27nH ─ C131 3.9pF → GND
```

| Ref | Value | Ref | Value |
| --- | --- | --- | --- |
| L121_433 | 27 nH | C121_433 | 3.9 pF |
| L122_433 | 22 nH | C122_433 | 8.2 pF |
| L123_433 | 27 nH | C123_433 | 5.6 pF |
| L131_433 | 27 nH | C124_433 | 220 pF |
| C131_433 | 3.9 pF | C125_433 | 220 pF |

**Important:** these values are tuned for the prototype's **Yageo
ANT1204F002R0433A** chip antenna. The unified board is moving to the **RainSun
AN1603-433** (LCSC `C122806`, 16.0 × 3.1 × 1.65 mm), whose datasheet is a
one-page sheet with **no recommended matching circuit and no reference
layout**. Treat the table above as the starting point, not the answer — the
match must be re-tuned on the real board with a VNA. Its typical bandwidth is
8 MHz, comfortably covering 433.05–434.79 MHz, but a narrow antenna's match
moves with ground plane and case.

Use 0402 high-Q RF inductors and C0G/NP0 capacitors. Keep the RF trace 50 Ω,
short, and over unbroken ground.

**Deleted with the 315 branch:** the second antenna, its whole matching network
(33 nH ×3, 18 nH, 6.8 pF ×3, 12 pF, 220 pF ×2), both **FM8625H** RF switches
(`R4`, `R5`), and the `VCTL` net that selected between the two paths. PB0 is
freed.

### 3.6 Infrared transmit

From the Infrared Waver.

```
VBUS ─ R1 12Ω ─ NTD3535I16 ─ AO3400A drain
                              gate ← IR_TX through R9 47Ω, R2 5.1kΩ to GND
                              source → GND
```

- **U2: NTD3535I16** IR emitter, LCSC `C7464756` — 940 nm, 120°, 350 mA max.
- **Q1: AO3400A** N-channel, LCSC `C20917`, low-side switch.
- **R1: 12 Ω 2512 1 W**, LCSC `C32443` — the current-setting ballast.
- **C: 4.7 µF** reservoir near the emitter, LCSC `C19666`.
- **Runs from VBUS (5 V), not VCC.** The 3.3 V rail must not carry the emitter
  pulse.

Route the emitter loop (VBUS → R1 → LED → FET → GND) short and wide; it carries
several hundred mA in fast pulses and is the noisiest thing on the board.

> **Confirm the drive current.** The schematic note computes 36 Ω for 100 mA,
> but the fitted part is 12 Ω, which puts the emitter near 300 mA. 300 mA is
> within the part's 350 mA rating and gives the range the product wants — but
> the note and the BOM disagree, so state the intended figure explicitly.

### 3.7 Infrared receive

From the Infrared Waver. **This block is in scope** — the current layout
already places it.

```
VCC ─ R11 100Ω ─┬─ receiver VCC          (RC filter, close to the part)
                └─ C3 4.7µF ─ GND

receiver VOUT → AO3400A (Q2) inverter, R5 5.1kΩ pull-up to VCC → IR_RX
```

- The receiver's supply RC filter must sit **immediately at its pins** — the
  part's own datasheet insists on it, and this board has a 433 MHz transmitter
  a few millimetres away.
- The output is inverted by a small-signal FET before reaching the MCU. Keep
  that inverter; the firmware expects the resulting polarity.

**Part choice — please confirm before layout is final.** The prototype uses the
Everlight **IRM-H638T/TR2** (`C91447`), which has a **domed lens 2.50 mm tall**
and is the reason the case is tight. Flat, metal-shielded alternatives with the
same function:

| Part | LCSC | Footprint | Height | ~100 qty | Stock |
| --- | --- | --- | ---: | ---: | ---: |
| Everlight IRM-H638T/TR2 *(prototype)* | C91447 | 5.0 × 4.0 | 2.50 mm | $0.19 | 265k |
| **Everlight IRM-H238T/TR2** | C131215 | 4.8 × 4.6 | 1.45 mm | $0.36 | 20k |
| TONYU DYWH-IRM-H238T/2T | C47416409 | 5.1 × 4.6 | 1.45 mm | $0.33 | 4k |
| Vishay TSOP57438TT1 | C3742825 | 3.95 × 3.95 | 0.80 mm | $1.30 | 4k |

Recommendation: **IRM-H238T (C131215)** — 1.05 mm shorter than the prototype's
part for $0.17 more, metal-shielded (which matters next to a 433 MHz PA), and
the best-stocked of the flat options. Note its footprint is slightly *larger*
in plane than the domed part, so if board area rather than height is the binding
constraint, the Vishay is the one that helps.

The receiver needs line of sight to a case window. Keep it away from the
antenna keepout and out of the emitter's current loop.

### 3.8 Indicator LEDs

- Status LED on the CC1101 `GDO0` net (ISM Waver) and/or the IR TX net
  (Infrared Waver), each through **100 Ω** for ~5 mA.
- White 0603, LCSC `C2290`.
- Keep at most two. They are diagnostics, not decoration.

## 4. Pin map

The two prototypes collide: the Infrared Waver uses **PA2 = IR_TX**, the ISM
Waver uses **PA2 = GDO0**. On one board PA2 cannot be both. Resolution — move
IR_TX to **PA0** and change nothing else:

| Pin | Net | Source |
| --- | --- | --- |
| 1 | `PB8-BOOT0` → boot switch | both |
| 5 | `VDDA` → VCC | both |
| 6 · **PA0** | **IR_TX** | **moved from PA2** |
| 7 · PA1 | IR_RX | Infrared Waver |
| 8 · PA2 | CC1101 `GDO0` | ISM Waver |
| 9 · PA3 | CC1101 `GDO2` | ISM Waver |
| 10 · PA4 | CC1101 `NSS` | ISM Waver |
| 11 · PA5 | CC1101 `SCK` | ISM Waver |
| 12 · PA6 | CC1101 `MISO` | ISM Waver |
| 13 · PA7 | CC1101 `MOSI` | ISM Waver |
| 14 · PB0 | *(free — was `VCTL`)* | freed by the 315 removal |
| 19/20 | USB `D−`/`D+` via the PA11/PA12 remap | both |

**Why PA0 specifically:** the IR carrier is a 38 kHz PWM, so IR_TX must be on a
timer output. PA0 is **TIM2_CH1**; the pin it replaces, PA2, is TIM2_CH3. Same
timer, different channel — the firmware's PWM routing table already contains
PA0 → TIM2_CH1 (AF2), so this move costs nothing in firmware. PA1 (IR_RX) and
PB0 are both free of conflict.

Firmware pin constants will be updated when this board exists; today's build
must keep running on both prototypes, so it has not been changed yet.

## 5. Layout constraints

1. **Antenna keepout.** Follow the antenna's required ground clearance; nothing
   — copper, parts, or case metal — inside it. The antenna sits at the board
   end furthest from the USB connector.
2. **The IR emitter loop is the noise source.** Short and wide, and kept out of
   the antenna keepout and away from the receiver's supply filter.
3. **CC1101 crystal** loop tight, ground-guarded, away from the emitter loop.
4. **RF trace** from the match to the antenna: 50 Ω, short, over unbroken
   ground, no vias if avoidable.
5. **Solid ground pour** under the RF section with generous stitching.
6. **USB differential pair** short and matched.
7. **Mechanical.** The case is a **single-piece plastic shell closed with five
   self-tapping screws**, so the board needs five mounting holes positioned to
   match it, and the outline has to be agreed with the case before either is
   final. USB-C sits at one end and seats directly in a phone. The shell must
   clear the IR emitter, give the receiver a window with line of sight, and
   leave the boot switch operable from outside.
8. **Decoupling at pins**, not in a row along the rail.

## 6. Certification

The board goes through **one certification round: 433 MHz radio (RED) plus
EMC**, and is then sold globally. One round is a design constraint, not just a
cost line — anything that splits the device into variants or adds a second radio
band means another programme, and is a product decision rather than an
engineering one.

Two consequences for this layout:

- **The antenna is part of the certified article.** Antenna type, matching
  values, ground plane and case all have to be final before the test sample is
  built. A change afterwards can mean re-testing.
- **Infrared is not a regulated radio emission under RED**, so the IR block
  does not widen the radio test scope. That is precisely why merging IR into
  the 433 board costs nothing in certification: two programmes become one.

## 7. Deliverables

1. Schematic (PDF **and EasyEDA source**)
2. PCB layout (PDF **and EasyEDA source**)
3. Gerber ZIP
4. BOM CSV and pick-and-place CSV, in the same format as the existing boards
5. 3D/STEP export — the case is drawn separately in Onshape and needs the board
   solid, with the connector, switch, emitter, receiver and mounting holes in
   their final positions

**The source files matter.** This repo currently holds only *outputs* for every
prior board — Gerbers, PDFs, BOMs — and no EasyEDA project for any of them,
which means no one but the original author can open or revise them. Please
deliver the editable source alongside the exports.

## 8. Open items

a. **USB-C plug or receptacle.** The product plugs directly into a phone, which
   implies a **male plug**. The prototype schematic block is titled *"USB-C male
   (FS, Sink mode)"*, but the LCSC part it names (`C168690`) is described as a
   *receptacle*. Confirm which footprint the unified board uses — this changes
   the mechanical design completely.
b. **IR receiver part** — see §3.7. Needed before the layout is final.
c. **Antenna: chip or PCB trace.** The RainSun chip antenna is ~$1.22/board and
   thinly stocked at LCSC. A PCB meander antenna is free and removes a supply
   dependency, at the cost of board area and tuning effort. Must be settled
   before the certification article.
d. **IR drive current** — see the note in §3.6.
e. **Product name.** The board has none yet.

## 9. Sourcing notes

Checked 2026-08-01, LCSC:

- **CC1101 (`C29953`): 62 units in stock.** Enough for a prototype spin, not
  for a production run, and the CC1101 clone market is active — part-to-part
  variation is a certification risk. Lock a genuine TI channel early.
- **RainSun AN1603-433 (`C122806`): 30 units.** Same story; get RainSun volume
  pricing and lead time directly.
- STM32F042G6U6 has moved from $1.08 (March 2026 BOM) to ~$1.55 at qty 100.

Full costed parts list: [`README.md`](README.md) in this folder — about **$5.20
of parts per board at qty 100**, roughly $7–7.50 landed with PCB and assembly.
