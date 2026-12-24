import { describe, expect, it } from "vitest";
import {
  buildMasterBudgetPoints,
  buildMonthlyPoolPoints,
  getFullMonthlySchedule,
  getLiveCategoryAllocation,
  resolveCategoryOverrides,
  resolveGroupInputAmount,
  splitMinorAcrossMonths,
  type BudgetEnvelopeGroup,
} from "../budget-pool-projection";

function makeSchedule() {
  return Array.from({ length: 12 }, (_, idx) => ({
    month: idx + 1,
    knownScheduledMinor: 0n,
    flexBudgetMinor: 1_000_000n,
    expectedBudgetMinor: 1_000_000n,
    actualMinor: 0n,
    knownItems: [] as BudgetEnvelopeGroup["monthlySchedule"][number]["knownItems"],
    actualSubItems: [] as { name: string; amountMinor: bigint }[],
  }));
}

function makeGroupFixture(overrides: Partial<BudgetEnvelopeGroup> = {}): BudgetEnvelopeGroup {
  return {
    parentId: "cat-life",
    parentName: "🏠 住",
    isAutoCalculatedBudget: false,
    annualBudgetMinor: 12_000_000n, // NT$120,000
    salaryAnnualBudgetMinor: 12_000_000n,
    monthlyOverridesJson: null,
    externalFundedAnnualMinor: 0n,
    totalKnownAllPoolsMinor: 0n,
    knownAnnualMinor: 0n,
    annualFlexMinor: 12_000_000n,
    monthlyFlexBaselineMinor: 1_000_000n,
    isKnownOverAnnualBudget: false,
    ytdActualMinor: 0n,
    upcomingKnownMinor: 0n,
    projectedYearTotalMinor: 12_000_000n,
    annualRemainingMinor: 12_000_000n,
    remainingMonthsCount: 12,
    dynamicMonthlyFlexRemainingMinor: 1_000_000n,
    knownItemsSummary: [],
    bonusFundedKnownAnnualMinor: 0n,
    bonusFundedActualMinor: 0n,
    bonusFundedItems: [],
    stockFundedKnownAnnualMinor: 0n,
    stockFundedActualMinor: 0n,
    stockFundedItems: [],
    monthlySchedule: makeSchedule(),
    selectedMonthExpectedMinor: 1_000_000n,
    selectedMonthKnownMinor: 0n,
    selectedMonthFlexMinor: 1_000_000n,
    directBudgetMinor: 12_000_000n,
    childrenBudgetSumMinor: 0n,
    effectiveBudgetMinor: 1_000_000n,
    actualMinor: 0n,
    avg3MonthMinor: 0n,
    unscheduledYtdMinor: 0n,
    unscheduledMonthMinor: 0n,
    unscheduledAvg3MonthMinor: 0n,
    unscheduledTxCount: 0,
    children: [],
    ...overrides,
  };
}

