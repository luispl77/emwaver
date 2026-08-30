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

`drc-initial.json` is `kicad-cli pcb drc` on the untouched import: 482
violations against KiCad's *default* rules, not the 4 EasyEDA reports. The
gap is rule set, not geometry — silkscreen checks EasyEDA does not run at all
(199 silk_overlap, 56 silk_over_copper) plus a default 0.2mm clearance where
EasyEDA was set to 0.152mm. Set the design rules to match the fab before
reading anything into that number.

No schematic came across; this is a board-only import.
