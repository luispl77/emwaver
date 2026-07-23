# EMWaver IR service

A small **persistent** Java HTTP sidecar that wraps
[IrpTransmogrifier](https://github.com/bengtmartensson/IrpTransmogrifier) to
**render** and **decode** infrared signals for the EMWaver IR workspace.

It loads the bundled IR protocol database (`IrpProtocols.xml`, ~180 protocols)
**once at startup** and answers over HTTP using the JDK's built-in
`com.sun.net.httpserver.HttpServer` — no Spring, no servlet container — so the
runtime image stays tiny.

> **Internal only.** This service performs no auth and must live on the internal
> Docker network behind the EMWaver web app. The Node `/api/ir/*` routes are the
> only thing that should talk to it. Never bind it to a public interface.

## Endpoints

### `POST /render`

Render a protocol + parameters into microsecond timing sequences.

```jsonc
// request
{ "protocol": "NEC", "params": { "D": 1, "S": 2, "F": 3 }, "repeatCount": 1 }
```

```jsonc
// response (200)
{
  "protocol": "NEC",
  "frequencyHz": 38400,        // carrier in Hz (NEC = 38.4 kHz in the bundled DB)
  "introUs":  [9024, 4512, ...],  // unsigned microseconds; MARK first, then alternating
  "repeatUs": [],              // bundled "NEC" is the no-repeat variant (see note)
  "endingUs": [],
  "repeatCount": 1             // echoes the request; defaults to 1 if omitted
}
```

> The bundled database defines `NEC` as the "no-repeat" variant, so the entire
> frame lands in `introUs` and `repeatUs`/`endingUs` are empty. Protocols that
> carry a distinct repeat frame (e.g. `NEC1`, `RC5`) populate `repeatUs`.

- All durations are **unsigned microseconds**. The mark/space alternation always
  **starts with a mark** (even index = mark/flash, odd index = space/gap).
- Any of `introUs` / `repeatUs` / `endingUs` may be empty for a given protocol.
- Unknown protocol or invalid/out-of-domain params → **HTTP 400**
  `{"error":"..."}`.

### `POST /decode`

Best-effort recognition of a raw capture.

```jsonc
// request  (timings may be signed — negative = space — or unsigned alternating)
{ "frequencyHz": 38000, "timingsUs": [9024, 4512, 564, 564, ...] }
```

```jsonc
// response (200) — a hit
{ "protocol": "NEC", "params": { "D": 1, "S": 2, "F": 3 } }
```

```jsonc
// response (200) — nothing recognised
{ "protocol": null, "params": {} }
```

- `frequencyHz` is optional (defaults to `38000`).
- Signs on `timingsUs` are ignored (the library disposes them); a trailing odd
  sample is dropped so the sequence is whole flash/gap pairs.
- Decode is **best-effort and always HTTP 200** — a non-match returns
  `{"protocol":null,"params":{}}`. Only a malformed request body returns 400.

### `GET /healthz`

```jsonc
{ "ok": true, "protocols": 178 }   // count of protocols loaded at startup
```

## Configuration

| Env var | Default | Meaning                         |
|---------|---------|---------------------------------|
| `PORT`  | `8080`  | TCP port; always binds `0.0.0.0`|

## Build & run

Requires JDK 21 + Maven (only in CI / the Docker build stage — none is needed to
edit the source).

```bash
# Build the shaded fat jar (runs the tests too):
mvn -B package
# -> target/emwaver-ir-service.jar

# Run:
PORT=8080 java -jar target/emwaver-ir-service.jar
```

### Docker

```bash
docker build -t ghcr.io/continualmi/emwaver-ir:dev .
docker run --rm -p 8080:8080 ghcr.io/continualmi/emwaver-ir:dev

curl -s localhost:8080/healthz
curl -s localhost:8080/render \
  -H 'content-type: application/json' \
  -d '{"protocol":"NEC","params":{"D":1,"S":2,"F":3}}'
```

The image is built and pushed to `ghcr.io/continualmi/emwaver-ir` by the
`.github/workflows/build-emwaver-ir.yml` workflow (`workflow_dispatch`). Deploy is
a separate manual step on the Hetzner VPS (add the service to the internal
compose network, `docker compose pull` + `up -d`).

## Implementation notes

- **Render** uses `IrpDatabase.getProtocol(name).toIrSignal(Map<String,Long>)`
  and reads `IrSignal.getIntroInts()/getRepeatInts()/getEndingInts()` (unsigned
  µs) plus `getFrequencyWithDefault()`.
- **Decode** wraps the capture as a `ModulatedIrSequence` → intro-only `IrSignal`
  and calls `Decoder.decodeIrSignal(...)`, returning the preferred `Decode`
  (`getName()` + `getMap()`), reduced by the protocols' `prefer-over` rules.
- Pinned to `org.harctoolbox:IrpTransmogrifier:1.2.14` (latest on Maven Central).
