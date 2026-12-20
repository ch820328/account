"use client";

import React, { useState } from "react";
import { DonutChart, type DonutSegment } from "@/components/Charts";

export interface DonutBreakdownSubItem {
  key: string;
  label: string;
  badgeText?: string;
  secondaryBadgeText?: string;
  monthlyText?: string;
  amountText: string;
  pctText?: string;
  pctTitle?: string;
  barPct: number;
  onClick?: () => void;
}

export interface DonutBreakdownRow {
  key: string;
  /** Index into `segments` for bidirectional hover highlight with DonutChart */
  segmentIndex: number;
  rankLabel?: string;
  label: string;
  subLabel?: string;
  color: string;
  colorShape?: "circle" | "square";
  monthlyText?: string;
  amountText: string;
  amountColor?: string;
  pct: number;
  /** Relative width 0..100 for the proportional bar (defaults to `pct`) */
  barPct?: number;
  subItems?: DonutBreakdownSubItem[];
  onClick?: () => void;
}

export interface DonutBreakdownPanelProps {
  segments: DonutSegment[];
  rows: DonutBreakdownRow[];
  centerLabel: string;
  centerValue: string;
  donutSize?: number;
  chartTitle?: string;
  chartFooter?: React.ReactNode;
  listTitle?: string;
  listSubtitle?: string;
  maxListHeight?: number;
  alignItems?: "start" | "center";
  expandedKeys?: Record<string, boolean>;
  onToggleExpand?: (key: string) => void;
  hoveredIdx?: number | null;
  onHoverChange?: (idx: number | null) => void;
}

/**
 * Shared 2-column Donut Chart + synchronized interactive Ranking / Expandable Breakdown panel,
 * reused across Annual Reports and the Master Budget Matrix pie view.
 */
