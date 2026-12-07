import { describe, expect, it } from "vitest";
import { netVestQuantity } from "./rsu";

describe("netVestQuantity (sell-to-cover)", () => {
  it("returns full quantity when no tax withheld", () => {
    expect(netVestQuantity("10", 0)).toBe("10");
  });
  it("removes the sold portion", () => {
    expect(netVestQuantity("10", 40)).toBe("6");
    expect(netVestQuantity("10", "25")).toBe("7.5");
  });
  it("clamps out-of-range percentages", () => {
    expect(netVestQuantity("10", 150)).toBe("0");
    expect(netVestQuantity("10", -5)).toBe("10");
  });
});
import {
  buildVestScheduleFromYearlyRatios,
  computeAnnualStackedRefreshShares,
  computeHireDateProration,
  splitQuantityCeiling,
} from "./rsu-math";

describe("splitQuantityCeiling", () => {
  it("sums to total with ceiling distribution", () => {
    const parts = splitQuantityCeiling("100", 48);
    expect(parts).toHaveLength(48);
    const sum = parts.reduce((s, p) => s + Number(p), 0);
    expect(sum).toBe(100);
    expect(Number(parts[0])).toBeGreaterThanOrEqual(Math.ceil(100 / 48));
  });

  it("handles 480 shares over 48 months", () => {
    const parts = splitQuantityCeiling("480", 48);
    expect(parts.every((p) => Number(p) === 10)).toBe(true);
  });
});

describe("buildVestScheduleFromYearlyRatios", () => {
  it("builds a 48-month refresh schedule starting in April with exact integer total", () => {
    const { yearlyShares, vests } = buildVestScheduleFromYearlyRatios({
      totalShares: 177,
      yearlyPcts: [38, 32, 20, 10],
      startDateIso: "2027-04-25",
      frequency: "monthly",
    });
    expect(vests).toHaveLength(48);
    expect(vests[0]?.vestDate).toBe("2027-04-25");
    expect(vests[12]?.vestDate).toBe("2028-04-25");
    expect(yearlyShares.reduce((s, n) => s + n, 0)).toBe(177);
    expect(vests.reduce((s, v) => s + Number(v.quantity), 0)).toBe(177);
    expect(vests.every((v) => Number.isInteger(Number(v.quantity)))).toBe(true);
  });
});

describe("computeAnnualStackedRefreshShares", () => {
  it("stacks recurring annual April-start Refresh GSU grants from a single USD amount", () => {
    // $20,000 / $281.75 = 71 shares per annual grant, 38/32/20/10 split starting 2027-04-25
    const base = {
      annualRefreshUsd: 20000,
      livePriceUsd: 281.75,
      startYear: 2027,
      yearlyPcts: [38, 32, 20, 10],
    };

    const y2026 = computeAnnualStackedRefreshShares({ ...base, targetYear: 2026 });
    expect(y2026.totalRefreshShares).toBe(0);

    const y2027 = computeAnnualStackedRefreshShares({ ...base, targetYear: 2027 });
    expect(y2027.sharesPerGrant).toBe(71);
    expect(y2027.breakdownByGrantYear).toHaveLength(1);
    expect(y2027.totalRefreshShares).toBeGreaterThan(0);

    const y2028 = computeAnnualStackedRefreshShares({ ...base, targetYear: 2028 });
    expect(y2028.breakdownByGrantYear).toHaveLength(2); // 2027 grant + 2028 grant
    expect(y2028.totalRefreshShares).toBeGreaterThan(y2027.totalRefreshShares);

    // By 2031 (steady state: 4+ overlapping annual grants), total vesting per calendar year equals ~1 full annual grant (71 shares)
    const y2031 = computeAnnualStackedRefreshShares({ ...base, targetYear: 2031 });
    expect(y2031.totalRefreshShares).toBe(71);
  });

  it("prorates the first Refresh grant based on hireDate (2026-07-20 -> 165/365 = 45.21%)", () => {
    const p2027 = computeHireDateProration("2026-07-20", 2027);
    expect(p2027.daysWorked).toBe(165);
    expect(p2027.daysInYear).toBe(365);
    expect(p2027.isProrated).toBe(true);
    expect(p2027.factor).toBeCloseTo(165 / 365, 5);

    const p2028 = computeHireDateProration("2026-07-20", 2028);
    expect(p2028.factor).toBe(1);
    expect(p2028.isProrated).toBe(false);

    const y2027 = computeAnnualStackedRefreshShares({
      annualRefreshUsd: 20000,
      livePriceUsd: 281.75,
      startYear: 2027,
      targetYear: 2027,
      yearlyPcts: [38, 32, 20, 10],
      hireDateIso: "2026-07-20",
    });
    // Prorated 2027 grant = $20,000 * 165/365 = $9,041 -> 32 shares total (vs 71 full)
    expect(y2027.breakdownByGrantYear[0]?.grantTotalShares).toBe(32);
    expect(y2027.totalRefreshShares).toBeLessThan(21);

    // Custom performance cutoff 11-30: 2026-07-20 through 2026-11-30 = 134 days / 365
    const pCutoffNov = computeHireDateProration("2026-07-20", 2027, "11-30");
    expect(pCutoffNov.daysWorked).toBe(134);
    expect(pCutoffNov.daysInYear).toBe(365);
    expect(pCutoffNov.factor).toBeCloseTo(134 / 365, 5);
  });
});
