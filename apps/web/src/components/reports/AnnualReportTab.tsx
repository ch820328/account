"use client";

import { useState } from "react";
import Link from "next/link";
import { Amount } from "@/components/Amount";
import { AllowanceBreakdownCard } from "@/components/AllowanceBreakdownCard";
import { LineChart, type DonutSegment } from "@/components/Charts";
import { DonutBreakdownPanel, type DonutBreakdownRow } from "@/components/DonutBreakdownPanel";
import { SkeletonList } from "@/components/Skeleton";
import { REPORT_CATEGORY_PALETTE as CATEGORY_PALETTE } from "@/lib/charts";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { AnnualTrendChart } from "./AnnualTrendChart";
import { AnnualReportLedger, type AnnualMonthRow } from "./AnnualReportLedger";

interface AnnualReportTabProps {
  targetYear: number;
  base: string;
  breakdown?: {
    baseCurrency: string;
    incomeMinor: bigint;
    expenseMinor: bigint;
    loanTransfer: bigint;
  };
  onSwitchToMonthlyMonth: (month: string) => void;
}

export function AnnualReportTab({
  targetYear,
  base,
  breakdown,
  onSwitchToMonthlyMonth,
}: AnnualReportTabProps) {
  const [trendTab, setTrendTab] = useState<"dual" | "savings">("dual");
  const [hoveredCategoryIdx, setHoveredCategoryIdx] = useState<number | null>(null);
  const [hoveredMajorIdx, setHoveredMajorIdx] = useState<number | null>(null);
  const [expandedMajorGroups, setExpandedMajorGroups] = useState<Record<string, boolean>>({});
  const [showUnscheduledCats, setShowUnscheduledCats] = useState(false);

  const categoryTotalsQuery = trpc.transactions.categoryTotals.useQuery({ year: targetYear });
  const historyQuery = trpc.transactions.history.useQuery();
  const budgetsUnscheduledQuery = trpc.budgets.list.useQuery({ month: `${targetYear}-12` });

  const unscheduledSummary = budgetsUnscheduledQuery.data?.unscheduledSummary;
  const unscheduledYtdMinor = unscheduledSummary?.ytdTotalMinor ?? 0n;
  const unscheduledAvg3Minor = unscheduledSummary?.avg3MonthMinor ?? 0n;
  const unscheduledTxCount = unscheduledSummary?.txCountYtd ?? 0;

  // Build full 12 months array for targetYear with running YTD cumulative net balance
  const allHistoryMonths = historyQuery.data?.months ?? [];
  let runningYearNetMinor = 0n;
  let seenAnyYearRecord = false;
  const monthsData: AnnualMonthRow[] = Array.from({ length: 12 }, (_, idx) => {
    const mNum = String(idx + 1).padStart(2, "0");
    const mKey = `${targetYear}-${mNum}`;
    const matched = allHistoryMonths.find((h) => h.month === mKey);
    const incomeMinor = matched?.incomeMinor ?? 0n;
    const expenseMinor = matched?.expenseMinor ?? 0n;
    const netMinor = incomeMinor - expenseMinor;
    const hasActivity = incomeMinor > 0n || expenseMinor > 0n;
    if (hasActivity) seenAnyYearRecord = true;
    runningYearNetMinor += netMinor;

    return {
      month: mKey,
      monthLabel: `${idx + 1} 月`,
      incomeMinor,
      expenseMinor,
      netMinor,
      cumulativeNetMinor: runningYearNetMinor,
      hasData: Boolean(matched) && hasActivity,
      showCumulative: seenAnyYearRecord,
    };
  });

  // Annual Totals
  const totalIncome = breakdown ? breakdown.incomeMinor : monthsData.reduce((s, m) => s + m.incomeMinor, 0n);
  const totalExpense = breakdown ? breakdown.expenseMinor : monthsData.reduce((s, m) => s + m.expenseMinor, 0n);
  const netSavings = totalIncome - totalExpense;
  const annualSavingsRate =
    totalIncome > 0n
      ? Number(((totalIncome - totalExpense) * 10000n) / totalIncome) / 100
      : 0;

  const activeMonths = monthsData.filter((m) => m.incomeMinor > 0n || m.expenseMinor > 0n);
  const activeMonthsCount = Math.max(1, activeMonths.length);

  const avgMonthlyIncome = totalIncome / BigInt(activeMonthsCount);
  const avgMonthlyExpense = totalExpense / BigInt(activeMonthsCount);
  const avgMonthlyNet = netSavings / BigInt(activeMonthsCount);

  const maxIncomeMonth = activeMonths.reduce(
    (best, m) => (m.incomeMinor > (best?.incomeMinor ?? 0n) ? m : best),
    activeMonths[0],
  );
  const maxExpenseMonth = activeMonths.reduce(
    (best, m) => (m.expenseMinor > (best?.expenseMinor ?? 0n) ? m : best),
    activeMonths[0],
  );

  const savingsPoints = monthsData.map((m) => {
    const rate =
      m.incomeMinor > 0n
        ? Number(((m.incomeMinor - m.expenseMinor) * 10000n) / m.incomeMinor) / 100
        : 0;
    return { label: m.monthLabel, value: Math.max(-100, Math.min(100, rate)) };
  });

  const categoryList = categoryTotalsQuery.data?.totals ?? [];
  const categoryTotalMinor = categoryList.reduce((s, c) => s + c.expenseMinor, 0n);
  const categoryMaxMinor = categoryList.reduce((m, c) => (c.expenseMinor > m ? c.expenseMinor : m), 0n);

  const categoryDonutSegments: DonutSegment[] = (() => {
    if (!categoryList || categoryList.length === 0 || categoryTotalMinor <= 0n) {
      return [];
    }
    const topCount = 5;
    const topList = categoryList.slice(0, topCount);
    const remainder = categoryList.slice(topCount);

    const segments: DonutSegment[] = topList.map((c, idx) => ({
      label: c.name,
      value: Number(c.expenseMinor) / 100,
      formattedValue: fmt(c.expenseMinor, base),
      color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]!,
    }));

    if (remainder.length > 0) {
      const remainderMinor = remainder.reduce((s, c) => s + c.expenseMinor, 0n);
      if (remainderMinor > 0n) {
        segments.push({
          label: `其他 (${remainder.length} 個分類)`,
          value: Number(remainderMinor) / 100,
          formattedValue: fmt(remainderMinor, base),
          color: CATEGORY_PALETTE[topCount % CATEGORY_PALETTE.length]!,
        });
      }
    }

    return segments;
  })();

  const majorCategoryGroups = (() => {
    const map = new Map<
      string,
      {
        name: string;
        totalMinor: bigint;
        items: { name: string; expenseMinor: bigint }[];
      }
    >();
    for (const c of categoryList) {
      const groupName = c.parentName || c.name || "未分類";
      const existing = map.get(groupName);
      if (existing) {
        existing.totalMinor += c.expenseMinor;
        existing.items.push({ name: c.name, expenseMinor: c.expenseMinor });
      } else {
        map.set(groupName, {
          name: groupName,
          totalMinor: c.expenseMinor,
          items: [{ name: c.name, expenseMinor: c.expenseMinor }],
        });
      }
    }
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        items: g.items.sort((a, b) =>
          b.expenseMinor > a.expenseMinor ? 1 : b.expenseMinor < a.expenseMinor ? -1 : 0,
        ),
      }))
      .sort((a, b) => (b.totalMinor > a.totalMinor ? 1 : b.totalMinor < a.totalMinor ? -1 : 0));
  })();

  const majorCategoryMaxMinor = majorCategoryGroups.reduce(
    (m, g) => (g.totalMinor > m ? g.totalMinor : m),
    0n,
  );

  const majorCategoryDonutSegments: DonutSegment[] = (() => {
    if (majorCategoryGroups.length === 0 || categoryTotalMinor <= 0n) return [];
    const topCount = 7;
    const topList = majorCategoryGroups.slice(0, topCount);
    const remainder = majorCategoryGroups.slice(topCount);
    const segments: DonutSegment[] = topList.map((g, idx) => ({
      label: g.name,
      value: Number(g.totalMinor) / 100,
      formattedValue: fmt(g.totalMinor, base),
      color: CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]!,
    }));
    if (remainder.length > 0) {
      const remMinor = remainder.reduce((s, g) => s + g.totalMinor, 0n);
      if (remMinor > 0n) {
        segments.push({
          label: `其他大類 (${remainder.length} 個)`,
          value: Number(remMinor) / 100,
          formattedValue: fmt(remMinor, base),
          color: CATEGORY_PALETTE[topCount % CATEGORY_PALETTE.length]!,
        });
      }
    }
    return segments;
  })();

  return (
    <>
      {/* Top Annual Executive KPI Metric Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: 14,
          marginBottom: 20,
        }}
      >
        {/* Card 1: Annual Total Income */}
        <div
          className="ff3-card"
          style={{
            padding: "18px 20px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            background: "rgba(16, 185, 129, 0.04)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>
              {targetYear} 年度總收入
            </span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                fontWeight: 600,
                background: "rgba(16, 185, 129, 0.15)",
                color: "#10b981",
                border: "1px solid rgba(16, 185, 129, 0.3)",
              }}
            >
              全年度累計
            </span>
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, fontFamily: "monospace", color: "var(--income)" }}>
            <Amount value={totalIncome} currency={base} kind="income" />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            月均收入約 <span style={{ color: "var(--income)", fontWeight: 600 }}>{fmt(avgMonthlyIncome, base)}</span>/月
          </div>
        </div>

        {/* Card 2: Annual Total Expense */}
        <div
          className="ff3-card"
          style={{
            padding: "18px 20px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            background: "rgba(245, 158, 11, 0.04)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>
              {targetYear} 年度總支出
            </span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                fontWeight: 600,
                background: "rgba(245, 158, 11, 0.15)",
                color: "#fbbf24",
                border: "1px solid rgba(245, 158, 11, 0.3)",
              }}
            >
              全年度開銷
            </span>
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, fontFamily: "monospace", color: "var(--expense)" }}>
            <Amount value={totalExpense} currency={base} kind="expense" />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            月均支出約 <span style={{ color: "var(--expense)", fontWeight: 600 }}>{fmt(avgMonthlyExpense, base)}</span>/月
          </div>
        </div>

        {/* Card 3: Annual Net Savings */}
        <div
          className="ff3-card"
          style={{
            padding: "18px 20px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            background: netSavings >= 0n ? "rgba(16, 185, 129, 0.04)" : "rgba(239, 68, 68, 0.04)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>
              {targetYear} 年度淨儲蓄結餘
            </span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                fontWeight: 600,
                background: netSavings >= 0n ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                color: netSavings >= 0n ? "#10b981" : "#ef4444",
                border: netSavings >= 0n ? "1px solid rgba(16, 185, 129, 0.3)" : "1px solid rgba(239, 68, 68, 0.3)",
              }}
            >
              儲蓄率 {annualSavingsRate.toFixed(1)}%
            </span>
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 700,
              fontFamily: "monospace",
              color: netSavings >= 0n ? "var(--income)" : "var(--expense)",
            }}
          >
            {netSavings > 0n ? "+" : ""}
            <Amount value={netSavings} currency={base} kind="auto" />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>總收入 − 總支出 累積資產淨成長</div>
        </div>

        {/* Card 4: Average Monthly Net Balance & Health Rating */}
        <div
          className="ff3-card"
          style={{
            padding: "18px 20px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: "var(--muted)", fontWeight: 600 }}>月均淨結餘</span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                fontWeight: 600,
                background:
                  annualSavingsRate >= 30
                    ? "rgba(16, 185, 129, 0.15)"
                    : annualSavingsRate >= 10
                    ? "rgba(56, 189, 248, 0.15)"
                    : "rgba(245, 158, 11, 0.15)",
                color:
                  annualSavingsRate >= 30
                    ? "#10b981"
                    : annualSavingsRate >= 10
                    ? "#38bdf8"
                    : "#fbbf24",
                border: "1px solid rgba(255, 255, 255, 0.12)",
              }}
            >
              {annualSavingsRate >= 30 ? "● 儲蓄力優異" : annualSavingsRate >= 10 ? "● 穩健平穩" : "● 支出偏高"}
            </span>
          </div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 700,
              fontFamily: "monospace",
              color: avgMonthlyNet >= 0n ? "#60a5fa" : "var(--expense)",
            }}
          >
            {avgMonthlyNet > 0n ? "+" : ""}
            <Amount value={avgMonthlyNet} currency={base} kind="auto" />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            依已記帳 {activeMonthsCount} 個月平均結餘計算
          </div>
        </div>

        {/* Card 5: Annual Unscheduled Expenses */}
        <div
          className="ff3-card"
          onClick={() => setShowUnscheduledCats((v) => !v)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") setShowUnscheduledCats((v) => !v);
          }}
          style={{
            padding: "18px 20px",
            border: showUnscheduledCats
              ? "1px solid rgba(192, 132, 252, 0.45)"
              : "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            background: "rgba(168, 85, 247, 0.06)",
            cursor: "pointer",
          }}
          title="排除固定排程、房貸與所得稅後的年度非預定開銷（點擊展開各大類明細）"
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 13, color: "#d8b4fe", fontWeight: 700 }}>
              <span style={{ color: "#c084fc" }}>○</span> {targetYear} 非預定開銷
            </span>
            <span
              style={{
                fontSize: 11,
                padding: "2px 6px",
                borderRadius: 4,
                fontWeight: 600,
                background: "rgba(168, 85, 247, 0.18)",
                color: "#e9d5ff",
                border: "1px solid rgba(192, 132, 252, 0.32)",
              }}
            >
              {unscheduledTxCount} 筆 {showUnscheduledCats ? "▲" : "▾"}
            </span>
          </div>
          <div style={{ fontSize: 22, fontWeight: 700, fontFamily: "monospace", color: "#e9d5ff" }}>
            <Amount value={unscheduledYtdMinor} currency={base} />
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            三月均 <span style={{ color: "#d8b4fe", fontWeight: 600 }}>{fmt(unscheduledAvg3Minor, base)}</span>/月
            {totalExpense > 0n && (
              <span> · 占總支 {((Number(unscheduledYtdMinor) / Number(totalExpense)) * 100).toFixed(0)}%</span>
            )}
          </div>
        </div>
      </div>

      {/* Optional Compact Unscheduled Category Strip + Top Transactions */}
      {showUnscheduledCats && (unscheduledSummary?.byCategory ?? []).length > 0 && (
        <div
          className="ff3-card"
          style={{
            padding: "14px 16px",
            marginBottom: 20,
            border: "1px solid rgba(192, 132, 252, 0.3)",
            background: "rgba(168, 85, 247, 0.06)",
          }}
        >
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "#e9d5ff", marginBottom: 8 }}>
            <span style={{ color: "#c084fc" }}>○</span> {targetYear} 各大類非預定開銷（已排除固定排程、房貸與綜合所得稅）
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {(unscheduledSummary?.byCategory ?? []).map((row) => (
              <div
                key={row.parentId}
                style={{
                  padding: "6px 10px",
                  borderRadius: 7,
                  background: "rgba(0, 0, 0, 0.32)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                  fontSize: 12,
                  fontFamily: "monospace",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                }}
              >
                <span style={{ fontWeight: 700, color: "#f8fafc" }}>{row.parentName}</span>
                <strong style={{ color: "#e9d5ff" }}>{fmt(row.ytdMinor, base)}</strong>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>
                  (月均 {fmt(row.avg3MonthMinor, base)} · {row.txCount}筆)
                </span>
              </div>
            ))}
          </div>

          {(unscheduledSummary?.topTransactions ?? []).length > 0 && (
            <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px dashed rgba(192, 132, 252, 0.22)" }}>
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "#d8b4fe", marginBottom: 6 }}>
                單筆金額前 {(unscheduledSummary?.topTransactions ?? []).length} 大非預定開銷
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(290px, 1fr))",
                  gap: 6,
                }}
              >
                {(unscheduledSummary?.topTransactions ?? []).map((tx) => (
                  <div
                    key={tx.id}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      padding: "5px 9px",
                      borderRadius: 6,
                      background: "rgba(0, 0, 0, 0.26)",
                      border: "1px solid rgba(255, 255, 255, 0.06)",
                      fontSize: 11.5,
                    }}
                  >
                    <div style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      <span style={{ color: "var(--muted)", fontFamily: "monospace", marginRight: 6 }}>{tx.date.slice(5)}</span>
                      <span style={{ color: "#d8b4fe", marginRight: 6 }}>[{tx.parentName}]</span>
                      <span style={{ color: "var(--fg)" }} title={tx.note}>{tx.note}</span>
                    </div>
                    <strong style={{ fontFamily: "monospace", color: "#e9d5ff", flexShrink: 0 }}>
                      {fmt(tx.amountMinor, base)}
                    </strong>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Section 1: 12-Month Annual Cashflow & Savings Rate Trends */}
      <div
        className="ff3-card"
        style={{
          padding: "22px 24px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#10b981", fontSize: 12 }}>●</span>
              <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
                {targetYear} 全年度 12 個月收支走勢與儲蓄評估
              </h2>
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
              洞察每期現金流波動、高支出週期與資產蓄水池成長速度
            </div>
          </div>

          <div
            style={{
              display: "inline-flex",
              background: "rgba(0, 0, 0, 0.3)",
              padding: "3px",
              borderRadius: 8,
              border: "1px solid rgba(255, 255, 255, 0.1)",
            }}
          >
            <button
              type="button"
              className={`btn ghost ${trendTab === "dual" ? "active" : ""}`}
              onClick={() => setTrendTab("dual")}
              style={{
                fontSize: 12,
                padding: "4px 12px",
                borderRadius: 6,
                background: trendTab === "dual" ? "rgba(255, 255, 255, 0.12)" : "transparent",
                color: trendTab === "dual" ? "#38bdf8" : "var(--muted)",
                fontWeight: trendTab === "dual" ? 700 : 500,
              }}
            >
              12 個月收支疊加走勢
            </button>
            <button
              type="button"
              className={`btn ghost ${trendTab === "savings" ? "active" : ""}`}
              onClick={() => setTrendTab("savings")}
              style={{
                fontSize: 12,
                padding: "4px 12px",
                borderRadius: 6,
                background: trendTab === "savings" ? "rgba(255, 255, 255, 0.12)" : "transparent",
                color: trendTab === "savings" ? "#10b981" : "var(--muted)",
                fontWeight: trendTab === "savings" ? 700 : 500,
              }}
            >
              每月儲蓄率變化 (%)
            </button>
          </div>
        </div>

        {trendTab === "dual" ? (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 14,
                fontSize: 12,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 12, height: 3, background: "#10b981", borderRadius: 2 }} />
                  <span style={{ color: "#10b981", fontWeight: 600 }}>每月收入 (Income)</span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ width: 12, height: 3, background: "#f59e0b", borderRadius: 2 }} />
                  <span style={{ color: "#f59e0b", fontWeight: 600 }}>每月支出 (Expense)</span>
                </div>
              </div>

              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                {maxIncomeMonth && maxIncomeMonth.incomeMinor > 0n && (
                  <span style={{ color: "var(--muted)" }}>
                    <span style={{ color: "#10b981" }}>●</span> 最高收入：
                    <strong style={{ color: "#10b981" }}>{maxIncomeMonth.monthLabel}</strong> ({fmt(maxIncomeMonth.incomeMinor, base)})
                  </span>
                )}
                {maxExpenseMonth && maxExpenseMonth.expenseMinor > 0n && (
                  <span style={{ color: "var(--muted)" }}>
                    <span style={{ color: "#f59e0b" }}>●</span> 最高支出：
                    <strong style={{ color: "#f59e0b" }}>{maxExpenseMonth.monthLabel}</strong> ({fmt(maxExpenseMonth.expenseMinor, base)})
                  </span>
                )}
              </div>
            </div>

            <AnnualTrendChart points={monthsData} baseCurrency={base} height={230} />
          </div>
        ) : (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 12,
                marginBottom: 12,
                fontSize: 12,
              }}
            >
              <div style={{ color: "var(--muted)" }}>
                計算公式：（收入 − 支出）÷ 收入 × 100% · 負值代表當月開銷超出收入
              </div>
              <div style={{ fontWeight: 600 }}>
                全年度平均儲蓄率：
                <span style={{ color: annualSavingsRate >= 0 ? "var(--income)" : "var(--expense)", marginLeft: 4 }}>
                  {annualSavingsRate >= 0 ? "+" : ""}{annualSavingsRate.toFixed(1)}%
                </span>
              </div>
            </div>

            <LineChart points={savingsPoints} currency="%" color="#10b981" height={220} />
          </div>
        )}
      </div>

      {/* Section 2: Annual Category Expense Rankings & Donut Distribution */}
      <div
        className="ff3-card"
        style={{
          padding: "22px 24px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          marginBottom: 20,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 20,
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#818cf8", fontSize: 12 }}>●</span>
              <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
                {targetYear} 全年度各大分類支出佔比與排行榜
              </h2>
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
              全年度各消費類別累計支出佔比、排行榜與月平均支出水平
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <div style={{ fontSize: 13, color: "var(--muted)" }}>
              年度分類支出總計：
              <strong style={{ fontSize: 16, color: "var(--expense)", fontFamily: "monospace", marginLeft: 6 }}>
                {fmt(categoryTotalMinor, base)}
              </strong>
            </div>
            <span
              style={{
                fontSize: 11,
                padding: "3px 8px",
                borderRadius: 6,
                background: "rgba(255, 255, 255, 0.06)",
                color: "var(--muted)",
              }}
            >
              共計 {categoryList.length} 個消費分類
            </span>
          </div>
        </div>

        {categoryTotalsQuery.isLoading ? (
          <SkeletonList rows={4} />
        ) : categoryList.length === 0 ? (
          <div
            style={{
              padding: "36px 16px",
              textAlign: "center",
              color: "var(--muted)",
              fontSize: 13,
              background: "rgba(0,0,0,0.15)",
              borderRadius: 8,
            }}
          >
            <div style={{ fontSize: 14, color: "var(--muted)", marginBottom: 8 }}>○</div>
            {targetYear} 年度尚無任何已記錄之分類支出。
          </div>
        ) : (
          <DonutBreakdownPanel
            donutSize={260}
            chartTitle="主要消費大類佔比分佈"
            centerLabel="全年度支出"
            centerValue={fmt(categoryTotalMinor, base)}
            segments={categoryDonutSegments}
            listTitle="全年度分類排行明細"
            listSubtitle={`顯示前 6 大類 · 滾動查看全部（共 ${categoryList.length} 類）`}
            maxListHeight={385}
            hoveredIdx={hoveredCategoryIdx}
            onHoverChange={setHoveredCategoryIdx}
            rows={categoryList.map((c, idx): DonutBreakdownRow => {
              const pct =
                categoryTotalMinor > 0n ? Number((c.expenseMinor * 1000n) / categoryTotalMinor) / 10 : 0;
              const maxPct =
                categoryMaxMinor > 0n ? Number((c.expenseMinor * 100n) / categoryMaxMinor) : 0;
              const monthlyAvg = c.expenseMinor / BigInt(activeMonthsCount);
              const segIdx = idx < 5 ? idx : 5;
              const itemColor = idx < 7 ? CATEGORY_PALETTE[idx]! : "rgba(255, 255, 255, 0.35)";
              return {
                key: c.name,
                segmentIndex: segIdx,
                rankLabel: `#${idx + 1}`,
                label: c.name,
                subLabel: c.parentName && c.parentName !== c.name ? `(${c.parentName})` : undefined,
                color: itemColor,
                colorShape: "circle",
                monthlyText: `月均約 ${fmt(monthlyAvg, base)}/月`,
                amountText: fmt(c.expenseMinor, base),
                amountColor: "var(--expense)",
                pct,
                barPct: maxPct,
              };
            })}
            chartFooter={
              breakdown && breakdown.loanTransfer > 0n ? (
                <div
                  style={{
                    marginTop: 24,
                    width: "100%",
                    padding: "12px 14px",
                    borderRadius: 8,
                    background: "rgba(56, 189, 248, 0.08)",
                    border: "1px solid rgba(56, 189, 248, 0.22)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: "#38bdf8" }}>
                      <span style={{ color: "#f59e0b" }}>○</span> 全年度房貸/個人貸款還款本息：{fmt(breakdown.loanTransfer, base)}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                      此項目為資產負債平衡轉帳（還本金與繳息），獨立呈現於現金流，不重複計入日常生活純消費。
                    </div>
                  </div>
                  <Link
                    href="/budgets"
                    style={{
                      fontSize: 11,
                      padding: "4px 8px",
                      borderRadius: 4,
                      background: "rgba(56, 189, 248, 0.15)",
                      color: "#38bdf8",
                      textDecoration: "none",
                      whiteSpace: "nowrap",
                    }}
                  >
                    查看房貸預算 ↗
                  </Link>
                </div>
              ) : undefined
            }
          />
        )}
      </div>

      {/* Section 3.5: Annual Major Category Breakdown with Expandable Sub-Items */}
      {majorCategoryGroups.length > 0 && (
        <div
          className="ff3-card"
          style={{
            marginBottom: 24,
            padding: "22px 24px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 20,
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ color: "#10b981", fontSize: 12 }}>●</span>
                <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
                  {targetYear} 全年度各大類佔比與細項明細
                </h2>
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                依主大類（食、衣、住、行、育、樂、家庭扶養、醫療保險等）彙總佔比，點擊任一大類可展開查看所屬子分類細項
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span
                style={{
                  fontSize: 11,
                  padding: "3px 8px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  color: "var(--muted)",
                }}
              >
                共 {majorCategoryGroups.length} 個大類 · {categoryList.length} 項細項
              </span>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 11.5, padding: "4px 10px" }}
                onClick={() => {
                  const allExpanded = majorCategoryGroups.every((g) => expandedMajorGroups[g.name]);
                  if (allExpanded) {
                    setExpandedMajorGroups({});
                  } else {
                    const next: Record<string, boolean> = {};
                    for (const g of majorCategoryGroups) next[g.name] = true;
                    setExpandedMajorGroups(next);
                  }
                }}
              >
                {majorCategoryGroups.every((g) => expandedMajorGroups[g.name]) ? "全部收合 ▴" : "全部展開 ▾"}
              </button>
            </div>
          </div>

          <DonutBreakdownPanel
            donutSize={260}
            chartTitle="各大類總佔比分佈"
            centerLabel="各大類總計"
            centerValue={fmt(categoryTotalMinor, base)}
            segments={majorCategoryDonutSegments}
            listTitle="大類排行與細項展開"
            listSubtitle="點擊列展開／收合細項"
            maxListHeight={420}
            hoveredIdx={hoveredMajorIdx}
            onHoverChange={setHoveredMajorIdx}
            expandedKeys={expandedMajorGroups}
            onToggleExpand={(key) =>
              setExpandedMajorGroups((prev) => ({ ...prev, [key]: !prev[key] }))
            }
            rows={majorCategoryGroups.map((g, idx): DonutBreakdownRow => {
              const pct =
                categoryTotalMinor > 0n ? Number((g.totalMinor * 1000n) / categoryTotalMinor) / 10 : 0;
              const maxPct =
                majorCategoryMaxMinor > 0n ? Number((g.totalMinor * 100n) / majorCategoryMaxMinor) : 0;
              const monthlyAvg = g.totalMinor / BigInt(activeMonthsCount);
              const segIdx = idx < 7 ? idx : 7;
              const groupColor = CATEGORY_PALETTE[segIdx % CATEGORY_PALETTE.length]!;
              return {
                key: g.name,
                segmentIndex: segIdx,
                rankLabel: `#${idx + 1}`,
                label: g.name,
                color: groupColor,
                colorShape: "circle",
                monthlyText: `月均 ${fmt(monthlyAvg, base)}/月`,
                amountText: fmt(g.totalMinor, base),
                amountColor: "var(--expense)",
                pct,
                barPct: maxPct,
                subItems: g.items.map((sub) => {
                  const subPctOfGroup =
                    g.totalMinor > 0n ? Number((sub.expenseMinor * 1000n) / g.totalMinor) / 10 : 0;
                  const subPctOfTotal =
                    categoryTotalMinor > 0n
                      ? Number((sub.expenseMinor * 1000n) / categoryTotalMinor) / 10
                      : 0;
                  const subMonthly = sub.expenseMinor / BigInt(activeMonthsCount);
                  return {
                    key: `${g.name}-${sub.name}`,
                    label: sub.name,
                    monthlyText: `${fmt(subMonthly, base)}/月`,
                    amountText: fmt(sub.expenseMinor, base),
                    pctText: `大類 ${subPctOfGroup.toFixed(0)}% · 總 ${subPctOfTotal.toFixed(1)}%`,
                    pctTitle: `占「${g.name}」大類 ${subPctOfGroup.toFixed(1)}%，占全年度 ${subPctOfTotal.toFixed(1)}%`,
                    barPct: subPctOfGroup,
                  };
                }),
              };
            })}
          />
        </div>
      )}

      {/* Section 4: 12-Month Annual Financial Ledger */}
      <AnnualReportLedger
        targetYear={targetYear}
        base={base}
        isLoading={historyQuery.isLoading}
        monthsData={monthsData}
        totalIncome={totalIncome}
        totalExpense={totalExpense}
        netSavings={netSavings}
        annualSavingsRate={annualSavingsRate}
        onSelectMonthForReconciliation={onSwitchToMonthlyMonth}
      />

      <div style={{ marginTop: 20 }}>
        <AllowanceBreakdownCard selectedMonth={`${targetYear}-12`} defaultRange="year" />
      </div>
    </>
  );
}
