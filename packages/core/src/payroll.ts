import {
  type Database,
  forecastSettings,
  instruments,
  payrollLines,
  payrollProfiles,
  priceSnapshots,
  rsuGrants,
  rsuVests,
  transactions,
} from "@acc/db";
import { and, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { getBaseCurrency } from "./currency";
import { getTaipeiDateParts } from "./dates";
import { fxRateToBase, latestFxRates, toBaseMinor } from "./net-worth";
import {
  advanceRecurringDate,
  initialNextRunDate,
  parseIsoDate,
} from "./recurring";
import {
  computeAnnualStackedRefreshShares,
  computeHireDateProration,
  parsePerfCutoffMmdd,
  parseRefreshRatios,
} from "./rsu-math";
import { todayIsoDate } from "./sync";

export interface PayrollTotals {
  earningsMinor: bigint;
  deductionsMinor: bigint;
  netMinor: bigint;
}

/** Taiwan statutory 5% withholding on non-monthly bonus >= NT$88,501. */
export function computeBonusWithholdingMinor(annualBonusMinor: bigint): bigint {
  return annualBonusMinor >= 8_850_100n ? (annualBonusMinor * 5n) / 100n : 0n;
}

/** Compute net vested RSU shares after sell-to-cover percentage. */
export function computeNetRsuQty(quantity: number | string, sellToCoverPct: number | string): number {
  const qty = Number(quantity) || 0;
  const pct = Math.min(100, Math.max(0, Number(sellToCoverPct) || 0));
  return qty * (1 - pct / 100);
}

interface ResolvedGrantQuote {
  symbol: string;
  market: "TW" | "US";
  unitPrice: number;
  priceCurrency: string;
  priceAsOf: string | null;
  priceSource: string;
  sellToCoverPct: number;
  isDummy: boolean;
}

/** Batch-resolve latest market price snapshots for all RSU grants (avoids N+1 queries). */
async function resolveGrantLatestQuotes(
  db: Database,
  grants: {
    id: string;
    symbol: string;
    market: string;
    estimatedPrice: string | null;
    sellToCoverPct: string | null;
    isDummy: boolean;
  }[],
): Promise<Map<string, ResolvedGrantQuote>> {
  const result = new Map<string, ResolvedGrantQuote>();
  if (grants.length === 0) return result;

  const symbols = Array.from(new Set(grants.map((g) => g.symbol.toUpperCase())));
  const instRows = await db
    .select({ id: instruments.id, symbol: instruments.symbol, market: instruments.market })
    .from(instruments)
    .where(inArray(instruments.symbol, symbols));

  const instIdByKey = new Map<string, string>();
  for (const row of instRows) {
    instIdByKey.set(`${row.symbol.toUpperCase()}::${row.market}`, row.id);
  }

  const instIds = Array.from(new Set(instRows.map((r) => r.id)));
  const latestSnapByInstId = new Map<
    string,
    { price: number; currency: string; asOf: string | null; source: string }
  >();
  if (instIds.length > 0) {
    const snaps = await db
      .select()
      .from(priceSnapshots)
      .where(inArray(priceSnapshots.instrumentId, instIds))
      .orderBy(desc(priceSnapshots.asOf), desc(priceSnapshots.createdAt));
    for (const s of snaps) {
      if (!latestSnapByInstId.has(s.instrumentId) && Number(s.price) > 0) {
        latestSnapByInstId.set(s.instrumentId, {
          price: Number(s.price),
          currency: s.currency.toUpperCase(),
          asOf: s.asOf,
          source: s.source || "market",
        });
      }
    }
  }

  for (const g of grants) {
    const symbol = g.symbol.toUpperCase();
    const market = g.market as "TW" | "US";
    const instId = instIdByKey.get(`${symbol}::${market}`);
    const snap = instId ? latestSnapByInstId.get(instId) : undefined;
    result.set(g.id, {
      symbol,
      market,
      unitPrice: snap ? snap.price : Number(g.estimatedPrice || 0),
      priceCurrency: snap ? snap.currency : market === "TW" ? "TWD" : "USD",
      priceAsOf: snap ? snap.asOf : null,
      priceSource: snap ? snap.source : "estimated",
      sellToCoverPct: Number(g.sellToCoverPct || 0),
      isDummy: Boolean(g.isDummy),
    });
  }
  return result;
}

export function sumPayrollLines(
  lines: { kind: string; amountMinor: bigint }[],
): PayrollTotals {
  let earningsMinor = 0n;
  let deductionsMinor = 0n;
  for (const line of lines) {
    if (line.kind === "earning") earningsMinor += line.amountMinor;
    else deductionsMinor += line.amountMinor;
  }
  return { earningsMinor, deductionsMinor, netMinor: earningsMinor - deductionsMinor };
}

export interface PayrollLineBreakdown {
  name: string;
  kind: "earning" | "deduction";
  monthlyMinor: bigint;
  annualMinor: bigint;
  taxExempt: boolean;
}

export interface ExpectedPayrollSummary {
  monthlyEarningsMinor: bigint;
  /** Base salary component (e.g. 基本薪資/本薪) that scales with annual salary raises */
  monthlyBaseSalaryMinor: bigint;
  monthlyDeductionsMinor: bigint;
  monthlyNetMinor: bigint;
  monthlyWithheldTaxMinor: bigint;
  monthlyPensionSelfMinor: bigint;
  /** Monthly total of all tax-exempt payroll lines (exempt earnings + exempt deductions like 勞退自提) */
  monthlyTaxExemptMinor: bigint;
  /** Monthly NHI (全民健保費) deduction from active payroll lines */
  monthlyHealthInsMinor: bigint;
  /** Monthly Labor / statutory social insurance (勞保/公保/國保) deduction from active payroll lines */
  monthlyLaborInsMinor: bigint;
  annualNetMinor: bigint;
  dayOfMonth: number;
  currency: string;
  lines: PayrollLineBreakdown[];
}

/**
 * Shared single source of truth for a user's expected monthly & annual net take-home pay
 * computed from all active `payroll_profiles` and their `payroll_lines` via `sumPayrollLines`.
 */
export async function getExpectedPayrollTotals(
  db: Database,
  userId: string,
): Promise<ExpectedPayrollSummary> {
  const profiles = await db
    .select()
    .from(payrollProfiles)
    .where(and(eq(payrollProfiles.userId, userId), eq(payrollProfiles.active, true)));

  if (profiles.length === 0) {
    return {
      monthlyEarningsMinor: 0n,
      monthlyBaseSalaryMinor: 0n,
      monthlyDeductionsMinor: 0n,
      monthlyNetMinor: 0n,
      monthlyWithheldTaxMinor: 0n,
      monthlyPensionSelfMinor: 0n,
      monthlyTaxExemptMinor: 0n,
      monthlyHealthInsMinor: 0n,
      monthlyLaborInsMinor: 0n,
      annualNetMinor: 0n,
      dayOfMonth: 25,
      currency: "TWD",
      lines: [],
    };
  }

  const lines = await db
    .select()
    .from(payrollLines)
    .where(inArray(payrollLines.profileId, profiles.map((p) => p.id)))
    .orderBy(payrollLines.sortOrder);

  const linesByProfile = new Map<string, typeof lines>();
  for (const l of lines) {
    const list = linesByProfile.get(l.profileId);
    if (list) list.push(l);
    else linesByProfile.set(l.profileId, [l]);
  }

  let monthlyEarningsMinor = 0n;
  let monthlyBaseSalaryMinor = 0n;
  let monthlyDeductionsMinor = 0n;
  let monthlyNetMinor = 0n;
  let monthlyWithheldTaxMinor = 0n;
  let monthlyPensionSelfMinor = 0n;
  let monthlyTaxExemptMinor = 0n;
  let monthlyHealthInsMinor = 0n;
  let monthlyLaborInsMinor = 0n;
  const lineBreakdown: PayrollLineBreakdown[] = [];

  for (const p of profiles) {
    const pLines = linesByProfile.get(p.id) ?? [];
    const totals = sumPayrollLines(pLines);
    monthlyEarningsMinor += totals.earningsMinor;
    monthlyDeductionsMinor += totals.deductionsMinor;
    monthlyNetMinor += totals.netMinor > 0n ? totals.netMinor : totals.earningsMinor;
    let profileBaseSalary = 0n;
    const hasExplicitTaxExempt = pLines.some((l) => Boolean(l.taxExempt));
    for (const l of pLines) {
      const isTaxExempt = Boolean(l.taxExempt);
      lineBreakdown.push({
        name: l.name,
        kind: l.kind === "earning" ? "earning" : "deduction",
        monthlyMinor: l.amountMinor,
        annualMinor: l.amountMinor * 12n,
        taxExempt: isTaxExempt,
      });
      if (
        l.kind === "earning" &&
        (l.name.includes("基本薪資") || l.name.includes("本薪") || l.name.includes("月薪"))
      ) {
        profileBaseSalary += l.amountMinor;
      }
      if (l.kind === "deduction" && (l.name.includes("所得稅") || l.name.includes("預扣"))) {
        monthlyWithheldTaxMinor += l.amountMinor;
      }
      const isLegacyPension = l.kind === "deduction" && (l.name.includes("自提") || l.name.includes("退休金"));
      if (isLegacyPension) {
        monthlyPensionSelfMinor += l.amountMinor;
      }
      if (hasExplicitTaxExempt ? isTaxExempt : isLegacyPension) {
        monthlyTaxExemptMinor += l.amountMinor;
      }
      if (l.kind === "deduction" && l.name.includes("健保")) {
        monthlyHealthInsMinor += l.amountMinor;
      }
      if (
        l.kind === "deduction" &&
        (l.name.includes("勞保") ||
          l.name.includes("公保") ||
          l.name.includes("國保") ||
          l.name.includes("農保"))
      ) {
        monthlyLaborInsMinor += l.amountMinor;
      }
    }
    monthlyBaseSalaryMinor += profileBaseSalary > 0n ? profileBaseSalary : totals.earningsMinor;
  }

  return {
    monthlyEarningsMinor,
    monthlyBaseSalaryMinor,
    monthlyDeductionsMinor,
    monthlyNetMinor,
    monthlyWithheldTaxMinor,
    monthlyPensionSelfMinor,
    monthlyTaxExemptMinor,
    monthlyHealthInsMinor,
    monthlyLaborInsMinor,
    annualNetMinor: monthlyNetMinor * 12n,
    dayOfMonth: profiles[0]?.dayOfMonth || 25,
    currency: profiles[0]?.currency || "TWD",
    lines: lineBreakdown,
  };
}

/**
 * Pure helper: computes annual bonus from annual gross monthly earnings total
 * (default 15% of annual gross salary earnings).
 */
export function computeAnnualBonusMinor(
  annualGrossMinor: bigint,
  bonusRatePct: number = 15,
): bigint {
  if (annualGrossMinor <= 0n || bonusRatePct <= 0) return 0n;
  const bps = BigInt(Math.round(bonusRatePct * 100));
  return (annualGrossMinor * bps) / 10000n;
}

export interface RaiseAdjustedPayrollResult {
  raisePct: number;
  /** Effective raise % applied in targetYear's raiseMonth (prorated by hireDate for first raise year) */
  effectiveYearRaisePct: number;
  raiseMonth: number;
  yearsFromBase: number;
  preRaiseMonthlyGrossMinor: bigint;
  postRaiseMonthlyGrossMinor: bigint;
  preRaiseMonthlyNetMinor: bigint;
  postRaiseMonthlyNetMinor: bigint;
  annualGrossMinor: bigint;
  annualNetMinor: bigint;
  annualDeductionsMinor: bigint;
  annualPayrollWithheldTaxMinor: bigint;
}

/**
 * Pure helper: compounds annual salary raises taking effect in `raiseMonth` (default March = 3)
 * for years strictly after `baseYear`.
 * - In `baseYear` (or when raisePct <= 0): returns exact current payslip totals.
 * - For each subsequent year y = baseYear+1 .. targetYear:
 *   - Effective raise for year y = `annualRaisePct * computeHireDateProration(hireDateIso, y).factor`
 *     (e.g. hired mid-year -> first raise is prorated by days worked / 365; subsequent years are full raise).
 *   - Months 1..(raiseMonth - 1) stay at previous cumulative factor; Months raiseMonth..12 use new factor.
 *   - Only `monthlyBaseSalaryMinor` (基本薪資) scales; fixed allowances stay flat.
 *   - Incremental salary raise applies statutory 5% tax withholding estimate; labor/health/pension stay at ceiling.
 */
export function computeRaiseAdjustedAnnualPayroll(params: {
  monthlyGrossMinor: bigint;
  monthlyBaseSalaryMinor?: bigint;
  monthlyDeductionsMinor: bigint;
  monthlyNetMinor: bigint;
  monthlyWithheldTaxMinor: bigint;
  targetYear: number;
  baseYear: number;
  annualRaisePct: number;
  raiseMonth?: number;
  hireDateIso?: string | null;
  perfCutoffMmdd?: string | null;
}): RaiseAdjustedPayrollResult {
  const raiseMonth = Math.max(1, Math.min(12, Math.round(params.raiseMonth ?? 3)));
  const raisePct = Number.isFinite(params.annualRaisePct) && params.annualRaisePct > 0 ? params.annualRaisePct : 0;
  const yearsFromBase = Math.max(0, params.targetYear - params.baseYear);

  if (yearsFromBase === 0 || raisePct <= 0 || params.monthlyGrossMinor <= 0n) {
    return {
      raisePct,
      effectiveYearRaisePct: 0,
      raiseMonth,
      yearsFromBase,
      preRaiseMonthlyGrossMinor: params.monthlyGrossMinor,
      postRaiseMonthlyGrossMinor: params.monthlyGrossMinor,
      preRaiseMonthlyNetMinor: params.monthlyNetMinor,
      postRaiseMonthlyNetMinor: params.monthlyNetMinor,
      annualGrossMinor: params.monthlyGrossMinor * 12n,
      annualNetMinor: params.monthlyNetMinor * 12n,
      annualDeductionsMinor: params.monthlyDeductionsMinor * 12n,
      annualPayrollWithheldTaxMinor: params.monthlyWithheldTaxMinor * 12n,
    };
  }

  const baseSalary =
    params.monthlyBaseSalaryMinor && params.monthlyBaseSalaryMinor > 0n
      ? params.monthlyBaseSalaryMinor
      : params.monthlyGrossMinor;
  const fixedAllowances =
    params.monthlyGrossMinor > baseSalary ? params.monthlyGrossMinor - baseSalary : 0n;

  const r = raisePct / 100;
  let prevFactor = 1;
  let currFactor = 1;
  let effectiveYearRaisePct = raisePct;

  for (let yr = params.baseYear + 1; yr <= params.targetYear; yr++) {
    prevFactor = currFactor;
    const proration = computeHireDateProration(params.hireDateIso, yr, params.perfCutoffMmdd);
    const yrRate = r * proration.factor;
    currFactor = prevFactor * (1 + yrRate);
    effectiveYearRaisePct = Math.round(yrRate * 10000) / 100;
  }

  const scaleBaseMinor = (factor: number): bigint =>
    BigInt(Math.round(Number(baseSalary) * factor / 100)) * 100n;

  const preRaiseMonthlyGrossMinor = scaleBaseMinor(prevFactor) + fixedAllowances;
  const postRaiseMonthlyGrossMinor = scaleBaseMinor(currFactor) + fixedAllowances;

  const preIncGross =
    preRaiseMonthlyGrossMinor > params.monthlyGrossMinor
      ? preRaiseMonthlyGrossMinor - params.monthlyGrossMinor
      : 0n;
  const postIncGross =
    postRaiseMonthlyGrossMinor > params.monthlyGrossMinor
      ? postRaiseMonthlyGrossMinor - params.monthlyGrossMinor
      : 0n;

  // Taiwan statutory 5% withholding estimate on incremental raise
  const preIncTax = (preIncGross * 5n) / 100n;
  const postIncTax = (postIncGross * 5n) / 100n;

  const preRaiseMonthlyNetMinor = params.monthlyNetMinor + preIncGross - preIncTax;
  const postRaiseMonthlyNetMinor = params.monthlyNetMinor + postIncGross - postIncTax;

  const preMonths = BigInt(raiseMonth - 1);
  const postMonths = BigInt(12 - (raiseMonth - 1));

  const annualGrossMinor =
    preRaiseMonthlyGrossMinor * preMonths + postRaiseMonthlyGrossMinor * postMonths;
  const annualNetMinor =
    preRaiseMonthlyNetMinor * preMonths + postRaiseMonthlyNetMinor * postMonths;
  const annualIncTax = preIncTax * preMonths + postIncTax * postMonths;
  const annualDeductionsMinor = params.monthlyDeductionsMinor * 12n + annualIncTax;
  const annualPayrollWithheldTaxMinor = params.monthlyWithheldTaxMinor * 12n + annualIncTax;

  return {
    raisePct,
    effectiveYearRaisePct,
    raiseMonth,
    yearsFromBase,
    preRaiseMonthlyGrossMinor,
    postRaiseMonthlyGrossMinor,
    preRaiseMonthlyNetMinor,
    postRaiseMonthlyNetMinor,
    annualGrossMinor,
    annualNetMinor,
    annualDeductionsMinor,
    annualPayrollWithheldTaxMinor,
  };
}

export interface RsuCompensationGrant {
  grantId: string;
  grantName: string;
  symbol: string;
  market: string;
  isDummy: boolean;
  grantUsdAmount: number | null;
  totalShares: number;
  vestedShares: number;
  pendingShares: number;
  unitPrice: number;
  priceCurrency: string;
  priceAsOf: string | null;
  priceSource: string;
  fxRateToBase: number;
  totalNativeMinor: bigint;
  totalBaseMinor: bigint;
  /** Actual FMV sum of already-vested lots (using recorded vestPrice) */
  vestedTaxableNativeMinor: bigint;
  /** Taxable native total: vested lots @ actual vestPrice + pending lots @ live price */
  taxableNativeMinor: bigint;
  /** Taxable base total converted via FX rate for Taiwan income tax calculation */
  taxableBaseMinor: bigint;
}

export interface RefreshRsuConfig {
  annualUsd: number;
  startYear: number;
  ratios: [number, number, number, number];
  firstVestMonth: number;
  symbol: string;
  livePriceUsd: number;
  sharesPerGrant: number;
  hireDate: string | null;
  perfCutoffMmdd: string;
  firstYearProrationFactor: number;
  firstYearDaysWorked: number;
  firstYearDaysInYear: number;
  firstYearShares: number;
}

export interface AnnualTotalCompensationSummary {
  year: number;
  currency: string;
  // 1. Monthly Payroll (Take-Home & Gross, with March-effective annual raise assumption)
  paydayOfMonth: number;
  raiseMonth: number;
  annualRaisePct: number;
  /** Effective raise % in targetYear's raiseMonth (reflecting hire-date proration in the first raise year) */
  effectiveYearRaisePct: number;
  /** Recurring annual Refresh GSU simulation settings (single config auto-stacked every April) */
  refreshRsuConfig: RefreshRsuConfig;
  preRaiseMonthlyGrossMinor: bigint;
  postRaiseMonthlyGrossMinor: bigint;
  preRaiseMonthlyNetMinor: bigint;
  postRaiseMonthlyNetMinor: bigint;
  monthlyPayrollNetMinor: bigint;
  monthlyPayrollGrossMinor: bigint;
  monthlyPayrollDeductionsMinor: bigint;
  monthlyWithheldTaxMinor: bigint;
  annualPayrollNetMinor: bigint;
  annualPayrollGrossMinor: bigint;
  annualPayrollDeductionsMinor: bigint;
  payrollLinesBreakdown: PayrollLineBreakdown[];
  /** Annual labor pension self-contribution (勞退自提, tax-exempt under Labor Pension Act Art. 14) */
  annualPensionSelfMinor: bigint;
  /** Annual total of all tax-exempt payroll lines (marked taxExempt, or legacy 勞退自提 fallback) */
  annualTaxExemptPayrollMinor: bigint;
  /** Annual NHI (全民健保費) from payroll × 12 (eligible for uncapped itemized deduction) */
  annualHealthInsMinor: bigint;
  /** Annual Labor/social insurance (勞保費) from payroll × 12 (uncapped from 2026+) */
  annualLaborInsMinor: bigint;
  /** Estimated annual withheld tax: monthly payroll tax withheld × 12 + 5% statutory bonus withholding */
  annualWithheldTaxMinor: bigint;
  // 2. Annual Bonus (bonusRatePct% of annual gross monthly income total, prorated on first cycle by hireDate + perfCutoffMmdd)
  bonusRatePct: number;
  bonusMonth: number;
  bonusProrationFactor: number;
  annualBonusMinor: bigint;
  // 3. RSU/GSU Stock Compensation for targetYear
  /** Live market value of targetYear shares (totalShares × live quote × FX) */
  annualRsuMinor: bigint;
  /** Taxable GSU income: vested lots @ actual release FMV (vestPrice) + pending lots @ live quote */
  annualRsuTaxableMinor: bigint;
  /** Sellable fraction (default 1/3 sold each year, e.g. to fund USD insurance) */
  rsuSellFraction: number;
  annualRsuSellableMinor: bigint;
  annualRsuRetainedMinor: bigint;
  rsuTotalShares: number;
  rsuBreakdown: RsuCompensationGrant[];
  // Totals
  /** Spendable salary + March bonus cash income (excluding stock) */
  annualCashIncomeMinor: bigint;
  /** Spendable cash + 1/3 sold RSU proceeds */
  annualSpendableIncomeMinor: bigint;
  /** Full total compensation (salary net + March bonus + 100% RSU) */
  totalAnnualIncomeMinor: bigint;
  monthlyEquivalentIncomeMinor: bigint;
}

/**
 * Unified Annual Total Compensation calculation for a target year:
 *   Total = Annual Net Payroll (monthly net × 12)
 *         + Annual Bonus (bonusRatePct% of annual gross monthly earnings)
 *         + Target-Year RSU Vesting Value (live stock price × FX rate)
 */
export async function getAnnualTotalCompensation(
  db: Database,
  userId: string,
  targetYear: number,
  baseCurrency?: string,
  existingRates?: Map<string, string>,
  bonusRatePct: number = 15,
): Promise<AnnualTotalCompensationSummary> {
  const base = (baseCurrency || getBaseCurrency()).toUpperCase();
  const nowParts = getTaipeiDateParts();
  const [payroll, rates, grants, [settings]] = await Promise.all([
    getExpectedPayrollTotals(db, userId),
    existingRates ? Promise.resolve(existingRates) : latestFxRates(db),
    db
      .select()
      .from(rsuGrants)
      .where(and(eq(rsuGrants.userId, userId), eq(rsuGrants.active, true))),
    db
      .select({
        paydayDay: forecastSettings.paydayDay,
        annualRaisePct: forecastSettings.annualRaisePct,
        raiseMonth: forecastSettings.raiseMonth,
        bonusRatePct: forecastSettings.bonusRatePct,
        bonusMonth: forecastSettings.bonusMonth,
        annualRefreshRsuUsd: forecastSettings.annualRefreshRsuUsd,
        refreshRsuStartYear: forecastSettings.refreshRsuStartYear,
        refreshRsuFirstVestMonth: forecastSettings.refreshRsuFirstVestMonth,
        refreshRsuRatios: forecastSettings.refreshRsuRatios,
        hireDate: forecastSettings.hireDate,
        perfCutoffMmdd: forecastSettings.perfCutoffMmdd,
      })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, userId))
      .limit(1),
  ]);

  const annualRaisePct = Number(settings?.annualRaisePct ?? 0) || 0;
  const raiseMonth = settings?.raiseMonth ?? 3;
  const baseYear = nowParts.month < raiseMonth ? nowParts.year - 1 : nowParts.year;
  const effectiveBonusRatePct =
    settings?.bonusRatePct != null ? Number(settings.bonusRatePct) || 0 : bonusRatePct;
  const bonusMonth = settings?.bonusMonth ?? 3;
  const annualRefreshRsuUsd = Number(settings?.annualRefreshRsuUsd ?? 0) || 0;
  const refreshRsuStartYear = settings?.refreshRsuStartYear ?? baseYear + 1;
  const refreshRsuFirstVestMonth = settings?.refreshRsuFirstVestMonth ?? 4;
  const refreshRsuRatios = parseRefreshRatios(settings?.refreshRsuRatios);
  const hireDate = settings?.hireDate ?? null;
  const perfCutoffMmdd = parsePerfCutoffMmdd(settings?.perfCutoffMmdd).mmdd;

  const baseMonthlyNetMinor = toBaseMinor(payroll.monthlyNetMinor, payroll.currency, base, rates);
  const baseMonthlyGrossMinor = toBaseMinor(payroll.monthlyEarningsMinor, payroll.currency, base, rates);
  const baseMonthlyBaseSalaryMinor = toBaseMinor(payroll.monthlyBaseSalaryMinor, payroll.currency, base, rates);
  const baseMonthlyDeductionsMinor = toBaseMinor(payroll.monthlyDeductionsMinor, payroll.currency, base, rates);
  const baseMonthlyWithheldTaxMinor = toBaseMinor(payroll.monthlyWithheldTaxMinor, payroll.currency, base, rates);
  const monthlyPensionSelfMinor = toBaseMinor(payroll.monthlyPensionSelfMinor, payroll.currency, base, rates);
  const monthlyTaxExemptMinor = toBaseMinor(payroll.monthlyTaxExemptMinor, payroll.currency, base, rates);
  const monthlyHealthInsMinor = toBaseMinor(payroll.monthlyHealthInsMinor, payroll.currency, base, rates);
  const monthlyLaborInsMinor = toBaseMinor(payroll.monthlyLaborInsMinor, payroll.currency, base, rates);

  const raised = computeRaiseAdjustedAnnualPayroll({
    monthlyGrossMinor: baseMonthlyGrossMinor,
    monthlyBaseSalaryMinor: baseMonthlyBaseSalaryMinor,
    monthlyDeductionsMinor: baseMonthlyDeductionsMinor,
    monthlyNetMinor: baseMonthlyNetMinor,
    monthlyWithheldTaxMinor: baseMonthlyWithheldTaxMinor,
    targetYear,
    baseYear,
    annualRaisePct,
    raiseMonth,
    hireDateIso: hireDate,
    perfCutoffMmdd,
  });

  const annualPayrollNetMinor = raised.annualNetMinor;
  const annualPayrollGrossMinor = raised.annualGrossMinor;
  const annualPayrollDeductionsMinor = raised.annualDeductionsMinor;
  const monthlyPayrollNetMinor = annualPayrollNetMinor / 12n;
  const monthlyPayrollGrossMinor = annualPayrollGrossMinor / 12n;
  const monthlyPayrollDeductionsMinor = annualPayrollDeductionsMinor / 12n;
  const monthlyWithheldTaxMinor = raised.annualPayrollWithheldTaxMinor / 12n;

  const payrollLinesBreakdown: PayrollLineBreakdown[] = payroll.lines.map((l) => {
    const monthlyBase = toBaseMinor(l.monthlyMinor, payroll.currency, base, rates);
    return {
      name: l.name,
      kind: l.kind,
      monthlyMinor: monthlyBase,
      annualMinor: monthlyBase * 12n,
      taxExempt: l.taxExempt,
    };
  });
  const annualPensionSelfMinor = monthlyPensionSelfMinor * 12n;
  const annualTaxExemptPayrollMinor = monthlyTaxExemptMinor * 12n;
  const annualHealthInsMinor = monthlyHealthInsMinor * 12n;
  const annualLaborInsMinor = monthlyLaborInsMinor * 12n;
  const bonusProration = computeHireDateProration(hireDate, targetYear, perfCutoffMmdd);
  const fullBonusMinor = computeAnnualBonusMinor(annualPayrollGrossMinor, effectiveBonusRatePct);
  const annualBonusMinor = BigInt(Math.round(Number(fullBonusMinor) * bonusProration.factor));
  const bonusWithholdingMinor = computeBonusWithholdingMinor(annualBonusMinor);
  const annualWithheldTaxMinor = raised.annualPayrollWithheldTaxMinor + bonusWithholdingMinor;

  // RSU/GSU Vesting Value for targetYear
  const rsuBreakdown: RsuCompensationGrant[] = [];
  let annualRsuMinor = 0n;
  let annualRsuTaxableMinor = 0n;
  let rsuTotalShares = 0;

  if (grants.length > 0) {
    const yearPrefix = `${targetYear}-`;
    const [allVests, grantQuotes] = await Promise.all([
      db
        .select()
        .from(rsuVests)
        .where(inArray(rsuVests.grantId, grants.map((g) => g.id))),
      resolveGrantLatestQuotes(db, grants),
    ]);

    const vestsByGrant = new Map<string, typeof allVests>();
    for (const v of allVests) {
      if (!v.vestDate.startsWith(yearPrefix)) continue;
      const list = vestsByGrant.get(v.grantId);
      if (list) list.push(v);
      else vestsByGrant.set(v.grantId, [v]);
    }

    for (const g of grants) {
      const yearVests = vestsByGrant.get(g.id) ?? [];
      if (yearVests.length === 0) continue;

      let totalShares = 0;
      let vestedShares = 0;
      let pendingShares = 0;
      let vestedActualNative = 0;
      let marketValuedTaxShares = 0;
      for (const v of yearVests) {
        const pct = v.sellToCoverPct != null ? Number(v.sellToCoverPct) : Number(g.sellToCoverPct || 0);
        const netQty = computeNetRsuQty(v.quantity, pct);
        totalShares += netQty;
        const recordedFmv = Number(v.vestPrice || 0);
        if (v.status === "vested" || v.status === "sold") {
          vestedShares += netQty;
          if (recordedFmv > 0) {
            vestedActualNative += netQty * recordedFmv;
          } else {
            marketValuedTaxShares += netQty;
          }
        } else {
          pendingShares += netQty;
          marketValuedTaxShares += netQty;
        }
      }

      const quote = grantQuotes.get(g.id)!;
      const { symbol, market, unitPrice, priceCurrency, priceAsOf, priceSource } = quote;

      const totalNativeMinor = BigInt(Math.round(totalShares * unitPrice * 100));
      const totalBaseMinor = toBaseMinor(totalNativeMinor, priceCurrency, base, rates);
      const vestedTaxableNativeMinor = BigInt(Math.round(vestedActualNative * 100));
      const taxableNativeMinor = BigInt(
        Math.round((vestedActualNative + marketValuedTaxShares * unitPrice) * 100),
      );
      const taxableBaseMinor = toBaseMinor(taxableNativeMinor, priceCurrency, base, rates);
      const fxRate = Number(fxRateToBase(priceCurrency, base, rates) ?? 1) || 1;

      rsuBreakdown.push({
        grantId: g.id,
        grantName: g.name,
        symbol,
        market,
        isDummy: Boolean(g.isDummy),
        grantUsdAmount: g.grantUsdAmount != null ? Number(g.grantUsdAmount) : null,
        totalShares: Number(totalShares.toFixed(4)),
        vestedShares: Number(vestedShares.toFixed(4)),
        pendingShares: Number(pendingShares.toFixed(4)),
        unitPrice,
        priceCurrency,
        priceAsOf,
        priceSource,
        fxRateToBase: fxRate,
        totalNativeMinor,
        totalBaseMinor,
        vestedTaxableNativeMinor,
        taxableNativeMinor,
        taxableBaseMinor,
      });

      annualRsuMinor += totalBaseMinor;
      annualRsuTaxableMinor += taxableBaseMinor;
      rsuTotalShares += totalShares;
    }
  }

  // Resolve primary US GSU live price for recurring annual Refresh GSU simulation (even if real grant finished vesting)
  const primaryUsGrant = grants.find((g) => !g.isDummy && g.market === "US") ?? grants.find((g) => g.market === "US");
  const refreshSymbol = (primaryUsGrant?.symbol || "").toUpperCase();
  let refreshLivePriceUsd =
    (refreshSymbol
      ? rsuBreakdown.find((r) => r.symbol === refreshSymbol && r.unitPrice > 0)?.unitPrice
      : undefined) ??
    Number(primaryUsGrant?.estimatedPrice || 0);
  let refreshPriceAsOf: string | null =
    (refreshSymbol ? rsuBreakdown.find((r) => r.symbol === refreshSymbol)?.priceAsOf : null) ?? null;
  let refreshPriceSource =
    (refreshSymbol ? rsuBreakdown.find((r) => r.symbol === refreshSymbol)?.priceSource : null) ?? "yahoo";

  if (refreshSymbol && (refreshLivePriceUsd <= 0 || !refreshPriceAsOf)) {
    const [inst] = await db
      .select({ id: instruments.id })
      .from(instruments)
      .where(and(eq(instruments.symbol, refreshSymbol), eq(instruments.market, "US")))
      .limit(1);
    if (inst) {
      const [snap] = await db
        .select()
        .from(priceSnapshots)
        .where(eq(priceSnapshots.instrumentId, inst.id))
        .orderBy(desc(priceSnapshots.asOf), desc(priceSnapshots.createdAt))
        .limit(1);
      if (snap && Number(snap.price) > 0) {
        refreshLivePriceUsd = Number(snap.price);
        refreshPriceAsOf = snap.asOf;
        refreshPriceSource = snap.source || "yahoo";
      }
    }
  }

  const refreshSharesPerGrant =
    annualRefreshRsuUsd > 0 && refreshLivePriceUsd > 0
      ? Math.max(1, Math.round(annualRefreshRsuUsd / refreshLivePriceUsd))
      : 0;
  const firstYearProration = computeHireDateProration(hireDate, refreshRsuStartYear, perfCutoffMmdd);
  const firstYearShares =
    annualRefreshRsuUsd > 0 && refreshLivePriceUsd > 0 && firstYearProration.factor > 0
      ? Math.max(1, Math.round((annualRefreshRsuUsd * firstYearProration.factor) / refreshLivePriceUsd))
      : 0;

  if (annualRefreshRsuUsd > 0 && refreshLivePriceUsd > 0 && targetYear >= refreshRsuStartYear) {
    const stacked = computeAnnualStackedRefreshShares({
      annualRefreshUsd: annualRefreshRsuUsd,
      livePriceUsd: refreshLivePriceUsd,
      startYear: refreshRsuStartYear,
      targetYear,
      yearlyPcts: refreshRsuRatios,
      hireDateIso: hireDate,
      perfCutoffMmdd,
      firstVestMonth: refreshRsuFirstVestMonth,
      vestDay: 25,
      frequency: "monthly",
    });

    if (stacked.totalRefreshShares > 0) {
      const totalNativeMinor = BigInt(
        Math.round(stacked.totalRefreshShares * refreshLivePriceUsd * 100),
      );
      const totalBaseMinor = toBaseMinor(totalNativeMinor, "USD", base, rates);
      const fxRateToBase =
        base === "USD" ? 1 : Number(toBaseMinor(1000000n, "USD", base, rates)) / 1000000;

      rsuBreakdown.push({
        grantId: `auto-refresh-${targetYear}`,
        grantName: `模擬年度 Refresh（每年 US$${annualRefreshRsuUsd.toLocaleString()} · ${refreshRsuFirstVestMonth}月首發）`,
        symbol: refreshSymbol,
        market: "US",
        isDummy: true,
        grantUsdAmount: annualRefreshRsuUsd,
        totalShares: stacked.totalRefreshShares,
        vestedShares: 0,
        pendingShares: stacked.totalRefreshShares,
        unitPrice: refreshLivePriceUsd,
        priceCurrency: "USD",
        priceAsOf: refreshPriceAsOf,
        priceSource: refreshPriceSource,
        fxRateToBase,
        totalNativeMinor,
        totalBaseMinor,
        vestedTaxableNativeMinor: 0n,
        taxableNativeMinor: totalNativeMinor,
        taxableBaseMinor: totalBaseMinor,
      });

      annualRsuMinor += totalBaseMinor;
      annualRsuTaxableMinor += totalBaseMinor;
      rsuTotalShares += stacked.totalRefreshShares;
    }
  }

  const rsuSellFraction = 1 / 3;
  const annualRsuSellableMinor = annualRsuMinor / 3n;
  const annualRsuRetainedMinor = annualRsuMinor - annualRsuSellableMinor;
  const annualCashIncomeMinor = annualPayrollNetMinor + annualBonusMinor;
  const annualSpendableIncomeMinor = annualCashIncomeMinor + annualRsuSellableMinor;
  const totalAnnualIncomeMinor = annualCashIncomeMinor + annualRsuMinor;

  return {
    year: targetYear,
    currency: base,
    paydayOfMonth: settings?.paydayDay ?? payroll.dayOfMonth,
    raiseMonth,
    annualRaisePct,
    effectiveYearRaisePct: raised.effectiveYearRaisePct,
    refreshRsuConfig: {
      annualUsd: annualRefreshRsuUsd,
      startYear: refreshRsuStartYear,
      ratios: refreshRsuRatios,
      firstVestMonth: refreshRsuFirstVestMonth,
      symbol: refreshSymbol,
      livePriceUsd: refreshLivePriceUsd,
      sharesPerGrant: refreshSharesPerGrant,
      hireDate,
      perfCutoffMmdd,
      firstYearProrationFactor: firstYearProration.factor,
      firstYearDaysWorked: firstYearProration.daysWorked,
      firstYearDaysInYear: firstYearProration.daysInYear,
      firstYearShares,
    },
    preRaiseMonthlyGrossMinor: raised.preRaiseMonthlyGrossMinor,
    postRaiseMonthlyGrossMinor: raised.postRaiseMonthlyGrossMinor,
    preRaiseMonthlyNetMinor: raised.preRaiseMonthlyNetMinor,
    postRaiseMonthlyNetMinor: raised.postRaiseMonthlyNetMinor,
    monthlyPayrollNetMinor,
    monthlyPayrollGrossMinor,
    monthlyPayrollDeductionsMinor,
    monthlyWithheldTaxMinor,
    annualPayrollNetMinor,
    annualPayrollGrossMinor,
    annualPayrollDeductionsMinor,
    payrollLinesBreakdown,
    annualPensionSelfMinor,
    annualTaxExemptPayrollMinor,
    annualHealthInsMinor,
    annualLaborInsMinor,
    annualWithheldTaxMinor,
    bonusRatePct: effectiveBonusRatePct,
    bonusMonth,
    bonusProrationFactor: bonusProration.factor,
    annualBonusMinor,
    annualRsuMinor,
    annualRsuTaxableMinor,
    rsuSellFraction,
    annualRsuSellableMinor,
    annualRsuRetainedMinor,
    rsuTotalShares: Number(rsuTotalShares.toFixed(4)),
    rsuBreakdown,
    annualCashIncomeMinor,
    annualSpendableIncomeMinor,
    totalAnnualIncomeMinor,
    monthlyEquivalentIncomeMinor: totalAnnualIncomeMinor / 12n,
  };
}

