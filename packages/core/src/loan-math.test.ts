import { describe, expect, it } from "vitest";
import {
  amountForPeriod,
  calculateLoanPaymentByPeriod,
  computeEffectiveMortgageRate,
  computeEqualPmt,
  totalAdjustmentForPeriod,
} from "./loan-math";

describe("loan-math pure amortization helpers", () => {
  it("computes standard equal monthly payment (PMT)", () => {
    // 10,000,000 TWD at 2.185% annual over 360 months -> 37,893.75 TWD
    const pmt = computeEqualPmt(10_000_000, 0.02185 / 12, 360);
    expect(Math.round(pmt)).toBe(37894);
    expect(computeEqualPmt(120_000, 0, 12)).toBe(10_000);
    expect(computeEqualPmt(0, 0.02 / 12, 12)).toBe(0);
  });

  it("honors tier overrides in flat mode", () => {
    const tiers = [
      { fromPeriod: 1, toPeriod: 12, amountMinor: 1_500_000n },
      { fromPeriod: 13, toPeriod: 24, amountMinor: 2_000_000n },
    ];
    expect(amountForPeriod(6, tiers, 1_000_000n)).toBe(1_500_000n);
    expect(amountForPeriod(18, tiers, 1_000_000n)).toBe(2_000_000n);
    expect(amountForPeriod(30, tiers, 1_000_000n)).toBe(1_000_000n);

    const flatRes = calculateLoanPaymentByPeriod({
      amortizationMethod: "flat",
      amountMinor: 1_000_000n,
      rateMargin: "0",
      totalPeriods: 36,
      tiers,
      adjustments: [],
      initialPrincipalMinor: 0n,
      baseRate: 2.0,
      period: 18,
    });
    expect(flatRes.amountMinor).toBe(2_000_000n);
    expect(flatRes.isGrace).toBe(false);
  });

  it("decreases interest each period for equal_principal using remaining principal", () => {
    const common = {
      amortizationMethod: "equal_principal",
      amountMinor: 0n,
      rateMargin: "0",
      totalPeriods: 120,
      tiers: [],
      adjustments: [],
      initialPrincipalMinor: 1_200_000_00n, // 1,200,000 TWD
      baseRate: 2.4, // 0.2% / month
    };
    const p1 = calculateLoanPaymentByPeriod({ ...common, period: 1 });
    const p61 = calculateLoanPaymentByPeriod({ ...common, period: 61 });
    // Period 1: principal 10,000 + interest 2,400 = 12,400
    expect(p1.amountMinor).toBe(1_240_000n);
    expect(p1.interestMinor).toBe(240_000n);
    // Period 61 (halfway): remaining principal 600,000 -> interest 1,200 -> total 11,200
    expect(p61.amountMinor).toBe(1_120_000n);
    expect(p61.interestMinor).toBe(120_000n);
  });

  it("handles grace period and cumulative rate adjustments", () => {
    const adjustments = [
      { fromPeriod: 1, toPeriod: null, adjustmentRate: "0.125" },
      { fromPeriod: 13, toPeriod: 24, adjustmentRate: "0.25" },
    ];
    expect(totalAdjustmentForPeriod(6, adjustments)).toBeCloseTo(0.125);
    expect(totalAdjustmentForPeriod(18, adjustments)).toBeCloseTo(0.375);

    const graceRes = calculateLoanPaymentByPeriod({
      amortizationMethod: "equal_principal_interest",
      amountMinor: 0n,
      rateMargin: "0.5",
      totalPeriods: 360,
      tiers: [{ fromPeriod: 1, toPeriod: 36, isGracePeriod: true }],
      adjustments: [],
      initialPrincipalMinor: 10_000_000_00n, // 10M TWD
      baseRate: 1.9, // total 2.4% -> 0.2%/mo -> 20,000 TWD
      period: 12,
    });
    expect(graceRes.isGrace).toBe(true);
    expect(graceRes.amountMinor).toBe(2_000_000n);
    expect(graceRes.interestMinor).toBe(2_000_000n);

    // Tier-specific rateMargin overrides default rateMargin for matching period
    const tieredRes = calculateLoanPaymentByPeriod({
      amortizationMethod: "equal_principal_interest",
      amountMinor: 0n,
      rateMargin: "0.3",
      totalPeriods: 360,
      tiers: [{ fromPeriod: 1, toPeriod: 12, rateMargin: "0.9", isGracePeriod: true }],
      adjustments: [],
      initialPrincipalMinor: 10_000_000_00n,
      baseRate: 1.5, // total 2.4% -> 0.2%/mo -> 20,000 TWD
      period: 6,
    });
    expect(tieredRes.interestMinor).toBe(2_000_000n);
  });

  it("re-amortizes PMT from remaining principal on mid-loan rate hike and computes tax-shield effective rate", () => {
    const baseCommon = {
      amortizationMethod: "equal_principal_interest",
      amountMinor: 0n,
      rateMargin: "0",
      totalPeriods: 360,
      tiers: [],
      initialPrincipalMinor: 10_000_000_00n,
      baseRate: 2.0,
    };
    const noHikeP61 = calculateLoanPaymentByPeriod({ ...baseCommon, adjustments: [], period: 61 });
    const hikedP61 = calculateLoanPaymentByPeriod({
      ...baseCommon,
      adjustments: [{ fromPeriod: 61, toPeriod: null, adjustmentRate: "1.0" }],
      period: 61,
    });
    // Rate jumps from 2% to 3% at period 61 -> payment increases, and is LOWER than a loan that was 3% from period 1
    // because periods 1..60 amortized more principal at 2% than at 3%
    const always3PctP61 = calculateLoanPaymentByPeriod({
      ...baseCommon,
      baseRate: 3.0,
      adjustments: [],
      period: 61,
    });
    expect(hikedP61.amountMinor).toBeGreaterThan(noHikeP61.amountMinor);
    expect(hikedP61.amountMinor).toBeLessThan(always3PctP61.amountMinor);

    // 2.2% mortgage at 30% marginal tax bracket -> 1.54% effective rate
    expect(computeEffectiveMortgageRate(2.2, 30)).toBeCloseTo(1.54, 4);
  });
});
