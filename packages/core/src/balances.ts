import { type Database, accounts, transactions } from "@acc/db";
import { and, eq, inArray, isNull, like } from "drizzle-orm";
import { isLiabilityAccount } from "./accounts";
import { getCreditCardsLiveSummary } from "./credit-billing";
import { buildMonthTxFilter, getUserPaydayDay } from "./dates";
import { getLoanCurrentOwedMap } from "./loan-payments";

export interface AccountBalance {
  accountId: string;
  name: string;
  type: string;
  currency: string;
  balanceMinor: bigint;
  /** Contribution to net worth (assets positive, liabilities negative). */
  netMinor: bigint;
  isLiability: boolean;
}

/** Compute current balance from opening balance + ledger entries. */
export function applyTransactionToBalance(
  balance: bigint,
  type: string,
  amountMinor: bigint,
  isLiability: boolean,
): bigint {
  if (type === "transfer") return balance;
  if (isLiability) {
    if (type === "expense") return balance + amountMinor;
    if (type === "income") return balance - amountMinor;
    return balance;
  }
  if (type === "income") return balance + amountMinor;
  if (type === "expense") return balance - amountMinor;
  return balance;
}

/**
 * Compute account balances from a single unified source of truth:
 * - Bank / Cash accounts use their confirmed balance (`openingBalanceMinor`),
 *   updated when the user confirms the Month-End Settlement Report (月底月報) or edits manually.
 * - Loan accounts (`type === "loan"`) use `getLoanCurrentOwedMap` so `/accounts`,
 *   `/net-worth`, `/loans`, and upcoming payment forecasts all reflect actual repaid principal.
 * - Credit Card accounts (`type === "credit"`):
 *   - When `targetMonth` is specified (e.g. Dashboard viewing a specific month),
 *     reflects that month's statement/consumption total via `buildMonthTxFilter`.
 *   - When `targetMonth` is omitted (e.g. /accounts overview & live Net Worth),
 *     uses `getCreditCardsLiveSummary` (unpaid current statement minus post-close repayments
 *     + unbilled next cycle), staying 100% in sync with `creditCardBilling`.
 */
export async function getAccountBalances(
  db: Database,
  userId: string,
  targetMonth?: string,
  paydayDay?: number,
): Promise<AccountBalance[]> {
  const userAccounts = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.archived, false)))
    .orderBy(accounts.createdAt);

  if (userAccounts.length === 0) return [];

  const creditAccounts = userAccounts.filter((a) => a.type === "credit");
  const loanAccounts = userAccounts.filter((a) => a.type === "loan");
  const creditIds = creditAccounts.map((a) => a.id);
  const loanIds = loanAccounts.map((a) => a.id);

  const creditBillByAccountId = new Map<string, bigint>();
  const reconDeltaByAccountId = new Map<string, bigint>();
  const nonCreditLoanIds = userAccounts
    .filter((a) => a.type !== "credit" && a.type !== "loan")
    .map((a) => a.id);

  const [, loanOwedMap] = await Promise.all([
    (async () => {
      if (nonCreditLoanIds.length > 0) {
        const reconRows = await db
          .select({
            accountId: transactions.accountId,
            type: transactions.type,
            amountMinor: transactions.amountMinor,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, userId),
              inArray(transactions.accountId, nonCreditLoanIds),
              eq(transactions.source, "reconciliation"),
              like(transactions.note, "[LEDGER_ADJ]%"),
              isNull(transactions.deletedAt),
            ),
          );
        for (const r of reconRows) {
          const cur = reconDeltaByAccountId.get(r.accountId) ?? 0n;
          const delta = r.type === "income" ? r.amountMinor : r.type === "expense" ? -r.amountMinor : 0n;
          reconDeltaByAccountId.set(r.accountId, cur + delta);
        }
      }
      if (creditIds.length === 0) return;

      if (targetMonth) {
        const effPayday = paydayDay ?? (await getUserPaydayDay(db, userId));
        const creditTxs = await db
          .select({
            accountId: transactions.accountId,
            type: transactions.type,
            amountMinor: transactions.amountMinor,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, userId),
              inArray(transactions.accountId, creditIds),
              buildMonthTxFilter(targetMonth, effPayday),
            ),
          );

        for (const tx of creditTxs) {
          const cur = creditBillByAccountId.get(tx.accountId) ?? 0n;
          if (tx.type === "expense") {
            creditBillByAccountId.set(tx.accountId, cur + tx.amountMinor);
          } else if (tx.type === "income") {
            creditBillByAccountId.set(tx.accountId, cur - tx.amountMinor);
          }
        }
      } else {
        const liveSummaries = await getCreditCardsLiveSummary(
          db,
          userId,
          creditAccounts.map((c) => ({
            id: c.id,
            billingDay: c.billingDay,
            repaymentDay: c.repaymentDay,
          })),
        );
        for (const [cardId, summary] of liveSummaries.entries()) {
          creditBillByAccountId.set(cardId, summary.currentOutstandingMinor);
        }
      }
    })(),
    loanIds.length > 0
      ? getLoanCurrentOwedMap(db, userId, loanIds)
      : Promise.resolve(new Map<string, bigint>()),
  ]);

  return userAccounts.map((acct) => {
    const isLiability = isLiabilityAccount(acct.type);
    let balance = BigInt(acct.openingBalanceMinor ?? 0);

    if (acct.type === "credit") {
      if (creditBillByAccountId.has(acct.id)) {
        const txBill = creditBillByAccountId.get(acct.id) ?? 0n;
        balance = txBill > 0n ? txBill : 0n;
      }
    } else if (acct.type === "loan") {
      if (loanOwedMap.has(acct.id)) {
        balance = loanOwedMap.get(acct.id) ?? 0n;
      }
    } else if (reconDeltaByAccountId.has(acct.id)) {
      balance += reconDeltaByAccountId.get(acct.id) ?? 0n;
    }

    return {
      accountId: acct.id,
      name: acct.name,
      type: acct.type,
      currency: acct.currency,
      balanceMinor: balance,
      netMinor: acct.excludeFromNetWorth ? 0n : isLiability ? -balance : balance,
      isLiability,
    };
  });
}
