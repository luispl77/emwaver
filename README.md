# EMWaver

EMWaver is a closed-source, cloud-connected hardware exploration platform by **Continual MI**.

A single board — the **EMWaver Air** — connects over Wi-Fi to the EMWaver web app at
**[emwaver.ai](https://emwaver.ai)**, which runs the script engine, renders the UI, and hosts
the Continual agent. There is nothing to install: the browser is the client.

> **Platform pivot in progress.** EMWaver is migrating from five native apps to a single web app
> plus the EMWaver Air. The new platform is being built alongside the existing native apps,
> which are now frozen legacy. The previous open-source, local-first, multi-platform project is
> described in [`README.old.md`](README.old.md).

## How it works

```text
EMWaver Air (ESP32-S3, Wi-Fi)  ->  outbound wss  ->  emwaver.ai relay  ->  your browser
```

- The Air dials out to emwaver.ai over a secure WebSocket — no app, no drivers, no port
  forwarding.
- The web app runs the canonical `.emw` script engine and renders native-feeling UI panels for
  connected modules (GPIO, SPI, ADC, sampler, CC1101 sub-GHz, IR).
- The Air owns real-time capture and retransmit locally; the web app streams signal data and
  orchestrates, never sitting in the microsecond timing loop.

## EMWaver Air

The all-in-one board: ESP32-S3, CC1101 433 MHz radio, IR receive/transmit, USB-C, Wi-Fi, and
expansion headers, in a phone-dockable case. Design files (schematic, PCB, BOM, case STL) live
in [`hardware/emwaver-air/`](hardware/emwaver-air/README.md).

## Firmware

- Wi-Fi-only control via an outbound WebSocket; USB is used only for flashing and recovery.
- Updated over the air, with A/B partitions, automatic rollback on a failed self-test, and a
  recovery image floor.
- Ships pre-flashed; first-time Wi-Fi setup via a captive portal — any phone, no app.

## Business model

- **EMWaver Air** — the device is the product.
- **Continual Plus** — subscription for the Continual agent (script generation and trace
  interpretation), remote access from anywhere, and saved sessions.

## Repository

| Path | Purpose |
| --- | --- |
| `web/` | EMWaver web app, backend, relay, and the single `.emw` script engine |
| `esp/` | ESP32 firmware workspace (the EMWaver Air target) |
| `hardware/emwaver-air/` | EMWaver Air board design |
| `assets/default-scripts/` | Canonical `.emw` scripts |
| `firmware/` | Bundled firmware `.bin` payloads |
| `android/` `ios/` `macos/` `windows/` `linux/` | Frozen legacy native apps (reference only) |

Repository guidance lives in [`AGENTS.md`](AGENTS.md). The prior platform's docs are preserved
as [`AGENTS.old.md`](AGENTS.old.md) and [`README.old.md`](README.old.md).
