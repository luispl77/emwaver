# lab/ — EMWaver Lab

A development bench, not a product surface. One agent builds firmware for microcontrollers and the web
pages that drive them. The boards stay plugged into the browser's computer, and the pages the agent builds
reach them over WebUSB, Web Serial and Web Bluetooth. Spec and decisions: `docs/lab.md`.

**emwaver.ai is the Lab (Luís 20103):** the page at `/` asks what to build before anyone signs in, Build signs
you in (Access, email code) and hands the request to the agent, **EMWaver SI**. Every other path on emwaver.ai is
the static site in `web/`.

**A shell on the kernel only (Luís, 2026-10-13, 20025–20027).** The kernel (`kernel/`, a submodule) is the
harness and the boards. `main.py` is the shell: sign-in from Cloudflare Access, an HTTP API for the board and
the model logins, the lab's own page, and each of the agent's apps (`apps/<name>/web/`) served as it is at `/app/<name>/`. There is no
agent-core, no app building and no device code. The agent writes plain HTML and JS pages that call WebUSB,
Web Serial and Web Bluetooth themselves, and compiles firmware with bash.

| Path | What |
|---|---|
| `main.py` | the shell: kernel `Session` + `Logins`, Access JWT check, the API (`/api/me`, `/api/messages`, `/api/post`, `/api/file/<id>`, `/api/login/*`, `/api/stream?name=`, `/api/apps`, `/api/apps/new`, `/api/templates/save`, `/api/plans`, `/api/billing/{checkout,portal,webhook}`), the subscription (`Billing`, docs/lab.md §10), `/` the lab page, `/app/<name>/` an app's `web/` |
| `ui/` | the lab page: "What do you want to build?" with Connect your board (reads the USB ID only), the apps and templates, the board, Settings (Claude / ChatGPT sign-in, model), the open app in a frame allowed `usb; serial; bluetooth; hid` |
| `templates/` | apps saved as starting points (`app.json`, `web/`, `fw/`), writable from the sandbox: **Save as template** lands here and is committed from this tree. No build output or vendor code: each firmware fetches its own pinned (`vendor.sh`) |
| `knowledge/` | the lab's prompt and its `firmware` skill (toolchain, DfuSe, Black Pill) |
| `seed/AGENTS.md` | the agent's first AGENTS.md: the bench, the Black Pill and its wiring |
| `bin/arm-none-eabi-gcc` | points the box's unpacked ARM GCC at its newlib |
| `jail.sh` | the box every agent command runs in: one app's folder and its owner's home, toolchains read-only, own pid namespace (docs/lab.md §10) |
| `run.sh` | the sandbox: pasta (own network, no host loopback) + bwrap (read-only system, this repo at `/src/emwaver`, ARM GCC and arduino-cli; arduino-cli cores (AVR, ESP32) in `$LAB_STATE/arduino`) |
| `deploy/` | the systemd user unit, and the host side (Caddy, relay, Access) in `deploy/host/` |
| `kernel/` | submodule: the kernel (harness, boards) |

**One kernel entity per app, per person (Luís 20215, 20218).** Each app is its own agent with its own folder,
memory and chat: `users/<who>/apps/<name>/` (AGENTS.md, memory/, app.json, web/, fw/, workspace/) and its kernel
state in `users/<who>/entities/<name>/` (kernel.db, attaches). Build on Home makes a new app and puts the request
in its chat; the chat shows beside the app, never on Home. People see only their own apps.

**State** lives in `~/.continualmi/lab`: `users/`, the shared model logins and `arduino/`. The unit runs straight from this working tree, so a commit here goes live at the
next `systemctl --user restart emwaver-lab`.

**Checks.** The page is public: `/` and `/ui/*` are 200, `/api/apps` lists only templates, every other `/api/*`
is 401 and `/app/*` redirects to `/login` (`curl http://127.0.0.1:3470/api/me`). `https://emwaver.ai/login` is a 302
to Access, the one path it guards. The host side is in `deploy/host/README.md`. To exercise the API without Access, import `main`, replace
`Access.email` with a function that returns an allowed email, and serve `Lab(<tmp state>, <port>)`.

**Toolchains on the box** (outside the repo, bound read-only by `run.sh`):
- **ARM GCC:** in `~/.local/arm-gcc/root`.
- **arduino-cli:** in `~/.local/arduino/bin`, from `downloads.arduino.cc/arduino-cli/arduino-cli_latest_Linux_64bit.tar.gz`. Its cores are installed with the same `ARDUINO_DIRECTORIES_*` and `ARDUINO_BOARD_MANAGER_ADDITIONAL_URLS` that `run.sh` sets:
  ```
  arduino-cli core update-index
  arduino-cli core install arduino:avr esp32:esp32
  ```
  Delete `$LAB_STATE/arduino/downloads` afterwards, which frees 1.8 GB.
