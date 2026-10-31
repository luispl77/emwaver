# EMWaver Lab — spec (draft 2)

**Status, 2026-10-13: running on the dev box (`lab/`, unit `emwaver-lab`) as emwaver.ai's front page.** Luís
(20103): "no home page, just like claude.ai goes straight to chat". `emwaver.ai/` is the Lab: it asks what to build
before sign-in, Build signs in with an email code (Access on `/login` only) and posts the request to the agent, now
named **EMWaver**. The rest of emwaver.ai (/device, /about, /privacy, /terms, /news, /flash) is the static site.
lab.emwaver.ai redirects to emwaver.ai.

**Now: a shell on the kernel only (Luís, 20025–20027).** `lab/kernel` is the kernel as a submodule;
agent-core is gone from the lab, and with it app building (React, esbuild, `app_build`). `lab/main.py` is the
whole shell: the kernel's `Session` (the agent and its boards) and `Logins` (Claude or ChatGPT sign-in), plus
what only a shell adds:

- **Sign-in:** the Cloudflare Access JWT, verified, limited to `LAB_PEOPLE`.
- **The lab page** (`lab/ui/`): the person's board and a Settings modal for the model logins, beside a frame
  that shows the agent's app and is allowed USB, serial, Bluetooth and HID.
- **The agent's apps:** each `apps/<name>/web/` in its folder, served as it is at `/app/<name>/`. It is plain HTML and JS, with no build
  step and no backend. Its pages call WebUSB, Web Serial and Web Bluetooth themselves.
- **Apps and templates (Luís 20073–20075):** the agent keeps one folder per app, `apps/<name>/` (`app.json`,
  `web/`, `fw/`), served at `/app/<name>/`. The lab page opens on "What do you want to build?" with a
  **Connect your board** button, which reads only the USB ID (Arduino, ESP32, STM32 …) and tells the agent. Below it
  are the person's apps and the templates. Templates are apps saved into this repo at `lab/templates/<name>/`,
  which is the only writable part of the repo inside the sandbox. Build output and vendor code are left out, and
  each firmware fetches its vendor code pinned. The first one is `blackpill-rfid`.
- **One EMWaver per person, each app a board in it (Luís 29697/29699, 2026-10-30; replaces one entity per app,
  20215):** a person's EMWaver is one kernel `Session`. Its working folder is `users/<who>/apps/` (every app a
  folder), its home (`/me`: `AGENTS.md` about the person, `memory/`) is `users/<who>/agent/` (seeded from
  `lab/seed/PERSON.md`), its state (`kernel.db`, events) `users/<who>/entity/`. Each app is a board `app-<name>`
  titled with the app's name, shown as that app's chat; one turn at a time per person. On first start the old
  per-app chats (`users/<who>/entities/<app>/kernel.db`) are imported onto the app boards (they never wake the
  agent) and a `MIGRATED` mark is left; the old state stays in place. Old per-app notes stay in
  `<app>/memory/`. Console → Agents shows each person's EMWaver, its memory, and per app its chat and notes.
- **The way back:** a page POSTs device output to `/api/stream?name=`. The output lands in
  `<app>/workspace/streams/<app>.log`, and the agent attaches a `tail -f | grep` to it.

- **Each person's commands in the kernel's sandbox (Luís 29712):** `Lab.box()` builds a kernel `Sandbox` policy per
  person (their apps folder and homes writable, `/me` their agent home, toolchains read-only, admins also the repo;
  `/home`, `/tmp`, `/run` and, for subscribers, `/src` empty). Every bash, attach and subagent command runs in it, and
  the file tools see only its mounts. `lab/jail.sh` runs only when the kernel refuses the box. Checked on the box
  2026-10-30: no billing/keys/other people visible, internet yes, loopback no.
