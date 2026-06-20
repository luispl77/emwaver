import type { NextConfig } from "next";

// Cross-origin isolation enables SharedArrayBuffer, which the /air control panel
// uses to run the .emw engine in a worker with a synchronous device transport.
// NOTE: `output: export` ignores headers() on build — the static host must send
// these for /air (e.g. serve.json / CDN rule). `next dev` applies them directly.
const crossOriginIsolation = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
];

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  turbopack: {
    root: __dirname,
  },
  images: {
    unoptimized: true
  },
  async headers() {
    return [
      { source: "/air", headers: crossOriginIsolation },
      { source: "/air/", headers: crossOriginIsolation },
      { source: "/air/:path*", headers: crossOriginIsolation },
      // The engine worker is loaded by the isolated /air document; it must be
      // same-origin embeddable to keep cross-origin isolation (SharedArrayBuffer).
      {
        source: "/engine-worker.js",
        headers: [
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
