"use client";

import React, { useState } from "react";
import dynamic from "next/dynamic";
import { Amount } from "@/components/Amount";
import type { StatModalType } from "./DashboardStatDetailModal";

const DashboardStatDetailModal = dynamic(
  () => import("./DashboardStatDetailModal").then((m) => m.DashboardStatDetailModal),
  { ssr: false },
);

export type DashboardStatsProps = {
  // Expenses
  actualExpenseMinor: bigint; // 已經發生的開銷 (實付)
  expectedExpenseMinor: bigint; // 預期發生的開銷 (待付/待扣)
  totalProjectedExpenseMinor: bigint; // 總預計支出 (已發生 + 預期)
  unscheduledExpenseMinor?: bigint; // 本月非預定開銷 (排除固定排程、房貸與所得稅)

  // Incomes
  actualIncomeMinor: bigint; // 已經入帳的收入 (實收)
  expectedIncomeMinor: bigint; // 預期發生的收入 (待入帳)
  totalProjectedIncomeMinor: bigint; // 總預計收入 (已入帳 + 預期)

  // Net Cashflow & Net Worth
  actualNetChange: bigint; // 目前已實現淨額 (實收 - 實付)
  projectedNetChange: bigint; // 全月預計結餘 (預估總收 - 預估總支)
  netWorthTotal: bigint; // 總淨資產

  // Credit Card Total
  creditExpenseTotal?: bigint;

  baseCurrency?: string;
  selectedMonth?: string;
  layout?: "horizontal" | "vertical";
};

