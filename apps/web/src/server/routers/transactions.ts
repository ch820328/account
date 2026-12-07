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
  ACCOUNT_TYPES,
} from "@acc/db";
import {
  buildMonthTxFilter,
  buildTransactionsCsv,
  categoryExpenseTotals,
  findSameCategoryDuplicateGroups,
  importAccountTransactions,
  incomeExpenseTrend,
  monthCategoryTotals,
  monthlyBreakdown,
  annualBreakdown,
  monthlyHistory,
  upcomingScheduled,
  validateSplitsTotal,
} from "@acc/core";
import { fromDecimal } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { type SQL, and, asc, desc, eq, gte, ilike, isNotNull, lt, lte, or, inArray, notInArray, ne, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

const decimal = z.string().regex(/^\d+(\.\d+)?$/, "金額格式不正確");



export const transactionsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          limit: z.number().int().min(1).max(1000).default(50),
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
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const destAccounts = ctx.db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .as("dest_accounts");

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
        conditions.push(inArray(transactions.categoryId, input.categoryIds));
      } else if (input?.categoryId) {
        conditions.push(eq(transactions.categoryId, input.categoryId));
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
      if (input?.month) {
        conditions.push(buildMonthTxFilter(input.month));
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
          categoryId: transactions.categoryId,
          categoryName: categories.name,
          isPaid: transactions.isPaid,
          statementMonth: transactions.statementMonth,
        })
        .from(transactions)
        .innerJoin(accounts, eq(transactions.accountId, accounts.id))
        .leftJoin(categories, eq(transactions.categoryId, categories.id))
        .leftJoin(destAccounts, eq(transactions.transferAccountId, destAccounts.id))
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

      // Batch load attachments, tags, and split counts for the transactions
      const txIds = rows.map((r) => r.id);
      const attachmentsMap = new Map<string, { id: string; filename: string; contentType: string; sizeBytes: number }[]>();
      const tagsMap = new Map<string, { id: string; name: string; color: string }[]>();
      const splitCountMap = new Map<string, number>();

      if (txIds.length > 0) {
        const [attRows, tagRows, splitRows] = await Promise.all([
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
      }

      const itemsWithAttachments = rows.map((r) => ({
        ...r,
        attachments: attachmentsMap.get(r.id) ?? [],
        tags: tagsMap.get(r.id) ?? [],
        splitCount: splitCountMap.get(r.id) ?? 0,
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
          occurredAt: input.occurredAt ?? new Date(),
          note: input.note,
          statementMonth: input.statementMonth ?? null,
        })
        .returning();
      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        amount: decimal.optional(),
        accountId: z.string().uuid().optional(),
        transferAccountId: z.string().uuid().nullable().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        occurredAt: z.date().optional(),
        note: z.string().max(500).nullable().optional(),
        statementMonth: z.string().regex(/^\d{4}-\d{2}$/).optional().nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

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

      const amountMinor = input.amount
        ? fromDecimal(input.amount, existing.currency).amount
        : existing.amountMinor;

      const [updated] = await ctx.db
        .update(transactions)
        .set({
          amountMinor,
          accountId: input.accountId ?? existing.accountId,
          transferAccountId:
            input.transferAccountId !== undefined
              ? input.transferAccountId
              : existing.transferAccountId,
          categoryId:
            input.categoryId !== undefined
              ? existing.type === "transfer"
                ? null
                : input.categoryId
              : existing.categoryId,
          occurredAt: input.occurredAt ?? existing.occurredAt,
          note: input.note !== undefined ? input.note : existing.note,
          statementMonth:
            input.statementMonth !== undefined ? input.statementMonth : existing.statementMonth,
        })
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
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

      const amount = Math.round(Number(deleted.amountMinor) / 100).toLocaleString();
      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "delete",
        entity: "transaction",
        summary: `${deleted.type} ${amount} ${deleted.currency}${deleted.note ? ` · ${deleted.note}` : deleted.statementSummary ? ` · ${deleted.statementSummary}` : ""}`,
      });
      return deleted;
    }),

  listTrash: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select({
        id: transactions.id,
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
        occurredAt: transactions.occurredAt,
        statementSummary: transactions.statementSummary,
        note: transactions.note,
        deletedAt: transactions.deletedAt,
        accountName: accounts.name,
        categoryName: categories.name,
      })
      .from(transactions)
      .innerJoin(accounts, eq(transactions.accountId, accounts.id))
      .leftJoin(categories, eq(transactions.categoryId, categories.id))
      .where(and(eq(transactions.userId, ctx.user.id), isNotNull(transactions.deletedAt)))
      .orderBy(desc(transactions.deletedAt))
      .limit(100);
  }),

  restore: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [restored] = await ctx.db
        .update(transactions)
        .set({ deletedAt: null })
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      if (!restored) throw new TRPCError({ code: "NOT_FOUND", message: "找不到可還原的交易" });
      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "restore",
        entity: "transaction",
        summary: `還原交易 ${Math.round(Number(restored.amountMinor) / 100).toLocaleString()} ${restored.currency}${restored.note ? ` · ${restored.note}` : ""}`,
      });
      return restored;
    }),

  permanentDelete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(transactions)
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });
      return deleted;
    }),

  batchUpdate: protectedProcedure
    .input(
      z.object({
        ids: z.array(z.string().uuid()).min(1).max(500),
        categoryId: z.string().uuid().nullable().optional(),
        accountId: z.string().uuid().optional(),
        isPaid: z.boolean().optional(),
        addTagId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const updatedCount = await ctx.db.transaction(async (dbTx) => {
        const patch: Partial<typeof transactions.$inferInsert> = {};
        if (input.categoryId !== undefined) patch.categoryId = input.categoryId;
        if (input.accountId !== undefined) patch.accountId = input.accountId;
        if (input.isPaid !== undefined) patch.isPaid = input.isPaid;

        let count = input.ids.length;
        if (Object.keys(patch).length > 0) {
          const updated = await dbTx
            .update(transactions)
            .set(patch)
            .where(
              and(
                eq(transactions.userId, ctx.user.id),
                inArray(transactions.id, input.ids),
                isNull(transactions.deletedAt),
              ),
            )
            .returning({ id: transactions.id });
          count = updated.length;
        }

        if (input.addTagId) {
          const ownedTxs = await dbTx
            .select({ id: transactions.id })
            .from(transactions)
            .where(
              and(
                eq(transactions.userId, ctx.user.id),
                inArray(transactions.id, input.ids),
                isNull(transactions.deletedAt),
              ),
            );
          for (const row of ownedTxs) {
            await dbTx
              .insert(transactionTags)
              .values({ transactionId: row.id, tagId: input.addTagId })
              .onConflictDoNothing();
          }
          count = ownedTxs.length;
        }

        await dbTx.insert(auditLog).values({
          userId: ctx.user.id,
          action: "batch_update",
          entity: "transaction",
          summary: `批次更新 ${count} 筆交易`,
        });
        return count;
      });
      return { updatedCount };
    }),

  batchDelete: protectedProcedure
    .input(z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }))
    .mutation(async ({ ctx, input }) => {
      const deleted = await ctx.db
        .update(transactions)
        .set({ deletedAt: new Date() })
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            inArray(transactions.id, input.ids),
            isNull(transactions.deletedAt),
          ),
        )
        .returning({ id: transactions.id });

      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "batch_delete",
        entity: "transaction",
        summary: `批次刪除（移至回收桶）${deleted.length} 筆交易`,
      });
      return { deletedCount: deleted.length };
    }),

  getSplits: protectedProcedure
    .input(z.object({ transactionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [tx] = await ctx.db
        .select({ id: transactions.id, amountMinor: transactions.amountMinor, currency: transactions.currency })
        .from(transactions)
        .where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!tx) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

      const rows = await ctx.db
        .select({
          id: transactionSplits.id,
          categoryId: transactionSplits.categoryId,
          categoryName: categories.name,
          amountMinor: transactionSplits.amountMinor,
          note: transactionSplits.note,
        })
        .from(transactionSplits)
        .leftJoin(categories, eq(transactionSplits.categoryId, categories.id))
        .where(eq(transactionSplits.transactionId, input.transactionId))
        .orderBy(asc(transactionSplits.createdAt));

      return { transaction: tx, splits: rows };
    }),

  setSplits: protectedProcedure
    .input(
      z.object({
        transactionId: z.string().uuid(),
        splits: z.array(
          z.object({
            categoryId: z.string().uuid().nullable(),
            amount: decimal,
            note: z.string().max(200).nullable().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [tx] = await ctx.db
        .select({ id: transactions.id, amountMinor: transactions.amountMinor, currency: transactions.currency })
        .from(transactions)
        .where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!tx) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

      if (input.splits.length === 0) {
        await ctx.db
          .delete(transactionSplits)
          .where(eq(transactionSplits.transactionId, input.transactionId));
        return { count: 0 };
      }

      const normalized = input.splits.map((s) => ({
        categoryId: s.categoryId,
        amountMinor: fromDecimal(s.amount, tx.currency).amount,
        note: s.note?.trim() || null,
      }));
      const valid = validateSplitsTotal(tx.amountMinor, normalized);
      if (!valid.ok) {
        throw new TRPCError({ code: "BAD_REQUEST", message: valid.error });
      }

      await ctx.db.transaction(async (dbTx) => {
        await dbTx
          .delete(transactionSplits)
          .where(eq(transactionSplits.transactionId, input.transactionId));
        await dbTx.insert(transactionSplits).values(
          normalized.map((s) => ({
            transactionId: input.transactionId,
            categoryId: s.categoryId,
            amountMinor: s.amountMinor,
            note: s.note,
          })),
        );
      });
      return { count: normalized.length };
    }),

  exportData: protectedProcedure
    .input(
      z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          type: z.enum(TRANSACTION_TYPES).optional(),
        })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      const destAccounts = ctx.db
        .select({ id: accounts.id, name: accounts.name })
        .from(accounts)
        .as("dest_accounts");

      const conds: (SQL | undefined)[] = [
        eq(transactions.userId, ctx.user.id),
        isNull(transactions.deletedAt),
      ];
      if (input?.month) conds.push(buildMonthTxFilter(input.month));
      if (input?.type) conds.push(eq(transactions.type, input.type));

      const [rows, txTagRows] = await Promise.all([
        ctx.db
          .select({
            id: transactions.id,
            occurredAt: transactions.occurredAt,
            type: transactions.type,
            accountName: accounts.name,
            transferAccountName: destAccounts.name,
            categoryName: categories.name,
            amountMinor: transactions.amountMinor,
            currency: transactions.currency,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            source: transactions.source,
            isPaid: transactions.isPaid,
          })
          .from(transactions)
          .innerJoin(accounts, eq(transactions.accountId, accounts.id))
          .leftJoin(categories, eq(transactions.categoryId, categories.id))
          .leftJoin(destAccounts, eq(transactions.transferAccountId, destAccounts.id))
          .where(and(...conds))
          .orderBy(desc(transactions.occurredAt)),
        ctx.db
          .select({
            transactionId: transactionTags.transactionId,
            name: tags.name,
          })
          .from(transactionTags)
          .innerJoin(tags, eq(transactionTags.tagId, tags.id))
          .where(eq(tags.userId, ctx.user.id)),
      ]);

      const tagMap = new Map<string, string[]>();
      for (const tr of txTagRows) {
        const list = tagMap.get(tr.transactionId) ?? [];
        list.push(`#${tr.name}`);
        tagMap.set(tr.transactionId, list);
      }

      const exportRows = rows.map((r) => ({
        occurredAt: r.occurredAt.toISOString(),
        type: r.type,
        accountName: r.accountName,
        transferAccountName: r.transferAccountName,
        categoryName: r.categoryName,
        amountMinor: r.amountMinor,
        currency: r.currency,
        statementSummary: r.statementSummary,
        note: r.note,
        tags: tagMap.get(r.id) ?? [],
        source: r.source,
        isPaid: r.isPaid,
      }));

      const csv = buildTransactionsCsv(exportRows);
      const json = JSON.stringify(
        exportRows.map((r) => ({ ...r, amountMinor: r.amountMinor.toString() })),
        null,
        2,
      );
      return { count: exportRows.length, csv, json };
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
      const scheduled = await upcomingScheduled(ctx.db, ctx.user.id, input?.days ?? 30);

      const now = new Date();
      const startObj = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0);
      const endObj = new Date(now.getFullYear(), now.getMonth() + 2, 0, 23, 59, 59);

      const pastAutomated = await ctx.db
        .select()
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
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
        const d = t.occurredAt instanceof Date ? t.occurredAt : new Date(t.occurredAt);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        const localDateStr = `${y}-${m}-${day}`;

        return {
          date: localDateStr,
          name: t.note || "自動記錄",
          kind: t.type,
          amountMinor: t.amountMinor,
          currency: t.currency,
          sourceAccountId: t.accountId,
          transferAccountId: t.transferAccountId || undefined,
          categoryId: t.categoryId || undefined,
          ruleId: t.recurringRuleId || undefined,
          loanScheduleId: t.loanPaymentScheduleId || undefined,
          installmentScheduleId: t.installmentScheduleId || undefined,
          paid: true,
        };
      });

      const filteredScheduled = scheduled.filter((s) => {
        const sMonth = s.date.slice(0, 7);
        const hasPaid = paidItems.some((p) => {
          const pMonth = p.date.slice(0, 7);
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
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    const rows = await ctx.db
      .select({
        type: transactions.type,
        amountMinor: transactions.amountMinor,
        currency: transactions.currency,
      })
      .from(transactions)
      .where(
        and(eq(transactions.userId, ctx.user.id), gte(transactions.occurredAt, startOfMonth)),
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
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;

    const records = await ctx.db
      .select()
      .from(monthConfirmations)
      .where(eq(monthConfirmations.userId, ctx.user.id));

    const confirmedSet = new Set(records.filter((r) => r.confirmed).map((r) => r.month));

    const [firstTx] = await ctx.db
      .select({ occurredAt: transactions.occurredAt })
      .from(transactions)
      .where(eq(transactions.userId, ctx.user.id))
      .orderBy(asc(transactions.occurredAt))
      .limit(1);

    let startMonth = currentMonth;
    if (firstTx?.occurredAt) {
      const d = new Date(firstTx.occurredAt);
      startMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    }

    const twelveMonthsAgoDate = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const twelveMonthsAgoStr = `${twelveMonthsAgoDate.getFullYear()}-${String(twelveMonthsAgoDate.getMonth() + 1).padStart(2, "0")}`;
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

  auditDuplicates: protectedProcedure
    .input(
      z
        .object({
          windowDays: z.number().int().min(1).max(180).default(30),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const windowDays = input?.windowDays ?? 30;
      const [rows, allCats] = await Promise.all([
        ctx.db
          .select({
            id: transactions.id,
            type: transactions.type,
            amountMinor: transactions.amountMinor,
            currency: transactions.currency,
            occurredAt: transactions.occurredAt,
            statementMonth: transactions.statementMonth,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            source: transactions.source,
            accountId: transactions.accountId,
            accountName: accounts.name,
            accountType: accounts.type,
            categoryId: transactions.categoryId,
            categoryName: categories.name,
          })
          .from(transactions)
          .innerJoin(accounts, eq(transactions.accountId, accounts.id))
          .leftJoin(categories, eq(transactions.categoryId, categories.id))
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              ne(transactions.source, "payroll"),
              isNull(transactions.deletedAt),
            ),
          ),
        ctx.db
          .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
          .from(categories)
          .where(eq(categories.userId, ctx.user.id)),
      ]);

      const catById = new Map(allCats.map((c) => [c.id, c]));
      const enriched = rows.map((r) => {
        const cat = r.categoryId ? catById.get(r.categoryId) : undefined;
        const parent = cat?.parentId ? catById.get(cat.parentId) : undefined;
        return {
          ...r,
          parentCategoryName: parent?.name ?? null,
        };
      });

      const groups = findSameCategoryDuplicateGroups(enriched, { windowDays });
      const crossAccountGroups = groups.filter((g) => g.isCrossAccount).length;
      const totalSuspiciousTxCount = groups.reduce((s, g) => s + g.items.length, 0);

      return {
        windowDays,
        totalGroups: groups.length,
        crossAccountGroups,
        totalSuspiciousTxCount,
        groups,
      };
    }),

  importCsv: protectedProcedure
    .input(
      z.object({
        accountId: z.string().uuid(),
        isStatement: z.boolean().optional(),
        statementMonth: z.string().regex(/^\d{4}-\d{2}$/).optional().nullable(),
        hasPaymentRow: z.boolean().optional(),
        transactions: z.array(
          z.object({
            occurredAt: z.string(),
            amountMinor: z.string(),
            type: z.enum(["income", "expense", "transfer"]).default("expense"),
            statementSummary: z.string().optional(),
            note: z.string().default(""),
            currency: z.string().default("TWD"),
            statementMonth: z.string().optional().nullable(),
          })
        ),
      })
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await importAccountTransactions(ctx.db, {
          userId: ctx.user.id,
          accountId: input.accountId,
          rows: input.transactions,
          defaultSource: "csv",
          statementMonth: input.isStatement ? (input.statementMonth ?? null) : null,
          settleBeforeStatementMonth: input.statementMonth ?? null,
          markPriorStatementsPaid: Boolean(input.hasPaymentRow),
        });
      } catch (err) {
        if ((err as Error).message === "找不到指定的帳戶") {
          throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的帳戶" });
        }
        throw err;
      }
    }),
});
