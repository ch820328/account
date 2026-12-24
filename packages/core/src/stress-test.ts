import { computeEqualPmt } from "./loan-math";

export interface StressTestScenarioInput {
  startYear: number;
  years?: number;
  /** Starting liquid & investable assets ONLY (TW stocks + US ETFs + vested GSU; excludes cash emergency fund & home). */
  startingInvestableTwd: number;
  /** Starting mortgage principal balance (TWD major units). */
  startingMortgagePrincipalTwd: number;
  /** Baseline mortgage annual interest rate % (e.g. 2.15). */
  baseMortgageRatePct: number;
  /** Remaining mortgage term in years (e.g. 30). */
  mortgageTermYears: number;
  /** Baseline annual cash salary + bonus (TWD). */
  annualCashSalaryTwd: number;
  /** Annual salary raise % (e.g. 3). */
  annualRaisePct: number;
  /** Optional effective/marginal tax drag % on cash salary/bonus (default 0 if caller passes net pay). */
  cashSalaryTaxRatePct?: number;
  /** Baseline annual GSU gross value in USD (at 0% stock shock). */
  annualGsuUsd: number;
  /** Baseline USD/TWD exchange rate (e.g. 32). */
  baseFxRate: number;
  /** Baseline annual living & fixed expenses EXCLUDING mortgage payments (TWD). */
  annualLivingExpenseTwd: number;
  /** Effective marginal/average tax drag % on GSU (default 30% for high-bracket earners). */
  gsuTaxRatePct?: number;

  // Interactive stress sliders
  gsuPriceShockPct: number; // -40 to +40
  fxRateOverride: number; // 28 to 36
  mortgageRateDeltaPct: number; // 0 to +1.5
  inflationPct: number; // 1 to 4.5
  investReturnPct: number; // 3 to 10
  /** Optional per-year return overrides (%) to model Sequence of Returns Risk (SORR), e.g. [-25, -10, 5, ...]. */
  annualReturnOverrides?: number[];
  /** Strategy B comparison: lump-sum mortgage prepayment in Year 2 (TWD). */
  prepayYear2AmountTwd: number;
}

export interface StressTestYearPoint {
  year: number;
  ageOffset: number;
  annualIncomeTwd: number;
  annualExpenseTwd: number;
  annualMortgagePaymentTwd: number;
  annualSavingsTwd: number;
  /** Strategy A: Investable Assets - Remaining Mortgage Principal. */
  investedNetWorthTwd: number;
  /** Strategy B: Investable Assets - Remaining Mortgage Principal after Year-2 prepayment. */
  prepayNetWorthTwd: number;
  /** 25x annual living expense excluding mortgage (4% safe withdrawal rate FIRE target). */
  fireTargetTwd: number;
  /** True only when (Liquid_Investable - Remaining_Mortgage_Principal) >= 25 * Living_Expense_Ex_Mortgage. */
  fireReached: boolean;
}

export interface StressTestResult {
  points: StressTestYearPoint[];
  finalInvestedNetWorthTwd: number;
  finalPrepayNetWorthTwd: number;
  strategyDeltaTwd: number; // Invest - Prepay (>0 means investing wins)
  fireYear: number | null;
  totalInterestSavedByPrepayTwd: number;
}

/**
 * Step a mortgage forward by 12 monthly compounding periods from current remaining principal.
 */
function stepMortgageOneYear(
  principal: number,
  annualRatePct: number,
  remainingMonths: number,
): { endPrincipal: number; totalPayment: number; totalInterest: number } {
  if (principal <= 0 || remainingMonths <= 0) {
    return { endPrincipal: 0, totalPayment: 0, totalInterest: 0 };
  }
  const monthlyRate = Math.max(0, annualRatePct) / 100 / 12;
  const monthlyPmt = computeEqualPmt(principal, monthlyRate, remainingMonths);
  let bal = principal;
  let totalPayment = 0;
  let totalInterest = 0;
  const monthsToRun = Math.min(12, remainingMonths);

  for (let m = 0; m < monthsToRun && bal > 0.01; m++) {
    const interest = bal * monthlyRate;
    const pmt = Math.min(bal + interest, monthlyPmt);
    const principalPaid = Math.max(0, pmt - interest);
    bal = Math.max(0, bal - principalPaid);
    totalPayment += pmt;
    totalInterest += interest;
  }

  return { endPrincipal: bal, totalPayment, totalInterest };
}

