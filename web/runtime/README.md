# EMWaver runtime

The link substrate for the new EMWaver Air + emwaver.ai platform: the wire
protocol, the pairing relay, and a hardware-free bench that proves a `blink.emw`
GPIO round-trip end to end.

This is the first vertical slice of the pivot described in
[`../../CLAUDE.md`](../../CLAUDE.md). It deliberately reuses the firmware's
existing frame format (the 7-bit SysEx superframe + ASCII command lane that
`esp/main/libraries` already speaks) and only replaces the transport envelope:
the device dials **out** to a relay instead of the browser dialing **in** to the
device on the LAN.

## Architecture

```
EMWaver Air (firmware)            emwaver.ai                browser
   |  dials out                       |                        |
   |  ws .../device?id=AIR  --------> relay <-------- ws .../app?id=AIR
   |                                  |  pairs by id           |
   |  <===== SysEx superframes (binary, forwarded verbatim) ====>
```

The relay never parses EMWaver frames — it pairs a device socket and an app
socket by `id` and forwards binary messages between them. All command/response
semantics live at the endpoints.

## Wire contract

- **Envelope:** 48-byte MIDI-SysEx frame `F0 7D 'E' 'M' 'W' <42 bytes> F7`,
  wrapping a 7-bit-encoded 36-byte superframe.
- **Superframe:** two 18-byte lanes — command lane (bytes 0–17) and stream lane
  (bytes 18–35).
- **App → device (command):** command lane = binary opcode packet
  `[op, sub, args...]` — the exact bytes the `emw-protocol.emw` bootstrap module
  builds (e.g. `[0x10, 0x03, pin]` for `gpio high`). Opcodes mirror
  `esp/main/libraries/emw_proto.h` (see `src/opcodes.ts`).
- **Device → app (response):** `frame[0]` = status (`0x00` OK / `0xFF` ERR),
  `frame[1]` = payload length, `frame[2..]` = payload (explicit length so a
  payload byte of `0` is never confused with NUL padding).
- **Relay control plane:** JSON text frames (`hello`, `paired`, `peer-offline`,
  `busy`); binary frames are device data.

See [`src/protocol.ts`](src/protocol.ts) for the canonical definition.

## Run it

Requires Node ≥ 22 (uses native TypeScript execution and the built-in
`WebSocket` client; the relay uses `ws` from the parent `web/` install).

```bash
# Transport round-trip (relay + mock device + app, binary GPIO packets)
node src/bench.ts

# Full engine: runs the REAL blink.emw + bootstrap library against the device
node src/engine-bench.ts

# Or run the pieces separately:
PORT=3922 node src/relay.ts                          # terminal 1: relay
RELAY_URL=ws://127.0.0.1:3922 node src/mock-device.ts # terminal 2: software Air
#   then point an AppClient (or the web app) at ws://127.0.0.1:3922
```

## Layout

| File | Role |
| --- | --- |
| `src/protocol.ts` | SysEx superframe codec, command/response framing (shared) |
| `src/opcodes.ts` | Binary opcodes mirroring `emw_proto.h` (injected into scripts) |
| `src/relay.ts` | Pairing relay (reference implementation; prod = Durable Object) |
| `src/mock-device.ts` | Software EMWaver Air — GPIO model, for hardware-free dev |
| `src/app-client.ts` | App-side transport (browser + Node), `sendPacket` request/response |
| `src/engine/transpiler.ts` | `.emw` transpiler (imports → require, JSX → `JSX.h`) |
| `src/engine/runtime.ts` | Module system + native bridge (`__emwSendPacket` → transport) |
| `src/bench.ts` | Transport round-trip with assertions |
| `src/engine-bench.ts` | Runs the real `blink.emw` end to end against the device |

## The engine

`src/engine/` is the canonical `.emw` runtime for the browser. It mirrors the
per-platform `ScriptEngine`: a CommonJS module system whose leaves are the
bootstrap `.emw` modules, bottoming out at a native bridge. The single
device-touching primitive is `__emwSendPacket(packet, timeoutMs)`, wired here to
`AppClient.sendPacket`. The UI layer builds a plain `{ type, props, children }`
node tree; the bench inspects it directly, and the browser will render it with
React. The same `blink.emw` the native apps run drives the device unchanged.

## Ops: user file workspaces

Signed-in users get a real per-user directory on the server holding all their
files — `scripts/*.emw`, `signals/*.raw|.txt`, anything else — served by
`/api/files` (`src/files/`). This replaced the Postgres blob tables
(`emwaver.scripts` / `emwaver.signals`); legacy rows migrate into the tree
lazily the first time each user's workspace is provisioned (`src/files/seed.ts`,
which also seeds the bundled entry scripts and drops a `.ready` marker).

