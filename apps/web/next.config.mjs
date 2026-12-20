/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // Internal workspace packages are shipped as TypeScript source.
  transpilePackages: ["@acc/money", "@acc/db", "@acc/core"],
  // Keep native/node-only deps out of the bundle.
  serverExternalPackages: ["postgres"],
  allowedDevOrigins: ["192.168.0.114", "192.168.68.54", "192.168.0.*", "192.168.68.*", "localhost", "account.sepancorp.com"],
  env: {
    NEXT_PUBLIC_BUILD_TIME: new Date().toLocaleString("zh-TW", { timeZone: "Asia/Taipei" }),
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
