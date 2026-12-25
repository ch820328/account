/**
 * Reusable Post-Deployment Verification Suite for Accounting Production / Staging
 *
 * Usage:
 *   BASE_URL=https://account.sepancorp.com pnpm --filter @acc/web post-deploy-check
 *
 * Non-destructive checks:
 *   1. /api/health DB status, no-store cache header, failed/stale background jobs
 *   2. /robots.txt crawler disallow rule
 *   3. /manifest.webmanifest JSON validity, PNG icons (192/512/180), updated shortcuts
 *   4. Security headers (HSTS, CSP, X-Content-Type-Options, X-Frame-Options, no X-Powered-By)
 *   5. All 14 routes (13 protected routes -> 307 /login?returnTo=..., /login -> 200)
 *   6. Unauthenticated API boundaries (tRPC + /api/quick-entry reject with 401)
 *   7. Live client JS chunk scan (0 Drizzle/pgTable/PII/hardcoded personal data leaks)
 */

interface CheckResult {
  name: string;
  status: "PASS" | "WARN" | "FAIL";
  detail: string;
}

const PROTECTED_ROUTES = [
  "/",
  "/entry",
  "/transactions",
  "/allowance",
  "/einvoices",
  "/budgets",
  "/budgets?tab=envelopes",
  "/payroll",
  "/tax",
  "/accounts",
  "/reports",
  "/categories",
  "/settings",
] as const;

const FORBIDDEN_MARKERS = [
  "drizzle-orm",
  "pgTable(",
  "ALERT_WEBHOOK_URL",
  "Google SWE",
  "google_swe",
  'placeholder:"sepan"',
  "77,036",
  "170,200",
  "日立冰箱",
  "升降書桌",
] as const;

