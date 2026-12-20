"use client";

import { useState, useEffect, useRef } from "react";
import { fmt, toMajor } from "@/lib/format";

/** Dual line/area chart for 12-Month Income vs Expense (Dynamic 1:1 Pixel Ratio). */
export function AnnualTrendChart({
  points,
  baseCurrency,
  height = 240,
}: {
  points: { month: string; incomeMinor: bigint; expenseMinor: bigint }[];
  baseCurrency: string;
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(800);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (points.length < 2) {
    return <div className="muted" style={{ padding: 24, textAlign: "center" }}>資料累積不足，尚無法繪製趨勢圖。</div>;
  }

  const W = Math.max(320, containerWidth);
  const H = height;
  const padLeft = 52;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 32;

  const incomeVals = points.map((p) => toMajor(p.incomeMinor, baseCurrency));
  const expenseVals = points.map((p) => toMajor(p.expenseMinor, baseCurrency));

  const allVals = [...incomeVals, ...expenseVals];
  const max = Math.max(...allVals, 1);
  const min = 0;
  const span = max - min || 1;

  const innerW = W - padLeft - padRight;
  const innerH = H - padTop - padBottom;

  const x = (i: number) => padLeft + (innerW * i) / (points.length - 1);
  const y = (v: number) => padTop + innerH - (innerH * (v - min)) / span;

  const incLine = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(incomeVals[i]!)}`).join(" ");
  const incArea = `${incLine} L${x(points.length - 1)},${padTop + innerH} L${x(0)},${padTop + innerH} Z`;

  const expLine = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(expenseVals[i]!)}`).join(" ");
  const expArea = `${expLine} L${x(points.length - 1)},${padTop + innerH} L${x(0)},${padTop + innerH} Z`;

  const formatYTick = (val: number) => {
    if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (val >= 1_000) return `${Math.round(val / 1000)}k`;
    return Math.round(val).toString();
  };

  const hoveredPoint = hoveredIdx !== null ? points[hoveredIdx] : null;

  return (
    <div ref={containerRef} style={{ width: "100%", position: "relative" }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        style={{ display: "block", overflow: "visible" }}
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <linearGradient id="annual-inc-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
          </linearGradient>
          <linearGradient id="annual-exp-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const yPos = padTop + innerH * (1 - ratio);
          const val = min + span * ratio;
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={yPos}
                x2={W - padRight}
                y2={yPos}
                stroke="rgba(255,255,255,0.06)"
                strokeDasharray="3 3"
              />
              <text
                x={padLeft - 8}
                y={yPos + 4}
                fontSize={11}
                fontFamily="system-ui, -apple-system, sans-serif"
                fill="var(--muted)"
                textAnchor="end"
                opacity={0.7}
              >
                {formatYTick(val)}
              </text>
            </g>
          );
        })}

        {/* Income Area & Line */}
        <path d={incArea} fill="url(#annual-inc-grad)" />
        <path d={incLine} fill="none" stroke="#10b981" strokeWidth={2.5} strokeLinejoin="round" />

        {/* Expense Area & Line */}
        <path d={expArea} fill="url(#annual-exp-grad)" />
        <path d={expLine} fill="none" stroke="#f59e0b" strokeWidth={2.5} strokeLinejoin="round" />

        {/* Hover guide line */}
        {hoveredIdx !== null && (
          <line
            x1={x(hoveredIdx)}
            y1={padTop}
            x2={x(hoveredIdx)}
            y2={padTop + innerH}
            stroke="rgba(255, 255, 255, 0.3)"
            strokeDasharray="4 4"
            strokeWidth={1.5}
          />
        )}

        {/* Data points & X Labels */}
        {points.map((p, i) => {
          const isHovered = hoveredIdx === i;
          return (
            <g key={p.month}>
              {/* Invisible interactive hover bar */}
              <rect
                x={x(i) - innerW / (points.length * 2)}
                y={padTop}
                width={innerW / points.length}
                height={innerH + padBottom}
                fill="transparent"
                style={{ cursor: "pointer" }}
                onMouseEnter={() => setHoveredIdx(i)}
              />

              <circle
                cx={x(i)}
                cy={y(incomeVals[i]!)}
                r={isHovered ? 5.5 : 3.5}
                fill="#10b981"
                stroke="#0f172a"
                strokeWidth={isHovered ? 2 : 1}
                style={{ transition: "r 0.15s ease" }}
              />
              <circle
                cx={x(i)}
                cy={y(expenseVals[i]!)}
                r={isHovered ? 5.5 : 3.5}
                fill="#f59e0b"
                stroke="#0f172a"
                strokeWidth={isHovered ? 2 : 1}
                style={{ transition: "r 0.15s ease" }}
              />
              <text
                x={x(i)}
                y={H - 10}
                fontSize={11}
                fontFamily="system-ui, -apple-system, sans-serif"
                fontWeight={isHovered ? 700 : 500}
                fill={isHovered ? "#38bdf8" : "var(--muted)"}
                textAnchor="middle"
              >
                {p.month.includes("-") ? `${Number(p.month.split("-")[1])}月` : p.month}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Interactive Tooltip Card */}
      {hoveredPoint && hoveredIdx !== null && (
        <div
          style={{
            position: "absolute",
            top: 10,
            left: Math.min(Math.max(x(hoveredIdx), 120), W - 120),
            transform: "translateX(-50%)",
            background: "rgba(15, 23, 42, 0.95)",
            backdropFilter: "blur(8px)",
            border: "1px solid rgba(255, 255, 255, 0.15)",
            boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
            borderRadius: 8,
            padding: "8px 14px",
            fontSize: 12,
            pointerEvents: "none",
            zIndex: 10,
            whiteSpace: "nowrap",
            display: "flex",
            flexDirection: "column",
            gap: 4,
          }}
        >
          <div style={{ fontWeight: 700, color: "#f8fafc", borderBottom: "1px solid rgba(255,255,255,0.1)", paddingBottom: 4 }}>
            {hoveredPoint.month.includes("-")
              ? `${hoveredPoint.month.split("-")[0]} 年 ${Number(hoveredPoint.month.split("-")[1])} 月`
              : hoveredPoint.month}
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 14 }}>
            <span style={{ color: "#10b981", fontWeight: 600 }}>每月收入：</span>
            <span style={{ fontFamily: "monospace", color: "#10b981", fontWeight: 600 }}>{fmt(hoveredPoint.incomeMinor, baseCurrency)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 14 }}>
            <span style={{ color: "#f59e0b", fontWeight: 600 }}>每月支出：</span>
            <span style={{ fontFamily: "monospace", color: "#f59e0b", fontWeight: 600 }}>{fmt(hoveredPoint.expenseMinor, baseCurrency)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 14, paddingTop: 3, borderTop: "1px dashed rgba(255,255,255,0.1)" }}>
            <span style={{ color: "var(--muted)" }}>結餘差額：</span>
            <span
              style={{
                fontFamily: "monospace",
                fontWeight: 700,
                color: hoveredPoint.incomeMinor >= hoveredPoint.expenseMinor ? "#38bdf8" : "#f43f5e",
              }}
            >
              {hoveredPoint.incomeMinor >= hoveredPoint.expenseMinor ? "+" : ""}
              {fmt(hoveredPoint.incomeMinor - hoveredPoint.expenseMinor, baseCurrency)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
