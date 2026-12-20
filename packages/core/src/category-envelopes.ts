import { parseTargetMonths } from "./pillars";

/**
 * Shared Top-Down Annual Category Envelope Engine:
 *
 * For each major expense category in a target year:
 *   1. User sets a single Full-Year Total Budget (`annualBudgetMinor`).
 *   2. Known scheduled items from `annual_budgets` (+ auto-synced loans) landing in this category
 *      are deducted first (`knownAnnualMinor`).
 *   3. The remaining flexible pool (`annualFlexMinor = annualBudgetMinor - knownAnnualMinor`)
 *      is divided evenly across 12 months (`monthlyFlexBaselineMinor`).
 *   4. Each month m (1..12) gets:
 *        expectedBudgetMinor = knownScheduledInMonth[m] + monthlyFlexBaselineMinor
 *   5. Full-year live tracking computes:
 *        - ytdActualMinor (Jan..Dec actual spending in targetYear)
 *        - upcomingKnownMinor (known scheduled items in current/future months not yet recorded)
 *        - annualRemainingMinor = annualBudgetMinor - ytdActualMinor - upcomingKnownMinor
 *        - dynamicMonthlyFlexRemainingMinor = max(0, annualRemainingMinor) / remainingMonthsCount
 */

export interface KnownScheduleItemForEnvelope {
  id: string;
  name: string;
  icon: string | null;
  isAutoLoan?: boolean;
  isAutoTax?: boolean;
  allocationType: string;
  targetMonths: string | null;
  /** Full-year scheduled total in base currency (TWD minor units). */
  annualBaseMinor: bigint;
  /** Per-month breakdown (1..12) in base currency minor units. */
  months: {
    month: number;
    allocatedBaseMinor: bigint;
    actualBaseMinor: bigint;
    isActual: boolean;
  }[];
}

export interface CategoryMonthEnvelope {
  month: number; // 1..12
  knownScheduledMinor: bigint;
  flexBudgetMinor: bigint;
  expectedBudgetMinor: bigint;
  actualMinor: bigint;
  knownItems: {
    id: string;
    name: string;
    icon: string | null;
    amountMinor: bigint;
    isActual: boolean;
  }[];
}

export interface CategoryAnnualEnvelopeResult {
  annualBudgetMinor: bigint;
  knownAnnualMinor: bigint;
  annualFlexMinor: bigint;
  monthlyFlexBaselineMinor: bigint;
  isKnownOverAnnualBudget: boolean;
  ytdActualMinor: bigint;
  upcomingKnownMinor: bigint;
  projectedYearTotalMinor: bigint;
  annualRemainingMinor: bigint;
  remainingMonthsCount: number;
  dynamicMonthlyFlexRemainingMinor: bigint;
  selectedMonthExpectedMinor: bigint;
  selectedMonthKnownMinor: bigint;
  selectedMonthFlexMinor: bigint;
  selectedMonthActualMinor: bigint;
  monthlySchedule: CategoryMonthEnvelope[];
}

