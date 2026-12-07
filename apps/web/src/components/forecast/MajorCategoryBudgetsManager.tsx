"use client";

import React, { useState, useMemo } from "react";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { TaiwanTaxPanel } from "./TaiwanTaxPanel";
import { BudgetPoolSankey } from "./BudgetPoolSankey";

function stripCategoryIcon(name: string): string {
  return name.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "").trim() || name.trim();
}

const PILLAR_COLORS: Record<string, string> = {
  食: "#f97316",
  衣: "#ec4899",
  住: "#38bdf8",
  行: "#eab308",
  育: "#a855f7",
  樂: "#6366f1",
  家庭扶養: "#f43f5e",
  醫療保險: "#14b8a6",
  貸款: "#3b82f6",
  稅費: "#f59e0b",
  零用金: "#64748b",
  其他: "#64748b",
};

function getPillarColor(cleanName: string): string {
  for (const [k, color] of Object.entries(PILLAR_COLORS)) {
    if (cleanName.includes(k)) return color;
  }
  return "#94a3b8";
}

function fmtCompact(minor: bigint): string {
  const v = Math.round(Number(minor) / 100);
  if (Math.abs(v) >= 10000) {
    return `${(v / 10000).toFixed(1).replace(/\.0$/, "")}萬`;
  }
  return v.toLocaleString();
}

interface MajorCategoryBudgetsManagerProps {
  targetYear: number;
  onSelectYear?: (year: number) => void;
  section?: "allocation" | "categories" | "tax" | "all";
}

