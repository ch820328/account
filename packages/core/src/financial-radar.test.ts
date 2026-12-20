import { describe, expect, it } from "vitest";
import {
  daysUntilDayOfMonth,
  detectSubscriptionPriceHikes,
  evaluateRadarCategoryBudgets,
} from "./financial-radar";

describe("financial-radar helpers", () => {
  it("computes daysUntilDayOfMonth across month wrap", () => {
    expect(daysUntilDayOfMonth(10, 12, 30)).toBe(2);
    expect(daysUntilDayOfMonth(12, 12, 30)).toBe(0);
    expect(daysUntilDayOfMonth(29, 2, 30)).toBe(3);
  });

  it("detects recurring subscription price hikes > 5% and >= NT$10", () => {
    const alerts = detectSubscriptionPriceHikes([
      { merchantKey: "Netflix", occurredAt: "2026-10-15", amountMinor: 39000n },
      { merchantKey: "Netflix", occurredAt: "2026-11-15", amountMinor: 46000n },
      { merchantKey: "Spotify", occurredAt: "2026-10-15", amountMinor: 14900n },
      { merchantKey: "Spotify", occurredAt: "2026-11-15", amountMinor: 14900n },
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.title).toContain("Netflix");
    expect(alerts[0]!.detail).toContain("+17.9%");
  });

  it("uses authoritative schedule for auto-calculated categories and ignores stale category_budgets cache", () => {
    const cats = [
      { id: "cat-med", name: "🏥 醫療保險", parentId: null },
      { id: "cat-food", name: "🍱 食", parentId: null },
      { id: "cat-dining", name: "外食", parentId: "cat-food" },
    ];
    const alerts = evaluateRadarCategoryBudgets({
      currentMonthKey: "2027-08",
      acctMonth: 8,
      cats,
      budgets: [
        // Stale cached medical row (0n in Aug via old override) should be ignored in favor of autoCatMonthBudgetByRootId
        {
          categoryId: "cat-med",
          amountMinor: 20_000_000n,
          monthlyOverridesJson: JSON.stringify({ "8": { source: "salary", amountMinor: "100000" } }),
        },
        // Explicit child category budget for 外食: 12,000/yr -> 1,000/mo, spent 1,200 -> 120% danger
        {
          categoryId: "cat-dining",
          amountMinor: 1_200_000n,
          monthlyOverridesJson: null,
        },
      ],
      spentByCatId: new Map([
        ["cat-med", 3_500_000n], // 35,000 spent vs 40,352 authoritative budget -> 86.7% warn (not 3500% from stale 1,000 override!)
        ["cat-dining", 120_000n],
      ]),
      childrenByParent: new Map([["cat-food", ["cat-dining"]]]),
      catById: new Map(cats.map((c) => [c.id, c])),
      autoCatMonthBudgetByRootId: new Map([["cat-med", 4_035_200n]]),
    });

    expect(alerts).toHaveLength(2);
    const medAlert = alerts.find((a) => a.title.includes("醫療保險"))!;
    expect(medAlert.severity).toBe("warn");
    expect(medAlert.title).toContain("87%");

    const diningAlert = alerts.find((a) => a.title.includes("外食"))!;
    expect(diningAlert.severity).toBe("danger");
    expect(diningAlert.title).toContain("120%");
  });
});
