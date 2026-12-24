"use client";

import React, { useMemo, useState } from "react";
import { fmt, fmtCompact } from "@/lib/format";
import { buildHorizontalStepPath } from "@/lib/charts";

export interface CategoryMonthlySchedulePoint {
  month: number;
  knownScheduledMinor: bigint;
  knownItems: { name: string; amountMinor: bigint }[];
  actualMinor: bigint;
  actualSubItems?: { name: string; amountMinor: bigint }[];
}

export interface CategoryMonthlyStepChartProps {
  targetYear: number;
  currency: string;
  color: string;
  annualBudgetMinor: bigint;
  monthlyFlexMinor?: bigint;
  /** Optional custom per-month allocation array (length 12, index 0 = Jan); defaults to flat annual/12. */
  monthlyAllocations?: bigint[];
  /** Optional per-month inflow source ("salary" | "bonus" | "stock") for color-coded inflow bars. */
  monthlySources?: ("salary" | "bonus" | "stock")[];
  monthlySchedule: CategoryMonthlySchedulePoint[];
  defaultMonth?: number;
}

export function CategoryMonthlyStepChart({
  targetYear,
  currency,
  color,
  annualBudgetMinor,
  monthlyFlexMinor = 0n,
  monthlyAllocations,
  monthlySources,
  monthlySchedule,
  defaultMonth = 1,
}: CategoryMonthlyStepChartProps) {
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [pinnedMonth, setPinnedMonth] = useState<number>(defaultMonth);
  const activeMonth = hoveredMonth ?? pinnedMonth;

  const points = useMemo(() => {
    const fallbackMonthlyAdd = annualBudgetMinor > 0n ? (annualBudgetMinor + 6n) / 12n : 0n;
    let running = 0n;
    let ytdCommitted = 0n;
    return monthlySchedule.map((ms) => {
      const monthlyAddMinor =
        monthlyAllocations && monthlyAllocations[ms.month - 1] !== undefined
          ? monthlyAllocations[ms.month - 1]!
          : fallbackMonthlyAdd;
      const source = monthlySources?.[ms.month - 1] ?? "salary";
      const hasActual = ms.actualMinor > 0n;
      const effectiveOutMinor = hasActual ? ms.actualMinor : ms.knownScheduledMinor;
      running += monthlyAddMinor - effectiveOutMinor;
      ytdCommitted += effectiveOutMinor;
      const isNeg = running < 0n;
      const isPreSpending = isNeg && annualBudgetMinor > 0n && ytdCommitted <= annualBudgetMinor;
      return {
        ...ms,
        source,
        hasActual,
        monthlyAddMinor,
        effectiveOutMinor,
        balMinor: running,
        isNeg,
        isPreSpending,
      };
    });
  }, [annualBudgetMinor, monthlyAllocations, monthlySources, monthlySchedule]);

  const activePoint = points.find((p) => p.month === activeMonth) ?? points[0];

  const layout = useMemo(() => {
    const W = 460;
    const H = 114;
    const padL = 42;
    const padR = 14;
    const padT = 12;
    const padB = 22;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const step = plotW / 12;
    const xs = points.map((_, i) => padL + step * i + step / 2);

    const vals = points.map((p) => Number(p.balMinor) / 100);
    const outVals = points.map((p) => Number(p.effectiveOutMinor) / 100);
    const maxOut = Math.max(...outVals, 1);
    const rawMax = Math.max(...vals, maxOut * 0.45, 1000);
    const rawMin = Math.min(...vals, 0);
    const maxV = rawMax * 1.15;
    const minV = rawMin < 0 ? rawMin * 1.18 : 0;
    const span = maxV - minV || 1;
    const yOf = (v: number) => padT + plotH - ((v - minV) / span) * plotH;
    const baseY = yOf(0);
    const maxBarH = Math.max(16, (baseY - padT) * 0.52);

    const linePath = buildHorizontalStepPath(vals, padL, step, yOf);
    const areaPath = linePath ? `${linePath} V ${baseY.toFixed(1)} H ${padL.toFixed(1)} Z` : "";

    const ticks = rawMin < 0 ? [rawMin, 0, rawMax] : [0, rawMax / 2, rawMax];

    return { W, H, padL, padR, padT, padB, plotW, plotH, step, xs, vals, outVals, maxOut, maxBarH, baseY, yOf, linePath, areaPath, ticks };
  }, [points]);

  const rawUid = React.useId();
  if (!activePoint || points.length === 0) return null;

  const gradId = `catStepGrad_${rawUid.replace(/[^a-zA-Z0-9_-]/g, "")}`;

  return (
    <div
      style={{
        padding: "8px 10px",
        borderRadius: 8,
        background: "rgba(0, 0, 0, 0.24)",
        border: "1px solid rgba(255, 255, 255, 0.06)",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      {/* Compact Active Month Readout */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 6,
          fontSize: 10.5,
          fontFamily: "monospace",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <strong style={{ color: "#e2e8f0", fontFamily: "sans-serif" }}>
            {targetYear}/{String(activePoint.month).padStart(2, "0")}
          </strong>
          <span
            style={{
              color:
                activePoint.source === "bonus"
                  ? "#fde68a"
                  : activePoint.source === "stock"
                    ? "#7dd3fc"
                    : "var(--muted)",
            }}
          >
            {activePoint.source === "bonus" ? "獎金" : activePoint.source === "stock" ? "GSU" : "月薪"}撥入 +
            {fmtCompact(activePoint.monthlyAddMinor)}
          </span>
          {activePoint.hasActual ? (
            <span style={{ color: "#34d399" }}>實支 −{fmtCompact(activePoint.actualMinor)}</span>
          ) : activePoint.knownScheduledMinor > 0n ? (
            <span style={{ color: "#fbbf24" }}>預排 −{fmtCompact(activePoint.knownScheduledMinor)}</span>
          ) : (
            <span style={{ color: "#64748b" }}>無預排支出</span>
          )}
        </div>
        <span
          style={{
            fontWeight: 800,
            color: activePoint.isNeg
              ? activePoint.isPreSpending
                ? "#fbbf24"
                : "#f87171"
              : "#34d399",
          }}
        >
          {activePoint.isNeg
            ? activePoint.isPreSpending
              ? `🟡 預支 ${fmtCompact(activePoint.balMinor)}`
              : `⚠ 超支 ${fmtCompact(activePoint.balMinor)}`
            : `水位 +${fmtCompact(activePoint.balMinor)}`}
        </span>
      </div>

      {/* Mini 12-Month Step Chart SVG */}
      <svg
        viewBox={`0 0 ${layout.W} ${layout.H}`}
        style={{ width: "100%", height: "auto", display: "block", userSelect: "none" }}
        onMouseLeave={() => setHoveredMonth(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.3" />
            <stop offset="100%" stopColor={color} stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {/* Grid ticks */}
        {layout.ticks.map((v, ti) => {
          const y = layout.yOf(v);
          const isZero = Math.abs(v) < 1;
          const absV = Math.abs(v);
          const label = isZero
            ? "0"
            : absV >= 10000
              ? `${v < 0 ? "-" : ""}${(absV / 10000).toFixed(absV >= 100000 ? 0 : 1)}萬`
              : `${v < 0 ? "-" : ""}${Math.round(absV / 1000)}k`;
          return (
            <g key={`tk-${ti}`}>
              <line
                x1={layout.padL}
                x2={layout.W - layout.padR}
                y1={y}
                y2={y}
                stroke={isZero ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.07)"}
                strokeWidth={isZero ? 1 : 0.8}
                strokeDasharray={isZero ? undefined : "2 3"}
              />
              <text
                x={layout.padL - 5}
                y={y + 3}
                textAnchor="end"
                fill={isZero ? "#cbd5e1" : "#64748b"}
                fontSize={9}
                fontFamily="monospace"
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* Monthly Outflow Bars (Actual vs Scheduled+Flex) */}
        {points.map((pt, i) => {
          const outV = layout.outVals[i]!;
          if (outV <= 0) return null;
          const barW = Math.max(8, layout.step * 0.44);
          const barH = Math.max(3, (outV / layout.maxOut) * layout.maxBarH);
          const bx = layout.xs[i]! - barW / 2;
          const by = layout.baseY - barH;
          const barFill = color;
          return (
            <rect
              key={`bar-${pt.month}`}
              x={bx}
              y={by}
              width={barW}
              height={barH}
              rx={2}
              fill={barFill}
              fillOpacity={pt.month === activeMonth ? 0.6 : pt.hasActual ? 0.42 : 0.28}
              stroke={pt.hasActual ? undefined : color}
              strokeOpacity={pt.hasActual ? undefined : 0.65}
              strokeWidth={pt.hasActual ? undefined : 0.8}
              strokeDasharray={pt.hasActual ? undefined : "2 1.5"}
              style={{ pointerEvents: "none" }}
            />
          );
        })}

        {/* Area & Step Line */}
        <path d={layout.areaPath} fill={`url(#${gradId})`} style={{ pointerEvents: "none" }} />
        <path
          d={layout.linePath}
          fill="none"
          stroke={color}
          strokeWidth={2}
          style={{ pointerEvents: "none" }}
        />

        {/* Interactive Month Columns */}
        {points.map((pt, i) => {
          const cx = layout.xs[i]!;
          const cy = layout.yOf(layout.vals[i]!);
          const isAct = pt.month === activeMonth;
          const hasSpike = pt.knownScheduledMinor > 0n;
          const dotColor = pt.isNeg
            ? pt.isPreSpending
              ? "#f59e0b"
              : "#f43f5e"
            : pt.source === "bonus"
              ? "#f59e0b"
              : pt.source === "stock"
                ? "#38bdf8"
                : color;
          return (
            <g key={pt.month}>
              <rect
                x={layout.padL + layout.step * i}
                y={layout.padT}
                width={layout.step}
                height={layout.plotH}
                fill={isAct ? "rgba(255, 255, 255, 0.06)" : "transparent"}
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
                  stroke="rgba(255, 255, 255, 0.22)"
                  strokeDasharray="2 2"
                  style={{ pointerEvents: "none" }}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isAct ? 3.8 : hasSpike || pt.isNeg ? 3 : 2.2}
                fill={dotColor}
                stroke="#0f172a"
                strokeWidth={1.2}
                style={{ pointerEvents: "none" }}
              />
              <text
                x={cx}
                y={layout.H - 6}
                textAnchor="middle"
                fontSize={9}
                fontWeight={isAct || hasSpike || pt.isNeg ? 700 : 500}
                fill={isAct ? "#f8fafc" : pt.isNeg ? "#fbbf24" : hasSpike ? "#fcd34d" : "#64748b"}
                style={{ cursor: "pointer" }}
                onMouseEnter={() => setHoveredMonth(pt.month)}
                onClick={() => setPinnedMonth(pt.month)}
              >
                {pt.month}月
              </text>
            </g>
          );
        })}
      </svg>

      {/* Active Month Detail Pills (Scheduled items or Actual sub-items) */}
      {(activePoint.knownItems.length > 0 || (activePoint.actualSubItems && activePoint.actualSubItems.length > 0)) && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 5,
            fontSize: 10,
            color: "var(--muted)",
            borderTop: "1px dashed rgba(255,255,255,0.06)",
            paddingTop: 5,
          }}
        >
          {activePoint.knownItems.map((ki, idx) => (
            <span
              key={`ki-${idx}`}
              style={{
                padding: "1px 6px",
                borderRadius: 4,
                background: "rgba(245, 158, 11, 0.12)",
                color: "#fcd34d",
                fontFamily: "monospace",
              }}
            >
              ⏳ {ki.name} {fmt(ki.amountMinor, currency)}
            </span>
          ))}
          {(activePoint.actualSubItems ?? []).map((si, idx) => (
            <span
              key={`si-${idx}`}
              style={{
                padding: "1px 6px",
                borderRadius: 4,
                background: "rgba(16, 185, 129, 0.12)",
                color: "#6ee7b7",
                fontFamily: "monospace",
              }}
            >
              ✓ {si.name} {fmt(si.amountMinor, currency)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
