/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  poweredByHeader: false,
  // Internal workspace packages are shipped as TypeScript source.
  transpilePackages: ["@acc/money", "@acc/db", "@acc/core"],
  // Keep native/node-only deps out of the bundle.
  serverExternalPackages: ["postgres"],
  allowedDevOrigins: ["192.168.0.114", "192.168.68.54", "192.168.0.*", "192.168.68.*", "localhost", "account.sepancorp.com"],
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }),
  },
  webpack(config, { isServer }) {
    if (!isServer) {
      // Strictly prevent server-only DB schema and drizzle-orm from ever entering client bundles.
      // Use exact-match `$` on `@acc/db$` so `@acc/db/constants` (client-safe enums) still resolves!
      config.resolve.alias = {
        ...(config.resolve.alias ?? {}),
        "@acc/db$": false,
        "@acc/db/schema$": false,
        "drizzle-orm": false,
        "drizzle-orm/pg-core": false,
      };
      // Deduplicate core client singletons (tRPC/React Query, BetterAuth, SweetAlert/money) across async chunks (T6-3)
      if (config.optimization?.splitChunks && typeof config.optimization.splitChunks === "object") {
        config.optimization.splitChunks.cacheGroups = {
          ...(config.optimization.splitChunks.cacheGroups ?? {}),
          trpcQueryShared: {
            name: "shared-trpc-query",
            test: /[\\/](node_modules[\\/](@tanstack[\\/]react-query|@trpc[\\/]|superjson)|src[\\/]lib[\\/]trpc)/,
            chunks: "all",
            priority: 40,
            enforce: true,
          },
          authClientShared: {
            name: "shared-auth-client",
            test: /[\\/](node_modules[\\/]better-auth|src[\\/]lib[\\/]auth-client)/,
            chunks: "all",
            priority: 38,
            enforce: true,
          },
          uiCoreShared: {
            name: "shared-ui-core",
            test: /[\\/](node_modules[\\/]sweetalert2|packages[\\/]money|src[\\/]lib[\\/](confirm|format|labels))/,
            chunks: "all",
            priority: 35,
            enforce: true,
          },
        };
      }
    }
    return config;
  },
  async headers() {
    const isDev = process.env.NODE_ENV !== "production";
    const csp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join("; ");

    return [
      {
        source: "/:path*",
        headers: [
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
    ];
  },
};

export default nextConfig;