export function computeCategoryAnnualEnvelope(params: {
  annualBudgetMinor: bigint;
  knownItems: KnownScheduleItemForEnvelope[];
  /** Actual spending per month (1..12) in base currency minor units for the target year. */
  actualByMonth: Map<number, bigint>;
  /** Selected viewing month (1..12). */
  selectedMonthIdx: number;
  /** Real-world current month in targetYear (1..12; 13 if past year; 0 if future year). */
  currentMonthIdx: number;
}): CategoryAnnualEnvelopeResult {
  const {
    annualBudgetMinor,
    knownItems,
    actualByMonth,
    selectedMonthIdx,
    currentMonthIdx,
  } = params;

  // 1. Sum known scheduled items (full-year & per-month)
  let knownAnnualMinor = 0n;
  let upcomingKnownMinor = 0n;
  const knownByMonth = new Map<number, bigint>();
  const knownItemsByMonth = new Map<
    number,
    { id: string; name: string; icon: string | null; amountMinor: bigint; isActual: boolean }[]
  >();

  for (let m = 1; m <= 12; m++) {
    knownByMonth.set(m, 0n);
    knownItemsByMonth.set(m, []);
  }

  for (const item of knownItems) {
    let itemAllocatedYearSum = 0n;
    for (const mInfo of item.months) {
      if (mInfo.month < 1 || mInfo.month > 12) continue;
      if (mInfo.allocatedBaseMinor > 0n) {
        itemAllocatedYearSum += mInfo.allocatedBaseMinor;
        knownByMonth.set(mInfo.month, (knownByMonth.get(mInfo.month) ?? 0n) + mInfo.allocatedBaseMinor);
        knownItemsByMonth.get(mInfo.month)!.push({
          id: item.id,
          name: item.name,
          icon: item.icon,
          amountMinor: mInfo.allocatedBaseMinor,
          isActual: mInfo.actualBaseMinor > 0n,
        });
      }
      // Upcoming known bill: current or future month with scheduled allocation and not yet paid/recorded
      if (mInfo.month >= currentMonthIdx && mInfo.allocatedBaseMinor > 0n && mInfo.actualBaseMinor === 0n) {
        upcomingKnownMinor += mInfo.allocatedBaseMinor;
      }
    }
    knownAnnualMinor += itemAllocatedYearSum > 0n ? itemAllocatedYearSum : item.annualBaseMinor;
  }

  // 2. Remaining flexible budget pool divided across 12 months
  const annualFlexMinor = annualBudgetMinor - knownAnnualMinor;
  const isKnownOverAnnualBudget = annualBudgetMinor > 0n && knownAnnualMinor > annualBudgetMinor;
  const monthlyFlexBaselineMinor = annualFlexMinor > 0n ? annualFlexMinor / 12n : 0n;

  // 3. Build 1..12 monthly schedule & compute YTD actual
  let ytdActualMinor = 0n;
  const monthlySchedule: CategoryMonthEnvelope[] = [];

  for (let m = 1; m <= 12; m++) {
    const actualMinor = actualByMonth.get(m) ?? 0n;
    ytdActualMinor += actualMinor;
    const knownScheduledMinor = knownByMonth.get(m) ?? 0n;
    const expectedBudgetMinor = knownScheduledMinor + monthlyFlexBaselineMinor;

    monthlySchedule.push({
      month: m,
      knownScheduledMinor,
      flexBudgetMinor: monthlyFlexBaselineMinor,
      expectedBudgetMinor,
      actualMinor,
      knownItems: knownItemsByMonth.get(m) ?? [],
    });
  }

  // 4. Full-year live status & remaining flexible budget
  const projectedYearTotalMinor = ytdActualMinor + upcomingKnownMinor;
  const annualRemainingMinor = annualBudgetMinor - projectedYearTotalMinor;

  const clampedCurrent = Math.max(1, Math.min(12, currentMonthIdx));
  const remainingMonthsCount = currentMonthIdx > 12 ? 0 : Math.max(1, 12 - clampedCurrent + 1);
  const dynamicMonthlyFlexRemainingMinor =
    annualRemainingMinor > 0n && remainingMonthsCount > 0
      ? annualRemainingMinor / BigInt(remainingMonthsCount)
      : 0n;

  const selIdx = Math.max(1, Math.min(12, selectedMonthIdx));
  const selMonth = monthlySchedule[selIdx - 1]!;

  return {
    annualBudgetMinor,
    knownAnnualMinor,
    annualFlexMinor,
    monthlyFlexBaselineMinor,
    isKnownOverAnnualBudget,
    ytdActualMinor,
    upcomingKnownMinor,
    projectedYearTotalMinor,
    annualRemainingMinor,
    remainingMonthsCount,
    dynamicMonthlyFlexRemainingMinor,
    selectedMonthExpectedMinor: selMonth.expectedBudgetMinor,
    selectedMonthKnownMinor: selMonth.knownScheduledMinor,
    selectedMonthFlexMinor: selMonth.flexBudgetMinor,
    selectedMonthActualMinor: selMonth.actualMinor,
    monthlySchedule,
  };
}

