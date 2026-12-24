"use client";

import React from "react";
import Link from "next/link";
import { fmt } from "@/lib/format";
import { RefreshRsuAmountInput } from "@/components/schedule/RefreshRsuAmountInput";

export interface StockPoolFlatItem {
  id: string;
  name: string;
  parentName: string;
  targetMonths?: string | null;
  annualBaseMinor: bigint;
}

export interface RefreshRsuConfigSummary {
  annualUsd: number;
  ratios: number[];
  startYear: number;
  firstVestMonth: number;
  livePriceUsd?: number;
  symbol?: string;
  firstYearProrationFactor?: number;
  firstYearShares?: number;
}

export interface MultiYearGsuForecastRow {
  year: number;
  annualCashIncomeMinor: bigint;
  rsuShares: number;
  realRsuShares: number;
  refreshRsuShares: number;
  annualRsuMinor: bigint;
  hasDummyGrants: boolean;
}

interface PoolGsuVestingPanelProps {
  targetYear: number;
  currency: string;
  stockItemsFlat: StockPoolFlatItem[];
  perShareBaseTwd: number;
  primarySymbol: string;
  primaryUnitPrice: number;
  annualRsuMinor: bigint;
  totalStockFundedBudgetMinor: bigint;
  refreshRsuConfig?: RefreshRsuConfigSummary | null;
  multiYearForecast: MultiYearGsuForecastRow[];
  onSelectYear?: (year: number) => void;
  renderPoolActionButtons: (itemId: string, currentPool: "salary" | "bonus" | "stock") => React.ReactNode;
}

