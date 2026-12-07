import { type Database, accounts, categories, transactions, transactionSplits } from "@acc/db";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import { isLiabilityAccount } from "./accounts";
import { normalizeNoteForDedup } from "./csv-import";
import { getBaseCurrency } from "./currency";
import {
  buildMonthRangeTxFilter,
  buildMonthTxFilter,
  getTaipeiDateParts,
  getTaipeiMonthBounds,
  getTaipeiMonthKey,
  getTaipeiYearBounds,
  offsetMonthKey,
} from "./dates";
import { latestFxRates, toBaseMinor } from "./net-worth";

export interface MonthlyBreakdown {
  baseCurrency: string;
  /** Net cash income (實領進帳: 扣除薪資預扣款項後的實質進帳) */
  incomeMinor: bigint;
  /** Gross income before payroll deductions (應發總額與計稅基準) */
  grossIncomeMinor?: bigint;
  /** Total of expense-type transactions (excludes loan transfers and payroll deductions). */
  expenseMinor: bigint;
  /** Gross expense including payroll deductions */
  grossExpenseMinor?: bigint;
  living: bigint;
  installment: bigint;
  recurring: bigint;
  payroll: bigint;
  other: bigint;
  /** Loan repayments are transfers (bank → liability), tracked separately. */
  loanTransfer: bigint;
}

/**
 * Identifies exact charge + refund pairs on credit card accounts (e.g. +$1,990 and -$1,990
 * for the same merchant within the same statement month or ±45 days).
 * Both rows stay in the DB so future CSV statement imports still deduplicate cleanly,
 * while reports, budgets, and unscheduled expense lists cancel them out.
 */
export function findRefundedCreditPairIds(
  txs: {
    id: string;
    accountId: string;
    accountType?: string | null;
    type: string;
    amountMinor: bigint;
    currency?: string | null;
    occurredAt: Date | string;
    statementMonth?: string | null;
    statementSummary?: string | null;
    note?: string | null;
  }[],
): {
  refundedExpenseIds: Set<string>;
  matchedRefundIds: Set<string>;
} {
  const refundedExpenseIds = new Set<string>();
  const matchedRefundIds = new Set<string>();

  const creditRefunds = txs.filter(
    (t) => t.type === "income" && t.accountType === "credit" && t.amountMinor > 0n,
  );
  if (creditRefunds.length === 0) {
    return { refundedExpenseIds, matchedRefundIds };
  }

  const creditExpenses = txs.filter(
    (t) => t.type === "expense" && t.accountType === "credit" && t.amountMinor > 0n,
  );

  const maxDiffMs = 45 * 86400 * 1000;

  for (const ref of creditRefunds) {
    const refTs = new Date(ref.occurredAt).getTime();
    const refNorm = normalizeNoteForDedup(ref.statementSummary ?? ref.note);
    const refCur = (ref.currency || "TWD").toUpperCase();

    const candidates = creditExpenses.filter((exp) => {
      if (refundedExpenseIds.has(exp.id)) return false;
      if (exp.accountId !== ref.accountId) return false;
      if (exp.amountMinor !== ref.amountMinor) return false;
      if ((exp.currency || "TWD").toUpperCase() !== refCur) return false;
      const sameStmt =
        Boolean(ref.statementMonth) &&
        Boolean(exp.statementMonth) &&
        ref.statementMonth === exp.statementMonth;
      const expTs = new Date(exp.occurredAt).getTime();
      if (!sameStmt && Math.abs(refTs - expTs) > maxDiffMs) return false;
      return true;
    });

    if (candidates.length === 0) continue;

    // Pass 1: matching normalized merchant summary
    let matched = candidates.find((exp) => {
      const expNorm = normalizeNoteForDedup(exp.statementSummary ?? exp.note);
      if (!refNorm || !expNorm) return false;
      return expNorm === refNorm || expNorm.includes(refNorm) || refNorm.includes(expNorm);
    });

    // Pass 2: exact same day + same card + same exact amount
    if (!matched) {
      matched = candidates.find((exp) => {
        const expTs = new Date(exp.occurredAt).getTime();
        return Math.abs(refTs - expTs) <= 24 * 3600 * 1000;
      });
    }

    if (matched) {
      refundedExpenseIds.add(matched.id);
      matchedRefundIds.add(ref.id);
    }
  }

  return { refundedExpenseIds, matchedRefundIds };
}

