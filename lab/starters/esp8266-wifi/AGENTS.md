# Wi-Fi scanner — ESP8266 NodeMCU / Wemos D1 mini

Lists the Wi-Fi networks around the board, like a phone's Wi-Fi list with the details: name (`(hidden)` for a hidden
network), signal as bars and dBm, channel, band, security, BSSID on tap; sorted by signal; a Scan button, an
"Auto every 10 s" toggle and a channel-congestion bar chart (channels 1–13). **Passive only**: the board never joins
a network and never transmits on Wi-Fi (passive scan via the SDK, no probe requests). The ESP8266 hears 2.4 GHz only
and its SDK knows no WPA3 or Enterprise security.

Board: ESP8266 NodeMCU v2/v3 or Wemos D1 mini (ESP-12E/F, 4 MB), FQBN `esp8266:esp8266:nodemcuv2` (`FQBN=…:d1_mini`
works the same), over CH340 or CP2102. No wiring. `LED_BUILTIN` (GPIO 2, active low) blinks while a scan runs.
Not yet run on real hardware.

## Serial protocol (115200 baud, one command per line, one reply per line)

- at boot → `hello wifi-scanner <version> esp8266` (preceded by the ROM's 74880-baud boot lines: garbage at 115200)
- `scan` → `scan start`, `net <rssi> <channel> <enc> <bssid> <ssid…>` per network (ssid last, may contain spaces,
  empty for hidden with no space before it; at most 64), `scan done <count>`; or `scan busy`, `scan failed`
- `?` → `state idle` | `state scanning`
- anything else → `err unknown <command>`
- `<enc>`: `open wep wpa wpa2 wpa-wpa2 unknown` (the same strings as the ESP32 build, a subset)

The page sends `?` whenever it opens the port (Connect, after a flash, after a reload) and treats the board as ready
on `state …` or `hello wifi-scanner …`; no answer within ~4.5 s means "flash the firmware". The console's baud
selector (74880) is only for reading the ROM's boot messages; the scanner needs 115200.

## Build

`fw/build.sh` (arduino-cli, core esp8266:esp8266 3.1.2) compiles `fw/wifi_scan/` and copies the one image
(`app.bin` at 0x0) and `manifest.json` into `web/fw/`. The page flashes what the manifest lists.

## Files

- `fw/wifi_scan/wifi_scan.ino` — the firmware (SDK passive scan + callback, encryption mapping, LED, line protocol)
- `fw/build.sh`, `fw/README.md` — build, sizes, image format
- `web/index.html`, `web/style.css` — the page: scanner panel, Board (connect / flash / auto-flash), Serial console
- `web/scanner.js` — the scanner panel: parses the protocol, sends `scan` / `?`, list, chart, auto timer; keeps the
  last scan in localStorage. Same file as in esp32-wifi.
- `web/app.js` — port, flashing, console (from the esp8266-nodemcu template), feeds `scanner.js`
- `web/esp.js`, `web/vendor/esptool.js`, `web/md5.js`, `web/serial.js`, `web/auto.js`, `web/log.js` — template code, unchanged
- `web/fw/` — build output; `web/icon.svg` — the app icon
- `test/page.test.mjs` — headless Chromium test with a fake board (`test/fake-wifi.mjs` over `lab/tests/flashers/fake-esp8266.mjs`):
  `node lab/starters/esp8266-wifi/test/page.test.mjs` from the repo root, ~45 s
