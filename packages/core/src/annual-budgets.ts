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
import { and, or, like, ilike, eq, asc, desc, gte, lt, inArray, isNotNull } from "drizzle-orm";
import {
  calculateTaiwanTax,
  DEFAULT_TAIWAN_TAX_RULE_VERSIONS,
  normalizeDeductionConfig,
  type TaiwanTaxBracket,
  type TaiwanTaxRuleSet,
} from "./tax";
import { calculateLoanPeriodPayment } from "./loan-payments";
import { getAnnualTotalCompensation, getMultiYearCompensationForecast, sumPayrollLines } from "./payroll";
import { getAccountBalances } from "./balances";
import { getTaipeiDateIso, getTaipeiDateParts } from "./dates";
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
    monthAllocationsMap,
  } = params;

  const isFixedMonths = allocationType === "fixed_months";
  const targetMonthsList = (targetMonthsStr || "")
    .split(",")
    .map((s) => parseInt(s.trim(), 10))
    .filter((n) => !isNaN(n) && n >= 1 && n <= 12);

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
  targetYear: number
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
    const monthStart = new Date(Date.UTC(targetYear, m - 1, 1));
    const monthEnd = new Date(Date.UTC(targetYear, m, 0)); // last day of month m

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
  const now = new Date();
  const isCurrentYear = targetYear === now.getFullYear();
  const currentMonthIdx = isCurrentYear
    ? now.getMonth() + 1
    : targetYear < now.getFullYear()
      ? 13
      : 1;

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

  // 2. Fetch all expense transactions for this year (aligned to Taiwan UTC+8: 2026-01-01 00:00:00 = 2025-12-31 16:00:00 UTC)
  // Also include credit transactions whose statementMonth belongs to this year
  const startOfYear = new Date(Date.UTC(targetYear - 1, 11, 31, 16, 0, 0));
  const endOfYear = new Date(Date.UTC(targetYear, 11, 31, 16, 0, 0));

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
        or(
          eq(transactions.type, "expense"),
          eq(transactions.source, "loan"),
          isNotNull(transactions.loanPaymentScheduleId),
          ilike(transactions.note, "%房貸%"),
          ilike(transactions.note, "%新青安%"),
          ilike(transactions.note, "%華南%")
        ),
        or(
          and(gte(transactions.occurredAt, startOfYear), lt(transactions.occurredAt, endOfYear)),
          like(transactions.statementMonth, `${targetYear}-%`)
        )
      )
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

    for (let m = 1; m <= 12; m++) {
      monthActuals.set(m, 0n);
      monthHasRecords.set(m, false);
      monthPaidStatus.set(m, true);
    }

    for (const tx of yearTxs) {
      const acc = accMap.get(tx.accountId);
      const isCredit = acc?.type === "credit";
      let m: number;
      let txDateNote: string | null = null;
      const taiwanEpoch = new Date(tx.occurredAt).getTime() + 8 * 3600 * 1000;
      const occurredDate = new Date(taiwanEpoch);
      const occurredMonth = occurredDate.getUTCMonth() + 1;
      const occurredDay = occurredDate.getUTCDate();

      if (isCredit && tx.statementMonth && tx.statementMonth.startsWith(`${targetYear}-`)) {
        m = parseInt(tx.statementMonth.slice(5), 10);
      } else {
        m = occurredMonth;
      }
      if (isCredit) {
        txDateNote = `${occurredMonth}/${occurredDay}刷卡`;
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
            targetYear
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
              monthTxIds.set(monthNum, tx.id);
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
            monthTxIds.set(m, tx.id);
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
          monthTxIds.set(m, tx.id);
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
          const d = new Date(new Date(tx.occurredAt).getTime() + 8 * 3600 * 1000);
          const m = d.getUTCMonth() + 1;
          if (tx.type === "transfer" || !monthHasRecords.get(m)) {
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

  const taiwanNow = new Date(now.getTime() + 8 * 3600 * 1000);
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
 * Loads all time-versioned Taiwan tax rule sets from `taiwan_tax_rule_versions`,
 * falling back to built-in official MOF versions if the table is empty.
 */
export async function listTaiwanTaxRuleVersions(db: Database): Promise<TaiwanTaxRuleSet[]> {
  try {
    const rows = await db
      .select()
      .from(taiwanTaxRuleVersions)
      .orderBy(asc(taiwanTaxRuleVersions.effectiveFromYear));

    if (rows.length === 0) return DEFAULT_TAIWAN_TAX_RULE_VERSIONS;

    return rows.map((r) => {
      let brackets: TaiwanTaxBracket[] = DEFAULT_TAIWAN_TAX_RULE_VERSIONS[DEFAULT_TAIWAN_TAX_RULE_VERSIONS.length - 1]!.brackets;
      try {
        const parsed = JSON.parse(r.bracketsJson);
        if (Array.isArray(parsed) && parsed.length > 0) brackets = parsed as TaiwanTaxBracket[];
      } catch {
        // fallback to default brackets
      }
      return {
        effectiveFromYear: r.effectiveFromYear,
        incomeYear: r.effectiveFromYear,
        rocYear: r.rocYear,
        filingYear: r.effectiveFromYear + 1,
        generalExemptionTwd: r.generalExemptionTwd,
        seniorExemptionTwd: r.seniorExemptionTwd,
        standardDeductionSingleTwd: r.standardDeductionSingleTwd,
        standardDeductionMarriedTwd: r.standardDeductionMarriedTwd,
        salaryDeductionCapTwd: r.salaryDeductionCapTwd,
        childDeductionFirstTwd: r.childDeductionFirstTwd,
        childDeductionAdditionalTwd: r.childDeductionAdditionalTwd,
        basicLivingExpensePerPersonTwd: r.basicLivingExpensePerPersonTwd,
        brackets,
        sourceLabel: r.sourceLabel,
        sourceUrl: r.sourceUrl,
      };
    });
  } catch {
    return DEFAULT_TAIWAN_TAX_RULE_VERSIONS;
  }
}

export async function upsertTaiwanTaxRuleVersion(
  db: Database,
  rule: {
    effectiveFromYear: number;
    generalExemptionTwd: number;
    seniorExemptionTwd: number;
    standardDeductionSingleTwd: number;
    standardDeductionMarriedTwd: number;
    salaryDeductionCapTwd: number;
    childDeductionFirstTwd: number;
    childDeductionAdditionalTwd: number;
    basicLivingExpensePerPersonTwd: number;
    brackets: TaiwanTaxBracket[];
    sourceLabel: string;
    sourceUrl?: string;
  },
): Promise<TaiwanTaxRuleSet[]> {
  const rocYear = rule.effectiveFromYear - 1911;
  await db
    .insert(taiwanTaxRuleVersions)
    .values({
      effectiveFromYear: rule.effectiveFromYear,
      rocYear,
      generalExemptionTwd: rule.generalExemptionTwd,
      seniorExemptionTwd: rule.seniorExemptionTwd,
      standardDeductionSingleTwd: rule.standardDeductionSingleTwd,
      standardDeductionMarriedTwd: rule.standardDeductionMarriedTwd,
      salaryDeductionCapTwd: rule.salaryDeductionCapTwd,
      childDeductionFirstTwd: rule.childDeductionFirstTwd,
      childDeductionAdditionalTwd: rule.childDeductionAdditionalTwd,
      basicLivingExpensePerPersonTwd: rule.basicLivingExpensePerPersonTwd,
      bracketsJson: JSON.stringify(rule.brackets),
      sourceLabel: rule.sourceLabel,
      sourceUrl: rule.sourceUrl || "https://www.etax.nat.gov.tw",
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [taiwanTaxRuleVersions.effectiveFromYear],
      set: {
        rocYear,
        generalExemptionTwd: rule.generalExemptionTwd,
        seniorExemptionTwd: rule.seniorExemptionTwd,
        standardDeductionSingleTwd: rule.standardDeductionSingleTwd,
        standardDeductionMarriedTwd: rule.standardDeductionMarriedTwd,
        salaryDeductionCapTwd: rule.salaryDeductionCapTwd,
        childDeductionFirstTwd: rule.childDeductionFirstTwd,
        childDeductionAdditionalTwd: rule.childDeductionAdditionalTwd,
        basicLivingExpensePerPersonTwd: rule.basicLivingExpensePerPersonTwd,
        bracketsJson: JSON.stringify(rule.brackets),
        sourceLabel: rule.sourceLabel,
        sourceUrl: rule.sourceUrl || "https://www.etax.nat.gov.tw",
        updatedAt: new Date(),
      },
    });
  return listTaiwanTaxRuleVersions(db);
}

export interface MortgageInterestLoanDetail {
  scheduleId: string | null;
  name: string;
  actualMonths: number;
  projectedMonths: number;
  actualMinor: bigint;
  projectedMinor: bigint;
  totalMinor: bigint;
}

export interface MortgageInterestDetailsResult {
  totalMinor: bigint;
  loans: MortgageInterestLoanDetail[];
}

/**
 * Estimates total annual self-use mortgage interest (minor units) and per-loan breakdown for `targetYear`.
 * Combines actual logged loan interest expense transactions (per schedule/month) with
 * projected monthly interest from active `loan_payment_schedules` for remaining/future months.
 */
export async function estimateAnnualMortgageInterestDetails(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<MortgageInterestDetailsResult> {
  const startOfYear = new Date(Date.UTC(targetYear - 1, 11, 31, 16, 0, 0));
  const endOfYear = new Date(Date.UTC(targetYear, 11, 31, 16, 0, 0));

  const [activeSchedules, [forecastSetting], interestTxs] = await Promise.all([
    db
      .select()
      .from(loanPaymentSchedules)
      .where(and(eq(loanPaymentSchedules.userId, userId), eq(loanPaymentSchedules.active, true)))
      .orderBy(asc(loanPaymentSchedules.createdAt)),
    db
      .select({ loanBaseRate: forecastSettings.loanBaseRate })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, userId))
      .limit(1),
    db
      .select({
        id: transactions.id,
        amountMinor: transactions.amountMinor,
        occurredAt: transactions.occurredAt,
        accountId: transactions.accountId,
        loanPaymentScheduleId: transactions.loanPaymentScheduleId,
        source: transactions.source,
        note: transactions.note,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, "expense"),
          gte(transactions.occurredAt, startOfYear),
          lt(transactions.occurredAt, endOfYear),
          or(
            eq(transactions.source, "loan"),
            isNotNull(transactions.loanPaymentScheduleId),
            and(
              ilike(transactions.note, "%利息%"),
              or(
                ilike(transactions.note, "%房貸%"),
                ilike(transactions.note, "%新青安%"),
                ilike(transactions.note, "%購屋%"),
                ilike(transactions.note, "%貸款%"),
              ),
            ),
          ),
        ),
      ),
  ]);

  if (activeSchedules.length === 0) {
    const manualTotal = interestTxs.reduce((sum, tx) => sum + tx.amountMinor, 0n);
    return {
      totalMinor: manualTotal,
      loans:
        manualTotal > 0n
          ? [
              {
                scheduleId: null,
                name: "已記帳房貸利息",
                actualMonths: interestTxs.length,
                projectedMonths: 0,
                actualMinor: manualTotal,
                projectedMinor: 0n,
                totalMinor: manualTotal,
              },
            ]
          : [],
    };
  }

  const scheduleIds = activeSchedules.map((s) => s.id);
  const liabIds = Array.from(new Set(activeSchedules.map((s) => s.liabilityAccountId)));
  const [loanTiers, loanAdjustments, liabAccounts] = await Promise.all([
    db
      .select()
      .from(loanPaymentTiers)
      .where(inArray(loanPaymentTiers.scheduleId, scheduleIds))
      .orderBy(asc(loanPaymentTiers.fromPeriod)),
    db
      .select()
      .from(loanRateAdjustments)
      .where(inArray(loanRateAdjustments.scheduleId, scheduleIds))
      .orderBy(asc(loanRateAdjustments.fromPeriod)),
    liabIds.length > 0
      ? db
          .select({ id: accounts.id, openingBalanceMinor: accounts.openingBalanceMinor })
          .from(accounts)
          .where(inArray(accounts.id, liabIds))
      : Promise.resolve([]),
  ]);

  const tiersBySchedule = new Map<string, typeof loanTiers>();
  for (const t of loanTiers) {
    const list = tiersBySchedule.get(t.scheduleId);
    if (list) list.push(t);
    else tiersBySchedule.set(t.scheduleId, [t]);
  }
  const adjBySchedule = new Map<string, typeof loanAdjustments>();
  for (const a of loanAdjustments) {
    const list = adjBySchedule.get(a.scheduleId);
    if (list) list.push(a);
    else adjBySchedule.set(a.scheduleId, [a]);
  }
  const liabMap = new Map(liabAccounts.map((a) => [a.id, a]));
  const baseRate = forecastSetting?.loanBaseRate ?? "1.85";

  const matchedTxIds = new Set<string>();
  const loans: MortgageInterestLoanDetail[] = [];
  let totalInterestMinor = 0n;

  for (const s of activeSchedules) {
    const tiers = tiersBySchedule.get(s.id) ?? [];
    const adjustments = adjBySchedule.get(s.id) ?? [];
    const liabAcc = liabMap.get(s.liabilityAccountId);
    const initialPrincipalMinor = liabAcc?.openingBalanceMinor ?? s.amountMinor;

    const actualByMonth = new Map<number, bigint>();
    for (const tx of interestTxs) {
      if (matchedTxIds.has(tx.id)) continue;
      const matchesSchedule =
        tx.loanPaymentScheduleId === s.id ||
        tx.accountId === s.liabilityAccountId ||
        Boolean(tx.note && s.name && tx.note.includes(s.name));
      if (!matchesSchedule) continue;
      matchedTxIds.add(tx.id);
      const m = getTaipeiDateParts(tx.occurredAt).month;
      actualByMonth.set(m, (actualByMonth.get(m) ?? 0n) + tx.amountMinor);
    }

    let actualMonths = 0;
    let projectedMonths = 0;
    let actualMinor = 0n;
    let projectedMinor = 0n;

    for (let m = 1; m <= 12; m++) {
      const actual = actualByMonth.get(m);
      if (actual !== undefined && actual > 0n) {
        actualMonths += 1;
        actualMinor += actual;
      } else {
        const res = calculateLoanPeriodPayment({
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
        });
        if (res.interestMinor > 0n) {
          projectedMonths += 1;
          projectedMinor += res.interestMinor;
        }
      }
    }

    const loanTotal = actualMinor + projectedMinor;
    totalInterestMinor += loanTotal;
    loans.push({
      scheduleId: s.id,
      name: s.name,
      actualMonths,
      projectedMonths,
      actualMinor,
      projectedMinor,
      totalMinor: loanTotal,
    });
  }

  let unmatchedMinor = 0n;
  let unmatchedCount = 0;
  for (const tx of interestTxs) {
    if (!matchedTxIds.has(tx.id)) {
      unmatchedMinor += tx.amountMinor;
      unmatchedCount += 1;
    }
  }
  if (unmatchedMinor > 0n) {
    totalInterestMinor += unmatchedMinor;
    loans.push({
      scheduleId: null,
      name: "其他已記帳貸款利息",
      actualMonths: unmatchedCount,
      projectedMonths: 0,
      actualMinor: unmatchedMinor,
      projectedMinor: 0n,
      totalMinor: unmatchedMinor,
    });
  }

  return { totalMinor: totalInterestMinor, loans };
}

export async function estimateAnnualMortgageInterestMinor(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<bigint> {
  const details = await estimateAnnualMortgageInterestDetails(db, userId, targetYear);
  return details.totalMinor;
}

export interface TaxDetectedExpenseEntry {
  id: string;
  date: string;
  label: string;
  categoryName: string | null;
  amountMinor: bigint;
}

/**
 * Loads the complete standalone Tax Estimation Workspace payload:
 * live compensation (salary lines, bonus, GSU), saved tax estimate & deductions,
 * per-loan mortgage interest breakdown, multi-year forecast, tax rule versions,
 * and auto-detected logged medical / donation / insurance transactions for one-click import.
 */
export async function getTaxWorkspaceData(
  db: Database,
  userId: string,
  year: number,
) {
  const startOfYear = new Date(Date.UTC(year - 1, 11, 31, 16, 0, 0));
  const endOfYear = new Date(Date.UTC(year, 11, 31, 16, 0, 0));

  const [comp, ruleVersions, mortgageDetails, multiYearForecast, expenseRows, scheduledExpensesData] = await Promise.all([
    getAnnualTotalCompensation(db, userId, year),
    listTaiwanTaxRuleVersions(db),
    estimateAnnualMortgageInterestDetails(db, userId, year),
    getMultiYearCompensationForecast(db, userId, Math.min(year, getTaipeiDateParts().year)),
    db
      .select({
        id: transactions.id,
        occurredAt: transactions.occurredAt,
        amountMinor: transactions.amountMinor,
        note: transactions.note,
        statementSummary: transactions.statementSummary,
        categoryName: categories.name,
      })
      .from(transactions)
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, "expense"),
          gte(transactions.occurredAt, startOfYear),
          lt(transactions.occurredAt, endOfYear),
        ),
      )
      .orderBy(desc(transactions.occurredAt)),
    getTaxScheduledExpenseOptions(db, userId, year),
  ]);

  const taxEstimate = await getTaxEstimateData(db, userId, year, comp, ruleVersions);

  const findBudget = (kw: string) => {
    const found = scheduledExpensesData.items.find((b) => b.name.includes(kw));
    if (!found) return null;
    return {
      id: found.id,
      name: found.name,
      annualAmountMinor: found.twdAnnualMinor,
      targetMonths: found.targetMonths,
    };
  };
  const linkedTaxBudgets = {
    house: findBudget("房屋稅"),
    land: findBudget("地價稅"),
    license: findBudget("牌照稅"),
    fuel: findBudget("燃料費") ?? findBudget("汽燃費"),
  };

  let medicalMinor = 0n;
  let medicalCount = 0;
  const medicalItems: TaxDetectedExpenseEntry[] = [];
  let donationMinor = 0n;
  let donationCount = 0;
  const donationItems: TaxDetectedExpenseEntry[] = [];
  let insuranceMinor = 0n;
  let insuranceCount = 0;
  const insuranceItems: TaxDetectedExpenseEntry[] = [];

  for (const tx of expenseRows) {
    const text = `${tx.categoryName ?? ""} ${tx.note ?? ""} ${tx.statementSummary ?? ""}`.toLowerCase();
    const entry: TaxDetectedExpenseEntry = {
      id: tx.id,
      date: getTaipeiDateIso(tx.occurredAt),
      label: (tx.note || tx.statementSummary || tx.categoryName || "未命名支出").trim(),
      categoryName: tx.categoryName ?? null,
      amountMinor: tx.amountMinor,
    };

    if (
      text.includes("保險") ||
      text.includes("保費") ||
      text.includes("壽險") ||
      text.includes("醫療險") ||
      text.includes("意外險")
    ) {
      // Exclude vehicle / property insurance from personal life insurance reference
      if (!text.includes("車險") && !text.includes("火險") && !text.includes("地震險")) {
        insuranceMinor += tx.amountMinor;
        insuranceCount += 1;
        insuranceItems.push(entry);
      }
    } else if (
      text.includes("醫療") ||
      text.includes("醫藥") ||
      text.includes("醫院") ||
      text.includes("診所") ||
      text.includes("掛號") ||
      text.includes("牙醫") ||
      text.includes("產檢") ||
      text.includes("生育") ||
      text.includes("看病")
    ) {
      medicalMinor += tx.amountMinor;
      medicalCount += 1;
      medicalItems.push(entry);
    } else if (
      text.includes("捐款") ||
      text.includes("捐贈") ||
      text.includes("公益") ||
      text.includes("慈善")
    ) {
      donationMinor += tx.amountMinor;
      donationCount += 1;
      donationItems.push(entry);
    }
  }

  return {
    year,
    currency: comp.currency || "TWD",
    taxEstimate,
    compensation: comp,
    taxRuleVersions: ruleVersions,
    mortgageBreakdown: mortgageDetails,
    multiYearForecast,
    linkedTaxBudgets,
    scheduledExpenses: scheduledExpensesData.items,
    scheduledExpenseAmountById: scheduledExpensesData.amountById,
    detectedExpenses: {
      medicalMinor,
      medicalCount,
      medicalItems,
      donationMinor,
      donationCount,
      donationItems,
      insuranceMinor,
      insuranceCount,
      insuranceItems,
    },
  };
}