function aggregateSourceBreakdown(
  rows: { type: string; amountMinor: bigint; currency: string; source: string; accountType?: string | null }[],
  base: string,
  rates: Map<string, string>,
): MonthlyBreakdown {
  let incomeMinor = 0n;
  let living = 0n;
  let installment = 0n;
  let recurring = 0n;
  let payroll = 0n;
  let other = 0n;
  let loanTransfer = 0n;

  for (const r of rows) {
    const amt = toBaseMinor(r.amountMinor, r.currency, base, rates);
    if (r.type === "income") {
      if (r.accountType === "credit") {
        // Credit card refunds / rebates offset card spending rather than counting as income
        living -= amt;
      } else {
        incomeMinor += amt;
      }
    } else if (r.type === "expense") {
      switch (r.source) {
        case "manual":
        case "csv":
          living += amt;
          break;
        case "installment":
          installment += amt;
          break;
        case "recurring":
          recurring += amt;
          break;
        case "payroll":
          payroll += amt;
          break;
        default:
          other += amt;
      }
    } else if (r.type === "transfer" && r.source === "loan") {
      loanTransfer += amt;
    }
  }

  const clampedLiving = living > 0n ? living : 0n;
  const rawNetExpense = living + installment + recurring + other;
  const netIncomeMinor = incomeMinor >= payroll ? incomeMinor - payroll : incomeMinor;
  const netExpenseMinor = rawNetExpense > 0n ? rawNetExpense : 0n;
  const grossExpenseMinor = netExpenseMinor + payroll;

  return {
    baseCurrency: base,
    incomeMinor: netIncomeMinor,
    grossIncomeMinor: incomeMinor,
    expenseMinor: netExpenseMinor,
    grossExpenseMinor,
    living: clampedLiving,
    installment,
    recurring,
    payroll,
    other,
    loanTransfer,
  };
}

/** Income & expense-by-source breakdown for the current month, in base currency. */
export async function monthlyBreakdown(
  db: Database,
  userId: string,
  nowOrMonth?: Date | string,
  baseCurrencyOverride?: string,
): Promise<MonthlyBreakdown> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const monthStr =
    typeof nowOrMonth === "string" && /^\d{4}-\d{2}$/.test(nowOrMonth)
      ? nowOrMonth
      : getTaipeiMonthKey(nowOrMonth instanceof Date ? nowOrMonth : new Date());
  const { end } = getTaipeiMonthBounds(monthStr);

  const [rates, rows] = await Promise.all([
    latestFxRates(db, end),
    db
      .select({
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
        source: transactions.source,
        accountType: accounts.type,
      })
      .from(transactions)
      .leftJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(and(eq(transactions.userId, userId), buildMonthTxFilter(monthStr))),
  ]);

  return aggregateSourceBreakdown(rows, base, rates);
}

export interface AnnualBreakdown extends MonthlyBreakdown {
  year: number;
}

/** Income & expense-by-source breakdown for an entire calendar year, in base currency. */
export async function annualBreakdown(
  db: Database,
  userId: string,
  year: number = getTaipeiDateParts().year,
  baseCurrencyOverride?: string,
): Promise<AnnualBreakdown> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const { end } = getTaipeiYearBounds(year);
  const yearStr = String(year);

  const [rates, rows] = await Promise.all([
    latestFxRates(db, end),
    db
      .select({
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
        source: transactions.source,
        accountType: accounts.type,
      })
      .from(transactions)
      .leftJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(
        and(
          eq(transactions.userId, userId),
          buildMonthRangeTxFilter(`${yearStr}-01`, `${yearStr}-12`),
        ),
      ),
  ]);

  return {
    year,
    ...aggregateSourceBreakdown(rows, base, rates),
  };
}

export interface MonthlyPoint {
  month: string;
  incomeMinor: bigint;
  expenseMinor: bigint;
}

