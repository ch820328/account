"use client";

import React, { useMemo, useState } from "react";
import {
  computeOptimalTaiwanDividendTax,
  computeSecondGenNhiPremium,
  computeTaiwanAmtTax,
  type TaiwanTaxBracket,
} from "@acc/core/tax";
import { fmt } from "@/lib/format";

export interface TaiwanAdvancedTaxPanelProps {
  currency: string;
  regularNetTaxableMinor: bigint;
  regularTaxMinor: bigint;
  annualBonusMinor: bigint;
  brackets: readonly TaiwanTaxBracket[];
  currentNhiExtraTwd: number;
  onApplyNhiExtraTwd: (twd: number) => void;
}

/**
 * Interactive calculator panel for Taiwan high-earner tax rules (T4-4):
 * 1. Taiwan Dividend Tax Optimization (8.5% consolidated credit up to NT$80k vs 28% separate flat rate)
 * 2. Overseas Income Alternative Minimum Tax (AMT NT$1M inclusion / NT$7.5M exemption / 20%)
 * 3. 2nd-Generation NHI 2.11% Supplementary Premium (bonus > 4x insured salary & single dividend/interest >= NT$20k)
 */
export function TaiwanAdvancedTaxPanel({
  currency,
  regularNetTaxableMinor,
  regularTaxMinor,
  annualBonusMinor,
  brackets,
  currentNhiExtraTwd,
  onApplyNhiExtraTwd,
}: TaiwanAdvancedTaxPanelProps) {
  const [twDividendStr, setTwDividendStr] = useState("0");
  const [overseasEtfStr, setOverseasEtfStr] = useState("0");
  const [overseasGsuStr, setOverseasGsuStr] = useState("0");
  const [insuredSalaryStr, setInsuredSalaryStr] = useState("150000");
  const [singleDividendsStr, setSingleDividendsStr] = useState("");

  const regularNetTwd = Math.max(0, Math.round(Number(regularNetTaxableMinor) / 100));
  const regularTaxTwd = Math.max(0, Math.round(Number(regularTaxMinor) / 100));
  const annualBonusTwd = Math.max(0, Math.round(Number(annualBonusMinor) / 100));

  const twDividendTwd = Math.max(0, Math.round(Number(twDividendStr) || 0));
  const overseasEtfTwd = Math.max(0, Math.round(Number(overseasEtfStr) || 0));
  const overseasGsuTwd = Math.max(0, Math.round(Number(overseasGsuStr) || 0));
  const totalOverseasTwd = overseasEtfTwd + overseasGsuTwd;
  const insuredSalaryTwd = Math.max(0, Math.round(Number(insuredSalaryStr) || 0));

  const singleDividendItems = useMemo(() => {
    return singleDividendsStr
      .split(/[,，\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
  }, [singleDividendsStr]);

  const dividendResult = useMemo(
    () =>
      computeOptimalTaiwanDividendTax({
        regularNetTaxableTwd: regularNetTwd,
        dividendTwd: twDividendTwd,
        brackets,
      }),
    [regularNetTwd, twDividendTwd, brackets],
  );

  const amtResult = useMemo(
    () =>
      computeTaiwanAmtTax({
        regularTaxTwd,
        netTaxableIncomeTwd: regularNetTwd,
        overseasIncomeTwd: totalOverseasTwd,
      }),
    [regularTaxTwd, regularNetTwd, totalOverseasTwd],
  );

  const nhiResult = useMemo(
    () =>
      computeSecondGenNhiPremium({
        annualBonusTwd,
        insuredSalaryTwd,
        singleDividendOrInterestItemsTwd: singleDividendItems,
      }),
    [annualBonusTwd, insuredSalaryTwd, singleDividendItems],
  );

  const fmtTwd = (twd: number) => fmt(BigInt(Math.round(twd) * 100), currency);

  return (
    <section
      className="ff3-card"
      style={{
        padding: "16px 18px",
        border: "1px solid rgba(99, 102, 241, 0.25)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "var(--fg)" }}>
            高薪與投資進階稅務試算（台股股利擇優 · 海外 AMT 750 萬 · 二代健保 2.11%）
          </h3>
          <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>
            依目前綜合所得淨額 {fmtTwd(regularNetTwd)} 與一般綜所稅 {fmtTwd(regularTaxTwd)} 即時聯動試算。
          </p>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
        {/* 1. Taiwan Dividend Tax Optimization */}
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(16, 185, 129, 0.06)",
            border: "1px solid rgba(16, 185, 129, 0.24)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: "#6ee7b7" }}>1. 台股股利擇優試算</div>
          <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
            年度台灣股利總額 (TWD)
            <input
              type="number"
              min="0"
              value={twDividendStr}
              onChange={(e) => setTwDividendStr(e.target.value)}
              aria-label="年度台灣股利總額"
            />
          </label>
          <div style={{ fontSize: 11.5, fontFamily: "monospace", display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">合併計稅 (8.5% 抵減 {fmtTwd(dividendResult.consolidatedCreditTwd)})</span>
              <span>{fmtTwd(dividendResult.consolidatedTaxTwd)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">28% 分開計稅</span>
              <span>{fmtTwd(dividendResult.separate28TaxTwd)}</span>
            </div>
            <div
              style={{
                marginTop: 4,
                padding: "6px 8px",
                borderRadius: 6,
                background: "rgba(16, 185, 129, 0.14)",
                color: "#6ee7b7",
                fontWeight: 700,
              }}
            >
              建議：{dividendResult.optimalMethod === "separate_28pct" ? "28% 分開計稅" : "合併計稅（8.5% 抵減）"}
              {dividendResult.savingsTwd > 0 && ` · 省稅 ${fmtTwd(dividendResult.savingsTwd)}`}
            </div>
          </div>
        </div>

        {/* 2. Overseas Income AMT (NT$7.5M threshold) */}
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(56, 189, 248, 0.06)",
            border: "1px solid rgba(56, 189, 248, 0.24)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: "#7dd3fc" }}>2. 海外所得最低稅負制 (AMT)</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
              美股 ETF 股利/價差
              <input
                type="number"
                min="0"
                value={overseasEtfStr}
                onChange={(e) => setOverseasEtfStr(e.target.value)}
                aria-label="美股 ETF 股利與已實現價差"
              />
            </label>
            <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
              海外跨國 GSU 所得
              <input
                type="number"
                min="0"
                value={overseasGsuStr}
                onChange={(e) => setOverseasGsuStr(e.target.value)}
                aria-label="海外跨國 GSU 所得"
              />
            </label>
          </div>
          <div style={{ fontSize: 11.5, fontFamily: "monospace", display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">計入基本所得額（滿 100 萬計入）</span>
              <span>{fmtTwd(amtResult.amtBasicIncomeTwd)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">基本稅額（超 750 萬 × 20%）</span>
              <span>{fmtTwd(amtResult.amtTaxTwd)}</span>
            </div>
            <div
              style={{
                marginTop: 4,
                padding: "6px 8px",
                borderRadius: 6,
                background:
                  amtResult.amtAdditionalTaxTwd > 0
                    ? "rgba(245, 158, 11, 0.16)"
                    : "rgba(56, 189, 248, 0.14)",
                color: amtResult.amtAdditionalTaxTwd > 0 ? "#fde68a" : "#7dd3fc",
                fontWeight: 700,
              }}
            >
              {amtResult.amtAdditionalTaxTwd > 0
                ? `觸發 AMT 補繳：+${fmtTwd(amtResult.amtAdditionalTaxTwd)}（總稅 ${fmtTwd(amtResult.finalTaxTwd)}）`
                : `未觸發 AMT 補繳（距 750 萬尚餘 ${fmtTwd(Math.max(0, amtResult.amtExemptionTwd - amtResult.amtBasicIncomeTwd))}）`}
            </div>
          </div>
        </div>

        {/* 3. 2nd-Gen NHI Supplementary Premium (2.11%) */}
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(245, 158, 11, 0.06)",
            border: "1px solid rgba(245, 158, 11, 0.24)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 700, color: "#fde68a" }}>3. 二代健保補充保費 (2.11%)</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
              月健保投保薪資
              <input
                type="number"
                min="0"
                value={insuredSalaryStr}
                onChange={(e) => setInsuredSalaryStr(e.target.value)}
                aria-label="月健保投保薪資"
              />
            </label>
            <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
              單筆股利/利息 (逗號分隔)
              <input
                type="text"
                placeholder="例: 35000, 25000"
                value={singleDividendsStr}
                onChange={(e) => setSingleDividendsStr(e.target.value)}
                aria-label="單筆股利或利息清單"
              />
            </label>
          </div>
          <div style={{ fontSize: 11.5, fontFamily: "monospace", display: "flex", flexDirection: "column", gap: 3 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">獎金超 4 個月 ({fmtTwd(annualBonusTwd)})</span>
              <span>{fmtTwd(nhiResult.bonusPremiumTwd)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="muted">單筆股利/利息 ≥ 2 萬</span>
              <span>{fmtTwd(nhiResult.dividendInterestPremiumTwd)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 4, gap: 8 }}>
              <span style={{ color: "#fde68a", fontWeight: 700 }}>
                合計補充保費：{fmtTwd(nhiResult.totalSupplementaryNhiTwd)}
              </span>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 11, padding: "4px 8px", minHeight: 32 }}
                disabled={nhiResult.totalSupplementaryNhiTwd === currentNhiExtraTwd}
                onClick={() => onApplyNhiExtraTwd(nhiResult.totalSupplementaryNhiTwd)}
              >
                {nhiResult.totalSupplementaryNhiTwd === currentNhiExtraTwd ? "已同步健保列舉" : "帶入健保列舉"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
