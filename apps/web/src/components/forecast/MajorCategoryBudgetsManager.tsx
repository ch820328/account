"use client";

import React, { useState, useMemo, useRef, useEffect } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { trpc } from "@/lib/trpc";
import { fmt, fmtCompact as fmtCompactShared, toErrorMessage } from "@/lib/format";
import { niceToast } from "@/lib/confirm";
import { currencyExponent } from "@acc/money";
import { todayAccountingYearMonth } from "@/lib/labels";
import {
  getPillarColor,
  stripCategoryIcon,
} from "@acc/core/pillars";
import { type BudgetInflowSource } from "@acc/core/category-envelopes";
import type { MonthlyPoolDataPoint } from "./MonthlyPoolBalanceChart";

const BudgetPoolSankey = dynamic(
  () => import("./BudgetPoolSankey").then((m) => m.BudgetPoolSankey),
);
const MonthlyPoolBalanceChart = dynamic(
  () => import("./MonthlyPoolBalanceChart").then((m) => m.MonthlyPoolBalanceChart),
);
const CategoryMasterCashflowChart = dynamic(
  () => import("./CategoryMasterCashflowChart").then((m) => m.CategoryMasterCashflowChart),
);
const CategoryBudgetComparisonSection = dynamic(
  () => import("./CategoryBudgetComparisonSection").then((m) => m.CategoryBudgetComparisonSection),
);
const PoolGsuVestingPanel = dynamic(
  () => import("./PoolGsuVestingPanel").then((m) => m.PoolGsuVestingPanel),
);
const CategoryEnvelopeCard = dynamic(
  () => import("./CategoryEnvelopeCard").then((m) => m.CategoryEnvelopeCard),
);
import {
  buildMasterBudgetPoints,
  buildMonthlyPoolPoints,
  getFullMonthlySchedule,
  getLiveCategoryAllocation as getLiveAllocShared,
  resolveCategoryOverrides as resolveCategoryOverridesShared,
  resolveGroupInputAmount,
} from "./budget-pool-projection";

const fmtCompact = (minor: bigint): string =>
  fmtCompactShared(minor, { showDollar: false, roundOver100Wan: false });

interface MajorCategoryBudgetsManagerProps {
  targetYear: number;
  onSelectYear?: (year: number) => void;
  section?: "allocation" | "categories" | "all";
}

