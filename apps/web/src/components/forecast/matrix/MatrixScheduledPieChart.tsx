"use client";

import React, { useMemo, useState } from "react";
import { resolveAnnualBudgetBaseAmounts } from "@acc/core/category-envelopes";
import { type DonutSegment } from "@/components/Charts";
import { DonutBreakdownPanel, type DonutBreakdownRow } from "@/components/DonutBreakdownPanel";
import { REPORT_CATEGORY_PALETTE } from "@/lib/charts";
import { formatTwd } from "@/lib/format";
import type { BudgetItem } from "../types";
import { parseMonthsList } from "../MonthSelector";

type ScopeMode = "all" | "fixed_only";
type GroupMode = "category" | "item" | "funding";

interface PieGroupItem {
  id: string;
  name: string;
  icon: string | null;
  annualTwd: number;
  allocationType: "fixed_months" | "rolling";
  fundingSource: "salary" | "bonus" | "stock";
  monthsLabel: string;
  categoryLabel: string;
  rawItem: BudgetItem;
}

interface PieGroup {
  key: string;
  label: string;
  totalTwd: number;
  color: string;
  items: PieGroupItem[];
}

interface MatrixScheduledPieChartProps {
  targetYear: number;
  budgetItems: BudgetItem[];
  onStartEdit?: (item: BudgetItem) => void;
}

const FUNDING_LABELS: Record<"salary" | "bonus" | "stock", string> = {
  salary: "薪水池",
  bonus: "獎金池",
  stock: "股票池",
};

const FUNDING_COLORS: Record<"salary" | "bonus" | "stock", string> = {
  salary: "#38bdf8",
  bonus: "#f59e0b",
  stock: "#a855f7",
};

function formatMonthsSummary(item: BudgetItem): string {
  if (item.allocationType !== "fixed_months") return "每月均攤";
  const months =
    item.targetMonthsList && item.targetMonthsList.length > 0
      ? item.targetMonthsList
      : parseMonthsList(item.targetMonths || "");
  if (months.length === 0) return "未排程";
  if (months.length === 12) return "1–12月";
  if (months.length <= 3) return `${months.join(",")}月`;
  return `${months[0]}–${months[months.length - 1]}月 (${months.length}期)`;
}