- **Three platforms, a skill and a template each (Luís 29704):** `stm32` + `blackpill-rfid` (proven on hardware),
  `esp32` + `esp32-devkit` (esptool-js 0.7.0, parts at 0x1000/0x8000/0xe000/0x10000 from the core's flash_args),
  `arduino` + `arduino-uno` (STK500v1, `web/stk500.js`). Both new templates compile on the box inside the sandbox
  (Uno 1.5 s, Black Pill 9 s, ESP32 15 s first / 5.5 s rebuild) and flash end to end in headless Chromium against
  simulated boards (`.vidwork/tpltest/`, not committed); no real ESP32 or Uno flashed yet.
- **ESP8266 (2026-10-31, Luís 30583):** `esp8266` skill + `esp8266-nodemcu` template, core esp8266:esp8266 3.1.2
  (installed on the box by hand: `arduino-cli core install esp8266:esp8266 --additional-urls
  https://arduino.esp8266.com/stable/package_esp8266com_index.json` with the lab's ARDUINO_DIRECTORIES_*). One image at
  0x0. **Cores are read-only in people's sandboxes:** the ESP8266 core's prebuild writes `cores/esp8266/CommonHFile.h`,
  so the box has an empty one pre-made and `platform.local.txt` `mkbuildoptglobals.extra_flags=--no_cache_core`. Any new
  core: build once inside a subscriber's sandbox before calling it installed.
- **The Lab is the kernel host's OS (Luís 30592/30602/30613, 2026-10-31; replaces the per-person `Session`s above):**
  the same shape as Cbrettos. systemd runs `lab/run.sh` → `lab/hostrun.py`, which starts `python -m kernel
  $LAB_STATE/kernel --host $LAB_PORT` with `KERNEL_OS_BOOT=1`; the host boots the Lab (`lab/main.py --socket`) as its OS
  on `kernel/os.sock` and proxies every non-`/v1` request to it. Every person's EMWaver (`emwaver-<who>`) and **Support**
  are agents on that one host, and each app is a host board with the person and their EMWaver on it
  (`users/<who>/boards.json`). `lab/host.py` is the OS's side: it PUTs each agent's spec (model `claude/<id>` or
  `openrouter/<id>` from `models.json`, the person's sandbox policy, the lab skills plus `$LAB_STATE/skills`, home
  `users/<who>/agent`), posts and reads board messages, imports the old per-person chats once (`entity/HOSTED`) and
  prices the agents' usage into `usage.json` (Support's into the admin who pays, `host-meter.json` its cursor). The
  key to the host API (`$LAB_STATE/host.key`) stays in the OS; Caddy 404s `/v1` and `/boot` from outside. The OS
  never decides who may do what on the host.
  **Support** (`lab/knowledge/support.md`) is the one agent that writes shared things: toolchains
  (`$LAB_STATE/toolchains`, the shared arduino folder) and skills (`$LAB_STATE/skills`, picked up by every EMWaver within
  30 s). An EMWaver missing a toolchain posts to Support on the app's board, tells the person, and ends its turn;
  Support installs, builds once in a subscriber's sandbox, writes the skill and answers on that board, which wakes the
  EMWaver to carry on. Admins talk to Support on the "Support · admins" board: console → Support.

The sandbox (`lab/run.sh`), the toolchain and the Access app are unchanged. §4 below
describes earlier builds and is history. Its tools, bridge and app building no longer exist.

Earlier, the minimal layer (15618–15620) had removed `fw_build`, the `device_*` tools and the bridge. Before
that came the first draft (`ac5de7b9`, a static `/lab` page that only flashed committed images). Luís
changed the direction on 2026-10-13 (#emwaver-queue 15550, 15551):

> deploy this kernel such that on web it can build any UI/UX that we need, pair that
> with building and flashing firmware to various MCUs … we would run this on a Linux
> machine, and then the rest is limited to WebUSB and Web BLE or whatever web stuff
> we have there.

§2 lists the decisions to make before work starts. Each one has a default.

## 1. What it is

A **kernel shell** on a Linux machine. It is one agent with a board (chat) and a web
page. You describe what you want, and the agent does two things:

1. **Builds the UI.** It writes and builds a web app, served by the shell, the same
   way the Naten shell's agent builds apps: React and esbuild in front, a small
   backend behind.
2. **Builds the firmware.** It writes and compiles firmware for the target MCU on the
   Linux machine, using toolchains installed there.

**The hardware is never plugged into the server.** It is plugged into the computer
or phone running the browser, and the page reaches it through the browser's own
device APIs. The page flashes the image the agent built, then feeds what the board
says back to the agent. That closes the loop: **write → build → flash → read the
output → fix**, the same loop the agent already runs for web code.

### What it is not

- **Not the public site.** The lab lives in this repo but runs as its own process at
  `lab.emwaver.ai`, behind Cloudflare Access. The public pages stay a static export
  with no API; since 2026-10-13 (20096) they lead with the Lab and link to it.
- **The main product, since 2026-10-13 (Luís, 20096).** It was first meant as a bench
  beside the product. Now it leads, and the IR + ISM device is "coming soon". It is
  sold as a monthly subscription (§10).
- **Not the `.emw` script engine.** The agent writes real firmware and real apps
  as source in a folder, under git. Nothing interprets user scripts on a device.

## 2. Decisions

| # | Question | Default |
|---|---|---|
| 1 | **Where the shell's code lives** | **Decided 2026-10-13 (Luís, 15559): in this repo**, under `lab/` (map in `lab/README.md`). Since 20027 it takes the **kernel** alone as a submodule at `lab/kernel`; `lab/main.py` is the shell (agent-core and its app building were dropped). Open: the kernel is a private Continual MI repo and EMWaver is now Luís's personally; the default is that EMWaver uses it under licence, as Coreth uses MGPT. |
| 2 | **Which Linux machine** | **Decided (Luís, 15563): this dev box**, as the user unit `emwaver-lab`, sandboxed by `lab/run.sh`: pasta for the network (internet yes, the box's loopback no) and bwrap for the disk. |
| 3 | **Host and sign-in** | **Decided (15566): `lab.emwaver.ai`**, through the console gate to 127.0.0.1:3470, the same way the Watch is served. Identity is the gate's email header, limited to `LAB_PEOPLE`. Model logins are people's own Claude or ChatGPT accounts, kept in the lab's state (15567). |
| 4 | **Toolchains** | **Decided (15563): STM32 first, Black Pill.** `arm-none-eabi-gcc` 14.2. **Added 2026-10-13 (20075):** arduino-cli 1.5 with `arduino:avr` 1.8.8 and `esp32:esp32` 3.3.12 (cores in `$LAB_STATE/arduino`, 6.3 GB); the lab's `arduino` skill covers STK500 and esptool-js flashing. RP2040 and nRF52 come later. |
| 5 | **Browsers** | Chrome or Edge on desktop. Android Chrome works for WebUSB and Web Bluetooth. Safari and iOS have none of these APIs. |
| 6 | **First target** | **Black Pill F411CEU6 + RC522** (15569), with Luís doing the wiring. The pins are in §5. |

## 3. What the browser can reach

Everything device-side goes through one of these APIs. They decide what the lab
can and cannot do.

| API | Reaches | Flash with | Talk with |
|---|---|---|---|
| **WebUSB** | Vendor-class USB, and DFU in particular | STM32 ROM DFU (DfuSe, already written: `web/lib/emwaver/dfu.ts`); RP2040 via PICOBOOT | Bulk endpoints on lab firmware |
| **Web Serial** | USB CDC and USB–UART bridges (CP210x, CH34x, FTDI) | ESP32 (`esptool-js`); AVR (STK500); STM32 UART bootloader | Text or binary over UART: the default debug channel |
| **Web Bluetooth** | BLE GATT | nRF52 over BLE DFU; ESP32 OTA over a GATT service we define | GATT characteristics |
| **Web MIDI** | Class-compliant USB-MIDI | — | EMWaver product boards (F042), SysEx frames as the apps send them |
| **WebHID** | HID devices | — | HID reports, rarely needed |

These rules shape the design:

- **A device has to be picked in the browser once.** After that, the page can
  reopen it without a gesture (`navigator.usb.getDevices()` and
  `navigator.serial.getPorts()`).
- **A board that re-enumerates in DFU mode needs a second pick.** Its VID/PID
  changes, so the page has to ask for the bootloader the first time too. Once that
  permission is granted it persists, so later flashes are hands-off.
- **Web Bluetooth always needs a gesture** to pick a device, and remembered devices
  are still behind a flag. A BLE flash will always ask for one tap.
- **Chrome won't let WebUSB claim audio-class interfaces.** The product boards are
  USB-MIDI, so the page reaches them only through Web MIDI. Lab firmware should
  expose a CDC serial port, or a vendor interface, instead.
- **The page has to stay open.** When the tab closes, the agent loses the hardware.
  It must say so and wait, not guess.

## 4. Architecture

```
 Linux machine (kernel shell)                        Your computer / phone
┌──────────────────────────────────────┐     ┌──────────────────────────────────┐
│ kernel loop + boards runtime          │     │ lab page (Chrome)                │
│                                       │     │                                  │
│ tools:  app_build ─→ the UI it serves ├────→│ the app the agent built           │
│         fw_build  ─→ image + sha256   │     │                                  │
│         device_*  ─→ requests ────────┼────→│ device bridge                    │
│                                       │     │   WebUSB · Web Serial · Web BLE  │
│ attach "device" ←── serial / results ─┼←────│   Web MIDI                       │
│                                       │     │        │                         │
│ toolchains: arm-gcc, ESP-IDF, …       │     │        ▼                         │
│ project folder (git)                  │     │   the board on your desk         │
└──────────────────────────────────────┘     └──────────────────────────────────┘
```

### 4.1 The shell

It is shaped like agent-core's Naten shell (`shell/server.py`, `shell/apps.py`):
it imports `kernel`, adds routes through the runtime's `route` hook, and builds its
own binary. Its pieces:

- **App building.** The pinned stack (React 19, esbuild) and `app_build`, the same
  contract as the Naten shell's. The agent's app is served at `/app/`.
- **The lab page** at `/`. It holds the board (chat with the agent), the
  device bridge, and the agent's app in a pane beside them. The bridge lives in
  the lab page, not in the agent's app, so a broken app can never take flashing
  down with it. The app reaches devices through a small SDK (`lab.device.*`)
  that forwards to the bridge.
- **The project folder.** One git repo per experiment, which is what the agent works
  in: `web/` for the UI, `fw/<target>/` for the firmware, `notes.md`.

### 4.2 Agent tools the shell adds

| Tool | Does | Returns |
|---|---|---|
| `fw_build(target)` | Runs that target's build (`make`, `idf.py build`, …) in `fw/<target>/`, inside a sandbox | ok + image path, size and sha256, plus the flash/RAM budget; or the compiler errors |
| `device_list()` | What the open page has connected right now | devices with API, VID/PID or name, and which target they match |
| `device_flash(target, image)` | Asks the page to flash. The page fetches the image from the shell, checks the sha256, and flashes over the matching API | ok / the step that failed / "page not open" |
| `device_send(device, data)` | Writes to a serial port, bulk endpoint, GATT characteristic or MIDI port | ok, and the reply if one is expected |
| `device_log(device, lines)` | The last N lines the board printed | text |

**Device output comes back as an attach.** The page streams everything the board
prints to the shell. The shell writes it to `devices/<id>.log` and wakes the
agent only on events: flash done or failed, the board reset, a line matching a
pattern the agent armed, or a device that connected or went away. It never wakes
per line. The kernel stops an attach that prints more than 60 lines a minute, and
a chatty UART would hit that in a second. The agent reads the log with
`device_log` or `read`.

### 4.3 Toolchains

These are installed on the Linux machine under `/opt/lab/toolchains/`, with their
versions pinned in one script (`deploy/toolchains.sh`), the same way `stack.sh`
pins the web stack:

- `arm-none-eabi-gcc` and `make`, plus the ST HAL/CMSIS subsets as vendored source,
  as `stm/emwaver-firmware` already does.
- ESP-IDF at one pinned version.
- Later: pico-sdk, nRF Connect SDK (Zephyr) or the Adafruit nRF52 core, avr-gcc.

A **target** is a small manifest in the experiment
(`fw/<target>/target.json`). It names the toolchain, the build command, the
artefact, the flash method and its options (address, erase mode, baud), and the
VID/PID or name the page should look for. Adding an MCU means adding a toolchain
and a flash method once. After that it's only manifests.

### 4.4 Device bridge in the page

One `Transport` interface over the APIs in §3 (`open`, `send`, `onData`,
`close`), plus one flasher per method:

- **`dfuse`**: the existing `dfu.ts`, generalised. It gains sector erase for F4
  parts; mass erase stays for the F042.
- **`esptool`**: esptool-js, a dependency of the page.
- **`picoboot`** and **`ble-dfu`**: later.

The page is plain code shipped with the shell, not something the agent rewrites.
The agent changes its own app, not the bridge it depends on.

## 5. Black Pill + RC522 (first target)

This section is kept from draft 1. It's still the first board, and the shared
driver idea still holds.

- **Board:** a Black Pill F401CC / F411CE, with one image for both (F401
  limits). It has a 25 MHz crystal, USB on PA11/PA12, and the LED on PC13. The
  LED blinks fast if the clock fails to start.
- **RC522 wiring:** the same MCU pins as the RFID Waver, so `emw_mfrc522.c` is
  compiled into both firmwares from one source. Power it from **3V3**.

| RC522 | Black Pill |
|---|---|
| SDA (SS) | PA4 |
| SCK | PA5 |
| MOSI | PA7 |
| MISO | PA6 |
| RST | PA3 |
| IRQ | — (polled) |
| 3.3V / GND | 3V3 / G |

- **USB:** a CDC serial port, so Web Serial reaches it with no driver on any OS.
  It carries the 36-byte EMWaver frame from `emw_proto.h`, framed for a byte
  stream.
- **Opcodes:** `VERSION`, `BOARD_GET`, `HARDWARE_UID_GET`, `ENTER_DFU`, and the
  `0x90` RFID group.
- **Updating is non-destructive.** On the F4, `ENTER_DFU` sets a flag, resets
  and jumps to the ROM bootloader. A cancelled flash leaves the old firmware in
  place. BOOT0 + reset stays the fallback.

## 6. The first experiment

Steps 1–4 below run once the shell exists. The point is that **the agent does
them**, and the plan is only the prompt:

> Build the Black Pill RC522 firmware in `fw/blackpill/`. Flash it, check it answers
> `BOARD_GET`, then build me a page that scans a card, dumps a 1K card sector by
> sector, writes a block (confirming before trailers or block 0), and saves dumps as
> JSON.

It is limited to cards we own or are authorised to test, and the app says so.
Out of scope for the app: key recovery and Gen1a backdoor writes.

## 7. Order of work

| Step | Output | Proves |
|---|---|---|
| 1 | `lab/` shell skeleton: kernel submodule + board + app building, running on the dev box; then on the VPS at `emwaver.ai/lab/` behind Access | The kernel serves a product shell other than Naten's |
| 2 | Device bridge over Web Serial: connect, a log streamed to the shell, the `device` attach, `device_send`/`device_log` | The output loop back to the agent |
| 3 | `fw_build` + `device_flash` for STM32 DFU (WebUSB, `dfu.ts`) and ESP32 (esptool-js) | Build on Linux, flash in the browser |
| 4 | The first experiment (§6) | The whole loop on real hardware, and the MFRC522 driver's first run |
| 5 | Web Bluetooth transport; Web MIDI transport for EMWaver product boards | One bridge, every API |
| 6 | RP2040 and nRF52 targets | "Various MCUs" |

Steps 1–3 need no hardware beyond a board that prints over serial. Step 4 needs
the Black Pill and the RC522 on the desk.

## 8. Risks

- **The tab is the hardware.** If it closes, sleeps or loses permission, the agent
  is blind. The shell reports "page not open" instead of timing out silently.
- **Flash methods brick boards in ways web code doesn't.** Each flasher verifies
  the image's sha256 before writing, refuses a target/device mismatch, and
  leaves the bootloader alone. A wrong ESP32 offset or a full F042 erase is
  recoverable over ROM DFU or serial. Writing option bytes is never allowed.
- **Windows needs driver binding** (Zadig) for the STM32 ROM DFU. Lab firmware uses
  CDC, so the serial path needs nothing. macOS and Linux need nothing at all.
- **Black Pill DFU entry is flaky** on some boards when PA10 floats. A pull-down on
  PA10 fixes it.
- **Clone RC522 modules vary.** The firmware accepts the three known version bytes,
  and the console shows the raw byte.
- **The agent runs a compiler and a shell on a machine.** That is the kernel's
  normal sandbox, but the lab is reachable from the internet, so Access with
  named emails only is a requirement, not a default.

## 9. Repo policy this implies

`CLAUDE.md` says there is "no browser control panel", that the web app holds no
state, and that new capability ships as a hardcoded screen in the two apps. All
of that still holds for the **product**. When the lab is built:

- `CLAUDE.md` and the repo map name `lab/` as a development bench: served at
  `emwaver.ai/lab/` behind Access, never linked from the public pages, never a
  product surface. Its state (projects, boards, logs) lives under the lab unit's
  own directory on the VPS, never in `web/`.
- Firmware the lab produces for EMWaver boards still lands in
  `stm/emwaver-firmware` through a normal commit, and the published
  `firmware/emwaver.bin` still changes only after a test on hardware.

## 10. Subscription

Built 2026-10-13 (Luís, 20222, 20257, 20258). **Off** until `$LAB_STATE/billing.json` exists, and that file
waits for Luís's personal Stripe key and for the five gates in `docs/store.md`: a subscription is a sale.

- **Who.** Anyone Access lets through is signed in. `LAB_ADMINS` (the old `LAB_PEOPLE` list) build for free and
  are the only people who see the model logins, the model's name, and "Save as template". Everyone else is a
  *subscriber* while their Stripe subscription is `active`, `trialing` or `past_due`, and otherwise may sign in
  and look but not build (the API answers 402 and the page opens the plan).
- **The model.** Per role, chosen on console → Models (§11): subscribers on DeepSeek V4.1 Flash through OpenRouter
  (EMWaver's OpenRouter account, BYOK DeepSeek, key in `models.json`; live since 2026-10-29), admins on the logins.
- **The allowance.** Each model response's token usage is priced at API list rates (`PRICES` in `main.py`, cache
  writes ×1.25, reads ×0.1) into `users/<who>/usage.json` by month. At `cap_usd` (default USD 12) a subscriber's
  model calls are refused until the next month. The page shows a percentage, never dollars or tokens. Sizing (Luís
  27732): a 2× margin, so the allowance is about half the €20 price in real model cost; `cap_usd` 11.5 ≈ €10.
- **Stripe.** Checkout in subscription mode (`/api/billing/checkout`), the customer portal (`/api/billing/portal`)
  for cards, invoices and cancelling, and a webhook (`/api/billing/webhook`, HMAC-checked, five-minute window) that
  writes `users/<who>/plan.json`. The subscription carries the person's email in its metadata, which is how events
  find them. No orders database: Stripe is the record, `plan.json` is the cache.
- **Set-up.** `scripts/stripe/setup-lab.mjs --price-eur 20` creates the product, the monthly price (lookup key
  `emwaver-lab-monthly`), the webhook endpoint and the portal, and prints `billing.json`. Test key first; a live
  key needs `--live`. Then `systemctl --user restart emwaver-lab`. With a test key only `billing.json` "testers"
  (a list of emails) can subscribe; with a live key everyone can.
- **Sign-in** (Luís 28766/28775, 2026-10-29, Monte Lua's pattern). `/signin`: Continue with Google, the Firebase
  popup on the continualmi project (emwaver.ai is an authorized domain there), checked server-side with Identity
  Toolkit `accounts:lookup`; the lab then sets its own cookie `emw_id` (HMAC, `$LAB_STATE/session.key`, 30 days;
  `lab/auth.py`). Below it, the email code: Cloudflare Access on `emwaver.ai/login`, which now admits any email.
  The console has its own Access app (`console.emwaver.ai`, admins only); `LAB_ACCESS_AUD` lists both audiences.
  Anyone can sign in; signing in grants nothing until they subscribe. Top right is the account pill (avatar, first
  name) with a dropdown: plan, allowance, billing, pricing, support, sign out.
- **Isolation.** Every command an app's agent runs goes through `lab/jail.sh`: a bwrap box with that app's folder
  and its owner's home, the toolchains read-only, its own pid namespace. It cannot see other apps or people, the
  model logins, `billing.json` or the lab's process. Admins' boxes also get the repository at `/src/emwaver`.
- **The plan before sign-in** (Luís 27680 item 6, `lab/preview.py`). Signed out, the first press of the build button
  ("See the plan") posts what was typed to `/api/preview` and shows EMWaver's short plan above the prompt: one
  answer from the subscribers' API model (never a Claude/ChatGPT login), no tools, nothing built. The second press
  ("Sign in and build") signs in and builds it. Limits: 4 an hour and 10 a day per visitor (hashed client IP), and
  for everyone together $1 or 400 answers a day; past them the page says so and goes to sign-in. The day's totals
  are in `preview.json`, each answer in `preview.jsonl` (for the visit funnel).

## 11. Console

Built 2026-10-29 (Luís 27479–27481): **console.emwaver.ai**, the admins' console, laid out like Monte Lua's
(People: users, sign-ups · Agent: apps with read-only chats, Models · Money: usage, subscriptions, ads ·
Operations: settings, storage). It is the same Lab process: `main.py` hands any request whose Host starts with
`console.` to `lab/console.py`; the page is `lab/ui/console.html` (plain HTML/JS, no build). Cloudflare Access
guards the whole host (the same Access app as `emwaver.ai/login`); the Lab then checks `LAB_ADMINS`.

- **Models** moved here off the main page: the Claude/ChatGPT logins, the model, and whether subscribers run on
  those logins or on an **Anthropic API key** (`$LAB_STATE/models.json`, 600). Metering is the same either way.
- **Settings** edits the monthly allowance (`cap_usd` in `billing.json`).
- Caddy: a `console.emwaver.ai` vhost to :3470 (backup `Caddyfile.bak-20261029-console`); DNS A record proxied.

## 12. Where it runs

Since 2026-10-29 (Luís 27599) on its own box, `emwaver-prod` (Hetzner cx33, 0.0.0.0), as user `dev`
with the dev box's exact paths, user unit `emwaver-lab` (lab/run.sh), behind apt Caddy with the Cloudflare
origin cert. The dev box keeps the source and its unit is retired. Ship with `scripts/box/deploy.sh`; the move,
the relay and the checks are in `scripts/box/README.md`.
