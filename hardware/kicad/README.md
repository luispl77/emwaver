# KiCad import of the EMWaver board

`easyeda-export-2026-08-30.json` is the EasyEDA Standard board export
(File → Export → EasyEDA…) of `PCB_ISM_WAVER-copy`, the current merged
EMWaver board. `emwaver.kicad_pcb` is that file imported by KiCad 9's
EasyEDA reader — 53 footprints, 401 tracks, 34 nets.

Import is headless, and reproducible:

    python3 - <<'PY'
    import pcbnew
    pcbnew.GetSettingsManager().LoadProject("emwaver.kicad_pro", False)
    b = pcbnew.PCB_IO_MGR.Load(pcbnew.PCB_IO_MGR.EASYEDA, "easyeda-export-2026-08-30.json")
    pcbnew.SaveBoard("emwaver.kicad_pcb", b)
    PY

## State of the board

`drc.json` is the current `kicad-cli pcb drc` result: **0 unconnected items,
0 clearance errors**. What was changed after the import, all of it scripted
against the board file:

- **Design rules set** to match the fab and the original EasyEDA rule set —
  0.152mm netclass clearance, 0.254mm track, 0.6/0.3mm via.
- **Copper zones filled.** The import brings zone outlines but no fill, and an
  unfilled GND pour reads as ~200 phantom clearance errors. Fill before
  believing any DRC number on a fresh import.
- **GDO2 finished.** The bottom-layer track ran under the STM32 but never
  reached pad 9; added a via and a top-layer stub. That was the one unrouted
  connection on the board.
- **Three vias nudged** (GDO2, NSS, SCK) by 0.06–0.08mm out of the SPI lane
  between the STM32 and the CC1101, and the NSS/GDO2 bottom tracks narrowed to
  0.2mm. That strip is 0.5mm lanes with 0.6mm vias, which cannot hold 0.152mm
  clearance at 0.254mm track width. Shrinking the vias instead was tried and
  rejected: 0.45/0.3 leaves a 0.075mm annular ring.
- **Component silkscreen text removed** — 69 reference/value fields hidden.
  Silk *graphics* (component outlines) are untouched.
- **54 pads had a -100mm solder paste margin**, an EasyEDA import artifact that
  would have produced no stencil aperture on the USB-C connector and every
  passive. Cleared.
- **R4 (the IR LED series resistor) moved 0.45mm off the right board edge.**
  Its pad sat 0.193mm from the outline; it is now 0.64mm clear.
- **7 degenerate board-outline segments** (down to 7nm) removed.

Still open, and deliberately not changed:

- 1 copper-to-edge violation, 0.182mm on SW2 pad 4 against a 0.2mm rule. That
  pad is an unconnected mechanical tab on the BOOT0 slide switch, and the
  switch has to line up with the case opening, so moving it is not purely an
  electrical decision.
- 2 courtyard overlaps, USB-C1 against C1 and R1. Pre-existing placement.
- 22 silkscreen warnings, all now graphics rather than text.

No schematic came across; this is a board-only import, so DRC checks copper
against itself and not against an intended netlist.
