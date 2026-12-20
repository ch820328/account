"use client";

import React, { useMemo, useState } from "react";
import { fmt, fmtCompact as fmtCompactShared } from "@/lib/format";
import { sankeyRibbonPath } from "@/lib/charts";
import { trpc } from "@/lib/trpc";

const fmtCompact = (minor: bigint): string =>
  fmtCompactShared(minor, { showDollar: true, roundOver100Wan: false });

interface AllowanceBreakdownCardProps {
  selectedMonth: string;
  defaultRange?: "month" | "3m" | "year";
  /** Controlled range when parent renders the unified header (avoids duplicate headers). */
  externalRange?: "month" | "3m" | "year";
  hideHeader?: boolean;
}

export function AllowanceBreakdownCard({
  selectedMonth,
  defaultRange = "year",
  externalRange,
  hideHeader = false,
}: AllowanceBreakdownCardProps) {
  const [internalRange, setInternalRange] = useState<"month" | "3m" | "year">(defaultRange);
  const range = externalRange ?? internalRange;
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    title: string;
    lines: string[];
  } | null>(null);
  const svgWrapRef = React.useRef<HTMLDivElement | null>(null);

  const showTip = (e: React.MouseEvent, title: string, lines: string[]) => {
    const rect = svgWrapRef.current?.getBoundingClientRect();
    if (!rect) return;
    setTooltip({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      title,
      lines,
    });
  };

  const query = trpc.transactions.allowanceBreakdown.useQuery({
    month: selectedMonth,
    range,
  });

  const data = query.data;
  const currency = data?.currency || "TWD";
  const targetYear = selectedMonth.slice(0, 4);
  const budgetLimit = data?.budgetLimitMinor ?? 0n;
  const withdrawn = data?.withdrawnMinor ?? 0n;
  const cashItemized = data?.cashItemizedMinor ?? 0n;
  const cardAllowance = data?.cardAllowanceMinor ?? 0n;
  const cashWalletBalance = data?.cashWalletBalanceMinor ?? 0n;
  const cashRemainingInWallet = data?.cashRemainingInWalletMinor ?? 0n;
  const unrecordedCashSpent = data?.unrecordedCashSpentMinor ?? 0n;
  const totalUsed = data?.totalUsedMinor ?? 0n;
  const categories = useMemo(() => data?.categories ?? [], [data?.categories]);

  const usedPct =
    budgetLimit > 0n ? Math.round((Number(totalUsed) / Number(budgetLimit)) * 100) : 0;

  // Build 3-column Sankey layout:
  // Col 1 (Sources): 💵 現金提領, 💳 個人刷卡/直扣 (and if cashItemized > withdrawn, 現金期初餘額)
  // Col 2 (Hub):     👛 零用金總池
  // Col 3 (Targets): Real parent categories (食/住/樂/衣/零用金...) + 🪙 口袋餘額/未記明細
  const sankey = useMemo(() => {
    const W = 960;
    const H = 310;
    const padTop = 28;
    const padBottom = 18;
    const innerH = H - padTop - padBottom;
    const nodeW = 18;
    const xLeft = 175;
    const xMid = 465;
    const xRight = 735;

    const cashFromOpening =
      cashItemized > withdrawn ? cashItemized - withdrawn : 0n;

    const leftNodesRaw: {
      key: string;
      label: string;
      sub: string;
      amount: bigint;
      color: string;
    }[] = [];
    if (withdrawn > 0n) {
      leftNodesRaw.push({
        key: "src_atm",
        label: "💵 銀行提領現金",
        sub: fmtCompact(withdrawn),
        amount: withdrawn,
        color: "#10b981",
      });
    }
    if (cashFromOpening > 0n) {
      leftNodesRaw.push({
        key: "src_cash_open",
        label: "🪙 原有現金餘額",
        sub: fmtCompact(cashFromOpening),
        amount: cashFromOpening,
        color: "#64748b",
      });
    }
    if (cardAllowance > 0n) {
      leftNodesRaw.push({
        key: "src_card",
        label: "💳 個人刷卡／直扣",
        sub: fmtCompact(cardAllowance),
        amount: cardAllowance,
        color: "#f97316",
      });
    }

    const rightNodesRaw: {
      key: string;
      label: string;
      count: number;
      amount: bigint;
      color: string;
      isUntracked?: boolean;
      items?: { date: string; note: string; isCash: boolean; amountMinor: bigint }[];
    }[] = categories.map((c) => ({
      key: `cat_${c.parentId}`,
      label: c.parentName,
      count: c.count,
      amount: c.amountMinor,
      color: c.color,
      items: c.items,
    }));

    if (unrecordedCashSpent > 0n) {
      rightNodesRaw.push({
        key: "cat_unrecorded_spent",
        label: "🧾 無明細現金花費",
        count: 0,
        amount: unrecordedCashSpent,
        color: "#94a3b8",
        isUntracked: true,
      });
    }

    if (cashRemainingInWallet > 0n) {
      rightNodesRaw.push({
        key: "cat_wallet_remaining",
        label: "💵 皮包現金餘額",
        count: 0,
        amount: cashRemainingInWallet,
        color: "#10b981",
      });
    }

    const totalFlow = Number(totalUsed > 0n ? totalUsed : 1n);
    const minNodeH = 18;
    const gapL = 14;
    const gapR = rightNodesRaw.length > 6 ? 8 : 12;

    const layoutColumn = <T extends { amount: bigint }>(items: T[], gap: number) => {
      if (items.length === 0) return [];
      const avail = Math.max(60, innerH - gap * (items.length - 1));
      const rawHeights = items.map((it) =>
        Math.max(minNodeH, (Number(it.amount) / totalFlow) * avail),
      );
      const sumRaw = rawHeights.reduce((s, v) => s + v, 0);
      const scale = sumRaw > avail ? avail / sumRaw : 1;
      const heights = rawHeights.map((h) => Math.max(10, h * scale));
      const totalH = heights.reduce((s, v) => s + v, 0) + gap * (items.length - 1);
      let curY = padTop + (innerH - totalH) / 2;
      return items.map((it, idx) => {
        const h = heights[idx]!;
        const y0 = curY;
        const y1 = curY + h;
        curY = y1 + gap;
        return { ...it, y0, y1, h };
      });
    };

    const leftNodes = layoutColumn(leftNodesRaw, gapL);
    const rightNodes = layoutColumn(rightNodesRaw, gapR);

    // Center hub spans nicely in the middle
    const hubH = Math.min(innerH - 20, Math.max(90, Math.min(220, innerH * 0.78)));
    const hubY0 = padTop + (innerH - hubH) / 2;
    const hubY1 = hubY0 + hubH;

    // Left -> Hub ribbons
    let hubLeftCursor = hubY0;
    const leftSum = leftNodes.reduce((s, n) => s + Number(n.amount), 0) || 1;
    const leftRibbons = leftNodes.map((n) => {
      const segH = (Number(n.amount) / leftSum) * hubH;
      const y1a = hubLeftCursor;
      const y1b = hubLeftCursor + segH;
      hubLeftCursor = y1b;
      return {
        key: n.key,
        color: n.color,
        label: n.label,
        amount: n.amount,
        d: sankeyRibbonPath(xLeft + nodeW, n.y0, n.y1, xMid, y1a, y1b),
      };
    });

    // Hub -> Right ribbons
    let hubRightCursor = hubY0;
    const rightSum = rightNodes.reduce((s, n) => s + Number(n.amount), 0) || 1;
    const rightRibbons = rightNodes.map((n) => {
      const segH = (Number(n.amount) / rightSum) * hubH;
      const y0a = hubRightCursor;
      const y0b = hubRightCursor + segH;
      hubRightCursor = y0b;
      return {
        key: n.key,
        color: n.color,
        label: n.label,
        amount: n.amount,
        count: n.count,
        items: n.items,
        isUntracked: n.isUntracked,
        d: sankeyRibbonPath(xMid + nodeW, y0a, y0b, xRight, n.y0, n.y1),
      };
    });

    return {
      W,
      H,
      nodeW,
      xLeft,
      xMid,
      xRight,
      hubY0,
      hubY1,
      hubH,
      leftNodes,
      rightNodes,
      leftRibbons,
      rightRibbons,
    };
  }, [withdrawn, cashItemized, cardAllowance, cashRemainingInWallet, unrecordedCashSpent, totalUsed, categories]);

  return (
    <div
      className="ff3-card"
      style={{
        margin: 0,
        padding: "16px 20px",
        background:
          "linear-gradient(135deg, rgba(168, 85, 247, 0.07) 0%, rgba(15, 23, 42, 0.94) 65%)",
        border: "1px solid rgba(168, 85, 247, 0.28)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {/* Optional Header (hidden on /allowance where the page renders one unified header) */}
      {!hideHeader && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div>
            <h3
              style={{
                margin: 0,
                fontSize: 15,
                fontWeight: 800,
                color: "var(--fg)",
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span>👛 {targetYear} 年度零用金流向圖</span>
              {data && (
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#d8b4fe",
                    background: "rgba(168, 85, 247, 0.16)",
                    border: "1px solid rgba(168, 85, 247, 0.32)",
                    padding: "1px 7px",
                    borderRadius: 5,
                    fontFamily: "monospace",
                  }}
                >
                  {range === "year"
                    ? `${targetYear} 全年`
                    : range === "month"
                      ? data.startMonth
                      : `${data.startMonth} ~ ${data.endMonth}`}
                </span>
              )}
            </h3>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
              來源（銀行提領現金／個人刷卡）→ 零用金池 → 各大類實際去向（不重複扣食／衣／住／樂預算）
            </div>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            {(
              [
                { key: "year", label: "全年" },
                { key: "3m", label: "近三月" },
                { key: "month", label: "本月" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setInternalRange(opt.key)}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  border:
                    range === opt.key
                      ? "1px solid rgba(168, 85, 247, 0.6)"
                      : "1px solid var(--border)",
                  background:
                    range === opt.key ? "rgba(168, 85, 247, 0.2)" : "transparent",
                  color: range === opt.key ? "#e9d5ff" : "var(--muted)",
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {query.isLoading ? (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
          載入零用金流向圖中…
        </div>
      ) : (
        <>
          {/* Compact 4-KPI Strip */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 10,
            }}
          >
            <div
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                background: "rgba(0,0,0,0.24)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                零用金已動用 / 額度
              </div>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 800,
                  fontFamily: "monospace",
                  marginTop: 2,
                  color: budgetLimit > 0n && totalUsed > budgetLimit ? "#fca5a5" : "#e9d5ff",
                }}
              >
                {fmt(totalUsed, currency)}
                {budgetLimit > 0n && (
                  <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>
                    {" "}
                    / {fmt(budgetLimit, currency)} ({usedPct}%)
                  </span>
                )}
              </div>
            </div>

            <div
              title={
                (data?.withdrawals ?? []).length > 0
                  ? [
                      `提領明細（共 ${(data?.withdrawals ?? []).length} 筆）：`,
                      ...(data?.withdrawals ?? []).map(
                        (w) => `${w.date}  ${w.accountName}  ${fmt(BigInt(w.amountMinor), currency)}`,
                      ),
                    ].join("\n")
                  : undefined
              }
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                background: "rgba(0,0,0,0.24)",
                border: "1px solid rgba(255,255,255,0.06)",
                cursor: (data?.withdrawals ?? []).length > 0 ? "help" : undefined,
              }}
            >
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                💵 銀行提領現金（已記明細）
              </div>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  fontFamily: "monospace",
                  marginTop: 2,
                  color: "#34d399",
                }}
              >
                {fmt(withdrawn, currency)}
                <span style={{ fontSize: 11, color: "var(--muted)", fontWeight: 500 }}>
                  {" "}
                  (記 {fmt(cashItemized, currency)})
                </span>
              </div>
            </div>

            <div
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                background: "rgba(0,0,0,0.24)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                💳 個人零用刷卡／直扣
              </div>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  fontFamily: "monospace",
                  marginTop: 2,
                  color: "#fb923c",
                }}
              >
                {fmt(cardAllowance, currency)}
              </div>
            </div>

            <div
              style={{
                padding: "8px 11px",
                borderRadius: 8,
                background: "rgba(0,0,0,0.24)",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                💵 皮包現金餘額（無明細花費）
              </div>
              <div
                style={{
                  fontSize: 14,
                  fontWeight: 700,
                  fontFamily: "monospace",
                  marginTop: 2,
                  color: "#34d399",
                }}
              >
                {fmt(cashWalletBalance, currency)}
                <span style={{ fontSize: 11, color: "#94a3b8", fontWeight: 500 }}>
                  {" "}
                  (無明細 {fmt(unrecordedCashSpent, currency)})
                </span>
              </div>
            </div>
          </div>

          {/* 3-Column Annual Allowance Sankey Diagram */}
          {totalUsed <= 0n ? (
            <div style={{ fontSize: 12.5, color: "var(--muted)", textAlign: "center", padding: "18px 0" }}>
              此期間尚無零用金提領或個人支出紀錄
            </div>
          ) : (() => {
            const cardItems = categories
              .flatMap((c) => c.items.filter((it) => !it.isCash))
              .sort((a, b) => Number(b.amountMinor - a.amountMinor));

            const buildLeftLines = (key: string, amount: bigint): string[] => {
              if (key === "src_atm") {
                const wList = data?.withdrawals ?? [];
                const wLines = wList.slice(0, 8).map(
                  (w) => `${w.date}  ${w.accountName}  ${fmt(BigInt(w.amountMinor), currency)}`,
                );
                if (wList.length > 8) wLines.push(`…共 ${wList.length} 筆提領`);
                return [
                  `銀行提領合計：${fmt(amount, currency)}（${wList.length} 筆）`,
                  ...wLines,
                  `──`,
                  `已記明細 ${fmt(cashItemized, currency)} · 無明細 ${fmt(unrecordedCashSpent, currency)} · 皮包 ${fmt(cashRemainingInWallet, currency)}`,
                ];
              }
              if (key === "src_card") {
                const top = cardItems.slice(0, 6).map(
                  (it) => `${it.date.slice(5)} ${it.note.slice(0, 18)}  ${fmt(it.amountMinor, currency)}`,
                );
                if (cardItems.length > 6) top.push(`…共 ${cardItems.length} 筆`);
                return [`個人刷卡／直扣：${fmt(amount, currency)}`, ...top];
              }
              return [`金額：${fmt(amount, currency)}`];
            };

            const buildRightLines = (n: {
              key: string;
              label: string;
              amount: bigint;
              count?: number;
              items?: { date: string; note: string; isCash: boolean; amountMinor: bigint }[];
            }): string[] => {
              const pct = Math.round((Number(n.amount) / Number(totalUsed)) * 100);
              if (n.key === "cat_unrecorded_spent") {
                return [
                  `金額：${fmt(n.amount, currency)}（${pct}%）`,
                  `公式：提領 ${fmt(withdrawn, currency)} − 明細 ${fmt(cashItemized, currency)} − 餘額 ${fmt(cashRemainingInWallet, currency)}`,
                  `沒刷載具的小額現金消費差額`,
                ];
              }
              if (n.key === "cat_wallet_remaining") {
                return [
                  `皮包現存：${fmt(n.amount, currency)}（${pct}%）`,
                  `同步「台幣現金」帳戶目前餘額（尚未花掉）`,
                ];
              }
              const sorted = [...(n.items ?? [])].sort((a, b) => Number(b.amountMinor - a.amountMinor));
              const top = sorted.slice(0, 6).map(
                (it) => `${it.date.slice(5)} ${it.isCash ? "💵" : "💳"} ${it.note.slice(0, 18)}  ${fmt(it.amountMinor, currency)}`,
              );
              if (sorted.length > 6) top.push(`…共 ${sorted.length} 筆`);
              return [`合計：${fmt(n.amount, currency)}（${pct}% · ${n.count ?? sorted.length} 筆）`, ...top];
            };

            const hubLines = [
              `總動用：${fmt(totalUsed, currency)}${budgetLimit > 0n ? ` / 額度 ${fmt(budgetLimit, currency)} (${usedPct}%)` : ""}`,
              `💵 銀行提領現金：${fmt(withdrawn, currency)}`,
              `💳 個人刷卡／直扣：${fmt(cardAllowance, currency)}`,
              `📝 已記明細：${fmt(cashItemized + cardAllowance, currency)}`,
              `🧾 無明細現金花費：${fmt(unrecordedCashSpent, currency)}`,
              `💵 皮包現金餘額：${fmt(cashRemainingInWallet, currency)}`,
            ];

            return (
              <div
                ref={svgWrapRef}
                style={{ width: "100%", overflowX: "auto", position: "relative" }}
                onMouseLeave={() => {
                  setHoveredKey(null);
                  setTooltip(null);
                }}
              >
                <svg
                  viewBox={`0 0 ${sankey.W} ${sankey.H}`}
                  style={{ width: "100%", height: "auto", minWidth: 680, maxHeight: 330, display: "block" }}
                >
                  <defs>
                    <pattern
                      id="allowance-untracked-hatch"
                      width="6"
                      height="6"
                      patternUnits="userSpaceOnUse"
                      patternTransform="rotate(45)"
                    >
                      <rect width="6" height="6" fill="#1e293b" />
                      <line x1="0" y1="0" x2="0" y2="6" stroke="#64748b" strokeWidth="2.5" />
                    </pattern>
                  </defs>

                  {/* Column Titles */}
                  <text x={sankey.xLeft + sankey.nodeW / 2} y={15} textAnchor="middle" fill="#94a3b8" fontSize={11.5} fontWeight={700}>
                    ① 零用金來源
                  </text>
                  <text x={sankey.xMid + sankey.nodeW / 2} y={15} textAnchor="middle" fill="#d8b4fe" fontSize={11.5} fontWeight={700}>
                    ② {range === "year" ? `${targetYear} 零用金池` : "零用金池"}
                  </text>
                  <text x={sankey.xRight + sankey.nodeW / 2} y={15} textAnchor="middle" fill="#94a3b8" fontSize={11.5} fontWeight={700}>
                    ③ 實際花費去向（按原分類）
                  </text>

                  {/* Left -> Hub Ribbons */}
                  {sankey.leftRibbons.map((r) => {
                    const active = hoveredKey === null || hoveredKey === r.key || hoveredKey === "hub";
                    return (
                      <path
                        key={`lr_${r.key}`}
                        d={r.d}
                        fill={r.color}
                        fillOpacity={active ? 0.34 : 0.08}
                        style={{ transition: "fill-opacity 0.16s ease", cursor: "pointer" }}
                        onMouseEnter={(e) => {
                          setHoveredKey(r.key);
                          showTip(e, `${r.label} → 零用金池`, buildLeftLines(r.key, r.amount));
                        }}
                        onMouseMove={(e) => showTip(e, `${r.label} → 零用金池`, buildLeftLines(r.key, r.amount))}
                      />
                    );
                  })}

                  {/* Hub -> Right Ribbons */}
                  {sankey.rightRibbons.map((r) => {
                    const active = hoveredKey === null || hoveredKey === r.key || hoveredKey === "hub";
                    return (
                      <path
                        key={`rr_${r.key}`}
                        d={r.d}
                        fill={r.isUntracked ? "url(#allowance-untracked-hatch)" : r.color}
                        fillOpacity={active ? (r.isUntracked ? 0.55 : 0.38) : 0.08}
                        style={{ transition: "fill-opacity 0.16s ease", cursor: "pointer" }}
                        onMouseEnter={(e) => {
                          setHoveredKey(r.key);
                          showTip(e, `零用金 → ${r.label}`, buildRightLines(r));
                        }}
                        onMouseMove={(e) => showTip(e, `零用金 → ${r.label}`, buildRightLines(r))}
                      />
                    );
                  })}

                  {/* Left Source Nodes */}
                  {sankey.leftNodes.map((n) => {
                    const midY = (n.y0 + n.y1) / 2;
                    return (
                      <g
                        key={n.key}
                        style={{ cursor: "pointer" }}
                        onMouseEnter={(e) => {
                          setHoveredKey(n.key);
                          showTip(e, n.label, buildLeftLines(n.key, n.amount));
                        }}
                        onMouseMove={(e) => showTip(e, n.label, buildLeftLines(n.key, n.amount))}
                      >
                        <rect
                          x={sankey.xLeft}
                          y={n.y0}
                          width={sankey.nodeW}
                          height={n.h}
                          rx={4}
                          fill={n.color}
                        />
                        <text
                          x={sankey.xLeft - 10}
                          y={midY - 3}
                          textAnchor="end"
                          fill="#f8fafc"
                          fontSize={12.5}
                          fontWeight={700}
                        >
                          {n.label}
                        </text>
                        <text
                          x={sankey.xLeft - 10}
                          y={midY + 12}
                          textAnchor="end"
                          fill={n.color}
                          fontSize={11.5}
                          fontFamily="monospace"
                          fontWeight={700}
                        >
                          {fmt(n.amount, currency)}
                        </text>
                      </g>
                    );
                  })}

                  {/* Center Hub Node */}
                  <g
                    style={{ cursor: "pointer" }}
                    onMouseEnter={(e) => {
                      setHoveredKey("hub");
                      showTip(e, `👛 ${range === "year" ? `${targetYear} 年度` : ""}零用金總覽`, hubLines);
                    }}
                    onMouseMove={(e) =>
                      showTip(e, `👛 ${range === "year" ? `${targetYear} 年度` : ""}零用金總覽`, hubLines)
                    }
                  >
                    <rect
                      x={sankey.xMid}
                      y={sankey.hubY0}
                      width={sankey.nodeW}
                      height={sankey.hubH}
                      rx={5}
                      fill="#a855f7"
                    />
                    <text
                      x={sankey.xMid + sankey.nodeW / 2}
                      y={sankey.hubY1 + 16}
                      textAnchor="middle"
                      fill="#e9d5ff"
                      fontSize={12}
                      fontFamily="monospace"
                      fontWeight={800}
                    >
                      總動用 {fmtCompact(totalUsed)}
                    </text>
                  </g>

                  {/* Right Category Nodes */}
                  {sankey.rightNodes.map((n) => {
                    const midY = (n.y0 + n.y1) / 2;
                    const pct = Math.round((Number(n.amount) / Number(totalUsed)) * 100);
                    return (
                      <g
                        key={n.key}
                        style={{ cursor: "pointer" }}
                        onMouseEnter={(e) => {
                          setHoveredKey(n.key);
                          showTip(e, n.label, buildRightLines(n));
                        }}
                        onMouseMove={(e) => showTip(e, n.label, buildRightLines(n))}
                      >
                        <rect
                          x={sankey.xRight}
                          y={n.y0}
                          width={sankey.nodeW}
                          height={n.h}
                          rx={4}
                          fill={n.isUntracked ? "url(#allowance-untracked-hatch)" : n.color}
                          stroke={n.isUntracked ? "#64748b" : "none"}
                          strokeWidth={n.isUntracked ? 1 : 0}
                        />
                        <text
                          x={sankey.xRight + sankey.nodeW + 10}
                          y={midY + 4}
                          textAnchor="start"
                          fill="#f8fafc"
                          fontSize={12}
                          fontWeight={700}
                        >
                          {n.label}
                          <tspan fill={n.isUntracked ? "#94a3b8" : n.color} fontFamily="monospace" dx={7}>
                            {fmtCompact(n.amount)}
                          </tspan>
                          <tspan fill="#94a3b8" fontFamily="monospace" fontSize={10.5} dx={5}>
                            ({pct}%)
                          </tspan>
                        </text>
                      </g>
                    );
                  })}
                </svg>

                {tooltip && (
                  <div
                    style={{
                      position: "absolute",
                      left: Math.min(Math.max(tooltip.x, 130), (svgWrapRef.current?.clientWidth ?? 800) - 140),
                      top: Math.max(tooltip.y - 12, 12),
                      transform: "translate(-50%, -100%)",
                      pointerEvents: "none",
                      background: "rgba(15, 23, 42, 0.96)",
                      border: "1px solid rgba(168, 85, 247, 0.45)",
                      borderRadius: 8,
                      padding: "8px 11px",
                      boxShadow: "0 10px 26px rgba(0,0,0,0.6)",
                      zIndex: 30,
                      minWidth: 220,
                      maxWidth: 340,
                    }}
                  >
                    <div style={{ fontSize: 12, fontWeight: 700, color: "#f8fafc", marginBottom: 4 }}>
                      {tooltip.title}
                    </div>
                    {tooltip.lines.map((line, i) => (
                      <div
                        key={i}
                        style={{
                          fontSize: 11,
                          color: i === 0 ? "#e2e8f0" : "#cbd5e1",
                          fontFamily: "monospace",
                          lineHeight: 1.5,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </>
      )}
    </div>
  );
}