describe("budget-pool-projection helpers", () => {
  it("parses editing input amounts cleanly and falls back to stored default", () => {
    expect(resolveGroupInputAmount({}, "cat-life", 12_000_000n)).toBe(120000);
    expect(resolveGroupInputAmount({ "cat-life": " 150,000 " }, "cat-life", 12_000_000n)).toBe(150000);
    expect(resolveGroupInputAmount({ "cat-life": "-500" }, "cat-life", 12_000_000n)).toBe(0);
  });

  it("auto-populates bonus and GSU items into override months while preserving user drafts", () => {
    const g = makeGroupFixture({
      bonusFundedKnownAnnualMinor: 4_000_000n,
      stockFundedKnownAnnualMinor: 6_000_000n,
      stockFundedItems: [
        {
          id: "stk-1",
          name: "美金保單",
          icon: null,
          annualBaseMinor: 6_000_000n,
          actualBaseMinor: 0n,
          targetMonths: "10",
          fundingSource: "stock",
          isAutoTax: false,
        },
      ],
    });

    const resolved = resolveCategoryOverrides(g, 3, 4, {
      5: { source: "salary", amount: "20000" },
    });

    expect(resolved.saved[3]).toEqual({ source: "bonus", amountMinor: 4_000_000n });
    expect(resolved.saved[10]).toEqual({ source: "stock", amountMinor: 6_000_000n });
    expect(resolved.effective[5]).toEqual({ source: "salary", amountMinor: 2_000_000n });
  });

  it("merges bonus and stock scheduled bills into full 12-month schedule and builds 3-pool running balances", () => {
    const g = makeGroupFixture({
      parentId: "cat-tax",
      parentName: "🏛️ 稅費",
      annualBudgetMinor: 12_000_000n,
      bonusFundedKnownAnnualMinor: 5_000_000n,
      bonusFundedItems: [
        {
          id: "bon-1",
          name: "綜所稅",
          icon: null,
          annualBaseMinor: 5_000_000n,
          actualBaseMinor: 0n,
          targetMonths: "5",
          fundingSource: "bonus",
          isAutoTax: true,
        },
      ],
      knownAnnualMinor: 1_200_000n,
      knownItemsSummary: [
        {
          id: "sal-1",
          name: "牌照稅",
          icon: null,
          annualBaseMinor: 1_200_000n,
          allocationType: "fixed",
          targetMonths: "4",
          isAutoLoan: false,
          isAutoTax: false,
        },
      ],
    });

    const fullSched = getFullMonthlySchedule(g);
    expect(fullSched[4]!.knownScheduledMinor).toBe(5_000_000n); // May includes bonus-funded tax
    expect(fullSched[4]!.knownItems.some((it) => it.name === "綜所稅")).toBe(true);

    const monthlyPoints = buildMonthlyPoolPoints({
      targetYear: 2027,
      groups: [g],
      rsuGrants: [],
      editingInputs: {},
      annualRsuMinor: 12_000_000n,
      rsuTotalShares: 12,
      firstVestMonth: 4,
      bonusMonth: 3,
      raiseMonth: 3,
      preRaiseMonthlyNetMinor: 15_000_000n,
      postRaiseMonthlyNetMinor: 16_000_000n,
      annualBonusMinor: 20_000_000n,
    });

    expect(monthlyPoints).toHaveLength(12);
    // 2027 salary uses prior-month paycheck: March (idx 2) receives Feb salary (pre-raise 150k) + 200k bonus
    expect(monthlyPoints[2]!.salaryInMinor).toBe(15_000_000n);
    expect(monthlyPoints[2]!.bonusInMinor).toBe(20_000_000n);
    // Raise in March lands in April (idx 3)
    expect(monthlyPoints[3]!.salaryInMinor).toBe(16_000_000n);
    expect(monthlyPoints[3]!.stockInMinor).toBe(12_000_000n);
    // May (idx 4) bonus outflow = 50k tax
    expect(monthlyPoints[4]!.bonusOutMinor).toBe(5_000_000n);

    const masterPoints = buildMasterBudgetPoints({
      groups: [g],
      monthlyPoints,
      editingInputs: {},
      overrideDrafts: {},
      bonusMonth: 3,
      firstVestMonth: 4,
      raiseMonth: 3,
      preRaiseMonthlyNetMinor: 15_000_000n,
      postRaiseMonthlyNetMinor: 16_000_000n,
      annualBonusMinor: 20_000_000n,
    });

    expect(masterPoints).toHaveLength(12);
    expect(getLiveCategoryAllocation(g, 12_000_000n, { bonusMonth: 3, firstVestMonth: 4 }).poolAlloc.bonusMonths[2]).toBe(
      5_000_000n,
    );
  });

  it("distributes BigInt division remainder into the last month (plug) and preserves same-month bonus+stock", () => {
    const splits = splitMinorAcrossMonths(100n, [1, 2, 3]);
    expect(splits.map((s) => s.amountMinor)).toEqual([33n, 33n, 34n]);
    expect(splits.reduce((s, x) => s + x.amountMinor, 0n)).toBe(100n);

    // Same month (month 3) has both bonus and stock items — neither is lost
    const g = makeGroupFixture({
      bonusFundedKnownAnnualMinor: 4_000_000n,
      stockFundedKnownAnnualMinor: 6_000_000n,
      stockFundedItems: [
        {
          id: "stk-same-mo",
          name: "股票稅金",
          icon: null,
          annualBaseMinor: 6_000_000n,
          actualBaseMinor: 0n,
          targetMonths: "3",
          fundingSource: "stock",
          isAutoTax: false,
        },
      ],
    });
    const resolved = resolveCategoryOverrides(g, 3, 3);
    expect(resolved.saved[3]?.amountMinor).toBe(10_000_000n);
  });
});
