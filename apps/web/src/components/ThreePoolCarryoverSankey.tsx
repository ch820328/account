"use client";

import React, { useMemo, useState } from "react";
import type { BudgetInflowSource } from "@acc/core/category-envelopes";
import { sankeyRibbonPath } from "@/lib/charts";
import { fmt, fmtCompact } from "@/lib/format";
import {
  buildThreePoolSankeyModel,
  DEST_BANK_DIRECT_ID,
  DEST_CASH_WITHDRAW_ID,
} from "@/lib/sankey-model";
import { trpc } from "@/lib/trpc";

export interface ThreePoolCarryoverSankeyProps {
  selectedMonth: string; // "YYYY-MM"
  currency?: string;
  onSelectCategory?: (category: {
    parentName: string;
    categoryId?: string | null;
    categoryIds?: string[];
    totalAmountMinor?: bigint;
  }) => void;
}

interface HoverTooltip {
  title: string;
  lines: string[];
  x: number;
  y: number;
}

function logHeightWeight(amountMajor: number, floorMajor = 3000): number {
  const v = Math.max(amountMajor, floorMajor);
  return Math.log10(1 + v / 5000);
}

const POOL_META: Record<BudgetInflowSource, { label: string; icon: string; color: string }> = {
  salary: { label: "薪水", icon: "💼", color: "#14b8a6" },
  bonus: { label: "獎金", icon: "🎁", color: "#f59e0b" },
  stock: { label: "股票", icon: "📈", color: "#a855f7" },
};

/**
 * Unified Bank Summary + 3-Pool (Salary / Bonus / Stock) Envelope Sankey:
 * - Left Panel: 🏦 實體活存總和 + 薪水戶自動調撥清單 (補齊缺口 vs 全額撥入)
 * - Col 1:      ① 本月資金池撥入 (💼 薪水 / 🎁 獎金 / 📈 股票 — 依各月真實撥入設定，非月均攤)
 * - Col 2:      ② 大類滾動水桶 (整張卡片水位背景 + 剩餘預算 + 本月 ▲增/▼減)
 * - Col 3:      ③ 實際支付去向 (🏦 活存直扣、💵 提領現金、💳 各張信用卡)
 */