export interface TaxScheduledExpenseOption {
  id: string;
  name: string;
  categoryName: string | null;
  currency: string;
  nativeAnnualMinor: bigint;
  twdAnnualMinor: bigint;
  targetMonths: string | null;
  isPersonalInsurance: boolean;
}

/**
 * Loads user's scheduled annual expenses (`annual_budgets`) for `targetYear` converted to TWD,
 * flagging personal commercial insurance items first for one-click linking on `/tax`.
 */
export async function getTaxScheduledExpenseOptions(
  db: Database,
  userId: string,
  targetYear: number,
): Promise<{
  items: TaxScheduledExpenseOption[];
  amountById: Record<string, bigint>;
  /** Maps any historical/cross-year annual_budgets.id to the active display year's canonical id (matched by name) */
  canonicalIdMap: Record<string, string>;
  sourceYear: number;
}> {
  const [allRows, rates] = await Promise.all([
    db
      .select({
        id: annualBudgets.id,
        year: annualBudgets.year,
        name: annualBudgets.name,
        currency: annualBudgets.currency,
        annualAmountMinor: annualBudgets.annualAmountMinor,
        targetMonths: annualBudgets.targetMonths,
        matchPattern: annualBudgets.matchPattern,
        note: annualBudgets.note,
        categoryName: categories.name,
      })
      .from(annualBudgets)
      .leftJoin(categories, eq(annualBudgets.categoryId, categories.id))
      .where(eq(annualBudgets.userId, userId))
      .orderBy(asc(annualBudgets.sortOrder), asc(annualBudgets.name)),
    latestFxRates(db),
  ]);

  if (allRows.length === 0) {
    return { items: [], amountById: {}, canonicalIdMap: {}, sourceYear: targetYear };
  }

  // Standing scheduled expenses apply across ALL years (excluding year-specific income tax entries).
  // Group by item name: prefer `targetYear` if explicitly overridden, else latest year <= targetYear, else latest year.
  const standingRows = allRows.filter(
    (r) => !r.name.includes("綜合所得稅") && !r.name.includes("綜所稅"),
  );
  const byNameGroups = new Map<string, typeof standingRows>();
  for (const r of standingRows) {
    const key = r.name.trim();
    const list = byNameGroups.get(key);
    if (list) list.push(r);
    else byNameGroups.set(key, [r]);
  }

  const displayRows: typeof standingRows = [];
  for (const group of byNameGroups.values()) {
    const exact = group.find((r) => r.year === targetYear);
    if (exact) {
      displayRows.push(exact);
    } else {
      const sorted = [...group].sort((a, b) => a.year - b.year);
      const prior = sorted.filter((r) => r.year <= targetYear);
      displayRows.push(prior.length > 0 ? prior[prior.length - 1]! : sorted[sorted.length - 1]!);
    }
  }

  const sourceYear = targetYear;
  const toTwd = (amt: bigint, curRaw: string | null) => {
    const cur = (curRaw || "TWD").toUpperCase();
    return cur === "TWD" ? amt : toBaseMinor(amt, cur, "TWD", rates);
  };

  const displayByName = new Map<string, { id: string; twdAnnualMinor: bigint }>();
  const amountById: Record<string, bigint> = {};
  const canonicalIdMap: Record<string, string> = {};

  const items: TaxScheduledExpenseOption[] = displayRows.map((r) => {
    const cur = (r.currency || "TWD").toUpperCase();
    const twdAnnualMinor = toTwd(r.annualAmountMinor, cur);
    amountById[r.id] = twdAnnualMinor;
    canonicalIdMap[r.id] = r.id;
    displayByName.set(r.name.trim(), { id: r.id, twdAnnualMinor });
    const text = `${r.name} ${r.categoryName ?? ""} ${r.matchPattern ?? ""} ${r.note ?? ""}`;
    const looksInsurance =
      text.includes("保") ||
      text.includes("壽險") ||
      text.includes("醫療險") ||
      text.includes("意外險") ||
      text.includes("防癌") ||
      text.includes("人壽") ||
      text.includes("保單");
    const excludedNonPersonal =
      text.includes("健保") ||
      text.includes("勞保") ||
      text.includes("車險") ||
      text.includes("汽車險") ||
      text.includes("強制險") ||
      text.includes("火險") ||
      text.includes("地震險") ||
      text.includes("產險") ||
      text.includes("旅平") ||
      text.includes("保養");
    return {
      id: r.id,
      name: r.name,
      categoryName: r.categoryName ?? null,
      currency: cur,
      nativeAnnualMinor: r.annualAmountMinor,
      twdAnnualMinor,
      targetMonths: r.targetMonths ?? null,
      isPersonalInsurance: looksInsurance && !excludedNonPersonal,
    };
  });

  // Also resolve cross-year IDs (e.g. saved on 2026, viewing 2027/2029) cleanly by name or fallback amount
  for (const r of allRows) {
    if (amountById[r.id] !== undefined) continue;
    const matchInDisplay = displayByName.get(r.name.trim());
    if (matchInDisplay) {
      amountById[r.id] = matchInDisplay.twdAnnualMinor;
      canonicalIdMap[r.id] = matchInDisplay.id;
    } else {
      amountById[r.id] = toTwd(r.annualAmountMinor, r.currency);
      canonicalIdMap[r.id] = r.id;
    }
  }

  // Sort personal insurance schedules to the top so they are effortless to pick
  items.sort((a, b) => Number(b.isPersonalInsurance) - Number(a.isPersonalInsurance));

  return { items, amountById, canonicalIdMap, sourceYear };
}

