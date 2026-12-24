"use client";

import React, { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import {
  computeAnnualStackedRefreshShares,
  computeHireDateProration,
} from "@acc/core/rsu-math";
import type { RsuGrantRow } from "./RsuTypes";
import { RefreshRsuAmountInput } from "./RefreshRsuAmountInput";

export function RecurringRefreshRsuCard({
  grants = [],
  defaultSymbol = "",
  defaultLivePrice = null,
}: {
  grants?: RsuGrantRow[];
  defaultSymbol?: string;
  defaultLivePrice?: string | null;
}) {
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;

  const usdNum = assumptionsQuery.data?.annualRefreshRsuUsd ?? 0;
  const startYear = assumptionsQuery.data?.refreshRsuStartYear ?? nextYear;
  const firstVestMonth = assumptionsQuery.data?.refreshRsuFirstVestMonth ?? 4;
  const ratioNums: [number, number, number, number] = useMemo(
    () => assumptionsQuery.data?.refreshRsuRatios ?? [38, 32, 20, 10],
    [assumptionsQuery.data?.refreshRsuRatios],
  );
  const hireDate = assumptionsQuery.data?.hireDate ?? null;
  const perfCutoffMmdd = assumptionsQuery.data?.perfCutoffMmdd ?? "12-31";

  const livePriceNum = Number(defaultLivePrice) || 0;
  const sharesPerGrant =
    usdNum > 0 && livePriceNum > 0 ? Math.max(1, Math.round(usdNum / livePriceNum)) : 0;
  const firstYearProration = useMemo(
    () => computeHireDateProration(hireDate, startYear, perfCutoffMmdd),
    [hireDate, startYear, perfCutoffMmdd],
  );
  const firstYearUsd = Math.round(usdNum * firstYearProration.factor);
  const firstYearShares =
    usdNum > 0 && livePriceNum > 0 && firstYearProration.factor > 0
      ? Math.max(1, Math.round((usdNum * firstYearProration.factor) / livePriceNum))
      : 0;

  const realSharesByYear = useMemo(() => {
    const map = new Map<number, number>();
    for (const g of grants) {
      if (!g.active || g.isDummy) continue;
      for (const v of g.vests) {
        const y = parseInt(v.vestDate.slice(0, 4), 10);
        if (!Number.isFinite(y)) continue;
        const pct =
          v.sellToCoverPct != null ? Number(v.sellToCoverPct) : Number(g.sellToCoverPct || 0);
        const netQty = Number(v.quantity) * (1 - Math.min(100, Math.max(0, pct)) / 100);
        map.set(y, (map.get(y) ?? 0) + netQty);
      }
    }
    return map;
  }, [grants]);

  // Apply the same sell-to-cover tax withholding rate from formal grants to simulated Refresh shares
  // so real net shares and simulated refresh shares are summed on a consistent post-STC basis (T4-3).
  const primaryFormalGrant = grants.find((g) => g.active && !g.isDummy) ?? grants.find((g) => g.active);
  const effectiveRefreshStcPct = Math.min(100, Math.max(0, Number(primaryFormalGrant?.sellToCoverPct || 0)));

  const previewYears = useMemo(() => {
    const firstYr = Math.min(currentYear, startYear);
    const yrs = [firstYr, firstYr + 1, firstYr + 2, firstYr + 3, firstYr + 4, firstYr + 5];
    return yrs.map((yr) => {
      const realShares = Math.round((realSharesByYear.get(yr) ?? 0) * 100) / 100;
      const refresh = computeAnnualStackedRefreshShares({
        annualRefreshUsd: usdNum,
        livePriceUsd: livePriceNum,
        startYear,
        targetYear: yr,
        yearlyPcts: ratioNums,
        hireDateIso: hireDate,
        perfCutoffMmdd,
        firstVestMonth,
        vestDay: 25,
        frequency: "monthly",
      });
      const netRefreshShares =
        Math.round(refresh.totalRefreshShares * (1 - effectiveRefreshStcPct / 100) * 100) / 100;
      const totalShares = Math.round((realShares + netRefreshShares) * 100) / 100;
      return {
        ...refresh,
        totalRefreshShares: netRefreshShares,
        realShares,
        totalShares,
      };
    });
  }, [
    currentYear,
    realSharesByYear,
    usdNum,
    livePriceNum,
    startYear,
    ratioNums,
    hireDate,
    perfCutoffMmdd,
    firstVestMonth,
    effectiveRefreshStcPct,
  ]);

  return (
    <div
      className="card"
      style={{
        marginBottom: 20,
        borderLeft: "4px solid #a855f7",
        padding: 16,
        background:
          "linear-gradient(135deg, rgba(168, 85, 247, 0.08) 0%, rgba(15, 23, 42, 0.92) 60%)",
      }}
    >
      <div style={{ marginBottom: 10 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <h3
            style={{
              margin: 0,
              fontSize: 15.5,
              fontWeight: 800,
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span>整年 GSU 總歸屬試算（第一包正式 GSU ＋ 每年模擬 Refresh 疊加）</span>
          </h3>
          <RefreshRsuAmountInput currentUsd={usdNum} />
        </div>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            marginTop: 6,
            fontSize: 12,
            fontFamily: "monospace",
            color: "#cbd5e1",
          }}
        >
          <span>
            即時股價：
            {livePriceNum > 0 ? (
              <strong style={{ color: "#7dd3fc" }}>
                {defaultSymbol ? `${defaultSymbol} ` : ""}US${livePriceNum.toFixed(2)}
              </strong>
            ) : (
              <strong style={{ color: "var(--muted)" }}>尚無報價（請先新增正式 GSU）</strong>
            )}
          </span>
          <span style={{ opacity: 0.3 }}>|</span>
          {usdNum > 0 ? (
            <>
              <span>
                每年 GSU 平均金額：<strong style={{ color: "#d8b4fe" }}>US${usdNum.toLocaleString()}</strong>（{sharesPerGrant} 股／筆 · 每年 {firstVestMonth} 月發放 · {ratioNums.join("/")}%）
              </span>
              {firstYearProration.isProrated && (
                <>
                  <span style={{ opacity: 0.3 }}>|</span>
                  <span style={{ color: "#fbbf24" }}>
                    {startYear} 首筆依在職 {firstYearProration.daysWorked}/{firstYearProration.daysInYear} 天折算 {(firstYearProration.factor * 100).toFixed(1)}%（US${firstYearUsd.toLocaleString()} ≈ {firstYearShares} 股）
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="muted">年度模擬 Refresh 目前為關閉（$0），僅計算正式 GSU（可於右側欄位直接輸入金額開啟）</span>
          )}
        </div>
      </div>

      <div
        style={{
          background: "rgba(0,0,0,0.24)",
          border: "1px solid rgba(192, 132, 252, 0.2)",
          borderRadius: 8,
          padding: "10px 12px",
          overflowX: "auto",
        }}
      >
        <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(125px, 1fr))", gap: 8 }}>
          {previewYears.map((py) => {
            const parts: string[] = [];
            if (py.realShares > 0) parts.push(`第一包:${py.realShares}`);
            for (const b of py.breakdownByGrantYear) {
              parts.push(
                `${String(b.grantYear).slice(2)}年筆${b.prorationFactor < 1 ? `(${Math.round(b.prorationFactor * 100)}%)` : ""}:${b.shares}`,
              );
            }
            const isCurYr = py.targetYear === currentYear;
            return (
              <div
                key={py.targetYear}
                style={{
                  background: isCurYr ? "rgba(56, 189, 248, 0.08)" : "rgba(168, 85, 247, 0.08)",
                  border: isCurYr
                    ? "1px solid rgba(56, 189, 248, 0.28)"
                    : "1px solid rgba(192, 132, 252, 0.22)",
                  borderRadius: 7,
                  padding: "7px 9px",
                  fontFamily: "monospace",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: isCurYr ? "#7dd3fc" : "#d8b4fe" }}>
                    {py.targetYear} 年
                  </span>
                  {py.totalRefreshShares > 0 && (
                    <span style={{ fontSize: 9.5, color: "#c084fc" }}>含模擬+{py.totalRefreshShares}</span>
                  )}
                </div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "#34d399", marginTop: 2 }}>
                  {py.totalShares} 股
                </div>
                <div style={{ fontSize: 10.5, color: "#bae6fd" }}>
                  ≈ US${Math.round(py.totalShares * livePriceNum).toLocaleString()}
                </div>
                <div style={{ fontSize: 9.5, color: "var(--muted)", marginTop: 3, lineHeight: 1.35 }}>
                  {parts.length > 0 ? parts.join(" + ") : "無歸屬"}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