export function MatrixScheduledPieChart({
  targetYear,
  budgetItems,
  onStartEdit,
}: MatrixScheduledPieChartProps) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [scopeMode, setScopeMode] = useState<ScopeMode>("all");
  const [groupMode, setGroupMode] = useState<GroupMode>("category");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const filteredItems = useMemo(() => {
    const base =
      scopeMode === "fixed_only"
        ? budgetItems.filter((b) => b.allocationType === "fixed_months")
        : budgetItems;
    return base.filter((b) => resolveAnnualBudgetBaseAmounts(b).annualBaseMajor > 0);
  }, [budgetItems, scopeMode]);

  const fixedCount = useMemo(
    () =>
      budgetItems.filter(
        (b) => b.allocationType === "fixed_months" && resolveAnnualBudgetBaseAmounts(b).annualBaseMajor > 0,
      ).length,
    [budgetItems],
  );

  const { groups, grandTotalTwd } = useMemo(() => {
    const normalized: PieGroupItem[] = filteredItems.map((b) => {
      const parent = b.parentCategoryName?.trim();
      const sub = b.categoryName?.trim();
      return {
        id: b.id,
        name: b.name,
        icon: b.icon,
        annualTwd: resolveAnnualBudgetBaseAmounts(b).annualBaseMajor,
        allocationType: b.allocationType,
        fundingSource: b.fundingSource ?? "salary",
        monthsLabel: formatMonthsSummary(b),
        categoryLabel: parent || sub || "未分類",
        rawItem: b,
      };
    });

    const total = normalized.reduce((sum, it) => sum + it.annualTwd, 0);

    if (groupMode === "funding") {
      const map = new Map<"salary" | "bonus" | "stock", PieGroupItem[]>();
      for (const it of normalized) {
        const list = map.get(it.fundingSource) ?? [];
        list.push(it);
        map.set(it.fundingSource, list);
      }
      const result: PieGroup[] = Array.from(map.entries())
        .map(([pool, items]) => {
          const sorted = [...items].sort((a, b) => b.annualTwd - a.annualTwd);
          return {
            key: pool,
            label: FUNDING_LABELS[pool],
            totalTwd: sorted.reduce((s, x) => s + x.annualTwd, 0),
            color: FUNDING_COLORS[pool],
            items: sorted,
          };
        })
        .sort((a, b) => b.totalTwd - a.totalTwd);
      return { groups: result, grandTotalTwd: total };
    }

    if (groupMode === "item") {
      const sorted = [...normalized].sort((a, b) => b.annualTwd - a.annualTwd);
      const topLimit = 8;
      const head = sorted.slice(0, topLimit);
      const tail = sorted.slice(topLimit);

      const result: PieGroup[] = head.map((it, idx) => ({
        key: it.id,
        label: it.name,
        totalTwd: it.annualTwd,
        color: REPORT_CATEGORY_PALETTE[idx % REPORT_CATEGORY_PALETTE.length]!,
        items: [it],
      }));

      if (tail.length > 0) {
        result.push({
          key: "__others__",
          label: `其他預定項目 (${tail.length} 項)`,
          totalTwd: tail.reduce((s, x) => s + x.annualTwd, 0),
          color: "#64748b",
          items: tail,
        });
      }
      return { groups: result, grandTotalTwd: total };
    }

    const catMap = new Map<string, PieGroupItem[]>();
    for (const it of normalized) {
      const list = catMap.get(it.categoryLabel) ?? [];
      list.push(it);
      catMap.set(it.categoryLabel, list);
    }

    const sortedCats = Array.from(catMap.entries())
      .map(([cat, items]) => {
        const sortedItems = [...items].sort((a, b) => b.annualTwd - a.annualTwd);
        return {
          key: cat,
          label: cat,
          totalTwd: sortedItems.reduce((s, x) => s + x.annualTwd, 0),
          items: sortedItems,
        };
      })
      .sort((a, b) => b.totalTwd - a.totalTwd);

    const maxSlices = 9;
    const primary = sortedCats.slice(0, maxSlices);
    const overflow = sortedCats.slice(maxSlices);

    const result: PieGroup[] = primary.map((g, idx) => ({
      ...g,
      color: REPORT_CATEGORY_PALETTE[idx % REPORT_CATEGORY_PALETTE.length]!,
    }));

    if (overflow.length > 0) {
      const mergedItems = overflow.flatMap((o) => o.items).sort((a, b) => b.annualTwd - a.annualTwd);
      result.push({
        key: "__cat_others__",
        label: `其他分類 (${overflow.length} 類)`,
        totalTwd: mergedItems.reduce((s, x) => s + x.annualTwd, 0),
        color: "#64748b",
        items: mergedItems,
      });
    }

    return { groups: result, grandTotalTwd: total };
  }, [filteredItems, groupMode]);

  const segments: DonutSegment[] = useMemo(
    () =>
      groups.map((g) => ({
        label: g.label,
        value: g.totalTwd,
        color: g.color,
        formattedValue: formatTwd(g.totalTwd),
      })),
    [groups],
  );

  const rows: DonutBreakdownRow[] = useMemo(
    () =>
      groups.map((g, idx) => {
        const pct = grandTotalTwd > 0 ? (g.totalTwd / grandTotalTwd) * 100 : 0;
        const single = g.items.length === 1 ? g.items[0] : undefined;
        return {
          key: g.key,
          segmentIndex: idx,
          label: g.label,
          subLabel: single ? `(${single.monthsLabel})` : undefined,
          color: g.color,
          colorShape: "square",
          monthlyText: `月均 ${formatTwd(g.totalTwd / 12)}`,
          amountText: formatTwd(g.totalTwd),
          pct,
          onClick: single && onStartEdit ? () => onStartEdit(single.rawItem) : undefined,
          subItems:
            g.items.length > 1
              ? g.items.map((item) => {
                  const subPctOfGroup = g.totalTwd > 0 ? (item.annualTwd / g.totalTwd) * 100 : 0;
                  const subPctOfTotal = grandTotalTwd > 0 ? (item.annualTwd / grandTotalTwd) * 100 : 0;
                  return {
                    key: item.id,
                    label: `${item.icon ? `${item.icon} ` : ""}${item.name}`,
                    badgeText: item.monthsLabel,
                    secondaryBadgeText:
                      item.fundingSource !== "salary" ? FUNDING_LABELS[item.fundingSource] : undefined,
                    amountText: formatTwd(item.annualTwd),
                    pctText: `${subPctOfTotal.toFixed(1)}%`,
                    barPct: subPctOfGroup,
                    onClick: onStartEdit ? () => onStartEdit(item.rawItem) : undefined,
                  };
                })
              : undefined,
        };
      }),
    [groups, grandTotalTwd, onStartEdit],
  );

  if (budgetItems.length === 0) return null;

  const monthlyAvgTwd = Math.round(grandTotalTwd / 12);

  return (
    <div
      style={{
        marginBottom: 20,
        padding: "16px 18px",
        borderRadius: 12,
        background: "rgba(255, 255, 255, 0.02)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
      }}
    >
      {/* Header & Controls */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: isCollapsed ? 0 : 16,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--fg)" }}>
            {targetYear} 年度預定開銷結構分佈
          </span>
          <span
            style={{
              fontSize: 11.5,
              padding: "2px 8px",
              borderRadius: 999,
              background: "rgba(56, 189, 248, 0.12)",
              color: "#7dd3fc",
              fontFamily: "monospace",
              fontWeight: 600,
            }}
          >
            年合計 {formatTwd(grandTotalTwd)} · 月均 {formatTwd(monthlyAvgTwd)}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {!isCollapsed && (
            <>
              <div
                style={{
                  display: "inline-flex",
                  borderRadius: 8,
                  padding: 2,
                  background: "rgba(0, 0, 0, 0.25)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                }}
              >
                {(
                  [
                    { id: "all", label: `全部排程 (${budgetItems.length})` },
                    { id: "fixed_only", label: `僅固定開銷 (${fixedCount})` },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setScopeMode(opt.id);
                      setHoveredIdx(null);
                    }}
                    style={{
                      fontSize: 11.5,
                      padding: "4px 9px",
                      borderRadius: 6,
                      border: "none",
                      cursor: "pointer",
                      fontWeight: scopeMode === opt.id ? 700 : 500,
                      background: scopeMode === opt.id ? "rgba(56, 189, 248, 0.2)" : "transparent",
                      color: scopeMode === opt.id ? "#e0f2fe" : "var(--muted)",
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div
                style={{
                  display: "inline-flex",
                  borderRadius: 8,
                  padding: 2,
                  background: "rgba(0, 0, 0, 0.25)",
                  border: "1px solid rgba(255, 255, 255, 0.08)",
                }}
              >
                {(
                  [
                    { id: "category", label: "依大類" },
                    { id: "item", label: "依項目" },
                    { id: "funding", label: "依資金池" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setGroupMode(opt.id);
                      setHoveredIdx(null);
                    }}
                    style={{
                      fontSize: 11.5,
                      padding: "4px 9px",
                      borderRadius: 6,
                      border: "none",
                      cursor: "pointer",
                      fontWeight: groupMode === opt.id ? 700 : 500,
                      background: groupMode === opt.id ? "rgba(245, 158, 11, 0.22)" : "transparent",
                      color: groupMode === opt.id ? "#fde68a" : "var(--muted)",
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}

          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            style={{
              fontSize: 11.5,
              padding: "4px 10px",
              borderRadius: 6,
              border: "1px solid rgba(255, 255, 255, 0.12)",
              background: "rgba(255, 255, 255, 0.04)",
              color: "var(--muted)",
              cursor: "pointer",
            }}
          >
            {isCollapsed ? "展開圓餅圖 ▾" : "收合圖表 ▴"}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <DonutBreakdownPanel
          segments={segments}
          rows={rows}
          donutSize={228}
          centerLabel={scopeMode === "fixed_only" ? "固定開銷年額" : "預定開銷年額"}
          centerValue={formatTwd(grandTotalTwd)}
          maxListHeight={330}
          alignItems="center"
          hoveredIdx={hoveredIdx}
          onHoverChange={setHoveredIdx}
        />
      )}
    </div>
  );
}
