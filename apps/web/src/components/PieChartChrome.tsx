"use client";

import React from "react";
import { fmt } from "@/lib/format";
import { toMinor } from "./pie-chart-model";

export interface HoveredFlowTooltip {
  title: string;
  amountMajor: number;
  budgetMajor?: number;
  pct?: number;
  salaryPct?: number;
  subtitle?: string;
  x: number;
  y: number;
}

interface PieChartMetricsHeaderProps {
  currency: string;
  grandTotal: number;
  totalBudgetMajor: number;
  budgetUsagePct: number;
  surplusMajor: number;
  hasSurplus: boolean;
  hasRecordedIncome: boolean;
  savingsRate: number | null;
  centerTitle?: string;
  subtitle?: string;
}

export function PieChartMetricsHeader({
  currency,
  grandTotal,
  totalBudgetMajor,
  budgetUsagePct,
  surplusMajor,
  hasSurplus,
  hasRecordedIncome,
  savingsRate,
  centerTitle,
  subtitle,
}: PieChartMetricsHeaderProps) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: totalBudgetMajor > 0 ? "repeat(4, 1fr)" : "repeat(3, 1fr)",
        alignItems: "center",
        textAlign: "center",
        paddingBottom: 18,
        borderBottom: "1px solid rgba(255, 255, 255, 0.06)",
        gap: 8,
      }}
    >
      {/* Metric 1: Total Expense */}
      <div style={{ padding: "0 8px" }}>
        <div
          style={{
            fontSize: "clamp(18px, 2.2vw, 25px)",
            fontWeight: 700,
            color: "#f8fafc",
            fontFamily: "var(--font-mono, monospace)",
            letterSpacing: "-0.5px",
          }}
        >
          {fmt(toMinor(grandTotal, currency), currency)}
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
          {centerTitle || "當月總支出"}
          {subtitle ? ` (${subtitle})` : ""}
        </div>
      </div>

      {/* Metric 2: Monthly Budget vs Actual Execution */}
      {totalBudgetMajor > 0 && (
        <div
          style={{
            padding: "0 8px",
            borderLeft: "1px solid rgba(255, 255, 255, 0.1)",
          }}
        >
          <div
            style={{
              fontSize: "clamp(18px, 2.2vw, 25px)",
              fontWeight: 700,
              color: budgetUsagePct > 100 ? "#f87171" : "#a5b4fc",
              fontFamily: "var(--font-mono, monospace)",
              letterSpacing: "-0.5px",
            }}
          >
            {fmt(toMinor(totalBudgetMajor, currency), currency)}
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
            各大類總預算 (已用{" "}
            <strong style={{ color: budgetUsagePct > 100 ? "#f87171" : "#34d399" }}>
              {budgetUsagePct.toFixed(0)}%
            </strong>
            )
          </div>
        </div>
      )}

      {/* Metric 3: Monthly Surplus / Net Balance */}
      <div
        style={{
          padding: "0 8px",
          borderLeft: "1px solid rgba(255, 255, 255, 0.1)",
          borderRight: "1px solid rgba(255, 255, 255, 0.1)",
        }}
      >
        <div
          style={{
            fontSize: "clamp(20px, 2.5vw, 28px)",
            fontWeight: 800,
            color: hasSurplus ? "#22c55e" : "#f43f5e",
            fontFamily: "var(--font-mono, monospace)",
            letterSpacing: "-0.5px",
          }}
        >
          {hasSurplus ? "" : "-"}
          {fmt(toMinor(Math.abs(surplusMajor), currency), currency)}
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
          {!hasRecordedIncome
            ? "當月淨流出 (尚無收入紀錄)"
            : hasSurplus
            ? "當月結餘"
            : "當月超支"}
        </div>
      </div>

      {/* Metric 4: Savings Rate */}
      <div style={{ padding: "0 8px" }}>
        <div
          style={{
            fontSize: "clamp(18px, 2.2vw, 24px)",
            fontWeight: 700,
            color:
              savingsRate === null
                ? "var(--muted)"
                : savingsRate >= 0
                ? "#22c55e"
                : "#f43f5e",
            fontFamily: "var(--font-mono, monospace)",
          }}
        >
          {savingsRate === null ? "—" : `${savingsRate.toFixed(0)}%`}
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
          {savingsRate === null ? "Savings rate (尚無收入)" : "Savings rate (儲蓄率)"}
        </div>
      </div>
    </div>
  );
}

