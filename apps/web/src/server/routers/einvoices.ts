import { accounts, categories, einvoiceCarriers, einvoices, transactions } from "@acc/db";
import {
  formatEinvoiceNote,
  guessCategoryFromMerchant,
  matchEinvoiceToTransactions,
  parseTaiwanEinvoiceCsv,
  type ParsedEinvoiceItem,
} from "@acc/core";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

export const einvoicesRouter = router({
  carriers: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select()
      .from(einvoiceCarriers)
      .where(eq(einvoiceCarriers.userId, ctx.user.id))
      .orderBy(desc(einvoiceCarriers.createdAt));
  }),

  saveCarrier: protectedProcedure
    .input(
      z.object({
        carrierNo: z.string().regex(/^\/[0-9A-Z.+\-]{7}$/, "手機條碼格式須為 / 開頭共 8 碼（例如 /AB12345）"),
        defaultAccountId: z.string().uuid().nullable().optional(),
        defaultExpenseCategoryId: z.string().uuid().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const normalized = input.carrierNo.toUpperCase().trim();
      const [saved] = await ctx.db
        .insert(einvoiceCarriers)
        .values({
          userId: ctx.user.id,
          carrierType: "3J0002",
          carrierNo: normalized,
          cardEncrypt: "csv-import",
          defaultAccountId: input.defaultAccountId ?? null,
          defaultExpenseCategoryId: input.defaultExpenseCategoryId ?? null,
          autoSync: false,
        })
        .onConflictDoUpdate({
          target: [einvoiceCarriers.userId, einvoiceCarriers.carrierNo],
          set: {
            defaultAccountId: input.defaultAccountId ?? null,
            defaultExpenseCategoryId: input.defaultExpenseCategoryId ?? null,
            updatedAt: new Date(),
          },
        })
        .returning();
      return saved;
    }),

  deleteCarrier: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(einvoiceCarriers)
        .where(and(eq(einvoiceCarriers.id, input.id), eq(einvoiceCarriers.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到載具" });
      return deleted;
    }),

  list: protectedProcedure
    .input(z.object({ onlyUnmatched: z.boolean().default(false) }).optional())
    .query(async ({ ctx, input }) => {
      const conds = [eq(einvoices.userId, ctx.user.id)];
      if (input?.onlyUnmatched) {
        conds.push(isNull(einvoices.transactionId));
      }

      const rows = await ctx.db
        .select({
          id: einvoices.id,
          invNum: einvoices.invNum,
          invDate: einvoices.invDate,
          sellerName: einvoices.sellerName,
          sellerBan: einvoices.sellerBan,
          amountMinor: einvoices.amountMinor,
          cardNo: einvoices.cardNo,
          details: einvoices.details,
          transactionId: einvoices.transactionId,
          isImported: einvoices.isImported,
        })
        .from(einvoices)
        .where(and(...conds))
        .orderBy(desc(einvoices.invDate), desc(einvoices.createdAt))
        .limit(300);

      // Load recent transactions window to compute live match suggestions for unmatched invoices
      const unmatched = rows.filter((r) => !r.transactionId);
      let candidateMap = new Map<
        string,
        Array<{
          transactionId: string;
          score: number;
          reason: string;
          occurredAt: string;
          accountName: string;
          label: string;
        }>
      >();

      if (unmatched.length > 0) {
        const dates = unmatched.map((u) => u.invDate).sort();
        const minDate = new Date(`${dates[0]}T00:00:00+08:00`);
        minDate.setDate(minDate.getDate() - 3);
        const maxDate = new Date(`${dates[dates.length - 1]}T23:59:59+08:00`);
        maxDate.setDate(maxDate.getDate() + 3);

        const txRows = await ctx.db
          .select({
            id: transactions.id,
            occurredAt: transactions.occurredAt,
            amountMinor: transactions.amountMinor,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            accountName: accounts.name,
          })
          .from(transactions)
          .innerJoin(accounts, eq(transactions.accountId, accounts.id))
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              eq(transactions.type, "expense"),
              isNull(transactions.deletedAt),
              gte(transactions.occurredAt, minDate),
              lte(transactions.occurredAt, maxDate),
            ),
          );

        const txById = new Map(txRows.map((t) => [t.id, t]));
        for (const inv of unmatched) {
          const hits = matchEinvoiceToTransactions(inv, txRows).slice(0, 3);
          if (hits.length > 0) {
            candidateMap.set(
              inv.id,
              hits.map((h) => {
                const tx = txById.get(h.transactionId)!;
                return {
                  transactionId: h.transactionId,
                  score: h.score,
                  reason: h.reason,
                  occurredAt: tx.occurredAt.toISOString().slice(0, 10),
                  accountName: tx.accountName,
                  label: tx.note || tx.statementSummary || "(無備註)",
                };
              }),
            );
          }
        }
      }

      return rows.map((r) => {
        let items: ParsedEinvoiceItem[] = [];
        if (r.details) {
          try {
            items = JSON.parse(r.details) as ParsedEinvoiceItem[];
          } catch {
            items = [];
          }
        }
        return {
          ...r,
          items,
          candidates: candidateMap.get(r.id) ?? [],
        };
      });
    }),

  importCsv: protectedProcedure
    .input(z.object({ csvText: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const parsed = parseTaiwanEinvoiceCsv(input.csvText);
      if (parsed.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "無法辨識發票格式，請匯入財政部載具匯出 CSV（M|/D| 格式或含「發票號碼,日期,賣方名稱,金額」標頭）",
        });
      }

      let importedCount = 0;
      let skippedCount = 0;
      for (const row of parsed) {
        const res = await ctx.db
          .insert(einvoices)
          .values({
            userId: ctx.user.id,
            invNum: row.invNum,
            invDate: row.invDate,
            invTime: row.invTime,
            sellerName: row.sellerName,
            sellerBan: row.sellerBan,
            amountMinor: BigInt(row.amountMinor),
            cardNo: row.cardNo,
            details: row.items.length > 0 ? JSON.stringify(row.items) : null,
          })
          .onConflictDoNothing()
          .returning({ id: einvoices.id });
        if (res.length > 0) importedCount++;
        else skippedCount++;
      }

      return { totalParsed: parsed.length, importedCount, skippedCount };
    }),

  /** Link an e-invoice to an existing transaction & optionally enrich its note with receipt items. */
  linkToTransaction: protectedProcedure
    .input(
      z.object({
        einvoiceId: z.string().uuid(),
        transactionId: z.string().uuid(),
        enrichNote: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [inv] = await ctx.db
        .select()
        .from(einvoices)
        .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)))
        .limit(1);
      if (!inv) throw new TRPCError({ code: "NOT_FOUND", message: "找不到發票" });

      const [tx] = await ctx.db
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!tx) throw new TRPCError({ code: "NOT_FOUND", message: "找不到目標交易" });

      let items: ParsedEinvoiceItem[] = [];
      if (inv.details) {
        try {
          items = JSON.parse(inv.details) as ParsedEinvoiceItem[];
        } catch {
          items = [];
        }
      }

      await ctx.db.transaction(async (dbTx) => {
        await dbTx
          .update(einvoices)
          .set({ transactionId: tx.id, isImported: true, updatedAt: new Date() })
          .where(eq(einvoices.id, inv.id));

        if (input.enrichNote) {
          const enriched = formatEinvoiceNote(inv.sellerName, items, inv.invNum);
          const nextNote = tx.note ? `${tx.note}｜${enriched}` : enriched;
          await dbTx
            .update(transactions)
            .set({ note: nextNote })
            .where(eq(transactions.id, tx.id));
        }
      });
      return { ok: true };
    }),

  /** Convert an unmatched e-invoice directly into a new transaction. */
  createTransaction: protectedProcedure
    .input(
      z.object({
        einvoiceId: z.string().uuid(),
        accountId: z.string().uuid(),
        categoryId: z.string().uuid().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [inv] = await ctx.db
        .select()
        .from(einvoices)
        .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)))
        .limit(1);
      if (!inv) throw new TRPCError({ code: "NOT_FOUND", message: "找不到發票" });

      let items: ParsedEinvoiceItem[] = [];
      if (inv.details) {
        try {
          items = JSON.parse(inv.details) as ParsedEinvoiceItem[];
        } catch {
          items = [];
        }
      }

      const userCats = await ctx.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(eq(categories.userId, ctx.user.id));

      const note = formatEinvoiceNote(inv.sellerName, items, inv.invNum);
      const guessedCat =
        input.categoryId ?? guessCategoryFromMerchant(`${inv.sellerName} ${note}`, userCats);

      const [created] = await ctx.db.transaction(async (dbTx) => {
        const [tx] = await dbTx
          .insert(transactions)
          .values({
            userId: ctx.user.id,
            accountId: input.accountId,
            categoryId: guessedCat,
            type: "expense",
            amountMinor: inv.amountMinor,
            currency: "TWD",
            occurredAt: new Date(`${inv.invDate}T12:00:00+08:00`),
            note,
            source: "einvoice",
          })
          .returning();

        await dbTx
          .update(einvoices)
          .set({ transactionId: tx!.id, isImported: true, updatedAt: new Date() })
          .where(eq(einvoices.id, inv.id));

        return [tx];
      });

      return created;
    }),
});
