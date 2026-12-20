"use client";

import React from "react";
import Link from "next/link";
import type {
  TaiwanTaxDeductionConfig,
  TaiwanTaxResult,
  TaiwanTaxRuleSet,
} from "@acc/core/tax";
import { fmt } from "@/lib/format";
import { WaterfallHoverRow, type WaterfallDetailLine } from "./TaxHoverComponents";

export interface TaxBracketMeterInfo {
  currentIdx: number;
  prev?: { ratePercent: number } | null;
  next?: { ratePercent: number } | null;
  toDropBracket: number;
  toNextBracket: number | null;
}

export interface TaxResultDashboardProps {
  targetYear: number;
  currency: string;
  rules: TaiwanTaxRuleSet;
  liveCalc: TaiwanTaxResult;
  deductionConfig: TaiwanTaxDeductionConfig;
  bracketInfo: TaxBracketMeterInfo;
  effectiveWithheldMinor: bigint;
  installmentCount: number;
  setInstallmentCount: (cnt: number) => void;
  markDirty: () => void;
  stdMinor: bigint;
  itemMinor: bigint;
  stdBarPct: number;
  itemBarPct: number;
  totalPreExemptIncomeMinor: bigint;
  liveGrossMinor: bigint;
  effectiveGrossMinor: bigint;
  effectiveBonusMinor: bigint;
  effectiveRsuMinor: bigint;
  effectiveSpouseSalaryMinor: bigint;
  effectiveOtherMinor: bigint;
  liveTaxExemptMinor: bigint;
  bonusRatePct: number;
  rsuTotalShares: number;
  taxExemptPayrollLines: Array<{
    name: string;
    monthlyMinor: bigint;
    annualMinor: bigint;
  }>;
  effectiveDependents: number;
  effectiveElderly: number;
  effectiveMinorChildrenExemption: number;
  effectiveYoungChildren: number;
  clampedDependents: number;
  marriedFilingJointly: boolean;
  scheduledExpenseAmountById: Record<string, bigint>;
  isSaving: boolean;
  isSyncingBudget: boolean;
  saveErrorMessage?: string | null;
  isDirty: boolean;
  actionMsg: string | null;
  onSaveAndSync: () => void;
  onSaveOnly: () => void;
}

