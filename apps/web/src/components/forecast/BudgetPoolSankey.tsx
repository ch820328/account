"use client";

import React, { useMemo, useState } from "react";
import { fmt } from "@/lib/format";

export type BudgetPoolKey = "salary" | "bonus" | "stock";

export interface SankeyCategoryFlow {
  id: string;
  name: string;
  color: string;
  totalMinor: bigint;
  salaryMinor: bigint;
  bonusMinor: bigint;
  stockMinor: bigint;
}

export interface SankeyPoolItem {
  id: string;
  name: string;
  parentName: string;
  color: string;
  minor: bigint;
  sharesNeeded?: number;
}

export interface BudgetPoolSankeyProps {
  targetYear: number;
  currency: string;
  activePool: BudgetPoolKey;
  onSelectPool: (pool: BudgetPoolKey) => void;
  annualPayrollNetMinor: bigint;
  annualBonusMinor: bigint;
  annualRsuMinor: bigint;
  rsuTotalShares: number;
  gsuSharesToSell: number;
  gsuSharesRemaining: number;
  categories: SankeyCategoryFlow[];
  bonusItems: SankeyPoolItem[];
  stockItems: SankeyPoolItem[];
}

function fmtCompact(minor: bigint): string {
  const v = Math.round(Number(minor) / 100);
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (abs >= 10000) {
    const wan = abs / 10000;
    return `${sign}$${wan >= 100 ? Math.round(wan) : wan.toFixed(1).replace(/\.0$/, "")}萬`;
  }
  return `${sign}$${abs.toLocaleString()}`;
}

