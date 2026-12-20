import {
  accounts,
  annualBudgets,
  attachments,
  categories,
  forecastSettings,
  payrollLines,
  payrollProfiles,
  transactions,
  type Database,
} from "@acc/db";
import { and, asc, desc, eq, gte, inArray, isNull, like, lt, or } from "drizzle-orm";
import { getAccountBalances } from "./balances";
import {
  DEFAULT_PAYDAY_DAY,
  getAccountingDateParts,
  getAccountingMonthBounds,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getUserPaydayDay,
  resolveAccountingYearProgress,
} from "./dates";
import { latestFxRates, toBaseMinor } from "./net-worth";
import { getAnnualTotalCompensation, sumPayrollLines } from "./payroll";
import { parseTargetMonths } from "./pillars";
import {
  computeAnnualBudgetList,
  matchAnnualBudgetTx,
  parseMatchKeywords,
  prorateTransactionByPeriod,
} from "./annual-budgets";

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
  const paydayDay = await getUserPaydayDay(db, userId);
  const { accountingNow, currentMonthIdx } = resolveAccountingYearProgress(targetYear, paydayDay);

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

  const [compSummary, budgetListResult, accountRows, fxRates] = await Promise.all([
    getAnnualTotalCompensation(db, userId, targetYear),
    computeAnnualBudgetList(db, userId, targetYear),
    db
      .select({ id: accounts.id, type: accounts.type, parentId: accounts.parentId, currency: accounts.currency })
      .from(accounts)
      .where(eq(accounts.userId, userId)),
    latestFxRates(db),
  ]);
  const primaryDepositId = payrolls[0]?.depositAccountId;
  const budgetItems = budgetListResult.items;

  // Account -> Map<month, bigint>
  const accountBudgetMonthlyMap = new Map<string, Map<number, bigint>>();
  const targetAccountCurrency = new Map<string, string>();
  for (const acc of targetAccounts) {
    const mmap = new Map<number, bigint>();
    for (let m = 1; m <= 12; m++) mmap.set(m, 0n);
    accountBudgetMonthlyMap.set(acc.id, mmap);
    targetAccountCurrency.set(acc.id, (acc.currency || "TWD").toUpperCase());
  }

  const accountRowById = new Map(accountRows.map((a) => [a.id, a]));
  const defaultAccount =
    targetAccounts.find((a) => a.type === "bank") || targetAccounts[0];

  const resolveProjectionAccountId = (rawAccId: string | null | undefined): string | null => {
    if (!rawAccId) return accountId ? null : (defaultAccount?.id ?? null);
    if (accountBudgetMonthlyMap.has(rawAccId)) return rawAccId;
    const rawAcc = accountRowById.get(rawAccId);
    if (rawAcc?.type === "credit") {
      if (rawAcc.parentId && accountBudgetMonthlyMap.has(rawAcc.parentId)) {
        return rawAcc.parentId;
      }
      if (!accountId && defaultAccount?.id) return defaultAccount.id;
    }
    return accountId ? null : (defaultAccount?.id ?? null);
  };

  for (const b of budgetItems) {
    const accId = resolveProjectionAccountId(b.accountId);
    if (!accId || !accountBudgetMonthlyMap.has(accId)) continue;
    const mmap = accountBudgetMonthlyMap.get(accId)!;
    const itemCur = (b.currency || "TWD").toUpperCase();
    const targetCur = targetAccountCurrency.get(accId) ?? "TWD";

    for (const mObj of b.months) {
      if (mObj.month >= currentMonthIdx) {
        const amtInTargetCur =
          itemCur === targetCur
            ? mObj.effectiveMinor
            : toBaseMinor(mObj.effectiveMinor, itemCur, targetCur, fxRates);
        mmap.set(mObj.month, (mmap.get(mObj.month) ?? 0n) + amtInTargetCur);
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

    // Account for prior-month paycheck (2026-12+ when payday > 1) & March raise / bonus / RSU inflows
    const usesPriorMonthPaycheck =
      paydayDay > 1 && (targetYear >= 2027 || (targetYear === 2026 && m >= 12));
    const payM = usesPriorMonthPaycheck ? (m === 1 ? 12 : m - 1) : m;
    const payIsPrevYear = usesPriorMonthPaycheck && m === 1;
    const primarySalaryMonthMinor =
      payIsPrevYear || payM < compSummary.raiseMonth
        ? compSummary.preRaiseMonthlyNetMinor
        : compSummary.postRaiseMonthlyNetMinor;
    const monthBonusMinor = m === compSummary.bonusMonth ? compSummary.annualBonusMinor : 0n;

    const accBreakdowns = targetAccounts.map((acc) => {
      const targetCur = targetAccountCurrency.get(acc.id) ?? "TWD";
      const startingBal = runningBalance.get(acc.id) ?? 0n;

      let accInflow = payrollMap.get(acc.id) ?? 0n;
      if (primaryDepositId && acc.id === primaryDepositId) {
        accInflow = primarySalaryMonthMinor + monthBonusMinor;
      }
      const accFixedOutflow = 0n;

      const accBudgetOutflow = accountBudgetMonthlyMap.get(acc.id)?.get(m) ?? 0n;
      const accNet = accInflow - (accFixedOutflow + accBudgetOutflow);
      const endBal = startingBal + accNet;
      runningBalance.set(acc.id, endBal);

      totalMonthInflow +=
        targetCur === "TWD" ? accInflow : toBaseMinor(accInflow, targetCur, "TWD", fxRates);
      totalMonthFixedOutflow +=
        targetCur === "TWD" ? accFixedOutflow : toBaseMinor(accFixedOutflow, targetCur, "TWD", fxRates);
      totalMonthBudgetOutflow +=
        targetCur === "TWD" ? accBudgetOutflow : toBaseMinor(accBudgetOutflow, targetCur, "TWD", fxRates);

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
    const totalEndBal = accBreakdowns.reduce((sum, a) => {
      const cur = targetAccountCurrency.get(a.accountId) ?? "TWD";
      const valTwd = cur === "TWD" ? a.projectedBalanceMinor : toBaseMinor(a.projectedBalanceMinor, cur, "TWD", fxRates);
      return sum + valTwd;
    }, 0n);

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
          isNull(transactions.deletedAt),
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
  const paydayDay = await getUserPaydayDay(db, userId);
  const matchedTxs = txRows.filter((tx) => {
    if (!matchAnnualBudgetTx(tx, budget, keywords, catMap)) return false;
    const hasPeriodTag = /\[(?:計費區間|期間|計費週期|週期):/.test(tx.note || "");
    if (hasPeriodTag) return true;
    if (tx.accountType === "credit" && tx.statementMonth) {
      return tx.statementMonth.startsWith(`${year}-`);
    }
    return getAccountingDateParts(tx.occurredAt, paydayDay).year === year;
  });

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

        const prorateMap = prorateTransactionByPeriod(tx.amountMinor, startDate, endDate, year, paydayDay);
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
          : getAccountingDateParts(tx.occurredAt, paydayDay).month;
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

