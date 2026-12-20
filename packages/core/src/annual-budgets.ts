import {
  annualBudgets,
  taxEstimates,
  taiwanTaxRuleVersions,
  transactions,
  categories,
  accounts,
  loanPaymentSchedules,
  loanPaymentTiers,
  loanRateAdjustments,
  forecastSettings,
  payrollProfiles,
  payrollLines,
  attachments,
  type Database,
} from "@acc/db";
import { and, or, like, ilike, eq, asc, desc, gte, lt, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  calculateTaiwanTax,
  DEFAULT_TAIWAN_TAX_RULE_VERSIONS,
  normalizeDeductionConfig,
  type PriorEmployerYearConfig,
  type TaiwanTaxBracket,
  type TaiwanTaxRuleSet,
} from "./tax";
import { calculateLoanPeriodPayment } from "./loan-payments";
import {
  computeBonusWithholdingMinor,
  getAnnualTotalCompensation,
  getMultiYearCompensationForecast,
  sumPayrollLines,
} from "./payroll";
import { getTaxEstimateData } from "./annual-budgets-tax";
import {
  DEFAULT_PAYDAY_DAY,
  getAccountingDateParts,
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getAccountingYearBounds,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getTaipeiYearBounds,
  getUserPaydayDay,
  offsetMonthKey,
  resolveAccountingYearProgress,
} from "./dates";
import { parseTargetMonths } from "./pillars";
import { latestFxRates, fxRateToBase, toBaseMinor } from "./net-worth";

export interface MonthlyAllocation {
  month: number;
  monthKey: string;
  isActual: boolean;
  actualMinor: bigint;
  allocatedMinor: bigint;
  effectiveMinor: bigint;
  isPaid?: boolean;
  hasUnpaidCredit?: boolean;
  txDateNote?: string | null;
  transactionId?: string | null;
  transactionIds?: string[];
}

export type FundingSource = "salary" | "bonus" | "stock";

export interface BudgetAllocationItem {
  id: string;
  year: number;
  name: string;
  icon: string | null;
  annualAmountMinor: bigint;
  currency: string;
  fxRate?: number | null;
  baseAnnualAmountMinor?: bigint;
  baseSpentAmountMinor?: bigint;
  baseRemainingAmountMinor?: bigint;
  allocationType: "rolling" | "fixed_months";
  fundingSource: FundingSource;
  targetMonths: string | null;
  targetMonthsList: number[];
  accountId: string | null;
  accountName: string | null;
  accountType?: string | null;
  accountCurrency?: string | null;
  categoryId: string | null;
  categoryName: string | null;
  parentCategoryId?: string | null;
  parentCategoryName?: string | null;
  matchPattern: string | null;
  note: string | null;
  sortOrder?: number;
  isAutoLoan?: boolean;
  isAutoTax?: boolean;
  spentAmountMinor: bigint;
  remainingAmountMinor: bigint;
  remainingMonthsCount: number;
  baselineMonthlyMinor: bigint;
  dynamicFutureMonthlyMinor: bigint;
  months: MonthlyAllocation[];
}

export interface DailyAmortizedSummary {
  daysInYear: number;
  elapsedDays: number;
  dailyBudgetMinor: string;
  elapsedAmortizedSpentMinor: string;
}

export interface SafeToSpendSummary {
  totalAnnualBudgetMinor: string;
  pastSpentMinor: string;
  futureFixedMinor: string;
  safeToSpendMinor: string;
  remainingMonths: number;
  monthlySafeToSpendMinor: string;
  dailyAmortized?: DailyAmortizedSummary;
}

export interface MajorCategoryEnvelopeData {
  key: string;
  name: string;
  label: string;
  icon: string;
  desc: string;
  annualBudgetMinor: string;
  pastSpentMinor: string;
  futureFixedMinor: string;
  safeToSpendMinor: string;
  monthlySafeToSpendMinor: string;
  dailyBudgetMinor?: string;
  elapsedAmortizedSpentMinor?: string;
  itemsCount: number;
  fixedItemsCount: number;
  rollingItemsCount: number;
}

/**
 * Parse automatic reconciliation keywords:
 * - Splits by commas (half-width `,` or full-width `，`), pipe `|`, slash `/`, enumeration comma `、`, semicolon `;`, or newlines.
 * - Strips whitespace from each token (.trim()).
 * - Converts each token to lowercase (case-insensitive).
 * - Filters out empty tokens.
 * - If contains "droplets", ensures "digitalocean" and "digitalocea" are also included.
 */
export function parseMatchKeywords(rawPattern?: string | null): string[] {
  if (!rawPattern) return [];
  const tokens = rawPattern
    .split(/[,，|/、;\n]+/)
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  if (tokens.includes("droplets")) {
    if (!tokens.includes("digitalocean")) tokens.push("digitalocean");
    if (!tokens.includes("digitalocea")) tokens.push("digitalocea");
  }
  return tokens;
}

/**
 * Single source of truth for matching a transaction to an annual budget item.
 * Shared by both `computeAnnualBudgets` (matrix totals) and `getBudgetTransactions` (drill-down modal)
 * so summary figures and transaction details always stay 100% in sync.
 */
export function matchAnnualBudgetTx(
  tx: {
    accountId: string;
    categoryId: string | null;
    statementSummary?: string | null;
    note: string | null;
  },
  budget: {
    name: string;
    accountId: string | null;
    categoryId: string | null;
    allocationType: string;
    matchPattern?: string | null;
  },
  keywords: string[],
  catMap?: Map<string, { id: string; parentId: string | null }>,
): boolean {
  const noteLower = [tx.statementSummary, tx.note].filter(Boolean).join(" ").toLowerCase();
  const hasBillingInterval = noteLower.includes("計費區間") || noteLower.includes("計費週期");
  const nameLower = (budget.name || "").trim().toLowerCase();
  const matchesKeyword = keywords.length > 0 && keywords.some((k) => noteLower.includes(k));
  const isStrongMatch = Boolean(
    hasBillingInterval ||
    (nameLower && noteLower.includes(nameLower)) ||
    matchesKeyword,
  );

  if (budget.accountId && tx.accountId !== budget.accountId && !isStrongMatch) {
    return false;
  }

  const isSystemBudgetTx = Boolean(
    nameLower && (noteLower.includes(`[年度預算] ${nameLower}`) || noteLower.includes(nameLower)),
  );
  const isSameCategory = !budget.categoryId || tx.categoryId === budget.categoryId;
  const isRelatedCategory = Boolean(
    catMap &&
    budget.categoryId &&
    tx.categoryId &&
    (catMap.get(tx.categoryId)?.parentId === budget.categoryId ||
      (catMap.get(tx.categoryId)?.parentId &&
        catMap.get(tx.categoryId)?.parentId === catMap.get(budget.categoryId)?.parentId)),
  );

  if (isSystemBudgetTx && (isSameCategory || isRelatedCategory)) {
    return true;
  }
  if (keywords.length > 0) {
    return matchesKeyword && (isSameCategory || isRelatedCategory);
  }
  if (budget.allocationType === "fixed_months") {
    return Boolean(nameLower && noteLower.includes(nameLower) && (isSameCategory || isRelatedCategory));
  }
  if (budget.allocationType === "rolling") {
    if (nameLower && noteLower.includes(nameLower)) {
      return isSameCategory;
    }
    return Boolean(budget.categoryId && tx.categoryId === budget.categoryId);
  }
  return false;
}

/**
 * Calculates allocations for an annual budget given:
 * - targetYear
 * - currentMonthIdx (1..12, or 13 if past year, or 0 if future year)
 * - annualAmountMinor
 * - allocationType ("rolling" | "fixed_months")
 * - targetMonthsStr (comma-separated months, e.g. "5" or "1,4,7,10")
 * - monthActuals Map (month -> actual spent amount minor)
 * - monthHasRecords Map (month -> whether an explicit transaction occurred)
 * - monthPaidStatus Map (month -> whether transactions in this month are paid / false if unpaid credit)
 * - monthTxDateNotes Map (month -> note about transaction dates, e.g. "8/28刷卡")
 * - monthTxIds Map (month -> primary transaction ID)
 */
