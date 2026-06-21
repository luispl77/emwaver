# EMWaver web app container: one Node process serving the static Next.js export
# (incl. the /air control panel, with COOP/COEP) AND the pairing relay, on one
# origin. Build context is web/. See runtime/src/server.ts.

# ---- build stage: Next static export + bundled server ----
FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Produces out-emwaver/ (static export) and dist/server.mjs (relay+static server)
RUN npm run build:container

# ---- runtime stage: just Node + the bundle + static files ----
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    STATIC_DIR=/app/static
COPY --from=builder /app/dist/server.mjs ./server.mjs
COPY --from=builder /app/out-emwaver ./static
EXPOSE 8080
CMD ["node", "server.mjs"]
