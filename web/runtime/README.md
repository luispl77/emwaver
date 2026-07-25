# emwaver.ai runtime

The Node half of emwaver.ai: a static file server, the IR API, and nothing else.

The pairing relay, the wire-protocol client, the account/files/signals handlers
and the hardware-free bench are gone. The product is the iOS and Android apps
talking to a board over USB-MIDI, so there is no browser client to serve a
protocol to and nothing that needs a server in the middle. The process holds no
state — no database, no session, no user volume — and can run any number of
replicas.

## Layout

```
runtime/src/
  server.ts        container entrypoint (PORT, HOST, STATIC_DIR)
  site-server.ts   static export + /api/ir/* + /healthz
  server-env.ts    IR_SERVICE_URL, the only setting left
  ir/              the IR API
```

## The IR API

Two upstreams, behind one origin.

**IRDB** — the crowd-sourced remote database, read over the jsDelivr CDN. Needs
no sidecar and no credentials.

```
GET /api/ir/brands                        -> { brands: [...] }
GET /api/ir/brands/:brand/devices         -> { deviceTypes: [...] }
GET /api/ir/codes?brand=&type=[&device=&sub=]
      with device/sub -> { codes: [...] }
      without         -> { files: [...] }
```

**IrpTransmogrifier** — the Java sidecar in `ir-service/`, which turns a
protocol code into a microsecond pulse train and back. Internal-network only,
reached through `IR_SERVICE_URL`; the phone apps never see it.

```
POST /api/ir/render  { protocol, params:{D,S,F} }
        -> { frequencyHz, introUs, repeatUs, endingUs, repeatCount }
POST /api/ir/decode  { frequencyHz?, timingsUs[] } -> { protocol, params }
GET  /api/ir/health  -> { available }
```

When `IR_SERVICE_URL` is unset or the sidecar is unreachable, render and decode
answer 503 rather than erroring, and IRDB browsing keeps working. That matters:
browsing and importing a remote is the common path, and it should not depend on
the sidecar being up.

## Build and run

```sh
npm run build:container   # static export + dist/server.mjs
STATIC_DIR=out-emwaver PORT=3300 node dist/server.mjs
```
