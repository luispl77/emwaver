# emwaver.ai runtime

The Node half of emwaver.ai: a static file server, and nothing else.

The pairing relay, the wire-protocol client, the account/files/signals handlers,
the hardware-free bench and — as of 2026-08-10 — the IR API are all gone. The
product is the iOS and Android apps talking to a board over USB-MIDI, so there
is no browser client to serve a protocol to and nothing that needs a server in
the middle. The process holds no state — no database, no session, no user
volume — and can run any number of replicas.

## Layout

```
runtime/src/
  server.ts        container entrypoint (PORT, HOST, STATIC_DIR)
  site-server.ts   static export + /healthz
```

That is the whole runtime. There is no `server-env.ts` any more either — its one
setting was `IR_SERVICE_URL`.

## There is no API

emwaver.ai used to front an IR API at `/api/ir/*`: IRDB browsing over the
jsDelivr CDN, plus render/decode proxied to an IrpTransmogrifier sidecar in
`ir-service/`. It was the single network dependency the iOS and Android apps
had.

It is gone, and so is the sidecar. Remote codes are bundled in the apps and
rendered on-device, so **the apps now make no network calls at all** — which is
the point, not an accident: a local-first product that phones home for its
remote codes is only local-first until the server goes away.

The protocol timings that were sourced from IrpTransmogrifier are kept at
`docs/ir-protocols.md` and `docs/ir-protocol-vectors.json`. Those are the
reference now; do not reintroduce a service to compute what is already written
down.

## Build and run

```sh
npm run build:container   # static export + dist/server.mjs
STATIC_DIR=out-emwaver PORT=3300 node dist/server.mjs
```
