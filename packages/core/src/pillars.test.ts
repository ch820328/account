import { describe, expect, it } from "vitest";
import {
  formatLocalDateIso,
  getCreditStatementCycleOptions,
  getPillarColor,
  getPillarSortIndex,
  isAutoCalculatedBudgetCategory,
  isOtherCategory,
  parseTargetMonths,
  stripCategoryIcon,
} from "./pillars";

describe("pillars & shared domain helpers", () => {
  it("strips leading emoji icons from category names", () => {
    expect(stripCategoryIcon("🍱 食")).toBe("食");
    expect(stripCategoryIcon("🏥 醫療保險")).toBe("醫療保險");
    expect(stripCategoryIcon("無圖示分類")).toBe("無圖示分類");
    expect(stripCategoryIcon("  🚗  行  ")).toBe("行");
  });

  it("identifies catch-all other categories", () => {
    expect(isOtherCategory("📦 其他")).toBe(true);
    expect(isOtherCategory("其他")).toBe(true);
    expect(isOtherCategory("Other Expenses")).toBe(true);
    expect(isOtherCategory("🍱 食")).toBe(false);
  });

  it("sorts known pillars first, custom categories at 500, and 其他 at 900", () => {
    expect(getPillarSortIndex("🍱 食")).toBe(0);
    expect(getPillarSortIndex("🏥 醫療保險")).toBe(7);
    expect(getPillarSortIndex("🏦 貸款")).toBe(8);
    expect(getPillarSortIndex("🧾 稅費")).toBe(9);
    expect(getPillarSortIndex("自訂大類")).toBe(500);
    expect(getPillarSortIndex("📦 其他")).toBe(900);
    expect(getPillarSortIndex("自訂大類")).toBeLessThan(getPillarSortIndex("其他"));
  });

  it("returns canonical colors and auto-calculated budget flags", () => {
    expect(getPillarColor("🍱 食")).toBe("#f97316");
    expect(getPillarColor("自訂大類")).toBe("#94a3b8");

    expect(isAutoCalculatedBudgetCategory("🧾 稅費")).toBe(true);
    expect(isAutoCalculatedBudgetCategory("🏦 貸款")).toBe(true);
    expect(isAutoCalculatedBudgetCategory("🏥 醫療保險")).toBe(true);
    expect(isAutoCalculatedBudgetCategory("🏠 住")).toBe(false);
  });

  it("parses, deduplicates, and sorts targetMonths cleanly", () => {
    expect(parseTargetMonths("11, 5, 2, 5, 13, 0, abc")).toEqual([2, 5, 11]);
    expect(parseTargetMonths("")).toEqual([]);
    expect(parseTargetMonths("", { fallbackAllMonths: true })).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(parseTargetMonths(null, { fallbackAllMonths: true })).toHaveLength(12);
  });

  it("does not misclassify compound names like 住院醫療 or 零食 as single-char pillars", () => {
    expect(getPillarSortIndex("住院醫療")).toBe(500);
    expect(getPillarColor("住院醫療")).toBe("#94a3b8");
    expect(getPillarSortIndex("零食點心")).toBe(500);
    expect(getPillarSortIndex("食 (外食)")).toBe(0);
  });

  it("formats local ISO dates cleanly without shifting pure YYYY-MM-DD strings", () => {
    expect(formatLocalDateIso(new Date(2026, 8, 5))).toBe("2026-09-05");
    expect(formatLocalDateIso("2026-09-05")).toBe("2026-09-05");
    expect(formatLocalDateIso("2026-02-31")).toBe("");
    expect(formatLocalDateIso("invalid-date")).toBe("");
  });

  it("computes credit card statement cycle options around billing day", () => {
    const beforeBilling = getCreditStatementCycleOptions("2026-10-08", 10);
    expect(beforeBilling.defaultKey).toBe("2026-10");
    expect(beforeBilling.options.map((o) => o.key)).toEqual(["2026-09", "2026-10", "2026-11"]);

    const afterBilling = getCreditStatementCycleOptions("2026-10-15", 10);
    expect(afterBilling.defaultKey).toBe("2026-11");
    expect(afterBilling.options.map((o) => o.key)).toEqual(["2026-10", "2026-11", "2026-12"]);
  });
});