- **Root:** `EMWAVER_USER_FILES_DIR` (default `<cwd>/.data/user-files`). The
  server mkdirs it at boot and logs the resolved path. In production this must
  be a persistent mount — on the VPS compose service:
  `volume ./data/emwaver-user-files:/data/user-files` +
  `EMWAVER_USER_FILES_DIR=/data/user-files`.
- **Quotas:** free 20 MiB / 300 files; Plus/Max 512 MiB / 10,000 files;
  per-file cap 2 MiB. Over-quota writes answer a soft `402 {upsell:true}`.
  Test overrides: `EMWAVER_FREE_QUOTA_BYTES` / `EMWAVER_PRO_QUOTA_BYTES`.
- **Single replica required** (already true for the relay): quota accounting is
  an in-process cache over the directory tree.
- **Backups:** the workspace volume is user data — back it up alongside the
  nightly `pg_dump` (e.g. nightly `tar czf … data/emwaver-user-files` → R2,
  ~14-day rotation). Postgres backups alone no longer cover user files.
- **Engine bridge:** `.emw` scripts reach the workspace through the synchronous
  `FS` module — the worker blocks on `src/engine/fs-transport.ts` (a second,
  2 MiB SharedArrayBuffer lane) while the page runs the `/api/files` fetch.
  Signed-out reads look empty; signed-out/over-quota writes throw a readable
  message the scripts surface in their status line.
- **Retiring the old tables:** once confident, sweep the remaining users
  (`ensureWorkspace` per distinct `owner_uid` in `emwaver.scripts` ∪
  `emwaver.signals`), take a final `pg_dump`, then drop both tables and remove
  `src/scripts/` + `src/signals/` and the migration step in `seed.ts`.

## Ops: Infrared (IRDB + IrpTransmogrifier)

The Infrared workspace is served by `/api/ir` (`src/ir/`), fronting two upstreams:

- **IRDB over the jsDelivr CDN** (`src/ir/irdb.ts`) — the crowd-sourced remote
  database (`probonopd/irdb`). The whole repo tree is fetched in one metadata
  call and cached + indexed in memory (6 h TTL); each remote's CSV is fetched
  from the raw CDN on demand and cached (6 h TTL, bounded LRU). No sidecar, no
  auth, no DB — only the public CDN.
    - `GET /api/ir/brands` → `{ brands: [...] }`
    - `GET /api/ir/brands/:brand/devices` (or `GET /api/ir/devices?brand=`) →
      `{ deviceTypes: [...] }`
    - `GET /api/ir/codes?brand=&type=` → `{ files: [{device,subdevice,file}] }`
    - `GET /api/ir/codes?brand=&type=&device=&sub=` →
      `{ codes: [{functionName,protocol,device,subdevice,function}] }`
      (`sub` defaults to `-1`, IRDB's "no subdevice")

- **The IrpTransmogrifier sidecar** (Java, internal-only) at **`IR_SERVICE_URL`**
  — the Node→sidecar base URL (e.g. `http://emwaver-ir:8080`). Renders a
  protocol code to microsecond pulses and decodes captured pulses back. The
  browser never reaches the sidecar. When `IR_SERVICE_URL` is unset (local
  bench) or the sidecar is unreachable, render/decode degrade to a clear
  `503 {error:"ir service unavailable"}` — the IRDB browse routes keep working.
    - `POST /api/ir/render {protocol, params:{D,S,F} | device/subdevice/function}`
      → `{protocol, frequencyHz, introUs, repeatUs, endingUs, repeatCount}`
      (device→D, function→F, subdevice→S only when ≥ 0; a sidecar 400 for an
      unknown protocol / bad params is surfaced as 400)
    - `POST /api/ir/decode {frequencyHz?, timingsUs[]}` → `{protocol, params}`
      (the sidecar always answers 200; `{protocol:null,params:{}}` = no match)
    - `GET /api/ir/health` → `{available, ...}` (proxies `/healthz`;
      `{available:false}` when unset/unreachable)

## Next

- Firmware `air_transport.c`: dial the relay with `esp_websocket_client`, feed
  the same command queue the LAN transport feeds (`esp/main/libraries`).
- React renderer + a Next.js page binding the UI node tree to `emw-ui` components.
- Streaming lane for sampler/retransmit (deep prebuffer + RMT), after control
  parity.
