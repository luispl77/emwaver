# EMWaver Desktop

Optional standalone desktop app (Electron) wrapping `https://emwaver.ai` for users who prefer not to open Chrome.

Why Electron instead of Tauri? System WebKit on macOS and Linux does not implement Web Serial, WebUSB, or `showDirectoryPicker` (used across EMWaver's Arduino, ESP32, ESP8266, STM32, and RP2040/Pico flashers). Electron bundles Chromium so every flasher and built-in app works with zero changes.

## What it adds

- **Native USB & serial board picker** with friendly chip names (RP2040/RP2350, STM32 DFU/CDC, ESP32, Arduino, CH340/CP2102/FTDI).
- **Remembered board grants** stored locally in `device-grants.json` (clear anytime from **Boards → Forget Remembered USB/Serial Boards**).
- **Browser sign-in handoff**: clicking Sign In opens `emwaver.ai/signin?native=desktop` in your default browser and returns the session straight to the app via `emwaver-desktop://signed-in?code=...` (dedicated scheme so it never collides with the iOS app's `emwaver://`).
- **Single-instance window** with remembered bounds, isolated profile folder (`EMWaver Desktop`), and dark anodized-charcoal startup (`#141311`).

## Run locally

```sh
cd desktop
npm install
npm start
```

Override the target URL during development with `EMWAVER_URL=http://localhost:8080 npm start`.

## Build installers

```sh
npm run dist:mac     # macOS .dmg + .zip (arm64, x64)
npm run dist:win     # Windows NSIS installer (x64)
npm run dist:linux   # Linux .AppImage + .deb (x64)
```

Unsigned builds run via GitHub Actions (`.github/workflows/desktop.yml`) on manual dispatch or `desktop-v*` tags. To sign and notarize releases, add repository secrets:

- **macOS signing:** `MAC_CSC_LINK` (base64 Developer ID Application `.p12`), `MAC_CSC_KEY_PASSWORD`
- **macOS notarization:** `APPLE_API_KEY_P8_BASE64` (App Store Connect `.p8` key, base64), `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` (or `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`)
- **Windows signing:** `WIN_CSC_LINK` (base64 OV/EV `.pfx`), `WIN_CSC_KEY_PASSWORD`

## Linux USB / serial permissions

If serial or DFU devices do not appear on Linux, add your user to `dialout` (or `uucp` on Arch) and log back in, or install udev rules for your board's VID:PID (e.g., `0483:df11` for STM32 DFU, `2e8a:*` for RP2040/RP2350).

## License

MIT
