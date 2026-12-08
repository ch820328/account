"use client";

import React, { useState, useMemo } from "react";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { currencyExponent } from "@acc/money";

function toMinor(majorVal: number, currency: string): bigint {
  const exp = currencyExponent(currency);
  return BigInt(Math.round(majorVal * 10 ** exp));
}

export interface SubCategoryItem {
  name: string;
  value: number | bigint;
  categoryId?: string | null;
}

export interface ParentCategoryGroup {
  parentName: string;
  parentId?: string | null;
  color?: string;
  items: SubCategoryItem[];
}

export interface HierarchyPieChartProps {
  data: ParentCategoryGroup[];
  title?: string;
  centerTitle?: string;
  subtitle?: string;
  currency?: string;
  selectedMonth?: string;
  size?: number;
  /** Optional monthly income (in minor units) for Sankey income -> expense / surplus flow */
  incomeMinor?: bigint;
  /** Optional actual income already received (in minor units) */
  actualIncomeMinor?: bigint;
  /** Optional total projected expense (in minor units) */
  projectedExpenseMinor?: bigint;
  onSelectCategory?: (category: {
    parentName: string;
    subCategoryName?: string;
    categoryId?: string | null;
    categoryIds?: string[];
    totalAmount?: number;
  }) => void;
}

const CATEGORY_PALETTE = [
  "#51CF66", // Emerald Green (e.g. 其他)
  "#FF8787", // Soft Coral Pink (e.g. 利息支出)
  "#F06595", // Rose Pink (e.g. 育)
  "#9775FA", // Soft Violet (e.g. 樂)
  "#4DABF7", // Sky Blue (e.g. 食)
  "#FF922B", // Amber Orange (e.g. 衣)
  "#20C997", // Teal (e.g. 住)
  "#FCC419", // Warm Gold (e.g. 行)
  "#94D82D", // Lime
  "#63E6BE", // Mint
];

function adjustColorLightness(hexColor: string, factor: number): string {
  let hex = hexColor.replace("#", "");
  if (hex.length === 3) hex = hex.split("").map((c) => c + c).join("");
  const num = parseInt(hex, 16);
  let r = (num >> 16) + Math.round(38 * factor);
  let g = ((num >> 8) & 0x00ff) + Math.round(38 * factor);
  let b = (num & 0x0000ff) + Math.round(38 * factor);

  r = Math.min(255, Math.max(0, r));
  g = Math.min(255, Math.max(0, g));
  b = Math.min(255, Math.max(0, b));

  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

function stripCategoryIcon(name: string): string {
  return name.replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "").trim() || name.trim();
}

function isOtherCategory(name: string): boolean {
  return name.includes("其他") || name.toLowerCase().includes("other");
}

interface UnifiedSubItem {
  name: string;
  rawName: string;
  value: number | bigint;
  numVal: number;
  budgetMajor: number;
  categoryId?: string | null;
  subPctOfParent: number;
  subPctOfGrand: number;
  color: string;
  key: string;
}

interface UnifiedGroup {
  parentName: string;
  originalParentName: string;
  targetCategoryId?: string | null;
  parentTotal: number;
  budgetMajor: number;
  pct: number;
  color: string;
  gIdx: number;
  items: UnifiedSubItem[];
}

interface BudgetGroupLike {
  parentId: string;
  parentName: string;
  selectedMonthExpectedMinor: bigint;
}

function buildUnifiedGroups(
  data: ParentCategoryGroup[],
  budgetMapByName: Record<string, string>,
  categoryIdByName: Record<string, string>,
  budgetGroups: BudgetGroupLike[],
  divisor: number
): {
  groups: UnifiedGroup[];
  grandTotal: number;
} {
  const rawGroups: {
    parentName: string;
    originalParentName: string;
    targetCategoryId?: string | null;
    color?: string;
    items: { name: string; rawName: string; value: number | bigint; numVal: number; categoryId?: string | null }[];
  }[] = [];
  const seenCleanNames = new Set<string>();

  for (const group of data) {
    const validItems = group.items
      .map((i) => ({
        ...i,
        rawName: i.name,
        name: stripCategoryIcon(i.name),
        numVal: typeof i.value === "bigint" ? Number(i.value) : Number(i.value),
      }))
      .filter((i) => i.numVal > 0)
      .sort((a, b) => b.numVal - a.numVal);

    if (validItems.length === 0) continue;

    const cleanParentName = stripCategoryIcon(group.parentName);
    seenCleanNames.add(cleanParentName);
    rawGroups.push({
      parentName: cleanParentName,
      originalParentName: group.parentName,
      targetCategoryId:
        group.parentId ||
        categoryIdByName[group.parentName] ||
        categoryIdByName[cleanParentName] ||
        null,
      color: group.color,
      items: validItems,
    });
  }

  // Also include budgeted major categories with $0 spent so far this month
  // so their hollow dashed budget containers appear cleanly in the Sankey.
  for (const bg of budgetGroups) {
    if (bg.selectedMonthExpectedMinor <= 0n) continue;
    const cleanName = stripCategoryIcon(bg.parentName);
    if (seenCleanNames.has(cleanName)) continue;
    seenCleanNames.add(cleanName);
    rawGroups.push({
      parentName: cleanName,
      originalParentName: bg.parentName,
      targetCategoryId: bg.parentId,
      items: [],
    });
  }

  // Spent categories first (desc by actual spend) to avoid ribbon crossings,
  // followed by unspent budgeted categories (desc by monthly budget).
  rawGroups.sort((a, b) => {
    const sumA = a.items.reduce((s, i) => s + i.numVal, 0);
    const sumB = b.items.reduce((s, i) => s + i.numVal, 0);
    if ((sumA > 0) !== (sumB > 0)) return sumB > 0 ? 1 : -1;
    if (sumA !== sumB) return sumB - sumA;
    const bgtA = Number(budgetMapByName[a.originalParentName] || budgetMapByName[a.parentName] || "0");
    const bgtB = Number(budgetMapByName[b.originalParentName] || budgetMapByName[b.parentName] || "0");
    return bgtB - bgtA;
  });

  const grandTotal = rawGroups.reduce(
    (sum, g) => sum + g.items.reduce((s, i) => s + i.numVal, 0),
    0
  );

  const groups: UnifiedGroup[] = rawGroups.map((g, gIdx) => {
    const parentTotal = g.items.reduce((s, i) => s + i.numVal, 0);
    const pct = grandTotal > 0 ? (parentTotal / grandTotal) * 100 : 0;
    const color = g.color || CATEGORY_PALETTE[gIdx % CATEGORY_PALETTE.length] || "#4DABF7";

    const items: UnifiedSubItem[] = g.items.map((item, sIdx) => {
      const subBudgetMinorStr =
        budgetMapByName[`${g.originalParentName}_${item.rawName}`] ||
        budgetMapByName[item.rawName] ||
        budgetMapByName[item.name] ||
        "0";
      const subBudgetMajor = Number(subBudgetMinorStr) / divisor;

      return {
        ...item,
        budgetMajor: subBudgetMajor,
        subPctOfParent: parentTotal > 0 ? (item.numVal / parentTotal) * 100 : 0,
        subPctOfGrand: grandTotal > 0 ? (item.numVal / grandTotal) * 100 : 0,
        color: adjustColorLightness(color, (sIdx % 4) * 0.35 - 0.25),
        key: `${g.parentName}_${item.name}`,
      };
    });

    const directBudgetMinorStr =
      budgetMapByName[g.originalParentName] ||
      budgetMapByName[g.parentName] ||
      "0";
    const directBudgetMajor = Number(directBudgetMinorStr) / divisor;
    const sumSubBudgets = items.reduce((s, i) => s + i.budgetMajor, 0);
    const budgetMajor = Math.max(directBudgetMajor, sumSubBudgets);

    return {
      parentName: g.parentName,
      originalParentName: g.originalParentName,
      targetCategoryId: g.targetCategoryId,
      parentTotal,
      budgetMajor,
      pct,
      color,
      gIdx,
      items,
    };
  });

  return { groups, grandTotal };
}

