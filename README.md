# EMWaver

EMWaver is a proprietary, cloud-connected **IR + Sub-GHz specialist** by
**Continual MI**.

The platform centers on one device, the **EMWaver Air**, and one web app,
**[emwaver.ai](https://emwaver.ai)**. The Air connects over Wi-Fi to the cloud
relay, and the browser hosts two focused, hardcoded workspaces — **Sub-GHz**
(CC1101 433 MHz) and **Infrared** — plus a signal library and the Continual
account surface. There is no general-purpose script engine and no AI agent.

## How It Works

```text
EMWaver Air (ESP32-S3, Wi-Fi)
  -> outbound secure WebSocket
  -> emwaver.ai relay
  -> browser Sub-GHz / Infrared workspaces
```

- The Air dials out, so users do not need drivers, mobile apps, port forwarding,
  or inbound network access.
- The `/air` app is two hardcoded workspaces: **Sub-GHz** (CC1101 capture,
  replay, packet + raw modes, register model) and **Infrared** (learn, browse,
  and transmit remotes). IR decoding/encoding is backed by an
  IrpTransmogrifier/IRDB-derived model exposed through the Node IR API.
- The shared capture/replay engine and signal DSP live as plain TypeScript in
  the browser — no `.emw` worker, no SharedArrayBuffer, no cross-origin
  isolation.
- Real-time capture and retransmit loops run on the Air. The web app streams
  data and orchestrates behavior without sitting in the timing path.

## EMWaver Air

EMWaver Air is an all-in-one board with ESP32-S3, CC1101 433 MHz radio, IR
receive/transmit, USB-C, Wi-Fi, and expansion headers in a phone-dockable case.

Design files for the active board live in
[`hardware/emwaver-air/`](hardware/emwaver-air/README.md).

## Repository Map

| Path | Purpose |
| --- | --- |
| `web/` | emwaver.ai web app, backend, relay, and IR/Sub-GHz workspaces |
| `esp/` | ESP32 firmware workspace for EMWaver Air |
| `firmware/` | Bundled Air firmware payloads |
| `hardware/` | Hardware design archive, including EMWaver Air |
| `docs/reference-scripts/` | Historical `.emw` scripts (reference only, not runtime) |
| `docs/` | Active planning and technical notes |

## License

EMWaver is proprietary software and hardware collateral.

Copyright (c) 2026 Luís Marnoto Lopes. All rights reserved.
