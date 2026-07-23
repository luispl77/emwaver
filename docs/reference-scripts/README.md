# Reference `.emw` scripts (historical)

These `.emw` files are **historical reference material, not runtime code.**

They were the canonical scripts for the retired general-purpose `.emw`
JavaScript + JSX engine (the `emw-*` kernel/runtime modules plus the device
example scripts: `blink`, `gpio`, `sampler`, `cc1101`, `rfid`, `hello`, …).
That engine — the worker, transpiler, sync/fs transports, and the in-app script
editor — has been removed. EMWaver is now a focused **IR + Sub-GHz specialist**
with hardcoded Sub-GHz and Infrared workspaces and no script engine.

They are kept here because they remain the **functional spec** for the behaviour
that was ported into the live TypeScript workspaces. In particular:

- `sampler.emw` → `web/lib/emwaver/signal/timings.ts` (timing parse/encode) and
  the shared capture/replay UI.
- `cc1101.emw` → `web/lib/emwaver/subghz/cc1101.ts` and `cc1101Device.ts`
  (register model, presets, packet + raw modes).

Do not wire these back into the build. Treat them as read-only documentation of
the original device protocol and DSP behaviour.
