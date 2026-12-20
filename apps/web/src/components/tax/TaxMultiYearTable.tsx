"use client";

import React, { useState } from "react";
import type { calculateTaiwanTax } from "@acc/core/tax";
import { fmt } from "@/lib/format";

export interface MultiYearTaxRowEntry {
  row: { year: number; annualBonusMinor: bigint };
  calc: ReturnType<typeof calculateTaiwanTax>;
  rowGross: bigint;
  rowRsuMinor: bigint;
}

interface TaxMultiYearTableProps {
  rows: MultiYearTaxRowEntry[];
  targetYear: number;
  hasBirthYears: boolean;
  priorEmployerYear?: number | null;
  effectiveSpouseSalaryMinor: bigint;
  effectiveOtherMinor: bigint;
  currency: string;
  onSelectYear: (year: number) => void;
}

export function TaxMultiYearTable({
  rows,
  targetYear,
  hasBirthYears,
  priorEmployerYear,
  effectiveSpouseSalaryMinor,
  effectiveOtherMinor,
  currency,
  onSelectYear,
}: TaxMultiYearTableProps) {
  const [hoveredForecastIncomeYear, setHoveredForecastIncomeYear] = useState<number | null>(null);

  if (rows.length <= 1) return null;

  return (
    <section className="ff3-card" style={{ padding: "16px 18px", margin: 0, overflow: "visible" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
          ④ 多年度所得稅預估（點列可切換試算年度）
        </h2>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>
          套用目前家庭與列舉扣除設定
        </span>
      </div>
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: 12,
          fontFamily: "monospace",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <thead>
          <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
            <th style={{ textAlign: "left", padding: "6px 6px" }}>所得年</th>
            <th style={{ textAlign: "left", padding: "6px 6px" }}>繳稅年</th>
            {hasBirthYears && (
              <th style={{ textAlign: "center", padding: "6px 6px" }}>家庭條件</th>
            )}
            <th style={{ textAlign: "center", padding: "6px 6px" }}>扣除方式</th>
            <th style={{ textAlign: "right", padding: "6px 6px" }}>所得總額</th>
            <th style={{ textAlign: "right", padding: "6px 6px" }}>所得淨額</th>
            <th style={{ textAlign: "center", padding: "6px 6px" }}>級距</th>
            <th style={{ textAlign: "right", padding: "6px 6px" }}>全年應納</th>
            <th style={{ textAlign: "right", padding: "6px 6px" }}>補繳／退稅</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, calc, rowGross, rowRsuMinor }) => {
            const isCur = row.year === targetYear;
            const hh = calc.resolvedHousehold;
            const isPriorYear = priorEmployerYear === row.year;
            const isHoverIncome = hoveredForecastIncomeYear === row.year;
            return (
              <tr
                key={row.year}
                onClick={() => onSelectYear(row.year)}
                className="hover-row"
                style={{
                  cursor: "pointer",
                  background: isCur ? "rgba(56, 189, 248, 0.12)" : "transparent",
                  borderBottom: "1px solid rgba(255,255,255,0.05)",
                }}
              >
                <td style={{ padding: "7px 6px", fontWeight: 700, color: isCur ? "#7dd3fc" : "var(--fg)" }}>
                  {row.year}
                </td>
                <td style={{ padding: "7px 6px", color: "#93c5fd" }}>{row.year + 1}/05</td>
                {hasBirthYears && (
                  <td style={{ textAlign: "center", padding: "7px 6px", fontSize: 10.5, whiteSpace: "nowrap" }}>
                    <span style={{ color: "#cbd5e1" }}>{hh.totalMembers}人</span>
                    <span style={{ marginLeft: 4, color: hh.youngChildrenCount > 0 ? "#7dd3fc" : "var(--muted)" }}>
                      幼{hh.youngChildrenCount}
                    </span>
                    {hh.elderlyCount > 0 && (
                      <span style={{ marginLeft: 4, color: "#fcd34d", fontWeight: 700 }}>
                        長{hh.elderlyCount}
                      </span>
                    )}
                  </td>
                )}
                <td style={{ textAlign: "center", padding: "7px 6px" }}>
                  <span
                    style={{
                      fontSize: 10.5,
                      padding: "1px 6px",
                      borderRadius: 4,
                      background:
                        calc.appliedDeductionMethod === "itemized"
                          ? "rgba(16, 185, 129, 0.18)"
                          : "rgba(148, 163, 184, 0.16)",
                      color:
                        calc.appliedDeductionMethod === "itemized" ? "#6ee7b7" : "#cbd5e1",
                    }}
                  >
                    {calc.appliedDeductionMethod === "itemized" ? "列舉" : "標準"}
                  </span>
                </td>
                <td
                  style={{ textAlign: "right", padding: "7px 6px", position: "relative" }}
                  onMouseEnter={() => setHoveredForecastIncomeYear(row.year)}
                  onMouseLeave={() => setHoveredForecastIncomeYear(null)}
                >
                  <span
                    style={{
                      borderBottom: "1px dashed rgba(148, 163, 184, 0.45)",
                      cursor: "help",
                    }}
                  >
                    {fmt(calc.totalIncomeMinor, currency)}
                  </span>
                  {isHoverIncome && (
                    <div
                      style={{
                        position: "absolute",
                        bottom: "calc(100% + 6px)",
                        right: 0,
                        zIndex: 90,
                        width: 270,
                        padding: "10px 12px",
                        borderRadius: 9,
                        background: "rgba(15, 23, 42, 0.98)",
                        border: "1px solid rgba(56, 189, 248, 0.45)",
                        boxShadow: "0 12px 28px rgba(0, 0, 0, 0.58)",
                        color: "#e2e8f0",
                        fontSize: 11.5,
                        textAlign: "left",
                        lineHeight: 1.45,
                        pointerEvents: "none",
                      }}
                    >
                      <div
                        style={{
                          paddingBottom: 5,
                          marginBottom: 6,
                          borderBottom: "1px solid rgba(255,255,255,0.1)",
                          fontWeight: 700,
                          color: "#7dd3fc",
                        }}
                      >
                        {row.year} 年度所得總額來源明細
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <span style={{ color: "#cbd5e1" }}>
                            應稅薪資{isPriorYear ? "（SMCI＋現職）" : ""}
                          </span>
                          <span style={{ fontWeight: 700 }}>{fmt(rowGross, currency)}</span>
                        </div>
                        {row.annualBonusMinor > 0n && (
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span style={{ color: "#cbd5e1" }}>
                              {isPriorYear ? "獎金＋前公司股票" : "年度獎金"}
                            </span>
                            <span style={{ fontWeight: 700, color: "#fde68a" }}>
                              {fmt(row.annualBonusMinor, currency)}
                            </span>
                          </div>
                        )}
                        {rowRsuMinor > 0n && (
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span style={{ color: "#cbd5e1" }}>GSU 股票所得</span>
                            <span style={{ fontWeight: 700, color: "#c4b5fd" }}>
                              {fmt(rowRsuMinor, currency)}
                            </span>
                          </div>
                        )}
                        {effectiveSpouseSalaryMinor > 0n && (
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span style={{ color: "#cbd5e1" }}>配偶年薪資</span>
                            <span style={{ fontWeight: 700 }}>
                              {fmt(effectiveSpouseSalaryMinor, currency)}
                            </span>
                          </div>
                        )}
                        {effectiveOtherMinor > 0n && (
                          <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                            <span style={{ color: "#cbd5e1" }}>其他應稅所得</span>
                            <span style={{ fontWeight: 700 }}>
                              {fmt(effectiveOtherMinor, currency)}
                            </span>
                          </div>
                        )}
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 8,
                            marginTop: 4,
                            paddingTop: 5,
                            borderTop: "1px dashed rgba(255,255,255,0.12)",
                            fontWeight: 800,
                            color: "#f8fafc",
                          }}
                        >
                          <span>申報所得總額</span>
                          <span>{fmt(calc.totalIncomeMinor, currency)}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </td>
                <td style={{ textAlign: "right", padding: "7px 6px", color: "#93c5fd" }}>
                  {fmt(calc.netTaxableIncomeMinor, currency)}
                </td>
                <td style={{ textAlign: "center", padding: "7px 6px", fontWeight: 700, color: calc.bracketRatePercent >= 30 ? "#f87171" : "#fbbf24" }}>
                  {calc.bracketRatePercent}%
                </td>
                <td style={{ textAlign: "right", padding: "7px 6px" }}>
                  {fmt(calc.calculatedTaxMinor, currency)}
                </td>
                <td style={{ textAlign: "right", padding: "7px 6px", fontWeight: 800, color: calc.refundMinor > 0n ? "#34d399" : "#fbbf24" }}>
                  {calc.refundMinor > 0n
                    ? `退 +${fmt(calc.refundMinor, currency)}`
                    : fmt(calc.taxDueMinor, currency)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
