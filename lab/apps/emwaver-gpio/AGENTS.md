# EMWaver GPIO app (web)

The EMWaver board's 2x4 expansion header (CN1) in the browser: probe, drive and PWM the three free pins, and record
them with the Sampler scope. One of the Library's EMWaver apps (#68535): the main EMWaver app (lab/apps/emwaver) does the
built-in IR and Sub-GHz; this one the header GPIO. Board: STM32F042, firmware 1.0.3 or newer (1.0.4 bundled with the EMWaver app), Web MIDI port "EMWaver".

Self-contained (the Library copies one app folder): emw.js, log.js, timings.js, style.css, tabs/sampler-scope.js and
tabs/sampler-store.js are copies from lab/apps/emwaver/web. Keep them in step with the originals; emw.js adds only
sampleTake() (the live probe). Plain ES modules, no build step, no framework, no CDN.

## CN1 (pins 1-8)
GND, 3.3V, PB6, PA14, SCK (PA5), MOSI (PA7), MISO (PA6), PB7. Usable: PB6 (22), PA14 (14), PB7 (23); SCK/MOSI/MISO are the
radio's SPI bus (CC1101 CS on PA4), drawn but inert. Firmware facts in web/pins.js, from fw main.c:
- PWM routes (pwm_route_from_pin, main.c:591-592): PB6 TIM16 CH1N, PB7 TIM17 CH1N. PA14 none: probe and capture only.
- High/Low = PWM WRITE duty 4095/0 (no digital write op). PWM STOP drives the pin low.
- TRANSMIT: 1.0.3 takes PA0-PA3 only; 1.0.4 replays flat on PB6/PA14/PB7 (carrier on PB6/PB7 only). Retransmit is on
  only when the board reports >= 1.0.4 (pins.js canReplay, TX_PINS).

## Files
- web/index.html, app.js   shell (the EMWaver app's): connection, board picker (2+ boards), firmware line, router, lock, modal.
- web/pins.js              the header, the PWM routes, pwmWrite/pwmStop (the only place PWM bytes are built).
- web/tabs/gpio.js         Pins: the header drawing, per pin Probe / Output / PWM.
- web/tabs/capture.js      Capture: the EMWaver app's Sampler on the header pins (IndexedDB emw.<app>.sampler, .raw in/out).
- web/tabs/settings.js     theme, recording limit, erase app data.
Tab contract and ctx: as lab/apps/emwaver/AGENTS.md (tab ids gpio · capture · settings, lock owner = tab id).

## Rules
- Never send a command the firmware refuses: PWM only on pins in PWM_ROUTE, TRANSMIT only on TX_PINS.
- Same look as the EMWaver app: style.css tokens only, literal colours only in its two theme blocks; hints in tooltips.
- Shots with a fake board: .vidwork/gpio/design_shots.mjs + fakeboard.js.
