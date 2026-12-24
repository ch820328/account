import { accounts, categories, categoryBudgets, transactions } from "@acc/db";
import {
  buildMonthRangeTxFilter,
  getAccountBalances,
  getAccountingDateParts,
  getBaseCurrency,
  getPillarColor,
  getTaipeiDateIso,
  getUserPaydayDay,
  latestFxRates,
  netExpenseMinor,
  offsetMonthKey,
  resolveExpenseScope,
  stripCategoryIcon,
  toBaseMinor,
} from "@acc/core";
import { fromDecimal } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure } from "../trpc";
import { decimalSchema as decimal, monthKeySchema } from "./shared";

/**
 * Allowance (零用金) & Reimbursements (待報帳應收) tRPC procedures merged into `transactionsRouter`.
 */
export const transactionsReimbursementProcedures = {
  /**
   * Personal Allowance (零用金) Spending Breakdown:
   * - Aggregates all cash-account expenses with scope "allowance" (default for cash)
   *   plus non-cash expenses explicitly tagged "allowance" or categorized under 零用金.
   * - Preserves each transaction's real parent/sub category (食/衣/住/樂...) for visual breakdown,
   *   and compares against ATM withdrawals to show untracked pocket cash cleanly.
   */
  allowanceBreakdown: protectedProcedure
    .input(
      z.object({
        month: monthKeySchema,
        range: z.enum(["month", "3m", "year"]).default("month"),
      }),
    )
    .query(async ({ ctx, input }) => {
      const base = getBaseCurrency().toUpperCase();
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const targetYear =
        Number(input.month.slice(0, 4)) || getAccountingDateParts(new Date(), paydayDay).year;
      const startMonth =
        input.range === "year"
          ? `${targetYear}-01`
          : input.range === "3m"
            ? offsetMonthKey(input.month, -2)
            : input.month;
      const endMonth = input.range === "year" ? `${targetYear}-12` : input.month;

      const [rates, allAccts, allCats, catBuds, acctBalances, txs] = await Promise.all([
        latestFxRates(ctx.db),
        ctx.db.select().from(accounts).where(eq(accounts.userId, ctx.user.id)),
        ctx.db.select().from(categories).where(eq(categories.userId, ctx.user.id)),
        ctx.db
          .select()
          .from(categoryBudgets)
          .where(and(eq(categoryBudgets.userId, ctx.user.id), eq(categoryBudgets.year, targetYear))),
        getAccountBalances(ctx.db, ctx.user.id),
        ctx.db
          .select({
            id: transactions.id,
            type: transactions.type,
            accountId: transactions.accountId,
            transferAccountId: transactions.transferAccountId,
            categoryId: transactions.categoryId,
            amountMinor: transactions.amountMinor,
            reimbursableMinor: transactions.reimbursableMinor,
            expenseScope: transactions.expenseScope,
            fxRateToBase: transactions.fxRateToBase,
            currency: transactions.currency,
            occurredAt: transactions.occurredAt,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            source: transactions.source,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              isNull(transactions.deletedAt),
              ne(transactions.source, "reconciliation"),
              ne(transactions.source, "payroll"),
              buildMonthRangeTxFilter(startMonth, endMonth, paydayDay),
            ),
          )
          .orderBy(desc(transactions.occurredAt)),
      ]);

      const accMap = new Map(allAccts.map((a) => [a.id, a]));
      const catMap = new Map(allCats.map((c) => [c.id, c]));
      const cashIds = new Set(allAccts.filter((a) => a.type === "cash").map((a) => a.id));
      const allowanceParent = allCats.find((c) => !c.parentId && c.name.includes("零用金"));
      const allowanceAnnualBudgetMinor =
        (allowanceParent
          ? catBuds.find((b) => b.categoryId === allowanceParent.id)?.amountMinor
          : null) ?? 0n;
      const budgetLimitMinor =
        input.range === "year"
          ? allowanceAnnualBudgetMinor
          : input.range === "3m"
            ? allowanceAnnualBudgetMinor / 4n
            : allowanceAnnualBudgetMinor / 12n;

      const resolveParent = (cid: string | null) => {
        if (!cid) return null;
        let cur = catMap.get(cid);
        const seen = new Set<string>();
        while (cur?.parentId && catMap.has(cur.parentId) && !seen.has(cur.parentId)) {
          seen.add(cur.parentId);
          cur = catMap.get(cur.parentId);
        }
        return cur ?? null;
      };

      let withdrawnMinor = 0n;
      let cashItemizedMinor = 0n;
      let cardAllowanceMinor = 0n;
      const withdrawals: {
        id: string;
        date: string;
        accountName: string;
        note: string;
        amountMinor: bigint;
      }[] = [];

      const byCat = new Map<
        string,
        {
          parentId: string;
          parentName: string;
          color: string;
          amountMinor: bigint;
          count: number;
          items: {
            id: string;
            date: string;
            note: string;
            subCatName: string;
            accountName: string;
            isCash: boolean;
            amountMinor: bigint;
          }[];
        }
      >();

      for (const tx of txs) {
        const acc = accMap.get(tx.accountId);
        if (!acc) continue;

        if (
          tx.type === "transfer" &&
          tx.transferAccountId &&
          cashIds.has(tx.transferAccountId) &&
          !cashIds.has(tx.accountId)
        ) {
          const wAmt = toBaseMinor(tx.amountMinor, tx.currency, base, rates, tx.fxRateToBase);
          withdrawnMinor += wAmt;
          withdrawals.push({
            id: tx.id,
            date: getTaipeiDateIso(tx.occurredAt),
            accountName: acc.name,
            note: (tx.note || "").trim() || (tx.statementSummary || "").trim() || "ATM 提領",
            amountMinor: wAmt,
          });
          continue;
        }

        if (tx.type !== "expense") continue;
        if (acc.type === "loan" || acc.type === "mortgage") continue;

        const scope = resolveExpenseScope(acc.type, tx.expenseScope);
        const parentObj = resolveParent(tx.categoryId);
        const isUnderAllowanceCat = Boolean(allowanceParent && parentObj?.id === allowanceParent.id);

        if (scope !== "allowance" && !isUnderAllowanceCat) continue;

        const netMinor = netExpenseMinor(tx.amountMinor, tx.reimbursableMinor);
        const baseAmt = toBaseMinor(netMinor, tx.currency, base, rates, tx.fxRateToBase);
        if (baseAmt <= 0n) continue;

        const isCash = acc.type === "cash";
        if (isCash) cashItemizedMinor += baseAmt;
        else cardAllowanceMinor += baseAmt;

        const pId = parentObj?.id ?? "__uncategorized__";
        const pName = parentObj?.name ?? "未分類";
        const cleanName = stripCategoryIcon(pName);
        const color = getPillarColor(cleanName);
        const subCatName = tx.categoryId ? (catMap.get(tx.categoryId)?.name ?? cleanName) : "未分類";
        const txDate = getTaipeiDateIso(tx.occurredAt);
        const label = (tx.note || "").trim() || (tx.statementSummary || "").trim() || subCatName;

        const entry = byCat.get(pId);
        const itemRow = {
          id: tx.id,
          date: txDate,
          note: label,
          subCatName,
          accountName: acc.name,
          isCash,
          amountMinor: baseAmt,
        };
        if (entry) {
          entry.amountMinor += baseAmt;
          entry.count += 1;
          entry.items.push(itemRow);
        } else {
          byCat.set(pId, {
            parentId: pId,
            parentName: pName,
            color,
            amountMinor: baseAmt,
            count: 1,
            items: [itemRow],
          });
        }
      }

      const untrackedCashMinor =
        withdrawnMinor > cashItemizedMinor ? withdrawnMinor - cashItemizedMinor : 0n;
      const rawWalletBalanceMinor = acctBalances
        .filter((b) => cashIds.has(b.accountId))
        .reduce((s, b) => s + toBaseMinor(b.balanceMinor, b.currency, base, rates), 0n);
      const cashWalletBalanceMinor = rawWalletBalanceMinor > 0n ? rawWalletBalanceMinor : 0n;
      const cashRemainingInWalletMinor =
        untrackedCashMinor > cashWalletBalanceMinor ? cashWalletBalanceMinor : untrackedCashMinor;
      const unrecordedCashSpentMinor =
        untrackedCashMinor > cashRemainingInWalletMinor
          ? untrackedCashMinor - cashRemainingInWalletMinor
          : 0n;
      const totalItemizedMinor = cashItemizedMinor + cardAllowanceMinor;
      const totalUsedMinor =
        (withdrawnMinor > cashItemizedMinor ? withdrawnMinor : cashItemizedMinor) +
        cardAllowanceMinor;

      const categoriesList = [...byCat.values()].sort((a, b) =>
        b.amountMinor > a.amountMinor ? 1 : b.amountMinor < a.amountMinor ? -1 : 0,
      );

      return {
        currency: base,
        range: input.range,
        startMonth,
        endMonth,
        budgetLimitMinor,
        withdrawnMinor,
        cashItemizedMinor,
        cardAllowanceMinor,
        untrackedCashMinor,
        cashWalletBalanceMinor,
        cashRemainingInWalletMinor,
        unrecordedCashSpentMinor,
        totalItemizedMinor,
        totalUsedMinor,
        withdrawals,
        categories: categoriesList,
      };
    }),

  /** List all pending (unsettled) reimbursable expenses for reminder & one-click settlement. */
  pendingReimbursements: protectedProcedure.query(async ({ ctx }) => {
    const base = getBaseCurrency().toUpperCase();
    const [rates, rows] = await Promise.all([
      latestFxRates(ctx.db),
      ctx.db
        .select({
          id: transactions.id,
          occurredAt: transactions.occurredAt,
          statementMonth: transactions.statementMonth,
          accountId: transactions.accountId,
          accountName: accounts.name,
          categoryId: transactions.categoryId,
          categoryName: categories.name,
          note: transactions.note,
          statementSummary: transactions.statementSummary,
          currency: transactions.currency,
          amountMinor: transactions.amountMinor,
          reimbursableMinor: transactions.reimbursableMinor,
        })
        .from(transactions)
        .innerJoin(accounts, eq(transactions.accountId, accounts.id))
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            eq(transactions.type, "expense"),
            isNull(transactions.deletedAt),
            isNull(transactions.reimbursedAt),
            sql`${transactions.reimbursableMinor} > 0`,
          ),
        )
        .orderBy(desc(transactions.occurredAt)),
    ]);

    let totalPendingBaseMinor = 0n;
    const items = rows.map((r) => {
      const reimb = r.reimbursableMinor ?? 0n;
      const net = r.amountMinor > reimb ? r.amountMinor - reimb : 0n;
      const reimbBase = toBaseMinor(reimb, r.currency, base, rates);
      totalPendingBaseMinor += reimbBase;
      return {
        ...r,
        reimbursableMinor: reimb,
        netMinor: net,
        reimbursableBaseMinor: reimbBase,
      };
    });

    return {
      baseCurrency: base,
      totalPendingBaseMinor,
      items,
    };
  }),

  /** Settle a pending reimbursable expense (either mark settled only, optionally linked to an existing payroll/income tx, or create a bank refund income tx). */
  settleReimbursement: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        mode: z.enum(["mark_only", "create_income"]),
        depositAccountId: z.string().uuid().optional(),
        linkedTransactionId: z.string().uuid().optional(),
        settledAt: z.date().optional(),
        actualAmount: decimal.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (dbTx) => {
        const [existing] = await dbTx
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.id, input.id),
              eq(transactions.userId, ctx.user.id),
              isNull(transactions.deletedAt),
            ),
          )
          .for("update")
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });
        if (!existing.reimbursableMinor || existing.reimbursableMinor <= 0n) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "此筆交易未設定報帳折抵金額" });
        }
        if (existing.reimbursedAt) {
          throw new TRPCError({ code: "CONFLICT", message: "此筆報帳已完成核銷，請勿重複提交" });
        }

        const finalReimbMinor = input.actualAmount
          ? fromDecimal(input.actualAmount, existing.currency).amount
          : existing.reimbursableMinor;
        const clampedReimbMinor =
          finalReimbMinor > existing.amountMinor ? existing.amountMinor : finalReimbMinor;

        let settledDate = input.settledAt ?? new Date();
        let linkedTxId: string | null = null;

        if (input.mode === "create_income") {
          if (!input.depositAccountId) {
            throw new TRPCError({ code: "BAD_REQUEST", message: "請選擇報帳入帳的銀行帳戶" });
          }
          const [destAcc] = await dbTx
            .select()
            .from(accounts)
            .where(and(eq(accounts.id, input.depositAccountId), eq(accounts.userId, ctx.user.id)))
            .limit(1);
          if (!destAcc) throw new TRPCError({ code: "NOT_FOUND", message: "找不到入帳帳戶" });

          const label = existing.note || existing.statementSummary || "公司報帳";
          const [inc] = await dbTx
            .insert(transactions)
            .values({
              userId: ctx.user.id,
              accountId: destAcc.id,
              type: "income",
              amountMinor: clampedReimbMinor,
              currency: existing.currency,
              occurredAt: settledDate,
              note: `報帳入帳：${label}`,
              source: "manual",
              isReimbursement: true,
            })
            .returning();
          linkedTxId = inc?.id ?? null;
        } else if (input.linkedTransactionId) {
          const [linkedTx] = await dbTx
            .select({
              id: transactions.id,
              occurredAt: transactions.occurredAt,
              type: transactions.type,
            })
            .from(transactions)
            .where(
              and(
                eq(transactions.id, input.linkedTransactionId),
                eq(transactions.userId, ctx.user.id),
                eq(transactions.type, "income"),
                isNull(transactions.deletedAt),
              ),
            )
            .limit(1);
          if (!linkedTx) {
            throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的入帳／薪資交易" });
          }
          linkedTxId = linkedTx.id;
          if (!input.settledAt) {
            settledDate = linkedTx.occurredAt;
          }
        }

        const [updated] = await dbTx
          .update(transactions)
          .set({
            reimbursableMinor: clampedReimbMinor,
            reimbursedAt: settledDate,
            reimbursedTxId: linkedTxId,
          })
          .where(and(eq(transactions.id, existing.id), eq(transactions.userId, ctx.user.id)))
          .returning();

        return { updated, createdIncomeId: input.mode === "create_income" ? linkedTxId : null };
      });
    }),

  /** Undo settlement on a reimbursable expense (sets reimbursedAt back to null). */
  unsettleReimbursement: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(transactions)
        .set({ reimbursedAt: null, reimbursedTxId: null })
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });
      return updated;
    }),
};
