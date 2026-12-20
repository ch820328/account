"use client";

import React from "react";
import { fmt, fmtCompact as fmtCompactShared } from "@/lib/format";

const fmtCompact = (minor: bigint): string =>
  fmtCompactShared(minor, { showDollar: false, roundOver100Wan: false });

export interface CategoryComparisonRow {
  id: string;
  name: string;
  annualBudgetMinor: bigint;
  knownAnnualMinor: bigint;
  ytdActualMinor: bigint;
  upcomingKnownMinor: bigint;
  monthExpectedMinor: bigint;
  monthKnownMinor: bigint;
  monthFlexMinor: bigint;
  monthActualMinor: bigint;
}

interface CategoryBudgetComparisonSectionProps {
  targetYear: number;
  selectedMonth: string;
  currency: string;
  viewMode: "annual" | "monthly";
  onChangeViewMode: (mode: "annual" | "monthly") => void;
  rows: CategoryComparisonRow[];
  maxBarMinor: bigint;
}

/** Dual-track actual vs budget bar comparison panel (Annual cumulative vs Selected month). */
export function CategoryBudgetComparisonSection({
  targetYear,
  selectedMonth,
  currency,
  viewMode,
  onChangeViewMode,
  rows,
  maxBarMinor,
}: CategoryBudgetComparisonSectionProps) {
  return (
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

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            background: "rgba(0,0,0,0.35)",
            padding: 4,
            borderRadius: 8,
            border: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          <button
            type="button"
            className="btn ghost"
            onClick={() => onChangeViewMode("annual")}
            style={{
              fontSize: 12,
              padding: "5px 12px",
              borderRadius: 6,
              fontWeight: 700,
              background: viewMode === "annual" ? "rgba(99, 102, 241, 0.25)" : "transparent",
              color: viewMode === "annual" ? "#c7d2fe" : "var(--muted)",
            }}
          >
            全年累計 ({targetYear})
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => onChangeViewMode("monthly")}
            style={{
              fontSize: 12,
              padding: "5px 12px",
              borderRadius: 6,
              fontWeight: 700,
              background: viewMode === "monthly" ? "rgba(99, 102, 241, 0.25)" : "transparent",
              color: viewMode === "monthly" ? "#c7d2fe" : "var(--muted)",
            }}
          >
            當月檢視 ({selectedMonth})
          </button>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {rows.map((row) => {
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
                      <span style={{ fontSize: 10, color: "var(--muted)", paddingLeft: 6, lineHeight: "10px" }}>
                        未設上限
                      </span>
                    )}
                  </div>
                </div>
              </div>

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
                      ? `● 超支 ${fmt(-diffMinor, currency)} (${usagePct.toFixed(0)}%)`
                      : `● 尚餘 ${fmt(diffMinor, currency)} (${usagePct.toFixed(0)}%)`}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
