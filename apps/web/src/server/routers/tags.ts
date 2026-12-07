import { tags, transactions, transactionTags } from "@acc/db";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

export const tagsRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const userTags = await ctx.db
      .select()
      .from(tags)
      .where(eq(tags.userId, ctx.user.id))
      .orderBy(asc(tags.name));

    if (userTags.length === 0) return [];

    const stats = await ctx.db
      .select({
        tagId: transactionTags.tagId,
        txCount: sql<number>`count(${transactions.id})::int`,
        totalMinor: sql<string>`coalesce(sum(${transactions.amountMinor}), 0)::text`,
      })
      .from(transactionTags)
      .innerJoin(transactions, eq(transactionTags.transactionId, transactions.id))
      .where(
        and(
          eq(transactions.userId, ctx.user.id),
          isNull(transactions.deletedAt),
        ),
      )
      .groupBy(transactionTags.tagId);

    const statsMap = new Map(stats.map((s) => [s.tagId, s]));
    return userTags.map((t) => ({
      ...t,
      txCount: statsMap.get(t.id)?.txCount ?? 0,
      totalMinor: BigInt(statsMap.get(t.id)?.totalMinor ?? "0"),
    }));
  }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(48),
        color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).default("#38bdf8"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const clean = input.name.trim().replace(/^#/, "");
      if (!clean) throw new TRPCError({ code: "BAD_REQUEST", message: "標籤名稱不可空白" });

      const [created] = await ctx.db
        .insert(tags)
        .values({
          userId: ctx.user.id,
          name: clean,
          color: input.color,
        })
        .onConflictDoUpdate({
          target: [tags.userId, tags.name],
          set: { color: input.color },
        })
        .returning();
      return created;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(tags)
        .where(and(eq(tags.id, input.id), eq(tags.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到標籤" });
      return deleted;
    }),

  forTransaction: protectedProcedure
    .input(z.object({ transactionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      return ctx.db
        .select({
          id: tags.id,
          name: tags.name,
          color: tags.color,
        })
        .from(transactionTags)
        .innerJoin(tags, eq(transactionTags.tagId, tags.id))
        .where(
          and(
            eq(transactionTags.transactionId, input.transactionId),
            eq(tags.userId, ctx.user.id),
          ),
        );
    }),

  setForTransaction: protectedProcedure
    .input(
      z.object({
        transactionId: z.string().uuid(),
        tagIds: z.array(z.string().uuid()).max(20),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [tx] = await ctx.db
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.id, input.transactionId), eq(transactions.userId, ctx.user.id)))
        .limit(1);
      if (!tx) throw new TRPCError({ code: "NOT_FOUND", message: "找不到交易" });

      await ctx.db.transaction(async (dbTx) => {
        await dbTx
          .delete(transactionTags)
          .where(eq(transactionTags.transactionId, input.transactionId));
        if (input.tagIds.length > 0) {
          const ownedTags = await dbTx
            .select({ id: tags.id })
            .from(tags)
            .where(and(eq(tags.userId, ctx.user.id), inArray(tags.id, input.tagIds)));
          if (ownedTags.length > 0) {
            await dbTx.insert(transactionTags).values(
              ownedTags.map((t) => ({
                transactionId: input.transactionId,
                tagId: t.id,
              })),
            );
          }
        }
      });
      return { ok: true };
    }),
});
