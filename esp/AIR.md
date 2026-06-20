# EMWaver Air firmware target

The EMWaver Air (ESP32-S3-MINI-1-N8) is controlled at **runtime** exclusively
through an **outbound** WebSocket to the emwaver.ai pairing relay — the device
dials out, the browser dials out, the relay pairs them. There is no inbound LAN
server and no BLE control transport on the Air. See `../AGENTS.md` and
`../web/runtime/` for the relay and wire protocol.

For **bench setup** the Air also exposes a USB-CDC serial control transport
(`CONFIG_EMWAVER_USB_CDC`, `main/libraries/cdc_transport.c`) carrying the same
48-byte SysEx superframe. A WebSerial browser client (`/air/setup`) uses it to
flash the firmware (ROM bootloader) and provision Wi-Fi credentials + the relay
URI over one USB cable. TinyUSB exposes a single device class at a time, so CDC
replaces the USB-MIDI transport on this build.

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

## Browser setup (flash + provision over USB)

`web/app/air/setup` flashes and provisions an Air over Web Serial (Chromium):

1. Build the Air firmware (above), then refresh the browser-served artifacts:
   `cd web && node scripts/gen-air-firmware.mjs` (copies `build-air/*.bin` into
   `web/public/firmware/air/` + a manifest; the bins are git-ignored).
2. `cd web && npm run dev`, open `http://localhost:3300/air/setup` in Chrome.
3. **Flash**: plug in the Air (BOOT-hold + RESET for download mode if needed),
   click Flash, pick the port. esptool-js writes the image and resets.
4. **Provision**: enter Wi-Fi SSID/password and the relay URL — use the dev
   machine's **LAN IP** (e.g. `ws://192.168.1.42:3922`), not `127.0.0.1`, so the
   device can reach the relay. The page reads the device MAC and shows the
   pairing id (`air-<mac>`); open `/air` with that id to run blink.

## Status / TODO

- Relay URI now has an NVS override (`air_transport_set_relay_uri`, namespace
  `emwair`) set by USB-CDC provisioning, falling back to
  `CONFIG_EMWAVER_AIR_RELAY_URI`. A SoftAP captive portal is still future work.
- Response framing differs between the relay-path web mock (`protocol.ts`
  `decodeResponse`, explicit length byte) and the real firmware (`[status,
  payload...]`, no length byte). `SerialClient` decodes the real layout; the
  relay path should be reconciled before real-hardware Air console testing.
- `wss://` (TLS) for production; bench uses `ws://`.
- Stream lane (sampler/retransmit) is not yet wired on this transport — control
  (GPIO/blink) first, per the AGENTS.md sequencing.
- OTA rollback self-test hook (`esp_ota_mark_app_valid_cancel_rollback` after the
  device reaches the relay) still to be added.