/**
 * Pure 10-year multi-variable financial stress test & FIRE simulator.
 * Compares Strategy A (investing surplus in diversified ETFs) vs Strategy B
 * (making a lump-sum mortgage prepayment in Year 2) under GSU shock, FX shifts,
 * interest-rate hikes, inflation, and Sequence of Returns Risk (SORR).
 */
export function simulateTenYearScenarios(input: StressTestScenarioInput): StressTestResult {
  const years = input.years ?? 10;
  const cashTaxFactor = 1 - Math.min(60, Math.max(0, input.cashSalaryTaxRatePct ?? 0)) / 100;
  const gsuTaxFactor = 1 - Math.min(60, Math.max(0, input.gsuTaxRatePct ?? 25)) / 100;
  const effectiveMortgageRate = Math.max(0, input.baseMortgageRatePct + input.mortgageRateDeltaPct);
  const inflationFactor = 1 + input.inflationPct / 100;
  const raiseFactor = 1 + input.annualRaisePct / 100;

  let invAssetsA = Math.max(0, input.startingInvestableTwd);
  let principalA = Math.max(0, input.startingMortgagePrincipalTwd);

  let invAssetsB = Math.max(0, input.startingInvestableTwd);
  let principalB = Math.max(0, input.startingMortgagePrincipalTwd);

  let totalInterestA = 0;
  let totalInterestB = 0;
  let fireYear: number | null = null;
  const points: StressTestYearPoint[] = [];

  for (let i = 0; i < years; i++) {
    const year = input.startYear + i;
    const remMonths = Math.max(12, Math.round((input.mortgageTermYears - i) * 12));
    const yearReturnPct =
      input.annualReturnOverrides && input.annualReturnOverrides[i] !== undefined
        ? input.annualReturnOverrides[i]!
        : input.investReturnPct;
    const investFactor = 1 + yearReturnPct / 100;

    const salary = input.annualCashSalaryTwd * Math.pow(raiseFactor, i) * cashTaxFactor;
    const gsuTwd =
      input.annualGsuUsd *
      (1 + input.gsuPriceShockPct / 100) *
      input.fxRateOverride *
      gsuTaxFactor;
    const annualIncomeTwd = Math.round(salary + gsuTwd);
    const livingExpense = Math.round(input.annualLivingExpenseTwd * Math.pow(inflationFactor, i));

    // Strategy B lump-sum prepayment at start of Year 2 (i === 1)
    if (i === 1 && input.prepayYear2AmountTwd > 0) {
      const actualPrepay = Math.min(input.prepayYear2AmountTwd, principalB, invAssetsB);
      invAssetsB -= actualPrepay;
      principalB -= actualPrepay;
    }

    // Strategy A monthly-compounded mortgage step
    const stepA = stepMortgageOneYear(principalA, effectiveMortgageRate, remMonths);
    principalA = stepA.endPrincipal;
    totalInterestA += stepA.totalInterest;

    const savingsA = annualIncomeTwd - livingExpense - stepA.totalPayment;
    invAssetsA = invAssetsA * investFactor + savingsA;

    // Strategy B monthly-compounded mortgage step
    const stepB = stepMortgageOneYear(principalB, effectiveMortgageRate, remMonths);
    principalB = stepB.endPrincipal;
    totalInterestB += stepB.totalInterest;

    const savingsB = annualIncomeTwd - livingExpense - stepB.totalPayment;
    invAssetsB = invAssetsB * investFactor + savingsB;

    // Net investable wealth = Liquid Investable Assets - Remaining Mortgage Principal (T4-1)
    const nwA = Math.round(invAssetsA - principalA);
    const nwB = Math.round(invAssetsB - principalB);
    const fireTargetTwd = Math.round(livingExpense * 25);
    const fireReached = nwA >= fireTargetTwd;
    if (fireReached && fireYear === null) {
      fireYear = year;
    }

    points.push({
      year,
      ageOffset: i + 1,
      annualIncomeTwd,
      annualExpenseTwd: livingExpense,
      annualMortgagePaymentTwd: Math.round(stepA.totalPayment),
      annualSavingsTwd: Math.round(savingsA),
      investedNetWorthTwd: nwA,
      prepayNetWorthTwd: nwB,
      fireTargetTwd,
      fireReached,
    });
  }

  const last = points[points.length - 1]!;
  return {
    points,
    finalInvestedNetWorthTwd: last.investedNetWorthTwd,
    finalPrepayNetWorthTwd: last.prepayNetWorthTwd,
    strategyDeltaTwd: last.investedNetWorthTwd - last.prepayNetWorthTwd,
    fireYear,
    totalInterestSavedByPrepayTwd: Math.round(Math.max(0, totalInterestA - totalInterestB)),
  };
}
