"use client";

import React from "react";
import { fmt, fmtCompact as fmtCompactShared } from "@/lib/format";
import { currencyExponent } from "@acc/money";
import {
  getPillarColor,
  parseTargetMonths as coreParseTargetMonths,
  stripCategoryIcon,
} from "@acc/core/pillars";
import type { BudgetInflowSource } from "@acc/core/category-envelopes";
import { CategoryMonthlyStepChart } from "./CategoryMonthlyStepChart";
import {
  type BudgetEnvelopeGroup,
  type CategoryOverrideDraftMap,
  type getFullMonthlySchedule,
  type LiveCategoryAllocation,
  type OverrideDraftCell,
} from "./budget-pool-projection";

const fmtCompact = (minor: bigint): string =>
  fmtCompactShared(minor, { showDollar: false, roundOver100Wan: false });

interface CategoryEnvelopeCardProps {
  g: BudgetEnvelopeGroup;
  currency: string;
  targetYear: number;
  selectedMonthIdx: number;
  annualPayrollNetMinor: bigint;
  annualBonusMinor: bigint;
  annualRsuMinor?: bigint;
  editingVal: string | undefined;
  liveTotalBudgetMinor: bigint;
  liveAlloc: LiveCategoryAllocation;
  fullMonthlySchedule: ReturnType<typeof getFullMonthlySchedule>;
  overrideDraft: CategoryOverrideDraftMap | undefined;
  isExpanded: boolean;
  isSavingBudget: boolean;
  isSavedBudget: boolean;
  isSavingOverride: boolean;
  isSavedOverride: boolean;
  switchingFundingId: string | null;
  onChangeAnnualInput: (nextVal: string) => void;
  onBlurAnnualInput: () => void;
  onToggleExpand: () => void;
  onChangeOverrideCell: (month: number, patch: OverrideDraftCell, commitImmediately?: boolean) => void;
  onBlurOverride: () => void;
  onResetOverrides: () => void;
  onSetFundingSource: (id: string, pool: "salary" | "bonus" | "stock") => void;
}

