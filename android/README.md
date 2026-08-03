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