/**
 * Pure helper to retrieve or synthesize tax estimation data for a given year.
 * Automatically resolves the tax rule version effective for `year` from `taiwan_tax_rule_versions`.
 */
export async function getTaxEstimateData(
  db: Database,
  userId: string,
  year: number,
  precomputedComp?: Awaited<ReturnType<typeof getAnnualTotalCompensation>>,
  preloadedRuleVersions?: TaiwanTaxRuleSet[],
) {
  const [[existing], [latestProfile], comp, ruleVersions, liveMortgageInterestMinor, scheduled] = await Promise.all([
    db
      .select()
      .from(taxEstimates)
      .where(and(eq(taxEstimates.userId, userId), eq(taxEstimates.year, year)))
      .limit(1),
    db
      .select()
      .from(taxEstimates)
      .where(eq(taxEstimates.userId, userId))
      .orderBy(desc(taxEstimates.updatedAt), desc(taxEstimates.year))
      .limit(1),
    precomputedComp
      ? Promise.resolve(precomputedComp)
      : getAnnualTotalCompensation(db, userId, year),
    preloadedRuleVersions
      ? Promise.resolve(preloadedRuleVersions)
      : listTaiwanTaxRuleVersions(db),
    estimateAnnualMortgageInterestMinor(db, userId, year),
    getTaxScheduledExpenseOptions(db, userId, year),
  ]);

  const pref = existing ?? latestProfile;

  const autoSyncIncome = true;
  const annualTaxExemptMinor = comp.annualTaxExemptPayrollMinor ?? comp.annualPensionSelfMinor;
  const taxablePayrollGrossMinor =
    comp.annualPayrollGrossMinor > annualTaxExemptMinor
      ? comp.annualPayrollGrossMinor - annualTaxExemptMinor
      : comp.annualPayrollGrossMinor;
  const grossIncomeMinor = taxablePayrollGrossMinor;
  const bonusIncomeMinor = comp.annualBonusMinor;
  // Use actual vest FMV for released GSU lots + live market price for pending lots
  const stockGsuIncomeMinor = comp.annualRsuTaxableMinor;
  const otherIncomeMinor = pref?.otherIncomeMinor ?? 0n;
  const withheldTaxMinor = comp.annualWithheldTaxMinor;

  const dependentsCount = pref?.dependentsCount ?? 4;
  const elderlyDependentsCount = pref?.elderlyDependentsCount ?? 0;
  const marriedFilingJointly = pref?.marriedFilingJointly ?? true;
  const spouseSalaryMinor = pref?.spouseSalaryMinor ?? 0n;
  const spouseHasSalary = spouseSalaryMinor > 0n || (pref?.spouseHasSalary ?? false);
  const youngChildrenCount = pref?.youngChildrenCount ?? 1;
  const installmentCount = pref?.installmentCount ?? 1;
  // Single payment defaults to May (5); credit card installments start from June billing statement (6)
  const installmentStartMonth =
    installmentCount <= 1
      ? 5
      : pref?.installmentStartMonth && pref.installmentStartMonth >= 6
        ? pref.installmentStartMonth
        : 6;

  const rawDeductionConfig = normalizeDeductionConfig(
    pref?.deductionConfig,
    dependentsCount,
    marriedFilingJointly,
    youngChildrenCount,
  );
  // Remap cross-year linkedBudgetIds to the target/fallback display year's canonical budget IDs
  const deductionConfig = {
    ...rawDeductionConfig,
    insuranceMembers: rawDeductionConfig.insuranceMembers.map((m) => ({
      ...m,
      linkedBudgetIds: Array.from(
        new Set((m.linkedBudgetIds ?? []).map((id) => scheduled.canonicalIdMap[id] ?? id)),
      ),
    })),
  };
  const liveHealthInsMinor = comp.annualHealthInsMinor ?? 0n;
  const liveLaborInsMinor = comp.annualLaborInsMinor ?? 0n;

  const calc = calculateTaiwanTax({
    incomeYear: year,
    ruleVersions,
    grossIncomeMinor,
    bonusIncomeMinor,
    stockGsuIncomeMinor,
    otherIncomeMinor,
    dependentsCount,
    elderlyDependentsCount,
    marriedFilingJointly,
    spouseHasSalary,
    spouseSalaryMinor,
    youngChildrenCount,
    withheldTaxMinor,
    installmentCount,
    installmentStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    linkedBudgetAmountById: scheduled.amountById,
  });

  return {
    id: existing?.id ?? null,
    userId,
    year,
    grossIncomeMinor,
    bonusIncomeMinor,
    stockGsuIncomeMinor,
    otherIncomeMinor,
    dependentsCount,
    elderlyDependentsCount,
    marriedFilingJointly,
    spouseHasSalary,
    spouseSalaryMinor,
    youngChildrenCount,
    autoSyncIncome,
    withheldTaxMinor,
    installmentCount,
    installmentStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    linkedBudgetAmountById: scheduled.amountById,
    accountId: pref?.accountId ?? null,
    updatedAt: existing?.updatedAt ?? new Date(),
    ...calc,
  };
}

