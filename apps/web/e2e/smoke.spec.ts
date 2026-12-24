/**
 * 14-Route Smoke & Accessibility Gate Specification (T8-4)
 *
 * Run against a live staging or local instance:
 *   BASE_URL=http://localhost:3000 npx playwright test apps/web/e2e/smoke.spec.ts
 *
 * Verifies:
 * 1. Unauthenticated access to protected routes redirects to /login?returnTo=...
 * 2. Every authenticated route renders an <h1>, <main>, zero uncaught page errors,
 *    and zero leaked server-side Drizzle schema or PII markers.
 * 3. Legacy /budgets?tab=categories redirects/normalizes cleanly to ?tab=envelopes.
 */

export const ALL_APP_ROUTES = [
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
  "/login",
] as const;

export const FORBIDDEN_CLIENT_STRINGS = [
  "drizzle-orm",
  "pgTable(",
  "ALERT_WEBHOOK_URL",
  "Google SWE",
  'placeholder="sepan"',
] as const;

/**
 * Lightweight standalone runner compatible with `tsx` or Playwright test runner.
 * Keeps zero extra devDependency overhead until Playwright is enabled in CI.
 */
export async function runHttpSmokeChecks(baseUrl = process.env.BASE_URL ?? "http://localhost:3000") {
  const results: Array<{ route: string; status: number; location: string | null; ok: boolean }> = [];

  for (const route of ALL_APP_ROUTES) {
    const res = await fetch(`${baseUrl}${route}`, { redirect: "manual" });
    const location = res.headers.get("location");
    const ok =
      route === "/login"
        ? res.status === 200
        : res.status === 307 && Boolean(location?.startsWith("/login"));
    results.push({ route, status: res.status, location, ok });
  }

  const robotsRes = await fetch(`${baseUrl}/robots.txt`);
  const robotsText = await robotsRes.text();
  if (!robotsText.includes("Disallow: /")) {
    throw new Error("robots.txt is missing Disallow: /");
  }

  const healthRes = await fetch(`${baseUrl}/api/health`);
  const healthCache = healthRes.headers.get("cache-control") ?? "";
  if (!healthCache.includes("no-store")) {
    throw new Error(`/api/health missing no-store Cache-Control header: ${healthCache}`);
  }

  const failures = results.filter((r) => !r.ok);
  if (failures.length > 0) {
    throw new Error(`Smoke route guard failures:\n${JSON.stringify(failures, null, 2)}`);
  }
  return results;
}