/** Income vs expense per month for the last `months` months (base currency). */
export async function incomeExpenseTrend(
  db: Database,
  userId: string,
  months = 12,
  now: Date = new Date(),
  baseCurrencyOverride?: string,
): Promise<{ baseCurrency: string; points: MonthlyPoint[] }> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const rates = await latestFxRates(db, now);
  const currentMonthKey = getTaipeiMonthKey(now);
  const startMonthStr = offsetMonthKey(currentMonthKey, -(months - 1));

  const rows = await db
    .select({
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      occurredAt: transactions.occurredAt,
      statementMonth: transactions.statementMonth,
      source: transactions.source,
      accountType: accounts.type,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.userId, userId), buildMonthRangeTxFilter(startMonthStr)));

  const byMonth = new Map<string, { income: bigint; expense: bigint }>();
  for (let i = 0; i < months; i++) {
    byMonth.set(offsetMonthKey(startMonthStr, i), { income: 0n, expense: 0n });
  }

  for (const r of rows) {
    const key = r.statementMonth?.trim() || getTaipeiMonthKey(r.occurredAt);
    const bucket = byMonth.get(key);
    if (!bucket) continue;
    const amt = toBaseMinor(r.amountMinor, r.currency, base, rates);
    if (r.type === "income") {
      if (r.accountType === "credit") {
        bucket.expense -= amt;
      } else {
        bucket.income += amt;
      }
    } else if (r.type === "expense") {
      if (r.source === "payroll") {
        bucket.income = bucket.income >= amt ? bucket.income - amt : 0n;
      } else {
        bucket.expense += amt;
      }
    }
  }

  const points = [...byMonth.entries()].map(([month, v]) => ({
    month,
    incomeMinor: v.income,
    expenseMinor: v.expense > 0n ? v.expense : 0n,
  }));

  return { baseCurrency: base, points };
}

/**
 * Effect of one transaction on total "cash on hand" (asset accounts only),
 * in base minor units. Pure helper so it can be unit-tested.
 */
export function cashDelta(
  tx: {
    type: string;
    amtBase: bigint;
    sourceIsAsset: boolean;
    destIsAsset: boolean;
  },
): bigint {
  if (tx.type === "income") return tx.sourceIsAsset ? tx.amtBase : 0n;
  if (tx.type === "expense") return tx.sourceIsAsset ? -tx.amtBase : 0n;
  if (tx.type === "transfer") {
    let d = 0n;
    if (tx.sourceIsAsset) d -= tx.amtBase;
    if (tx.destIsAsset) d += tx.amtBase;
    return d;
  }
  return 0n;
}

export interface MonthlyHistoryRow {
  month: string;
  incomeMinor: bigint;
  expenseMinor: bigint;
  netMinor: bigint;
  /** Cash on hand (asset accounts) at the end of the month, from the ledger. */
  endCashMinor: bigint;
}

/**
 * Per-month history reproducible from the ledger: income, expense, net, and
 * end-of-month cash balance. Ideal for month-by-month reconciliation.
 */
