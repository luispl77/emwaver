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

The repository workflow `.github/workflows/deploy-emwaver-ai-site.yml` (`Deploy emwaver.ai site`) builds this app from `web/` and uploads `web/out-emwaver` to the Azure Storage static website that serves `emwaver.ai`.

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

> Not yet wired: the deploy/CI plumbing to make `continual-core` resolve inside
> the `web/` Docker build context. See the platform plan.
