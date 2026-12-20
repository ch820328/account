import { type Database, transactions } from "@acc/db";
import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  DEFAULT_PAYDAY_DAY,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getTaipeiMonthKey,
  makeTaipeiDate,
} from "./dates";

export interface CardBillingCycles {
  billingDay: number;
  repaymentDay: number;
  latestBillingDate: Date;
  unbilledBillingDate: Date;
  previousBillingDate: Date;
  prePreviousBillingDate: Date;
  currentStatementMonthKey: string;
  unbilledMonthKey: string;
  previousStatementMonthKey: string;
  currentDueDate: Date;
  pastDueDate: Date;
  unbilledCycleStart: Date;
  currentCycleStart: Date;
  pastCycleStart: Date;
}

export interface CreditCardTxInput {
  type: string;
  amountMinor: bigint;
  occurredAt: Date | string;
  statementMonth?: string | null;
  isPaid: boolean;
}

export interface CreditCardRepaymentInput {
  occurredAt: Date | string;
  amountMinor: bigint;
  transferAmountMinor?: bigint | null;
}

export interface CreditCardBillingBreakdown<TTx extends CreditCardTxInput> {
  cycles: CardBillingCycles;
  unbilledTxs: TTx[];
  currentStatementTxs: TTx[];
  pastStatementTxs: TTx[];
  unbilledExpenses: bigint;
  currentStatementExpenses: bigint;
  pastStatementExpenses: bigint;
  unpaidCurrentStmtExpenses: bigint;
  repaidForCurrentCycle: bigint;
  statementDueMinor: bigint;
  currentOutstandingMinor: bigint;
}

export interface CreditCardLiveSummary {
  currentOutstandingMinor: bigint;
  statementDueMinor: bigint;
  unbilledExpenses: bigint;
  currentStatementMonthKey: string;
  unbilledMonthKey: string;
}

function makeClampedTaipeiDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  const ym = new Date(Date.UTC(year, month - 1, 1));
  const y = ym.getUTCFullYear();
  const m = ym.getUTCMonth() + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return makeTaipeiDate(y, m, Math.min(day, lastDay), hour, minute, second, ms);
}

/**
 * Compute all billing/repayment cycle boundaries for a credit card in Taiwan time (UTC+8).
 */
export function getCardBillingCycles(
  billingDayRaw: number | null | undefined,
  repaymentDayRaw: number | null | undefined,
  now: Date = new Date(),
): CardBillingCycles {
  const billingDay = billingDayRaw ?? 10;
  const repaymentDay = repaymentDayRaw ?? 25;
  const { year, month, day } = getTaipeiDateParts(now);

  const curMonthLastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const effectiveBillingDayThisMonth = Math.min(billingDay, curMonthLastDay);

  // Latest closed statement date:
  // If today's Taipei day >= effective billingDay this month, this month's statement has closed; otherwise last month's.
  const latestBillingDate =
    day >= effectiveBillingDayThisMonth
      ? makeClampedTaipeiDate(year, month, billingDay, 23, 59, 59, 999)
      : makeClampedTaipeiDate(year, month - 1, billingDay, 23, 59, 59, 999);

  const latestParts = getTaipeiDateParts(latestBillingDate);
  const unbilledBillingDate = makeClampedTaipeiDate(
    latestParts.year,
    latestParts.month + 1,
    billingDay,
    23,
    59,
    59,
    999,
  );
  const previousBillingDate = makeClampedTaipeiDate(
    latestParts.year,
    latestParts.month - 1,
    billingDay,
    23,
    59,
    59,
    999,
  );
  const prePreviousBillingDate = makeClampedTaipeiDate(
    latestParts.year,
    latestParts.month - 2,
    billingDay,
    23,
    59,
    59,
    999,
  );

  const currentStatementMonthKey = getTaipeiMonthKey(latestBillingDate);
  const unbilledMonthKey = getTaipeiMonthKey(unbilledBillingDate);
  const previousStatementMonthKey = getTaipeiMonthKey(previousBillingDate);

  const getDueDate = (billingDate: Date) => {
    const p = getTaipeiDateParts(billingDate);
    return repaymentDay > billingDay
      ? makeClampedTaipeiDate(p.year, p.month, repaymentDay, 0, 0, 0, 0)
      : makeClampedTaipeiDate(p.year, p.month + 1, repaymentDay, 0, 0, 0, 0);
  };

  const currentDueDate = getDueDate(latestBillingDate);
  const pastDueDate = getDueDate(previousBillingDate);

  const unbilledCycleStart = makeTaipeiDate(latestParts.year, latestParts.month, latestParts.day + 1);
  const prevParts = getTaipeiDateParts(previousBillingDate);
  const currentCycleStart = makeTaipeiDate(prevParts.year, prevParts.month, prevParts.day + 1);
  const prePrevParts = getTaipeiDateParts(prePreviousBillingDate);
  const pastCycleStart = makeTaipeiDate(prePrevParts.year, prePrevParts.month, prePrevParts.day + 1);

  return {
    billingDay,
    repaymentDay,
    latestBillingDate,
    unbilledBillingDate,
    previousBillingDate,
    prePreviousBillingDate,
    currentStatementMonthKey,
    unbilledMonthKey,
    previousStatementMonthKey,
    currentDueDate,
    pastDueDate,
    unbilledCycleStart,
    currentCycleStart,
    pastCycleStart,
  };
}

