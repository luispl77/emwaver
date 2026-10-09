# Merged Board (working document)

**The** EMWaver device. Settled by Luís on 2026-10-09: there is one device,
and it is this board, ISM 433 MHz plus IR. Shipping the ISM Waver without IR
is off the table. One board, one certification programme.

The shipping EMWaver device: one board that does 433 MHz and infrared, on a
USB-C plug that seats in a phone. It merges the two existing prototypes — the
**ISM Waver** (STM32F042 + CC1101, 315/433 dual band) and the **Infrared
Waver** (STM32F042 + IR receive/transmit) — into a single design by dropping
the 315 MHz branch and putting the IR block in the space it frees.

**Status: in design, not ordered.** Schematic and layout are drawn and routed
in EasyEDA. **The IR block is not yet wired to the MCU** (see §0). This
document is the costed parts list. The full specification handed to the
engineer is **[DESIGN_BRIEF.md](DESIGN_BRIEF.md)**: block-by-block circuits,
values, pin map, layout and certification constraints.

## Source

**EasyEDA is the only source of truth for this board.** KiCad was tried on
2026-08-30 and retired; it is in git history only. The source is in
[`easyeda/`](easyeda/), taken from Luís's EasyEDA backup of 2026-10-09:

- `EMWaver-schematic.json`: sheet `EMWAVER_MEDIUM_SCHEMATIC copy`
- `EMWaver-pcb.json`: board `PCB_ISM_WAVER copy`

To open them, use EasyEDA Standard → File → Open → EasyEDA… and pick the
JSON. After any change in EasyEDA, re-export both files and replace them here.

## 0) Check of the 2026-10-09 board

The board was checked with a script against the JSON, at fab rules: 0.152 mm
clearance and 0.2 mm copper-to-edge. Run on the 08-30 board first, the same
script reproduced every fault found there, so its clean results here can be
trusted.

- **Fixed since 08-30:**
  - GDO2 is now routed to STM32 pin 9. On 08-30 it was the one unrouted net.
  - The two SPI-lane clearance faults are gone (NSS track against the SCK
    via, GDO2 track against the NSS via).
  - R4 is now clear of the board edge.
- **Clean:** no clearance faults, and no unconnected nets other than GND.
  GND relies on the bottom pour, which the script does not model, so check
  it with EasyEDA's DRC after rebuilding the pour.
- **Left open on purpose:** the SW2 mechanical tab is 0.181 mm from the edge,
  against a 0.2 mm rule. It is an unconnected pad, and the switch has to line
  up with the case.
- **Blocking: IR is not connected to the MCU.** STM32 pins 6 (PA0) and 7
  (PA1) have no net in either the schematic or the PCB. The `IR_TX` net runs
  only from R2 to R6, the gate drive of Q1. The `IR_RX` net runs only from the
  receiver output Q2 to R5 and to the R8/LED1 indicator. The schematic has no
  `IR_TX` or `IR_RX` net port at the MCU. As drawn, the board would make IR
  that the firmware cannot reach. Wire PA0 → `IR_TX` and PA1 → `IR_RX`, then
  route them, before ordering.
- **IR receiver part:** the board uses the TONYU DYWH-IRM-H238T/2T
  (C47416409), not the Everlight IRM-H238T/TR2 (C131215) recommended below.
  They are the same footprint family. Everlight has 5× the stock.

---

## 1) Bill of materials

Prices are LCSC USD, read from their product API on 2026-08-01. `~100` is the
price at the ladder step at or below 100 units. Stock figures move; re-check
before ordering.

