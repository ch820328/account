/**
 * Split total quantity into `periods` monthly installments.
 * Each period uses ceiling on remaining/periods-left so shares are whole units
 * when total is integral, and the sum equals the original total.
 */
export function splitQuantityCeiling(total: string, periods: number): string[] {
  let remaining = Number(total);
  if (!Number.isFinite(remaining) || remaining < 0) {
    throw new Error(`Invalid quantity: ${total}`);
  }
  if (periods < 1) throw new Error("periods must be >= 1");

  const result: string[] = [];
  for (let i = 0; i < periods; i++) {
    const periodsLeft = periods - i;
    const q = Math.ceil(remaining / periodsLeft);
    result.push(String(q));
    remaining -= q;
  }
  return result;
}

/** Add months to YYYY-MM-DD (day clamped to month end). */
export function addMonthsIso(iso: string, months: number, dayOfMonth?: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const date = new Date(y!, m! - 1, d ?? 1);
  date.setMonth(date.getMonth() + months);
  if (dayOfMonth != null) {
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(dayOfMonth, last));
  }
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

/**
 * Calculate vest date for a specific period index, maintaining fixed day of month.
 * frequency: "monthly" (1 month apart) or "quarterly" (3 months apart).
 */
export function calculateVestDateIso(
  startDateIso: string,
  periodIdxZeroBased: number,
  frequency: "monthly" | "quarterly" = "monthly"
): string {
  const [yStr, mStr, dStr] = startDateIso.split("-");
  const y = Number(yStr) || 2026;
  const m = Number(mStr) || 1;
  const fixedDay = Number(dStr) || 1;

  const monthsToAdd = frequency === "quarterly" ? periodIdxZeroBased * 3 : periodIdxZeroBased * 1;
  const totalMonths = (m - 1) + monthsToAdd;
  const targetYear = y + Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;

  const daysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();
  const targetDay = Math.min(fixedDay, daysInTargetMonth);

  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(targetDay).padStart(2, "0")}`;
}

/**
 * Calculate yearly RSU shares based on custom yearly percentage ratios (e.g. [38, 32, 20, 10]).
 * Uses Math.ceil on fractional shares and ensures total equals original quantity.
 */
export function calculateCustomRsuVesting(totalQuantity: number, yearlyPcts: number[]): number[] {
  let remaining = totalQuantity;
  const result: number[] = [];
  for (let i = 0; i < yearlyPcts.length; i++) {
    if (i === yearlyPcts.length - 1) {
      result.push(Math.max(0, remaining));
    } else {
      const pct = yearlyPcts[i] ?? 0;
      const shares = Math.ceil(totalQuantity * (pct / 100));
      const actualShares = Math.min(shares, remaining);
      result.push(actualShares);
      remaining -= actualShares;
    }
  }
  return result;
}

export interface GeneratedVestPeriod {
  periodIndex: number;
  vestDate: string;
  quantity: string;
  vestYearIndex: number; // 1..N
}

/**
 * Builds an integer-share vesting schedule across N years from total shares & yearly percentage ratios
 * (e.g. [38, 32, 20, 10] over 48 monthly or 16 quarterly periods starting at `startDateIso`,
 * such as "2027-04-25" for a Refresh GSU whose first vest lands in April).
 */
export function buildVestScheduleFromYearlyRatios(params: {
  totalShares: number;
  yearlyPcts: number[];
  startDateIso: string;
  frequency: "monthly" | "quarterly";
}): {
  yearlyShares: number[];
  vests: GeneratedVestPeriod[];
} {
  const safeTotal = Math.max(0, Math.round(params.totalShares));
  const rawPcts = params.yearlyPcts.map((p) => (Number.isFinite(p) && p > 0 ? p : 0));
  const pctSum = rawPcts.reduce((s, p) => s + p, 0);
  const normalizedPcts =
    pctSum > 0
      ? rawPcts.map((p) => (p / pctSum) * 100)
      : rawPcts.map(() => 100 / Math.max(1, rawPcts.length));

  const yearlyShares = calculateCustomRsuVesting(safeTotal, normalizedPcts);
  const periodsPerYear = params.frequency === "quarterly" ? 4 : 12;
  const vests: GeneratedVestPeriod[] = [];

  let periodIdx = 0;
  for (let y = 0; y < yearlyShares.length; y++) {
    let remainingInYear = yearlyShares[y] ?? 0;
    for (let p = 0; p < periodsPerYear; p++) {
      const periodsLeft = periodsPerYear - p;
      const q = remainingInYear > 0 ? Math.ceil(remainingInYear / periodsLeft) : 0;
      remainingInYear -= q;
      vests.push({
        periodIndex: periodIdx + 1,
        vestDate: calculateVestDateIso(params.startDateIso, periodIdx, params.frequency),
        quantity: String(q),
        vestYearIndex: y + 1,
      });
      periodIdx++;
    }
  }

  return { yearlyShares, vests };
}

export function parseRefreshRatios(raw?: string | null): [number, number, number, number] {
  const parts = (raw || "")
    .split(/[,/\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  if (parts.length === 4 && parts.reduce((s, n) => s + n, 0) > 0) {
    return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
  }
  return [38, 32, 20, 10];
}

export interface HireDateProration {
  factor: number;
  daysWorked: number;
  daysInYear: number;
  isProrated: boolean;
}

export function parsePerfCutoffMmdd(raw?: string | null): { month: number; day: number; mmdd: string } {
  const m = (raw || "").trim().match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    const month = Math.max(1, Math.min(12, Number(m[1]) || 12));
    const maxDay = new Date(Date.UTC(2025, month, 0)).getUTCDate();
    const day = Math.max(1, Math.min(maxDay, Number(m[2]) || maxDay));
    return {
      month,
      day,
      mmdd: `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    };
  }
  return { month: 12, day: 31, mmdd: "12-31" };
}

