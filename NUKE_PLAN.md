# EMWaver Repo Cleanup — Codex Track (delete-only, parallel-safe)

**Who runs this:** Codex, autonomously.
**Where:** the `main` branch, committing and pushing directly to `main`.
**When:** now — the EMWaver Air platform is validated end-to-end over the cloud relay
(sampling, retransmission, GPIO/blink, wss pairing all confirmed on real hardware), so the
legacy native apps and out-of-scope firmware are no longer needed as a reference set.

**What this is:** the *destructive* half of the platform pivot — deleting everything that is
**not** one of the two product surfaces (`esp/` Air firmware, `web/` emwaver.ai). It is
**delete-only**. It does **not** edit `esp/` or `web/`, does **not** rewrite docs/copy, and
does **not** make any product or licensing decision.

**What this is NOT:** the constructive half. Claude + the user are working **in parallel on
`main`**, rebuilding `esp/` (firmware migrate/improve) and `web/` (the Air-focused website +
relay/backend). That work is theirs. Codex must stay entirely out of those two directories.

---

## 0. Hard boundaries — DO NOT TOUCH

Codex must **never** create, edit, move, or delete anything under these paths. They are either
the active product surfaces (being rebuilt by Claude + user right now), kept artifacts, or
decision-gated files:

- `esp/` — **entirely off-limits** (incl. `esp/esp8266/`, `esp/blink/`, sdkconfigs, firmware).
- `web/` — **entirely off-limits** (site, runtime, relay, deploy server).
- `hardware/` — kept in full (Air + 8 boards as a historical archive).
- `assets/` — canonical `.emw` scripts, unchanged.
- `firmware/emwaver-esp32s3-*.bin` — the Air OTA set; leave for Claude to reconcile.
- `emwaver10.elf` — project-origin artifact, never touch.
- `AGENTS.md`, `CLAUDE.md`, `README.md`, `LICENSE`, `NOTICE`, `VERSION`, `SECURITY.md`,
  `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` — thesis/decision-gated; Claude owns these.
- `.github/workflows/deploy-emwaver-ai-site.yml`, `.github/workflows/deploy-emwaver-air.yml`
  — live deploy pipelines; do not touch.
- Azure / GHCR / any deployed infrastructure or secrets — out of scope entirely.

If a deletion in Codex's scope would leave a dangling textual reference inside one of these
off-limits files, **do not fix it** — record it in §5 (Handoff) for Claude.

---

## 1. Coordination rules (working on `main` alongside Claude + user)

1. **Branch:** work directly on `main`. Both tracks push to `main`.
2. **Pull before every chunk:** `git pull --rebase origin main` immediately before starting
   each phase below, to absorb Claude's concurrent `esp/`/`web/` commits.
3. **Small commits, push immediately:** one commit per phase (or per top-level folder), then
   `git push origin main` right away. Do not accumulate a large unpushed working tree — small
   frequent pushes keep the conflict window near zero.
4. **Paths are disjoint by design:** Codex deletes top-level legacy folders/files; Claude
   edits only `esp/` and `web/`. With that discipline, rebases apply cleanly with no conflicts.
5. **On any conflict:** Codex defers. Abort the rebase, re-pull, and re-apply only Codex's
   deletions. Never resolve a conflict by editing an `esp/` or `web/` file.
6. **Never rewrite published history:** no `git rebase` of pushed commits, no `--force` push,
   no amending commits that are already on `origin/main`.
7. **Commit messages:** scoped and clear, prefixed `nuke:` so Claude can identify the track,
   e.g. `nuke: remove native app workspaces (android/ios/macos/windows/linux/apple)`. End each
   commit body with `Track: Codex cleanup`.
8. **Stay aware:** Claude is actively deploying from `main` (the web container builds from
   `web/` and firmware from `esp/`). Deleting only the paths listed below cannot break those
   builds — but do **not** improvise deletions beyond this list.

---

## 2. Scope — phased deletions (exact paths)

Run the phases in order. After each, run the §4 checks, commit, push. `git rm -r` each path.
If a listed path does not exist (already removed), skip it and note it — do not hunt for
substitutes.

### Phase A — Native app workspaces (the reference set, now retired)
- [ ] `android/`
- [ ] `ios/`
- [ ] `macos/`
- [ ] `windows/`
- [ ] `linux/`  (includes `linux/TRANSPORT_PARITY_AUDIT.md`)
- [ ] `apple/`  (shared by ios/macos; includes its bundled `…/Resources/Firmware/emwaver.bin`)

### Phase B — Out-of-scope firmware workspaces
- [ ] `stm/`     (STM32F042 firmware)
- [ ] `arduino/` (AVR sketch)
- [ ] `crates/`  (STM32 DFU Rust libs)
> Do **not** touch `esp/esp8266/` or `esp/blink/` — they are inside `esp/` and Claude is
> porting I²C/UART out of `esp8266` before it is removed. Leave all of `esp/` alone.

