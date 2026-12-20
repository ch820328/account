import {
  accounts,
  attachments,
  einvoices,
  rsuGrants,
  rsuVests,
  transactions,
  type DbExecutor,
  type EinvoiceLineItem,
} from "@acc/db";
import { getTaipeiDateParts, getTaipeiYearBounds } from "@acc/core/accounting-dates";
import {
  buildMonthlyDocumentChecklist,
  matchEinvoicesToTransactions,
  mergeParsedEinvoices,
  parseMofEinvoiceCsv,
} from "@acc/core/einvoice";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";
import { assertFound, monthKeySchema } from "./shared";

async function runAutoMatchForUser(db: DbExecutor, userId: string) {
  const [unmatchedInvoices, allLinkedRows] = await Promise.all([
    db
      .select()
      .from(einvoices)
      .where(and(eq(einvoices.userId, userId), isNull(einvoices.matchedTransactionId))),
    db
      .select({ matchedTransactionId: einvoices.matchedTransactionId })
      .from(einvoices)
      .where(and(eq(einvoices.userId, userId), sql`${einvoices.matchedTransactionId} IS NOT NULL`)),
  ]);

  if (unmatchedInvoices.length === 0) return { matchedCount: 0, matches: [] };

  const alreadyLinkedTxIds = new Set<string>(
    allLinkedRows
      .map((r: { matchedTransactionId: string | null }) => r.matchedTransactionId)
      .filter((id: string | null): id is string => Boolean(id)),
  );

  // Find min/max invoice dates to scope the transaction lookup efficiently
  let minDate = unmatchedInvoices[0]!.invoiceDate;
  let maxDate = unmatchedInvoices[0]!.invoiceDate;
  for (const inv of unmatchedInvoices) {
    if (inv.invoiceDate < minDate) minDate = inv.invoiceDate;
    if (inv.invoiceDate > maxDate) maxDate = inv.invoiceDate;
  }

  const startDt = new Date(`${minDate}T00:00:00+08:00`);
  startDt.setDate(startDt.getDate() - 5);
  const endDt = new Date(`${maxDate}T23:59:59+08:00`);
  endDt.setDate(endDt.getDate() + 8);

  const candidateTxs = await db
    .select({
      id: transactions.id,
      occurredAt: transactions.occurredAt,
      amountMinor: transactions.amountMinor,
      currency: transactions.currency,
      type: transactions.type,
      statementSummary: transactions.statementSummary,
      note: transactions.note,
      accountType: accounts.type,
      accountName: accounts.name,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        isNull(transactions.deletedAt),
        gte(transactions.occurredAt, startDt),
        lte(transactions.occurredAt, endDt),
      ),
    );

  const suggestions = matchEinvoicesToTransactions(
    unmatchedInvoices,
    candidateTxs,
    alreadyLinkedTxIds,
  );

  if (suggestions.length > 0) {
    const byNum = new Map<string, string>(
      unmatchedInvoices.map((i: { id: string; invoiceNumber: string }) => [i.invoiceNumber, i.id]),
    );
    await Promise.all(
      suggestions.map((m) => {
        const invId = byNum.get(m.invoiceNumber);
        if (!invId) return Promise.resolve();
        return db
          .update(einvoices)
          .set({
            matchedTransactionId: m.transactionId,
            matchConfidence: m.confidence,
            updatedAt: new Date(),
          })
          .where(and(eq(einvoices.id, invId), eq(einvoices.userId, userId)));
      }),
    );
  }

  return { matchedCount: suggestions.length, matches: suggestions };
}

