"use client";

import React, { useMemo, useState } from "react";
import { fmt, fmtCompact } from "@/lib/format";
import { buildHorizontalStepPath, computeNiceYAxisTicks } from "@/lib/charts";

export type PoolKey = "salary" | "bonus" | "stock";

export interface MonthlyScheduledBillItem {
  id: string;
  name: string;
  parentName: string;
  color: string;
  pool: PoolKey;
  monthMinor: bigint;
}

export interface MonthlyCategoryFlexItem {
  id: string;
  name: string;
  color: string;
  monthMinor: bigint;
}

export interface MonthlyPoolDataPoint {
  month: number; // 1..12
  salaryInMinor: bigint;
  bonusInMinor: bigint;
  stockInMinor: bigint;
  stockShares: number;
  salaryOutMinor: bigint;
  bonusOutMinor: bigint;
  stockOutMinor: bigint;
  salaryBalMinor: bigint;
  bonusBalMinor: bigint;
  stockBalMinor: bigint;
  totalBalMinor: bigint;
  categoryFlexItems: MonthlyCategoryFlexItem[];
  scheduledBills: MonthlyScheduledBillItem[];
}

export interface MonthlyPoolBalanceChartProps {
  targetYear: number;
  currency: string;
  months: MonthlyPoolDataPoint[];
  defaultMonth?: number;
  mode?: "three-pool" | "unified";
}

const POOL_META: Record<PoolKey, { label: string; short: string; color: string; bg: string; border: string }> = {
  salary: {
    label: "月薪池",
    short: "月薪",
    color: "#10b981",
    bg: "rgba(16, 185, 129, 0.14)",
    border: "rgba(16, 185, 129, 0.35)",
  },
  bonus: {
    label: "獎金池",
    short: "獎金",
    color: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.14)",
    border: "rgba(245, 158, 11, 0.35)",
  },
  stock: {
    label: "GSU 股票池",
    short: "GSU",
    color: "#38bdf8",
    bg: "rgba(56, 189, 248, 0.14)",
    border: "rgba(56, 189, 248, 0.35)",
  },
};

