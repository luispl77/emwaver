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
- **App → device (command):** command lane = NUL-padded ASCII CLI text, e.g.
  `gpio high 2`, parsed exactly as `command_registry.c` does.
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
# One-shot end-to-end bench (relay + mock device + app in one process)
node src/bench.ts

# Or run the pieces separately:
PORT=3922 node src/relay.ts                          # terminal 1: relay
RELAY_URL=ws://127.0.0.1:3922 node src/mock-device.ts # terminal 2: software Air
#   then point an AppClient (or the web app) at ws://127.0.0.1:3922
```

## Layout

| File | Role |
| --- | --- |
| `src/protocol.ts` | SysEx superframe codec, command/response framing (shared) |
| `src/relay.ts` | Pairing relay (reference implementation; prod = Durable Object) |
| `src/mock-device.ts` | Software EMWaver Air — GPIO model, for hardware-free dev |
| `src/app-client.ts` | App-side transport (browser + Node), request/response |
| `src/bench.ts` | End-to-end blink round-trip with assertions |

## Next

- Firmware `air_transport.c`: dial the relay with `esp_websocket_client`, feed
  the same command queue the LAN transport feeds (`esp/main/libraries`).
- Browser runtime: run the canonical `.emw` engine and drive `AppClient`.
- Streaming lane for sampler/retransmit (deep prebuffer + RMT), after control
  parity.