export async function monthlyHistory(
  db: Database,
  userId: string,
  now: Date = new Date(),
): Promise<{ baseCurrency: string; months: MonthlyHistoryRow[] }> {
  const base = getBaseCurrency();
  const rates = await latestFxRates(db);
  const toBase = (m: bigint, c: string) => toBaseMinor(m, c, base, rates);

  const accts = await db.select().from(accounts).where(eq(accounts.userId, userId));
  const assetIds = new Set(accts.filter((a) => !isLiabilityAccount(a.type)).map((a) => a.id));
  const creditIds = new Set(accts.filter((a) => a.type === "credit").map((a) => a.id));
  let running = accts
    .filter((a) => !isLiabilityAccount(a.type))
    .reduce((s, a) => s + toBase(a.openingBalanceMinor, a.currency), 0n);

  const txs = await db
    .select({
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      accountId: transactions.accountId,
      transferAccountId: transactions.transferAccountId,
      occurredAt: transactions.occurredAt,
      statementMonth: transactions.statementMonth,
      source: transactions.source,
    })
    .from(transactions)
    .where(eq(transactions.userId, userId))
    .orderBy(asc(transactions.occurredAt));

  const firstMonthKey = txs.length ? getTaipeiMonthKey(txs[0]!.occurredAt) : getTaipeiMonthKey(now);
  const endMonthKey = getTaipeiMonthKey(now);
  const stats = new Map<string, { income: bigint; expense: bigint }>();

  // Build the ordered month range from the first transaction to the current month.
  const order: string[] = [];
  {
    let cursor = firstMonthKey;
    while (cursor <= endMonthKey) {
      order.push(cursor);
      stats.set(cursor, { income: 0n, expense: 0n });
      cursor = offsetMonthKey(cursor, 1);
    }
  }

  // Populate monthly income & expense based on accounting/statement month
  for (const t of txs) {
    const targetMonth = t.statementMonth?.trim() || getTaipeiMonthKey(t.occurredAt);
    if (!stats.has(targetMonth)) {
      stats.set(targetMonth, { income: 0n, expense: 0n });
      if (!order.includes(targetMonth)) {
        order.push(targetMonth);
        order.sort();
      }
    }
    const bucket = stats.get(targetMonth)!;
    const amt = toBase(t.amountMinor, t.currency);
    if (t.type === "income") {
      if (creditIds.has(t.accountId)) {
        bucket.expense -= amt;
      } else {
        bucket.income += amt;
      }
    } else if (t.type === "expense") {
      if (t.source === "payroll") {
        bucket.income = bucket.income >= amt ? bucket.income - amt : 0n;
      } else {
        bucket.expense += amt;
      }
    }
  }

  // Calculate cumulative cash in asset accounts up to the end of each month
  const endCashByMonth = new Map<string, bigint>();
  let ti = 0;
  for (const key of order) {
    while (ti < txs.length && getTaipeiMonthKey(txs[ti]!.occurredAt) <= key) {
      const t = txs[ti]!;
      const amt = toBase(t.amountMinor, t.currency);
      running += cashDelta({
        type: t.type,
        amtBase: amt,
        sourceIsAsset: assetIds.has(t.accountId),
        destIsAsset: t.transferAccountId ? assetIds.has(t.transferAccountId) : false,
      });
      ti += 1;
    }
    endCashByMonth.set(key, running);
  }

  const months = order.map((key) => {
    const s = stats.get(key) ?? { income: 0n, expense: 0n };
    const safeExpense = s.expense > 0n ? s.expense : 0n;
    return {
      month: key,
      incomeMinor: s.income,
      expenseMinor: safeExpense,
      netMinor: s.income - safeExpense,
      endCashMinor: endCashByMonth.get(key) ?? 0n,
    };
  });
  months.reverse(); // newest first

  return { baseCurrency: base, months };
}

/** Expense totals by category for a single month (YYYY-MM), base currency. */
export interface CategoryTotal {
  categoryId: string | null;
  name: string;
  parentName: string;
  expenseMinor: bigint;
}

