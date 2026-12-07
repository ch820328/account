"use client";

import React, { useState } from "react";
import { Amount } from "@/components/Amount";
import { DashboardStatDetailModal, StatModalType } from "./DashboardStatDetailModal";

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
}: DashboardStatsProps) {
  const [activeModal, setActiveModal] = useState<StatModalType | null>(null);

  // Expense progress (已發生開銷佔預估總開銷比例)
  const expenseProgressPct =
    totalProjectedExpenseMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(actualExpenseMinor) / Number(totalProjectedExpenseMinor)) * 100)))
      : actualExpenseMinor > 0n
      ? 100
      : 0;

  // Income progress (已入帳收入佔預估總收入比例)
  const incomeProgressPct =
    totalProjectedIncomeMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(actualIncomeMinor) / Number(totalProjectedIncomeMinor)) * 100)))
      : actualIncomeMinor > 0n
      ? 100
      : 0;

  // Monthly defense ratio (總預期開銷佔總預期收入百分比)
  const expenseRatio =
    totalProjectedIncomeMinor > 0n
      ? Math.min(100, Math.max(0, Math.round((Number(totalProjectedExpenseMinor) / Number(totalProjectedIncomeMinor)) * 100)))
      : 0;

  const savingsRatio = 100 - expenseRatio;

  return (
    <div style={{ marginBottom: 16 }}>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: 12,
        }}
      >
        {/* CARD 1: 本月開銷 (已發生 vs 預期發生) */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            padding: "12px 14px",
            gap: 6,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.6) 0%, rgba(15, 23, 42, 0.8) 100%)",
            border: "1px solid rgba(239, 68, 68, 0.25)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            {/* Header + Main Amount inline */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                cursor: "pointer",
                gap: 8,
              }}
              onClick={() => setActiveModal("actual_expense")}
              title="點擊查看已發生開銷與明細"
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 700, color: "#f87171" }}>
                  <span>🔴</span> 本月總支出預估
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </div>
                <span
                  style={{
                    fontSize: 10.5,
                    padding: "1px 5px",
                    borderRadius: 4,
                    background: "rgba(239, 68, 68, 0.15)",
                    color: "#fca5a5",
                    fontWeight: 600,
                  }}
                >
                  已支出 {expenseProgressPct}%
                </span>
              </div>
              <div
                style={{
                  fontSize: 19,
                  fontWeight: 800,
                  color: "#ef4444",
                  fontFamily: "var(--font-mono, monospace)",
                  letterSpacing: "-0.5px",
                  lineHeight: 1.1,
                }}
              >
                <Amount value={totalProjectedExpenseMinor} currency={baseCurrency} />
              </div>
            </div>

            {/* Sub-breakdown: 已發生開銷 vs 預期發生開銷 */}
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                borderRadius: 6,
                padding: "5px 8px",
                display: "flex",
                flexDirection: "column",
                gap: 2,
                fontSize: 11.5,
                border: "1px solid rgba(255, 255, 255, 0.05)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("actual_expense");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(239, 68, 68, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看本月已發生開銷（含信用卡帳單與水電）"
              >
                <span style={{ color: "var(--fg)", display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "#ef4444" }}>●</span> 已經發生的開銷:
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </span>
                <span style={{ fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                  <Amount value={actualExpenseMinor} currency={baseCurrency} />
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("expected_expense");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(245, 158, 11, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看預期開銷與預算保留額度明細"
              >
                <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "#f59e0b" }}>○</span> 預期發生的開銷:
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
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
                    cursor: "pointer",
                    padding: "2px 4px",
                    borderRadius: 4,
                    marginTop: 2,
                    paddingTop: 3,
                    borderTop: "1px dashed rgba(255, 255, 255, 0.08)",
                    transition: "background 0.15s ease",
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveModal("unscheduled_expense");
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(168, 85, 247, 0.18)")}
                  onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                  title="點擊查看本月非預定開銷明細（已排除固定排程、房貸與所得稅）"
                >
                  <span style={{ color: "#d8b4fe", display: "flex", alignItems: "center", gap: 4 }}>
                    <span>✨</span> 非預定開銷:
                    <span style={{ fontSize: 10, opacity: 0.7 }}>🔍</span>
                  </span>
                  <span style={{ fontWeight: 700, fontFamily: "monospace", color: "#e9d5ff" }}>
                    <Amount value={unscheduledExpenseMinor} currency={baseCurrency} />
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Mini progress bar showing spent vs upcoming */}
          <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8 }}>
            <div
              style={{
                height: 4,
                flex: 1,
                background: "rgba(255, 255, 255, 0.08)",
                borderRadius: 2,
                overflow: "hidden",
                display: "flex",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${expenseProgressPct}%`,
                  background: "#ef4444",
                  transition: "width 0.3s ease",
                }}
              />
              <div
                style={{
                  height: "100%",
                  width: `${100 - expenseProgressPct}%`,
                  background: "rgba(245, 158, 11, 0.45)",
                  transition: "width 0.3s ease",
                }}
              />
            </div>
            <div style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap" }}>
              實付 {expenseProgressPct}% · 待付 {100 - expenseProgressPct}%
            </div>
          </div>
        </div>

        {/* CARD 2: 本月收入 (已入帳 vs 預期待入帳) */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            padding: "12px 14px",
            gap: 6,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.6) 0%, rgba(15, 23, 42, 0.8) 100%)",
            border: "1px solid rgba(16, 185, 129, 0.25)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            {/* Header + Main Income Total inline */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                cursor: "pointer",
                gap: 8,
              }}
              onClick={() => setActiveModal("income")}
              title="點擊查看薪資單結構與收入明細"
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 700, color: "#34d399" }}>
                  <span>🟢</span> 本月總收入預估
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </div>
                <span
                  style={{
                    fontSize: 10.5,
                    padding: "1px 5px",
                    borderRadius: 4,
                    background: incomeProgressPct === 100 ? "rgba(16, 185, 129, 0.2)" : "rgba(245, 158, 11, 0.15)",
                    color: incomeProgressPct === 100 ? "#6ee7b7" : "#fbbf24",
                    fontWeight: 600,
                  }}
                >
                  {incomeProgressPct === 100 ? "全數到帳" : `到帳 ${incomeProgressPct}%`}
                </span>
              </div>
              <div
                style={{
                  fontSize: 19,
                  fontWeight: 800,
                  color: "#10b981",
                  fontFamily: "var(--font-mono, monospace)",
                  letterSpacing: "-0.5px",
                  lineHeight: 1.1,
                }}
              >
                <Amount value={totalProjectedIncomeMinor} currency={baseCurrency} />
              </div>
            </div>

            {/* Sub-breakdown: 已入帳收入 vs 預期發生收入 */}
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                borderRadius: 6,
                padding: "5px 8px",
                display: "flex",
                flexDirection: "column",
                gap: 2,
                fontSize: 11.5,
                border: "1px solid rgba(255, 255, 255, 0.05)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("income");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(16, 185, 129, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看已入帳收入"
              >
                <span style={{ color: "var(--fg)", display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "#10b981" }}>●</span> 已經入帳的收入:
                </span>
                <span style={{ fontWeight: 700, fontFamily: "monospace", color: "#10b981" }}>
                  <Amount value={actualIncomeMinor} currency={baseCurrency} />
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("income");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(96, 165, 250, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看待入帳薪資單扣除明細"
              >
                <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "#60a5fa" }}>○</span> 預期發生的收入:
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </span>
                <span style={{ fontWeight: 700, fontFamily: "monospace", color: expectedIncomeMinor > 0n ? "#60a5fa" : "var(--muted)" }}>
                  <Amount value={expectedIncomeMinor} currency={baseCurrency} />
                </span>
              </div>
            </div>
          </div>

          {/* Mini progress bar showing received vs upcoming */}
          <div style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8 }}>
            <div
              style={{
                height: 4,
                flex: 1,
                background: "rgba(255, 255, 255, 0.08)",
                borderRadius: 2,
                overflow: "hidden",
                display: "flex",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${incomeProgressPct}%`,
                  background: "#10b981",
                  transition: "width 0.3s ease",
                }}
              />
              <div
                style={{
                  height: "100%",
                  width: `${100 - incomeProgressPct}%`,
                  background: "rgba(96, 165, 250, 0.45)",
                  transition: "width 0.3s ease",
                }}
              />
            </div>
            <div style={{ fontSize: 10, color: "var(--muted)", whiteSpace: "nowrap" }}>
              已入帳 {incomeProgressPct}%{expectedIncomeMinor > 0n ? ` · 待入帳 ${100 - incomeProgressPct}%` : ""}
            </div>
          </div>
        </div>

        {/* CARD 3: 本月預估結餘與淨資產 */}
        <div
          className="ff3-card ff3-stat-card"
          style={{
            padding: "12px 14px",
            gap: 6,
            background: "linear-gradient(180deg, rgba(30, 41, 59, 0.6) 0%, rgba(15, 23, 42, 0.8) 100%)",
            border: "1px solid rgba(59, 130, 246, 0.25)",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
          }}
        >
          <div>
            {/* Header + Projected Balance inline */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                cursor: "pointer",
                gap: 8,
              }}
              onClick={() => setActiveModal("projected_balance")}
              title="點擊查看收支結餘試算方程式"
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12.5, fontWeight: 700, color: "#60a5fa" }}>
                  <span>🔵</span> 本月預估結餘
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </div>
                <span
                  style={{
                    fontSize: 10.5,
                    padding: "1px 5px",
                    borderRadius: 4,
                    background: projectedNetChange >= 0n ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                    color: projectedNetChange >= 0n ? "#34d399" : "#f87171",
                    fontWeight: 600,
                  }}
                >
                  {projectedNetChange >= 0n ? "預期盈餘" : "預期赤字"}
                </span>
              </div>
              <div
                style={{
                  fontSize: 19,
                  fontWeight: 800,
                  color: projectedNetChange >= 0n ? "#10b981" : "#ef4444",
                  fontFamily: "var(--font-mono, monospace)",
                  letterSpacing: "-0.5px",
                  lineHeight: 1.1,
                }}
              >
                <Amount value={projectedNetChange} currency={baseCurrency} signed={true} />
              </div>
            </div>

            {/* Sub-breakdown: 目前實質淨額 vs 總淨資產 */}
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                borderRadius: 6,
                padding: "5px 8px",
                display: "flex",
                flexDirection: "column",
                gap: 2,
                fontSize: 11.5,
                border: "1px solid rgba(255, 255, 255, 0.05)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("projected_balance");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(59, 130, 246, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看收支現金流結餘"
              >
                <span style={{ color: "var(--muted)" }}>目前實現淨額 (收 - 支):</span>
                <span style={{ fontWeight: 700, fontFamily: "monospace", color: actualNetChange >= 0n ? "#34d399" : "#f87171" }}>
                  <Amount value={actualNetChange} currency={baseCurrency} signed={true} />
                </span>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  cursor: "pointer",
                  padding: "2px 4px",
                  borderRadius: 4,
                  transition: "background 0.15s ease",
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModal("net_worth");
                }}
                onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(168, 85, 247, 0.15)")}
                onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
                title="點擊查看個人總淨資產結構明細"
              >
                <span style={{ color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
                  <span>💎 總淨資產 (Net Worth):</span>
                  <span style={{ fontSize: 10, opacity: 0.6 }}>🔍</span>
                </span>
                <span style={{ fontWeight: 700, fontFamily: "monospace", color: "var(--fg)" }}>
                  <Amount value={netWorthTotal} currency={baseCurrency} />
                </span>
              </div>
            </div>
          </div>

          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 6, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span>全月預期儲蓄率</span>
            <strong style={{ color: projectedNetChange >= 0n ? "var(--income)" : "var(--expense)" }}>
              {savingsRatio}%
            </strong>
          </div>
        </div>
      </div>

      {/* Interactive Detail Modal for All 6 Stat Indicators */}
      <DashboardStatDetailModal
        isOpen={activeModal !== null}
        onClose={() => setActiveModal(null)}
        initialType={activeModal ?? "actual_expense"}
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
    </div>
  );
}
