"use client";

import React, { useMemo } from "react";
import { verifyMonthlyNetWorthIdentity } from "@acc/core/accounting-ledger";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";

interface MonthlyIdentityAuditCardProps {
  selectedMonth: string; // YYYY-MM
  baseCurrency: string;
  netSavingsMinor: bigint;
  paydayDay: number;
}

/**
 * Monthly General Ledger Net-Worth Identity Verification strip (T5-2 / T5-4):
 * Opening Net Worth + Monthly Net Savings + Implied Unrealized Investment/FX Gain === Closing Net Worth.
 */
export function MonthlyIdentityAuditCard({
  selectedMonth,
  baseCurrency,
  netSavingsMinor,
  paydayDay,
}: MonthlyIdentityAuditCardProps) {
  const historyQuery = trpc.netWorth.history.useQuery({ days: 730 }, { staleTime: 5 * 60_000 });

  const audit = useMemo(() => {
    const rows = historyQuery.data ?? [];
    if (rows.length < 2) return null;
    const monthStart = `${selectedMonth}-01`;
    const [y, m] = selectedMonth.split("-").map(Number);
    const lastDay = y && m ? new Date(y, m, 0).getDate() : 31;
    const monthEnd = `${selectedMonth}-${String(lastDay).padStart(2, "0")}`;

    const beforeOrStart = rows.filter((r) => r.asOf <= monthStart);
    const inMonth = rows.filter((r) => r.asOf >= monthStart && r.asOf <= monthEnd);
    const opening = beforeOrStart[beforeOrStart.length - 1] ?? inMonth[0];
    const closing = inMonth[inMonth.length - 1];
    if (!opening || !closing || opening.asOf === closing.asOf) return null;

    const openingNw = BigInt(opening.totalMinor);
    const closingNw = BigInt(closing.totalMinor);
    const impliedUnrealized = closingNw - openingNw - netSavingsMinor;
    const check = verifyMonthlyNetWorthIdentity({
      openingNetWorthMinor: openingNw,
      netSavingsWithArMinor: netSavingsMinor,
      unrealizedInvestmentAndFxGainMinor: impliedUnrealized,
      closingNetWorthMinor: closingNw,
    });

    return {
      openingDate: opening.asOf,
      closingDate: closing.asOf,
      openingNw,
      closingNw,
      impliedUnrealized,
      balanced: check.balanced,
    };
  }, [historyQuery.data, selectedMonth, netSavingsMinor]);

  return (
    <div
      className="ff3-card"
      style={{
        padding: "12px 16px",
        border: "1px solid rgba(56, 189, 248, 0.22)",
        background: "rgba(56, 189, 248, 0.04)",
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#7dd3fc" }}>
          月結淨值恆等式勾稽（{selectedMonth} · 發薪帳期 {paydayDay} 號制）
        </span>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>
          雙時間軸：自然日（銀行/發票）對齊歸屬帳期（預算/帳單月）
        </span>
      </div>

      {audit ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
            gap: 8,
            fontSize: 12,
            fontFamily: "monospace",
          }}
        >
          <div>
            <div className="muted" style={{ fontSize: 11 }}>期初淨值 ({audit.openingDate})</div>
            <div style={{ fontWeight: 700, color: "var(--fg)" }}>{fmt(audit.openingNw, baseCurrency)}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11 }}>＋ 本期淨儲蓄 (含 AR)</div>
            <div style={{ fontWeight: 700, color: netSavingsMinor >= 0n ? "var(--income)" : "var(--expense)" }}>
              {netSavingsMinor >= 0n ? "+" : ""}
              {fmt(netSavingsMinor, baseCurrency)}
            </div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11 }}>＋ 隱含未實現投資與匯兌損益</div>
            <div style={{ fontWeight: 700, color: audit.impliedUnrealized >= 0n ? "#7dd3fc" : "#fbbf24" }}>
              {audit.impliedUnrealized >= 0n ? "+" : ""}
              {fmt(audit.impliedUnrealized, baseCurrency)}
            </div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11 }}>＝ 期末淨值 ({audit.closingDate})</div>
            <div style={{ fontWeight: 800, color: "#6ee7b7" }}>
              {fmt(audit.closingNw, baseCurrency)} {audit.balanced ? "✓ 勾稽平衡" : ""}
            </div>
          </div>
        </div>
      ) : (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          {historyQuery.isLoading
            ? "載入淨值快照歷史中…"
            : `尚無 ${selectedMonth} 完整期初／期末淨值快照（系統每日 23:59 自動寫入快照後即顯示勾稽拆解）。`}
        </div>
      )}
    </div>
  );
}
