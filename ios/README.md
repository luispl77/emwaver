# EMWaver for iOS (1.2)

**1.2 (Luís #hertz 68547, 5 Dec 2026):** the app opens the **EMWaver web app** (https://emwaver.ai/lib/emwaver/:
Remotes, Sampler, Sub-GHz, Packet) over the Core MIDI bridge. Only `/lib/`, `/learn`, `/app/` (and the API/firmware
paths they load) stay in the app; the rest of emwaver.ai (home, pricing, blog) opens in the Safari sheet, so no
purchase flow lives inside the app. Light and dark follow the system (no forced dark). Firmware update is hidden in
the app (no WebUSB on iOS); it runs from Chrome on a computer.

Since 1.1 the iOS app is a thin native shell around **EMWaver Lab**
(https://emwaver.ai), plus a native **Web MIDI bridge**: iPhone Safari has no
Web MIDI, so Lab pages reach a USB-MIDI board (the EMWaver device, or any
class-compliant board) through Core MIDI in the app. The native screens of 1.0
(Remotes, Sampler, Sub-GHz, Packet, RFID) and the bundled IR catalogue were removed;
git history keeps them.

Bundle `com.emwaver.EMWaver`, team `9VA9KTUXXN`, App Store Connect app 6747035939,
iPhone only, iOS 17+.

## Layout

| File | What it does |
|---|---|
| `EMWaver/EMWaverApp.swift`, `ContentView.swift` | SwiftUI app; root is a full-screen `WKWebView` under the status bar (the page uses `env(safe-area-inset-*)`). |
| `EMWaver/Shell/ShellConfig.swift` | Start URL, app domain, sign-in URLs, background colour. |
| `EMWaver/Shell/WebShellCoordinator.swift` | Navigation policy, native sign-in, external links → Safari sheet, downloads → share sheet, JS dialogs, camera/mic. |
| `EMWaver/Bridge/MidiPolyfill.swift` | The JS injected at document start in every frame. |
| `EMWaver/Bridge/MidiBridge.swift` | Core MIDI client, ports, hot-plug, send/receive; the message protocol is documented at the top. |
| `EMWaver/Bridge/MidiStreamParser.swift` | Splits Core MIDI packets into whole messages (SysEx reassembled across packets). |
| `scripts/test-midi-polyfill.cjs` | Runs the JS polyfill under node with a fake bridge (no Mac needed). |

The Xcode project uses file-system-synchronized groups: a file added to or
deleted from `EMWaver/` is in or out of the target, no `project.pbxproj` edit.

## Behaviour

- Pages on `emwaver.ai` and its subdomains stay in the app. Other sites open in
  an in-app Safari sheet. `mailto:` and similar links go to the system.
- **Sign-in.** Google refuses OAuth inside a web view. When the page goes to `/signin`
  (or `accounts.google.com`, or a Firebase `/__/auth/` handler), the app opens
  `https://emwaver.ai/signin?native=ios[&next=…]` in `ASWebAuthenticationSession`.
  The server finishes with `emwaver://signed-in?code=<one-time code>` (or
  `?error=<message>`). The app then loads `https://emwaver.ai/api/auth/redeem?code=…`
  in the web view, which sets `emw_id` and redirects. The cookie is kept in the
  default persistent data store.
- The user agent ends in `EMWaverApp/<version>`.

## JS API (in every frame)

```js
window.emwNative            // {platform:'ios', version:'1.1', midi:true, signIn(next?), openExternal(url)}
                            // (also window.EMWaverNative)
const access = await navigator.requestMIDIAccess({ sysex: true }); // same object on every call, per frame
access.inputs / access.outputs                 // Map<id, port>; id "in-<uid>" / "out-<uid>" (Core MIDI unique id, stable)
port.name, port.manufacturer, port.state ('connected'|'disconnected'), port.connection
input.onmidimessage = e => e.data              // Uint8Array, one whole message; e.timeStamp
input.addEventListener('midimessage', fn)
output.send([0xF0, …, 0xF7])                   // Array or Uint8Array; optional timestamp (ms, performance.now() clock)
access.onstatechange = e => e.port             // or addEventListener('statechange', …); fires on plug/unplug
```

The polyfill is only installed when `navigator.requestMIDIAccess` is missing.
Only https pages on emwaver.ai can use the bridge. SysEx is delivered only when
it was requested.

## Shipping to TestFlight

`.github/workflows/ios-testflight.yml` runs on every push to `main` that touches
`ios/**`, and from the Actions tab (workflow_dispatch). It runs on macOS 15
with the newest stable Xcode, signs manually with the Apple Distribution
certificate and the "EMWaver App Store" profile, archives with build number
`run_number + 10`, exports, and uploads with `altool` and the App Store Connect
API key. The build shows up in TestFlight after Apple's processing. A failed run
keeps its xcodebuild logs as an artifact. "Re-run" reuses the run number, so
start a new run instead.

Secrets: `IOS_DIST_P12_BASE64`, `IOS_DIST_P12_PASSWORD`,
`IOS_PROVISION_PROFILE_BASE64`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_BASE64`.
