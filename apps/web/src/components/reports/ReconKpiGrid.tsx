"use client";

import { Amount } from "@/components/Amount";
import { SkeletonStatGrid } from "@/components/Skeleton";
import type { ReconTypeFilter } from "./ReconHelpers";

export function ReconKpiGrid({
  isLoading,
  baseCurrency,
  incomeMinor,
  expenseMinor,
  netMinor,
  savingsRate,
  unscheduledMonthCount,
  unscheduledMonthMinor,
  uncategorizedCount,
  refundedPairCount,
  typeFilter,
  onToggleFilter,
}: {
  isLoading: boolean;
  baseCurrency: string;
  incomeMinor: bigint;
  expenseMinor: bigint;
  netMinor: bigint;
  savingsRate: number;
  unscheduledMonthCount: number;
  unscheduledMonthMinor: bigint;
  uncategorizedCount: number;
  refundedPairCount: number;
  typeFilter: ReconTypeFilter;
  onToggleFilter: (next: "unscheduled" | "uncategorized") => void;
}) {
  if (isLoading) {
    return <SkeletonStatGrid count={5} minWidth={190} />;
  }

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
        gap: 12,
      }}
    >
      <div
        className="ff3-card"
        style={{
          padding: "14px 16px",
          border: "1px solid rgba(16, 185, 129, 0.2)",
          background: "rgba(16, 185, 129, 0.04)",
        }}
      >
        <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}><span style={{ color: "#10b981" }}>●</span> 本月實收</div>
        <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "var(--income)", marginTop: 4 }}>
          <Amount value={incomeMinor} currency={baseCurrency} kind="income" />
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          已自動排除信用卡刷退灌水
        </div>
      </div>

      <div
        className="ff3-card"
        style={{
          padding: "14px 16px",
          border: "1px solid rgba(239, 68, 68, 0.22)",
          background: "rgba(239, 68, 68, 0.04)",
        }}
      >
        <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}><span style={{ color: "#ef4444" }}>●</span> 本月實支</div>
        <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "var(--expense)", marginTop: 4 }}>
          <Amount value={expenseMinor} currency={baseCurrency} kind="expense" />
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          含銀行扣繳與當期信用卡帳單
        </div>
      </div>

      <div
        className="ff3-card"
        style={{
          padding: "14px 16px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}><span style={{ color: "#60a5fa" }}>●</span> 本月淨結餘</span>
          {incomeMinor > 0n && (
            <span
              style={{
                fontSize: 10.5,
                padding: "1px 6px",
                borderRadius: 4,
                background: netMinor >= 0n ? "rgba(16, 185, 129, 0.16)" : "rgba(239, 68, 68, 0.16)",
                color: netMinor >= 0n ? "#6ee7b7" : "#fca5a5",
                fontWeight: 700,
              }}
            >
              儲蓄率 {savingsRate.toFixed(1)}%
            </span>
          )}
        </div>
        <div
          style={{
            fontSize: 20,
            fontWeight: 800,
            fontFamily: "monospace",
            color: netMinor >= 0n ? "var(--income)" : "var(--expense)",
            marginTop: 4,
          }}
        >
          {netMinor > 0n ? "+" : ""}
          <Amount value={netMinor} currency={baseCurrency} kind="auto" />
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          實收 − 實支 單月現金淨額
        </div>
      </div>

      <div
        className="ff3-card"
        role="button"
        tabIndex={0}
        onClick={() => onToggleFilter("unscheduled")}
        style={{
          padding: "14px 16px",
          border:
            typeFilter === "unscheduled"
              ? "1px solid rgba(192, 132, 252, 0.55)"
              : "1px solid rgba(168, 85, 247, 0.22)",
          background: "rgba(168, 85, 247, 0.06)",
          cursor: "pointer",
        }}
        title="點擊篩選本月非預定開銷明細"
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, color: "#d8b4fe", fontWeight: 700 }}><span style={{ color: "#c084fc" }}>○</span> 非預定開銷</span>
          <span style={{ fontSize: 10.5, color: "#e9d5ff" }}>{unscheduledMonthCount} 筆</span>
        </div>
        <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#e9d5ff", marginTop: 4 }}>
          <Amount value={unscheduledMonthMinor} currency={baseCurrency} />
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          點擊快速篩選非排程交易
        </div>
      </div>

      <div
        className="ff3-card"
        role="button"
        tabIndex={0}
        onClick={() => {
          if (uncategorizedCount > 0) onToggleFilter("uncategorized");
        }}
        style={{
          padding: "14px 16px",
          border:
            uncategorizedCount > 0
              ? "1px solid rgba(239, 68, 68, 0.4)"
              : "1px solid rgba(16, 185, 129, 0.22)",
          background:
            uncategorizedCount > 0
              ? "rgba(239, 68, 68, 0.07)"
              : "rgba(16, 185, 129, 0.04)",
          cursor: uncategorizedCount > 0 ? "pointer" : "default",
        }}
        title={uncategorizedCount > 0 ? "點擊篩選未分類支出進行補分類" : "所有支出皆已分類完成"}
      >
        <div style={{ fontSize: 12, color: uncategorizedCount > 0 ? "#fca5a5" : "#6ee7b7", fontWeight: 700 }}>
          {uncategorizedCount > 0 ? <><span style={{ color: "#ef4444" }}>●</span> 待補分類支出</> : <><span style={{ color: "#10b981" }}>●</span> 分類檢核通過</>}
        </div>
        <div
          style={{
            fontSize: 20,
            fontWeight: 800,
            fontFamily: "monospace",
            color: uncategorizedCount > 0 ? "#ef4444" : "#34d399",
            marginTop: 4,
          }}
        >
          {uncategorizedCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>筆</span>
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          {refundedPairCount > 0
            ? `含 ${refundedPairCount} 組已退刷抵銷`
            : "本月無刷退抵銷項目"}
        </div>
      </div>
    </div>
  );
}
