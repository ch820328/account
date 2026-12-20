import { describe, expect, it } from "vitest";
import {
  computeCategoryAnnualEnvelope,
  resolveCategoryPoolMonthlyAllocation,
} from "./category-envelopes";

describe("category-envelopes (top-down annual budget + known schedule deduction)", () => {
  it("deducts known annual bills, divides remainder across 12 months, and adds known bills to their specific months", () => {
    // Example: Medical & Insurance annual budget = $284,000 (28,400,000 minor)
    // Known items: Aug $41,000 + Sep $30,000 + Oct $201,000 = $272,000 -> Flex = $12,000 -> $1,000/mo
    const makeMonths = (targetMonth: number, amountMinor: bigint, actualMinor = 0n) =>
      Array.from({ length: 12 }, (_, i) => {
        const m = i + 1;
        return {
          month: m,
          allocatedBaseMinor: m === targetMonth ? amountMinor : 0n,
          actualBaseMinor: m === targetMonth ? actualMinor : 0n,
          isActual: m === targetMonth && actualMinor > 0n,
        };
      });

    const res = computeCategoryAnnualEnvelope({
      annualBudgetMinor: 28400000n,
      knownItems: [
        {
          id: "ins-1",
          name: "宜宸保費",
          icon: "🛡️",
          allocationType: "fixed_months",
          targetMonths: "8",
          annualBaseMinor: 4100000n,
          months: makeMonths(8, 4100000n, 4100000n),
        },
        {
          id: "ins-2",
          name: "鈞宇保費",
          icon: "🛡️",
          allocationType: "fixed_months",
          targetMonths: "9",
          annualBaseMinor: 3000000n,
          months: makeMonths(9, 3000000n, 2906700n),
        },
        {
          id: "ins-3",
          name: "美金保費",
          icon: "🛡️",
          allocationType: "fixed_months",
          targetMonths: "10",
          annualBaseMinor: 20100000n,
          months: makeMonths(10, 20100000n, 0n), // upcoming in Oct!
        },
      ],
      actualByMonth: new Map([
        [8, 4100000n],
        [9, 2906700n],
      ]),
      selectedMonthIdx: 10,
      currentMonthIdx: 10,
    });

    expect(res.knownAnnualMinor).toBe(27200000n);
    expect(res.annualFlexMinor).toBe(1200000n);
    expect(res.monthlyFlexBaselineMinor).toBe(100000n); // $1,000/mo
    expect(res.isKnownOverAnnualBudget).toBe(false);

    // Jan has only flex ($1,000)
    expect(res.monthlySchedule[0]?.expectedBudgetMinor).toBe(100000n);
    // Aug has $1,000 + $41,000 = $42,000
    expect(res.monthlySchedule[7]?.expectedBudgetMinor).toBe(4200000n);
    // Oct (selected month) has $1,000 + $201,000 = $202,000
    expect(res.selectedMonthExpectedMinor).toBe(20200000n);
    expect(res.selectedMonthKnownMinor).toBe(20100000n);
    expect(res.selectedMonthFlexMinor).toBe(100000n);

    // YTD actual = 41,000 + 29,067 = 70,067; upcoming known = 201,000; projected = 271,067
    expect(res.ytdActualMinor).toBe(7006700n);
    expect(res.upcomingKnownMinor).toBe(20100000n);
    expect(res.projectedYearTotalMinor).toBe(27106700n);
    // Remaining annual budget = 284,000 - 271,067 = 12,933
    expect(res.annualRemainingMinor).toBe(1293300n);
    // Remaining months (Oct, Nov, Dec) = 3 -> $4,311/mo
    expect(res.remainingMonthsCount).toBe(3);
    expect(res.dynamicMonthlyFlexRemainingMinor).toBe(431100n);
  });

  it("flags warning when known scheduled items exceed the user's annual budget", () => {
    const res = computeCategoryAnnualEnvelope({
      annualBudgetMinor: 20000000n, // $200,000
      knownItems: [
        {
          id: "ins-big",
          name: "年度保費",
          icon: "🛡️",
          allocationType: "fixed_months",
          targetMonths: "10",
          annualBaseMinor: 26000000n,
          months: Array.from({ length: 12 }, (_, i) => ({
            month: i + 1,
            allocatedBaseMinor: i + 1 === 10 ? 26000000n : 0n,
            actualBaseMinor: 0n,
            isActual: false,
          })),
        },
      ],
      actualByMonth: new Map(),
      selectedMonthIdx: 10,
      currentMonthIdx: 10,
    });

    expect(res.isKnownOverAnnualBudget).toBe(true);
    expect(res.annualFlexMinor).toBe(-6000000n);
    expect(res.monthlyFlexBaselineMinor).toBe(0n);
    expect(res.annualRemainingMinor).toBe(-6000000n);
  });

  it("allocates bonus-funded tax and salary-pool taxes by item schedule without letting stale overrides move tax to salary", () => {
    // 2029 Taxes scenario: salary taxes ($7,120 in Apr, $12,000 in May, $4,800 in Jul, $1,000 in Oct = $24,920)
    // plus bonus-funded income tax ($172,672 split across Jun..Nov).
    const monthlySchedule = Array.from({ length: 12 }, (_, idx) => {
      const m = idx + 1;
      const amt =
        m === 4 ? 712000n : m === 5 ? 1200000n : m === 7 ? 480000n : m === 10 ? 100000n : 0n;
      return { month: m, knownScheduledMinor: amt };
    });

    const alloc = resolveCategoryPoolMonthlyAllocation({
      isAutoCalculatedBudget: true,
      liveTotalBudgetMinor: 19759200n,
      monthlySchedule,
      bonusFundedItems: [{ annualBaseMinor: 17267200n, targetMonths: "6,7,8,9,10,11" }],
      stockFundedItems: [],
      fallbackBonusMonth: 3,
      fallbackStockMonth: 4,
      // Simulate stale inherited manual override from prior year trying to force month 3 to salary $0
      effectiveOverrides: { 3: { source: "salary", amountMinor: 0n } },
    });

    expect(alloc.salarySumMinor).toBe(2492000n);
    expect(alloc.bonusSumMinor).toBe(17267200n);
    expect(alloc.stockSumMinor).toBe(0n);
    // June..Nov each deduct ~28,778.67 from bonus pool; March stays 0 bonus allocation
    expect(alloc.bonusMonths[2]).toBe(0n);
    expect(alloc.bonusMonths[5]).toBe(2877866n);
    expect(alloc.bonusMonths[10]).toBe(2877870n); // remainder in last target month
  });
});