export const einvoicesRouter = router({
  /**
   * Batch import one or more MOF E-Invoice CSV files.
   * Automatically deduplicates across overlapping date ranges (in-batch + DB unique constraint)
   * without duplicating line items or overwriting existing manual/auto transaction links.
   */
  importCsv: protectedProcedure
    .input(
      z.object({
        files: z
          .array(
            z.object({
              filename: z.string().min(1),
              content: z.string().min(1),
            }),
          )
          .min(1),
        autoMatch: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const batches = input.files.map((f) => parseMofEinvoiceCsv(f.content));
      const { invoices, inBatchDuplicates } = mergeParsedEinvoices(batches);

      if (invoices.length === 0) {
        return {
          totalParsed: 0,
          inserted: 0,
          updated: 0,
          skippedDuplicates: inBatchDuplicates,
          inBatchDuplicates,
          autoMatched: 0,
        };
      }

      // Check existing invoice numbers in DB so we report exact inserted vs skipped/updated counts
      const numbers = invoices.map((i) => i.invoiceNumber);
      const existingRows = await ctx.db
        .select({
          id: einvoices.id,
          invoiceNumber: einvoices.invoiceNumber,
          status: einvoices.status,
          hasAllowance: einvoices.hasAllowance,
          items: einvoices.items,
          totalAmountMinor: einvoices.totalAmountMinor,
        })
        .from(einvoices)
        .where(and(eq(einvoices.userId, ctx.user.id), inArray(einvoices.invoiceNumber, numbers)));

      const existingByNum = new Map(existingRows.map((r) => [r.invoiceNumber, r]));

      let inserted = 0;
      let updated = 0;
      let dbDuplicates = 0;

      const toInsert: typeof invoices = [];
      const toUpdate: { id: string; inv: (typeof invoices)[number] }[] = [];

      for (const inv of invoices) {
        const prev = existingByNum.get(inv.invoiceNumber);
        if (!prev) {
          toInsert.push(inv);
        } else {
          const prevItems = (prev.items as EinvoiceLineItem[] | null) ?? [];
          const changed =
            prev.status !== inv.status ||
            prev.hasAllowance !== inv.hasAllowance ||
            prev.totalAmountMinor !== inv.totalAmountMinor ||
            inv.items.length > prevItems.length;
          if (changed) {
            toUpdate.push({ id: prev.id, inv });
          } else {
            dbDuplicates++;
          }
        }
      }

      if (toInsert.length > 0) {
        await ctx.db
          .insert(einvoices)
          .values(
            toInsert.map((inv) => ({
              userId: ctx.user.id,
              invoiceNumber: inv.invoiceNumber,
              invoiceDate: inv.invoiceDate,
              carrierName: inv.carrierName,
              totalAmountMinor: inv.totalAmountMinor,
              status: inv.status,
              hasAllowance: inv.hasAllowance,
              sellerBan: inv.sellerBan,
              sellerName: inv.sellerName,
              sellerAddress: inv.sellerAddress,
              buyerBan: inv.buyerBan,
              items: inv.items,
            })),
          )
          .onConflictDoNothing({ target: [einvoices.userId, einvoices.invoiceNumber] });
        inserted = toInsert.length;
      }

      if (toUpdate.length > 0) {
        await Promise.all(
          toUpdate.map(({ id, inv }) =>
            ctx.db
              .update(einvoices)
              .set({
                totalAmountMinor: inv.totalAmountMinor,
                status: inv.status,
                hasAllowance: inv.hasAllowance,
                items: inv.items,
                updatedAt: new Date(),
              })
              .where(and(eq(einvoices.id, id), eq(einvoices.userId, ctx.user.id))),
          ),
        );
        updated = toUpdate.length;
      }

      let autoMatched = 0;
      if (input.autoMatch) {
        const matchRes = await runAutoMatchForUser(ctx.db, ctx.user.id);
        autoMatched = matchRes.matchedCount;
      }

      return {
        totalParsed: invoices.length,
        inserted,
        updated,
        skippedDuplicates: inBatchDuplicates + dbDuplicates,
        inBatchDuplicates,
        autoMatched,
      };
    }),

  /** List archived e-invoices with optional month / match filter and linked transaction summary. */
  list: protectedProcedure
    .input(
      z
        .object({
          month: monthKeySchema.optional(),
          matchFilter: z.enum(["all", "matched", "unmatched"]).default("all"),
          search: z.string().trim().max(100).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const conditions = [eq(einvoices.userId, ctx.user.id)];
      if (input?.month) {
        const [y, m] = input.month.split("-").map(Number);
        const lastDay = new Date(y!, m!, 0).getDate();
        conditions.push(gte(einvoices.invoiceDate, `${input.month}-01`));
        conditions.push(lte(einvoices.invoiceDate, `${input.month}-${String(lastDay).padStart(2, "0")}`));
      }
      if (input?.matchFilter === "matched") {
        conditions.push(sql`${einvoices.matchedTransactionId} IS NOT NULL`);
      } else if (input?.matchFilter === "unmatched") {
        conditions.push(isNull(einvoices.matchedTransactionId));
      }

      const rows = await ctx.db
        .select({
          id: einvoices.id,
          invoiceNumber: einvoices.invoiceNumber,
          invoiceDate: einvoices.invoiceDate,
          carrierName: einvoices.carrierName,
          totalAmountMinor: einvoices.totalAmountMinor,
          status: einvoices.status,
          hasAllowance: einvoices.hasAllowance,
          sellerBan: einvoices.sellerBan,
          sellerName: einvoices.sellerName,
          sellerAddress: einvoices.sellerAddress,
          items: einvoices.items,
          matchedTransactionId: einvoices.matchedTransactionId,
          matchConfidence: einvoices.matchConfidence,
          txOccurredAt: transactions.occurredAt,
          txAmountMinor: transactions.amountMinor,
          txNote: transactions.note,
          txStatementSummary: transactions.statementSummary,
          txAccountName: accounts.name,
          txAccountType: accounts.type,
        })
        .from(einvoices)
        .leftJoin(transactions, eq(einvoices.matchedTransactionId, transactions.id))
        .leftJoin(accounts, eq(transactions.accountId, accounts.id))
        .where(and(...conditions))
        .orderBy(desc(einvoices.invoiceDate), desc(einvoices.invoiceNumber));

      const q = input?.search?.toLowerCase();
      const filtered = q
        ? rows.filter((r) => {
            const itemsText = ((r.items as EinvoiceLineItem[]) ?? []).map((it) => it.name).join(" ");
            return (
              r.invoiceNumber.toLowerCase().includes(q) ||
              r.sellerName.toLowerCase().includes(q) ||
              itemsText.toLowerCase().includes(q)
            );
          })
        : rows;

      const summary = {
        total: filtered.length,
        matched: filtered.filter((r) => Boolean(r.matchedTransactionId)).length,
        unmatched: filtered.filter((r) => !r.matchedTransactionId).length,
      };

      return { items: filtered, summary };
    }),

  /** Fetch the e-invoice linked to a specific transaction (if any). */
  byTransactionId: protectedProcedure
    .input(z.object({ transactionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const [inv] = await ctx.db
        .select({
          id: einvoices.id,
          invoiceNumber: einvoices.invoiceNumber,
          invoiceDate: einvoices.invoiceDate,
          sellerName: einvoices.sellerName,
          totalAmountMinor: einvoices.totalAmountMinor,
          items: einvoices.items,
        })
        .from(einvoices)
        .where(
          and(
            eq(einvoices.userId, ctx.user.id),
            eq(einvoices.matchedTransactionId, input.transactionId),
          ),
        )
        .limit(1);
      if (!inv) return null;
      return {
        ...inv,
        items: (inv.items as EinvoiceLineItem[]) ?? [],
      };
    }),

  /** Re-run auto-matching across all currently unmatched e-invoices (e.g. after importing a new credit card CSV). */
  autoMatchAll: protectedProcedure.mutation(async ({ ctx }) => {
    return runAutoMatchForUser(ctx.db, ctx.user.id);
  }),

  /**
   * Fetch candidate expense transactions from [invoiceDate - lookbackDays, invoiceDate]
   * so the user can manually link an unmatched e-invoice on the /einvoices page.
   */
  candidateTransactions: protectedProcedure
    .input(
      z.object({
        einvoiceId: z.string().uuid(),
        lookbackDays: z.number().int().min(1).max(30).default(7),
      }),
    )
    .query(async ({ ctx, input }) => {
      const [inv] = await ctx.db
        .select({
          id: einvoices.id,
          invoiceDate: einvoices.invoiceDate,
          totalAmountMinor: einvoices.totalAmountMinor,
          sellerName: einvoices.sellerName,
        })
        .from(einvoices)
        .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)))
        .limit(1);
      const foundInv = assertFound(inv, "找不到指定發票");

      const endDt = new Date(`${foundInv.invoiceDate}T23:59:59+08:00`);
      const startDt = new Date(`${foundInv.invoiceDate}T00:00:00+08:00`);
      startDt.setDate(startDt.getDate() - input.lookbackDays);

      const [rows, linkedRows] = await Promise.all([
        ctx.db
          .select({
            id: transactions.id,
            occurredAt: transactions.occurredAt,
            amountMinor: transactions.amountMinor,
            currency: transactions.currency,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            accountName: accounts.name,
            accountType: accounts.type,
          })
          .from(transactions)
          .innerJoin(accounts, eq(transactions.accountId, accounts.id))
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              eq(transactions.type, "expense"),
              isNull(transactions.deletedAt),
              gte(transactions.occurredAt, startDt),
              lte(transactions.occurredAt, endDt),
            ),
          )
          .orderBy(desc(transactions.occurredAt)),
        ctx.db
          .select({
            matchedTransactionId: einvoices.matchedTransactionId,
            invoiceNumber: einvoices.invoiceNumber,
          })
          .from(einvoices)
          .where(
            and(
              eq(einvoices.userId, ctx.user.id),
              sql`${einvoices.matchedTransactionId} IS NOT NULL`,
            ),
          ),
      ]);

      const linkedByTxId = new Map<string, string>();
      for (const lr of linkedRows) {
        if (lr.matchedTransactionId) {
          linkedByTxId.set(lr.matchedTransactionId, lr.invoiceNumber);
        }
      }

      const targetAmt = foundInv.totalAmountMinor;
      const candidates = rows
        .filter((r) => !linkedByTxId.has(r.id))
        .map((r) => {
          const exactAmount = r.amountMinor === targetAmt;
          const amountDiffMinor = r.amountMinor - targetAmt;
          const absDiff = amountDiffMinor < 0n ? -amountDiffMinor : amountDiffMinor;
          return {
            ...r,
            exactAmount,
            amountDiffMinor,
            absDiff,
            linkedInvoiceNumber: null as string | null,
          };
        })
        .sort((a, b) => {
          if (a.exactAmount !== b.exactAmount) return a.exactAmount ? -1 : 1;
          return b.occurredAt.getTime() - a.occurredAt.getTime();
        });

      return {
        invoiceDate: foundInv.invoiceDate,
        lookbackDays: input.lookbackDays,
        candidates,
      };
    }),

  /** Manually link an e-invoice to a specific transaction. */
  linkTransaction: protectedProcedure
    .input(
      z.object({
        einvoiceId: z.string().uuid(),
        transactionId: z.string().uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [inv] = await ctx.db
        .select({ id: einvoices.id })
        .from(einvoices)
        .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)))
        .limit(1);
      const foundInv = assertFound(inv, "找不到指定發票");

      const [tx] = await ctx.db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      const foundTx = assertFound(tx, "找不到指定交易");

      await ctx.db
        .update(einvoices)
        .set({
          matchedTransactionId: foundTx.id,
          matchConfidence: "manual",
          updatedAt: new Date(),
        })
        .where(eq(einvoices.id, foundInv.id));

      return { ok: true };
    }),

  /** Unlink an e-invoice from its matched transaction. */
  unlinkTransaction: protectedProcedure
    .input(z.object({ einvoiceId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .update(einvoices)
        .set({
          matchedTransactionId: null,
          matchConfidence: null,
          updatedAt: new Date(),
        })
        .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)));
      return { ok: true };
    }),

  /** Convert an unmatched e-invoice (e.g. cash purchase) into an expense transaction and link it. */
  createExpenseFromInvoice: protectedProcedure
    .input(
      z.object({
        einvoiceId: z.string().uuid(),
        accountId: z.string().uuid(),
        categoryId: z.string().uuid().nullable().optional(),
        expenseScope: z.enum(["allowance", "category"]).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (dbTx) => {
        const [inv] = await dbTx
          .select()
          .from(einvoices)
          .where(and(eq(einvoices.id, input.einvoiceId), eq(einvoices.userId, ctx.user.id)))
          .for("update")
          .limit(1);
        const foundInv = assertFound(inv, "找不到指定發票");
        if (foundInv.matchedTransactionId) {
          throw new TRPCError({ code: "CONFLICT", message: "此張發票已綁定交易，請勿重複建立" });
        }

        const [acc] = await dbTx
          .select({ id: accounts.id, currency: accounts.currency })
          .from(accounts)
          .where(and(eq(accounts.id, input.accountId), eq(accounts.userId, ctx.user.id)))
          .limit(1);
        const foundAcc = assertFound(acc, "找不到指定帳戶");

        const items = (foundInv.items as EinvoiceLineItem[]) ?? [];
        const itemSummary =
          items.length > 0
            ? items
                .slice(0, 3)
                .map((it) => it.name)
                .join("、") + (items.length > 3 ? ` 等${items.length}項` : "")
            : "";
        const note = itemSummary ? `${foundInv.sellerName}（${itemSummary}）` : foundInv.sellerName;

        const [created] = await dbTx
          .insert(transactions)
          .values({
            userId: ctx.user.id,
            accountId: foundAcc.id,
            categoryId: input.categoryId ?? null,
            type: "expense",
            currency: foundAcc.currency || "TWD",
            amountMinor: foundInv.totalAmountMinor,
            occurredAt: new Date(`${foundInv.invoiceDate}T12:00:00+08:00`),
            note,
            source: "manual",
            expenseScope: input.expenseScope ?? null,
          })
          .returning();

        await dbTx
          .update(einvoices)
          .set({
            matchedTransactionId: created!.id,
            matchConfidence: "manual",
            updatedAt: new Date(),
          })
          .where(eq(einvoices.id, foundInv.id));

        return created;
      });
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(einvoices)
        .where(and(eq(einvoices.id, input.id), eq(einvoices.userId, ctx.user.id)));
      return { ok: true };
    }),

  /**
   * Calendar-month (1..12) document & statement completeness checklist for a given year.
   * Uses actual record dates (occurredAt / invoiceDate / vestDate) rather than upload timestamps.
   */
  monthlyChecklist: protectedProcedure
    .input(
      z
        .object({
          year: z.number().int().min(2000).max(2100).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const targetYear = input?.year ?? getTaipeiDateParts().year;
      const { start: yearStart, end: yearEnd } = getTaipeiYearBounds(targetYear);
      const startDateIso = `${targetYear}-01-01`;
      const endDateIso = `${targetYear}-12-31`;

      const [accountRows, txRows, einvoiceRows, grantRows, attachmentRows] = await Promise.all([
        ctx.db
          .select({
            id: accounts.id,
            name: accounts.name,
            type: accounts.type,
            currency: accounts.currency,
            parentId: accounts.parentId,
          })
          .from(accounts)
          .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.archived, false)))
          .orderBy(asc(accounts.type), asc(accounts.name)),
        ctx.db
          .select({
            id: transactions.id,
            accountId: transactions.accountId,
            occurredAt: transactions.occurredAt,
            amountMinor: transactions.amountMinor,
            currency: transactions.currency,
            type: transactions.type,
            source: transactions.source,
            statementSummary: transactions.statementSummary,
            statementMonth: transactions.statementMonth,
            note: transactions.note,
          })
          .from(transactions)
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              isNull(transactions.deletedAt),
              or(
                and(gte(transactions.occurredAt, yearStart), lt(transactions.occurredAt, yearEnd)),
                sql`${transactions.statementMonth} LIKE ${`${targetYear}-%`}`,
              ),
            ),
          ),
        ctx.db
          .select({
            id: einvoices.id,
            invoiceDate: einvoices.invoiceDate,
            matchedTransactionId: einvoices.matchedTransactionId,
          })
          .from(einvoices)
          .where(
            and(
              eq(einvoices.userId, ctx.user.id),
              gte(einvoices.invoiceDate, startDateIso),
              lte(einvoices.invoiceDate, endDateIso),
            ),
          ),
        ctx.db
          .select({
            id: rsuGrants.id,
            symbol: rsuGrants.symbol,
            isDummy: rsuGrants.isDummy,
          })
          .from(rsuGrants)
          .where(and(eq(rsuGrants.userId, ctx.user.id), eq(rsuGrants.isDummy, false))),
        ctx.db
          .select({
            id: attachments.id,
            transactionId: attachments.transactionId,
            filename: attachments.filename,
            contentType: attachments.contentType,
            sizeBytes: attachments.sizeBytes,
            note: attachments.note,
          })
          .from(attachments)
          .where(eq(attachments.userId, ctx.user.id))
          .orderBy(desc(attachments.createdAt)),
      ]);

      const grantIds = grantRows.map((g) => g.id);
      const grantSymbolMap = new Map(grantRows.map((g) => [g.id, g.symbol]));
      const vestRows =
        grantIds.length > 0
          ? await ctx.db
              .select({
                id: rsuVests.id,
                grantId: rsuVests.grantId,
                vestDate: rsuVests.vestDate,
                quantity: rsuVests.quantity,
                status: rsuVests.status,
              })
              .from(rsuVests)
              .where(
                and(
                  inArray(rsuVests.grantId, grantIds),
                  gte(rsuVests.vestDate, startDateIso),
                  lte(rsuVests.vestDate, endDateIso),
                ),
              )
          : [];

      return buildMonthlyDocumentChecklist({
        year: targetYear,
        accounts: accountRows,
        transactions: txRows,
        einvoices: einvoiceRows,
        rsuVests: vestRows.map((v) => ({
          id: v.id,
          symbol: grantSymbolMap.get(v.grantId) ?? "GSU",
          vestDate: v.vestDate,
          quantity: v.quantity,
          status: v.status,
        })),
        attachments: attachmentRows,
      });
    }),
});
