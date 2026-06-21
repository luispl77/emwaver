# EMWaver Repo Nuke Plan — Air-Only Platform

**Status:** Planning — execute only after sampling + retransmission signal-integrity are verified end-to-end over the relay (the final go/no-go for the Air direction).

**Scope:** A complete, utter nuke of everything in this repo that is not the new EMWaver Air platform — the ESP32-S3 firmware and the emwaver.ai web application. No other firmware targets, no native apps, no legacy transports, no legacy docs. The repo comes out the other side with exactly two product surfaces: `esp/` (Air firmware) and `web/` (emwaver.ai). Plus shared `assets/default-scripts/`, the **full `hardware/` folder** (Air as current product + 8 legacy boards kept as a historical archive, with build files in the repo but not exposed via the site), and a handful of root files.

This is the same kind of clean-slate cleanup we've done before, only this time it covers the whole repo at once.

---

## 0. Principles

1. **One device, one client.** EMWaver Air (ESP32-S3-MINI-1-N8 + CC1101 + IR) and emwaver.ai. Nothing else ships.
2. **Two firmware transports only:** outbound WebSocket (`air_transport.c`) for control + bulk, and UART0 over the CH340K USB bridge (`uart_transport.c`) for provisioning, recovery, and factory flashing. No BLE, no native-USB-MIDI, no USB-CDC control, no inbound `httpd`/mDNS.
3. **Command strings, not opcodes.** The binary-opcode dispatch in `init.c` (`EMW_OP_*`, `handle_binary_packet`) is removed entirely. The command registry becomes text-only. The Air relay carries text CLI frames (`0x03`) + bulk lanes (`0x02` stream, `0x04` tx-data, `0x05` tx-credit); the legacy `0x01` control-binary frame type is retired.
4. **Cloud-relayed, not local-first.** The device dials out; the browser connects to emwaver.ai; a stateful relay pairs them. The marketing site, copy, privacy, support, and docs are rewritten around remote control from anywhere.
5. **Closed source.** New `web/` + `esp/` code is proprietary (license decision in §11). Legacy Apache-2.0 code is being deleted, not relicensed.
6. **Don't gate cleanup on the things this nuke is removing.** Native-app parity, cross-platform parity, legacy transport audits — all gone, not prerequisites.
7. **Keep `emwaver10.elf` at the repo root.** Exceptional retention: it marks the start of the project (the v1.0 STM32 firmware). It is not referenced by anything, not built, not shipped — just kept as an artifact.
8. **Sequencing matters.** Port I2C + UART command modules out of `esp/esp8266/` before deleting that workspace. Confirm the `firmware/emwaver-esp32s3-*` set matches the Air `partitions_ota_8mb` build before deleting it (or just regenerate). Delete native apps last (they're the reference set per AGENTS.md §6).
9. **Device tests stay green as we go.** Any phase that changes firmware, relay protocol, runtime protocol, provisioning, OTA, or script-device command behavior must run the Air real-device regression suite before continuing. Build-only validation is not enough for firmware-facing changes.

---

## 1. Final repo shape

```
emwaver/
├── AGENTS.md                      # source of truth (updated)
├── README.md                      # rewritten for Air + emwaver.ai
├── CLAUDE.md                      # unchanged (@AGENTS.md)
├── CODE_OF_CONDUCT.md             # unchanged
├── CONTRIBUTING.md                # rewritten
├── SECURITY.md                    # rewritten (Air + web scope)
├── LICENSE                        # decided (§11)
├── NOTICE                         # decided (§11)
├── VERSION                        # unchanged
├── .gitattributes                 # unchanged
├── .gitignore                     # trimmed
├── .dockerignore                  # rewritten
├── .vscode/                       # unchanged
├── .github/
│   └── workflows/
│       ├── deploy-emwaver-ai-site.yml   # rewritten (dynamic + relay)
│       ├── relay-deploy.yml             # NEW (Durable Object / ws service)
│       └── firmware-ci.yml              # NEW (Air build + probe-tx/bench)
├── .agents/skills/                # trimmed (deploy + Air skills only)
├── emwaver10.elf                  # EXCEPTIONAL KEEP — project origin
├── assets/
│   └── default-scripts/           # canonical .emw (unchanged)
├── hardware/                      # KEPT IN FULL — historical archive
│   ├── README.md                  # rewritten (Air as current; others as historical)
│   ├── emwaver-air/               # the current product (buy button on the site)
│   ├── emwaver-carrier/           # historical — pictures + metadata on the site, no build files
│   ├── emwaver-core/              # historical
│   ├── emwaver-link/              # historical
│   ├── emwaver-shield/            # historical (including its AGENTS.md/docs/assets — kept in repo)
│   ├── gpio-waver/                # historical
│   ├── infrared-waver/            # historical
│   ├── ism-waver/                 # historical
│   └── rfid-waver/                # historical
├── firmware/                      # Air OTA images only (regenerated)
├── scripts/                       # trimmed (gen_image_gemini, sync_frontend)
├── videos/                        # unchanged
├── esp/                           # Air firmware only (see §3)
└── web/                           # emwaver.ai (see §4)
```

Everything not listed above is deleted.

---

## 2. Phased execution

### Phase 0 — Pre-flight (gated on signal-integrity verification)
- [ ] Define the Air real-device regression suite and keep it runnable from `web/runtime/src/` or `web/scripts/` with explicit relay URL, device id, and serial-port parameters. It must cover the checks below and print compact pass/fail output.
- [ ] Baseline serial monitor check: capture UART0 logs during boot, Wi-Fi join, relay connect, script execution, sampling, retransmission, and recovery/provisioning smoke tests. Logs must show expected lifecycle events and no panic, watchdog reset, brownout, heap exhaustion, assert, stack overflow, repeated reconnect loop, transport queue overflow, or unexpected error spam.
- [ ] Baseline device identity + liveness: Air boots, joins Wi-Fi, connects outbound to the relay, browser/client pairs to the same device, `version`, `id`, and heartbeat/status commands round-trip.
- [ ] Baseline blink/GPIO: run `blink.emw` end-to-end through the web runtime over the relay, then run direct GPIO text commands (`gpio high/low --pin=4` or the Air test pin) and confirm visible/logic-analyzer state changes.
- [ ] Baseline CC1101 script: run `assets/default-scripts/cc1101.emw` end-to-end through the web runtime over the relay; initialize the radio, read every config/status register exposed by the script (`0x00`-`0x2E`, `0x30`-`0x3D`, plus PATABLE where applicable), and verify the reported frequency is the expected `799.99 MHz`.
- [ ] Baseline command transport: text CLI frames (`0x03`) survive reconnects, command bursts, malformed command rejection, and back-to-back responses without dropped or interleaved output.
- [ ] Baseline WebSocket relay behavior: device reconnect, browser reconnect, pair/unpair, heartbeat timeout, duplicate-client handling, and artificial latency/jitter are tested against the local relay before any cloud deploy dependency.
- [ ] Sampling verified over relay: stream lanes arrive intact, full signal reconstructable in the web app, bounded device-side windows do not grow unbounded, and repeated captures do not leak or wedge the device.
- [ ] Retransmission verified over relay: `probe-tx.ts` completes with `consumed == total`, no overflow, no underrun stall, across realistic RTT (add artificial latency to the relay).
- [ ] Short-signal replay (ring-fitting, `BYTES=2048`) verified — the case the current `TRANSMISSION_START_FILL_BYTES=250` threshold is weakest for.
- [ ] Long retransmission soak verified: a larger replay runs long enough to exercise tx-credit flow control, prebuffer refill, reconnect rejection during active TX, and clean stop/cancel behavior.
- [ ] Sampling + retransmission back-to-back verified: capture, reconstruct in the web app, then retransmit the captured buffer without reflashing or rebooting the device.
- [ ] Provisioning/recovery smoke test recorded: UART0/Web Serial path can read device info and enter recovery/factory flow; do not depend on deleted native apps for recovery.
- [ ] Go/no-go decision recorded.

### Phase 1 — Port I2C + UART out of `esp/esp8266/`
Before the ESP8266 workspace is deleted, lift the I2C and UART command implementations from `esp/esp8266/main/emwaver_esp8266.c` into proper command modules under `esp/main/libraries/`:
- [ ] `esp/main/libraries/i2c.c` + `i2c.h` (text verbs: `i2c open/read/write/scan/close`)
- [ ] `esp/main/libraries/uart.c` + `uart.h` (text verbs: `uart open/write/read/close`)
- [ ] Register them in `command_registry` / `init.c`
- [ ] Add `assets/default-scripts/emw-i2c.emw` and `emw-uart.emw` round-trip probes over the relay
- [ ] Verify against a real Air on expansion-header I2C/UART peripherals
- [ ] Re-run the Air real-device regression suite after the new I2C/UART command modules are registered; blink/GPIO, CC1101 register/frequency checks, relay command round trips, sampling, and retransmission must still pass.

### Phase 2 — Uncontroversial out-of-scope deletion (no gating)
Everything in this section is out-of-scope hardware/firmware with no remaining consumer. Safe to delete in one pass.

**Out-of-scope firmware workspaces:**
- [ ] `stm/` (417 files, STM32F042 firmware)
- [ ] `arduino/` (AVR sketch)
- [ ] `crates/` (STM32 DFU Rust libs)
- [ ] `esp/blink/` (generic IDF example)
- [ ] `esp/esp8266/` (after Phase 1)

**Out-of-scope firmware targets inside `esp/`:**
- [ ] `esp/sdkconfig.defaults.esp32`
- [ ] `esp/sdkconfig.defaults.esp32s2`
- [ ] `esp/sdkconfig.defaults.esp32s3` (Air profile supersedes)
- [ ] `esp/sdkconfig` (tracked legacy default)
- [ ] `esp/sdkconfig.ci`
- [ ] `esp/partitions_ota_4mb.csv`

**Out-of-scope hardware designs** — **KEPT IN THE REPO** as a historical archive. The full `hardware/` folder stays (all 9 boards + metadata). Only `hardware/emwaver-air/` is a current product; the other 8 are historical. **No build files (schematic/PCB/Gerber/BOM/PickAndPlace) are exposed through the website** — only device info + pictures + dates/metadata. The build files remain in the repo for the historical record.
- [ ] ~~Delete `hardware/emwaver-carrier/`~~ KEPT
- [ ] ~~Delete `hardware/emwaver-core/`~~ KEPT
- [ ] ~~Delete `hardware/emwaver-link/`~~ KEPT
- [ ] ~~Delete `hardware/emwaver-shield/`~~ KEPT (including its `AGENTS.md`, `docs/`, `assets/`)
- [ ] ~~Delete `hardware/gpio-waver/`~~ KEPT
- [ ] ~~Delete `hardware/infrared-waver/`~~ KEPT
- [ ] ~~Delete `hardware/ism-waver/`~~ KEPT
- [ ] ~~Delete `hardware/rfid-waver/`~~ KEPT
- [ ] `hardware/README.md` — rewrite to frame Air as the current product and the other 8 as the historical lineage (with dates)
- [ ] `hardware/IMPORT_INVENTORY.md`, `hardware/ASSET_DEDUP_INVENTORY.md`, `hardware/import-subtrees.sh` — DELETE (one-time subtree-import/dedup tooling; no longer relevant once the folder is a stable archive, not an active import target)

**Bundled firmware payloads:**
- [ ] `firmware/emwaver.bin` (STM32)
- [ ] `firmware/emwaver-esp32-app/`
- [ ] `firmware/emwaver-esp32s2-app/`
- [ ] `firmware/emwaver-esp8266-app/`
- [ ] `firmware/emwaver-esp32s3-app/` — only after confirming `web/public/firmware/air/` is the canonical Air build (regenerate via `web/scripts/gen-air-firmware.mjs` from `esp/build-air/` if unsure)
- [ ] `apple/EMWaverAppleCore/Resources/Firmware/emwaver.bin` (goes with `apple/`)

**Root-level legacy:**
- [ ] `README.txt`
- [ ] `.env.example` (Linux-app vars only)

### Phase 3 — Firmware nuke (transports + opcodes)
The firmware-side rewrite. After this, `esp/` builds exactly one target (Air) over exactly two transports (Air wss + UART0) with a text-only command surface.

**Delete legacy transport code:**
- [ ] `esp/main/libraries/usb.c` + `usb.h` (USB-MIDI control transport)
- [ ] `esp/main/libraries/cdc_transport.c` + `cdc_transport.h` (USB-CDC control)
- [ ] `esp/main/libraries/usb_hid_legacy.c` (dead BadUSB experiment)
- [ ] `esp/main/libraries/ble_server.c` + `ble_server.h` (BLE control)
- [ ] `esp/main/libraries/ble_server_stub.c` (stub no longer needed once BLE branch is gone)
- [ ] `esp/main/libraries/ota_ble.c` + `ota_ble.h` (BLE OTA)
- [ ] `esp/main/libraries/ota_ble_gatt.c` + `ota_ble_gatt.h` (BLE GATT OTA)
- [ ] `esp/main/libraries/usb_stub.c` (stub no longer needed once USB branch is gone)
- [ ] `esp/main/libraries/mfrc522.c` + `mfrc522.h` (not in AGENTS.md §4 reuse list)

**Remove the binary opcode dispatch — text commands only:**
- [ ] Delete `handle_binary_packet()` and all `EMW_OP_*` cases in `esp/main/libraries/init.c`
- [ ] Remove the `EMW_OP_*` opcode constants from `esp/main/libraries/emw_proto.h`
- [ ] Remove `is_text` from `command_t` in `command_registry.h` (everything is text now)
- [ ] Remove the `!cmd.is_text` branch in the command task loop in `init.c`
- [ ] Remove the `active_source_is_text()` guards in `command_registry.c` (always text)
- [ ] Update `air_transport.c` `enqueue_command()` to only enqueue text (drop `is_text` param, drop `AIR_FRAME_TYPE_CONTROL` `0x01` handling)
- [ ] Retire `AIR_FRAME_TYPE_CONTROL` (`0x01`) from `air_transport.c` and `web/runtime/src/protocol.ts` — text (`0x03`), stream (`0x02`), tx-data (`0x04`), tx-credit (`0x05`) remain
- [ ] Remove the SysEx superframe code from `web/runtime/src/protocol.ts` (the "Phase C" retirement)
- [ ] Drop `web/runtime/src/serial-client.ts` as a **control** transport — keep only the Web Serial provisioning/recovery path used by `provision.ts` and `FlashModal.tsx`

**Trim Wi-Fi transport to station-only (no inbound server):**
- [ ] `esp/main/libraries/wifi_transport.c/.h` — remove the `httpd` WebSocket server on `:3922 /v1/ws`
- [ ] Remove mDNS `_emwaver._tcp` advertisement
- [ ] Keep station-mode bringup, NVS provisioning, and `wifi provision/clear/status` text verbs
- [ ] Drop `mdns` from `esp/main/CMakeLists.txt` requires and `idf_component.yml`/`dependencies.lock`
- [ ] Drop `CONFIG_HTTPD_WS_SUPPORT` from `sdkconfig.defaults`

**Trim OTA:**
- [ ] `esp/main/libraries/ota_status.c/.h` — decouple from BLE GATT notify; report OTA status over the relay text channel or UART
- [ ] `esp/main/libraries/ota_wifi.c/.h` — delete the SoftAP OTA-upload server; SoftAP captive portal is for *provisioning* (future), not OTA. OTA is cloud-first over the relay.

**Trim per-target code:**
- [ ] `esp/main/libraries/emw_target.h` — delete S2, ESP32, and `#else` fallback branches. Keep only the S3/Air branch. Fix `EMW_TARGET_CAPABILITIES` (still says `wifi,usb,ble`; should say `air` or `wifi,uart`).
- [ ] `esp/main/libraries/init.c` — drop `IR_TX_PIN_DEFAULT`/`IR_LED_GUARD_PIN` only if Air-specific paths are confirmed; otherwise keep (Air IR pins). Drop `ble?` verb.
- [ ] `esp/main/libraries/command_registry.h` — trim the source enum: keep `AIR` and `UART`, remove `USB`, `BLE`, `USB_CDC`, `WIFI`.
- [ ] `esp/main/libraries/firmware_version.h` — bump for the Air-only build (e.g. `2.0.0-air`).

**Trim build system:**
- [ ] `esp/main/CMakeLists.txt` — drop the `usb.c`/`tinyusb` branch (lines for esp32s2/esp32s3 unless `UART_TRANSPORT`), the `ble_server.c`/`bt` branch, the `cdc_transport.c` branch. Keep `air_transport.c` + `esp_websocket_client` (on `AIR_TRANSPORT`) and `uart_transport.c` + `driver` (on `UART_TRANSPORT`).
- [ ] `esp/dependencies.lock` + `esp/main/idf_component.yml` — drop `esp_tinyusb`, `tinyusb`, `mdns`. Keep `esp_websocket_client`.
- [ ] `esp/sdkconfig.defaults` — drop `CONFIG_TINYUSB_MIDI_COUNT`, 4 MB flash, `partitions_ota_4mb.csv`, `CONFIG_HTTPD_WS_SUPPORT`. Air-only base.
- [ ] `esp/sdkconfig.ci` — delete
- [ ] `esp/README.md` — rewrite to Air-only (currently describes the multi-transport/multi-target thesis)

**Add the missing Air pieces (NEW work, not cleanup):**
- [ ] `esp/partitions_ota_8mb.csv` — add a minimal `factory`/`recovery` floor partition so a fielded unit can always crawl back
- [ ] Wire `esp_ota_mark_app_valid_cancel_rollback` after boot → Wi-Fi join → relay reachability (currently a TODO in `esp/AIR.md`)
- [ ] SoftAP captive-portal provisioning (any phone, no app, no cable) — future, but the partition/OTA groundwork lands here

**Build verification:**
- [ ] `idf.py -B build-air -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.defaults.emwaver-air" -DSDKCONFIG=build-air/sdkconfig set-target esp32s3`
- [ ] `idf.py -B build-air build 2>&1 | tail -120` — clean build, no warnings about undefined transports
- [ ] Flash the resulting Air firmware to a real device before advancing out of Phase 3.
- [ ] Keep a serial monitor open while running Phase 3 device checks; verify boot, Wi-Fi, relay, command, CC1101, sampling, retransmit, and reconnect logs are clean and match the expected lifecycle.
- [ ] `web/runtime/src/probe-air.ts` round-trips over the relay: `version`, `id`, heartbeat/status, `gpio high --pin=4`, `gpio low --pin=4`, invalid command rejection, and burst command ordering.
- [ ] `blink.emw` runs through the web runtime over the relay and visibly/logically toggles the Air test pin.
- [ ] `cc1101.emw` runs through the web runtime over the relay; full register read succeeds (`0x00`-`0x2E`, `0x30`-`0x3D`, PATABLE where applicable) and the frequency readback is `799.99 MHz`.
- [ ] `web/runtime/src/probe-tx.ts` retransmit still works after the opcode removal, including the short `BYTES=2048` replay case and a longer tx-credit soak.
- [ ] Sampling probe still works after the opcode removal: repeated captures stream to the web app intact and reconstruct without device reboot.
- [ ] Device reconnect tests still pass: power-cycle Air, kill/restart local relay, reconnect browser/client, then re-run blink, CC1101 register/frequency, command round trip, sampling, and retransmit smoke checks.
- [ ] No binary frame type `0x01` referenced anywhere in firmware or web

### Phase 4 — Web nuke (legacy pages, copy, deps, orphaned runtime)

**Delete legacy pages:**
- [ ] `web/app/install/` (native-app downloads for 5 platforms)
- [ ] `web/app/docs/install/` (native-app install docs)
- [ ] `web/app/docs/tutorials/windows-flashing/`
- [ ] `web/app/docs/tutorials/windows-cc1101/` (BLE tutorial)
- [ ] `web/app/emwaver/**` (legacy `/emwaver/*` URL compat shims) — coordinate with deploy, which currently scrubs stale `/emwaver/*` blobs

**Delete orphaned legacy preview runtime** (superseded by `web/runtime/src/engine/`):
- [ ] `web/lib/emwaver/emwUiRuntime.ts`
- [ ] `web/lib/emwaver/exampleEmwScripts.ts` (100 KB)
- [ ] `web/components/emwaver/EmwUiPreview.tsx`

**Delete unused npm dependencies:**
- [ ] `firebase`, `firebase-admin` from `web/package.json` (no source references)
- [ ] `stripe` (no source references)
- [ ] `pg` (no source references)
- [ ] `@opennextjs/cloudflare`, `wrangler` — delete **or** actually wire to the relay (decision in §10)

**Delete legacy build artifacts:**
- [ ] `web/out/`, `web/out-emwaver/` (gitignored, but worth confirming clean)
- [ ] `web/scripts/prepare-static-site.mjs` — delete once deploy is no longer static-only

**Rewrite marketing copy (contradicts the pivot):**
- [ ] `web/components/emwaver/HomeLanding.tsx` — currently says "No accounts. No cloud activation. No relay." / "USB-first, with BLE and Wi-Fi" / "native app". Rewrite around: one device (Air), cloud-relayed remote control from anywhere, Continual Plus, closed-source.
- [ ] `web/components/emwaver/SiteFooter.tsx` — tagline "A local-first Continual MI electronics platform" → rewrite
- [ ] `web/components/emwaver/PlatformLogo.tsx` — drop Apple/Android/Windows/Linux glyphs
- [ ] `web/app/layout.tsx` metadata — "local-first, open-source electronics platform" → rewrite
- [ ] `web/app/privacy/page.tsx` — currently says "no cloud activation, hosted relay, or subscription" / "covers the EMWaver native apps". Rewrite for cloud-relayed + Continual Plus.
- [ ] `web/app/support/page.tsx` FAQ — "No accounts, cloud activation, or a subscription" / "USB MIDI devices" / "native apps bundle per-board firmware". Rewrite.

**Redesign the hardware catalog — Air is the product, the rest is history:**
- [ ] `web/app/hardware/` — becomes the Air product page: device, pictures, specs, **"Buy — coming soon"** button. No build files (schematic/PCB/Gerber/BOM) exposed.
- [ ] `web/app/hardware/[slug]/` — keep dynamic routes, but repurpose: `emwaver-air` is the current product page; the 8 legacy board slugs render a **historical gallery card** (picture, name, date, one-line description, controller/MCU metadata). No buy button on historical boards. No download links.
- [ ] `web/app/build/` + `web/app/build/[slug]/` — fold into the hardware page or delete (the old "build these yourself" multi-board flow is gone; the Air is not a DIY build, it's a product).
- [ ] `web/app/docs/hardware/**` — Air-only for active docs; historical boards need no install/build docs (those pages are deleted in Phase 4 above).
- [ ] `web/lib/emwaver/catalog.ts` — restructure: `CURRENT_BOARD_IDS = ["emwaver-air"]`; keep the 8 legacy ids in a `HISTORICAL_BOARD_IDS` array with metadata (date, controller, one-line description). No `getArchiveDevices()` "download" framing.
- [ ] `web/lib/emwaver/hardwareCatalog.ts` — drop ESP8266/STM32 **capability** tags and any "build-it-yourself" framing; keep controller + date + description metadata for the historical gallery. Ensure the catalog reads **no build-file paths** (no schematic/PCB/Gerber/BOM links) — only picture + metadata.
- [ ] `web/public/hardware-catalog/` — keep only the **pictures** needed for the gallery (device photos, board renders). Delete any duplicated schematic/PCB/Gerber/BOM PDFs/zips that were copied here for the old download flow (the canonical build files stay in `hardware/*/` in the repo, not exposed via the site).
- [ ] New component (e.g. `web/components/emwaver/HistoricalGallery.tsx`) — renders the 8 legacy boards as a dated lineage gallery below the Air product section: "The EMWaver Air is the product of a decade of hardware iteration" framing, each card with picture + name + date + controller + one line.

**Runtime trims:**
- [ ] `web/runtime/src/serial-client.ts` — drop the control-transport surface; keep only what `provision.ts` and `FlashModal.tsx` need (Web Serial provisioning/recovery)
- [ ] `web/runtime/src/protocol.ts` — remove the SysEx superframe section and the `FRAME_TYPE_CONTROL` `0x01` constant (paired with Phase 3)
- [ ] `web/runtime/src/engine/transpiler.ts` — cosmetic: drop the comment referencing `android/.../ScriptSourceTranspiler.java` and `apple ScriptJSXTranspiler.swift` as the origin (the native apps are gone)

### Phase 5 — Docs nuke

**Delete (superseded):**
- [ ] `docs/MCP_CONTRACT.md` (desktop MCP; agent now lives in the web app)
- [ ] `docs/parity/` (whole folder — cross-native-app parity contract)
- [ ] `docs/ANDROID_RELEASE_SYSTEM.html`
- [ ] `docs/IOS_RELEASE_SYSTEM.html`
- [ ] `docs/BOOTSTRAP_LIBRARY_SPLIT_PLAN.html`
- [ ] `docs/ESP32_S2_SUPPORT_PLAN.md`
- [ ] `docs/ESP32_LAN_OTA_PLAN.md`
- [ ] `docs/ESP32_WIFI_REMOTE_ACCESS.md`
- [ ] `docs/ESP32_WIFI_TRANSPORT_AUDIT.md`
- [ ] `docs/ESP32_WIFI_TRANSPORT_PLAN.md`
- [ ] `docs/LINUX_MACOS_PARITY_AUDIT.md`
- [ ] `docs/PLATFORM_SCRIPT_SESSIONS_AND_BUFFER_ISOLATION.md`
- [ ] `docs/WEB_RUNTIME_BRIDGE_MIGRATION_PLAN.html` (precursor to this pivot; overtaken)

**Rewrite:**
- [ ] `docs/CURRENT.md` — currently describes the old 5-native-app model + old repo layout
- [ ] `docs/PLANNING.md` — old priorities (native apps, desktop MCP, 9 hardware designs)
- [ ] `docs/SCHEDULE.md` — old tracker (CC1101 validation across iOS/Android/macOS/Windows, Linux native app)
- [ ] `docs/RELEASES.md` — 6 native-app release workflows + Sparkle/appcast/Inno/Play/App Store → Air OTA + web deploy
- [ ] `docs/SIMULATOR.md` — if the simulator concept survives for web runtime tests

**Reference → delete last** (gated on relay protocol design):
- [ ] `docs/TRANSPORT_SESSION_*.html` + `docs/IOS_TRANSPORT_SESSION_LOCK_PLAN.html` — keep until the new device↔relay↔browser session/heartbeat protocol is designed, then delete
- [ ] `docs/archive/` (21 files) — keep until the native apps are deleted (Phase 6), then delete

### Phase 6 — Native apps + last-reference deletion (gated on parity + relay protocol)

Per AGENTS.md §0/§6, the native apps are the reference set until the web platform reaches parity. Once sampling + retransmission + the relay protocol are confirmed, delete:

- [ ] `android/` (199 files)
- [ ] `ios/` (106 files)
- [ ] `macos/` (51 files)
- [ ] `windows/` (84 files)
- [ ] `linux/` (37 files)
- [ ] `apple/` (31 files, shared by ios/macos — no standalone purpose)
- [ ] `linux/TRANSPORT_PARITY_AUDIT.md`
- [ ] `AGENTS.old.md`
- [ ] `README.old.md`
- [ ] `docs/archive/`
- [ ] `docs/TRANSPORT_SESSION_*.html` + `docs/IOS_TRANSPORT_SESSION_LOCK_PLAN.html` (if relay protocol designed by now)

### Phase 7 — CI + scripts + repo config

**Delete native-app workflows:**
- [ ] `.github/workflows/android-apk-release.yml`
- [ ] `.github/workflows/android-play-release.yml`
- [ ] `.github/workflows/ios-release-upload.yml`
- [ ] `.github/workflows/macos-dmg-release.yml`
- [ ] `.github/workflows/windows-exe-release.yml`
- [ ] `.github/workflows/linux-deb-release.yml`
- [ ] `.github/FUNDING.yml` (open-source sponsorship; closed-source model)

**Delete native-app skills:**
- [ ] `.agents/skills/emwaver-android/SKILL.md`
- [ ] `.agents/skills/emwaver-ios/SKILL.md`
- [ ] `.agents/skills/emwaver-macos/SKILL.md`
- [ ] `.agents/skills/emwaver-windows/SKILL.md`
- [ ] `.agents/skills/archive/emwaver-cli/SKILL.md`

**Rewrite deploy workflow:**
- [ ] `.github/workflows/deploy-emwaver-ai-site.yml` — currently static-site-only (`output: export` + Azure static hosting). Rewrite for the dynamic Next.js app + stateful relay. (See §10.)

**Delete legacy scripts:**
- [ ] `scripts/ios-release.sh`
- [ ] `scripts/make_apple_appiconset.mjs`
- [ ] `scripts/pad_apple_appicons.swift`
- [ ] `scripts/align_emwaver_images.py`
- [ ] `scripts/parity/verify-platform-parity.mjs`

**Keep scripts:**
- `scripts/gen_image_gemini.py` (general-purpose)
- `scripts/sync_frontend_example_scripts.js` (syncs `.emw` → web)

**Rewrite root config:**
- [ ] `CONTRIBUTING.md` — old 5-native-app local-first open-source model → Air + web contribution model
- [ ] `SECURITY.md` — scope native apps/STM32/USB-MIDI/BLE/Desktop MCP → Air firmware + emwaver.ai web/relay
- [ ] `.dockerignore` — stale path names (`backend`, `daemon`, `frontend` don't exist)
- [ ] `tmux.sh` — drop the `android/` pane (`./gradlew installDebug`); keep the `web/` pane
- [ ] `requirements.txt` — revisit with `tools/emwaver-esp-helper` (see §9)

### Phase 8 — Repo-root tooling cleanup

- [ ] `tools/emwaver-esp-helper/` — PyInstaller-frozen esptool wrapper used by macOS/Windows/Linux desktop apps. The flashing concept survives for Air factory/recovery (Web Serial via `esptool-js` in `FlashModal.tsx`), but the freeze-for-desktop-apps packaging is legacy. Either delete (Web Serial path is already in the web app) or rework minimally. Lean delete.
- [ ] `simulator/` — `fixtures/basic-board.json` + `VIRTUAL_TRANSPORT.md` are a protocol-level mock-board for native-app cross-platform tests. Either repurpose the fixture concept for the single web runtime's tests, or delete. Lean delete unless the web bench already covers it (`web/runtime/src/mock-device.ts` does).

### Phase 9 — Verification gates (run after each phase)

General firmware-facing rule:
- [ ] After every phase that touches `esp/`, `web/runtime/src/protocol.ts`, relay pairing, `.emw` script execution, provisioning/recovery, OTA, or Air hardware command behavior, flash/run against a real Air and re-run the Air real-device regression suite: serial monitor inspection, identity/liveness, blink/GPIO, `cc1101.emw` full register read + `799.99 MHz` frequency readback, WebSocket reconnect/pairing, sampling, retransmission, and recovery smoke checks.

After Phase 2 (out-of-scope deletion):
- [ ] `git ls-files | wc -l` drops substantially; no broken symlinks
- [ ] `git ls-files | rg "^hardware/"` still lists all 9 board folders (emwaver-air + 8 historical) — the hardware archive is intact

After Phase 3 (firmware nuke):
- [ ] `idf.py -B build-air build 2>&1 | tail -120` — clean
- [ ] Serial monitor logs stay clean through boot, Wi-Fi join, relay connect, command execution, CC1101 register read, sampling, retransmission, relay restart, and Air power-cycle reconnect
- [ ] `node web/runtime/src/probe-air.ts` round-trips text commands
- [ ] `assets/default-scripts/cc1101.emw` runs through the web runtime over the relay; all CC1101 registers are readable and frequency readback is `799.99 MHz`
- [ ] `node web/runtime/src/probe-tx.ts` retransmit completes
- [ ] `rg "EMW_OP_|handle_binary_packet|FRAME_TYPE_CONTROL" esp/ web/` — zero hits
- [ ] `rg "ble_server|cdc_transport|usb_hid_legacy|ota_ble" esp/` — zero hits

After Phase 4 (web nuke):
- [ ] `npm run lint` clean
- [ ] `npm run build` clean (whatever the post-static-export build becomes)
- [ ] `rg "local-first|open-source|no accounts|no cloud|no relay|no subscription" web/` — zero hits in current copy (will have hits in git history, that's fine)
- [ ] `/air` page loads, connects to relay, runs `blink.emw`
- [ ] `/air` or the script runner loads `cc1101.emw`, reads all CC1101 registers, and shows `799.99 MHz` frequency readback without UI/runtime errors
- [ ] `/hardware` shows the Air as the product with a "Buy — coming soon" button; the 8 legacy boards render as a historical gallery (picture + date + metadata), no buy button, no build-file download links
- [ ] `rg "schematic|\.pdf|gerber|\.zip|bom|pickandplace" web/public/hardware-catalog/ web/lib/emwaver/ web/app/hardware/` — zero hits (no build files exposed via the site; canonicals stay in `hardware/*/` only)

After Phase 6 (native apps deleted):
- [ ] `git ls-files | rg "^(android|ios|macos|windows|linux|apple|stm|arduino|crates)/"` — zero hits
- [ ] `rg "AGENTS.old|README.old"` — zero hits

After Phase 7 (CI + config):
- [ ] `.github/workflows/` contains only `deploy-emwaver-ai-site.yml` (+ new `relay-deploy.yml`, `firmware-ci.yml`)
- [ ] No workflow references deleted folders

Final:
- [ ] `git ls-files` matches the §1 final repo shape (plus build/dev artifacts that are gitignored)
- [ ] `emwaver10.elf` still present at root
- [ ] `AGENTS.md` updated to reflect the completed nuke (remove the "frozen legacy" framing; the legacy is gone)

---

## 10. The big SHIFT: web backend + relay (not cleanup — new build)

This isn't nuke work, but it's the dominant post-nuke build and it shapes the deploy rewrite in Phase 7. Calling it out so the plan is honest about what "clean up everything that isn't the new Air platform" leaves behind.

**Current state:**
- `web/` is a Next.js static export (`next.config.ts: output: "export"`)
- No `web/app/api/` routes, no middleware, no server actions
- Relay is a localhost Node `ws` reference (`web/runtime/src/relay.ts`) — no production relay
- No auth, no billing, no Continual Plus
- Deploy is Azure Storage static-website upload of `web/out-emwaver`
- `@opennextjs/cloudflare` + `wrangler` deps are present but unused

**Target state (per AGENTS.md §3):**
- Production relay = Cloudflare Durable Object (or dedicated Node `ws` service), stateful, long-lived sockets, separate from the script engine/UI and from auth/billing
- `web/` becomes a dynamic Next.js app (drop `output: "export"`) OR split: static marketing site + dynamic `/air` app host
- `/air` needs COOP/COEP headers for SharedArrayBuffer (cross-origin isolation) — the static host can't enforce these; needs a CDN rule or a dynamic host
- Auth + billing + Continual Plus surfaces
- `.github/workflows/relay-deploy.yml` (new) for the relay
- `.github/workflows/deploy-emwaver-ai-site.yml` rewritten for the dynamic app + relay

**Decision needed before Phase 7:** Cloudflare Durable Object vs. dedicated Node `ws` service for the relay. This determines whether `@opennextjs/cloudflare`/`wrangler` stay or go, and what the deploy workflow looks like.

---

## 11. Open decisions (flag, don't block cleanup)

1. **License.** Root `LICENSE` is Apache-2.0 (covers the legacy open-source code being deleted). AGENTS.md §1 declares the new platform proprietary. Decide the license for new `web/` + `esp/` code before the nuke merges (or immediately after). Update `LICENSE` + `NOTICE` accordingly. This is review-gated per AGENTS.md §6 (thesis-level change).
2. **Relay host.** Cloudflare Durable Object vs. dedicated Node `ws` service (§10).
3. **`firmware/emwaver-esp32s3-app/`** — confirm it's the Air `partitions_ota_8mb` build before deleting, or just regenerate from `esp/build-air/` and delete blindly.
4. **`tools/emwaver-esp-helper/`** — delete vs. rework (§8). Lean delete.
5. **`simulator/`** — delete vs. repurpose for web runtime tests (§8). Lean delete.
6. **`docs/TRANSPORT_SESSION_*`** — keep until the new relay session/heartbeat protocol is designed, then delete (Phase 5/6).

---

## 12. Final tally (approximate)

| Area | Files deleted (approx) | Notes |
|---|---|---|
| Native apps (`android/ios/macos/windows/linux/apple/`) | ~508 | Phase 6 |
| `stm/` | ~417 | Phase 2 |
| `esp/esp8266/` + `esp/blink/` + legacy sdkconfigs | ~30 | Phase 1/2 |
| Non-Air `hardware/*` | 0 (kept as historical archive) | Phase 2 — not deleted |
| `arduino/`, `crates/` | ~7 | Phase 2 |
| Legacy firmware payloads (`firmware/*`) | ~15 | Phase 2 |
| Legacy web pages/copy/deps | ~20 | Phase 4 |
| Legacy docs | ~30 | Phase 5 |
| Legacy CI workflows + skills + scripts | ~12 | Phase 7 |
| Firmware transport/opcode code (trimmed, not whole files) | ~8 files edited | Phase 3 |
| **Total** | **~1000+ files** | |

What remains: `esp/` (Air firmware, ~40 files), `web/` (emwaver.ai, ~80 files), `assets/default-scripts/` (~20 scripts), the **full `hardware/` folder** (Air + 8 historical boards, build files kept in-repo only), `firmware/` (Air OTA images), plus root files. The reduction is smaller than a full hardware nuke would have been, but the repo is still vastly cleaner — the native apps, STM32/Arduino/ESP8266 firmware, legacy transports, legacy docs, and legacy CI are all gone.

---

## 13. What stays (the full keep-list, for reference)

**Repo root:**
- `AGENTS.md` (updated), `README.md` (rewritten), `CLAUDE.md`, `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md` (rewritten), `SECURITY.md` (rewritten), `LICENSE` (decided), `NOTICE` (decided), `VERSION`, `.gitattributes`, `.gitignore` (trimmed), `.dockerignore` (rewritten), `.vscode/`, `emwaver10.elf` (exceptional keep), `tmux.sh` (rewritten), `requirements.txt` (revisited)

**`esp/` (Air firmware only):**
- `CMakeLists.txt`, `setup.sh`, `.gitignore`, `AIR.md`, `README.md` (rewritten), `dependencies.lock` (trimmed), `sdkconfig.defaults` (trimmed), `sdkconfig.defaults.emwaver-air`, `partitions_ota_8mb.csv` (with recovery floor)
- `esp/main/CMakeLists.txt` (trimmed), `esp/main/idf_component.yml` (trimmed)
- `esp/main/libraries/`: `emw_proto.h` (trimmed), `emw_target.h` (S3-only), `firmware_version.h`, `command_registry.c/.h` (trimmed), `init.c` (trimmed), `main.c`, `gpio_commands.c/.h`, `spi.c/.h`, `sampler.c/.h`, `cc1101.c/.h`, `rfm69.c/.h` (per AGENTS.md §4), `i2c.c/.h` (NEW, Phase 1), `uart.c/.h` (NEW, Phase 1), `air_transport.c/.h`, `uart_transport.c/.h`, `wifi_transport.c/.h` (trimmed), `transport_session.c/.h`, `transport_debug.c/.h`, `ota_core.c/.h`, `ota_status.c/.h` (decoupled), `partitions_ota_8mb.csv`

**`web/` (emwaver.ai):**
- `app/air/` (NEW-CORE), `app/` marketing pages (rewritten Air-only), `runtime/` (engine, protocol, app-client, relay reference, probes, bench), `components/emwaver/` (Air control UI + rewritten site chrome), `lib/emwaver/` (catalog collapsed to Air), `scripts/` (build-worker, gen-emw-modules, gen-air-firmware), `public/` (brand + `firmware/air/` + `engine-worker.js`), `next.config.ts` (dynamic or split), `package.json` (trimmed), `tsconfig.json`, `eslint.config.mjs`, `postcss.config.mjs`, `README.md`

**Other:**
- `assets/default-scripts/` (canonical `.emw`, unchanged)
- `hardware/` (KEPT IN FULL — Air as current product + 8 legacy boards as historical archive; build files stay in-repo, not exposed via the site), `hardware/README.md` (rewritten: Air as current, others as dated lineage)
- `firmware/` (Air OTA images, regenerated)
- `scripts/gen_image_gemini.py`, `scripts/sync_frontend_example_scripts.js`
- `videos/`
- `.github/workflows/deploy-emwaver-ai-site.yml` (rewritten), `.github/workflows/relay-deploy.yml` (NEW), `.github/workflows/firmware-ci.yml` (NEW)
- `.agents/skills/deploy-emwaver-ai-site/SKILL.md`, `.agents/skills/README.md`

---

## 14. Execution notes

- **Commit granularity:** one commit per phase (or per logical chunk within a phase). Each phase ends with a verification gate (§9).
- **Branch:** do this on a dedicated branch off `air-platform`, not `main`. The nuke touches ~1000+ files; review-gated per AGENTS.md §6.
- **Don't rebase mid-nuke** — the diff is large enough that rebase pain exceeds merge pain.
- **AGENTS.md update** happens last, after the nuke is verified, because the "frozen legacy" framing in §0/§6 is only accurate while the native apps still exist. Once they're gone, that framing is stale.
- **`emwaver10.elf`** — do not touch. It's a 155 KB ARM ELF at the repo root, not referenced by anything, not built, not shipped. It stays as the project origin marker.
