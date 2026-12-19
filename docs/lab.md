# EMWaver Lab Architecture

EMWaver Lab (`lab/`) is the web shell serving [emwaver.ai](https://emwaver.ai).

## Overview

- **Browser-first hardware bench:** Users connect Arduino (AVR), ESP32, ESP8266, STM32, Raspberry Pi Pico, or EMWaver boards via Web Serial, WebUSB, or Web MIDI with no local IDE or driver install.
- **Personal agent + per-app side agents:** Signing in provisions a personal EMWaver agent (`emwaver-<who>`) with its own chat (`#app=_me`). Creating an app spawns a dedicated side agent (`emwapp-<hash>-<app>`) so users can build multiple apps in parallel.
- **Sandboxed execution (`lab/run.sh`):** Runs the shell inside `pasta` (isolated network namespace) + `bwrap` (read-only repo/toolchains, writable `$LAB_STATE` only).
- **Private runtime (`KERNEL_DIR`):** `lab/hostrun.py`, `lab/main.py`, and `lab/os-ui/build.mjs` load the agent runtime and `@kernel/ui-react` from `KERNEL_DIR` (gitignored, supplied externally at build/run time).
- **Subscription model:** 30-message one-time free trial, then **EMWaver Unlimited** ($9.99/mo multi-currency via Stripe Checkout with localized EUR/GBP/CAD/AUD pricing and a quiet anti-abuse rate limit).

## Layout

| Path | Role |
| --- | --- |
| `lab/main.py` | HTTP API, auth, multi-currency billing, static routes, app serving (`/app/<name>/`, `/lib/<slug>/`) |
| `lab/host.py` | Kernel host client, personal & per-app agent provisioning, board messaging, scrubbed step records |
| `lab/hostrun.py` | Sandbox entrypoint booting the runtime host with `lab/main.py` as its OS shell |
| `lab/os-ui/` | React workspace chat pane (`build.mjs` bundles into gitignored `lab/ui/os-ui/`) |
| `lab/knowledge/skills/` | Microcontroller skills (`arduino`, `esp32`, `esp8266`, `stm32`, `rp2040`, `emwaver`) |
| `lab/templates/` & `lab/apps/` | Starter projects and the browser EMWaver USB-MIDI app |
| `lab/ui/` | Landing page, workspace UI, `/device`, `/learn`, `/blog`, `/pricing`, `/terms`, `/privacy` |