export type BudgetInflowSource = "salary" | "bonus" | "stock";

export interface MonthlyOverrideEntry {
  amountMinor?: bigint;
  source: BudgetInflowSource;
}

/**
 * Parse stored JSON string into a clean month(1..12) -> { amountMinor?, source } map.
 * Backward-compatible with legacy format `{"2": "10000000"}` (defaults to source: "salary").
 */
export function parseMonthlyOverridesJson(
  raw: string | null | undefined,
): Record<number, MonthlyOverrideEntry> {
  if (!raw || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<number, MonthlyOverrideEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const m = Number(k);
      if (!Number.isInteger(m) || m < 1 || m > 12) continue;
      if (v === null || v === undefined || v === "") continue;
      if (typeof v === "object" && !Array.isArray(v)) {
        const obj = v as { amountMinor?: string | number | null; source?: string };
        const src: BudgetInflowSource =
          obj.source === "bonus" || obj.source === "stock" ? obj.source : "salary";
        const entry: MonthlyOverrideEntry = { source: src };
        if (obj.amountMinor !== null && obj.amountMinor !== undefined && obj.amountMinor !== "") {
          const n =
            typeof obj.amountMinor === "string"
              ? BigInt(obj.amountMinor)
              : BigInt(Math.round(Number(obj.amountMinor)));
          if (n >= 0n) entry.amountMinor = n;
        }
        if (entry.amountMinor !== undefined || src !== "salary") {
          out[m] = entry;
        }
      } else {
        const n = typeof v === "string" ? BigInt(v) : BigInt(Math.round(Number(v)));
        if (n >= 0n) out[m] = { amountMinor: n, source: "salary" };
      }
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Distribute an annual budget across months 1..12 honoring per-month source (salary/bonus/stock)
 * and manual amount overrides. Blank salary-source months split `max(0, annualMinor - manualSum)` evenly.
 */
export function distributeAnnualBudgetWithOverrides(
  annualMinor: bigint,
  overrides: Record<number, MonthlyOverrideEntry>,
): {
  /** Length-12 array of monthly allocations for months 1..12 (index 0 = Jan). */
  months: bigint[];
  /** Length-12 array of inflow sources for months 1..12. */
  sources: BudgetInflowSource[];
  salarySumMinor: bigint;
  bonusSumMinor: bigint;
  stockSumMinor: bigint;
  manualSumMinor: bigint;
  autoPerMonthMinor: bigint;
  autoCount: number;
  isOverAnnual: boolean;
} {
  let manualSumMinor = 0n;
  let autoCount = 0;
  for (let m = 1; m <= 12; m += 1) {
    const ov = overrides[m];
    if (ov?.amountMinor !== undefined) {
      manualSumMinor += ov.amountMinor;
    } else if (!ov || ov.source === "salary") {
      autoCount += 1;
    }
  }
  const remaining = annualMinor > manualSumMinor ? annualMinor - manualSumMinor : 0n;
  const autoPerMonthMinor =
    autoCount > 0 ? (remaining + BigInt(Math.floor(autoCount / 2))) / BigInt(autoCount) : 0n;

  const months: bigint[] = [];
  const sources: BudgetInflowSource[] = [];
  let salarySumMinor = 0n;
  let bonusSumMinor = 0n;
  let stockSumMinor = 0n;

  for (let m = 1; m <= 12; m += 1) {
    const ov = overrides[m];
    const src: BudgetInflowSource = ov?.source ?? "salary";
    const amt =
      ov?.amountMinor !== undefined
        ? ov.amountMinor
        : src === "salary"
          ? autoPerMonthMinor
          : 0n;
    months.push(amt);
    sources.push(src);
    if (src === "bonus") bonusSumMinor += amt;
    else if (src === "stock") stockSumMinor += amt;
    else salarySumMinor += amt;
  }
  return {
    months,
    sources,
    salarySumMinor,
    bonusSumMinor,
    stockSumMinor,
    manualSumMinor,
    autoPerMonthMinor,
    autoCount,
    isOverAnnual: annualMinor > 0n && manualSumMinor > annualMinor,
  };
}

/**
 * Resolve an annual budget item's base-currency (default TWD) minor & major totals consistently
 * across matrices, pie charts, projections, and category envelopes.
 */
export function resolveAnnualBudgetBaseAmounts(
  item: {
    currency?: string | null;
    annualAmountMinor: bigint;
    baseAnnualAmountMinor?: bigint;
    spentAmountMinor?: bigint;
    baseSpentAmountMinor?: bigint;
  },
  baseCurrency = "TWD",
): {
  isForeign: boolean;
  annualBaseMinor: bigint;
  spentBaseMinor: bigint;
  annualBaseMajor: number;
  spentBaseMajor: number;
} {
  const itemCur = (item.currency || "TWD").toUpperCase();
  const baseCur = baseCurrency.toUpperCase();
  const isForeign = itemCur !== baseCur;
  const annualBaseMinor =
    isForeign && item.baseAnnualAmountMinor !== undefined
      ? item.baseAnnualAmountMinor
      : item.annualAmountMinor;
  const spentBaseMinor =
    isForeign && item.baseSpentAmountMinor !== undefined
      ? item.baseSpentAmountMinor
      : item.spentAmountMinor ?? 0n;

  return {
    isForeign,
    annualBaseMinor,
    spentBaseMinor,
    annualBaseMajor: Math.round(Number(annualBaseMinor) / 100),
    spentBaseMajor: Math.ceil(Number(spentBaseMinor) / 100),
  };
}

export interface CategoryPoolAllocationResult {
  salaryMonths: bigint[];
  bonusMonths: bigint[];
  stockMonths: bigint[];
  totalMonths: bigint[];
  dominantSources: BudgetInflowSource[];
  salarySumMinor: bigint;
  bonusSumMinor: bigint;
  stockSumMinor: bigint;
  dist: ReturnType<typeof distributeAnnualBudgetWithOverrides>;
}

/**
 * Unified 12-month 3-pool (salary / bonus / stock) allocation resolver shared by
 * Tab 1 (3-Pool Allocation), Tab 2 (Master Cashflow Chart), and per-category Step Charts.
 *
 * - For `isAutoCalculatedBudget` categories (Loans, Taxes, Medical/Insurance),
 *   authoritative schedules (`monthlySchedule`, `bonusFundedItems`, `stockFundedItems`)
 *   are always used directly so stale inherited `monthlyOverridesJson` can never overwrite
 *   bonus-funded tax or stock-funded USD insurance pools.
 * - For manual categories, `distributeAnnualBudgetWithOverrides` uses `effectiveOverrides`.
 */
export function resolveCategoryPoolMonthlyAllocation(params: {
  isAutoCalculatedBudget?: boolean;
  liveTotalBudgetMinor: bigint;
  monthlySchedule: ReadonlyArray<{ month: number; knownScheduledMinor: bigint }>;
  bonusFundedItems?: ReadonlyArray<{ annualBaseMinor: bigint; targetMonths: string | null }>;
  stockFundedItems?: ReadonlyArray<{ annualBaseMinor: bigint; targetMonths: string | null }>;
  fallbackBonusMonth: number;
  fallbackStockMonth: number;
  effectiveOverrides: Record<number, MonthlyOverrideEntry>;
}): CategoryPoolAllocationResult {
  const {
    isAutoCalculatedBudget,
    liveTotalBudgetMinor,
    monthlySchedule,
    bonusFundedItems = [],
    stockFundedItems = [],
    fallbackBonusMonth,
    fallbackStockMonth,
    effectiveOverrides,
  } = params;

  if (!isAutoCalculatedBudget) {
    const dist = distributeAnnualBudgetWithOverrides(liveTotalBudgetMinor, effectiveOverrides);
    const salaryMonths = dist.months.map((amt, i) => (dist.sources[i] === "salary" ? amt : 0n));
    const bonusMonths = dist.months.map((amt, i) => (dist.sources[i] === "bonus" ? amt : 0n));
    const stockMonths = dist.months.map((amt, i) => (dist.sources[i] === "stock" ? amt : 0n));
    return {
      salaryMonths,
      bonusMonths,
      stockMonths,
      totalMonths: dist.months,
      dominantSources: dist.sources,
      salarySumMinor: dist.salarySumMinor,
      bonusSumMinor: dist.bonusSumMinor,
      stockSumMinor: dist.stockSumMinor,
      dist,
    };
  }

  const salaryMonths = new Array<bigint>(12).fill(0n);
  const bonusMonths = new Array<bigint>(12).fill(0n);
  const stockMonths = new Array<bigint>(12).fill(0n);

  for (const ms of monthlySchedule) {
    if (ms.month >= 1 && ms.month <= 12) {
      salaryMonths[ms.month - 1] = ms.knownScheduledMinor;
    }
  }

  const distributeScheduleItems = (
    items: ReadonlyArray<{ annualBaseMinor: bigint; targetMonths: string | null }>,
    targetArr: bigint[],
    fallbackMonth: number,
  ) => {
    const safeFallback = Math.max(1, Math.min(12, fallbackMonth || 1));
    for (const it of items) {
      if (it.annualBaseMinor <= 0n) continue;
      const parsed = parseTargetMonths(it.targetMonths, { fallbackAllMonths: false });
      const mos = parsed.length > 0 ? parsed : [safeFallback];
      const perMo = it.annualBaseMinor / BigInt(mos.length);
      const rem = it.annualBaseMinor - perMo * BigInt(mos.length);
      for (let i = 0; i < mos.length; i += 1) {
        const mo = mos[i]!;
        if (mo < 1 || mo > 12) continue;
        targetArr[mo - 1] = targetArr[mo - 1]! + perMo + (i === mos.length - 1 ? rem : 0n);
      }
    }
  };

  distributeScheduleItems(bonusFundedItems, bonusMonths, fallbackBonusMonth);
  distributeScheduleItems(stockFundedItems, stockMonths, fallbackStockMonth);

  const totalMonths: bigint[] = [];
  const dominantSources: BudgetInflowSource[] = [];
  let salarySumMinor = 0n;
  let bonusSumMinor = 0n;
  let stockSumMinor = 0n;

  for (let i = 0; i < 12; i += 1) {
    const sal = salaryMonths[i]!;
    const bon = bonusMonths[i]!;
    const stk = stockMonths[i]!;
    salarySumMinor += sal;
    bonusSumMinor += bon;
    stockSumMinor += stk;
    totalMonths.push(sal + bon + stk);
    dominantSources.push(stk > 0n ? "stock" : bon > 0n ? "bonus" : "salary");
  }

  return {
    salaryMonths,
    bonusMonths,
    stockMonths,
    totalMonths,
    dominantSources,
    salarySumMinor,
    bonusSumMinor,
    stockSumMinor,
    dist: {
      months: totalMonths,
      sources: dominantSources,
      salarySumMinor,
      bonusSumMinor,
      stockSumMinor,
      manualSumMinor: salarySumMinor + bonusSumMinor + stockSumMinor,
      autoPerMonthMinor: 0n,
      autoCount: 0,
      isOverAnnual: false,
    },
  };
}
