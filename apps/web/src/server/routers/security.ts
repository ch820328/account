import { apiTokens, auditLog, jobRuns, user } from "@acc/db";
import { collectUserFinancialRadarAlerts } from "@acc/core";
import { TRPCError } from "@trpc/server";
import { createHash, randomBytes } from "crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

function defaultAdminUsername(): string {
  return (process.env.ADMIN_USERNAME ?? "admin").toLowerCase();
}

export const securityRouter = router({
  /** Whether the seeded admin is still on the default password. */
  status: protectedProcedure.query(async ({ ctx }) => {
    const [u] = await ctx.db
      .select({ username: user.username, passwordChangedAt: user.passwordChangedAt })
      .from(user)
      .where(eq(user.id, ctx.user.id))
      .limit(1);

    const needsPasswordChange =
      !!u &&
      u.passwordChangedAt == null &&
      (u.username ?? "").toLowerCase() === defaultAdminUsername();

    return { needsPasswordChange };
  }),

  markPasswordChanged: protectedProcedure.mutation(async ({ ctx }) => {
    await ctx.db
      .update(user)
      .set({ passwordChangedAt: new Date() })
      .where(eq(user.id, ctx.user.id));
    await ctx.db.insert(auditLog).values({
      userId: ctx.user.id,
      action: "password_change",
      entity: "user",
      summary: "已更新登入密碼並登出其他裝置",
    });
    return { ok: true };
  }),

  /** Latest run of each background worker job (health surfacing). */
  jobRuns: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.select().from(jobRuns).orderBy(desc(jobRuns.ranAt));
  }),

  auditLog: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.userId, ctx.user.id))
      .orderBy(desc(auditLog.createdAt))
      .limit(50);
  }),

  /** Live preview of proactive financial radar alerts for the signed-in user. */
  radarPreview: protectedProcedure.query(async ({ ctx }) => {
    return collectUserFinancialRadarAlerts(ctx.db, ctx.user.id);
  }),

  listTokens: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        tokenPrefix: apiTokens.tokenPrefix,
        lastUsedAt: apiTokens.lastUsedAt,
        revokedAt: apiTokens.revokedAt,
        createdAt: apiTokens.createdAt,
      })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, ctx.user.id), isNull(apiTokens.revokedAt)))
      .orderBy(desc(apiTokens.createdAt));
  }),

  createToken: protectedProcedure
    .input(z.object({ name: z.string().min(1).max(64) }))
    .mutation(async ({ ctx, input }) => {
      const secret = `acc_${randomBytes(24).toString("hex")}`;
      const tokenHash = createHash("sha256").update(secret).digest("hex");
      const tokenPrefix = secret.slice(0, 12);

      const [created] = await ctx.db
        .insert(apiTokens)
        .values({
          userId: ctx.user.id,
          name: input.name.trim(),
          tokenHash,
          tokenPrefix,
        })
        .returning({
          id: apiTokens.id,
          name: apiTokens.name,
          tokenPrefix: apiTokens.tokenPrefix,
          createdAt: apiTokens.createdAt,
        });

      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "create_token",
        entity: "api_token",
        summary: `建立個人 API Token：${input.name.trim()} (${tokenPrefix}…)`,
      });

      return { ...created!, plainToken: secret };
    }),

  revokeToken: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [revoked] = await ctx.db
        .update(apiTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(apiTokens.id, input.id), eq(apiTokens.userId, ctx.user.id)))
        .returning();
      if (!revoked) throw new TRPCError({ code: "NOT_FOUND", message: "找不到 API Token" });

      await ctx.db.insert(auditLog).values({
        userId: ctx.user.id,
        action: "revoke_token",
        entity: "api_token",
        summary: `撤銷 API Token：${revoked.name}`,
      });
      return { ok: true };
    }),
});