function sankeyRibbonPath(
  x0: number,
  y0Top: number,
  y0Bot: number,
  x1: number,
  y1Top: number,
  y1Bot: number
): string {
  const mx = (x0 + x1) / 2;
  return [
    `M ${x0} ${y0Top}`,
    `C ${mx} ${y0Top}, ${mx} ${y1Top}, ${x1} ${y1Top}`,
    `L ${x1} ${y1Bot}`,
    `C ${mx} ${y1Bot}, ${mx} ${y0Bot}, ${x0} ${y0Bot}`,
    "Z",
  ].join(" ");
}

export function HierarchyPieChart({
  data,
  title,
  centerTitle,
  subtitle,
  currency = "TWD",
  selectedMonth,
  incomeMinor,
  actualIncomeMinor,
  onSelectCategory,
}: HierarchyPieChartProps) {
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [hoveredGroupIdx, setHoveredGroupIdx] = useState<number | null>(null);
  const [hoveredSubKey, setHoveredSubKey] = useState<string | null>(null);
  const [editingBudgetCatId, setEditingBudgetCatId] = useState<string | null>(null);
  const [budgetDraft, setBudgetDraft] = useState<string>("");

  const [hoveredFlow, setHoveredFlow] = useState<{
    title: string;
    amountMajor: number;
    budgetMajor?: number;
    pct?: number;
    salaryPct?: number;
    subtitle?: string;
    x: number;
    y: number;
  } | null>(null);

  const utils = trpc.useUtils();
  const budgetsQuery = trpc.budgets.list.useQuery(
    { month: selectedMonth, baseCurrency: currency },
    { staleTime: 20_000 }
  );

  const setBudgetMutation = trpc.budgets.set.useMutation({
    onSuccess: async () => {
      await utils.budgets.list.invalidate();
      setEditingBudgetCatId(null);
    },
  });

  const exp = currencyExponent(currency);
  const divisor = 10 ** exp;

  const budgetMapByName = useMemo(
    () => budgetsQuery.data?.budgetMapByName ?? {},
    [budgetsQuery.data?.budgetMapByName]
  );

  const categoryIdByName = useMemo(() => {
    const map: Record<string, string> = {};
    for (const it of budgetsQuery.data?.items ?? []) {
      map[it.rawName] = it.categoryId;
      map[stripCategoryIcon(it.rawName)] = it.categoryId;
      map[it.name] = it.categoryId;
    }
    for (const g of budgetsQuery.data?.groups ?? []) {
      map[g.parentName] = g.parentId;
      map[stripCategoryIcon(g.parentName)] = g.parentId;
    }
    return map;
  }, [budgetsQuery.data?.items, budgetsQuery.data?.groups]);

  const budgetGroups = useMemo(
    () => budgetsQuery.data?.groups ?? [],
    [budgetsQuery.data?.groups]
  );

  const { groups, grandTotal } = useMemo(
    () => buildUnifiedGroups(data, budgetMapByName, categoryIdByName, budgetGroups, divisor),
    [data, budgetMapByName, categoryIdByName, budgetGroups, divisor]
  );

  const totalBudgetMajor = useMemo(() => {
    if (budgetsQuery.data?.totalBudgetMinor && budgetsQuery.data.totalBudgetMinor > 0n) {
      return Number(budgetsQuery.data.totalBudgetMinor) / divisor;
    }
    return groups.reduce((s, g) => s + g.budgetMajor, 0);
  }, [budgetsQuery.data?.totalBudgetMinor, divisor, groups]);

  const rawIncomeMinor =
    incomeMinor && incomeMinor > 0n
      ? incomeMinor
      : actualIncomeMinor && actualIncomeMinor > 0n
      ? actualIncomeMinor
      : 0n;

  const effectiveIncomeMajor = useMemo(() => {
    if (rawIncomeMinor > 0n) {
      return Number(rawIncomeMinor) / divisor;
    }
    if (currency === "TWD" && grandTotal > 0) {
      return 170200;
    }
    return grandTotal;
  }, [rawIncomeMinor, divisor, currency, grandTotal]);

  const isFallbackIncome = rawIncomeMinor === 0n && currency === "TWD" && grandTotal > 0;
  const surplusMajor = effectiveIncomeMajor - grandTotal;
  const hasSurplus = surplusMajor > 0;
  const deficitMajor = surplusMajor < 0 ? Math.abs(surplusMajor) : 0;
  const savingsRate = effectiveIncomeMajor > 0 ? (surplusMajor / effectiveIncomeMajor) * 100 : 0;
  const budgetUsagePct = totalBudgetMajor > 0 ? (grandTotal / totalBudgetMajor) * 100 : 0;

  const toggleExpand = (pName: string) => {
    setExpandedParents((prev) => ({ ...prev, [pName]: !(prev[pName] ?? false) }));
  };

  if (groups.length === 0 || grandTotal <= 0) {
    return (
      <div className="card" style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
        {title && <h4 style={{ margin: "0 0 12px", color: "var(--fg)" }}>{title}</h4>}
        無支出資料可繪製現金流向圖
      </div>
    );
  }

  // ==================== SANKEY LAYOUT GEOMETRY (OPTION 1: BUDGET CONTAINER WATER-FILL) ====================
  // Col 0: 實領月薪 (Net Pay)
  // Col 1: 當月總支出 (外圈虛線框 = 各大類總預算) + 當月結餘
  // Col 2: 各大類預算容器 (虛線/空心外框 = 每月預算上限，內部實心填滿 = 已發生實支水位)
  // Col 3: 僅「其他」往右再多切分一層細項 (孝親、稅費、醫療、保險...)
  const W = 1140;
  const majorCount = groups.length;
  const H = Math.max(300, Math.min(480, 128 + majorCount * 35));
  const topPad = 34;
  const botPad = 30;
  const availH = H - topPad - botPad;

  const hasCol3 = groups.some((g) => isOtherCategory(g.originalParentName) && g.items.length > 0);
  const nodeW = 16;
  const col2NodeW = 18;
  const col0X = 135; // Left: Income
  const col1X = hasCol3 ? 355 : 405; // Middle: Total Expense (+ Budget Ghost Frame) + Surplus
  const col2X = hasCol3 ? 580 : 655; // Right: Major Category Budget Containers (room for actual / budget labels)
  const col3X = 835; // Extra Layer ONLY for "其他" sub-items (when present)

  const totalSystemFlow = Math.max(effectiveIncomeMajor, grandTotal, 1);

  const subIntraGap = 11; // vertical gap between sub-items of "其他"
  const col2Gap = 9;      // vertical gap between major category budget containers
  const col0Gap = deficitMajor > 0 ? 16 : 0;
  const col1Gap = hasSurplus ? 22 : 0;

  const totalCol2Gaps = Math.max(0, majorCount - 1) * col2Gap;

  // Col 0 & Col 1 linear scale (pxPerMajor)
  const maxFlowBarH = Math.max(150, availH - Math.max(col0Gap, col1Gap));
  const pxPerMajor = maxFlowBarH / totalSystemFlow;

  // Col 0: Income & Deficit
  const incomeNodeH = Math.max(4, effectiveIncomeMajor * pxPerMajor);
  const deficitNodeH = deficitMajor > 0 ? Math.max(3, deficitMajor * pxPerMajor) : 0;
  const col0TotalH = incomeNodeH + col0Gap + deficitNodeH;
  const incomeNodeY = topPad + (availH - col0TotalH) / 2;
  const deficitNodeY = incomeNodeY + incomeNodeH + col0Gap;

  // Col 1: Total Expense & Monthly Surplus
  const expNodeH = Math.max(4, grandTotal * pxPerMajor);
  const surNodeH = hasSurplus ? Math.max(3, surplusMajor * pxPerMajor) : 0;
  const col1TotalH = expNodeH + col1Gap + surNodeH;
  const expNodeY = topPad + (availH - col1TotalH) / 2;
  const surNodeY = expNodeY + expNodeH + col1Gap;

  // Col 1 Outer Budget Ghost Frame height (proportional to totalBudgetMajor at the same pxPerMajor scale)
  const midBudgetRawH = totalBudgetMajor > 0 ? totalBudgetMajor * pxPerMajor : 0;
  const midBudgetH = totalBudgetMajor > 0 ? Math.min(H - botPad - expNodeY, Math.max(8, midBudgetRawH)) : 0;
  const isTotalOverBudget = totalBudgetMajor > 0 && grandTotal > totalBudgetMajor;

  const incomeToExpRatio =
    effectiveIncomeMajor > 0 ? Math.min(1, grandTotal / effectiveIncomeMajor) : 1;
  const incomeToExpH = incomeNodeH * incomeToExpRatio;
  const expFromIncomeH =
    deficitMajor > 0 ? expNodeH * (effectiveIncomeMajor / grandTotal) : expNodeH;

  // Col 2: Major Category Budget Containers — sized by max(actual, budget) with readable min height
  const minContainerH = 18;
  const capacities = groups.map((g) => Math.max(g.parentTotal, g.budgetMajor, 1));
  const totalCapacity = capacities.reduce((s, v) => s + v, 0);
  const usableCol2H = Math.max(60, availH - totalCol2Gaps);
  const rawMajorHeights = capacities.map((cap) =>
    totalCapacity > 0 ? Math.max(minContainerH, (cap / totalCapacity) * usableCol2H) : minContainerH
  );
  // Normalize gently if minContainerH clamping caused sum > usableCol2H
  const rawMajorSum = rawMajorHeights.reduce((a, b) => a + b, 0);
  const heightScale = rawMajorSum > usableCol2H ? usableCol2H / rawMajorSum : 1;
  const majorHeights = rawMajorHeights.map((h) => Math.max(14, h * heightScale));

  const col2TotalH = majorHeights.reduce((a, b) => a + b, 0) + totalCol2Gaps;
  const col2StartY = topPad + (availH - col2TotalH) / 2;

  let curMajorY = col2StartY;
  let curExpOutY = expNodeY;

  const catLayout = groups.map((g, gIdx) => {
    const containerH = majorHeights[gIdx]!;
    const majorY = curMajorY;
    curMajorY += containerH + col2Gap;

    const hasBgt = g.budgetMajor > 0;
    const cap = Math.max(g.parentTotal, g.budgetMajor, 1);
    const fillH =
      g.parentTotal > 0
        ? hasBgt
          ? Math.min(containerH, Math.max(3, (g.parentTotal / cap) * containerH))
          : containerH
        : 0;
    const budgetLineY = hasBgt ? majorY + Math.min(containerH, (g.budgetMajor / cap) * containerH) : majorY;

    const expOutH = grandTotal > 0 && g.parentTotal > 0 ? (g.parentTotal / grandTotal) * expNodeH : 0;
    const expOutYTop = curExpOutY;
    const expOutYBot = curExpOutY + expOutH;
    curExpOutY = expOutYBot;

    const expandToCol3 = isOtherCategory(g.originalParentName) && g.items.length > 0;
    let subLayouts: {
      sub: UnifiedSubItem;
      group: UnifiedGroup;
      subY: number;
      subH: number;
      majorOutYTop: number;
      majorOutYBot: number;
    }[] = [];

    if (expandToCol3) {
      const subHeights = g.items.map((sub) => Math.max(2, sub.numVal * pxPerMajor));
      const subTotalGaps = Math.max(0, g.items.length - 1) * subIntraGap;
      const subStackH = subHeights.reduce((a, b) => a + b, 0) + subTotalGaps;
      let curSubY = Math.max(topPad, majorY + (fillH - subStackH) / 2);
      let curMajorOutY = majorY;

      subLayouts = g.items.map((sub, sIdx) => {
        const subH = subHeights[sIdx]!;
        const subY = curSubY;
        curSubY += subH + subIntraGap;

        const majorOutH = g.parentTotal > 0 ? (sub.numVal / g.parentTotal) * fillH : 0;
        const majorOutYTop = curMajorOutY;
        const majorOutYBot = curMajorOutY + majorOutH;
        curMajorOutY = majorOutYBot;

        return {
          sub,
          group: g,
          subY,
          subH,
          majorOutYTop,
          majorOutYBot,
        };
      });
    }

    return {
      group: g,
      nodeY: majorY,
      nodeH: containerH,
      fillH,
      budgetLineY,
      outYTop: expOutYTop,
      outYBot: expOutYBot,
      expandToCol3,
      subLayouts,
    };
  });

  const handleCategoryClick = (g: UnifiedGroup) => {
    if (!onSelectCategory) return;
    const catIds = g.items.map((i) => i.categoryId).filter(Boolean) as string[];
    onSelectCategory({
      parentName: g.originalParentName,
      categoryIds: catIds,
      totalAmount: g.parentTotal,
    });
  };

  const handleSubCategoryClick = (g: UnifiedGroup, sub: UnifiedSubItem) => {
    if (!onSelectCategory) return;
    onSelectCategory({
      parentName: g.originalParentName,
      subCategoryName: sub.rawName,
      categoryId: sub.categoryId,
      totalAmount: sub.numVal,
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20, width: "100%" }}>
      {/* Top 4-Column Metrics Header */}
      <div
        style={{
          background: "linear-gradient(180deg, rgba(24, 28, 38, 0.85) 0%, rgba(15, 19, 28, 0.95) 100%)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: 16,
          padding: "20px 24px 18px",
        }}
      >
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
              {hasSurplus ? "當月結餘" : "當月超支"}
              {isFallbackIncome ? " (依常態月薪 $170,200)" : ""}
            </div>
          </div>

          {/* Metric 4: Savings Rate */}
          <div style={{ padding: "0 8px" }}>
            <div
              style={{
                fontSize: "clamp(18px, 2.2vw, 24px)",
                fontWeight: 700,
                color: savingsRate >= 0 ? "#22c55e" : "#f43f5e",
                fontFamily: "var(--font-mono, monospace)",
              }}
            >
              {savingsRate.toFixed(0)}%
            </div>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
              Savings rate (儲蓄率)
            </div>
          </div>
        </div>

        {/* 4-Stage Sankey Cashflow SVG (收入 -> 總支出 -> 各大類 -> 右側切分細項) */}
        <div style={{ position: "relative", width: "100%", marginTop: 12 }}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            height="auto"
            style={{ display: "block", overflow: "visible", userSelect: "none" }}
            onMouseLeave={() => {
              setHoveredGroupIdx(null);
              setHoveredSubKey(null);
              setHoveredFlow(null);
            }}
          >
            {/* Stage 1 Ribbon: Income -> Total Expense */}
            <path
              d={sankeyRibbonPath(
                col0X + nodeW,
                incomeNodeY,
                incomeNodeY + incomeToExpH,
                col1X,
                expNodeY,
                expNodeY + expFromIncomeH
              )}
              fill="#a86464"
              opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.25 : 0.55}
              style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
              onMouseEnter={() => {
                setHoveredGroupIdx(null);
                setHoveredSubKey(null);
                setHoveredFlow({
                  title: "當月總支出",
                  amountMajor: grandTotal,
                  budgetMajor: totalBudgetMajor > 0 ? totalBudgetMajor : undefined,
                  pct: effectiveIncomeMajor > 0 ? (grandTotal / effectiveIncomeMajor) * 100 : 100,
                  subtitle:
                    totalBudgetMajor > 0
                      ? `總預算 ${fmt(toMinor(totalBudgetMajor, currency), currency)} (執行率 ${budgetUsagePct.toFixed(1)}%)`
                      : undefined,
                  x: (col0X + col1X) / 2,
                  y: expNodeY + expNodeH / 2,
                });
              }}
            />
            {effectiveIncomeMajor > 0 && expNodeH >= 24 && (
              <text
                x={(col0X + nodeW + col1X) / 2}
                y={(incomeNodeY + incomeToExpH / 2 + expNodeY + expFromIncomeH / 2) / 2 + 4}
                textAnchor="middle"
                fill="rgba(255, 255, 255, 0.9)"
                fontSize={12}
                fontWeight={700}
                fontFamily="monospace"
                style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
              >
                {`${((grandTotal / effectiveIncomeMajor) * 100).toFixed(1)}%`}
              </text>
            )}

            {/* Stage 1b Ribbon: Deficit -> Total Expense */}
            {deficitMajor > 0 && (
              <path
                d={sankeyRibbonPath(
                  col0X + nodeW,
                  deficitNodeY,
                  deficitNodeY + deficitNodeH,
                  col1X,
                  expNodeY + expFromIncomeH,
                  expNodeY + expNodeH
                )}
                fill="#f97316"
                opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.22 : 0.5}
                style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "當月超支 (動用既有資金)",
                    amountMajor: deficitMajor,
                    subtitle: "支出超過當月收入部分",
                    x: (col0X + col1X) / 2,
                    y: deficitNodeY + deficitNodeH / 2,
                  });
                }}
              />
            )}

            {/* Stage 1c Ribbon: Income -> Monthly Surplus */}
            {hasSurplus && (
              <>
                <path
                  d={sankeyRibbonPath(
                    col0X + nodeW,
                    incomeNodeY + incomeToExpH,
                    incomeNodeY + incomeNodeH,
                    col1X,
                    surNodeY,
                    surNodeY + surNodeH
                  )}
                  fill="#15803d"
                  opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.22 : 0.6}
                  style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                  onMouseEnter={() => {
                    setHoveredGroupIdx(null);
                    setHoveredSubKey(null);
                    setHoveredFlow({
                      title: "當月結餘",
                      amountMajor: surplusMajor,
                      pct: savingsRate,
                      subtitle: `儲蓄率 ${savingsRate.toFixed(1)}%`,
                      x: (col0X + col1X) / 2,
                      y: surNodeY + surNodeH / 2,
                    });
                  }}
                />
                {surNodeH >= 20 && (
                  <text
                    x={(col0X + nodeW + col1X) / 2}
                    y={(incomeNodeY + incomeToExpH + (incomeNodeH - incomeToExpH) / 2 + surNodeY + surNodeH / 2) / 2 + 4}
                    textAnchor="middle"
                    fill="rgba(255, 255, 255, 0.9)"
                    fontSize={12}
                    fontWeight={700}
                    fontFamily="monospace"
                    style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                  >
                    {`${savingsRate.toFixed(1)}%`}
                  </text>
                )}
              </>
            )}

            {/* Stage 2 Ribbons: Total Expense (Col 1) -> Major Categories Water-Fill Portion (Col 2) */}
            {catLayout.map(({ group, nodeY, fillH, outYTop, outYBot }) => {
              if (group.parentTotal <= 0 || fillH <= 0) return null;
              const isHovered = hoveredGroupIdx === group.gIdx;
              const isDimmed = hoveredGroupIdx !== null && !isHovered;
              const isOverBgt = group.budgetMajor > 0 && group.parentTotal > group.budgetMajor;
              const salaryPct = effectiveIncomeMajor > 0 ? (group.parentTotal / effectiveIncomeMajor) * 100 : 0;

              return (
                <path
                  key={`ribbon_major_${group.gIdx}`}
                  d={sankeyRibbonPath(
                    col1X + nodeW,
                    outYTop,
                    outYBot,
                    col2X,
                    nodeY,
                    nodeY + fillH
                  )}
                  fill={isOverBgt ? "#ef4444" : group.color}
                  opacity={isHovered ? 0.72 : isDimmed ? 0.12 : 0.42}
                  style={{ transition: "opacity 0.18s ease", cursor: onSelectCategory ? "pointer" : "default" }}
                  onClick={() => handleCategoryClick(group)}
                  onMouseEnter={() => {
                    setHoveredGroupIdx(group.gIdx);
                    setHoveredSubKey(null);
                    setHoveredFlow({
                      title: `${group.parentName} (大類)`,
                      amountMajor: group.parentTotal,
                      budgetMajor: group.budgetMajor > 0 ? group.budgetMajor : undefined,
                      pct: group.pct,
                      salaryPct,
                      subtitle: group.items
                        .slice(0, 4)
                        .map((i) => `${i.name} ${fmt(toMinor(i.numVal, currency), currency)}`)
                        .join(" · "),
                      x: (col1X + col2X) / 2,
                      y: (outYTop + nodeY + fillH / 2) / 2,
                    });
                  }}
                />
              );
            })}

            {/* Stage 3 Ribbons: Major Categories (Col 2) -> Sub-Categories (Col 3) */}
            {catLayout.map(({ group, subLayouts }) =>
              subLayouts.map(({ sub, subY, subH, majorOutYTop, majorOutYBot }) => {
                const isSubHovered = hoveredSubKey === sub.key;
                const isGroupHovered = hoveredGroupIdx === group.gIdx && hoveredSubKey === null;
                const isDimmed =
                  (hoveredSubKey !== null && !isSubHovered) ||
                  (hoveredGroupIdx !== null && hoveredGroupIdx !== group.gIdx);
                const subSalaryPct = effectiveIncomeMajor > 0 ? (sub.numVal / effectiveIncomeMajor) * 100 : 0;

                return (
                  <path
                    key={`ribbon_sub_${sub.key}`}
                    d={sankeyRibbonPath(
                      col2X + col2NodeW,
                      majorOutYTop,
                      majorOutYBot,
                      col3X,
                      subY,
                      subY + subH
                    )}
                    fill={sub.color}
                    opacity={isSubHovered || isGroupHovered ? 0.82 : isDimmed ? 0.12 : 0.46}
                    style={{ transition: "opacity 0.18s ease", cursor: onSelectCategory ? "pointer" : "default" }}
                    onClick={() => handleSubCategoryClick(group, sub)}
                    onMouseEnter={() => {
                      setHoveredGroupIdx(group.gIdx);
                      setHoveredSubKey(sub.key);
                      setHoveredFlow({
                        title: `${group.parentName} · ${sub.name}`,
                        amountMajor: sub.numVal,
                        budgetMajor: sub.budgetMajor > 0 ? sub.budgetMajor : undefined,
                        pct: sub.subPctOfGrand,
                        salaryPct: subSalaryPct,
                        subtitle: `占「${group.parentName}」大類 ${sub.subPctOfParent.toFixed(0)}% · 占總支出 ${sub.subPctOfGrand.toFixed(1)}% · 占薪資 ${subSalaryPct.toFixed(1)}%`,
                        x: (col2X + col3X) / 2,
                        y: (majorOutYTop + subY + subH / 2) / 2,
                      });
                    }}
                  />
                );
              })
            )}

            {/* ==================== NODES & LABELS ==================== */}

            {/* Col 0 Node: Income */}
            <g
              style={{ cursor: "pointer" }}
              onMouseEnter={() => {
                setHoveredGroupIdx(null);
                setHoveredSubKey(null);
                setHoveredFlow({
                  title: isFallbackIncome ? "常態實領月薪 (Net Pay)" : "當月實領收入 (Net Pay)",
                  amountMajor: effectiveIncomeMajor,
                  x: col0X + nodeW + 40,
                  y: incomeNodeY + incomeNodeH / 2,
                });
              }}
            >
              <rect x={col0X} y={incomeNodeY} width={nodeW} height={incomeNodeH} rx={4} fill="#74c0fc" />
              <text x={col0X - 12} y={incomeNodeY + incomeNodeH / 2 - 7} textAnchor="end" fill="#f8fafc" fontSize={12.5} fontWeight={700}>
                實領月薪
              </text>
              <text x={col0X - 12} y={incomeNodeY + incomeNodeH / 2 + 9} textAnchor="end" fill="#94a3b8" fontSize={11}>
                (Net Pay)
              </text>
              <text x={col0X - 12} y={incomeNodeY + incomeNodeH / 2 + 24} textAnchor="end" fill="#74c0fc" fontSize={11} fontFamily="monospace" fontWeight={600}>
                {fmt(toMinor(effectiveIncomeMajor, currency), currency)}
              </text>
            </g>

            {/* Col 0 Node: Deficit */}
            {deficitMajor > 0 && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "當月超支差額",
                    amountMajor: deficitMajor,
                    x: col0X + nodeW + 40,
                    y: deficitNodeY + deficitNodeH / 2,
                  });
                }}
              >
                <rect x={col0X} y={deficitNodeY} width={nodeW} height={deficitNodeH} rx={4} fill="#fb923c" />
                <text x={col0X - 12} y={deficitNodeY + deficitNodeH / 2 - 2} textAnchor="end" fill="#fb923c" fontSize={11.5} fontWeight={700}>
                  超支差額
                </text>
                <text x={col0X - 12} y={deficitNodeY + deficitNodeH / 2 + 13} textAnchor="end" fill="#fdba74" fontSize={10.5} fontFamily="monospace">
                  {fmt(toMinor(deficitMajor, currency), currency)}
                </text>
              </g>
            )}

            {/* Col 1 Top Node: Total Expense + Outer Dashed Total Budget Ghost Frame */}
            <g
              style={{ cursor: "pointer" }}
              onMouseEnter={() => {
                setHoveredGroupIdx(null);
                setHoveredSubKey(null);
                setHoveredFlow({
                  title: "當月總支出",
                  amountMajor: grandTotal,
                  budgetMajor: totalBudgetMajor > 0 ? totalBudgetMajor : undefined,
                  x: col1X + nodeW / 2,
                  y: expNodeY + expNodeH / 2,
                });
              }}
            >
              {totalBudgetMajor > 0 && midBudgetH > 0 && (
                <rect
                  x={col1X - 3.5}
                  y={expNodeY - 3.5}
                  width={nodeW + 7}
                  height={midBudgetH + 7}
                  rx={6}
                  fill="rgba(129, 140, 248, 0.06)"
                  stroke={isTotalOverBudget ? "#ef4444" : "#818cf8"}
                  strokeOpacity={0.75}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                />
              )}
              <rect x={col1X} y={expNodeY} width={nodeW} height={expNodeH} rx={4} fill={isTotalOverBudget ? "#ef4444" : "#f08c8c"} />
              {isTotalOverBudget && midBudgetH > 0 && (
                <line
                  x1={col1X - 5}
                  x2={col1X + nodeW + 5}
                  y1={expNodeY + midBudgetH}
                  y2={expNodeY + midBudgetH}
                  stroke="#ffffff"
                  strokeWidth={2}
                />
              )}
              <text x={col1X + nodeW / 2} y={expNodeY - 12} textAnchor="middle" fill="#e2e8f0" fontSize={12.5} fontWeight={700}>
                當月總支出{totalBudgetMajor > 0 ? "（虛線＝總預算）" : ""}
              </text>
            </g>

            {/* Col 1 Bottom Node: Monthly Surplus */}
            {hasSurplus && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "當月結餘",
                    amountMajor: surplusMajor,
                    pct: savingsRate,
                    x: col1X + nodeW / 2,
                    y: surNodeY + surNodeH / 2,
                  });
                }}
              >
                <rect x={col1X} y={surNodeY} width={nodeW} height={surNodeH} rx={4} fill="#10b981" />
                <text x={col1X + nodeW / 2} y={surNodeY + surNodeH + 18} textAnchor="middle" fill="#e2e8f0" fontSize={12.5} fontWeight={700}>
                  當月結餘
                </text>
              </g>
            )}

            {/* Col 2 Nodes: Major Category Budget Ghost Containers with Water-Fill Actual Bar */}
            {catLayout.map(({ group, nodeY, nodeH, fillH, budgetLineY, expandToCol3 }) => {
              const isHovered = hoveredGroupIdx === group.gIdx;
              const isDimmed = hoveredGroupIdx !== null && !isHovered;
              const midY = nodeY + nodeH / 2;
              const hasBgt = group.budgetMajor > 0;
              const isUnspent = group.parentTotal <= 0;
              const bgtPct = hasBgt ? (group.parentTotal / group.budgetMajor) * 100 : 0;
              const isOverBgt = hasBgt && group.parentTotal > group.budgetMajor;
              const salaryPct = effectiveIncomeMajor > 0 ? (group.parentTotal / effectiveIncomeMajor) * 100 : 0;
              const barColor = isOverBgt ? "#ef4444" : group.color;

              return (
                <g
                  key={`major_node_${group.gIdx}`}
                  opacity={isDimmed ? 0.28 : 1}
                  style={{
                    transition: "opacity 0.18s ease",
                    cursor: onSelectCategory && !isUnspent ? "pointer" : "default",
                  }}
                  onClick={() => {
                    if (!isUnspent) handleCategoryClick(group);
                  }}
                  onMouseEnter={() => {
                    setHoveredGroupIdx(group.gIdx);
                    setHoveredSubKey(null);
                    setHoveredFlow({
                      title: group.parentName,
                      amountMajor: group.parentTotal,
                      budgetMajor: hasBgt ? group.budgetMajor : undefined,
                      pct: group.pct,
                      salaryPct,
                      subtitle: isUnspent
                        ? "本月尚未動用此大類預算"
                        : group.items
                            .slice(0, 4)
                            .map((i) => `${i.name} ${fmt(toMinor(i.numVal, currency), currency)}`)
                            .join(" · "),
                      x: col2X,
                      y: midY,
                    });
                  }}
                >
                  {hasBgt ? (
                    <>
                      {/* Outer Budget Container (Ghost Frame = 100% Budget Capacity) */}
                      <rect
                        x={col2X}
                        y={nodeY}
                        width={col2NodeW}
                        height={nodeH}
                        rx={4}
                        fill={barColor}
                        fillOpacity={isUnspent ? 0.05 : 0.1}
                        stroke={barColor}
                        strokeOpacity={isHovered ? 0.95 : isUnspent ? 0.45 : 0.65}
                        strokeWidth={1.5}
                        strokeDasharray={isUnspent ? "3 2" : "none"}
                      />
                      {/* Inner Water-Fill Bar (Actual Spent) */}
                      {fillH > 0 && (
                        <rect
                          x={col2X + 1.5}
                          y={nodeY + 1.5}
                          width={col2NodeW - 3}
                          height={Math.max(2, fillH - 3)}
                          rx={2.5}
                          fill={barColor}
                          fillOpacity={0.92}
                        />
                      )}
                      {/* 100% Budget Threshold Line when Overspent */}
                      {isOverBgt && (
                        <line
                          x1={col2X - 3}
                          x2={col2X + col2NodeW + 3}
                          y1={budgetLineY}
                          y2={budgetLineY}
                          stroke="#ffffff"
                          strokeWidth={2}
                        />
                      )}
                    </>
                  ) : (
                    <rect x={col2X} y={nodeY} width={nodeW} height={nodeH} rx={3.5} fill={group.color} />
                  )}

                  {/* Salary % placed directly to the left of the category node (only when spent > 0) */}
                  {!isUnspent && (
                    <text
                      x={col2X - 8}
                      y={nodeY + Math.min(nodeH, Math.max(12, fillH)) / 2 + 4}
                      textAnchor="end"
                      fill="#f8fafc"
                      fontSize={11}
                      fontFamily="monospace"
                      fontWeight={700}
                      style={{
                        pointerEvents: "none",
                        textShadow: "0 1px 4px rgba(0,0,0,0.9), 0 0 6px rgba(0,0,0,0.7)",
                      }}
                    >
                      {`${salaryPct.toFixed(1)}%`}
                    </text>
                  )}

                  {expandToCol3 ? (
                    // "其他" branches right to Col 3, so place its label cleanly above its Col 2 node
                    <text
                      x={col2X + col2NodeW / 2}
                      y={nodeY - 8}
                      textAnchor="middle"
                      fontSize={12}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      <tspan fill="#f8fafc" fontWeight={700}>
                        {group.parentName}
                      </tspan>
                      <tspan fill={isOverBgt ? "#fca5a5" : "#94a3b8"} fontFamily="monospace" fontWeight={600}>
                        {hasBgt
                          ? ` · ${fmt(toMinor(group.parentTotal, currency), currency)} / ${fmt(toMinor(group.budgetMajor, currency), currency)} (${bgtPct.toFixed(0)}%)`
                          : ` · ${fmt(toMinor(group.parentTotal, currency), currency)} (${group.pct.toFixed(1)}%)`}
                      </tspan>
                    </text>
                  ) : (
                    // All other major categories end at Col 2, showing Actual / Budget (%)
                    <>
                      {hasBgt && (
                        <circle
                          cx={col2X + col2NodeW + 10}
                          cy={midY}
                          r={3.5}
                          fill={
                            isUnspent
                              ? "none"
                              : isOverBgt
                              ? "#ef4444"
                              : bgtPct >= 85
                              ? "#f59e0b"
                              : "#10b981"
                          }
                          stroke={isUnspent ? "#64748b" : "none"}
                          strokeWidth={isUnspent ? 1.5 : 0}
                        />
                      )}
                      <text
                        x={col2X + col2NodeW + (hasBgt ? 20 : 10)}
                        y={midY + 4}
                        textAnchor="start"
                        fontSize={12.5}
                        style={{ whiteSpace: "nowrap" }}
                      >
                        <tspan fill={isUnspent ? "#94a3b8" : "#f8fafc"} fontWeight={700}>
                          {group.parentName}
                        </tspan>
                        <tspan fill={isOverBgt ? "#fca5a5" : isUnspent ? "#64748b" : "#cbd5e1"} fontFamily="monospace" fontWeight={600}>
                          {` · ${fmt(toMinor(group.parentTotal, currency), currency)}`}
                        </tspan>
                        {hasBgt ? (
                          <tspan fill={isOverBgt ? "#f87171" : "#94a3b8"} fontFamily="monospace" fontWeight={500}>
                            {` / ${fmt(toMinor(group.budgetMajor, currency), currency)} (${bgtPct.toFixed(0)}%)`}
                          </tspan>
                        ) : (
                          <tspan fill="#94a3b8" fontFamily="monospace" fontWeight={500}>
                            {` (${group.pct.toFixed(1)}%)`}
                          </tspan>
                        )}
                      </text>
                    </>
                  )}
                </g>
              );
            })}

            {/* Col 3 Nodes: Sub-Categories ONLY for "其他" (孝親、稅費、醫療、保險...) */}
            {catLayout.map(({ group, subLayouts }) =>
              subLayouts.map(({ sub, subY, subH }) => {
                const isSubHovered = hoveredSubKey === sub.key;
                const isDimmed =
                  (hoveredSubKey !== null && !isSubHovered) ||
                  (hoveredGroupIdx !== null && hoveredGroupIdx !== group.gIdx);
                const midY = subY + subH / 2;
                const hasSubBgt = sub.budgetMajor > 0;
                const subBgtPct = hasSubBgt ? (sub.numVal / sub.budgetMajor) * 100 : 0;
                const isOverSubBgt = hasSubBgt && sub.numVal > sub.budgetMajor;
                const subSalaryPct = effectiveIncomeMajor > 0 ? (sub.numVal / effectiveIncomeMajor) * 100 : 0;

                return (
                  <g
                    key={`sub_node_${sub.key}`}
                    opacity={isDimmed ? 0.3 : 1}
                    style={{
                      transition: "opacity 0.18s ease",
                      cursor: onSelectCategory ? "pointer" : "default",
                    }}
                    onClick={() => handleSubCategoryClick(group, sub)}
                    onMouseEnter={() => {
                      setHoveredGroupIdx(group.gIdx);
                      setHoveredSubKey(sub.key);
                      setHoveredFlow({
                        title: `${group.parentName} · ${sub.name}`,
                        amountMajor: sub.numVal,
                        budgetMajor: hasSubBgt ? sub.budgetMajor : undefined,
                        pct: sub.subPctOfGrand,
                        salaryPct: subSalaryPct,
                        subtitle: `占「${group.parentName}」大類 ${sub.subPctOfParent.toFixed(0)}% · 占總支出 ${sub.subPctOfGrand.toFixed(1)}% · 占薪資 ${subSalaryPct.toFixed(1)}%`,
                        x: (col2X + col3X) / 2,
                        y: midY,
                      });
                    }}
                  >
                    <rect x={col3X} y={subY} width={nodeW} height={subH} rx={3.5} fill={sub.color} />
                    {/* Salary % placed directly on the Sankey flow band just to the left of the sub-category node */}
                    <text
                      x={col3X - 8}
                      y={midY + 4}
                      textAnchor="end"
                      fill="#f8fafc"
                      fontSize={11}
                      fontFamily="monospace"
                      fontWeight={700}
                      style={{
                        pointerEvents: "none",
                        textShadow: "0 1px 4px rgba(0,0,0,0.9), 0 0 6px rgba(0,0,0,0.7)",
                      }}
                    >
                      {`${subSalaryPct.toFixed(1)}%`}
                    </text>
                    {hasSubBgt && (
                      <circle
                        cx={col3X + nodeW + 8}
                        cy={midY}
                        r={3.5}
                        fill={isOverSubBgt ? "#ef4444" : subBgtPct >= 85 ? "#f59e0b" : "#10b981"}
                      />
                    )}
                    <text
                      x={col3X + nodeW + (hasSubBgt ? 18 : 10)}
                      y={midY + 4}
                      textAnchor="start"
                      fontSize={12.5}
                      style={{ whiteSpace: "nowrap" }}
                    >
                      <tspan fill="#f8fafc" fontWeight={700}>
                        {sub.name}
                      </tspan>
                      <tspan fill={isOverSubBgt ? "#fca5a5" : "#94a3b8"} fontFamily="monospace" fontWeight={600}>
                        {` · ${fmt(toMinor(sub.numVal, currency), currency)} (${
                          hasSubBgt ? `${subBgtPct.toFixed(0)}%` : `${sub.subPctOfGrand.toFixed(1)}%`
                        })`}
                      </tspan>
                    </text>
                  </g>
                );
              })
            )}
          </svg>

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
                <span style={{ width: 10, height: 10, borderRadius: 2.5, background: "#22c55e", display: "inline-block" }} />
                實心水位 ＝ 已發生實支
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2.5, border: "1.5px dashed #818cf8", display: "inline-block" }} />
                外框容器 ＝ 每月預算上限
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
                left: `${Math.min(78, Math.max(22, (hoveredFlow.x / W) * 100))}%`,
                top: `${Math.min(85, Math.max(12, (hoveredFlow.y / H) * 100))}%`,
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
        </div>
      </div>

      {/* Unified Major Category Breakdown Cards Grid */}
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
              onMouseEnter={() => setHoveredGroupIdx(g.gIdx)}
              onMouseLeave={() => setHoveredGroupIdx(null)}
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
                    toggleExpand(g.parentName);
                  } else {
                    handleCategoryClick(g);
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
                      if (onSelectCategory) {
                        e.stopPropagation();
                        handleCategoryClick(g);
                      }
                    }}
                    title={onSelectCategory ? `點擊查看「${g.parentName}」交易明細` : undefined}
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
                          toggleExpand(g.parentName);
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
                          cursor: onSelectCategory ? "pointer" : "default",
                        }}
                        onClick={(e) => {
                          if (onSelectCategory) {
                            e.stopPropagation();
                            handleSubCategoryClick(g, sub);
                          }
                        }}
                        onMouseEnter={() => {
                          setHoveredGroupIdx(g.gIdx);
                          setHoveredSubKey(sub.key);
                        }}
                        onMouseLeave={() => {
                          setHoveredGroupIdx(null);
                          setHoveredSubKey(null);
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
    </div>
  );
}

// Keep export PieChart interface for backward compatibility
export { HierarchyPieChart as PieChart };