export const CategoryEnvelopeCard = React.memo(function CategoryEnvelopeCard({
  g,
  currency,
  targetYear,
  selectedMonthIdx,
  annualPayrollNetMinor,
  annualBonusMinor,
  annualRsuMinor = 0n,
  editingVal,
  liveTotalBudgetMinor,
  liveAlloc,
  fullMonthlySchedule,
  overrideDraft,
  isExpanded,
  isSavingBudget,
  isSavedBudget,
  isSavingOverride,
  isSavedOverride,
  switchingFundingId,
  onChangeAnnualInput,
  onBlurAnnualInput,
  onToggleExpand,
  onChangeOverrideCell,
  onBlurOverride,
  onResetOverrides,
  onSetFundingSource,
}: CategoryEnvelopeCardProps) {
  const isAutoBudget = Boolean(g.isAutoCalculatedBudget);
  const divisor = 10 ** currencyExponent(currency);
  const annualInputVal =
    editingVal !== undefined ? editingVal : String(Math.round(Number(g.annualBudgetMinor) / divisor));

  const extFundedMinor = g.externalFundedAnnualMinor ?? 0n;
  const liveSalaryBudgetMinor =
    liveTotalBudgetMinor > extFundedMinor ? liveTotalBudgetMinor - extFundedMinor : 0n;
  const liveAnnualFlexMinor = liveSalaryBudgetMinor - g.knownAnnualMinor;
  const liveMonthlyFlexMinor = liveAnnualFlexMinor > 0n ? liveAnnualFlexMinor / 12n : 0n;
  const liveTotalKnownAllPools = g.knownAnnualMinor + extFundedMinor;
  const liveKnownOver = liveTotalBudgetMinor > 0n && liveTotalKnownAllPools > liveTotalBudgetMinor;
  const liveRemainingMinor = liveSalaryBudgetMinor - g.ytdActualMinor - g.upcomingKnownMinor;

  const isDirty = editingVal !== undefined;
  const liveCommittedMinor = g.ytdActualMinor + g.upcomingKnownMinor;
  const usagePct =
    liveSalaryBudgetMinor > 0n
      ? Math.round((Number(liveCommittedMinor) / Number(liveSalaryBudgetMinor)) * 100)
      : 0;
  const totalCompMinor = annualPayrollNetMinor + annualBonusMinor + annualRsuMinor;
  const incomeSharePct =
    totalCompMinor > 0n
      ? (Number(liveTotalBudgetMinor) / Number(totalCompMinor)) * 100
      : 0;
  const actualPct =
    liveSalaryBudgetMinor > 0n
      ? Math.min(100, (Number(g.ytdActualMinor) / Number(liveSalaryBudgetMinor)) * 100)
      : 0;
  const upcomingPct =
    liveSalaryBudgetMinor > 0n
      ? Math.min(100 - actualPct, (Number(g.upcomingKnownMinor) / Number(liveSalaryBudgetMinor)) * 100)
      : 0;
  const isOver = liveSalaryBudgetMinor > 0n && liveCommittedMinor > liveSalaryBudgetMinor;

  const assignableItems = [
    ...g.knownItemsSummary
      .filter((ki) => !ki.isAutoLoan)
      .map((ki) => ({
        id: ki.id,
        name: ki.name,
        icon: ki.icon,
        annualBaseMinor: ki.annualBaseMinor,
        targetMonths: ki.targetMonths,
        isAutoTax: Boolean(ki.isAutoTax),
        fundingSource: "salary" as const,
      })),
    ...(g.bonusFundedItems ?? []).map((bi) => ({
      id: bi.id,
      name: bi.name,
      icon: bi.icon,
      annualBaseMinor: bi.annualBaseMinor,
      targetMonths: bi.targetMonths,
      isAutoTax: Boolean(bi.isAutoTax),
      fundingSource: "bonus" as const,
    })),
    ...(g.stockFundedItems ?? []).map((si) => ({
      id: si.id,
      name: si.name,
      icon: si.icon,
      annualBaseMinor: si.annualBaseMinor,
      targetMonths: si.targetMonths,
      isAutoTax: Boolean(si.isAutoTax),
      fundingSource: "stock" as const,
    })),
  ].sort((a, b) => a.name.localeCompare(b.name, "zh-TW"));

  return (
    <div
      className="ff3-card"
      style={{
        margin: 0,
        padding: "16px 18px",
        display: "flex",
        flexDirection: "column",
        gap: 12,
        border: liveKnownOver || isOver
          ? "1px solid rgba(239, 68, 68, 0.4)"
          : isDirty
            ? "1px solid rgba(99, 102, 241, 0.55)"
            : "1px solid rgba(255, 255, 255, 0.08)",
      }}
    >
      {/* Header: Category Name + Annual Total Budget Input */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ fontSize: 16, fontWeight: 800, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <span>{stripCategoryIcon(g.parentName)}</span>
          {isAutoBudget && (
            <span
              style={{
                fontSize: 10.5,
                padding: "1px 6px",
                borderRadius: 4,
                background: "rgba(56, 189, 248, 0.16)",
                color: "#7dd3fc",
                border: "1px solid rgba(56, 189, 248, 0.3)",
                fontWeight: 700,
              }}
              title="依該年度固定排程真實合計自動計算，切換年度自動重算"
            >
              自動合計
            </span>
          )}
          {liveTotalBudgetMinor > 0n && totalCompMinor > 0n && (
            <span
              style={{
                fontSize: 11,
                padding: "1px 6px",
                borderRadius: 4,
                background: isOver ? "rgba(239, 68, 68, 0.18)" : "rgba(16, 185, 129, 0.16)",
                color: isOver ? "#fca5a5" : "#6ee7b7",
                fontFamily: "monospace",
              }}
              title={`此大類年度總預算 ${fmt(liveTotalBudgetMinor, currency)} ÷ 年度總薪酬（底薪＋獎金＋GSU ${fmt(totalCompMinor, currency)}）`}
            >
              佔比 {incomeSharePct.toFixed(1)}%
            </span>
          )}
        </div>

        {isAutoBudget ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "5px 12px",
              borderRadius: 7,
              background: "rgba(56, 189, 248, 0.1)",
              border: "1px solid rgba(56, 189, 248, 0.3)",
              flexShrink: 0,
            }}
            title={`由 ${targetYear} 年已知固定排程合計（${fmt(liveTotalKnownAllPools, currency)}）自動向上取整至千元`}
          >
            <span style={{ fontSize: 11, color: "#93c5fd", fontWeight: 600 }}>自動總額</span>
            <span
              style={{
                fontSize: 14,
                fontFamily: "monospace",
                fontWeight: 800,
                color: "#e0f2fe",
              }}
            >
              {fmt(liveTotalBudgetMinor, currency)}
            </span>
          </div>
        ) : (
          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <div style={{ position: "relative", width: 146 }}>
              <span
                style={{
                  position: "absolute",
                  left: 8,
                  top: "50%",
                  transform: "translateY(-50%)",
                  fontSize: 10.5,
                  color: "var(--muted)",
                }}
              >
                總額 $
              </span>
              <input
                type="number"
                aria-label={`${stripCategoryIcon(g.parentName)} 全年總預算`}
                value={annualInputVal}
                title="輸入此大類「全年總預算」（修改後自動儲存；已劃分給獎金／GSU 的金額會自動扣除，剩餘由月薪負擔）"
                onChange={(e) => onChangeAnnualInput(e.target.value)}
                onBlur={onBlurAnnualInput}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    (e.currentTarget as HTMLInputElement).blur();
                  }
                }}
                style={{
                  width: "100%",
                  padding: "5px 8px 5px 42px",
                  fontSize: 13,
                  fontFamily: "monospace",
                  fontWeight: 700,
                  textAlign: "right",
                  borderRadius: 6,
                  background: "rgba(0,0,0,0.35)",
                  border: isDirty
                    ? "1px solid rgba(99, 102, 241, 0.55)"
                    : "1px solid rgba(255,255,255,0.18)",
                  color: "var(--fg)",
                }}
              />
            </div>
            {(isSavingBudget || isSavedBudget) && (
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  color: isSavingBudget ? "#93c5fd" : "#34d399",
                  whiteSpace: "nowrap",
                }}
              >
                {isSavingBudget ? "儲存中…" : "✓ 已儲存"}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Warning if Known Schedules Exceed Annual Total Budget */}
      {liveKnownOver && (
        <div
          style={{
            padding: "6px 10px",
            borderRadius: 6,
            background: "rgba(239, 68, 68, 0.14)",
            border: "1px solid rgba(239, 68, 68, 0.35)",
            color: "#fca5a5",
            fontSize: 11.5,
            fontWeight: 600,
          }}
        >
          ● 已知固定排程合計（{fmt(liveTotalKnownAllPools, currency)}）已超出所設全年總預算{" "}
          {fmt(liveTotalKnownAllPools - liveTotalBudgetMinor, currency)}！
        </div>
      )}

      {/* Unified Monthly Salary Summary + 4-Metric Compact Strip */}
      <div
        style={{
          borderRadius: 8,
          background: "rgba(0,0,0,0.22)",
          border: "1px solid rgba(255,255,255,0.06)",
          fontFamily: "monospace",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            padding: "6px 10px",
            fontSize: 11.5,
            color: "var(--muted)",
            background: "rgba(255,255,255,0.025)",
            borderBottom: "1px solid rgba(255,255,255,0.06)",
            whiteSpace: "nowrap",
            overflowX: "auto",
          }}
        >
          <span>
            {extFundedMinor > 0n ? (
              <>
                月薪承擔{" "}
                <strong style={{ color: "#6ee7b7" }}>{fmt(liveSalaryBudgetMinor, currency)}</strong>
              </>
            ) : (
              <>
                月薪全額{" "}
                <strong style={{ color: "#6ee7b7" }}>{fmt(liveSalaryBudgetMinor, currency)}</strong>
              </>
            )}
          </span>
          <span>
            月均攤{" "}
            <strong style={{ color: "#c7d2fe" }}>
              {fmt(liveSalaryBudgetMinor > 0n ? (liveSalaryBudgetMinor + 6n) / 12n : 0n, currency)}
            </strong>
            <span style={{ margin: "0 6px", opacity: 0.35 }}>·</span>
            {selectedMonthIdx}月實支 <strong style={{ color: "var(--fg)" }}>{fmt(g.actualMinor, currency)}</strong>
          </span>
        </div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1.25fr 0.85fr 0.85fr 1fr",
            gap: 6,
            padding: "8px 10px",
            alignItems: "center",
          }}
        >
          <div>
            <div style={{ fontSize: 10, color: "var(--muted)" }}>實支 / 排程(年)</div>
            <div style={{ fontSize: 11.5, fontWeight: 700, marginTop: 2, display: "flex", alignItems: "baseline", gap: 3, flexWrap: "wrap" }}>
              <span style={{ color: "var(--fg)" }}>{fmt(g.ytdActualMinor, currency)}</span>
              <span style={{ color: "rgba(255,255,255,0.28)", fontSize: 10 }}>/</span>
              <span style={{ color: g.knownAnnualMinor > 0n ? "#fbbf24" : "var(--muted)" }}>
                {fmt(g.knownAnnualMinor, currency)}
              </span>
            </div>
          </div>
          <div
            title={
              g.children.length > 0
                ? `近三個完整月平均（點擊/移入參考）：\n${g.children
                    .filter((ch) => ch.avg3MonthMinor > 0n)
                    .map((ch) => `• ${ch.rawName}：${fmt(ch.avg3MonthMinor, currency)}`)
                    .join("\n") || "近三個月無支出"}`
                : "以前三個完整月份平均計算（不含當月未完整月份）"
            }
            style={{ cursor: "help" }}
          >
            <div style={{ fontSize: 10, color: "var(--muted)" }}>近三月均</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: g.avg3MonthMinor > 0n ? "#7dd3fc" : "var(--muted)", marginTop: 2 }}>
              {fmt(g.avg3MonthMinor, currency)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪彈性/月</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#93c5fd", marginTop: 2 }}>
              {fmt(liveMonthlyFlexMinor, currency)}
            </div>
          </div>
          <div style={{ textAlign: "right" }}>
            <div style={{ fontSize: 10, color: "var(--muted)" }}>月薪年剩餘</div>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                color: liveRemainingMinor >= 0n ? "#34d399" : "#f87171",
                marginTop: 2,
              }}
            >
              {liveRemainingMinor >= 0n ? "+" : "-"}
              {fmt(liveRemainingMinor >= 0n ? liveRemainingMinor : -liveRemainingMinor, currency)}
            </div>
          </div>
        </div>
      </div>

      {/* Special-funded items notices */}
      {((g.bonusFundedItems && g.bonusFundedItems.length > 0) ||
        (g.stockFundedItems && g.stockFundedItems.length > 0)) && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {g.bonusFundedItems && g.bonusFundedItems.length > 0 && (
            <div
              style={{
                padding: "5px 10px",
                borderRadius: 7,
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(251, 191, 36, 0.32)",
                fontSize: 11,
                color: "#fde68a",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <span>
                <strong>獎金支付（已自總額扣除）</strong>：
                {g.bonusFundedItems.map((bi) => `${bi.name} ${fmt(bi.annualBaseMinor, currency)}`).join("、")}
              </span>
            </div>
          )}
          {g.stockFundedItems && g.stockFundedItems.length > 0 && (
            <div
              style={{
                padding: "5px 10px",
                borderRadius: 7,
                background: "rgba(14, 165, 233, 0.1)",
                border: "1px solid rgba(56, 189, 248, 0.3)",
                fontSize: 11,
                color: "#bae6fd",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 6,
              }}
            >
              <span>
                <strong>GSU 賣股支付（已自總額扣除）</strong>：
                {g.stockFundedItems.map((si) => `${si.name} ${fmt(si.annualBaseMinor, currency)}`).join("、")}
              </span>
              <span style={{ fontFamily: "monospace", color: "#7dd3fc", fontWeight: 700 }}>
                已支 {fmt(g.stockFundedActualMinor ?? 0n, currency)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Stacked Progress Bar: YTD Actual + Upcoming Known */}
      <div style={{ height: 7, width: "100%", background: "rgba(255,255,255,0.06)", borderRadius: 4, display: "flex", overflow: "hidden" }}>
        {actualPct > 0 && (
          <div
            style={{
              height: "100%",
              width: `${actualPct}%`,
              background: isOver ? "#ef4444" : usagePct >= 85 ? "#f59e0b" : "#10b981",
              transition: "width 0.3s ease",
            }}
          />
        )}
        {upcomingPct > 0 && (
          <div
            title={`未來已知待扣：${fmt(g.upcomingKnownMinor, currency)}`}
            style={{
              height: "100%",
              width: `${upcomingPct}%`,
              background: "rgba(245, 158, 11, 0.7)",
              transition: "width 0.3s ease",
            }}
          />
        )}
      </div>

      {/* Expandable 1~12 Month Distribution + Sub-category Reference */}
      <div>
        <button
          type="button"
          className="btn ghost"
          aria-expanded={isExpanded}
          onClick={onToggleExpand}
          style={{
            width: "100%",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: 11.5,
            padding: "4px 8px",
            color: "var(--muted)",
          }}
        >
          <span>
            年度每月水位{g.knownItemsSummary.length > 0 ? ` (含 ${g.knownItemsSummary.length} 項已知排程)` : ""}
          </span>
          <span>{isExpanded ? "▲ 收合" : "▼ 展開明細"}</span>
        </button>

        {isExpanded && (
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 10 }}>
            <CategoryMonthlyStepChart
              targetYear={targetYear}
              currency={currency}
              color={getPillarColor(stripCategoryIcon(g.parentName))}
              annualBudgetMinor={liveTotalBudgetMinor}
              monthlyFlexMinor={liveMonthlyFlexMinor}
              monthlyAllocations={liveAlloc.dist.months}
              monthlySources={liveAlloc.dist.sources}
              monthlySchedule={fullMonthlySchedule}
              defaultMonth={selectedMonthIdx}
            />

            {isAutoBudget ? (
              <div
                style={{
                  padding: "7px 10px",
                  borderRadius: 7,
                  background: "rgba(56, 189, 248, 0.08)",
                  border: "1px solid rgba(56, 189, 248, 0.22)",
                  fontSize: 11,
                  color: "#bae6fd",
                  lineHeight: 1.5,
                }}
              >
                此大類為系統依房貸／稅務／固定排程自動彙算，各月撥入直接套用下方項目的「月薪 ｜ 獎金 ｜ GSU」來源設定。
              </div>
            ) : (
              <div
                style={{
                  padding: "7px 8px",
                  borderRadius: 7,
                  background: "rgba(0, 0, 0, 0.22)",
                  border: "1px solid rgba(255, 255, 255, 0.06)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 4 }}>
                  <span style={{ fontSize: 10, color: "var(--muted)", fontWeight: 600 }}>
                    各月撥入（留空均分月薪 {fmtCompact(liveAlloc.dist.autoPerMonthMinor)}）
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    {liveAlloc.dist.isOverAnnual && (() => {
                      const totalAllocated = liveAlloc.dist.months.reduce((s, v) => s + v, 0n);
                      const excessMinor = totalAllocated > liveTotalBudgetMinor ? totalAllocated - liveTotalBudgetMinor : 0n;
                      return excessMinor > 0n ? (
                        <span
                          style={{
                            fontSize: 10,
                            color: "#94a3b8",
                            fontFamily: "monospace",
                            fontWeight: 600,
                          }}
                        >
                          超出 +{fmt(excessMinor, currency)}
                        </span>
                      ) : null;
                    })()}
                    {(isSavingOverride || isSavedOverride) && (
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 600,
                          color: isSavingOverride ? "#c084fc" : "#34d399",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isSavingOverride ? "儲存中…" : "✓ 已自動儲存"}
                      </span>
                    )}
                    {liveAlloc.hasAnyOverride && (
                      <button
                        type="button"
                        disabled={isSavingOverride}
                        onClick={onResetOverrides}
                        style={{
                          border: "1px solid rgba(148,163,184,0.3)",
                          background: "transparent",
                          color: "var(--muted)",
                          borderRadius: 4,
                          fontSize: 9.5,
                          padding: "1px 5px",
                          cursor: "pointer",
                        }}
                      >
                        重設
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 5 }}>
                  {Array.from({ length: 12 }, (_, idx) => {
                    const m = idx + 1;
                    const draftCell = overrideDraft?.[m];
                    const effCell = liveAlloc.effective[m];
                    const curSrc: BudgetInflowSource = draftCell?.source ?? effCell?.source ?? "salary";
                    const displayVal =
                      draftCell?.amount !== undefined
                        ? draftCell.amount
                        : effCell?.amountMinor !== undefined
                          ? String(Math.round(Number(effCell.amountMinor) / 100))
                          : "";
                    const isHighlighted = displayVal.trim() !== "" || curSrc !== "salary";
                    const placeholderStr =
                      curSrc === "salary"
                        ? String(Math.round(Number(liveAlloc.dist.autoPerMonthMinor) / 100))
                        : "0";
                    const srcColor =
                      curSrc === "bonus"
                        ? { border: "rgba(245,158,11,0.6)", bg: "rgba(245,158,11,0.14)", selBg: "rgba(245,158,11,0.32)", fg: "#fde68a" }
                        : curSrc === "stock"
                          ? { border: "rgba(56,189,248,0.6)", bg: "rgba(56,189,248,0.14)", selBg: "rgba(56,189,248,0.32)", fg: "#7dd3fc" }
                          : { border: "rgba(16,185,129,0.45)", bg: "rgba(16,185,129,0.1)", selBg: "rgba(16,185,129,0.26)", fg: "#6ee7b7" };

                    return (
                      <div
                        key={m}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 4,
                          minWidth: 0,
                          overflow: "hidden",
                          borderRadius: 6,
                          background: isHighlighted ? srcColor.bg : "rgba(0, 0, 0, 0.3)",
                          border: isHighlighted ? `1px solid ${srcColor.border}` : "1px solid rgba(255,255,255,0.08)",
                          padding: "3px 5px",
                        }}
                        title={`${m}月撥入來源與金額（留空則自動均分剩餘月薪額度）`}
                      >
                        <span
                          style={{
                            fontSize: 10,
                            color: isHighlighted ? "#e2e8f0" : "#64748b",
                            fontWeight: 700,
                            flexShrink: 0,
                            width: 26,
                            whiteSpace: "nowrap",
                            userSelect: "none",
                          }}
                        >
                          {m}月
                        </span>
                        <select
                          aria-label={`${stripCategoryIcon(g.parentName)} ${m}月撥入來源`}
                          value={curSrc}
                          onChange={(e) =>
                            onChangeOverrideCell(m, { source: e.target.value as BudgetInflowSource }, true)
                          }
                          style={{
                            width: 34,
                            minWidth: 34,
                            flexShrink: 0,
                            border: "none",
                            borderRadius: 4,
                            fontSize: 10,
                            fontWeight: 800,
                            padding: "2px 1px",
                            textAlign: "center",
                            background: srcColor.selBg,
                            color: srcColor.fg,
                            cursor: "pointer",
                            outline: "none",
                          }}
                        >
                          <option value="salary" style={{ background: "#0f172a", color: "#6ee7b7" }}>薪</option>
                          <option value="bonus" style={{ background: "#0f172a", color: "#fde68a" }}>獎</option>
                          <option value="stock" style={{ background: "#0f172a", color: "#7dd3fc" }}>股</option>
                        </select>
                        <input
                          type="text"
                          inputMode="numeric"
                          aria-label={`${stripCategoryIcon(g.parentName)} ${m}月撥入金額`}
                          value={displayVal}
                          placeholder={placeholderStr}
                          onChange={(e) =>
                            onChangeOverrideCell(m, { amount: e.target.value.replace(/[^0-9]/g, "") }, false)
                          }
                          onBlur={onBlurOverride}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              (e.currentTarget as HTMLInputElement).blur();
                            }
                          }}
                          style={{
                            flex: 1,
                            width: "auto",
                            minWidth: 0,
                            padding: 0,
                            border: "none",
                            background: "transparent",
                            fontSize: 10.5,
                            fontFamily: "monospace",
                            textAlign: "right",
                            fontWeight: isHighlighted ? 700 : 400,
                            color: isHighlighted ? "#f8fafc" : "var(--muted)",
                            outline: "none",
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Quick 3-Pool Funding Assignment for Scheduled Items */}
            {assignableItems.length > 0 && (
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "rgba(0,0,0,0.22)",
                  border: "1px solid rgba(255,255,255,0.06)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 5,
                }}
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "52px minmax(0, 1fr) auto 214px",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 10,
                    color: "var(--muted)",
                    fontWeight: 600,
                    paddingBottom: 4,
                    borderBottom: "1px solid rgba(255,255,255,0.08)",
                  }}
                >
                  <span>付款池</span>
                  <span>預排項目</span>
                  <span style={{ textAlign: "right" }}>年額</span>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", gap: 3, textAlign: "center", fontFamily: "monospace", fontSize: 9.5 }}>
                    {Array.from({ length: 12 }, (_, idx) => (
                      <span key={idx}>{idx + 1}</span>
                    ))}
                  </div>
                </div>
                {assignableItems.map((item) => {
                  const isBusy = switchingFundingId === item.id;
                  const setPool = (pool: "salary" | "bonus" | "stock") => {
                    if (pool === item.fundingSource || isBusy) return;
                    onSetFundingSource(item.id, pool);
                  };
                  const activeMonths = new Set(
                    coreParseTargetMonths(item.targetMonths, { fallbackAllMonths: true }),
                  );
                  const isRollingAll = !item.targetMonths || item.targetMonths.trim() === "";
                  const poolStyle =
                    item.fundingSource === "bonus"
                      ? { bg: "rgba(245,158,11,0.22)", border: "rgba(245,158,11,0.45)", color: "#fde68a", cell: "#f59e0b" }
                      : item.fundingSource === "stock"
                        ? { bg: "rgba(56,189,248,0.22)", border: "rgba(56,189,248,0.45)", color: "#7dd3fc", cell: "#38bdf8" }
                        : { bg: "rgba(16,185,129,0.2)", border: "rgba(16,185,129,0.4)", color: "#6ee7b7", cell: "#10b981" };

                  return (
                    <div
                      key={item.id}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "52px minmax(0, 1fr) auto 214px",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 11,
                        paddingBottom: 4,
                        borderBottom: "1px solid rgba(255,255,255,0.04)",
                        opacity: isBusy ? 0.6 : 1,
                      }}
                    >
                      <select
                        value={item.fundingSource}
                        disabled={isBusy}
                        onChange={(e) => setPool(e.target.value as "salary" | "bonus" | "stock")}
                        style={{
                          width: "100%",
                          padding: "2px 3px",
                          borderRadius: 5,
                          fontSize: 10.5,
                          fontWeight: 700,
                          background: poolStyle.bg,
                          border: `1px solid ${poolStyle.border}`,
                          color: poolStyle.color,
                          cursor: isBusy ? "wait" : "pointer",
                          outline: "none",
                        }}
                        title="切換此預排項目的付款來源池"
                      >
                        <option value="salary" style={{ background: "#0f172a", color: "#6ee7b7" }}>月薪</option>
                        <option value="bonus" style={{ background: "#0f172a", color: "#fde68a" }}>獎金</option>
                        <option value="stock" style={{ background: "#0f172a", color: "#7dd3fc" }}>GSU</option>
                      </select>

                      <span style={{ display: "flex", alignItems: "center", gap: 4, minWidth: 0 }}>
                        <span
                          style={{
                            fontWeight: 600,
                            color: "var(--fg)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                          title={item.name}
                        >
                          {item.name}
                        </span>
                        {item.isAutoTax && (
                          <span
                            style={{
                              fontSize: 9,
                              padding: "0px 4px",
                              borderRadius: 4,
                              background: "rgba(16, 185, 129, 0.16)",
                              border: "1px solid rgba(16, 185, 129, 0.35)",
                              color: "#6ee7b7",
                              whiteSpace: "nowrap",
                              flexShrink: 0,
                            }}
                          >
                            動態
                          </span>
                        )}
                      </span>

                      <span style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap", textAlign: "right" }}>
                        {fmtCompact(item.annualBaseMinor)}
                      </span>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(12, 1fr)",
                          gap: 3,
                        }}
                        title={isRollingAll ? "全年度 12 個月平均攤提" : `指定扣款月份：${item.targetMonths}月`}
                      >
                        {Array.from({ length: 12 }, (_, idx) => {
                          const m = idx + 1;
                          const isOn = activeMonths.has(m);
                          return (
                            <span
                              key={m}
                              style={{
                                height: 14,
                                borderRadius: 3,
                                background: isOn
                                  ? isRollingAll
                                    ? `${poolStyle.cell}55`
                                    : poolStyle.cell
                                  : "rgba(255,255,255,0.05)",
                                border: isOn
                                  ? `1px solid ${poolStyle.cell}`
                                  : "1px solid rgba(255,255,255,0.04)",
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
