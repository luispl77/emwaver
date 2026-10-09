# EMWaver Web

This static Next.js app owns the public EMWaver product surface for `emwaver.ai`.
EMWaver is by Luís Marnoto.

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

## No accounts, no API, and the store is a link

The site is stateless. Sign-in, the shared `core.users`/wallet tables, the
`continual-core` package, the server-side Stripe carrier store and the `/api/*`
routes were all removed with the 2026-07-25 pivot and the 2026-08-10 IR API
removal. There is no database, no session cookie and no per-user volume — see
the repo `CLAUDE.md`.

The device store (2026-10-09) adds no state either. It is a Stripe Payment Link
whose URL sits in `lib/emwaver/store.ts`; `/device` shows the buy button only
when that is set. Setup and the gates before it may be set: `docs/store.md`.
