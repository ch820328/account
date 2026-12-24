import {
  accounts,
  annualBudgets,
  auditLog,
  categories,
  categoryBudgets,
  einvoices,
  loanPaymentSchedules,
  monthConfirmations,
  rsuGrants,
  tags,
  taxEstimates,
  transactions,
  transactionSplits,
  transactionTags,
  TRANSACTION_TYPES,
} from "@acc/db";
import {
  buildMonthTxFilter,
  buildTransactionsCsv,
  findSameCategoryDuplicateGroups,
  getUserPaydayDay,
  importAccountTransactions,
  validateSplitsTotal,
} from "@acc/core";
import { fromDecimal, toDecimalString } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { type SQL, and, asc, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure } from "../trpc";
import { assertMonthNotLocked } from "./month-lock";
import { decimalSchema as decimal } from "./shared";

/**
 * Trash recovery, batch operations, splits, export, duplicate audit & CSV import
 * procedures merged into `transactionsRouter`.
 */
export const transactionsMaintenanceProcedures = {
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
      const [candidate] = await ctx.db
        .select({ occurredAt: transactions.occurredAt, statementMonth: transactions.statementMonth })
        .from(transactions)
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!candidate) throw new TRPCError({ code: "NOT_FOUND", message: "找不到可還原的交易" });
      await assertMonthNotLocked(ctx.db, ctx.user.id, candidate.occurredAt, candidate.statementMonth);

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
        summary: `還原交易 ${toDecimalString({ amount: restored.amountMinor, currency: restored.currency })} ${restored.currency}${restored.note ? ` · ${restored.note}` : ""}`,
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
      if (input.categoryId) {
        const [cat] = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.id, input.categoryId), eq(categories.userId, ctx.user.id)))
          .limit(1);
        if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "找不到分類" });
      }
      if (input.accountId) {
        const [acc] = await ctx.db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
          .limit(1);
        if (!acc) throw new TRPCError({ code: "NOT_FOUND", message: "找不到帳戶" });
      }
      if (input.addTagId) {
        const [tagRow] = await ctx.db
          .select({ id: tags.id })
          .from(tags)
          .where(and(eq(tags.id, input.addTagId), eq(tags.userId, ctx.user.id)))
          .limit(1);
        if (!tagRow) throw new TRPCError({ code: "NOT_FOUND", message: "找不到標籤" });
      }
      const targetRows = await ctx.db
        .select({ occurredAt: transactions.occurredAt, statementMonth: transactions.statementMonth })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            inArray(transactions.id, input.ids),
            isNull(transactions.deletedAt),
          ),
        );
      const checkedKeys = new Set<string>();
      for (const row of targetRows) {
        const key = `${row.statementMonth ?? ""}|${row.occurredAt.toISOString().slice(0, 10)}`;
        if (checkedKeys.has(key)) continue;
        checkedKeys.add(key);
        await assertMonthNotLocked(ctx.db, ctx.user.id, row.occurredAt, row.statementMonth);
      }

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
      const targetRows = await ctx.db
        .select({ occurredAt: transactions.occurredAt, statementMonth: transactions.statementMonth })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            inArray(transactions.id, input.ids),
            isNull(transactions.deletedAt),
          ),
        );
      const checkedKeys = new Set<string>();
      for (const row of targetRows) {
        const key = `${row.statementMonth ?? ""}|${row.occurredAt.toISOString().slice(0, 10)}`;
        if (checkedKeys.has(key)) continue;
        checkedKeys.add(key);
        await assertMonthNotLocked(ctx.db, ctx.user.id, row.occurredAt, row.statementMonth);
      }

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
      const splitCatIds = [
        ...new Set(normalized.map((s) => s.categoryId).filter((id): id is string => Boolean(id))),
      ];
      if (splitCatIds.length > 0) {
        const ownedCats = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(and(eq(categories.userId, ctx.user.id), inArray(categories.id, splitCatIds)));
        if (ownedCats.length !== splitCatIds.length) {
          throw new TRPCError({ code: "NOT_FOUND", message: "拆分中包含無效的分類 ID" });
        }
      }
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
      if (input?.month) {
        const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
        conds.push(buildMonthTxFilter(input.month, paydayDay));
      }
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
      // Full auditable ledger backup bundle (accounts, categories, splits, budgets, loans, einvoices, locks, RSU, tax — T5-6)
      const [
        allAccounts,
        allCategories,
        allSplits,
        allAnnualBudgets,
        allCategoryBudgets,
        allLoans,
        allEinvoices,
        allConfirmations,
        allRsuGrants,
        allTaxEstimates,
      ] = await Promise.all([
        ctx.db.select().from(accounts).where(eq(accounts.userId, ctx.user.id)),
        ctx.db.select().from(categories).where(eq(categories.userId, ctx.user.id)),
        ctx.db
          .select({
            id: transactionSplits.id,
            transactionId: transactionSplits.transactionId,
            categoryId: transactionSplits.categoryId,
            amountMinor: transactionSplits.amountMinor,
            note: transactionSplits.note,
          })
          .from(transactionSplits)
          .innerJoin(transactions, eq(transactionSplits.transactionId, transactions.id))
          .where(eq(transactions.userId, ctx.user.id)),
        ctx.db.select().from(annualBudgets).where(eq(annualBudgets.userId, ctx.user.id)),
        ctx.db.select().from(categoryBudgets).where(eq(categoryBudgets.userId, ctx.user.id)),
        ctx.db.select().from(loanPaymentSchedules).where(eq(loanPaymentSchedules.userId, ctx.user.id)),
        ctx.db.select().from(einvoices).where(eq(einvoices.userId, ctx.user.id)),
        ctx.db.select().from(monthConfirmations).where(eq(monthConfirmations.userId, ctx.user.id)),
        ctx.db.select().from(rsuGrants).where(eq(rsuGrants.userId, ctx.user.id)),
        ctx.db.select().from(taxEstimates).where(eq(taxEstimates.userId, ctx.user.id)),
      ]);
      const bigintReplacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
      const json = JSON.stringify(
        {
          schemaVersion: 2,
          exportedAt: new Date().toISOString(),
          transactions: exportRows,
          accounts: allAccounts,
          categories: allCategories,
          transactionSplits: allSplits,
          annualBudgets: allAnnualBudgets,
          categoryBudgets: allCategoryBudgets,
          loanPaymentSchedules: allLoans,
          einvoices: allEinvoices,
          monthConfirmations: allConfirmations,
          rsuGrants: allRsuGrants,
          taxEstimates: allTaxEstimates,
        },
        bigintReplacer,
        2,
      );
      return { count: exportRows.length, csv, json };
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
            reimbursableMinor: transactions.reimbursableMinor,
            isReimbursement: transactions.isReimbursement,
            expenseScope: transactions.expenseScope,
            fxRateToBase: transactions.fxRateToBase,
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
          }),
        ),
      }),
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
};
