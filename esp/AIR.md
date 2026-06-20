# EMWaver Air firmware target

The EMWaver Air (ESP32-S3-MINI-1-N8) is controlled exclusively through an
**outbound** WebSocket to the emwaver.ai pairing relay — the device dials out,
the browser dials out, the relay pairs them. There is no inbound LAN server and
no BLE/USB control transport on the Air. See `../AGENTS.md` and
`../web/runtime/` for the relay and wire protocol.

The Air transport reuses the existing command registry and binary-packet
protocol unchanged; it only swaps the envelope. It is implemented in
`main/libraries/air_transport.c` and gated behind `CONFIG_EMWAVER_AIR_TRANSPORT`
so the standard ESP builds are untouched.

## Build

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

The Air profile (`sdkconfig.defaults.emwaver-air`) sets:

- `CONFIG_EMWAVER_AIR_TRANSPORT=y` and `CONFIG_EMWAVER_AIR_RELAY_URI` (the relay
  base URI; the device appends `/device?id=<deviceId>`).
- 8 MB flash with the two-slot OTA table `partitions_ota_8mb.csv` and
  `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE`.
- BLE disabled (no BLE control path on the Air).

## Bench bring-up (blink)

1. Start the relay on your dev host: `node web/runtime/src/relay.ts`
   (defaults to `ws://127.0.0.1:3922`; set `CONFIG_EMWAVER_AIR_RELAY_URI` to the
   host's LAN IP so the device can reach it).
2. Provision Wi-Fi as today (the Air rides on the Wi-Fi station brought up by the
   Wi-Fi transport); on `GOT_IP` it dials the relay as `air-<mac>`.
3. Point the web app's `AppClient` at the same relay and device id and run
   `blink.emw`. The same engine + mock-device bench in `web/runtime/` validates
   the path end to end with no hardware.

## Status / TODO

- Relay URI is currently compile-time (`CONFIG_EMWAVER_AIR_RELAY_URI`); an NVS
  override + provisioning UI comes with the SoftAP captive portal.
- `wss://` (TLS) for production; bench uses `ws://`.
- Stream lane (sampler/retransmit) is not yet wired on this transport — control
  (GPIO/blink) first, per the AGENTS.md sequencing.
- OTA rollback self-test hook (`esp_ota_mark_app_valid_cancel_rollback` after the
  device reaches the relay) still to be added.
