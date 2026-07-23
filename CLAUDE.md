# EMWaver Repository Guidelines

EMWaver is a **Continual MI** project.

This repository is the source of truth for the proprietary **EMWaver Air +
emwaver.ai** platform.

---

## 1) Product Direction

EMWaver is a closed-source, cloud-connected **IR + Sub-GHz specialist**.

- **One device:** EMWaver Air, built around the ESP32-S3-MINI-1-N8 with CC1101
  433 MHz radio, IR RX/TX, USB-C, Wi-Fi, and expansion headers.
- **One client:** the web app at `emwaver.ai`. The browser is the renderer and
  control UI.
- **One transport:** the Air dials an outbound secure WebSocket to `emwaver.ai`;
  the relay pairs the device with the user's browser.
- **Two hardcoded workspaces, no script engine:** `/air` ships purpose-built
  **Sub-GHz** (CC1101 capture/replay, packet + raw modes, register model) and
  **Infrared** (learn/browse/transmit remotes) workspaces plus a signal library.
  The general-purpose `.emw` JavaScript + JSX engine, the in-app script editor,
  and the AI agent have all been removed. The shared capture/replay engine and
  signal DSP are plain browser TypeScript — no worker, no SharedArrayBuffer, no
  cross-origin isolation. The old `.emw` scripts survive only as historical
  reference in `docs/reference-scripts/`.
- **IR backend:** infrared decode/encode is backed by an
  IrpTransmogrifier/IRDB-derived model served through the Node IR API
  (`web/runtime/src/ir/*`).
- **Accounts stay:** Continual sign-in, the account/billing/credits surface, and
  the signal library remain. The Stripe hardware store has been removed.
- **Proprietary license:** all rights are reserved by Luís Marnoto Lopes. Do not
  add permissive license text, public contribution framing, or third-party
  license claims for EMWaver-owned code.

---

## 2) Active Repo Map

- `web/` — emwaver.ai web app, backend, relay, IR/Sub-GHz workspaces, UI, and
  deploy surface.
- `esp/` — ESP32 firmware workspace, including the EMWaver Air target.
- `firmware/` — bundled Air firmware payloads consumed by flashing/OTA flows.
- `hardware/` — EMWaver hardware design archive, with `hardware/emwaver-air/`
  as the active board.
- `docs/reference-scripts/` — historical `.emw` scripts kept as reference only
  (not runtime); the functional spec the live TS workspaces were ported from.
- `docs/` — planning and technical notes that still apply to active work.
- `.claude/skills/deploy-emwaver-ai-site/` — workflow helper for deploying the
  public emwaver.ai site.

---

## 3) Architecture Guardrails

- Keep active product work inside `web/`, `esp/`, `hardware/emwaver-air/`, and
  `firmware/` unless the user explicitly asks for broader cleanup.
- There is no script engine: do not reintroduce the `.emw` runtime, an in-app
  script editor, or the AI agent. New device capability ships as a hardcoded
  workspace (Sub-GHz / Infrared), not as user scripts.
- Reuse firmware command modules instead of forking hardware logic by transport.
- Keep relay behavior stateful and separate from static-site concerns.
- Keep the Air's real-time loops on-device. JavaScript may orchestrate but must
  not sit in microsecond timing paths.
- Capture/retransmit data through bounded device-side windows. Do not load whole
  signals into device RAM.
- Point firmware at a localhost relay for development where possible; do not
  require a cloud deploy for normal iteration.
- Do not commit secrets, production prompts, proprietary model instruction
  packs, provider-routing logic, or Continual model internals.

---

## 4) Firmware Guardrails

- The EMWaver Air target is ESP32-S3-only for new platform work.
- USB is for flashing and recovery unless the user explicitly asks otherwise.
- OTA is the primary update path: A/B partitions, rollback on failed self-test,
  and a recovery floor.
- Flash encryption and Secure Boot are manufacturing decisions, not early-build
  blockers.
- Keep validation logs compact. Prefer focused output such as
  `idf.py build 2>&1 | tail -120` and targeted searches for errors.

---

## 5) Workflow

- Work on `main` unless the user requests a branch.
- Pull/rebase before multi-step work when collaborating with other agents.
- **Always commit and push when work is done.** Do not leave finished or in-progress
  work sitting uncommitted in the working tree — the tree is shared, so unpushed
  changes can be clobbered (or accidentally swept into another track's commit). The
  default end state of any task is "committed and pushed to `main`," not "left dirty."
- Keep commits focused and push each logical unit to `main` as it lands — small and
  frequent, not batched at the end. Both tracks (build/migrate work and the Codex
  cleanup track) share `main`, so `git pull --rebase` before each push to stay in sync
  and surface conflicts early.
- Because the working tree is shared, **stage only the files you intentionally
  changed** (`git add <paths>`, not `git commit -am`) so you never sweep another
  agent's uncommitted work into your commit.
- Update the relevant folder README when behavior changes.
- Preserve unrelated user or agent changes in the worktree. Do not revert files
  you did not intentionally modify.

---

## 6) Org Workspace

- The Continual MI workspace is rooted at `/Users/luisml/continualmi`.
- Active sibling repos include `/Users/luisml/continualmi/society` and
  `/Users/luisml/continualmi/mdl`.
- Read `../CLAUDE.md` for shared company context when work crosses repo
  boundaries.