| Block | Part | LCSC | Qty | qty 1 | ~100 | Note |
| --- | --- | --- | ---: | ---: | ---: | --- |
| MCU | STM32F042G6U6 | C961597 | 1 | 2.32 | 1.55 | 32 KB flash, 6 KB RAM, native USB |
| Radio | CC1101RGPR | C29953 | 1 | 1.63 | 1.14 | **stock 62** — see §4 |
| Antenna | RainSun AN1603-433 | C122806 | 1 | 1.98 | 1.22 | 16.0 × 3.1 × 1.65 mm |
| USB | USB-C 24P | C2840398 | 1 | 0.78 | 0.50 | **receptacle** — see §4 |
| IR emitter | NTD3535I16 | C7464756 | 1 | 0.30 | 0.21 | 940 nm, 350 mA, 120° |
| IR drive | AO3400A | C20917 | 2 | 0.08 | 0.07 | ea |
| IR ballast | 12 Ω 2512 1 W | C32443 | 1 | 0.02 | 0.02 | |
| IR reservoir | 4.7 µF 0805 | C19666 | 1 | 0.03 | 0.03 | |
| Regulator | NCP114AMX330TBG | C603494 | 1 | 0.11 | 0.09 | 3.3 V LDO |
| Crystal | 26 MHz TAXM26M4RDBCC | C164046 | 1 | 0.07 | 0.06 | CC1101 reference |
| Switch | MINI MSK12C02 | C2681570 | 1 | 0.17 | 0.12 | boot/mode |
| Status LED | KT-0603W | C2290 | 1 | 0.01 | 0.01 | |
| 433 matching | 27 nH ×3, 3.9 pF ×2, 5.6 pF, 8.2 pF | — | 7 | ~0.05 | ~0.04 | **from the ISM Waver / Yageo — must be re-tuned, see §4** |
| Passives | ~15 × R/C 0402 | — | ~15 | ~0.07 | ~0.06 | |
| | | | | **≈ 7.7** | **≈ 5.2** | parts only |

Plus PCB and assembly. At ~100 units this has been landing around **$7–7.5** a
board.

### IR receiver — decision open (§3)

If it ships, add one of these. Heights are read off the mechanical drawings.

| Part | LCSC | Footprint | Height | qty 1 | ~100 | Stock |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Everlight IRM-H638T/TR2 | C91447 | 5.0 × 4.0 | **2.50** | 0.28 | 0.19 | 265,755 |
| TONYU DYWH-IRM-H238T/2T | C47416409 | 5.1 × 4.6 | **1.45** | 0.54 | 0.33 | 3,992 |
| Everlight IRM-H238T/TR2 | C131215 | 4.8 × 4.6 | 1.45 (same family) | 0.61 | 0.36 | 20,113 |
| Vishay TSOP57438TT1 | C3742825 | 3.95 × 3.95 | **0.80** | 2.01 | 1.30 | 4,020 |

The H638T on the Infrared Waver today is the **domed** part, 2.50 mm tall — the
one that fights the case. The H2xx parts are metal-shielded and flat-topped at
1.45 mm, for +$0.14 over the domed part. The Vishay is flatter still and the
smallest in plane, at ~7× the price.

Which to pick depends on which dimension is actually short in the case:

- **Height is the constraint** → H238T at 1.45 mm, $0.33. Note its footprint is
  slightly *larger* in plane than the domed part it replaces (5.1 × 4.6 vs
  5.0 × 4.0).
- **Board area is the constraint** → Vishay at 3.95 × 3.95 × 0.80, $1.30.

Between the two H238T sources, prefer **Everlight (C131215)** over the TONYU
clone for a production run: 3 ¢ more, 5× the stock.

A point in this family's favour on this board specifically — the metal shield.
The H2xx datasheet leads with "high protection ability against EMI," and here
an IR receiver sits millimetres from a 433 MHz transmitter.

---

## 2) What the merge removes

Relative to the ISM Waver:

- 315 MHz chip antenna (C3284059, $0.46)
- 2 × FM8625H RF switch (C2857391) — band select is pointless with one band
- the 315 matching network (33 nH ×3, 18 nH, 6.8 pF ×3, 12 pF)
- `VCTL` band-select control from the MCU

Relative to both prototypes: no GPIO headers, no expansion connectors.

---

## 3) Open questions

1. ~~Does the IR receiver ship?~~ **Resolved 2026-08-01: yes** — it is placed
   on the layout. Which part is still open; see the table above and
   [DESIGN_BRIEF.md §3.7](DESIGN_BRIEF.md). Recommendation is the flat
   metal-shield Everlight IRM-H238T (C131215).
2. **The device name.** "Merged board" is not a product name.
3. **USB-C plug vs receptacle.** The product plugs into a phone, implying a
   male plug, and the prototype schematic block is titled "USB-C male (FS, Sink
   mode)" — but the LCSC part it names (C168690) is described as a
   *receptacle*. Confirm which footprint the unified board uses.
