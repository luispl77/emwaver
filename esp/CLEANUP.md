# EMWaver Air firmware cleanup plan

Goal: strip the `esp/` firmware down to what the **EMWaver Air** actually ships
(ESP32-S3, outbound relay transport, UART-over-CH340K for flash/log/provision)
and remove the restored-baseline carryover (BLE, native USB, other targets,
unreachable OTA, the inbound LAN server). See `../AGENTS.md` and `AIR.md` for the
product definition.

This is a deletion plan, not a redesign. Every step is reversible from git
history; nothing here changes the wire protocol or the runtime control model.

---

## 0) Hard policy — do not break sampling or retransmission

`assets/default-scripts/sampler.emw` and `assets/default-scripts/cc1101.emw` are
**verified working on the current Air platform** and are the regression gate for
this whole effort. No cleanup step may land if it changes their behavior.

### Protected firmware surface (must stay intact and wired)

These are the exact paths the two scripts drive end-to-end. Do not delete,
rename, or reorder them; do not remove their `init.c` registration/dispatch:

- **Sampler engine** — `libraries/sampler.c` / `sampler.h` in full:
  `sampler_module_init`, `sampler_start_sampling`, `sampler_stop_sampling`,
  `sampler_start_transmission`, `sampler_stop_transmission`, `sampler_stop_all`,
  `sampler_set_stream_source`, `sampler_is_sampling`, `sampler_is_transmitting`,
  and the retransmit RX buffer / `BS` flow-control path.
- **Opcode dispatch in `init.c`** — `handle_sample_opcode` (`EMW_OP_SAMPLE`),
  `handle_transmit_opcode` (`EMW_OP_TRANSMIT`), `handle_pwm_opcode`
  (`EMW_OP_PWM`, the carrier for transmit), `handle_spi_opcode`
  (`EMW_OP_SPI_XFER`), `handle_gpio_opcode` (`EMW_OP_GPIO`),
  `handle_adc_opcode`, plus the `stop` text command.
- **SPI** — `libraries/spi.c` / `spi.h` (`spi_init`, `spi_boot_init_defaults`,
  `spi_register_commands`, `spi_transfer_once`). cc1101 talks over this.
- **CC1101 radio** — `libraries/cc1101.c` / `cc1101.h` and its
  `cc1101_register_commands()` call in `init.c`.
- **GPIO** — `libraries/gpio_commands.c` / `gpio_commands.h`
  (`cc1101.emw` uses `gpio.mode` / `gpio.write`).
- **Stream routing to the Air relay** — in `sampler.c`, the path that sends
  stream lanes to the transport that started sampling, and in `init.c`
  `sampler_set_stream_source(active_command_source)`. The **AIR** and **UART**
  branches of every `active_command_source` switch must remain. Only the dead
  `EMW_COMMAND_SOURCE_WIFI` / `_BLE` / `_USB_CDC` / native-`USB` branches may go
  (see Tier 2/3).

> ⚠️ When removing the inbound Wi-Fi LAN path (Tier 3), the sampler's
> stream-source routing in `sampler.c` has a `EMW_COMMAND_SOURCE_WIFI` branch
> next to the live AIR/UART branches. Delete **only** the WIFI case, never the
> surrounding sampler streaming logic.

### Regression gate (run after every tier)

```bash
. $IDF_PATH/export.sh
cd esp
idf.py -B build-air \
  -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.defaults.emwaver-air" \
  -DSDKCONFIG=build-air/sdkconfig set-target esp32s3
idf.py -B build-air build            # must link clean
```

Then on hardware (or the `web/runtime/` mock-device bench):

1. Flash + provision the Air (`web/app/air/setup`), confirm it dials the relay.
2. Run **`cc1101.emw`** — radio comes up over SPI, GPIO control works.
3. Run **`sampler.emw`** — record (sample start/stop + stream lane) **and**
   retransmit (`Sampler.transmitBufferStart` / `setBytes` / retransmit) both
   still work.

A tier is "done" only when the Air build links and both scripts pass.

---

## Tier 1 — Pure dead code (no behavior change, do first)

Linked-but-unreachable or not-compiled-anywhere. Safe to delete with only the
trivial rewiring noted.

- [ ] `libraries/usb_hid_legacy.c` — not in `CMakeLists.txt`; compiles nowhere.
- [ ] `libraries/mfrc522.c` + `mfrc522.h` — compiled but
      `mfrc522_register_commands()` has zero callers. Remove from `CMakeLists.txt`.
- [ ] `libraries/rfm69.c` + `rfm69.h` — legacy radio (Air uses CC1101).
      Remove from `CMakeLists.txt`, drop `#include "rfm69.h"` and the
      `rfm69_register_commands()` call in `init.c`.
- [ ] Duplicate `rfm69` probe in `main.c` — delete `rfm69_quick_command`,
      `register_debug_commands`'s `rfm69` entry, and its call in `app_main`.
- [ ] `ble?` / `ble_status_command` in `init.c` — vestige that always returns
      `"off"`. Remove the command registration and the function.

Retires (acceptable casualties): `assets/default-scripts/rfm69.emw` and
`rfid.emw` — demos for the deleted legacy hardware. **`sampler.emw` and
`cc1101.emw` are untouched.**