export function calculateBudgetAllocations(params: {
  targetYear: number;
  currentMonthIdx: number;
  annualAmountMinor: bigint;
  allocationType: "rolling" | "fixed_months";
  targetMonthsStr: string | null;
  monthActuals: Map<number, bigint>;
  monthHasRecords: Map<number, boolean>;
  monthPaidStatus?: Map<number, boolean>;
  monthTxDateNotes?: Map<number, string | null>;
  monthTxIds?: Map<number, string | null>;
  monthTxIdsList?: Map<number, string[]>;
  monthAllocationsMap?: Map<number, bigint>;
}): {
  targetMonthsList: number[];
  spentAmountMinor: bigint;
  remainingAmountMinor: bigint;
  remainingMonthsCount: number;
  baselineMonthlyMinor: bigint;
  dynamicFutureMonthlyMinor: bigint;
  months: MonthlyAllocation[];
} {
  const {
    targetYear,
    currentMonthIdx,
    annualAmountMinor,
    allocationType,
    targetMonthsStr,
    monthActuals,
    monthHasRecords,
    monthPaidStatus,
    monthTxDateNotes,
    monthTxIds,
    monthTxIdsList,
    monthAllocationsMap,
  } = params;

  const isFixedMonths = allocationType === "fixed_months";
  const targetMonthsList = parseTargetMonths(targetMonthsStr);

  // Calculate past actual spending and count future candidate months
  let actualSpentSoFar = 0n;
  const futureMonthsList: number[] = [];

  for (let m = 1; m <= 12; m++) {
    const hasRecord = monthHasRecords.get(m) ?? false;
    const actualVal = monthActuals.get(m) ?? 0n;

    if (m < currentMonthIdx) {
      actualSpentSoFar += actualVal;
    } else if (m === currentMonthIdx) {
      if (hasRecord) {
        actualSpentSoFar += actualVal;
      } else {
        futureMonthsList.push(m);
      }
    } else {
      futureMonthsList.push(m);
    }
  }

  const remainingBudget =
    annualAmountMinor > actualSpentSoFar
      ? annualAmountMinor - actualSpentSoFar
      : 0n;

  const months: MonthlyAllocation[] = [];

  if (isFixedMonths) {
    const targetPeriods = targetMonthsList.length > 0 ? targetMonthsList.length : 1;
    const fixedPerPeriod = annualAmountMinor / BigInt(targetPeriods);

    for (let m = 1; m <= 12; m++) {
      const monthKey = `${targetYear}-${String(m).padStart(2, "0")}`;
      const isTarget = targetMonthsList.includes(m);
      const actual = monthActuals.get(m) ?? 0n;
      const isPastOrRecorded =
        m < currentMonthIdx || (m === currentMonthIdx && (monthHasRecords.get(m) ?? false));
      const scheduledAllocation = monthAllocationsMap
        ? (monthAllocationsMap.get(m) ?? 0n)
        : (isTarget ? fixedPerPeriod : 0n);

      if (isPastOrRecorded) {
        const isPaid = monthPaidStatus?.get(m) ?? true;
        months.push({
          month: m,
          monthKey,
          isActual: true,
          actualMinor: actual,
          allocatedMinor: scheduledAllocation,
          effectiveMinor: actual,
          isPaid,
          hasUnpaidCredit: !isPaid,
          txDateNote: monthTxDateNotes?.get(m) ?? null,
          transactionId: monthTxIds?.get(m) ?? null,
          transactionIds: monthTxIdsList?.get(m) ?? (monthTxIds?.get(m) ? [monthTxIds.get(m)!] : []),
        });
      } else if (isTarget || scheduledAllocation > 0n) {
        months.push({
          month: m,
          monthKey,
          isActual: false,
          actualMinor: 0n,
          allocatedMinor: scheduledAllocation,
          effectiveMinor: scheduledAllocation,
          isPaid: true,
          hasUnpaidCredit: false,
        });
      } else {
        months.push({
          month: m,
          monthKey,
          isActual: false,
          actualMinor: 0n,
          allocatedMinor: 0n,
          effectiveMinor: 0n,
          isPaid: true,
          hasUnpaidCredit: false,
        });
      }
    }

    const remainingTargetCount = targetMonthsList.filter((m) => m >= currentMonthIdx).length;

    return {
      targetMonthsList,
      spentAmountMinor: actualSpentSoFar,
      remainingAmountMinor: remainingBudget,
      remainingMonthsCount: remainingTargetCount,
      baselineMonthlyMinor: fixedPerPeriod,
      dynamicFutureMonthlyMinor: fixedPerPeriod,
      months,
    };
  } else {
    const remainingCount = futureMonthsList.length;
    const baselineMonthly = annualAmountMinor / 12n;

    for (let m = 1; m <= 12; m++) {
      const monthKey = `${targetYear}-${String(m).padStart(2, "0")}`;
      const isPastOrRecorded =
        m < currentMonthIdx || (m === currentMonthIdx && (monthHasRecords.get(m) ?? false));
      const actual = monthActuals.get(m) ?? 0n;

      if (isPastOrRecorded) {
        const isPaid = monthPaidStatus?.get(m) ?? true;
        months.push({
          month: m,
          monthKey,
          isActual: true,
          actualMinor: actual,
          allocatedMinor: baselineMonthly,
          effectiveMinor: actual,
          isPaid,
          hasUnpaidCredit: !isPaid,
          txDateNote: monthTxDateNotes?.get(m) ?? null,
          transactionId: monthTxIds?.get(m) ?? null,
          transactionIds: monthTxIdsList?.get(m) ?? (monthTxIds?.get(m) ? [monthTxIds.get(m)!] : []),
        });
      } else {
        months.push({
          month: m,
          monthKey,
          isActual: false,
          actualMinor: 0n,
          allocatedMinor: baselineMonthly,
          effectiveMinor: baselineMonthly,
          isPaid: true,
          hasUnpaidCredit: false,
        });
      }
    }

    return {
      targetMonthsList,
      spentAmountMinor: actualSpentSoFar,
      remainingAmountMinor: remainingBudget,
      remainingMonthsCount: remainingCount,
      baselineMonthlyMinor: baselineMonthly,
      dynamicFutureMonthlyMinor: baselineMonthly,
      months,
    };
  }
}

/**
 * Prorate a transaction's amount across calendar months in targetYear based on daily overlap.
 * Uses ceiling rounding to whole integer dollars per month as requested.
 */
export function prorateTransactionByPeriod(
  txAmountMinor: bigint,
  startStr: string,
  endStr: string,
  targetYear: number,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): Map<number, bigint> {
  const result = new Map<number, bigint>();
  const [sYear, sMonth, sDay] = startStr.split("-").map(Number);
  const [eYear, eMonth, eDay] = endStr.split("-").map(Number);
  if (!sYear || !sMonth || !sDay || !eYear || !eMonth || !eDay) return result;

  const startDate = new Date(Date.UTC(sYear, sMonth - 1, sDay));
  const endDate = new Date(Date.UTC(eYear, eMonth - 1, eDay));
  if (endDate.getTime() < startDate.getTime()) return result;

  const ONE_DAY_MS = 86400 * 1000;
  const totalDays = Math.round((endDate.getTime() - startDate.getTime()) / ONE_DAY_MS) + 1;
  if (totalDays <= 0) return result;

  const monthDays = new Map<number, number>();

  for (let m = 1; m <= 12; m++) {
    const monthKey = `${targetYear}-${String(m).padStart(2, "0")}`;
    const { start, end } = getAccountingMonthBounds(monthKey, paydayDay);
    const sp = getTaipeiDateParts(start);
    const ep = getTaipeiDateParts(end);
    const monthStart = new Date(Date.UTC(sp.year, sp.month - 1, sp.day));
    const monthEnd = new Date(Date.UTC(ep.year, ep.month - 1, ep.day) - ONE_DAY_MS);

    const overlapStart = Math.max(startDate.getTime(), monthStart.getTime());
    const overlapEnd = Math.min(endDate.getTime(), monthEnd.getTime());

    if (overlapEnd >= overlapStart) {
      const days = Math.round((overlapEnd - overlapStart) / ONE_DAY_MS) + 1;
      monthDays.set(m, days);
    }
  }

  const txDollars = Number(txAmountMinor) / 100;
  for (const [m, days] of monthDays.entries()) {
    const portionDollars = Math.ceil((txDollars * days) / totalDays);
    result.set(m, BigInt(portionDollars) * 100n);
  }

  return result;
}

/**
 * Pure helper to compute annual budget allocations by loading DB records and
 * delegating amortization calculation to @acc/core.
 */
