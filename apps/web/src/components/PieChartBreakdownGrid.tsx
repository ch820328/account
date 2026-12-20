"use client";

import React, { useState } from "react";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { toMinor, type UnifiedGroup, type UnifiedSubItem } from "./pie-chart-model";

interface PieChartBreakdownGridProps {
  groups: UnifiedGroup[];
  currency: string;
  selectedMonth?: string;
  effectiveIncomeMajor: number;
  expandedParents: Record<string, boolean>;
  hoveredGroupIdx: number | null;
  hoveredSubKey: string | null;
  hasOnSelectCategory: boolean;
  onToggleExpand: (parentName: string) => void;
  onHoverGroup: (gIdx: number | null) => void;
  onHoverSub: (subKey: string | null) => void;
  onSelectCategoryGroup: (g: UnifiedGroup) => void;
  onSelectSubCategory: (g: UnifiedGroup, sub: UnifiedSubItem) => void;
}

export function PieChartBreakdownGrid({
  groups,
  currency,
  selectedMonth,
  effectiveIncomeMajor,
  expandedParents,
  hoveredGroupIdx,
  hoveredSubKey,
  hasOnSelectCategory,
  onToggleExpand,
  onHoverGroup,
  onHoverSub,
  onSelectCategoryGroup,
  onSelectSubCategory,
}: PieChartBreakdownGridProps) {
  const [editingBudgetCatId, setEditingBudgetCatId] = useState<string | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<string>("");

  const utils = trpc.useUtils();
  const setBudgetMutation = trpc.budgets.set.useMutation({
    onSuccess: async () => {
      await utils.budgets.list.invalidate();
      setEditingBudgetCatId(null);
    },
  });

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))",
        gap: 12,
        alignContent: "start",
      }}
    >
      {groups.map((g) => {
        const isParentHovered = hoveredGroupIdx === g.gIdx;
        const isExpanded = expandedParents[g.parentName] ?? false;
        const hasBgt = g.budgetMajor > 0;
        const bgtUsagePct = hasBgt ? (g.parentTotal / g.budgetMajor) * 100 : 0;
        const isOver = hasBgt && g.parentTotal > g.budgetMajor;
        const isEditingThis = editingBudgetCatId && editingBudgetCatId === g.targetCategoryId;

        return (
          <div
            key={g.parentName}
            style={{
              border: isParentHovered
                ? `1px solid ${g.color}`
                : isOver
                ? "1px solid rgba(239, 68, 68, 0.35)"
                : "1px solid var(--border)",
              borderRadius: 10,
              background: isParentHovered ? "rgba(255,255,255,0.05)" : "var(--surface)",
              transition: "all 0.15s ease",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
            onMouseEnter={() => onHoverGroup(g.gIdx)}
            onMouseLeave={() => onHoverGroup(null)}
          >
            {/* Card Header */}
            <div
              style={{
                padding: "10px 14px",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
              onClick={() => {
                if (g.items.length > 1) {
                  onToggleExpand(g.parentName);
                } else {
                  onSelectCategoryGroup(g);
                }
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    minWidth: 0,
                    overflow: "hidden",
                  }}
                  onClick={(e) => {
                    if (hasOnSelectCategory) {
                      e.stopPropagation();
                      onSelectCategoryGroup(g);
                    }
                  }}
                  title={hasOnSelectCategory ? `點擊查看「${g.parentName}」交易明細` : undefined}
                >
                  <span style={{ width: 10, height: 10, borderRadius: 3, background: g.color, flexShrink: 0 }} />
                  <strong style={{ fontSize: 13.5, color: "var(--fg)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    <span style={{ color: "#38bdf8", fontFamily: "monospace", marginRight: 5 }}>
                      {effectiveIncomeMajor > 0 ? ((g.parentTotal / effectiveIncomeMajor) * 100).toFixed(1) : "0.0"}%
                    </span>
                    {g.parentName}
                  </strong>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                  <strong style={{ fontSize: 13, color: isOver ? "#f87171" : "var(--expense)", fontFamily: "monospace", whiteSpace: "nowrap" }}>
                    {fmt(toMinor(g.parentTotal, currency), currency)}
                  </strong>
                  <span
                    style={{ fontSize: 11.5, fontWeight: 700, color: g.color, minWidth: 38, textAlign: "right", whiteSpace: "nowrap" }}
                    title={`占當月總支出 ${g.pct.toFixed(1)}%`}
                  >
                    {g.pct.toFixed(1)}%
                  </span>
                  {g.items.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleExpand(g.parentName);
                      }}
                      style={{
                        background: "none",
                        border: "none",
                        padding: "2px 4px",
                        cursor: "pointer",
                        color: "var(--muted)",
                        fontSize: 10,
                      }}
                      title={isExpanded ? "收合細項" : "展開細項"}
                    >
                      {isExpanded ? "▲" : "▼"}
                    </button>
                  )}
                </div>
              </div>

              {/* Budget Comparison Row & Inline Quick Editor */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: 11,
                  color: "var(--muted)",
                }}
                onClick={(e) => e.stopPropagation()}
              >
                {isEditingThis ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 4, width: "100%" }}>
                    <span>預算 $</span>
                    <input
                      type="number"
                      value={budgetDraft}
                      onChange={(e) => setBudgetDraft(e.target.value)}
                      onKeyDown={async (e) => {
                        if (e.key === "Enter" && g.targetCategoryId) {
                          await setBudgetMutation.mutateAsync({
                            categoryId: g.targetCategoryId,
                            year: Number(selectedMonth?.slice(0, 4)) || undefined,
                            amount: String(Math.max(0, Math.round(Number(budgetDraft) || 0))),
                          });
                        } else if (e.key === "Escape") {
                          setEditingBudgetCatId(null);
                        }
                      }}
                      autoFocus
                      style={{
                        flex: 1,
                        padding: "2px 6px",
                        fontSize: 11.5,
                        fontFamily: "monospace",
                        borderRadius: 4,
                        background: "rgba(0,0,0,0.5)",
                        border: "1px solid var(--accent)",
                        color: "var(--fg)",
                      }}
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 6px", fontSize: 10.5 }}
                      onClick={async () => {
                        if (g.targetCategoryId) {
                          await setBudgetMutation.mutateAsync({
                            categoryId: g.targetCategoryId,
                            year: Number(selectedMonth?.slice(0, 4)) || undefined,
                            amount: String(Math.max(0, Math.round(Number(budgetDraft) || 0))),
                          });
                        }
                      }}
                    >
                      存
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 5px", fontSize: 10.5 }}
                      onClick={() => setEditingBudgetCatId(null)}
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <>
                    <span style={{ fontFamily: "monospace" }}>
                      預算:{" "}
                      {hasBgt ? (
                        <strong style={{ color: isOver ? "#fca5a5" : "#cbd5e1" }}>
                          {fmt(toMinor(g.budgetMajor, currency), currency)} ({bgtUsagePct.toFixed(0)}%)
                        </strong>
                      ) : (
                        "未設定"
                      )}
                    </span>
                    {g.targetCategoryId && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBudgetCatId(g.targetCategoryId!);
                          setBudgetDraft(String(Math.round(g.budgetMajor)));
                        }}
                        style={{
                          background: "none",
                          border: "none",
                          color: "#a5b4fc",
                          cursor: "pointer",
                          fontSize: 11,
                          padding: "1px 4px",
                        }}
                        title="快速修改此大類每月預算"
                      >
                        改預算
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Progress Bar */}
              <div style={{ height: 4, width: "100%", background: "rgba(255,255,255,0.06)", borderRadius: 2, overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${Math.min(100, hasBgt ? bgtUsagePct : g.pct)}%`,
                    background: hasBgt
                      ? isOver
                        ? "#ef4444"
                        : bgtUsagePct >= 85
                        ? "#f59e0b"
                        : "#10b981"
                      : g.color,
                    transition: "width 0.3s ease",
                  }}
                />
              </div>
            </div>

            {/* Sub-items List */}
            {isExpanded && g.items.length > 0 && (
              <div
                style={{
                  padding: "8px 12px 10px",
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                  background: "rgba(0,0,0,0.2)",
                  borderTop: "1px solid rgba(255,255,255,0.04)",
                }}
              >
                {g.items.map((sub) => {
                  const isSubHovered = hoveredSubKey === sub.key;
                  const subHasBgt = sub.budgetMajor > 0;
                  const subBgtPct = subHasBgt ? (sub.numVal / sub.budgetMajor) * 100 : 0;
                  const subOver = subHasBgt && sub.numVal > sub.budgetMajor;

                  return (
                    <div
                      key={sub.name}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "5px 8px",
                        borderRadius: 6,
                        background: isSubHovered ? "rgba(255,255,255,0.08)" : "transparent",
                        cursor: hasOnSelectCategory ? "pointer" : "default",
                      }}
                      onClick={(e) => {
                        if (hasOnSelectCategory) {
                          e.stopPropagation();
                          onSelectSubCategory(g, sub);
                        }
                      }}
                      onMouseEnter={() => {
                        onHoverGroup(g.gIdx);
                        onHoverSub(sub.key);
                      }}
                      onMouseLeave={() => {
                        onHoverGroup(null);
                        onHoverSub(null);
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 7, overflow: "hidden" }}>
                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: sub.color, flexShrink: 0 }} />
                        <span style={{ fontSize: 12, color: isSubHovered ? "var(--fg)" : "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {sub.name}
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0, fontFamily: "monospace" }}>
                        <span style={{ fontSize: 12, color: subOver ? "#fca5a5" : "var(--fg)" }}>
                          {fmt(toMinor(sub.numVal, currency), currency)}
                        </span>
                        <span style={{ fontSize: 11, color: subHasBgt ? (subOver ? "#f87171" : "#6ee7b7") : "var(--muted)", minWidth: 38, textAlign: "right" }}>
                          ({subHasBgt ? `${subBgtPct.toFixed(0)}%` : `${sub.subPctOfParent.toFixed(0)}%`})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
