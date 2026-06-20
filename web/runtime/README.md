# EMWaver runtime

The link substrate for the new EMWaver Air + emwaver.ai platform: the wire
protocol, the pairing relay, and a hardware-free bench that proves a `blink.emw`
GPIO round-trip end to end.

This is the first vertical slice of the pivot described in
[`../../AGENTS.md`](../../AGENTS.md). It deliberately reuses the firmware's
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

## Next

- Firmware `air_transport.c`: dial the relay with `esp_websocket_client`, feed
  the same command queue the LAN transport feeds (`esp/main/libraries`).
- React renderer + a Next.js page binding the UI node tree to `emw-ui` components.
- Streaming lane for sampler/retransmit (deep prebuffer + RMT), after control
  parity.
