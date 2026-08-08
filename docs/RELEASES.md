# EMWaver Releases

## Status

**There is no app release process yet.** EMWaver is held from public relaunch
until the iOS and Android apps are ready, so nothing is published to the App
Store, Google Play, or as a direct download.

This document previously described signed release workflows for iOS, Android,
macOS, Windows, and Linux. Every one of those workflows, and the three desktop
platforms they targeted, was removed in the 2026-07-25 pivot to the two phone
apps. None of it is coming back in that form, and the app release process will
be written here when the apps are actually ready to ship.

## Version

One product version across both apps, stored in the repository root `VERSION`
file — currently `1.0.2`. Platform build counters stay separate (iOS build
numbers, Android `versionCode`).

## What actually ships today

Only emwaver.ai, through two GitHub Actions workflows:

| Workflow | Builds |
|----------|--------|
| `.github/workflows/build-emwaver-web.yml` | the `emwaver-web` image (public pages, IR API, `/flash`) |
| `.github/workflows/build-emwaver-ir.yml` | the `emwaver-ir` image (IrpTransmogrifier sidecar) |

Deploying those images to the production VPS is covered by the
`deploy-emwaver-ai-site` skill in `.claude/skills/`, which is the supported path
— prefer it over local Docker builds or direct container-image deploys.

## Firmware

STM32F042 firmware is built with `make` in `stm/emwaver-firmware/` and installed
through the ROM DFU bootloader, either with `dfu-util` or through the `/flash`
WebUSB tool on emwaver.ai. Updates are destructive: there is no room on this
part for a bootloader of our own, which is also why iOS cannot flash.