export function MajorCategoryBudgetsManager({
  targetYear: propYear,
  onSelectYear,
  section = "all",
}: MajorCategoryBudgetsManagerProps) {
  const showAllocation = section === "all" || section === "allocation";
  const showCategories = section === "all" || section === "categories";
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;
  const selectedMonth = useMemo(() => {
    const acctNow = todayAccountingYearMonth(paydayDay);
    const [yStr, mStr] = acctNow.split("-");
    const currentYear = Number(yStr) || new Date().getFullYear();
    const currentMonth = Number(mStr) || new Date().getMonth() + 1;
    if (propYear === currentYear) {
      return `${propYear}-${String(currentMonth).padStart(2, "0")}`;
    }
    return propYear < currentYear ? `${propYear}-12` : `${propYear}-01`;
  }, [propYear, paydayDay]);
  const [viewMode, setViewMode] = useState<"annual" | "monthly">("annual");
  const [activePool, setActivePool] = useState<"salary" | "bonus" | "stock">("salary");
  const [editingInputs, setEditingInputs] = useState<Record<string, string>>({});
  const [overrideDrafts, setOverrideDrafts] = useState<
    Record<string, Record<number, { amount?: string; source?: BudgetInflowSource }>>
  >({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savingOverrideId, setSavingOverrideId] = useState<string | null>(null);
  const [savedBadgeMap, setSavedBadgeMap] = useState<Record<string, "saved">>({});
  const [switchingFundingId, setSwitchingFundingId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const editingInputsRef = useRef<Record<string, string>>({});
  const overrideDraftsRef = useRef<
    Record<string, Record<number, { amount?: string; source?: BudgetInflowSource }>>
  >({});
  const budgetSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const overrideSaveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const badgeTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  // Clear pending debounce timers and unsaved drafts whenever switching targetYear
  // to prevent cross-year budget overwrites from stale closures (T3-1 / BC-01).
  useEffect(() => {
    Object.values(budgetSaveTimersRef.current).forEach(clearTimeout);
    Object.values(overrideSaveTimersRef.current).forEach(clearTimeout);
    budgetSaveTimersRef.current = {};
    overrideSaveTimersRef.current = {};
    editingInputsRef.current = {};
    overrideDraftsRef.current = {};
    setEditingInputs({});
    setOverrideDrafts({});
    setSaveError(null);
  }, [propYear]);

  useEffect(() => {
    const budgetTimers = budgetSaveTimersRef.current;
    const overrideTimers = overrideSaveTimersRef.current;
    const badgeTimers = badgeTimersRef.current;
    return () => {
      Object.values(budgetTimers).forEach(clearTimeout);
      Object.values(overrideTimers).forEach(clearTimeout);
      Object.values(badgeTimers).forEach(clearTimeout);
    };
  }, []);

  const flashSavedBadge = (key: string) => {
    if (badgeTimersRef.current[key]) clearTimeout(badgeTimersRef.current[key]);
    setSavedBadgeMap((prev) => ({ ...prev, [key]: "saved" }));
    badgeTimersRef.current[key] = setTimeout(() => {
      setSavedBadgeMap((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }, 1800);
  };

  const utils = trpc.useUtils();
  const budgetsQuery = trpc.budgets.list.useQuery({ month: selectedMonth });
  const rsuGrantsQuery = trpc.rsu.list.useQuery(undefined, { staleTime: 60_000 });

  const setFundingSourceMutation = trpc.annualBudgets.setFundingSource.useMutation({
    onSuccess: async () => {
      setSaveError(null);
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
      ]);
      setSwitchingFundingId(null);
    },
    onError: (err) => {
      setSwitchingFundingId(null);
      const msg = toErrorMessage(err, "切換資金來源失敗");
      setSaveError(msg);
      niceToast(msg, "error");
    },
  });

  const refreshQuotesMutation = trpc.budgets.refreshMarketQuotes.useMutation({
    onSuccess: async () => {
      setSaveError(null);
      await Promise.all([utils.budgets.list.invalidate(), utils.rsu.list.invalidate()]);
    },
    onError: (err) => {
      const msg = toErrorMessage(err, "更新即時報價失敗");
      setSaveError(msg);
      niceToast(msg, "error");
    },
  });

  const setBatchMutation = trpc.budgets.setBatch.useMutation({
    onSuccess: async () => {
      setSaveError(null);
      await utils.budgets.list.invalidate();
      setSavingId(null);
    },
    onError: (err) => {
      setSavingId(null);
      const msg = toErrorMessage(err, "儲存年度預算失敗，已保留草稿");
      setSaveError(msg);
      niceToast(msg, "error");
    },
  });

  const setMonthlyOverridesMutation = trpc.budgets.setMonthlyOverrides.useMutation({
    onSuccess: async () => {
      setSaveError(null);
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.transactions.accountFlowSummary.invalidate(),
      ]);
      setSavingOverrideId(null);
    },
    onError: (err) => {
      setSavingOverrideId(null);
      const msg = toErrorMessage(err, "儲存月份調整失敗，已保留草稿");
      setSaveError(msg);
      niceToast(msg, "error");
    },
  });

  const data = budgetsQuery.data;
  const currency = data?.currency || "TWD";
  const targetYear = data?.year ?? propYear;
  const selectedMonthIdx = data?.selectedMonthIdx ?? (Number(selectedMonth.slice(5, 7)) || 1);
  const groups = useMemo(() => data?.groups ?? [], [data?.groups]);

  // Expected annual compensation (Payroll Net + March 15% Bonus + Live-priced RSU with 1/3 sell split)
  const monthlyExpectedIncomeMinor = data?.monthlyExpectedIncomeMinor ?? 0n;
  const annualExpectedIncomeMinor = data?.annualExpectedIncomeMinor ?? 0n;
  const compensation = data?.compensation;
  const multiYearForecast = data?.multiYearForecast ?? [];
  const annualPayrollNetMinor = compensation?.annualPayrollNetMinor ?? annualExpectedIncomeMinor;
  const annualPayrollGrossMinor = compensation?.annualPayrollGrossMinor ?? 0n;
  const annualPayrollDeductionsMinor = compensation?.annualPayrollDeductionsMinor ?? 0n;
  const payrollLinesBreakdown = compensation?.payrollLinesBreakdown ?? [];
  const bonusRatePct = compensation?.bonusRatePct ?? 15;
  const bonusMonth = compensation?.bonusMonth ?? 3;
  const bonusProrationFactor = compensation?.bonusProrationFactor ?? 1;
  const paydayOfMonth = compensation?.paydayOfMonth ?? 25;
  const annualRaisePct = compensation?.annualRaisePct ?? 0;
  const effectiveYearRaisePct = compensation?.effectiveYearRaisePct ?? annualRaisePct;
  const raiseMonth = compensation?.raiseMonth ?? 3;
  const refreshRsuConfig = compensation?.refreshRsuConfig;
  const preRaiseMonthlyNetMinor = compensation?.preRaiseMonthlyNetMinor ?? monthlyExpectedIncomeMinor;
  const postRaiseMonthlyNetMinor = compensation?.postRaiseMonthlyNetMinor ?? monthlyExpectedIncomeMinor;
  const annualBonusMinor = compensation?.annualBonusMinor ?? 0n;
  const annualRsuMinor = compensation?.annualRsuMinor ?? 0n;
  const rsuTotalShares = compensation?.rsuTotalShares ?? 0;
  const rsuBreakdown = compensation?.rsuBreakdown ?? [];
  const totalBonusFundedBudgetMinor = data?.totalBonusFundedBudgetMinor ?? 0n;
  const totalStockFundedBudgetMinor = data?.totalStockFundedBudgetMinor ?? 0n;

  // Full-year KPI totals
  const totalAnnualBudgetMinor = data?.totalAnnualBudgetMinor ?? 0n;
  const totalSalaryBudgetMinor = data?.totalSalaryBudgetMinor ?? totalAnnualBudgetMinor;
  const totalKnownAnnualMinor = data?.totalKnownAnnualMinor ?? 0n;
  const totalAnnualFlexMinor = data?.totalAnnualFlexMinor ?? 0n;
  const totalYtdActualMinor = data?.totalYtdActualMinor ?? 0n;
  const totalUpcomingKnownMinor = data?.totalUpcomingKnownMinor ?? 0n;
  const totalAnnualRemainingMinor = data?.totalAnnualRemainingMinor ?? 0n;
  const totalCommittedYearMinor = totalYtdActualMinor + totalUpcomingKnownMinor;

  // Selected-month totals
  const totalMonthExpectedMinor = data?.totalBudgetMinor ?? 0n;
  const totalMonthActualMinor = data?.totalActualMinor ?? 0n;

  // Align execution rate denominator with full 3-pool annual budget shown beside it (T3-2 / BC-02)
  const ytdUsagePct =
    totalAnnualBudgetMinor > 0n
      ? (Number(totalYtdActualMinor) / Number(totalAnnualBudgetMinor)) * 100
      : 0;

  // Comparison chart rows preserve the canonical category order (食、衣、住、行、育、樂 -> 家庭扶養、醫療保險 -> 其他)
  const comparisonRows = useMemo(() => {
    return groups
      .filter(
        (g) =>
          g.salaryAnnualBudgetMinor > 0n ||
          g.ytdActualMinor > 0n ||
          g.knownAnnualMinor > 0n ||
          g.actualMinor > 0n,
      )
      .map((g) => ({
        id: g.parentId,
        name: stripCategoryIcon(g.parentName),
        annualBudgetMinor: g.salaryAnnualBudgetMinor,
        knownAnnualMinor: g.knownAnnualMinor,
        ytdActualMinor: g.ytdActualMinor,
        upcomingKnownMinor: g.upcomingKnownMinor,
        annualRemainingMinor: g.annualRemainingMinor,
        monthExpectedMinor: g.selectedMonthExpectedMinor,
        monthKnownMinor: g.selectedMonthKnownMinor,
        monthFlexMinor: g.selectedMonthFlexMinor,
        monthActualMinor: g.actualMinor,
        avg3Minor: g.avg3MonthMinor,
        isKnownOverAnnualBudget: g.isKnownOverAnnualBudget,
      }));
  }, [groups]);

  const maxBarMinor = useMemo(() => {
    let m = 100000n;
    for (const r of comparisonRows) {
      if (viewMode === "annual") {
        const committed = r.ytdActualMinor + r.upcomingKnownMinor;
        if (r.annualBudgetMinor > m) m = r.annualBudgetMinor;
        if (committed > m) m = committed;
      } else {
        if (r.monthExpectedMinor > m) m = r.monthExpectedMinor;
        if (r.monthActualMinor > m) m = r.monthActualMinor;
      }
    }
    return m;
  }, [comparisonRows, viewMode]);

  const parseInputAmount = (categoryId: string, defaultMinor: bigint): number =>
    resolveGroupInputAmount(editingInputs, categoryId, defaultMinor);

  const currencyDivisor = 10 ** currencyExponent(currency);

  const commitGroupBudget = async (g: (typeof groups)[number], rawVal: string, yearToSave = targetYear) => {
    const timer = budgetSaveTimersRef.current[g.parentId];
    if (timer) {
      clearTimeout(timer);
      delete budgetSaveTimersRef.current[g.parentId];
    }
    const annualVal = Math.max(0, Math.round(Number(rawVal.trim().replace(/,/g, "")) || 0));
    const currentSavedVal = Math.round(Number(g.annualBudgetMinor) / currencyDivisor);
    if (annualVal === currentSavedVal) {
      if (editingInputsRef.current[g.parentId] === rawVal) {
        delete editingInputsRef.current[g.parentId];
        setEditingInputs((prev) => {
          if (prev[g.parentId] === undefined) return prev;
          const next = { ...prev };
          delete next[g.parentId];
          return next;
        });
      }
      return;
    }

    setSavingId(g.parentId);
    try {
      await setBatchMutation.mutateAsync({
        year: yearToSave,
        items: [{ categoryId: g.parentId, amount: String(annualVal) }],
      });
      if (editingInputsRef.current[g.parentId] === rawVal) {
        delete editingInputsRef.current[g.parentId];
        setEditingInputs((prev) => {
          const next = { ...prev };
          delete next[g.parentId];
          return next;
        });
      }
      flashSavedBadge(g.parentId);
    } catch (err) {
      const msg = toErrorMessage(err, "儲存年度預算失敗，已保留草稿");
      setSaveError(msg);
    } finally {
      setSavingId((cur) => (cur === g.parentId ? null : cur));
    }
  };

  const scheduleGroupBudgetAutoSave = (g: (typeof groups)[number], nextVal: string) => {
    if (budgetSaveTimersRef.current[g.parentId]) {
      clearTimeout(budgetSaveTimersRef.current[g.parentId]);
    }
    const capturedYear = targetYear;
    budgetSaveTimersRef.current[g.parentId] = setTimeout(() => {
      void commitGroupBudget(g, nextVal, capturedYear);
    }, 600);
  };

  const firstVestMonth = refreshRsuConfig?.firstVestMonth ?? 4;

  // Shared 12-Month Running Balance & Monthly Breakdown points (memoized to avoid full-page recompute on keystroke)
  const monthlyPoints: MonthlyPoolDataPoint[] = useMemo(
    () =>
      buildMonthlyPoolPoints({
        targetYear,
        groups,
        rsuGrants: rsuGrantsQuery.data ?? [],
        editingInputs,
        annualRsuMinor,
        rsuTotalShares,
        firstVestMonth,
        bonusMonth,
        raiseMonth,
        preRaiseMonthlyNetMinor,
        postRaiseMonthlyNetMinor,
        annualBonusMinor,
      }),
    [
      targetYear,
      groups,
      rsuGrantsQuery.data,
      editingInputs,
      annualRsuMinor,
      rsuTotalShares,
      firstVestMonth,
      bonusMonth,
      raiseMonth,
      preRaiseMonthlyNetMinor,
      postRaiseMonthlyNetMinor,
      annualBonusMinor,
    ],
  );

  const resolveCategoryOverrides = (
    g: (typeof groups)[number],
    draft?: Record<number, { amount?: string; source?: BudgetInflowSource }>,
  ) => resolveCategoryOverridesShared(g, bonusMonth, firstVestMonth, draft);

  const getLiveCategoryAllocation = (g: (typeof groups)[number], liveTotalBudgetMinor: bigint) =>
    getLiveAllocShared(g, liveTotalBudgetMinor, {
      bonusMonth,
      firstVestMonth,
      draft: overrideDrafts[g.parentId],
    });

  const commitMonthlyOverrides = async (
    g: (typeof groups)[number],
    draftForGroup: Record<number, { amount?: string; source?: BudgetInflowSource }> | undefined,
    yearToSave = targetYear,
  ) => {
    const timer = overrideSaveTimersRef.current[g.parentId];
    if (timer) {
      clearTimeout(timer);
      delete overrideSaveTimersRef.current[g.parentId];
    }
    if (!draftForGroup) return;

    const { effective } = resolveCategoryOverrides(g, draftForGroup);
    const payload: Record<string, { amount?: number | null; source?: BudgetInflowSource }> = {};
    for (let m = 1; m <= 12; m += 1) {
      const eff = effective[m];
      if (eff) {
        payload[String(m)] = {
          source: eff.source,
          amount: eff.amountMinor !== undefined ? Math.round(Number(eff.amountMinor) / currencyDivisor) : null,
        };
      }
    }

    setSavingOverrideId(g.parentId);
    try {
      await setMonthlyOverridesMutation.mutateAsync({
        categoryId: g.parentId,
        year: yearToSave,
        overrides: payload,
      });
      if (overrideDraftsRef.current[g.parentId] === draftForGroup) {
        delete overrideDraftsRef.current[g.parentId];
        setOverrideDrafts((prev) => {
          const next = { ...prev };
          delete next[g.parentId];
          return next;
        });
      }
      flashSavedBadge(`override:${g.parentId}`);
    } catch (err) {
      const msg = toErrorMessage(err, "儲存月份調整失敗，已保留草稿");
      setSaveError(msg);
    } finally {
      setSavingOverrideId((cur) => (cur === g.parentId ? null : cur));
    }
  };

  const scheduleMonthlyOverridesAutoSave = (
    g: (typeof groups)[number],
    nextDraft: Record<number, { amount?: string; source?: BudgetInflowSource }>,
  ) => {
    if (overrideSaveTimersRef.current[g.parentId]) {
      clearTimeout(overrideSaveTimersRef.current[g.parentId]);
    }
    const capturedYear = targetYear;
    overrideSaveTimersRef.current[g.parentId] = setTimeout(() => {
      void commitMonthlyOverrides(g, nextDraft, capturedYear);
    }, 600);
  };

  // Top Master Chart points for Tab 2 (memoized)
  const masterBudgetPoints = useMemo(
    () =>
      buildMasterBudgetPoints({
        groups,
        monthlyPoints,
        editingInputs,
        overrideDrafts,
        bonusMonth,
        firstVestMonth,
        raiseMonth,
        preRaiseMonthlyNetMinor,
        postRaiseMonthlyNetMinor,
        annualBonusMinor,
      }),
    [
      groups,
      monthlyPoints,
      editingInputs,
      overrideDrafts,
      bonusMonth,
      firstVestMonth,
      raiseMonth,
      preRaiseMonthlyNetMinor,
      postRaiseMonthlyNetMinor,
      annualBonusMinor,
    ],
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {saveError && (
        <div className="feedback-banner feedback-banner--error" role="alert" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span>{saveError}</span>
          <button type="button" className="btn ghost sm" onClick={() => setSaveError(null)}>關閉</button>
        </div>
      )}
      {/* Top 3-Pool Interactive Income & Budget Allocation Center (月薪 / 獎金 / GSU) */}
      {showAllocation && (() => {
        // Compute live 3-pool breakdown per category using monthlyOverridesJson + auto bonus/GSU items
        const categoryPoolSplit = groups.map((g) => {
          const cleanName = stripCategoryIcon(g.parentName);
          const liveTotalMinor = g.isAutoCalculatedBudget
            ? g.annualBudgetMinor
            : BigInt(parseInputAmount(g.parentId, g.annualBudgetMinor)) * 100n;
          const { dist } = getLiveCategoryAllocation(g, liveTotalMinor);
          return {
            g,
            cleanName,
            color: getPillarColor(cleanName),
            liveTotalMinor,
            salaryMinor: dist.salarySumMinor,
            bonusMinor: dist.bonusSumMinor,
            stockMinor: dist.stockSumMinor,
          };
        });

        const salarySegments = categoryPoolSplit
          .filter((x) => x.salaryMinor > 0n)
          .map((x) => ({
            id: x.g.parentId,
            name: x.cleanName,
            color: x.color,
            minor: x.salaryMinor,
            sharesNeeded: 0,
          }));
        const liveSalaryBudgetMinor = salarySegments.reduce((s, seg) => s + seg.minor, 0n);
        const liveBonusBudgetMinor = categoryPoolSplit.reduce((s, x) => s + x.bonusMinor, 0n);
        const liveStockBudgetMinor = categoryPoolSplit.reduce((s, x) => s + x.stockMinor, 0n);

        // Collect all items assigned to Bonus pool and GSU pool across categories
        const ITEM_PALETTE = ["#38bdf8", "#f59e0b", "#a855f7", "#ec4899", "#14b8a6", "#f97316", "#6366f1"];
        const bonusItemsFlat = groups.flatMap((g) =>
          (g.bonusFundedItems ?? []).map((bi) => ({
            ...bi,
            parentName: g.parentName,
          })),
        );
        const stockItemsFlat = groups.flatMap((g) =>
          (g.stockFundedItems ?? []).map((si) => ({
            ...si,
            parentName: g.parentName,
          })),
        );

        // Live per-share TWD price for GSU sell-share estimation
        const primaryGrant = rsuBreakdown[0];
        const perShareBaseTwd =
          rsuTotalShares > 0 && annualRsuMinor > 0n
            ? Number(annualRsuMinor) / 100 / rsuTotalShares
            : primaryGrant && primaryGrant.unitPrice > 0
              ? primaryGrant.unitPrice * primaryGrant.fxRateToBase
              : 0;
        const primarySymbol = primaryGrant?.symbol ?? "RSU";
        const gsuSharesToSell =
          perShareBaseTwd > 0 ? Number(liveStockBudgetMinor) / 100 / perShareBaseTwd : 0;
        const gsuSharesRemaining = Math.max(0, rsuTotalShares - gsuSharesToSell);

        const salarySurplusMinor = annualPayrollNetMinor - liveSalaryBudgetMinor;
        const bonusSurplusMinor = annualBonusMinor - liveBonusBudgetMinor;
        const stockSurplusMinor = annualRsuMinor - liveStockBudgetMinor;

        // Active pool metrics for the 100% stacked bar
        const activeIncomeMinor =
          activePool === "salary"
            ? annualPayrollNetMinor
            : activePool === "bonus"
              ? annualBonusMinor
              : annualRsuMinor;
        const activeBudgetMinor =
          activePool === "salary"
            ? liveSalaryBudgetMinor
            : activePool === "bonus"
              ? liveBonusBudgetMinor
              : liveStockBudgetMinor;
        const activeSurplusMinor = activeIncomeMinor - activeBudgetMinor;
        const isActiveOver = activeIncomeMinor > 0n && activeBudgetMinor > activeIncomeMinor;
        const activeSurplusPct =
          activeIncomeMinor > 0n ? (Number(activeSurplusMinor) / Number(activeIncomeMinor)) * 100 : 0;

        const sankeyCategories = categoryPoolSplit.map((x) => ({
          id: x.g.parentId,
          name: x.g.parentName,
          color: x.color,
          totalMinor: x.liveTotalMinor,
          salaryMinor: x.salaryMinor,
          bonusMinor: x.bonusMinor,
          stockMinor: x.stockMinor,
        }));

        const sankeyBonusItems = bonusItemsFlat.map((bi, idx) => ({
          id: bi.id,
          name: bi.name,
          parentName: bi.parentName,
          color: ITEM_PALETTE[idx % ITEM_PALETTE.length]!,
          minor: bi.annualBaseMinor,
        }));

        const sankeyStockItems = stockItemsFlat.map((si, idx) => ({
          id: si.id,
          name: si.name,
          parentName: si.parentName,
          color: ITEM_PALETTE[idx % ITEM_PALETTE.length]!,
          minor: si.annualBaseMinor,
          sharesNeeded:
            perShareBaseTwd > 0 ? Number(si.annualBaseMinor) / 100 / perShareBaseTwd : 0,
        }));

        const earningLines = payrollLinesBreakdown.filter((l) => l.kind === "earning");
        const deductionLines = payrollLinesBreakdown.filter((l) => l.kind === "deduction");

        const renderPoolActionButtons = (
          itemId: string,
          currentPool: "salary" | "bonus" | "stock",
        ) => {
          const isBusy = switchingFundingId === itemId;
          return (
            <div
              style={{
                display: "inline-flex",
                background: "rgba(0,0,0,0.35)",
                borderRadius: 6,
                padding: 2,
                gap: 2,
              }}
            >
              {(
                [
                  { key: "salary", label: "月薪", bg: "rgba(16,185,129,0.28)", color: "#6ee7b7" },
                  { key: "bonus", label: "獎金", bg: "rgba(245,158,11,0.3)", color: "#fde68a" },
                  { key: "stock", label: "GSU", bg: "rgba(56,189,248,0.3)", color: "#7dd3fc" },
                ] as const
              ).map((opt) => {
                const isAct = currentPool === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      if (isAct || isBusy) return;
                      setSwitchingFundingId(itemId);
                      setFundingSourceMutation.mutate({ id: itemId, fundingSource: opt.key });
                    }}
                    style={{
                      border: "none",
                      borderRadius: 4,
                      padding: "2px 7px",
                      fontSize: 10.5,
                      fontWeight: isAct ? 800 : 500,
                      cursor: isAct ? "default" : "pointer",
                      background: isAct ? opt.bg : "transparent",
                      color: isAct ? opt.color : "var(--muted)",
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          );
        };

        return (
          <div
            className="ff3-card"
            style={{
              padding: "18px 22px",
              margin: 0,
              background:
                "linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(15, 23, 42, 0.95) 55%, rgba(99, 102, 241, 0.09) 100%)",
              border: isActiveOver
                ? "1px solid rgba(239, 68, 68, 0.45)"
                : activePool === "bonus"
                  ? "1px solid rgba(251, 191, 36, 0.38)"
                  : activePool === "stock"
                    ? "1px solid rgba(56, 189, 248, 0.38)"
                    : "1px solid rgba(16, 185, 129, 0.32)",
            }}
          >
            {/* Header Row */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 14,
              }}
            >
              <div>
                <h4 style={{ margin: 0, fontSize: 16.5, fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
                  {targetYear} 收入與預算分配
                </h4>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                  點擊下方卡片切換檢視：<strong>月薪支付</strong>、<strong>獎金支付</strong> 或 <strong>GSU 支付（含預計賣股數試算）</strong>
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <Link
                  href="/payroll"
                  className="btn ghost"
                  style={{
                    fontSize: 11.5,
                    padding: "5px 11px",
                    borderRadius: 8,
                    border: "1px solid rgba(16, 185, 129, 0.35)",
                    background: "rgba(16, 185, 129, 0.1)",
                    color: "#a7f3d0",
                    fontWeight: 700,
                    textDecoration: "none",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                  title="前往「薪資管理」統一調整入職日、考績結算日、獎金、調薪與年度 Refresh GSU"
                >
                  <span>薪酬設定：</span>
                  <span>{raiseMonth}月調薪 {annualRaisePct}%</span>
                  <span style={{ opacity: 0.4 }}>·</span>
                  <span>
                    Refresh{" "}
                    {refreshRsuConfig && refreshRsuConfig.annualUsd > 0
                      ? `US$${(refreshRsuConfig.annualUsd / 1000).toFixed(refreshRsuConfig.annualUsd % 1000 === 0 ? 0 : 1)}k`
                      : "關閉"}
                  </span>
                  <span>↗</span>
                </Link>

                <button
                  type="button"
                  className="btn ghost"
                  disabled={refreshQuotesMutation.isPending}
                  onClick={() => refreshQuotesMutation.mutate()}
                  style={{
                    fontSize: 11.5,
                    padding: "5px 10px",
                    borderRadius: 8,
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    background: "rgba(56, 189, 248, 0.1)",
                    color: "#7dd3fc",
                    fontWeight: 700,
                  }}
                  title="立即連線抓取最新美股／台股報價與匯率"
                >
                  {refreshQuotesMutation.isPending ? "更新中…" : "更新即時股價"}
                </button>
              </div>
            </div>

            {/* 3 Clickable Pool Cards ONLY: 月薪 / 獎金 / GSU */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
                gap: 12,
                marginBottom: 16,
              }}
            >
              {/* Card 1: 月薪 */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActivePool("salary")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setActivePool("salary");
                }}
                style={{
                  cursor: "pointer",
                  padding: "12px 14px",
                  borderRadius: 11,
                  background:
                    activePool === "salary"
                      ? "rgba(16, 185, 129, 0.14)"
                      : "rgba(0, 0, 0, 0.26)",
                  border:
                    activePool === "salary"
                      ? "2px solid #10b981"
                      : "1px solid rgba(255, 255, 255, 0.08)",
                  transition: "all 0.18s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ fontWeight: 800, color: "#f8fafc" }}>月薪（每月{paydayOfMonth}日發薪）</span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: activePool === "salary" ? "rgba(16,185,129,0.28)" : "rgba(255,255,255,0.06)",
                      color: activePool === "salary" ? "#6ee7b7" : "var(--muted)",
                    }}
                  >
                    {activePool === "salary" ? "✓ 檢視中" : "點擊切換"}
                  </span>
                </div>
                <div style={{ fontSize: 19, fontWeight: 800, fontFamily: "monospace", color: "#34d399", marginTop: 6 }}>
                  {fmt(annualPayrollNetMinor, currency)}
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--muted)", marginLeft: 6 }}>
                    / 年
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, fontFamily: "monospace", lineHeight: 1.45 }}>
                  <div>
                    年總額 {fmtCompact(annualPayrollGrossMinor)} − 扣款 {fmtCompact(annualPayrollDeductionsMinor)} ＝ 月均實拿 {fmt(monthlyExpectedIncomeMinor, currency)}
                  </div>
                  {annualRaisePct > 0 && postRaiseMonthlyNetMinor !== preRaiseMonthlyNetMinor && (
                    <div style={{ color: "#a7f3d0", fontSize: 10.5, marginTop: 2 }}>
                      {raiseMonth}月調薪 +{effectiveYearRaisePct}%{effectiveYearRaisePct < annualRaisePct ? "（入職折算）" : ""}：1~{raiseMonth - 1}月 {fmt(preRaiseMonthlyNetMinor, currency)} → {raiseMonth}~12月 {fmt(postRaiseMonthlyNetMinor, currency)}
                    </div>
                  )}
                  <div style={{ color: salarySurplusMinor >= 0n ? "#6ee7b7" : "#f87171", fontWeight: 700, marginTop: 2 }}>
                    月薪支付 {fmtCompact(liveSalaryBudgetMinor)} ·{" "}
                    {salarySurplusMinor >= 0n
                      ? `結餘 +${fmtCompact(salarySurplusMinor)}`
                      : `超支 -${fmtCompact(-salarySurplusMinor)}`}
                  </div>
                </div>
              </div>

              {/* Card 2: 獎金 */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActivePool("bonus")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setActivePool("bonus");
                }}
                style={{
                  cursor: "pointer",
                  padding: "12px 14px",
                  borderRadius: 11,
                  background:
                    activePool === "bonus"
                      ? "rgba(245, 158, 11, 0.15)"
                      : "rgba(0, 0, 0, 0.26)",
                  border:
                    activePool === "bonus"
                      ? "2px solid #f59e0b"
                      : "1px solid rgba(255, 255, 255, 0.08)",
                  transition: "all 0.18s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ fontWeight: 800, color: "#fde68a" }}>
                    獎金（{bonusMonth}月發放）
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: activePool === "bonus" ? "rgba(245,158,11,0.28)" : "rgba(255,255,255,0.06)",
                      color: activePool === "bonus" ? "#fde68a" : "var(--muted)",
                    }}
                  >
                    {activePool === "bonus" ? "✓ 檢視中" : "點擊切換"}
                  </span>
                </div>
                <div style={{ fontSize: 19, fontWeight: 800, fontFamily: "monospace", color: "#fbbf24", marginTop: 6 }}>
                  {fmt(annualBonusMinor, currency)}
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, fontFamily: "monospace", lineHeight: 1.45 }}>
                  <div>
                    {bonusProrationFactor === 0
                      ? `未滿考核週期（入職前無 ${targetYear} 年獎金）`
                      : bonusProrationFactor < 1
                        ? `年應發 ${fmtCompact(annualPayrollGrossMinor)} × ${bonusRatePct}% × 首年折算 ${(bonusProrationFactor * 100).toFixed(1)}%（${bonusMonth}/${paydayOfMonth}發放）`
                        : `年應發總額 ${fmtCompact(annualPayrollGrossMinor)} × ${bonusRatePct}%（${bonusMonth}/${paydayOfMonth}隨薪發放）`}
                  </div>
                  <div style={{ color: bonusSurplusMinor >= 0n ? "#6ee7b7" : "#f87171", fontWeight: 700, marginTop: 2 }}>
                    獎金支付 {fmtCompact(liveBonusBudgetMinor)} ·{" "}
                    {bonusSurplusMinor >= 0n
                      ? `剩餘 +${fmtCompact(bonusSurplusMinor)}`
                      : `不足 -${fmtCompact(-bonusSurplusMinor)}`}
                  </div>
                </div>
              </div>

              {/* Card 3: GSU (Total Shares + Estimated Value, NO 1/3 clutter) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActivePool("stock")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") setActivePool("stock");
                }}
                style={{
                  cursor: "pointer",
                  padding: "12px 14px",
                  borderRadius: 11,
                  background:
                    activePool === "stock"
                      ? "rgba(56, 189, 248, 0.15)"
                      : "rgba(0, 0, 0, 0.26)",
                  border:
                    activePool === "stock"
                      ? "2px solid #38bdf8"
                      : "1px solid rgba(255, 255, 255, 0.08)",
                  transition: "all 0.18s ease",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ fontWeight: 800, color: "#bae6fd" }}>
                    GSU（{targetYear} 年歸屬）
                  </span>
                  <span
                    style={{
                      fontSize: 10.5,
                      fontWeight: 700,
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: activePool === "stock" ? "rgba(56,189,248,0.28)" : "rgba(255,255,255,0.06)",
                      color: activePool === "stock" ? "#7dd3fc" : "var(--muted)",
                    }}
                  >
                    {activePool === "stock" ? "✓ 檢視中" : "點擊切換"}
                  </span>
                </div>
                <div style={{ fontSize: 19, fontWeight: 800, fontFamily: "monospace", color: "#7dd3fc", marginTop: 6 }}>
                  {rsuTotalShares} 股
                  <span style={{ fontSize: 14, color: "#e0f2fe", marginLeft: 8 }}>
                    ≈ {fmt(annualRsuMinor, currency)}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4, fontFamily: "monospace", lineHeight: 1.45 }}>
                  {rsuBreakdown.length > 0 ? (
                    rsuBreakdown.map((r) => (
                      <div key={r.grantId}>
                        {r.isDummy && (
                          <span
                            style={{
                              display: "inline-block",
                              fontSize: 9.5,
                              fontWeight: 700,
                              padding: "0 5px",
                              marginRight: 5,
                              borderRadius: 4,
                              background: "rgba(168, 85, 247, 0.22)",
                              border: "1px solid rgba(192, 132, 252, 0.4)",
                              color: "#e9d5ff",
                              verticalAlign: "middle",
                            }}
                          >
                            模擬
                          </span>
                        )}
                        {r.symbol} {r.totalShares}股 · {r.priceCurrency === "USD" ? "US$" : "$"}
                        {r.unitPrice.toFixed(2)}
                        {r.priceCurrency !== currency ? ` × ${r.fxRateToBase.toFixed(2)}` : ""}
                        {r.priceAsOf ? ` (${r.priceSource === "yahoo" ? "即時" : r.priceSource} ${r.priceAsOf.slice(5)})` : ""}
                      </div>
                    ))
                  ) : (
                    <div>{targetYear} 年無排定歸屬股數</div>
                  )}
                  <div style={{ color: stockSurplusMinor >= 0n ? "#7dd3fc" : "#fbbf24", fontWeight: 700, marginTop: 2 }}>
                    {liveStockBudgetMinor > 0n
                      ? `GSU支付 ${fmtCompact(liveStockBudgetMinor)} · 預計需賣 ${gsuSharesToSell.toFixed(1)} 股（剩 ${gsuSharesRemaining.toFixed(1)} 股）`
                      : `尚未指派 GSU 預定支出（保留 ${rsuTotalShares} 股）`}
                  </div>
                </div>
              </div>
            </div>

            {/* Interactive Sankey Cashflow Diagram (3-Pool Convergence + Focused Single-Pool Breakdown) */}
            <div style={{ marginBottom: 14 }}>
              <BudgetPoolSankey
                targetYear={targetYear}
                currency={currency}
                activePool={activePool}
                onSelectPool={setActivePool}
                annualPayrollNetMinor={annualPayrollNetMinor}
                annualBonusMinor={annualBonusMinor}
                annualRsuMinor={annualRsuMinor}
                rsuTotalShares={rsuTotalShares}
                gsuSharesToSell={gsuSharesToSell}
                gsuSharesRemaining={gsuSharesRemaining}
                categories={sankeyCategories}
                bonusItems={sankeyBonusItems}
                stockItems={sankeyStockItems}
              />
            </div>

            {/* 12-Month 3-Pool Running Balance & Monthly Breakdown Chart */}
            <div style={{ marginBottom: 14 }}>
              <MonthlyPoolBalanceChart
                targetYear={targetYear}
                currency={currency}
                months={monthlyPoints}
                defaultMonth={selectedMonthIdx}
                mode="three-pool"
              />
            </div>

            {/* Active Pool Detail Table / Breakdown */}
            {activePool === "salary" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {/* Payroll Gross -> Deductions -> Net Breakdown */}
                {payrollLinesBreakdown.length > 0 && (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 9,
                      background: "rgba(0, 0, 0, 0.24)",
                      border: "1px solid rgba(52, 211, 153, 0.18)",
                      fontSize: 11.5,
                      fontFamily: "monospace",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                      <span style={{ color: "#6ee7b7", fontWeight: 700 }}>
                        薪資單結構（總額 → 扣除項目 → 實拿）
                      </span>
                      <span style={{ color: "var(--muted)", fontSize: 11 }}>
                        月總額 {fmt(annualPayrollGrossMinor / 12n, currency)} − 扣款 {fmt(annualPayrollDeductionsMinor / 12n, currency)} ＝{" "}
                        <strong style={{ color: "#34d399" }}>月實拿 {fmt(monthlyExpectedIncomeMinor, currency)}</strong>
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 11 }}>
                      {earningLines.map((l) => (
                        <span
                          key={`earn-${l.name}`}
                          style={{
                            padding: "2px 8px",
                            borderRadius: 5,
                            background: "rgba(16, 185, 129, 0.12)",
                            border: "1px solid rgba(16, 185, 129, 0.28)",
                            color: "#a7f3d0",
                          }}
                        >
                          ＋{l.name} {fmtCompact(l.monthlyMinor)}/月
                        </span>
                      ))}
                      {deductionLines.map((l) => (
                        <span
                          key={`ded-${l.name}`}
                          style={{
                            padding: "2px 8px",
                            borderRadius: 5,
                            background: "rgba(239, 68, 68, 0.1)",
                            border: "1px solid rgba(239, 68, 68, 0.25)",
                            color: "#fca5a5",
                          }}
                        >
                          −{l.name} {fmtCompact(l.monthlyMinor)}/月
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Salary Category Percentage Legend Grid */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))",
                    gap: 8,
                  }}
                >
                  {salarySegments.map((seg) => {
                    const pctOfIncome =
                      annualPayrollNetMinor > 0n
                        ? (Number(seg.minor) / Number(annualPayrollNetMinor)) * 100
                        : 0;
                    return (
                      <div
                        key={seg.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 6,
                          padding: "6px 10px",
                          borderRadius: 7,
                          background: "rgba(0, 0, 0, 0.24)",
                          border: "1px solid rgba(255, 255, 255, 0.06)",
                          fontSize: 12,
                        }}
                      >
                        <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                          <span
                            style={{
                              width: 9,
                              height: 9,
                              borderRadius: 3,
                              background: seg.color,
                              flexShrink: 0,
                            }}
                          />
                          <span style={{ fontWeight: 700, color: "var(--fg)", whiteSpace: "nowrap" }}>
                            {seg.name}
                          </span>
                        </span>
                        <span style={{ fontFamily: "monospace", whiteSpace: "nowrap", fontSize: 11.5 }}>
                          <span style={{ color: "var(--muted)" }}>{fmtCompact(seg.minor)}</span>{" "}
                          <strong style={{ color: "#e2e8f0" }}>{pctOfIncome.toFixed(1)}%</strong>
                        </span>
                      </div>
                    );
                  })}

                  {/* Surplus / Deficit Legend Pill */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 6,
                      padding: "6px 10px",
                      borderRadius: 7,
                      background:
                        salarySurplusMinor >= 0n
                          ? "rgba(16, 185, 129, 0.14)"
                          : "rgba(239, 68, 68, 0.14)",
                      border:
                        salarySurplusMinor >= 0n
                          ? "1px solid rgba(16, 185, 129, 0.35)"
                          : "1px solid rgba(239, 68, 68, 0.35)",
                      fontSize: 12,
                    }}
                  >
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: 3,
                          background: salarySurplusMinor >= 0n ? "#10b981" : "#ef4444",
                          flexShrink: 0,
                        }}
                      />
                      <span style={{ fontWeight: 700, color: salarySurplusMinor >= 0n ? "#6ee7b7" : "#fca5a5" }}>
                        {salarySurplusMinor >= 0n ? "月薪結餘" : "月薪超支"}
                      </span>
                    </span>
                    <span style={{ fontFamily: "monospace", whiteSpace: "nowrap", fontSize: 11.5 }}>
                      <span style={{ color: salarySurplusMinor >= 0n ? "#a7f3d0" : "#fecaca" }}>
                        {fmtCompact(salarySurplusMinor >= 0n ? salarySurplusMinor : -salarySurplusMinor)}
                      </span>{" "}
                      <strong style={{ color: salarySurplusMinor >= 0n ? "#34d399" : "#f87171" }}>
                        {Math.abs(activeSurplusPct).toFixed(1)}%
                      </strong>
                    </span>
                  </div>
                </div>
              </div>
            )}

            {activePool === "bonus" && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: 9,
                  background: "rgba(0, 0, 0, 0.25)",
                  border: "1px solid rgba(251, 191, 36, 0.22)",
                  overflowX: "auto",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, color: "#fde68a", marginBottom: 8 }}>
                  獎金支付預定明細（不計入月薪）
                </div>
                {bonusItemsFlat.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--muted)", padding: "10px 4px" }}>
                    目前尚未指定由「獎金」支付的預排項目。你可以在下方任一大類卡片的「預排項目付款池」點選 <strong>獎金</strong> 一鍵移入。
                  </div>
                ) : (
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: 11.5,
                      fontFamily: "monospace",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    <thead>
                      <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                        <th style={{ textAlign: "left", padding: "4px 6px" }}>預定支出項目</th>
                        <th style={{ textAlign: "left", padding: "4px 6px" }}>所屬大類</th>
                        <th style={{ textAlign: "center", padding: "4px 6px" }}>預定月份</th>
                        <th style={{ textAlign: "right", padding: "4px 6px" }}>預定金額</th>
                        <th style={{ textAlign: "right", padding: "4px 6px" }}>占獎金 %</th>
                        <th style={{ textAlign: "right", padding: "4px 6px" }}>已實支</th>
                        <th style={{ textAlign: "right", padding: "4px 6px" }}>變更付款池</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bonusItemsFlat.map((bi) => {
                        const pct =
                          annualBonusMinor > 0n
                            ? (Number(bi.annualBaseMinor) / Number(annualBonusMinor)) * 100
                            : 0;
                        return (
                          <tr key={bi.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                            <td style={{ padding: "6px", fontWeight: 700, color: "#f8fafc" }}>
                              {bi.name}
                              {bi.isAutoTax && (
                                <span
                                  style={{
                                    marginLeft: 6,
                                    fontSize: 9.5,
                                    padding: "1px 5px",
                                    borderRadius: 4,
                                    background: "rgba(16, 185, 129, 0.16)",
                                    border: "1px solid rgba(16, 185, 129, 0.35)",
                                    color: "#6ee7b7",
                                  }}
                                >
                                  動態
                                </span>
                              )}
                            </td>
                            <td style={{ padding: "6px", color: "var(--muted)" }}>{bi.parentName}</td>
                            <td style={{ textAlign: "center", padding: "6px", color: "#fde68a" }}>
                              {bi.targetMonths ? `${bi.targetMonths}月` : "彈性"}
                            </td>
                            <td style={{ textAlign: "right", padding: "6px", color: "#fbbf24", fontWeight: 700 }}>
                              {fmt(bi.annualBaseMinor, currency)}
                            </td>
                            <td style={{ textAlign: "right", padding: "6px", color: "#cbd5e1" }}>
                              {pct.toFixed(1)}%
                            </td>
                            <td style={{ textAlign: "right", padding: "6px", color: "#34d399" }}>
                              {fmt(bi.actualBaseMinor, currency)}
                            </td>
                            <td style={{ textAlign: "right", padding: "6px" }}>
                              {renderPoolActionButtons(bi.id, "bonus")}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {activePool === "stock" && (
              <PoolGsuVestingPanel
                targetYear={targetYear}
                currency={currency}
                stockItemsFlat={stockItemsFlat}
                perShareBaseTwd={perShareBaseTwd}
                primarySymbol={primarySymbol}
                primaryUnitPrice={primaryGrant?.unitPrice || 0}
                annualRsuMinor={annualRsuMinor}
                totalStockFundedBudgetMinor={totalStockFundedBudgetMinor}
                refreshRsuConfig={refreshRsuConfig}
                multiYearForecast={multiYearForecast}
                onSelectYear={onSelectYear}
                renderPoolActionButtons={renderPoolActionButtons}
              />
            )}
          </div>
        );
      })()}

      {showCategories && (
      <>
      {/* Top 3-Line Master Chart: Reference Income (Salary + Bonus) vs Total Budget Allocation vs Cumulative Balance */}
      <CategoryMasterCashflowChart
        targetYear={targetYear}
        currency={currency}
        points={masterBudgetPoints}
        defaultMonth={selectedMonthIdx}
      />

      {/* 4 Full-Year KPI Summary Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 14,
        }}
      >
        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            borderLeft: "4px solid #818cf8",
            margin: 0,
          }}
        >
          <div style={{ fontSize: 12, color: "#a5b4fc", fontWeight: 600 }}>{targetYear} 全年大類總預算（全三池）</div>
          <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
            {fmt(totalAnnualBudgetMinor, currency)}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4, fontFamily: "monospace" }}>
            月薪 <strong style={{ color: "#6ee7b7" }}>{fmtCompact(totalSalaryBudgetMinor)}</strong> · 獎金{" "}
            <strong style={{ color: "#fde68a" }}>{fmtCompact(totalBonusFundedBudgetMinor)}</strong> · GSU{" "}
            <strong style={{ color: "#7dd3fc" }}>{fmtCompact(totalStockFundedBudgetMinor)}</strong>
          </div>
        </div>

        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            borderLeft: `4px solid ${ytdUsagePct > 100 ? "#ef4444" : "#38bdf8"}`,
            margin: 0,
          }}
        >
          <div style={{ fontSize: 12, color: "#38bdf8", fontWeight: 600 }}>
            {targetYear} 年度累計實支
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace", marginTop: 4, color: ytdUsagePct > 100 ? "#f87171" : "var(--fg)" }}>
            {fmt(totalYtdActualMinor, currency)}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
            年度執行率{" "}
            <strong style={{ color: ytdUsagePct > 100 ? "#f87171" : "#34d399" }}>
              {ytdUsagePct.toFixed(1)}%
            </strong>{" "}
            · {selectedMonthIdx}月實支 {fmt(totalMonthActualMinor, currency)}
          </div>
        </div>

        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            borderLeft: "4px solid #f59e0b",
            margin: 0,
          }}
        >
          <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 600 }}>未來已知待扣排程</div>
          <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace", marginTop: 4, color: "#fbbf24" }}>
            {fmt(totalUpcomingKnownMinor, currency)}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
            已實支＋待扣合計 <strong style={{ color: "var(--fg)" }}>{fmt(totalCommittedYearMinor, currency)}</strong>
          </div>
        </div>

        <div
          className="ff3-card"
          style={{
            padding: "16px 18px",
            borderLeft: `4px solid ${totalAnnualRemainingMinor >= 0n ? "#10b981" : "#ef4444"}`,
            margin: 0,
          }}
        >
          <div style={{ fontSize: 12, color: totalAnnualRemainingMinor >= 0n ? "#34d399" : "#f87171", fontWeight: 600 }}>
            {totalAnnualRemainingMinor >= 0n ? "全年剩餘可用預算" : "● 全年已超出預算"}
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 800,
              fontFamily: "monospace",
              marginTop: 4,
              color: totalAnnualRemainingMinor >= 0n ? "#10b981" : "#ef4444",
            }}
          >
            {totalAnnualRemainingMinor >= 0n ? "+" : "-"}
            {fmt(totalAnnualRemainingMinor >= 0n ? totalAnnualRemainingMinor : -totalAnnualRemainingMinor, currency)}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4 }}>
            {selectedMonthIdx}月預期總支出 <strong style={{ color: "var(--fg)" }}>{fmt(totalMonthExpectedMinor, currency)}</strong>
          </div>
        </div>
      </div>


      {/* Major Category Annual Envelope Cards */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, margin: "4px 0 12px" }}>
          <h4 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
            各大類「年度總預算」設定與動態分配
          </h4>
          <div style={{ display: "flex", gap: 6 }}>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                const next: Record<string, boolean> = {};
                for (const grp of groups) {
                  const committed = grp.ytdActualMinor + grp.upcomingKnownMinor;
                  const salBudget = grp.salaryAnnualBudgetMinor ?? grp.annualBudgetMinor;
                  next[grp.parentName] = salBudget > 0n && committed > salBudget;
                }
                setExpandedGroups(next);
              }}
            >
              僅展開超支項
            </button>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                const allOpen = groups.every((grp) => expandedGroups[grp.parentName] === true);
                const next: Record<string, boolean> = {};
                for (const grp of groups) next[grp.parentName] = !allOpen;
                setExpandedGroups(next);
              }}
            >
              {groups.every((grp) => expandedGroups[grp.parentName] === true) ? "全部折疊" : "全部展開"}
            </button>
          </div>
        </div>

        <div className="major-budget-cards-grid">
          {groups.map((g) => {
            const liveTotalBudgetMinor = g.isAutoCalculatedBudget
              ? g.annualBudgetMinor
              : BigInt(parseInputAmount(g.parentId, g.annualBudgetMinor)) * BigInt(currencyDivisor);
            const liveAlloc = getLiveCategoryAllocation(g, liveTotalBudgetMinor);
            const fullMonthlySchedule = getFullMonthlySchedule(g);
            const isExpanded = expandedGroups[g.parentName] ?? false;

            return (
              <CategoryEnvelopeCard
                key={g.parentId}
                g={g}
                currency={currency}
                targetYear={targetYear}
                selectedMonthIdx={selectedMonthIdx}
                annualPayrollNetMinor={annualPayrollNetMinor}
                annualBonusMinor={annualBonusMinor}
                annualRsuMinor={annualRsuMinor}
                editingVal={editingInputs[g.parentId]}
                liveTotalBudgetMinor={liveTotalBudgetMinor}
                liveAlloc={liveAlloc}
                fullMonthlySchedule={fullMonthlySchedule}
                overrideDraft={overrideDrafts[g.parentId]}
                isExpanded={isExpanded}
                isSavingBudget={savingId === g.parentId}
                isSavedBudget={savedBadgeMap[g.parentId] === "saved"}
                isSavingOverride={savingOverrideId === g.parentId}
                isSavedOverride={savedBadgeMap[`override:${g.parentId}`] === "saved"}
                switchingFundingId={switchingFundingId}
                onChangeAnnualInput={(nextVal) => {
                  editingInputsRef.current[g.parentId] = nextVal;
                  setEditingInputs((prev) => ({
                    ...prev,
                    [g.parentId]: nextVal,
                  }));
                  scheduleGroupBudgetAutoSave(g, nextVal);
                }}
                onBlurAnnualInput={() => {
                  const valToSave = editingInputsRef.current[g.parentId];
                  if (valToSave !== undefined) {
                    void commitGroupBudget(g, valToSave);
                  }
                }}
                onToggleExpand={() =>
                  setExpandedGroups((prev) => ({
                    ...prev,
                    [g.parentName]: !isExpanded,
                  }))
                }
                onChangeOverrideCell={(m, patch, commitImmediately) => {
                  const prevGroupDraft = overrideDraftsRef.current[g.parentId] ?? {};
                  const nextGroupDraft = {
                    ...prevGroupDraft,
                    [m]: {
                      ...(prevGroupDraft[m] ?? {}),
                      ...patch,
                    },
                  };
                  overrideDraftsRef.current[g.parentId] = nextGroupDraft;
                  setOverrideDrafts((prev) => ({
                    ...prev,
                    [g.parentId]: nextGroupDraft,
                  }));
                  if (commitImmediately) {
                    void commitMonthlyOverrides(g, nextGroupDraft);
                  } else {
                    scheduleMonthlyOverridesAutoSave(g, nextGroupDraft);
                  }
                }}
                onBlurOverride={() => {
                  const curDraft = overrideDraftsRef.current[g.parentId];
                  if (curDraft) {
                    void commitMonthlyOverrides(g, curDraft);
                  }
                }}
                onResetOverrides={async () => {
                  if (overrideSaveTimersRef.current[g.parentId]) {
                    clearTimeout(overrideSaveTimersRef.current[g.parentId]);
                    delete overrideSaveTimersRef.current[g.parentId];
                  }
                  setSavingOverrideId(g.parentId);
                  try {
                    await setMonthlyOverridesMutation.mutateAsync({
                      categoryId: g.parentId,
                      year: targetYear,
                      overrides: {},
                    });
                    // Only clear local draft after server confirms reset (T3-6 / BC-04)
                    delete overrideDraftsRef.current[g.parentId];
                    setOverrideDrafts((prev) => {
                      const next = { ...prev };
                      delete next[g.parentId];
                      return next;
                    });
                    flashSavedBadge(`override:${g.parentId}`);
                  } catch (err) {
                    const msg = toErrorMessage(err, "重設月份調整失敗，已保留草稿");
                    setSaveError(msg);
                  } finally {
                    setSavingOverrideId((cur) => (cur === g.parentId ? null : cur));
                  }
                }}
                onSetFundingSource={(id, pool) => {
                  setSwitchingFundingId(id);
                  setFundingSourceMutation.mutate({ id, fundingSource: pool });
                }}
              />
            );
          })}
        </div>
      </div>


      <CategoryBudgetComparisonSection
        targetYear={targetYear}
        selectedMonth={selectedMonth}
        currency={currency}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        rows={comparisonRows}
        maxBarMinor={maxBarMinor}
      />
      </>
      )}
    </div>
  );
}