export function MajorCategoryBudgetsManager({
  targetYear: propYear,
  onSelectYear,
  section = "all",
}: MajorCategoryBudgetsManagerProps) {
  const showAllocation = section === "all" || section === "allocation";
  const showTax = section === "all" || section === "tax";
  const showCategories = section === "all" || section === "categories";
  const selectedMonth = useMemo(() => {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    if (propYear === currentYear) {
      return `${propYear}-${String(currentMonth).padStart(2, "0")}`;
    }
    return propYear < currentYear ? `${propYear}-12` : `${propYear}-01`;
  }, [propYear]);
  const [viewMode, setViewMode] = useState<"annual" | "monthly">("annual");
  const [activePool, setActivePool] = useState<"salary" | "bonus" | "stock">("salary");
  const [editingInputs, setEditingInputs] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [switchingFundingId, setSwitchingFundingId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const utils = trpc.useUtils();
  const budgetsQuery = trpc.budgets.list.useQuery({ month: selectedMonth });

  const setFundingSourceMutation = trpc.annualBudgets.setFundingSource.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
      ]);
      setSwitchingFundingId(null);
    },
    onError: () => {
      setSwitchingFundingId(null);
    },
  });

  const refreshQuotesMutation = trpc.budgets.refreshMarketQuotes.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.budgets.list.invalidate(), utils.rsu.list.invalidate()]);
    },
  });

  const setBatchMutation = trpc.budgets.setBatch.useMutation({
    onSuccess: async () => {
      await utils.budgets.list.invalidate();
      setSavingId(null);
    },
    onError: () => {
      setSavingId(null);
    },
  });

  const data = budgetsQuery.data;
  const currency = data?.currency || "TWD";
  const targetYear = data?.year ?? propYear;
  const selectedMonthIdx = data?.selectedMonthIdx ?? (Number(selectedMonth.slice(5, 7)) || 1);
  const groups = data?.groups ?? [];

  // Expected annual compensation (Payroll Net + March 15% Bonus + Live-priced RSU with 1/3 sell split)
  const monthlyExpectedIncomeMinor = data?.monthlyExpectedIncomeMinor ?? 0n;
  const annualExpectedIncomeMinor = data?.annualExpectedIncomeMinor ?? 0n;
  const compensation = data?.compensation;
  const multiYearForecast = data?.multiYearForecast ?? [];
  const taxEstimate = data?.taxEstimate;
  const taxRuleVersions = data?.taxRuleVersions;
  const annualPayrollNetMinor = compensation?.annualPayrollNetMinor ?? annualExpectedIncomeMinor;
  const annualPayrollGrossMinor = compensation?.annualPayrollGrossMinor ?? 0n;
  const annualPayrollDeductionsMinor = compensation?.annualPayrollDeductionsMinor ?? 0n;
  const payrollLinesBreakdown = compensation?.payrollLinesBreakdown ?? [];
  const annualPensionSelfMinor = compensation?.annualPensionSelfMinor ?? 0n;
  const annualWithheldTaxMinor = compensation?.annualWithheldTaxMinor ?? 0n;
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
  const annualRsuTaxableMinor = compensation?.annualRsuTaxableMinor ?? annualRsuMinor;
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

  const ytdUsagePct =
    totalSalaryBudgetMinor > 0n
      ? (Number(totalYtdActualMinor) / Number(totalSalaryBudgetMinor)) * 100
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

  const parseInputAmount = (categoryId: string, defaultMinor: bigint): number => {
    const rawStr = editingInputs[categoryId];
    const valStr = rawStr !== undefined ? rawStr.trim() : String(Math.round(Number(defaultMinor) / 100));
    return Math.max(0, Math.round(Number(valStr.replace(/,/g, "")) || 0));
  };

  const handleSaveGroupBudget = async (g: (typeof groups)[number]) => {
    const annualVal = parseInputAmount(g.parentId, g.annualBudgetMinor);
    setSavingId(g.parentId);
    await setBatchMutation.mutateAsync({
      items: [{ categoryId: g.parentId, amount: String(annualVal) }],
    });
    setEditingInputs((prev) => {
      const next = { ...prev };
      delete next[g.parentId];
      return next;
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {/* Top 3-Pool Interactive Income & Budget Allocation Center (月薪 / 獎金 / GSU) */}
      {showAllocation && (() => {
        const salarySegments = groups
          .map((g) => {
            const cleanName = stripCategoryIcon(g.parentName);
            const liveTotalMinor = g.isAutoCalculatedBudget
              ? g.annualBudgetMinor
              : BigInt(parseInputAmount(g.parentId, g.annualBudgetMinor)) * 100n;
            const extMinor = g.externalFundedAnnualMinor ?? 0n;
            const liveSalaryMinor = liveTotalMinor > extMinor ? liveTotalMinor - extMinor : 0n;
            return {
              id: g.parentId,
              name: cleanName,
              color: getPillarColor(cleanName),
              minor: liveSalaryMinor,
              sharesNeeded: 0,
            };
          })
          .filter((seg) => seg.minor > 0n);
        const liveSalaryBudgetMinor = salarySegments.reduce((s, seg) => s + seg.minor, 0n);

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
        const primarySymbol = primaryGrant?.symbol ?? "GOOG";
        const gsuSharesToSell =
          perShareBaseTwd > 0 ? Number(totalStockFundedBudgetMinor) / 100 / perShareBaseTwd : 0;
        const gsuSharesRemaining = Math.max(0, rsuTotalShares - gsuSharesToSell);

        const salarySurplusMinor = annualPayrollNetMinor - liveSalaryBudgetMinor;
        const bonusSurplusMinor = annualBonusMinor - totalBonusFundedBudgetMinor;
        const stockSurplusMinor = annualRsuMinor - totalStockFundedBudgetMinor;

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
              ? totalBonusFundedBudgetMinor
              : totalStockFundedBudgetMinor;
        const activeSurplusMinor = activeIncomeMinor - activeBudgetMinor;
        const isActiveOver = activeIncomeMinor > 0n && activeBudgetMinor > activeIncomeMinor;
        const activeSurplusPct =
          activeIncomeMinor > 0n ? (Number(activeSurplusMinor) / Number(activeIncomeMinor)) * 100 : 0;

        const sankeyCategories = groups.map((g) => {
          const cleanName = stripCategoryIcon(g.parentName);
          const liveTotalMinor =
            BigInt(parseInputAmount(g.parentId, g.annualBudgetMinor)) * 100n;
          const bonusM = g.bonusFundedKnownAnnualMinor ?? 0n;
          const stockM = g.stockFundedKnownAnnualMinor ?? 0n;
          const extM = bonusM + stockM;
          const salaryM = liveTotalMinor > extM ? liveTotalMinor - extM : 0n;
          return {
            id: g.parentId,
            name: g.parentName,
            color: getPillarColor(cleanName),
            totalMinor: liveTotalMinor,
            salaryMinor: salaryM,
            bonusMinor: bonusM,
            stockMinor: stockM,
          };
        });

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
                  <span>💰</span> {targetYear} 收入與預算分配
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
                  title="前往「薪資管理 → Google SWE」統一調整入職日、考績結算日、獎金、調薪與年度 Refresh GSU"
                >
                  <span>⚙️ 薪酬設定：</span>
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
                  {refreshQuotesMutation.isPending ? "🔄 更新中…" : "🔄 更新即時股價"}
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
                  <span style={{ fontWeight: 800, color: "#f8fafc" }}>💼 月薪（每月{paydayOfMonth}日發薪）</span>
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
                      📈 {raiseMonth}月調薪 +{effectiveYearRaisePct}%{effectiveYearRaisePct < annualRaisePct ? "（入職折算）" : ""}：1~{raiseMonth - 1}月 {fmt(preRaiseMonthlyNetMinor, currency)} → {raiseMonth}~12月 {fmt(postRaiseMonthlyNetMinor, currency)}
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
                    🎁 獎金（{bonusMonth}月發放）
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
                    獎金支付 {fmtCompact(totalBonusFundedBudgetMinor)}（{bonusItemsFlat.length} 項）·{" "}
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
                    📈 GSU（{targetYear} 年歸屬）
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
                        {r.isDummy ? "🧪 " : ""}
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
                    {totalStockFundedBudgetMinor > 0n
                      ? `GSU支付 ${fmtCompact(totalStockFundedBudgetMinor)} · 預計需賣 ${gsuSharesToSell.toFixed(1)} 股（剩 ${gsuSharesRemaining.toFixed(1)} 股）`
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
                        🧾 薪資單結構（總額 → 扣除項目 → 實拿）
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
                  🎁 獎金支付預定明細（不計入月薪）
                </div>
                {bonusItemsFlat.length === 0 ? (
                  <div style={{ fontSize: 12, color: "var(--muted)", padding: "10px 4px" }}>
                    目前尚未指定由「獎金」支付的預排項目。你可以在下方任一大類卡片的「💳 預排項目付款池」點選 <strong>獎金</strong> 一鍵移入。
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
                                  ⚡動態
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
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {/* GSU Planned Spending & Shares-to-Sell Table */}
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 9,
                    background: "rgba(0, 0, 0, 0.25)",
                    border: "1px solid rgba(56, 189, 248, 0.24)",
                    overflowX: "auto",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                      marginBottom: 8,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 700, color: "#bae6fd" }}>
                      📈 GSU 預定支出與預計賣股試算（不計入月薪）
                    </span>
                    {perShareBaseTwd > 0 && (
                      <span style={{ fontSize: 11, fontFamily: "monospace", color: "var(--muted)" }}>
                        參考單股現值：{primarySymbol} ≈ {fmt(BigInt(Math.round(perShareBaseTwd * 100)), currency)} / 股
                      </span>
                    )}
                  </div>
                  {stockItemsFlat.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--muted)", padding: "10px 4px" }}>
                      目前尚未指定由「GSU」支付的預排項目。你可以在下方大類卡片的「💳 預排項目付款池」點選 <strong>GSU</strong> 一鍵移入。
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
                          <th style={{ textAlign: "center", padding: "4px 6px" }}>月份</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>預定金額</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>預計需賣股數</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>占當年GSU</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>變更付款池</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stockItemsFlat.map((si) => {
                          const sharesNeeded =
                            perShareBaseTwd > 0 ? Number(si.annualBaseMinor) / 100 / perShareBaseTwd : 0;
                          const pct =
                            annualRsuMinor > 0n
                              ? (Number(si.annualBaseMinor) / Number(annualRsuMinor)) * 100
                              : 0;
                          return (
                            <tr key={si.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                              <td style={{ padding: "6px", fontWeight: 700, color: "#f8fafc" }}>
                                {si.name}
                              </td>
                              <td style={{ padding: "6px", color: "var(--muted)" }}>{si.parentName}</td>
                              <td style={{ textAlign: "center", padding: "6px", color: "#7dd3fc" }}>
                                {si.targetMonths ? `${si.targetMonths}月` : "彈性"}
                              </td>
                              <td style={{ textAlign: "right", padding: "6px", color: "#bae6fd", fontWeight: 700 }}>
                                {fmt(si.annualBaseMinor, currency)}
                              </td>
                              <td style={{ textAlign: "right", padding: "6px", color: "#fbbf24", fontWeight: 800 }}>
                                約 {sharesNeeded.toFixed(1)} 股
                              </td>
                              <td style={{ textAlign: "right", padding: "6px", color: "#cbd5e1" }}>
                                {pct.toFixed(1)}%
                              </td>
                              <td style={{ textAlign: "right", padding: "6px" }}>
                                {renderPoolActionButtons(si.id, "stock")}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Read-only Annual Refresh GSU Status Strip (Configured on /payroll Google SWE Header) */}
                {(() => {
                  const curUsd = refreshRsuConfig?.annualUsd ?? 0;
                  const curRatios = refreshRsuConfig?.ratios ?? [38, 32, 20, 10];
                  const curStartYear = refreshRsuConfig?.startYear ?? new Date().getFullYear() + 1;
                  const curFirstVestMonth = refreshRsuConfig?.firstVestMonth ?? 4;
                  const liveP = refreshRsuConfig?.livePriceUsd ?? (primaryGrant?.unitPrice || 0);
                  const sym = refreshRsuConfig?.symbol ?? primarySymbol;
                  const sharesPer = curUsd > 0 && liveP > 0 ? Math.max(1, Math.round(curUsd / liveP)) : 0;
                  const firstYearFactor = refreshRsuConfig?.firstYearProrationFactor ?? 1;
                  const firstYearShares = refreshRsuConfig?.firstYearShares ?? sharesPer;

                  return (
                    <div
                      style={{
                        padding: "9px 12px",
                        borderRadius: 9,
                        background: "rgba(168, 85, 247, 0.08)",
                        border: "1px solid rgba(192, 132, 252, 0.28)",
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        fontSize: 11.5,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", fontFamily: "monospace" }}>
                        <span style={{ fontWeight: 800, color: "#e9d5ff" }}>
                          🧪 每年模擬 Refresh GSU：
                        </span>
                        {curUsd > 0 ? (
                          <span style={{ color: "#7dd3fc" }}>
                            US${curUsd.toLocaleString()}（每年 {curFirstVestMonth} 月發放・{curRatios.join("/")}%）
                            {firstYearFactor < 1
                              ? ` · ${curStartYear}首筆折算 ${(firstYearFactor * 100).toFixed(1)}% (${firstYearShares}股)，${curStartYear + 1}起 ${sharesPer}股/年`
                              : ` · ≈ ${sharesPer} 股/年`}
                            {liveP > 0 ? ` (${sym} $${liveP.toFixed(2)})` : ""}
                          </span>
                        ) : (
                          <span className="muted">目前關閉（僅計算正式 GSU）</span>
                        )}
                      </div>
                      <Link
                        href="/payroll?tab=rsu"
                        className="btn ghost sm"
                        style={{
                          padding: "3px 10px",
                          fontSize: 11,
                          fontWeight: 700,
                          color: "#d8b4fe",
                          border: "1px solid rgba(192, 132, 252, 0.35)",
                          textDecoration: "none",
                        }}
                      >
                        ⚙️ 前往薪資管理調整 ↗
                      </Link>
                    </div>
                  );
                })()}

                {/* Multi-Year GSU Vesting & Estimated Shares-to-Sell Table (2026~2030, NO 1/3 clutter) */}
                {multiYearForecast.length > 1 && (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 9,
                      background: "rgba(0, 0, 0, 0.25)",
                      border: "1px solid rgba(56, 189, 248, 0.18)",
                      overflowX: "auto",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 8,
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontSize: 11.5, fontWeight: 700, color: "#bae6fd" }}>
                        📅 GSU 多年期歸屬與賣股預估（依已建表排程 × 即時股價）
                      </span>
                      <span style={{ fontSize: 10.5, color: "var(--muted)" }}>
                        點擊年份可快速切換檢視
                      </span>
                    </div>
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
                          <th style={{ textAlign: "left", padding: "4px 6px" }}>年度</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>月薪實拿+3月獎金</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>歸屬總股數</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>GSU 預估金額</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>預計需賣股數</th>
                          <th style={{ textAlign: "right", padding: "4px 6px" }}>預計保留股數</th>
                        </tr>
                      </thead>
                      <tbody>
                        {multiYearForecast.map((row) => {
                          const isCur = row.year === targetYear;
                          const isNextYear = row.year === new Date().getFullYear() + 1;
                          const rowPerShareTwd =
                            row.rsuShares > 0 && row.annualRsuMinor > 0n
                              ? Number(row.annualRsuMinor) / 100 / row.rsuShares
                              : perShareBaseTwd;
                          const rowNeedSell =
                            rowPerShareTwd > 0 && totalStockFundedBudgetMinor > 0n
                              ? Number(totalStockFundedBudgetMinor) / 100 / rowPerShareTwd
                              : 0;
                          const rowKeep = Math.max(0, row.rsuShares - rowNeedSell);
                          const isEnough = row.rsuShares >= rowNeedSell;
                          return (
                            <tr
                              key={row.year}
                              onClick={() => onSelectYear?.(row.year)}
                              style={{
                                cursor: "pointer",
                                background: isCur ? "rgba(56, 189, 248, 0.14)" : "transparent",
                                borderBottom: "1px solid rgba(255,255,255,0.04)",
                              }}
                              title={`點擊切換對照年份至 ${row.year} 年`}
                            >
                              <td style={{ padding: "5px 6px", fontWeight: 700, color: isCur ? "#7dd3fc" : "var(--fg)", whiteSpace: "nowrap" }}>
                                {row.year} 年
                                {isNextYear && (
                                  <span
                                    style={{
                                      marginLeft: 5,
                                      fontSize: 10,
                                      padding: "1px 5px",
                                      borderRadius: 4,
                                      background: "rgba(16, 185, 129, 0.18)",
                                      color: "#6ee7b7",
                                    }}
                                  >
                                    明年預估
                                  </span>
                                )}
                                {row.hasDummyGrants && (
                                  <span
                                    style={{
                                      marginLeft: 5,
                                      fontSize: 9.5,
                                      padding: "1px 5px",
                                      borderRadius: 4,
                                      background: "rgba(168, 85, 247, 0.2)",
                                      color: "#d8b4fe",
                                    }}
                                  >
                                    🧪含模擬
                                  </span>
                                )}
                              </td>
                              <td style={{ textAlign: "right", padding: "5px 6px", color: "#6ee7b7", fontWeight: 700 }}>
                                {fmt(row.annualCashIncomeMinor, currency)}
                              </td>
                              <td style={{ textAlign: "right", padding: "5px 6px", color: "#e2e8f0", fontWeight: 700, whiteSpace: "nowrap" }}>
                                {row.rsuShares} 股
                                {row.refreshRsuShares > 0 && (
                                  <span style={{ marginLeft: 5, fontSize: 10, color: "#d8b4fe", fontWeight: 500 }}>
                                    (原{row.realRsuShares}+模擬{row.refreshRsuShares})
                                  </span>
                                )}
                              </td>
                              <td style={{ textAlign: "right", padding: "5px 6px", color: "#bae6fd", fontWeight: 700 }}>
                                {fmt(row.annualRsuMinor, currency)}
                              </td>
                              <td style={{ textAlign: "right", padding: "5px 6px", color: isEnough ? "#fbbf24" : "#f87171", fontWeight: 700 }}>
                                {rowNeedSell > 0 ? `約 ${rowNeedSell.toFixed(1)} 股` : "0 股"}
                              </td>
                              <td style={{ textAlign: "right", padding: "5px 6px", color: "#34d399", fontWeight: 700 }}>
                                約 {rowKeep.toFixed(1)} 股
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* Auto-Updating Taiwan Comprehensive Income Tax Panel */}
      {showTax && (
        <TaiwanTaxPanel
          targetYear={targetYear}
          currency={currency}
          taxEstimate={taxEstimate}
          liveGrossMinor={annualPayrollGrossMinor}
          liveBonusMinor={annualBonusMinor}
          liveRsuMinor={annualRsuTaxableMinor}
          liveWithheldMinor={annualWithheldTaxMinor}
          livePensionSelfMinor={annualPensionSelfMinor}
          multiYearForecast={multiYearForecast}
          taxRuleVersions={taxRuleVersions}
        />
      )}

      {showCategories && (
      <>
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
          <div style={{ fontSize: 12, color: "#a5b4fc", fontWeight: 600 }}>🎯 {targetYear} 全年大類總預算（全三池）</div>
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
            📉 {targetYear} 年度累計實支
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
          <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 600 }}>⏳ 未來已知待扣排程</div>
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
            {totalAnnualRemainingMinor >= 0n ? "💰 全年剩餘可用預算" : "🔴 全年已超出預算"}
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
        <h4 style={{ margin: "4px 0 12px", fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
          <span>🛠️</span> 各大類「年度總預算」設定與動態分配
        </h4>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))",
            gap: 16,
          }}
        >
          {groups.map((g) => {
            const isExpanded = expandedGroups[g.parentName] ?? true;

            const isAutoBudget = Boolean(g.isAutoCalculatedBudget);
            const annualInputVal =
              editingInputs[g.parentId] !== undefined
                ? editingInputs[g.parentId]!
                : String(Math.round(Number(g.annualBudgetMinor) / 100));

            const liveTotalBudgetMinor = isAutoBudget
              ? g.annualBudgetMinor
              : BigInt(parseInputAmount(g.parentId, g.annualBudgetMinor)) * 100n;
            const extFundedMinor = g.externalFundedAnnualMinor ?? 0n;
            const liveSalaryBudgetMinor =
              liveTotalBudgetMinor > extFundedMinor ? liveTotalBudgetMinor - extFundedMinor : 0n;
            const liveAnnualFlexMinor = liveSalaryBudgetMinor - g.knownAnnualMinor;
            const liveMonthlyFlexMinor = liveAnnualFlexMinor > 0n ? liveAnnualFlexMinor / 12n : 0n;
            const liveTotalKnownAllPools = g.knownAnnualMinor + extFundedMinor;
            const liveKnownOver =
              liveTotalBudgetMinor > 0n && liveTotalKnownAllPools > liveTotalBudgetMinor;
            const liveRemainingMinor =
              liveSalaryBudgetMinor - g.ytdActualMinor - g.upcomingKnownMinor;

            const isDirty = editingInputs[g.parentId] !== undefined;

            const liveCommittedMinor = g.ytdActualMinor + g.upcomingKnownMinor;
            const usagePct =
              liveSalaryBudgetMinor > 0n
                ? Math.round((Number(liveCommittedMinor) / Number(liveSalaryBudgetMinor)) * 100)
                : 0;
            const actualPct =
              liveSalaryBudgetMinor > 0n
                ? Math.min(100, (Number(g.ytdActualMinor) / Number(liveSalaryBudgetMinor)) * 100)
                : 0;
            const upcomingPct =
              liveSalaryBudgetMinor > 0n
                ? Math.min(100 - actualPct, (Number(g.upcomingKnownMinor) / Number(liveSalaryBudgetMinor)) * 100)
                : 0;
            const isOver = liveSalaryBudgetMinor > 0n && liveCommittedMinor > liveSalaryBudgetMinor;

            return (
              <div
                key={g.parentId}
                className="ff3-card"
                style={{
                  margin: 0,
                  padding: "16px 18px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 12,
                  border: liveKnownOver || isOver
                    ? "1px solid rgba(239, 68, 68, 0.4)"
                    : isDirty
                      ? "1px solid rgba(99, 102, 241, 0.55)"
                      : "1px solid rgba(255, 255, 255, 0.08)",
                }}
              >
                {/* Header: Category Name + Annual Total Budget Input (Single Clean Row) */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div style={{ fontSize: 16, fontWeight: 800, display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}>
                    <span>{stripCategoryIcon(g.parentName)}</span>
                    {isAutoBudget && (
                      <span
                        style={{
                          fontSize: 10.5,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "rgba(56, 189, 248, 0.16)",
                          color: "#7dd3fc",
                          border: "1px solid rgba(56, 189, 248, 0.3)",
                          fontWeight: 700,
                        }}
                        title="依該年度固定排程合計自動向上取整至千元，切換年度自動重算"
                      >
                        ⚡ 自動進位至千
                      </span>
                    )}
                    {liveSalaryBudgetMinor > 0n && (
                      <span
                        style={{
                          fontSize: 11,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: isOver ? "rgba(239, 68, 68, 0.18)" : "rgba(16, 185, 129, 0.16)",
                          color: isOver ? "#fca5a5" : "#6ee7b7",
                          fontFamily: "monospace",
                        }}
                      >
                        月薪 {usagePct}%
                      </span>
                    )}
                  </div>

                  {/* Annual Total Budget Input + Save (or Auto-Calculated Read-Only Badge for 稅費/貸款) */}
                  {isAutoBudget ? (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        padding: "5px 12px",
                        borderRadius: 7,
                        background: "rgba(56, 189, 248, 0.1)",
                        border: "1px solid rgba(56, 189, 248, 0.3)",
                        flexShrink: 0,
                      }}
                      title={`由 ${targetYear} 年已知固定排程合計（${fmt(liveTotalKnownAllPools, currency)}）自動向上取整至千元`}
                    >
                      <span style={{ fontSize: 11, color: "#93c5fd", fontWeight: 600 }}>自動總額</span>
                      <span
                        style={{
                          fontSize: 14,
                          fontFamily: "monospace",
                          fontWeight: 800,
                          color: "#e0f2fe",
                        }}
                      >
                        {fmt(liveTotalBudgetMinor, currency)}
                      </span>
                    </div>
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                      <div style={{ position: "relative", width: 138 }}>
                        <span
                          style={{
                            position: "absolute",
                            left: 8,
                            top: "50%",
                            transform: "translateY(-50%)",
                            fontSize: 10.5,
                            color: "var(--muted)",
                          }}
                        >
                          總額 $
                        </span>
                        <input
                          type="number"
                          value={annualInputVal}
                          title="輸入此大類「全年總預算」（已劃分給獎金／GSU 的金額會自動扣除，剩餘由月薪負擔）"
                          onChange={(e) =>
                            setEditingInputs((prev) => ({
                              ...prev,
                              [g.parentId]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter") handleSaveGroupBudget(g);
                          }}
                          style={{
                            width: "100%",
                            padding: "5px 8px 5px 42px",
                            fontSize: 13,
                            fontFamily: "monospace",
                            fontWeight: 700,
                            textAlign: "right",
                            borderRadius: 6,
                            background: "rgba(0,0,0,0.35)",
                            border: "1px solid rgba(255,255,255,0.18)",
                            color: "var(--fg)",
                          }}
                        />
                      </div>
                      <button
                        type="button"
                        className="btn"
                        disabled={savingId === g.parentId || setBatchMutation.isPending}
                        onClick={() => handleSaveGroupBudget(g)}
                        style={{
                          padding: "5px 10px",
                          fontSize: 12,
                          fontWeight: 700,
                          whiteSpace: "nowrap",
                          boxShadow: isDirty ? "0 0 0 2px rgba(99, 102, 241, 0.45)" : undefined,
                        }}
                      >
                        {savingId === g.parentId ? "…" : "儲存"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Warning if Known Schedules Across All Pools Exceed Annual Total Budget */}
                {liveKnownOver && (
                  <div
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      background: "rgba(239, 68, 68, 0.14)",
                      border: "1px solid rgba(239, 68, 68, 0.35)",
                      color: "#fca5a5",
                      fontSize: 11.5,
                      fontWeight: 600,
                    }}
                  >
                    ⚠️ 已知固定排程合計（{fmt(liveTotalKnownAllPools, currency)}）已超出所設全年總預算{" "}
                    {fmt(liveTotalKnownAllPools - liveTotalBudgetMinor, currency)}！
                  </div>
                )}

                {/* Unified Monthly Salary Summary + 4-Metric Compact Strip (No Wrapping) */}
                <div
                  style={{
                    borderRadius: 8,
                    background: "rgba(0,0,0,0.22)",
                    border: "1px solid rgba(255,255,255,0.06)",
                    fontFamily: "monospace",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "6px 10px",
                      fontSize: 11.5,
                      color: "var(--muted)",
                      background: "rgba(255,255,255,0.025)",
                      borderBottom: "1px solid rgba(255,255,255,0.06)",
                      whiteSpace: "nowrap",
                      overflowX: "auto",
                    }}
                  >
                    <span>
                      {extFundedMinor > 0n ? (
                        <>
                          月薪承擔{" "}
                          <strong style={{ color: "#6ee7b7" }}>{fmt(liveSalaryBudgetMinor, currency)}</strong>
                        </>
                      ) : (
                        <>
                          月薪全額{" "}
                          <strong style={{ color: "#6ee7b7" }}>{fmt(liveSalaryBudgetMinor, currency)}</strong>
                        </>
                      )}
                    </span>
                    <span>
                      {selectedMonthIdx}月預期{" "}
                      <strong style={{ color: "#c7d2fe" }}>
                        {fmt(g.selectedMonthKnownMinor + liveMonthlyFlexMinor, currency)}
                      </strong>
                      <span style={{ margin: "0 6px", opacity: 0.35 }}>·</span>
                      實支 <strong style={{ color: "var(--fg)" }}>{fmt(g.actualMinor, currency)}</strong>
                    </span>
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
                      gap: 6,
                      padding: "8px 10px",
                    }}
                  >
                  <div>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪排程(年)</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: g.knownAnnualMinor > 0n ? "#fbbf24" : "var(--muted)", marginTop: 2 }}>
                      {fmt(g.knownAnnualMinor, currency)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪彈性/月</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "#93c5fd", marginTop: 2 }}>
                      {fmt(liveMonthlyFlexMinor, currency)}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪已實支</div>
                    <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--fg)", marginTop: 2 }}>
                      {fmt(g.ytdActualMinor, currency)}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪年剩餘</div>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 700,
                        color: liveRemainingMinor >= 0n ? "#34d399" : "#f87171",
                        marginTop: 2,
                      }}
                    >
                      {liveRemainingMinor >= 0n ? "+" : "-"}
                      {fmt(liveRemainingMinor >= 0n ? liveRemainingMinor : -liveRemainingMinor, currency)}
                    </div>
                  </div>
                  </div>
                </div>

                {/* Special-funded items notices (deducted from total budget -> remaining goes to monthly salary) */}
                {((g.bonusFundedItems && g.bonusFundedItems.length > 0) ||
                  (g.stockFundedItems && g.stockFundedItems.length > 0)) && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {g.bonusFundedItems && g.bonusFundedItems.length > 0 && (
                      <div
                        style={{
                          padding: "5px 10px",
                          borderRadius: 7,
                          background: "rgba(245, 158, 11, 0.1)",
                          border: "1px solid rgba(251, 191, 36, 0.32)",
                          fontSize: 11,
                          color: "#fde68a",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        <span>
                          🎁 <strong>獎金支付（已自總額扣除）</strong>：
                          {g.bonusFundedItems.map((bi) => `${bi.name} ${fmt(bi.annualBaseMinor, currency)}`).join("、")}
                        </span>
                      </div>
                    )}
                    {g.stockFundedItems && g.stockFundedItems.length > 0 && (
                      <div
                        style={{
                          padding: "5px 10px",
                          borderRadius: 7,
                          background: "rgba(14, 165, 233, 0.1)",
                          border: "1px solid rgba(56, 189, 248, 0.3)",
                          fontSize: 11,
                          color: "#bae6fd",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        <span>
                          📈 <strong>GSU 賣股支付（已自總額扣除）</strong>：
                          {g.stockFundedItems.map((si) => `${si.name} ${fmt(si.annualBaseMinor, currency)}`).join("、")}
                        </span>
                        <span style={{ fontFamily: "monospace", color: "#7dd3fc", fontWeight: 700 }}>
                          已支 {fmt(g.stockFundedActualMinor ?? 0n, currency)}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Stacked Progress Bar: YTD Actual + Upcoming Known */}
                <div style={{ height: 7, width: "100%", background: "rgba(255,255,255,0.06)", borderRadius: 4, display: "flex", overflow: "hidden" }}>
                  {actualPct > 0 && (
                    <div
                      style={{
                        height: "100%",
                        width: `${actualPct}%`,
                        background: isOver ? "#ef4444" : usagePct >= 85 ? "#f59e0b" : "#10b981",
                        transition: "width 0.3s ease",
                      }}
                    />
                  )}
                  {upcomingPct > 0 && (
                    <div
                      title={`未來已知待扣：${fmt(g.upcomingKnownMinor, currency)}`}
                      style={{
                        height: "100%",
                        width: `${upcomingPct}%`,
                        background: "rgba(245, 158, 11, 0.7)",
                        transition: "width 0.3s ease",
                      }}
                    />
                  )}
                </div>

                {/* Expandable 1~12 Month Distribution + Sub-category Reference */}
                <div>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() =>
                      setExpandedGroups((prev) => ({
                        ...prev,
                        [g.parentName]: !isExpanded,
                      }))
                    }
                    style={{
                      width: "100%",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      fontSize: 11.5,
                      padding: "4px 8px",
                      color: "var(--muted)",
                    }}
                  >
                    <span>
                      📅 年度預排分布{g.knownItemsSummary.length > 0 ? ` (含 ${g.knownItemsSummary.length} 項已知排程)` : ""} & 子分類花費參考
                    </span>
                    <span>{isExpanded ? "▲ 收合" : "▼ 展開明細"}</span>
                  </button>

                  {isExpanded && (
                    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 10 }}>
                      {/* 1~12 Month Mini Grid (6 columns x 2 rows) */}
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(6, minmax(0, 1fr))",
                          gap: 5,
                        }}
                      >
                        {g.monthlySchedule.map((ms) => {
                          const liveExp = ms.knownScheduledMinor + liveMonthlyFlexMinor;
                          const isSelected = ms.month === selectedMonthIdx;
                          const hasSpike = ms.knownScheduledMinor > 0n;
                          const isMonthOver = liveExp > 0n && ms.actualMinor > liveExp;
                          const tooltipLines = [
                            `${targetYear}/${String(ms.month).padStart(2, "0")} 預排：${fmt(ms.knownScheduledMinor, currency)}`,
                            ...(ms.knownItems.length > 0
                              ? ms.knownItems.map(
                                  (ki) => `  • ${ki.name}：${fmt(ki.amountMinor, currency)}`,
                                )
                              : ["  • 無固定預排項目"]),
                            `實際支出：${fmt(ms.actualMinor, currency)}`,
                          ].join("\n");

                          return (
                            <div
                              key={ms.month}
                              title={tooltipLines}
                              style={{
                                padding: "5px 4px",
                                borderRadius: 6,
                                textAlign: "center",
                                fontFamily: "monospace",
                                background: isSelected
                                  ? "rgba(99, 102, 241, 0.22)"
                                  : hasSpike
                                    ? "rgba(245, 158, 11, 0.08)"
                                    : "rgba(0, 0, 0, 0.25)",
                                border: isSelected
                                  ? "1px solid rgba(129, 140, 248, 0.7)"
                                  : hasSpike
                                    ? "1px solid rgba(245, 158, 11, 0.35)"
                                    : "1px solid rgba(255, 255, 255, 0.05)",
                              }}
                            >
                              <div style={{ fontSize: 10, fontWeight: 700, color: isSelected ? "#c7d2fe" : "var(--muted)" }}>
                                {ms.month}月{hasSpike ? "★" : ""}
                              </div>
                              <div
                                style={{
                                  fontSize: 10.5,
                                  fontWeight: 700,
                                  color: hasSpike ? "#fbbf24" : "rgba(255,255,255,0.3)",
                                  marginTop: 1,
                                }}
                              >
                                {hasSpike ? fmtCompact(ms.knownScheduledMinor) : "—"}
                              </div>
                              <div
                                style={{
                                  fontSize: 9.5,
                                  marginTop: 1,
                                  color:
                                    ms.actualMinor === 0n
                                      ? "rgba(255,255,255,0.28)"
                                      : isMonthOver
                                        ? "#f87171"
                                        : "#34d399",
                                }}
                              >
                                {ms.actualMinor > 0n ? `實${fmtCompact(ms.actualMinor)}` : "—"}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Quick 3-Pool Funding Assignment for Scheduled Items (月薪 | 獎金 | GSU) */}
                      {(() => {
                        const assignableItems = [
                          ...g.knownItemsSummary
                            .filter((ki) => !ki.isAutoLoan)
                            .map((ki) => ({
                              id: ki.id,
                              name: ki.name,
                              icon: ki.icon,
                              annualBaseMinor: ki.annualBaseMinor,
                              targetMonths: ki.targetMonths,
                              isAutoTax: Boolean(ki.isAutoTax),
                              fundingSource: "salary" as const,
                            })),
                          ...(g.bonusFundedItems ?? []).map((bi) => ({
                            id: bi.id,
                            name: bi.name,
                            icon: bi.icon,
                            annualBaseMinor: bi.annualBaseMinor,
                            targetMonths: bi.targetMonths,
                            isAutoTax: Boolean(bi.isAutoTax),
                            fundingSource: "bonus" as const,
                          })),
                          ...(g.stockFundedItems ?? []).map((si) => ({
                            id: si.id,
                            name: si.name,
                            icon: si.icon,
                            annualBaseMinor: si.annualBaseMinor,
                            targetMonths: si.targetMonths,
                            isAutoTax: Boolean(si.isAutoTax),
                            fundingSource: "stock" as const,
                          })),
                        ].sort((a, b) => a.name.localeCompare(b.name, "zh-TW"));

                        if (assignableItems.length === 0) return null;

                        return (
                          <div
                            style={{
                              padding: "8px 10px",
                              borderRadius: 8,
                              background: "rgba(0,0,0,0.22)",
                              border: "1px solid rgba(255,255,255,0.06)",
                              display: "flex",
                              flexDirection: "column",
                              gap: 5,
                            }}
                          >
                            <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 600 }}>
                              💳 預排項目付款池（點選「獎金」或「GSU」即不計入月薪）
                            </div>
                            {assignableItems.map((item) => {
                              const isBusy = switchingFundingId === item.id;
                              const setPool = (pool: "salary" | "bonus" | "stock") => {
                                if (pool === item.fundingSource || isBusy) return;
                                setSwitchingFundingId(item.id);
                                setFundingSourceMutation.mutate({ id: item.id, fundingSource: pool });
                              };
                              return (
                                <div
                                  key={item.id}
                                  style={{
                                    display: "flex",
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: 8,
                                    fontSize: 11.5,
                                    paddingBottom: 4,
                                    borderBottom: "1px solid rgba(255,255,255,0.04)",
                                    opacity: isBusy ? 0.6 : 1,
                                  }}
                                >
                                  <span style={{ display: "flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                                    <span
                                      style={{
                                        fontWeight: 600,
                                        color: "var(--fg)",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {item.name}
                                    </span>
                                    {item.isAutoTax && (
                                      <span
                                        style={{
                                          fontSize: 9.5,
                                          padding: "1px 4px",
                                          borderRadius: 4,
                                          background: "rgba(16, 185, 129, 0.16)",
                                          border: "1px solid rgba(16, 185, 129, 0.35)",
                                          color: "#6ee7b7",
                                          whiteSpace: "nowrap",
                                        }}
                                      >
                                        ⚡動態
                                      </span>
                                    )}
                                    {item.targetMonths && (
                                      <span style={{ fontFamily: "monospace", fontSize: 10, color: "#fde68a", whiteSpace: "nowrap" }}>
                                        {item.targetMonths}月
                                      </span>
                                    )}
                                    <span style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap" }}>
                                      {fmtCompact(item.annualBaseMinor)}
                                    </span>
                                  </span>

                                  <div
                                    style={{
                                      display: "inline-flex",
                                      background: "rgba(0,0,0,0.35)",
                                      borderRadius: 6,
                                      padding: 2,
                                      gap: 2,
                                      flexShrink: 0,
                                    }}
                                  >
                                    {(
                                      [
                                        { key: "salary", label: "月薪", bg: "rgba(16,185,129,0.28)", color: "#6ee7b7" },
                                        { key: "bonus", label: "獎金", bg: "rgba(245,158,11,0.3)", color: "#fde68a" },
                                        { key: "stock", label: "GSU", bg: "rgba(56,189,248,0.3)", color: "#7dd3fc" },
                                      ] as const
                                    ).map((opt) => {
                                      const active = item.fundingSource === opt.key;
                                      return (
                                        <button
                                          key={opt.key}
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() => setPool(opt.key)}
                                          style={{
                                            border: "none",
                                            borderRadius: 4,
                                            padding: "2px 7px",
                                            fontSize: 10.5,
                                            fontWeight: active ? 800 : 500,
                                            cursor: active ? "default" : "pointer",
                                            background: active ? opt.bg : "transparent",
                                            color: active ? opt.color : "var(--muted)",
                                          }}
                                        >
                                          {opt.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()}

                      {/* Read-only Sub-categories Past Spending Reference */}
                      {g.children.length > 0 && (
                        <div
                          style={{
                            padding: "8px 10px",
                            borderRadius: 8,
                            background: "rgba(0,0,0,0.25)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                          }}
                        >
                          {/* Fixed-width header row so 本月 / 三月均 / 年累計 never shift */}
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "minmax(72px, 1fr) 84px 84px 92px",
                              alignItems: "center",
                              gap: 8,
                              fontSize: 10.5,
                              color: "var(--muted)",
                              fontWeight: 600,
                              paddingBottom: 4,
                              borderBottom: "1px solid rgba(255,255,255,0.08)",
                            }}
                          >
                            <span>子分類花費參考</span>
                            <span style={{ textAlign: "right" }}>本月</span>
                            <span style={{ textAlign: "right" }} title="以前三個完整月份平均計算（不含當月未完整月份）">
                              三月均
                            </span>
                            <span style={{ textAlign: "right" }}>年累計</span>
                          </div>
                          {g.children.map((ch) => (
                            <div
                              key={ch.categoryId}
                              style={{
                                display: "grid",
                                gridTemplateColumns: "minmax(72px, 1fr) 84px 84px 92px",
                                alignItems: "center",
                                gap: 8,
                                fontSize: 11.5,
                                paddingBottom: 4,
                                borderBottom: "1px solid rgba(255,255,255,0.04)",
                              }}
                            >
                              <span
                                style={{
                                  fontWeight: 600,
                                  color: "var(--fg)",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                  whiteSpace: "nowrap",
                                }}
                                title={ch.rawName}
                              >
                                {ch.rawName}
                              </span>
                              <span
                                style={{
                                  textAlign: "right",
                                  fontFamily: "monospace",
                                  fontVariantNumeric: "tabular-nums",
                                  fontSize: 11,
                                  fontWeight: ch.actualMinor > 0n ? 700 : 400,
                                  color: ch.actualMinor > 0n ? "var(--fg)" : "var(--muted)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {fmt(ch.actualMinor, currency)}
                              </span>
                              <span
                                style={{
                                  textAlign: "right",
                                  fontFamily: "monospace",
                                  fontVariantNumeric: "tabular-nums",
                                  fontSize: 11,
                                  fontWeight: ch.avg3MonthMinor > 0n ? 700 : 400,
                                  color: ch.avg3MonthMinor > 0n ? "#93c5fd" : "var(--muted)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {fmt(ch.avg3MonthMinor, currency)}
                              </span>
                              <span
                                style={{
                                  textAlign: "right",
                                  fontFamily: "monospace",
                                  fontVariantNumeric: "tabular-nums",
                                  fontSize: 11,
                                  fontWeight: ch.ytdActualMinor > 0n ? 700 : 400,
                                  color: ch.ytdActualMinor > 0n ? "#e2e8f0" : "var(--muted)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                {fmt(ch.ytdActualMinor, currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>


      {/* Visual Comparison Chart with Annual vs Selected-Month Toggle */}
      <div
        className="ff3-card"
        style={{
          padding: "20px 24px",
          margin: 0,
          background: "linear-gradient(180deg, rgba(20, 25, 35, 0.9) 0%, rgba(13, 17, 25, 0.95) 100%)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            paddingBottom: 12,
            borderBottom: "1px solid rgba(255,255,255,0.08)",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <span>📊</span>{" "}
              {viewMode === "annual"
                ? `各大類「年度累計實支 ＋ 未來已知待扣 vs 全年預算」對照 (${targetYear})`
                : `各大類「當月實支 vs 當月動態預期（已知＋均分）」對照 (${selectedMonth})`}
            </h4>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
              {viewMode === "annual"
                ? "上軌為今年已發生實支（綠/黃/紅）接續未來已知待扣（橘色）；下軌為全年總預算。"
                : "上軌為當月實際花費；下軌為該月動態預算（當月已知固定排程 ＋ 剩餘彈性 ÷ 12）。"}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, background: "rgba(0,0,0,0.35)", padding: 4, borderRadius: 8, border: "1px solid rgba(255,255,255,0.1)" }}>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setViewMode("annual")}
              style={{
                fontSize: 12,
                padding: "5px 12px",
                borderRadius: 6,
                fontWeight: 700,
                background: viewMode === "annual" ? "rgba(99, 102, 241, 0.25)" : "transparent",
                color: viewMode === "annual" ? "#c7d2fe" : "var(--muted)",
              }}
            >
              📆 全年累計 ({targetYear})
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setViewMode("monthly")}
              style={{
                fontSize: 12,
                padding: "5px 12px",
                borderRadius: 6,
                fontWeight: 700,
                background: viewMode === "monthly" ? "rgba(99, 102, 241, 0.25)" : "transparent",
                color: viewMode === "monthly" ? "#c7d2fe" : "var(--muted)",
              }}
            >
              📅 當月檢視 ({selectedMonth})
            </button>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {comparisonRows.map((row) => {
            const maxNum = Number(maxBarMinor) || 1;
            const isAnnual = viewMode === "annual";

            const budgetMinor = isAnnual ? row.annualBudgetMinor : row.monthExpectedMinor;
            const actualMinor = isAnnual ? row.ytdActualMinor : row.monthActualMinor;
            const upcomingMinor = isAnnual ? row.upcomingKnownMinor : 0n;
            const committedMinor = actualMinor + upcomingMinor;

            const budgetNum = Number(budgetMinor);
            const actualNum = Number(actualMinor);
            const upcomingNum = Number(upcomingMinor);
            const committedNum = Number(committedMinor);

            const actualWidthPct = Math.min(100, (actualNum / maxNum) * 100);
            const upcomingWidthPct = Math.min(100 - actualWidthPct, (upcomingNum / maxNum) * 100);
            const budgetWidthPct = Math.min(100, (budgetNum / maxNum) * 100);

            const usagePct = budgetNum > 0 ? (committedNum / budgetNum) * 100 : committedNum > 0 ? 100 : 0;
            const isOver = budgetNum > 0 && committedNum > budgetNum;
            const isWarn = budgetNum > 0 && !isOver && usagePct >= 85;
            const barColor = isOver ? "#ef4444" : isWarn ? "#f59e0b" : "#10b981";
            const diffMinor = budgetMinor - committedMinor;

            return (
              <div
                key={row.id}
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(130px, 180px) 1fr minmax(230px, 280px)",
                  alignItems: "center",
                  gap: 16,
                  padding: "10px 14px",
                  borderRadius: 10,
                  background: isOver ? "rgba(239, 68, 68, 0.06)" : "rgba(255, 255, 255, 0.025)",
                  border: isOver ? "1px solid rgba(239, 68, 68, 0.25)" : "1px solid rgba(255, 255, 255, 0.05)",
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: 13.5, color: "#f8fafc" }}>{row.name}</div>
                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, fontFamily: "monospace" }}>
                    {isAnnual
                      ? `已知排程: ${fmt(row.knownAnnualMinor, currency)}`
                      : `已知 ${fmtCompact(row.monthKnownMinor)} ＋ 均分 ${fmtCompact(row.monthFlexMinor)}`}
                  </div>
                </div>

                {/* Dual Bars */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 10.5, color: "var(--muted)", width: 28 }}>
                      {isAnnual ? "實支" : "實際"}
                    </span>
                    <div style={{ flex: 1, height: 12, background: "rgba(255,255,255,0.05)", borderRadius: 6, display: "flex", overflow: "hidden" }}>
                      {actualNum > 0 && (
                        <div
                          style={{
                            height: "100%",
                            width: `${Math.max(1.5, actualWidthPct)}%`,
                            background: barColor,
                            transition: "width 0.3s ease",
                          }}
                        />
                      )}
                      {upcomingNum > 0 && (
                        <div
                          title={`未來已知待扣：${fmt(upcomingMinor, currency)}`}
                          style={{
                            height: "100%",
                            width: `${Math.max(1.2, upcomingWidthPct)}%`,
                            background: "rgba(245, 158, 11, 0.65)",
                            transition: "width 0.3s ease",
                          }}
                        />
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 10.5, color: "var(--muted)", width: 28 }}>預算</span>
                    <div style={{ flex: 1, height: 10, background: "rgba(255,255,255,0.03)", borderRadius: 6, overflow: "hidden" }}>
                      {budgetNum > 0 ? (
                        <div
                          style={{
                            height: "100%",
                            width: `${Math.max(1.5, budgetWidthPct)}%`,
                            background: "rgba(148, 163, 184, 0.28)",
                            borderRight: "2px solid #cbd5e1",
                            borderRadius: "6px 0 0 6px",
                            transition: "width 0.3s ease",
                          }}
                        />
                      ) : (
                        <span style={{ fontSize: 10, color: "var(--muted)", paddingLeft: 6, lineHeight: "10px" }}>未設上限</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Numbers & Remaining Badge */}
                <div style={{ textAlign: "right", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
                  <div style={{ fontFamily: "monospace", fontSize: 13 }}>
                    <strong style={{ color: isOver ? "#f87171" : "#f8fafc" }}>
                      {fmt(actualMinor, currency)}
                    </strong>
                    {upcomingMinor > 0n && (
                      <span style={{ color: "#fbbf24", fontSize: 11.5 }}> +{fmtCompact(upcomingMinor)}</span>
                    )}
                    <span style={{ color: "var(--muted)" }}> / </span>
                    <span style={{ color: "#94a3b8" }}>
                      {budgetNum > 0 ? fmt(budgetMinor, currency) : "未設預算"}
                    </span>
                  </div>

                  {budgetNum > 0 && (
                    <span
                      style={{
                        fontSize: 11,
                        padding: "1px 7px",
                        borderRadius: 4,
                        fontWeight: 700,
                        fontFamily: "monospace",
                        background: isOver
                          ? "rgba(239, 68, 68, 0.18)"
                          : isWarn
                            ? "rgba(245, 158, 11, 0.18)"
                            : "rgba(16, 185, 129, 0.16)",
                        color: isOver ? "#fca5a5" : isWarn ? "#fcd34d" : "#6ee7b7",
                      }}
                    >
                      {isOver
                        ? `🔴 超支 ${fmt(-diffMinor, currency)} (${usagePct.toFixed(0)}%)`
                        : `🟢 尚餘 ${fmt(diffMinor, currency)} (${usagePct.toFixed(0)}%)`}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      </>
      )}
    </div>
  );
}