/** Expense totals by category for a single month (YYYY-MM), base currency. */
export async function monthCategoryTotals(
  db: Database,
  userId: string,
  month: string,
  baseCurrencyOverride?: string,
): Promise<{ baseCurrency: string; totals: CategoryTotal[] }> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const { end } = getTaipeiMonthBounds(month);

  const [rates, allCats, rows] = await Promise.all([
    latestFxRates(db, end),
    db.select().from(categories).where(eq(categories.userId, userId)),
    db
      .select({
        id: transactions.id,
        type: transactions.type,
        categoryId: transactions.categoryId,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
        source: transactions.source,
      })
      .from(transactions)
      .leftJoin(accounts, eq(transactions.accountId, accounts.id))
      .where(
        and(
          eq(transactions.userId, userId),
          or(
            eq(transactions.type, "expense"),
            and(eq(transactions.type, "income"), eq(accounts.type, "credit")),
          ),
          ne(transactions.source, "payroll"),
          buildMonthTxFilter(month),
        ),
      ),
  ]);

  // Expand any split transactions into their sub-category legs
  const txIds = rows.map((r) => r.id);
  const splitRows =
    txIds.length > 0
      ? await db
          .select({
            transactionId: transactionSplits.transactionId,
            categoryId: transactionSplits.categoryId,
            amountMinor: transactionSplits.amountMinor,
          })
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, txIds))
      : [];
  const splitsByTxId = new Map<string, typeof splitRows>();
  for (const sp of splitRows) {
    const arr = splitsByTxId.get(sp.transactionId) ?? [];
    arr.push(sp);
    splitsByTxId.set(sp.transactionId, arr);
  }
  const expandedRows = rows.flatMap((r) => {
    const sp = splitsByTxId.get(r.id);
    if (!sp || sp.length === 0) return [r];
    return sp.map((s) => ({ ...r, categoryId: s.categoryId, amountMinor: s.amountMinor }));
  });

  const catMap = new Map(allCats.map((c) => [c.id, c]));

  const byCatKey = new Map<string, CategoryTotal>();
  for (const r of expandedRows) {
    let name = "未分類";
    let parentName = "待分類項目";
    const catId: string | null = r.categoryId;

    if (r.categoryId && catMap.has(r.categoryId)) {
      const cat = catMap.get(r.categoryId)!;
      name = cat.name;
      if (cat.parentId && catMap.has(cat.parentId)) {
        parentName = catMap.get(cat.parentId)!.name;
      } else {
        parentName = cat.name;
      }
    } else if (r.source !== "manual" && r.source !== "csv") {
      name = "自動排程";
      parentName = "固定扣款";
    }

    const key = `${parentName}:::${name}`;
    const rawBaseAmt = toBaseMinor(r.amountMinor, r.currency, base, rates);
    const signedAmt = r.type === "income" ? -rawBaseAmt : rawBaseAmt;
    const existing = byCatKey.get(key);
    if (existing) {
      existing.expenseMinor += signedAmt;
    } else {
      byCatKey.set(key, { categoryId: catId, name, parentName, expenseMinor: signedAmt });
    }
  }
  for (const item of byCatKey.values()) {
    if (item.expenseMinor < 0n) item.expenseMinor = 0n;
  }

  // Ensure all user expense categories (parents) are represented, even if 0 expense
  const parentCats = allCats.filter((c) => c.kind === "expense" && !c.parentId);
  for (const p of parentCats) {
    const hasParentEntries = [...byCatKey.values()].some((item) => item.parentName === p.name);
    if (!hasParentEntries) {
      const children = allCats.filter((c) => c.parentId === p.id);
      if (children.length > 0) {
        for (const child of children) {
          const key = `${p.name}:::${child.name}`;
          byCatKey.set(key, { categoryId: child.id, name: child.name, parentName: p.name, expenseMinor: 0n });
        }
      } else {
        const key = `${p.name}:::${p.name}`;
        byCatKey.set(key, { categoryId: p.id, name: p.name, parentName: p.name, expenseMinor: 0n });
      }
    }
  }

  const totals = [...byCatKey.values()].sort((a, b) => (b.expenseMinor > a.expenseMinor ? 1 : b.expenseMinor < a.expenseMinor ? -1 : 0));
  return { baseCurrency: base, totals };
}

/** This-month expense per category id (base minor units, honoring statementMonth). Powers budgets. */
export async function monthExpenseByCategoryId(
  db: Database,
  userId: string,
  now: Date = new Date(),
): Promise<Map<string, bigint>> {
  const base = getBaseCurrency();
  const rates = await latestFxRates(db);
  const monthStr = getTaipeiMonthKey(now);

  const rows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        or(
          eq(transactions.type, "expense"),
          and(eq(transactions.type, "income"), eq(accounts.type, "credit")),
        ),
        ne(transactions.source, "payroll"),
        buildMonthTxFilter(monthStr),
      ),
    );

  const txIds = rows.map((r) => r.id);
  const splitRows =
    txIds.length > 0
      ? await db
          .select({
            transactionId: transactionSplits.transactionId,
            categoryId: transactionSplits.categoryId,
            amountMinor: transactionSplits.amountMinor,
          })
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, txIds))
      : [];
  const splitsByTxId = new Map<string, typeof splitRows>();
  for (const sp of splitRows) {
    const arr = splitsByTxId.get(sp.transactionId) ?? [];
    arr.push(sp);
    splitsByTxId.set(sp.transactionId, arr);
  }
  const expandedRows = rows.flatMap((r) => {
    const sp = splitsByTxId.get(r.id);
    if (!sp || sp.length === 0) return [r];
    return sp.map((s) => ({ ...r, categoryId: s.categoryId, amountMinor: s.amountMinor }));
  });

  const byId = new Map<string, bigint>();
  for (const r of expandedRows) {
    if (!r.categoryId) continue;
    const rawAmt = toBaseMinor(r.amountMinor, r.currency, base, rates);
    const signedAmt = r.type === "income" ? -rawAmt : rawAmt;
    byId.set(r.categoryId, (byId.get(r.categoryId) ?? 0n) + signedAmt);
  }
  for (const [k, v] of byId.entries()) {
    if (v < 0n) byId.set(k, 0n);
  }
  return byId;
}

