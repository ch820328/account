import { auditLog, categories, categorizationRules, RULE_MATCH_TYPES, transactions } from "@acc/db";
import { matchCategorizationRule, TAIWAN_MERCHANT_RULES } from "@acc/core";
import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

export const rulesRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select({
        id: categorizationRules.id,
        name: categorizationRules.name,
        pattern: categorizationRules.pattern,
        matchType: categorizationRules.matchType,
        categoryId: categorizationRules.categoryId,
        categoryName: categories.name,
        noteOverride: categorizationRules.noteOverride,
        priority: categorizationRules.priority,
        enabled: categorizationRules.enabled,
        createdAt: categorizationRules.createdAt,
      })
      .from(categorizationRules)
      .leftJoin(categories, eq(categorizationRules.categoryId, categories.id))
      .where(eq(categorizationRules.userId, ctx.user.id))
      .orderBy(asc(categorizationRules.priority), asc(categorizationRules.createdAt));
  }),

  create: protectedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(80),
        pattern: z.string().min(1).max(500),
        matchType: z.enum(RULE_MATCH_TYPES).default("contains"),
        categoryId: z.string().uuid(),
        noteOverride: z.string().max(120).nullable().optional(),
        priority: z.number().int().min(1).max(9999).default(100),
        enabled: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.matchType === "regex") {
        try {
          new RegExp(input.pattern, "i");
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "正規表示式語法不正確" });
        }
      }
      const [created] = await ctx.db
        .insert(categorizationRules)
        .values({
          userId: ctx.user.id,
          name: input.name.trim(),
          pattern: input.pattern.trim(),
          matchType: input.matchType,
          categoryId: input.categoryId,
          noteOverride: input.noteOverride?.trim() || null,
          priority: input.priority,
          enabled: input.enabled,
        })
        .returning();
      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        name: z.string().min(1).max(80).optional(),
        pattern: z.string().min(1).max(500).optional(),
        matchType: z.enum(RULE_MATCH_TYPES).optional(),
        categoryId: z.string().uuid().optional(),
        noteOverride: z.string().max(120).nullable().optional(),
        priority: z.number().int().min(1).max(9999).optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.matchType === "regex" && input.pattern) {
        try {
          new RegExp(input.pattern, "i");
        } catch {
          throw new TRPCError({ code: "BAD_REQUEST", message: "正規表示式語法不正確" });
        }
      }
      const [updated] = await ctx.db
        .update(categorizationRules)
        .set({
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.pattern !== undefined ? { pattern: input.pattern.trim() } : {}),
          ...(input.matchType !== undefined ? { matchType: input.matchType } : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
          ...(input.noteOverride !== undefined
            ? { noteOverride: input.noteOverride?.trim() || null }
            : {}),
          ...(input.priority !== undefined ? { priority: input.priority } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(categorizationRules.id, input.id), eq(categorizationRules.userId, ctx.user.id)))
        .returning();
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "找不到分類規則" });
      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(categorizationRules)
        .where(and(eq(categorizationRules.id, input.id), eq(categorizationRules.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到分類規則" });
      return deleted;
    }),

  /** Seed user's rules table from built-in TAIWAN_MERCHANT_RULES (skips duplicates by name). */
  seedDefaults: protectedProcedure.mutation(async ({ ctx }) => {
    const userCats = await ctx.db
      .select()
      .from(categories)
      .where(eq(categories.userId, ctx.user.id));
    const existingRules = await ctx.db
      .select({ name: categorizationRules.name })
      .from(categorizationRules)
      .where(eq(categorizationRules.userId, ctx.user.id));
    const existingNames = new Set(existingRules.map((r) => r.name));

    let inserted = 0;
    let priority = 200;
    for (const builtin of TAIWAN_MERCHANT_RULES) {
      const ruleName = `內建：${builtin.categoryName}`;
      if (existingNames.has(ruleName)) continue;

      let matchedCatId: string | null = null;
      for (const target of builtin.targetCategories) {
        const found = userCats.find(
          (c) => c.kind === "expense" && (c.name === target || c.name.includes(target)),
        );
        if (found) {
          matchedCatId = found.id;
          break;
        }
      }
      if (!matchedCatId) continue;

      await ctx.db.insert(categorizationRules).values({
        userId: ctx.user.id,
        name: ruleName,
        pattern: builtin.keywords.join(", "),
        matchType: "contains",
        categoryId: matchedCatId,
        priority,
        enabled: true,
      });
      existingNames.add(ruleName);
      priority += 10;
      inserted++;
    }
    return { inserted };
  }),

  /** Dry-run preview or apply user rules to existing transactions. */
  applyToExisting: protectedProcedure
    .input(
      z.object({
        dryRun: z.boolean().default(true),
        onlyUncategorized: z.boolean().default(true),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userRules = await ctx.db
        .select()
        .from(categorizationRules)
        .where(and(eq(categorizationRules.userId, ctx.user.id), eq(categorizationRules.enabled, true)))
        .orderBy(asc(categorizationRules.priority));

      if (userRules.length === 0) {
        return { matchedCount: 0, updatedCount: 0, samples: [] };
      }

      const conditions = [
        eq(transactions.userId, ctx.user.id),
        isNull(transactions.deletedAt),
        eq(transactions.type, "expense"),
      ];
      if (input.onlyUncategorized) {
        conditions.push(isNull(transactions.categoryId));
      }

      const txs = await ctx.db
        .select({
          id: transactions.id,
          statementSummary: transactions.statementSummary,
          note: transactions.note,
          categoryId: transactions.categoryId,
          amountMinor: transactions.amountMinor,
          occurredAt: transactions.occurredAt,
        })
        .from(transactions)
        .where(and(...conditions));

      const catMap = new Map(
        (
          await ctx.db
            .select({ id: categories.id, name: categories.name })
            .from(categories)
            .where(eq(categories.userId, ctx.user.id))
        ).map((c) => [c.id, c.name]),
      );

      const matches: Array<{
        txId: string;
        text: string;
        occurredAt: string;
        amountMinor: bigint;
        ruleName: string;
        newCategoryId: string;
        newCategoryName: string;
        noteOverride: string | null;
      }> = [];

      for (const tx of txs) {
        const text = [tx.statementSummary, tx.note].filter(Boolean).join(" ");
        const m = matchCategorizationRule(text, userRules);
        if (!m) continue;
        if (tx.categoryId === m.categoryId && (!m.noteOverride || tx.note === m.noteOverride)) {
          continue;
        }
        matches.push({
          txId: tx.id,
          text: tx.statementSummary || tx.note || "",
          occurredAt: tx.occurredAt.toISOString().slice(0, 10),
          amountMinor: tx.amountMinor,
          ruleName: m.ruleName,
          newCategoryId: m.categoryId,
          newCategoryName: catMap.get(m.categoryId) ?? "未知分類",
          noteOverride: m.noteOverride,
        });
      }

      let updatedCount = 0;
      if (!input.dryRun && matches.length > 0) {
        await ctx.db.transaction(async (dbTx) => {
          for (const item of matches) {
            await dbTx
              .update(transactions)
              .set({
                categoryId: item.newCategoryId,
                ...(item.noteOverride ? { note: item.noteOverride } : {}),
              })
              .where(and(eq(transactions.id, item.txId), eq(transactions.userId, ctx.user.id)));
            updatedCount++;
          }
          await dbTx.insert(auditLog).values({
            userId: ctx.user.id,
            action: "batch_rule_apply",
            entity: "transaction",
            summary: `套用分類規則更新 ${updatedCount} 筆交易`,
          });
        });
      }

      return {
        matchedCount: matches.length,
        updatedCount,
        samples: matches.slice(0, 20),
      };
    }),
});
