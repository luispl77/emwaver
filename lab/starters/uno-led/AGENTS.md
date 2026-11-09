# LED blinker (uno-led)

Drives the on-board LED of an Arduino Uno or Nano (ATmega328P; `LED_BUILTIN` = pin 13 = PB5, the LED marked **L**)
from the page: on/off, a speed (0.5–20 blinks per second) and a pattern (Steady, Blink, Heartbeat, SOS in Morse).
The page shows the LED's state live as the firmware reports it. No wiring, nothing but the board on USB.

Board: Arduino Uno / Nano, FQBN `arduino:avr:uno` (old-bootloader Nano: `arduino:avr:nano:cpu=atmega328old`; the
page's flasher tries both bootloader rates either way). Core arduino:avr 1.8.8, no libraries (EEPROM.h is the core's).

## Serial protocol (115200 baud, one line per command / reply, `\n`-terminated, `\r` ignored)

Commands (page → board):

| command | does |
|---|---|
| `on` / `off` | the LED pattern runs / the LED is off |
| `rate <ms>` | the period of one blink in ms, clamped to 50..2000 (20..0.5 blinks per second) |
| `pattern steady\|blink\|heart\|sos` | steady on; on/off half a period each; two beats + rest per period (unit = period/8); SOS Morse with dot = half a period |
| `?` | prints `state …` then the current `led …` line |

Lines the board prints:

| line | when |
|---|---|
| `hello uno-led <version>` | at boot (the page opening the port resets an Uno: DTR) |
| `state <on 0\|1> <pattern> <ms>` | at boot, after every command, and for `?` |
| `led 1` / `led 0` | every LED change, while one step of the pattern lasts ≥ 100 ms |
| `led blink` | once, when steps are shorter than 100 ms (blink period < 200 ms, heartbeat < 800 ms): too fast to report each change |
| `err <text>` | a command it did not understand |

Every state change restarts the pattern from its first (on) step and reports the LED. Settings (`on`, pattern, ms)
are saved in EEPROM bytes 0–5 (`'E' 'L' on pattern ms_lo ms_hi`) 2 s after the last change, with `EEPROM.update`
(writes only bytes that changed), and loaded at boot. Defaults on first boot: on, blink, 500 ms.

## Build

    fw/build.sh            # arduino-cli compile -b arduino:avr:uno fw/led/ -> web/fw/led.ino.hex (the page flashes it)

## Files

- `fw/led/led.ino` — the firmware (patterns as step tables, line parser, EEPROM settings).
- `fw/build.sh`, `fw/README.md` — build, sizes, how flashing works.
- `web/index.html`, `web/style.css`, `web/app.js` — the page, styled as the Blink app in the EMWaver Home film
  (`scripts/media/blender/screen.html` #blink: the Lab's tokens, one 540 px column, no cards): title and status line,
  the LED orb (its `.on` layer follows `led 1/0`, animates for `led blink`), Speed in Hz (1000/period) on a styled
  range input (logarithmic, at most one `rate` per 150 ms while dragging), quiet pattern pills and on/off switch, the
  Serial well (last 4 lines), then Board (connect, flash, auto-flash) and the raw Serial console (collapsed). One open
  port serves the panel and the console.
- `web/fonts/` — Space Grotesk and IBM Plex Mono (the Lab's, licences in `LICENSES.md`).
- `web/stk500.js` (STK500v1 flasher), `web/serial.js` (SerialConsole), `web/auto.js` (auto-flash), `web/log.js`
  (console log stream / restore): from the arduino-uno template, unchanged.
- `web/fw/led.ino.hex` — the built firmware. `web/icon.svg` — the app icon.
- `test/page.test.mjs` — headless check of the page against a fake board (`node lab/starters/uno-led/test/page.test.mjs`).
