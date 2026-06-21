# Runtime image for EMWaver Air: one Node process serving the static Next.js
# export (incl. the /air control panel, with COOP/COEP) AND the pairing relay,
# on one origin. See runtime/src/server.ts.
#
# The build (Next static export + bundled server) now runs on the CI runner,
# because the server bundles `continual-core` from the sibling `mdl` checkout
# (file:../../mdl/continual-core) which can't be reached from inside a web/-only
# Docker context. So this image just ships the prebuilt artifacts:
#   web/dist/server.mjs  (relay + static server, continual-core inlined)
#   web/out-emwaver/     (static export)
# Run `npm run build:container` before `docker build`. See deploy-emwaver-air.yml.
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    STATIC_DIR=/app/static
COPY dist/server.mjs ./server.mjs
COPY out-emwaver ./static
EXPOSE 8080
CMD ["node", "server.mjs"]
