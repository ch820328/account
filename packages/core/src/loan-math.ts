/**
 * Pure, client-safe loan & mortgage amortization math.
 * Zero database imports so both `@acc/core` server modules and Next.js client
 * components share the exact same single source of truth.
 */

import { getAccountingDateParts } from "./accounting-dates";

export interface LoanTierLike {
  fromPeriod: number;
  toPeriod: number;
  amountMinor?: bigint | number;
  rateMargin?: string | null;
  isGracePeriod?: boolean | null;
}

export interface LoanAdjustmentLike {
  fromPeriod: number;
  toPeriod?: number | null;
  adjustmentRate: string | number;
}

export interface LoanPeriodPaymentResult {
  amountMinor: bigint;
  interestMinor: bigint;
  isGrace: boolean;
  period: number;
}

/**
 * Compute after-tax effective mortgage interest rate accounting for Taiwan's 300k TWD
 * mortgage interest itemized deduction tax shield (T4-2).
 */
export function computeEffectiveMortgageRate(
  nominalRatePct: number,
  marginalTaxRatePct: number,
): number {
  const rate = Math.max(0, nominalRatePct);
  const tax = Math.min(45, Math.max(0, marginalTaxRatePct));
  return Number((rate * (1 - tax / 100)).toFixed(4));
}

/** Standard level-payment (本息平均攤還) monthly payment formula. */
export function computeEqualPmt(principal: number, monthlyRate: number, periods: number): number {
  if (principal <= 0 || periods <= 0) return 0;
  if (monthlyRate <= 0) return principal / periods;
  const compound = Math.pow(1 + monthlyRate, periods);
  return (principal * monthlyRate * compound) / (compound - 1);
}

/** Resolve the flat payment amount for a given 1-based period, honoring tier overrides. */
export function amountForPeriod(
  period: number,
  tiers: readonly LoanTierLike[],
  defaultMinor: bigint,
): bigint {
  const tier = tiers.find((t) => period >= t.fromPeriod && period <= t.toPeriod);
  if (tier?.amountMinor != null) {
    return typeof tier.amountMinor === "bigint" ? tier.amountMinor : BigInt(tier.amountMinor);
  }
  return defaultMinor;
}

/** Find the active tier for a given 1-based period, if any. */
export function activeTierForPeriod<T extends LoanTierLike>(
  period: number,
  tiers: readonly T[],
): T | undefined {
  return tiers.find((t) => period >= t.fromPeriod && period <= t.toPeriod);
}

/** Sum all active rate adjustments (in percentage points) for a given 1-based period. */
export function totalAdjustmentForPeriod(
  period: number,
  adjustments: readonly LoanAdjustmentLike[],
): number {
  let total = 0;
  for (const adj of adjustments) {
    if (period >= adj.fromPeriod && (adj.toPeriod == null || period <= adj.toPeriod)) {
      total += Number(adj.adjustmentRate) || 0;
    }
  }
  return total;
}

/**
 * Pure period-indexed loan payment calculation (1-based `period`).
 * Supports `flat`, `equal_principal_interest` (本息均攤), and `equal_principal` (本金均攤),
 * including grace periods, tier overrides, and rate adjustments.
 */
