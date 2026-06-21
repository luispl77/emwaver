<div align="center">
  <img src="../docs/content/logo.png" alt="EMWaver Logo" width="250">
</div>

# EMWaver Air firmware (ESP-IDF)

This folder is the ESP-IDF workspace for the **EMWaver Air** — the single
EMWaver hardware target. The Air is an ESP32-S3-MINI-1-N8 with a CC1101
433 MHz radio, controlled at runtime exclusively over an **outbound** WebSocket
to the emwaver.ai pairing relay. There is no inbound LAN server and no BLE
control transport on the Air.

See **[`AIR.md`](AIR.md)** for the authoritative target description: the runtime
relay transport, the typed-frame wire protocol, the UART text command set, and
bench bring-up. See `../AGENTS.md` for product direction and `../web/runtime/`
for the relay and script engine.

> ESP32 is a managed EMWaver board class, not a user-built firmware workflow.
> End users never install ESP-IDF, build firmware, or flash manually — the web
> app at emwaver.ai handles flashing, provisioning, and updates. The steps below
> are for internal firmware development only.

## Project structure

- `main/main.c` — entry point (`app_main` → `emwaver_init`).
- `main/libraries/` — firmware modules (command registry, transports, device
  command handlers). The Air source set:
  - Control + dispatch: `init.c`, `command_registry.*`, `transport_session.*`,
    `transport_debug.*`, `emw_proto.h`, `emw_target.h`, `firmware_version.h`.
  - Transports: `air_transport.*` (outbound relay), `uart_transport.*`
    (CH340K text console), `wifi_transport.*` (station bring-up only).
  - Device commands: `spi.*`, `cc1101.*`, `gpio_commands.*`, `sampler.*`.
  - OTA engine: `ota_core.*` (generic `esp_ota` writer for relay OTA).
  - Link stubs (native USB / BLE are unused on the Air): `usb_stub.c`,
    `ble_server_stub.c`.
- `main/Kconfig.projbuild` — Air feature gates (Air relay transport, relay URI,
  Wi-Fi transport, UART transport).
- `main/CMakeLists.txt` — component build (ESP32-S3 only).
- `sdkconfig.defaults` + `sdkconfig.defaults.emwaver-air` — base + Air profile.
- `partitions_ota_8mb.csv` — 8 MB two-slot OTA partition table.
- `setup.sh` — ESP-IDF environment setup helper (must be sourced).
- `dependencies.lock` — managed-component lock file.

## Internal developer setup

Install ESP-IDF v5.5.1 (the version this firmware targets) and source its
environment. Then build/flash the Air from `esp/`:

```bash
. $IDF_PATH/export.sh
cd esp
idf.py -B build-air \
  -DSDKCONFIG_DEFAULTS="sdkconfig.defaults;sdkconfig.defaults.emwaver-air" \
  -DSDKCONFIG=build-air/sdkconfig \
  set-target esp32s3
idf.py -B build-air build
idf.py -B build-air -p <PORT> flash monitor
```

The Air profile enables the outbound relay transport
(`CONFIG_EMWAVER_AIR_TRANSPORT`), the UART0 text console
(`CONFIG_EMWAVER_UART_TRANSPORT`), 8 MB flash with OTA rollback, and disables
BLE. See `AIR.md` for the relay URI / provisioning flow and the browser
flash+provision path (`web/app/air/setup`).

## Regression gate

`assets/default-scripts/sampler.emw` and `assets/default-scripts/cc1101.emw` are
the verified-working regression scripts for the Air. The protected firmware
surface they drive — the sampler engine (record + retransmit), SPI, CC1101,
GPIO, and the opcode dispatch in `init.c` — must stay intact and wired. Any
firmware change must keep both scripts passing.