export async function computeAnnualBudgetList(
  db: Database,
  userId: string,
  targetYear: number,
  precomputedTaxEstimate?: Awaited<ReturnType<typeof getTaxEstimateData>>,
): Promise<{
  year: number;
  currentMonthIdx: number;
  items: BudgetAllocationItem[];
  safeToSpendSummary: SafeToSpendSummary;
  majorCategoryEnvelopes: MajorCategoryEnvelopeData[];
}> {
  const paydayDay = await getUserPaydayDay(db, userId);
  const { accountingNow, isCurrentYear, currentMonthIdx } = resolveAccountingYearProgress(
    targetYear,
    paydayDay,
  );

  // 1. Fetch user accounts and all annual budgets
  const [allAccounts, rates] = await Promise.all([
    db.select().from(accounts).where(eq(accounts.userId, userId)),
    latestFxRates(db),
  ]);
  const accMap = new Map(allAccounts.map((a) => [a.id, a]));

  const rawBudgetRows = await db
    .select({
      id: annualBudgets.id,
      year: annualBudgets.year,
      name: annualBudgets.name,
      icon: annualBudgets.icon,
      annualAmountMinor: annualBudgets.annualAmountMinor,
      currency: annualBudgets.currency,
      allocationType: annualBudgets.allocationType,
      fundingSource: annualBudgets.fundingSource,
      targetMonths: annualBudgets.targetMonths,
      accountId: annualBudgets.accountId,
      accountName: accounts.name,
      accountType: accounts.type,
      accountCurrency: accounts.currency,
      categoryId: annualBudgets.categoryId,
      categoryName: categories.name,
      matchPattern: annualBudgets.matchPattern,
      note: annualBudgets.note,
      sortOrder: annualBudgets.sortOrder,
      createdAt: annualBudgets.createdAt,
    })
    .from(annualBudgets)
    .leftJoin(categories, eq(annualBudgets.categoryId, categories.id))
    .leftJoin(accounts, eq(annualBudgets.accountId, accounts.id))
    .where(eq(annualBudgets.userId, userId))
    .orderBy(asc(annualBudgets.sortOrder), asc(annualBudgets.createdAt));

  // Share recurring annual budgets across all years (excluding 綜合所得稅 which is always computed dynamically per filing year).
  // If multiple year rows exist with the same name, prefer: exact targetYear -> latest year <= targetYear -> earliest year > targetYear.
  const latestByName = new Map<string, (typeof rawBudgetRows)[number]>();
  const rankYear = (y: number): [number, number] => {
    if (y === targetYear) return [0, 0];
    if (y < targetYear) return [1, targetYear - y];
    return [2, y - targetYear];
  };
  for (const row of rawBudgetRows) {
    const isTaxRow = row.name.includes("綜合所得稅");
    if (isTaxRow && row.year !== targetYear) continue;
    const key = isTaxRow ? "__INCOME_TAX__" : row.name.trim().toLowerCase();
    const prev = latestByName.get(key);
    if (!prev) {
      latestByName.set(key, row);
    } else {
      const [ra1, ra2] = rankYear(row.year);
      const [rb1, rb2] = rankYear(prev.year);
      if (ra1 < rb1 || (ra1 === rb1 && ra2 < rb2)) {
        latestByName.set(key, row);
      }
    }
  }
  const budgetRows = Array.from(latestByName.values())
    .sort((a, b) => {
      const sa = a.sortOrder ?? 0;
      const sb = b.sortOrder ?? 0;
      if (sa !== sb) return sa - sb;
      return (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
    })
    .map((r) => ({ ...r, year: targetYear }));

  // 2. Fetch all expense transactions for this year (payday-anchored accounting year from 2026-12-25 onward)
  // Also include credit transactions whose statementMonth belongs to this year,
  // and period-tagged bills (`[計費區間: ...]`) paid up to ~100 days after year-end for retroactive proration.
  const { start: startOfYear, end: endOfYear } = getAccountingYearBounds(targetYear, paydayDay);
  const periodLookaheadEnd = new Date(endOfYear.getTime() + 100 * 86_400_000);

  const yearTxs = await db
    .select({
      id: transactions.id,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      occurredAt: transactions.occurredAt,
      statementSummary: transactions.statementSummary,
      note: transactions.note,
      categoryId: transactions.categoryId,
      accountId: transactions.accountId,
      statementMonth: transactions.statementMonth,
      isPaid: transactions.isPaid,
      type: transactions.type,
      source: transactions.source,
      transferAccountId: transactions.transferAccountId,
      loanPaymentScheduleId: transactions.loanPaymentScheduleId,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        or(
          eq(transactions.type, "expense"),
          eq(transactions.source, "loan"),
          isNotNull(transactions.loanPaymentScheduleId),
          ilike(transactions.note, "%房貸%"),
          ilike(transactions.note, "%新青安%"),
        ),
        or(
          like(transactions.statementMonth, `${targetYear}-%`),
          and(
            or(isNull(transactions.statementMonth), eq(transactions.statementMonth, "")),
            gte(transactions.occurredAt, startOfYear),
            lt(transactions.occurredAt, endOfYear),
          ),
          and(
            or(
              ilike(transactions.note, "%[計費區間:%"),
              ilike(transactions.note, "%[計費週期:%"),
              ilike(transactions.note, "%[期間:%"),
              ilike(transactions.note, "%[週期:%"),
            ),
            gte(transactions.occurredAt, startOfYear),
            lt(transactions.occurredAt, periodLookaheadEnd),
          ),
        ),
      ),
    );

  const allCats = await db.select().from(categories).where(eq(categories.userId, userId));
  const catMap = new Map(allCats.map((c) => [c.id, c]));

  // 3. For each budget item, build actual spending map and calculate allocations
  const items: BudgetAllocationItem[] = budgetRows.map((budget) => {
    const cat = budget.categoryId ? catMap.get(budget.categoryId) : null;
    let rootCat = cat;
    const visited = new Set<string>();
    while (rootCat?.parentId) {
      if (visited.has(rootCat.parentId)) break;
      visited.add(rootCat.parentId);
      const p = catMap.get(rootCat.parentId);
      if (!p) break;
      rootCat = p;
    }
    const parentCategoryId = rootCat ? rootCat.id : null;
    const parentCategoryName = rootCat ? rootCat.name : null;
    const itemCurrency = (budget.currency || budget.accountCurrency || "TWD").toUpperCase();

    const keywords = parseMatchKeywords(budget.matchPattern);
    const monthActuals = new Map<number, bigint>();
    const monthHasRecords = new Map<number, boolean>();
    const monthPaidStatus = new Map<number, boolean>();
    const monthTxDateNotes = new Map<number, string | null>();
    const monthTxIds = new Map<number, string | null>();
    const monthTxIdsList = new Map<number, string[]>();
    const addMonthTxId = (monthNum: number, id: string) => {
      monthTxIds.set(monthNum, id);
      const arr = monthTxIdsList.get(monthNum) ?? [];
      if (!arr.includes(id)) arr.push(id);
      monthTxIdsList.set(monthNum, arr);
    };

    for (let m = 1; m <= 12; m++) {
      monthActuals.set(m, 0n);
      monthHasRecords.set(m, false);
      monthPaidStatus.set(m, true);
    }

    for (const tx of yearTxs) {
      const acc = accMap.get(tx.accountId);
      const isCredit = acc?.type === "credit";
      const explicitPeriod = extractBillingPeriodFromNote(tx.note);
      let m: number;
      let txDateNote: string | null = null;
      const calParts = getTaipeiDateParts(tx.occurredAt);
      const acctParts = getAccountingDateParts(tx.occurredAt, paydayDay);
      const occurredMonth = acctParts.month;

      if (explicitPeriod) {
        // Period-prorated bills can be paid in the following year and still cover targetYear
        m = occurredMonth;
      } else if (isCredit && tx.statementMonth) {
        if (!tx.statementMonth.startsWith(`${targetYear}-`)) continue;
        m = parseInt(tx.statementMonth.slice(5), 10);
      } else {
        if (acctParts.year !== targetYear) continue;
        m = occurredMonth;
      }
      if (isCredit) {
        txDateNote = `${calParts.month}/${calParts.day}刷卡`;
      }

      const isMatch = matchAnnualBudgetTx(tx, budget, keywords, catMap);

      if (isMatch) {
        // Convert transaction amount to the budget's currency if they differ
        let effectiveTxAmountMinor = tx.amountMinor;
        const txCur = (tx.currency || "TWD").toUpperCase();
        if (txCur !== itemCurrency) {
          if (itemCurrency === "TWD") {
            effectiveTxAmountMinor = toBaseMinor(tx.amountMinor, txCur, "TWD", rates);
          } else if (txCur === "TWD") {
            const r = fxRateToBase(itemCurrency, "TWD", rates);
            if (r && Number(r) > 0) {
              effectiveTxAmountMinor = BigInt(Math.round(Number(tx.amountMinor) / Number(r)));
            }
          } else {
            const inTwd = toBaseMinor(tx.amountMinor, txCur, "TWD", rates);
            const r = fxRateToBase(itemCurrency, "TWD", rates);
            if (r && Number(r) > 0) {
              effectiveTxAmountMinor = BigInt(Math.round(Number(inTwd) / Number(r)));
            }
          }
        }

        const periodMatch = (tx.note || "").match(
          /\[(?:計費區間|期間|計費週期|週期):\s*(\d{4}-\d{2}-\d{2})\s*[~至-]\s*(\d{4}-\d{2}-\d{2})\s*\]/
        );
        if (periodMatch && periodMatch[1] && periodMatch[2]) {
          const proratedMap = prorateTransactionByPeriod(
            effectiveTxAmountMinor,
            periodMatch[1],
            periodMatch[2],
            targetYear,
            paydayDay,
          );
          if (proratedMap.size > 0) {
            for (const [monthNum, amount] of proratedMap.entries()) {
              monthActuals.set(monthNum, (monthActuals.get(monthNum) ?? 0n) + amount);
              monthHasRecords.set(monthNum, true);
              if (isCredit && !tx.isPaid) {
                monthPaidStatus.set(monthNum, false);
              }
              if (txDateNote) {
                monthTxDateNotes.set(monthNum, txDateNote);
              }
              addMonthTxId(monthNum, tx.id);
            }
          } else {
            monthActuals.set(m, (monthActuals.get(m) ?? 0n) + effectiveTxAmountMinor);
            monthHasRecords.set(m, true);
            if (isCredit && !tx.isPaid) {
              monthPaidStatus.set(m, false);
            }
            if (txDateNote) {
              monthTxDateNotes.set(m, txDateNote);
            }
            addMonthTxId(m, tx.id);
          }
        } else {
          monthActuals.set(m, (monthActuals.get(m) ?? 0n) + effectiveTxAmountMinor);
          monthHasRecords.set(m, true);
          if (isCredit && !tx.isPaid) {
            monthPaidStatus.set(m, false);
          }
          if (txDateNote) {
            monthTxDateNotes.set(m, txDateNote);
          }
          addMonthTxId(m, tx.id);
        }
      }
    }

    const alloc = calculateBudgetAllocations({
      targetYear,
      currentMonthIdx,
      annualAmountMinor: budget.annualAmountMinor,
      allocationType: budget.allocationType === "fixed_months" ? "fixed_months" : "rolling",
      targetMonthsStr: budget.targetMonths,
      monthActuals,
      monthHasRecords,
      monthPaidStatus,
      monthTxDateNotes,
      monthTxIds,
      monthTxIdsList,
    });

    const fxRateStr = fxRateToBase(itemCurrency, "TWD", rates);
    const fxRate = fxRateStr ? Number(fxRateStr) : 1;

    const baseAnnualAmountMinor = toBaseMinor(budget.annualAmountMinor, itemCurrency, "TWD", rates);
    const baseSpentAmountMinor = toBaseMinor(alloc.spentAmountMinor, itemCurrency, "TWD", rates);
    const baseRemainingAmountMinor = toBaseMinor(alloc.remainingAmountMinor, itemCurrency, "TWD", rates);

    return {
      ...budget,
      currency: itemCurrency,
      fxRate,
      baseAnnualAmountMinor,
      baseSpentAmountMinor,
      baseRemainingAmountMinor,
      parentCategoryId,
      parentCategoryName,
      allocationType: budget.allocationType === "fixed_months" ? "fixed_months" : "rolling",
      fundingSource:
        budget.fundingSource === "stock"
          ? "stock"
          : budget.fundingSource === "bonus"
            ? "bonus"
            : "salary",
      ...alloc,
    };
  });

  // 3.5. Automatically calculate and sync active loan payment schedules (房貸自動同步)
  const activeLoanSchedules = await db
    .select()
    .from(loanPaymentSchedules)
    .where(and(eq(loanPaymentSchedules.userId, userId), eq(loanPaymentSchedules.active, true)))
    .orderBy(asc(loanPaymentSchedules.createdAt));

  if (activeLoanSchedules.length > 0) {
    const scheduleIds = activeLoanSchedules.map((s) => s.id);

    const loanTiers = await db
      .select()
      .from(loanPaymentTiers)
      .where(inArray(loanPaymentTiers.scheduleId, scheduleIds))
      .orderBy(asc(loanPaymentTiers.fromPeriod));
    const tiersBySchedule = new Map<string, typeof loanTiers>();
    for (const t of loanTiers) {
      const list = tiersBySchedule.get(t.scheduleId);
      if (list) list.push(t);
      else tiersBySchedule.set(t.scheduleId, [t]);
    }

    const loanAdjustments = await db
      .select()
      .from(loanRateAdjustments)
      .where(inArray(loanRateAdjustments.scheduleId, scheduleIds))
      .orderBy(asc(loanRateAdjustments.fromPeriod));
    const adjustmentsBySchedule = new Map<string, typeof loanAdjustments>();
    for (const a of loanAdjustments) {
      const list = adjustmentsBySchedule.get(a.scheduleId);
      if (list) list.push(a);
      else adjustmentsBySchedule.set(a.scheduleId, [a]);
    }

    const [forecastSetting] = await db
      .select({ loanBaseRate: forecastSettings.loanBaseRate })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, userId))
      .limit(1);
    const baseRate = forecastSetting?.loanBaseRate ?? "1.85";

    let housingSubCat = allCats.find((c) => c.name.includes("房貸") || c.name.includes("房租"));
    let housingParentCat = housingSubCat?.parentId
      ? allCats.find((c) => c.id === housingSubCat!.parentId)
      : allCats.find((c) => !c.parentId && c.name.includes("貸款")) ??
      allCats.find((c) => !c.parentId && c.name.includes("其他")) ??
      allCats.find((c) => !c.parentId && c.name.includes("住"));
    if (!housingSubCat && housingParentCat) {
      housingSubCat = allCats.find((c) => c.parentId === housingParentCat!.id);
    }
    const housingCatId = housingSubCat?.id ?? housingParentCat?.id ?? null;
    const housingCatName = housingSubCat?.name ?? "房貸支出";
    const housingParentId = housingParentCat?.id ?? null;
    const housingParentName = housingParentCat?.name ?? "🏦 貸款";

    for (const s of activeLoanSchedules) {
      const alreadyHasManual = budgetRows.some(
        (b) => b.name.trim().toLowerCase() === s.name.trim().toLowerCase()
      );
      if (alreadyHasManual) continue;

      const tiers = tiersBySchedule.get(s.id) ?? [];
      const adjustments = adjustmentsBySchedule.get(s.id) ?? [];
      const liabAcc = accMap.get(s.liabilityAccountId);
      const sourceAcc = accMap.get(s.sourceAccountId);
      const initialPrincipalMinor = liabAcc?.openingBalanceMinor ?? s.amountMinor;

      const monthAllocMap = new Map<number, bigint>();
      let annualLoanAmountMinor = 0n;
      let lastIsGrace = false;

      for (let m = 1; m <= 12; m++) {
        const paymentRes = calculateLoanPeriodPayment({
          amortizationMethod: s.amortizationMethod,
          amountMinor: s.amountMinor,
          rateMargin: s.rateMargin,
          totalPeriods: s.totalPeriods,
          completedPeriods: s.completedPeriods,
          nextRunDate: s.nextRunDate,
          tiers,
          adjustments,
          initialPrincipalMinor,
          baseRate,
          targetYear,
          month: m,
          paydayDay,
        });
        monthAllocMap.set(m, paymentRes.amountMinor);
        annualLoanAmountMinor += paymentRes.amountMinor;
        lastIsGrace = paymentRes.isGrace;
      }

      const isXinQingAn = s.name.includes("新青安");
      const isHuaNan = s.name.includes("華南");
      const loanKeywords = isXinQingAn ? ["新青安", s.name] : isHuaNan ? ["華南", s.name] : [s.name];

      const monthActuals = new Map<number, bigint>();
      const monthHasRecords = new Map<number, boolean>();
      const monthPaidStatus = new Map<number, boolean>();
      const monthTxDateNotes = new Map<number, string | null>();
      const monthTxIds = new Map<number, string | null>();

      for (let m = 1; m <= 12; m++) {
        monthActuals.set(m, 0n);
        monthHasRecords.set(m, false);
        monthPaidStatus.set(m, true);
      }

      for (const tx of yearTxs) {
        let matchesThisLoan = false;
        if (tx.loanPaymentScheduleId && tx.loanPaymentScheduleId === s.id) {
          matchesThisLoan = true;
        } else if (s.liabilityAccountId) {
          if (tx.accountId === s.liabilityAccountId || tx.transferAccountId === s.liabilityAccountId) {
            matchesThisLoan = true;
          }
        }

        if (!matchesThisLoan) {
          const noteLower = (tx.note || "").toLowerCase();
          if (isXinQingAn && noteLower.includes("新青安")) {
            matchesThisLoan = true;
          } else if (isHuaNan && noteLower.includes("華南") && !noteLower.includes("新青安")) {
            matchesThisLoan = true;
          } else if (!isXinQingAn && !isHuaNan && noteLower.includes(s.name.toLowerCase())) {
            matchesThisLoan = true;
          }
        }

        if (matchesThisLoan) {
          const acctParts = getAccountingDateParts(tx.occurredAt, paydayDay);
          if (acctParts.year !== targetYear) continue;
          const m = acctParts.month;
          if (tx.type === "transfer") {
            monthActuals.set(m, (monthActuals.get(m) ?? 0n) + tx.amountMinor);
            monthHasRecords.set(m, true);
            monthTxIds.set(m, tx.id);
          } else if (!monthHasRecords.get(m)) {
            monthActuals.set(m, tx.amountMinor);
            monthHasRecords.set(m, true);
            monthTxIds.set(m, tx.id);
          }
        }
      }

      const alloc = calculateBudgetAllocations({
        targetYear,
        currentMonthIdx,
        annualAmountMinor: annualLoanAmountMinor,
        allocationType: "fixed_months",
        targetMonthsStr: "1,2,3,4,5,6,7,8,9,10,11,12",
        monthActuals,
        monthHasRecords,
        monthPaidStatus,
        monthTxDateNotes,
        monthTxIds,
        monthAllocationsMap: monthAllocMap,
      });

      const autoItem: BudgetAllocationItem = {
        id: `loan-${s.id}`,
        year: targetYear,
        name: s.name,
        icon: "🏠",
        annualAmountMinor: annualLoanAmountMinor,
        allocationType: "fixed_months",
        fundingSource: "salary",
        targetMonths: "1,2,3,4,5,6,7,8,9,10,11,12",
        accountId: s.sourceAccountId,
        accountName: sourceAcc?.name ?? "銀行帳戶",
        accountType: sourceAcc?.type ?? "bank",
        accountCurrency: s.currency,
        categoryId: housingCatId,
        categoryName: housingCatName,
        parentCategoryId: housingParentId,
        parentCategoryName: housingParentName,
        matchPattern: loanKeywords.join(", "),
        note: s.note || (lastIsGrace ? "寬限期純繳息（貸款排程自動同步）" : "本息平均攤還（貸款排程自動同步）"),
        currency: s.currency || "TWD",
        fxRate: 1,
        baseAnnualAmountMinor: annualLoanAmountMinor,
        baseSpentAmountMinor: alloc.spentAmountMinor,
        baseRemainingAmountMinor: alloc.remainingAmountMinor,
        sortOrder: -100,
        isAutoLoan: true,
        ...alloc,
      };

      items.push(autoItem);
    }

    items.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }

  // 3.6. Dynamic Income Tax Auto-Sync (台灣綜所稅為「隔年5月申報」：targetYear 預算繳納的是 targetYear - 1 年度所得稅)
  const taxIncomeYear = targetYear - 1;
  const liveTaxEstimate =
    precomputedTaxEstimate && precomputedTaxEstimate.year === taxIncomeYear
      ? precomputedTaxEstimate
      : await getTaxEstimateData(db, userId, taxIncomeYear);
  const taxTargetMonthsStr =
    liveTaxEstimate.installmentCount <= 1
      ? "5"
      : liveTaxEstimate.installmentMonths.join(",");
  const taxItemDisplayName = `綜合所得稅（${taxIncomeYear}年度所得）`;
  const dynamicTaxNote =
    liveTaxEstimate.installmentCount <= 1
      ? `${targetYear}年5月一次繳納（結算 ${taxIncomeYear} 年度所得 · 含已解鎖GSU實際FMV）`
      : `${targetYear}年${liveTaxEstimate.installmentMonths.join("/")}月分${liveTaxEstimate.installmentCount}期繳納（結算 ${taxIncomeYear} 年度所得 · 含已解鎖GSU實際FMV）`;

  const existingTaxIdx = items.findIndex((i) => i.name.includes("綜合所得稅"));

  if (existingTaxIdx >= 0) {
    const existingTaxItem = items[existingTaxIdx]!;
    const monthActuals = new Map<number, bigint>();
    const monthHasRecords = new Map<number, boolean>();
    const monthPaidStatus = new Map<number, boolean>();
    const monthTxDateNotes = new Map<number, string | null>();
    const monthTxIds = new Map<number, string | null>();
    const monthTxIdsList = new Map<number, string[]>();
    const addMonthTxId = (monthNum: number, id: string) => {
      monthTxIds.set(monthNum, id);
      const arr = monthTxIdsList.get(monthNum) ?? [];
      if (!arr.includes(id)) arr.push(id);
      monthTxIdsList.set(monthNum, arr);
    };
    let totalActualTaxMinor = 0n;
    for (const m of existingTaxItem.months) {
      monthActuals.set(m.month, m.actualMinor);
      totalActualTaxMinor += m.actualMinor;
      monthHasRecords.set(m.month, m.actualMinor > 0n || Boolean(m.transactionId));
      monthPaidStatus.set(m.month, m.isPaid ?? true);
      monthTxDateNotes.set(m.month, m.txDateNote ?? null);
      monthTxIds.set(m.month, m.transactionId ?? null);
    }
    // If prior income year predates current job (estimated taxDue = 0) but actual paid transactions exist in targetYear, preserve actual paid amount
    const effectiveTaxAmountMinor =
      liveTaxEstimate.taxDueMinor > 0n ? liveTaxEstimate.taxDueMinor : totalActualTaxMinor;
    const taxAlloc = calculateBudgetAllocations({
      targetYear,
      currentMonthIdx,
      annualAmountMinor: effectiveTaxAmountMinor,
      allocationType: "fixed_months",
      targetMonthsStr: taxTargetMonthsStr,
      monthActuals,
      monthHasRecords,
      monthPaidStatus,
      monthTxDateNotes,
      monthTxIds,
    });
    items[existingTaxIdx] = {
      ...existingTaxItem,
      name: taxItemDisplayName,
      icon: existingTaxItem.icon || "🧾",
      annualAmountMinor: effectiveTaxAmountMinor,
      baseAnnualAmountMinor: effectiveTaxAmountMinor,
      baseSpentAmountMinor: taxAlloc.spentAmountMinor,
      baseRemainingAmountMinor: taxAlloc.remainingAmountMinor,
      allocationType: "fixed_months",
      targetMonths: taxTargetMonthsStr,
      note:
        liveTaxEstimate.taxDueMinor > 0n
          ? dynamicTaxNote
          : `${targetYear}年實繳紀錄（結算 ${taxIncomeYear} 年度所得）`,
      isAutoTax: true,
      ...taxAlloc,
    };
  } else {
    const taxSubCat = allCats.find((c) => c.name === "所得稅") ?? allCats.find((c) => c.name.includes("所得稅"));
    const taxParentCat = taxSubCat?.parentId
      ? allCats.find((c) => c.id === taxSubCat.parentId)
      : allCats.find((c) => !c.parentId && c.name.includes("稅費"));

    const monthActuals = new Map<number, bigint>();
    const monthHasRecords = new Map<number, boolean>();
    const monthPaidStatus = new Map<number, boolean>();
    const monthTxDateNotes = new Map<number, string | null>();
    const monthTxIds = new Map<number, string | null>();
    const monthTxIdsList = new Map<number, string[]>();
    const addMonthTxId = (monthNum: number, id: string) => {
      monthTxIds.set(monthNum, id);
      const arr = monthTxIdsList.get(monthNum) ?? [];
      if (!arr.includes(id)) arr.push(id);
      monthTxIdsList.set(monthNum, arr);
    };
    for (let m = 1; m <= 12; m++) {
      monthActuals.set(m, 0n);
      monthHasRecords.set(m, false);
      monthPaidStatus.set(m, true);
    }

    let totalActualTaxMinor = 0n;
    for (const tx of yearTxs) {
      const noteLower = (tx.note || "").toLowerCase();
      const isTaxCat = Boolean(taxSubCat && tx.categoryId === taxSubCat.id);
      if (isTaxCat || noteLower.includes("綜合所得稅") || noteLower.includes("綜所稅")) {
        const d = new Date(new Date(tx.occurredAt).getTime() + 8 * 3600 * 1000);
        const m = d.getUTCMonth() + 1;
        monthActuals.set(m, (monthActuals.get(m) ?? 0n) + tx.amountMinor);
        totalActualTaxMinor += tx.amountMinor;
        monthHasRecords.set(m, true);
        monthTxIds.set(m, tx.id);
      }
    }

    const effectiveTaxAmountMinor =
      liveTaxEstimate.taxDueMinor > 0n ? liveTaxEstimate.taxDueMinor : totalActualTaxMinor;

    if (effectiveTaxAmountMinor > 0n) {
      const taxAlloc = calculateBudgetAllocations({
        targetYear,
        currentMonthIdx,
        annualAmountMinor: effectiveTaxAmountMinor,
        allocationType: "fixed_months",
        targetMonthsStr: taxTargetMonthsStr,
        monthActuals,
        monthHasRecords,
        monthPaidStatus,
        monthTxDateNotes,
        monthTxIds,
      });

      const taxAcc = liveTaxEstimate.accountId ? accMap.get(liveTaxEstimate.accountId) : null;
      items.push({
        id: `tax-${targetYear}`,
        year: targetYear,
        name: taxItemDisplayName,
        icon: "🧾",
        annualAmountMinor: effectiveTaxAmountMinor,
        currency: "TWD",
        fxRate: 1,
        baseAnnualAmountMinor: effectiveTaxAmountMinor,
        baseSpentAmountMinor: taxAlloc.spentAmountMinor,
        baseRemainingAmountMinor: taxAlloc.remainingAmountMinor,
        allocationType: "fixed_months",
        fundingSource: "bonus",
        targetMonths: taxTargetMonthsStr,
        accountId: liveTaxEstimate.accountId ?? null,
        accountName: taxAcc?.name ?? null,
        accountType: taxAcc?.type ?? null,
        accountCurrency: taxAcc?.currency ?? "TWD",
        categoryId: taxSubCat?.id ?? taxParentCat?.id ?? null,
        categoryName: taxSubCat?.name ?? "所得稅",
        parentCategoryId: taxParentCat?.id ?? null,
        parentCategoryName: taxParentCat?.name ?? "🧾 稅費",
        matchPattern: "綜合所得稅, 綜所稅",
        note:
          liveTaxEstimate.taxDueMinor > 0n
            ? dynamicTaxNote
            : `${targetYear}年實繳紀錄（結算 ${taxIncomeYear} 年度所得）`,
        sortOrder: -50,
        isAutoTax: true,
        ...taxAlloc,
      });
      items.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    }
  }

  // 4. Compute Safe-to-Spend & 6 Major Category Envelopes (食、衣、住、行、育、樂)
  const remainingMonths = Math.max(1, 12 - currentMonthIdx + 1);

  let totalAnnualBudgetMinor = 0n;
  let pastSpentMinor = 0n;
  let futureFixedMinor = 0n;

  for (const item of items) {
    totalAnnualBudgetMinor += item.annualAmountMinor;
    pastSpentMinor += item.spentAmountMinor;
    for (const m of item.months) {
      if (m.month >= currentMonthIdx && item.allocationType === "fixed_months") {
        futureFixedMinor += m.allocatedMinor;
      }
    }
  }

  const totalCommitted = pastSpentMinor + futureFixedMinor;
  const safeToSpendMinor = totalAnnualBudgetMinor > totalCommitted ? totalAnnualBudgetMinor - totalCommitted : 0n;
  const monthlySafeToSpendMinor = safeToSpendMinor / BigInt(remainingMonths);

  const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || (targetYear % 400 === 0);
  const daysInYear = isLeap ? 366 : 365;

  const taiwanNow = new Date(Date.now() + 8 * 3600 * 1000);
  const currentCalendarYear = taiwanNow.getUTCFullYear();

  let elapsedDays = daysInYear;
  if (targetYear === currentCalendarYear) {
    const startOfYear = Date.UTC(targetYear, 0, 1);
    const currentUtcDay = Date.UTC(taiwanNow.getUTCFullYear(), taiwanNow.getUTCMonth(), taiwanNow.getUTCDate());
    const diffDays = Math.floor((currentUtcDay - startOfYear) / (86400 * 1000)) + 1;
    elapsedDays = Math.max(1, Math.min(daysInYear, diffDays));
  } else if (targetYear > currentCalendarYear) {
    elapsedDays = 0;
  } else {
    elapsedDays = daysInYear;
  }

  const dailyBudgetMinor = totalAnnualBudgetMinor / BigInt(daysInYear);
  const elapsedAmortizedSpentMinor = dailyBudgetMinor * BigInt(elapsedDays);

  const MAJOR_PILLARS = [
    { key: "food", name: "食", label: "食", icon: "🍱", desc: "三餐外食、食材、飲料、零食、柴米油鹽" },
    { key: "clothing", name: "衣", label: "衣", icon: "👕", desc: "服飾、鞋包、配件、日常用品、美妝" },
    { key: "housing", name: "住", label: "住", icon: "🏠", desc: "水電瓦斯、網路電信、管理費、修繕" },
    { key: "transport", name: "行", label: "行", icon: "🚗", desc: "捷運公車大眾運輸、高鐵、油錢、停車、eTag" },
    { key: "education", name: "育", label: "育", icon: "📚", desc: "書籍雜誌、進修課程、學費、學習用品" },
    { key: "recreation", name: "樂", label: "樂", icon: "🎮", desc: "聚餐交際、電影遊戲、旅遊、數位訂閱、休閒娛樂" },
    { key: "family", name: "家庭扶養", label: "家庭扶養", icon: "💝", desc: "孝親費、老婆與小孩生活費、長輩節慶紅包" },
    { key: "medical_insurance", name: "醫療保險", label: "醫療保險", icon: "🏥", desc: "醫療看診、藥品保健與各類人身/儲蓄保費" },
    { key: "loan", name: "貸款", label: "貸款", icon: "🏦", desc: "房屋貸款本息與各類貸款支出" },
    { key: "tax", name: "稅費", label: "稅費", icon: "🧾", desc: "所得稅、房屋稅、地價稅與各類手續費規費" },
    { key: "allowance", name: "零用金", label: "零用金", icon: "👛", desc: "禮金與彈性零用開銷" },
  ];

  const majorCategoryEnvelopes = MAJOR_PILLARS.map((m) => {
    const matchedItems = items.filter((item) => {
      const pName = item.parentCategoryName || "";
      const cName = item.categoryName || "";
      return pName.includes(m.name) || cName.includes(m.name);
    });

    let catAnnualBudgetMinor = 0n;
    let catPastSpentMinor = 0n;
    let catFutureFixedMinor = 0n;
    let fixedItemsCount = 0;
    let rollingItemsCount = 0;

    for (const item of matchedItems) {
      catAnnualBudgetMinor += item.annualAmountMinor;
      catPastSpentMinor += item.spentAmountMinor;
      if (item.allocationType === "fixed_months") fixedItemsCount++;
      else rollingItemsCount++;

      for (const mon of item.months) {
        if (mon.month >= currentMonthIdx && item.allocationType === "fixed_months") {
          catFutureFixedMinor += mon.allocatedMinor;
        }
      }
    }

    const catCommitted = catPastSpentMinor + catFutureFixedMinor;
    const catSafeToSpendMinor = catAnnualBudgetMinor > catCommitted ? catAnnualBudgetMinor - catCommitted : 0n;
    const catMonthlySafeToSpendMinor = catSafeToSpendMinor / BigInt(remainingMonths);
    const catDailyBudgetMinor = catAnnualBudgetMinor / BigInt(daysInYear);
    const catElapsedAmortizedSpentMinor = catDailyBudgetMinor * BigInt(elapsedDays);

    return {
      key: m.key,
      name: m.name,
      label: m.label,
      icon: m.icon,
      desc: m.desc,
      annualBudgetMinor: String(catAnnualBudgetMinor),
      pastSpentMinor: String(catPastSpentMinor),
      futureFixedMinor: String(catFutureFixedMinor),
      safeToSpendMinor: String(catSafeToSpendMinor),
      monthlySafeToSpendMinor: String(catMonthlySafeToSpendMinor),
      dailyBudgetMinor: String(catDailyBudgetMinor),
      elapsedAmortizedSpentMinor: String(catElapsedAmortizedSpentMinor),
      itemsCount: matchedItems.length,
      fixedItemsCount,
      rollingItemsCount,
    };
  });

  return {
    year: targetYear,
    currentMonthIdx,
    items,
    safeToSpendSummary: {
      totalAnnualBudgetMinor: String(totalAnnualBudgetMinor),
      pastSpentMinor: String(pastSpentMinor),
      futureFixedMinor: String(futureFixedMinor),
      safeToSpendMinor: String(safeToSpendMinor),
      remainingMonths,
      monthlySafeToSpendMinor: String(monthlySafeToSpendMinor),
      dailyAmortized: {
        daysInYear,
        elapsedDays,
        dailyBudgetMinor: String(dailyBudgetMinor),
        elapsedAmortizedSpentMinor: String(elapsedAmortizedSpentMinor),
      },
    },
    majorCategoryEnvelopes,
  };
}

