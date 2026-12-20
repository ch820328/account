"use client";

import React, { useState } from "react";
import {
  inferMemberRelation,
  TAX_MEMBER_RELATION_LABELS,
  type TaiwanTaxDeductionConfig,
  type TaiwanTaxResult,
  type TaiwanTaxRuleSet,
  type TaxDeductionMode,
  type TaxMemberRelation,
} from "@acc/core/tax";
import { fmt } from "@/lib/format";

export interface ScheduledExpenseOptionLite {
  id: string;
  name: string;
  currency: string;
  nativeAnnualMinor: bigint;
  twdAnnualMinor: bigint;
}

export interface TaxInsuranceMemberPatch {
  label: string;
  relation: TaxMemberRelation;
  birthDate: string | null;
  birthYear: number | null;
  commercialTwd: number;
  linkedBudgetIds: string[];
}

export interface TaxDeductionsSectionProps {
  targetYear: number;
  currency: string;
  rules: TaiwanTaxRuleSet;
  liveCalc: TaiwanTaxResult;
  deductionConfig: TaiwanTaxDeductionConfig;
  liveMortgageInterestMinor: bigint;
  liveHealthInsMinor: bigint;
  liveLaborInsMinor: bigint;
  mortgageBreakdown?: {
    totalMinor: bigint;
    loans: Array<{
      scheduleId: string | null;
      name: string;
      actualMonths: number;
      projectedMonths: number;
      totalMinor: bigint;
    }>;
  } | null;
  scheduledExpensesCount: number;
  insuranceScheduleOpts: ScheduledExpenseOptionLite[];
  otherScheduleOpts: ScheduledExpenseOptionLite[];
  scheduledExpenseById: Map<string, ScheduledExpenseOptionLite>;
  scheduledExpenseAmountById: Record<string, bigint>;
  updateDeduction: (patch: Partial<TaiwanTaxDeductionConfig>) => void;
  updateInsMember: (idx: number, patch: Partial<TaxInsuranceMemberPatch>) => void;
  linkScheduleToMember: (idx: number, budgetId: string) => void;
  unlinkScheduleFromMember: (idx: number, budgetId: string) => void;
  fillAllInsuranceMax: () => void;
  showAdvancedSpecial: boolean;
  onToggleAdvancedSpecial: () => void;
}