/** This-year expense totals grouped by category (base currency, desc). */
export async function categoryExpenseTotals(
  db: Database,
  userId: string,
  year: number = getTaipeiDateParts().year,
  baseCurrencyOverride?: string,
): Promise<{ baseCurrency: string; totals: CategoryTotal[] }> {
  const base = (baseCurrencyOverride || getBaseCurrency()).toUpperCase();
  const { end } = getTaipeiYearBounds(year);
  const rates = await latestFxRates(db, end);

  const userCats = await db
    .select()
    .from(categories)
    .where(eq(categories.userId, userId));
  const catMap = new Map(userCats.map((c) => [c.id, c]));

  const yearStr = String(year);
  const rows = await db
    .select({
      id: transactions.id,
      type: transactions.type,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      categoryId: transactions.categoryId,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        or(
          eq(transactions.type, "expense"),
          and(eq(transactions.type, "income"), eq(accounts.type, "credit")),
        ),
        ne(transactions.source, "payroll"),
        buildMonthRangeTxFilter(`${yearStr}-01`, `${yearStr}-12`),
      ),
    );

  const txIds = rows.map((r) => r.id);
  const splitRows =
    txIds.length > 0
      ? await db
          .select({
            transactionId: transactionSplits.transactionId,
            categoryId: transactionSplits.categoryId,
            amountMinor: transactionSplits.amountMinor,
          })
          .from(transactionSplits)
          .where(inArray(transactionSplits.transactionId, txIds))
      : [];
  const splitsByTxId = new Map<string, typeof splitRows>();
  for (const sp of splitRows) {
    const arr = splitsByTxId.get(sp.transactionId) ?? [];
    arr.push(sp);
    splitsByTxId.set(sp.transactionId, arr);
  }
  const expandedRows = rows.flatMap((r) => {
    const sp = splitsByTxId.get(r.id);
    if (!sp || sp.length === 0) return [r];
    return sp.map((s) => ({ ...r, categoryId: s.categoryId, amountMinor: s.amountMinor }));
  });

  const byCatKey = new Map<string, CategoryTotal>();
  for (const r of expandedRows) {
    let name = "未分類";
    let parentName = "一般支出";
    const catId: string | null = r.categoryId;

    if (r.categoryId && catMap.has(r.categoryId)) {
      const c = catMap.get(r.categoryId)!;
      name = c.name;
      if (c.parentId && catMap.has(c.parentId)) {
        parentName = catMap.get(c.parentId)!.name;
      } else {
        parentName = c.name;
      }
    }

    const key = `${parentName}:::${name}`;
    const rawAmt = toBaseMinor(r.amountMinor, r.currency, base, rates);
    const signedAmt = r.type === "income" ? -rawAmt : rawAmt;
    const existing = byCatKey.get(key);
    if (existing) {
      existing.expenseMinor += signedAmt;
    } else {
      byCatKey.set(key, { categoryId: catId, name, parentName, expenseMinor: signedAmt });
    }
  }
  for (const item of byCatKey.values()) {
    if (item.expenseMinor < 0n) item.expenseMinor = 0n;
  }

  const totals = [...byCatKey.values()].sort((a, b) => (b.expenseMinor > a.expenseMinor ? 1 : -1));

  return { baseCurrency: base, totals };
}

export interface DuplicateAuditTxInput {
  id: string;
  type: string;
  amountMinor: bigint;
  currency: string;
  occurredAt: Date;
  statementMonth: string | null;
  statementSummary: string | null;
  note: string | null;
  source: string;
  accountId: string;
  accountName: string;
  accountType: string;
  categoryId: string | null;
  categoryName: string | null;
  parentCategoryName?: string | null;
}

export interface DuplicateAuditGroup<T extends DuplicateAuditTxInput = DuplicateAuditTxInput> {
  groupKey: string;
  categoryId: string | null;
  categoryName: string;
  parentCategoryName: string | null;
  amountMinor: bigint;
  currency: string;
  minDiffDays: number;
  maxSpanDays: number;
  isCrossAccount: boolean;
  isForeignFee: boolean;
  isInstallmentSeries: boolean;
  items: T[];
}

