# EMWaver

EMWaver is a proprietary, cloud-connected hardware exploration platform by
**Continual MI**.

The platform centers on one device, the **EMWaver Air**, and one web app,
**[emwaver.ai](https://emwaver.ai)**. The Air connects over Wi-Fi to the cloud
relay, and the browser runs the script engine, renders the UI, and hosts the
Continual agent experience.

## How It Works

```text
EMWaver Air (ESP32-S3, Wi-Fi)
  -> outbound secure WebSocket
  -> emwaver.ai relay
  -> browser UI and script runtime
```

- The Air dials out, so users do not need drivers, mobile apps, port forwarding,
  or inbound network access.
- The web app runs the canonical `.emw` JavaScript + JSX runtime and renders
  control panels for GPIO, SPI, ADC, sampling, CC1101 sub-GHz, IR, and related
  hardware workflows.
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
| `web/` | emwaver.ai web app, backend, relay, and `.emw` runtime |
| `esp/` | ESP32 firmware workspace for EMWaver Air |
| `firmware/` | Bundled Air firmware payloads |
| `hardware/` | Hardware design archive, including EMWaver Air |
| `assets/default-scripts/` | Canonical `.emw` scripts |
| `docs/` | Active planning and technical notes |

## License

EMWaver is proprietary software and hardware collateral.

Copyright (c) 2026 Luís Marnoto Lopes. All rights reserved.