export interface YearlyCompensationProjectionRow {
  year: number;
  rsuShares: number;
  realRsuShares: number;
  refreshRsuShares: number;
  hasDummyGrants: boolean;
  annualPayrollNetMinor: bigint;
  annualPayrollGrossMinor: bigint;
  annualBonusMinor: bigint;
  annualWithheldTaxMinor: bigint;
  annualRsuMinor: bigint;
  /** Taxable GSU income: vested lots @ actual vestPrice + pending lots @ live quote */
  annualRsuTaxableMinor: bigint;
  annualRsuSellableMinor: bigint;
  annualRsuRetainedMinor: bigint;
  annualCashIncomeMinor: bigint;
  annualSpendableIncomeMinor: bigint;
  totalAnnualIncomeMinor: bigint;
  grantsSummary: { symbol: string; shares: number; unitPrice: number; priceCurrency: string; isDummy: boolean }[];
}

/**
 * Projects multi-year compensation & RSU vesting values across all years present
 * in the user's active `rsu_vests` schedule (always including `fromYear` and `fromYear + 1`),
 * applying March-effective annual salary raises and latest live market stock price & FX rate.
 */
export async function getMultiYearCompensationForecast(
  db: Database,
  userId: string,
  fromYear: number,
  baseCurrency?: string,
  existingRates?: Map<string, string>,
  bonusRatePct: number = 15,
): Promise<YearlyCompensationProjectionRow[]> {
  const base = (baseCurrency || getBaseCurrency()).toUpperCase();
  const nowParts = getTaipeiDateParts();
  const [payroll, rates, grants, [settings]] = await Promise.all([
    getExpectedPayrollTotals(db, userId),
    existingRates ? Promise.resolve(existingRates) : latestFxRates(db),
    db
      .select()
      .from(rsuGrants)
      .where(and(eq(rsuGrants.userId, userId), eq(rsuGrants.active, true))),
    db
      .select({
        paydayDay: forecastSettings.paydayDay,
        annualRaisePct: forecastSettings.annualRaisePct,
        raiseMonth: forecastSettings.raiseMonth,
        bonusRatePct: forecastSettings.bonusRatePct,
        bonusMonth: forecastSettings.bonusMonth,
        annualRefreshRsuUsd: forecastSettings.annualRefreshRsuUsd,
        refreshRsuStartYear: forecastSettings.refreshRsuStartYear,
        refreshRsuFirstVestMonth: forecastSettings.refreshRsuFirstVestMonth,
        refreshRsuRatios: forecastSettings.refreshRsuRatios,
        hireDate: forecastSettings.hireDate,
        perfCutoffMmdd: forecastSettings.perfCutoffMmdd,
      })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, userId))
      .limit(1),
  ]);

  const annualRaisePct = Number(settings?.annualRaisePct ?? 0) || 0;
  const raiseMonth = settings?.raiseMonth ?? 3;
  const baseYear = nowParts.month < raiseMonth ? nowParts.year - 1 : nowParts.year;
  const effectiveBonusRatePct =
    settings?.bonusRatePct != null ? Number(settings.bonusRatePct) || 0 : bonusRatePct;
  const bonusMonth = settings?.bonusMonth ?? 3;
  const annualRefreshRsuUsd = Number(settings?.annualRefreshRsuUsd ?? 0) || 0;
  const refreshRsuStartYear = settings?.refreshRsuStartYear ?? baseYear + 1;
  const refreshRsuFirstVestMonth = settings?.refreshRsuFirstVestMonth ?? 4;
  const refreshRsuRatios = parseRefreshRatios(settings?.refreshRsuRatios);
  const hireDate = settings?.hireDate ?? null;
  const perfCutoffMmdd = parsePerfCutoffMmdd(settings?.perfCutoffMmdd).mmdd;

  const baseMonthlyNetMinor = toBaseMinor(payroll.monthlyNetMinor, payroll.currency, base, rates);
  const baseMonthlyGrossMinor = toBaseMinor(payroll.monthlyEarningsMinor, payroll.currency, base, rates);
  const baseMonthlyBaseSalaryMinor = toBaseMinor(payroll.monthlyBaseSalaryMinor, payroll.currency, base, rates);
  const baseMonthlyDeductionsMinor = toBaseMinor(payroll.monthlyDeductionsMinor, payroll.currency, base, rates);
  const baseMonthlyWithheldTaxMinor = toBaseMinor(payroll.monthlyWithheldTaxMinor, payroll.currency, base, rates);

  // Batch-resolve latest price per grant once
  const [grantQuoteMap, allVests] = await Promise.all([
    resolveGrantLatestQuotes(db, grants),
    grants.length > 0
      ? db
          .select()
          .from(rsuVests)
          .where(inArray(rsuVests.grantId, grants.map((g) => g.id)))
      : Promise.resolve([]),
  ]);

  const yearSet = new Set<number>([fromYear, fromYear + 1]);
  // Map<year, Map<grantId, { netShares, vestedActualNative, marketTaxShares }>>
  const sharesByYearGrant = new Map<
    number,
    Map<string, { netShares: number; vestedActualNative: number; marketTaxShares: number }>
  >();
  for (const v of allVests) {
    const y = parseInt(v.vestDate.slice(0, 4), 10);
    if (!Number.isFinite(y) || y < fromYear) continue;
    yearSet.add(y);
    const quote = grantQuoteMap.get(v.grantId);
    const pct = v.sellToCoverPct != null ? Number(v.sellToCoverPct) : (quote?.sellToCoverPct ?? 0);
    const netQty = computeNetRsuQty(v.quantity, pct);
    let gMap = sharesByYearGrant.get(y);
    if (!gMap) {
      gMap = new Map();
      sharesByYearGrant.set(y, gMap);
    }
    const prev = gMap.get(v.grantId) ?? { netShares: 0, vestedActualNative: 0, marketTaxShares: 0 };
    const recordedFmv = Number(v.vestPrice || 0);
    const hasActualFmv = (v.status === "vested" || v.status === "sold") && recordedFmv > 0;
    gMap.set(v.grantId, {
      netShares: prev.netShares + netQty,
      vestedActualNative: prev.vestedActualNative + (hasActualFmv ? netQty * recordedFmv : 0),
      marketTaxShares: prev.marketTaxShares + (hasActualFmv ? 0 : netQty),
    });
  }

  const sortedYears = Array.from(yearSet).sort((a, b) => a - b).slice(0, 6);

  return sortedYears.map((yr) => {
    const raised = computeRaiseAdjustedAnnualPayroll({
      monthlyGrossMinor: baseMonthlyGrossMinor,
      monthlyBaseSalaryMinor: baseMonthlyBaseSalaryMinor,
      monthlyDeductionsMinor: baseMonthlyDeductionsMinor,
      monthlyNetMinor: baseMonthlyNetMinor,
      monthlyWithheldTaxMinor: baseMonthlyWithheldTaxMinor,
      targetYear: yr,
      baseYear,
      annualRaisePct,
      raiseMonth,
      hireDateIso: hireDate,
      perfCutoffMmdd,
    });
    const annualPayrollNetMinor = raised.annualNetMinor;
    const annualPayrollGrossMinor = raised.annualGrossMinor;
    const bonusProration = computeHireDateProration(hireDate, yr, perfCutoffMmdd);
    const fullBonusMinor = computeAnnualBonusMinor(annualPayrollGrossMinor, effectiveBonusRatePct);
    const annualBonusMinor = BigInt(Math.round(Number(fullBonusMinor) * bonusProration.factor));
    const bonusWithholdingMinor = computeBonusWithholdingMinor(annualBonusMinor);
    const annualWithheldTaxMinor = raised.annualPayrollWithheldTaxMinor + bonusWithholdingMinor;
    const annualCashIncomeMinor = annualPayrollNetMinor + annualBonusMinor;

    const gMap = sharesByYearGrant.get(yr);
    let rsuShares = 0;
    let realRsuShares = 0;
    let refreshRsuShares = 0;
    let annualRsuMinor = 0n;
    let annualRsuTaxableMinor = 0n;
    let hasDummyGrants = false;
    const grantsSummary: { symbol: string; shares: number; unitPrice: number; priceCurrency: string; isDummy: boolean }[] = [];

    if (gMap) {
      for (const [grantId, agg] of gMap.entries()) {
        const quote = grantQuoteMap.get(grantId);
        if (!quote || agg.netShares <= 0) continue;
        if (quote.isDummy) {
          hasDummyGrants = true;
          refreshRsuShares += agg.netShares;
        } else {
          realRsuShares += agg.netShares;
        }
        const nativeMinor = BigInt(Math.round(agg.netShares * quote.unitPrice * 100));
        const baseMinor = toBaseMinor(nativeMinor, quote.priceCurrency, base, rates);
        const taxableNativeMinor = BigInt(
          Math.round((agg.vestedActualNative + agg.marketTaxShares * quote.unitPrice) * 100),
        );
        const taxableBaseMinor = toBaseMinor(taxableNativeMinor, quote.priceCurrency, base, rates);
        rsuShares += agg.netShares;
        annualRsuMinor += baseMinor;
        annualRsuTaxableMinor += taxableBaseMinor;
        grantsSummary.push({
          symbol: quote.symbol,
          shares: Number(agg.netShares.toFixed(4)),
          unitPrice: quote.unitPrice,
          priceCurrency: quote.priceCurrency,
          isDummy: quote.isDummy,
        });
      }
    }

    // Stack recurring annual Refresh GSU grants (each starting April of refreshRsuStartYear..yr)
    const primaryQuote =
      Array.from(grantQuoteMap.values()).find((q) => !q.isDummy && q.priceCurrency === "USD") ??
      Array.from(grantQuoteMap.values()).find((q) => q.priceCurrency === "USD");
    if (annualRefreshRsuUsd > 0 && primaryQuote && primaryQuote.unitPrice > 0 && yr >= refreshRsuStartYear) {
      const stacked = computeAnnualStackedRefreshShares({
        annualRefreshUsd: annualRefreshRsuUsd,
        livePriceUsd: primaryQuote.unitPrice,
        startYear: refreshRsuStartYear,
        targetYear: yr,
        yearlyPcts: refreshRsuRatios,
        hireDateIso: hireDate,
        perfCutoffMmdd,
        firstVestMonth: refreshRsuFirstVestMonth,
        vestDay: 25,
        frequency: "monthly",
      });
      if (stacked.totalRefreshShares > 0) {
        const nativeMinor = BigInt(
          Math.round(stacked.totalRefreshShares * primaryQuote.unitPrice * 100),
        );
        const baseMinor = toBaseMinor(nativeMinor, "USD", base, rates);
        rsuShares += stacked.totalRefreshShares;
        refreshRsuShares += stacked.totalRefreshShares;
        annualRsuMinor += baseMinor;
        annualRsuTaxableMinor += baseMinor;
        hasDummyGrants = true;
        grantsSummary.push({
          symbol: primaryQuote.symbol,
          shares: stacked.totalRefreshShares,
          unitPrice: primaryQuote.unitPrice,
          priceCurrency: "USD",
          isDummy: true,
        });
      }
    }

    const annualRsuSellableMinor = annualRsuMinor / 3n;
    const annualRsuRetainedMinor = annualRsuMinor - annualRsuSellableMinor;
    const annualSpendableIncomeMinor = annualCashIncomeMinor + annualRsuSellableMinor;
    const totalAnnualIncomeMinor = annualCashIncomeMinor + annualRsuMinor;

    return {
      year: yr,
      rsuShares: Number(rsuShares.toFixed(4)),
      realRsuShares: Number(realRsuShares.toFixed(4)),
      refreshRsuShares: Number(refreshRsuShares.toFixed(4)),
      hasDummyGrants,
      annualPayrollNetMinor,
      annualPayrollGrossMinor,
      annualBonusMinor,
      annualWithheldTaxMinor,
      annualRsuMinor,
      annualRsuTaxableMinor,
      annualRsuSellableMinor,
      annualRsuRetainedMinor,
      annualCashIncomeMinor,
      annualSpendableIncomeMinor,
      totalAnnualIncomeMinor,
      grantsSummary,
    };
  });
}

