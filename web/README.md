# EMWaver Web

This static Next.js app owns the public EMWaver product surface for `emwaver.ai`.

## Development

```bash
npm ci
npm run dev
npm run build:static-sites
npm run start
```

Local dev URL: `http://localhost:3300/`

The static export is deployed at the domain root for `emwaver.ai`. Internal links should use root-relative paths such as `/build/...`, not older `/emwaver/...` compatibility prefixes.

## Deployment

`emwaver.ai` is served from the **Hetzner VPS** (`continualmi-prod-hel1`) by a
single Node process serving the static export (`out-emwaver/`), behind Caddy +
Cloudflare. It serves no API: the IR endpoints at `/api/ir/*` were removed on
2026-08-10 when the apps moved to bundled remote codes rendered on-device.

**Dockerless since 2026-08-09.** One command from the dev box:

```sh
scripts/deploy/deploy-release.sh
```

It builds pushed `origin/main` in a dedicated worktree, rsyncs the release,
atomically flips `/opt/continualmi/emwaver-releases/current`, restarts
`emwaver.service` (port 3002), health-checks, and rolls back on failure. About
**24 s** for a content change; the whole runtime is one 16 KB esbuild bundle with
no `node_modules`. Rollback is repointing the symlink and restarting.

The old path — `.github/workflows/build-emwaver-web.yml` → GHCR → `docker compose
pull` — is **dormant**. The image was 515 MB, and this box cannot push to GHCR, so
every deploy shipped that over ssh. Full detail, including the ufw rule that Caddy
needs to reach a host process, is in the `deploy-emwaver-ai-site` skill.

The Azure Container App path was retired 2026-07-06.

Download buttons point to GitHub Release assets under `releases/latest/download` instead of serving binary installers from the static site. GitHub resolves this against the release marked **Latest**, not merely the newest tag; public release tags should use bare SemVer such as `1.0.2`.

## Auth & accounts (shared Continual database)

EMWaver is the second product on the Continual platform, so it reuses the shared
`core.users` / wallet / credit tables through the `continual-core` package
(`file:../../mdl/continual-core`) rather than owning its own. Users sign in with
**standalone Firebase login** against the *same Firebase project as Continual*,
so an identity resolves to the same `core.users` row on both products and the
credit balance is shared.

The auth/account API is served by the Node relay server (`runtime/src/`) so the
`/air` page and the API share one origin (cookies work without CORS):

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/runtime-config` | GET | Public Firebase config + `authEnabled`/`authRequired` for the client (the static bundle has no build-time env) |
| `/api/auth/firebase` | POST | Verify a Firebase ID token, upsert `core.users`, set the `emwaver_session` cookie |
| `/api/auth/signout` | POST | Clear the session cookie |
| `/api/session` | GET | Current signed-in user (or `null`) |
| `/api/wallet` | GET | Wallet summary + EMWaver entitlement (credits), requires session |

The account UI lives in `SiteHeader` (sign-in button → Firebase Google popup →
account menu with credits + sign out). Client modules: `lib/emwaver/clientAuth.ts`,
`components/emwaver/useEmwaverSession.ts`, `components/emwaver/AccountControls.tsx`.
It activates only where `/api/runtime-config` is reachable with a Firebase config,
so it stays hidden on the plain static deploy. The relay serves the marketing
pages with `COOP: same-origin-allow-popups` (so the sign-in popup works) but keeps
`/air` on strict `same-origin` + `require-corp` for its SharedArrayBuffer worker.

Server modules: `runtime/src/db/core.ts` (continual-core runtime),
`runtime/src/auth/firebase.ts` (ID-token verify), `runtime/src/auth/session.ts`
(HMAC `emwaver_session` cookie), `runtime/src/auth/http.ts` (route dispatch).

### Required env (Node server only)

| Var | Notes |
|-----|-------|
| `DATABASE_URL` | Shared Continual Postgres (same instance as `mdl`) |
| `PGSSLMODE` / `PGSSL_REJECT_UNAUTHORIZED` | Optional SSL overrides |
| `FIREBASE_ADMIN_JSON_B64` *or* `FIREBASE_SERVICE_ACCOUNT_JSON` *or* (`FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`) | Firebase admin creds (same project as Continual) |
| `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` | Public Firebase web config served via `/api/runtime-config`; all four are required for sign-in to activate |
| `EMWAVER_SESSION_SECRET` | HMAC secret for the session cookie (EMWaver-specific) |
| `EMWAVER_SESSION_MAX_AGE_SECONDS` | Optional, default 30 days |
| `EMWAVER_AUTH_REQUIRED` | Optional, default `false` (bench flows work without a DB) |
| `MGPT_GENERATION_BACKEND_URL` + `MGPT_GENERATION_BACKEND_SECRET` | MGPT inference backend for the `/api/agent` AI agent (same OpenAI-compatible backend `mdl` uses). EMWaver calls it first-party with the shared secret and bills the signed-in user via `debitUsageCredits`. Agent returns 503 if unset. |
| `EMWAVER_AGENT_SYSTEM_PROMPT` | Optional system-prompt override for the agent (keeps any proprietary prompt out of the repo) |
| `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` + `STRIPE_CARRIER_PRICE_ID` | Carrier store (`/api/store/*`). All three are required for checkout to activate; absent, the Buy button stays "coming soon". |
| `STRIPE_SHIPPING_COUNTRIES` | Optional CSV of ISO country codes the Carrier ships to (default: a curated set). |
| `STRIPE_TAX_ENABLED` | Optional, default `true`. Stripe Tax must be enabled in the dashboard or Checkout creation will 400 — set `false` to skip tax. |

## Carrier store (Stripe)

The one EMWaver hardware SKU we can sell + ship today — the **EMWaver Carrier**
(a bare expansion board) — checks out through Stripe. This is deliberately
separate from the Continual subscription/credit billing on the society site: a
board is a **physical good** (shipped, taxed), not a wallet grant, so it lives in
its own `emwaver` schema and never touches `core.wallet_*`. The Stripe primitives
are ported from `mdl/lib/stripe.ts`, minus subscriptions/credits.

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/store/config` | GET | `{ available }` so the static Buy button self-activates only where the relay + Stripe are configured (no secrets) |
| `/api/store/checkout` | POST | Create a Stripe Checkout Session (`mode=payment`, shipping + tax), record a pending order, return `{ url }` |
| `/api/store/webhook` | POST | Stripe-signed, **raw body**; on `checkout.session.completed` marks the order paid. De-duplicated via `emwaver.stripe_webhook_events` |

Order data lands in `emwaver.orders` (nullable `owner_uid` — guest checkout is
allowed; a signed-in user is recorded via `client_reference_id`). Server modules:
`runtime/src/store/stripe.ts`, `runtime/src/store/http.ts`, `runtime/src/db/orders.ts`;
client card: `components/emwaver/CarrierPurchase.tsx`.

Dashboard setup (one-time, outside the repo): create the **EMWaver Carrier**
Product + one-time Price, point a webhook at `/api/store/webhook` for
`checkout.session.completed`, and enable Stripe Tax. Because `/device` is served
from the **static** `emwaver.ai` deploy (no relay), the live Buy button only
appears where `/api/store/*` is reachable — same self-activation rule as sign-in.

> Not yet wired: the deploy/CI plumbing to make `continual-core` resolve inside
> the `web/` Docker build context. See the platform plan.
