"use client";

import { useState } from "react";
import { SkeletonList } from "@/components/Skeleton";
import { fmt } from "@/lib/format";
import { MonthDetail } from "./AnnualMonthDetailGrid";

export interface AnnualMonthRow {
  month: string;
  monthLabel: string;
  incomeMinor: bigint;
  expenseMinor: bigint;
  netMinor: bigint;
  cumulativeNetMinor: bigint;
  hasData: boolean;
  showCumulative: boolean;
}

interface AnnualReportLedgerProps {
  targetYear: number;
  base: string;
  isLoading: boolean;
  monthsData: AnnualMonthRow[];
  totalIncome: bigint;
  totalExpense: bigint;
  netSavings: bigint;
  annualSavingsRate: number;
  onSelectMonthForReconciliation: (month: string) => void;
}

export function AnnualReportLedger({
  targetYear,
  base,
  isLoading,
  monthsData,
  totalIncome,
  totalExpense,
  netSavings,
  annualSavingsRate,
  onSelectMonthForReconciliation,
}: AnnualReportLedgerProps) {
  const [openMonth, setOpenMonth] = useState<string | null>(null);

  return (
    <div
      className="ff3-card"
      style={{
        padding: "22px 24px",
        border: "1px solid rgba(255, 255, 255, 0.08)",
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
            <span style={{ color: "#38bdf8", fontSize: 12 }}>●</span>
            <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>
              {targetYear} 年度 12 個月月度收支決算表
            </h2>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
            逐月核對收支、單月結餘、年初至今累計結餘與當月重點消費細項
          </div>
        </div>

        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          點選展開任一月份可檢視該月分類明細
        </div>
      </div>

      {isLoading ? (
        <SkeletonList rows={6} />
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {monthsData.map((mo) => {
            const net = mo.incomeMinor - mo.expenseMinor;
            const isOpen = openMonth === mo.month;
            const savingsRate =
              mo.incomeMinor > 0n
                ? Number(((mo.incomeMinor - mo.expenseMinor) * 10000n) / mo.incomeMinor) / 100
                : 0;

            return (
              <div
                key={mo.month}
                style={{
                  borderRadius: 8,
                  border: "1px solid rgba(255, 255, 255, 0.06)",
                  background: "rgba(255, 255, 255, 0.02)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    padding: "12px 16px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    cursor: "pointer",
                    gap: 12,
                    flexWrap: "wrap",
                  }}
                  onClick={() => setOpenMonth(isOpen ? null : mo.month)}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span
                      style={{
                        fontSize: 14,
                        fontWeight: 700,
                        fontFamily: "monospace",
                        background: "rgba(255, 255, 255, 0.08)",
                        color: "var(--fg)",
                        borderRadius: 6,
                        padding: "3px 8px",
                      }}
                    >
                      {mo.month}
                    </span>
                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      ({mo.monthLabel})
                    </span>
                  </div>

                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 16,
                      flexWrap: "wrap",
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>收</span>
                      <span style={{ color: "var(--income)", fontWeight: 600, fontFamily: "monospace" }}>
                        {fmt(mo.incomeMinor, base)}
                      </span>
                    </div>

                    <div>
                      <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>支</span>
                      <span style={{ color: "var(--expense)", fontWeight: 600, fontFamily: "monospace" }}>
                        {fmt(mo.expenseMinor, base)}
                      </span>
                    </div>

                    <div style={{ minWidth: 90, textAlign: "right" }}>
                      <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>結餘</span>
                      <span
                        style={{
                          color: net >= 0n ? "var(--income)" : "var(--expense)",
                          fontWeight: 700,
                          fontFamily: "monospace",
                        }}
                      >
                        {net > 0n ? "+" : ""}
                        {fmt(net, base)}
                      </span>
                    </div>

                    <div
                      style={{
                        fontSize: 11,
                        padding: "2px 6px",
                        borderRadius: 4,
                        background: net >= 0n ? "rgba(16, 185, 129, 0.15)" : "rgba(239, 68, 68, 0.15)",
                        color: net >= 0n ? "#10b981" : "#ef4444",
                        fontWeight: 600,
                        minWidth: 54,
                        textAlign: "center",
                      }}
                    >
                      {savingsRate >= 0 ? `+${savingsRate.toFixed(0)}%` : `${savingsRate.toFixed(0)}%`}
                    </div>

                    <div style={{ minWidth: 140, textAlign: "right" }}>
                      <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>累計結餘</span>
                      <span
                        style={{
                          fontWeight: 700,
                          fontFamily: "monospace",
                          color: !mo.showCumulative
                            ? "var(--muted)"
                            : mo.cumulativeNetMinor >= 0n
                              ? "#60a5fa"
                              : "var(--expense)",
                        }}
                      >
                        {mo.showCumulative
                          ? `${mo.cumulativeNetMinor > 0n ? "+" : ""}${fmt(mo.cumulativeNetMinor, base)}`
                          : "—"}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectMonthForReconciliation(mo.month);
                      }}
                      style={{
                        padding: "3px 8px",
                        borderRadius: 5,
                        background: "rgba(56, 189, 248, 0.14)",
                        border: "1px solid rgba(56, 189, 248, 0.3)",
                        color: "#7dd3fc",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                      title={`切換到 ${mo.month} 月度對帳報表`}
                    >
                      對帳
                    </button>

                    <span style={{ fontSize: 12, color: "var(--muted)" }}>
                      {isOpen ? "▲" : "▼"}
                    </span>
                  </div>
                </div>

                {isOpen && (
                  <div
                    style={{
                      padding: "14px 16px",
                      borderTop: "1px solid rgba(255, 255, 255, 0.06)",
                      background: "rgba(0, 0, 0, 0.2)",
                    }}
                  >
                    <MonthDetail month={mo.month} base={base} />
                  </div>
                )}
              </div>
            );
          })}

          {/* Annual Summary Footer Row */}
          <div
            style={{
              marginTop: 8,
              padding: "14px 16px",
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.05)",
              border: "1px solid rgba(255, 255, 255, 0.1)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 14, color: "#38bdf8" }}>
              {targetYear} 年度總計決算
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap", fontSize: 13 }}>
              <div>
                <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>總收入</span>
                <strong style={{ color: "var(--income)", fontFamily: "monospace" }}>{fmt(totalIncome, base)}</strong>
              </div>
              <div>
                <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>總支出</span>
                <strong style={{ color: "var(--expense)", fontFamily: "monospace" }}>{fmt(totalExpense, base)}</strong>
              </div>
              <div>
                <span style={{ color: "var(--muted)", fontSize: 11, marginRight: 4 }}>總淨結餘</span>
                <strong style={{ color: netSavings >= 0n ? "var(--income)" : "var(--expense)", fontFamily: "monospace" }}>
                  {netSavings > 0n ? "+" : ""}{fmt(netSavings, base)}
                </strong>
              </div>
              <div
                style={{
                  fontSize: 11.5,
                  padding: "2px 8px",
                  borderRadius: 4,
                  background: netSavings >= 0n ? "rgba(16, 185, 129, 0.2)" : "rgba(239, 68, 68, 0.2)",
                  color: netSavings >= 0n ? "#10b981" : "#ef4444",
                  fontWeight: 700,
                }}
              >
                年度儲蓄率 {annualSavingsRate.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
