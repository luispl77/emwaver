# EMWaver Repository Guidelines

EMWaver is a **Continual MI** project.

This file is the repo-wide source of truth for the **EMWaver Air + emwaver.ai** platform:
product direction, architecture, and contribution guardrails. It supersedes the previous
local-first, multi-platform, open-source thesis, which is preserved in `AGENTS.old.md` for
historical reference (and still governs the frozen legacy native apps).

---

## 0) Status: Platform Pivot In Progress

EMWaver is migrating from five native apps (Android, iOS, macOS, Windows, Linux) that each
ran a duplicated script runtime, to a **single web application** at `emwaver.ai` driving a
**single hardware device — the EMWaver Air** — over a cloud-relayed WebSocket.

- The new platform is built **alongside** the existing apps. We are **not** deleting the
  native app folders yet; they are **frozen legacy**, kept as reference until the new
  platform reaches parity.
- Active new-platform work lives in `web/` (app + backend + relay + script engine) and the
  new EMWaver Air firmware target under `esp/`.
- `AGENTS.old.md` / `README.old.md` describe the prior architecture and remain valid only for
  the legacy native apps.

### Automation/log hygiene
Keep validation logs compact. ESP-IDF and web builds can emit very large logs that waste
context. Prefer filtered output (`idf.py build 2>&1 | tail -120`, focused `rg` for `error:`),
and only capture full logs when compact output is insufficient to diagnose a failure.

---

## 1) Product Vision (new platform)

EMWaver is a **closed-source, cloud-connected hardware exploration platform**. A single board
— the **EMWaver Air** — connects over Wi-Fi to the EMWaver web app at `emwaver.ai`, which runs
the canonical script engine, renders script UI, and hosts the Continual agent.

- **One device:** EMWaver Air (ESP32-S3-MINI-1-N8, CC1101 433 MHz radio, IR RX/TX, expansion
  headers). It is the only supported board. STM32, ESP8266, and generic ESP targets are out of
  scope for the new platform.
- **One client:** the web app at `emwaver.ai`. No native apps. The browser is the runtime,
  the renderer, and the UI.
- **Cloud-mediated control:** the Air dials an outbound WebSocket to emwaver.ai; the browser
  connects to emwaver.ai; a relay pairs them. This is a deliberate reversal of the prior
  local-first posture — the platform depends on the cloud service.
- **Single script engine:** one canonical `.emw` JavaScript + JSX runtime and renderer, in the
  web app. Scripts come from the existing `assets/default-scripts/` set, unchanged.
- **Closed source:** the new platform is proprietary. (Firmware binary protection via flash
  encryption / Secure Boot is deferred — see §4 — and not required for early builds.)

---

## 2) Business Model

Two revenue streams:

- **EMWaver Air hardware sales** — the device is the product (cf. Flipper Zero). Designed,
  manufactured, and sold by Continual MI.
- **Continual Plus subscription** — Continual model/agent access (script generation, trace
  interpretation), remote access from anywhere, saved sessions, and hosted capabilities.

The device must deliver enough standalone value to justify its purchase; premium intelligence
and remote/cloud convenience attach through Continual Plus. Do **not** meter or gate basic
control of an owned device beyond what the cloud-relay architecture inherently requires.

---

## 3) Architecture

```text
EMWaver Air (ESP32-S3 firmware, Wi-Fi only)
  -> outbound wss to emwaver.ai
  -> relay (pairs device <-> browser)
  -> emwaver.ai web app (script engine, JSX renderer, UI, agent)
  -> user's browser
```

- **Transport:** device-initiated outbound `wss` — NAT/firewall friendly, no inbound ports, no
  port forwarding. No USB or BLE **control** transport on the new platform; USB is used only
  for flashing and recovery.
- **Streaming windows:** capture and retransmit stream through bounded device-side windows.
  **Never** load an entire signal into device RAM; the host (web app) holds unlimited signal
  storage. Device buffers exist to absorb link jitter, not to hold whole signals.
- **Retransmit timing:** the Air owns the real-time loop locally — deep prebuffer plus
  **RMT/DMA-clocked** output — so network jitter never sits in the timing path. Tight
  closed-loop / microsecond protocol logic lives in **on-device firmware routines**, triggered
  from the web, never as JavaScript in the timing loop.
