# Chip thermometer (pico-temp)

Reads the RP2040's internal temperature sensor (ADC input 4, arduino-pico `analogReadTemp()`, an average of 32
readings) and shows it on the page: the value big in °C or °F, a live line chart of the last 5 minutes (a plain
`<canvas>`, no library), the 5-minute low and high, and a sample-rate choice (every 1 s / 5 s). The on-board LED
flashes 40 ms on each reading so you can see the board is alive. No wiring.

**It is the chip's own temperature**, measured inside the RP2040: usually a few degrees above the room, it rises a
little with load, and it is not the air temperature. The sensor is also rough (about ±2 °C absolute, ~0.5 °C noise
even averaged). Say so whenever the person treats it as a room thermometer; for the air, add a sensor.

Board: Raspberry Pi Pico (RP2040), FQBN `rp2040:rp2040:rpipico`, core rp2040:rp2040 6.3.1 (arduino-pico), no
libraries. Pico W: the same .uf2 reads the temperature, but the LED is on the Wi-Fi chip, so it stays dark; build
with `fw/build.sh temp rp2040:rp2040:rpipicow` for a Pico W (that build also runs on a plain Pico: the core detects
the board and moves LED_BUILTIN to GP25; it is ~315 KB instead of ~56 KB).

## Serial protocol (USB CDC; the baud rate is ignored; one line per command / reply, `\n`-terminated)

Commands (page → board):

| command | does |
|---|---|
| `every <ms>` | ms between readings, clamped to 500..60000 (default 1000; not saved: a reset goes back to 1000) |
| `?` | prints `state …` and takes a reading now |

Lines the board prints:

| line | when |
|---|---|
| `hello pico-temp <version>` | when a host opens the port (DTR goes up; checked every 100 ms) |
| `state <ms>` | after hello, after `every`, and for `?` |
| `temp <celsius>` | every `<ms>`, one decimal (`temp 27.4`); also right after hello, `every` and `?` |
| `err <text>` | a command it did not understand |

The Pico does not reset when the port opens (unlike an Uno), so the page sends `?` right after opening.

## Build and flash

    fw/build.sh            # arduino-cli compile -b rp2040:rp2040:rpipico fw/temp/ -> web/fw/temp.uf2

The page flashes by writing `web/fw/temp.uf2` onto the `RPI-RP2` drive (File System Access API) after a 1200-baud
reboot into BOOTSEL; first time, hold BOOTSEL while plugging in. See `fw/README.md`.

## Files

- `fw/temp/temp.ino` — the firmware.
- `fw/build.sh`, `fw/README.md` — build (checks the UF2), sizes, how flashing works.
- `web/index.html`, `web/style.css`, `web/app.js` — the page: thermometer panel on top (parses the lines above,
  draws the chart, keeps the last 5 minutes and the °C/°F choice in localStorage via `log.js` `save`/`saved`), Board
  (connect, BOOTSEL, flash, auto-flash), Serial console (collapsed). One open port serves the panel and the console.
- `web/pico.js` (BOOTSEL + drive writing), `web/uf2.js` (UF2 checks), `web/serial.js` (SerialConsole),
  `web/auto.js` (auto-flash), `web/log.js` (log stream / restore / save): from the rp2040-pico template, unchanged.
- `web/fw/temp.uf2` — the built firmware. `web/icon.svg` — the app icon.
- `test/page.test.mjs` — headless check of the page against a fake Pico (`node lab/starters/pico-temp/test/page.test.mjs`).
