# Runtime image for emwaver.ai: one Node process serving the static Next.js
# export and the IR API on a single origin. See runtime/src/server.ts.
#
# The process is stateless — no database, no session store, no user files, no
# pairing state — so it can run any number of replicas.
#
# The build runs before `docker build`, on the machine or CI runner that has the
# repo checked out; this image just ships the artifacts:
#   web/dist/server.mjs  (site server + IR API, bundled)
#   web/out-emwaver/     (static export)
# Run `npm run build:container` first.
FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    STATIC_DIR=/app/static
# IR_SERVICE_URL points at the IrpTransmogrifier sidecar. Without it, IRDB
# browsing still works (it only needs the public CDN) and render/decode answer
# 503 rather than failing.
COPY dist/server.mjs ./server.mjs
COPY out-emwaver ./static
EXPOSE 8080
CMD ["node", "server.mjs"]