export function DonutBreakdownPanel({
  segments,
  rows,
  centerLabel,
  centerValue,
  donutSize = 240,
  chartTitle,
  chartFooter,
  listTitle,
  listSubtitle,
  maxListHeight = 400,
  alignItems = "start",
  expandedKeys: controlledExpanded,
  onToggleExpand,
  hoveredIdx: controlledHovered,
  onHoverChange,
}: DonutBreakdownPanelProps) {
  const [internalHovered, setInternalHovered] = useState<number | null>(null);
  const [internalExpanded, setInternalExpanded] = useState<Record<string, boolean>>({});

  const hoveredIdx = controlledHovered !== undefined ? controlledHovered : internalHovered;
  const setHover = (idx: number | null) => {
    if (controlledHovered === undefined) setInternalHovered(idx);
    onHoverChange?.(idx);
  };

  const expandedMap = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;
  const toggleExpand = (key: string) => {
    if (onToggleExpand) {
      onToggleExpand(key);
    } else {
      setInternalExpanded((prev) => ({ ...prev, [key]: !prev[key] }));
    }
  };

  return (
    <div className="reports-category-grid" style={{ alignItems }}>
      {/* Left Column: Donut Chart */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          padding: "20px 18px",
          background: "rgba(0, 0, 0, 0.2)",
          borderRadius: 12,
          border: "1px solid rgba(255, 255, 255, 0.06)",
        }}
      >
        {chartTitle && (
          <div
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: "var(--muted)",
              marginBottom: 16,
              alignSelf: "flex-start",
            }}
          >
            {chartTitle}
          </div>
        )}
        <DonutChart
          size={donutSize}
          segments={segments}
          centerLabel={centerLabel}
          centerValue={centerValue}
          externalHoveredIdx={hoveredIdx}
          onHoverChange={setHover}
        />
        {chartFooter}
      </div>

      {/* Right Column: Interactive Ranked Breakdown List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        {(listTitle || listSubtitle) && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--muted)" }}>{listTitle}</span>
            {listSubtitle && (
              <span style={{ fontSize: 11, color: "var(--muted)" }}>{listSubtitle}</span>
            )}
          </div>
        )}

        <div
          className="custom-scrollbar"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: maxListHeight,
            overflowY: "auto",
            paddingRight: 6,
          }}
        >
          {rows.map((row) => {
            const isHovered = hoveredIdx === row.segmentIndex;
            const hasSubItems = Boolean(row.subItems && row.subItems.length > 0);
            const isExpandable = Boolean(row.subItems && row.subItems.length > 1);
            const isExpanded = isExpandable && Boolean(expandedMap[row.key]);
            const barWidth = row.barPct !== undefined ? row.barPct : Math.min(100, Math.max(2, row.pct));

            return (
              <div
                key={row.key}
                style={{
                  borderRadius: 8,
                  background: isHovered ? "rgba(255, 255, 255, 0.06)" : "rgba(255, 255, 255, 0.02)",
                  border: isHovered
                    ? `1px solid ${row.color}`
                    : "1px solid rgba(255, 255, 255, 0.06)",
                  transition: "all 0.15s ease",
                }}
                onMouseEnter={() => setHover(row.segmentIndex)}
                onMouseLeave={() => setHover(null)}
              >
                <div
                  onClick={() => {
                    if (isExpandable) {
                      toggleExpand(row.key);
                    } else if (row.onClick) {
                      row.onClick();
                    }
                  }}
                  style={{
                    padding: "9px 12px",
                    cursor: isExpandable || row.onClick ? "pointer" : "default",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 5,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                      {row.rankLabel && (
                        <span
                          style={{
                            fontSize: 12,
                            width: 22,
                            textAlign: "center",
                            fontWeight: 700,
                            color: "var(--muted)",
                          }}
                        >
                          {row.rankLabel}
                        </span>
                      )}
                      <span
                        style={{
                          width: row.colorShape === "square" ? 10 : 8,
                          height: row.colorShape === "square" ? 10 : 8,
                          borderRadius: row.colorShape === "square" ? 3 : "50%",
                          background: row.color,
                          flexShrink: 0,
                          boxShadow: isHovered ? `0 0 6px ${row.color}` : undefined,
                        }}
                      />
                      <span style={{ fontSize: 13.5, fontWeight: 700, color: isHovered ? "#f8fafc" : "var(--fg)" }}>
                        {row.label}
                      </span>
                      {row.subLabel && (
                        <span style={{ fontSize: 11, color: "var(--muted)" }}>{row.subLabel}</span>
                      )}
                      {isExpandable && row.subItems && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: "rgba(255,255,255,0.06)",
                            color: "var(--muted)",
                          }}
                        >
                          {row.subItems.length} 項 {isExpanded ? "▴" : "▾"}
                        </span>
                      )}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      {row.monthlyText && (
                        <span style={{ fontSize: 11.5, color: "var(--muted)" }}>{row.monthlyText}</span>
                      )}
                      <span
                        style={{
                          fontSize: 13.5,
                          fontWeight: 700,
                          fontFamily: "monospace",
                          color: row.amountColor ?? "var(--fg)",
                        }}
                      >
                        {row.amountText}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "rgba(255, 255, 255, 0.06)",
                          color: row.color,
                          fontFamily: "monospace",
                          fontWeight: 700,
                          minWidth: 46,
                          textAlign: "right",
                        }}
                      >
                        {row.pct.toFixed(1)}%
                      </span>
                    </div>
                  </div>

                  <div className="bar-track" style={{ height: 5, borderRadius: 3 }}>
                    <div
                      className="bar-fill"
                      style={{
                        width: `${barWidth}%`,
                        background: row.color,
                        borderRadius: 3,
                      }}
                    />
                  </div>
                </div>

                {hasSubItems && isExpanded && row.subItems && (
                  <div
                    style={{
                      padding: "6px 12px 10px 32px",
                      borderTop: "1px dashed rgba(255,255,255,0.08)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      background: "rgba(0,0,0,0.18)",
                      borderBottomLeftRadius: 8,
                      borderBottomRightRadius: 8,
                    }}
                  >
                    {row.subItems.map((sub) => (
                      <div
                        key={sub.key}
                        onClick={sub.onClick}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: 3,
                          cursor: sub.onClick ? "pointer" : "default",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 8,
                            fontSize: 12,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            <span style={{ color: "#e2e8f0", fontWeight: 500 }}>└ {sub.label}</span>
                            {sub.badgeText && (
                              <span style={{ fontSize: 10.5, color: "var(--muted)" }}>{sub.badgeText}</span>
                            )}
                            {sub.secondaryBadgeText && (
                              <span
                                style={{
                                  fontSize: 10,
                                  padding: "0 5px",
                                  borderRadius: 4,
                                  background: "rgba(168, 85, 247, 0.16)",
                                  color: "#d8b4fe",
                                }}
                              >
                                {sub.secondaryBadgeText}
                              </span>
                            )}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: 10, fontFamily: "monospace" }}>
                            {sub.monthlyText && (
                              <span style={{ fontSize: 11, color: "var(--muted)" }}>{sub.monthlyText}</span>
                            )}
                            <span style={{ fontWeight: 700, color: "#f8fafc" }}>{sub.amountText}</span>
                            {sub.pctText && (
                              <span
                                style={{
                                  fontSize: 10.5,
                                  color: "#94a3b8",
                                  minWidth: 42,
                                  textAlign: "right",
                                }}
                                title={sub.pctTitle}
                              >
                                {sub.pctText}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="bar-track" style={{ height: 3, borderRadius: 2 }}>
                          <div
                            className="bar-fill"
                            style={{
                              width: `${Math.min(100, Math.max(1, sub.barPct))}%`,
                              background: row.color,
                              opacity: 0.7,
                              borderRadius: 2,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