/**
 * Identify whether an annual budget item is a metered utility (電費 / 水費 / 瓦斯費).
 */
export function getUtilityKeyword(itemName: string): "電" | "水" | "瓦斯" | null {
  const isPhone =
    itemName.includes("話") || itemName.includes("手機") || itemName.includes("電信");
  if (!isPhone && (itemName.includes("電費") || itemName === "電")) return "電";
  if (
    itemName.includes("水費") ||
    itemName.includes("自來水") ||
    itemName.includes("水電") ||
    itemName === "水"
  ) {
    return "水";
  }
  if (itemName.includes("瓦斯")) return "瓦斯";
  return null;
}

/**
 * Compute accrued utility budget from (lastEndDate + 1 day) through asOfDate using
 * exact calendar-month day fractions × monthly budget (`annualAmount / 12`).
 * Shared by pendingMonthlyItems (KPI / pending cards) and accountFlowSummary (Sankey).
 */
export function computeUtilityBudgetAccrual(
  monthlyBudgetMinor: bigint,
  lastEndDateIso: string,
  asOfDateIso: string,
): {
  daysSinceLast: number;
  monthFraction: number;
  accruedMinor: bigint;
  accruedAmount: number;
  dailyRate: number;
} {
  if (monthlyBudgetMinor <= 0n || asOfDateIso <= lastEndDateIso) {
    return { daysSinceLast: 0, monthFraction: 0, accruedMinor: 0n, accruedAmount: 0, dailyRate: 0 };
  }

  const [ly, lm, ld] = lastEndDateIso.split("-").map(Number);
  const [ey, em, ed] = asOfDateIso.split("-").map(Number);
  if (!ly || !lm || !ld || !ey || !em || !ed) {
    return { daysSinceLast: 0, monthFraction: 0, accruedMinor: 0n, accruedAmount: 0, dailyRate: 0 };
  }

  // Start on lastEndDate + 1 day in UTC to avoid DST drift
  const startUtc = new Date(Date.UTC(ly, lm - 1, ld + 1));
  const endUtc = new Date(Date.UTC(ey, em - 1, ed));
  if (startUtc.getTime() > endUtc.getTime()) {
    return { daysSinceLast: 0, monthFraction: 0, accruedMinor: 0n, accruedAmount: 0, dailyRate: 0 };
  }

  let curY = startUtc.getUTCFullYear();
  let curM = startUtc.getUTCMonth() + 1;
  const startY = curY;
  const startM = curM;
  const startD = startUtc.getUTCDate();
  const endY = endUtc.getUTCFullYear();
  const endM = endUtc.getUTCMonth() + 1;
  const endD = endUtc.getUTCDate();

  let totalDays = 0;
  let monthFraction = 0;

  while (curY < endY || (curY === endY && curM <= endM)) {
    const daysInMonth = new Date(Date.UTC(curY, curM, 0)).getUTCDate();
    const segStart = curY === startY && curM === startM ? startD : 1;
    const segEnd = curY === endY && curM === endM ? endD : daysInMonth;
    const daysCovered = Math.max(0, segEnd - segStart + 1);
    totalDays += daysCovered;
    monthFraction += daysCovered / daysInMonth;

    curM += 1;
    if (curM > 12) {
      curM = 1;
      curY += 1;
    }
  }

  const accruedMinor = BigInt(Math.round(Number(monthlyBudgetMinor) * monthFraction));
  const accruedAmount = Math.round(Number(accruedMinor) / 100);
  const dailyRate = totalDays > 0 ? Math.round((accruedAmount / totalDays) * 10) / 10 : 0;

  return {
    daysSinceLast: totalDays,
    monthFraction: Math.round(monthFraction * 1000) / 1000,
    accruedMinor,
    accruedAmount,
    dailyRate,
  };
}