### Phase C — Legacy bundled firmware payloads
Delete the dead-target `.bin` payloads at the repo root `firmware/` (flat files):
- [ ] `firmware/emwaver.bin`                       (STM32)
- [ ] `firmware/emwaver-esp32-app.bin` + `emwaver-esp32-bootloader.bin` + `emwaver-esp32-ota-data.bin` + `emwaver-esp32-partition-table.bin`
- [ ] `firmware/emwaver-esp32s2-app.bin` + the three matching `emwaver-esp32s2-*.bin`
- [ ] `firmware/emwaver-esp8266-app.bin` + the matching `emwaver-esp8266-*.bin`
> **Keep** `firmware/emwaver-esp32s3-*.bin` (the Air target — Claude reconciles it against
> `web/public/firmware/air/`).

### Phase D — Legacy docs (pure deletions only)
Delete these superseded docs. **Do not** delete or rewrite `docs/CURRENT.md`,
`docs/PLANNING.md`, `docs/SCHEDULE.md`, `docs/RELEASES.md`, `docs/SIMULATOR.md` (those are
*rewrites*, owned by Claude), and **keep** the `docs/TRANSPORT_SESSION_*` /
`docs/IOS_TRANSPORT_SESSION_LOCK_PLAN.html` set (still referenced for the relay session design).
- [ ] `docs/MCP_CONTRACT.md`
- [ ] `docs/parity/` (whole folder, if present)
- [ ] `docs/ANDROID_RELEASE_SYSTEM.html`
- [ ] `docs/IOS_RELEASE_SYSTEM.html`
- [ ] `docs/BOOTSTRAP_LIBRARY_SPLIT_PLAN.html`
- [ ] `docs/ESP32_S2_SUPPORT_PLAN.md`
- [ ] `docs/ESP32_LAN_OTA_PLAN.md`
- [ ] `docs/ESP32_WIFI_REMOTE_ACCESS.md`
- [ ] `docs/ESP32_WIFI_TRANSPORT_AUDIT.md`
- [ ] `docs/ESP32_WIFI_TRANSPORT_PLAN.md`
- [ ] `docs/LINUX_MACOS_PARITY_AUDIT.md`
- [ ] `docs/PLATFORM_SCRIPT_SESSIONS_AND_BUFFER_ISOLATION.md`
- [ ] `docs/WEB_RUNTIME_BRIDGE_MIGRATION_PLAN.html`
- [ ] `docs/archive/` (whole folder, if present — native-app-era history, now superseded)

### Phase E — Native-app CI workflows + skills
- [ ] `.github/workflows/android-apk-release.yml`
- [ ] `.github/workflows/android-play-release.yml`
- [ ] `.github/workflows/ios-release-upload.yml`
- [ ] `.github/workflows/macos-dmg-release.yml`
- [ ] `.github/workflows/windows-exe-release.yml`
- [ ] `.github/workflows/linux-deb-release.yml`
- [ ] `.github/FUNDING.yml`
- [ ] `.agents/skills/emwaver-android/`
- [ ] `.agents/skills/emwaver-ios/`
- [ ] `.agents/skills/emwaver-macos/`
- [ ] `.agents/skills/emwaver-windows/`
- [ ] `.agents/skills/archive/` (the `emwaver-cli` skill — legacy CLI)
> **Keep** `.agents/skills/deploy-emwaver-ai-site/` and `.agents/skills/README.md`.

### Phase F — Legacy scripts + root tooling
- [ ] `scripts/ios-release.sh`
- [ ] `scripts/make_apple_appiconset.mjs`
- [ ] `scripts/pad_apple_appicons.swift`
- [ ] `scripts/align_emwaver_images.py` (+ `scripts/__pycache__/align_emwaver_images*.pyc`)
- [ ] `scripts/parity/` (whole folder — `verify-platform-parity.mjs`)
- [ ] `tools/emwaver-esp-helper/` (PyInstaller esptool wrapper for desktop apps; Web Serial
      flashing already lives in `web/`)
- [ ] `simulator/` (mock-board fixtures for native-app cross-platform tests)
> **Keep** `scripts/gen_image_gemini.py` and `scripts/sync_frontend_example_scripts.js`.

### Phase G — Root legacy files
- [ ] `README.txt`
- [ ] `.env.example` (Linux-app env vars only)
- [ ] `AGENTS.old.md`  — delete the file; the reference to it in `AGENTS.md` is Claude's to fix (§5).
- [ ] `README.old.md`  — delete the file; any reference in `README.md` is Claude's to fix (§5).

---

## 3. Out of scope for Codex (Claude + user are doing these)

For clarity, Codex does **none** of the following — they are constructive/rebuild/decision work:
- The firmware transport + binary-opcode removal (Phase 3 of the old plan) — all in `esp/`.
- The Air-focused website: marketing copy, hardware catalog → Air product page + historical
  gallery, legacy `web/app/**` page removals, dependency trims — all in `web/`.