---

## Tier 2 — Dead in the Air build (delete + rewire callers)

Compiled only for transports/targets the Air does not ship. Each is a file
delete **plus** pulling its branch out of `init.c` / `CMakeLists.txt` /
`sampler.c` / `transport_debug.c`.

### BLE stack
- [ ] `libraries/ble_server.c` / `ble_server.h`
- [ ] `libraries/ota_ble.c` / `ota_ble.h`
- [ ] `libraries/ota_ble_gatt.c` / `ota_ble_gatt.h`
- [ ] Keep `ble_server_stub.c` (satisfies the link), or drop the
      `EMW_TARGET_HAS_BLE` init branch and stub together. Remove the BLE
      `EMW_COMMAND_SOURCE_BLE` send branches in `init.c` `send_binary_*`.

### OTA subsystem (reachable only through BLE today → dead on Air)
`ota_core_*`, `ota_status_*`, `ota_wifi_*` have **zero callers** outside the OTA
files and the BLE GATT glue.
- [ ] `libraries/ota_status.c` / `ota_status.h` — GATT-notification coupled.
- [ ] `libraries/ota_wifi.c` / `ota_wifi.h` — legacy SoftAP OTA path.
- [ ] **Keep `libraries/ota_core.c` / `ota_core.h`** — the generic `esp_ota`
      write engine the future Air relay-OTA will reuse. (If you prefer a truly
      minimal tree, stub it instead, but do not delete the engine.)

### Native USB
- [ ] `libraries/usb.c` / `usb.h` (TinyUSB MIDI) — Air uses `usb_stub.c`.
- [ ] `libraries/cdc_transport.c` / `cdc_transport.h` (USB-CDC) — drop the
      `#elif CONFIG_EMWAVER_USB_CDC` branch in `init.c`, the `EMWAVER_USB_CDC`
      Kconfig entry, and the CDC blocks in `CMakeLists.txt`.

### Other targets / build profiles
- [ ] `esp/esp8266/` (separate SDK port)
- [ ] `esp/blink/` (bring-up scratch project)
- [ ] `sdkconfig.defaults.esp32`, `sdkconfig.defaults.esp32s2`,
      `sdkconfig.defaults.esp32s3` (the Air profile sets its own)
- [ ] `partitions_ota_4mb.csv` (Air is 8 MB → `partitions_ota_8mb.csv`)
- [ ] Rewrite `esp/README.md` to the Air-only story (it currently describes a
      multi-target/multi-transport baseline that contradicts `AIR.md`).

> The `CMakeLists.txt` target-conditional blocks (`esp32`/`esp32s2` USB, NimBLE,
> CDC) collapse once the Air is the only target. Simplify, but verify the
> `IDF_TARGET STREQUAL "esp32s3"` + UART-transport path that selects
> `usb_stub.c` + `ble_server_stub.c` still resolves.

---

## Tier 3 — Dead code path inside a kept file (surgery)

- [ ] **`wifi_transport.c` inbound LAN server.** The Air is outbound-only, but
      `GOT_IP` → `start_server()` starts an `httpd` WebSocket on port 3922 and
      advertises `_emwaver._tcp` over mDNS — nothing ever connects, and it opens
      a port the product does not use. Delete: `start_server`, `stop_server`,
      `ws_handler`, `publish_mdns`, `build_mdns_instance_name`, `close_session`,
      the `mdns` / `esp_http_server` requires in `CMakeLists.txt`, and every
      `EMW_COMMAND_SOURCE_WIFI` branch (`init.c` `send_binary_*`,
      `sampler.c` stream routing, `transport_debug.c`).
      **Keep** `start_station`, the reconnect task, provisioning, and status —
      the Air relies on station bring-up.

After this tier, re-run the full regression gate: the sampler stream lane shares
`active_command_source` plumbing with the removed WIFI branch, so confirm record
+ retransmit over the **Air** transport still pass.

---

## Tier 4 — Untracked scratch (disk only, not in git)

- [ ] `esp/emwaver10.elf` (stale ELF, ~155 KB)
- [ ] `esp/sdkconfig.old` (backup copy of `sdkconfig`)
- [ ] Stale `build*` dirs — keep only `build-air` (and `build` if you rebuild the
      default target).

---

## Execution order & expected end state

Order: **Tier 1 → Tier 2 → Tier 3 → Tier 4**, running the regression gate
between tiers. Land each tier as its own commit on `main` (`git pull --rebase`
first per `AGENTS.md`).

End-state Air source set:
`main.c`, `init.c`, `command_registry.*`, `transport_session.*`,
`transport_debug.*`, `air_transport.*`, `uart_transport.*`,
`wifi_transport.*` (station-only), `spi.*`, `sampler.*`, `gpio_commands.*`,
`cc1101.*`, `ota_core.*`, `usb_stub.c`, `ble_server_stub.c`, plus the
`emw_proto.h` / `emw_target.h` / `firmware_version.h` contracts.

Removes ~18 source files and one open network port, with **zero change** to
`sampler.emw` / `cc1101.emw` behavior.
