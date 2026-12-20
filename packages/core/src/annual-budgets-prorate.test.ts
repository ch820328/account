import { describe, it, expect } from "vitest";
import {
  computeMonthUncoveredUtilityAccrual,
  extractBillingPeriodFromNote,
  prorateAmountByPeriodMonths,
  prorateTransactionByPeriod,
} from "./annual-budgets";

describe("prorateTransactionByPeriod", () => {
  it("returns empty map for invalid date strings", () => {
    expect(prorateTransactionByPeriod(10000n, "", "2026-05-01", 2026).size).toBe(0);
    expect(prorateTransactionByPeriod(10000n, "2026-05-01", "2026-04-01", 2026).size).toBe(0);
  });

  it("handles single-day transaction correctly", () => {
    const result = prorateTransactionByPeriod(50000n, "2026-03-15", "2026-03-15", 2026);
    expect(result.size).toBe(1);
    expect(result.get(3)).toBe(50000n);
  });

  it("prorates across two months within the same year with ceiling rounding", () => {
    // 2026-02-06 ~ 2026-04-14 ($193.00 = 19300n, 68 days total)
    // Feb (2026-02-06 to 2026-02-28) = 23 days: ceil(193 * 23 / 68) = ceil(65.338) = 66 -> 6600n
    // Mar (2026-03-01 to 2026-03-31) = 31 days: ceil(193 * 31 / 68) = ceil(87.985) = 88 -> 8800n
    // Apr (2026-04-01 to 2026-04-14) = 14 days: ceil(193 * 14 / 68) = ceil(39.735) = 40 -> 4000n
    const result = prorateTransactionByPeriod(19300n, "2026-02-06", "2026-04-14", 2026);
    expect(result.size).toBe(3);
    expect(result.get(2)).toBe(6600n);
    expect(result.get(3)).toBe(8800n);
    expect(result.get(4)).toBe(4000n);
  });

  it("handles periods spanning across year boundaries (only targetYear months are returned)", () => {
    // 2025-12-15 ~ 2026-01-14: 17 days in Dec 2025, 14 days in Jan 2026 (31 days total)
    const result = prorateTransactionByPeriod(310000n, "2025-12-15", "2026-01-14", 2026);
    expect(result.size).toBe(1);
    expect(result.has(1)).toBe(true);
    // 14 days out of 31 days: ceil(3100 * 14 / 31) = 1400 -> 140000n
    expect(result.get(1)).toBe(140000n);
  });
});

describe("extractBillingPeriodFromNote, prorateAmountByPeriodMonths & computeMonthUncoveredUtilityAccrual", () => {
  it("parses valid [計費區間] tags and rejects invalid intervals", () => {
    expect(extractBillingPeriodFromNote("[計費區間: 2026-10-12 ~ 2026-12-10] 電費")).toEqual({
      startDate: "2026-10-12",
      endDate: "2026-12-10",
    });
    expect(extractBillingPeriodFromNote("[計費區間: 2026-12-10 ~ 2026-10-12] 電費")).toBeNull();
    expect(extractBillingPeriodFromNote("一般支出無區間")).toBeNull();
  });

  it("retroactively prorates utility bill across payday-anchored accounting months with exact sum", () => {
    // 2026-10-12 ~ 2026-12-10 = 60 days ($6,000 = 600000n)
    // 2026-10 (10/1..10/31): 10/12..10/31 = 20 days -> $2,000
    // 2026-11 (11/1..11/24): 11/1..11/24 = 24 days -> $2,400
    // 2026-12 (11/25..12/24): 11/25..12/10 = 16 days -> $1,600
    const res = prorateAmountByPeriodMonths(600000n, "2026-10-12", "2026-12-10", 25);
    expect(res.get("2026-10")).toBe(200000n);
    expect(res.get("2026-11")).toBe(240000n);
    expect(res.get("2026-12")).toBe(160000n);
    const total = [...res.values()].reduce((s, v) => s + v, 0n);
    expect(total).toBe(600000n);
  });

  it("assumes uncovered daily utility budget and shrinks to 0 after calibration bills arrive", () => {
    const monthlyBudget = 250000n; // $2,500/mo

    // 1. Before bill arrives: all 30 days of 2026-12 (11/25..12/24) are uncovered -> full $2,500
    const before = computeMonthUncoveredUtilityAccrual({
      monthlyBudgetMinor: monthlyBudget,
      monthStr: "2026-12",
      paydayDay: 25,
      coveredIntervals: [{ startDate: "2026-08-10", endDate: "2026-10-11" }],
    });
    expect(before.totalDaysInMonth).toBe(30);
    expect(before.uncoveredDays).toBe(30);
    expect(before.accruedMinor).toBe(250000n);

    // 2. Real bill covering 10/12..12/10 arrives -> 16 days of 2026-12 calibrated, 14 uncovered days remain
    const mid = computeMonthUncoveredUtilityAccrual({
      monthlyBudgetMinor: monthlyBudget,
      monthStr: "2026-12",
      paydayDay: 25,
      coveredIntervals: [{ startDate: "2026-10-12", endDate: "2026-12-10" }],
    });
    expect(mid.uncoveredDays).toBe(14);
    expect(mid.accruedMinor).toBe(116700n); // round(2500 * 14 / 30) = 1167

    // 3. Subsequent bill covering 12/11..2027-02-09 arrives -> 2026-12 100% calibrated (0 assumed)
    const after = computeMonthUncoveredUtilityAccrual({
      monthlyBudgetMinor: monthlyBudget,
      monthStr: "2026-12",
      paydayDay: 25,
      coveredIntervals: [
        { startDate: "2026-10-12", endDate: "2026-12-10" },
        { startDate: "2026-12-11", endDate: "2027-02-09" },
      ],
    });
    expect(after.uncoveredDays).toBe(0);
    expect(after.accruedMinor).toBe(0n);
  });
});
