# ESP8266 NodeMCU / Wemos D1 mini Wi-Fi scanner firmware

**Not yet run on hardware.** Built and tested against a fake board only (`../test/`).

ESP8266 boards with an ESP-12E/F module (4 MB flash): NodeMCU v2 (CP2102) / v3 (CH340) and the Wemos / LOLIN D1 mini
(CH340). FQBN `esp8266:esp8266:nodemcuv2` by default; `FQBN=esp8266:esp8266:d1_mini fw/build.sh` for a D1 mini (same
flash layout: either image runs on either board).

`wifi_scan/wifi_scan.ino` lists the 2.4 GHz networks around the board on request: station mode, never connected
(`WiFi.begin()` is never called; `WiFi.persistent(false)`, `setAutoReconnect(false)`, then `WiFi.mode(WIFI_STA)` and
`WiFi.disconnect()` at boot — Wi-Fi settings an earlier sketch saved in flash are left as they are, not used). The
scan is **passive**: the core's `WiFi.scanNetworks()` has no passive option, so the sketch calls the SDK's
`wifi_station_scan()` with `scan_type = WIFI_SCAN_TYPE_PASSIVE`, 200 ms per channel, `show_hidden = 1`, and copies up
to 64 results in the SDK callback; `loop()` prints them. The radio only listens for beacons and sends no probe
requests. A scan takes ~2.6 s and is asynchronous, so serial stays responsive. `LED_BUILTIN` (GPIO 2, the module's
blue LED, active low) blinks at 5 Hz while scanning and is off otherwise.

Core: **esp8266:esp8266 3.1.2**. No libraries.

## Serial protocol (115200 baud, lines end in `\n`)

| send | reply |
|---|---|
| (boot) | `hello wifi-scanner 1.0 esp8266` (after the ROM's 74880-baud boot lines, garbage at 115200) |
| `scan` | `scan start`, then one `net <rssi> <channel> <enc> <bssid> <ssid…>` per network, then `scan done <count>` |
| `scan` while scanning | `scan busy` (the running scan's lines still follow) |
| | `scan failed` if the SDK refuses to start or reports failure, or the scan passes 15 s; state is idle again |
| `?` | `state idle` or `state scanning` |
| anything else | `err unknown <command>` |

`<ssid>` is last and may contain spaces; a hidden network has an empty SSID and then nothing (no space) follows the
BSSID. Control characters in an SSID are printed as `?`; nothing else is escaped. `<enc>` maps the SDK's `AUTH_MODE`:
`open wep wpa wpa2 wpa-wpa2`, anything else `unknown` — the same strings as the ESP32 build. The ESP8266 SDK knows no
WPA3 or Enterprise: such networks show as `wpa2` (transition mode) or `unknown` (unverified on real networks).
At most 64 networks are reported per scan.

## Build

    fw/build.sh            # = arduino-cli compile -b esp8266:esp8266:nodemcuv2 --build-path ../workspace/build/... wifi_scan/

Built 2026-11-09 with core 3.1.2: code in flash 240112 / 1048576 bytes (22%), IRAM 60267 / 65536 (91%, the core's
own), RAM 31128 / 80192 (38%). `app.bin` is 274384 bytes. No warnings from the sketch with `--warnings all` (only
two `SyntaxWarning`s from the core's own `elf2bin.py` under the server's Python).

`build.sh` copies `app.bin` (eboot + sketch, one image for 0x0, as the core's upload recipe writes it) into
`../web/fw/` with `manifest.json` (offset, size, MD5, image header dio / 40m / 4MB). See the esp8266-nodemcu template
for the details of the image format and why the page writes it with flash mode / frequency / size `keep`.

## Flashing (the page)

`web/esp.js` drives esptool-js 0.7.0 (`web/vendor/esptool.js`, Apache-2.0), unchanged from the esp8266-nodemcu
template: resets into the ROM, refuses any chip other than an ESP8266, writes the image compressed, checks it by
MD5, pulses RST through RTS. If connecting fails: NodeMCU — hold FLASH, tap RST, release FLASH; D1 mini — connect D3
(GPIO 0) to GND, tap RST, remove the wire; then press Flash again.
