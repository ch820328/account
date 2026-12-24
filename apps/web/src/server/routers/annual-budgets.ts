import {
  annualBudgets,
  categoryBudgets,
  taxEstimates,
  transactions,
  categories,
  accounts,
  loanPaymentSchedules,
  type Database,
} from "@acc/db";
import { TRPCError } from "@trpc/server";
import { and, or, like, ilike, eq, asc, desc, gte, lt, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";
import { fromDecimal } from "@acc/money";
import {
  applyPriorEmployerToCompensation,
  calculateTaiwanTax,
  calculateBudgetAllocations,
  calculateLoanPeriodPayment,
  checkLatestMofTaxRules,
  prorateTransactionByPeriod,
  computeAnnualBudgetList,
  computeUtilityBudgetAccrual,
  evaluatePendingBudgetMonth,
  estimateAnnualMortgageInterestMinor,
  extractBillingPeriodFromNote,
  getAccountingDateParts,
  getAccountingMonthBounds,
  getAnnualTotalCompensation,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getUserPaydayDay,
  getUtilityKeyword,
  getTaxEstimateData,
  getTaxScheduledExpenseOptions,
  getTaxWorkspaceData,
  listTaiwanTaxRuleVersions,
  normalizeDeductionConfig,
  upsertTaiwanTaxRuleVersion,
  computeCashflowProjection,
  computeBudgetBills,
  type BudgetAllocationItem,
  type SafeToSpendSummary,
  type MajorCategoryEnvelopeData,
} from "@acc/core";

export {
  calculateTaiwanTax,
  prorateTransactionByPeriod,
  computeAnnualBudgetList,
  getTaxEstimateData,
  type SafeToSpendSummary,
  type MajorCategoryEnvelopeData,
};

export const annualBudgetsRouter = router({
  list: protectedProcedure
    .input(
      z
        .object({
          year: z.number().int().min(2020).max(2050).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const targetYear = input?.year ?? new Date().getFullYear();
      return computeAnnualBudgetList(ctx.db, ctx.user.id, targetYear);
    }),

  yearReadiness: protectedProcedure
    .input(
      z
        .object({
          targetYear: z.number().int().min(2020).max(2050).optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const taipeiToday = getTaipeiDateParts();
      const targetYear = input?.targetYear ?? taipeiToday.year;
      const prevYear = targetYear - 1;
      const nextYear = targetYear + 1;
      const yearsToInspect = [...new Set([prevYear, targetYear, nextYear])];

      const [catRows, annualRows, paydayDay] = await Promise.all([
        ctx.db
          .select({ year: categoryBudgets.year, categoryId: categoryBudgets.categoryId })
          .from(categoryBudgets)
          .where(and(eq(categoryBudgets.userId, ctx.user.id), inArray(categoryBudgets.year, yearsToInspect))),
        ctx.db
          .select({ year: annualBudgets.year, id: annualBudgets.id, name: annualBudgets.name })
          .from(annualBudgets)
          .where(eq(annualBudgets.userId, ctx.user.id)),
        getUserPaydayDay(ctx.db, ctx.user.id),
      ]);

      const countByYear = (rows: Array<{ year: number }>, y: number) =>
        rows.reduce((acc, r) => (r.year === y ? acc + 1 : acc), 0);

      // Mirrors `computeAnnualBudgetList` cross-year inheritance for non-tax recurring items
      const countEffectiveAnnual = (y: number) => {
        const activeKeys = new Set<string>();
        for (const r of annualRows) {
          const isTax = r.name.includes("綜合所得稅");
          if (isTax && r.year !== y) continue;
          activeKeys.add(isTax ? `__TAX_${y}` : r.name.trim().toLowerCase());
        }
        return activeKeys.size;
      };

      const directAnnualCount = countByYear(annualRows, targetYear);
      const effectiveAnnualCount = countEffectiveAnnual(targetYear);
      const nextDirectAnnualCount = countByYear(annualRows, nextYear);
      const nextEffectiveAnnualCount = countEffectiveAnnual(nextYear);

      return {
        taipeiYear: taipeiToday.year,
        taipeiMonth: taipeiToday.month,
        paydayDay,
        prevYear,
        targetYear,
        nextYear,
        prevCategoryBudgetCount: countByYear(catRows, prevYear),
        prevAnnualBudgetCount: countByYear(annualRows, prevYear),
        categoryBudgetCount: countByYear(catRows, targetYear),
        annualBudgetCount: directAnnualCount,
        effectiveAnnualBudgetCount: effectiveAnnualCount,
        inheritedAnnualBudgetCount: Math.max(0, effectiveAnnualCount - directAnnualCount),
        nextCategoryBudgetCount: countByYear(catRows, nextYear),
        nextAnnualBudgetCount: nextDirectAnnualCount,
        nextEffectiveAnnualBudgetCount: nextEffectiveAnnualCount,
      };
    }),

  copyFromPriorYear: protectedProcedure
    .input(
      z
        .object({
          fromYear: z.number().int().min(2020).max(2050),
          toYear: z.number().int().min(2020).max(2050),
          includeCategoryBudgets: z.boolean().default(true),
          includeAnnualBudgets: z.boolean().default(true),
        })
        .refine((v) => v.fromYear !== v.toYear, {
          message: "來源年份與目標年份不可相同",
        })
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.transaction(async (tx) => {
        let copiedCategoryCount = 0;
        let copiedAnnualCount = 0;

        if (input.includeCategoryBudgets) {
          const [sourceCats, existingCats] = await Promise.all([
            tx
              .select()
              .from(categoryBudgets)
              .where(and(eq(categoryBudgets.userId, ctx.user.id), eq(categoryBudgets.year, input.fromYear))),
            tx
              .select({ categoryId: categoryBudgets.categoryId })
              .from(categoryBudgets)
              .where(and(eq(categoryBudgets.userId, ctx.user.id), eq(categoryBudgets.year, input.toYear))),
          ]);
          const existingCatIds = new Set(existingCats.map((c) => c.categoryId));
          const toInsertCats = sourceCats.filter((c) => !existingCatIds.has(c.categoryId));
          if (toInsertCats.length > 0) {
            await tx
              .insert(categoryBudgets)
              .values(
                toInsertCats.map((c) => ({
                  userId: ctx.user.id,
                  year: input.toYear,
                  categoryId: c.categoryId,
                  amountMinor: c.amountMinor,
                  currency: c.currency,
                  monthlyOverridesJson: c.monthlyOverridesJson,
                })),
              )
              .onConflictDoNothing();
            copiedCategoryCount = toInsertCats.length;
          }
        }

        if (input.includeAnnualBudgets) {
          const [sourceAnnuals, existingAnnuals] = await Promise.all([
            tx
              .select()
              .from(annualBudgets)
              .where(and(eq(annualBudgets.userId, ctx.user.id), eq(annualBudgets.year, input.fromYear)))
              .orderBy(asc(annualBudgets.sortOrder), asc(annualBudgets.createdAt)),
            tx
              .select({ name: annualBudgets.name })
              .from(annualBudgets)
              .where(and(eq(annualBudgets.userId, ctx.user.id), eq(annualBudgets.year, input.toYear))),
          ]);
          const existingNames = new Set(existingAnnuals.map((a) => a.name.trim().toLowerCase()));
          const toInsertAnnuals = sourceAnnuals.filter(
            (a) => !existingNames.has(a.name.trim().toLowerCase()),
          );
          if (toInsertAnnuals.length > 0) {
            await tx.insert(annualBudgets).values(
              toInsertAnnuals.map((a) => ({
                userId: ctx.user.id,
                year: input.toYear,
                name: a.name,
                icon: a.icon,
                annualAmountMinor: a.annualAmountMinor,
                currency: a.currency,
                allocationType: a.allocationType,
                fundingSource: a.fundingSource,
                targetMonths: a.targetMonths,
                accountId: a.accountId,
                categoryId: a.categoryId,
                matchPattern: a.matchPattern,
                note: a.note,
                sortOrder: a.sortOrder,
              })),
            );
            copiedAnnualCount = toInsertAnnuals.length;
          }
        }

        return {
          copiedCategoryCount,
          copiedAnnualCount,
        };
      });
    }),

  cashflowProjection: protectedProcedure
    .input(
      z
        .object({
          year: z.number().int().min(2020).max(2050).optional(),
          accountId: z.string().uuid().optional(),
        })
        .optional()
    )
    .query(async ({ ctx, input }) => {
      const targetYear = input?.year ?? new Date().getFullYear();
      return computeCashflowProjection(ctx.db, ctx.user.id, targetYear, input?.accountId);
    }),

  create: protectedProcedure
    .input(
      z.object({
        year: z.number().int().default(2026),
        name: z.string().min(1, "請輸入項目名稱"),
        icon: z.string().optional().default("⚡"),
        annualAmount: z.string().min(1, "請輸入年度預算金額"),
        currency: z.string().optional().default("TWD"),
        allocationType: z.enum(["rolling", "fixed_months"]).default("rolling"),
        fundingSource: z.enum(["salary", "bonus", "stock"]).default("salary"),
        targetMonths: z.string().optional(),
        accountId: z.string().uuid().nullable().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        matchPattern: z.string().optional(),
        note: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const currency = (input.currency || "TWD").toUpperCase();
      const annualAmountMinor = fromDecimal(input.annualAmount.trim(), currency).amount;

      const existing = await ctx.db
        .select({ sortOrder: annualBudgets.sortOrder })
        .from(annualBudgets)
        .where(eq(annualBudgets.userId, ctx.user.id));
      const nextSort = existing.reduce((max, b) => Math.max(max, b.sortOrder), 0) + 1;

      const [created] = await ctx.db
        .insert(annualBudgets)
        .values({
          userId: ctx.user.id,
          year: input.year,
          name: input.name.trim(),
          icon: input.icon?.trim() || "⚡",
          annualAmountMinor,
          currency,
          allocationType: input.allocationType,
          fundingSource: input.fundingSource,
          targetMonths: input.targetMonths?.trim() || null,
          accountId: input.accountId || null,
          categoryId: input.categoryId || null,
          matchPattern: input.matchPattern?.trim() || input.name.trim(),
          note: input.note?.trim() || null,
          sortOrder: nextSort,
        })
        .returning();

      return created;
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        year: z.number().int().optional(),
        name: z.string().min(1, "請輸入項目名稱"),
        icon: z.string().optional(),
        annualAmount: z.string().optional(),
        currency: z.string().optional(),
        allocationType: z.enum(["rolling", "fixed_months"]).optional(),
        fundingSource: z.enum(["salary", "bonus", "stock"]).optional(),
        targetMonths: z.string().nullable().optional(),
        accountId: z.string().uuid().nullable().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        matchPattern: z.string().nullable().optional(),
        note: z.string().nullable().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select()
        .from(annualBudgets)
        .where(and(eq(annualBudgets.id, input.id), eq(annualBudgets.userId, ctx.user.id)))
        .limit(1);

      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "找不到年度預算項目" });

      const targetCurrency = (input.currency || existing.currency || "TWD").toUpperCase();
      let annualAmountMinor = existing.annualAmountMinor;
      if (input.annualAmount && input.annualAmount.trim() !== "") {
        annualAmountMinor = fromDecimal(input.annualAmount.trim(), targetCurrency).amount;
      }

      const [updated] = await ctx.db
        .update(annualBudgets)
        .set({
          // Preserve original year so editing a recurring item while viewing a future year never hides it from earlier years
          year: existing.year,
          name: input.name.trim(),
          icon: input.icon !== undefined ? input.icon.trim() : existing.icon,
          annualAmountMinor,
          currency: targetCurrency,
          allocationType: input.allocationType ?? existing.allocationType,
          fundingSource: input.fundingSource ?? existing.fundingSource,
          targetMonths: input.targetMonths !== undefined ? input.targetMonths : existing.targetMonths,
          accountId: input.accountId !== undefined ? input.accountId : existing.accountId,
          categoryId: input.categoryId !== undefined ? input.categoryId : existing.categoryId,
          matchPattern:
            input.matchPattern !== undefined
              ? (input.matchPattern?.trim() || null)
              : existing.matchPattern,
          note: input.note !== undefined ? input.note : existing.note,
          updatedAt: new Date(),
        })
        .where(and(eq(annualBudgets.id, input.id), eq(annualBudgets.userId, ctx.user.id)))
        .returning();

      return updated;
    }),

  setFundingSource: protectedProcedure
    .input(
      z.object({
        id: z.string().min(1),
        fundingSource: z.enum(["salary", "bonus", "stock"]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Support synthesized dynamic tax item IDs like "tax-2027" (filingYear = 2027, settling 2026 income)
      const taxMatch = input.id.match(/^tax-(\d{4})$/);
      if (taxMatch) {
        const filingYear = Number(taxMatch[1]);
        const incomeYear = filingYear - 1;
        const estimate = await getTaxEstimateData(ctx.db, ctx.user.id, incomeYear);
        const targetMonthsStr =
          estimate.installmentCount <= 1 ? "5" : estimate.installmentMonths.join(",");
        const taxName = `綜合所得稅（${incomeYear}年度所得）`;
        const [incomeTaxCat] = await ctx.db
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.userId, ctx.user.id),
              eq(categories.kind, "expense"),
              eq(categories.name, "所得稅"),
            ),
          )
          .limit(1);

        const [existingTax] = await ctx.db
          .select()
          .from(annualBudgets)
          .where(
            and(
              eq(annualBudgets.userId, ctx.user.id),
              eq(annualBudgets.year, filingYear),
              like(annualBudgets.name, "%綜合所得稅%"),
            ),
          )
          .limit(1);

        if (existingTax) {
          const [updated] = await ctx.db
            .update(annualBudgets)
            .set({ fundingSource: input.fundingSource, updatedAt: new Date() })
            .where(eq(annualBudgets.id, existingTax.id))
            .returning({ id: annualBudgets.id, fundingSource: annualBudgets.fundingSource });
          return updated!;
        }

        const [created] = await ctx.db
          .insert(annualBudgets)
          .values({
            userId: ctx.user.id,
            year: filingYear,
            name: taxName,
            icon: "🧾",
            annualAmountMinor: estimate.taxDueMinor,
            allocationType: "fixed_months",
            fundingSource: input.fundingSource,
            targetMonths: targetMonthsStr,
            accountId: estimate.accountId || null,
            categoryId: incomeTaxCat?.id ?? null,
            matchPattern: "綜合所得稅, 綜所稅",
            note: `${filingYear}年${targetMonthsStr}月繳納（結算 ${incomeYear} 年度所得）`,
          })
          .returning({ id: annualBudgets.id, fundingSource: annualBudgets.fundingSource });
        return created!;
      }

      const [updated] = await ctx.db
        .update(annualBudgets)
        .set({ fundingSource: input.fundingSource, updatedAt: new Date() })
        .where(and(eq(annualBudgets.id, input.id), eq(annualBudgets.userId, ctx.user.id)))
        .returning({ id: annualBudgets.id, fundingSource: annualBudgets.fundingSource });
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "找不到年度預算項目" });
      return updated;
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(annualBudgets)
        .where(and(eq(annualBudgets.id, input.id), eq(annualBudgets.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到年度預算項目" });
      return deleted;
    }),

  updateSort: protectedProcedure
    .input(z.array(z.object({ id: z.string(), sortOrder: z.number().int() })))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.transaction(async (tx) => {
        for (const item of input) {
          if (item.id.startsWith("loan-") || item.id.startsWith("tax-")) continue;
          await tx
            .update(annualBudgets)
            .set({ sortOrder: item.sortOrder, updatedAt: new Date() })
            .where(and(eq(annualBudgets.id, item.id), eq(annualBudgets.userId, ctx.user.id)));
        }
      });
      return { success: true };
    }),

  /**
   * Pending monthly items that need approval/confirmation for a given month.
   * Finds items scheduled for this month where actual spending is 0.
   */
  pendingMonthlyItems: protectedProcedure
    .input(
      z.object({
        year: z.number().int().optional(),
        month: z.number().int().min(1).max(12).optional(),
      }).optional()
    )
    .query(async ({ ctx, input }) => {
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const nowParts = getAccountingDateParts(new Date(), paydayDay);
      const targetYear = input?.year ?? nowParts.year;
      const targetMonth = input?.month ?? nowParts.month;

      const computed = await computeAnnualBudgetList(ctx.db, ctx.user.id, targetYear);
      const accountsList = await ctx.db
        .select()
        .from(accounts)
        .where(eq(accounts.userId, ctx.user.id));
      const accMap = new Map(accountsList.map((a) => [a.id, a]));

      // 撈取帶有 [計費區間] 的歷史交易以精準換算水電瓦斯實際應計金額
      const utilityTxs = await ctx.db
        .select({
          note: transactions.note,
          occurredAt: transactions.occurredAt,
          amountMinor: transactions.amountMinor,
        })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, ctx.user.id),
            isNull(transactions.deletedAt),
            like(transactions.note, "%[計費區間:%")
          )
        )
        .orderBy(desc(transactions.occurredAt));

      // Filter for items that have an expected amount in this targetMonth but actual is 0
      const pending = [];
      for (const item of computed.items) {
        // Auto-synced loan items are already scheduled and managed under upcoming bills (Section 1),
        // so exclude them here to prevent duplicate listing and double counting in pending budgets.
        if (item.isAutoLoan) continue;

        const monthInfo = item.months.find((m) => m.month === targetMonth);
        if (!monthInfo) continue;

        // Has an allocation or scheduled budget for this month
        const allocated = Number(monthInfo.allocatedMinor);
        const kw = getUtilityKeyword(item.name);
        const monthKeyStr = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;

        const matchingIntervals = kw
          ? utilityTxs
              .filter((tx) => tx.note && tx.note.includes(kw))
              .map((tx) => extractBillingPeriodFromNote(tx.note))
              .filter((p): p is { startDate: string; endDate: string } => p !== null)
          : [];

        const evalRes = evaluatePendingBudgetMonth({
          itemName: item.name,
          annualAmountMinor: item.annualAmountMinor,
          monthAllocatedMinor: monthInfo.allocatedMinor,
          monthActualMinor: monthInfo.actualMinor,
          monthKey: monthKeyStr,
          paydayDay,
          coveredUtilityPeriods: matchingIntervals,
        });

        // Utilities stay pending until all days of the accounting month are covered by `[計費區間]` bills;
        // regular fixed items wait only while actual === 0.
        if (evalRes.isPending) {
          const acc = item.accountId ? accMap.get(item.accountId) : null;
          const originalAmount = Math.round(allocated / 100);

          // 檢查是否為公用事業費用（水費、電費、瓦斯費）
          let accrualEstimation: {
            lastStartDate: string;
            lastEndDate: string;
            lastDays: number;
            lastAmount: number;
            dailyRate: number;
            daysSinceLast: number;
            accruedAmount: number;
          } | null = null;

          if (evalRes.utilityKeyword) {
            const matchedTx = utilityTxs.find((tx) => tx.note && tx.note.includes(evalRes.utilityKeyword!));
            const latestPeriod = matchedTx ? extractBillingPeriodFromNote(matchedTx.note) : null;
            if (matchedTx && latestPeriod) {
              const { startDate: startDateStr, endDate: endDateStr } = latestPeriod;
              const startD = new Date(`${startDateStr}T00:00:00+08:00`);
              const endD = new Date(`${endDateStr}T00:00:00+08:00`);

              const lastDays = Math.max(1, Math.round((endD.getTime() - startD.getTime()) / (1000 * 3600 * 24)) + 1);
              const lastAmount = Number(matchedTx.amountMinor) / 100;
              const todayIso = getTaipeiDateIso(new Date());
              const accr = computeUtilityBudgetAccrual(evalRes.monthlyBudgetMinor, endDateStr, todayIso);

              if (accr.daysSinceLast > 0) {
                accrualEstimation = {
                  lastStartDate: startDateStr,
                  lastEndDate: endDateStr,
                  lastDays,
                  lastAmount,
                  dailyRate: accr.dailyRate,
                  daysSinceLast: accr.daysSinceLast,
                  accruedAmount: accr.accruedAmount,
                };
              }
            }
          }

          // Monthly KPI & budget view reserves ONLY this accounting month's uncovered share,
          // while `accrualEstimation.accruedAmount` keeps the full cumulative unpaid bill estimate for payment.
          const estimatedAmount = Math.round(Number(evalRes.effectivePendingMinor) / 100);

          pending.push({
            budgetId: item.id,
            name: item.name,
            icon: item.icon,
            allocationType: item.allocationType,
            targetMonths: item.targetMonths,
            allocatedMinor: monthInfo.allocatedMinor,
            estimatedAmount,
            originalAllocatedAmount: originalAmount,
            accrualEstimation,
            accountId: item.accountId,
            accountName: acc?.name || null,
            accountType: acc?.type || null,
            accountCurrency: acc?.currency || "TWD",
            categoryId: item.categoryId,
            categoryName: item.categoryName,
            parentCategoryName: item.parentCategoryName,
            note: item.note,
          });
        }
      }

      return {
        year: targetYear,
        month: targetMonth,
        items: pending,
      };
    }),

  /**
   * One-click confirmation to settle an annual budget item as a real expense transaction.
   * Auto-creates the transaction with pre-bound account, category, and amount.
   */
  confirmSettlement: protectedProcedure
    .input(
      z.object({
        budgetId: z.string(),
        year: z.number().int().optional(),
        month: z.number().int().min(1).max(12).optional(),
        amount: z.string().min(1, "請輸入金額"),
        accountId: z.string().uuid().optional(),
        categoryId: z.string().uuid().optional(),
        occurredAt: z.string().optional(),
        note: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const accountingNow = getAccountingDateParts(new Date(), paydayDay);
      const targetYear = input.year ?? accountingNow.year;
      const targetMonth = input.month ?? accountingNow.month;

      return await ctx.db.transaction(async (tx) => {
        // 1. Auto-synced loan items are generated exclusively by `generateDueLoanPayments`
        // (which properly splits interest vs principal and advances `nextRunDate`).
        // Blocking manual settlement here prevents orphan transfers that corrupt loan principal.
        if (input.budgetId.startsWith("loan-")) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "房貸排程由系統自動扣款並正確拆分本金與利息，請勿於年度預算表重複手動入帳。",
          });
        }

        // 2. Fetch the annual budget record
        const [budget] = await tx
          .select()
          .from(annualBudgets)
          .where(and(eq(annualBudgets.id, input.budgetId), eq(annualBudgets.userId, ctx.user.id)))
          .limit(1);

        if (!budget) {
          throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的年度預算項目" });
        }

        // 2. Determine target account
        const targetAccountId = input.accountId || budget.accountId;
        if (!targetAccountId) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "請指定扣款帳戶（可於確認時選擇，或在預算設定中綁定預設帳戶）",
          });
        }

        const [acct] = await tx
          .select()
          .from(accounts)
          .where(and(eq(accounts.id, targetAccountId), eq(accounts.userId, ctx.user.id)))
          .limit(1);

        if (!acct) {
          throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的扣款帳戶" });
        }

        // 3. Determine category, currency, and amount
        const targetCategoryId = input.categoryId || budget.categoryId || null;
        const currency = acct.currency.toUpperCase();
        const { amount } = fromDecimal(input.amount.trim(), currency);

        // Determine date (default to today if inside target accounting month, otherwise midpoint of target accounting month)
        let dateObj = new Date();
        if (input.occurredAt) {
          dateObj = new Date(input.occurredAt);
        } else if (accountingNow.year !== targetYear || accountingNow.month !== targetMonth) {
          const monthKey = `${targetYear}-${String(targetMonth).padStart(2, "0")}`;
          const { start, end } = getAccountingMonthBounds(monthKey, paydayDay);
          dateObj = new Date(Math.floor((start.getTime() + end.getTime()) / 2));
        }

        const txNote = input.note?.trim() || `[年度預算] ${budget.name}`;

        // 4. Insert transaction
        const [createdTx] = await tx
          .insert(transactions)
          .values({
            userId: ctx.user.id,
            accountId: targetAccountId,
            categoryId: targetCategoryId,
            type: "expense",
            amountMinor: amount,
            currency,
            occurredAt: dateObj,
            note: txNote,
            source: "recurring",
          })
          .returning();

        return {
          success: true,
          transaction: createdTx,
        };
      });
    }),

  getTaxEstimate: protectedProcedure
    .input(z.object({ year: z.number().int().default(2026) }))
    .query(async ({ ctx, input }) => {
      return getTaxEstimateData(ctx.db, ctx.user.id, input.year);
    }),

  getTaxWorkspace: protectedProcedure
    .input(z.object({ year: z.number().int().min(2020).max(2050).default(2026) }))
    .query(async ({ ctx, input }) => {
      return getTaxWorkspaceData(ctx.db, ctx.user.id, input.year);
    }),

  listTaxRuleVersions: protectedProcedure.query(async ({ ctx }) => {
    return listTaiwanTaxRuleVersions(ctx.db);
  }),

  saveTaxRuleVersion: protectedProcedure
    .input(
      z.object({
        effectiveFromYear: z.number().int().min(2020).max(2050),
        generalExemptionTwd: z.number().int().min(0),
        seniorExemptionTwd: z.number().int().min(0),
        standardDeductionSingleTwd: z.number().int().min(0),
        standardDeductionMarriedTwd: z.number().int().min(0),
        salaryDeductionCapTwd: z.number().int().min(0),
        childDeductionFirstTwd: z.number().int().min(0),
        childDeductionAdditionalTwd: z.number().int().min(0),
        basicLivingExpensePerPersonTwd: z.number().int().min(0),
        brackets: z
          .array(
            z.object({
              maxNetTwd: z.number().int().nullable(),
              ratePercent: z.number().min(0).max(100),
              progressiveDiffTwd: z.number().int().min(0),
            }),
          )
          .min(1),
        sourceLabel: z.string().min(1).max(120),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return upsertTaiwanTaxRuleVersion(ctx.db, input);
    }),

  checkTaxRules: protectedProcedure
    .input(z.object({ year: z.number().int().default(2026) }))
    .mutation(async ({ ctx, input }) => {
      const res = await checkLatestMofTaxRules(input.year);
      if (res.liveDetected) {
        await upsertTaiwanTaxRuleVersion(ctx.db, {
          effectiveFromYear: input.year,
          generalExemptionTwd: res.rules.generalExemptionTwd,
          seniorExemptionTwd: res.rules.seniorExemptionTwd,
          standardDeductionSingleTwd: res.rules.standardDeductionSingleTwd,
          standardDeductionMarriedTwd: res.rules.standardDeductionMarriedTwd,
          salaryDeductionCapTwd: res.rules.salaryDeductionCapTwd,
          childDeductionFirstTwd: res.rules.childDeductionFirstTwd,
          childDeductionAdditionalTwd: res.rules.childDeductionAdditionalTwd,
          basicLivingExpensePerPersonTwd: res.rules.basicLivingExpensePerPersonTwd,
          brackets: res.rules.brackets,
          sourceLabel: res.rules.sourceLabel,
          sourceUrl: res.rules.sourceUrl,
        });
      }
      return res;
    }),

  saveTaxEstimate: protectedProcedure
    .input(
      z.object({
        year: z.number().int().default(2026),
        grossIncome: z.string().optional().default("0"),
        bonusIncome: z.string().optional().default("0"),
        stockGsuIncome: z.string().optional().default("0"),
        otherIncome: z.string().optional().default("0"),
        dependentsCount: z.number().int().min(1).max(20).default(1),
        elderlyDependentsCount: z.number().int().min(0).max(20).default(0),
        marriedFilingJointly: z.boolean().default(false),
        spouseHasSalary: z.boolean().default(false),
        spouseSalary: z.string().optional().default("0"),
        youngChildrenCount: z.number().int().min(0).max(10).default(0),
        autoSyncIncome: z.boolean().default(true),
        withheldTax: z.string().optional().default("0"),
        installmentCount: z.number().int().min(1).max(12).default(1),
        installmentStartMonth: z.number().int().min(1).max(12).default(5),
        accountId: z.string().uuid().nullable().optional(),
        deductionConfig: z
          .object({
            mode: z.enum(["auto", "itemized", "standard"]).default("auto"),
            autoSyncMortgageInterest: z.boolean().default(true),
            mortgageInterestTwd: z.number().min(0).default(0),
            autoSyncPayrollSocialInsurance: z.boolean().default(true),
            nhiExtraTwd: z.number().min(0).default(0),
            laborInsExtraTwd: z.number().min(0).default(0),
            insuranceMembers: z
              .array(
                z.object({
                  id: z.string(),
                  label: z.string(),
                  relation: z.enum(["self", "spouse", "child", "parent", "other"]).optional(),
                  birthDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
                  birthYear: z.number().int().min(1900).max(2100).nullable().optional(),
                  commercialTwd: z.number().min(0),
                  linkedBudgetIds: z.array(z.string()).optional().default([]),
                }),
              )
              .default([]),
            medicalTwd: z.number().min(0).default(0),
            donationGeneralTwd: z.number().min(0).default(0),
            donationUnlimitedTwd: z.number().min(0).default(0),
            disasterLossTwd: z.number().min(0).default(0),
            savingsInterestTwd: z.number().min(0).default(0),
            disabilityCount: z.number().int().min(0).max(20).default(0),
            longTermCareCount: z.number().int().min(0).max(20).default(0),
            educationTuitionCount: z.number().int().min(0).max(20).default(0),
            otherTaxes: z
              .object({
                properties: z
                  .array(
                    z.object({
                      id: z.string(),
                      name: z.string(),
                      houseMode: z.enum(["formula", "direct"]).default("formula"),
                      houseAssessedValueTwd: z.number().min(0).default(0),
                      houseUsage: z
                        .enum(["single_self", "self", "non_self", "commercial", "other"])
                        .default("single_self"),
                      houseRatePct: z.number().min(0).max(20).default(1.0),
                      houseDirectTwd: z.number().min(0).default(0),
                      landMode: z.enum(["formula", "direct"]).default("formula"),
                      landUnitDeclaredTwd: z.number().min(0).default(0),
                      landAreaSqm: z.number().min(0).default(0),
                      landTaxableTotalTwd: z.number().min(0).default(0),
                      landUsage: z.enum(["self", "general", "industrial", "public"]).default("self"),
                      landRatePct: z.number().min(0).max(20).default(0.2),
                      landDirectTwd: z.number().min(0).default(0),
                    }),
                  )
                  .default([]),
                vehicles: z
                  .array(
                    z.object({
                      id: z.string(),
                      name: z.string(),
                      category: z
                        .enum(["car_gas", "car_diesel", "car_ev", "moto_gas", "moto_ev"])
                        .default("car_gas"),
                      ccTierId: z.string().default("car_1800"),
                      licenseTaxOverrideTwd: z.number().min(0).nullable().default(null),
                      fuelFeeOverrideTwd: z.number().min(0).nullable().default(null),
                    }),
                  )
                  .default([]),
              })
              .optional(),
            priorEmployer: z
              .object({
                year: z.number().int().min(2000).max(2100),
                label: z.string(),
                currentEmployerMonths: z.number().min(0).max(12),
                priorMonths: z.number().min(0).max(12),
                priorMonthlyGrossTwd: z.number().min(0),
                priorMonthlyLaborInsTwd: z.number().min(0),
                priorMonthlyHealthInsTwd: z.number().min(0),
                priorMonthlyTaxExemptTwd: z.number().min(0),
                priorMonthlyWithheldTaxTwd: z.number().min(0),
                priorBonusOrStockTwd: z.number().min(0),
                annualHealthInsOverrideTwd: z.number().min(0).nullable().optional(),
              })
              .nullable()
              .optional(),
          })
          .optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      let grossIncomeMinor = fromDecimal(input.grossIncome.trim() || "0", "TWD").amount;
      let bonusIncomeMinor = fromDecimal(input.bonusIncome.trim() || "0", "TWD").amount;
      let stockGsuIncomeMinor = fromDecimal(input.stockGsuIncome.trim() || "0", "TWD").amount;
      let withheldTaxMinor = fromDecimal(input.withheldTax.trim() || "0", "TWD").amount;
      const otherIncomeMinor = fromDecimal(input.otherIncome?.trim() || "0", "TWD").amount;
      const spouseSalaryMinor = fromDecimal(input.spouseSalary?.trim() || "0", "TWD").amount;
      const effectiveSpouseHasSalary = spouseSalaryMinor > 0n || input.spouseHasSalary;
      const effectiveStartMonth =
        input.installmentCount <= 1
          ? 5
          : input.installmentStartMonth >= 6
            ? input.installmentStartMonth
            : 6;

      const [comp, ruleVersions, liveMortgageInterestMinor, scheduled] = await Promise.all([
        getAnnualTotalCompensation(ctx.db, ctx.user.id, input.year),
        listTaiwanTaxRuleVersions(ctx.db),
        estimateAnnualMortgageInterestMinor(ctx.db, ctx.user.id, input.year),
        getTaxScheduledExpenseOptions(ctx.db, ctx.user.id, input.year),
      ]);

      const deductionConfig = normalizeDeductionConfig(
        input.deductionConfig,
        input.dependentsCount,
        input.marriedFilingJointly,
        input.youngChildrenCount,
      );
      const effectiveComp = applyPriorEmployerToCompensation(
        comp,
        deductionConfig.priorEmployer,
        input.year,
      );

      if (input.autoSyncIncome) {
        const annualTaxExemptMinor =
          effectiveComp.annualTaxExemptPayrollMinor ?? effectiveComp.annualPensionSelfMinor;
        grossIncomeMinor =
          effectiveComp.annualPayrollGrossMinor > annualTaxExemptMinor
            ? effectiveComp.annualPayrollGrossMinor - annualTaxExemptMinor
            : effectiveComp.annualPayrollGrossMinor;
        bonusIncomeMinor = effectiveComp.annualBonusMinor;
        stockGsuIncomeMinor = effectiveComp.annualRsuTaxableMinor;
        withheldTaxMinor = effectiveComp.annualWithheldTaxMinor;
      }

      const liveHealthInsMinor = effectiveComp.annualHealthInsMinor ?? 0n;
      const liveLaborInsMinor = effectiveComp.annualLaborInsMinor ?? 0n;

      const calc = calculateTaiwanTax({
        incomeYear: input.year,
        ruleVersions,
        grossIncomeMinor,
        bonusIncomeMinor,
        stockGsuIncomeMinor,
        otherIncomeMinor,
        dependentsCount: input.dependentsCount,
        elderlyDependentsCount: input.elderlyDependentsCount,
        marriedFilingJointly: input.marriedFilingJointly,
        spouseHasSalary: effectiveSpouseHasSalary,
        spouseSalaryMinor,
        youngChildrenCount: input.youngChildrenCount,
        withheldTaxMinor,
        installmentCount: input.installmentCount,
        installmentStartMonth: effectiveStartMonth,
        deductionConfig,
        liveMortgageInterestMinor,
        liveHealthInsMinor,
        liveLaborInsMinor,
        linkedBudgetAmountById: scheduled.amountById,
      });

      const resolvedDependents = calc.resolvedHousehold.totalMembers;
      const resolvedElderly = calc.resolvedHousehold.elderlyCount;
      const resolvedYoungChildren = calc.resolvedHousehold.youngChildrenCount;

      const [saved] = await ctx.db
        .insert(taxEstimates)
        .values({
          userId: ctx.user.id,
          year: input.year,
          grossIncomeMinor,
          bonusIncomeMinor,
          stockGsuIncomeMinor,
          otherIncomeMinor,
          dependentsCount: resolvedDependents,
          elderlyDependentsCount: resolvedElderly,
          marriedFilingJointly: input.marriedFilingJointly,
          spouseHasSalary: effectiveSpouseHasSalary,
          spouseSalaryMinor,
          youngChildrenCount: resolvedYoungChildren,
          autoSyncIncome: input.autoSyncIncome,
          withheldTaxMinor,
          calculatedTaxMinor: calc.calculatedTaxMinor,
          taxDueMinor: calc.taxDueMinor,
          installmentCount: input.installmentCount,
          installmentStartMonth: effectiveStartMonth,
          deductionConfig,
          accountId: input.accountId || null,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [taxEstimates.userId, taxEstimates.year],
          set: {
            grossIncomeMinor,
            bonusIncomeMinor,
            stockGsuIncomeMinor,
            otherIncomeMinor,
            dependentsCount: resolvedDependents,
            elderlyDependentsCount: resolvedElderly,
            marriedFilingJointly: input.marriedFilingJointly,
            spouseHasSalary: effectiveSpouseHasSalary,
            spouseSalaryMinor,
            youngChildrenCount: resolvedYoungChildren,
            autoSyncIncome: input.autoSyncIncome,
            withheldTaxMinor,
            calculatedTaxMinor: calc.calculatedTaxMinor,
            taxDueMinor: calc.taxDueMinor,
            installmentCount: input.installmentCount,
            installmentStartMonth: effectiveStartMonth,
            deductionConfig,
            accountId: input.accountId || null,
            updatedAt: new Date(),
          },
        })
        .returning();

      // Keep materialized annual_budgets row for the FILING year (incomeYear + 1) in sync
      const filingYear = input.year + 1;
      const targetMonthsStr =
        input.installmentCount <= 1 ? "5" : calc.installmentMonths.join(",");
      await ctx.db
        .update(annualBudgets)
        .set({
          name: `綜合所得稅（${input.year}年度所得）`,
          annualAmountMinor: calc.taxDueMinor,
          targetMonths: targetMonthsStr,
          note:
            input.installmentCount <= 1
              ? `${filingYear}年5月一次繳納（結算 ${input.year} 年度所得）`
              : `${filingYear}年${calc.installmentMonths.join("/")}月分${input.installmentCount}期繳納（結算 ${input.year} 年度所得）`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(annualBudgets.userId, ctx.user.id),
            eq(annualBudgets.year, filingYear),
            like(annualBudgets.name, "%綜合所得稅%"),
          ),
        );

      return {
        ...saved,
        ...calc,
      };
    }),

  syncOtherTaxesToBudget: protectedProcedure
    .input(
      z.object({
        year: z.number().int().min(2020).max(2050),
        items: z
          .array(
            z.object({
              kind: z.enum(["house", "land", "license", "fuel"]),
              amountTwd: z.number().min(0),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const META: Record<
        "house" | "land" | "license" | "fuel",
        { name: string; month: string; matchPattern: string; icon: string; keyword: string }
      > = {
        house: { name: "房屋稅", month: "5", matchPattern: "房屋稅", icon: "🏠", keyword: "房屋稅" },
        land: { name: "地價稅", month: "11", matchPattern: "地價稅", icon: "🏞️", keyword: "地價稅" },
        license: {
          name: "牌照稅",
          month: "4",
          matchPattern: "牌照稅, 使用牌照稅",
          icon: "🚗",
          keyword: "牌照稅",
        },
        fuel: {
          name: "燃料費",
          month: "7",
          matchPattern: "燃料費, 汽燃費, 燃料使用費",
          icon: "⛽",
          keyword: "燃料費",
        },
      };

      const userCats = await ctx.db
        .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
        .from(categories)
        .where(and(eq(categories.userId, ctx.user.id), eq(categories.kind, "expense")));

      const taxParent = userCats.find((c) => !c.parentId && c.name.includes("稅"));

      const existingRows = await ctx.db
        .select()
        .from(annualBudgets)
        .where(and(eq(annualBudgets.userId, ctx.user.id), eq(annualBudgets.year, input.year)));

      const synced: string[] = [];

      for (const item of input.items) {
        const amtMinor = BigInt(Math.round(item.amountTwd * 100));
        if (amtMinor <= 0n) continue;
        const meta = META[item.kind];
        const existing = existingRows.find(
          (r) =>
            r.name.includes(meta.keyword) ||
            (item.kind === "fuel" && r.name.includes("汽燃費")),
        );

        const specificCat =
          userCats.find((c) => c.name.includes(meta.keyword)) ??
          (taxParent
            ? userCats.find((c) => c.parentId === taxParent.id) ?? taxParent
            : null);

        if (existing) {
          await ctx.db
            .update(annualBudgets)
            .set({
              annualAmountMinor: amtMinor,
              targetMonths: existing.targetMonths || meta.month,
              note: `由稅金試算同步（${input.year}年${meta.month}月開徵）`,
              updatedAt: new Date(),
            })
            .where(eq(annualBudgets.id, existing.id));
        } else {
          await ctx.db.insert(annualBudgets).values({
            userId: ctx.user.id,
            year: input.year,
            name: meta.name,
            icon: meta.icon,
            annualAmountMinor: amtMinor,
            allocationType: "fixed_months",
            fundingSource: "salary",
            targetMonths: meta.month,
            categoryId: specificCat?.id ?? null,
            matchPattern: meta.matchPattern,
            note: `由稅金試算同步（${input.year}年${meta.month}月開徵）`,
          });
        }
        synced.push(meta.name);
      }

      return { synced };
    }),

  applyTaxToCashflow: protectedProcedure
    .input(
      z.object({
        year: z.number().int().default(2026),
        accountId: z.string().uuid().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const incomeYear = input.year;
      const filingYear = incomeYear + 1;
      const estimate = await getTaxEstimateData(ctx.db, ctx.user.id, incomeYear);
      const targetAccount = input.accountId || estimate.accountId || null;
      const targetMonthsStr =
        estimate.installmentCount <= 1 ? "5" : estimate.installmentMonths.join(",");
      const taxName = `綜合所得稅（${incomeYear}年度所得）`;

      // Link automatically to the user's 所得稅 category (🧾 稅費 · 所得稅)
      const [incomeTaxCat] = await ctx.db
        .select({ id: categories.id })
        .from(categories)
        .where(
          and(
            eq(categories.userId, ctx.user.id),
            eq(categories.kind, "expense"),
            eq(categories.name, "所得稅"),
          ),
        )
        .limit(1);

      const [existing] = await ctx.db
        .select()
        .from(annualBudgets)
        .where(
          and(
            eq(annualBudgets.userId, ctx.user.id),
            eq(annualBudgets.year, filingYear),
            like(annualBudgets.name, "%綜合所得稅%")
          )
        )
        .limit(1);

      const noteText =
        estimate.installmentCount <= 1
          ? `${filingYear}年5月一次繳納（結算 ${incomeYear} 年度所得）`
          : `${filingYear}年${estimate.installmentMonths.join("/")}月分${estimate.installmentCount}期繳納（結算 ${incomeYear} 年度所得）`;

      if (existing) {
        const [updated] = await ctx.db
          .update(annualBudgets)
          .set({
            name: taxName,
            icon: "🧾",
            annualAmountMinor: estimate.taxDueMinor,
            allocationType: "fixed_months",
            fundingSource:
              existing.fundingSource === "salary" || existing.fundingSource === "stock" || existing.fundingSource === "bonus"
                ? existing.fundingSource
                : "bonus",
            targetMonths: targetMonthsStr,
            accountId: targetAccount,
            categoryId: incomeTaxCat?.id ?? existing.categoryId,
            note: noteText,
            updatedAt: new Date(),
          })
          .where(eq(annualBudgets.id, existing.id))
          .returning();
        return updated;
      } else {
        const [created] = await ctx.db
          .insert(annualBudgets)
          .values({
            userId: ctx.user.id,
            year: filingYear,
            name: taxName,
            icon: "🧾",
            annualAmountMinor: estimate.taxDueMinor,
            allocationType: "fixed_months",
            fundingSource: "bonus",
            targetMonths: targetMonthsStr,
            accountId: targetAccount,
            categoryId: incomeTaxCat?.id ?? null,
            matchPattern: "綜合所得稅, 綜所稅",
            note: noteText,
          })
          .returning();
        return created;
      }
    }),

  getItemBills: protectedProcedure
    .input(
      z.object({
        budgetId: z.string().uuid(),
        year: z.number().int().default(2026),
      })
    )
    .query(async ({ ctx, input }) => {
      try {
        return await computeBudgetBills(ctx.db, ctx.user.id, input.budgetId, input.year);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("找不到預算項目")) {
          throw new TRPCError({ code: "NOT_FOUND", message: "找不到預算項目" });
        }
        throw err;
      }
    }),

  saveBill: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        budgetId: z.string().uuid(),
        amount: z.string().regex(/^\d+(\.\d+)?$/, "請輸入有效金額"),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "請選擇計費起始日"),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "請選擇計費結束日"),
        paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "請選擇繳款日期"),
        accountId: z.string().uuid("請選擇扣款帳戶"),
        categoryId: z.string().uuid().optional().nullable(),
        note: z.string().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const [budget] = await ctx.db
        .select()
        .from(annualBudgets)
        .where(and(eq(annualBudgets.id, input.budgetId), eq(annualBudgets.userId, ctx.user.id)))
        .limit(1);
      if (!budget) throw new TRPCError({ code: "NOT_FOUND", message: "找不到指定的預算項目" });

      const amountMinor = fromDecimal(input.amount.trim(), "TWD").amount;
      const periodTag = `[計費區間: ${input.startDate} ~ ${input.endDate}]`;
      const cleanNote = (input.note || "").replace(/\[(?:計費區間|期間|計費週期|週期):[^\]]+\]\s*/g, "").trim();
      const finalNote = cleanNote ? `${periodTag} ${cleanNote}` : `${periodTag} ${budget.name}`;
      const catId = input.categoryId || budget.categoryId || null;

      if (input.id) {
        const [updated] = await ctx.db
          .update(transactions)
          .set({
            amountMinor,
            accountId: input.accountId,
            categoryId: catId,
            occurredAt: new Date(`${input.paidAt}T12:00:00+08:00`),
            note: finalNote,
          })
          .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
          .returning();
        return updated;
      } else {
        const [created] = await ctx.db
          .insert(transactions)
          .values({
            userId: ctx.user.id,
            accountId: input.accountId,
            categoryId: catId,
            type: "expense",
            currency: "TWD",
            amountMinor,
            occurredAt: new Date(`${input.paidAt}T12:00:00+08:00`),
            note: finalNote,
            source: "manual",
          })
          .returning();
        return created;
      }
    }),

  deleteBill: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const [deleted] = await ctx.db
        .delete(transactions)
        .where(and(eq(transactions.id, input.id), eq(transactions.userId, ctx.user.id)))
        .returning();
      if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "找不到此帳單交易" });
      return deleted;
    }),
});
