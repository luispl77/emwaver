## EMWaver Android App
This is the EMWaver Android App project, developed using android studio. 
EMWaver, short for Electomagnetic Waver, is a company that develops USB type C devices that connect to the Android Phone. 
Using USB 2.0, communication is established, and the user can, through the app, control various kinds of hardware. 
### ISM Waver
ISM Waver, short for Industrial, Scientific and Medical waver, is one of the devices that EMWaver offers. It is powered by a CC1101 radio chip, which allow for communications in the ISM frequency band. 
### IR Waver
IR Waver, short for Infrared Waver, is another of the devices that EMWaver offers. It posesses a infrared LED, as well as a infrared receiver, allowing to transceive any infrared signal. 
### GPIO Waver
GPIO Waver, short for General Purpose Input/Output Waver, is another device that EMWaver offers, and perehaps the most important. It posesses female headers, 18 of them, that allow the user to attach Waver Modules. 
Waver Modules are pieces of hardware with 18 male headers, that connect to the GPIO Waver, and can have various hardware capabilities. 
GPIO Waver's purpose is to enable the user to develop and interact with almost any electronics low voltage hardware, by communicating to the microcontroller thought the Android app, to various interfaces such as SPI, I2C, UART, and more.

The EMWaver Android App will be able to control all of these three devices fully.

## Tests

JVM unit tests live in `app/src/test/java/`. They are plain JUnit 4 over pure
logic — no instrumentation, no emulator, no device:

```
./gradlew :app:testDebugUnitTest
```

Two suites, both covering the halves of the app that have to agree with
something outside themselves:

- `UsbMidiSysexTest` — the 48-byte SysEx mini-frame codec spoken to the
  firmware. The first three cases are behaviour ports of
  `ios/EMWaverTests/UsbMidiSysexTests.swift`; a divergence here is a divergence
  on the wire.
- `signal/TimingsConformanceTest` — runs `Timings` against the shared fixture at
  `docs/timings-vectors.json`, which the iOS suite runs against too. The Java is
  the reference for every expected value in that file. A missing fixture fails
  the suite rather than skipping it, so deleting it cannot turn the build green.


## Design — "Instrument"

The app's look is not its own. It is the token block at the top of
`web/app/globals.css` — the palette emwaver.ai has been using — transcribed into
`res/values/tokens.xml`. **When a colour changes, change it in both**, and keep
the CSS names in the comments so the two can be diffed by eye.

Five rules, all of them enforced by nothing but this file:

1. **Dark only, and structurally.** `Theme.EMWaver`'s parent is
   `Theme.MaterialComponents` — the dark one, not `DayNight` — so no
   configuration can hand a light background to a dialog or a popup. There is no
   `values-night/` and there must not be: under `DayNight` every item had to be
   written twice, which is how the app once shipped a `windowActionBar` fix that
   applied at night and crashed by day. A light theme would be an *addition*, not
   a revert.
2. **No elevation. Anywhere.** A surface is a 5% fill and a 1dp hairline
   (`emw_bg_card`), never a shadow. `CardView` exists to cast a shadow, so
   prefer a `LinearLayout` with `style="@style/Widget.EMW.Card"`. The one card
   left is the remote key, which uses `MaterialCardView`'s own stroke support at
   `cardElevation="0dp"`.
3. **Space Grotesk says what a thing is; IBM Plex Mono says what it measures.**
   Every frequency, register, hex byte, timing and edge count is mono, so
   numbers line up in a column and a dump reads down. Nothing that is a number
   is set in the display face. See `res/values/type.xml`.
4. **One solid button per screen.** `Widget.EMW.Button` — a tint plus a matching
   hairline — is the default. `Widget.EMW.Button.Solid` is the single primary
   action: Record on Sampler, Send on Packet, Run on the terminal. Warm
   (`.Warm`) means something goes on the air. If a screen has two solid buttons,
   one of them is wrong.
5. **Layouts name styles; they do not set colours or sizes.** A literal `dp`, a
   `@color`, or a `textSize` in a layout is a gap in `res/values/styles.xml`,
   not a special case. Spacing and radii come from `res/dimens.xml`.

The background is `GraticuleDrawable` — the site's gradient, corner glows and
measurement grid — installed on the *window* in `MainActivity` and
`WelcomeActivity`. The theme's `android:windowBackground` stays a flat colour
because that one is the starting window, painted before any of our code runs.

**Both apps must stay behaviourally identical** (see `../CLAUDE.md`), and this
redesign landed on Android first. Until iOS matches, the two look different —
that is a known, deliberate gap and not a licence to let them drift further.

### Fonts

Bundled as static TTFs in `res/font/`, not fetched through Google's
downloadable-fonts provider: that provider fetches at runtime, and neither app
makes a network call. Static instances rather than the variable files because
`minSdk` is 24 and variable fonts need 26 — on 24/25 a variable file renders at
its default instance, so every weight would silently collapse to one. Licences
are in `fonts-LICENSES.md`.

### Verifying a change

There is no emulator on the dev box (no KVM, no nested virtualisation), so
`assembleDebug`, `lintDebug` and the unit suites are the whole automated story
and none of them can see the screen. **A visual change is unverified until
somebody looks at it on a phone.** Lint is at 0 errors — keep it there:

```
./gradlew :app:lintDebug
```