/**
 * Computes the proration factor for compensation granted/paid in `grantYear` (bonus, raise, or Refresh GSU),
 * based on `hireDateIso` ("YYYY-MM-DD") and the performance review cutoff date `perfCutoffMmdd` ("MM-DD", default "12-31").
 *
 * The performance cycle rewarded in `grantYear` ends on `(grantYear - 1)-MM-DD` and begins the day after
 * `(grantYear - 2)-MM-DD` (e.g., for 12-31 and grantYear 2027: 2026-01-01 ~ 2026-12-31;
 * for 11-30 and grantYear 2027: 2025-12-01 ~ 2026-11-30).
 */
export function computeHireDateProration(
  hireDateIso: string | null | undefined,
  grantYear: number,
  perfCutoffMmdd: string | null | undefined = "12-31",
): HireDateProration {
  const { month: cm, day: cd } = parsePerfCutoffMmdd(perfCutoffMmdd);
  const cutoffYear = grantYear - 1;
  const clampDay = (yr: number, mo: number, d: number) =>
    Math.min(d, new Date(Date.UTC(yr, mo, 0)).getUTCDate());

  const cutoffUtc = Date.UTC(cutoffYear, cm - 1, clampDay(cutoffYear, cm, cd));
  const prevCutoffUtc = Date.UTC(cutoffYear - 1, cm - 1, clampDay(cutoffYear - 1, cm, cd));
  const cycleStartUtc = prevCutoffUtc + 86_400_000;
  const daysInYear = Math.max(1, Math.round((cutoffUtc - cycleStartUtc) / 86_400_000) + 1);

  if (!hireDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(hireDateIso.trim())) {
    return { factor: 1, daysWorked: daysInYear, daysInYear, isProrated: false };
  }

  const [hy, hm, hd] = hireDateIso.trim().split("-").map(Number);
  if (!hy || !hm || !hd) {
    return { factor: 1, daysWorked: daysInYear, daysInYear, isProrated: false };
  }

  const hireUtc = Date.UTC(hy, hm - 1, hd);
  if (hireUtc <= cycleStartUtc) {
    return { factor: 1, daysWorked: daysInYear, daysInYear, isProrated: false };
  }
  if (hireUtc > cutoffUtc) {
    return { factor: 0, daysWorked: 0, daysInYear, isProrated: true };
  }

  const daysWorked = Math.max(
    0,
    Math.min(daysInYear, Math.round((cutoffUtc - hireUtc) / 86_400_000) + 1),
  );
  const factor = daysWorked / daysInYear;
  return {
    factor,
    daysWorked,
    daysInYear,
    isProrated: daysWorked < daysInYear,
  };
}

export interface StackedRefreshYearResult {
  targetYear: number;
  sharesPerGrant: number;
  totalRefreshShares: number;
  breakdownByGrantYear: {
    grantYear: number;
    shares: number;
    grantTotalShares: number;
    prorationFactor: number;
  }[];
}