export function DashboardStats({
  actualExpenseMinor,
  expectedExpenseMinor,
  totalProjectedExpenseMinor,
  unscheduledExpenseMinor,
  actualIncomeMinor,
  expectedIncomeMinor,
  totalProjectedIncomeMinor,
  actualNetChange,
  projectedNetChange,
  netWorthTotal,
  creditExpenseTotal,
  baseCurrency = "TWD",
  selectedMonth,
  layout = "horizontal",
}: DashboardStatsProps) {
  const [activeModal, setActiveModal] = useState<StatModalType | null>(null);
  const [hoveredCard, setHoveredCard] = useState<"expense" | "income" | "balance" | null>(null);

  const expenseProgressPct =
    totalProjectedExpenseMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(actualExpenseMinor) / Number(totalProjectedExpenseMinor)) * 100)))
      : actualExpenseMinor > 0n
      ? 100
      : 0;

  const incomeProgressPct =
    totalProjectedIncomeMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(actualIncomeMinor) / Number(totalProjectedIncomeMinor)) * 100)))
      : actualIncomeMinor > 0n
      ? 100
      : 0;

  const expenseRatio =
    totalProjectedIncomeMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(totalProjectedExpenseMinor) / Number(totalProjectedIncomeMinor)) * 100)))
      : 0;

  const savingsRatio = 100 - expenseRatio;
  const isVertical = layout === "vertical";

  const popoverWrapperStyle: React.CSSProperties = {
    position: "absolute",
    top: "100%",
    left: 0,
    right: 0,
    paddingTop: 6,
    zIndex: 60,
  };

  const popoverInnerStyle = (borderColor: string): React.CSSProperties => ({
    background: "rgba(15, 23, 42, 0.98)",
    border: `1px solid ${borderColor}`,
    borderRadius: 10,
    padding: "10px 12px",
    boxShadow: "0 14px 32px rgba(0, 0, 0, 0.55)",
    backdropFilter: "blur(8px)",
  });

  return (
    <div style={{ marginBottom: isVertical ? 0 : 12 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isVertical ? "1fr" : "repeat(auto-fit, minmax(min(100%, 240px), 1fr))",
          gap: 10,
        }}
      >
        {/* CARD 1: 本月總支出預估 (Title row only, hover for details) */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            position: "relative",
            padding: "10px 14px",
            margin: 0,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.65) 0%, rgba(15, 23, 42, 0.85) 100%)",
            border: hoveredCard === "expense" ? "1px solid rgba(239, 68, 68, 0.6)" : "1px solid rgba(239, 68, 68, 0.25)",
            cursor: "pointer",
            transition: "border-color 0.15s ease",
          }}
          onMouseEnter={() => setHoveredCard("expense")}
          onMouseLeave={() => setHoveredCard((prev) => (prev === "expense" ? null : prev))}
          onClick={() => setActiveModal("actual_expense")}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 700, color: "#f87171", whiteSpace: "nowrap" }}>
                <span style={{ color: "#ef4444" }}>●</span> 本月總支出預估
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "rgba(239, 68, 68, 0.15)",
                  color: "#fca5a5",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                }}
              >
                已支出 {expenseProgressPct}%
              </span>
            </div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 800,
                color: "#ef4444",
                fontFamily: "var(--font-mono, monospace)",
                letterSpacing: "-0.4px",
                lineHeight: 1.1,
                whiteSpace: "nowrap",
              }}
            >
              <Amount value={totalProjectedExpenseMinor} currency={baseCurrency} />
            </div>
          </div>

          {hoveredCard === "expense" && (
            <div style={popoverWrapperStyle}>
              <div style={popoverInnerStyle("rgba(239, 68, 68, 0.45)")}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("actual_expense"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(239, 68, 68, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--fg)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#ef4444" }}>●</span> 已經發生的開銷
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                      <Amount value={actualExpenseMinor} currency={baseCurrency} />
                    </span>
                  </div>

                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("expected_expense"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(245, 158, 11, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#f59e0b" }}>○</span> 預期發生的開銷
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: "#fbbf24" }}>
                      <Amount value={expectedExpenseMinor} currency={baseCurrency} />
                    </span>
                  </div>

                  {unscheduledExpenseMinor !== undefined && (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "4px 6px 3px",
                        borderRadius: 5,
                        marginTop: 2,
                        borderTop: "1px dashed rgba(255, 255, 255, 0.1)",
                      }}
                      onClick={(e) => { e.stopPropagation(); setActiveModal("unscheduled_expense"); }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(168, 85, 247, 0.18)")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                    >
                      <span style={{ color: "#d8b4fe", display: "flex", alignItems: "center", gap: 5 }}>
                        <span style={{ color: "#c084fc" }}>○</span> 非預定開銷
                      </span>
                      <span style={{ fontWeight: 700, fontFamily: "monospace", color: "#e9d5ff" }}>
                        <Amount value={unscheduledExpenseMinor} currency={baseCurrency} />
                      </span>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ height: 4, flex: 1, background: "rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden", display: "flex" }}>
                    <div style={{ height: "100%", width: `${expenseProgressPct}%`, background: "#ef4444" }} />
                    <div style={{ height: "100%", width: `${100 - expenseProgressPct}%`, background: "rgba(245, 158, 11, 0.5)" }} />
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap" }}>
                    實付 {expenseProgressPct}% · 待付 {100 - expenseProgressPct}%
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* CARD 2: 本月總收入預估 (Title row only, hover for details) */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            position: "relative",
            padding: "10px 14px",
            margin: 0,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.65) 0%, rgba(15, 23, 42, 0.85) 100%)",
            border: hoveredCard === "income" ? "1px solid rgba(16, 185, 129, 0.6)" : "1px solid rgba(16, 185, 129, 0.25)",
            cursor: "pointer",
            transition: "border-color 0.15s ease",
          }}
          onMouseEnter={() => setHoveredCard("income")}
          onMouseLeave={() => setHoveredCard((prev) => (prev === "income" ? null : prev))}
          onClick={() => setActiveModal("income")}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 700, color: "#34d399", whiteSpace: "nowrap" }}>
                <span style={{ color: "#10b981" }}>●</span> 本月總收入預估
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: incomeProgressPct === 100 ? "rgba(16, 185, 129, 0.2)" : "rgba(245, 158, 11, 0.15)",
                  color: incomeProgressPct === 100 ? "#6ee7b7" : "#fbbf24",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                }}
              >
                {incomeProgressPct === 100 ? "全數到帳" : `到帳 ${incomeProgressPct}%`}
              </span>
            </div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 800,
                color: "#10b981",
                fontFamily: "var(--font-mono, monospace)",
                letterSpacing: "-0.4px",
                lineHeight: 1.1,
                whiteSpace: "nowrap",
              }}
            >
              <Amount value={totalProjectedIncomeMinor} currency={baseCurrency} />
            </div>
          </div>

          {hoveredCard === "income" && (
            <div style={popoverWrapperStyle}>
              <div style={popoverInnerStyle("rgba(16, 185, 129, 0.45)")}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("income"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(16, 185, 129, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--fg)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#10b981" }}>●</span> 已經入帳的收入
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: "#10b981" }}>
                      <Amount value={actualIncomeMinor} currency={baseCurrency} />
                    </span>
                  </div>

                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("income"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(96, 165, 250, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#60a5fa" }}>○</span> 預期發生的收入
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: expectedIncomeMinor > 0n ? "#60a5fa" : "var(--muted)" }}>
                      <Amount value={expectedIncomeMinor} currency={baseCurrency} />
                    </span>
                  </div>
                </div>

                <div style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ height: 4, flex: 1, background: "rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden", display: "flex" }}>
                    <div style={{ height: "100%", width: `${incomeProgressPct}%`, background: "#10b981" }} />
                    <div style={{ height: "100%", width: `${100 - incomeProgressPct}%`, background: "rgba(96, 165, 250, 0.5)" }} />
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap" }}>
                    已入帳 {incomeProgressPct}%{expectedIncomeMinor > 0n ? ` · 待入帳 ${100 - incomeProgressPct}%` : ""}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* CARD 3: 本月預估結餘 (Title row only, hover for details) */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            position: "relative",
            padding: "10px 14px",
            margin: 0,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.65) 0%, rgba(15, 23, 42, 0.85) 100%)",
            border: hoveredCard === "balance" ? "1px solid rgba(59, 130, 246, 0.6)" : "1px solid rgba(59, 130, 246, 0.25)",
            cursor: "pointer",
            transition: "border-color 0.15s ease",
          }}
          onMouseEnter={() => setHoveredCard("balance")}
          onMouseLeave={() => setHoveredCard((prev) => (prev === "balance" ? null : prev))}
          onClick={() => setActiveModal("projected_balance")}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13, fontWeight: 700, color: "#60a5fa", whiteSpace: "nowrap" }}>
                <span style={{ color: "#60a5fa" }}>●</span> 本月預估結餘
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: projectedNetChange >= 0n ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                  color: projectedNetChange >= 0n ? "#34d399" : "#f87171",
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                }}
              >
                {projectedNetChange >= 0n ? "預期盈餘" : "預期赤字"}
              </span>
            </div>
            <div
              style={{
                fontSize: 18,
                fontWeight: 800,
                color: projectedNetChange >= 0n ? "#10b981" : "#ef4444",
                fontFamily: "var(--font-mono, monospace)",
                letterSpacing: "-0.4px",
                lineHeight: 1.1,
                whiteSpace: "nowrap",
              }}
            >
              <Amount value={projectedNetChange} currency={baseCurrency} signed={true} />
            </div>
          </div>

          {hoveredCard === "balance" && (
            <div style={popoverWrapperStyle}>
              <div style={popoverInnerStyle("rgba(59, 130, 246, 0.45)")}>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("projected_balance"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(59, 130, 246, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#60a5fa" }}>●</span> 目前實現淨額 (收 - 支)
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: actualNetChange >= 0n ? "#34d399" : "#f87171" }}>
                      <Amount value={actualNetChange} currency={baseCurrency} signed={true} />
                    </span>
                  </div>

                  <div
                    style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "3px 6px", borderRadius: 5 }}
                    onClick={(e) => { e.stopPropagation(); setActiveModal("net_worth"); }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(168, 85, 247, 0.16)")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  >
                    <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 5 }}>
                      <span style={{ color: "#c084fc" }}>○</span> 總淨資產 (Net Worth)
                    </span>
                    <span style={{ fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                      <Amount value={netWorthTotal} currency={baseCurrency} />
                    </span>
                  </div>
                </div>

                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, paddingTop: 6, borderTop: "1px dashed rgba(255,255,255,0.08)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span>全月預期儲蓄率</span>
                  <strong style={{ color: projectedNetChange >= 0n ? "var(--income)" : "var(--expense)" }}>
                    {savingsRatio}%
                  </strong>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Detail Modal for All 6 Stat Indicators (lazy-loaded on click) */}
      {activeModal !== null && (
        <DashboardStatDetailModal
          isOpen={true}
          onClose={() => setActiveModal(null)}
          initialType={activeModal}
          selectedMonth={selectedMonth}
          baseCurrency={baseCurrency}
          actualExpenseMinor={actualExpenseMinor}
          expectedExpenseMinor={expectedExpenseMinor}
          totalProjectedExpenseMinor={totalProjectedExpenseMinor}
          unscheduledExpenseMinor={unscheduledExpenseMinor}
          actualIncomeMinor={actualIncomeMinor}
          expectedIncomeMinor={expectedIncomeMinor}
          totalProjectedIncomeMinor={totalProjectedIncomeMinor}
          actualNetChange={actualNetChange}
          projectedNetChange={projectedNetChange}
          netWorthTotal={netWorthTotal}
          creditExpenseTotal={creditExpenseTotal}
        />
      )}
    </div>
  );
}