- **Relay:** stateful, long-lived sockets (Cloudflare Durable Objects, or a dedicated Node `ws`
  service). Keep it separate from the script engine/UI and from auth/billing. It does not fit a
  static export or request-scoped serverless function.

---

## 4) Firmware (EMWaver Air)

- Built from the existing `esp/main/libraries` command modules (GPIO, ADC, SPI, I2C, UART, PWM,
  sampler, CC1101, RFM69) feeding the transport-agnostic command registry. The Air target
  **reuses these modules** and swaps the transport to outbound `wss`; BLE/USB control
  transports are removed. Do not fork the hardware logic per transport.
- **Updates: OTA-first.** A/B partitions on the 8 MB flash (`partitions_ota_8mb`), app rollback
  gated on a successful self-test (`esp_ota_mark_app_valid_cancel_rollback` after the device
  boots, joins Wi-Fi, and reaches emwaver.ai), and a minimal **recovery image** as the floor so
  a fielded unit can always crawl back to a good build. Web Serial flashing is factory/recovery
  only.
- **Provisioning:** ship pre-flashed; first-time Wi-Fi setup via SoftAP captive portal (any
  phone, no app, no cable), with desktop Web Serial as an alternate.
- **Security (deferred, decide before mass production):** flash encryption + Secure Boot V2 are
  one-way eFuse burns done at manufacturing. For early builds the firmware binary is
  unprotected; revisit before producing sellable units.

---

## 5) Repo Map (new platform)

- `web/` — Next.js web app: script engine, JSX renderer, UI, backend, relay, auth/billing.
- `esp/` — ESP32 firmware workspace; the EMWaver Air target reuses its command libraries.
- `firmware/` — bundled firmware `.bin` payloads consumed by flashing/OTA.
- `hardware/emwaver-air/` — EMWaver Air board design (schematic, PCB, BOM, case STL).
- `assets/default-scripts/` — canonical `.emw` scripts (shared, unchanged across runtimes).
- **Frozen legacy (reference only, not developed):** `android/`, `ios/`, `macos/`, `windows/`,
  `linux/`, `apple/`.
- `AGENTS.old.md`, `README.old.md` — prior local-first, multi-platform, open-source thesis.

---

## 6) Contribution Guardrails

- Build the new platform **alongside** legacy. Do not modify frozen native apps except for
  critical maintenance.
- Reuse firmware command modules; one hardware logic path, pluggable transport.
- Keep the relay stateful and separate from static/serverless web concerns.
- Run the **same** `.emw` scripts in the web runtime; do not rewrite scripts per platform.
- Sequence work small-first: prove a `blink.emw` GPIO round-trip end-to-end before any
  timing-sensitive work (sampler/retransmit).
- Point firmware at a `localhost` relay for development; do not gate iteration on cloud deploy.
- Prefer docs + code in the same change; update the relevant folder `README.md` when behavior
  changes.
- Do not ship production system prompts, proprietary model instruction packs, provider-routing
  logic, or Continual model internals in this repo.
- Do not move secrets into repo docs.

Workflow:
- sync branch before work (`git pull --rebase`);
- make focused commits when a logical unit of work is complete;
- because this pivot reverses repo-wide product policy, treat thesis/`AGENTS.md`-level changes
  as review-gated: surface them for explicit confirmation before pushing to `main`.

---

## 7) Org Workspace

- The Continual MI organization workspace on this machine is rooted at
  `/Users/luisml/continualmi`. For shared company context and a summary of every repo, read
  `../AGENTS.md`.
- Continual MI is an LLC founded by Luís Marnoto (Sintra, Portugal), focused on advancing
  machine intelligence and continual learning. **EMWaver** is the electronics/software product;
  **`mdl`** is the shared Monte Lua engine/platform (contains `montelua` and `continual-core`);
  **`society`** is the company site and community surface.
- Active org repos are siblings: `/Users/luisml/continualmi/{emwaver,society,mdl}`, reachable as
  `../society` and `../mdl`.
- EMWaver should stay focused and launch-closing so it does not consume the bandwidth needed for
  MDL and Continual model progress.
