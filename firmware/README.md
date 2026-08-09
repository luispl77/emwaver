# Prebuilt STM32 firmware

`emwaver.bin` is the flashable image for the STM32F042G6U6 board — the one thing
in this repo you can put on a board without a toolchain.

| | |
| --- | --- |
| Built from | commit `8e66b273` |
| Built on | 2026-08-09, `arm-none-eabi-gcc` 14.2.1 (15:14.2.rel1-1) |
| Size | 26548 bytes |
| SHA-256 | `511038062f9e7a33488ee1727fd8478f587e42d98465ab35021bbf493b8b1dfe` |
| Flash | 26548 / 32768 bytes (81.0%), 6220 free |
| RAM | 4904 / 6144 bytes (79.8%), 1240 free |

**This image includes `EMW_CC1101_GDO0_DRIVE` (0x10).** The Sub-GHz screen's GDO0
high/low buttons call it, so a board flashed with the previous image answers them
with an error and the buttons appear dead. That is what stale looks like from the
outside: not a crash, just a control that does nothing.

Flash it at **`0x08000000`**, either through the `/flash` WebUSB tool on
emwaver.ai or with any DFU utility. Updates go through the ROM DFU bootloader
and are destructive; there is no bootloader of ours on this part, which is why
iOS cannot flash.

## Regenerating it

```sh
cd stm/emwaver-firmware
make
cp build/emwaver-firmware.bin ../../firmware/emwaver.bin
```

**The build names it `emwaver-firmware.bin`; it is committed here as
`emwaver.bin`.** That rename is deliberate — it is the name this file has had
historically and the name `update_firmware_bins.sh` used before it was deleted —
but it does mean the copy step above is not a plain `cp` of a matching name, so
do not automate it by globbing.

`make` prints the flash and RAM budget on every build. Check it: the part has
32 KB of flash and 6 KB of RAM, both are around 80% full, and a regression there
is a defect rather than a number to update here.

## Keeping it honest

**A committed binary goes stale the moment the firmware changes.** If you touch
anything under `stm/emwaver-firmware/`, rebuild and update this file *and* the
table above in the same commit — the commit hash is the only thing that tells
someone what is actually on their board, and a firmware image whose provenance
is wrong is worse than one that is missing.

Note that the hash above is the commit the image was built *from*, which is
necessarily the commit before the one that adds the image.

`stm/emwaver-firmware/build_android_asset.sh` produces a different artifact for
a different consumer — `android/app/src/main/assets/dfu/ir.dfu`, objcopied from
`Release/` rather than `build/`. It is not a substitute for the steps above, and
it does not update this file.