4. **RainSun matching network.** The AN1603-433 datasheet is a one-page 2006
   marketing sheet: no mechanical drawing, no pad layout, no recommended
   matching circuit, no ground-plane guidance. Its S11 plot is RainSun's own
   eval board. The 433 network in the BOM above is the Yageo ANT1204's and
   **will not be correct** for this part. Typical bandwidth is 8 MHz, which
   covers 433.05–434.79 MHz with room, but a narrow antenna's match depends
   heavily on ground plane and case. Tune on the real board, before the
   certification test article is built.
5. **Antenna choice at all.** The chip antenna is the second-largest line at
   $1.22. A PCB meander antenna is free and removes a sourcing dependency, at
   the cost of layout area and a tune. Must be settled before certification —
   the antenna is part of the test article.

## 4) Sourcing risks

- **CC1101 stock is 62 units at LCSC.** Fine for prototypes, not for a run. The
  CC1101 clone market is also active, and part-to-part variation matters for
  certification consistency. Lock a genuine TI channel early.
- **RainSun AN1603-433 stock is 30 units at LCSC.** Same story — get RainSun
  volume pricing and lead time rather than relying on LCSC's shelf.
- **STM32F042G6U6 has risen**: $1.08 in the March 2026 BOM, $1.55 @100 now.
- Both flat IR receiver candidates sit at ~4,000 units; the Everlight H238T at
  20,113 is the most comfortable of them.

## 5) Pin map

The two prototypes conflict: the Infrared Waver uses PA1 = IR_RX and PA2 =
IR_TX, while the ISM Waver uses PA2 = GDO0. On one board PA2 cannot be both.
Proposed resolution:

| Pin | Function |
| --- | --- |
| PA0 | IR_TX (TIM2_CH1 — 38 kHz carrier) — **not yet wired on the 2026-10-09 board** |
| PA1 | IR_RX — **not yet wired on the 2026-10-09 board** |
| PA2 | CC1101 GDO0 |
| PA3 | CC1101 GDO2 |
| PA4 | CC1101 NSS |
| PA5 | CC1101 SCK |
| PA6 | CC1101 MISO |
| PA7 | CC1101 MOSI |
| PA11 / PA12 | USB D− / D+ |

The 2026-10-09 PCB matches this for the radio and USB pins (STM32 pins 8–13,
19, 20).

The firmware relies on PA0 → `IR_TX`, not only for transmitting. It tells the
merged board from the ISM Waver by reading PA0 with its pull-up on. The 5.1 kΩ
gate pull-down R2 on `IR_TX` reads low there, and the unconnected pin on the
ISM Waver reads high. Keep R2 (or any pull-down of ≤ 10 kΩ) on that net, or
the merged board will report itself as an ISM Waver and the apps will send IR
on PA2, which is GDO0.

`VCTL` (PB0 on the ISM Waver) is freed by the 315 removal.

**Firmware is not changed for this yet**, deliberately: the current build has to
keep running on both existing prototypes until this board exists. The pin
constants move when there is a board to move them for.

---

## 6) Before ordering

1. Wire IR to the MCU (§0): PA0 → `IR_TX`, PA1 → `IR_RX`.
1. Confirm the receiver part: TONYU on the board, Everlight recommended.
2. Re-tune the 433 matching network for whichever antenna is chosen.
3. Confirm plug vs receptacle.
4. Check CC1101 and antenna availability at the real quantity.
5. Preserve antenna keepout, and keep the IR emitter's ground pour clear of it.
6. Re-export the EasyEDA source into [`easyeda/`](easyeda/) after the final
   changes, so that what is ordered is what is in the repo.

## Board render

`render-board.py` draws the bare board (solder mask, traces under the mask,
gold pads, silkscreen, holes) straight from `easyeda/EMWaver-pcb.json` as an
SVG. The website's `/emwaver-board.webp` is that render, rotated to landscape on
a 16:11 canvas. After any layout change, re-run it so the site keeps showing the
real board: `python3 render-board.py easyeda/EMWaver-pcb.json board.svg`, then
rasterise the SVG with `cairosvg`.
