import { accounts, sinkingFunds } from "@acc/db";
import { getAccountBalances } from "@acc/core";
import { fromDecimal } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

import { decimalSchema as decimal } from "./shared";

export const sinkingFundsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const [funds, balances] = await Promise.all([
      ctx.db
        .select()
        .from(sinkingFunds)
        .where(and(eq(sinkingFunds.userId, ctx.user.id), eq(sinkingFunds.archived, false)))
        .orderBy(asc(sinkingFunds.sortOrder), asc(sinkingFunds.createdAt)),
      getAccountBalances(ctx.db, ctx.user.id),
    ]);

    let liquidCashMinor = 0n;
    for (const b of balances) {
      if ((b.type === "bank" || b.type === "cash") && b.currency.toUpperCase() === "TWD") {
        liquidCashMinor += b.balanceMinor;
      }
    }

    const totalAllocatedMinor = funds.reduce((s, f) => s + f.allocatedAmountMinor, 0n);
    const totalTargetMinor = funds.reduce((s, f) => s + f.targetAmountMinor, 0n);
    const freeCashMinor = liquidCashMinor - totalAllocatedMinor;

    return {
      liquidCashMinor,
      totalAllocatedMinor,
      totalTargetMinor,
      freeCashMinor,
      items: funds,
    };
  }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80),
        icon: z.string().max(8).default("🎯"),
        color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).default("#38bdf8"),
        targetAmount: decimal,
        allocatedAmount: decimal.default("0"),
        monthlyContribution: decimal.default("0"),
        targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        accountId: z.string().uuid().nullable().optional(),
        note: z.string().max(200).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [created] = await ctx.db
        .insert(sinkingFunds)
        .values({
          userId: ctx.user.id,
          name: input.name.trim(),
          icon: input.icon || "🎯",
          color: input.color,
          targetAmountMinor: fromDecimal(input.targetAmount, "TWD").amount,
          allocatedAmountMinor: fromDecimal(input.allocatedAmount, "TWD").amount,
          monthlyContributionMinor: fromDecimal(input.monthlyContribution, "TWD").amount,
          targetDate: input.targetDate ?? null,
          accountId: input.accountId ?? null,
          note: input.note?.trim() || null,
        })
        .returning();
      return created;
    }),

  adjustAllocated: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        /** Signed delta in major TWD units (positive = deposit, negative = withdraw). */
        deltaAmount: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (dbTx) => {
        const [existing] = await dbTx
          .select()
          .from(sinkingFunds)
          .where(and(eq(sinkingFunds.id, input.id), eq(sinkingFunds.userId, ctx.user.id)))
          .for("update")
          .limit(1);
        if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到儲蓄罐" });

        const deltaMinor = BigInt(Math.round(input.deltaAmount * 100));
        const nextAllocated = existing.allocatedAmountMinor + deltaMinor;
        const clamped = nextAllocated < 0n ? 0n : nextAllocated;

        const [updated] = await dbTx
          .update(sinkingFunds)
          .set({ allocatedAmountMinor: clamped, updatedAt: new Date() })
          .where(eq(sinkingFunds.id, existing.id))
          .returning();
        return updated;
      });
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(sinkingFunds)
        .where(and(eq(sinkingFunds.id, input.id), eq(sinkingFunds.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到儲蓄罐" });
      return deleted;
    }),
});