/**
 * Pure audit helper: finds clusters of 2+ expense transactions sharing the same category,
 * exact same amount & currency, with consecutive transactions occurring within `windowDays` (default 30).
 * Automatically excludes exact refunded credit-card charge pairs and payroll rows.
 */
export function findSameCategoryDuplicateGroups<T extends DuplicateAuditTxInput>(
  txs: T[],
  options?: { windowDays?: number },
): DuplicateAuditGroup<T>[] {
  const windowDays = options?.windowDays ?? 30;
  const maxDiffMs = windowDays * 86400 * 1000;

  const { refundedExpenseIds } = findRefundedCreditPairIds(txs);

  const candidates = txs.filter(
    (t) =>
      t.type === "expense" &&
      t.source !== "payroll" &&
      t.amountMinor > 0n &&
      !refundedExpenseIds.has(t.id),
  );

  // Bucket by (categoryId, amountMinor, currency)
  const buckets = new Map<string, T[]>();
  for (const t of candidates) {
    const key = `${t.categoryId ?? "__uncat__"}|${t.amountMinor.toString()}|${t.currency.toUpperCase()}`;
    const list = buckets.get(key);
    if (list) list.push(t);
    else buckets.set(key, [t]);
  }

  const groups: DuplicateAuditGroup<T>[] = [];

  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());

    // Split chronologically into clusters where consecutive items are within <= windowDays
    const clusters: T[][] = [];
    let current: T[] = [list[0]!];
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1]!;
      const curr = list[i]!;
      if (curr.occurredAt.getTime() - prev.occurredAt.getTime() <= maxDiffMs) {
        current.push(curr);
      } else {
        if (current.length >= 2) clusters.push(current);
        current = [curr];
      }
    }
    if (current.length >= 2) clusters.push(current);

    for (const cluster of clusters) {
      let minDiffMs = Number.MAX_SAFE_INTEGER;
      for (let i = 1; i < cluster.length; i++) {
        const d = cluster[i]!.occurredAt.getTime() - cluster[i - 1]!.occurredAt.getTime();
        if (d < minDiffMs) minDiffMs = d;
      }
      const spanMs = cluster[cluster.length - 1]!.occurredAt.getTime() - cluster[0]!.occurredAt.getTime();
      const accountIds = new Set(cluster.map((c) => c.accountId));
      const allForeignFee = cluster.every((c) => {
        const text = `${c.statementSummary ?? ""} ${c.note ?? ""}`;
        return text.includes("國外交易手續費") || text.includes("國外刷卡手續費");
      });
      const isInstallmentSeries = cluster.every((c) => {
        if (c.source === "installment") return true;
        const text = `${c.statementSummary ?? ""} ${c.note ?? ""}`.normalize("NFKC");
        return /單筆\d{2}[-－]\d{2}|\(\d{2}\/\d{2}\)|分期/.test(text);
      });

      const first = cluster[0]!;
      const sortedIds = cluster.map((c) => c.id).sort();
      // Display newest first inside the cluster
      const itemsDesc = [...cluster].reverse();

      groups.push({
        groupKey: sortedIds.join("|"),
        categoryId: first.categoryId,
        categoryName: first.categoryName ?? "未分類",
        parentCategoryName: first.parentCategoryName ?? null,
        amountMinor: first.amountMinor,
        currency: first.currency,
        minDiffDays: Math.round(minDiffMs / 86400000),
        maxSpanDays: Math.round(spanMs / 86400000),
        isCrossAccount: accountIds.size > 1,
        isForeignFee: allForeignFee,
        isInstallmentSeries,
        items: itemsDesc,
      });
    }
  }

  // Sort: cross-account first -> non-FX-fee / non-installment -> smallest minDiffDays -> largest amount
  groups.sort((a, b) => {
    if (a.isCrossAccount !== b.isCrossAccount) return a.isCrossAccount ? -1 : 1;
    const aNoise = a.isForeignFee || a.isInstallmentSeries;
    const bNoise = b.isForeignFee || b.isInstallmentSeries;
    if (aNoise !== bNoise) return aNoise ? 1 : -1;
    if (a.minDiffDays !== b.minDiffDays) return a.minDiffDays - b.minDiffDays;
    return b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0;
  });

  return groups;
}