- The web backend + production relay shift, deploy-workflow rewrite.
- The license decision (Apache-2.0 → proprietary) and `LICENSE`/`NOTICE`.
- Rewriting `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `SECURITY.md`, `docs/CURRENT.md`,
  `docs/PLANNING.md`, `docs/SCHEDULE.md`, `docs/RELEASES.md`, `.dockerignore`, `tmux.sh`,
  `requirements.txt`, `hardware/README.md`.

---

## 4. Verification after each phase (no hardware required)

Codex cannot flash a device, and does not need to — it never touches `esp/` or `web/`. After
each phase:
- [ ] `git status` clean except the intended deletions.
- [ ] `git ls-files | wc -l` dropped by roughly the expected count.
- [ ] **No dangling references from kept code:** `rg -n "<deleted-path-or-name>" esp/ web/
      assets/ hardware/ scripts/ .github/ AGENTS.md README.md` for the thing just deleted.
      - Hits **only** inside `esp/` or `web/` or the §0 files → leave them; record in §5.
      - Hits inside another file Codex *can* edit and that is itself being deleted → fine.
      - Any other surprising hit (a kept root file importing a deleted path) → **stop**, do not
        delete, record the finding, and move on to the next phase.
- [ ] Commit (`nuke:` prefix, `Track: Codex cleanup` footer) and `git push origin main`.

Final, after all phases:
- [ ] `git ls-files | rg "^(android|ios|macos|windows|linux|apple|stm|arduino|crates|simulator|tools/emwaver-esp-helper)/"` → zero hits.
- [ ] `esp/` and `web/` file lists are **unchanged by Codex** (diff them against the start).
- [ ] `hardware/`, `assets/`, `emwaver10.elf` intact.

---

## 5. Handoff to Claude (record, do not fix)

Codex appends to this section (or the PR/commit notes) every dangling reference its deletions
leave in an off-limits file, so Claude can clean them up as part of the rebuild:

- `AGENTS.md` §0/§6 — "frozen legacy", "preserved in `AGENTS.old.md`", and the native-app
  reference framing become stale once Phase A + G land.
- `README.md` / `CONTRIBUTING.md` / `SECURITY.md` — any native-app, multi-platform, or
  `*.old.md` references.
- `web/runtime/src/engine/transpiler.ts` — comment citing `android/…ScriptSourceTranspiler.java`
  / `apple …ScriptJSXTranspiler.swift` as the origin (cosmetic; Claude updates).
- `tmux.sh`, `requirements.txt`, `.dockerignore` — reference removed `android/` pane / desktop
  tooling / stale paths.
- `docs/CURRENT.md`, `docs/PLANNING.md`, `docs/RELEASES.md`, `docs/SIMULATOR.md` — still
  describe removed native workspaces, removed simulator fixtures, removed release workflows,
  and deleted docs such as `docs/MCP_CONTRACT.md`, `docs/parity/`, `docs/archive/`, and
  `docs/WEB_RUNTIME_BRIDGE_MIGRATION_PLAN.html`.
- `docs/IOS_TRANSPORT_SESSION_LOCK_PLAN.html`, `docs/TRANSPORT_SESSION_LOCK_PLAN.html`, and
  `docs/TRANSPORT_SESSION_PROTOCOL.html` — intentionally kept transport-session design docs
  still cite deleted native app implementation files under `ios/`, `macos/`, and `android/`.
- `esp/README.md` — still links to deleted `docs/ESP32_S2_SUPPORT_PLAN.md`.
- `.dockerignore` — still ignores deleted native app folders (`android`, `apple`, `ios`,
  `macos`, `windows`).
- `tmux.sh` — still creates an Android pane rooted at deleted `android/`.
- `CONTRIBUTING.md` and `SECURITY.md` — still describe deleted native app, shared Apple,
  Linux, simulator, and `crates/` paths.
- `web/app/install/page.tsx`, `web/app/docs/install/page.tsx`,
  `web/app/docs/tutorials/windows-*`, `web/app/docs/page.tsx`,
  `web/app/docs/hardware*`, `web/components/emwaver/PlatformLogo.tsx`,
  `web/components/emwaver/docs/docsNav.ts`, `web/public/updates/*`,
  `web/public/styles/hide-toc.css`, `web/public/hardware-catalog/**`, and
  `web/lib/emwaver/emwModuleSources.ts` — still expose native app installs/updates,
  Windows tutorials, legacy hardware catalog support, or non-Air board targets.
- `hardware/**/catalog/device.json` and historical hardware READMEs/BOMs — still mention
  Android/iOS/desktop app support and STM32-era boards; hardware was kept as an archive.
- `assets/default-scripts/*.emw` — still include STM32F042, ESP8266, and ESP32-S2 board modes;
  the plan required canonical scripts to remain unchanged.

---

## 6. Done criteria

Codex's track is complete when Phases A–G are committed and pushed to `main`, the §4 final
checks pass, and §5 is populated. At that point the repo's only product code is `esp/` + `web/`
(plus the `hardware/` archive, `assets/`, `firmware/` Air images, and root files) — and the
constructive rebuild of those two surfaces continues on `main` under Claude + user.