export interface CashflowForecastMonth {
  month: number;
  monthKey: string;
  isCurrent: boolean;
  inflowMinor: bigint;
  fixedOutflowMinor: bigint;
  budgetOutflowMinor: bigint;
  netCashflowMinor: bigint;
  projectedBalanceMinor: bigint;
  accountsBreakdown: {
    accountId: string;
    accountName: string;
    startingBalanceMinor: bigint;
    inflowMinor: bigint;
    fixedOutflowMinor: bigint;
    budgetOutflowMinor: bigint;
    netCashflowMinor: bigint;
    projectedBalanceMinor: bigint;
  }[];
}

export interface CashflowProjectionResult {
  year: number;
  accounts: {
    id: string;
    name: string;
    type: string;
    currency: string;
    currentBalanceMinor: bigint;
  }[];
  forecastMonths: CashflowForecastMonth[];
}

/**
 * Computes 12-month forward cashflow projection combining real-time account balances,
 * active payroll profiles, recurring rules, installment lines, and annual budget schedules.
 */
export async function computeCashflowProjection(
  db: Database,
  userId: string,
  targetYear: number,
  accountId?: string
): Promise<CashflowProjectionResult> {
  const now = new Date();
  const isCurrentYear = targetYear === now.getFullYear();
  const currentMonthIdx = isCurrentYear
    ? now.getMonth() + 1
    : targetYear < now.getFullYear()
      ? 13
      : 1;

  // 1. Fetch user accounts with real-time balances
  const balances = await getAccountBalances(db, userId);
  const userAccounts = balances.map((b) => ({
    id: b.accountId,
    name: b.name,
    type: b.type,
    currency: b.currency,
    balanceMinor: b.balanceMinor,
  }));

  const targetAccounts = accountId
    ? userAccounts.filter((a) => a.id === accountId)
    : userAccounts.filter((a) => a.type === "bank" || a.type === "cash" || a.type === "wallet");

  // 2. Fetch active payroll profiles & lines in a single batch (no N+1 queries)
  const payrolls = await db
    .select()
    .from(payrollProfiles)
    .where(and(eq(payrollProfiles.userId, userId), eq(payrollProfiles.active, true)));

  const profileIds = payrolls.map((p) => p.id);
  const allPayrollLines =
    profileIds.length > 0
      ? await db
        .select()
        .from(payrollLines)
        .where(inArray(payrollLines.profileId, profileIds))
      : [];

  const linesByProfile = new Map<string, typeof allPayrollLines>();
  for (const line of allPayrollLines) {
    if (!linesByProfile.has(line.profileId)) {
      linesByProfile.set(line.profileId, []);
    }
    linesByProfile.get(line.profileId)!.push(line);
  }

  const payrollMap = new Map<string, bigint>();
  for (const p of payrolls) {
    const lines = linesByProfile.get(p.id) ?? [];
    const totals = sumPayrollLines(lines);
    payrollMap.set(p.depositAccountId, (payrollMap.get(p.depositAccountId) ?? 0n) + totals.netMinor);
  }

  // 3. Fetch all annual budgets
  const budgetListResult = await computeAnnualBudgetList(db, userId, targetYear);
  const budgetItems = budgetListResult.items;

  // Account -> Map<month, bigint>
  const accountBudgetMonthlyMap = new Map<string, Map<number, bigint>>();
  for (const acc of targetAccounts) {
    const mmap = new Map<number, bigint>();
    for (let m = 1; m <= 12; m++) mmap.set(m, 0n);
    accountBudgetMonthlyMap.set(acc.id, mmap);
  }

  const defaultAccount =
    targetAccounts.find((a) => a.type === "bank") || targetAccounts[0];

  for (const b of budgetItems) {
    const accId = b.accountId || (accountId ? null : defaultAccount?.id);
    if (!accId || !accountBudgetMonthlyMap.has(accId)) continue;
    const mmap = accountBudgetMonthlyMap.get(accId)!;

    for (const mObj of b.months) {
      if (mObj.month >= currentMonthIdx) {
        mmap.set(mObj.month, (mmap.get(mObj.month) ?? 0n) + mObj.effectiveMinor);
      }
    }
  }

  // 6. Build projections for months from currentMonthIdx to 12
  const runningBalance = new Map<string, bigint>();
  for (const a of targetAccounts) {
    runningBalance.set(a.id, a.balanceMinor);
  }

  const startMonth = Math.max(1, Math.min(currentMonthIdx, 12));
  const forecastMonths: CashflowForecastMonth[] = [];

  for (let m = startMonth; m <= 12; m++) {
    const monthKey = `${targetYear}-${String(m).padStart(2, "0")}`;
    let totalMonthInflow = 0n;
    let totalMonthFixedOutflow = 0n;
    let totalMonthBudgetOutflow = 0n;

    const accBreakdowns = targetAccounts.map((acc) => {
      const startingBal = runningBalance.get(acc.id) ?? 0n;

      const accInflow = payrollMap.get(acc.id) ?? 0n;
      const accFixedOutflow = 0n;

      const accBudgetOutflow = accountBudgetMonthlyMap.get(acc.id)?.get(m) ?? 0n;
      const accNet = accInflow - (accFixedOutflow + accBudgetOutflow);
      const endBal = startingBal + accNet;
      runningBalance.set(acc.id, endBal);

      totalMonthInflow += accInflow;
      totalMonthFixedOutflow += accFixedOutflow;
      totalMonthBudgetOutflow += accBudgetOutflow;

      return {
        accountId: acc.id,
        accountName: acc.name,
        startingBalanceMinor: startingBal,
        inflowMinor: accInflow,
        fixedOutflowMinor: accFixedOutflow,
        budgetOutflowMinor: accBudgetOutflow,
        netCashflowMinor: accNet,
        projectedBalanceMinor: endBal,
      };
    });

    const totalNet = totalMonthInflow - (totalMonthFixedOutflow + totalMonthBudgetOutflow);
    const totalEndBal = accBreakdowns.reduce(
      (sum, a) => sum + a.projectedBalanceMinor,
      0n
    );

    forecastMonths.push({
      month: m,
      monthKey,
      isCurrent: m === currentMonthIdx,
      inflowMinor: totalMonthInflow,
      fixedOutflowMinor: totalMonthFixedOutflow,
      budgetOutflowMinor: totalMonthBudgetOutflow,
      netCashflowMinor: totalNet,
      projectedBalanceMinor: totalEndBal,
      accountsBreakdown: accBreakdowns,
    });
  }

  return {
    year: targetYear,
    accounts: targetAccounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      currentBalanceMinor: a.balanceMinor,
    })),
    forecastMonths,
  };
}