/**
 * Determine which statement cycle month ("YYYY-MM") a credit card transaction belongs to.
 * Uses explicit `statementMonth` if present; otherwise infers from `occurredAt` + `billingDay` in Taipei time.
 */
export function resolveTxStatementMonth(
  occurredAt: Date | string,
  statementMonth: string | null | undefined,
  billingDayRaw: number | null | undefined,
  paydayDay: number = DEFAULT_PAYDAY_DAY,
): string {
  const trimmed = statementMonth?.trim();
  if (trimmed) return trimmed;

  const billingDay = billingDayRaw ?? 10;
  const { year, month, day } = getTaipeiDateParts(occurredAt);
  // From 2026-12-25 onward, any un-assigned transaction occurring on or after payday rolls to next cycle
  const inPaydayRegime = year > 2026 || (year === 2026 && month === 12 && day >= paydayDay);
  const shouldRollNext = inPaydayRegime ? day >= paydayDay || day > billingDay : day > billingDay;
  if (!shouldRollNext) {
    return `${year}-${String(month).padStart(2, "0")}`;
  }
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Single source of truth for breaking down a credit card's transactions & repayments into:
 * - Unbilled cycle (next statement)
 * - Current closed statement (total & unpaid due after post-close repayments)
 * - Past closed statements
 * - Active outstanding balance = `statementDueMinor + unbilledExpenses`
 */
export function computeCreditCardBillingBreakdown<TTx extends CreditCardTxInput>(params: {
  billingDay: number | null | undefined;
  repaymentDay: number | null | undefined;
  txs: TTx[];
  incomingTransfers: CreditCardRepaymentInput[];
  now?: Date;
}): CreditCardBillingBreakdown<TTx> {
  const cycles = getCardBillingCycles(params.billingDay, params.repaymentDay, params.now);

  const unbilledTxs: TTx[] = [];
  const currentStatementTxs: TTx[] = [];
  const pastStatementTxs: TTx[] = [];

  let unbilledExpenses = 0n;
  let currentStatementExpenses = 0n;
  let pastStatementExpenses = 0n;

  for (const t of params.txs) {
    const cycle = resolveTxStatementMonth(t.occurredAt, t.statementMonth, cycles.billingDay);
    const signedAmt =
      t.type === "expense" ? t.amountMinor : t.type === "income" ? -t.amountMinor : 0n;

    if (cycle >= cycles.unbilledMonthKey) {
      unbilledTxs.push(t);
      if (!t.isPaid) {
        unbilledExpenses += signedAmt;
      }
    } else if (cycle === cycles.currentStatementMonthKey) {
      currentStatementTxs.push(t);
      currentStatementExpenses += signedAmt;
    } else {
      pastStatementTxs.push(t);
      pastStatementExpenses += signedAmt;
    }
  }

  if (unbilledExpenses < 0n) unbilledExpenses = 0n;
  if (currentStatementExpenses < 0n) currentStatementExpenses = 0n;
  if (pastStatementExpenses < 0n) pastStatementExpenses = 0n;

  let unpaidCurrentStmtExpenses = 0n;
  for (const t of currentStatementTxs) {
    if (!t.isPaid) {
      const signedAmt =
        t.type === "expense" ? t.amountMinor : t.type === "income" ? -t.amountMinor : 0n;
      unpaidCurrentStmtExpenses += signedAmt;
    }
  }
  if (unpaidCurrentStmtExpenses < 0n) unpaidCurrentStmtExpenses = 0n;

  // Repayments made on or after the statement close calendar date (Taipei 00:00) count toward settling the closed statement
  const latestParts = getTaipeiDateParts(cycles.latestBillingDate);
  const latestBillingDayStart = makeTaipeiDate(latestParts.year, latestParts.month, latestParts.day, 0, 0, 0, 0);
  let repaidForCurrentCycle = 0n;
  for (const t of params.incomingTransfers) {
    const d = typeof t.occurredAt === "string" ? new Date(t.occurredAt) : t.occurredAt;
    if (d >= latestBillingDayStart) {
      const amt =
        t.transferAmountMinor !== null && t.transferAmountMinor !== undefined
          ? t.transferAmountMinor
          : t.amountMinor;
      repaidForCurrentCycle += amt;
    }
  }

  const statementDueMinor =
    unpaidCurrentStmtExpenses > repaidForCurrentCycle
      ? unpaidCurrentStmtExpenses - repaidForCurrentCycle
      : 0n;

  const currentOutstandingMinor = statementDueMinor + unbilledExpenses;

  return {
    cycles,
    unbilledTxs,
    currentStatementTxs,
    pastStatementTxs,
    unbilledExpenses,
    currentStatementExpenses,
    pastStatementExpenses,
    unpaidCurrentStmtExpenses,
    repaidForCurrentCycle,
    statementDueMinor,
    currentOutstandingMinor,
  };
}

/**
 * Batch-compute live credit card summaries for multiple credit cards using the exact same
 * `computeCreditCardBillingBreakdown` logic as `creditCardBilling`, ensuring 100% consistency
 * across `/accounts`, `/net-worth`, and dashboard widgets.
 */
export async function getCreditCardsLiveSummary(
  db: Database,
  userId: string,
  creditAccounts: { id: string; billingDay: number | null; repaymentDay: number | null }[],
  now: Date = new Date(),
): Promise<Map<string, CreditCardLiveSummary>> {
  const result = new Map<string, CreditCardLiveSummary>();
  if (creditAccounts.length === 0) return result;

  const creditIds = creditAccounts.map((c) => c.id);

  const [txRows, repaymentRows] = await Promise.all([
    db
      .select({
        accountId: transactions.accountId,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        occurredAt: transactions.occurredAt,
        statementMonth: transactions.statementMonth,
        isPaid: transactions.isPaid,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          isNull(transactions.deletedAt),
          inArray(transactions.accountId, creditIds),
          eq(transactions.isPaid, false),
        ),
      ),
    db
      .select({
        transferAccountId: transactions.transferAccountId,
        occurredAt: transactions.occurredAt,
        amountMinor: transactions.amountMinor,
        transferAmountMinor: transactions.transferAmountMinor,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          isNull(transactions.deletedAt),
          eq(transactions.type, "transfer"),
          inArray(transactions.transferAccountId, creditIds),
        ),
      ),
  ]);

  const txsByCard = new Map<string, typeof txRows>();
  for (const tx of txRows) {
    const list = txsByCard.get(tx.accountId);
    if (list) list.push(tx);
    else txsByCard.set(tx.accountId, [tx]);
  }

  const repaymentsByCard = new Map<string, typeof repaymentRows>();
  for (const rep of repaymentRows) {
    if (!rep.transferAccountId) continue;
    const list = repaymentsByCard.get(rep.transferAccountId);
    if (list) list.push(rep);
    else repaymentsByCard.set(rep.transferAccountId, [rep]);
  }

  for (const card of creditAccounts) {
    const breakdown = computeCreditCardBillingBreakdown({
      billingDay: card.billingDay,
      repaymentDay: card.repaymentDay,
      txs: txsByCard.get(card.id) ?? [],
      incomingTransfers: repaymentsByCard.get(card.id) ?? [],
      now,
    });
    result.set(card.id, {
      currentOutstandingMinor: breakdown.currentOutstandingMinor,
      statementDueMinor: breakdown.statementDueMinor,
      unbilledExpenses: breakdown.unbilledExpenses,
      currentStatementMonthKey: breakdown.cycles.currentStatementMonthKey,
      unbilledMonthKey: breakdown.cycles.unbilledMonthKey,
    });
  }

  return result;
}

export { getTaipeiDateIso };
