# EMWaver (web app)

The EMWaver board itself — STM32F042G6 + CC1101 (433 MHz) + IR, one firmware for every board
(`stm/emwaver-firmware/`) — driven from a web page over **Web MIDI with SysEx**. It runs in Chrome (desktop and
Android) and inside the EMWaver iPhone app, whose WKWebView polyfills `navigator.requestMIDIAccess` over Core MIDI
(`window.emwNative` is set there; no permission prompt). Started 2026-11-08 from the ESP8266 Sub-GHz scanner
(look and layout only; its Web Serial transport is gone).

## Files

- `web/emw.js` — the protocol: SysEx codec, port discovery + hot-plug, serial command queue, typed calls. The port of
  `ios/EMWaver/Managers/{UsbMidiSysex,EmwDevice}.swift` and Android `USBService.java`. Read its header first.
- `web/timings.js` — packed samples <-> signed-µs pulses; a port of `Timings.java` (the reference), held to
  `docs/timings-vectors.json` by the tests.
- `web/app.js`, `index.html`, `style.css` — tabs Sub-GHz (radio config, listen with RSSI + packet log, send),
  Sampler (OOK capture / replay / .sub export), IR (raw timings), Board (version, firmware update, log).
- `web/dfu.js` — STM32 ROM DFU over WebUSB (from `lab/templates/blackpill-rfid`, adapted for the F042: 1 KB pages,
  wTransferSize from the descriptor, image sanity check). `web/fw/emwaver.bin` + `manifest.json` is what it writes.
- `web/log.js` — Lab convention (stream to the Lab, `restore()` the log after a reload, `save()/saved()` state).
- `test/fake-device.mjs` — the firmware's replies behind a Web MIDI shim (node and browser).
- `test/emw.test.mjs` — `node --test lab/apps/emwaver/test/emw.test.mjs`.
- `test/ui.mjs` — Playwright screenshots with the fake wired in (`node lab/apps/emwaver/test/ui.mjs <port>`, after
  `python3 -m http.server <port>` in `lab/apps/emwaver/`).

## Rules that are easy to break

- One frame = one `output.send()` of exactly 48 bytes. The firmware drops any USB transfer that is not 64 bytes.
- One command in flight: the firmware holds a single pending lane and drops a second.
- While sampling, every stream lane is data, all-zero lanes included.
- Presets (`PRESET`) reset the radio to 433.92 MHz / 100 kbps / ASK: apply the person's settings after one, never before.
- IR is sent on PA0 on the `emwaver` board, PA2 on `infrared-waver`, and never on `ism-waver` (PA2 is GDO0 there).
- No network calls beyond the Lab's own `/api/stream`; nothing leaves the browser.

## Lab

`app.json` `"device": {"midi": [{"name": "EMWaver"}]}`: the Lab shell's Connect board calls `requestMIDIAccess`
in the top page and posts `{type:'emw-granted', kind:'midi'}`; the page posts `emw-need-device` when it has no MIDI
or no board. Flashing is the Board tab's Update firmware (Chrome with WebUSB only; hidden in the iPhone app).