interface PieChartSankeyChromeProps {
  totalBudgetMajor: number;
  hoveredFlow: HoveredFlowTooltip | null;
  currency: string;
  svgWidth: number;
  svgHeight: number;
}

export function PieChartSankeyLegendAndTooltip({
  totalBudgetMajor,
  hoveredFlow,
  currency,
  svgWidth,
  svgHeight,
}: PieChartSankeyChromeProps) {
  return (
    <>
      {/* Compact Option-1 Legend */}
      {totalBudgetMajor > 0 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: 14,
            marginTop: 6,
            fontSize: 11.5,
            color: "var(--muted)",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2.5, background: "#f08c8c", display: "inline-block" }} />
            實心 ＝ 預期內實支
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2.5, border: "1.5px dashed #818cf8", display: "inline-block" }} />
            虛線 ＝ 預期預留預算
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 10, borderRadius: 2.5, background: "#fb923c", display: "inline-block" }} />
            橘線 ＝ 非預期（由餘額支應）
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 12, height: 2, background: "#ffffff", display: "inline-block" }} />
            白線 ＝ 100% 超支警戒線
          </span>
        </div>
      )}

      {/* Floating Pill Tooltip */}
      {hoveredFlow && (
        <div
          style={{
            position: "absolute",
            left: `${Math.min(78, Math.max(22, (hoveredFlow.x / svgWidth) * 100))}%`,
            top: `${Math.min(85, Math.max(12, (hoveredFlow.y / svgHeight) * 100))}%`,
            transform: "translate(-50%, -50%)",
            background: "rgba(24, 28, 38, 0.96)",
            backdropFilter: "blur(8px)",
            border: "1px solid rgba(255, 255, 255, 0.16)",
            boxShadow: "0 10px 28px rgba(0, 0, 0, 0.65)",
            borderRadius: 12,
            padding: "10px 16px",
            pointerEvents: "none",
            zIndex: 20,
            whiteSpace: "nowrap",
          }}
        >
          <div style={{ fontSize: 13.5, fontWeight: 700, color: "#f8fafc", display: "flex", alignItems: "center", gap: 8 }}>
            <span>{hoveredFlow.title}:</span>
            <span style={{ fontFamily: "monospace", fontSize: 14 }}>
              {fmt(toMinor(hoveredFlow.amountMajor, currency), currency)}
            </span>
            {hoveredFlow.pct !== undefined && (
              <span style={{ fontSize: 12, color: "#34d399" }}>
                (占支出 {hoveredFlow.pct.toFixed(1)}%
                {hoveredFlow.salaryPct !== undefined ? ` · 占薪資 ${hoveredFlow.salaryPct.toFixed(1)}%` : ""})
              </span>
            )}
          </div>

          {hoveredFlow.budgetMajor !== undefined && hoveredFlow.budgetMajor > 0 && (
            <div
              style={{
                fontSize: 12,
                fontFamily: "monospace",
                marginTop: 4,
                paddingTop: 4,
                borderTop: "1px dashed rgba(255,255,255,0.12)",
                color: hoveredFlow.amountMajor > hoveredFlow.budgetMajor ? "#fca5a5" : "#6ee7b7",
              }}
            >
              每月預算: {fmt(toMinor(hoveredFlow.budgetMajor, currency), currency)} ·{" "}
              {hoveredFlow.amountMajor > hoveredFlow.budgetMajor
                ? `● 超支 ${fmt(toMinor(hoveredFlow.amountMajor - hoveredFlow.budgetMajor, currency), currency)} (${((hoveredFlow.amountMajor / hoveredFlow.budgetMajor) * 100).toFixed(0)}%)`
                : `● 尚餘 ${fmt(toMinor(hoveredFlow.budgetMajor - hoveredFlow.amountMajor, currency), currency)} (${((hoveredFlow.amountMajor / hoveredFlow.budgetMajor) * 100).toFixed(0)}%)`}
            </div>
          )}

          {hoveredFlow.subtitle && (
            <div style={{ fontSize: 11.5, color: "#94a3b8", marginTop: 4 }}>
              {hoveredFlow.subtitle}
            </div>
          )}
        </div>
      )}
    </>
  );
}