export function MonthlyPoolBalanceChart({
  targetYear,
  currency,
  months,
  defaultMonth,
  mode = "three-pool",
}: MonthlyPoolBalanceChartProps) {
  const isUnified = mode === "unified";
  const initialMonth = defaultMonth && defaultMonth >= 1 && defaultMonth <= 12 ? defaultMonth : 5;
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<number>(initialMonth);

  const activeMonth = hoveredMonth ?? pinnedMonth;
  const activePoint = useMemo(
    () => months.find((m) => m.month === activeMonth) ?? months[0],
    [months, activeMonth],
  );

  const layout = useMemo(() => {
    const W = 1040;
    const H = 265;
    const padL = 62;
    const padR = 72;
    const padT = 22;
    const padB = 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / 12;
    const xs = months.map((_, i) => padL + step * i + step / 2);

    const toMajor = (m: bigint) => Number(m) / 100;
    const allVals: number[] = [0];
    for (const pt of months) {
      if (isUnified) {
        allVals.push(toMajor(pt.totalBalMinor));
      } else {
        allVals.push(
          toMajor(pt.salaryBalMinor),
          toMajor(pt.bonusBalMinor),
          toMajor(pt.stockBalMinor),
          toMajor(pt.totalBalMinor),
        );
      }
    }
    const rawMax = Math.max(...allVals, 100_000);
    const rawMin = Math.min(...allVals, 0);
    const maxV = rawMax * 1.1;
    const minV = rawMin < 0 ? rawMin * 1.18 : 0;
    const span = maxV - minV || 1;
    const yOf = (v: number) => padT + plotH - ((v - minV) / span) * plotH;

    const ticks = computeNiceYAxisTicks(maxV, minV, 4);
    const buildStepPath = (vals: number[]) => buildHorizontalStepPath(vals, padL, step, yOf);

    const totalVals = months.map((p) => toMajor(p.totalBalMinor));
    const salaryVals = months.map((p) => toMajor(p.salaryBalMinor));
    const bonusVals = months.map((p) => toMajor(p.bonusBalMinor));
    const stockVals = months.map((p) => toMajor(p.stockBalMinor));

    const totalLinePath = buildStepPath(totalVals);
    const zeroY = yOf(0);
    const totalAreaPath = `${totalLinePath} V ${zeroY} H ${padL + 2} Z`;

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
      yOf,
      zeroY,
      ticks,
      totalVals,
      salaryVals,
      bonusVals,
      stockVals,
      totalLinePath,
      totalAreaPath,
      salaryPath: buildStepPath(salaryVals),
      bonusPath: buildStepPath(bonusVals),
      stockPath: buildStepPath(stockVals),
    };
  }, [months, isUnified]);

  if (!activePoint || months.length === 0) return null;

  const activeTotalIn =
    activePoint.salaryInMinor + activePoint.bonusInMinor + activePoint.stockInMinor;
  const activeTotalOut =
    activePoint.salaryOutMinor + activePoint.bonusOutMinor + activePoint.stockOutMinor;
  const activeNet = activeTotalIn - activeTotalOut;
  const totalFlexMinor = activePoint.categoryFlexItems.reduce((s, c) => s + c.monthMinor, 0n);
  const totalScheduledMinor = activePoint.scheduledBills.reduce((s, b) => s + b.monthMinor, 0n);

  return (
    <div
      style={{
        padding: "14px 16px",
        borderRadius: 11,
        background: "rgba(0, 0, 0, 0.28)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, color: "#e2e8f0" }}>
            {isUnified
              ? `${targetYear} 年度每月預計收支與累積剩餘水位`
              : `${targetYear} 年度每月預計收支與三池當下剩餘水位`}
          </div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
            {isUnified
              ? "追蹤每月總收入、大類預算支出與當下累積剩餘水位變化；滑鼠移上或點擊月份查看當月扣款細項"
              : "背景為全戶三池總和餘額，三條階梯線分別追蹤月薪／獎金／GSU 當下剩餘金額；滑鼠移上或點擊月份查看當月扣款細項"}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", fontSize: 11, color: "var(--muted)" }}>
          {isUnified ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span style={{ width: 12, height: 2.5, background: "#38bdf8", display: "inline-block" }} />
              當下累積剩餘水位
            </span>
          ) : (
            <>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 12, height: 8, borderRadius: 2, background: "rgba(148,163,184,0.22)", border: "1px dashed rgba(203,213,225,0.65)", display: "inline-block" }} />
                總和餘額
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 12, height: 2.5, background: POOL_META.salary.color, display: "inline-block" }} />
                月薪池
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 12, height: 2.5, background: POOL_META.bonus.color, display: "inline-block" }} />
                獎金池
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 12, height: 2.5, background: POOL_META.stock.color, display: "inline-block" }} />
                GSU 池
              </span>
            </>
          )}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 8, height: 8, borderRadius: 999, background: "#f43f5e", display: "inline-block" }} />
            低於 0（需暫墊）
          </span>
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
        {/* Total Combined Card */}
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            background: "rgba(148, 163, 184, 0.08)",
            border: "1px solid rgba(203, 213, 225, 0.22)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
            <span style={{ color: "#e2e8f0", fontWeight: 700, fontFamily: "sans-serif" }}>
              {targetYear}/{String(activePoint.month).padStart(2, "0")} 總和餘額
            </span>
            <span
              style={{
                fontWeight: 800,
                color: activePoint.totalBalMinor >= 0n ? "#f8fafc" : "#fb7185",
              }}
            >
              {activePoint.totalBalMinor >= 0n ? "+" : ""}
              {fmtCompact(activePoint.totalBalMinor)}
            </span>
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
            當月 收 {fmtCompact(activeTotalIn)} · 支 {fmtCompact(activeTotalOut)} · 淨{" "}
            <strong style={{ color: activeNet >= 0n ? "#34d399" : "#fb7185" }}>
              {activeNet >= 0n ? "+" : ""}
              {fmtCompact(activeNet)}
            </strong>
          </div>
        </div>

        {!isUnified && (
          [
            {
              key: "salary" as const,
              inM: activePoint.salaryInMinor,
              outM: activePoint.salaryOutMinor,
              balM: activePoint.salaryBalMinor,
            },
            {
              key: "bonus" as const,
              inM: activePoint.bonusInMinor,
              outM: activePoint.bonusOutMinor,
              balM: activePoint.bonusBalMinor,
            },
            {
              key: "stock" as const,
              inM: activePoint.stockInMinor,
              outM: activePoint.stockOutMinor,
              balM: activePoint.stockBalMinor,
            },
          ] as const
        ).map(({ key, inM, outM, balM }) => {
          const meta = POOL_META[key];
          const isNeg = balM < 0n;
          return (
            <div
              key={key}
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background: isNeg ? "rgba(244, 63, 94, 0.08)" : "rgba(15, 23, 42, 0.55)",
                border: isNeg ? "1px solid rgba(244, 63, 94, 0.45)" : `1px solid ${meta.border}`,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
                <span style={{ color: "#e2e8f0", fontWeight: 700, fontFamily: "sans-serif", display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span style={{ width: 7, height: 7, borderRadius: 999, background: meta.color, display: "inline-block" }} />
                  {meta.label}
                </span>
                <span style={{ fontWeight: 800, color: isNeg ? "#fb7185" : meta.color }}>
                  剩 {balM >= 0n ? "+" : ""}
                  {fmtCompact(balM)}
                </span>
              </div>
              <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
                收 {fmtCompact(inM)} · 支 {fmtCompact(outM)}
              </div>
            </div>
          );
        })}
      </div>

      {/* Main A4 Step Chart + Total Background Area */}
      <div style={{ width: "100%", overflowX: "auto" }}>
        <svg
          viewBox={`0 0 ${layout.W} ${layout.H}`}
          width="100%"
          height="auto"
          style={{ display: "block", minWidth: 620, userSelect: "none" }}
          onMouseLeave={() => setHoveredMonth(null)}
        >
          <defs>
            <linearGradient id={isUnified ? "unifiedBalAreaGrad" : "totalBalAreaGrad"} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={isUnified ? "#38bdf8" : "#94a3b8"} stopOpacity={isUnified ? "0.28" : "0.24"} />
              <stop offset="100%" stopColor={isUnified ? "#38bdf8" : "#94a3b8"} stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid Lines */}
          {layout.ticks.map((v) => {
            const y = layout.yOf(v);
            const isZero = v === 0;
            return (
              <g key={`tick-${v}`}>
                <line
                  x1={layout.padL}
                  x2={layout.W - layout.padR}
                  y1={y}
                  y2={y}
                  stroke={isZero ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.09)"}
                  strokeWidth={isZero ? 1.2 : 1}
                  strokeDasharray={isZero ? undefined : "3 3"}
                />
                <text
                  x={layout.padL - 8}
                  y={y + 4}
                  textAnchor="end"
                  fill={isZero ? "#cbd5e1" : "#94a3b8"}
                  fontSize={11}
                  fontFamily="monospace"
                >
                  {v === 0 ? "0" : `${Math.round(v / 10000)}萬`}
                </text>
              </g>
            );
          })}

          {/* Background Total Combined Balance Area + Outline */}
          <path
            d={layout.totalAreaPath}
            fill={isUnified ? "url(#unifiedBalAreaGrad)" : "url(#totalBalAreaGrad)"}
            style={{ pointerEvents: "none" }}
          />
          <path
            d={layout.totalLinePath}
            fill="none"
            stroke={isUnified ? "#38bdf8" : "rgba(203, 213, 225, 0.55)"}
            strokeWidth={isUnified ? 2.6 : 1.6}
            strokeDasharray={isUnified ? undefined : "5 4"}
            style={{ pointerEvents: "none" }}
          />

          {/* Interactive Month Columns */}
          {months.map((pt, i) => {
            const cx = layout.xs[i]!;
            const isAct = pt.month === activeMonth;
            const hasNeg = isUnified
              ? pt.totalBalMinor < 0n
              : pt.salaryBalMinor < 0n || pt.bonusBalMinor < 0n || pt.stockBalMinor < 0n;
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
                  y={layout.H - 9}
                  textAnchor="middle"
                  fontSize={11.5}
                  fontWeight={isAct || hasNeg ? 700 : 500}
                  fill={isAct ? "#7dd3fc" : hasNeg ? "#fb7185" : "#94a3b8"}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => setHoveredMonth(pt.month)}
                  onClick={() => setPinnedMonth(pt.month)}
                >
                  {pt.month}月
                </text>
              </g>
            );
          })}

          {/* 3 Foreground Pool Step Lines (three-pool mode only) */}
          {!isUnified && (
            <>
              <path d={layout.salaryPath} fill="none" stroke={POOL_META.salary.color} strokeWidth={2.4} style={{ pointerEvents: "none" }} />
              <path d={layout.bonusPath} fill="none" stroke={POOL_META.bonus.color} strokeWidth={2.4} style={{ pointerEvents: "none" }} />
              <path d={layout.stockPath} fill="none" stroke={POOL_META.stock.color} strokeWidth={2.4} style={{ pointerEvents: "none" }} />
            </>
          )}

          {/* Data Points on Active Month or Notable Events / Negatives */}
          {months.map((pt, i) => {
            const cx = layout.xs[i]!;
            const isAct = pt.month === activeMonth;
            const series = isUnified
              ? [
                  {
                    val: layout.totalVals[i]!,
                    color: "#38bdf8",
                    show: true,
                    neg: pt.totalBalMinor < 0n,
                  },
                ]
              : [
                  { val: layout.totalVals[i]!, color: "#e2e8f0", show: isAct, neg: pt.totalBalMinor < 0n },
                  {
                    val: layout.salaryVals[i]!,
                    color: POOL_META.salary.color,
                    show: isAct || pt.salaryBalMinor < 0n,
                    neg: pt.salaryBalMinor < 0n,
                  },
                  {
                    val: layout.bonusVals[i]!,
                    color: POOL_META.bonus.color,
                    show: isAct || pt.bonusInMinor > 0n || pt.bonusOutMinor > 0n || pt.bonusBalMinor < 0n,
                    neg: pt.bonusBalMinor < 0n,
                  },
                  {
                    val: layout.stockVals[i]!,
                    color: POOL_META.stock.color,
                    show: isAct || pt.stockInMinor > 0n || pt.stockOutMinor > 0n || pt.stockBalMinor < 0n,
                    neg: pt.stockBalMinor < 0n,
                  },
                ];
            return (
              <g key={`dots-${pt.month}`} style={{ pointerEvents: "none" }}>
                {series.map(
                  (s, si) =>
                    s.show && (
                      <circle
                        key={`d-${si}`}
                        cx={cx}
                        cy={layout.yOf(s.val)}
                        r={isAct ? 4.5 : s.neg ? 4 : 3}
                        fill={s.neg ? "#f43f5e" : s.color}
                        stroke="#0f172a"
                        strokeWidth={1.5}
                      />
                    ),
                )}
              </g>
            );
          })}

          {/* Right-Axis Year-End Labels */}
          {(() => {
            const last = months[months.length - 1]!;
            const labels = (
              isUnified
                ? [{ val: layout.totalVals[11]!, text: fmtCompact(last.totalBalMinor), color: "#38bdf8" }]
                : [
                    { val: layout.totalVals[11]!, text: `總 ${fmtCompact(last.totalBalMinor)}`, color: "#e2e8f0" },
                    { val: layout.salaryVals[11]!, text: fmtCompact(last.salaryBalMinor), color: POOL_META.salary.color },
                    { val: layout.bonusVals[11]!, text: fmtCompact(last.bonusBalMinor), color: POOL_META.bonus.color },
                    { val: layout.stockVals[11]!, text: fmtCompact(last.stockBalMinor), color: POOL_META.stock.color },
                  ]
            ).sort((a, b) => layout.yOf(a.val) - layout.yOf(b.val));

            // Simple anti-collision spacing
            const placedY: number[] = [];
            return labels.map((lb, idx) => {
              let y = layout.yOf(lb.val) + 4;
              if (idx > 0 && y - placedY[idx - 1]! < 13) {
                y = placedY[idx - 1]! + 13;
              }
              placedY.push(y);
              return (
                <text
                  key={`end-${idx}`}
                  x={layout.W - layout.padR + 6}
                  y={y}
                  textAnchor="start"
                  fontSize={11}
                  fontWeight={700}
                  fontFamily="monospace"
                  fill={lb.color}
                >
                  {lb.text}
                </text>
              );
            });
          })()}
        </svg>
      </div>

      {/* Rich Hover / Active-Month Detailed Breakdown Panel */}
      <div
        style={{
          padding: "10px 12px",
          borderRadius: 9,
          background: "rgba(15, 23, 42, 0.72)",
          border: "1px solid rgba(56, 189, 248, 0.25)",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 12,
          fontSize: 11.5,
        }}
      >
        {/* Col 1: Expected Income for This Month */}
        <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              paddingBottom: 4,
              borderBottom: "1px solid rgba(255,255,255,0.08)",
              fontWeight: 700,
              color: "#6ee7b7",
            }}
          >
            <span>{activePoint.month} 月預計收入</span>
            <span style={{ fontFamily: "monospace" }}>{fmt(activeTotalIn, currency)}</span>
          </div>
          {activePoint.salaryInMinor > 0n && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ color: "#cbd5e1" }}>● 實領月薪</span>
              <span style={{ fontFamily: "monospace", fontWeight: 600 }}>
                {fmt(activePoint.salaryInMinor, currency)}
              </span>
            </div>
          )}
          {activePoint.bonusInMinor > 0n && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ color: "#fde68a" }}>● 年度獎金發放</span>
              <span style={{ fontFamily: "monospace", fontWeight: 700, color: "#fde68a" }}>
                {fmt(activePoint.bonusInMinor, currency)}
              </span>
            </div>
          )}
          {activePoint.stockInMinor > 0n && (
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span style={{ color: "#7dd3fc" }}>
                ● GSU 歸屬{activePoint.stockShares > 0 ? `（約 ${activePoint.stockShares.toFixed(1)} 股）` : ""}
              </span>
              <span style={{ fontFamily: "monospace", fontWeight: 700, color: "#7dd3fc" }}>
                {fmt(activePoint.stockInMinor, currency)}
              </span>
            </div>
          )}
          {activeTotalIn === 0n && (
            <div style={{ color: "var(--muted)" }}>本月無預計收入</div>
          )}
        </div>

        {/* Col 2: Regular Monthly Major Category Budgets */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              paddingBottom: 4,
              borderBottom: "1px solid rgba(255,255,255,0.08)",
              fontWeight: 700,
              color: "#e2e8f0",
            }}
          >
            <span>各大類常態月預算（月薪池）</span>
            <span style={{ fontFamily: "monospace" }}>{fmt(totalFlexMinor, currency)}</span>
          </div>
          {activePoint.categoryFlexItems.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
              {activePoint.categoryFlexItems.map((cat) => (
                <div key={cat.id} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ color: "#cbd5e1", display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <span style={{ width: 6, height: 6, borderRadius: 999, background: cat.color, display: "inline-block" }} />
                    {cat.name}
                  </span>
                  <span style={{ fontFamily: "monospace", color: "#e2e8f0" }}>
                    {fmt(cat.monthMinor, currency)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ color: "var(--muted)" }}>無常態彈性預算</div>
          )}
        </div>

        {/* Col 3: Scheduled / Fixed Bills Due This Month */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              paddingBottom: 4,
              borderBottom: "1px solid rgba(255,255,255,0.08)",
              fontWeight: 700,
              color: "#fcd34d",
            }}
          >
            <span>{activePoint.month} 月預定排程扣款（{activePoint.scheduledBills.length} 筆）</span>
            <span style={{ fontFamily: "monospace" }}>{fmt(totalScheduledMinor, currency)}</span>
          </div>
          {activePoint.scheduledBills.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 165, overflowY: "auto" }}>
              {activePoint.scheduledBills.map((bill) => {
                const pm = POOL_META[bill.pool];
                return (
                  <div key={bill.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                    <div style={{ minWidth: 0, flex: 1, display: "flex", alignItems: "center", gap: 5 }}>
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: "0px 5px",
                          borderRadius: 4,
                          background: pm.bg,
                          border: `1px solid ${pm.border}`,
                          color: pm.color,
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {pm.short}
                      </span>
                      <span
                        style={{
                          color: "#f1f5f9",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={`${bill.parentName} · ${bill.name}`}
                      >
                        {bill.name}
                      </span>
                    </div>
                    <span style={{ fontFamily: "monospace", fontWeight: 600, color: "#e2e8f0", whiteSpace: "nowrap" }}>
                      {fmt(bill.monthMinor, currency)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div style={{ color: "var(--muted)" }}>本月無額外預定排程扣款</div>
          )}
        </div>
      </div>
    </div>
  );
}
