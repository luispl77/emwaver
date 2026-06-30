# EMWaver Air firmware target

The EMWaver Air (ESP32-S3-MINI-1-N8) is controlled at **runtime** exclusively
through an **outbound** WebSocket to the emwaver.ai pairing relay — the device
dials out, the browser dials out, the relay pairs them. There is no inbound LAN
server and no BLE control transport on the Air. See `../CLAUDE.md` and
`../web/runtime/` for the relay and wire protocol.

## USB serial (CH340K UART0) — debug + provisioning

The board has a CH340K USB-to-UART bridge on UART0 (`U0TXD`/`U0RXD`) with
DTR/RTS auto-reset circuitry (Q3/Q4). This is the single USB port used for:

1. **Flashing** — the ROM bootloader via esptool-js (DTR/RTS drives EN/GPIO0,
   no BOOT/RESET button dance).
2. **Logs** — `ESP_LOGI`/`ESP_LOGW`/`ESP_LOGE` output streams out UART0 at
   115200 8N1 (the ESP-IDF console, `CONFIG_ESP_CONSOLE_UART_DEFAULT=y`).
3. **Provisioning + debug commands** — a text line reader
   (`main/libraries/uart_transport.c`, gated by `CONFIG_EMWAVER_UART_TRANSPORT`)
   enqueues received lines as commands with `source = EMW_COMMAND_SOURCE_UART`.
   Responses go back over UART0 as `OK <text>` / `ERR <msg>` text.

All three share the same wire — text in, text out, newline-delimited. No binary
framing, no SysEx. The native-USB (TinyUSB) path is not used on the Air.

### Text commands (subset)

```
version                         # firmware version
id                              # device pairing id (air-<mac3><mac4><mac5>)
wifi status                     # wifi=… link=… relay=… ssid=… ip=… host=… (readable key=value)
wifi provision --ssid=... --password=... [--relay=ws://host:3922]
wifi clear                      # erase stored Wi-Fi config
relay set --uri=ws://...        # set relay URI (NVS; takes effect on reboot)
gpio high --pin=4               # drive a pin high
gpio low --pin=4                # drive a pin low
gpio read --pin=4               # read a pin
reset                           # reboot the device
stop                            # stop any running sampler/transmitter
```

`wifi provision --relay=...` is the one-shot provisioning command: it burns
Wi-Fi credentials into NVS and (when `--relay` is given) the relay base URI,
then `reset` reboots to join Wi-Fi and dial the relay.

## Wi-Fi relay transport (runtime)

`main/libraries/air_transport.c` (gated by `CONFIG_EMWAVER_AIR_TRANSPORT`)
dials the relay on `GOT_IP` and reuses the command registry. The WebSocket is
8-bit clean and self-length-delimiting, so it carries **typed frames**
(`[type][payload]`) with no MIDI-SysEx envelope:

```
[0x01] control-binary : 18-byte opcode lane ([op, sub, args...]) — legacy
                        path, kept during the text migration (dual-path)
[0x02] stream         : raw sample bytes (device -> app)
[0x03] control-text   : a UTF-8 CLI command (app -> device) / response
                        (device -> app) — the migration target
```

The first byte is authoritative: binary opcodes overlap printable ASCII
(`0x20` ADC, `0x30` UART, `0x50` SPI...), so the device cannot content-sniff
text vs binary. Inbound control frames are enqueued as `command_t` with
`is_text` set from the frame type, so `init.c` routes text straight to the CLI
and never tries it as a binary opcode. See `web/runtime/src/protocol.ts` for the
matching encoder.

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
- `CONFIG_EMWAVER_UART_TRANSPORT=y` (UART0 text transport on the CH340K port).
- 8 MB flash with the two-slot OTA table `partitions_ota_8mb.csv` and
  `CONFIG_BOOTLOADER_APP_ROLLBACK_ENABLE`.
- BLE disabled (no BLE control path on the Air).

## Bench bring-up (blink)

1. Start the relay on your dev host: `node web/runtime/src/relay.ts`
   (defaults to `ws://127.0.0.1:3922`).
2. Flash + provision the Air over USB (see `web/app/air/setup`): flash the
   firmware, then `wifi provision --ssid=... --password=... --relay=ws://<LAN-IP>:3922`
   and `reset`.
3. On `GOT_IP` the device dials the relay as `air-<mac>`.
4. Point the web app's `AppClient` at the same relay and device id and run
   `blink.emw`. The engine + mock-device bench in `web/runtime/` validates the
   path end to end with no hardware.

## Browser setup (flash + provision over USB)

`web/app/air/setup` flashes and provisions an Air over Web Serial (Chromium):

1. Build the Air firmware (above), then refresh the browser-served artifacts:
   `cd web && node scripts/gen-air-firmware.mjs` (copies `build-air/*.bin` into
   `web/public/firmware/air/` + a manifest).
2. `cd web && npm run dev`, open `http://localhost:3300/air/setup` in Chrome.
3. **Flash**: plug in the Air (auto-reset handles download mode), click Flash,
   pick the CH340K serial port. esptool-js writes the image and resets.
4. **Provision**: enter Wi-Fi SSID/password and the relay URL — use the dev
   machine's **LAN IP** (e.g. `ws://192.168.1.42:3922`), not `127.0.0.1`, so
   the device can reach the relay. The page sends `id` (reads pairing id),
   `wifi provision --ssid --password --relay`, and `reset` as text commands
   over the same serial port, with live log output in a terminal pane.
5. Open `/air` with the device id to run `blink.emw` over the relay.

## Status / TODO

- Relay URI has an NVS override (`air_transport_set_relay_uri`, namespace
  `emwair`) set by `wifi provision --relay` or `relay set`, falling back to
  `CONFIG_EMWAVER_AIR_RELAY_URI`. A SoftAP captive portal is still future work.
- `wss://` (TLS) for production; bench uses `ws://`.
- Stream lane (sampler/retransmit) is not yet wired on the relay transport —
  control (GPIO/blink) first, per the CLAUDE.md sequencing.
- OTA rollback self-test hook (`esp_ota_mark_app_valid_cancel_rollback` after the
  device reaches the relay) still to be added.
