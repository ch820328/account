import { describe, expect, it } from "vitest";
import { simulateTenYearScenarios } from "./stress-test";

describe("simulateTenYearScenarios", () => {
  const baseInput = {
    startYear: 2026,
    years: 10,
    startingInvestableTwd: 4_000_000,
    startingMortgagePrincipalTwd: 15_000_000,
    baseMortgageRatePct: 2.2,
    mortgageTermYears: 30,
    annualCashSalaryTwd: 2_000_000,
    annualRaisePct: 3,
    annualGsuUsd: 40_000,
    baseFxRate: 32,
    annualLivingExpenseTwd: 1_200_000,
    gsuPriceShockPct: 0,
    fxRateOverride: 32,
    mortgageRateDeltaPct: 0,
    inflationPct: 2,
    investReturnPct: 7,
    prepayYear2AmountTwd: 2_000_000,
  };

  it("shows investing beats prepaying when ETF return (7%) > mortgage rate (2.2%)", () => {
    const res = simulateTenYearScenarios(baseInput);
    expect(res.points).toHaveLength(10);
    expect(res.strategyDeltaTwd).toBeGreaterThan(0);
    expect(res.totalInterestSavedByPrepayTwd).toBeGreaterThan(0);
  });

  it("shows lower final net worth under -30% GSU shock and +1% mortgage rate hike", () => {
    const base = simulateTenYearScenarios(baseInput);
    const stressed = simulateTenYearScenarios({
      ...baseInput,
      gsuPriceShockPct: -30,
      fxRateOverride: 29,
      mortgageRateDeltaPct: 1.0,
    });
    expect(stressed.finalInvestedNetWorthTwd).toBeLessThan(base.finalInvestedNetWorthTwd);
  });
});