export interface GeneratePayrollResult {
  processed: number;
  created: number;
}

export async function generateDuePayrolls(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<GeneratePayrollResult> {
  const due = await db
    .select()
    .from(payrollProfiles)
    .where(and(eq(payrollProfiles.active, true), lte(payrollProfiles.nextRunDate, asOf)));

  let created = 0;

  for (const profile of due) {
    const lines = await db
      .select()
      .from(payrollLines)
      .where(eq(payrollLines.profileId, profile.id))
      .orderBy(payrollLines.sortOrder);

    const schedule = {
      frequency: "monthly" as const,
      interval: 1,
      dayOfMonth: profile.dayOfMonth,
      weekday: null,
    };

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(payrollProfiles)
        .where(eq(payrollProfiles.id, profile.id))
        .for("update")
        .limit(1);

      if (!fresh || !fresh.active || fresh.nextRunDate > asOf) {
        return;
      }

      let runDate = fresh.nextRunDate;
      while (runDate <= asOf) {
        const occurredAt = parseIsoDate(runDate);
        const label = fresh.name;
        const noteText = `${label} (實領入帳)`;

        const [existingTx] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            and(
              isNull(transactions.deletedAt),
              eq(transactions.userId, fresh.userId),
              eq(transactions.accountId, fresh.depositAccountId),
              eq(transactions.occurredAt, occurredAt),
              eq(transactions.source, "payroll"),
              eq(transactions.note, noteText),
            ),
          )
          .limit(1);

        if (!existingTx) {
          const { netMinor, earningsMinor } = sumPayrollLines(lines);
          const amountToDeposit = netMinor > 0n ? netMinor : earningsMinor;

          await tx.insert(transactions).values({
            userId: fresh.userId,
            accountId: fresh.depositAccountId,
            categoryId: lines.find((l) => l.kind === "earning")?.categoryId ?? null,
            type: "income",
            amountMinor: amountToDeposit,
            currency: fresh.currency,
            occurredAt,
            note: noteText,
            source: "payroll",
          });
          created += 1;
        }

        runDate = advanceRecurringDate(runDate, schedule);
      }

      await tx
        .update(payrollProfiles)
        .set({ nextRunDate: runDate })
        .where(eq(payrollProfiles.id, fresh.id));
    });
  }

  return { processed: due.length, created };
}

export function firstPayrollRunDate(dayOfMonth: number, anchor?: string): string {
  const anchorDate = anchor ?? todayIsoDate();
  return initialNextRunDate(anchorDate, {
    frequency: "monthly",
    interval: 1,
    dayOfMonth,
    weekday: null,
  });
}
