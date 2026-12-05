# Wi-Fi scanner — ESP32 DevKit

Lists the Wi-Fi networks around the board, like a phone's Wi-Fi list with the details: name (`(hidden)` for a hidden
network), signal as bars and dBm, channel, band, security, BSSID on tap; sorted by signal; a Scan button, an
"Auto every 10 s" toggle and a channel-congestion bar chart (channels 1–13). **Passive only**: the board never joins
a network and never transmits on Wi-Fi (passive scan, no probe requests). The ESP32 hears 2.4 GHz only.

Board: classic ESP32 DevKit (ESP32-WROOM-32, 4 MB), FQBN `esp32:esp32:esp32`, over its USB-UART bridge (CP210x,
CH340/CH9102, FTDI). No wiring. The LED on GPIO 2 blinks while a scan runs. Not yet run on real hardware.

## Serial protocol (115200 baud, one command per line, one reply per line)

- at boot → `hello wifi-scanner <version> esp32`
- `scan` → `scan start`, `net <rssi> <channel> <enc> <bssid> <ssid…>` per network (ssid last, may contain spaces,
  empty for hidden with no space before it), `scan done <count>`; or `scan busy` (already scanning), `scan failed`
- `?` → `state idle` | `state scanning`
- anything else → `err unknown <command>`
- `<enc>`: `open wep wpa wpa2 wpa-wpa2 wpa2-ent wpa3 wpa2-wpa3 wapi owe wpa3-ent192 wpa3-ent wpa2-wpa3-ent wpa-ent dpp unknown`

The page sends `?` whenever it opens the port (Connect, after a flash, after a reload) and treats the board as ready
on `state …` or `hello wifi-scanner …`; no answer within ~4.5 s means "flash the firmware".

## Build

`fw/build.sh` (arduino-cli, core esp32:esp32 3.3.12) compiles `fw/wifi_scan/` and copies the four flash parts and
`manifest.json` into `web/fw/`. The page flashes what the manifest lists.

## Files

- `fw/wifi_scan/wifi_scan.ino` — the firmware (async passive scan, encryption mapping, LED, line protocol)
- `fw/build.sh`, `fw/README.md` — build, sizes, flash layout
- `web/index.html`, `web/style.css` — the page: scanner panel, Board (connect / flash / auto-flash), Serial console
- `web/scanner.js` — the scanner panel: parses the protocol, sends `scan` / `?`, list, chart, auto timer; keeps the
  last scan in localStorage (`log.js` `save`/`saved`). Same file as in esp8266-wifi.
- `web/app.js` — port, flashing, console (from the esp32-devkit template), feeds `scanner.js`
- `web/esp.js`, `web/vendor/esptool.js`, `web/md5.js`, `web/serial.js`, `web/auto.js`, `web/log.js` — template code, unchanged
- `web/fw/` — build output; `web/icon.svg` — the app icon
- `test/page.test.mjs` — headless Chromium test with a fake board (`test/fake-wifi.mjs` over `lab/tests/flashers/fake-esp32.mjs`):
  `node lab/starters/esp32-wifi/test/page.test.mjs` from the repo root, ~45 s