export function ThreePoolCarryoverSankey({
  selectedMonth,
  currency = "TWD",
  onSelectCategory,
}: ThreePoolCarryoverSankeyProps) {
  const [transferMode, setTransferMode] = useState<"shortfall" | "full">("shortfall");
  const [salaryBankOverrideId, setSalaryBankOverrideId] = useState<string | null>(null);
  const [hoveredCatId, setHoveredCatId] = useState<string | null>(null);
  const [hoveredPoolId, setHoveredPoolId] = useState<BudgetInflowSource | null>(null);
  const [hoveredRightId, setHoveredRightId] = useState<string | null>(null);
  const [hoveredRibbonKey, setHoveredRibbonKey] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);

  const flowQuery = trpc.transactions.accountFlowSummary.useQuery(
    { month: selectedMonth, baseCurrency: currency },
    { staleTime: 20_000 },
  );
  const budgetsQuery = trpc.budgets.list.useQuery(
    { month: selectedMonth, baseCurrency: currency },
    { staleTime: 20_000 },
  );

  const targetYear = Number(selectedMonth.slice(0, 4)) || new Date().getFullYear();
  const targetMonth = budgetsQuery.data?.selectedMonthIdx ?? (Number(selectedMonth.slice(5, 7)) || 1);

  const model = useMemo(() => {
    const flowData = flowQuery.data;
    const budgetData = budgetsQuery.data;
    if (!flowData || !budgetData) return null;
    return buildThreePoolSankeyModel({
      flowData,
      budgetData,
      targetYear,
      targetMonth,
      currency,
      salaryBankOverrideId,
    });
  }, [flowQuery.data, budgetsQuery.data, currency, targetYear, targetMonth, salaryBankOverrideId]);

  if (flowQuery.isLoading || budgetsQuery.isLoading) {
    return (
      <div className="muted" style={{ padding: 28, textAlign: "center", fontSize: 13 }}>
        載入銀行總和、各月撥入與大類滾動水桶中…
      </div>
    );
  }

  if (!model || model.envelopes.length === 0) {
    return (
      <div className="muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
        尚無足夠的帳戶餘額與預算資料可繪製流向圖。
      </div>
    );
  }

  // Order Center Envelopes by pool first (salary -> bonus -> stock), then payment type to keep left ribbons 100% crossing-free!
  const poolRank: Record<BudgetInflowSource, number> = { salary: 0, bonus: 1, stock: 2 };
  const orderedEnvs = [...model.envelopes].sort((a, b) => {
    const pa = poolRank[a.inflowSource];
    const pb = poolRank[b.inflowSource];
    if (pa !== pb) return pa - pb;
    const zone = (e: typeof a) => {
      if (e.isAllowanceCash) return 1;
      if (e.directSpent + e.directSched > 0n && e.directSpent + e.directSched >= e.creditSpent + e.creditSched) return 0;
      if (e.creditSpent + e.creditSched > 0n) return 2;
      return 3;
    };
    const za = zone(a);
    const zb = zone(b);
    if (za !== zb) return za - zb;
    return Number(b.flowTotalMinor - a.flowTotalMinor);
  });

  // Left Col 1: 3 Funding Pools (always show salary; show bonus/stock when > 0, plus dimmed pill if 0)
  const poolOrder: BudgetInflowSource[] = ["salary", "bonus", "stock"];
  const activePools = poolOrder.filter((p) => model.poolTotals[p] > 0n);
  const poolsToRender = activePools.length > 0 ? poolOrder : (["salary"] as BudgetInflowSource[]);

  // Right Col 3: Real Payment Destinations
  interface RightNodeRaw {
    id: string;
    kind: "bank_direct" | "cash" | "card";
    label: string;
    subLabel: string;
    color: string;
    actualMinor: bigint;
    schedMinor: bigint;
    totalMinor: bigint;
    linkedBankBalanceMinor?: bigint;
    linkedBankName?: string | null;
  }
  const rightNodesRaw: RightNodeRaw[] = [];
  if (model.totalBankDirectAct + model.totalBankDirectSched > 0n) {
    const tot = model.totalBankDirectAct + model.totalBankDirectSched;
    rightNodesRaw.push({
      id: DEST_BANK_DIRECT_ID,
      kind: "bank_direct",
      label: "🏦 活存直扣 / 轉帳",
      subLabel:
        model.totalBankDirectSched > 0n
          ? `已扣 ${fmtCompact(model.totalBankDirectAct)} · ⏳${fmtCompact(model.totalBankDirectSched)}`
          : `本月已扣 ${fmtCompact(tot)}`,
      color: "#38bdf8",
      actualMinor: model.totalBankDirectAct,
      schedMinor: model.totalBankDirectSched,
      totalMinor: tot,
    });
  }
  if (model.totalCashAct + model.totalCashSched > 0n) {
    const tot = model.totalCashAct + model.totalCashSched;
    rightNodesRaw.push({
      id: DEST_CASH_WITHDRAW_ID,
      kind: "cash",
      label: "💵 提領現金（零用金）",
      subLabel:
        model.totalCashSched > 0n
          ? `已領 ${fmtCompact(model.totalCashAct)} · ⏳${fmtCompact(model.totalCashSched)}`
          : `本月提領 ${fmtCompact(tot)}`,
      color: "#f59e0b",
      actualMinor: model.totalCashAct,
      schedMinor: model.totalCashSched,
      totalMinor: tot,
    });
  }
  for (const cd of model.creditCards) {
    const tot = cd.billedMinor + cd.scheduledMinor;
    if (tot <= 0n) continue;
    const linkedBank = cd.linkedBankId ? model.checkingBanks.find((b) => b.id === cd.linkedBankId) : null;
    rightNodesRaw.push({
      id: `card_${cd.id}`,
      kind: "card",
      label: `💳 ${cd.name}`,
      subLabel:
        cd.scheduledMinor > 0n
          ? `已刷 ${fmtCompact(cd.billedMinor)} · ⏳${fmtCompact(cd.scheduledMinor)}`
          : `本月總額 ${fmtCompact(tot)}`,
      color: cd.color,
      actualMinor: cd.billedMinor,
      schedMinor: cd.scheduledMinor,
      totalMinor: tot,
      linkedBankBalanceMinor: linkedBank?.balanceMinor,
      linkedBankName: linkedBank?.name,
    });
  }

  // SVG Layout (sits to the right of the Unified Bank Summary Card)
  const envCount = orderedEnvs.length;
  const xPool = 4;
  const bwPool = 204;
  const gapL = 110;
  const envW = 290;
  const xEnv = xPool + bwPool + gapL;
  const gapR = 116;
  const bwRight = 256;
  const xRight = xEnv + envW + gapR;
  const W = xRight + bwRight + 4;
  const H = Math.max(500, 56 + envCount * 54);
  const topPad = 28;
  const botPad = 14;
  const availH = H - topPad - botPad;

  // Layout Col 1 (Salary / Bonus / Stock Cumulative Pool Cards)
  const poolGap = 12;
  const poolWeights = poolsToRender.map((p) => {
    const st = model.poolStats[p];
    const absEnd = st.endBalanceMinor < 0n ? -st.endBalanceMinor : st.endBalanceMinor;
    const absPrior = st.priorCarryoverMinor < 0n ? -st.priorCarryoverMinor : st.priorCarryoverMinor;
    const refMinor =
      absEnd > st.monthAllocMinor
        ? absEnd > absPrior
          ? absEnd
          : absPrior
        : st.monthAllocMinor > absPrior
          ? st.monthAllocMinor
          : absPrior;
    return refMinor > 0n ? logHeightWeight(Number(refMinor) / 100, 3000) : 0.45;
  });
  const poolWeightSum = Math.max(0.01, poolWeights.reduce((a, b) => a + b, 0));
  const usablePoolH = Math.max(120, availH - poolGap * Math.max(0, poolsToRender.length - 1));
  const rawPoolH = poolWeights.map((w) => Math.max(58, (w / poolWeightSum) * usablePoolH));
  const pScale = rawPoolH.reduce((a, b) => a + b, 0) > usablePoolH ? usablePoolH / rawPoolH.reduce((a, b) => a + b, 0) : 1;

  let py = topPad;
  const poolNodes = poolsToRender.map((p, idx) => {
    const h = rawPoolH[idx]! * pScale;
    const st = model.poolStats[p];
    const node = {
      id: p,
      ...POOL_META[p],
      totalMinor: model.poolTotals[p],
      stats: st,
      y: py,
      h,
      outY: py + 3,
      outAvailH: Math.max(6, h - 6),
    };
    py += h + poolGap;
    return node;
  });
  const poolById = new Map(poolNodes.map((n) => [n.id, n]));

  // Layout Col 2 (Center Category Water-Tank Cards — guaranteed >=45px height so 2 text lines + bottom track never overlap)
  const envGap = 7;
  const usableEnvH = Math.max(120, availH - envGap * Math.max(0, envCount - 1));
  const rawLogCaps = orderedEnvs.map((e) => logHeightWeight(Number(e.flowTotalMinor) / 100, 3000));
  const maxLogCap = Math.max(0.01, ...rawLogCaps);
  // Gentle height ratio (0.82 .. 1.0) so small categories stay spacious and never crush their bottom bar
  const envCaps = rawLogCaps.map((c) => 0.82 + 0.18 * (c / maxLogCap));
  const envCapSum = Math.max(0.01, envCaps.reduce((a, b) => a + b, 0));
  const rawEnvH = envCaps.map((c) => Math.max(45, (c / envCapSum) * usableEnvH));
  const eScale = rawEnvH.reduce((a, b) => a + b, 0) > usableEnvH ? usableEnvH / rawEnvH.reduce((a, b) => a + b, 0) : 1;

  let ey = topPad;
  const envNodes = orderedEnvs.map((e, idx) => {
    const h = rawEnvH[idx]! * eScale;
    const node = {
      ...e,
      y: ey,
      h,
      inY: ey + 2,
      inAvailH: Math.max(4, h - 4),
      outY: ey + 2,
      outAvailH: Math.max(4, h - 4),
    };
    ey += h + envGap;
    return node;
  });
  const envById = new Map(envNodes.map((n) => [n.id, n]));

  // Layout Col 3 (Right Payment Destinations — card shape mirroring Col 1)
  const rightGap = 12;
  const rightCaps = rightNodesRaw.map((n) => logHeightWeight(Number(n.totalMinor) / 100, 1500));
  const rightCapSum = Math.max(0.01, rightCaps.reduce((a, b) => a + b, 0));
  const usableRightH = Math.max(100, availH - rightGap * Math.max(0, rightNodesRaw.length - 1));
  const rawRightH = rightCaps.map((c) => Math.max(46, (c / rightCapSum) * usableRightH));
  const rScale = rawRightH.reduce((a, b) => a + b, 0) > usableRightH ? usableRightH / rawRightH.reduce((a, b) => a + b, 0) : 1;

  let ry = topPad;
  const rightNodes = rightNodesRaw.map((n, idx) => {
    const h = rawRightH[idx]! * rScale;
    const node = { ...n, y: ry, h, inY: ry };
    ry += h + rightGap;
    return node;
  });
  const rightById = new Map(rightNodes.map((n) => [n.id, n]));

  // Build Ribbons
  interface RenderedRibbon {
    key: string;
    poolId?: BudgetInflowSource;
    catId: string;
    rightId?: string;
    title: string;
    lines: string[];
    color: string;
    scheduled: boolean;
    d: string;
    midX: number;
    midY: number;
  }
  const ribbons: RenderedRibbon[] = [];
  const poolSegs = new Map<BudgetInflowSource, { y: number; h: number; color: string; catId: string }[]>();
  const rightSegs = new Map<string, { y: number; h: number; color: string; catId: string; scheduled: boolean }[]>();

  // Left Ribbons (Pools -> Envelopes, ordered identically to envNodes so ZERO crossings!)
  const sortedLeftEdges = [...model.leftEdges]
    .filter((ed) => poolById.has(ed.pool) && envById.has(ed.catId))
    .sort((a, b) => {
      const pa = poolById.get(a.pool)!;
      const pb = poolById.get(b.pool)!;
      if (pa.y !== pb.y) return pa.y - pb.y;
      return envById.get(a.catId)!.y - envById.get(b.catId)!.y;
    });

  for (const ed of sortedLeftEdges) {
    const pn = poolById.get(ed.pool)!;
    const en = envById.get(ed.catId)!;
    const sh = pn.totalMinor > 0n ? (Number(ed.amountMinor) / Number(pn.totalMinor)) * pn.outAvailH : 0;
    const th = en.flowTotalMinor > 0n ? (Number(ed.amountMinor) / Number(en.flowTotalMinor)) * en.inAvailH : 0;
    if (sh <= 0 || th <= 0) continue;

    const list = poolSegs.get(pn.id) ?? [];
    list.push({ y: pn.outY, h: sh, color: en.color, catId: en.id });
    poolSegs.set(pn.id, list);

    ribbons.push({
      key: `L_${pn.id}_${en.id}`,
      poolId: pn.id,
      catId: en.id,
      title: `${pn.icon} ${pn.label} → ${en.parentName}`,
      lines: [
        `${targetMonth}月撥入設定：+${fmt(ed.amountMinor, model.currency)}`,
        `大類本月動用：${fmt(en.monthCommitted, model.currency)}`,
      ],
      color: en.color,
      scheduled: false,
      d: sankeyRibbonPath(xPool + bwPool, pn.outY, pn.outY + sh, xEnv, en.inY, en.inY + th),
      midX: (xPool + bwPool + xEnv) / 2,
      midY: (pn.outY + sh / 2 + en.inY + th / 2) / 2,
    });
    pn.outY += sh;
    en.inY += th;
  }

  // Right Ribbons (Envelopes -> Real Payment Destinations)
  const sortedRightEdges = [...model.rightEdges]
    .filter((ed) => envById.has(ed.catId) && rightById.has(ed.destId))
    .sort((a, b) => {
      const ra = rightById.get(a.destId)!;
      const rb = rightById.get(b.destId)!;
      if (ra.y !== rb.y) return ra.y - rb.y;
      const ea = envById.get(a.catId)!;
      const eb = envById.get(b.catId)!;
      if (ea.y !== eb.y) return ea.y - eb.y;
      return Number(a.scheduled) - Number(b.scheduled);
    });

  for (const ed of sortedRightEdges) {
    const en = envById.get(ed.catId)!;
    const rn = rightById.get(ed.destId)!;
    const sh = en.flowTotalMinor > 0n ? (Number(ed.amountMinor) / Number(en.flowTotalMinor)) * en.outAvailH : 0;
    const th = rn.totalMinor > 0n ? (Number(ed.amountMinor) / Number(rn.totalMinor)) * rn.h : 0;
    if (sh <= 0 || th <= 0) continue;

    const list = rightSegs.get(rn.id) ?? [];
    list.push({ y: rn.inY, h: th, color: en.color, catId: en.id, scheduled: ed.scheduled });
    rightSegs.set(rn.id, list);

    const detailLines: string[] = [
      ed.scheduled
        ? `⏳ 本月預定扣款：${fmt(ed.amountMinor, model.currency)}`
        : `本月實際支出：${fmt(ed.amountMinor, model.currency)}`,
    ];
    for (const si of ed.subItems.slice(0, 4)) {
      detailLines.push(`  • ${si.name}：${fmt(si.amountMinor, model.currency)}`);
    }
    for (const it of ed.items.slice(0, 4)) {
      detailLines.push(`  • ${it.date ? `${it.date.slice(5)} ` : ""}${it.name}：${fmt(it.amountMinor, model.currency)}`);
    }

    ribbons.push({
      key: `R_${en.id}_${rn.id}_${ed.scheduled ? "s" : "a"}`,
      catId: en.id,
      rightId: rn.id,
      title: `${en.parentName} → ${rn.label}`,
      lines: detailLines,
      color: en.color,
      scheduled: ed.scheduled,
      d: sankeyRibbonPath(xEnv + envW, en.outY, en.outY + sh, xRight, rn.inY, rn.inY + th),
      midX: (xEnv + envW + xRight) / 2,
      midY: (en.outY + sh / 2 + rn.inY + th / 2) / 2,
    });
    en.outY += sh;
    rn.inY += th;
  }

  const totalTransferOut = model.transferRows.reduce(
    (s, r) => s + (transferMode === "shortfall" ? r.shortfallMinor : r.dueMinor),
    0n,
  );
  const salaryAfterTransfer = (model.salaryBank?.balanceMinor ?? 0n) - totalTransferOut;
  const anyHovered = Boolean(hoveredCatId || hoveredPoolId || hoveredRightId || hoveredRibbonKey);

  return (
    <div style={{ display: "flex", gap: 14, alignItems: "stretch", width: "100%", flexWrap: "wrap" }}>
      {/* Far-Left Unified Bank Total & Salary-Account Transfer Checklist Panel */}
      <div
        style={{
          width: 248,
          flexShrink: 0,
          borderRadius: 10,
          background: "rgba(15, 23, 42, 0.72)",
          border: "1px solid rgba(148, 163, 184, 0.16)",
          padding: "11px 12px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#6ee7b7" }}>🏦 實體活存總和</span>
            {model.checkingBanks.length > 1 && (
              <select
                value={model.salaryBank?.id ?? ""}
                onChange={(e) => setSalaryBankOverrideId(e.target.value)}
                title="選擇薪水入帳銀行（調撥來源戶）"
                style={{
                  width: "auto",
                  fontSize: 10.5,
                  padding: "2px 6px",
                  borderRadius: 6,
                  background: "rgba(30, 41, 59, 0.9)",
                  border: "1px solid rgba(148, 163, 184, 0.25)",
                  color: "#cbd5e1",
                }}
              >
                {model.checkingBanks.map((b) => (
                  <option key={b.id} value={b.id}>
                    薪轉：{b.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div style={{ marginTop: 4, display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
            <span style={{ fontSize: 18, fontWeight: 800, fontFamily: "monospace", color: "#f8fafc" }}>
              {fmt(model.totalCheckingBalanceMinor, model.currency)}
            </span>
            <span style={{ fontSize: 11, fontFamily: "monospace", color: "#94a3b8" }}>
              本月撥 {fmtCompact(model.totalMonthlyAdd)}
            </span>
          </div>
          <div style={{ marginTop: 4, fontSize: 10.5, color: "#94a3b8", fontFamily: "monospace", lineHeight: 1.5 }}>
            {model.checkingBanks.map((b, i) => (
              <span key={b.id}>
                {i > 0 ? " · " : ""}
                {b.name.replace("銀行", "")} {fmtCompact(b.balanceMinor)}
              </span>
            ))}
          </div>
        </div>

        {/* Auto-Calculated Salary-Account Transfer Checklist */}
        <div style={{ borderTop: "1px solid rgba(148, 163, 184, 0.14)", paddingTop: 9, flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#e2e8f0" }}>⇄ 薪轉戶調撥建議</span>
            <div style={{ display: "inline-flex", borderRadius: 6, overflow: "hidden", border: "1px solid rgba(148,163,184,0.22)" }}>
              <button
                type="button"
                onClick={() => setTransferMode("shortfall")}
                style={{
                  fontSize: 10,
                  padding: "2px 6px",
                  border: "none",
                  cursor: "pointer",
                  background: transferMode === "shortfall" ? "rgba(20, 184, 166, 0.3)" : "transparent",
                  color: transferMode === "shortfall" ? "#5eead4" : "#94a3b8",
                  fontWeight: transferMode === "shortfall" ? 700 : 500,
                }}
              >
                補缺口
              </button>
              <button
                type="button"
                onClick={() => setTransferMode("full")}
                style={{
                  fontSize: 10,
                  padding: "2px 6px",
                  border: "none",
                  cursor: "pointer",
                  background: transferMode === "full" ? "rgba(20, 184, 166, 0.3)" : "transparent",
                  color: transferMode === "full" ? "#5eead4" : "#94a3b8",
                  fontWeight: transferMode === "full" ? 700 : 500,
                }}
              >
                全額轉
              </button>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {model.transferRows.map((row) => {
              const transferAmt = transferMode === "shortfall" ? row.shortfallMinor : row.dueMinor;
              const needsTransfer = transferAmt > 0n;
              return (
                <div
                  key={row.bankId}
                  style={{
                    borderRadius: 7,
                    padding: "6px 8px",
                    background: needsTransfer ? "rgba(245, 158, 11, 0.1)" : "rgba(15, 23, 42, 0.55)",
                    border: needsTransfer
                      ? "1px solid rgba(245, 158, 11, 0.38)"
                      : "1px solid rgba(148, 163, 184, 0.14)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, fontWeight: 700 }}>
                    <span style={{ color: "#e2e8f0" }}>→ {row.bankName}</span>
                    <span style={{ fontFamily: "monospace", color: needsTransfer ? "#fbbf24" : "#34d399" }}>
                      {needsTransfer ? `轉 ${fmt(transferAmt, model.currency)}` : "✓ 免轉帳"}
                    </span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "#94a3b8", fontFamily: "monospace", marginTop: 2 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 135 }}>
                      {row.reasons.length > 0 ? row.reasons.join("、") : "本月無排程"}
                    </span>
                    <span>餘 {fmtCompact(row.balanceMinor)}</span>
                  </div>
                </div>
              );
            })}

            {model.salaryBank && (
              <div
                style={{
                  borderRadius: 7,
                  padding: "6px 8px",
                  background: "rgba(20, 184, 166, 0.08)",
                  border: "1px solid rgba(20, 184, 166, 0.22)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontWeight: 700 }}>
                  <span style={{ color: "#5eead4" }}>🏦 {model.salaryBank.name} 轉出後</span>
                  <span style={{ fontFamily: "monospace", color: salaryAfterTransfer < 0n ? "#fb7185" : "#f8fafc" }}>
                    {fmt(salaryAfterTransfer, model.currency)}
                  </span>
                </div>
                <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 2 }}>
                  {totalTransferOut > 0n
                    ? `共轉出 ${fmt(totalTransferOut, model.currency)} 給其他扣款戶`
                    : "其他銀行餘額充足，無需轉出"}
                </div>
                {model.isPaydayPending && model.poolStats.salary.monthInMinor > 0n && (
                  <div style={{ fontSize: 10, color: "#a78bfa", fontFamily: "monospace", marginTop: 3 }}>
                    {`⏳ ${model.payM}/${model.paydayOfMonth} 發薪 +${fmtCompact(model.poolStats.salary.monthInMinor)} → ${fmtCompact(salaryAfterTransfer + model.poolStats.salary.monthInMinor)}`}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Broker / GSU Footer */}
        {model.brokerAccts.length > 0 && (
          <div
            style={{
              borderTop: "1px solid rgba(148, 163, 184, 0.14)",
              paddingTop: 7,
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: 11,
              fontFamily: "monospace",
            }}
          >
            <span style={{ color: "#94a3b8" }}>📈 股票 / GSU 另計</span>
            <span style={{ color: "#c084fc", fontWeight: 700 }}>
              {fmtCompact(model.totalBrokerBalanceMinor)}
            </span>
          </div>
        )}
      </div>

      {/* Right Sankey: ① 薪/獎/股三池 -> ② 大類水位卡片 -> ③ 實際支付去向 */}
      <div
        style={{
          flex: "1 1 680px",
          minWidth: 0,
          overflowX: "auto",
          WebkitOverflowScrolling: "touch",
        }}
      >
        <div
          style={{ position: "relative", minWidth: 720 }}
          onMouseLeave={() => {
            setHoveredCatId(null);
            setHoveredPoolId(null);
            setHoveredRightId(null);
            setHoveredRibbonKey(null);
            setTooltip(null);
          }}
        >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ width: "100%", height: "auto", maxHeight: "min(84vh, 880px)", minHeight: 480, display: "block" }}
        >
          <defs>
            {envNodes.map((en) => (
              <React.Fragment key={`defs_env_${en.id}`}>
                <pattern
                  id={`hatch-env-${en.id}`}
                  width="7"
                  height="7"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="7" height="7" fill={en.color} fillOpacity={0.22} />
                  <line x1="0" y1="0" x2="0" y2="7" stroke={en.color} strokeWidth="2.6" strokeOpacity={0.78} />
                </pattern>
                <clipPath id={`clip-env-${en.id}`}>
                  <rect x={xEnv} y={en.y} width={envW} height={en.h} rx={6} />
                </clipPath>
              </React.Fragment>
            ))}
          </defs>

          {/* Column Titles */}
          <text x={xPool + bwPool / 2} y={15} textAnchor="middle" fill="#5eead4" fontSize={11.5} fontWeight={700}>
            {`① 薪／獎／股三池累計（${targetMonth}月）`}
          </text>
          <text x={xEnv + envW / 2} y={15} textAnchor="middle" fill="#e2e8f0" fontSize={11.5} fontWeight={700}>
            {`② 大類滾動水桶（本月實撥 ${fmtCompact(model.totalMonthlyAdd)}）`}
          </text>
          <text x={xRight + bwRight / 2} y={15} textAnchor="middle" fill="#fdba74" fontSize={11.5} fontWeight={700}>
            ③ 實際支付去向
          </text>

          {/* Ribbons */}
          {ribbons.map((rb) => {
            const isHot =
              hoveredRibbonKey === rb.key ||
              hoveredCatId === rb.catId ||
              (rb.poolId && hoveredPoolId === rb.poolId) ||
              (rb.rightId && hoveredRightId === rb.rightId);
            const baseOp = rb.scheduled ? 0.55 : 0.36;
            const fillOpacity = anyHovered ? (isHot ? (rb.scheduled ? 0.84 : 0.68) : 0.06) : baseOp;
            return (
              <path
                key={rb.key}
                d={rb.d}
                fill={rb.scheduled ? `url(#hatch-env-${rb.catId})` : rb.color}
                fillOpacity={fillOpacity}
                stroke={rb.scheduled ? rb.color : undefined}
                strokeWidth={rb.scheduled ? 0.8 : 0}
                strokeOpacity={isHot ? 0.9 : 0.35}
                style={{ cursor: "pointer", transition: "fill-opacity 0.14s ease" }}
                onMouseEnter={() => {
                  setHoveredRibbonKey(rb.key);
                  setTooltip({ title: rb.title, lines: rb.lines, x: rb.midX, y: rb.midY });
                }}
                onMouseLeave={() => setHoveredRibbonKey(null)}
              />
            );
          })}

          {/* Col 1: 💼 薪水 / 🎁 獎金 / 📈 股票 Cumulative Pool Cards */}
          {poolNodes.map((pn) => {
            const segs = poolSegs.get(pn.id) ?? [];
            const isHot =
              hoveredPoolId === pn.id ||
              (hoveredCatId !== null && segs.some((s) => s.catId === hoveredCatId));
            const st = pn.stats;
            const hasActivity = st.endBalanceMinor !== 0n || st.priorCarryoverMinor !== 0n || st.monthInMinor > 0n || st.monthAllocMinor > 0n;
            const op = anyHovered ? (isHot ? 1 : 0.3) : hasActivity ? 1 : 0.55;
            const midY = pn.y + pn.h / 2;
            const isPendingIn = !st.monthInArrived && st.monthInMinor > 0n;
            const displayBal = st.endBalanceMinor;
            const endColor = displayBal < 0n ? "#fb7185" : displayBal > 0n ? "#6ee7b7" : "#94a3b8";
            const endLabel =
              displayBal < 0n
                ? `-${fmtCompact(-displayBal)}`
                : `${isPendingIn ? "預計剩 " : "剩 "}${fmtCompact(displayBal)}`;
            const priorStr =
              st.priorCarryoverMinor < 0n
                ? `-${fmtCompact(-st.priorCarryoverMinor)}`
                : fmtCompact(st.priorCarryoverMinor);

            return (
              <g
                key={pn.id}
                style={{ cursor: "pointer", transition: "opacity 0.14s ease" }}
                opacity={op}
                onMouseEnter={() => {
                  setHoveredPoolId(pn.id);
                  setTooltip({
                    title: `${pn.icon} ${pn.label}池（${targetMonth}月累計）`,
                    lines:
                      pn.id === "stock" && model.totalBrokerBalanceMinor > 0n
                        ? [
                            `實體 GSU 股票帳戶現值：${fmt(model.totalBrokerBalanceMinor, model.currency)}`,
                            `${targetMonth}月撥入大類：-${fmt(st.monthAllocMinor, model.currency)}（${segs.length} 個大類）`,
                            `撥款後剩餘：${fmt(st.endBalanceMinor, model.currency)}`,
                          ]
                        : [
                            `上期累計結餘：${st.priorCarryoverMinor < 0n ? `-${fmt(-st.priorCarryoverMinor, model.currency)}` : fmt(st.priorCarryoverMinor, model.currency)}`,
                            isPendingIn
                              ? `⏳ ${model.payM}/${model.paydayOfMonth} 待入帳：+${fmt(st.monthInMinor, model.currency)}（尚未發薪）`
                              : `${model.usesPriorMonthPaycheck && pn.id === "salary" ? `${model.payM}/${model.paydayOfMonth} 薪資已入帳` : `${targetMonth}月入帳`}：+${fmt(st.monthInMinor, model.currency)}`,
                            `${targetMonth}月撥入大類：-${fmt(st.monthAllocMinor, model.currency)}（${segs.length} 個大類）`,
                            `${isPendingIn ? `${model.usesPriorMonthPaycheck && pn.id === "salary" ? model.payM : targetMonth}/${model.paydayOfMonth} 發薪後預計剩餘` : "期末累計剩餘"}：${st.endBalanceMinor < 0n ? `-${fmt(-st.endBalanceMinor, model.currency)}` : fmt(st.endBalanceMinor, model.currency)}`,
                          ],
                    x: xPool + bwPool / 2,
                    y: midY,
                  });
                }}
                onMouseLeave={() => setHoveredPoolId(null)}
              >
                <rect
                  x={xPool}
                  y={pn.y}
                  width={bwPool}
                  height={pn.h}
                  rx={6}
                  fill="rgba(15, 23, 42, 0.90)"
                  stroke={isHot ? pn.color : `${pn.color}66`}
                  strokeWidth={isHot ? 1.6 : 1.1}
                />
                <rect
                  x={xPool}
                  y={pn.y}
                  width={bwPool}
                  height={pn.h}
                  rx={6}
                  fill={pn.color}
                  fillOpacity={hasActivity ? 0.12 : 0.04}
                />
                {/* Left color bar */}
                <rect x={xPool} y={pn.y} width={4} height={pn.h} rx={2} fill={pn.color} />
                {/* Right outgoing segment indicators */}
                {segs.map((sg, sIdx) => (
                  <rect
                    key={`pseg_${pn.id}_${sg.catId}_${sIdx}`}
                    x={xPool + bwPool - 5}
                    y={sg.y}
                    width={5}
                    height={Math.max(2, sg.h - 0.8)}
                    rx={1.5}
                    fill={sg.color}
                    fillOpacity={0.92}
                  />
                ))}
                {/* Line 1: Pool name & Ending cumulative balance */}
                <text x={xPool + 10} y={midY - 10} fill="#f8fafc" fontSize={12} fontWeight={700}>
                  {`${pn.icon} ${pn.label}`}
                </text>
                <text
                  x={xPool + bwPool - 10}
                  y={midY - 10}
                  textAnchor="end"
                  fill={endColor}
                  fontSize={11}
                  fontFamily="monospace"
                  fontWeight={800}
                >
                  {endLabel}
                </text>
                {/* Line 2: Prior carryover + Pending/Arrived inflow */}
                <text x={xPool + 10} y={midY + 4} fill={isPendingIn ? "#c4b5fd" : "#cbd5e1"} fontSize={9.6} fontFamily="monospace">
                  {pn.id === "stock" && model.totalBrokerBalanceMinor > 0n
                    ? `GSU 實存 ${fmtCompact(model.totalBrokerBalanceMinor)}`
                    : isPendingIn
                      ? `上期 ${priorStr} · ⏳${model.usesPriorMonthPaycheck && pn.id === "salary" ? `${model.payM}/${model.paydayOfMonth}` : `${model.paydayOfMonth}號`}+${fmtCompact(st.monthInMinor)}`
                      : `上期 ${priorStr} · ${model.usesPriorMonthPaycheck && pn.id === "salary" ? `${model.payM}/${model.paydayOfMonth}` : "進 "}+${fmtCompact(st.monthInMinor)}`}
                </text>
                {/* Line 3: Month allocated out */}
                <text x={xPool + 10} y={midY + 17} fill={st.monthAllocMinor > 0n ? pn.color : "#64748b"} fontSize={9.6} fontFamily="monospace" fontWeight={600}>
                  {st.monthAllocMinor > 0n
                    ? `${targetMonth}月撥大類 -${fmtCompact(st.monthAllocMinor)}`
                    : `${targetMonth}月未撥出`}
                </text>
              </g>
            );
          })}

          {/* Col 2: Center Category Water-Tank Cards */}
          {envNodes.map((en) => {
            const connectedLeft = hoveredPoolId !== null && en.inflowSource === hoveredPoolId && en.monthlyAddMinor > 0n;
            const connectedRight = hoveredRightId !== null && (rightSegs.get(hoveredRightId) ?? []).some((s) => s.catId === en.id);
            const isHot = hoveredCatId === en.id || connectedLeft || connectedRight;
            const op = anyHovered ? (isHot ? 1 : 0.34) : 1;

            const monthDeltaMinor = en.monthlyAddMinor - en.monthCommitted;
            const isGrew = monthDeltaMinor > 0n;
            const isDrained = monthDeltaMinor < 0n;

            // 1A Clean Text + Dedicated Bottom Water Track (No dashed lines: Green = net added, Red = net drained, Red card bg = out of money)
            const isOutOfMoney = en.deficitMinor > 0n;
            const trackX = xEnv + 11;
            const trackW = envW - 19;
            const trackH = 6;
            const trackY = en.y + en.h - 10;

            const thirdAnnual = en.annualBudgetMinor > 0n ? en.annualBudgetMinor / 3n : 0n;
            const refCapMinor = [
              en.priorCarryoverMinor + en.monthlyAddMinor,
              en.endCarryoverMinor,
              en.deficitMinor,
              thirdAnnual,
              en.flowTotalMinor,
            ].reduce((mx, v) => (v > mx ? v : mx), 1n);
            const refDenom = Math.max(1, Number(refCapMinor));

            const remainW = en.endCarryoverMinor > 0n ? Math.min(trackW, Math.max(4, (Number(en.endCarryoverMinor) / refDenom) * trackW)) : 0;
            const netAddW = en.endCarryoverMinor > 0n && isGrew ? Math.min(remainW, Math.max(3, (Number(monthDeltaMinor) / refDenom) * trackW)) : 0;
            const baseRemainW = Math.max(0, remainW - netAddW);
            const netDrainW =
              en.endCarryoverMinor > 0n && isDrained
                ? Math.min(Math.max(0, trackW - remainW), Math.max(3, (Number(-monthDeltaMinor) / refDenom) * trackW))
                : 0;
            const deficitBarW = isOutOfMoney
              ? Math.min(trackW, Math.max(10, (Number(en.deficitMinor) / refDenom) * trackW))
              : 0;

            const remainText = isOutOfMoney
              ? `-${fmtCompact(en.deficitMinor)}`
              : fmtCompact(en.endCarryoverMinor);
            const remainStatusLabel = en.isTrueOverrun
              ? `超支 -${fmt(en.deficitMinor, model.currency)}`
              : en.isPreSpending
                ? `預支 -${fmt(en.deficitMinor, model.currency)}`
                : fmt(en.endCarryoverMinor, model.currency);
            const remainColor = isOutOfMoney ? "#fb7185" : "#6ee7b7";

            const deltaText =
              en.id === "__reimbursable__"
                ? "代墊"
                : isGrew
                  ? `▲+${fmtCompact(monthDeltaMinor)}`
                  : isDrained
                    ? `▼-${fmtCompact(-monthDeltaMinor)}`
                    : "$0";
            const deltaColor =
              en.id === "__reimbursable__"
                ? "#fbbf24"
                : isGrew
                  ? "#34d399"
                  : isDrained
                    ? "#fb7185"
                    : "#94a3b8";

            const spendSummary =
              en.curSpent === 0n && en.schedMinor === 0n
                ? `撥+${fmtCompact(en.monthlyAddMinor)} · 未花`
                : en.schedMinor > 0n && en.curSpent > 0n
                  ? `撥+${fmtCompact(en.monthlyAddMinor)} · 花${fmtCompact(en.curSpent)}+⏳${fmtCompact(en.schedMinor)}`
                  : en.schedMinor > 0n
                    ? `撥+${fmtCompact(en.monthlyAddMinor)} · ⏳${fmtCompact(en.schedMinor)}`
                    : `撥+${fmtCompact(en.monthlyAddMinor)} · 花${fmtCompact(en.curSpent)}`;

            const cardBorder = isHot
              ? en.color
              : isOutOfMoney
                ? "rgba(251, 113, 133, 0.72)"
                : "rgba(148, 163, 184, 0.22)";

            return (
              <g
                key={en.id}
                style={{ cursor: onSelectCategory && en.id !== "__reimbursable__" ? "pointer" : "default", transition: "opacity 0.14s ease" }}
                opacity={op}
                onClick={() => {
                  if (onSelectCategory && en.id !== "__reimbursable__") {
                    onSelectCategory({
                      parentName: en.parentName,
                      categoryId: en.id,
                      categoryIds: en.categoryIds,
                      totalAmountMinor: en.curSpent + en.schedMinor,
                    });
                  }
                }}
                onMouseEnter={() => {
                  setHoveredCatId(en.id);
                  setTooltip({
                    title: en.parentName,
                    lines: [
                      `剩餘預算：${remainStatusLabel}`,
                      `${targetMonth}月撥入（${POOL_META[en.inflowSource].label}）：+${fmt(en.monthlyAddMinor, model.currency)}`,
                      `本月支出：${fmt(en.curSpent, model.currency)}（直扣 ${fmtCompact(en.directSpent)} · 刷卡 ${fmtCompact(en.creditSpent)}）`,
                      ...(en.schedMinor > 0n ? [`本月預定：⏳ ${fmt(en.schedMinor, model.currency)}`] : []),
                      `本月增減：${deltaText}`,
                    ],
                    x: xEnv + envW / 2,
                    y: en.y + en.h / 2,
                  });
                }}
                onMouseLeave={() => setHoveredCatId(null)}
              >
                {/* Clean card base (tinted red when out of money) */}
                <rect x={xEnv} y={en.y} width={envW} height={en.h} rx={6} fill="rgba(15, 23, 42, 0.92)" />
                <g clipPath={`url(#clip-env-${en.id})`}>
                  {isOutOfMoney && (
                    <rect
                      x={xEnv}
                      y={en.y}
                      width={envW}
                      height={en.h}
                      fill="#f43f5e"
                      fillOpacity={en.isTrueOverrun ? 0.26 : 0.18}
                    />
                  )}
                  <rect x={xEnv} y={en.y} width={4.5} height={en.h} fill={en.color} />
                </g>
                <rect x={xEnv} y={en.y} width={envW} height={en.h} rx={6} fill="none" stroke={cardBorder} strokeWidth={isHot || isOutOfMoney ? 1.5 : 1} />

                {/* Clean Single-Row Text Area with Fixed Two-Column Right Alignment (Remaining | Monthly Delta) */}
                <text x={xEnv + 11} y={en.y + 18.5} fill="#f8fafc" fontSize={12} fontWeight={700}>
                  {en.parentName.length > 8 ? `${en.parentName.slice(0, 8)}…` : en.parentName}
                </text>
                <text
                  x={xEnv + envW - 76}
                  y={en.y + 18.5}
                  textAnchor="end"
                  fill={remainColor}
                  fontSize={12}
                  fontFamily="monospace"
                  fontWeight={800}
                >
                  {remainText}
                </text>
                <text
                  x={xEnv + envW - 8}
                  y={en.y + 18.5}
                  textAnchor="end"
                  fill={deltaColor}
                  fontSize={10}
                  fontFamily="monospace"
                  fontWeight={700}
                >
                  {deltaText}
                </text>

                {/* Dedicated Bottom Water Track (Solid category color = accumulated remaining; Green dashed = monthly increase; Red dashed = monthly decrease) */}
                <rect
                  x={trackX}
                  y={trackY}
                  width={trackW}
                  height={trackH}
                  rx={3}
                  fill="rgba(148, 163, 184, 0.16)"
                />
                {isOutOfMoney ? (
                  <rect
                    x={trackX}
                    y={trackY}
                    width={deficitBarW}
                    height={trackH}
                    rx={3}
                    fill="#fb7185"
                    fillOpacity={0.28}
                    stroke="#fb7185"
                    strokeWidth={1.2}
                    strokeDasharray="3 2"
                  />
                ) : (
                  <>
                    {baseRemainW > 0 && (
                      <rect
                        x={trackX}
                        y={trackY}
                        width={baseRemainW}
                        height={trackH}
                        rx={3}
                        fill={en.color}
                        fillOpacity={0.88}
                      />
                    )}
                    {netAddW > 0 && (
                      <rect
                        x={trackX + baseRemainW}
                        y={trackY}
                        width={netAddW}
                        height={trackH}
                        rx={2.5}
                        fill="#34d399"
                        fillOpacity={0.28}
                        stroke="#34d399"
                        strokeWidth={1.2}
                        strokeDasharray="3 2"
                      />
                    )}
                    {netDrainW > 0 && (
                      <rect
                        x={trackX + remainW}
                        y={trackY}
                        width={netDrainW}
                        height={trackH}
                        rx={2.5}
                        fill="#fb7185"
                        fillOpacity={0.25}
                        stroke="#fb7185"
                        strokeWidth={1.2}
                        strokeDasharray="3 2"
                      />
                    )}
                  </>
                )}
              </g>
            );
          })}

          {/* Col 3: Right Payment Destinations */}
          {rightNodes.map((rn) => {
            const segs = rightSegs.get(rn.id) ?? [];
            const isHot =
              hoveredRightId === rn.id ||
              (hoveredCatId !== null && segs.some((s) => s.catId === hoveredCatId));
            const op = anyHovered ? (isHot ? 1 : 0.32) : 1;
            const midY = rn.y + rn.h / 2;
            const isCard = rn.kind === "card";
            const bankShort =
              isCard &&
              rn.linkedBankBalanceMinor !== undefined &&
              rn.linkedBankBalanceMinor < rn.totalMinor;

            return (
              <g
                key={rn.id}
                style={{ cursor: "pointer", transition: "opacity 0.14s ease" }}
                opacity={op}
                onMouseEnter={() => {
                  setHoveredRightId(rn.id);
                  const lines = [
                    `總金額：${fmt(rn.totalMinor, model.currency)}`,
                    ...(rn.schedMinor > 0n
                      ? [
                          `已發生：${fmt(rn.actualMinor, model.currency)}`,
                          `⏳ 預定未扣：${fmt(rn.schedMinor, model.currency)}`,
                        ]
                      : []),
                    ...(isCard && rn.linkedBankName
                      ? [
                          `對應繳卡銀行（${rn.linkedBankName}）：餘額 ${fmt(rn.linkedBankBalanceMinor ?? 0n, model.currency)}${bankShort ? " ⚠ 餘額低於本月卡費" : " ✓ 餘額充足"}`,
                        ]
                      : []),
                  ];
                  setTooltip({ title: rn.label, lines, x: xRight + bwRight / 2, y: midY });
                }}
                onMouseLeave={() => setHoveredRightId(null)}
              >
                {/* Card body matching Col 1 pool cards */}
                <rect
                  x={xRight}
                  y={rn.y}
                  width={bwRight}
                  height={rn.h}
                  rx={6}
                  fill="rgba(15, 23, 42, 0.90)"
                  stroke={isHot ? rn.color : `${rn.color}66`}
                  strokeWidth={isHot ? 1.6 : 1.1}
                  strokeDasharray={isCard ? "4 2" : undefined}
                />
                <rect
                  x={xRight}
                  y={rn.y}
                  width={bwRight}
                  height={rn.h}
                  rx={6}
                  fill={rn.color}
                  fillOpacity={0.11}
                />
                {/* Right outer color bar (mirrors Col 1's left accent bar) */}
                <rect x={xRight + bwRight - 4} y={rn.y} width={4} height={rn.h} rx={2} fill={rn.color} />
                {/* Left incoming segment indicators (mirrors Col 1's right outgoing segments) */}
                {segs.map((sg, sIdx) => (
                  <rect
                    key={`rseg_${rn.id}_${sg.catId}_${sIdx}`}
                    x={xRight}
                    y={sg.y}
                    width={5}
                    height={Math.max(2, sg.h - 0.8)}
                    rx={1.5}
                    fill={sg.scheduled ? `url(#hatch-env-${sg.catId})` : sg.color}
                    stroke={sg.scheduled ? sg.color : undefined}
                    strokeWidth={sg.scheduled ? 0.6 : 0}
                    fillOpacity={0.92}
                  />
                ))}
                {/* Line 1: Destination name & Total amount */}
                <text x={xRight + 11} y={midY - 5} fill="#f8fafc" fontSize={12} fontWeight={700}>
                  {rn.label}
                </text>
                <text
                  x={xRight + bwRight - 10}
                  y={midY - 5}
                  textAnchor="end"
                  fill={bankShort ? "#fbbf24" : "#f8fafc"}
                  fontSize={11}
                  fontFamily="monospace"
                  fontWeight={800}
                >
                  {fmtCompact(rn.totalMinor)}
                </text>
                {/* Line 2: Breakdown sublabel + Bank shortfall warning if applicable */}
                <text
                  x={xRight + 11}
                  y={midY + 11}
                  fill={bankShort ? "#fbbf24" : rn.color}
                  fontSize={10}
                  fontFamily="monospace"
                  fontWeight={600}
                >
                  {rn.subLabel}
                </text>
                {bankShort && (
                  <text
                    x={xRight + bwRight - 10}
                    y={midY + 11}
                    textAnchor="end"
                    fill="#fbbf24"
                    fontSize={9.5}
                    fontFamily="monospace"
                    fontWeight={700}
                  >
                    ⚠ 餘額不足
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {tooltip && (
          <div
            style={{
              position: "absolute",
              left: `${Math.min(76, Math.max(12, (tooltip.x / W) * 100))}%`,
              top: `${Math.min(78, Math.max(8, (tooltip.y / H) * 100))}%`,
              transform: "translate(-50%, -108%)",
              pointerEvents: "none",
              background: "rgba(15, 23, 42, 0.96)",
              border: "1px solid rgba(148, 163, 184, 0.35)",
              borderRadius: 8,
              padding: "8px 11px",
              boxShadow: "0 10px 26px rgba(0,0,0,0.55)",
              zIndex: 30,
              minWidth: 225,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 700, color: "#f8fafc", marginBottom: 4 }}>
              {tooltip.title}
            </div>
            {tooltip.lines.map((line, i) => (
              <div key={i} style={{ fontSize: 11.5, color: "#cbd5e1", fontFamily: "monospace", lineHeight: 1.5 }}>
                {line}
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
