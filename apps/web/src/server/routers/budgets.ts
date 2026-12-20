import { accounts, categories, categoryBudgets, forecastSettings, transactions } from "@acc/db";
import {
  buildMonthRangeTxFilter,
  computeAnnualBudgetList,
  computeCategoryAnnualEnvelope,
  extractBillingPeriodFromNote,
  findRefundedCreditPairIds,
  getAccountingDateParts,
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getAnnualTotalCompensation,
  getBaseCurrency,
  getMultiYearCompensationForecast,
  getPillarSortIndex,
  getTaipeiDateParts,
  getTaxEstimateData,
  getUserPaydayDay,
  isAutoCalculatedBudgetCategory,
  isCashAllowanceInternalExpense,
  latestFxRates,
  listTaiwanTaxRuleVersions,
  matchAnnualBudgetTx,
  netExpenseMinor,
  offsetMonthKey,
  parseMatchKeywords,
  parsePerfCutoffMmdd,
  parseRefreshRatios,
  prorateAmountByPeriodMonths,
  refreshRsuStockPrices,
  toBaseMinor,
  type KnownScheduleItemForEnvelope,
} from "@acc/core";
import { fromDecimal } from "@acc/money";
import { TRPCError } from "@trpc/server";
import { and, asc, desc, eq, gte, ilike, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

import { decimalSchema as decimal } from "./shared";

export const budgetsRouter = router({
  /**
   * Top-Down Annual Category Envelope Budget overview:
   * - Each major category holds an Annual Total Budget (`category_budgets.amountMinor`).
   * - Known scheduled items from `annual_budgets` (+ auto-synced loans) in `targetYear` are deducted first.
   * - Remaining flexible budget is evenly distributed across 12 months (`monthlyFlexBaselineMinor`).
   * - Each month m (1..12) gets `expectedBudgetMinor = knownScheduled[m] + monthlyFlexBaseline`.
   * - Also provides full-year YTD actual, upcoming known bills, remaining annual budget,
   *   and `budgetMapByName` (selected month's dynamic budget) for Homepage Sankey integration.
   */
  list: protectedProcedure
    .input(
      z
        .object({
          month: z.string().regex(/^\d{4}-\d{2}$/).optional(),
          baseCurrency: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const paydayDay = await getUserPaydayDay(ctx.db, ctx.user.id);
      const targetMonth = input?.month || getAccountingMonthKey(new Date(), paydayDay);
      const [yNum, mNum] = targetMonth.split("-").map(Number);
      const targetYear = yNum || getAccountingDateParts(new Date(), paydayDay).year;
      const selectedMonthIdx = mNum || getAccountingDateParts(new Date(), paydayDay).month;
      const base = (input?.baseCurrency || getBaseCurrency()).toUpperCase();

      const currentMonthKey = getAccountingMonthKey(new Date(), paydayDay);
      // 3-month average always uses the 3 most recent completed prior months
      // (e.g. in 2026-12 -> 2026-09, 2026-10, 2026-11; when planning future years -> also anchored to completed months before today)
      const avg3AnchorMonth = targetMonth > currentMonthKey ? currentMonthKey : targetMonth;
      const months3 = [
        offsetMonthKey(avg3AnchorMonth, -1),
        offsetMonthKey(avg3AnchorMonth, -2),
        offsetMonthKey(avg3AnchorMonth, -3),
      ];
      const earliest3Month = months3[2]!;
      const yearStartMonth = `${targetYear}-01`;
      const yearEndMonth = `${targetYear}-12`;
      const queryStartMonth = earliest3Month < yearStartMonth ? earliest3Month : yearStartMonth;
      const periodQueryStart = getAccountingMonthBounds(queryStartMonth, paydayDay).start;
      const periodLookaheadEnd = new Date(
        getAccountingMonthBounds(yearEndMonth, paydayDay).end.getTime() + 105 * 86_400_000,
      );

      // Refresh stale (> 15 min) RSU quotes in background without blocking budgets.list DB reads
      void refreshRsuStockPrices(ctx.db, ctx.user.id, { maxAgeMinutes: 15 }).catch((err) => {
        console.warn("[budgets.list] background RSU quote refresh failed:", err);
      });

      const [cats, budgets, rates, txRows, cashAccounts, taxRuleVersions, fsRows] = await Promise.all([
        ctx.db
          .select()
          .from(categories)
          .where(and(eq(categories.userId, ctx.user.id), eq(categories.kind, "expense")))
          .orderBy(asc(categories.sortOrder), asc(categories.name)),
        ctx.db
          .select()
          .from(categoryBudgets)
          .where(and(eq(categoryBudgets.userId, ctx.user.id), lte(categoryBudgets.year, targetYear)))
          .orderBy(asc(categoryBudgets.year)),
        latestFxRates(ctx.db),
        ctx.db
          .select({
            id: transactions.id,
            type: transactions.type,
            accountId: transactions.accountId,
            accountType: accounts.type,
            categoryId: transactions.categoryId,
            amountMinor: transactions.amountMinor,
            reimbursableMinor: transactions.reimbursableMinor,
            expenseScope: transactions.expenseScope,
            fxRateToBase: transactions.fxRateToBase,
            currency: transactions.currency,
            occurredAt: transactions.occurredAt,
            statementMonth: transactions.statementMonth,
            statementSummary: transactions.statementSummary,
            note: transactions.note,
            loanPaymentScheduleId: transactions.loanPaymentScheduleId,
          })
          .from(transactions)
          .leftJoin(accounts, eq(transactions.accountId, accounts.id))
          .where(
            and(
              eq(transactions.userId, ctx.user.id),
              or(
                eq(transactions.type, "expense"),
                and(eq(transactions.type, "income"), eq(accounts.type, "credit")),
              ),
              ne(transactions.source, "payroll"),
              ne(transactions.source, "reconciliation"),
              or(
                buildMonthRangeTxFilter(queryStartMonth, yearEndMonth, paydayDay),
                and(
                  isNull(transactions.deletedAt),
                  or(
                    ilike(transactions.note, "%[計費區間:%"),
                    ilike(transactions.note, "%[計費週期:%"),
                    ilike(transactions.note, "%[期間:%"),
                    ilike(transactions.note, "%[週期:%"),
                  ),
                  gte(transactions.occurredAt, periodQueryStart),
                  lt(transactions.occurredAt, periodLookaheadEnd),
                ),
              ),
            ),
          ),
        ctx.db
          .select({ id: accounts.id })
          .from(accounts)
          .where(and(eq(accounts.userId, ctx.user.id), eq(accounts.type, "cash"))),
        listTaiwanTaxRuleVersions(ctx.db),
        ctx.db
          .select({ hireDate: forecastSettings.hireDate })
          .from(forecastSettings)
          .where(eq(forecastSettings.userId, ctx.user.id))
          .limit(1),
      ]);
      const hireDate = fsRows[0]?.hireDate ?? null;
      const effectiveYearStartMonth =
        hireDate && hireDate.startsWith(`${targetYear}-`)
          ? hireDate.slice(0, 7)
          : yearStartMonth;

      // Bank -> Cash ATM withdrawals count as 零用金 (allowance) spending to match dashboard 現金錢袋
      const cashAccountIds = cashAccounts.map((a) => a.id);
      const allowanceCatId =
        cats.find((c) => !c.parentId && c.name.includes("零用金"))?.id ?? null;
      const cashWithdrawalRows =
        cashAccountIds.length > 0 && allowanceCatId
          ? await ctx.db
              .select({
                amountMinor: transactions.amountMinor,
                currency: transactions.currency,
                occurredAt: transactions.occurredAt,
                statementMonth: transactions.statementMonth,
                accountId: transactions.accountId,
              })
              .from(transactions)
              .where(
                and(
                  eq(transactions.userId, ctx.user.id),
                  eq(transactions.type, "transfer"),
                  inArray(transactions.transferAccountId, cashAccountIds),
                  ne(transactions.source, "reconciliation"),
                  buildMonthRangeTxFilter(queryStartMonth, yearEndMonth, paydayDay),
                ),
              )
          : [];

      const [compensation, multiYearForecast] = await Promise.all([
        getAnnualTotalCompensation(ctx.db, ctx.user.id, targetYear, base, rates, 15),
        getMultiYearCompensationForecast(
          ctx.db,
          ctx.user.id,
          Math.min(targetYear, getTaipeiDateParts().year),
          base,
          rates,
          15,
        ),
      ]);
      const [taxEstimate, filingTaxEstimate] = await Promise.all([
        // Tax on targetYear's income (filed & paid in targetYear + 1 May)
        getTaxEstimateData(ctx.db, ctx.user.id, targetYear, compensation, taxRuleVersions),
        // Tax actually PAID in targetYear May (calculated on targetYear - 1 income)
        getTaxEstimateData(ctx.db, ctx.user.id, targetYear - 1, undefined, taxRuleVersions),
      ]);
      const annualList = await computeAnnualBudgetList(
        ctx.db,
        ctx.user.id,
        targetYear,
        filingTaxEstimate,
      );

      // Identify transaction IDs matched by annual budgets (both salary and non-salary pools)
      const nonSalaryFundedTxIds = new Set<string>();
      const allScheduledTxIds = new Set<string>();
      for (const ab of annualList.items) {
        for (const m of ab.months) {
          const ids = m.transactionIds && m.transactionIds.length > 0 ? m.transactionIds : m.transactionId ? [m.transactionId] : [];
          for (const txId of ids) {
            allScheduledTxIds.add(txId);
            if (ab.fundingSource === "stock" || ab.fundingSource === "bonus") {
              nonSalaryFundedTxIds.add(txId);
            }
          }
        }
      }
      const budgetMatchers = annualList.items.map((ab) => ({
        ab,
        keywords: parseMatchKeywords(ab.matchPattern),
      }));

      // Resolve each category's budget row from targetYear or fallback to the latest configured prior year (< targetYear)
      const budgetByCat = new Map<string, (typeof budgets)[number]>();
      for (const b of budgets) {
        budgetByCat.set(b.categoryId, b);
      }
      const catMap = new Map(cats.map((c) => [c.id, c]));

      const actualSelectedById = new Map<string, bigint>();
      const sum3MonthById = new Map<string, bigint>();
      const ytdActualById = new Map<string, bigint>();
      // Per categoryId -> Map<month(1..12), bigint> in targetYear
      const yearMonthlyById = new Map<string, Map<number, bigint>>();

      // Unscheduled (non-planned / ad-hoc) expense tracking across all expense transactions
      const unscheduledYtdByParent = new Map<string, bigint>();
      const unscheduledMonthByParent = new Map<string, bigint>();
      const unscheduledSum3ByParent = new Map<string, bigint>();
      const unscheduledCountByParent = new Map<string, number>();
      let unscheduledYtdTotalMinor = 0n;
      let unscheduledMonthTotalMinor = 0n;
      let unscheduledSum3TotalMinor = 0n;
      let unscheduledTxCountYtd = 0;
      let scheduledYtdTotalMinor = 0n;
      const unscheduledMonthTxIds: string[] = [];
      const unscheduledYtdTxs: {
        id: string;
        date: string;
        parentId: string;
        parentName: string;
        categoryName: string;
        note: string;
        amountMinor: bigint;
      }[] = [];

      // Cancel exact credit-card charge + refund pairs (e.g. +$1,990 and -$1,990 on same merchant/card)
      const { refundedExpenseIds, matchedRefundIds } = findRefundedCreditPairIds(txRows);

      for (const r of txRows) {
        if (refundedExpenseIds.has(r.id) || matchedRefundIds.has(r.id)) continue;
        // Skip internal cash-pocket expenses (already counted via Bank -> Cash ATM withdrawal in 零用金)
        if (r.type === "expense" && isCashAllowanceInternalExpense(r.accountType, r.expenseScope)) continue;

        const effMonth = r.statementMonth?.trim() || getAccountingMonthKey(r.occurredAt, paydayDay);
        const effectiveMinor =
          r.type === "expense" ? netExpenseMinor(r.amountMinor, r.reimbursableMinor) : r.amountMinor;
        const rawBaseAmt = toBaseMinor(effectiveMinor, r.currency, base, rates, r.fxRateToBase);
        const isCreditRefund = r.type === "income" && r.accountType === "credit";
        const baseAmt = isCreditRefund ? -rawBaseAmt : rawBaseAmt;
        const noteLower = [r.statementSummary, r.note].filter(Boolean).join(" ").toLowerCase();
        const txIsoDate = new Date(new Date(r.occurredAt).getTime() + 8 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        const isAfterHire = !hireDate || !hireDate.startsWith(`${targetYear}-`) || txIsoDate >= hireDate;

        // Classify whether this transaction belongs to a scheduled annual budget / loan / income tax
        const isScheduledTx =
          allScheduledTxIds.has(r.id) ||
          Boolean(r.loanPaymentScheduleId) ||
          noteLower.includes("綜合所得稅") ||
          noteLower.includes("綜所稅") ||
          budgetMatchers.some(({ ab, keywords }) => matchAnnualBudgetTx(r, ab, keywords, catMap));

        // Route non-cash personal allowance expenses to 零用金 budget (not to 食/衣/住/樂)
        const effectiveCatId =
          r.type === "expense" && r.expenseScope === "allowance" && allowanceCatId
            ? allowanceCatId
            : r.categoryId;

        let countedUnscheduledYtd = false;
        const applySlice = (sliceMonth: string, sliceAmt: bigint) => {
          if (sliceAmt === 0n) return;
          const isInTargetYear =
            sliceMonth >= effectiveYearStartMonth && sliceMonth <= yearEndMonth && isAfterHire;
          const isInMonths3 = months3.includes(sliceMonth);
          const isInTargetMonth = sliceMonth === targetMonth;

          if (isScheduledTx) {
            if (isInTargetYear) scheduledYtdTotalMinor += sliceAmt;
          } else {
            const catObj = effectiveCatId ? catMap.get(effectiveCatId) : undefined;
            const parentObj = catObj?.parentId ? catMap.get(catObj.parentId) : catObj;
            const pId = parentObj?.id ?? "__uncategorized__";
            const pName = parentObj?.name ?? "未分類";

            if (isInTargetMonth) {
              unscheduledMonthTotalMinor += sliceAmt;
              if (!isCreditRefund) unscheduledMonthTxIds.push(r.id);
              unscheduledMonthByParent.set(pId, (unscheduledMonthByParent.get(pId) ?? 0n) + sliceAmt);
            }
            if (isInMonths3) {
              unscheduledSum3TotalMinor += sliceAmt;
              unscheduledSum3ByParent.set(pId, (unscheduledSum3ByParent.get(pId) ?? 0n) + sliceAmt);
            }
            if (isInTargetYear) {
              unscheduledYtdTotalMinor += sliceAmt;
              unscheduledYtdByParent.set(pId, (unscheduledYtdByParent.get(pId) ?? 0n) + sliceAmt);
              if (!isCreditRefund && !countedUnscheduledYtd) {
                countedUnscheduledYtd = true;
                unscheduledTxCountYtd++;
                unscheduledCountByParent.set(pId, (unscheduledCountByParent.get(pId) ?? 0) + 1);
                const dt = new Date(new Date(r.occurredAt).getTime() + 8 * 3600 * 1000);
                const dateIso = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
                unscheduledYtdTxs.push({
                  id: r.id,
                  date: dateIso,
                  parentId: pId,
                  parentName: pName,
                  categoryName: catObj?.name ?? "未分類",
                  note: (r.note || "").trim() || (r.statementSummary || "").trim() || (catObj?.name ?? "未備註"),
                  amountMinor: sliceAmt,
                });
              }
            }
          }

          if (!effectiveCatId) return;
          if (nonSalaryFundedTxIds.has(r.id)) return;

          if (isInTargetMonth) {
            actualSelectedById.set(effectiveCatId, (actualSelectedById.get(effectiveCatId) ?? 0n) + sliceAmt);
          }
          if (isInMonths3) {
            sum3MonthById.set(effectiveCatId, (sum3MonthById.get(effectiveCatId) ?? 0n) + sliceAmt);
          }
          if (isInTargetYear) {
            ytdActualById.set(effectiveCatId, (ytdActualById.get(effectiveCatId) ?? 0n) + sliceAmt);
            const mIdx = parseInt(sliceMonth.slice(5), 10);
            if (mIdx >= 1 && mIdx <= 12) {
              let mMap = yearMonthlyById.get(effectiveCatId);
              if (!mMap) {
                mMap = new Map<number, bigint>();
                yearMonthlyById.set(effectiveCatId, mMap);
              }
              mMap.set(mIdx, (mMap.get(mIdx) ?? 0n) + sliceAmt);
            }
          }
        };

        const explicitPeriod = extractBillingPeriodFromNote(r.note);
        if (explicitPeriod && r.type === "expense") {
          const proratedMap = prorateAmountByPeriodMonths(
            baseAmt,
            explicitPeriod.startDate,
            explicitPeriod.endDate,
            paydayDay,
          );
          if (proratedMap.size > 0) {
            for (const [sliceMonth, sliceAmt] of proratedMap.entries()) {
              applySlice(sliceMonth, sliceAmt);
            }
          } else {
            applySlice(effMonth, baseAmt);
          }
        } else {
          applySlice(effMonth, baseAmt);
        }
      }

      // Fold ATM cash withdrawals (bank -> cash transfers) into 零用金 category totals
      if (allowanceCatId && cashWithdrawalRows.length > 0) {
        const cashIdSet = new Set(cashAccountIds);
        for (const w of cashWithdrawalRows) {
          if (cashIdSet.has(w.accountId)) continue;
          const baseAmt = toBaseMinor(w.amountMinor, w.currency, base, rates);
          if (baseAmt <= 0n) continue;
          const effMonth = w.statementMonth?.trim() || getAccountingMonthKey(w.occurredAt, paydayDay);
          if (effMonth === targetMonth) {
            actualSelectedById.set(allowanceCatId, (actualSelectedById.get(allowanceCatId) ?? 0n) + baseAmt);
          }
          if (months3.includes(effMonth)) {
            sum3MonthById.set(allowanceCatId, (sum3MonthById.get(allowanceCatId) ?? 0n) + baseAmt);
          }
          if (effMonth >= effectiveYearStartMonth && effMonth <= yearEndMonth) {
            ytdActualById.set(allowanceCatId, (ytdActualById.get(allowanceCatId) ?? 0n) + baseAmt);
            const mIdx = parseInt(effMonth.slice(5), 10);
            if (mIdx >= 1 && mIdx <= 12) {
              let mMap = yearMonthlyById.get(allowanceCatId);
              if (!mMap) {
                mMap = new Map<number, bigint>();
                yearMonthlyById.set(allowanceCatId, mMap);
              }
              mMap.set(mIdx, (mMap.get(mIdx) ?? 0n) + baseAmt);
            }
          }
        }
      }

      if (unscheduledMonthTotalMinor < 0n) unscheduledMonthTotalMinor = 0n;
      if (unscheduledYtdTotalMinor < 0n) unscheduledYtdTotalMinor = 0n;
      if (unscheduledSum3TotalMinor < 0n) unscheduledSum3TotalMinor = 0n;

      const items = cats.map((c) => {
        let displayName = c.name;
        let parentName: string | null = null;
        if (c.parentId) {
          const parent = catMap.get(c.parentId);
          if (parent) {
            displayName = `${parent.name} · ${c.name}`;
            parentName = parent.name;
          }
        }
        const sum3 = sum3MonthById.get(c.id) ?? 0n;
        const avg3 = sum3 / 3n;

        return {
          categoryId: c.id,
          name: displayName,
          rawName: c.name,
          parentId: c.parentId,
          parentName,
          isParent: !c.parentId,
          currency: budgetByCat.get(c.id)?.currency ?? base,
          budgetMinor: budgetByCat.get(c.id)?.amountMinor ?? null,
          actualMinor: actualSelectedById.get(c.id) ?? 0n,
          ytdActualMinor: ytdActualById.get(c.id) ?? 0n,
          avg3MonthMinor: avg3,
        };
      });

      // Group known scheduled items (`annual_budgets` + auto-synced loans) by root parent category ID
      // Separate 3 funding pools:
      //   1. "salary" -> included in monthly salary category envelopes
      //   2. "bonus"  -> paid from March bonus pool (excluded from monthly salary)
      //   3. "stock"  -> paid from 1/3 RSU GSU sale pool (excluded from monthly salary)
      const knownByParentId = new Map<string, KnownScheduleItemForEnvelope[]>();
      type SpecialFundedItemSummary = {
        id: string;
        name: string;
        icon: string | null;
        fundingSource: "bonus" | "stock";
        annualBaseMinor: bigint;
        actualBaseMinor: bigint;
        targetMonths: string | null;
        isAutoTax?: boolean;
      };
      const bonusFundedByParentId = new Map<string, SpecialFundedItemSummary[]>();
      const stockFundedByParentId = new Map<string, SpecialFundedItemSummary[]>();
      let totalBonusFundedBudgetMinor = 0n;
      let totalBonusFundedActualMinor = 0n;
      let totalStockFundedBudgetMinor = 0n;
      let totalStockFundedActualMinor = 0n;

      for (const ab of annualList.items) {
        const rootId = ab.parentCategoryId || ab.categoryId;
        const itemCur = (ab.currency || "TWD").toUpperCase();
        const convertItemMinor = (minor: bigint): bigint =>
          itemCur === base ? minor : toBaseMinor(minor, itemCur, base, rates);
        const annualBaseMinor =
          ab.baseAnnualAmountMinor !== undefined && base === "TWD"
            ? ab.baseAnnualAmountMinor
            : convertItemMinor(ab.annualAmountMinor);
        const actualBaseMinor =
          ab.baseSpentAmountMinor !== undefined && base === "TWD"
            ? ab.baseSpentAmountMinor
            : convertItemMinor(ab.spentAmountMinor);

        if (ab.fundingSource === "bonus") {
          totalBonusFundedBudgetMinor += annualBaseMinor;
          totalBonusFundedActualMinor += actualBaseMinor;
          if (rootId) {
            const list = bonusFundedByParentId.get(rootId) ?? [];
            list.push({
              id: ab.id,
              name: ab.name,
              icon: ab.icon ?? null,
              fundingSource: "bonus",
              annualBaseMinor,
              actualBaseMinor,
              targetMonths: ab.targetMonths ?? null,
              isAutoTax: Boolean(ab.isAutoTax),
            });
            bonusFundedByParentId.set(rootId, list);
          }
          continue;
        }

        if (ab.fundingSource === "stock") {
          totalStockFundedBudgetMinor += annualBaseMinor;
          totalStockFundedActualMinor += actualBaseMinor;
          if (rootId) {
            const list = stockFundedByParentId.get(rootId) ?? [];
            list.push({
              id: ab.id,
              name: ab.name,
              icon: ab.icon ?? null,
              fundingSource: "stock",
              annualBaseMinor,
              actualBaseMinor,
              targetMonths: ab.targetMonths ?? null,
              isAutoTax: Boolean(ab.isAutoTax),
            });
            stockFundedByParentId.set(rootId, list);
          }
          continue;
        }

        if (!rootId) continue;

        const entry: KnownScheduleItemForEnvelope = {
          id: ab.id,
          name: ab.name,
          icon: ab.icon ?? null,
          isAutoLoan: ab.isAutoLoan,
          isAutoTax: ab.isAutoTax,
          allocationType: ab.allocationType,
          targetMonths: ab.targetMonths ?? null,
          annualBaseMinor,
          months: ab.months.map((m) => ({
            month: m.month,
            allocatedBaseMinor: convertItemMinor(m.allocatedMinor),
            actualBaseMinor: convertItemMinor(m.actualMinor),
            isActual: m.isActual,
          })),
        };

        const list = knownByParentId.get(rootId);
        if (list) list.push(entry);
        else knownByParentId.set(rootId, [entry]);
      }

      // Build structured parent groups using the shared Top-Down Annual Envelope engine.
      // Each category's `annualBudgetMinor` is the GRAND TOTAL annual budget across all funding pools:
      //   salaryAnnualBudgetMinor = max(0, annualBudgetMinor - bonusFunded - stockFunded)
      // Items already carved out to Bonus or GSU are deducted first; the remainder is funded by monthly salary.
      // For `稅費`, `貸款`, and `醫療保險`, the grand total annual budget is auto-calculated from that year's
      // exact known schedules across all pools (no rounding up, so no phantom remainder is spread across months).

      const parentCats = cats.filter((c) => !c.parentId);
      const autoBudgetSyncQueue: {
        categoryId: string;
        amountMinor: bigint;
        monthlyOverridesJson: string | null;
      }[] = [];
      const currentCalYear = getTaipeiDateParts().year;

      const groups = parentCats.map((p) => {
        const children = items.filter((i) => i.parentId === p.id);

        // Combine monthly actuals across parent + all children (already excludes bonus/stock matched txs)
        const actualByMonth = new Map<number, bigint>();
        const actualSubItemsByMonth = new Map<number, { name: string; amountMinor: bigint }[]>();
        const memberEntries: { id: string; name: string }[] = [
          { id: p.id, name: p.name },
          ...children.map((ch) => ({ id: ch.categoryId, name: ch.name })),
        ];
        for (const mem of memberEntries) {
          const mMap = yearMonthlyById.get(mem.id);
          if (!mMap) continue;
          for (const [mIdx, amt] of mMap.entries()) {
            actualByMonth.set(mIdx, (actualByMonth.get(mIdx) ?? 0n) + amt);
            if (amt > 0n) {
              const list = actualSubItemsByMonth.get(mIdx) ?? [];
              list.push({ name: mem.name, amountMinor: amt });
              actualSubItemsByMonth.set(mIdx, list);
            }
          }
        }
        for (const list of actualSubItemsByMonth.values()) {
          list.sort((a, b) => Number(b.amountMinor - a.amountMinor));
        }

        const knownItems = knownByParentId.get(p.id) ?? [];
        const bonusFundedItems = bonusFundedByParentId.get(p.id) ?? [];
        const bonusFundedKnownAnnualMinor = bonusFundedItems.reduce((s, i) => s + i.annualBaseMinor, 0n);
        const bonusFundedActualMinor = bonusFundedItems.reduce((s, i) => s + i.actualBaseMinor, 0n);
        const stockFundedItems = stockFundedByParentId.get(p.id) ?? [];
        const stockFundedKnownAnnualMinor = stockFundedItems.reduce((s, i) => s + i.annualBaseMinor, 0n);
        const stockFundedActualMinor = stockFundedItems.reduce((s, i) => s + i.actualBaseMinor, 0n);
        const externalFundedAnnualMinor = bonusFundedKnownAnnualMinor + stockFundedKnownAnnualMinor;
        const salaryKnownRawMinor = knownItems.reduce((s, ki) => s + ki.annualBaseMinor, 0n);

        const isAutoCalculatedBudget = isAutoCalculatedBudgetCategory(p.name);
        const storedBudgetMinor = budgetByCat.get(p.id)?.amountMinor ?? 0n;
        const annualTotalBudgetMinor = isAutoCalculatedBudget
          ? salaryKnownRawMinor + externalFundedAnnualMinor
          : storedBudgetMinor;

        if (isAutoCalculatedBudget && annualTotalBudgetMinor !== storedBudgetMinor) {
          autoBudgetSyncQueue.push({
            categoryId: p.id,
            amountMinor: annualTotalBudgetMinor,
            // Auto-calculated categories (Loans, Taxes, Medical/Insurance) derive pool & month schedules dynamically;
            // never copy prior-year manual monthlyOverridesJson into future years.
            monthlyOverridesJson: null,
          });
        }

        const salaryAnnualBudgetMinor =
          annualTotalBudgetMinor > externalFundedAnnualMinor
            ? annualTotalBudgetMinor - externalFundedAnnualMinor
            : 0n;

        const envelope = computeCategoryAnnualEnvelope({
          annualBudgetMinor: salaryAnnualBudgetMinor,
          knownItems,
          actualByMonth,
          selectedMonthIdx,
          currentMonthIdx: annualList.currentMonthIdx,
        });

        const totalKnownAllPoolsMinor = envelope.knownAnnualMinor + externalFundedAnnualMinor;
        const isKnownOverTotalBudget =
          annualTotalBudgetMinor > 0n && totalKnownAllPoolsMinor > annualTotalBudgetMinor;

        const directActualMinor = actualSelectedById.get(p.id) ?? 0n;
        const childrenActualSumMinor = children.reduce((sum, ch) => sum + ch.actualMinor, 0n);
        const totalActualMinor = directActualMinor + childrenActualSumMinor;

        const directAvg3 = (sum3MonthById.get(p.id) ?? 0n) / 3n;
        const childrenAvg3 = children.reduce((sum, ch) => sum + ch.avg3MonthMinor, 0n);
        const totalAvg3MonthMinor = directAvg3 + childrenAvg3;

        return {
          parentId: p.id,
          parentName: p.name,
          isAutoCalculatedBudget,
          // Grand total annual budget (across salary + bonus + GSU)
          annualBudgetMinor: annualTotalBudgetMinor,
          // Remaining annual budget funded by monthly salary after deducting bonus & GSU items
          salaryAnnualBudgetMinor,
          monthlyOverridesJson: budgetByCat.get(p.id)?.monthlyOverridesJson ?? null,
          externalFundedAnnualMinor,
          totalKnownAllPoolsMinor,
          knownAnnualMinor: envelope.knownAnnualMinor,
          annualFlexMinor: envelope.annualFlexMinor,
          monthlyFlexBaselineMinor: envelope.monthlyFlexBaselineMinor,
          isKnownOverAnnualBudget: isKnownOverTotalBudget,
          ytdActualMinor: envelope.ytdActualMinor,
          upcomingKnownMinor: envelope.upcomingKnownMinor,
          projectedYearTotalMinor: envelope.projectedYearTotalMinor,
          annualRemainingMinor: envelope.annualRemainingMinor,
          remainingMonthsCount: envelope.remainingMonthsCount,
          dynamicMonthlyFlexRemainingMinor: envelope.dynamicMonthlyFlexRemainingMinor,
          knownItemsSummary: knownItems.map((ki) => ({
            id: ki.id,
            name: ki.name,
            icon: ki.icon,
            annualBaseMinor: ki.annualBaseMinor,
            allocationType: ki.allocationType,
            targetMonths: ki.targetMonths,
            isAutoLoan: Boolean(ki.isAutoLoan),
            isAutoTax: Boolean(ki.isAutoTax),
          })),
          bonusFundedKnownAnnualMinor,
          bonusFundedActualMinor,
          bonusFundedItems,
          stockFundedKnownAnnualMinor,
          stockFundedActualMinor,
          stockFundedItems,
          monthlySchedule: envelope.monthlySchedule.map((ms) => ({
            ...ms,
            actualSubItems: actualSubItemsByMonth.get(ms.month) ?? [],
          })),
          // Selected-month dynamic budget fields (used by monthly view & Homepage Sankey)
          selectedMonthExpectedMinor: envelope.selectedMonthExpectedMinor,
          selectedMonthKnownMinor: envelope.selectedMonthKnownMinor,
          selectedMonthFlexMinor: envelope.selectedMonthFlexMinor,
          // Backward-compatible aliases
          directBudgetMinor: annualTotalBudgetMinor,
          childrenBudgetSumMinor: 0n,
          effectiveBudgetMinor: envelope.selectedMonthExpectedMinor,
          actualMinor: totalActualMinor,
          avg3MonthMinor: totalAvg3MonthMinor,
          unscheduledYtdMinor: unscheduledYtdByParent.get(p.id) ?? 0n,
          unscheduledMonthMinor: unscheduledMonthByParent.get(p.id) ?? 0n,
          unscheduledAvg3MonthMinor: (unscheduledSum3ByParent.get(p.id) ?? 0n) / 3n,
          unscheduledTxCount: unscheduledCountByParent.get(p.id) ?? 0,
          children,
        };
      });

      // Persist auto-calculated budgets (`稅費`, `貸款`, `醫療保險`) for the target year so stored DB stays in sync
      if (autoBudgetSyncQueue.length > 0) {
        await Promise.all(
          autoBudgetSyncQueue.map((item) =>
            ctx.db
              .insert(categoryBudgets)
              .values({
                userId: ctx.user.id,
                year: targetYear,
                categoryId: item.categoryId,
                amountMinor: item.amountMinor,
                currency: base,
                monthlyOverridesJson: item.monthlyOverridesJson,
              })
              .onConflictDoUpdate({
                target: [categoryBudgets.userId, categoryBudgets.year, categoryBudgets.categoryId],
                set: {
                  amountMinor: item.amountMinor,
                  currency: base,
                  monthlyOverridesJson: item.monthlyOverridesJson,
                },
              }),
          ),
        );
      }

      // Sort groups following canonical category pillar order from @acc/core/pillars
      const sortOrderById = new Map(parentCats.map((p) => [p.id, p.sortOrder ?? 0]));
      groups.sort((a, b) => {
        const pa = getPillarSortIndex(a.parentName);
        const pb = getPillarSortIndex(b.parentName);
        if (pa !== pb) return pa - pb;
        const sa = sortOrderById.get(a.parentId) ?? 0;
        const sb = sortOrderById.get(b.parentId) ?? 0;
        if (sa !== sb) return sa - sb;
        return a.parentName.localeCompare(b.parentName, "zh-TW");
      });

      // Build lookup map by category/parent name for Homepage Sankey integration
      // Uses selected month's dynamic expected budget (known scheduled in that month + monthly flex baseline)
      const budgetMapByName: Record<string, string> = {};
      for (const g of groups) {
        if (g.selectedMonthExpectedMinor > 0n) {
          budgetMapByName[g.parentName] = g.selectedMonthExpectedMinor.toString();
        }
      }

      const totalAnnualBudgetMinor = groups.reduce((s, g) => s + g.annualBudgetMinor, 0n);
      const totalSalaryBudgetMinor = groups.reduce((s, g) => s + g.salaryAnnualBudgetMinor, 0n);
      const totalKnownAnnualMinor = groups.reduce((s, g) => s + g.knownAnnualMinor, 0n);
      const totalAnnualFlexMinor = groups.reduce((s, g) => s + g.annualFlexMinor, 0n);
      const totalYtdActualMinor = groups.reduce((s, g) => s + g.ytdActualMinor, 0n);
      const totalUpcomingKnownMinor = groups.reduce((s, g) => s + g.upcomingKnownMinor, 0n);
      const totalAnnualRemainingMinor = groups.reduce((s, g) => s + g.annualRemainingMinor, 0n);

      const totalBudgetMinor = groups.reduce((s, g) => s + g.selectedMonthExpectedMinor, 0n);
      const totalActualMinor = groups.reduce((s, g) => s + g.actualMinor, 0n);
      const totalAvg3MonthMinor = groups.reduce((s, g) => s + g.avg3MonthMinor, 0n);

      const monthlyExpectedIncomeMinor = compensation.monthlyPayrollNetMinor;
      const annualExpectedIncomeMinor = compensation.annualPayrollNetMinor;

      const unscheduledByCategory = groups
        .filter((g) => g.unscheduledYtdMinor > 0n || g.unscheduledAvg3MonthMinor > 0n)
        .map((g) => ({
          parentId: g.parentId,
          parentName: g.parentName,
          ytdMinor: g.unscheduledYtdMinor,
          avg3MonthMinor: g.unscheduledAvg3MonthMinor,
          monthMinor: g.unscheduledMonthMinor,
          txCount: g.unscheduledTxCount,
        }))
        .sort((a, b) => Number(b.ytdMinor - a.ytdMinor));
      const uncatUnschedYtd = unscheduledYtdByParent.get("__uncategorized__") ?? 0n;
      if (uncatUnschedYtd > 0n) {
        unscheduledByCategory.push({
          parentId: "__uncategorized__",
          parentName: "未分類",
          ytdMinor: uncatUnschedYtd,
          avg3MonthMinor: (unscheduledSum3ByParent.get("__uncategorized__") ?? 0n) / 3n,
          monthMinor: unscheduledMonthByParent.get("__uncategorized__") ?? 0n,
          txCount: unscheduledCountByParent.get("__uncategorized__") ?? 0,
        });
      }
      const unscheduledTopTransactions = [...unscheduledYtdTxs]
        .sort((a, b) => Number(b.amountMinor - a.amountMinor))
        .slice(0, 12);

      const unscheduledSummary = {
        ytdTotalMinor: unscheduledYtdTotalMinor,
        monthTotalMinor: unscheduledMonthTotalMinor,
        monthTxIds: unscheduledMonthTxIds,
        avg3MonthMinor: unscheduledSum3TotalMinor / 3n,
        txCountYtd: unscheduledTxCountYtd,
        scheduledYtdTotalMinor,
        byCategory: unscheduledByCategory,
        topTransactions: unscheduledTopTransactions,
      };

      return {
        year: targetYear,
        month: targetMonth,
        hireDate,
        selectedMonthIdx,
        currentMonthIdx: annualList.currentMonthIdx,
        currency: base,
        // Expected payroll net take-home income + Full Annual Total Compensation (Salary + March 15% Bonus + Live RSU)
        monthlyExpectedIncomeMinor,
        annualExpectedIncomeMinor,
        compensation,
        multiYearForecast,
        taxEstimate,
        taxRuleVersions,
        unscheduledSummary,
        totalBonusFundedBudgetMinor,
        totalBonusFundedActualMinor,
        totalStockFundedBudgetMinor,
        totalStockFundedActualMinor,
        // Annual totals
        totalAnnualBudgetMinor,
        totalSalaryBudgetMinor,
        totalKnownAnnualMinor,
        totalAnnualFlexMinor,
        totalYtdActualMinor,
        totalUpcomingKnownMinor,
        totalAnnualRemainingMinor,
        // Selected-month totals
        totalBudgetMinor,
        totalActualMinor,
        totalAvg3MonthMinor,
        items,
        groups,
        budgetMapByName,
      };
    }),

  set: protectedProcedure
    .input(
      z.object({
        categoryId: z.string().uuid(),
        amount: decimal,
        year: z.number().int().min(2020).max(2100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetYear = input.year ?? getTaipeiDateParts().year;
      const [cat] = await ctx.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(and(eq(categories.id, input.categoryId), eq(categories.userId, ctx.user.id)))
        .limit(1);
      if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "找不到分類" });

      const base = getBaseCurrency();
      const parsedAmountMinor = fromDecimal(input.amount, base).amount;
      const amountMinor = parsedAmountMinor < 0n ? 0n : parsedAmountMinor;
      const isAutoCat = isAutoCalculatedBudgetCategory(cat.name);
      const [priorRow] = isAutoCat
        ? [null]
        : await ctx.db
            .select({ monthlyOverridesJson: categoryBudgets.monthlyOverridesJson })
            .from(categoryBudgets)
            .where(
              and(
                eq(categoryBudgets.userId, ctx.user.id),
                eq(categoryBudgets.categoryId, input.categoryId),
                lte(categoryBudgets.year, targetYear),
              ),
            )
            .orderBy(desc(categoryBudgets.year))
            .limit(1);
      await ctx.db
        .insert(categoryBudgets)
        .values({
          userId: ctx.user.id,
          year: targetYear,
          categoryId: input.categoryId,
          amountMinor,
          currency: base,
          monthlyOverridesJson: isAutoCat ? null : (priorRow?.monthlyOverridesJson ?? null),
        })
        .onConflictDoUpdate({
          target: [categoryBudgets.userId, categoryBudgets.year, categoryBudgets.categoryId],
          set: {
            amountMinor,
            currency: base,
            ...(isAutoCat ? { monthlyOverridesJson: null } : {}),
          },
        });
      return { ok: true };
    }),

  setMonthlyOverrides: protectedProcedure
    .input(
      z.object({
        categoryId: z.string().uuid(),
        year: z.number().int().min(2020).max(2100).optional(),
        /** Map of month ("1".."12") -> { amount? (major TWD), source? ("salary"|"bonus"|"stock") } */
        overrides: z.record(
          z.string(),
          z.object({
            amount: z.number().nonnegative().nullable().optional(),
            source: z.enum(["salary", "bonus", "stock"]).optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetYear = input.year ?? getTaipeiDateParts().year;
      const [cat] = await ctx.db
        .select({ id: categories.id, name: categories.name })
        .from(categories)
        .where(and(eq(categories.id, input.categoryId), eq(categories.userId, ctx.user.id)))
        .limit(1);
      if (!cat) throw new TRPCError({ code: "NOT_FOUND", message: "找不到分類" });

      const base = getBaseCurrency();
      const isAutoCat = isAutoCalculatedBudgetCategory(cat.name);
      const cleaned: Record<string, { amountMinor?: string; source: "salary" | "bonus" | "stock" }> = {};
      if (!isAutoCat) {
        for (const [k, v] of Object.entries(input.overrides)) {
          const m = Number(k);
          if (!Number.isInteger(m) || m < 1 || m > 12) continue;
          const src = v.source ?? "salary";
          const hasAmt = v.amount !== null && v.amount !== undefined && !Number.isNaN(v.amount);
          if (!hasAmt && src === "salary") continue;
          cleaned[String(m)] = {
            source: src,
            ...(hasAmt ? { amountMinor: String(Math.round(v.amount! * 100)) } : {}),
          };
        }
      }
      const jsonStr = !isAutoCat && Object.keys(cleaned).length > 0 ? JSON.stringify(cleaned) : null;
      const [priorAmountRow] = await ctx.db
        .select({ amountMinor: categoryBudgets.amountMinor })
        .from(categoryBudgets)
        .where(
          and(
            eq(categoryBudgets.userId, ctx.user.id),
            eq(categoryBudgets.categoryId, input.categoryId),
            lte(categoryBudgets.year, targetYear),
          ),
        )
        .orderBy(desc(categoryBudgets.year))
        .limit(1);
      await ctx.db
        .insert(categoryBudgets)
        .values({
          userId: ctx.user.id,
          year: targetYear,
          categoryId: input.categoryId,
          amountMinor: priorAmountRow?.amountMinor ?? 0n,
          currency: base,
          monthlyOverridesJson: jsonStr,
        })
        .onConflictDoUpdate({
          target: [categoryBudgets.userId, categoryBudgets.year, categoryBudgets.categoryId],
          set: { monthlyOverridesJson: jsonStr },
        });
      return { ok: true, monthlyOverridesJson: jsonStr };
    }),

  setBatch: protectedProcedure
    .input(
      z.object({
        year: z.number().int().min(2020).max(2100).optional(),
        items: z.array(
          z.object({
            categoryId: z.string().uuid(),
            amount: decimal,
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetYear = input.year ?? getTaipeiDateParts().year;
      const catIds = [...new Set(input.items.map((i) => i.categoryId))];
      const catNameById = new Map<string, string>();
      if (catIds.length > 0) {
        const owned = await ctx.db
          .select({ id: categories.id, name: categories.name })
          .from(categories)
          .where(and(eq(categories.userId, ctx.user.id), inArray(categories.id, catIds)));
        if (owned.length !== catIds.length) {
          throw new TRPCError({ code: "NOT_FOUND", message: "包含無效的分類 ID" });
        }
        for (const c of owned) catNameById.set(c.id, c.name);
      }
      const base = getBaseCurrency();
      await ctx.db.transaction(async (tx) => {
        for (const item of input.items) {
          const parsedAmountMinor = fromDecimal(item.amount, base).amount;
          const amountMinor = parsedAmountMinor < 0n ? 0n : parsedAmountMinor;
          const isAutoCat = isAutoCalculatedBudgetCategory(catNameById.get(item.categoryId) ?? "");
          const [priorRow] = isAutoCat
            ? [null]
            : await tx
                .select({ monthlyOverridesJson: categoryBudgets.monthlyOverridesJson })
                .from(categoryBudgets)
                .where(
                  and(
                    eq(categoryBudgets.userId, ctx.user.id),
                    eq(categoryBudgets.categoryId, item.categoryId),
                    lte(categoryBudgets.year, targetYear),
                  ),
                )
                .orderBy(desc(categoryBudgets.year))
                .limit(1);
          await tx
            .insert(categoryBudgets)
            .values({
              userId: ctx.user.id,
              year: targetYear,
              categoryId: item.categoryId,
              amountMinor,
              currency: base,
              monthlyOverridesJson: isAutoCat ? null : (priorRow?.monthlyOverridesJson ?? null),
            })
            .onConflictDoUpdate({
              target: [categoryBudgets.userId, categoryBudgets.year, categoryBudgets.categoryId],
              set: {
                amountMinor,
                currency: base,
                ...(isAutoCat ? { monthlyOverridesJson: null } : {}),
              },
            });
        }
      });
      return { ok: true, count: input.items.length };
    }),

  refreshMarketQuotes: protectedProcedure.mutation(async ({ ctx }) => {
    const res = await refreshRsuStockPrices(ctx.db, ctx.user.id, { force: true });
    return res;
  }),

  getCompensationAssumptions: protectedProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select({
        paydayDay: forecastSettings.paydayDay,
        annualRaisePct: forecastSettings.annualRaisePct,
        raiseMonth: forecastSettings.raiseMonth,
        bonusRatePct: forecastSettings.bonusRatePct,
        bonusMonth: forecastSettings.bonusMonth,
        annualRefreshRsuUsd: forecastSettings.annualRefreshRsuUsd,
        refreshRsuStartYear: forecastSettings.refreshRsuStartYear,
        refreshRsuFirstVestMonth: forecastSettings.refreshRsuFirstVestMonth,
        refreshRsuRatios: forecastSettings.refreshRsuRatios,
        hireDate: forecastSettings.hireDate,
        perfCutoffMmdd: forecastSettings.perfCutoffMmdd,
      })
      .from(forecastSettings)
      .where(eq(forecastSettings.userId, ctx.user.id))
      .limit(1);
    const defaultStartYear = getTaipeiDateParts().year + 1;
    return {
      paydayDay: row?.paydayDay ?? 25,
      annualRaisePct: Number(row?.annualRaisePct ?? 0) || 0,
      raiseMonth: row?.raiseMonth ?? 3,
      bonusRatePct: Number(row?.bonusRatePct ?? 15) || 0,
      bonusMonth: row?.bonusMonth ?? 3,
      annualRefreshRsuUsd: Number(row?.annualRefreshRsuUsd ?? 0) || 0,
      refreshRsuStartYear: row?.refreshRsuStartYear ?? defaultStartYear,
      refreshRsuFirstVestMonth: row?.refreshRsuFirstVestMonth ?? 4,
      refreshRsuRatios: parseRefreshRatios(row?.refreshRsuRatios),
      hireDate: row?.hireDate ?? null,
      perfCutoffMmdd: parsePerfCutoffMmdd(row?.perfCutoffMmdd).mmdd,
    };
  }),

  setPaydayDay: protectedProcedure
    .input(z.object({ paydayDay: z.number().int().min(1).max(31) }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .insert(forecastSettings)
        .values({
          userId: ctx.user.id,
          paydayDay: input.paydayDay,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [forecastSettings.userId],
          set: {
            paydayDay: input.paydayDay,
            updatedAt: new Date(),
          },
        });
      return { ok: true, paydayDay: input.paydayDay };
    }),

  setCompensationAssumptions: protectedProcedure
    .input(
      z.object({
        paydayDay: z.number().int().min(1).max(31).optional(),
        annualRaisePct: z.number().min(0).max(50).optional(),
        raiseMonth: z.number().int().min(1).max(12).optional(),
        bonusRatePct: z.number().min(0).max(100).optional(),
        bonusMonth: z.number().int().min(1).max(12).optional(),
        annualRefreshRsuUsd: z.number().min(0).max(5_000_000).optional(),
        refreshRsuStartYear: z.number().int().min(2025).max(2040).optional(),
        refreshRsuFirstVestMonth: z.number().int().min(1).max(12).optional(),
        refreshRsuRatios: z.tuple([z.number().min(0), z.number().min(0), z.number().min(0), z.number().min(0)]).optional(),
        hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
        perfCutoffMmdd: z.string().regex(/^\d{1,2}[-/]\d{1,2}$/).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [existing] = await ctx.db
        .select({
          paydayDay: forecastSettings.paydayDay,
          annualRaisePct: forecastSettings.annualRaisePct,
          raiseMonth: forecastSettings.raiseMonth,
          bonusRatePct: forecastSettings.bonusRatePct,
          bonusMonth: forecastSettings.bonusMonth,
          annualRefreshRsuUsd: forecastSettings.annualRefreshRsuUsd,
          refreshRsuStartYear: forecastSettings.refreshRsuStartYear,
          refreshRsuFirstVestMonth: forecastSettings.refreshRsuFirstVestMonth,
          refreshRsuRatios: forecastSettings.refreshRsuRatios,
          hireDate: forecastSettings.hireDate,
          perfCutoffMmdd: forecastSettings.perfCutoffMmdd,
        })
        .from(forecastSettings)
        .where(eq(forecastSettings.userId, ctx.user.id))
        .limit(1);

      const defaultStartYear = getTaipeiDateParts().year + 1;
      const paydayDay = input.paydayDay ?? existing?.paydayDay ?? 25;
      const pctStr =
        input.annualRaisePct !== undefined
          ? String(Math.round(input.annualRaisePct * 100) / 100)
          : (existing?.annualRaisePct ?? "0");
      const raiseMonth = input.raiseMonth ?? existing?.raiseMonth ?? 3;
      const bonusRateStr =
        input.bonusRatePct !== undefined
          ? String(Math.round(input.bonusRatePct * 100) / 100)
          : (existing?.bonusRatePct ?? "15");
      const bonusMonth = input.bonusMonth ?? existing?.bonusMonth ?? 3;
      const refreshUsdStr =
        input.annualRefreshRsuUsd !== undefined
          ? String(Math.round(input.annualRefreshRsuUsd))
          : (existing?.annualRefreshRsuUsd ?? "0");
      const refreshStartYear =
        input.refreshRsuStartYear ?? existing?.refreshRsuStartYear ?? defaultStartYear;
      const refreshFirstVestMonth =
        input.refreshRsuFirstVestMonth ?? existing?.refreshRsuFirstVestMonth ?? 4;
      const refreshRatiosStr =
        input.refreshRsuRatios !== undefined
          ? input.refreshRsuRatios.map((n) => Math.round(n * 100) / 100).join(",")
          : (existing?.refreshRsuRatios ?? "38,32,20,10");
      const hireDate =
        input.hireDate !== undefined ? input.hireDate : (existing?.hireDate ?? null);
      const perfCutoffMmdd =
        input.perfCutoffMmdd !== undefined
          ? parsePerfCutoffMmdd(input.perfCutoffMmdd).mmdd
          : parsePerfCutoffMmdd(existing?.perfCutoffMmdd).mmdd;

      await ctx.db
        .insert(forecastSettings)
        .values({
          userId: ctx.user.id,
          paydayDay,
          annualRaisePct: pctStr,
          raiseMonth,
          bonusRatePct: bonusRateStr,
          bonusMonth,
          annualRefreshRsuUsd: refreshUsdStr,
          refreshRsuStartYear: refreshStartYear,
          refreshRsuFirstVestMonth: refreshFirstVestMonth,
          refreshRsuRatios: refreshRatiosStr,
          hireDate,
          perfCutoffMmdd,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [forecastSettings.userId],
          set: {
            paydayDay,
            annualRaisePct: pctStr,
            raiseMonth,
            bonusRatePct: bonusRateStr,
            bonusMonth,
            annualRefreshRsuUsd: refreshUsdStr,
            refreshRsuStartYear: refreshStartYear,
            refreshRsuFirstVestMonth: refreshFirstVestMonth,
            refreshRsuRatios: refreshRatiosStr,
            hireDate,
            perfCutoffMmdd,
            updatedAt: new Date(),
          },
        });
      return {
        ok: true,
        paydayDay,
        annualRaisePct: Number(pctStr),
        raiseMonth,
        bonusRatePct: Number(bonusRateStr),
        bonusMonth,
        annualRefreshRsuUsd: Number(refreshUsdStr),
        refreshRsuStartYear: refreshStartYear,
        refreshRsuFirstVestMonth: refreshFirstVestMonth,
        refreshRsuRatios: parseRefreshRatios(refreshRatiosStr),
        hireDate,
        perfCutoffMmdd,
      };
    }),

  remove: protectedProcedure
    .input(
      z.object({
        categoryId: z.string().uuid(),
        year: z.number().int().min(2020).max(2100).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetYear = input.year ?? getTaipeiDateParts().year;
      await ctx.db
        .delete(categoryBudgets)
        .where(
          and(
            eq(categoryBudgets.userId, ctx.user.id),
            eq(categoryBudgets.year, targetYear),
            eq(categoryBudgets.categoryId, input.categoryId),
          ),
        );
      return { ok: true };
    }),
});