const BILLING_PERIOD_REGEX =
  /\[(?:計費區間|期間|計費週期|週期):\s*(\d{4}-\d{2}-\d{2})\s*[~至-]\s*(\d{4}-\d{2}-\d{2})\s*\]/;

/** Parse `[計費區間: YYYY-MM-DD ~ YYYY-MM-DD]` (and synonyms) from a transaction note. */
export function extractBillingPeriodFromNote(
  note: string | null | undefined,
): { startDate: string; endDate: string } | null {
  if (!note) return null;
  const m = note.match(BILLING_PERIOD_REGEX);
  if (!m || !m[1] || !m[2]) return null;
  const startDate = m[1];
  const endDate = m[2];
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (!sy || !sm || !sd || !ey || !em || !ed) return null;
  const sMs = Date.UTC(sy, sm - 1, sd);
  const eMs = Date.UTC(ey, em - 1, ed);
  if (eMs < sMs) return null;
  return { startDate, endDate };
}

function parseIsoUtcDayMs(iso: string): number | null {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

/**
 * Enumerate every payday-anchored accounting `"YYYY-MM"` month intersecting `[startStr, endStr]`
 * along with its exact overlap day count.
 */
export function enumerateAccountingMonthsForPeriod(
  startStr: string,
  endStr: string,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): Array<{ monthKey: string; overlapDays: number }> {
  const sMs = parseIsoUtcDayMs(startStr);
  const eMs = parseIsoUtcDayMs(endStr);
  if (sMs === null || eMs === null || eMs < sMs) return [];

  const ONE_DAY_MS = 86_400_000;
  let cursor = offsetMonthKey(getAccountingMonthKey(`${startStr}T12:00:00+08:00`, paydayDay), -1);
  const limitKey = offsetMonthKey(getAccountingMonthKey(`${endStr}T12:00:00+08:00`, paydayDay), 1);
  const rows: Array<{ monthKey: string; overlapDays: number }> = [];

  for (let guard = 0; guard < 120 && cursor <= limitKey; guard++) {
    const { start, end } = getAccountingMonthBounds(cursor, paydayDay);
    const sp = getTaipeiDateParts(start);
    const ep = getTaipeiDateParts(new Date(end.getTime() - ONE_DAY_MS));
    const mStartMs = Date.UTC(sp.year, sp.month - 1, sp.day);
    const mEndMs = Date.UTC(ep.year, ep.month - 1, ep.day);

    const overlapStart = Math.max(sMs, mStartMs);
    const overlapEnd = Math.min(eMs, mEndMs);
    if (overlapEnd >= overlapStart) {
      const overlapDays = Math.round((overlapEnd - overlapStart) / ONE_DAY_MS) + 1;
      rows.push({ monthKey: cursor, overlapDays });
    }
    cursor = offsetMonthKey(cursor, 1);
  }
  return rows;
}

/**
 * Retroactively prorate `amountMinor` across every payday-anchored accounting `"YYYY-MM"` month
 * overlapped by `[startStr, endStr]` using largest-remainder integer distribution so totals
 * reconcile exactly to `amountMinor`.
 */
export function prorateAmountByPeriodMonths(
  amountMinor: bigint,
  startStr: string,
  endStr: string,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): Map<string, bigint> {
  const result = new Map<string, bigint>();
  if (amountMinor === 0n) return result;

  const months = enumerateAccountingMonthsForPeriod(startStr, endStr, paydayDay);
  if (months.length === 0) return result;

  const sMs = parseIsoUtcDayMs(startStr)!;
  const eMs = parseIsoUtcDayMs(endStr)!;
  const totalDays = Math.round((eMs - sMs) / 86_400_000) + 1;
  if (totalDays <= 0) return result;

  const sign = amountMinor < 0n ? -1n : 1n;
  const absMinor = amountMinor < 0n ? -amountMinor : amountMinor;
  const unitStep = absMinor % 100n === 0n ? 100n : 1n;
  const totalUnits = absMinor / unitStep;

  const totalDaysBig = BigInt(totalDays);
  const parts = months.map((m) => {
    const exactNum = totalUnits * BigInt(m.overlapDays);
    const floorUnits = exactNum / totalDaysBig;
    const rem = exactNum % totalDaysBig;
    return { monthKey: m.monthKey, units: floorUnits, rem };
  });

  let allocatedUnits = parts.reduce((s, p) => s + p.units, 0n);
  const byRem = [...parts].sort((a, b) => (b.rem > a.rem ? 1 : b.rem < a.rem ? -1 : 0));
  let idx = 0;
  while (allocatedUnits < totalUnits && byRem.length > 0) {
    byRem[idx % byRem.length]!.units += 1n;
    allocatedUnits += 1n;
    idx += 1;
  }

  for (const p of parts) {
    if (p.units > 0n) {
      result.set(p.monthKey, sign * p.units * unitStep);
    }
  }
  return result;
}

/**
 * Compute assumed utility budget consumption for a single accounting month (`monthStr`) across
 * only the days within `[monthStart, monthEnd]` NOT yet covered by any real `[計費區間]` bill.
 */
export function computeMonthUncoveredUtilityAccrual(params: {
  monthlyBudgetMinor: bigint;
  monthStr: string;
  paydayDay?: number;
  coveredIntervals: ReadonlyArray<{ startDate: string; endDate: string }>;
}): {
  totalDaysInMonth: number;
  uncoveredDays: number;
  accruedMinor: bigint;
  dailyRate: number;
} {
  const { monthlyBudgetMinor, monthStr, paydayDay = DEFAULT_PAYDAY_DAY, coveredIntervals } = params;
  const ONE_DAY_MS = 86_400_000;
  const { start, end } = getAccountingMonthBounds(monthStr, paydayDay);
  const sp = getTaipeiDateParts(start);
  const ep = getTaipeiDateParts(new Date(end.getTime() - ONE_DAY_MS));
  const mStartMs = Date.UTC(sp.year, sp.month - 1, sp.day);
  const mEndMs = Date.UTC(ep.year, ep.month - 1, ep.day);
  const totalDaysInMonth = Math.max(1, Math.round((mEndMs - mStartMs) / ONE_DAY_MS) + 1);

  if (monthlyBudgetMinor <= 0n) {
    return { totalDaysInMonth, uncoveredDays: totalDaysInMonth, accruedMinor: 0n, dailyRate: 0 };
  }

  const clamped: Array<[number, number]> = [];
  for (const iv of coveredIntervals) {
    const s = parseIsoUtcDayMs(iv.startDate);
    const e = parseIsoUtcDayMs(iv.endDate);
    if (s === null || e === null || e < s) continue;
    const os = Math.max(mStartMs, s);
    const oe = Math.min(mEndMs, e);
    if (oe >= os) clamped.push([os, oe]);
  }
  clamped.sort((a, b) => a[0] - b[0]);

  let coveredDays = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [s, e] of clamped) {
    if (curStart === -1) {
      curStart = s;
      curEnd = e;
    } else if (s <= curEnd + ONE_DAY_MS) {
      curEnd = Math.max(curEnd, e);
    } else {
      coveredDays += Math.round((curEnd - curStart) / ONE_DAY_MS) + 1;
      curStart = s;
      curEnd = e;
    }
  }
  if (curStart !== -1) {
    coveredDays += Math.round((curEnd - curStart) / ONE_DAY_MS) + 1;
  }

  const uncoveredDays = Math.max(0, totalDaysInMonth - coveredDays);
  if (uncoveredDays === 0) {
    return { totalDaysInMonth, uncoveredDays: 0, accruedMinor: 0n, dailyRate: 0 };
  }

  const accruedMinor =
    uncoveredDays === totalDaysInMonth
      ? monthlyBudgetMinor
      : monthlyBudgetMinor % 100n === 0n
        ? BigInt(
            Math.round(((Number(monthlyBudgetMinor) / 100) * uncoveredDays) / totalDaysInMonth),
          ) * 100n
        : (monthlyBudgetMinor * BigInt(uncoveredDays)) / BigInt(totalDaysInMonth);

  const dailyRate = Math.round(((Number(accruedMinor) / 100) / uncoveredDays) * 10) / 10;
  return { totalDaysInMonth, uncoveredDays, accruedMinor, dailyRate };
}