export function calculateLoanPaymentByPeriod(params: {
  amortizationMethod: string;
  amountMinor: bigint;
  rateMargin: string | number;
  totalPeriods: number | null;
  tiers: readonly LoanTierLike[];
  adjustments: readonly LoanAdjustmentLike[];
  initialPrincipalMinor: bigint;
  baseRate: number | string;
  period: number;
}): LoanPeriodPaymentResult {
  const {
    amortizationMethod,
    amountMinor,
    rateMargin,
    totalPeriods,
    tiers,
    adjustments,
    initialPrincipalMinor,
    baseRate,
    period,
  } = params;

  const totalN = totalPeriods || 480;
  if (period < 1 || period > totalN) {
    return { amountMinor: 0n, interestMinor: 0n, isGrace: false, period };
  }

  if (amortizationMethod === "flat") {
    return {
      amountMinor: amountForPeriod(period, tiers, amountMinor),
      interestMinor: 0n,
      isGrace: false,
      period,
    };
  }

  const initialPrincipal = Math.abs(Number(initialPrincipalMinor) / 100);
  if (initialPrincipal <= 0 || totalN <= 0) {
    return { amountMinor: 0n, interestMinor: 0n, isGrace: false, period };
  }

  const activeTier = activeTierForPeriod(period, tiers);
  const graceTier = tiers.find((t) => t.isGracePeriod);
  const graceUntilPeriod = graceTier ? graceTier.toPeriod : 0;
  const isGrace = activeTier?.isGracePeriod ?? period <= graceUntilPeriod;

  const effectiveRateMargin =
    activeTier?.rateMargin && Number(activeTier.rateMargin) !== 0
      ? activeTier.rateMargin
      : rateMargin;
  const margin = Number(effectiveRateMargin) || 0;
  const adjTotal = totalAdjustmentForPeriod(period, adjustments);
  const R = Number(baseRate) + margin + adjTotal;
  const r = R / 100 / 12;

  if (isGrace) {
    const monthlyInterest = Math.round(initialPrincipal * r);
    const minor = BigInt(monthlyInterest) * 100n;
    return { amountMinor: minor, interestMinor: minor, isGrace: true, period };
  }

  const remainingN = totalN - graceUntilPeriod;
  if (remainingN <= 0) {
    return { amountMinor: 0n, interestMinor: 0n, isGrace: false, period };
  }

  const amortPeriod = Math.max(1, period - graceUntilPeriod);

  if (amortizationMethod === "equal_principal_interest") {
    // Step period-by-period so any mid-loan rate adjustment / subsidy expiry re-amortizes
    // accurately on the ACTUAL remaining principal and remaining periods (T4-2).
    const rateForPeriod = (p: number): { monthlyRate: number; isGraceP: boolean } => {
      const tierP = activeTierForPeriod(p, tiers);
      const isGraceP = tierP?.isGracePeriod ?? p <= graceUntilPeriod;
      const effMargin =
        tierP?.rateMargin && Number(tierP.rateMargin) !== 0 ? tierP.rateMargin : rateMargin;
      const annualR = Number(baseRate) + (Number(effMargin) || 0) + totalAdjustmentForPeriod(p, adjustments);
      return { monthlyRate: Math.max(0, annualR) / 100 / 12, isGraceP };
    };

    let remPrincipal = initialPrincipal;
    let currentPmt = 0;
    let lastAmortRate = -1;
    let outPmt = 0;
    let outInterest = 0;

    for (let k = 1; k <= period; k++) {
      const { monthlyRate: rk, isGraceP } = rateForPeriod(k);
      if (isGraceP) {
        const interestK = Math.max(0, remPrincipal * rk);
        outPmt = interestK;
        outInterest = interestK;
        lastAmortRate = -1;
        continue;
      }

      const remPeriodsAtK = totalN - k + 1;
      if (remPeriodsAtK <= 0 || remPrincipal <= 0) {
        outPmt = 0;
        outInterest = 0;
        break;
      }

      if (lastAmortRate !== rk) {
        currentPmt = computeEqualPmt(remPrincipal, rk, remPeriodsAtK);
        lastAmortRate = rk;
      }

      const interestK = Math.max(0, remPrincipal * rk);
      const paymentK = k === totalN ? remPrincipal + interestK : Math.min(remPrincipal + interestK, currentPmt);
      const principalK = Math.max(0, paymentK - interestK);

      outPmt = paymentK;
      outInterest = interestK;
      remPrincipal = Math.max(0, remPrincipal - principalK);
    }

    return {
      amountMinor: BigInt(Math.round(outPmt)) * 100n,
      interestMinor: BigInt(Math.round(outInterest)) * 100n,
      isGrace: false,
      period,
    };
  } else {
    const principalPortion = initialPrincipal / remainingN;
    const remPrincipal = (initialPrincipal * (remainingN - (amortPeriod - 1))) / remainingN;
    const interestPortion = Math.max(0, remPrincipal * r);
    const pmt = Math.round(principalPortion + interestPortion);
    return {
      amountMinor: BigInt(pmt) * 100n,
      interestMinor: BigInt(Math.round(interestPortion)) * 100n,
      isGrace: false,
      period,
    };
  }
}

/**
 * Calendar-month wrapper around `calculateLoanPaymentByPeriod` for budget & forecast projection.
 */
export function calculateLoanPeriodPayment(params: {
  amortizationMethod: string;
  amountMinor: bigint;
  rateMargin: string;
  totalPeriods: number | null;
  completedPeriods: number;
  nextRunDate: string;
  tiers: readonly LoanTierLike[];
  adjustments: readonly LoanAdjustmentLike[];
  initialPrincipalMinor: bigint;
  baseRate: number | string;
  targetYear: number;
  month: number; // 1-12
  paydayDay?: number;
}): LoanPeriodPaymentResult {
  const { year: baseYear, month: baseMonth } = params.nextRunDate
    ? getAccountingDateParts(params.nextRunDate, params.paydayDay)
    : { year: 2026, month: 1 };

  const nextPeriod = (params.completedPeriods || 0) + 1;
  const monthDiff = (params.targetYear - baseYear) * 12 + (params.month - baseMonth);
  const period = nextPeriod + monthDiff;

  return calculateLoanPaymentByPeriod({
    amortizationMethod: params.amortizationMethod,
    amountMinor: params.amountMinor,
    rateMargin: params.rateMargin,
    totalPeriods: params.totalPeriods,
    tiers: params.tiers,
    adjustments: params.adjustments,
    initialPrincipalMinor: params.initialPrincipalMinor,
    baseRate: params.baseRate,
    period,
  });
}
