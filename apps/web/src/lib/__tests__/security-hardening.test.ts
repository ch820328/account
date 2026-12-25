import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { sanitizeReturnTo } from "../auth-redirect";
import { evaluateJobHealth } from "../health-sla";
import { isLiabilityType } from "../labels";

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "server" || entry.name === "api" || entry.name === "__tests__") continue;
      out.push(...walkTsFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  return out;
}

describe("T1 security hardening", () => {
  it("sanitizes returnTo paths and rejects open redirects", () => {
    expect(sanitizeReturnTo(null)).toBe("/");
    expect(sanitizeReturnTo("/budgets?tab=categories")).toBe("/budgets?tab=categories");
    expect(sanitizeReturnTo("https://evil.example/phish")).toBe("/");
    expect(sanitizeReturnTo("//evil.example")).toBe("/");
    expect(sanitizeReturnTo("/\\evil.example")).toBe("/");
    expect(sanitizeReturnTo("/login?returnTo=/")).toBe("/");
    expect(sanitizeReturnTo("/api/health")).toBe("/");
  });

  it("prevents client code from importing @acc/db schema or drizzle-orm", () => {
    const srcDir = path.resolve(__dirname, "../..");
    const clientFiles = walkTsFiles(srcDir);
    const violations: string[] = [];

    for (const file of clientFiles) {
      const content = fs.readFileSync(file, "utf8");
      if (/from\s+["']@acc\/db(?:\/schema)?["']/.test(content) || /from\s+["']drizzle-orm/.test(content)) {
        violations.push(path.relative(srcDir, file));
      }
    }

    expect(violations).toEqual([]);
  });

  it("flags stale or failed jobs as degraded in health SLA check", () => {
    const now = Date.UTC(2026, 11, 24, 12, 0, 0);
    const fresh = evaluateJobHealth(
      {
        "net-worth-snapshot": { status: "success", ranAt: new Date(now - 10 * 3600 * 1000).toISOString() },
        "fx-refresh": { status: "success", ranAt: new Date(now - 6 * 3600 * 1000).toISOString() },
      },
      now,
    );
    expect(fresh.status).toBe("ok");
    expect(fresh.staleJobs).toEqual([]);

    const stale = evaluateJobHealth(
      {
        "net-worth-snapshot": { status: "success", ranAt: new Date(now - 83 * 3600 * 1000).toISOString() },
      },
      now,
    );
    expect(stale.status).toBe("degraded");
    expect(stale.staleJobs).toEqual(["net-worth-snapshot"]);
  });

  it("ensures T2 a11y baseline: global :focus-visible, seamless 868px nav breakpoint, and <h1> on all app pages", () => {
    const appDir = path.resolve(__dirname, "../../app");
    const css = fs.readFileSync(path.join(appDir, "globals.css"), "utf8");
    expect(css).toContain(":focus-visible");
    expect(css).toMatch(/@media\s*\(max-width:\s*868px\)\s*\{\s*\.bottom-nav/);

    const pagesNeedingH1 = [
      "page.tsx",
      "login/page.tsx",
      "transactions/page.tsx",
      "accounts/page.tsx",
      "payroll/page.tsx",
      "settings/page.tsx",
      "categories/page.tsx",
      "entry/page.tsx",
      "budgets/page.tsx",
      "tax/page.tsx",
      "reports/page.tsx",
      "allowance/page.tsx",
      "einvoices/page.tsx",
    ];
    for (const rel of pagesNeedingH1) {
      const content = fs.readFileSync(path.join(appDir, rel), "utf8");
      expect(content, `Expected <h1> in ${rel}`).toMatch(/<h1[\s>]/);
    }
  });

  it("preserves @acc/db/constants resolution in next.config.mjs and keeps isLiabilityType working", () => {
    expect(isLiabilityType("credit")).toBe(true);
    expect(isLiabilityType("loan")).toBe(true);
    expect(isLiabilityType("bank")).toBe(false);

    const nextCfg = fs.readFileSync(path.resolve(__dirname, "../../../next.config.mjs"), "utf8");
    // Exact match `$` prevents shadowing `@acc/db/constants` in client webpack bundles
    expect(nextCfg).toContain('"@acc/db$": false');
    expect(nextCfg).toContain('"@acc/db/schema$": false');
    expect(nextCfg).not.toMatch(/"@acc\/db"\s*:\s*false/);
  });
});