/**
 * Shared monthly pending decision for both `pendingMonthlyItems` (Dashboard / Budgets)
 * and `accountFlowSummary` (3-Pool Sankey):
 * - Metered utilities (`水/電/瓦斯`) stay pending only for uncovered days within `monthKey`.
 * - Non-utility scheduled items stay pending only when `monthAllocatedMinor > 0n && monthActualMinor === 0n`.
 */
export function evaluatePendingBudgetMonth(params: {
  itemName: string;
  annualAmountMinor: bigint;
  monthAllocatedMinor: bigint;
  monthActualMinor: bigint;
  monthKey: string;
  paydayDay?: number;
  coveredUtilityPeriods: ReadonlyArray<{ startDate: string; endDate: string }>;
}): {
  utilityKeyword: "電" | "水" | "瓦斯" | null;
  monthlyBudgetMinor: bigint;
  isPending: boolean;
  effectivePendingMinor: bigint;
  uncoveredDays: number;
  totalDaysInMonth: number;
  dailyRate: number;
} {
  const {
    itemName,
    annualAmountMinor,
    monthAllocatedMinor,
    monthActualMinor,
    monthKey,
    paydayDay = DEFAULT_PAYDAY_DAY,
    coveredUtilityPeriods,
  } = params;
  const utilityKeyword = getUtilityKeyword(itemName);
  const monthlyBudgetMinor =
    annualAmountMinor > 0n ? (annualAmountMinor + 6n) / 12n : monthAllocatedMinor;

  if (monthAllocatedMinor <= 0n) {
    return {
      utilityKeyword,
      monthlyBudgetMinor,
      isPending: false,
      effectivePendingMinor: 0n,
      uncoveredDays: 0,
      totalDaysInMonth: 0,
      dailyRate: 0,
    };
  }

  if (utilityKeyword) {
    const accr = computeMonthUncoveredUtilityAccrual({
      monthlyBudgetMinor,
      monthStr: monthKey,
      paydayDay,
      coveredIntervals: coveredUtilityPeriods,
    });
    const isPending = accr.uncoveredDays > 0 && accr.accruedMinor > 0n;
    return {
      utilityKeyword,
      monthlyBudgetMinor,
      isPending,
      effectivePendingMinor: isPending ? accr.accruedMinor : 0n,
      uncoveredDays: accr.uncoveredDays,
      totalDaysInMonth: accr.totalDaysInMonth,
      dailyRate: accr.dailyRate,
    };
  }

  const isPending = monthActualMinor === 0n;
  return {
    utilityKeyword: null,
    monthlyBudgetMinor,
    isPending,
    effectivePendingMinor: isPending ? monthAllocatedMinor : 0n,
    uncoveredDays: 0,
    totalDaysInMonth: 0,
    dailyRate: 0,
  };
}
