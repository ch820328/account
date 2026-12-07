"use client";

import { useMemo } from "react";
import { usePersistentTab } from "@/lib/use-persistent-tab";
import {
  type LoanRow,
  calculateLoanPaymentAmountForPeriod,
  formatTwd,
} from "./LoanAmortizationPreview";

const VALID_LOAN_VIEWS = ["phases", "months12"] as const;

export interface MergedPhase {
  phaseIndex: number;
  fromOffset: number;
  toOffset: number;
  fromYearMonth: string;
  toYearMonth: string;
  fromPeriodDisplay: string;
  toPeriodDisplay: string;
  periodRangeLabel: string;
  monthCount: number;
  monthlyTotal: number;
  phaseTotal: number;
  allGrace: boolean;
  anyGrace: boolean;
  breakdown: {
    loanId: string;
    loanName: string;
    amount: number;
    isGrace: boolean;
    startPeriod: number;
    endPeriod: number;
  }[];
  statusNote: string;
}

export function LoanOverviewSummary({
  schedules,
  liabilityAccounts,
  baseRate,
}: {
  schedules: (LoanRow & { liabilityAccountId?: string })[] | undefined;
  liabilityAccounts: { id: string; balanceMinor: bigint; openingBalanceMinor: bigint; excludeFromNetWorth: boolean }[];
  baseRate: string;
}) {
  const [viewMode, setViewMode] = usePersistentTab<"phases" | "months12">(
    "tab:loan-view",
    VALID_LOAN_VIEWS,
    "phases",
    "loanView"
  );

  const activeLoans = useMemo(() => {
    return (schedules || []).filter((s) => s.active);
  }, [schedules]);

  const refNextDateStr = useMemo(() => {
    for (const s of activeLoans) {
      if (s.nextRunDate) return s.nextRunDate;
    }
    return new Date().toISOString().slice(0, 10);
  }, [activeLoans]);

  const currentPayments = useMemo(() => {
    return activeLoans.map((s) => {
      const curPeriod = (s.completedPeriods || 0) + 1;
      const res = calculateLoanPaymentAmountForPeriod({
        schedule: s,
        liabilityAccounts,
        baseRate,
        period: curPeriod,
      });
      return {
        loan: s,
        period: curPeriod,
        amount: res.amount,
        isGrace: res.isGrace,
      };
    });
  }, [activeLoans, liabilityAccounts, baseRate]);

  const currentMonthlyTotal = useMemo(() => {
    return currentPayments.reduce((sum, p) => sum + p.amount, 0);
  }, [currentPayments]);

  const isCurrentAllGrace = useMemo(() => {
    return currentPayments.length > 0 && currentPayments.every((p) => p.isGrace);
  }, [currentPayments]);

  const graceRemainingInfo = useMemo(() => {
    let maxGraceLeft = 0;
    let graceEndPeriod = 0;
    let anyInGrace = false;

    for (const s of activeLoans) {
      const graceTier = s.tiers.find((t) => (t as any).isGracePeriod);
      const graceUntil = graceTier ? graceTier.toPeriod : 0;
      const completed = s.completedPeriods || 0;
      if (completed < graceUntil) {
        anyInGrace = true;
        const left = graceUntil - completed;
        if (left > maxGraceLeft) {
          maxGraceLeft = left;
          graceEndPeriod = graceUntil;
        }
      }
    }

    return {
      hasGrace: anyInGrace,
      monthsLeft: maxGraceLeft,
      graceEndPeriod,
    };
  }, [activeLoans]);

  const { totalInitialPrincipal } = useMemo(() => {
    let initSum = 0;
    for (const s of activeLoans) {
      const liab = liabilityAccounts.find((a) => a.id === s.liabilityAccountId);
      if (liab) {
        initSum += Math.abs(Number(liab.openingBalanceMinor) / 100);
      } else {
        const val = Math.abs(Number(s.amountMinor) / 100);
        initSum += val;
      }
    }
    return { totalInitialPrincipal: initSum };
  }, [activeLoans, liabilityAccounts]);

  const maxRemainingMonths = useMemo(() => {
    const remList = activeLoans.map((s) => Math.max(0, (s.totalPeriods || 480) - (s.completedPeriods || 0)));
    return Math.min(Math.max(...remList, 0), 600);
  }, [activeLoans]);

  const monthlyProjections = useMemo(() => {
    if (maxRemainingMonths === 0) return [];
    const baseD = new Date(refNextDateStr);
    const baseYear = isNaN(baseD.getTime()) ? new Date().getFullYear() : baseD.getFullYear();
    const baseMonth = isNaN(baseD.getTime()) ? new Date().getMonth() : baseD.getMonth();

    const list = [];
    for (let offset = 0; offset < maxRemainingMonths; offset++) {
      const d = new Date(baseYear, baseMonth + offset, 1);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const yearMonth = `${y}/${m}`;

      let totalAmount = 0;
      const loanPayments = [];

      for (const s of activeLoans) {
        const curP = (s.completedPeriods || 0) + 1 + offset;
        const maxP = s.totalPeriods || 480;
        if (curP <= maxP) {
          const res = calculateLoanPaymentAmountForPeriod({
            schedule: s,
            liabilityAccounts,
            baseRate,
            period: curP,
          });
          totalAmount += res.amount;
          loanPayments.push({
            loanId: s.id,
            loanName: s.name,
            period: curP,
            amount: res.amount,
            isGrace: res.isGrace,
          });
        } else {
          loanPayments.push({
            loanId: s.id,
            loanName: s.name,
            period: curP,
            amount: 0,
            isGrace: false,
          });
        }
      }

      const allGrace = loanPayments.length > 0 && loanPayments.every((lp) => lp.amount > 0 && lp.isGrace);
      const anyGrace = loanPayments.some((lp) => lp.isGrace);

      list.push({
        offset,
        yearMonth,
        totalAmount,
        allGrace,
        anyGrace,
        loanPayments,
      });
    }

    return list;
  }, [activeLoans, maxRemainingMonths, refNextDateStr, liabilityAccounts, baseRate]);

  const mergedPhases = useMemo<MergedPhase[]>(() => {
    if (monthlyProjections.length === 0) return [];

    type MonthlyProjItem = (typeof monthlyProjections)[number];

    const isSamePhase = (a: MonthlyProjItem, b: MonthlyProjItem) => {
      if (a.totalAmount !== b.totalAmount) return false;
      if (a.allGrace !== b.allGrace) return false;
      if (a.loanPayments.length !== b.loanPayments.length) return false;
      for (let i = 0; i < a.loanPayments.length; i++) {
        const ap = a.loanPayments[i];
        const bp = b.loanPayments[i];
        if (!ap || !bp) return false;
        if (ap.amount !== bp.amount) return false;
        if (ap.isGrace !== bp.isGrace) return false;
      }
      return true;
    };

    const buildPhaseItem = (
      index: number,
      group: MonthlyProjItem[],
      prev?: MergedPhase,
      isLast = false
    ): MergedPhase => {
      const first = group[0]!;
      const last = group[group.length - 1]!;
      const monthCount = group.length;
      const monthlyTotal = first.totalAmount;
      const phaseTotal = monthlyTotal * monthCount;
      const allGrace = first.allGrace;
      const anyGrace = first.anyGrace;

      const pStarts = first.loanPayments.map((lp) => lp.period);
      const pEnds = last.loanPayments.map((lp) => lp.period);
      const minStart = Math.min(...pStarts);
      const maxStart = Math.max(...pStarts);
      const minEnd = Math.min(...pEnds);
      const maxEnd = Math.max(...pEnds);

      let periodRangeLabel = "";
      if (minStart === maxStart && minEnd === maxEnd) {
        periodRangeLabel = minStart === minEnd ? `第 ${minStart} 期` : `第 ${minStart} ~ ${minEnd} 期`;
      } else {
        periodRangeLabel = `第 ${minStart}~${minEnd} 期`;
      }

      const breakdown = first.loanPayments.map((lp, idx) => ({
        loanId: lp.loanId,
        loanName: lp.loanName,
        amount: lp.amount,
        isGrace: lp.isGrace,
        startPeriod: lp.period,
        endPeriod: last.loanPayments[idx]?.period ?? lp.period,
      }));

      let statusNote = "";
      if (allGrace) {
        const hasSubsidy = activeLoans.some((l) =>
          (l.adjustments || []).some(
            (a) =>
              Number(a.adjustmentRate) < 0 &&
              minStart >= a.fromPeriod &&
              (!a.toPeriod || minStart <= a.toPeriod)
          )
        );
        statusNote = hasSubsidy
          ? "寬限期純繳息（享新青安利息補貼）"
          : "寬限期純繳息（僅付利息不還本）";
      } else if (prev?.allGrace && !allGrace) {
        statusNote = "寬限期屆滿，開始本息平均攤還";
      } else {
        const adjDetails: string[] = [];
        for (const b of breakdown) {
          const l = activeLoans.find((x) => x.id === b.loanId);
          if (l && l.adjustments) {
            const matched = l.adjustments.find(
              (a) => b.startPeriod >= a.fromPeriod && (!a.toPeriod || b.startPeriod <= a.toPeriod)
            );
            if (matched) {
              const rate = Number(matched.adjustmentRate);
              const yards = (rate / 0.25).toFixed(2).replace(/\.?0+$/, "");
              adjDetails.push(`${l.name.replace("房貸－", "")}補貼 ${rate > 0 ? "+" : ""}${rate}% (${yards}碼)`);
            }
          }
        }
        if (adjDetails.length > 0) {
          statusNote = `青安利息補貼調整階段 (${adjDetails.join("、")})`;
        } else if (isLast) {
          statusNote = "基準利率長期穩定攤還至結清";
        } else {
          statusNote = "本息平均攤還階段";
        }
      }

      return {
        phaseIndex: index,
        fromOffset: first.offset,
        toOffset: last.offset,
        fromYearMonth: first.yearMonth,
        toYearMonth: last.yearMonth,
        fromPeriodDisplay: `第 ${minStart} 期`,
        toPeriodDisplay: `第 ${minEnd} 期`,
        periodRangeLabel,
        monthCount,
        monthlyTotal,
        phaseTotal,
        allGrace,
        anyGrace,
        breakdown,
        statusNote,
      };
    };

    const phases: MergedPhase[] = [];
    let currentGroup: MonthlyProjItem[] = [];

    for (let i = 0; i < monthlyProjections.length; i++) {
      const item = monthlyProjections[i];
      if (!item) continue;
      if (currentGroup.length === 0) {
        currentGroup.push(item);
      } else {
        const firstInGroup = currentGroup[0]!;
        if (isSamePhase(firstInGroup, item)) {
          currentGroup.push(item);
        } else {
          phases.push(buildPhaseItem(phases.length + 1, currentGroup, phases[phases.length - 1], false));
          currentGroup = [item];
        }
      }
    }

    if (currentGroup.length > 0) {
      phases.push(buildPhaseItem(phases.length + 1, currentGroup, phases[phases.length - 1], true));
    }

    return phases;
  }, [monthlyProjections, activeLoans]);

  const totalRemainingRepayment = useMemo(() => {
    return mergedPhases.reduce((sum, p) => sum + p.phaseTotal, 0);
  }, [mergedPhases]);

  const next12Months = useMemo(() => {
    return monthlyProjections.slice(0, 12);
  }, [monthlyProjections]);

  const next12Total = useMemo(() => {
    return next12Months.reduce((sum, m) => sum + m.totalAmount, 0);
  }, [next12Months]);

  if (activeLoans.length === 0) return null;

  return (
    <div
      className="card"
      style={{
        marginBottom: "20px",
        background: "var(--card-bg, #1a1f2c)",
        border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
        borderRadius: "12px",
        padding: "18px 20px",
      }}
    >
      {/* Top Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          borderBottom: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
          paddingBottom: "14px",
          marginBottom: "16px",
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "18px" }}>📊</span>
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 700, letterSpacing: "-0.01em" }}>
              房貸月付總額與各階段還款概況
            </h3>
            <span
              className="badge"
              style={{
                fontSize: "11px",
                background: "rgba(77, 171, 247, 0.12)",
                color: "var(--primary, #4dabf7)",
                border: "1px solid rgba(77, 171, 247, 0.25)",
              }}
            >
              合併 {activeLoans.length} 筆貸款扣款
            </span>
          </div>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: "12px" }}>
            自動彙整各筆貸款的寬限期、利率加減碼與本息攤還，連續相同月付額自動合併為階段簡表
          </p>
        </div>

        {/* View Switcher Toggle */}
        <div
          style={{
            display: "inline-flex",
            background: "rgba(0, 0, 0, 0.25)",
            borderRadius: "8px",
            padding: "3px",
            border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
          }}
        >
          <button
            type="button"
            className="btn ghost sm"
            style={{
              padding: "5px 12px",
              fontSize: "12px",
              borderRadius: "6px",
              background: viewMode === "phases" ? "var(--surface, rgba(255, 255, 255, 0.1))" : "transparent",
              color: viewMode === "phases" ? "var(--foreground, #fff)" : "var(--muted)",
              fontWeight: viewMode === "phases" ? 600 : 400,
              boxShadow: viewMode === "phases" ? "0 1px 3px rgba(0,0,0,0.2)" : "none",
            }}
            onClick={() => setViewMode("phases")}
          >
            📌 階段合併簡表 ({mergedPhases.length} 階段)
          </button>
          <button
            type="button"
            className="btn ghost sm"
            style={{
              padding: "5px 12px",
              fontSize: "12px",
              borderRadius: "6px",
              background: viewMode === "months12" ? "var(--surface, rgba(255, 255, 255, 0.1))" : "transparent",
              color: viewMode === "months12" ? "var(--foreground, #fff)" : "var(--muted)",
              fontWeight: viewMode === "months12" ? 600 : 400,
              boxShadow: viewMode === "months12" ? "0 1px 3px rgba(0,0,0,0.2)" : "none",
            }}
            onClick={() => setViewMode("months12")}
          >
            📅 未來 12 個月明細 (1 ~ 12 期)
          </button>
        </div>
      </div>

      {/* KPI Cards Grid */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: "12px",
          marginBottom: "18px",
        }}
      >
        <div
          style={{
            background: "rgba(255, 255, 255, 0.02)",
            border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
            borderRadius: "10px",
            padding: "12px 14px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
            <span style={{ fontSize: "12px", color: "var(--muted)" }}>💳 當前每月還款總額</span>
            {isCurrentAllGrace ? (
              <span
                className="badge"
                style={{
                  fontSize: "10px",
                  background: "rgba(81, 207, 102, 0.15)",
                  color: "var(--income, #51cf66)",
                  border: "none",
                }}
              >
                寬限期純繳息
              </span>
            ) : (
              <span
                className="badge"
                style={{
                  fontSize: "10px",
                  background: "rgba(77, 171, 247, 0.15)",
                  color: "var(--primary, #4dabf7)",
                  border: "none",
                }}
              >
                本息平均攤還
              </span>
            )}
          </div>
          <div style={{ fontSize: "22px", fontWeight: 700, color: "var(--expense, #ff6b6b)" }}>
            {formatTwd(currentMonthlyTotal)}
            <span style={{ fontSize: "12px", fontWeight: 400, color: "var(--muted)", marginLeft: "4px" }}>/ 月</span>
          </div>
          <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "4px" }}>
            {currentPayments.map((cp) => `${cp.loan.name.replace("房貸－", "")}: $${cp.amount.toLocaleString()}`).join(" + ")}
          </div>
        </div>

        <div
          style={{
            background: "rgba(255, 255, 255, 0.02)",
            border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
            borderRadius: "10px",
            padding: "12px 14px",
          }}
        >
          <div style={{ fontSize: "12px", color: "var(--muted)", marginBottom: "4px" }}>📅 下次預計扣款</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "var(--foreground, #fff)" }}>
            {formatTwd(currentMonthlyTotal)}
          </div>
          <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "4px" }}>
            扣款日：<strong style={{ color: "var(--foreground)" }}>{refNextDateStr}</strong>
            {currentPayments[0] ? ` (第 ${currentPayments[0].period} 期)` : ""}
          </div>
        </div>

        <div
          style={{
            background: "rgba(255, 255, 255, 0.02)",
            border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
            borderRadius: "10px",
            padding: "12px 14px",
          }}
        >
          <div style={{ fontSize: "12px", color: "var(--muted)", marginBottom: "4px" }}>🛡️ 寬限期剩餘時間</div>
          {graceRemainingInfo.hasGrace ? (
            <>
              <div style={{ fontSize: "20px", fontWeight: 700, color: "var(--income, #51cf66)" }}>
                {graceRemainingInfo.monthsLeft} 個月
              </div>
              <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "4px" }}>
                至第 {graceRemainingInfo.graceEndPeriod} 期屆滿 · 屆滿後月繳約 {mergedPhases[1] ? formatTwd(mergedPhases[1].monthlyTotal) : "調整"}
              </div>
            </>
          ) : (
            <>
              <div style={{ fontSize: "18px", fontWeight: 600, color: "var(--muted)" }}>無寬限期 / 已屆滿</div>
              <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "4px" }}>持續以本息均攤穩定攤還中</div>
            </>
          )}
        </div>

        <div
          style={{
            background: "rgba(255, 255, 255, 0.02)",
            border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
            borderRadius: "10px",
            padding: "12px 14px",
          }}
        >
          <div style={{ fontSize: "12px", color: "var(--muted)", marginBottom: "4px" }}>🏦 全期預估剩餘總還款</div>
          <div style={{ fontSize: "20px", fontWeight: 700, color: "var(--primary, #4dabf7)" }}>
            {formatTwd(totalRemainingRepayment)}
          </div>
          <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "4px" }}>
            總本金 {formatTwd(totalInitialPrincipal)} · 剩餘 {maxRemainingMonths} 期 (約 {(maxRemainingMonths / 12).toFixed(1)} 年)
          </div>
        </div>
      </div>

      {/* Mode A: Merged Phases Table */}
      {viewMode === "phases" && (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                <th style={{ padding: "8px 10px", width: "16%" }}>期數區間</th>
                <th style={{ padding: "8px 10px", width: "18%" }}>涵蓋時間 / 月數</th>
                <th style={{ padding: "8px 10px", width: "24%" }}>各貸款分項預估</th>
                <th style={{ padding: "8px 10px", width: "14%", textAlign: "right" }}>每月合計應繳</th>
                <th style={{ padding: "8px 10px", width: "14%", textAlign: "right" }}>該階段累計應繳</th>
                <th style={{ padding: "8px 10px", width: "14%" }}>階段說明</th>
              </tr>
            </thead>
            <tbody>
              {mergedPhases.map((phase) => {
                const isCurrent = phase.phaseIndex === 1;
                return (
                  <tr
                    key={phase.phaseIndex}
                    style={{
                      borderBottom: "1px solid var(--border, rgba(255,255,255,0.05))",
                      background: isCurrent ? "rgba(77, 171, 247, 0.04)" : "transparent",
                    }}
                  >
                    <td style={{ padding: "10px 10px", fontWeight: 600 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>{phase.periodRangeLabel}</span>
                        {isCurrent && (
                          <span
                            className="badge"
                            style={{
                              fontSize: "10px",
                              background: "rgba(77, 171, 247, 0.2)",
                              color: "var(--primary, #4dabf7)",
                              border: "none",
                              padding: "1px 6px",
                            }}
                          >
                            當前進行
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: "11px", color: "var(--muted)", fontWeight: 400, marginTop: "2px" }}>
                        階段 {phase.phaseIndex}
                      </div>
                    </td>

                    <td style={{ padding: "10px 10px" }}>
                      <div style={{ fontWeight: 500 }}>
                        {phase.fromYearMonth} ~ {phase.toYearMonth}
                      </div>
                      <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "2px" }}>
                        共 <strong style={{ color: "var(--foreground)" }}>{phase.monthCount}</strong> 個月
                        {phase.monthCount >= 12 && ` (${(phase.monthCount / 12).toFixed(1)} 年)`}
                      </div>
                    </td>

                    <td style={{ padding: "10px 10px" }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                        {phase.breakdown.map((b) => (
                          <div
                            key={b.loanId}
                            style={{
                              fontSize: "12px",
                              display: "flex",
                              justifyContent: "space-between",
                              gap: "8px",
                            }}
                          >
                            <span style={{ color: "var(--muted)" }}>{b.loanName.replace("房貸－", "")}:</span>
                            <span style={{ fontWeight: 500 }}>
                              {formatTwd(b.amount)}
                              {b.isGrace && (
                                <span
                                  style={{
                                    fontSize: "10px",
                                    color: "var(--income, #51cf66)",
                                    marginLeft: "4px",
                                  }}
                                >
                                  (息)
                                </span>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    </td>

                    <td
                      style={{
                        padding: "10px 10px",
                        textAlign: "right",
                        fontWeight: 700,
                        fontSize: "14px",
                        color: phase.allGrace ? "var(--income, #51cf66)" : "var(--expense, #ff6b6b)",
                      }}
                    >
                      {formatTwd(phase.monthlyTotal)}
                      <div style={{ fontSize: "10px", fontWeight: 400, color: "var(--muted)" }}>
                        {phase.allGrace ? "純繳息" : "本息攤還"}
                      </div>
                    </td>

                    <td
                      style={{
                        padding: "10px 10px",
                        textAlign: "right",
                        fontWeight: 600,
                        color: "var(--foreground, #fff)",
                      }}
                    >
                      {formatTwd(phase.phaseTotal)}
                    </td>

                    <td style={{ padding: "10px 10px" }}>
                      <span
                        style={{
                          fontSize: "11px",
                          lineHeight: "1.4",
                          color: phase.allGrace
                            ? "var(--income, #51cf66)"
                            : phase.phaseIndex === 2
                            ? "var(--expense, #ff6b6b)"
                            : "var(--muted)",
                          display: "inline-block",
                        }}
                      >
                        {phase.statusNote}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr
                style={{
                  borderTop: "2px solid var(--border)",
                  background: "rgba(255, 255, 255, 0.02)",
                  fontWeight: 600,
                }}
              >
                <td style={{ padding: "10px 10px" }}>全期剩餘合計</td>
                <td style={{ padding: "10px 10px", color: "var(--muted)" }}>
                  剩餘 {maxRemainingMonths} 期 (約 {(maxRemainingMonths / 12).toFixed(1)} 年)
                </td>
                <td style={{ padding: "10px 10px", color: "var(--muted)" }}>
                  原始本金總額 {formatTwd(totalInitialPrincipal)}
                </td>
                <td style={{ padding: "10px 10px", textAlign: "right", color: "var(--muted)" }}>—</td>
                <td
                  style={{
                    padding: "10px 10px",
                    textAlign: "right",
                    fontSize: "15px",
                    fontWeight: 700,
                    color: "var(--primary, #4dabf7)",
                  }}
                >
                  {formatTwd(totalRemainingRepayment)}
                </td>
                <td style={{ padding: "10px 10px", fontSize: "11px", color: "var(--muted)" }}>
                  預估總利息約 {formatTwd(Math.max(0, totalRemainingRepayment - totalInitialPrincipal))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Mode B: Next 12 Months Breakdown */}
      {viewMode === "months12" && (
        <div style={{ overflowX: "auto" }}>
          <table className="table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left", color: "var(--muted)" }}>
                <th style={{ padding: "8px 10px", width: "15%" }}>扣款月份</th>
                <th style={{ padding: "8px 10px", width: "15%" }}>期數別</th>
                <th style={{ padding: "8px 10px", width: "35%" }}>各筆貸款扣款明細</th>
                <th style={{ padding: "8px 10px", width: "15%", textAlign: "right" }}>當月應繳總額</th>
                <th style={{ padding: "8px 10px", width: "10%", textAlign: "right" }}>累計支出</th>
                <th style={{ padding: "8px 10px", width: "10%" }}>還款狀態</th>
              </tr>
            </thead>
            <tbody>
              {(() => {
                let runningTotal = 0;
                return next12Months.map((m, idx) => {
                  runningTotal += m.totalAmount;
                  const isFirst = idx === 0;
                  return (
                    <tr
                      key={m.offset}
                      style={{
                        borderBottom: "1px solid var(--border, rgba(255,255,255,0.05))",
                        background: isFirst ? "rgba(77, 171, 247, 0.04)" : "transparent",
                      }}
                    >
                      <td style={{ padding: "9px 10px", fontWeight: 600 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                          <span>{m.yearMonth}</span>
                          {isFirst && (
                            <span
                              className="badge"
                              style={{
                                fontSize: "10px",
                                background: "rgba(77, 171, 247, 0.2)",
                                color: "var(--primary, #4dabf7)",
                                border: "none",
                              }}
                            >
                              本月
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "9px 10px", color: "var(--muted)" }}>
                        {m.loanPayments
                          .map((lp) => `第 ${lp.period} 期`)
                          .filter((v, i, a) => a.indexOf(v) === i)
                          .join(" / ")}
                      </td>
                      <td style={{ padding: "9px 10px" }}>
                        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
                          {m.loanPayments.map((lp) => (
                            <span key={lp.loanId} style={{ fontSize: "12px" }}>
                              <span style={{ color: "var(--muted)" }}>{lp.loanName.replace("房貸－", "")}: </span>
                              <strong>{formatTwd(lp.amount)}</strong>
                              {lp.isGrace && (
                                <span style={{ color: "var(--income, #51cf66)", fontSize: "11px", marginLeft: "3px" }}>
                                  (純繳息)
                                </span>
                              )}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td
                        style={{
                          padding: "9px 10px",
                          textAlign: "right",
                          fontWeight: 700,
                          color: m.allGrace ? "var(--income, #51cf66)" : "var(--expense, #ff6b6b)",
                        }}
                      >
                        {formatTwd(m.totalAmount)}
                      </td>
                      <td style={{ padding: "9px 10px", textAlign: "right", color: "var(--foreground, #fff)" }}>
                        {formatTwd(runningTotal)}
                      </td>
                      <td style={{ padding: "9px 10px" }}>
                        {m.allGrace ? (
                          <span
                            className="badge"
                            style={{
                              fontSize: "10px",
                              background: "rgba(81, 207, 102, 0.15)",
                              color: "var(--income, #51cf66)",
                              border: "none",
                            }}
                          >
                            寬限期繳息
                          </span>
                        ) : (
                          <span
                            className="badge"
                            style={{
                              fontSize: "10px",
                              background: "rgba(77, 171, 247, 0.15)",
                              color: "var(--primary, #4dabf7)",
                              border: "none",
                            }}
                          >
                            本息攤還
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                });
              })()}
            </tbody>
            <tfoot>
              <tr
                style={{
                  borderTop: "2px solid var(--border)",
                  background: "rgba(255, 255, 255, 0.02)",
                  fontWeight: 600,
                }}
              >
                <td colSpan={3} style={{ padding: "10px 10px" }}>
                  未來 12 個月預估總還款支出
                </td>
                <td
                  style={{
                    padding: "10px 10px",
                    textAlign: "right",
                    fontSize: "15px",
                    fontWeight: 700,
                    color: "var(--expense, #ff6b6b)",
                  }}
                >
                  {formatTwd(next12Total)}
                </td>
                <td colSpan={2} style={{ padding: "10px 10px", fontSize: "11px", color: "var(--muted)" }}>
                  平均每月 {formatTwd(next12Total / (next12Months.length || 1))}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
