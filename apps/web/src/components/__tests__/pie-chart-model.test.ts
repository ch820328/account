import { describe, expect, it } from "vitest";
import {
  buildUnifiedGroups,
  computePieChartIncomeMetrics,
  toMinor,
  type BudgetGroupLike,
  type ParentCategoryGroup,
} from "../pie-chart-model";

describe("pie-chart-model", () => {
  it("converts major amounts to bigint minor units respecting currency exponent", () => {
    expect(toMinor(1500, "TWD")).toBe(150000n);
    expect(toMinor(1500, "JPY")).toBe(1500n);
    expect(toMinor(12.34, "USD")).toBe(1234n);
  });

  it("orders groups in 3 tiers (budgeted with spend -> budgeted $0 spend -> unbudgeted) and computes annual headroom", () => {
    const data: ParentCategoryGroup[] = [
      {
        parentName: "🎁 非預期",
        parentId: "cat-unexp",
        items: [{ name: "雜費", value: 3000, categoryId: "sub-unexp" }],
      },
      {
        parentName: "🍔 食",
        parentId: "cat-food",
        items: [
          { name: "外食", value: 5000, categoryId: "sub-dine" },
          { name: "食材", value: 2000, categoryId: "sub-groc" },
        ],
      },
    ];

    const budgetMapByName: Record<string, string> = {
      "🍔 食": "6000",
      "🚗 行": "5000",
    };
    const budgetGroups: BudgetGroupLike[] = [
      {
        parentId: "cat-food",
        parentName: "🍔 食",
        selectedMonthExpectedMinor: 6000n,
        salaryAnnualBudgetMinor: 120000n,
        ytdActualMinor: 17000n, // prior months 10000 + current month 7000
      },
      {
        parentId: "cat-travel",
        parentName: "🚗 行",
        selectedMonthExpectedMinor: 5000n,
        salaryAnnualBudgetMinor: 60000n,
        ytdActualMinor: 0n,
      },
    ];

    const { groups, grandTotal } = buildUnifiedGroups(data, budgetMapByName, {}, budgetGroups, 1);

    expect(grandTotal).toBe(10000);
    // Tier 0: budgeted with spend ("食"), Tier 1: budgeted $0 spend ("行"), Tier 2: unbudgeted ("非預期")
    expect(groups.map((g) => g.parentName)).toEqual(["食", "行", "非預期"]);

    const food = groups[0]!;
    expect(food.parentTotal).toBe(7000);
    expect(food.budgetMajor).toBe(6000);
    // Annual budget 120,000 - prior 10,000 - monthly budget 6,000 = 104,000
    expect(food.ownAnnualHeadroomMajor).toBe(104000);
    expect(food.annualRemainingAfterMajor).toBe(103000);
  });

  it("does not inject any hardcoded fallback salary when a month has no recorded income", () => {
    const metrics = computePieChartIncomeMetrics({
      incomeMinor: 0n,
      actualIncomeMinor: 0n,
      grandTotal: 45000,
      divisor: 100,
    });

    expect(metrics.hasRecordedIncome).toBe(false);
    expect(metrics.effectiveIncomeMajor).toBe(0);
    expect(metrics.surplusMajor).toBe(-45000);
    expect(metrics.hasSurplus).toBe(false);
    expect(metrics.deficitMajor).toBe(45000);
    expect(metrics.savingsRate).toBeNull();
  });

  it("computes surplus and savings rate accurately from recorded income", () => {
    const metrics = computePieChartIncomeMetrics({
      incomeMinor: 20000000n, // 200,000
      actualIncomeMinor: 0n,
      grandTotal: 80000,
      divisor: 100,
    });

    expect(metrics.hasRecordedIncome).toBe(true);
    expect(metrics.effectiveIncomeMajor).toBe(200000);
    expect(metrics.surplusMajor).toBe(120000);
    expect(metrics.hasSurplus).toBe(true);
    expect(metrics.deficitMajor).toBe(0);
    expect(metrics.savingsRate).toBeCloseTo(60);
  });
});
