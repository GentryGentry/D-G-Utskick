// Plain .mjs (not .ts) on purpose: some hosts have an old glibc where Next's native SWC cannot load,
// and a TypeScript config would then fail to load before the build even starts.
/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Cache-Control", value: "no-store" },
      ],
    }];
  },
};
export default config;