/**
 * Simulates recurring annual Refresh GSU grants (one grant every year starting from `startYear`,
 * each valued at `annualRefreshUsd`, prorated by `hireDateIso` for the first performance year,
 * converted to integer shares at `livePriceUsd`, first vest landing in April of each grant year,
 * distributed over 4 years using `yearlyPcts`).
 * Returns the total stacked Refresh GSU shares vesting in `targetYear`.
 */
export function computeAnnualStackedRefreshShares(params: {
  annualRefreshUsd: number;
  livePriceUsd: number;
  startYear: number;
  targetYear: number;
  yearlyPcts: number[];
  hireDateIso?: string | null;
  perfCutoffMmdd?: string | null;
  firstVestMonth?: number;
  vestDay?: number;
  frequency?: "monthly" | "quarterly";
}): StackedRefreshYearResult {
  const {
    annualRefreshUsd,
    livePriceUsd,
    startYear,
    targetYear,
    yearlyPcts,
    hireDateIso = null,
    perfCutoffMmdd = "12-31",
    firstVestMonth = 4,
    vestDay = 25,
    frequency = "monthly",
  } = params;

  if (
    !Number.isFinite(annualRefreshUsd) ||
    annualRefreshUsd <= 0 ||
    !Number.isFinite(livePriceUsd) ||
    livePriceUsd <= 0 ||
    targetYear < startYear
  ) {
    return {
      targetYear,
      sharesPerGrant: 0,
      totalRefreshShares: 0,
      breakdownByGrantYear: [],
    };
  }

  const fullSharesPerGrant = Math.max(1, Math.round(annualRefreshUsd / livePriceUsd));
  const yearPrefix = `${targetYear}-`;
  const mm = String(Math.max(1, Math.min(12, firstVestMonth))).padStart(2, "0");
  const dd = String(Math.max(1, Math.min(28, vestDay))).padStart(2, "0");

  const firstRelevantGrantYear = Math.max(startYear, targetYear - yearlyPcts.length);
  const breakdownByGrantYear: {
    grantYear: number;
    shares: number;
    grantTotalShares: number;
    prorationFactor: number;
  }[] = [];
  let totalRefreshShares = 0;

  for (let grantYear = firstRelevantGrantYear; grantYear <= targetYear; grantYear++) {
    const proration = computeHireDateProration(hireDateIso, grantYear, perfCutoffMmdd);
    if (proration.factor <= 0) continue;
    const effectiveGrantUsd = annualRefreshUsd * proration.factor;
    const grantTotalShares = Math.max(1, Math.round(effectiveGrantUsd / livePriceUsd));

    const { vests } = buildVestScheduleFromYearlyRatios({
      totalShares: grantTotalShares,
      yearlyPcts,
      startDateIso: `${grantYear}-${mm}-${dd}`,
      frequency,
    });
    const yrShares = vests
      .filter((v) => v.vestDate.startsWith(yearPrefix))
      .reduce((s, v) => s + (Number(v.quantity) || 0), 0);
    if (yrShares > 0) {
      breakdownByGrantYear.push({
        grantYear,
        shares: yrShares,
        grantTotalShares,
        prorationFactor: proration.factor,
      });
      totalRefreshShares += yrShares;
    }
  }

  return {
    targetYear,
    sharesPerGrant: fullSharesPerGrant,
    totalRefreshShares,
    breakdownByGrantYear,
  };
}

/**
 * Taiwan Individual Income Tax calculator.
 * Net Taxable Income = Gross Income - Exemptions & Deductions (approx $446,000 for single worker).
 */
export function calculateTaiwanIncomeTax(annualGrossIncome: number): number {
  const totalDeduction = 446000;
  const netTaxable = Math.max(0, annualGrossIncome - totalDeduction);

  let tax = 0;
  if (netTaxable <= 590000) {
    tax = netTaxable * 0.05;
  } else if (netTaxable <= 1330000) {
    tax = netTaxable * 0.12 - 41300;
  } else if (netTaxable <= 2660000) {
    tax = netTaxable * 0.20 - 147700;
  } else if (netTaxable <= 4980000) {
    tax = netTaxable * 0.30 - 413700;
  } else {
    tax = netTaxable * 0.40 - 911700;
  }
  return Math.round(tax);
}
