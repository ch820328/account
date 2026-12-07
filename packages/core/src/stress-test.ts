export interface StressTestScenarioInput {
  startYear: number;
  years?: number;
  /** Starting liquid & investable assets (TWD major units). */
  startingInvestableTwd: number;
  /** Starting mortgage principal balance (TWD major units). */
  startingMortgagePrincipalTwd: number;
  /** Baseline mortgage annual interest rate % (e.g. 2.15). */
  baseMortgageRatePct: number;
  /** Remaining mortgage term in years (e.g. 30). */
  mortgageTermYears: number;
  /** Baseline annual net cash salary + bonus (TWD). */
  annualCashSalaryTwd: number;
  /** Annual salary raise % (e.g. 3). */
  annualRaisePct: number;
  /** Baseline annual GSU gross value in USD (at 0% stock shock). */
  annualGsuUsd: number;
  /** Baseline USD/TWD exchange rate (e.g. 32). */
  baseFxRate: number;
  /** Baseline annual living & fixed expenses excluding mortgage interest/principal (TWD). */
  annualLivingExpenseTwd: number;
  /** Effective marginal/average tax drag % on GSU (default 20%). */
  gsuTaxRatePct?: number;

  // Interactive stress sliders
  gsuPriceShockPct: number; // -40 to +40
  fxRateOverride: number; // 28 to 36
  mortgageRateDeltaPct: number; // 0 to +1.5
  inflationPct: number; // 1 to 4.5
  investReturnPct: number; // 3 to 10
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
  /** Strategy A: keep cash invested in ETF / market. */
  investedNetWorthTwd: number;
  /** Strategy B: prepay mortgage in Year 2 by `prepayYear2AmountTwd`. */
  prepayNetWorthTwd: number;
  /** 25x annual total expense (4% safe withdrawal rate FIRE number). */
  fireTargetTwd: number;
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

function calcAnnualAmortizedPayment(principal: number, annualRatePct: number, years: number): number {
  if (principal <= 0 || years <= 0) return 0;
  const r = annualRatePct / 100 / 12;
  const n = years * 12;
  if (r <= 0) return principal / years;
  const monthly = (principal * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  return monthly * 12;
}

/**
 * Pure 10-year multi-variable financial stress test & FIRE simulator.
 * Compares Strategy A (investing surplus in diversified ETFs) vs Strategy B
 * (making a lump-sum mortgage prepayment in Year 2) under GSU shock, FX shifts,
 * interest-rate hikes, and inflation.
 */
export function simulateTenYearScenarios(input: StressTestScenarioInput): StressTestResult {
  const years = input.years ?? 10;
  const gsuTaxFactor = 1 - (input.gsuTaxRatePct ?? 20) / 100;
  const effectiveMortgageRate = Math.max(0, input.baseMortgageRatePct + input.mortgageRateDeltaPct);
  const investFactor = 1 + input.investReturnPct / 100;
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
    const remTerm = Math.max(1, input.mortgageTermYears - i);

    const salary = input.annualCashSalaryTwd * Math.pow(raiseFactor, i);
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

    // Strategy A mortgage step
    const paymentA = Math.min(
      principalA * (1 + effectiveMortgageRate / 100),
      calcAnnualAmortizedPayment(principalA, effectiveMortgageRate, remTerm),
    );
    const interestA = principalA * (effectiveMortgageRate / 100);
    const principalPaidA = Math.max(0, paymentA - interestA);
    principalA = Math.max(0, principalA - principalPaidA);
    totalInterestA += interestA;

    const savingsA = annualIncomeTwd - livingExpense - paymentA;
    invAssetsA = invAssetsA * investFactor + savingsA;

    // Strategy B mortgage step
    const paymentB = Math.min(
      principalB * (1 + effectiveMortgageRate / 100),
      calcAnnualAmortizedPayment(principalB, effectiveMortgageRate, remTerm),
    );
    const interestB = principalB * (effectiveMortgageRate / 100);
    const principalPaidB = Math.max(0, paymentB - interestB);
    principalB = Math.max(0, principalB - principalPaidB);
    totalInterestB += interestB;

    const savingsB = annualIncomeTwd - livingExpense - paymentB;
    invAssetsB = invAssetsB * investFactor + savingsB;

    // Net worth here = Investable Assets - Remaining Mortgage Principal (excludes house value constant)
    const nwA = Math.round(invAssetsA - principalA);
    const nwB = Math.round(invAssetsB - principalB);
    const fireTargetTwd = Math.round(livingExpense * 25);
    const fireReached = invAssetsA >= fireTargetTwd;
    if (fireReached && fireYear === null) {
      fireYear = year;
    }

    points.push({
      year,
      ageOffset: i + 1,
      annualIncomeTwd,
      annualExpenseTwd: livingExpense,
      annualMortgagePaymentTwd: Math.round(paymentA),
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