export interface BudgetBillItem {
  id: string;
  amountMinor: string;
  occurredAt: Date;
  paidDate: string;
  accountId: string;
  accountName: string | null;
  accountType: string | null;
  categoryId: string | null;
  categoryName: string | null;
  note: string;
  rawNote: string | null;
  startDate: string | null;
  endDate: string | null;
  totalDays: number | null;
  prorations: { month: number; days: number; amountMinor: string }[];
  attachments: { id: string; filename: string; contentType: string; sizeBytes: number }[];
}

export interface BudgetBillsDetailResult {
  budget: {
    id: string;
    name: string;
    icon: string | null;
    annualAmountMinor: string;
    monthlyBudgetMinor: string;
    accountId: string | null;
    accountName: string | null;
    categoryId: string | null;
    categoryName: string | null;
  };
  bills: BudgetBillItem[];
  summary: {
    totalBillsCount: number;
    maxCoveredMonth: number;
    progressRatioText: string;
    progressBudgetMinor: string;
    totalSpentMinor: string;
    varianceMinor: string;
    isOverBudget: boolean;
  };
}

/**
 * Computes detailed bill breakdown and period coverage for an annual budget item.
 */
export async function computeBudgetBills(
  db: Database,
  userId: string,
  budgetId: string,
  year: number
): Promise<BudgetBillsDetailResult> {
  const [budget] = await db
    .select({
      id: annualBudgets.id,
      name: annualBudgets.name,
      icon: annualBudgets.icon,
      annualAmountMinor: annualBudgets.annualAmountMinor,
      allocationType: annualBudgets.allocationType,
      fundingSource: annualBudgets.fundingSource,
      targetMonths: annualBudgets.targetMonths,
      accountId: annualBudgets.accountId,
      accountName: accounts.name,
      categoryId: annualBudgets.categoryId,
      categoryName: categories.name,
      matchPattern: annualBudgets.matchPattern,
    })
    .from(annualBudgets)
    .leftJoin(categories, eq(annualBudgets.categoryId, categories.id))
    .leftJoin(accounts, eq(annualBudgets.accountId, accounts.id))
    .where(and(eq(annualBudgets.id, budgetId), eq(annualBudgets.userId, userId)))
    .limit(1);

  if (!budget) {
    throw new Error("找不到預算項目");
  }

  const startWindow = new Date(Date.UTC(year - 1, 10, 1, 0, 0, 0));
  const endWindow = new Date(Date.UTC(year + 1, 1, 1, 0, 0, 0));

  const [allCats, txRows] = await Promise.all([
    db
      .select({ id: categories.id, parentId: categories.parentId })
      .from(categories)
      .where(eq(categories.userId, userId)),
    db
      .select({
        id: transactions.id,
        amountMinor: transactions.amountMinor,
        occurredAt: transactions.occurredAt,
        statementMonth: transactions.statementMonth,
        accountId: transactions.accountId,
        accountName: accounts.name,
        accountType: accounts.type,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
      })
      .from(transactions)
      .leftJoin(accounts, eq(transactions.accountId, accounts.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(
        and(
          eq(transactions.userId, userId),
          eq(transactions.type, "expense"),
          or(
            and(gte(transactions.occurredAt, startWindow), lt(transactions.occurredAt, endWindow)),
            like(transactions.statementMonth, `${year}-%`),
          ),
        )
      )
      .orderBy(desc(transactions.occurredAt)),
  ]);

  const catMap = new Map(allCats.map((c) => [c.id, c]));
  const keywords = parseMatchKeywords(budget.matchPattern);
  const matchedTxs = txRows.filter((tx) => matchAnnualBudgetTx(tx, budget, keywords, catMap));

  const txIds = matchedTxs.map((t) => t.id);
  const attachmentsMap = new Map<string, { id: string; filename: string; contentType: string; sizeBytes: number }[]>();
  if (txIds.length > 0) {
    const attRows = await db
      .select({
        id: attachments.id,
        transactionId: attachments.transactionId,
        filename: attachments.filename,
        contentType: attachments.contentType,
        sizeBytes: attachments.sizeBytes,
      })
      .from(attachments)
      .where(and(eq(attachments.userId, userId), inArray(attachments.transactionId, txIds)));

    for (const a of attRows) {
      if (!a.transactionId) continue;
      if (!attachmentsMap.has(a.transactionId)) attachmentsMap.set(a.transactionId, []);
      attachmentsMap.get(a.transactionId)!.push({
        id: a.id,
        filename: a.filename,
        contentType: a.contentType,
        sizeBytes: a.sizeBytes,
      });
    }
  }

  const coveredMonths = new Set<number>();
  let totalSpentMinor = 0n;

  const bills = matchedTxs.map((tx) => {
    totalSpentMinor += tx.amountMinor;
    const periodMatch = (tx.note || "").match(
      /\[(?:計費區間|期間|計費週期|週期):\s*(\d{4}-\d{2}-\d{2})\s*[~至-]\s*(\d{4}-\d{2}-\d{2})\s*\]/
    );

    let startDate: string | null = null;
    let endDate: string | null = null;
    let totalDays: number | null = null;
    const prorations: { month: number; days: number; amountMinor: string }[] = [];

    if (periodMatch && periodMatch[1] && periodMatch[2]) {
      startDate = periodMatch[1];
      endDate = periodMatch[2];
      const [sy, sm, sd] = startDate.split("-").map(Number);
      const [ey, em, ed] = endDate.split("-").map(Number);
      if (sy && sm && sd && ey && em && ed) {
        const sDate = new Date(Date.UTC(sy, sm - 1, sd));
        const eDate = new Date(Date.UTC(ey, em - 1, ed));
        totalDays = Math.max(1, Math.round((eDate.getTime() - sDate.getTime()) / (86400 * 1000)) + 1);

        const prorateMap = prorateTransactionByPeriod(tx.amountMinor, startDate, endDate, year);
        for (const [m, amt] of prorateMap.entries()) {
          if (amt > 0n) {
            coveredMonths.add(m);
            const mStart = new Date(Date.UTC(year, m - 1, 1));
            const mEnd = new Date(Date.UTC(year, m, 0));
            const oStart = Math.max(sDate.getTime(), mStart.getTime());
            const oEnd = Math.min(eDate.getTime(), mEnd.getTime());
            const days = Math.max(0, Math.round((oEnd - oStart) / (86400 * 1000)) + 1);
            prorations.push({ month: m, days, amountMinor: String(amt) });
          }
        }
      }
    } else {
      const m =
        tx.accountType === "credit" && tx.statementMonth && tx.statementMonth.startsWith(`${year}-`)
          ? parseInt(tx.statementMonth.slice(5), 10)
          : getTaipeiDateParts(tx.occurredAt).month;
      coveredMonths.add(m);
      prorations.push({ month: m, days: 30, amountMinor: String(tx.amountMinor) });
    }

    const cleanNote = (tx.note || "").replace(/\[(?:計費區間|期間|計費週期|週期):[^\]]+\]\s*/g, "").trim();
    const displayNote = cleanNote || tx.statementSummary || "";

    return {
      id: tx.id,
      amountMinor: String(tx.amountMinor),
      occurredAt: tx.occurredAt,
      paidDate: getTaipeiDateIso(tx.occurredAt),
      accountId: tx.accountId,
      accountName: tx.accountName,
      accountType: tx.accountType,
      categoryId: tx.categoryId,
      categoryName: tx.categoryName,
      statementSummary: tx.statementSummary,
      note: displayNote,
      rawNote: tx.note,
      startDate,
      endDate,
      totalDays,
      prorations,
      attachments: attachmentsMap.get(tx.id) ?? [],
    };
  });

  const annualMinor = budget.annualAmountMinor;
  const monthlyBaseMinor = annualMinor / 12n;
  const maxCoveredMonth = coveredMonths.size > 0 ? Math.max(...Array.from(coveredMonths)) : 0;
  const progressRatio = maxCoveredMonth > 0 ? maxCoveredMonth / 12 : 0;
  const progressBudgetMinor = (annualMinor * BigInt(maxCoveredMonth)) / 12n;
  const varianceMinor = totalSpentMinor - progressBudgetMinor;

  return {
    budget: {
      id: budget.id,
      name: budget.name,
      icon: budget.icon,
      annualAmountMinor: String(annualMinor),
      monthlyBudgetMinor: String(monthlyBaseMinor),
      accountId: budget.accountId,
      accountName: budget.accountName,
      categoryId: budget.categoryId,
      categoryName: budget.categoryName,
    },
    bills,
    summary: {
      totalBillsCount: bills.length,
      maxCoveredMonth,
      progressRatioText: maxCoveredMonth > 0 ? `${maxCoveredMonth}/12 年 (${Math.round(progressRatio * 100)}%)` : "尚未登記",
      progressBudgetMinor: String(progressBudgetMinor),
      totalSpentMinor: String(totalSpentMinor),
      varianceMinor: String(varianceMinor),
      isOverBudget: varianceMinor > 0n,
    },
  };
}