export function TaxDeductionsSection({
  targetYear,
  currency,
  rules,
  liveCalc,
  deductionConfig,
  liveMortgageInterestMinor,
  liveHealthInsMinor,
  liveLaborInsMinor,
  mortgageBreakdown,
  scheduledExpensesCount,
  insuranceScheduleOpts,
  otherScheduleOpts,
  scheduledExpenseById,
  scheduledExpenseAmountById,
  updateDeduction,
  updateInsMember,
  linkScheduleToMember,
  unlinkScheduleFromMember,
  fillAllInsuranceMax,
  showAdvancedSpecial,
  onToggleAdvancedSpecial,
}: TaxDeductionsSectionProps) {
  const [showLoanBreakdown, setShowLoanBreakdown] = useState(true);
  const [openSchedulePickerIdx, setOpenSchedulePickerIdx] = useState<number | null>(null);

  return (
    <section
      className="ff3-card"
      style={{
        padding: "16px 18px",
        margin: 0,
        border:
          liveCalc.appliedDeductionMethod === "itemized"
            ? "1px solid rgba(52, 211, 153, 0.35)"
            : undefined,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
            ③ 列舉扣除額與每人保險費設定
          </h2>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
            系統會即時與標準扣除額比較，自動選取對您最省稅的申報方式
          </div>
        </div>

        <div style={{ display: "inline-flex", gap: 4 }}>
          {(
            [
              { id: "auto", label: "自動擇優（推薦）" },
              { id: "itemized", label: "強制列舉" },
              { id: "standard", label: "強制標準" },
            ] as { id: TaxDeductionMode; label: string }[]
          ).map((opt) => {
            const active = deductionConfig.mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateDeduction({ mode: opt.id })}
                style={{
                  padding: "4px 10px",
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: active
                    ? "1px solid rgba(52, 211, 153, 0.6)"
                    : "1px solid rgba(255, 255, 255, 0.1)",
                  background: active ? "rgba(16, 185, 129, 0.2)" : "rgba(0, 0, 0, 0.25)",
                  color: active ? "#6ee7b7" : "var(--muted)",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {deductionConfig.mode === "standard" ? (
        <div
          style={{
            padding: "12px 14px",
            borderRadius: 8,
            background: "rgba(56, 189, 248, 0.08)",
            border: "1px solid rgba(56, 189, 248, 0.25)",
            fontSize: 12.5,
            color: "#bae6fd",
          }}
        >
          目前強制採用標準扣除額 <strong>{fmt(liveCalc.standardDeductionMinor, currency)}</strong>。切換回「自動擇優」或「強制列舉」即可編輯房貸利息、健勞保與商業保險費。
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 3A: Self-Use Mortgage Interest + Savings Offset */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 9,
              background: "rgba(0, 0, 0, 0.26)",
              border: "1px solid rgba(255, 255, 255, 0.07)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                  自用住宅購屋借款利息
                </span>
                <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace" }}>
                  上限 $300,000／戶
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  onClick={() =>
                    updateDeduction({
                      autoSyncMortgageInterest: !deductionConfig.autoSyncMortgageInterest,
                    })
                  }
                  style={{
                    padding: "3px 9px",
                    borderRadius: 6,
                    fontSize: 11,
                    fontWeight: 700,
                    cursor: "pointer",
                    border: deductionConfig.autoSyncMortgageInterest
                      ? "1px solid rgba(56, 189, 248, 0.5)"
                      : "1px solid rgba(255, 255, 255, 0.14)",
                    background: deductionConfig.autoSyncMortgageInterest
                      ? "rgba(56, 189, 248, 0.16)"
                      : "rgba(0, 0, 0, 0.25)",
                    color: deductionConfig.autoSyncMortgageInterest ? "#7dd3fc" : "var(--muted)",
                  }}
                >
                  {deductionConfig.autoSyncMortgageInterest ? "● 自動同步系統房貸" : "○ 手動輸入金額"}
                </button>
                <span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 800, color: "#34d399" }}>
                  實扣 {fmt(liveCalc.itemizedBreakdown.mortgageInterestEffectiveMinor, currency)}
                </span>
              </div>
            </div>

            {deductionConfig.autoSyncMortgageInterest ? (
              mortgageBreakdown && mortgageBreakdown.loans.length > 0 ? (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 6,
                    background: "rgba(15, 23, 42, 0.55)",
                    border: "1px solid rgba(255, 255, 255, 0.05)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <button
                      type="button"
                      onClick={() => setShowLoanBreakdown((v) => !v)}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        fontSize: 11,
                        color: "#7dd3fc",
                        cursor: "pointer",
                      }}
                    >
                      {showLoanBreakdown ? "▾" : "▸"} 各筆房貸利息明細（共 {mortgageBreakdown.loans.length} 筆）
                    </button>
                    <span style={{ fontFamily: "monospace", color: "#7dd3fc", fontWeight: 700 }}>
                      年利息合計 {fmt(liveMortgageInterestMinor, currency)}
                    </span>
                  </div>
                  {showLoanBreakdown &&
                    mortgageBreakdown.loans.map((loan, i) => (
                      <div
                        key={`${loan.scheduleId ?? "manual"}-${i}`}
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontFamily: "monospace",
                          color: "#cbd5e1",
                        }}
                      >
                        <span>
                          {loan.name}{" "}
                          <span style={{ color: "var(--muted)", fontSize: 10.5 }}>
                            （實支 {loan.actualMonths} 月 ＋ 排程推估 {loan.projectedMonths} 月）
                          </span>
                        </span>
                        <span>{fmt(loan.totalMinor, currency)}</span>
                      </div>
                    ))}
                </div>
              ) : (
                <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                  系統尚未偵測到 {targetYear} 年房貸排程，可點上方「改為手動輸入」自行填入預估年利息。
                </div>
              )
            ) : (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span style={{ fontSize: 12, color: "var(--muted)" }}>手動輸入全年自用住宅房貸利息</span>
                <div style={{ position: "relative", width: 150 }}>
                  <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                  <input
                    type="number"
                    min={0}
                    value={deductionConfig.mortgageInterestTwd || ""}
                    placeholder="0"
                    onChange={(e) =>
                      updateDeduction({
                        mortgageInterestTwd: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "5px 10px 5px 22px",
                      fontFamily: "monospace",
                      fontWeight: 700,
                      textAlign: "right",
                    }}
                  />
                </div>
              </div>
            )}

            {/* Savings Interest Special Deduction */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                paddingTop: 6,
                borderTop: "1px dashed rgba(255, 255, 255, 0.08)",
              }}
            >
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                儲蓄投資特別扣除額（銀行利息，上限 27 萬 · 依法須先從房貸利息中減除）
              </span>
              <div style={{ position: "relative", width: 140 }}>
                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                <input
                  type="number"
                  min={0}
                  value={deductionConfig.savingsInterestTwd || ""}
                  placeholder="0"
                  onChange={(e) =>
                    updateDeduction({
                      savingsInterestTwd: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "4px 10px 4px 22px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                />
              </div>
            </div>
          </div>

          {/* 3B: Social Mandatory Insurance (NHI + Labor/National Pension) */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 9,
              background: "rgba(0, 0, 0, 0.26)",
              border: "1px solid rgba(255, 255, 255, 0.07)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                  社會強制保險（全民健保・勞保／國保）
                </span>
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 700,
                    padding: "2px 8px",
                    borderRadius: 999,
                    background: liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                      ? "rgba(16, 185, 129, 0.16)"
                      : "rgba(245, 158, 11, 0.16)",
                    color: liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                      ? "#6ee7b7"
                      : "#fcd34d",
                  }}
                >
                  {liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                    ? "2026+ 新制：健保與勞保皆全額無上限"
                    : "≤2025 舊制：健保無上限；勞保併入本人 2.4 萬額度"}
                </span>
              </div>

              <button
                type="button"
                onClick={() =>
                  updateDeduction({
                    autoSyncPayrollSocialInsurance:
                      !deductionConfig.autoSyncPayrollSocialInsurance,
                  })
                }
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: deductionConfig.autoSyncPayrollSocialInsurance
                    ? "1px solid rgba(56, 189, 248, 0.5)"
                    : "1px solid rgba(255, 255, 255, 0.14)",
                  background: deductionConfig.autoSyncPayrollSocialInsurance
                    ? "rgba(56, 189, 248, 0.16)"
                    : "rgba(0, 0, 0, 0.25)",
                  color: deductionConfig.autoSyncPayrollSocialInsurance
                    ? "#7dd3fc"
                    : "var(--muted)",
                }}
              >
                {deductionConfig.autoSyncPayrollSocialInsurance
                  ? "● 自動同步薪資單 × 12"
                  : "○ 手動填寫"}
              </button>
            </div>

            {deductionConfig.autoSyncPayrollSocialInsurance && (
              <div
                style={{
                  display: "flex",
                  gap: 16,
                  flexWrap: "wrap",
                  fontSize: 12,
                  fontFamily: "monospace",
                  color: "#7dd3fc",
                  padding: "6px 10px",
                  borderRadius: 6,
                  background: "rgba(56, 189, 248, 0.08)",
                }}
              >
                <span>薪資單健保年計：{fmt(liveHealthInsMinor, currency)}</span>
                <span>薪資單勞保年計：{fmt(liveLaborInsMinor, currency)}</span>
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                {deductionConfig.autoSyncPayrollSocialInsurance
                  ? "額外／眷屬・媽媽・二代健保（年）"
                  : "全年全家健保費（無上限）"}
                <div style={{ position: "relative" }}>
                  <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                  <input
                    type="number"
                    min={0}
                    value={deductionConfig.nhiExtraTwd || ""}
                    placeholder="0"
                    onChange={(e) =>
                      updateDeduction({
                        nhiExtraTwd: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "5px 10px 5px 22px",
                      fontSize: 12,
                      fontFamily: "monospace",
                      textAlign: "right",
                    }}
                  />
                </div>
              </label>

              <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                {deductionConfig.autoSyncPayrollSocialInsurance
                  ? "額外／配偶・媽媽國民年金或勞保（年）"
                  : "全年勞保・國民年金（年）"}
                <div style={{ position: "relative" }}>
                  <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                  <input
                    type="number"
                    min={0}
                    value={deductionConfig.laborInsExtraTwd || ""}
                    placeholder="0"
                    onChange={(e) =>
                      updateDeduction({
                        laborInsExtraTwd: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "5px 10px 5px 22px",
                      fontSize: 12,
                      fontFamily: "monospace",
                      textAlign: "right",
                    }}
                  />
                </div>
              </label>
            </div>
          </div>

          {/* 3C: Per-Member Commercial Personal Insurance ($24,000 cap each) */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 9,
              background: "rgba(0, 0, 0, 0.26)",
              border: "1px solid rgba(255, 255, 255, 0.07)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <div>
                <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                  商業人身保險費（每人上限 $24,000／年）
                </span>
              </div>

              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={fillAllInsuranceMax}
                  style={{
                    padding: "4px 10px",
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontWeight: 700,
                    cursor: "pointer",
                    border: "1px solid rgba(52, 211, 153, 0.45)",
                    background: "rgba(16, 185, 129, 0.16)",
                    color: "#6ee7b7",
                  }}
                >
                  一鍵全填滿 $24,000
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {deductionConfig.insuranceMembers.map((member, idx) => {
                const rel = inferMemberRelation(member);
                const relLabel = TAX_MEMBER_RELATION_LABELS[rel];
                const linkedIds = member.linkedBudgetIds ?? [];
                const linkedTwd = linkedIds.reduce((sum, id) => {
                  const amt = scheduledExpenseAmountById[id];
                  return sum + (amt ? Math.round(Number(amt) / 100) : 0);
                }, 0);
                const totalRawTwd = linkedTwd + Math.max(0, member.commercialTwd || 0);
                const isLegacyMergedRow =
                  !liveCalc.itemizedBreakdown.isSocialInsUncappedRule && idx === 0;
                const laborTwd =
                  Number(liveCalc.itemizedBreakdown.laborSocialInsRawMinor) / 100;
                const effTwd = isLegacyMergedRow
                  ? Math.min(24_000, totalRawTwd + laborTwd)
                  : Math.min(24_000, totalRawTwd);
                const hitCap = effTwd >= 24_000;
                const isPickerOpen = openSchedulePickerIdx === idx;
                const hasAvailableSchedules =
                  insuranceScheduleOpts.some((s) => !linkedIds.includes(s.id)) ||
                  otherScheduleOpts.some((s) => !linkedIds.includes(s.id));

                return (
                  <div
                    key={member.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      padding: "7px 10px",
                      borderRadius: 8,
                      background: "rgba(15, 23, 42, 0.6)",
                      border:
                        linkedIds.length > 0
                          ? "1px solid rgba(56, 189, 248, 0.28)"
                          : "1px solid rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    {/* 1. Member Name & Relation */}
                    <div
                      style={{
                        width: 124,
                        minWidth: 110,
                        flexShrink: 0,
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        overflow: "hidden",
                      }}
                    >
                      <span
                        style={{
                          fontSize: 12.5,
                          fontWeight: 700,
                          color: "#e2e8f0",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={member.label}
                      >
                        {member.label}
                      </span>
                      {member.label !== relLabel && (
                        <span
                          style={{
                            fontSize: 10,
                            color: "var(--muted)",
                            whiteSpace: "nowrap",
                            flexShrink: 0,
                          }}
                        >
                          {relLabel}
                        </span>
                      )}
                    </div>

                    {/* 2. Linked Schedule Chips + Compact '+' Trigger */}
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      {linkedIds.map((bid) => {
                        const opt = scheduledExpenseById.get(bid);
                        const twdVal = opt
                          ? Math.round(Number(opt.twdAnnualMinor) / 100)
                          : 0;
                        return (
                          <span
                            key={bid}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 5,
                              padding: "2px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontFamily: "monospace",
                              background: "rgba(56, 189, 248, 0.14)",
                              border: "1px solid rgba(56, 189, 248, 0.35)",
                              color: "#bae6fd",
                            }}
                          >
                            <span>
                              ● {opt ? opt.name : "已移除排程"} ${twdVal.toLocaleString()}
                              {opt && opt.currency !== "TWD"
                                ? ` (${opt.currency} ${(Number(opt.nativeAnnualMinor) / 100).toLocaleString()})`
                                : ""}
                            </span>
                            <button
                              type="button"
                              onClick={() => unlinkScheduleFromMember(idx, bid)}
                              title="取消連動此排程"
                              style={{
                                border: "none",
                                background: "transparent",
                                color: "#7dd3fc",
                                cursor: "pointer",
                                padding: 0,
                                display: "inline-flex",
                                alignItems: "center",
                              }}
                            >
                              <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
                                <path
                                  d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                />
                              </svg>
                            </button>
                          </span>
                        );
                      })}

                      {scheduledExpensesCount > 0 && hasAvailableSchedules && (
                        isPickerOpen ? (
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                            <select
                              autoFocus
                              value=""
                              onChange={(e) => {
                                if (e.target.value) {
                                  linkScheduleToMember(idx, e.target.value);
                                  setOpenSchedulePickerIdx(null);
                                }
                              }}
                              onBlur={() => setOpenSchedulePickerIdx(null)}
                              style={{
                                width: 210,
                                height: 26,
                                padding: "0 22px 0 8px",
                                fontSize: 11,
                                borderRadius: 6,
                                appearance: "none",
                                WebkitAppearance: "none",
                                backgroundColor: "rgba(0, 0, 0, 0.45)",
                                backgroundImage:
                                  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2394a3b8' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
                                backgroundRepeat: "no-repeat",
                                backgroundPosition: "right 6px center",
                                border: "1px solid rgba(56, 189, 248, 0.45)",
                                color: "#e2e8f0",
                                cursor: "pointer",
                              }}
                            >
                              <option value="">選擇要連動的排程支出…</option>
                              {insuranceScheduleOpts.length > 0 && (
                                <optgroup label="保險相關排程">
                                  {insuranceScheduleOpts
                                    .filter((s) => !linkedIds.includes(s.id))
                                    .map((s) => {
                                      const twd = Math.round(Number(s.twdAnnualMinor) / 100);
                                      const fxNote =
                                        s.currency !== "TWD"
                                          ? ` · ${s.currency} ${(Number(s.nativeAnnualMinor) / 100).toLocaleString()}`
                                          : "";
                                      return (
                                        <option key={s.id} value={s.id}>
                                          {s.name}（${twd.toLocaleString()}
                                          {fxNote}）
                                        </option>
                                      );
                                    })}
                                </optgroup>
                              )}
                              {otherScheduleOpts.length > 0 && (
                                <optgroup label="其他年度固定排程">
                                  {otherScheduleOpts
                                    .filter((s) => !linkedIds.includes(s.id))
                                    .map((s) => {
                                      const twd = Math.round(Number(s.twdAnnualMinor) / 100);
                                      return (
                                        <option key={s.id} value={s.id}>
                                          {s.name}（${twd.toLocaleString()}）
                                        </option>
                                      );
                                    })}
                                </optgroup>
                              )}
                            </select>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setOpenSchedulePickerIdx(idx)}
                            title="連動預訂排程支出"
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              height: 22,
                              minWidth: 22,
                              padding: linkedIds.length === 0 ? "0 7px" : "0 6px",
                              gap: 3,
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 600,
                              background: "rgba(255, 255, 255, 0.04)",
                              border: "1px dashed rgba(255, 255, 255, 0.2)",
                              color: "var(--muted)",
                              cursor: "pointer",
                            }}
                          >
                            <span>＋</span>
                            {linkedIds.length === 0 && <span style={{ fontSize: 10.5 }}>連動排程</span>}
                          </button>
                        )
                      )}
                    </div>

                    {/* 3. Manual / Extra Amount Input */}
                    <div style={{ position: "relative", width: 112, flexShrink: 0 }}>
                      <span
                        style={{
                          position: "absolute",
                          left: 8,
                          top: "50%",
                          transform: "translateY(-50%)",
                          fontSize: 11,
                          color: "var(--muted)",
                        }}
                      >
                        $
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={member.commercialTwd || ""}
                        placeholder={linkedIds.length > 0 ? "手動加計" : "手動金額"}
                        onChange={(e) =>
                          updateInsMember(idx, {
                            commercialTwd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        style={{
                          width: "100%",
                          height: 28,
                          padding: "0 8px 0 18px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          fontWeight: 700,
                          textAlign: "right",
                          borderRadius: 5,
                          background: "rgba(0,0,0,0.35)",
                          border: "1px solid rgba(255,255,255,0.14)",
                          color: "var(--fg)",
                        }}
                      />
                    </div>

                    {/* 4. Recognized Deduction Readout */}
                    <span
                      style={{
                        width: 78,
                        flexShrink: 0,
                        textAlign: "right",
                        fontFamily: "monospace",
                        fontSize: 12,
                        fontWeight: 700,
                        color: hitCap ? "#34d399" : "var(--muted)",
                        whiteSpace: "nowrap",
                      }}
                      title={`原合計 $${totalRawTwd.toLocaleString()}，認列上限 $24,000`}
                    >
                      → ${effTwd.toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontFamily: "monospace" }}>
              <span style={{ color: "var(--muted)" }}>
                商業保險認列合計（上限 {fmt(BigInt(deductionConfig.insuranceMembers.length * 24_000 * 100), currency)}）
              </span>
              <span style={{ color: "#34d399", fontWeight: 700 }}>
                {fmt(liveCalc.itemizedBreakdown.commercialInsuranceEffectiveMinor, currency)}
              </span>
            </div>
          </div>

          {/* 3D: Medical, Donations, Disaster Loss with One-Click Import from Logged Transactions */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 9,
              background: "rgba(0, 0, 0, 0.26)",
              border: "1px solid rgba(255, 255, 255, 0.07)",
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
              gap: 10,
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>醫藥及生育費（無上限）</span>
              </div>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                <input
                  type="number"
                  min={0}
                  value={deductionConfig.medicalTwd || ""}
                  placeholder="0"
                  onChange={(e) =>
                    updateDeduction({ medicalTwd: Math.max(0, Number(e.target.value) || 0) })
                  }
                  style={{
                    width: "100%",
                    padding: "5px 10px 5px 22px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                <span style={{ fontSize: 11.5, color: "var(--muted)" }}>一般公益捐贈（上限 20%）</span>
              </div>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                <input
                  type="number"
                  min={0}
                  value={deductionConfig.donationGeneralTwd || ""}
                  placeholder="0"
                  onChange={(e) =>
                    updateDeduction({
                      donationGeneralTwd: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "5px 10px 5px 22px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>政府／國防／專案捐贈（無上限）</span>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                <input
                  type="number"
                  min={0}
                  value={deductionConfig.donationUnlimitedTwd || ""}
                  placeholder="0"
                  onChange={(e) =>
                    updateDeduction({
                      donationUnlimitedTwd: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "5px 10px 5px 22px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <span style={{ fontSize: 11.5, color: "var(--muted)" }}>災害損失（國稅局核定）</span>
              <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                <input
                  type="number"
                  min={0}
                  value={deductionConfig.disasterLossTwd || ""}
                  placeholder="0"
                  onChange={(e) =>
                    updateDeduction({
                      disasterLossTwd: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  style={{
                    width: "100%",
                    padding: "5px 10px 5px 22px",
                    fontSize: 12,
                    fontFamily: "monospace",
                    textAlign: "right",
                  }}
                />
              </div>
            </div>
          </div>

          {/* Collapsible Advanced Special Deductions */}
          <div>
            <button
              type="button"
              onClick={onToggleAdvancedSpecial}
              style={{
                background: "transparent",
                border: "none",
                padding: 0,
                fontSize: 11.5,
                color: "var(--muted)",
                cursor: "pointer",
              }}
            >
              {showAdvancedSpecial ? "▾" : "▸"} 進階特別扣除額（身心障礙・大專學費・長期照顧）
              {liveCalc.otherSpecialDeductionsMinor > 0n && (
                <span style={{ marginLeft: 8, color: "#6ee7b7", fontFamily: "monospace" }}>
                  已套用 {fmt(liveCalc.otherSpecialDeductionsMinor, currency)}
                </span>
              )}
            </button>

            {showAdvancedSpecial && (
              <div
                style={{
                  marginTop: 8,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                  gap: 8,
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "rgba(0, 0, 0, 0.25)",
                  border: "1px solid rgba(255, 255, 255, 0.06)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ color: "var(--muted)" }}>
                    身心障礙（${(rules.salaryDeductionCapTwd / 10000).toFixed(1)}萬）
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          disabilityCount: Math.max(0, deductionConfig.disabilityCount - 1),
                        })
                      }
                    >
                      −
                    </button>
                    <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                      {deductionConfig.disabilityCount}
                    </span>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          disabilityCount: Math.min(10, deductionConfig.disabilityCount + 1),
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ color: "var(--muted)" }}>大專學費（2.5萬）</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          educationTuitionCount: Math.max(
                            0,
                            deductionConfig.educationTuitionCount - 1,
                          ),
                        })
                      }
                    >
                      −
                    </button>
                    <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                      {deductionConfig.educationTuitionCount}
                    </span>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          educationTuitionCount: Math.min(
                            10,
                            deductionConfig.educationTuitionCount + 1,
                          ),
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                  <span style={{ color: "var(--muted)" }}>
                    長照（{targetYear >= 2025 ? "18" : "12"}萬·排富）
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          longTermCareCount: Math.max(0, deductionConfig.longTermCareCount - 1),
                        })
                      }
                    >
                      −
                    </button>
                    <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                      {deductionConfig.longTermCareCount}
                    </span>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "2px 9px" }}
                      onClick={() =>
                        updateDeduction({
                          longTermCareCount: Math.min(10, deductionConfig.longTermCareCount + 1),
                        })
                      }
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
