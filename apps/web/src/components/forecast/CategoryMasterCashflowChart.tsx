"use client";

import React, { useMemo, useState } from "react";
import { fmtCompact } from "@/lib/format";
import { buildHorizontalStepPath, computeNiceYAxisTicks } from "@/lib/charts";

export interface MasterBudgetMonthPoint {
  month: number; // 1..12
  /** Monthly inflows by source */
  salaryInMinor: bigint;
  bonusInMinor: bigint;
  stockInMinor: bigint;
  /** Monthly allocations to categories by source (from 薪/獎/股 grid) */
  salaryAllocMinor: bigint;
  bonusAllocMinor: bigint;
  stockAllocMinor: bigint;
  /** Total scheduled / actual outflow across all major categories */
  totalScheduledOutMinor: bigint;
  /** Running cumulative budget balance after scheduled outflows (background area) */
  cumulativeBalMinor: bigint;
  /** Whether this month includes the annual bonus */
  hasBonus: boolean;
}

export interface CategoryMasterCashflowChartProps {
  targetYear: number;
  currency: string;
  points: MasterBudgetMonthPoint[];
  defaultMonth?: number;
}

export function CategoryMasterCashflowChart({
  targetYear,
  points,
  defaultMonth = 1,
}: CategoryMasterCashflowChartProps) {
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<number>(defaultMonth);
  const [remMode, setRemMode] = useState<"rolling" | "monthly">("rolling");
  const activeMonth = hoveredMonth ?? pinnedMonth;

  const computed = useMemo(() => {
    let runSal = 0n;
    let runBon = 0n;
    let runStk = 0n;
    return points.map((p) => {
      const mSalRem = p.salaryInMinor - p.salaryAllocMinor;
      const mBonRem = p.bonusInMinor - p.bonusAllocMinor;
      const mStkRem = p.stockInMinor - p.stockAllocMinor;
      runSal += mSalRem;
      runBon += mBonRem;
      runStk += mStkRem;
      return {
        ...p,
        totalAllocMinor: p.salaryAllocMinor + p.bonusAllocMinor + p.stockAllocMinor,
        salRemMinor: remMode === "monthly" ? mSalRem : runSal,
        bonRemMinor: remMode === "monthly" ? mBonRem : runBon,
        stkRemMinor: remMode === "monthly" ? mStkRem : runStk,
      };
    });
  }, [points, remMode]);

  const activePt = computed.find((p) => p.month === activeMonth) ?? computed[0];

  const layout = useMemo(() => {
    const W = 1060;
    const H = 250;
    const padL = 62;
    const padR = 76;
    const padT = 18;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / 12;
    const xs = computed.map((_, i) => padL + step * i + step / 2);

    const toM = (v: bigint) => Number(v) / 100;
    const bgVals = computed.map((p) => toM(p.cumulativeBalMinor));
    const salVals = computed.map((p) => toM(p.salRemMinor));
    const bonVals = computed.map((p) => toM(p.bonRemMinor));
    const stkVals = computed.map((p) => toM(p.stkRemMinor));

    const allVals = [0, ...bgVals, ...salVals, ...bonVals, ...stkVals];
    const rawMax = Math.max(...allVals, 100_000);
    const rawMin = Math.min(...allVals, 0);
    const maxV = rawMax * 1.12;
    const minV = rawMin < 0 ? rawMin * 1.2 : 0;
    const span = maxV - minV || 1;
    const yOf = (v: number) => padT + plotH - ((v - minV) / span) * plotH;
    const baseY = yOf(0);

    const bgPath = buildHorizontalStepPath(bgVals, padL, step, yOf);
    const bgAreaPath = bgPath ? `${bgPath} V ${baseY.toFixed(1)} H ${padL.toFixed(1)} Z` : "";
    const salPath = buildHorizontalStepPath(salVals, padL, step, yOf);
    const bonPath = buildHorizontalStepPath(bonVals, padL, step, yOf);
    const stkPath = buildHorizontalStepPath(stkVals, padL, step, yOf);

    const ticks = computeNiceYAxisTicks(maxV, minV, 4);

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      step,
      xs,
      bgVals,
      salVals,
      bonVals,
      stkVals,
      baseY,
      yOf,
      bgPath,
      bgAreaPath,
      salPath,
      bonPath,
      stkPath,
      ticks,
    };
  }, [computed]);

  if (!activePt || computed.length === 0) return null;

  return (
    <div
      className="ff3-card"
      style={{
        margin: 0,
        padding: "14px 16px",
        background: "linear-gradient(180deg, rgba(15, 23, 42, 0.72), rgba(11, 17, 32, 0.9))",
        border: "1px solid rgba(56, 189, 248, 0.22)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      {/* Header + Mode Switcher + Legend */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 800, color: "#f8fafc" }}>
            {targetYear} 年度：薪資／獎金／股票撥款後剩餘 ＋ 累積撥款預算水位
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            背景為全大類累積撥款預算水位；三條水平階梯線分別追蹤月薪、獎金、GSU 撥款給大類後的剩餘額度
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div
            style={{
              display: "inline-flex",
              background: "rgba(0,0,0,0.35)",
              borderRadius: 7,
              padding: 2,
              gap: 2,
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            {(
              [
                { key: "rolling", label: "池內累積剩餘" },
                { key: "monthly", label: "當月淨剩餘" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRemMode(opt.key)}
                style={{
                  border: "none",
                  borderRadius: 5,
                  padding: "3px 9px",
                  fontSize: 11,
                  fontWeight: remMode === opt.key ? 700 : 500,
                  cursor: "pointer",
                  background: remMode === opt.key ? "rgba(56,189,248,0.22)" : "transparent",
                  color: remMode === opt.key ? "#7dd3fc" : "var(--muted)",
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontSize: 11, color: "var(--muted)" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 12, height: 8, borderRadius: 2, background: "rgba(148,163,184,0.22)", border: "1px dashed rgba(203,213,225,0.6)", display: "inline-block" }} />
              累積撥款預算
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 12, height: 2.5, background: "#10b981", display: "inline-block" }} />
              月薪剩餘
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 12, height: 2.5, background: "#f59e0b", display: "inline-block" }} />
              獎金剩餘
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 12, height: 2.5, background: "#38bdf8", display: "inline-block" }} />
              股票剩餘
            </span>
          </div>
        </div>
      </div>

      {/* Live 4-Card Readout Strip for Active Month */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(185px, 1fr))",
          gap: 8,
          fontFamily: "monospace",
        }}
      >
        <div
          style={{
            padding: "7px 10px",
            borderRadius: 8,
            background: "rgba(148, 163, 184, 0.08)",
            border: "1px solid rgba(203, 213, 225, 0.25)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 }}>
            <span style={{ color: "#e2e8f0", fontFamily: "sans-serif", fontWeight: 700 }}>
              {targetYear}/{String(activePt.month).padStart(2, "0")} 累積撥款預算
            </span>
            <strong style={{ color: activePt.cumulativeBalMinor < 0n ? "#fbbf24" : "#f8fafc" }}>
              {activePt.cumulativeBalMinor >= 0n ? "+" : ""}
              {fmtCompact(activePt.cumulativeBalMinor)}
            </strong>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>
            當月總撥 {fmtCompact(activePt.totalAllocMinor)} · 排定支 {fmtCompact(activePt.totalScheduledOutMinor)}
          </div>
        </div>

        {(
          [
            {
              label: `月薪${remMode === "monthly" ? "當月" : "累積"}剩餘`,
              inM: activePt.salaryInMinor,
              allocM: activePt.salaryAllocMinor,
              remM: activePt.salRemMinor,
              color: "#10b981",
              border: "rgba(16, 185, 129, 0.35)",
            },
            {
              label: `獎金${remMode === "monthly" ? "當月" : "累積"}剩餘`,
              inM: activePt.bonusInMinor,
              allocM: activePt.bonusAllocMinor,
              remM: activePt.bonRemMinor,
              color: "#f59e0b",
              border: "rgba(245, 158, 11, 0.35)",
            },
            {
              label: `股票${remMode === "monthly" ? "當月" : "累積"}剩餘`,
              inM: activePt.stockInMinor,
              allocM: activePt.stockAllocMinor,
              remM: activePt.stkRemMinor,
              color: "#38bdf8",
              border: "rgba(56, 189, 248, 0.35)",
            },
          ] as const
        ).map((item) => {
          const isNeg = item.remM < 0n;
          return (
            <div
              key={item.label}
              style={{
                padding: "7px 10px",
                borderRadius: 8,
                background: isNeg ? "rgba(244, 63, 94, 0.1)" : "rgba(15, 23, 42, 0.55)",
                border: isNeg ? "1px solid rgba(244, 63, 94, 0.45)" : `1px solid ${item.border}`,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11 }}>
                <span style={{ color: "#e2e8f0", fontFamily: "sans-serif", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span style={{ width: 7, height: 7, borderRadius: 999, background: item.color, display: "inline-block" }} />
                  {item.label}
                </span>
                <strong style={{ color: isNeg ? "#fb7185" : item.color }}>
                  {item.remM >= 0n ? "+" : ""}
                  {fmtCompact(item.remM)}
                </strong>
              </div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 2 }}>
                入 {fmtCompact(item.inM)} − 撥 {fmtCompact(item.allocM)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Main Step-Line SVG */}
      <div style={{ width: "100%", overflowX: "auto" }}>
        <svg
          viewBox={`0 0 ${layout.W} ${layout.H}`}
          style={{ width: "100%", height: "auto", minWidth: 620, display: "block", userSelect: "none" }}
          onMouseLeave={() => setHoveredMonth(null)}
        >
          <defs>
            <linearGradient id="masterBgCumGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#94a3b8" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#94a3b8" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid Ticks */}
          {layout.ticks.map((v) => {
            const y = layout.yOf(v);
            const isZero = Math.abs(v) < 1;
            return (
              <g key={`tk-${v}`}>
                <line
                  x1={layout.padL}
                  x2={layout.W - layout.padR}
                  y1={y}
                  y2={y}
                  stroke={isZero ? "rgba(255,255,255,0.34)" : "rgba(255,255,255,0.08)"}
                  strokeWidth={isZero ? 1.2 : 1}
                  strokeDasharray={isZero ? undefined : "3 3"}
                />
                <text
                  x={layout.padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill={isZero ? "#cbd5e1" : "#94a3b8"}
                  fontSize={10.5}
                  fontFamily="monospace"
                >
                  {isZero ? "0" : `${Math.round(v / 10000)}萬`}
                </text>
              </g>
            );
          })}

          {/* Background Cumulative Allocated Budget Area + Dashed Step Line */}
          <path d={layout.bgAreaPath} fill="url(#masterBgCumGrad)" style={{ pointerEvents: "none" }} />
          <path
            d={layout.bgPath}
            fill="none"
            stroke="rgba(203, 213, 225, 0.55)"
            strokeWidth={1.6}
            strokeDasharray="5 4"
            style={{ pointerEvents: "none" }}
          />

          {/* Interactive Month Columns */}
          {computed.map((pt, i) => {
            const cx = layout.xs[i]!;
            const isAct = pt.month === activeMonth;
            const anyNeg = pt.salRemMinor < 0n || pt.bonRemMinor < 0n || pt.stkRemMinor < 0n;
            return (
              <g key={`col-${pt.month}`}>
                <rect
                  x={layout.padL + layout.step * i}
                  y={layout.padT}
                  width={layout.step}
                  height={layout.plotH}
                  fill={isAct ? "rgba(56, 189, 248, 0.08)" : "transparent"}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredMonth(pt.month)}
                  onClick={() => setPinnedMonth(pt.month)}
                />
                {isAct && (
                  <line
                    x1={cx}
                    x2={cx}
                    y1={layout.padT}
                    y2={layout.padT + layout.plotH}
                    stroke="rgba(56, 189, 248, 0.35)"
                    strokeDasharray="3 3"
                    style={{ pointerEvents: "none" }}
                  />
                )}
                <text
                  x={cx}
                  y={layout.H - 8}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={isAct || anyNeg || pt.hasBonus ? 700 : 500}
                  fill={isAct ? "#7dd3fc" : anyNeg ? "#fb7185" : "#94a3b8"}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredMonth(pt.month)}
                  onClick={() => setPinnedMonth(pt.month)}
                >
                  {pt.month}月{pt.hasBonus ? "★" : ""}
                </text>
              </g>
            );
          })}

          {/* 3 Foreground Horizontal Step Lines (Salary / Bonus / Stock Remaining) */}
          <path d={layout.salPath} fill="none" stroke="#10b981" strokeWidth={2.4} style={{ pointerEvents: "none" }} />
          <path d={layout.bonPath} fill="none" stroke="#f59e0b" strokeWidth={2.4} style={{ pointerEvents: "none" }} />
          <path d={layout.stkPath} fill="none" stroke="#38bdf8" strokeWidth={2.4} style={{ pointerEvents: "none" }} />

          {/* Data Points */}
          {computed.map((pt, i) => {
            const cx = layout.xs[i]!;
            const isAct = pt.month === activeMonth;
            const dots = [
              { val: layout.bgVals[i]!, color: "#e2e8f0", show: isAct, neg: pt.cumulativeBalMinor < 0n },
              { val: layout.salVals[i]!, color: "#10b981", show: isAct || pt.salRemMinor < 0n, neg: pt.salRemMinor < 0n },
              {
                val: layout.bonVals[i]!,
                color: "#f59e0b",
                show: isAct || pt.bonusInMinor > 0n || pt.bonusAllocMinor > 0n || pt.bonRemMinor < 0n,
                neg: pt.bonRemMinor < 0n,
              },
              {
                val: layout.stkVals[i]!,
                color: "#38bdf8",
                show: isAct || pt.stockInMinor > 0n || pt.stockAllocMinor > 0n || pt.stkRemMinor < 0n,
                neg: pt.stkRemMinor < 0n,
              },
            ];
            return (
              <g key={`dots-${pt.month}`} style={{ pointerEvents: "none" }}>
                {dots.map(
                  (d, di) =>
                    d.show && (
                      <circle
                        key={`d-${di}`}
                        cx={cx}
                        cy={layout.yOf(d.val)}
                        r={isAct ? 4.4 : d.neg ? 4 : 3}
                        fill={d.neg ? "#f43f5e" : d.color}
                        stroke="#0f172a"
                        strokeWidth={1.4}
                      />
                    ),
                )}
              </g>
            );
          })}

          {/* Right-Axis Year-End Labels */}
          {(() => {
            const last = computed[computed.length - 1]!;
            const labels = [
              { y: layout.yOf(layout.bgVals[11]!), text: `累 ${fmtCompact(last.cumulativeBalMinor)}`, color: "#cbd5e1" },
              { y: layout.yOf(layout.salVals[11]!), text: `薪 ${fmtCompact(last.salRemMinor)}`, color: "#6ee7b7" },
              { y: layout.yOf(layout.bonVals[11]!), text: `獎 ${fmtCompact(last.bonRemMinor)}`, color: "#fde68a" },
              { y: layout.yOf(layout.stkVals[11]!), text: `股 ${fmtCompact(last.stkRemMinor)}`, color: "#7dd3fc" },
            ].sort((a, b) => a.y - b.y);
            const placed: number[] = [];
            return labels.map((lb, idx) => {
              let py = lb.y;
              for (const prev of placed) {
                if (Math.abs(py - prev) < 14) py = prev + 14;
              }
              placed.push(py);
              return (
                <text
                  key={idx}
                  x={layout.W - layout.padR + 6}
                  y={py + 4}
                  fill={lb.color}
                  fontSize={10.5}
                  fontWeight={700}
                  fontFamily="monospace"
                >
                  {lb.text}
                </text>
              );
            });
          })()}
        </svg>
      </div>
    </div>
  );
}
