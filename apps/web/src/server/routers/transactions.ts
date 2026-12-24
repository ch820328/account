import {
  accounts,
  auditLog,
  categories,
  monthConfirmations,
  tags,
  transactions,
  transactionSplits,
  transactionTags,
  TRANSACTION_TYPES,
  attachments,
  einvoices,
  type EinvoiceLineItem,
  ACCOUNT_TYPES,
} from "@acc/db";
import {
  buildMonthTxFilter,
  categoryExpenseTotals,
  fxRateToBase,
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getBaseCurrency,
  getTaipeiDateIso,
  getUserPaydayDay,
  incomeExpenseTrend,
  latestFxRates,
  monthCategoryTotals,
  monthlyBreakdown,
  annualBreakdown,
  monthlyHistory,
  offsetMonthKey,
  toBaseMinor,
  upcomingScheduled,
} from "@acc/core";
import { fromDecimal, toDecimalString } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { type SQL, and, asc, desc, eq, gte, ilike, lt, lte, or, inArray, notInArray, ne, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

import { assertMonthNotLocked } from "./month-lock";
import { decimalSchema as decimal, monthKeySchema } from "./shared";
import { computeAccountFlowSummary } from "./transactions-flow";
import { transactionsMaintenanceProcedures } from "./transactions-maintenance";
import { transactionsReimbursementProcedures } from "./transactions-reimbursements";



export const transactionsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(5000).default(50),
          /**
           * Cursor-based pagination (preferred over offset for large datasets).
           * Pass the `nextCursor` from the previous response to fetch the next page.
           * Encodes the last item's `occurredAt` ISO string and `id`.
           */
          cursor: z
            .object({
              occurredAt: z.string().datetime(),
              id: z.string().uuid(),
            })
            .optional(),
          /** Legacy offset pagination — still supported for backward compat. */
          offset: z.number().int().min(0).default(0),
          type: z.enum(TRANSACTION_TYPES).optional(),
          accountIds: z.union([z.string().uuid(), z.array(z.string().uuid())]).optional(),
          accountTypes: z.array(z.enum(ACCOUNT_TYPES)).optional(),
          excludeAccountTypes: z.array(z.enum(ACCOUNT_TYPES)).optional(),
          categoryId: z.string().uuid().optional(),
          categoryIds: z.array(z.string().uuid()).optional(),
          tagId: z.string().uuid().optional(),
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          search: z.string().max(100).optional(),
          cashOrAllowanceOnly: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const destAccounts = ctx.db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .as("dest_accounts");
      const fundingAccounts = ctx.db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .as("funding_accounts");

      const conditions: (SQL | undefined)[] = [
        eq(transactions.userId, ctx.user.id),
        isNull(transactions.deletedAt),
      ];
      if (input?.tagId) {
        const taggedRows = await ctx.db
          .select({ transactionId: transactionTags.transactionId })
          .from(transactionTags)
          .where(eq(transactionTags.tagId, input.tagId));
        const taggedIds = taggedRows.map((r) => r.transactionId);
        if (taggedIds.length === 0) {
          return { items: [], nextCursor: undefined, hasMore: false };
        }
        conditions.push(inArray(transactions.id, taggedIds));
      }
      if (input?.type) conditions.push(eq(transactions.type, input.type));
      if (input?.categoryIds && input.categoryIds.length > 0) {
        const childRows = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.userId, ctx.user.id),
              inArray(categories.parentId, input.categoryIds),
            ),
          );
        const expandedIds = Array.from(
          new Set([...input.categoryIds, ...childRows.map((r) => r.id)]),
        );
        conditions.push(inArray(transactions.categoryId, expandedIds));
      } else if (input?.categoryId) {
        const childRows = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.userId, ctx.user.id),
              eq(categories.parentId, input.categoryId),
            ),
          );
        const expandedIds = [input.categoryId, ...childRows.map((r) => r.id)];
        conditions.push(inArray(transactions.categoryId, expandedIds));
      }
      if (input?.accountIds) {
        const ids = (Array.isArray(input.accountIds) ? input.accountIds : [input.accountIds]).filter(Boolean);
        if (ids.length > 0) {
          conditions.push(
            or(
              inArray(transactions.accountId, ids),
              inArray(transactions.transferAccountId, ids),
            ),
          );
        } else {
          conditions.push(sql`1=0`);
        }
      }
      if (input?.accountTypes && input.accountTypes.length > 0) {
        conditions.push(inArray(accounts.type, input.accountTypes));
      }
      if (input?.excludeAccountTypes && input.excludeAccountTypes.length > 0) {
        conditions.push(notInArray(accounts.type, input.excludeAccountTypes));
      }
      if (input?.cashOrAllowanceOnly) {
        conditions.push(eq(transactions.type, "expense"));
        conditions.push(
          or(
            eq(accounts.type, "cash"),
            eq(transactions.expenseScope, "allowance"),
            ilike(categories.name, "%零用%"),
          ),
        );
      }
      if (input?.month) {
        const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
        conditions.push(buildMonthTxFilter(input.month, paydayDay));
      }
      if (input?.search) {
        conditions.push(
          or(
            ilike(transactions.note, `%${input.search}%`),
            ilike(transactions.statementSummary, `%${input.search}%`),
          ),
        );
      }

      // Cursor-based keyset pagination: avoids slow OFFSET scans on large tables.
      // WHERE (occurredAt < cursor.occurredAt)
      //    OR (occurredAt = cursor.occurredAt AND id < cursor.id)
      const cursor = input?.cursor;
      if (cursor) {
        const cursorDate = new Date(cursor.occurredAt);
        conditions.push(
          or(
            lt(transactions.occurredAt, cursorDate),
            and(
              lte(transactions.occurredAt, cursorDate),
              lt(transactions.id, cursor.id),
            ),
          ),
        );
      }

      const limit = input?.limit ?? 50;

      const rows = await ctx.db
        .select({
          id: transactions.id,
          type: transactions.type,
          amountMinor: transactions.amountMinor,
          currency: transactions.currency,
          occurredAt: transactions.occurredAt,
          statementSummary: transactions.statementSummary,
          note: transactions.note,
          source: transactions.source,
          accountId: transactions.accountId,
          accountName: accounts.name,
          accountType: accounts.type,
          transferAccountId: transactions.transferAccountId,
          transferAccountName: destAccounts.name,
          fundingAccountId: transactions.fundingAccountId,
          fundingAccountName: fundingAccounts.name,
          categoryId: transactions.categoryId,
          categoryName: categories.name,
          isPaid: transactions.isPaid,
          reimbursableMinor: transactions.reimbursableMinor,
          reimbursedAt: transactions.reimbursedAt,
          reimbursedTxId: transactions.reimbursedTxId,
          isReimbursement: transactions.isReimbursement,
          expenseScope: transactions.expenseScope,
          statementMonth: transactions.statementMonth,
          loanPaymentScheduleId: transactions.loanPaymentScheduleId,
        })
        .from(transactions)
        .innerJoin(accounts, eq(transactions.accountId, accounts.id))
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .leftJoin(destAccounts, eq(transactions.transferAccountId, destAccounts.id))
        .leftJoin(fundingAccounts, eq(transactions.fundingAccountId, fundingAccounts.id))
        .where(and(...conditions))
        .orderBy(desc(transactions.occurredAt))
        .limit(limit + 1)
        // Offset only used when cursor is not provided (legacy compat)
        .offset(cursor ? 0 : (input?.offset ?? 0));

      let nextCursor: typeof cursor = undefined;
      if (rows.length > limit) {
        const nextItem = rows.pop()!;
        nextCursor = {
          occurredAt: nextItem.occurredAt.toISOString(),
          id: nextItem.id,
        };
      }

      // Batch load attachments, tags, split counts, matched e-invoices, and linked reimbursement income txs
      const txIds = rows.map((r) => r.id);
      const reimbursedTxIds = Array.from(
        new Set(rows.map((r) => r.reimbursedTxId).filter((id): id is string => Boolean(id))),
      );
      const attachmentsMap = new Map<string, { id: string; filename: string; contentType: string; sizeBytes: number }[]>();
      const tagsMap = new Map<string, { id: string; name: string; color: string }[]>();
      const splitCountMap = new Map<string, number>();
      const einvoiceMap = new Map<
        string,
        {
          id: string;
          invoiceNumber: string;
          invoiceDate: string;
          sellerName: string;
          totalAmountMinor: bigint;
          items: EinvoiceLineItem[];
        }
      >();
      const reimbursedTxMap = new Map<
        string,
        {
          id: string;
          occurredAt: Date;
          note: string | null;
          source: string | null;
          amountMinor: bigint;
          currency: string;
        }
      >();

      if (txIds.length > 0) {
        const [attRows, tagRows, splitRows, invRows, linkedReimbRows] = await Promise.all([
          ctx.db
            .select({
              id: attachments.id,
              transactionId: attachments.transactionId,
              filename: attachments.filename,
              contentType: attachments.contentType,
              sizeBytes: attachments.sizeBytes,
            })
            .from(attachments)
            .where(and(eq(attachments.userId, ctx.user.id), inArray(attachments.transactionId, txIds))),
          ctx.db
            .select({
              transactionId: transactionTags.transactionId,
              id: tags.id,
              name: tags.name,
              color: tags.color,
            })
            .from(transactionTags)
            .innerJoin(tags, eq(transactionTags.tagId, tags.id))
            .where(and(eq(tags.userId, ctx.user.id), inArray(transactionTags.transactionId, txIds))),
          ctx.db
            .select({
              transactionId: transactionSplits.transactionId,
              cnt: sql<number>`count(*)::int`,
            })
            .from(transactionSplits)
            .where(inArray(transactionSplits.transactionId, txIds))
            .groupBy(transactionSplits.transactionId),
          ctx.db
            .select({
              id: einvoices.id,
              matchedTransactionId: einvoices.matchedTransactionId,
              invoiceNumber: einvoices.invoiceNumber,
              invoiceDate: einvoices.invoiceDate,
              sellerName: einvoices.sellerName,
              totalAmountMinor: einvoices.totalAmountMinor,
              items: einvoices.items,
            })
            .from(einvoices)
            .where(and(eq(einvoices.userId, ctx.user.id), inArray(einvoices.matchedTransactionId, txIds))),
          reimbursedTxIds.length > 0
            ? ctx.db
                .select({
                  id: transactions.id,
                  occurredAt: transactions.occurredAt,
                  note: transactions.note,
                  source: transactions.source,
                  amountMinor: transactions.amountMinor,
                  currency: transactions.currency,
                })
                .from(transactions)
                .where(
                  and(
                    eq(transactions.userId, ctx.user.id),
                    isNull(transactions.deletedAt),
                    inArray(transactions.id, reimbursedTxIds),
                  ),
                )
            : Promise.resolve([]),
        ]);

        for (const att of attRows) {
          if (!att.transactionId) continue;
          const list = attachmentsMap.get(att.transactionId) ?? [];
          list.push({
            id: att.id,
            filename: att.filename,
            contentType: att.contentType,
            sizeBytes: att.sizeBytes,
          });
          attachmentsMap.set(att.transactionId, list);
        }
        for (const tg of tagRows) {
          const list = tagsMap.get(tg.transactionId) ?? [];
          list.push({ id: tg.id, name: tg.name, color: tg.color });
          tagsMap.set(tg.transactionId, list);
        }
        for (const sp of splitRows) {
          splitCountMap.set(sp.transactionId, sp.cnt);
        }
        for (const inv of invRows) {
          if (!inv.matchedTransactionId) continue;
          einvoiceMap.set(inv.matchedTransactionId, {
            id: inv.id,
            invoiceNumber: inv.invoiceNumber,
            invoiceDate: inv.invoiceDate,
            sellerName: inv.sellerName,
            totalAmountMinor: inv.totalAmountMinor,
            items: (inv.items as EinvoiceLineItem[]) ?? [],
          });
        }
        for (const rt of linkedReimbRows) {
          reimbursedTxMap.set(rt.id, rt);
        }
      }

      const itemsWithAttachments = rows.map((r) => ({
        ...r,
        attachments: attachmentsMap.get(r.id) ?? [],
        tags: tagsMap.get(r.id) ?? [],
        splitCount: splitCountMap.get(r.id) ?? 0,
        einvoice: einvoiceMap.get(r.id) ?? null,
        reimbursedTx: r.reimbursedTxId ? (reimbursedTxMap.get(r.reimbursedTxId) ?? null) : null,
      }));

      return { items: itemsWithAttachments, nextCursor, hasMore: Boolean(nextCursor) };
    }),

  create: protectedProcedure
    .input(
      z
        .object({
          accountId: z.string().uuid(),
          categoryId: z.string().uuid().optional(),
          type: z.enum(TRANSACTION_TYPES),
          amount: decimal,
          currency: z.string().length(3).optional(),
          occurredAt: z.date().optional(),
          note: z.string().max(500).optional(),
          transferAccountId: z.string().uuid().optional(),
          transferAmount: z.string().regex(/^\d+(\.\d+)?$/).optional(),
          statementMonth: z.string().regex(/^\d{4}-\d{2}$/).optional().nullable(),
          reimbursableAmount: decimal.optional().nullable(),
          isReimbursement: z.boolean().optional(),
          expenseScope: z.enum(["allowance", "category"]).nullable().optional(),
        })
        .refine(
          (v) => v.type !== "transfer" || (v.transferAccountId && v.transferAccountId !== v.accountId),
          { message: "轉帳需選擇不同的入帳帳戶" },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      const [acct] = await ctx.db
        .select()
        .from(accounts)
        .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
        .limit(1);
      if (!acct) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });

      let destAccount: typeof acct | undefined = undefined;

      if (input.type === "transfer") {
        if (!input.transferAccountId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "請選擇入帳帳戶" });
        }
        const [dest] = await ctx.db
          .select()
          .from(accounts)
          .where(
            and(eq(accounts.id, input.transferAccountId), eq(accounts.userId, ctx.user.id)),
          )
          .limit(1);
        if (!dest) throw new TRPCError({ code: "NOT_FOUND", message: "找不到入帳帳戶" });
        destAccount = dest;
      }

      const currency = (input.currency ?? acct.currency).toUpperCase();
      const { amount } = fromDecimal(input.amount, currency);

      let transferAmountMinor: bigint | undefined = undefined;
      if (input.type === "transfer" && destAccount) {
        if (input.transferAmount) {
          transferAmountMinor = fromDecimal(input.transferAmount, destAccount.currency).amount;
        } else if (currency !== destAccount.currency) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: `轉出帳戶幣別 (${currency}) 與轉入帳戶幣別 (${destAccount.currency}) 不同，請明確輸入入帳金額`,
          });
        } else {
          // Same currency fallback to exact source amount
          transferAmountMinor = amount;
        }
      }

      const reimbursableMinorRaw =
        input.type === "expense" && input.reimbursableAmount
          ? fromDecimal(input.reimbursableAmount, currency).amount
          : null;
      const reimbursableMinor =
        reimbursableMinorRaw && reimbursableMinorRaw > 0n
          ? reimbursableMinorRaw > amount
            ? amount
            : reimbursableMinorRaw
          : null;

      const occurredAt = input.occurredAt ?? new Date();
      await assertMonthNotLocked(ctx.db, ctx.user.id, occurredAt, input.statementMonth ?? null);
      const baseCurrency = getBaseCurrency().toUpperCase();
      let snapshotFxRate: string | null = null;
      if (currency !== baseCurrency) {
        const ratesAtTx = await latestFxRates(ctx.db, occurredAt);
        snapshotFxRate = fxRateToBase(currency, baseCurrency, ratesAtTx);
      }

      const [created] = await ctx.db
        .insert(transactions)
        .values({
          userId: ctx.user.id,
          accountId: input.accountId,
          transferAccountId: input.type === "transfer" ? input.transferAccountId : undefined,
          categoryId: input.type === "transfer" ? undefined : input.categoryId,
          type: input.type,
          amountMinor: amount,
          transferAmountMinor: transferAmountMinor,
          currency,
          fxRateToBase: snapshotFxRate,
          occurredAt,
          note: input.note,
          statementMonth: input.statementMonth ?? null,
          reimbursableMinor,
          isReimbursement: input.type === "income" ? Boolean(input.isReimbursement) : false,
          expenseScope: input.type === "expense" ? (input.expenseScope ?? null) : null,
        })
        .returning();
      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        type: z.enum(TRANSACTION_TYPES).optional(),
        amount: decimal.optional(),
        accountId: z.string().uuid().optional(),
        transferAccountId: z.string().uuid().nullable().optional(),
        fundingAccountId: z.string().uuid().nullable().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        occurredAt: z.date().optional(),
        note: z.string().max(500).nullable().optional(),
        statementMonth: z.string().regex(/^\d{4}-\d{2}$/).optional().nullable(),
        reimbursableAmount: decimal.optional().nullable(),
        isReimbursement: z.boolean().optional(),
        expenseScope: z.enum(["allowance", "category"]).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

      // Enforce server-side monthly reconciliation lock on both source and target months (T5-1)
      await assertMonthNotLocked(ctx.db, ctx.user.id, existing.occurredAt, existing.statementMonth);
      const targetOccurredAt = input.occurredAt ?? existing.occurredAt;
      const targetStatementMonth =
        input.statementMonth !== undefined ? input.statementMonth : existing.statementMonth;
      if (
        targetOccurredAt.getTime() !== existing.occurredAt.getTime() ||
        targetStatementMonth !== existing.statementMonth
      ) {
        await assertMonthNotLocked(ctx.db, ctx.user.id, targetOccurredAt, targetStatementMonth);
      }

      if (input.accountId && input.accountId !== existing.accountId) {
        const [acct] = await ctx.db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
          .limit(1);
        if (!acct) throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的帳戶" });
      }

      if (input.transferAccountId && input.transferAccountId !== existing.transferAccountId) {
        const [dest] = await ctx.db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, input.transferAccountId), eq(accounts.userId, ctx.user.id)))
          .limit(1);
        if (!dest) throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的入帳帳戶" });
      }

      if (input.categoryId && input.categoryId !== existing.categoryId) {
        const [cat] = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.id, input.categoryId), eq(categories.userId, ctx.user.id)))
          .limit(1);
        if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的分類" });
      }

      const nextType = input.type ?? existing.type;
      const nextAccountId = input.accountId ?? existing.accountId;

      if (nextType === "transfer") {
        const nextTransferAccId =
          input.transferAccountId !== undefined
            ? input.transferAccountId
            : existing.transferAccountId;
        if (nextTransferAccId && nextTransferAccId === nextAccountId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "轉出與轉入帳戶不能相同" });
        }
      }

      const amountMinor = input.amount
        ? fromDecimal(input.amount, existing.currency).amount
        : existing.amountMinor;

      const nextTransferAccountId =
        nextType === "transfer"
          ? input.transferAccountId !== undefined
            ? input.transferAccountId
            : existing.transferAccountId
          : null;

      const nextTransferAmountMinor =
        nextType === "transfer"
          ? existing.type === "transfer" && !input.amount && existing.transferAmountMinor != null
            ? existing.transferAmountMinor
            : amountMinor
          : null;

      const nextCategoryId =
        nextType === "transfer"
          ? null
          : input.categoryId !== undefined
            ? input.categoryId
            : existing.categoryId;

      let nextReimbursableMinor: bigint | null =
        nextType === "expense" ? existing.reimbursableMinor : null;
      if (input.reimbursableAmount !== undefined) {
        if (nextType !== "expense" || !input.reimbursableAmount) {
          nextReimbursableMinor = null;
        } else {
          const parsed = fromDecimal(input.reimbursableAmount, existing.currency).amount;
          nextReimbursableMinor =
            parsed > 0n ? (parsed > amountMinor ? amountMinor : parsed) : null;
        }
      } else if (nextReimbursableMinor && nextReimbursableMinor > amountMinor) {
        nextReimbursableMinor = amountMinor;
      }

      const nextIsReimbursement =
        nextType === "income"
          ? input.isReimbursement !== undefined
            ? input.isReimbursement
            : existing.isReimbursement
          : false;

      const [updated] = await ctx.db
        .update(transactions)
        .set({
          type: nextType,
          amountMinor,
          accountId: nextAccountId,
          transferAccountId: nextTransferAccountId,
          transferAmountMinor: nextTransferAmountMinor,
          fundingAccountId:
            input.fundingAccountId !== undefined
              ? input.fundingAccountId
              : existing.fundingAccountId,
          categoryId: nextCategoryId,
          occurredAt: input.occurredAt ?? existing.occurredAt,
          note: input.note !== undefined ? input.note : existing.note,
          statementMonth:
            input.statementMonth !== undefined ? input.statementMonth : existing.statementMonth,
          reimbursableMinor: nextReimbursableMinor,
          reimbursedAt: nextReimbursableMinor ? existing.reimbursedAt : null,
          isReimbursement: nextIsReimbursement,
          expenseScope:
            nextType === "expense"
              ? input.expenseScope !== undefined
                ? input.expenseScope
                : existing.expenseScope
              : null,
        })
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      return updated;
    }),

  ...transactionsReimbursementProcedures,

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [candidate] = await ctx.db
        .select({ occurredAt: transactions.occurredAt, statementMonth: transactions.statementMonth })
        .from(transactions)
        .where(
          and(
            eq(transactions.id, input.id),
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
          ),
        )
        .limit(1);
      if (!candidate) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });
      await assertMonthNotLocked(ctx.db, ctx.user.id, candidate.occurredAt, candidate.statementMonth);

      const [deleted] = await ctx.db
        .update(transactions)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(transactions.id, input.id),
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
          ),
        )
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

      const amount = toDecimalString({ amount: deleted.amountMinor, currency: deleted.currency });
      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "delete",
        entity: "transaction",
        summary: `${deleted.type} ${amount} ${deleted.currency}${deleted.note ? ` · ${deleted.note}` : deleted.statementSummary ? ` · ${deleted.statementSummary}` : ""}`,
      });
      return deleted;
    }),

  setPaid: protectedProcedure
    .input(z.object({ id: z.string().uuid(), isPaid: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const [updated] = await ctx.db
        .update(transactions)
        .set({ isPaid: input.isPaid })
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });
      return updated;
    }),

  unpaidCreditCard: protectedProcedure.query(async ({ ctx }) => {
    const destAccounts = ctx.db
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .as("dest_accounts");

    return ctx.db
      .select({
        id: transactions.id,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
        occurredAt: transactions.occurredAt,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
        source: transactions.source,
        accountId: transactions.accountId,
        accountName: accounts.name,
        accountType: accounts.type,
        billingDay: accounts.billingDay,
        transferAccountId: transactions.transferAccountId,
        transferAccountName: destAccounts.name,
        categoryId: transactions.categoryId,
        categoryName: categories.name,
        isPaid: transactions.isPaid,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .leftJoin(destAccounts, eq(transactions.transferAccountId, destAccounts.id))
      .where(
        and(
          eq(transactions.userId, ctx.user.id),
          eq(accounts.type, "credit"),
          eq(transactions.isPaid, false),
          isNull(transactions.deletedAt),
        ),
      )
      .orderBy(desc(transactions.occurredAt));
  }),

  monthlyBreakdown: protectedProcedure
    .input(
      z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          baseCurrency: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return monthlyBreakdown(ctx.db, ctx.user.id, input?.month, input?.baseCurrency);
    }),

  annualBreakdown: protectedProcedure
    .input(
      z
        .object({
          year: z.number().int().min(2000).max(2100).optional(),
          baseCurrency: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return annualBreakdown(ctx.db, ctx.user.id, input?.year, input?.baseCurrency);
    }),

  trend: protectedProcedure
    .input(z.object({ months: z.number().int().min(3).max(36).default(12) }).optional())
    .query(async ({ ctx, input }) => {
      return incomeExpenseTrend(ctx.db, ctx.user.id, input?.months ?? 12);
    }),

  categoryTotals: protectedProcedure
    .input(z.object({ year: z.number().int().min(2000).max(2100).optional() }).optional())
    .query(async ({ ctx, input }) => {
      return categoryExpenseTotals(ctx.db, ctx.user.id, input?.year);
    }),

  history: protectedProcedure.query(async ({ ctx }) => {
    return monthlyHistory(ctx.db, ctx.user.id);
  }),

  upcoming: protectedProcedure
    .input(z.object({ days: z.number().int().min(1).max(365).default(30) }).optional())
    .query(async ({ ctx, input }) => {
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const scheduled = await upcomingScheduled(ctx.db, ctx.user.id, input?.days ?? 30);

      const curAcctMonth = getAccountingMonthKey(new Date(), paydayDay);
      const startObj = getAccountingMonthBounds(curAcctMonth, paydayDay).start;
      const endObj = getAccountingMonthBounds(offsetMonthKey(curAcctMonth, 2), paydayDay).start;

      const pastAutomated = await ctx.db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
            or(
              eq(transactions.source, "recurring"),
              eq(transactions.source, "installment"),
              eq(transactions.source, "loan"),
              eq(transactions.source, "payroll")
            ),
            gte(transactions.occurredAt, startObj),
            lte(transactions.occurredAt, endObj)
          )
        );

      const paidItems = pastAutomated.map((t) => {
        const localDateStr = getTaipeiDateIso(t.occurredAt);

        return {
          date: localDateStr,
          name: t.note || "自動記錄",
          kind: t.type,
          amountMinor: t.amountMinor,
          currency: t.currency,
          sourceAccountId: t.accountId,
          transferAccountId: t.transferAccountId || undefined,
          categoryId: t.categoryId || undefined,
          ruleId: undefined as string | undefined,
          loanScheduleId: t.loanPaymentScheduleId || undefined,
          installmentScheduleId: undefined as string | undefined,
          paid: true,
        };
      });

      const filteredScheduled = scheduled.filter((s) => {
        const sMonth = getAccountingMonthKey(s.date, paydayDay);
        const hasPaid = paidItems.some((p) => {
          const pMonth = getAccountingMonthKey(p.date, paydayDay);
          const kindMatch =
            p.kind === s.kind ||
            (s.kind === "expense" && p.kind === "transfer") ||
            (s.kind === "transfer" && p.kind === "expense");
          const ruleMatch = Boolean(s.ruleId && p.ruleId && s.ruleId === p.ruleId);
          const loanMatch = Boolean(s.loanScheduleId && p.loanScheduleId && s.loanScheduleId === p.loanScheduleId);
          const installmentMatch = Boolean(s.installmentScheduleId && p.installmentScheduleId && s.installmentScheduleId === p.installmentScheduleId);
          const nameMatch = Boolean(s.name && p.name && (s.name === p.name || p.name.startsWith(s.name)));
          return pMonth === sMonth && kindMatch && (ruleMatch || loanMatch || installmentMatch || nameMatch);
        });
        return !hasPaid;
      });

      const allItems = [...filteredScheduled, ...paidItems];
      allItems.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
      return allItems;
    }),

  monthCategories: protectedProcedure
    .input(
      z.object({
        month: z.string().regex(/^\d{4}-\d{2}$/),
        baseCurrency: z.string().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return monthCategoryTotals(ctx.db, ctx.user.id, input.month, input.baseCurrency);
    }),

  monthlySummary: protectedProcedure.query(async ({ ctx }) => {
    const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
    const startOfMonth = getAccountingMonthBounds(getAccountingMonthKey(new Date(), paydayDay), paydayDay).start;

    const rows = await ctx.db
      .select({
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, ctx.user.id),
          isNull(transactions.deletedAt),
          gte(transactions.occurredAt, startOfMonth),
        ),
      );

    const byCurrency = new Map<string, { income: bigint; expense: bigint }>();
    for (const row of rows) {
      const entry = byCurrency.get(row.currency) ?? { income: 0n, expense: 0n };
      if (row.type === "income") entry.income += row.amountMinor;
      else if (row.type === "expense") entry.expense += row.amountMinor;
      byCurrency.set(row.currency, entry);
    }

    return Array.from(byCurrency.entries()).map(([currency, v]) => ({
      currency,
      income: v.income,
      expense: v.expense,
      net: v.income - v.expense,
    }));
  }),

  getMonthConfirmations: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select()
      .from(monthConfirmations)
      .where(eq(monthConfirmations.userId, ctx.user.id));
  }),

  toggleMonthConfirmation: protectedProcedure
    .input(
      z.object({
        month: z.string().regex(/^\d{4}-\d{2}$/),
        confirmed: z.boolean(),
        note: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(monthConfirmations)
        .where(
          and(
            eq(monthConfirmations.userId, ctx.user.id),
            eq(monthConfirmations.month, input.month),
          ),
        );

      if (existing) {
        const [updated] = await ctx.db
          .update(monthConfirmations)
          .set({
            confirmed: input.confirmed,
            confirmedAt: new Date(),
            note: input.note ?? existing.note,
          })
          .where(
            and(
              eq(monthConfirmations.userId, ctx.user.id),
              eq(monthConfirmations.month, input.month),
            ),
          )
          .returning();
        return updated;
      } else {
        const [inserted] = await ctx.db
          .insert(monthConfirmations)
          .values({
            userId: ctx.user.id,
            month: input.month,
            confirmed: input.confirmed,
            confirmedAt: new Date(),
            note: input.note,
          })
          .returning();
        return inserted;
      }
    }),

  getInitialMonth: protectedProcedure.query(async ({ ctx }) => {
    const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
    const currentMonth = getAccountingMonthKey(new Date(), paydayDay);

    const records = await ctx.db
      .select()
      .from(monthConfirmations)
      .where(eq(monthConfirmations.userId, ctx.user.id));

    const confirmedSet = new Set(records.filter((r) => r.confirmed).map((r) => r.month));

    const [firstTx] = await ctx.db
      .select({ occurredAt: transactions.occurredAt })
      .from(transactions)
      .where(and(eq(transactions.userId, ctx.user.id), isNull(transactions.deletedAt)))
      .orderBy(asc(transactions.occurredAt))
      .limit(1);

    let startMonth = currentMonth;
    if (firstTx?.occurredAt) {
      startMonth = getAccountingMonthKey(firstTx.occurredAt, paydayDay);
    }

    const twelveMonthsAgoStr = offsetMonthKey(currentMonth, -11);
    if (startMonth < twelveMonthsAgoStr) {
      startMonth = twelveMonthsAgoStr;
    }

    const monthsToCheck: string[] = [];
    const startParts = startMonth.split("-").map(Number);
    const currParts = currentMonth.split("-").map(Number);
    let y = startParts[0] ?? 2026;
    let m = startParts[1] ?? 1;
    const currY = currParts[0] ?? 2026;
    const currM = currParts[1] ?? 1;

    while (y < currY || (y === currY && m <= currM)) {
      const mStr = `${y}-${String(m).padStart(2, "0")}`;
      monthsToCheck.push(mStr);
      m++;
      if (m > 12) {
        m = 1;
        y = y + 1;
      }
    }

    const unconfirmedMonths: string[] = [];
    for (const mStr of monthsToCheck) {
      if (mStr < currentMonth && !confirmedSet.has(mStr)) {
        unconfirmedMonths.push(mStr);
      }
    }

    const initialMonth = unconfirmedMonths.length > 0 ? unconfirmedMonths[0] : currentMonth;

    return {
      initialMonth,
      currentMonth,
      unconfirmedMonths,
      confirmedMonths: Array.from(confirmedSet),
    };
  }),

  ...transactionsMaintenanceProcedures,

  /**
   * Account-centric 3-column flow summary for a given month:
   * Col 1: Physical mother asset accounts (real bank total = mother + all virtual sub-accounts)
   * Col 2: Virtual sub-accounts / envelopes (real balance, this month's inflow, this month's outflow)
   * Col 3: Root expense categories (mapped via `tx.fundingAccountId ?? (credit ? defaultBank : tx.accountId)`)
   */
  accountFlowSummary: protectedProcedure
    .input(
      z.object({
        month: monthKeySchema,
        baseCurrency: z.string().length(3).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return computeAccountFlowSummary(ctx.db, ctx.user.id, input);
    }),
});
