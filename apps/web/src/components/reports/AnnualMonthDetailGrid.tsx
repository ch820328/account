"use client";

import { SkeletonList } from "@/components/Skeleton";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";

export function MonthDetail({ month, base }: { month: string; base: string }) {
  const detail = trpc.transactions.monthCategories.useQuery({ month });
  if (detail.isLoading) return <SkeletonList rows={2} />;
  if (!detail.data?.totals.length) {
    return <div className="muted" style={{ fontSize: 12 }}>此月份無已記錄之消費支出。</div>;
  }

  const max = detail.data.totals.reduce((m, c) => (c.expenseMinor > m ? c.expenseMinor : m), 0n);
  const total = detail.data.totals.reduce((s, c) => s + c.expenseMinor, 0n);

  return (
    <div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8, fontWeight: 600 }}>
        {month} 月份各大類消費細項分佈（合計 {fmt(total, base)}）：
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 10 }}>
        {detail.data.totals.map((c) => {
          const pct = max > 0n ? Number((c.expenseMinor * 100n) / max) : 0;
          const share = total > 0n ? Number((c.expenseMinor * 1000n) / total) / 10 : 0;
          return (
            <div
              key={c.name}
              style={{
                padding: "8px 10px",
                borderRadius: 6,
                background: "rgba(255, 255, 255, 0.03)",
                border: "1px solid rgba(255, 255, 255, 0.04)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 4 }}>
                <span style={{ fontWeight: 500 }}>{c.name}</span>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <span style={{ color: "var(--expense)", fontWeight: 600, fontFamily: "monospace" }}>
                    {fmt(c.expenseMinor, base)}
                  </span>
                  <span style={{ fontSize: 10.5, color: "var(--muted)" }}>({share.toFixed(1)}%)</span>
                </div>
              </div>
              <div className="bar-track" style={{ height: 4, borderRadius: 2 }}>
                <div className="bar-fill" style={{ width: `${pct}%`, borderRadius: 2 }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
