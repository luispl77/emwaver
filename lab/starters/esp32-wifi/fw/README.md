# ESP32 DevKit Wi-Fi scanner firmware

**Not yet run on hardware.** Built and tested against a fake board only (`../test/`).

Classic ESP32 DevKit (ESP32-WROOM-32, 4 MB flash), FQBN `esp32:esp32:esp32`. `wifi_scan/wifi_scan.ino` lists the
2.4 GHz networks around the board on request: station mode, never connected (`WiFi.begin()` is never called,
`WiFi.persistent(false)` so nothing is written to NVS), and the scan is **passive**
(`WiFi.scanNetworks(async=true, show_hidden=true, passive=true, 200 ms per channel)`): the radio only listens for
beacons and sends no probe requests. A scan takes ~2.6 s (13 channels x 200 ms) and runs asynchronously, so serial
stays responsive. The LED on GPIO 2 blinks at 5 Hz while scanning and is off otherwise (a generic `esp32:esp32:esp32`
has no `LED_BUILTIN`, so the pin is set in the sketch).

Core: **esp32:esp32 3.3.12**. No libraries.

## Serial protocol (115200 baud, lines end in `\n`)

| send | reply |
|---|---|
| (boot) | `hello wifi-scanner 1.0 esp32` |
| `scan` | `scan start`, then one `net <rssi> <channel> <enc> <bssid> <ssid…>` per network, then `scan done <count>` |
| `scan` while scanning | `scan busy` (the running scan's lines still follow) |
| | `scan failed` if the radio refuses to start or the scan passes 15 s; state is idle again |
| `?` | `state idle` or `state scanning` |
| anything else | `err unknown <command>` |

`<ssid>` is last and may contain spaces; a hidden network has an empty SSID and then nothing (no space) follows the
BSSID. Control characters in an SSID (bytes < 0x20 and 0x7f) are printed as `?` so a line cannot break; nothing else
is escaped (UTF-8 passes through). `<bssid>` is `AA:BB:CC:DD:EE:FF`. `<enc>` maps `wifi_auth_mode_t`:
`open wep wpa wpa2 wpa-wpa2 wpa2-ent wpa3 wpa2-wpa3 wapi owe wpa3-ent192 wpa3-ent wpa2-wpa3-ent wpa-ent dpp unknown`
(`WPA3_EXT_PSK` and its mixed mode print `wpa3`). The ESP8266 build prints the same strings (a subset).

## Build

    fw/build.sh            # = arduino-cli compile -b esp32:esp32:esp32 --build-path ../workspace/build/... wifi_scan/

Built 2026-11-09 with core 3.3.12: `Sketch uses 882072 bytes (67%) of program storage space. Maximum is 1310720
bytes.` Globals 45728 bytes (13%). No warnings from the sketch with `--warnings all`. The Wi-Fi stack is what makes
the image ~880 KB (the blink template is 272 KB); flashing takes ~15–25 s at 921600.

`build.sh` copies only what the page flashes into `../web/fw/`, plus `manifest.json` (offset, size, MD5 of each part):

| file | offset | what it is |
|---|---|---|
| `bootloader.bin` | `0x1000` | second-stage bootloader |
| `partitions.bin` | `0x8000` | partition table (default scheme: app0 at 0x10000) |
| `boot_app0.bin`  | `0xe000` | otadata, selects app0 |
| `app.bin`        | `0x10000` | the sketch (`wifi_scan.ino.bin`) |

The offsets come from the core's own `flash_args`. Core 3.3.x also exports ~22 MB into `wifi_scan/build/` on every
compile; `build.sh` deletes it. Never `--output-dir` straight into `web/fw`.

## Flashing (the page)

`web/esp.js` drives esptool-js 0.7.0 (`web/vendor/esptool.js`, Apache-2.0, `LICENSE` beside it), unchanged from the
esp32-devkit template: resets into the ROM over DTR/RTS, writes the four parts compressed, checks each by MD5, then
pulses EN through RTS. If connecting fails: hold BOOT, tap EN, release BOOT, press Flash again.