async function main() {
  const baseUrl = (process.env.BASE_URL ?? "https://account.sepancorp.com").replace(/\/$/, "");
  const results: CheckResult[] = [];
  const push = (name: string, status: CheckResult["status"], detail: string) =>
    results.push({ name, status, detail });

  console.log(`\n🔍 Running post-deploy checks against ${baseUrl}\n`);

  // 1. /api/health
  try {
    const res = await fetch(`${baseUrl}/api/health`, { redirect: "manual" });
    const cc = res.headers.get("cache-control") ?? "";
    const body = (await res.json()) as {
      status?: string;
      db?: string;
      failedJobs?: string[];
      staleJobs?: string[];
      jobs?: Record<string, { status: string; ranAt: string }>;
    };
    const noStoreOk = cc.includes("no-store");
    if (body.db !== "connected") {
      push("Health API (/api/health)", "FAIL", `DB not connected: ${JSON.stringify(body)}`);
    } else if (!noStoreOk) {
      push("Health API (/api/health)", "FAIL", `Missing no-store header: ${cc}`);
    } else if ((body.failedJobs?.length ?? 0) > 0) {
      push("Health API (/api/health)", "FAIL", `Failed jobs: ${body.failedJobs!.join(", ")}`);
    } else if ((body.staleJobs?.length ?? 0) > 0) {
      push(
        "Health API (/api/health)",
        "WARN",
        `status=${body.status}, db=connected, staleJobs=[${body.staleJobs!.join(", ")}]`,
      );
    } else {
      const jobCount = Object.keys(body.jobs ?? {}).length;
      push("Health API (/api/health)", "PASS", `status=${body.status}, db=connected, ${jobCount} jobs healthy`);
    }
  } catch (err) {
    push("Health API (/api/health)", "FAIL", String(err));
  }

  // 2. /robots.txt
  try {
    const res = await fetch(`${baseUrl}/robots.txt`);
    const text = await res.text();
    if (res.status === 200 && text.includes("Disallow: /")) {
      push("Robots.txt", "PASS", "200 OK with Disallow: /");
    } else {
      push("Robots.txt", "FAIL", `Unexpected status=${res.status}, body=${text.slice(0, 80)}`);
    }
  } catch (err) {
    push("Robots.txt", "FAIL", String(err));
  }

  // 3. PWA Manifest & PNG Icons
  try {
    const res = await fetch(`${baseUrl}/manifest.webmanifest`);
    const manifest = (await res.json()) as {
      icons?: Array<{ src: string; sizes?: string; type?: string }>;
      shortcuts?: Array<{ url: string }>;
    };
    const hasPng192 = manifest.icons?.some((i) => i.src.endsWith("icon-192.png") && i.type === "image/png");
    const hasPng512 = manifest.icons?.some((i) => i.src.endsWith("icon-512.png") && i.type === "image/png");
    const hasOldNetWorthShortcut = manifest.shortcuts?.some((s) => s.url === "/net-worth");
    const iconChecks = await Promise.all(
      ["/icons/icon-192.png", "/icons/icon-512.png", "/icons/apple-touch-icon.png"].map(async (p) => {
        const r = await fetch(`${baseUrl}${p}`);
        return { p, status: r.status, ct: r.headers.get("content-type") ?? "" };
      }),
    );
    const badIcons = iconChecks.filter((c) => c.status !== 200 || !c.ct.includes("image/png"));
    if (res.status === 200 && hasPng192 && hasPng512 && !hasOldNetWorthShortcut && badIcons.length === 0) {
      push("PWA Manifest & PNG Icons", "PASS", "192/512/180 PNG icons 200 OK; shortcuts updated");
    } else {
      push(
        "PWA Manifest & PNG Icons",
        "FAIL",
        `png192=${hasPng192} png512=${hasPng512} oldShortcut=${hasOldNetWorthShortcut} badIcons=${JSON.stringify(badIcons)}`,
      );
    }
  } catch (err) {
    push("PWA Manifest & PNG Icons", "FAIL", String(err));
  }

  // 4. Security Headers & Protected Route Middleware (13 routes)
  let headerSample: Headers | null = null;
  const routeFailures: string[] = [];
  for (const route of PROTECTED_ROUTES) {
    const res = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
    if (!headerSample && route === "/budgets") headerSample = res.headers;
    const loc = res.headers.get("location") ?? "";
    const cc = res.headers.get("cache-control") ?? "";
    if (res.status !== 307 || !loc.startsWith("/login") || !cc.includes("no-store")) {
      routeFailures.push(`${route} -> status=${res.status} loc=${loc} cc=${cc}`);
    }
  }
  if (routeFailures.length === 0) {
    push("Protected Routes Middleware (13 routes)", "PASS", "All 13 routes 307 -> /login with private, no-store");
  } else {
    push("Protected Routes Middleware (13 routes)", "FAIL", routeFailures.join("; "));
  }

  if (headerSample) {
    const missing: string[] = [];
    if (!headerSample.get("strict-transport-security")) missing.push("Strict-Transport-Security");
    if (headerSample.get("x-content-type-options") !== "nosniff") missing.push("X-Content-Type-Options");
    if (headerSample.get("x-frame-options") !== "SAMEORIGIN") missing.push("X-Frame-Options");
    if (!headerSample.get("content-security-policy")) missing.push("Content-Security-Policy");
    if (headerSample.get("x-powered-by")) missing.push(`X-Powered-By present (${headerSample.get("x-powered-by")})`);
    if (missing.length === 0) {
      push("Security Headers", "PASS", "HSTS, CSP, nosniff, SAMEORIGIN active; X-Powered-By removed");
    } else {
      push("Security Headers", "FAIL", `Issues: ${missing.join(", ")}`);
    }
  }

  // 5. /login page + Live Client JS Bundle Security Scan
  try {
    const res = await fetch(`${baseUrl}/login`);
    const html = await res.text();
    const hasH1 = /<h1[\s>]/i.test(html);
    const chunkUrls = Array.from(
      new Set(Array.from(html.matchAll(/\/_next\/static\/chunks\/[^"'\\]+\.js/g), (m) => m[0])),
    );
    const leakHits: string[] = [];
    for (const pat of FORBIDDEN_MARKERS) {
      if (html.includes(pat)) leakHits.push(`/login HTML matched ${pat}`);
    }
    for (const chunkPath of chunkUrls) {
      const cRes = await fetch(`${baseUrl}${chunkPath}`);
      if (cRes.status !== 200) {
        leakHits.push(`${chunkPath} returned ${cRes.status}`);
        continue;
      }
      const js = await cRes.text();
      for (const pat of FORBIDDEN_MARKERS) {
        if (js.includes(pat)) leakHits.push(`${chunkPath} matched ${pat}`);
      }
    }
    if (res.status === 200 && hasH1 && leakHits.length === 0) {
      push(
        "Login Page & Live JS Chunk Audit",
        "PASS",
        `200 OK, <h1> present, scanned ${chunkUrls.length} live JS chunks (0 leaks)`,
      );
    } else {
      push(
        "Login Page & Live JS Chunk Audit",
        "FAIL",
        `status=${res.status}, hasH1=${hasH1}, leaks=${JSON.stringify(leakHits)}`,
      );
    }
  } catch (err) {
    push("Login Page & Live JS Chunk Audit", "FAIL", String(err));
  }

  // 6. Unauthenticated API Boundaries (tRPC + Quick-Entry)
  try {
    const [trpcRes, qeRes] = await Promise.all([
      fetch(`${baseUrl}/api/trpc/accounts.list`),
      fetch(`${baseUrl}/api/quick-entry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ amount: "100", note: "unauth-probe" }),
      }),
    ]);
    if (trpcRes.status === 401 && qeRes.status === 401) {
      push("Unauthenticated API Guards", "PASS", "tRPC accounts.list=401, POST /api/quick-entry=401");
    } else {
      push("Unauthenticated API Guards", "FAIL", `trpc=${trpcRes.status}, quick-entry=${qeRes.status}`);
    }
  } catch (err) {
    push("Unauthenticated API Guards", "FAIL", String(err));
  }

  console.table(results);
  const failed = results.filter((r) => r.status === "FAIL");
  const warned = results.filter((r) => r.status === "WARN");
  console.log(
    `\nSummary: ${results.length - failed.length - warned.length} PASS, ${warned.length} WARN, ${failed.length} FAIL\n`,
  );
  if (failed.length > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
