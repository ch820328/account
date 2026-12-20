"use client";

import React, { useState, useMemo } from "react";
import { fmt } from "@/lib/format";
import { sankeyRibbonPath } from "@/lib/charts";
import { isOtherCategory, stripCategoryIcon } from "@acc/core/pillars";
import { trpc } from "@/lib/trpc";
import { currencyExponent } from "@acc/money";
import {
  toMinor,
  buildUnifiedGroups,
  type SubCategoryItem,
  type ParentCategoryGroup,
  type HierarchyPieChartProps,
  type UnifiedSubItem,
  type UnifiedGroup,
} from "./pie-chart-model";
import { PieChartMetricsHeader, PieChartSankeyLegendAndTooltip, type HoveredFlowTooltip } from "./PieChartChrome";
import { PieChartBreakdownGrid } from "./PieChartBreakdownGrid";

export type { SubCategoryItem, ParentCategoryGroup, HierarchyPieChartProps };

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
  const [hoveredFlow, setHoveredFlow] = useState<HoveredFlowTooltip | null>(null);

  const budgetsQuery = trpc.budgets.list.useQuery(
    { month: selectedMonth, baseCurrency: currency },
    { staleTime: 20_000 }
  );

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

  // ==================== SANKEY LAYOUT GEOMETRY (FORMAT 1: DUAL-SOURCE MONTHLY SALARY + PER-CATEGORY ANNUAL ROLLOVER) ====================
  // Col 0:
  //   - Top: 實領月薪 (Net Pay) -> funds 本月預期花費 + 預估餘額 (true unexpected only)
  //   - Bottom (when > 0): 各類年度預算 (sum of per-category own annual remaining budget drawn this month)
  // Col 1:
  //   - Top: 預期花費（月預算池，實心＝預算內實支 / 虛線＝預留未花）
  //   - Middle: 預估餘額（橘色段＝真非預期 / 綠色段＝淨剩餘）
  //   - Bottom (when > 0): 各類年預算動用（青色，由左下各類年度預算匯入 → 拉青線到各自大類）
  // Col 2: 各大類容器
  // Col 3: 僅「其他」往右再多切分一層細項
  const useBudgetSplit = totalBudgetMajor > 0;
  const expectedSpentMajor = useBudgetSplit
    ? groups.reduce((s, g) => s + (g.budgetMajor > 0 ? Math.min(g.parentTotal, g.budgetMajor) : 0), 0)
    : grandTotal;
  const expectedUnspentMajor = useBudgetSplit
    ? Math.max(0, totalBudgetMajor - expectedSpentMajor)
    : 0;
  // Each category's excess over monthly budget first draws from THAT category's OWN annual remaining budget
  const annualRolloverByGroup = groups.map((g) => {
    if (!useBudgetSplit || g.budgetMajor <= 0) return 0;
    const overMonthly = Math.max(0, g.parentTotal - g.budgetMajor);
    return Math.min(overMonthly, g.ownAnnualHeadroomMajor);
  });
  const annualRolloverSpentMajor = annualRolloverByGroup.reduce((s, v) => s + v, 0);
  const annualRolloverBreakdown = groups
    .map((g, idx) => ({ name: g.parentName, amount: annualRolloverByGroup[idx]!, remain: g.annualRemainingAfterMajor }))
    .filter((x) => x.amount > 0);
  const unexpectedSpentMajor = useBudgetSplit
    ? groups.reduce((s, g, idx) => {
        const overMonthly = g.budgetMajor > 0 ? Math.max(0, g.parentTotal - g.budgetMajor) : g.parentTotal;
        return s + Math.max(0, overMonthly - annualRolloverByGroup[idx]!);
      }, 0)
    : 0;
  const plannedSurplusMajor = useBudgetSplit
    ? Math.max(0, effectiveIncomeMajor - totalBudgetMajor)
    : Math.max(0, surplusMajor);
  const netFreeSurplusMajor = useBudgetSplit
    ? effectiveIncomeMajor - totalBudgetMajor - unexpectedSpentMajor
    : surplusMajor;
  const surplusBucketMajor = useBudgetSplit
    ? Math.max(plannedSurplusMajor, unexpectedSpentMajor)
    : Math.max(0, surplusMajor);
  const effectiveDeficitMajor = useBudgetSplit
    ? Math.max(0, totalBudgetMajor + unexpectedSpentMajor - effectiveIncomeMajor)
    : deficitMajor;
  const hasAnnualRollover = useBudgetSplit && annualRolloverSpentMajor > 0;

  const W = 1160;
  const majorCount = groups.length;
  const H = Math.max(340, Math.min(540, 148 + majorCount * 37));
  const topPad = 38;
  const botPad = 38;
  const availH = H - topPad - botPad;

  const hasCol3 = groups.some((g) => isOtherCategory(g.originalParentName) && g.items.length > 0);
  const nodeW = 16;
  const col2NodeW = 18;
  const col0X = 148; // Left: Income + Per-Category Annual Rollover Pool
  const col1X = hasCol3 ? 360 : 410; // Middle: Expected Budget Pool + Surplus Pool + Annual Rollover Node
  const col2X = hasCol3 ? 580 : 650; // Right: Major Category Containers
  const col3X = 835; // Extra Layer ONLY for "其他" sub-items

  const col1TopVal = useBudgetSplit ? totalBudgetMajor : grandTotal;
  const col1BotVal = surplusBucketMajor;
  const hasCol1Bot = col1BotVal > 0;
  const totalSystemFlow = Math.max(
    effectiveIncomeMajor + effectiveDeficitMajor + annualRolloverSpentMajor,
    col1TopVal + col1BotVal + annualRolloverSpentMajor,
    1,
  );

  const subIntraGap = 11;
  const col2Gap = 9;
  const col0DeficitGap = effectiveDeficitMajor > 0 ? 14 : 0;
  const col0AnnualGap = hasAnnualRollover ? 22 : 0;
  const col1SurGap = hasCol1Bot ? 22 : 0;
  const col1AnnualGap = hasAnnualRollover ? 22 : 0;

  const totalCol2Gaps = Math.max(0, majorCount - 1) * col2Gap;

  // Col 0 & Col 1 linear scale (pxPerMajor)
  const maxFlowBarH = Math.max(
    150,
    availH - Math.max(col0DeficitGap + col0AnnualGap, col1SurGap + col1AnnualGap),
  );
  const pxPerMajor = maxFlowBarH / totalSystemFlow;

  // Col 0: Income, optional Deficit, optional bottom Per-Category Annual Rollover Pool
  const incomeNodeH = Math.max(4, effectiveIncomeMajor * pxPerMajor);
  const deficitNodeH = effectiveDeficitMajor > 0 ? Math.max(3, effectiveDeficitMajor * pxPerMajor) : 0;
  const annualCol0H = hasAnnualRollover ? Math.max(22, annualRolloverSpentMajor * pxPerMajor) : 0;
  const col0TotalH = incomeNodeH + col0DeficitGap + deficitNodeH + col0AnnualGap + annualCol0H;
  const incomeNodeY = topPad + (availH - col0TotalH) / 2;
  const deficitNodeY = incomeNodeY + incomeNodeH + col0DeficitGap;
  const annualCol0Y = deficitNodeY + deficitNodeH + col0AnnualGap;

  // Col 1: Top = Expected Budget Pool, Middle = Surplus Pool, Bottom = Annual Rollover Drawdown
  const expNodeH = Math.max(6, col1TopVal * pxPerMajor);
  const expSpentH =
    useBudgetSplit && col1TopVal > 0
      ? Math.min(expNodeH, expectedSpentMajor > 0 ? Math.max(4, (expectedSpentMajor / col1TopVal) * expNodeH) : 0)
      : expNodeH;
  const expUnspentH = Math.max(0, expNodeH - expSpentH);

  const surNodeH = hasCol1Bot ? Math.max(6, col1BotVal * pxPerMajor) : 0;
  const surUnexpectedH =
    useBudgetSplit && hasCol1Bot && col1BotVal > 0 && unexpectedSpentMajor > 0
      ? Math.min(surNodeH, Math.max(4, (unexpectedSpentMajor / col1BotVal) * surNodeH))
      : 0;
  const surNetH = Math.max(0, surNodeH - surUnexpectedH);

  const annualCol1H = annualCol0H;
  const col1TotalH = expNodeH + col1SurGap + surNodeH + col1AnnualGap + annualCol1H;
  const expNodeY = topPad + (availH - col1TotalH) / 2;
  const surNodeY = expNodeY + expNodeH + col1SurGap;
  const annualCol1Y = surNodeY + surNodeH + col1AnnualGap;

  const isTotalOverBudget = totalBudgetMajor > 0 && grandTotal > totalBudgetMajor;

  // Col 0 -> Col 1 ribbon split heights
  const incomeToExpectedVal = Math.min(effectiveIncomeMajor, col1TopVal);
  const incomeToExpectedSpentVal = Math.min(incomeToExpectedVal, expectedSpentMajor);
  const incomeToExpectedUnspentVal = Math.max(0, incomeToExpectedVal - incomeToExpectedSpentVal);
  const incomeToSurplusVal = Math.max(0, effectiveIncomeMajor - incomeToExpectedVal);

  const incomeToExpSpentH =
    effectiveIncomeMajor > 0 ? (incomeToExpectedSpentVal / effectiveIncomeMajor) * incomeNodeH : 0;
  const incomeToExpUnspentH =
    effectiveIncomeMajor > 0 ? (incomeToExpectedUnspentVal / effectiveIncomeMajor) * incomeNodeH : 0;
  const incomeToExpH = incomeToExpSpentH + incomeToExpUnspentH;
  const expFromIncomeH = col1TopVal > 0 ? (incomeToExpectedVal / col1TopVal) * expNodeH : expNodeH;
  const surFromIncomeH =
    col1BotVal > 0 ? Math.min(surNodeH, (incomeToSurplusVal / col1BotVal) * surNodeH) : 0;

  // Col 2: Major Category Containers — sized by max(actual, budget) with readable min height
  const minContainerH = 18;
  const capacities = groups.map((g) => Math.max(g.parentTotal, g.budgetMajor, 1));
  const totalCapacity = capacities.reduce((s, v) => s + v, 0);
  const usableCol2H = Math.max(60, availH - totalCol2Gaps);
  const rawMajorHeights = capacities.map((cap) =>
    totalCapacity > 0 ? Math.max(minContainerH, (cap / totalCapacity) * usableCol2H) : minContainerH
  );
  const rawMajorSum = rawMajorHeights.reduce((a, b) => a + b, 0);
  const heightScale = rawMajorSum > usableCol2H ? usableCol2H / rawMajorSum : 1;
  const majorHeights = rawMajorHeights.map((h) => Math.max(14, h * heightScale));

  const col2TotalH = majorHeights.reduce((a, b) => a + b, 0) + totalCol2Gaps;
  const col2StartY = topPad + (availH - col2TotalH) / 2;

  let curMajorY = col2StartY;
  let curExpSpentOutY = expNodeY;
  let curExpUnspentOutY = expNodeY + expSpentH;
  let curSurUnexpectedOutY = surNodeY;
  let curAnnualOutY = annualCol1Y;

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

    // Split this category's flows into:
    // 1. Expected-Spent (within monthly budget -> from Monthly Salary)
    // 2. Annual-Rollover (over monthly budget, absorbed by THIS category's OWN annual remaining budget -> from Bottom-Left Cyan Pool)
    // 3. True Unexpected (over even THIS category's annual budget, or unbudgeted -> from Monthly Surplus)
    const expectedPart = useBudgetSplit
      ? hasBgt
        ? Math.min(g.parentTotal, g.budgetMajor)
        : 0
      : g.parentTotal;
    const unspentPart = useBudgetSplit && hasBgt ? Math.max(0, g.budgetMajor - g.parentTotal) : 0;
    const annualRolloverPart = annualRolloverByGroup[gIdx]!;
    const overMonthly = useBudgetSplit
      ? hasBgt
        ? Math.max(0, g.parentTotal - g.budgetMajor)
        : g.parentTotal
      : 0;
    const unexpectedPart = Math.max(0, overMonthly - annualRolloverPart);

    // Target vertical bands on Col 2 node
    const expectedFillH =
      expectedPart > 0 ? (hasBgt ? Math.min(fillH, (expectedPart / cap) * containerH) : fillH) : 0;
    const remFillAfterExpected = Math.max(0, fillH - expectedFillH);
    const totalOverPart = annualRolloverPart + unexpectedPart;
    const annualRolloverFillH =
      annualRolloverPart > 0 && totalOverPart > 0
        ? Math.max(2, (annualRolloverPart / totalOverPart) * remFillAfterExpected)
        : 0;
    const unexpectedFillH =
      unexpectedPart > 0
        ? hasBgt
          ? Math.max(2, remFillAfterExpected - annualRolloverFillH)
          : fillH
        : 0;
    const unspentBoxH = unspentPart > 0 ? Math.max(0, containerH - fillH) : 0;

    // Source vertical bands on Col 1
    const expSpentOutH =
      expectedSpentMajor > 0 && expectedPart > 0
        ? (expectedPart / expectedSpentMajor) * expSpentH
        : 0;
    const expSpentOutYTop = curExpSpentOutY;
    const expSpentOutYBot = Math.min(expNodeY + expSpentH, curExpSpentOutY + expSpentOutH);
    curExpSpentOutY = expSpentOutYBot;

    const expUnspentOutH =
      expectedUnspentMajor > 0 && unspentPart > 0
        ? (unspentPart / expectedUnspentMajor) * expUnspentH
        : 0;
    const expUnspentOutYTop = curExpUnspentOutY;
    const expUnspentOutYBot = Math.min(expNodeY + expNodeH, curExpUnspentOutY + expUnspentOutH);
    curExpUnspentOutY = expUnspentOutYBot;

    const surUnexpOutH =
      unexpectedSpentMajor > 0 && unexpectedPart > 0
        ? (unexpectedPart / unexpectedSpentMajor) * surUnexpectedH
        : 0;
    const surUnexpOutYTop = curSurUnexpectedOutY;
    const surUnexpOutYBot = Math.min(surNodeY + surUnexpectedH, curSurUnexpectedOutY + surUnexpOutH);
    curSurUnexpectedOutY = surUnexpOutYBot;

    const annualOutH =
      annualRolloverSpentMajor > 0 && annualRolloverPart > 0
        ? (annualRolloverPart / annualRolloverSpentMajor) * annualCol1H
        : 0;
    const annualOutYTop = curAnnualOutY;
    const annualOutYBot = Math.min(annualCol1Y + annualCol1H, curAnnualOutY + annualOutH);
    curAnnualOutY = annualOutYBot;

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
      expectedFillH,
      annualRolloverFillH,
      unexpectedFillH,
      unspentBoxH,
      expectedPart,
      annualRolloverPart,
      unspentPart,
      unexpectedPart,
      budgetLineY,
      expSpentOutYTop,
      expSpentOutYBot,
      expUnspentOutYTop,
      expUnspentOutYBot,
      surUnexpOutYTop,
      surUnexpOutYBot,
      annualOutYTop,
      annualOutYBot,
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
        <PieChartMetricsHeader
          currency={currency}
          grandTotal={grandTotal}
          totalBudgetMajor={totalBudgetMajor}
          budgetUsagePct={budgetUsagePct}
          surplusMajor={surplusMajor}
          hasSurplus={hasSurplus}
          isFallbackIncome={isFallbackIncome}
          savingsRate={savingsRate}
          centerTitle={centerTitle}
          subtitle={subtitle}
        />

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
            {/* Stage 1a Ribbon: Income -> Expected Budget Pool (Spent solid + Reserved translucent) */}
            {incomeToExpSpentH > 0 && (
              <path
                d={sankeyRibbonPath(
                  col0X + nodeW,
                  incomeNodeY,
                  incomeNodeY + incomeToExpSpentH,
                  col1X,
                  expNodeY,
                  expNodeY + Math.min(expFromIncomeH, expSpentH)
                )}
                fill="#a86464"
                opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.22 : 0.56}
                style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: useBudgetSplit ? "預期花費（已發生實支）" : "當月總支出",
                    amountMajor: expectedSpentMajor,
                    budgetMajor: totalBudgetMajor > 0 ? totalBudgetMajor : undefined,
                    pct: effectiveIncomeMajor > 0 ? (expectedSpentMajor / effectiveIncomeMajor) * 100 : 100,
                    subtitle:
                      totalBudgetMajor > 0
                        ? `預算池 ${fmt(toMinor(totalBudgetMajor, currency), currency)} · 尚餘預留 ${fmt(toMinor(expectedUnspentMajor, currency), currency)}`
                        : undefined,
                    x: (col0X + col1X) / 2,
                    y: expNodeY + expSpentH / 2,
                  });
                }}
              />
            )}
            {useBudgetSplit && incomeToExpUnspentH > 0 && (
              <path
                d={sankeyRibbonPath(
                  col0X + nodeW,
                  incomeNodeY + incomeToExpSpentH,
                  incomeNodeY + incomeToExpH,
                  col1X,
                  expNodeY + Math.min(expFromIncomeH, expSpentH),
                  expNodeY + expFromIncomeH
                )}
                fill="#6366f1"
                opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.1 : 0.22}
                style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "預期花費（預留未花預算）",
                    amountMajor: expectedUnspentMajor,
                    budgetMajor: totalBudgetMajor,
                    pct: effectiveIncomeMajor > 0 ? (expectedUnspentMajor / effectiveIncomeMajor) * 100 : 0,
                    subtitle: `已預留給本月尚未扣款之預算項目（如貸款、行等）`,
                    x: (col0X + col1X) / 2,
                    y: expNodeY + expSpentH + expUnspentH / 2,
                  });
                }}
              />
            )}
            {effectiveIncomeMajor > 0 && expSpentH >= 20 && (
              <text
                x={(col0X + nodeW + col1X) / 2}
                y={(incomeNodeY + incomeToExpSpentH / 2 + expNodeY + Math.min(expFromIncomeH, expSpentH) / 2) / 2 + 4}
                textAnchor="middle"
                fill="rgba(255, 255, 255, 0.9)"
                fontSize={11.5}
                fontWeight={700}
                fontFamily="monospace"
                style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
              >
                {useBudgetSplit
                  ? `實支 ${((expectedSpentMajor / effectiveIncomeMajor) * 100).toFixed(1)}%`
                  : `${((grandTotal / effectiveIncomeMajor) * 100).toFixed(1)}%`}
              </text>
            )}
            {useBudgetSplit && effectiveIncomeMajor > 0 && expUnspentH >= 24 && (
              <text
                x={(col0X + nodeW + col1X) / 2}
                y={(incomeNodeY + incomeToExpSpentH + incomeToExpUnspentH / 2 + expNodeY + expSpentH + expUnspentH / 2) / 2 + 4}
                textAnchor="middle"
                fill="rgba(199, 210, 254, 0.85)"
                fontSize={11}
                fontWeight={600}
                fontFamily="monospace"
                style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
              >
                {`預留 ${((expectedUnspentMajor / effectiveIncomeMajor) * 100).toFixed(1)}%`}
              </text>
            )}

            {/* Stage 1b Ribbon: Deficit -> Budget / Unexpected Overflow */}
            {effectiveDeficitMajor > 0 && (
              <path
                d={sankeyRibbonPath(
                  col0X + nodeW,
                  deficitNodeY,
                  deficitNodeY + deficitNodeH,
                  col1X,
                  expFromIncomeH < expNodeH ? expNodeY + expFromIncomeH : surNodeY + surFromIncomeH,
                  expFromIncomeH < expNodeH ? expNodeY + expNodeH : surNodeY + surNodeH
                )}
                fill="#f97316"
                opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.22 : 0.5}
                style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "當月超支 (動用既有資金)",
                    amountMajor: effectiveDeficitMajor,
                    subtitle: "預算與非預期支出合計超過當月實領月薪部分",
                    x: (col0X + col1X) / 2,
                    y: deficitNodeY + deficitNodeH / 2,
                  });
                }}
              />
            )}

            {/* Stage 1c Ribbon: Income -> Surplus Pool */}
            {hasCol1Bot && incomeToSurplusVal > 0 && (
              <>
                <path
                  d={sankeyRibbonPath(
                    col0X + nodeW,
                    incomeNodeY + incomeToExpH,
                    incomeNodeY + incomeNodeH,
                    col1X,
                    surNodeY,
                    surNodeY + surFromIncomeH
                  )}
                  fill="#15803d"
                  opacity={hoveredGroupIdx !== null || hoveredSubKey !== null ? 0.22 : 0.6}
                  style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                  onMouseEnter={() => {
                    setHoveredGroupIdx(null);
                    setHoveredSubKey(null);
                    setHoveredFlow({
                      title: useBudgetSplit ? "預估餘額（預算外可動用）" : "當月結餘",
                      amountMajor: plannedSurplusMajor,
                      pct: effectiveIncomeMajor > 0 ? (plannedSurplusMajor / effectiveIncomeMajor) * 100 : 0,
                      subtitle: useBudgetSplit
                        ? `已被非預期支出動用 ${fmt(toMinor(unexpectedSpentMajor, currency), currency)} · 淨剩餘 ${fmt(toMinor(Math.max(0, netFreeSurplusMajor), currency), currency)}`
                        : `儲蓄率 ${savingsRate.toFixed(1)}%`,
                      x: (col0X + col1X) / 2,
                      y: surNodeY + surNodeH / 2,
                    });
                  }}
                />
                {surFromIncomeH >= 18 && (
                  <text
                    x={(col0X + nodeW + col1X) / 2}
                    y={(incomeNodeY + incomeToExpH + (incomeNodeH - incomeToExpH) / 2 + surNodeY + surFromIncomeH / 2) / 2 + 4}
                    textAnchor="middle"
                    fill="rgba(255, 255, 255, 0.9)"
                    fontSize={11.5}
                    fontWeight={700}
                    fontFamily="monospace"
                    style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                  >
                    {`${((incomeToSurplusVal / effectiveIncomeMajor) * 100).toFixed(1)}%`}
                  </text>
                )}
              </>
            )}

            {/* Stage 2 Ribbons: Col 1 (Expected Pool & Surplus Pool) -> Col 2 Categories */}
            {/* Stage 1d: Per-Category Annual Budget Rollover (Col 0 Bottom) -> Col 1 Annual Rollover Pool */}
            {hasAnnualRollover && (
              <g>
                <path
                  d={sankeyRibbonPath(
                    col0X + nodeW,
                    annualCol0Y,
                    annualCol0Y + annualCol0H,
                    col1X,
                    annualCol1Y,
                    annualCol1Y + annualCol1H,
                  )}
                  fill="#06b6d4"
                  opacity={hoveredGroupIdx !== null ? 0.16 : 0.34}
                  style={{ transition: "opacity 0.2s ease", cursor: "pointer" }}
                  onMouseEnter={() => {
                    setHoveredGroupIdx(null);
                    setHoveredSubKey(null);
                    setHoveredFlow({
                      title: "各大類自身年度預算動用",
                      amountMajor: annualRolloverSpentMajor,
                      subtitle: annualRolloverBreakdown
                        .map((b) => `${b.name} ${fmt(toMinor(b.amount, currency), currency)}（該類年餘 ${fmt(toMinor(b.remain, currency), currency)}）`)
                        .join(" · "),
                      x: (col0X + col1X) / 2,
                      y: (annualCol0Y + annualCol1Y + annualCol1H / 2) / 2,
                    });
                  }}
                />
                {annualCol1H >= 20 && (
                  <text
                    x={(col0X + nodeW + col1X) / 2}
                    y={(annualCol0Y + annualCol0H / 2 + annualCol1Y + annualCol1H / 2) / 2 + 4}
                    textAnchor="middle"
                    fill="#cffafe"
                    fontSize={11}
                    fontWeight={700}
                    style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                  >
                    {`動用各類年預算 ${fmt(toMinor(annualRolloverSpentMajor, currency), currency)}`}
                  </text>
                )}
              </g>
            )}

            {/* Stage 2 Ribbons: Col 1 (Expected Pool / Surplus Pool / Annual Rollover) -> Major Categories (Col 2) */}
            {catLayout.map(({
              group,
              nodeY,
              fillH,
              expectedFillH,
              annualRolloverFillH,
              unexpectedFillH,
              unspentBoxH,
              expectedPart,
              annualRolloverPart,
              unspentPart,
              unexpectedPart,
              expSpentOutYTop,
              expSpentOutYBot,
              expUnspentOutYTop,
              expUnspentOutYBot,
              surUnexpOutYTop,
              surUnexpOutYBot,
              annualOutYTop,
              annualOutYBot,
            }) => {
              const isHovered = hoveredGroupIdx === group.gIdx;
              const isDimmed = hoveredGroupIdx !== null && !isHovered;
              const isOverBgt = group.budgetMajor > 0 && group.parentTotal > group.budgetMajor;
              const salaryPct = effectiveIncomeMajor > 0 ? (group.parentTotal / effectiveIncomeMajor) * 100 : 0;

              return (
                <g key={`ribbon_major_${group.gIdx}`}>
                  {/* 2a: Expected Pool (Spent) -> Budgeted Category Water-Fill */}
                  {expectedPart > 0 && expectedFillH > 0 && (
                    <path
                      d={sankeyRibbonPath(
                        col1X + nodeW,
                        expSpentOutYTop,
                        expSpentOutYBot,
                        col2X,
                        nodeY,
                        nodeY + expectedFillH
                      )}
                      fill={group.color}
                      opacity={isHovered ? 0.76 : isDimmed ? 0.1 : 0.46}
                      style={{ transition: "opacity 0.18s ease", cursor: onSelectCategory ? "pointer" : "default" }}
                      onClick={() => handleCategoryClick(group)}
                      onMouseEnter={() => {
                        setHoveredGroupIdx(group.gIdx);
                        setHoveredSubKey(null);
                        setHoveredFlow({
                          title: `${group.parentName}（預期預算內實支）`,
                          amountMajor: expectedPart,
                          budgetMajor: group.budgetMajor > 0 ? group.budgetMajor : undefined,
                          pct: group.pct,
                          salaryPct,
                          subtitle: group.items
                            .slice(0, 4)
                            .map((i) => `${i.name} ${fmt(toMinor(i.numVal, currency), currency)}`)
                            .join(" · "),
                          x: (col1X + col2X) / 2,
                          y: (expSpentOutYTop + nodeY + expectedFillH / 2) / 2,
                        });
                      }}
                    />
                  )}

                  {/* 2b: Expected Pool (Reserved Unspent) -> Budgeted Category Remaining Container (subtle ghost ribbon) */}
                  {useBudgetSplit && unspentPart > 0 && unspentBoxH > 0 && (
                    <path
                      d={sankeyRibbonPath(
                        col1X + nodeW,
                        expUnspentOutYTop,
                        expUnspentOutYBot,
                        col2X,
                        nodeY + fillH,
                        nodeY + fillH + unspentBoxH
                      )}
                      fill={group.color}
                      opacity={isHovered ? 0.26 : isDimmed ? 0.03 : 0.09}
                      style={{ transition: "opacity 0.18s ease", cursor: "pointer" }}
                      onMouseEnter={() => {
                        setHoveredGroupIdx(group.gIdx);
                        setHoveredSubKey(null);
                        setHoveredFlow({
                          title: `${group.parentName}（預留未花預算）`,
                          amountMajor: unspentPart,
                          budgetMajor: group.budgetMajor,
                          subtitle: `已支 ${fmt(toMinor(group.parentTotal, currency), currency)} / 預算 ${fmt(toMinor(group.budgetMajor, currency), currency)}`,
                          x: (col1X + col2X) / 2,
                          y: (expUnspentOutYTop + nodeY + fillH + unspentBoxH / 2) / 2,
                        });
                      }}
                    />
                  )}

                  {/* 2b-annual: Per-Category Annual Rollover Pool (Cyan) -> Category Over-Monthly Segment */}
                  {useBudgetSplit && annualRolloverPart > 0 && annualRolloverFillH > 0 && (
                    <path
                      d={sankeyRibbonPath(
                        col1X + nodeW,
                        annualOutYTop,
                        annualOutYBot,
                        col2X,
                        nodeY + expectedFillH,
                        nodeY + expectedFillH + annualRolloverFillH
                      )}
                      fill="#06b6d4"
                      opacity={isHovered ? 0.84 : isDimmed ? 0.1 : 0.56}
                      style={{ transition: "opacity 0.18s ease", cursor: onSelectCategory ? "pointer" : "default" }}
                      onClick={() => handleCategoryClick(group)}
                      onMouseEnter={() => {
                        setHoveredGroupIdx(group.gIdx);
                        setHoveredSubKey(null);
                        setHoveredFlow({
                          title: `${group.parentName}（動用該大類自身年度預算）`,
                          amountMajor: annualRolloverPart,
                          budgetMajor: group.annualBudgetMajor > 0 ? group.annualBudgetMajor : undefined,
                          pct: group.pct,
                          salaryPct,
                          subtitle: `不扣本月薪資餘額 · 「${group.parentName}」今年累計已支 ${fmt(toMinor(group.ytdActualMajor, currency), currency)} / 年預算 ${fmt(toMinor(group.annualBudgetMajor, currency), currency)}（剩餘 ${fmt(toMinor(group.annualRemainingAfterMajor, currency), currency)}）`,
                          x: (col1X + col2X) / 2,
                          y: (annualOutYTop + nodeY + expectedFillH + annualRolloverFillH / 2) / 2,
                        });
                      }}
                    />
                  )}

                  {/* 2c: Surplus Pool (Amber slice) -> True Unexpected / Over-Annual-Budget Expense */}
                  {useBudgetSplit && unexpectedPart > 0 && unexpectedFillH > 0 && (
                    <path
                      d={sankeyRibbonPath(
                        col1X + nodeW,
                        surUnexpOutYTop,
                        surUnexpOutYBot,
                        col2X,
                        nodeY + expectedFillH + annualRolloverFillH,
                        nodeY + expectedFillH + annualRolloverFillH + unexpectedFillH
                      )}
                      fill={isOverBgt ? "#ef4444" : "#fb923c"}
                      opacity={isHovered ? 0.84 : isDimmed ? 0.1 : 0.56}
                      style={{ transition: "opacity 0.18s ease", cursor: onSelectCategory ? "pointer" : "default" }}
                      onClick={() => handleCategoryClick(group)}
                      onMouseEnter={() => {
                        setHoveredGroupIdx(group.gIdx);
                        setHoveredSubKey(null);
                        setHoveredFlow({
                          title: `${group.parentName}（${isOverBgt ? "超出該大類年度預算 · 由月薪餘額支應" : "非預期支出 · 由月薪餘額支應"}）`,
                          amountMajor: unexpectedPart,
                          budgetMajor: group.budgetMajor > 0 ? group.budgetMajor : undefined,
                          pct: group.pct,
                          salaryPct,
                          subtitle: `直接消耗當月預估餘額 ${
                            plannedSurplusMajor > 0
                              ? `(${((unexpectedPart / plannedSurplusMajor) * 100).toFixed(1)}%)`
                              : ""
                          }`,
                          x: (col1X + col2X) / 2,
                          y: (surUnexpOutYTop + nodeY + expectedFillH + annualRolloverFillH + unexpectedFillH / 2) / 2,
                        });
                      }}
                    />
                  )}
                </g>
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
            {effectiveDeficitMajor > 0 && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "當月超支差額",
                    amountMajor: effectiveDeficitMajor,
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
                  {fmt(toMinor(effectiveDeficitMajor, currency), currency)}
                </text>
              </g>
            )}

            {/* Col 0 Node: Per-Category Annual Budget Rollover Pool (Cyan) */}
            {hasAnnualRollover && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "各類年度累積預算（依大類各自年餘額扣抵）",
                    amountMajor: annualRolloverSpentMajor,
                    subtitle: annualRolloverBreakdown
                      .map((b) => `${b.name} ${fmt(toMinor(b.amount, currency), currency)}（年餘 ${fmt(toMinor(b.remain, currency), currency)}）`)
                      .join(" · "),
                    x: col0X + nodeW + 40,
                    y: annualCol0Y + annualCol0H / 2,
                  });
                }}
              >
                <rect x={col0X} y={annualCol0Y} width={nodeW} height={annualCol0H} rx={4} fill="#06b6d4" />
                <text x={col0X - 12} y={annualCol0Y + annualCol0H / 2 - 2} textAnchor="end" fill="#67e8f9" fontSize={11.5} fontWeight={700}>
                  各類年度預算
                </text>
                <text x={col0X - 12} y={annualCol0Y + annualCol0H / 2 + 13} textAnchor="end" fill="#22d3ee" fontSize={10.5} fontFamily="monospace" fontWeight={600}>
                  {fmt(toMinor(annualRolloverSpentMajor, currency), currency)}
                </text>
              </g>
            )}

            {/* Col 1 Top Node: Expected Expense Budget Pool (Solid = Spent, Dashed = Reserved) */}
            <g
              style={{ cursor: "pointer" }}
              onMouseEnter={() => {
                setHoveredGroupIdx(null);
                setHoveredSubKey(null);
                setHoveredFlow({
                  title: useBudgetSplit ? "預期花費（月預算池）" : "當月總支出",
                  amountMajor: expectedSpentMajor,
                  budgetMajor: totalBudgetMajor > 0 ? totalBudgetMajor : undefined,
                  subtitle: useBudgetSplit
                    ? `已實支 ${fmt(toMinor(expectedSpentMajor, currency), currency)} · 預留未花 ${fmt(toMinor(expectedUnspentMajor, currency), currency)}`
                    : undefined,
                  x: col1X + nodeW / 2,
                  y: expNodeY + expNodeH / 2,
                });
              }}
            >
              {useBudgetSplit ? (
                <>
                  {/* Outer Budget Pool Container */}
                  <rect
                    x={col1X}
                    y={expNodeY}
                    width={nodeW}
                    height={expNodeH}
                    rx={4}
                    fill="rgba(129, 140, 248, 0.14)"
                    stroke="#818cf8"
                    strokeOpacity={0.85}
                    strokeWidth={1.5}
                    strokeDasharray="4 3"
                  />
                  {/* Inner Solid Spent Portion */}
                  {expSpentH > 0 && (
                    <rect
                      x={col1X + 1.5}
                      y={expNodeY + 1.5}
                      width={nodeW - 3}
                      height={Math.max(3, expSpentH - 3)}
                      rx={2.5}
                      fill={isTotalOverBudget ? "#ef4444" : "#f08c8c"}
                    />
                  )}
                </>
              ) : (
                <rect x={col1X} y={expNodeY} width={nodeW} height={expNodeH} rx={4} fill="#f08c8c" />
              )}
              <text x={col1X + nodeW / 2} y={expNodeY - 12} textAnchor="middle" fill="#e2e8f0" fontSize={12.5} fontWeight={700}>
                {useBudgetSplit
                  ? `預期花費 ${fmt(toMinor(totalBudgetMajor, currency), currency)}`
                  : "當月總支出"}
              </text>
            </g>

            {/* Col 1 Bottom Node: Surplus Pool (Amber = Eaten by Unexpected, Green = Net Free Surplus) */}
            {hasCol1Bot && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: useBudgetSplit ? "預估餘額（預算外可動用）" : "當月結餘",
                    amountMajor: useBudgetSplit ? plannedSurplusMajor : surplusMajor,
                    pct: useBudgetSplit
                      ? effectiveIncomeMajor > 0
                        ? (plannedSurplusMajor / effectiveIncomeMajor) * 100
                        : 0
                      : savingsRate,
                    subtitle: useBudgetSplit
                      ? `非預期花費 −${fmt(toMinor(unexpectedSpentMajor, currency), currency)} → 淨剩餘 ${fmt(toMinor(netFreeSurplusMajor, currency), currency)}`
                      : undefined,
                    x: col1X + nodeW / 2,
                    y: surNodeY + surNodeH / 2,
                  });
                }}
              >
                {/* Green Net Surplus Base */}
                <rect x={col1X} y={surNodeY} width={nodeW} height={surNodeH} rx={4} fill="#10b981" />
                {/* Top Amber Slice = Eaten by Unexpected Expenses */}
                {useBudgetSplit && surUnexpectedH > 0 && (
                  <rect
                    x={col1X}
                    y={surNodeY}
                    width={nodeW}
                    height={surUnexpectedH}
                    rx={surNetH > 0 ? 2 : 4}
                    fill="#fb923c"
                  />
                )}
                <text x={col1X + nodeW / 2} y={surNodeY + surNodeH + 17} textAnchor="middle" fill="#e2e8f0" fontSize={12} fontWeight={700}>
                  {useBudgetSplit
                    ? unexpectedSpentMajor > 0
                      ? `餘額（非預期 −${fmt(toMinor(unexpectedSpentMajor, currency), currency)} · 淨剩 ${fmt(toMinor(Math.max(0, netFreeSurplusMajor), currency), currency)}）`
                      : `預估餘額 ${fmt(toMinor(plannedSurplusMajor, currency), currency)}`
                    : "當月結餘"}
                </text>
              </g>
            )}

            {/* Col 1 Bottom Node: Per-Category Annual Rollover Pool */}
            {hasAnnualRollover && (
              <g
                style={{ cursor: "pointer" }}
                onMouseEnter={() => {
                  setHoveredGroupIdx(null);
                  setHoveredSubKey(null);
                  setHoveredFlow({
                    title: "本月動用各類自身年度預算",
                    amountMajor: annualRolloverSpentMajor,
                    subtitle: annualRolloverBreakdown
                      .map((b) => `${b.name} ${fmt(toMinor(b.amount, currency), currency)}`)
                      .join(" · "),
                    x: col1X + nodeW / 2,
                    y: annualCol1Y + annualCol1H / 2,
                  });
                }}
              >
                <rect x={col1X} y={annualCol1Y} width={nodeW} height={annualCol1H} rx={4} fill="#06b6d4" />
                <text x={col1X + nodeW / 2} y={annualCol1Y + annualCol1H + 16} textAnchor="middle" fill="#67e8f9" fontSize={11.5} fontWeight={700}>
                  {`各類年預算動用 ${fmt(toMinor(annualRolloverSpentMajor, currency), currency)}`}
                </text>
              </g>
            )}

            {/* Col 2 Nodes: Major Category Budget Ghost Containers with Water-Fill Actual Bar */}
            {catLayout.map(({
              group,
              nodeY,
              nodeH,
              fillH,
              expectedFillH,
              annualRolloverFillH,
              unexpectedFillH,
              annualRolloverPart,
              unexpectedPart,
              budgetLineY,
              expandToCol3,
            }) => {
              const isHovered = hoveredGroupIdx === group.gIdx;
              const isDimmed = hoveredGroupIdx !== null && !isHovered;
              const midY = nodeY + nodeH / 2;
              const hasBgt = group.budgetMajor > 0;
              const isUnspent = group.parentTotal <= 0;
              const bgtPct = hasBgt ? (group.parentTotal / group.budgetMajor) * 100 : 0;
              const isOverBgt = hasBgt && group.parentTotal > group.budgetMajor;
              const isTrueOverAnnual = hasBgt && unexpectedPart > 0;
              const isAnnualCovered = hasBgt && annualRolloverPart > 0 && !isTrueOverAnnual;
              const salaryPct = effectiveIncomeMajor > 0 ? (group.parentTotal / effectiveIncomeMajor) * 100 : 0;
              const barColor = isTrueOverAnnual ? "#ef4444" : isAnnualCovered ? "#06b6d4" : group.color;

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
                      {/* Inner Water-Fill Bar (Actual Spent: Monthly + Cyan Annual Rollover + Red True Over) */}
                      {expectedFillH > 0 && (
                        <rect
                          x={col2X + 1.5}
                          y={nodeY + 1.5}
                          width={col2NodeW - 3}
                          height={Math.max(2, expectedFillH - (annualRolloverFillH > 0 || unexpectedFillH > 0 ? 1.5 : 3))}
                          rx={2.5}
                          fill={group.color}
                          fillOpacity={0.92}
                        />
                      )}
                      {annualRolloverFillH > 0 && (
                        <rect
                          x={col2X + 1.5}
                          y={nodeY + expectedFillH}
                          width={col2NodeW - 3}
                          height={Math.max(2, annualRolloverFillH - (unexpectedFillH > 0 ? 0 : 1.5))}
                          rx={2}
                          fill="#06b6d4"
                          fillOpacity={0.95}
                        />
                      )}
                      {unexpectedFillH > 0 && (
                        <rect
                          x={col2X + 1.5}
                          y={nodeY + expectedFillH + annualRolloverFillH}
                          width={col2NodeW - 3}
                          height={Math.max(2, unexpectedFillH - 1.5)}
                          rx={2}
                          fill="#ef4444"
                          fillOpacity={0.95}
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
                              : isTrueOverAnnual
                              ? "#ef4444"
                              : isAnnualCovered
                              ? "#06b6d4"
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
                        <tspan
                          fill={
                            isTrueOverAnnual
                              ? "#fca5a5"
                              : isAnnualCovered
                              ? "#67e8f9"
                              : isUnspent
                              ? "#64748b"
                              : "#cbd5e1"
                          }
                          fontFamily="monospace"
                          fontWeight={600}
                        >
                          {` · ${fmt(toMinor(group.parentTotal, currency), currency)}`}
                        </tspan>
                        {hasBgt ? (
                          isAnnualCovered ? (
                            <tspan fill="#22d3ee" fontFamily="monospace" fontWeight={500}>
                              {` / 月 ${fmt(toMinor(group.budgetMajor, currency), currency)} (+年預算 ${fmt(toMinor(annualRolloverPart, currency), currency)} · 年餘 ${fmt(toMinor(group.annualRemainingAfterMajor, currency), currency)})`}
                            </tspan>
                          ) : (
                            <tspan fill={isTrueOverAnnual ? "#f87171" : "#94a3b8"} fontFamily="monospace" fontWeight={500}>
                              {` / ${fmt(toMinor(group.budgetMajor, currency), currency)} (${bgtPct.toFixed(0)}%)`}
                            </tspan>
                          )
                        ) : (
                          <tspan fill="#fdba74" fontFamily="monospace" fontWeight={600}>
                            {useBudgetSplit ? ` [非預期 · 占薪 ${salaryPct.toFixed(1)}%]` : ` (${group.pct.toFixed(1)}%)`}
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

          <PieChartSankeyLegendAndTooltip
            totalBudgetMajor={totalBudgetMajor}
            hoveredFlow={hoveredFlow}
            currency={currency}
            svgWidth={W}
            svgHeight={H}
          />
        </div>
      </div>

      {/* Unified Major Category Breakdown Cards Grid */}
      <PieChartBreakdownGrid
        groups={groups}
        currency={currency}
        selectedMonth={selectedMonth}
        effectiveIncomeMajor={effectiveIncomeMajor}
        expandedParents={expandedParents}
        hoveredGroupIdx={hoveredGroupIdx}
        hoveredSubKey={hoveredSubKey}
        hasOnSelectCategory={Boolean(onSelectCategory)}
        onToggleExpand={toggleExpand}
        onHoverGroup={setHoveredGroupIdx}
        onHoverSub={setHoveredSubKey}
        onSelectCategoryGroup={handleCategoryClick}
        onSelectSubCategory={handleSubCategoryClick}
      />
    </div>
  );
}

// Keep export PieChart interface for backward compatibility
export { HierarchyPieChart as PieChart };
