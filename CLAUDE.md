# EMWaver Repository Guidelines

EMWaver is a **Luís Marnoto** project. It left Continual MI, LLC on 2026-09-02;
the code, the brand and the domain are his, and it is sold through his personal
activity rather than the company.

This repository is the source of truth for the proprietary EMWaver device, its
firmware, the iOS and Android apps, and **emwaver.ai**.

---

## 1) Product Direction

**EMWaver Lab leads (Luís, 2026-10-13, #emwaver-queue 20096).** The Lab
(`lab/`, `docs/lab.md`, lab.emwaver.ai) is the main product. You describe the
electronics you want and plug in an STM32, Arduino or ESP32 board, and an agent
writes the firmware and the web app and flashes the board from the browser.
emwaver.ai *is* it: the host sends every path to the Lab's process ("no home page, like claude.ai", 20103). Since
2026-10-13 (20379/20380) the old static site in `web/` is retired: the Lab serves its own `/pricing`, `/terms` and
`/privacy` (`lab/ui/pages/`), and any other old path redirects to `/`. The agent is called **EMWaver**. The device below is "coming soon". The Lab is a
hosted service, early access by invitation. A paid subscription is being specced
(subscribers on Luís's API key, model not named; admins on his Claude login).
Selling it is a sale like the store, behind the same gates in `docs/store.md`.
The site itself stays static: the Lab is its own process, never part of `web/`.

The device: EMWaver is a closed-source **IR + Sub-GHz specialist**, a pocket-sized
board that plugs into a phone, plus the two native apps that drive it.

- **One device:** an STM32F042G6U6 board with a CC1101 433 MHz radio and IR
  receive/transmit, on a USB-C plug. The shipping board merges the two existing
  prototypes (Infrared Waver, dual-band ISM Waver) into one design: 433 MHz only,
  IR in the freed space, no GPIO headers.
- **Clients (Luís 2026-11-08, #hertz 34878: "wrap the web app for mobile"):** the device is driven by
  the EMWaver web app in the Lab (`lab/apps/emwaver/`, Library slug `emwaver`) over **Web MIDI**: Chrome
  on desktop and Android (Add to Home screen), and the iOS app, which since 1.1 is a web shell of
  emwaver.ai with a Core MIDI bridge (a Web MIDI polyfill, `ios/README.md`). Firmware updates: Chrome on
  desktop/Android (the app's Board tab, WebUSB DFU). The native Android app and the old native iOS screens
  are legacy; the bullets below about five native screens and no network describe that legacy.
- **One transport:** class-compliant **USB-MIDI** over USB-C. This is the whole
  reason the product works: iOS recognises a class-compliant MIDI device through
  Core MIDI with no MFi chip and no certification, and Android needs no driver.
  No Wi-Fi, no Bluetooth, no relay, no pairing.
- **Five screens, both platforms:** Home (connection, board, firmware version,
  and the terminal), Remotes, Sampler, Sub-GHz, Packet. Plus RFID, which is not a tab: Home
  opens it when the board is an RFID Waver (`docs/rfid-gpio-waver.md`).
- **Fully local, no accounts, no network.** Neither app makes a single network
  call. Remotes, captured signals and device state never leave the phone. The IR
  API on emwaver.ai was the last one and it was removed on 2026-08-10; do not
  add another. A local-first product that phones home for its remote codes is
  only local-first until the server goes away.
- **IR is ours.** Encode and decode run **on-device**, in our own code, against
  the remote catalogue bundled in the apps. `IrProtocol` is fifteen encoders in
  about 350 lines per platform; `docs/ir-protocols.md` and
  `docs/ir-protocol-vectors.json` are the reference. **If we need decoders, we
  write them** — that is a few hundred more lines, not a reason to take a
  dependency. We checked our timings against a published protocol database once,
  while removing the sidecar that used it, and wrote down where each number came
  from; that was a citation, not a dependency, and nothing of it ships, runs, or
  gets consulted at build time.
- **The store is built and switched off.** Luís asked for it on 2026-10-09. It
  is a Stripe Payment Link on his **personal** Stripe account, never the LLC's.
  `web/lib/emwaver/store.ts` is the switch. Leave it `null` until the five gates
  in `docs/store.md` clear: activity scope (his *atividade* is *consultor* and
  needs a retail CAE), VAT position, Portuguese invoicing, RED/CE and WEEE, and
  boards that exist. The site stays static. The store is a link, not a checkout
  server, a webhook or an orders database.
- **One seller, one constant:** the site names its seller in
  `web/lib/emwaver/seller.ts` and nowhere else. The exact registered activity
  name is still pending the tax review; when it arrives it is a one-line edit.
- **Proprietary license:** all rights reserved by Luís Marnoto Lopes. Do not add
  permissive license text, public contribution framing, or third-party license
  claims for EMWaver-owned code.

### What was removed, and must not come back

The `.emw` JavaScript/JSX script engine, the AI agent, the old server-side Stripe store, the
WebSocket relay and pairing, Continual sign-in, the browser `/air` workspaces,
the IR API and its IrpTransmogrifier sidecar, the ESP32-S3 Air as the product
board, and general-purpose GPIO/ADC/UART/
I2C device commands. (RFID came back on 2026-10-13 as one opcode group and one
screen per app — see `docs/rfid-gpio-waver.md`. It is not a reason to restore any
of the rest.) New capability ships as a hardcoded screen in the two apps
and a dedicated opcode in firmware — never as user scripts, and never as another
peripheral server.

---

## 2) Active Repo Map

- `ios/` — iOS app 1.1: a WKWebView shell of emwaver.ai plus the Core MIDI bridge and native sign-in;
  CI `.github/workflows/ios-testflight.yml` uploads to TestFlight. Xcode project uses filesystem-synchronised
  groups, so adding a file needs no `project.pbxproj` edit.
- `lab/apps/emwaver/` — the device's web app (Sub-GHz, Sampler, IR, Board) and its bundled firmware image.
- `android/` — Android app. Java, the platform `android.media.midi` APIs.
- `stm/emwaver-firmware/` — the STM32F042 firmware, shared by every board
  (ISM, infrared, and the RFID Waver add-on on a GPIO Waver).
- `lab/` — EMWaver Lab (`docs/lab.md`), the development bench. It is a shell on the kernel alone (submodule
  `lab/kernel`, no agent-core) on the dev box, serving `emwaver.ai/`, building firmware and web pages and reaching boards only through the browser
  (WebUSB, Web Serial). It is the main product (see §1), linked from emwaver.ai. Its state lives in
  `~/.continualmi/lab`, never in `web/`.
- `tools/emw-cli/` — macOS command-line debug tool (CoreMIDI). Debugging only;
  not a product surface and not a desktop app.
- `web/` — the old emwaver.ai static site (public pages, `/flash`). **Retired 2026-10-13**: no longer served; the
  Lab's own pages replaced it. Do not deploy it or edit it for the live site.
  Stateless, and serves no API.
- `hardware/` — hardware design archive. The device's board source is the
  EasyEDA export in `hardware/merged-board/easyeda/`. **EasyEDA is the only
  source of truth for the board.** KiCad was retired on 2026-10-09; do not
  reintroduce it.
- `docs/reference-scripts/` — historical `.emw` scripts, reference only.
- `.claude/skills/deploy-emwaver-ai-site/` — deploy helper for emwaver.ai.

The `esp/` and `firmware/` trees — the ESP32-S3 Air workspace and its prebuilt
binaries — were **deleted from the working tree** on 2026-08-08. They are in git
history and that is where they stay: do not restore them, and do not rewrite
history to purge them either. "Kept as history" is a reason to leave something in
the log, never a reason to leave it in the tree.

---

## 3) Architecture Guardrails

- The apps and the firmware are the product. Keep work inside `ios/`, `android/`,
  `stm/`, and `web/` unless asked for broader cleanup.
- **Device capability belongs in firmware, not in the app.** The CC1101 register
  maths lives on the device precisely so the two apps do not each carry a copy to
  drift from. A new radio feature is a new opcode, not a new byte-assembly helper.
- Both apps must stay behaviourally identical. A change to one is incomplete
  until the other matches.
- `Timings` exists twice — `android/…/signal/Timings.java` and
  `ios/EMWaver/Managers/Timings.swift` — and must stay byte-identical. Change
  both together, and hold them to the shared fixture at
  `docs/timings-vectors.json`, where the Java is the reference. (There was a
  third copy in `web/lib/emwaver/signal/timings.ts`; it went with the rest of
  the web signal code in `d8d8f119` and is not coming back.)
- Keep real-time loops on-device. The apps orchestrate; they never sit in a
  microsecond timing path.
- Capture and replay through bounded windows. Do not load whole signals into
  device RAM.
- The web app holds no state. Do not reintroduce a database, a session cookie, or
  a per-user volume.
- Do not commit secrets, production prompts, proprietary model instruction packs,
  or provider-routing logic.

---

## 4) Firmware Guardrails

- Target is the STM32F042G6U6 only: **32 KB flash, 6 KB RAM**. Both are close to
  full. `make` prints the budget after every build — check it, and treat a
  regression as a defect.
- Integer maths only. There is no FPU; soft-float costs more flash than most
  features are worth.
- The protocol is binary. There is no command parser on the device — the
  terminal is app-side, translating a closed vocabulary into opcodes.
- Updates go through the ROM DFU bootloader and are destructive. There is no room
  for a bootloader of our own on this part, which is why iOS cannot flash.
- The CubeIDE project still owns pin/peripheral configuration, but `make` is the
  build. Generated `Debug/`/`Release/` trees are gitignored.
- Keep validation logs compact: `make 2>&1 | tail -20`.

---

## 5) Workflow

- Work on `main` unless the user requests a branch.
- Pull/rebase before multi-step work when collaborating with other agents.
- **Always commit and push when work is done.** Do not leave finished or
  in-progress work sitting uncommitted — the tree is shared, so unpushed changes
  can be clobbered or swept into another track's commit. The default end state of
  any task is "committed and pushed to `main`".
- Keep commits focused and push each logical unit as it lands. `git pull --rebase`
  before each push.
- Because the tree is shared, **stage only the files you intentionally changed**
  (`git add <paths>`, not `git commit -am`).
- Update the relevant folder README when behavior changes.
- Preserve unrelated changes in the worktree. Do not revert files you did not
  intentionally modify.

---

## 6) Org Workspace

- The Continual MI workspace is rooted at `/Users/luisml/continualmi`.
- Read `../CLAUDE.md` for shared company context when work crosses repo
  boundaries.