function sankeyRibbonPath(
  x0: number,
  y0Top: number,
  y0Bot: number,
  x1: number,
  y1Top: number,
  y1Bot: number,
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

const POOL_META: Record<
  BudgetPoolKey,
  { label: string; shortLabel: string; color: string; lightColor: string }
> = {
  salary: { label: "💼 實領月薪", shortLabel: "月薪", color: "#10b981", lightColor: "#6ee7b7" },
  bonus: { label: "🎁 年度獎金", shortLabel: "獎金", color: "#f59e0b", lightColor: "#fde68a" },
  stock: { label: "📈 GSU 歸屬", shortLabel: "GSU", color: "#38bdf8", lightColor: "#7dd3fc" },
};

interface TooltipInfo {
  title: string;
  amountText: string;
  subtitle?: string;
  x: number;
  y: number;
}

export function BudgetPoolSankey({
  targetYear,
  currency,
  activePool,
  onSelectPool,
  annualPayrollNetMinor,
  annualBonusMinor,
  annualRsuMinor,
  rsuTotalShares,
  gsuSharesToSell,
  gsuSharesRemaining,
  categories,
  bonusItems,
  stockItems,
}: BudgetPoolSankeyProps) {
  const [viewMode, setViewMode] = useState<"overview" | "single">("overview");
  const [hoveredPool, setHoveredPool] = useState<BudgetPoolKey | null>(null);
  const [hoveredTargetId, setHoveredTargetId] = useState<string | null>(null);
  const [hoveredRibbonKey, setHoveredRibbonKey] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<TooltipInfo | null>(null);

  const salaryOutMinor = useMemo(
    () => categories.reduce((s, c) => s + c.salaryMinor, 0n),
    [categories],
  );
  const bonusOutMinor = useMemo(
    () => categories.reduce((s, c) => s + c.bonusMinor, 0n),
    [categories],
  );
  const stockOutMinor = useMemo(
    () => categories.reduce((s, c) => s + c.stockMinor, 0n),
    [categories],
  );

  const salarySurplusMinor = annualPayrollNetMinor > salaryOutMinor ? annualPayrollNetMinor - salaryOutMinor : 0n;
  const bonusSurplusMinor = annualBonusMinor > bonusOutMinor ? annualBonusMinor - bonusOutMinor : 0n;
  const stockSurplusMinor = annualRsuMinor > stockOutMinor ? annualRsuMinor - stockOutMinor : 0n;

  const totalCompMinor = annualPayrollNetMinor + annualBonusMinor + annualRsuMinor;
  const totalOutMinor = salaryOutMinor + bonusOutMinor + stockOutMinor;

  // ==================== MODE 1: 3-POOL OVERVIEW SANKEY ====================
  const overviewLayout = useMemo(() => {
    const W = 1040;
    const padTop = 24;
    const padBot = 24;
    const nodeW = 14;
    const col0X = 175;
    const col1X = 650;

    // Left nodes: active income pools (use max(income, out) so deficit pools still render ribbons cleanly)
    const rawPools: {
      key: BudgetPoolKey;
      label: string;
      color: string;
      lightColor: string;
      incomeMinor: bigint;
      outMinor: bigint;
      displayVal: number;
      subText: string;
    }[] = [
      {
        key: "salary" as const,
        label: POOL_META.salary.label,
        color: POOL_META.salary.color,
        lightColor: POOL_META.salary.lightColor,
        incomeMinor: annualPayrollNetMinor,
        outMinor: salaryOutMinor,
        displayVal: Math.max(Number(annualPayrollNetMinor), Number(salaryOutMinor)) / 100,
        subText: fmt(annualPayrollNetMinor, currency),
      },
      {
        key: "bonus" as const,
        label: POOL_META.bonus.label,
        color: POOL_META.bonus.color,
        lightColor: POOL_META.bonus.lightColor,
        incomeMinor: annualBonusMinor,
        outMinor: bonusOutMinor,
        displayVal: Math.max(Number(annualBonusMinor), Number(bonusOutMinor)) / 100,
        subText: fmt(annualBonusMinor, currency),
      },
      {
        key: "stock" as const,
        label: POOL_META.stock.label,
        color: POOL_META.stock.color,
        lightColor: POOL_META.stock.lightColor,
        incomeMinor: annualRsuMinor,
        outMinor: stockOutMinor,
        displayVal: Math.max(Number(annualRsuMinor), Number(stockOutMinor)) / 100,
        subText: `${fmt(annualRsuMinor, currency)} (${rsuTotalShares}股)`,
      },
    ].filter((p) => p.displayVal > 0);

    // Right nodes: Categories ordered by pool affinity (pure salary -> salary+bonus -> stock-involved) + Cash Surplus + GSU Retained
    type RightNode = {
      id: string;
      label: string;
      color: string;
      totalMinor: bigint;
      salaryMinor: bigint;
      bonusMinor: bigint;
      stockMinor: bigint;
      isSavings?: boolean;
      extraSub?: string;
    };

    const catNodes: RightNode[] = categories
      .filter((c) => c.salaryMinor + c.bonusMinor + c.stockMinor > 0n)
      .map((c) => ({
        id: c.id,
        label: c.name,
        color: c.color,
        totalMinor: c.salaryMinor + c.bonusMinor + c.stockMinor,
        salaryMinor: c.salaryMinor,
        bonusMinor: c.bonusMinor,
        stockMinor: c.stockMinor,
      }))
      .sort((a, b) => {
        // Group by pool affinity to minimize ribbon crossings
        const rank = (n: RightNode) => {
          if (n.stockMinor > 0n) return 2;
          if (n.bonusMinor > 0n) return 1;
          return 0;
        };
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return Number(b.totalMinor - a.totalMinor);
      });

    const rightNodes: RightNode[] = [...catNodes];
    if (salarySurplusMinor + bonusSurplusMinor > 0n) {
      rightNodes.push({
        id: "__cash_surplus__",
        label: "💰 年度現金結餘",
        color: "#22c55e",
        totalMinor: salarySurplusMinor + bonusSurplusMinor,
        salaryMinor: salarySurplusMinor,
        bonusMinor: bonusSurplusMinor,
        stockMinor: 0n,
        isSavings: true,
      });
    }
    if (stockSurplusMinor > 0n) {
      rightNodes.push({
        id: "__gsu_retained__",
        label: "💎 GSU 保留股數",
        color: "#0ea5e9",
        totalMinor: stockSurplusMinor,
        salaryMinor: 0n,
        bonusMinor: 0n,
        stockMinor: stockSurplusMinor,
        isSavings: true,
        extraSub: `約保留 ${gsuSharesRemaining.toFixed(1)} 股`,
      });
    }

    const rowGap = 11;
    const minRowH = 22;
    const leftGap = 24;

    const totalLeftVal = rawPools.reduce((s, p) => s + p.displayVal, 0) || 1;
    const totalRightVal = rightNodes.reduce((s, n) => s + Number(n.totalMinor) / 100, 0) || 1;
    const maxTotalVal = Math.max(totalLeftVal, totalRightVal);

    const minNeededRightH = rightNodes.length * (minRowH + rowGap) + padTop + padBot;
    const H = Math.max(360, minNeededRightH);
    const usableRightH = H - padTop - padBot - Math.max(0, rightNodes.length - 1) * rowGap;
    const usableLeftH = H - padTop - padBot - Math.max(0, rawPools.length - 1) * leftGap;

    // Compute right node heights with a floor so every category is legible
    const rawRightHeights = rightNodes.map((n) =>
      Math.max(minRowH, ((Number(n.totalMinor) / 100) / maxTotalVal) * usableRightH),
    );
    const sumRightH = rawRightHeights.reduce((s, h) => s + h, 0);
    const rightScale = sumRightH > usableRightH ? usableRightH / sumRightH : 1;

    let curRY = padTop + Math.max(0, (usableRightH - sumRightH * rightScale) / 2);
    const placedRight = rightNodes.map((n, idx) => {
      const h = Math.max(14, rawRightHeights[idx]! * rightScale);
      const y = curRY;
      curRY += h + rowGap;
      return { node: n, y, h, inCursor: y };
    });

    // Compute left pool heights
    const rawLeftHeights = rawPools.map((p) =>
      Math.max(28, (p.displayVal / maxTotalVal) * usableLeftH),
    );
    const sumLeftH = rawLeftHeights.reduce((s, h) => s + h, 0);
    const leftScale = sumLeftH > usableLeftH ? usableLeftH / sumLeftH : 1;

    let curLY = padTop + Math.max(0, (usableLeftH - sumLeftH * leftScale) / 2);
    const placedLeft = rawPools.map((p, idx) => {
      const h = Math.max(24, rawLeftHeights[idx]! * leftScale);
      const y = curLY;
      curLY += h + leftGap;
      return { pool: p, y, h, outCursor: y };
    });

    // Build ribbons from each left pool to each right node
    const ribbons: {
      key: string;
      poolKey: BudgetPoolKey;
      targetId: string;
      targetLabel: string;
      amountMinor: bigint;
      pctOfPool: number;
      pctOfTarget: number;
      sourceColor: string;
      targetColor: string;
      d: string;
      midX: number;
      midY: number;
      bandH: number;
    }[] = [];

    for (const lp of placedLeft) {
      const poolVal = lp.pool.displayVal || 1;
      for (const rn of placedRight) {
        const amtMinor =
          lp.pool.key === "salary"
            ? rn.node.salaryMinor
            : lp.pool.key === "bonus"
              ? rn.node.bonusMinor
              : rn.node.stockMinor;
        if (amtMinor <= 0n) continue;
        const amtMajor = Number(amtMinor) / 100;
        const targetMajor = Number(rn.node.totalMinor) / 100 || 1;

        const outH = Math.max(2, (amtMajor / poolVal) * lp.h);
        const inH = Math.max(2, (amtMajor / targetMajor) * rn.h);

        const y0Top = lp.outCursor;
        const y0Bot = Math.min(lp.y + lp.h, y0Top + outH);
        lp.outCursor = y0Bot;

        const y1Top = rn.inCursor;
        const y1Bot = Math.min(rn.y + rn.h, y1Top + inH);
        rn.inCursor = y1Bot;

        const d = sankeyRibbonPath(col0X + nodeW, y0Top, y0Bot, col1X, y1Top, y1Bot);
        ribbons.push({
          key: `${lp.pool.key}__${rn.node.id}`,
          poolKey: lp.pool.key,
          targetId: rn.node.id,
          targetLabel: rn.node.label,
          amountMinor: amtMinor,
          pctOfPool: lp.pool.incomeMinor > 0n ? (Number(amtMinor) / Number(lp.pool.incomeMinor)) * 100 : 0,
          pctOfTarget: (amtMajor / targetMajor) * 100,
          sourceColor: lp.pool.color,
          targetColor: rn.node.color,
          d,
          midX: (col0X + nodeW + col1X) / 2,
          midY: (y0Top + y0Bot + y1Top + y1Bot) / 4,
          bandH: Math.min(y0Bot - y0Top, y1Bot - y1Top),
        });
      }
    }

    return { W, H, nodeW, col0X, col1X, placedLeft, placedRight, ribbons };
  }, [
    annualPayrollNetMinor,
    annualBonusMinor,
    annualRsuMinor,
    salaryOutMinor,
    bonusOutMinor,
    stockOutMinor,
    salarySurplusMinor,
    bonusSurplusMinor,
    stockSurplusMinor,
    rsuTotalShares,
    gsuSharesRemaining,
    categories,
    currency,
  ]);

  // ==================== MODE 2: FOCUSED SINGLE-POOL 3-STAGE SANKEY ====================
  const singleLayout = useMemo(() => {
    const W = 1040;
    const padTop = 24;
    const padBot = 24;
    const nodeW = 14;
    const col0X = 165;
    const col1X = 430;
    const col2X = 695;

    const poolIncomeMinor =
      activePool === "salary"
        ? annualPayrollNetMinor
        : activePool === "bonus"
          ? annualBonusMinor
          : annualRsuMinor;
    const poolColor = POOL_META[activePool].color;
    const poolLabel = POOL_META[activePool].label;

    const items: { id: string; label: string; sub?: string; color: string; minor: bigint }[] =
      activePool === "salary"
        ? categories
            .filter((c) => c.salaryMinor > 0n)
            .map((c) => ({ id: c.id, label: c.name, color: c.color, minor: c.salaryMinor }))
            .sort((a, b) => Number(b.minor - a.minor))
        : activePool === "bonus"
          ? bonusItems
              .filter((bi) => bi.minor > 0n)
              .map((bi) => ({
                id: bi.id,
                label: bi.name,
                sub: bi.parentName,
                color: bi.color,
                minor: bi.minor,
              }))
              .sort((a, b) => Number(b.minor - a.minor))
          : stockItems
              .filter((si) => si.minor > 0n)
              .map((si) => ({
                id: si.id,
                label: si.name,
                sub: si.sharesNeeded ? `約 ${si.sharesNeeded.toFixed(1)} 股` : si.parentName,
                color: si.color,
                minor: si.minor,
              }))
              .sort((a, b) => Number(b.minor - a.minor));

    const totalAssignedMinor = items.reduce((s, i) => s + i.minor, 0n);
    const surplusMinor = poolIncomeMinor > totalAssignedMinor ? poolIncomeMinor - totalAssignedMinor : 0n;
    const denomMinor = poolIncomeMinor > totalAssignedMinor ? poolIncomeMinor : totalAssignedMinor;
    const denomMajor = Math.max(1, Number(denomMinor) / 100);

    const rowGap = 11;
    const minRowH = 22;
    const H = Math.max(300, items.length * (minRowH + rowGap) + (surplusMinor > 0n ? 60 : 0) + padTop + padBot);
    const usableH = H - padTop - padBot;

    // Col 0: Income node
    const incY = padTop + 12;
    const incH = Math.max(60, usableH - 24);

    const outRatio = denomMajor > 0 ? Math.min(1, Number(totalAssignedMinor) / 100 / denomMajor) : 0;
    const surRatio = denomMajor > 0 ? Math.min(1, Number(surplusMinor) / 100 / denomMajor) : 0;

    // Col 1: Total Assigned Expense + Surplus/Retained
    const midGap = 24;
    const expH = totalAssignedMinor > 0n ? Math.max(28, (usableH - (surplusMinor > 0n ? midGap : 0)) * outRatio) : 0;
    const surH = surplusMinor > 0n ? Math.max(24, (usableH - (totalAssignedMinor > 0n ? midGap : 0)) * surRatio) : 0;
    const totalMidH = expH + surH + (expH > 0 && surH > 0 ? midGap : 0);
    const expY = padTop + Math.max(0, (usableH - totalMidH) / 2);
    const surY = expY + expH + (expH > 0 ? midGap : 0);

    const incOutSplitY = incY + incH * (outRatio / Math.max(0.001, outRatio + surRatio));

    // Col 2: Individual Categories / Items (fed from expNode)
    const usableRightH = Math.max(expH, usableH - (surH > 0 ? surH + 18 : 0));
    const itemAreaH = usableRightH - Math.max(0, items.length - 1) * rowGap;
    const rawItemHeights = items.map((it) =>
      Math.max(
        minRowH,
        totalAssignedMinor > 0n ? (Number(it.minor) / Number(totalAssignedMinor)) * itemAreaH : minRowH,
      ),
    );
    const sumItemH = rawItemHeights.reduce((s, h) => s + h, 0);
    const itemScale = sumItemH > itemAreaH && sumItemH > 0 ? itemAreaH / sumItemH : 1;

    let curIY = padTop;
    let expCursor = expY;
    const placedItems = items.map((it, idx) => {
      const h = Math.max(16, rawItemHeights[idx]! * itemScale);
      const y = curIY;
      curIY += h + rowGap;

      const sliceH =
        totalAssignedMinor > 0n ? (Number(it.minor) / Number(totalAssignedMinor)) * expH : 0;
      const eTop = expCursor;
      const eBot = Math.min(expY + expH, eTop + sliceH);
      expCursor = eBot;

      return {
        item: it,
        y,
        h,
        eTop,
        eBot,
        pctOfPool: poolIncomeMinor > 0n ? (Number(it.minor) / Number(poolIncomeMinor)) * 100 : 0,
      };
    });

    const surplusLabel =
      activePool === "salary"
        ? "💰 月薪結餘"
        : activePool === "bonus"
          ? "💰 獎金剩餘"
          : `💎 保留 ${gsuSharesRemaining.toFixed(1)} 股`;

    return {
      W,
      H,
      nodeW,
      col0X,
      col1X,
      col2X,
      poolIncomeMinor,
      poolColor,
      poolLabel,
      totalAssignedMinor,
      surplusMinor,
      surplusLabel,
      outPct: poolIncomeMinor > 0n ? (Number(totalAssignedMinor) / Number(poolIncomeMinor)) * 100 : 0,
      surPct: poolIncomeMinor > 0n ? (Number(surplusMinor) / Number(poolIncomeMinor)) * 100 : 0,
      incY,
      incH,
      incOutSplitY,
      expY,
      expH,
      surY,
      surH,
      placedItems,
    };
  }, [
    activePool,
    annualPayrollNetMinor,
    annualBonusMinor,
    annualRsuMinor,
    categories,
    bonusItems,
    stockItems,
    gsuSharesRemaining,
  ]);

  if (totalCompMinor <= 0n && totalOutMinor <= 0n) {
    return null;
  }

  return (
    <div
      style={{
        padding: "12px 14px",
        borderRadius: 11,
        background: "rgba(0, 0, 0, 0.28)",
        border: "1px solid rgba(255, 255, 255, 0.08)",
      }}
    >
      {/* Sankey Header + View Mode Toggle */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
            {viewMode === "overview"
              ? `🌊 ${targetYear} 年度三池資金流向圖（月薪・獎金・GSU → 各大類預算與結餘）`
              : `🔍 ${targetYear} ${POOL_META[activePool].label} 分配流向圖`}
          </span>
          <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace" }}>
            {viewMode === "overview"
              ? `總年收 ${fmtCompact(totalCompMinor)} → 總預算 ${fmtCompact(totalOutMinor)}`
              : activePool === "stock"
                ? `歸屬 ${rsuTotalShares} 股 → 預計賣 ${gsuSharesToSell.toFixed(1)} 股 · 保留 ${gsuSharesRemaining.toFixed(1)} 股`
                : `已分配 ${fmt(singleLayout.totalAssignedMinor, currency)} / ${fmt(singleLayout.poolIncomeMinor, currency)}`}
          </span>
        </div>

        <div
          style={{
            display: "inline-flex",
            background: "rgba(0,0,0,0.4)",
            borderRadius: 7,
            padding: 2,
            border: "1px solid rgba(255,255,255,0.1)",
            gap: 2,
          }}
        >
          <button
            type="button"
            onClick={() => setViewMode("overview")}
            style={{
              border: "none",
              borderRadius: 5,
              padding: "3px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              background: viewMode === "overview" ? "rgba(56, 189, 248, 0.24)" : "transparent",
              color: viewMode === "overview" ? "#7dd3fc" : "var(--muted)",
            }}
          >
            🌊 三池總流向
          </button>
          <button
            type="button"
            onClick={() => setViewMode("single")}
            style={{
              border: "none",
              borderRadius: 5,
              padding: "3px 10px",
              fontSize: 11,
              fontWeight: 700,
              cursor: "pointer",
              background: viewMode === "single" ? "rgba(245, 158, 11, 0.24)" : "transparent",
              color: viewMode === "single" ? "#fde68a" : "var(--muted)",
            }}
          >
            🔍 {POOL_META[activePool].shortLabel}單池明細
          </button>
        </div>
      </div>

      {/* SVG Canvas */}
      <div style={{ position: "relative", width: "100%" }}>
        {viewMode === "overview" ? (
          <svg
            viewBox={`0 0 ${overviewLayout.W} ${overviewLayout.H}`}
            width="100%"
            height="auto"
            style={{ display: "block", overflow: "visible", userSelect: "none" }}
            onMouseLeave={() => {
              setHoveredPool(null);
              setHoveredTargetId(null);
              setHoveredRibbonKey(null);
              setTooltip(null);
            }}
          >
            <defs>
              {overviewLayout.ribbons.map((rb) => (
                <linearGradient
                  key={`grad_${rb.key}`}
                  id={`grad_${rb.key}`}
                  gradientUnits="userSpaceOnUse"
                  x1={overviewLayout.col0X + overviewLayout.nodeW}
                  y1="0"
                  x2={overviewLayout.col1X}
                  y2="0"
                >
                  <stop offset="0%" stopColor={rb.sourceColor} />
                  <stop offset="70%" stopColor={rb.sourceColor} />
                  <stop offset="100%" stopColor={rb.targetColor} />
                </linearGradient>
              ))}
            </defs>

            {/* Ribbons: Left Pools -> Right Categories & Savings */}
            {overviewLayout.ribbons.map((rb) => {
              const isHighlighted =
                hoveredRibbonKey === rb.key ||
                hoveredPool === rb.poolKey ||
                hoveredTargetId === rb.targetId;
              const anyHover =
                hoveredRibbonKey !== null || hoveredPool !== null || hoveredTargetId !== null;
              const isActivePoolRibbon = !anyHover && rb.poolKey === activePool;
              const opacity = isHighlighted
                ? 0.82
                : anyHover
                  ? 0.1
                  : isActivePoolRibbon
                    ? 0.56
                    : 0.32;

              return (
                <g key={rb.key}>
                  <path
                    d={rb.d}
                    fill={rb.sourceColor === rb.targetColor ? rb.sourceColor : `url(#grad_${rb.key})`}
                    opacity={opacity}
                    style={{ transition: "opacity 0.18s ease", cursor: "pointer" }}
                    onClick={() => onSelectPool(rb.poolKey)}
                    onMouseEnter={() => {
                      setHoveredRibbonKey(rb.key);
                      setHoveredPool(null);
                      setHoveredTargetId(null);
                      setTooltip({
                        title: `${POOL_META[rb.poolKey].label} → ${rb.targetLabel}`,
                        amountText: fmt(rb.amountMinor, currency),
                        subtitle: `占${POOL_META[rb.poolKey].shortLabel} ${rb.pctOfPool.toFixed(1)}% · 占該項 ${rb.pctOfTarget.toFixed(0)}%`,
                        x: rb.midX,
                        y: rb.midY,
                      });
                    }}
                  />
                  {rb.bandH >= 15 && (
                    <text
                      x={rb.midX}
                      y={rb.midY + 4}
                      textAnchor="middle"
                      fill="rgba(255,255,255,0.9)"
                      fontSize={10.5}
                      fontWeight={700}
                      fontFamily="monospace"
                      opacity={anyHover && !isHighlighted ? 0.15 : 0.9}
                      style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                    >
                      {rb.pctOfPool >= 2 ? `${rb.pctOfPool.toFixed(0)}%` : ""}
                    </text>
                  )}
                </g>
              );
            })}

            {/* Left Pool Nodes */}
            {overviewLayout.placedLeft.map(({ pool, y, h }) => {
              const isActive = pool.key === activePool;
              const isHov = hoveredPool === pool.key;
              return (
                <g
                  key={pool.key}
                  style={{ cursor: "pointer" }}
                  onClick={() => onSelectPool(pool.key)}
                  onMouseEnter={() => {
                    setHoveredPool(pool.key);
                    setHoveredTargetId(null);
                    setHoveredRibbonKey(null);
                    setTooltip({
                      title: pool.label,
                      amountText: pool.subText,
                      subtitle: `已分配 ${fmt(pool.outMinor, currency)}（點擊切換檢視明細）`,
                      x: overviewLayout.col0X + 90,
                      y: y + h / 2,
                    });
                  }}
                >
                  <rect
                    x={overviewLayout.col0X}
                    y={y}
                    width={overviewLayout.nodeW}
                    height={h}
                    rx={4}
                    fill={pool.color}
                    stroke={isActive || isHov ? "#ffffff" : "none"}
                    strokeWidth={isActive || isHov ? 1.5 : 0}
                  />
                  <text
                    x={overviewLayout.col0X - 10}
                    y={y + h / 2 - 4}
                    textAnchor="end"
                    fill={isActive || isHov ? "#ffffff" : pool.lightColor}
                    fontSize={12.5}
                    fontWeight={800}
                  >
                    {pool.label}
                  </text>
                  <text
                    x={overviewLayout.col0X - 10}
                    y={y + h / 2 + 12}
                    textAnchor="end"
                    fill="#94a3b8"
                    fontSize={11}
                    fontFamily="monospace"
                    fontWeight={600}
                  >
                    {pool.subText}
                  </text>
                </g>
              );
            })}

            {/* Right Category & Savings Nodes */}
            {overviewLayout.placedRight.map(({ node, y, h }) => {
              const isHov = hoveredTargetId === node.id;
              const pctTotal =
                totalCompMinor > 0n ? (Number(node.totalMinor) / Number(totalCompMinor)) * 100 : 0;

              const splitParts: string[] = [];
              if (node.salaryMinor > 0n) splitParts.push(`月薪 ${fmtCompact(node.salaryMinor)}`);
              if (node.bonusMinor > 0n) splitParts.push(`獎金 ${fmtCompact(node.bonusMinor)}`);
              if (node.stockMinor > 0n) splitParts.push(`GSU ${fmtCompact(node.stockMinor)}`);
              const splitText = node.extraSub
                ? node.extraSub
                : splitParts.length > 1
                  ? splitParts.join(" · ")
                  : "";

              return (
                <g
                  key={node.id}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => {
                    setHoveredTargetId(node.id);
                    setHoveredPool(null);
                    setHoveredRibbonKey(null);
                    setTooltip({
                      title: node.label,
                      amountText: fmt(node.totalMinor, currency),
                      subtitle: splitParts.length > 0 ? splitParts.join(" ＋ ") : node.extraSub,
                      x: overviewLayout.col1X - 40,
                      y: y + h / 2,
                    });
                  }}
                >
                  <rect
                    x={overviewLayout.col1X}
                    y={y}
                    width={overviewLayout.nodeW}
                    height={h}
                    rx={3}
                    fill={node.color}
                    stroke={isHov ? "#ffffff" : "none"}
                    strokeWidth={isHov ? 1.5 : 0}
                  />
                  <text
                    x={overviewLayout.col1X + overviewLayout.nodeW + 10}
                    y={y + h / 2 + (splitText ? -1 : 4)}
                    textAnchor="start"
                    fill={node.isSavings ? "#6ee7b7" : "#f8fafc"}
                    fontSize={12}
                    fontWeight={700}
                  >
                    {node.label}{" "}
                    <tspan fill="#cbd5e1" fontFamily="monospace" fontWeight={700}>
                      {fmt(node.totalMinor, currency)}
                    </tspan>
                    <tspan fill="#64748b" fontFamily="monospace" fontSize={10.5}>
                      {" "}
                      ({pctTotal.toFixed(1)}%)
                    </tspan>
                  </text>
                  {splitText && (
                    <text
                      x={overviewLayout.col1X + overviewLayout.nodeW + 10}
                      y={y + h / 2 + 12}
                      textAnchor="start"
                      fill="#94a3b8"
                      fontSize={10}
                      fontFamily="monospace"
                    >
                      {splitText}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        ) : (
          /* MODE 2: FOCUSED 3-STAGE SINGLE-POOL SANKEY (Pool -> Total Assigned / Surplus -> Categories or Items) */
          <svg
            viewBox={`0 0 ${singleLayout.W} ${singleLayout.H}`}
            width="100%"
            height="auto"
            style={{ display: "block", overflow: "visible", userSelect: "none" }}
            onMouseLeave={() => {
              setHoveredTargetId(null);
              setTooltip(null);
            }}
          >
            <defs>
              <linearGradient
                id="single_grad_surplus"
                gradientUnits="userSpaceOnUse"
                x1={singleLayout.col0X + singleLayout.nodeW}
                y1="0"
                x2={singleLayout.col1X}
                y2="0"
              >
                <stop offset="0%" stopColor={singleLayout.poolColor} />
                <stop offset="70%" stopColor={singleLayout.poolColor} />
                <stop offset="100%" stopColor="#22c55e" />
              </linearGradient>
              {singleLayout.placedItems.map(({ item }) => (
                <linearGradient
                  key={`single_grad_${item.id}`}
                  id={`single_grad_${item.id}`}
                  gradientUnits="userSpaceOnUse"
                  x1={singleLayout.col1X + singleLayout.nodeW}
                  y1="0"
                  x2={singleLayout.col2X}
                  y2="0"
                >
                  <stop offset="0%" stopColor={singleLayout.poolColor} />
                  <stop offset="70%" stopColor={singleLayout.poolColor} />
                  <stop offset="100%" stopColor={item.color} />
                </linearGradient>
              ))}
            </defs>

            {/* Stage 1 Ribbon: Pool Income -> Total Assigned */}
            {singleLayout.expH > 0 && (
              <>
                <path
                  d={sankeyRibbonPath(
                    singleLayout.col0X + singleLayout.nodeW,
                    singleLayout.incY,
                    singleLayout.incOutSplitY,
                    singleLayout.col1X,
                    singleLayout.expY,
                    singleLayout.expY + singleLayout.expH,
                  )}
                  fill={singleLayout.poolColor}
                  opacity={hoveredTargetId ? 0.25 : 0.52}
                  style={{ transition: "opacity 0.18s ease" }}
                />
                {singleLayout.expH >= 20 && (
                  <text
                    x={(singleLayout.col0X + singleLayout.nodeW + singleLayout.col1X) / 2}
                    y={(singleLayout.incY + singleLayout.incOutSplitY + singleLayout.expY * 2 + singleLayout.expH) / 4 + 4}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize={11.5}
                    fontWeight={700}
                    fontFamily="monospace"
                    style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                  >
                    {singleLayout.outPct.toFixed(1)}%
                  </text>
                )}
              </>
            )}

            {/* Stage 1 Ribbon: Pool Income -> Surplus / Retained */}
            {singleLayout.surH > 0 && (
              <>
                <path
                  d={sankeyRibbonPath(
                    singleLayout.col0X + singleLayout.nodeW,
                    singleLayout.incOutSplitY,
                    singleLayout.incY + singleLayout.incH,
                    singleLayout.col1X,
                    singleLayout.surY,
                    singleLayout.surY + singleLayout.surH,
                  )}
                  fill={singleLayout.poolColor === "#22c55e" ? "#22c55e" : "url(#single_grad_surplus)"}
                  opacity={hoveredTargetId ? 0.2 : 0.58}
                  style={{ transition: "opacity 0.18s ease" }}
                />
                {singleLayout.surH >= 18 && (
                  <text
                    x={(singleLayout.col0X + singleLayout.nodeW + singleLayout.col1X) / 2}
                    y={
                      (singleLayout.incOutSplitY +
                        singleLayout.incY +
                        singleLayout.incH +
                        singleLayout.surY * 2 +
                        singleLayout.surH) /
                        4 +
                      4
                    }
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize={11.5}
                    fontWeight={700}
                    fontFamily="monospace"
                    style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                  >
                    {singleLayout.surPct.toFixed(1)}%
                  </text>
                )}
              </>
            )}

            {/* Stage 2 Ribbons: Total Assigned -> Individual Items / Categories */}
            {singleLayout.placedItems.map(({ item, y, h, eTop, eBot, pctOfPool }) => {
              const isHov = hoveredTargetId === item.id;
              const isDim = hoveredTargetId !== null && !isHov;
              const d = sankeyRibbonPath(
                singleLayout.col1X + singleLayout.nodeW,
                eTop,
                eBot,
                singleLayout.col2X,
                y,
                y + h,
              );
              const midX = (singleLayout.col1X + singleLayout.nodeW + singleLayout.col2X) / 2;
              const midY = (eTop + eBot + y * 2 + h) / 4;
              return (
                <g key={`single_rb_${item.id}`}>
                  <path
                    d={d}
                    fill={singleLayout.poolColor === item.color ? item.color : `url(#single_grad_${item.id})`}
                    opacity={isHov ? 0.85 : isDim ? 0.14 : 0.52}
                    style={{ transition: "opacity 0.18s ease", cursor: "pointer" }}
                    onMouseEnter={() => {
                      setHoveredTargetId(item.id);
                      setTooltip({
                        title: item.label,
                        amountText: fmt(item.minor, currency),
                        subtitle: `${item.sub ? `${item.sub} · ` : ""}占${POOL_META[activePool].shortLabel} ${pctOfPool.toFixed(1)}%`,
                        x: midX,
                        y: midY,
                      });
                    }}
                  />
                  {h >= 16 && pctOfPool >= 2 && (
                    <text
                      x={midX}
                      y={midY + 4}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize={10.5}
                      fontWeight={700}
                      fontFamily="monospace"
                      opacity={isDim ? 0.15 : 0.9}
                      style={{ pointerEvents: "none", textShadow: "0 1px 4px rgba(0,0,0,0.85)" }}
                    >
                      {pctOfPool.toFixed(1)}%
                    </text>
                  )}
                </g>
              );
            })}

            {/* Col 0 Node: Pool Income */}
            <g>
              <rect
                x={singleLayout.col0X}
                y={singleLayout.incY}
                width={singleLayout.nodeW}
                height={singleLayout.incH}
                rx={4}
                fill={singleLayout.poolColor}
              />
              <text
                x={singleLayout.col0X - 10}
                y={singleLayout.incY + singleLayout.incH / 2 - 4}
                textAnchor="end"
                fill="#f8fafc"
                fontSize={13}
                fontWeight={800}
              >
                {singleLayout.poolLabel}
              </text>
              <text
                x={singleLayout.col0X - 10}
                y={singleLayout.incY + singleLayout.incH / 2 + 13}
                textAnchor="end"
                fill={POOL_META[activePool].lightColor}
                fontSize={11.5}
                fontFamily="monospace"
                fontWeight={700}
              >
                {fmt(singleLayout.poolIncomeMinor, currency)}
              </text>
            </g>

            {/* Col 1 Nodes: Assigned Expense + Surplus */}
            {singleLayout.expH > 0 && (
              <g>
                <rect
                  x={singleLayout.col1X}
                  y={singleLayout.expY}
                  width={singleLayout.nodeW}
                  height={singleLayout.expH}
                  rx={4}
                  fill={singleLayout.poolColor}
                />
                <text
                  x={singleLayout.col1X - 8}
                  y={singleLayout.expY + singleLayout.expH / 2 - 4}
                  textAnchor="end"
                  fill="#e2e8f0"
                  fontSize={11.5}
                  fontWeight={700}
                >
                  已分配支出
                </text>
                <text
                  x={singleLayout.col1X - 8}
                  y={singleLayout.expY + singleLayout.expH / 2 + 11}
                  textAnchor="end"
                  fill="#94a3b8"
                  fontSize={10.5}
                  fontFamily="monospace"
                >
                  {fmt(singleLayout.totalAssignedMinor, currency)}
                </text>
              </g>
            )}

            {singleLayout.surH > 0 && (
              <g>
                <rect
                  x={singleLayout.col1X}
                  y={singleLayout.surY}
                  width={singleLayout.nodeW}
                  height={singleLayout.surH}
                  rx={4}
                  fill="#22c55e"
                />
                <text
                  x={singleLayout.col1X + singleLayout.nodeW + 10}
                  y={singleLayout.surY + singleLayout.surH / 2 + 4}
                  textAnchor="start"
                  fill="#6ee7b7"
                  fontSize={12}
                  fontWeight={700}
                >
                  {singleLayout.surplusLabel}{" "}
                  <tspan fontFamily="monospace">{fmt(singleLayout.surplusMinor, currency)}</tspan>
                  <tspan fill="#94a3b8" fontFamily="monospace" fontSize={10.5}>
                    {" "}
                    ({singleLayout.surPct.toFixed(1)}%)
                  </tspan>
                </text>
              </g>
            )}

            {/* Col 2 Nodes: Items / Categories */}
            {singleLayout.placedItems.map(({ item, y, h, pctOfPool }) => {
              const isHov = hoveredTargetId === item.id;
              return (
                <g
                  key={`single_node_${item.id}`}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={() => {
                    setHoveredTargetId(item.id);
                    setTooltip({
                      title: item.label,
                      amountText: fmt(item.minor, currency),
                      subtitle: `${item.sub ? `${item.sub} · ` : ""}占${POOL_META[activePool].shortLabel} ${pctOfPool.toFixed(1)}%`,
                      x: singleLayout.col2X - 40,
                      y: y + h / 2,
                    });
                  }}
                >
                  <rect
                    x={singleLayout.col2X}
                    y={y}
                    width={singleLayout.nodeW}
                    height={h}
                    rx={3}
                    fill={item.color}
                    stroke={isHov ? "#ffffff" : "none"}
                    strokeWidth={isHov ? 1.5 : 0}
                  />
                  <text
                    x={singleLayout.col2X + singleLayout.nodeW + 10}
                    y={y + h / 2 + 4}
                    textAnchor="start"
                    fill="#f8fafc"
                    fontSize={12}
                    fontWeight={700}
                  >
                    {item.label}{" "}
                    <tspan fill="#cbd5e1" fontFamily="monospace">
                      {fmt(item.minor, currency)}
                    </tspan>
                    <tspan fill="#94a3b8" fontFamily="monospace" fontSize={10.5}>
                      {" "}
                      ({pctOfPool.toFixed(1)}%)
                    </tspan>
                  </text>
                </g>
              );
            })}
          </svg>
        )}

        {/* Floating Glass Tooltip */}
        {tooltip && (
          <div
            style={{
              position: "absolute",
              left: `${Math.min(72, Math.max(8, (tooltip.x / 1040) * 100))}%`,
              top: Math.max(8, tooltip.y - 44),
              pointerEvents: "none",
              zIndex: 20,
              padding: "7px 11px",
              borderRadius: 8,
              background: "rgba(15, 23, 42, 0.95)",
              border: "1px solid rgba(148, 163, 184, 0.35)",
              boxShadow: "0 8px 24px rgba(0,0,0,0.55)",
              backdropFilter: "blur(8px)",
              whiteSpace: "nowrap",
            }}
          >
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "#f8fafc" }}>{tooltip.title}</div>
            <div style={{ fontSize: 13.5, fontWeight: 800, color: "#38bdf8", fontFamily: "monospace" }}>
              {tooltip.amountText}
            </div>
            {tooltip.subtitle && (
              <div style={{ fontSize: 10.5, color: "#94a3b8", marginTop: 1 }}>{tooltip.subtitle}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