export function TaxResultDashboard({
  targetYear,
  currency,
  rules,
  liveCalc,
  deductionConfig,
  bracketInfo,
  effectiveWithheldMinor,
  installmentCount,
  setInstallmentCount,
  markDirty,
  stdMinor,
  itemMinor,
  stdBarPct,
  itemBarPct,
  totalPreExemptIncomeMinor,
  liveGrossMinor,
  effectiveGrossMinor,
  effectiveBonusMinor,
  effectiveRsuMinor,
  effectiveSpouseSalaryMinor,
  effectiveOtherMinor,
  liveTaxExemptMinor,
  bonusRatePct,
  rsuTotalShares,
  taxExemptPayrollLines,
  effectiveDependents,
  effectiveElderly,
  effectiveMinorChildrenExemption,
  effectiveYoungChildren,
  clampedDependents,
  marriedFilingJointly,
  scheduledExpenseAmountById,
  isSaving,
  isSyncingBudget,
  saveErrorMessage,
  isDirty,
  actionMsg,
  onSaveAndSync,
  onSaveOnly,
}: TaxResultDashboardProps) {
  const generalMembers = Math.max(
    0,
    effectiveDependents - effectiveElderly - effectiveMinorChildrenExemption,
  );
  const grossIncomeDetails: WaterfallDetailLine[] = [
    {
      label: "本人全年薪資毛額",
      sub: "月薪收入項目 × 12（未扣免稅前）",
      value: fmt(liveGrossMinor, currency),
    },
    ...(effectiveBonusMinor > 0n
      ? [
          {
            label: `年度獎金（${bonusRatePct}%）`,
            value: fmt(effectiveBonusMinor, currency),
          },
        ]
      : []),
    ...(effectiveRsuMinor > 0n
      ? [
          {
            label: `GSU 股票所得（${rsuTotalShares} 股）`,
            value: fmt(effectiveRsuMinor, currency),
          },
        ]
      : []),
    ...(effectiveSpouseSalaryMinor > 0n
      ? [{ label: "配偶年薪資", value: fmt(effectiveSpouseSalaryMinor, currency) }]
      : []),
    ...(effectiveOtherMinor > 0n
      ? [{ label: "其他應稅所得", value: fmt(effectiveOtherMinor, currency) }]
      : []),
  ];

  const exemptDetails: WaterfallDetailLine[] =
    taxExemptPayrollLines.length > 0
      ? taxExemptPayrollLines.map((l) => {
          const months =
            l.monthlyMinor > 0n
              ? Number((Number(l.annualMinor) / Number(l.monthlyMinor)).toFixed(2))
              : 12;
          return {
            label: l.name,
            sub: `${fmt(l.monthlyMinor, currency)}／月 × ${months} 個月`,
            value: `−${fmt(l.annualMinor, currency)}`,
            color: "#6ee7b7",
          };
        })
      : [
          {
            label: "尚無標記免稅項目",
            sub: "可至薪資管理將勞退自提等開啟免稅",
            value: fmt(0n, currency),
          },
        ];

  const exemptionDetails: WaterfallDetailLine[] = [
    ...(generalMembers > 0
      ? [
          {
            label: `一般免稅額（${generalMembers} 人）`,
            sub: `每人 $${rules.generalExemptionTwd.toLocaleString()}`,
            value: `−$${(generalMembers * rules.generalExemptionTwd).toLocaleString()}`,
            color: "#6ee7b7",
          },
        ]
      : []),
    ...(effectiveMinorChildrenExemption > 0
      ? [
          {
            label: `未滿 18 歲子女（${effectiveMinorChildrenExemption} 人）`,
            sub: `每人 $${rules.seniorExemptionTwd.toLocaleString()}（+50%，115年度起新制）`,
            value: `−$${(effectiveMinorChildrenExemption * rules.seniorExemptionTwd).toLocaleString()}`,
            color: "#6ee7b7",
          },
        ]
      : []),
    ...(effectiveElderly > 0
      ? [
          {
            label: `滿 70 歲長輩（${effectiveElderly} 人）`,
            sub: `每人 $${rules.seniorExemptionTwd.toLocaleString()}（+50%）`,
            value: `−$${(effectiveElderly * rules.seniorExemptionTwd).toLocaleString()}`,
            color: "#fcd34d",
          },
        ]
      : []),
  ];

  const ib = liveCalc.itemizedBreakdown;
  const generalDedDetails: WaterfallDetailLine[] =
    liveCalc.appliedDeductionMethod === "itemized"
      ? [
          ...(ib.mortgageInterestEffectiveMinor > 0n
            ? [
                {
                  label: "自用住宅購屋借款利息",
                  sub:
                    ib.savingsInterestDeductionMinor > 0n
                      ? `原 ${fmt(ib.mortgageInterestRawMinor, currency)} − 儲蓄利息，上限 $300,000`
                      : "上限 $300,000／戶",
                  value: `−${fmt(ib.mortgageInterestEffectiveMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.nhiMinor > 0n
            ? [
                {
                  label: "全民健保費（無上限）",
                  value: `−${fmt(ib.nhiMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.laborSocialInsUncappedMinor > 0n
            ? [
                {
                  label: "勞保／國保（2026+ 無上限）",
                  value: `−${fmt(ib.laborSocialInsUncappedMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.commercialInsuranceEffectiveMinor > 0n
            ? [
                {
                  label: `商業人身保險（${deductionConfig.insuranceMembers.length} 人）`,
                  sub: deductionConfig.insuranceMembers
                    .map((m, i) => {
                      const linkedTwd = (m.linkedBudgetIds ?? []).reduce((s, id) => {
                        const amt = scheduledExpenseAmountById[id];
                        return s + (amt ? Math.round(Number(amt) / 100) : 0);
                      }, 0);
                      const rawTwd = linkedTwd + Math.max(0, m.commercialTwd || 0);
                      const labor =
                        !ib.isSocialInsUncappedRule && i === 0
                          ? Number(ib.laborSocialInsRawMinor) / 100
                          : 0;
                      const eff = Math.min(24_000, rawTwd + labor);
                      return `${m.label} $${eff.toLocaleString()}`;
                    })
                    .join(" · "),
                  value: `−${fmt(ib.commercialInsuranceEffectiveMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.medicalMinor > 0n
            ? [
                {
                  label: "醫藥及生育費（無上限）",
                  value: `−${fmt(ib.medicalMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.donationEffectiveMinor > 0n
            ? [
                {
                  label: "公益／政府捐贈",
                  value: `−${fmt(ib.donationEffectiveMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
          ...(ib.disasterLossMinor > 0n
            ? [
                {
                  label: "災害損失",
                  value: `−${fmt(ib.disasterLossMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]
            : []),
        ]
      : [
          {
            label: marriedFilingJointly ? "夫妻合併標準扣除額" : "單身標準扣除額",
            sub: `目前列舉合計 ${fmt(ib.itemizedTotalMinor, currency)}`,
            value: `−${fmt(liveCalc.standardDeductionMinor, currency)}`,
            color: "#7dd3fc",
          },
        ];

  const totalDeductionsDetails: WaterfallDetailLine[] = [
    {
      label: `免稅額（${effectiveDependents} 人）`,
      value: `−${fmt(liveCalc.exemptionsMinor, currency)}`,
      color: "#6ee7b7",
    },
    {
      label: liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除額" : "標準扣除額",
      value: `−${fmt(liveCalc.appliedGeneralDeductionMinor, currency)}`,
      color: "#6ee7b7",
    },
    {
      label: "薪資特別扣除額",
      value: `−${fmt(liveCalc.salaryDeductionMinor, currency)}`,
      color: "#6ee7b7",
    },
    ...(liveCalc.childDeductionMinor > 0n
      ? [
          {
            label: `幼兒學前特扣（${effectiveYoungChildren} 位）`,
            value: `−${fmt(liveCalc.childDeductionMinor, currency)}`,
            color: "#6ee7b7",
          },
        ]
      : []),
    ...(liveCalc.savingsInterestDeductionMinor > 0n
      ? [
          {
            label: "儲蓄投資特扣",
            value: `−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`,
            color: "#6ee7b7",
          },
        ]
      : []),
    ...(liveCalc.otherSpecialDeductionsMinor > 0n
      ? [
          {
            label: "進階特別扣除額",
            value: `−${fmt(liveCalc.otherSpecialDeductionsMinor, currency)}`,
            color: "#6ee7b7",
          },
        ]
      : []),
    ...(liveCalc.basicLivingDiffMinor > 0n
      ? [
          {
            label: "基本生活費差額",
            value: `−${fmt(liveCalc.basicLivingDiffMinor, currency)}`,
            color: "#6ee7b7",
          },
        ]
      : []),
  ];

  const salaryDedDetails: WaterfallDetailLine[] = [
    {
      label: "本人薪資特別扣除額",
      sub: `上限 $${rules.salaryDeductionCapTwd.toLocaleString()}`,
      value: `−$${Math.min(Math.round(Number(effectiveGrossMinor + effectiveBonusMinor) / 100), rules.salaryDeductionCapTwd).toLocaleString()}`,
      color: "#6ee7b7",
    },
    ...(effectiveSpouseSalaryMinor > 0n
      ? [
          {
            label: "配偶薪資特別扣除額",
            sub: `上限 $${rules.salaryDeductionCapTwd.toLocaleString()}`,
            value: `−$${Math.min(Math.round(Number(effectiveSpouseSalaryMinor) / 100), rules.salaryDeductionCapTwd).toLocaleString()}`,
            color: "#6ee7b7",
          },
        ]
      : []),
  ];

  return (
    <aside className="tax-sticky-summary" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* Hero Tax Result Card */}
      <div
        className="ff3-card"
        style={{
          padding: "18px 20px",
          margin: 0,
          background:
            liveCalc.refundMinor > 0n
              ? "linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(15, 23, 42, 0.96) 65%)"
              : "linear-gradient(135deg, rgba(245, 158, 11, 0.15) 0%, rgba(15, 23, 42, 0.96) 65%)",
          border:
            liveCalc.refundMinor > 0n
              ? "1px solid rgba(52, 211, 153, 0.4)"
              : "1px solid rgba(245, 158, 11, 0.4)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#bae6fd" }}>
            {liveCalc.refundMinor > 0n
              ? `${rules.filingYear} 年 5 月預計退稅`
              : `${rules.filingYear} 年 5 月預計補繳`}
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.08)",
              color: "#e2e8f0",
              fontFamily: "monospace",
            }}
          >
            級距 {liveCalc.bracketRatePercent}% · 實質 {liveCalc.effectiveTaxRatePct}%
          </span>
        </div>

        <div
          style={{
            fontSize: 30,
            fontWeight: 900,
            fontFamily: "monospace",
            color: liveCalc.refundMinor > 0n ? "#34d399" : "#fbbf24",
            marginTop: 6,
            letterSpacing: "-0.5px",
          }}
        >
          {liveCalc.refundMinor > 0n
            ? `+${fmt(liveCalc.refundMinor, currency)}`
            : fmt(liveCalc.taxDueMinor, currency)}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            fontSize: 12,
            fontFamily: "monospace",
            color: "var(--muted)",
            marginTop: 8,
            paddingTop: 8,
            borderTop: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <span>全年應納：{fmt(liveCalc.calculatedTaxMinor, currency)}</span>
          <span style={{ color: "#34d399" }}>已預扣：−{fmt(effectiveWithheldMinor, currency)}</span>
        </div>

        {liveCalc.taxDueMinor > 0n && installmentCount > 1 && (
          <div style={{ fontSize: 11.5, color: "#fde68a", marginTop: 6, fontFamily: "monospace" }}>
            分 {installmentCount} 期（{rules.filingYear} 年 {liveCalc.installmentMonths.join("/")} 月）每期{" "}
            {fmt(liveCalc.installmentAmountMinor, currency)}
          </div>
        )}
      </div>

      {/* Standard vs Itemized Visual Comparison */}
      <div className="ff3-card" style={{ padding: "14px 16px", margin: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
            標準 vs 列舉扣除額比較
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: liveCalc.appliedDeductionMethod === "itemized" ? "#6ee7b7" : "#7dd3fc",
            }}
          >
            目前採用：{liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除" : "標準扣除"}
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: "monospace", fontSize: 11.5 }}>
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
              <span style={{ color: "var(--muted)" }}>標準扣除額</span>
              <span>{fmt(stdMinor, currency)}</span>
            </div>
            <div style={{ height: 7, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
              <div
                style={{
                  height: "100%",
                  width: `${stdBarPct}%`,
                  background:
                    liveCalc.appliedDeductionMethod === "standard" ? "#38bdf8" : "rgba(148,163,184,0.45)",
                  borderRadius: 999,
                  transition: "width 0.25s ease",
                }}
              />
            </div>
          </div>

          <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
              <span style={{ color: "var(--muted)" }}>列舉扣除額合計</span>
              <span style={{ color: "#6ee7b7", fontWeight: 700 }}>{fmt(itemMinor, currency)}</span>
            </div>
            <div style={{ height: 7, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
              <div
                style={{
                  height: "100%",
                  width: `${itemBarPct}%`,
                  background:
                    liveCalc.appliedDeductionMethod === "itemized" ? "#10b981" : "rgba(52,211,153,0.45)",
                  borderRadius: 999,
                  transition: "width 0.25s ease",
                }}
              />
            </div>
          </div>
        </div>

        <div
          style={{
            marginTop: 10,
            padding: "8px 10px",
            borderRadius: 7,
            fontSize: 11.5,
            background:
              liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n
                ? "rgba(16, 185, 129, 0.14)"
                : "rgba(255, 255, 255, 0.04)",
            color:
              liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n ? "#6ee7b7" : "var(--muted)",
          }}
        >
          {liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n ? (
            <>
              走列舉比標準多扣 <strong>{fmt(liveCalc.itemizedBreakdown.itemizedAdvantageMinor, currency)}</strong>
              ，預估直接省稅{" "}
              <strong>{fmt(liveCalc.itemizedBreakdown.taxSavedByItemizedMinor, currency)}</strong>
            </>
          ) : itemMinor < stdMinor ? (
            <>
              列舉尚差 <strong>{fmt(stdMinor - itemMinor, currency)}</strong> 才會超過標準扣除額
            </>
          ) : (
            "列舉與標準扣除額相同"
          )}
        </div>
      </div>

      {/* Progressive Tax Bracket Meter */}
      <div className="ff3-card" style={{ padding: "14px 16px", margin: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0", marginBottom: 8 }}>
          累進稅率級距位置
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
          {liveCalc.ruleSet.brackets.map((b, idx) => {
            const active = idx === bracketInfo.currentIdx;
            const passed = idx < bracketInfo.currentIdx;
            return (
              <div
                key={b.ratePercent}
                style={{
                  padding: "6px 4px",
                  borderRadius: 6,
                  textAlign: "center",
                  fontFamily: "monospace",
                  fontSize: 11.5,
                  fontWeight: active ? 800 : 600,
                  border: active
                    ? "1px solid #f59e0b"
                    : "1px solid rgba(255, 255, 255, 0.07)",
                  background: active
                    ? "rgba(245, 158, 11, 0.22)"
                    : passed
                      ? "rgba(56, 189, 248, 0.14)"
                      : "rgba(0, 0, 0, 0.25)",
                  color: active ? "#fde68a" : passed ? "#7dd3fc" : "var(--muted)",
                }}
              >
                {b.ratePercent}%
              </div>
            );
          })}
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, lineHeight: 1.5 }}>
          {bracketInfo.prev && (
            <div>
              • 再多{" "}
              <strong style={{ color: "#6ee7b7", fontFamily: "monospace" }}>
                ${bracketInfo.toDropBracket.toLocaleString()}
              </strong>{" "}
              免稅／扣除額即可降回 {bracketInfo.prev.ratePercent}% 級距
            </div>
          )}
          {bracketInfo.next && bracketInfo.toNextBracket !== null && (
            <div>
              • 距離跨入 {bracketInfo.next.ratePercent}% 級距還有{" "}
              <strong style={{ color: "#fcd34d", fontFamily: "monospace" }}>
                ${bracketInfo.toNextBracket.toLocaleString()}
              </strong>{" "}
              空間
            </div>
          )}
        </div>
      </div>

      {/* Waterfall Breakdown */}
      <div className="ff3-card" style={{ padding: "14px 16px", margin: 0, overflow: "visible" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
            完整計稅瀑布明細
          </span>
          <span style={{ fontSize: 10.5, color: "var(--muted)" }}>滑鼠移上各列看細項</span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontFamily: "monospace" }}>
          {/* 1. Pre-Exempt Gross Total */}
          <WaterfallHoverRow
            label="所得總額（未扣免稅前）"
            value={fmt(totalPreExemptIncomeMinor, currency)}
            labelColor="#f8fafc"
            valueColor="#f8fafc"
            bold
            detailsTitle="全年所得毛額組成"
            details={grossIncomeDetails}
          />

          {/* 2. Tax-Exempt Payroll Deductions (e.g. 勞退自提) */}
          <WaterfallHoverRow
            label="− 免計入應稅薪資（勞退自提等）"
            value={`−${fmt(liveTaxExemptMinor, currency)}`}
            labelColor="#6ee7b7"
            valueColor="#6ee7b7"
            detailsTitle="免稅薪資／勞退自提明細"
            details={exemptDetails}
            footerNote="發薪即免計入扣繳憑單，無論標扣或列舉皆可減稅"
          />

          {/* 3. Reported Gross Taxable Income */}
          <WaterfallHoverRow
            label="＝ 申報綜合所得總額"
            value={fmt(liveCalc.totalIncomeMinor, currency)}
            labelColor="#e2e8f0"
            valueColor="#e2e8f0"
            bold
            topBorder
            detailsTitle="報稅申報所得總額"
            details={[
              { label: "所得毛額", value: fmt(totalPreExemptIncomeMinor, currency) },
              {
                label: "減：免計入應稅薪資",
                value: `−${fmt(liveTaxExemptMinor, currency)}`,
                color: "#6ee7b7",
              },
            ]}
          />

          {/* 4. Total Exemptions & Deductions Summary + Sub-rows */}
          <WaterfallHoverRow
            label="− 免稅與各項扣除總額"
            value={`−${fmt(liveCalc.totalDeductionsMinor, currency)}`}
            labelColor="#34d399"
            valueColor="#34d399"
            bold
            topBorder
            detailsTitle="免稅額與各項扣除加總"
            details={totalDeductionsDetails}
          />

          <WaterfallHoverRow
            label={`· 免稅額（${effectiveDependents} 人）`}
            value={`−${fmt(liveCalc.exemptionsMinor, currency)}`}
            labelColor="var(--muted)"
            valueColor="#34d399"
            indent
            detailsTitle="申報戶免稅額明細"
            details={exemptionDetails}
          />

          <WaterfallHoverRow
            label={`· ${liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除額" : "標準扣除額"}`}
            value={`−${fmt(liveCalc.appliedGeneralDeductionMinor, currency)}`}
            labelColor="var(--muted)"
            valueColor="#34d399"
            indent
            detailsTitle={
              liveCalc.appliedDeductionMethod === "itemized"
                ? "列舉扣除額細項"
                : "標準扣除額"
            }
            details={generalDedDetails}
            footerNote={
              liveCalc.appliedDeductionMethod === "itemized" && ib.taxSavedByItemizedMinor > 0n
                ? `較標準扣除多扣 ${fmt(ib.itemizedAdvantageMinor, currency)}，省稅 ${fmt(ib.taxSavedByItemizedMinor, currency)}`
                : undefined
            }
          />

          <WaterfallHoverRow
            label="· 薪資特別扣除額"
            value={`−${fmt(liveCalc.salaryDeductionMinor, currency)}`}
            labelColor="var(--muted)"
            valueColor="#34d399"
            indent
            detailsTitle="薪資所得特別扣除額"
            details={salaryDedDetails}
          />

          {liveCalc.childDeductionMinor > 0n && (
            <WaterfallHoverRow
              label={`· 幼兒學前特扣（${effectiveYoungChildren} 位）`}
              value={`−${fmt(liveCalc.childDeductionMinor, currency)}`}
              labelColor="var(--muted)"
              valueColor="#34d399"
              indent
              detailsTitle="幼兒學前特別扣除額（不排富）"
              details={[
                {
                  label: "第 1 名 6 歲以下子女",
                  value: `−$${rules.childDeductionFirstTwd.toLocaleString()}`,
                  color: "#6ee7b7",
                },
                ...(effectiveYoungChildren > 1
                  ? [
                      {
                        label: `第 2 名起（${effectiveYoungChildren - 1} 位）`,
                        sub: `每位 $${rules.childDeductionAdditionalTwd.toLocaleString()}`,
                        value: `−$${((effectiveYoungChildren - 1) * rules.childDeductionAdditionalTwd).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
              ]}
            />
          )}

          {liveCalc.savingsInterestDeductionMinor > 0n && (
            <WaterfallHoverRow
              label="· 儲蓄投資特扣"
              value={`−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`}
              labelColor="var(--muted)"
              valueColor="#34d399"
              indent
              detailsTitle="儲蓄投資特別扣除額"
              details={[
                {
                  label: "銀行定存／活存利息（上限 $270,000）",
                  value: `−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]}
            />
          )}

          {liveCalc.otherSpecialDeductionsMinor > 0n && (
            <WaterfallHoverRow
              label="· 進階特別扣除額"
              value={`−${fmt(liveCalc.otherSpecialDeductionsMinor, currency)}`}
              labelColor="var(--muted)"
              valueColor="#34d399"
              indent
              detailsTitle="進階特別扣除額明細"
              details={[
                ...(deductionConfig.disabilityCount > 0
                  ? [
                      {
                        label: `身心障礙（${deductionConfig.disabilityCount} 人）`,
                        value: `−$${(deductionConfig.disabilityCount * rules.salaryDeductionCapTwd).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(deductionConfig.educationTuitionCount > 0
                  ? [
                      {
                        label: `大專教育學費（${deductionConfig.educationTuitionCount} 人）`,
                        value: `−$${(deductionConfig.educationTuitionCount * 25_000).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(deductionConfig.longTermCareCount > 0
                  ? [
                      {
                        label: `長期照顧（${deductionConfig.longTermCareCount} 人）`,
                        value: `−$${(deductionConfig.longTermCareCount * (targetYear >= 2025 ? 180_000 : 120_000)).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
              ]}
            />
          )}

          {liveCalc.basicLivingDiffMinor > 0n && (
            <WaterfallHoverRow
              label="· 基本生活費差額"
              value={`−${fmt(liveCalc.basicLivingDiffMinor, currency)}`}
              labelColor="var(--muted)"
              valueColor="#34d399"
              indent
              detailsTitle="基本生活費差額（納稅者權利保護法）"
              details={[
                {
                  label: `基本生活費總額（${clampedDependents} 人 × $${rules.basicLivingExpensePerPersonTwd.toLocaleString()}）`,
                  value: fmt(liveCalc.basicLivingTotalMinor, currency),
                },
                {
                  label: "差額加計扣除",
                  value: `−${fmt(liveCalc.basicLivingDiffMinor, currency)}`,
                  color: "#6ee7b7",
                },
              ]}
            />
          )}

          {/* 5. Net Taxable Income & Tax */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontWeight: 700,
              color: "#93c5fd",
              paddingTop: 6,
              borderTop: "1px dashed rgba(255,255,255,0.1)",
            }}
          >
            <span>＝ 綜合所得淨額</span>
            <span>{fmt(liveCalc.netTaxableIncomeMinor, currency)}</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 11 }}>
            <span>× {liveCalc.bracketRatePercent}% − 累進差額 {fmt(liveCalc.bracketProgressiveDifferenceMinor, currency)}</span>
            <span style={{ color: "#f8fafc", fontWeight: 700 }}>
              {fmt(liveCalc.calculatedTaxMinor, currency)}
            </span>
          </div>
        </div>

        {/* Filing Payment Schedule Selector + Save & Sync Buttons */}
        <div
          style={{
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
            隔年（{rules.filingYear} 年）預算排程繳納方式：
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
            {(
              [
                { cnt: 1, label: "5月一次繳清" },
                { cnt: 3, label: "6月起分3期" },
                { cnt: 6, label: "6月起分6期" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.cnt}
                type="button"
                onClick={() => {
                  setInstallmentCount(opt.cnt);
                  markDirty();
                }}
                style={{
                  padding: "5px 6px",
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: installmentCount === opt.cnt ? "1px solid #f59e0b" : "1px solid rgba(255,255,255,0.1)",
                  background: installmentCount === opt.cnt ? "rgba(245,158,11,0.2)" : "rgba(255,255,255,0.02)",
                  color: installmentCount === opt.cnt ? "#fcd34d" : "var(--muted)",
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Save & Sync Buttons */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
          <button
            type="button"
            className="btn"
            disabled={isSaving || isSyncingBudget}
            onClick={onSaveAndSync}
            style={{
              width: "100%",
              padding: "9px 14px",
              fontSize: 13,
              fontWeight: 800,
              background: "rgba(245, 158, 11, 0.22)",
              border: "1px solid rgba(245, 158, 11, 0.55)",
              color: "#fde68a",
            }}
          >
            {isSaving || isSyncingBudget
              ? "儲存與同步中…"
              : installmentCount <= 1
                ? `儲存並同步至 ${rules.filingYear} 年 5 月預算`
                : `儲存並同步至 ${rules.filingYear} 年 6 月起分 ${installmentCount} 期`}
          </button>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn ghost"
              disabled={isSaving}
              onClick={onSaveOnly}
              style={{ flex: 1, fontSize: 12, padding: "6px 10px" }}
            >
              僅儲存試算設定
            </button>
            <Link
              href="/budgets"
              className="btn ghost"
              style={{ flex: 1, fontSize: 12, padding: "6px 10px", textAlign: "center" }}
            >
              前往預算管理 ↗
            </Link>
          </div>

          {saveErrorMessage && (
            <div style={{ fontSize: 11.5, color: "#f87171", textAlign: "center" }}>
              ⚠ 儲存失敗：{saveErrorMessage}
            </div>
          )}
          {isDirty && !actionMsg && (
            <div style={{ fontSize: 11, color: "#fcd34d", textAlign: "center" }}>
              ● 有未儲存的變更（右側金額已即時試算）
            </div>
          )}
          {actionMsg && (
            <div style={{ fontSize: 11.5, color: "#34d399", textAlign: "center" }}>
              ✓ {actionMsg}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
