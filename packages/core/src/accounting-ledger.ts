import { getAccountingMonthKey, getTaipeiDateIso } from "./accounting-dates";

export interface DualTimeline {
  /** Calendar transaction date (YYYY-MM-DD, Asia/Taipei) for bank recon, e-invoices, and annual tax. */
  occurredDateIso: string;
  /** Fiscal accounting month (YYYY-MM) for payday cycle / credit statement / budget attribution. */
  fiscalMonth: string;
}

/**
 * Resolve both natural calendar date and fiscal accounting month cleanly (T5-2).
 */
export function resolveDualTimeline(
  occurredAt: Date | string,
  paydayDay = 25,
  statementMonth?: string | null,
): DualTimeline {
  const occurredDateIso = getTaipeiDateIso(occurredAt);
  const fiscalMonth =
    statementMonth && /^\d{4}-\d{2}$/.test(statementMonth)
      ? statementMonth
      : getAccountingMonthKey(occurredAt, paydayDay);
  return { occurredDateIso, fiscalMonth };
}

export interface MonthlyAccrualSlice {
  month: string; // YYYY-MM
  days: number;
  amountMinor: bigint;
}

export interface PrepaidAccruedAllocation {
  totalDays: number;
  slices: MonthlyAccrualSlice[];
  /** Positive = Prepaid asset (paid before service months); Negative = Accrued liability (consumed before payment). */
  prepaidOrAccruedAtPaymentMinor: bigint;
}

/**
 * Allocate a cross-month utility/service bill across calendar months in exact minor units
 * using the Largest Remainder Method (zero rounding drift), and compute the Prepaid/Accrued
 * transition account balance as of the payment month (T5-2).
 */
export function allocatePrepaidAccruedAcrossMonths(params: {
  totalMinor: bigint;
  startDateIso: string;
  endDateIso: string;
  paidDateIso: string;
}): PrepaidAccruedAllocation {
  const { totalMinor, startDateIso, endDateIso, paidDateIso } = params;
  const parseUtc = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return Date.UTC(y!, (m! || 1) - 1, d! || 1);
  };
  const ONE_DAY = 86400 * 1000;
  const startMs = parseUtc(startDateIso);
  const endMs = parseUtc(endDateIso);
  if (endMs < startMs || totalMinor <= 0n) {
    return { totalDays: 0, slices: [], prepaidOrAccruedAtPaymentMinor: 0n };
  }

  const totalDays = Math.round((endMs - startMs) / ONE_DAY) + 1;
  const startDate = new Date(startMs);
  const endDate = new Date(endMs);
  const rawSlices: Array<{ month: string; days: number; exactFloor: bigint; remainderNum: bigint }> = [];

  let cursorYear = startDate.getUTCFullYear();
  let cursorMonth = startDate.getUTCMonth() + 1;
  const endYear = endDate.getUTCFullYear();
  const endMonth = endDate.getUTCMonth() + 1;

  while (cursorYear < endYear || (cursorYear === endYear && cursorMonth <= endMonth)) {
    const mStart = Date.UTC(cursorYear, cursorMonth - 1, 1);
    const mEnd = Date.UTC(cursorYear, cursorMonth, 0);
    const ovStart = Math.max(startMs, mStart);
    const ovEnd = Math.min(endMs, mEnd);
    if (ovEnd >= ovStart) {
      const days = Math.round((ovEnd - ovStart) / ONE_DAY) + 1;
      const numerator = totalMinor * BigInt(days);
      const denom = BigInt(totalDays);
      const exactFloor = numerator / denom;
      const remainderNum = numerator - exactFloor * denom;
      rawSlices.push({
        month: `${cursorYear}-${String(cursorMonth).padStart(2, "0")}`,
        days,
        exactFloor,
        remainderNum,
      });
    }
    cursorMonth += 1;
    if (cursorMonth > 12) {
      cursorMonth = 1;
      cursorYear += 1;
    }
  }

  // Largest Remainder distribution so sum(slices) === totalMinor strictly
  const sumFloor = rawSlices.reduce((s, x) => s + x.exactFloor, 0n);
  let leftover = totalMinor - sumFloor;
  const order = rawSlices
    .map((s, idx) => ({ idx, rem: s.remainderNum }))
    .sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : a.idx - b.idx));

  const slices: MonthlyAccrualSlice[] = rawSlices.map((s) => ({
    month: s.month,
    days: s.days,
    amountMinor: s.exactFloor,
  }));
  for (let i = 0; i < order.length && leftover > 0n; i++) {
    slices[order[i]!.idx]!.amountMinor += 1n;
    leftover -= 1n;
  }

  // Compute Prepaid (+) or Accrued (-) balance relative to payment month
  const paidMonth = paidDateIso.slice(0, 7);
  const recognizedUpToPaidMonth = slices
    .filter((s) => s.month <= paidMonth)
    .reduce((sum, s) => sum + s.amountMinor, 0n);
  const prepaidOrAccruedAtPaymentMinor = totalMinor - recognizedUpToPaidMonth;

  return { totalDays, slices, prepaidOrAccruedAtPaymentMinor };
}

/**
 * Verify monthly General Ledger net-worth identity (T5-4):
 * Opening Net Worth + Net Savings (including Reimbursable AR) + Unrealized Investment & FX Gain === Closing Net Worth
 */
export function verifyMonthlyNetWorthIdentity(params: {
  openingNetWorthMinor: bigint;
  netSavingsWithArMinor: bigint;
  unrealizedInvestmentAndFxGainMinor: bigint;
  closingNetWorthMinor: bigint;
}): { expectedClosingMinor: bigint; discrepancyMinor: bigint; balanced: boolean } {
  const expectedClosingMinor =
    params.openingNetWorthMinor +
    params.netSavingsWithArMinor +
    params.unrealizedInvestmentAndFxGainMinor;
  const discrepancyMinor = params.closingNetWorthMinor - expectedClosingMinor;
  return {
    expectedClosingMinor,
    discrepancyMinor,
    balanced: discrepancyMinor === 0n,
  };
}
