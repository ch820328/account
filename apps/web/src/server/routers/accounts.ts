import { ACCOUNT_TYPES, accounts, auditLog, transactions, categories, monthConfirmations } from "@acc/db";
import {
  buildMonthRangeTxFilter,
  buildMonthTxFilter,
  computeCreditCardBillingBreakdown,
  extractCardDigits,
  fxRateToBase,
  getAccountBalances,
  getAccountingMonthKey,
  getBaseCurrency,
  getTaipeiDateIso,
  getUserPaydayDay,
  getVestedRsuValuation,
  latestFxRates,
  offsetMonthKey,
  resolveTxStatementMonth,
  toBaseMinor,
} from "@acc/core";
import { fromDecimal, toDecimalString } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { and, eq, desc, gt, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

const signedDecimal = z.string().regex(/^-?\d+(\.\d+)?$/, "金額格式不正確");

import { decimalSchema as decimal, isoDateSchema } from "./shared";
const isoDate = isoDateSchema.optional();

const accountSide = z.enum(["asset", "liability"]);

function typeForSide(side: "asset" | "liability", subtype?: string): (typeof ACCOUNT_TYPES)[number] {
  if (side === "liability") {
    if (subtype === "credit") return "credit";
    if (subtype === "mortgage") return "mortgage";
    return "loan";
  }
  if (subtype === "cash") return "cash";
  if (subtype === "broker") return "broker";
  if (subtype === "wallet") return "wallet";
  return "bank";
}

export const accountsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.archived, false)))
      .orderBy(accounts.createdAt);
  }),

  listWithBalances: protectedProcedure
    .input(
      z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const base = getBaseCurrency();
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const targetMonth = input?.month || getAccountingMonthKey(new Date(), paydayDay);
      const nextMonth = offsetMonthKey(targetMonth, 1);

      const [rows, rates, meta] = await Promise.all([
        getAccountBalances(ctx.db, ctx.user.id, input?.month, paydayDay),
        latestFxRates(ctx.db),
        ctx.db
          .select({
            id: accounts.id,
            loanRateAnnual: accounts.loanRateAnnual,
            loanTermMonths: accounts.loanTermMonths,
            loanStartDate: accounts.loanStartDate,
            openingBalanceMinor: accounts.openingBalanceMinor,
            parentId: accounts.parentId,
            bankCode: accounts.bankCode,
            accountNumber: accounts.accountNumber,
            billingDay: accounts.billingDay,
            repaymentDay: accounts.repaymentDay,
            balanceUpdatedAt: accounts.balanceUpdatedAt,
            archived: accounts.archived,
            createdAt: accounts.createdAt,
            cardNumber: accounts.cardNumber,
            cardExpiry: accounts.cardExpiry,
            cardBrand: accounts.cardBrand,
            excludeFromNetWorth: accounts.excludeFromNetWorth,
          })
          .from(accounts)
          .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.archived, false))),
      ]);

      // Compute per-credit-card current statement & next unbilled breakdown (including multi-card last4 digits)
      const creditIds = rows.filter((r) => r.type === "credit").map((r) => r.accountId);
      const creditSummaryByAcc = new Map<
        string,
        {
          statementBillMinor: bigint;
          unbilledNextMinor: bigint;
          cardBreakdown: { last4: string; statementMinor: bigint; unbilledMinor: bigint }[];
        }
      >();

      if (creditIds.length > 0) {
        const creditTxs = await ctx.db
          .select({
            accountId: transactions.accountId,
            type: transactions.type,
            amountMinor: transactions.amountMinor,
            occurredAt: transactions.occurredAt,
            statementMonth: transactions.statementMonth,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              inArray(transactions.accountId, creditIds),
              buildMonthRangeTxFilter(targetMonth, nextMonth, paydayDay)
            )
          );

        for (const cid of creditIds) {
          const cardMeta = meta.find((m) => m.id === cid);
          const defaultLast4 = cardMeta?.cardNumber ? cardMeta.cardNumber.slice(-4) : "";
          const acctTxs = creditTxs.filter((t) => t.accountId === cid);

          let statementBillMinor = 0n;
          let unbilledNextMinor = 0n;
          const byLast4 = new Map<string, { statementMinor: bigint; unbilledMinor: bigint }>();

          for (const t of acctTxs) {
            const signed = t.type === "expense" ? t.amountMinor : t.type === "income" ? -t.amountMinor : 0n;
            const effMonth = resolveTxStatementMonth(t.occurredAt, t.statementMonth, cardMeta?.billingDay, paydayDay);
            const last4 = extractCardDigits(t.statementSummary ?? t.note) || defaultLast4 || "主卡";

            if (effMonth === targetMonth) {
              statementBillMinor += signed;
              const cur = byLast4.get(last4) ?? { statementMinor: 0n, unbilledMinor: 0n };
              cur.statementMinor += signed;
              byLast4.set(last4, cur);
            } else if (effMonth === nextMonth) {
              unbilledNextMinor += signed;
              const cur = byLast4.get(last4) ?? { statementMinor: 0n, unbilledMinor: 0n };
              cur.unbilledMinor += signed;
              byLast4.set(last4, cur);
            }
          }

          const cardBreakdown = Array.from(byLast4.entries())
            .map(([last4, vals]) => ({ last4, ...vals }))
            .sort((a, b) => (b.statementMinor > a.statementMinor ? 1 : -1));

          creditSummaryByAcc.set(cid, {
            statementBillMinor,
            unbilledNextMinor,
            cardBreakdown,
          });
        }
      }

      const defaultBrokerId =
        rows.find((r) => r.type === "broker" || r.name.includes("GSU"))?.accountId ?? null;
      const rsuVal = await getVestedRsuValuation(ctx.db, ctx.user.id, {
        defaultBrokerAccountId: defaultBrokerId,
        toBase: (minor, cur) => toBaseMinor(minor, cur, base, rates),
      });

      const metaById = new Map(meta.map((m) => [m.id, m]));
      return rows.map((row) => {
        const m = metaById.get(row.accountId);
        const creditInfo = creditSummaryByAcc.get(row.accountId);
        const rsuInfo = rsuVal.byBrokerAccountId.get(row.accountId);
        const balanceBaseMinor =
          toBaseMinor(row.balanceMinor, row.currency, base, rates) + (rsuInfo?.baseMinor ?? 0n);
        return {
          ...row,
          ...m,
          balanceBaseMinor,
          baseCurrency: base,
          statementBillMinor: creditInfo?.statementBillMinor ?? 0n,
          unbilledNextMinor: creditInfo?.unbilledNextMinor ?? 0n,
          cardBreakdown: creditInfo?.cardBreakdown ?? [],
          vestedRsuShares: rsuInfo?.heldShares ?? 0,
          vestedRsuSymbol: rsuInfo?.symbol ?? null,
          vestedRsuValueBaseMinor: rsuInfo?.baseMinor ?? 0n,
        };
      });
    }),

  activeFxRates: protectedProcedure.query(async ({ ctx }) => {
    const base = getBaseCurrency();
    const rates = await latestFxRates(ctx.db);

    const result: { currency: string; rate: number }[] = [];
    for (const cur of ["USD"]) {
      if (cur === base) continue;
      const rateStr = fxRateToBase(cur, base, rates);
      if (rateStr) {
        result.push({
          currency: cur,
          rate: Number(rateStr),
        });
      }
    }
    return {
      base,
      rates: result,
    };
  }),

  monthlySettlementPreview: protectedProcedure
    .input(z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }))
    .query(async ({ ctx, input }) => {
      const now = new Date();
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const [userAccounts, monthTxs, confirmationRow] = await Promise.all([
        ctx.db
          .select()
          .from(accounts)
          .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.archived, false)))
          .orderBy(accounts.createdAt),
        ctx.db
          .select()
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              buildMonthTxFilter(input.month, paydayDay),
              ne(transactions.source, "reconciliation"),
            ),
          ),
        ctx.db
          .select()
          .from(monthConfirmations)
          .where(
            and(
              eq(monthConfirmations.userId, ctx.user.id),
              eq(monthConfirmations.month, input.month),
            ),
          )
          .limit(1),
      ]);

      const assetAccounts = userAccounts.filter((a) => ["bank", "cash"].includes(a.type));
      const creditAccounts = userAccounts.filter((a) => a.type === "credit");

      // Fetch direct bank/cash transactions strictly after each account's earliest balanceUpdatedAt (up to now)
      const earliestAnchor = assetAccounts.reduce<Date | null>((min, a) => {
        if (!a.balanceUpdatedAt) return min;
        return !min || a.balanceUpdatedAt < min ? a.balanceUpdatedAt : min;
      }, null);

      const sinceAnchorTxs = earliestAnchor
        ? await ctx.db
            .select({
              id: transactions.id,
              type: transactions.type,
              amountMinor: transactions.amountMinor,
              transferAmountMinor: transactions.transferAmountMinor,
              accountId: transactions.accountId,
              transferAccountId: transactions.transferAccountId,
              occurredAt: transactions.occurredAt,
              source: transactions.source,
            })
            .from(transactions)
            .where(
              and(
                eq(transactions.userId, ctx.user.id),
                isNull(transactions.deletedAt),
                ne(transactions.source, "reconciliation"),
                gt(transactions.occurredAt, earliestAnchor),
                lte(transactions.occurredAt, now),
              ),
            )
        : [];

      // Informational credit card bills in this month (NOT subtracted from bank balance since unpaid cards haven't left bank yet)
      const creditBillByCardId = new Map<string, bigint>();
      for (const c of creditAccounts) {
        let sum = 0n;
        for (const t of monthTxs) {
          if (t.accountId === c.id) {
            if (t.type === "expense") sum += t.amountMinor;
            else if (t.type === "income") sum -= t.amountMinor;
          }
        }
        creditBillByCardId.set(c.id, sum > 0n ? sum : 0n);
      }

      const accountRows = assetAccounts.map((acc) => {
        // Direct bank/cash movements strictly AFTER this account's last anchor timestamp (native currency!)
        const anchorTs = acc.balanceUpdatedAt ? acc.balanceUpdatedAt.getTime() : now.getTime();
        let sinceIncomeMinor = 0n;
        let sinceOutflowMinor = 0n;

        for (const t of sinceAnchorTxs) {
          const tMs = t.occurredAt instanceof Date ? t.occurredAt.getTime() : new Date(t.occurredAt).getTime();
          if (tMs <= anchorTs) continue;
          if (t.accountId === acc.id) {
            if (t.type === "income") sinceIncomeMinor += t.amountMinor;
            else if (t.type === "expense") sinceOutflowMinor += t.amountMinor;
            else if (t.type === "transfer") sinceOutflowMinor += t.amountMinor;
          }
          if (t.transferAccountId === acc.id && t.type === "transfer") {
            sinceIncomeMinor += t.transferAmountMinor ?? t.amountMinor;
          }
        }

        // Linked credit cards (for informational display only — NOT subtracted from expected current bank balance)
        const linkedCards = creditAccounts.filter(
          (c) =>
            c.currency === acc.currency &&
            (c.parentId === acc.id || (!c.parentId && c.name.includes(acc.name))),
        );
        const linkedCreditBillMinor = linkedCards.reduce(
          (s, c) => s + (creditBillByCardId.get(c.id) ?? 0n),
          0n,
        );

        const currentBalanceMinor = acc.openingBalanceMinor;
        const netChangeMinor = sinceIncomeMinor - sinceOutflowMinor;
        const projectedEndingMinor = currentBalanceMinor + netChangeMinor;

        return {
          accountId: acc.id,
          name: acc.name,
          type: acc.type,
          currency: acc.currency,
          balanceUpdatedAt: acc.balanceUpdatedAt ? acc.balanceUpdatedAt.toISOString() : null,
          currentBalanceMinor,
          directIncomeMinor: sinceIncomeMinor,
          directExpenseMinor: sinceOutflowMinor,
          linkedCreditBillMinor,
          loanTransferMinor: 0n,
          netChangeMinor,
          projectedEndingMinor,
        };
      });

      const totalIncomeMinor = monthTxs
        .filter((t) => t.type === "income")
        .reduce((s, t) => s + t.amountMinor, 0n);
      const totalExpenseMinor = monthTxs
        .filter((t) => t.type === "expense")
        .reduce((s, t) => s + t.amountMinor, 0n);
      const totalCreditBillMinor = Array.from(creditBillByCardId.values()).reduce(
        (s, v) => s + v,
        0n,
      );

      return {
        month: input.month,
        isConfirmed: Boolean(confirmationRow[0]?.confirmed),
        confirmedAt: confirmationRow[0]?.confirmedAt ?? null,
        note: confirmationRow[0]?.note ?? null,
        totalIncomeMinor,
        totalExpenseMinor,
        totalCreditBillMinor,
        accountRows,
      };
    }),

  confirmMonthlySettlement: protectedProcedure
    .input(
      z.object({
        month: z.string().regex(/^\d{4}-\d{2}$/),
        updates: z.array(
          z.object({
            accountId: z.string().uuid(),
            newBalance: signedDecimal,
          }),
        ),
        autoAdjust: z.boolean().optional().default(true),
        note: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const now = new Date();
      let adjustedCount = 0;

      await ctx.db.transaction(async (tx) => {
        for (const u of input.updates) {
          const [acct] = await tx
            .select()
            .from(accounts)
            .where(and(eq(accounts.id, u.accountId), eq(accounts.userId, ctx.user.id)))
            .limit(1);
          if (!acct) continue;

          const newBalMinor = fromDecimal(u.newBalance, acct.currency).amount;

          // Compute expected current balance from last anchor + direct movements since anchor
          let expectedMinor = acct.openingBalanceMinor;
          if (acct.balanceUpdatedAt) {
            const sinceTxs = await tx
              .select({
                type: transactions.type,
                amountMinor: transactions.amountMinor,
                transferAmountMinor: transactions.transferAmountMinor,
                accountId: transactions.accountId,
                transferAccountId: transactions.transferAccountId,
              })
              .from(transactions)
              .where(
                and(
                  eq(transactions.userId, ctx.user.id),
                  isNull(transactions.deletedAt),
                  ne(transactions.source, "reconciliation"),
                  gt(transactions.occurredAt, acct.balanceUpdatedAt),
                  lte(transactions.occurredAt, now),
                  or(
                    eq(transactions.accountId, acct.id),
                    eq(transactions.transferAccountId, acct.id),
                  ),
                ),
              );
            for (const t of sinceTxs) {
              if (t.accountId === acct.id) {
                if (t.type === "income") expectedMinor += t.amountMinor;
                else if (t.type === "expense" || t.type === "transfer") expectedMinor -= t.amountMinor;
              }
              if (t.transferAccountId === acct.id && t.type === "transfer") {
                expectedMinor += t.transferAmountMinor ?? t.amountMinor;
              }
            }
          }

          const diffMinor = newBalMinor - expectedMinor;
          if (diffMinor !== 0n) {
            adjustedCount += 1;
            const absDiff = diffMinor > 0n ? diffMinor : -diffMinor;
            await tx.insert(transactions).values({
              userId: ctx.user.id,
              type: diffMinor > 0n ? "income" : "expense",
              amountMinor: absDiff,
              currency: acct.currency,
              accountId: acct.id,
              categoryId: null,
              occurredAt: now,
              source: "reconciliation",
              note: `[LEDGER_ADJ] 月結餘額對帳校正（${diffMinor > 0n ? "+" : "−"}${toDecimalString({ amount: absDiff, currency: acct.currency })} ${acct.currency}，不計入預算與所得稅）`,
            });
          }

          // Preserve immutable openingBalanceMinor; only refresh balanceUpdatedAt timestamp (T3-5)
          await tx
            .update(accounts)
            .set({
              balanceUpdatedAt: now,
            })
            .where(eq(accounts.id, acct.id));
        }

      // Mark credit card transactions for this settled month (including rows without explicit statementMonth) as paid
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const userCredits = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.type, "credit")));
      if (userCredits.length > 0) {
        await tx
          .update(transactions)
          .set({ isPaid: true })
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              inArray(transactions.accountId, userCredits.map((c) => c.id)),
              or(
                lte(transactions.statementMonth, input.month),
                buildMonthTxFilter(input.month, paydayDay),
              ),
            ),
          );
      }

      const [existing] = await tx
          .select()
          .from(monthConfirmations)
          .where(
            and(
              eq(monthConfirmations.userId, ctx.user.id),
              eq(monthConfirmations.month, input.month)
            )
          )
          .limit(1);

        if (existing) {
          await tx
            .update(monthConfirmations)
            .set({
              confirmed: true,
              confirmedAt: new Date(),
              note: input.note ?? existing.note,
            })
            .where(eq(monthConfirmations.id, existing.id));
        } else {
          await tx.insert(monthConfirmations).values({
            userId: ctx.user.id,
            month: input.month,
            confirmed: true,
            confirmedAt: new Date(),
            note: input.note ?? `${input.month} 月底結算確認並更新帳戶餘額`,
          });
        }
      });

      return { ok: true };
    }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80),
        side: accountSide,
        subtype: z.string().optional(),
        type: z.enum(ACCOUNT_TYPES).optional(),
        currency: z.string().length(3),
        openingBalance: decimal.optional(),
        loanRateAnnual: decimal.optional(),
        loanTermMonths: z.number().int().min(1).max(600).optional(),
        loanStartDate: isoDate,
        parentId: z.string().uuid().optional().nullable(),
        bankCode: z.string().optional().nullable(),
        accountNumber: z.string().optional().nullable(),
        billingDay: z.number().int().min(1).max(31).optional().nullable(),
        repaymentDay: z.number().int().min(1).max(31).optional().nullable(),
        cardNumber: z.string().optional().nullable(),
        cardExpiry: z.string().optional().nullable(),
        cardBrand: z.string().optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const currency = input.currency.toUpperCase();
      const openingBalanceMinor = input.openingBalance
        ? fromDecimal(input.openingBalance, currency).amount
        : 0n;
      const type = input.type ?? typeForSide(input.side, input.subtype);

      const [created] = await ctx.db
        .insert(accounts)
        .values({
          userId: ctx.user.id,
          name: input.name,
          type,
          currency,
          openingBalanceMinor,
          loanRateAnnual: input.loanRateAnnual,
          loanTermMonths: input.loanTermMonths,
          loanStartDate: input.loanStartDate,
          parentId: input.parentId || null,
          bankCode: input.bankCode || null,
          accountNumber: input.accountNumber || null,
          billingDay: input.billingDay || null,
          repaymentDay: input.repaymentDay || null,
          cardNumber: input.cardNumber || null,
          cardExpiry: input.cardExpiry || null,
          cardBrand: input.cardBrand || null,
        })
        .returning();
      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(80).optional(),
        openingBalance: decimal.optional(),
        loanRateAnnual: decimal.optional().nullable(),
        loanTermMonths: z.number().int().min(1).max(600).optional().nullable(),
        loanStartDate: isoDate.nullable(),
        parentId: z.string().uuid().optional().nullable(),
        bankCode: z.string().optional().nullable(),
        accountNumber: z.string().optional().nullable(),
        billingDay: z.number().int().min(1).max(31).optional().nullable(),
        repaymentDay: z.number().int().min(1).max(31).optional().nullable(),
        type: z.enum(ACCOUNT_TYPES).optional(),
        cardNumber: z.string().optional().nullable(),
        cardExpiry: z.string().optional().nullable(),
        cardBrand: z.string().optional().nullable(),
        excludeFromNetWorth: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.id), eq(accounts.userId, ctx.user.id)))
        .limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });

      const openingBalanceMinor =
        input.openingBalance !== undefined
          ? fromDecimal(input.openingBalance, existing.currency).amount
          : existing.openingBalanceMinor;

      if (openingBalanceMinor !== existing.openingBalanceMinor) {
        const [hasTx] = await ctx.db
          .select({ id: transactions.id })
          .from(transactions)
          .where(and(eq(transactions.accountId, existing.id), isNull(transactions.deletedAt)))
          .limit(1);
        if (hasTx) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "此帳戶已有交易紀錄，禁止直接覆寫期初餘額；請改用「對帳校正餘額」留存校正分錄。",
          });
        }
      }

      const [updated] = await ctx.db
        .update(accounts)
        .set({
          name: input.name ?? existing.name,
          openingBalanceMinor,
          parentId: input.parentId !== undefined ? input.parentId : existing.parentId,
          loanRateAnnual:
            input.loanRateAnnual === undefined
              ? existing.loanRateAnnual
              : input.loanRateAnnual,
          loanTermMonths:
            input.loanTermMonths === undefined ? existing.loanTermMonths : input.loanTermMonths,
          loanStartDate:
            input.loanStartDate === undefined ? existing.loanStartDate : input.loanStartDate,
          bankCode:
            input.bankCode === undefined ? existing.bankCode : input.bankCode,
          accountNumber:
            input.accountNumber === undefined ? existing.accountNumber : input.accountNumber,
          billingDay:
            input.billingDay === undefined ? existing.billingDay : input.billingDay,
          repaymentDay:
            input.repaymentDay === undefined ? existing.repaymentDay : input.repaymentDay,
          type:
            input.type === undefined ? existing.type : input.type,
          balanceUpdatedAt: input.openingBalance !== undefined ? new Date() : undefined,
          cardNumber:
            input.cardNumber === undefined ? existing.cardNumber : input.cardNumber,
          cardExpiry:
            input.cardExpiry === undefined ? existing.cardExpiry : input.cardExpiry,
          cardBrand:
            input.cardBrand === undefined ? existing.cardBrand : input.cardBrand,
          excludeFromNetWorth:
            input.excludeFromNetWorth === undefined ? existing.excludeFromNetWorth : input.excludeFromNetWorth,
        })
        .where(eq(accounts.id, input.id))
        .returning();
      return updated;
    }),

  /** Reconcile: adjust an account's current balance via an immutable reconciliation entry (never overwrites openingBalanceMinor). */
  setBalance: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        balance: signedDecimal,
        prevBalance: signedDecimal.optional(),
        reason: z.string().max(200).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (dbTx) => {
        const [existing] = await dbTx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, input.id), eq(accounts.userId, ctx.user.id)))
          .for("update")
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });

        const balances = await getAccountBalances(dbTx as unknown as typeof ctx.db, ctx.user.id);
        const current = balances.find((b) => b.accountId === input.id);
        const currentMinor = current?.balanceMinor ?? existing.openingBalanceMinor;

        if (input.prevBalance !== undefined) {
          const expectedMinor = fromDecimal(input.prevBalance, existing.currency).amount;
          if (currentMinor !== expectedMinor) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "對帳衝突：帳戶餘額在此期間已被其他操作變動，請重新整理頁面再試。",
            });
          }
        }

        const targetMinor = fromDecimal(input.balance, existing.currency).amount;
        const deltaMinor = targetMinor - currentMinor;
        const now = new Date();
        const reason = input.reason?.trim() || "網銀餘額對帳校正";

        if (deltaMinor !== 0n) {
          const absDelta = deltaMinor > 0n ? deltaMinor : -deltaMinor;
          const deltaStr = `${deltaMinor > 0n ? "+" : "−"}${toDecimalString({ amount: absDelta, currency: existing.currency })} ${existing.currency}`;
          await dbTx.insert(transactions).values({
            userId: ctx.user.id,
            type: deltaMinor > 0n ? "income" : "expense",
            amountMinor: absDelta,
            currency: existing.currency,
            accountId: existing.id,
            categoryId: null,
            occurredAt: now,
            source: "reconciliation",
            note: `[LEDGER_ADJ] ${reason}（${deltaStr}，不計入預算與所得稅）`,
          });

          await dbTx.insert(auditLog).values({
            userId: ctx.user.id,
            action: "reconcile_balance",
            entity: "account",
            summary: `${existing.name} 餘額校正 ${deltaStr}（${reason}）`,
          });
        }

        const [updated] = await dbTx
          .update(accounts)
          .set({ balanceUpdatedAt: now })
          .where(eq(accounts.id, input.id))
          .returning();
        return updated;
      });
    }),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(accounts)
        .set({ archived: true })
        .where(and(eq(accounts.id, input.id), eq(accounts.userId, ctx.user.id)))
        .returning();
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });

      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "archive",
        entity: "account",
        summary: updated.name,
      });
      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(accounts)
        .where(and(eq(accounts.id, input.id), eq(accounts.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });

      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "delete",
        entity: "account",
        summary: deleted.name,
      });
      return deleted;
    }),

  creditCardBilling: protectedProcedure
    .input(z.object({ accountId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [acct] = await ctx.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .limit(1);

      if (!acct || acct.type !== "credit") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "非信用卡帳戶" });
      }

      const billingDay = acct.billingDay ?? 10;
      const repaymentDay = acct.repaymentDay ?? 25;

      const remainingInstallmentMinor = 0n;

      const txs = await ctx.db
        .select({
          id: transactions.id,
          type: transactions.type,
          amountMinor: transactions.amountMinor,
          currency: transactions.currency,
          occurredAt: transactions.occurredAt,
          statementSummary: transactions.statementSummary,
          note: transactions.note,
          categoryId: transactions.categoryId,
          categoryName: categories.name,
          isPaid: transactions.isPaid,
          statementMonth: transactions.statementMonth,
        })
        .from(transactions)
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
            eq(transactions.accountId, input.accountId),
          ),
        )
        .orderBy(desc(transactions.occurredAt));

      const incomingTransfers = await ctx.db
        .select({
          id: transactions.id,
          amountMinor: transactions.amountMinor,
          transferAmountMinor: transactions.transferAmountMinor,
          occurredAt: transactions.occurredAt,
          statementSummary: transactions.statementSummary,
          note: transactions.note,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
            eq(transactions.transferAccountId, input.accountId),
            eq(transactions.type, "transfer"),
          ),
        )
        .orderBy(desc(transactions.occurredAt));

      const breakdown = computeCreditCardBillingBreakdown({
        billingDay,
        repaymentDay,
        txs,
        incomingTransfers,
      });

      const {
        cycles,
        unbilledTxs,
        currentStatementTxs,
        pastStatementTxs,
        unbilledExpenses,
        currentStatementExpenses,
        pastStatementExpenses,
        statementDueMinor,
        currentOutstandingMinor: computedOutstandingMinor,
      } = breakdown;

      return {
        billingDay: cycles.billingDay,
        repaymentDay: cycles.repaymentDay,
        currentOutstandingMinor: computedOutstandingMinor,
        unbilledMinor: unbilledExpenses,
        installmentRemainingMinor: remainingInstallmentMinor,
        unbilled: {
          cycleStart: getTaipeiDateIso(cycles.unbilledCycleStart),
          totalMinor: unbilledExpenses,
          transactions: unbilledTxs,
        },
        currentStatement: {
          statementName: `${cycles.currentStatementMonthKey.replace("-", "/")} 號帳單`,
          cycleStart: getTaipeiDateIso(cycles.currentCycleStart),
          cycleEnd: getTaipeiDateIso(cycles.latestBillingDate),
          dueDate: getTaipeiDateIso(cycles.currentDueDate),
          totalMinor: currentStatementExpenses,
          dueMinor: statementDueMinor,
          isSettled: statementDueMinor === 0n,
          transactions: currentStatementTxs,
        },
        pastStatements: [
          {
            statementName: `${cycles.previousStatementMonthKey.replace("-", "/")} 號帳單`,
            cycleStart: getTaipeiDateIso(cycles.pastCycleStart),
            cycleEnd: getTaipeiDateIso(cycles.previousBillingDate),
            dueDate: getTaipeiDateIso(cycles.pastDueDate),
            totalMinor: pastStatementExpenses,
            transactions: pastStatementTxs,
          },
        ],
      };
    }),
});
