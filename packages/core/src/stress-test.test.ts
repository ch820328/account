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

  it("subtracts remaining mortgage principal from FIRE check and models SORR early crash", () => {
    // 25M investable assets vs 15M mortgage = 10M net investable; 25 * 1M = 25M FIRE target -> NOT reached!
    const withMortgage = simulateTenYearScenarios({
      ...baseInput,
      years: 1,
      startingInvestableTwd: 25_000_000,
      startingMortgagePrincipalTwd: 15_000_000,
      annualCashSalaryTwd: 1_200_000,
      annualGsuUsd: 0,
      annualLivingExpenseTwd: 1_000_000,
      investReturnPct: 5,
    });
    expect(withMortgage.points[0]!.fireReached).toBe(false);

    // Same geometric-ish average return, but early crash (SORR) ends lower than smooth return
    const smooth = simulateTenYearScenarios({ ...baseInput, investReturnPct: 6 });
    const sorr = simulateTenYearScenarios({
      ...baseInput,
      investReturnPct: 6,
      annualReturnOverrides: [-25, -10, 12, 12, 12, 12, 12, 12, 12, 12],
    });
    expect(sorr.points[1]!.investedNetWorthTwd).toBeLessThan(smooth.points[1]!.investedNetWorthTwd);
  });
});
