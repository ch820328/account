import { accounts, categories, categoryBudgets, forecastSettings, transactions } from "@acc/db";
import {
  buildMonthRangeTxFilter,
  computeAnnualBudgetList,
  computeCategoryAnnualEnvelope,
  findRefundedCreditPairIds,
  getAnnualTotalCompensation,
  getBaseCurrency,
  getMultiYearCompensationForecast,
  getTaipeiDateParts,
  getTaipeiMonthKey,
  getTaxEstimateData,
  latestFxRates,
  listTaiwanTaxRuleVersions,
  matchAnnualBudgetTx,
  offsetMonthKey,
  parseMatchKeywords,
  parsePerfCutoffMmdd,
  parseRefreshRatios,
  refreshRsuStockPrices,
  toBaseMinor,
  type KnownScheduleItemForEnvelope,
} from "@acc/core";
import { fromDecimal } from "@acc/money";
import { and, asc, eq, ne, or } from "drizzle-orm";
import { z } from "zod";
import { protectedProcedure, router } from "../trpc";

const decimal = z.string().regex(/^\d+(\.\d+)?$/, "金額格式不正確");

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
      const targetMonth = input?.month || getTaipeiMonthKey();
      const [yNum, mNum] = targetMonth.split("-").map(Number);
      const targetYear = yNum || getTaipeiDateParts().year;
      const selectedMonthIdx = mNum || getTaipeiDateParts().month;
      const base = (input?.baseCurrency || getBaseCurrency()).toUpperCase();

      const currentMonthKey = getTaipeiMonthKey();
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

      // Auto-refresh RSU stock quotes & FX if stale (> 15 min) so stock compensation stays live
      await refreshRsuStockPrices(ctx.db, ctx.user.id, { maxAgeMinutes: 15 });

      const [cats, budgets, rates, txRows, taxRuleVersions] = await Promise.all([
        ctx.db
          .select()
          .from(categories)
          .where(and(eq(categories.userId, ctx.user.id), eq(categories.kind, "expense")))
          .orderBy(asc(categories.sortOrder), asc(categories.name)),
        ctx.db
          .select()
          .from(categoryBudgets)
          .where(eq(categoryBudgets.userId, ctx.user.id)),
        latestFxRates(ctx.db),
        ctx.db
          .select({
            id: transactions.id,
            type: transactions.type,
            accountId: transactions.accountId,
            accountType: accounts.type,
            categoryId: transactions.categoryId,
            amountMinor: transactions.amountMinor,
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
              buildMonthRangeTxFilter(queryStartMonth, yearEndMonth),
            ),
          ),
        listTaiwanTaxRuleVersions(ctx.db),
      ]);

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
          if (m.transactionId) {
            allScheduledTxIds.add(m.transactionId);
            if (ab.fundingSource === "stock" || ab.fundingSource === "bonus") {
              nonSalaryFundedTxIds.add(m.transactionId);
            }
          }
        }
      }
      const budgetMatchers = annualList.items.map((ab) => ({
        ab,
        keywords: parseMatchKeywords(ab.matchPattern),
      }));

      const budgetByCat = new Map(budgets.map((b) => [b.categoryId, b]));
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

        const effMonth = r.statementMonth?.trim() || getTaipeiMonthKey(r.occurredAt);
        const rawBaseAmt = toBaseMinor(r.amountMinor, r.currency, base, rates);
        const isCreditRefund = r.type === "income" && r.accountType === "credit";
        const baseAmt = isCreditRefund ? -rawBaseAmt : rawBaseAmt;
        const noteLower = [r.statementSummary, r.note].filter(Boolean).join(" ").toLowerCase();
        const isInTargetYear = effMonth >= yearStartMonth && effMonth <= yearEndMonth;
        const isInMonths3 = months3.includes(effMonth);
        const isInTargetMonth = effMonth === targetMonth;

        // Classify whether this transaction belongs to a scheduled annual budget / loan / income tax
        const isScheduledTx =
          allScheduledTxIds.has(r.id) ||
          Boolean(r.loanPaymentScheduleId) ||
          noteLower.includes("綜合所得稅") ||
          noteLower.includes("綜所稅") ||
          budgetMatchers.some(({ ab, keywords }) => matchAnnualBudgetTx(r, ab, keywords, catMap));

        if (isScheduledTx) {
          if (isInTargetYear) scheduledYtdTotalMinor += baseAmt;
        } else {
          const catObj = r.categoryId ? catMap.get(r.categoryId) : undefined;
          const parentObj = catObj?.parentId ? catMap.get(catObj.parentId) : catObj;
          const pId = parentObj?.id ?? "__uncategorized__";
          const pName = parentObj?.name ?? "未分類";

          if (isInTargetMonth) {
            unscheduledMonthTotalMinor += baseAmt;
            if (!isCreditRefund) unscheduledMonthTxIds.push(r.id);
            unscheduledMonthByParent.set(pId, (unscheduledMonthByParent.get(pId) ?? 0n) + baseAmt);
          }
          if (isInMonths3) {
            unscheduledSum3TotalMinor += baseAmt;
            unscheduledSum3ByParent.set(pId, (unscheduledSum3ByParent.get(pId) ?? 0n) + baseAmt);
          }
          if (isInTargetYear) {
            unscheduledYtdTotalMinor += baseAmt;
            unscheduledYtdByParent.set(pId, (unscheduledYtdByParent.get(pId) ?? 0n) + baseAmt);
            if (!isCreditRefund) {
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
                amountMinor: baseAmt,
              });
            }
          }
        }

        if (!r.categoryId) continue;
        if (nonSalaryFundedTxIds.has(r.id)) continue;

        if (isInTargetMonth) {
          actualSelectedById.set(r.categoryId, (actualSelectedById.get(r.categoryId) ?? 0n) + baseAmt);
        }
        if (isInMonths3) {
          sum3MonthById.set(r.categoryId, (sum3MonthById.get(r.categoryId) ?? 0n) + baseAmt);
        }
        if (isInTargetYear) {
          ytdActualById.set(r.categoryId, (ytdActualById.get(r.categoryId) ?? 0n) + baseAmt);
          const mIdx = parseInt(effMonth.slice(5), 10);
          if (mIdx >= 1 && mIdx <= 12) {
            let mMap = yearMonthlyById.get(r.categoryId);
            if (!mMap) {
              mMap = new Map<number, bigint>();
              yearMonthlyById.set(r.categoryId, mMap);
            }
            mMap.set(mIdx, (mMap.get(mIdx) ?? 0n) + baseAmt);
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
      // For `稅費` and `貸款`, the grand total annual budget is auto-calculated from that year's known schedules
      // across all pools, rounded UP to the nearest NT$1,000 (100,000 minor units).
      const ceilToThousandMinor = (minor: bigint): bigint => {
        if (minor <= 0n) return 0n;
        const unit = 100_000n;
        return ((minor + unit - 1n) / unit) * unit;
      };

      const parentCats = cats.filter((c) => !c.parentId);
      const autoBudgetSyncQueue: { categoryId: string; amountMinor: bigint }[] = [];
      const currentCalYear = getTaipeiDateParts().year;

      const groups = parentCats.map((p) => {
        const children = items.filter((i) => i.parentId === p.id);

        // Combine monthly actuals across parent + all children (already excludes bonus/stock matched txs)
        const actualByMonth = new Map<number, bigint>();
        const memberIds = [p.id, ...children.map((ch) => ch.categoryId)];
        for (const cid of memberIds) {
          const mMap = yearMonthlyById.get(cid);
          if (!mMap) continue;
          for (const [mIdx, amt] of mMap.entries()) {
            actualByMonth.set(mIdx, (actualByMonth.get(mIdx) ?? 0n) + amt);
          }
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

        const isAutoCalculatedBudget = p.name.includes("稅費") || p.name.includes("貸款");
        const storedBudgetMinor = budgetByCat.get(p.id)?.amountMinor ?? 0n;
        const annualTotalBudgetMinor = isAutoCalculatedBudget
          ? ceilToThousandMinor(salaryKnownRawMinor + externalFundedAnnualMinor)
          : storedBudgetMinor;

        if (isAutoCalculatedBudget && targetYear === currentCalYear && annualTotalBudgetMinor !== storedBudgetMinor) {
          autoBudgetSyncQueue.push({ categoryId: p.id, amountMinor: annualTotalBudgetMinor });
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
          monthlySchedule: envelope.monthlySchedule,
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

      // Persist auto-calculated budgets (`稅費`, `貸款`) for the current year so stored DB stays in sync
      if (autoBudgetSyncQueue.length > 0) {
        await Promise.all(
          autoBudgetSyncQueue.map((item) =>
            ctx.db
              .insert(categoryBudgets)
              .values({
                userId: ctx.user.id,
                categoryId: item.categoryId,
                amountMinor: item.amountMinor,
                currency: base,
              })
              .onConflictDoUpdate({
                target: [categoryBudgets.userId, categoryBudgets.categoryId],
                set: { amountMinor: item.amountMinor, currency: base },
              }),
          ),
        );
      }

      // Sort groups following canonical category pillar order: 食衣住行育樂 -> 家庭扶養、醫療保險、貸款、稅費 -> 零用金
      const PILLAR_ORDER = ["食", "衣", "住", "行", "育", "樂", "家庭扶養", "醫療保險", "貸款", "稅費", "零用金", "其他"];
      const pillarIdx = (name: string) => {
        if (name.includes("其他")) return 900;
        const idx = PILLAR_ORDER.findIndex((p) => name.includes(p));
        return idx === -1 ? 500 : idx;
      };
      const sortOrderById = new Map(parentCats.map((p) => [p.id, p.sortOrder ?? 0]));
      groups.sort((a, b) => {
        const pa = pillarIdx(a.parentName);
        const pb = pillarIdx(b.parentName);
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
    .input(z.object({ categoryId: z.string().uuid(), amount: decimal }))
    .mutation(async ({ ctx, input }) => {
      const base = getBaseCurrency();
      const amountMinor = fromDecimal(input.amount, base).amount;
      if (amountMinor <= 0n) {
        await ctx.db
          .delete(categoryBudgets)
          .where(
            and(
              eq(categoryBudgets.userId, ctx.user.id),
              eq(categoryBudgets.categoryId, input.categoryId),
            ),
          );
        return { ok: true };
      }
      await ctx.db
        .insert(categoryBudgets)
        .values({
          userId: ctx.user.id,
          categoryId: input.categoryId,
          amountMinor,
          currency: base,
        })
        .onConflictDoUpdate({
          target: [categoryBudgets.userId, categoryBudgets.categoryId],
          set: { amountMinor, currency: base },
        });
      return { ok: true };
    }),

  setBatch: protectedProcedure
    .input(
      z.object({
        items: z.array(
          z.object({
            categoryId: z.string().uuid(),
            amount: decimal,
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const base = getBaseCurrency();
      await ctx.db.transaction(async (tx) => {
        for (const item of input.items) {
          const amountMinor = fromDecimal(item.amount, base).amount;
          if (amountMinor <= 0n) {
            await tx
              .delete(categoryBudgets)
              .where(
                and(
                  eq(categoryBudgets.userId, ctx.user.id),
                  eq(categoryBudgets.categoryId, item.categoryId),
                ),
              );
          } else {
            await tx
              .insert(categoryBudgets)
              .values({
                userId: ctx.user.id,
                categoryId: item.categoryId,
                amountMinor,
                currency: base,
              })
              .onConflictDoUpdate({
                target: [categoryBudgets.userId, categoryBudgets.categoryId],
                set: { amountMinor, currency: base },
              });
          }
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

  setCompensationAssumptions: protectedProcedure
    .input(
      z.object({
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
    .input(z.object({ categoryId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db
        .delete(categoryBudgets)
        .where(
          and(
            eq(categoryBudgets.userId, ctx.user.id),
            eq(categoryBudgets.categoryId, input.categoryId),
          ),
        );
      return { ok: true };
    }),
});