/** Stock / GSU pool tab body: scheduled GSU spending, refresh status strip, and multi-year vest table. */
export function PoolGsuVestingPanel({
  targetYear,
  currency,
  stockItemsFlat,
  perShareBaseTwd,
  primarySymbol,
  primaryUnitPrice,
  annualRsuMinor,
  totalStockFundedBudgetMinor,
  refreshRsuConfig,
  multiYearForecast,
  onSelectYear,
  renderPoolActionButtons,
}: PoolGsuVestingPanelProps) {
  const curUsd = refreshRsuConfig?.annualUsd ?? 0;
  const curRatios = refreshRsuConfig?.ratios ?? [38, 32, 20, 10];
  const curStartYear = refreshRsuConfig?.startYear ?? new Date().getFullYear() + 1;
  const curFirstVestMonth = refreshRsuConfig?.firstVestMonth ?? 4;
  const liveP = refreshRsuConfig?.livePriceUsd ?? primaryUnitPrice;
  const sym = refreshRsuConfig?.symbol ?? primarySymbol;
  const sharesPer = curUsd > 0 && liveP > 0 ? Math.max(1, Math.round(curUsd / liveP)) : 0;
  const firstYearFactor = refreshRsuConfig?.firstYearProrationFactor ?? 1;
  const firstYearShares = refreshRsuConfig?.firstYearShares ?? sharesPer;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div
        style={{
          padding: "10px 12px",
          borderRadius: 9,
          background: "rgba(0, 0, 0, 0.25)",
          border: "1px solid rgba(56, 189, 248, 0.24)",
          overflowX: "auto",
        }}
      >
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
          <span style={{ fontSize: 12, fontWeight: 700, color: "#bae6fd" }}>
            GSU 預定支出與預計賣股試算（不計入月薪）
          </span>
          {perShareBaseTwd > 0 && (
            <span style={{ fontSize: 11, fontFamily: "monospace", color: "var(--muted)" }}>
              參考單股現值：{primarySymbol} ≈ {fmt(BigInt(Math.round(perShareBaseTwd * 100)), currency)} / 股
            </span>
          )}
        </div>
        {stockItemsFlat.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--muted)", padding: "10px 4px" }}>
            目前尚未指定由「GSU」支付的預排項目。你可以在下方大類卡片的「預排項目付款池」點選 <strong>GSU</strong> 一鍵移入。
          </div>
        ) : (
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 11.5,
              fontFamily: "monospace",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <thead>
              <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                <th style={{ textAlign: "left", padding: "4px 6px" }}>預定支出項目</th>
                <th style={{ textAlign: "left", padding: "4px 6px" }}>所屬大類</th>
                <th style={{ textAlign: "center", padding: "4px 6px" }}>月份</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>預定金額</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>預計需賣股數</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>占當年GSU</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>變更付款池</th>
              </tr>
            </thead>
            <tbody>
              {stockItemsFlat.map((si) => {
                const sharesNeeded =
                  perShareBaseTwd > 0 ? Number(si.annualBaseMinor) / 100 / perShareBaseTwd : 0;
                const pct =
                  annualRsuMinor > 0n
                    ? (Number(si.annualBaseMinor) / Number(annualRsuMinor)) * 100
                    : 0;
                return (
                  <tr key={si.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                    <td style={{ padding: "6px", fontWeight: 700, color: "#f8fafc" }}>{si.name}</td>
                    <td style={{ padding: "6px", color: "var(--muted)" }}>{si.parentName}</td>
                    <td style={{ textAlign: "center", padding: "6px", color: "#7dd3fc" }}>
                      {si.targetMonths ? `${si.targetMonths}月` : "彈性"}
                    </td>
                    <td style={{ textAlign: "right", padding: "6px", color: "#bae6fd", fontWeight: 700 }}>
                      {fmt(si.annualBaseMinor, currency)}
                    </td>
                    <td style={{ textAlign: "right", padding: "6px", color: "#fbbf24", fontWeight: 800 }}>
                      約 {sharesNeeded.toFixed(1)} 股
                    </td>
                    <td style={{ textAlign: "right", padding: "6px", color: "#cbd5e1" }}>
                      {pct.toFixed(1)}%
                    </td>
                    <td style={{ textAlign: "right", padding: "6px" }}>
                      {renderPoolActionButtons(si.id, "stock")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div
        style={{
          padding: "9px 12px",
          borderRadius: 9,
          background: "rgba(168, 85, 247, 0.08)",
          border: "1px solid rgba(192, 132, 252, 0.28)",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          fontSize: 11.5,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", fontFamily: "monospace" }}>
          <RefreshRsuAmountInput currentUsd={curUsd} label="GSU 平均金額 (Refresh)" />
          {curUsd > 0 ? (
            <span style={{ color: "#7dd3fc" }}>
              （每年 {curFirstVestMonth} 月發放・{curRatios.join("/")}%）
              {firstYearFactor < 1
                ? ` · ${curStartYear}首筆折算 ${(firstYearFactor * 100).toFixed(1)}% (${firstYearShares}股)，${curStartYear + 1}起 ${sharesPer}股/年`
                : ` · ≈ ${sharesPer} 股/年`}
              {liveP > 0 ? ` (${sym} $${liveP.toFixed(2)})` : ""}
            </span>
          ) : (
            <span className="muted">目前為 $0（僅計算正式 GSU）</span>
          )}
        </div>
        <Link
          href="/payroll?tab=rsu"
          className="btn ghost sm"
          style={{
            padding: "3px 10px",
            fontSize: 11,
            fontWeight: 700,
            color: "#d8b4fe",
            border: "1px solid rgba(192, 132, 252, 0.35)",
            textDecoration: "none",
          }}
        >
          前往薪資管理調整 ↗
        </Link>
      </div>

      {multiYearForecast.length > 1 && (
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 9,
            background: "rgba(0, 0, 0, 0.25)",
            border: "1px solid rgba(56, 189, 248, 0.18)",
            overflowX: "auto",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: 8,
              marginBottom: 6,
            }}
          >
            <span style={{ fontSize: 11.5, fontWeight: 700, color: "#bae6fd" }}>
              GSU 多年期歸屬與賣股預估（依已建表排程 × 即時股價）
            </span>
            <span style={{ fontSize: 10.5, color: "var(--muted)" }}>點擊年份可快速切換檢視</span>
          </div>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 11.5,
              fontFamily: "monospace",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            <thead>
              <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                <th style={{ textAlign: "left", padding: "4px 6px" }}>年度</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>月薪實拿+3月獎金</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>歸屬總股數</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>GSU 預估金額</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>預計需賣股數</th>
                <th style={{ textAlign: "right", padding: "4px 6px" }}>預計保留股數</th>
              </tr>
            </thead>
            <tbody>
              {multiYearForecast.map((row) => {
                const isCur = row.year === targetYear;
                const isNextYear = row.year === new Date().getFullYear() + 1;
                const rowPerShareTwd =
                  row.rsuShares > 0 && row.annualRsuMinor > 0n
                    ? Number(row.annualRsuMinor) / 100 / row.rsuShares
                    : perShareBaseTwd;
                const rowNeedSell =
                  rowPerShareTwd > 0 && totalStockFundedBudgetMinor > 0n
                    ? Number(totalStockFundedBudgetMinor) / 100 / rowPerShareTwd
                    : 0;
                const rowKeep = Math.max(0, row.rsuShares - rowNeedSell);
                const isEnough = row.rsuShares >= rowNeedSell;
                return (
                  <tr
                    key={row.year}
                    onClick={() => onSelectYear?.(row.year)}
                    style={{
                      cursor: "pointer",
                      background: isCur ? "rgba(56, 189, 248, 0.14)" : "transparent",
                      borderBottom: "1px solid rgba(255,255,255,0.04)",
                    }}
                    title={`點擊切換對照年份至 ${row.year} 年`}
                  >
                    <td style={{ padding: "5px 6px", fontWeight: 700, color: isCur ? "#7dd3fc" : "var(--fg)", whiteSpace: "nowrap" }}>
                      {row.year} 年
                      {isNextYear && (
                        <span
                          style={{
                            marginLeft: 5,
                            fontSize: 10,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(16, 185, 129, 0.18)",
                            color: "#6ee7b7",
                          }}
                        >
                          明年預估
                        </span>
                      )}
                      {row.hasDummyGrants && (
                        <span
                          style={{
                            marginLeft: 5,
                            fontSize: 9.5,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(168, 85, 247, 0.2)",
                            color: "#d8b4fe",
                          }}
                        >
                          含模擬
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right", padding: "5px 6px", color: "#6ee7b7", fontWeight: 700 }}>
                      {fmt(row.annualCashIncomeMinor, currency)}
                    </td>
                    <td style={{ textAlign: "right", padding: "5px 6px", color: "#e2e8f0", fontWeight: 700, whiteSpace: "nowrap" }}>
                      {row.rsuShares} 股
                      {row.refreshRsuShares > 0 && (
                        <span style={{ marginLeft: 5, fontSize: 10, color: "#d8b4fe", fontWeight: 500 }}>
                          (原{row.realRsuShares}+模擬{row.refreshRsuShares})
                        </span>
                      )}
                    </td>
                    <td style={{ textAlign: "right", padding: "5px 6px", color: "#bae6fd", fontWeight: 700 }}>
                      {fmt(row.annualRsuMinor, currency)}
                    </td>
                    <td style={{ textAlign: "right", padding: "5px 6px", color: isEnough ? "#fbbf24" : "#f87171", fontWeight: 700 }}>
                      {rowNeedSell > 0 ? `約 ${rowNeedSell.toFixed(1)} 股` : "0 股"}
                    </td>
                    <td style={{ textAlign: "right", padding: "5px 6px", color: "#34d399", fontWeight: 700 }}>
                      約 {rowKeep.toFixed(1)} 股
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
