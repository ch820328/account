"use client";

import { AmountInput } from "@/components/AmountInput";

export type AdjustmentDraft = { fromPeriod: string; toPeriod?: string; adjustmentYards: string };

export type TierDraft = { fromPeriod: string; toPeriod: string; amount: string; rateMargin?: string; isGracePeriod?: boolean };

export type LoanRow = {
  id: string;
  name: string;
  amountMinor: bigint;
  currency: string;
  dayOfMonth: number;
  nextRunDate: string;
  completedPeriods: number;
  totalPeriods: number | null;
  note: string | null;
  active: boolean;
  amortizationMethod: string;
  rateMargin: string;
  liabilityAccountId: string;
  sourceAccountId: string;
  tiers: { id: string; fromPeriod: number; toPeriod: number; amountMinor: bigint; rateMargin: string | null; isGracePeriod?: boolean }[];
  adjustments: { id: string; fromPeriod: number; toPeriod: number | null; adjustmentRate: string }[];
};

export function toGracePeriodTier(gracePeriods: string): TierDraft[] {
  const p = Number(gracePeriods);
  if (!p || isNaN(p) || p <= 0) return [];
  return [
    {
      fromPeriod: "1",
      toPeriod: String(p),
      amount: "0",
      rateMargin: undefined,
      isGracePeriod: true,
    },
  ];
}

export function toTierPayload(tiers: TierDraft[], amortizationMethod: string) {
  const isFlat = amortizationMethod === "flat";
  return tiers
    .filter((t) => t.fromPeriod && t.toPeriod && (isFlat ? t.amount : t.rateMargin || t.isGracePeriod))
    .map((t) => ({
      fromPeriod: Number(t.fromPeriod),
      toPeriod: Number(t.toPeriod),
      amount: isFlat ? t.amount : "0",
      rateMargin: isFlat ? undefined : t.rateMargin || "0",
      isGracePeriod: t.isGracePeriod,
    }));
}

export function toAdjustmentPayload(adjustments: AdjustmentDraft[]) {
  return adjustments
    .filter((a) => a.fromPeriod && a.adjustmentYards)
    .map((a) => ({
      fromPeriod: Number(a.fromPeriod),
      toPeriod: a.toPeriod ? Number(a.toPeriod) : undefined,
      adjustmentRate: String(Number(a.adjustmentYards) * 0.25),
    }));
}

export function formatTwd(amount: number): string {
  return "NT$ " + Math.round(amount).toLocaleString("en-US");
}

export function calculateLoanPaymentAmountForPeriod({
  schedule,
  liabilityAccounts,
  baseRate,
  period,
}: {
  schedule: LoanRow & { liabilityAccountId?: string };
  liabilityAccounts: { id: string; balanceMinor: bigint; openingBalanceMinor: bigint }[];
  baseRate: string;
  period: number;
}): { amount: number; isGrace: boolean } {
  if (schedule.amortizationMethod === "flat") {
    return { amount: Number(schedule.amountMinor) / 100, isGrace: false };
  }

  const liabAcc = liabilityAccounts.find((a) => a.id === schedule.liabilityAccountId);
  const initialPrincipal = liabAcc
    ? Math.abs(Number(liabAcc.openingBalanceMinor) / 100)
    : Math.abs(Number(schedule.amountMinor) / 100);

  const totalN = schedule.totalPeriods || 480;
  if (!initialPrincipal || totalN <= 0) {
    return { amount: 0, isGrace: false };
  }

  const graceTier = schedule.tiers.find((t) => (t as any).isGracePeriod);
  const graceUntilPeriod = graceTier ? graceTier.toPeriod : 0;
  const isGrace = period <= graceUntilPeriod;

  const margin = Number(schedule.rateMargin) || 0;
  let adjTotal = 0;
  if (schedule.adjustments) {
    for (const a of schedule.adjustments) {
      if (period >= a.fromPeriod && (!a.toPeriod || period <= a.toPeriod)) {
        adjTotal += Number(a.adjustmentRate);
      }
    }
  }

  const R = Number(baseRate) + margin + adjTotal;
  const r = R / 100 / 12;

  if (isGrace) {
    return { amount: Math.round(initialPrincipal * r), isGrace: true };
  }

  const remainingN = totalN - graceUntilPeriod;
  if (schedule.amortizationMethod === "equal_principal_interest") {
    if (r === 0) return { amount: Math.round(initialPrincipal / remainingN), isGrace: false };
    const compound = Math.pow(1 + r, remainingN);
    const pmt = Math.round((initialPrincipal * r * compound) / (compound - 1));
    return { amount: pmt, isGrace: false };
  } else {
    const principalPortion = initialPrincipal / remainingN;
    const interestPortion = initialPrincipal * r;
    return { amount: Math.round(principalPortion + interestPortion), isGrace: false };
  }
}

export function AdjustmentEditor({
  adjustments,
  onChange,
}: {
  adjustments: AdjustmentDraft[];
  onChange: (t: AdjustmentDraft[]) => void;
}) {
  return (
    <div style={{ marginTop: 12 }}>
      <span className="field-label">升降息紀錄（增減利率）— 1 碼 = 0.25% (半碼 = 0.125%)</span>
      {adjustments.map((a, i) => (
        <div className="tier-row" key={i}>
          <span className="muted">第</span>
          <input
            inputMode="numeric"
            placeholder="起"
            style={{ width: "50px" }}
            value={a.fromPeriod}
            onChange={(e) => onChange(adjustments.map((x, j) => (j === i ? { ...x, fromPeriod: e.target.value } : x)))}
          />
          <span className="muted">到</span>
          <input
            inputMode="numeric"
            placeholder="迄(選)"
            style={{ width: "60px" }}
            value={a.toPeriod || ""}
            onChange={(e) => onChange(adjustments.map((x, j) => (j === i ? { ...x, toPeriod: e.target.value } : x)))}
          />
          <span className="muted">期，調整：</span>
          <AmountInput
            placeholder="+1 / -0.5"
            style={{ width: "70px" }}
            value={a.adjustmentYards}
            onChange={(val) => onChange(adjustments.map((x, j) => (j === i ? { ...x, adjustmentYards: val } : x)))}
          />
          <span className="muted">碼</span>
          <span className="muted" style={{ fontSize: "12px" }}>
            (即 {a.adjustmentYards && !isNaN(Number(a.adjustmentYards)) ? (Number(a.adjustmentYards) * 0.25).toFixed(3) : 0}%)
          </span>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => onChange(adjustments.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn ghost sm"
        onClick={() => onChange([...adjustments, { fromPeriod: "", toPeriod: "", adjustmentYards: "" }])}
      >
        + 新增升降息
      </button>
    </div>
  );
}

export function AmortizationPreview({
  owed,
  totalPeriods,
  baseRate,
  rateMargin,
  tiers,
  adjustments,
  method,
}: {
  owed: string;
  totalPeriods: string;
  baseRate: string;
  rateMargin: string;
  tiers: TierDraft[];
  adjustments: AdjustmentDraft[];
  method: string;
}) {
  if (method === "flat" || !owed || !totalPeriods || !baseRate || !rateMargin) return null;
  const P = Number(owed.replace(/,/g, ""));
  const N = Number(totalPeriods);
  if (isNaN(P) || isNaN(N) || N <= 0) return null;

  const getTier = (period: number) => {
    if (tiers.length > 0) {
      const grace = tiers[0];
      if (grace && grace.isGracePeriod && period >= Number(grace.fromPeriod) && period <= Number(grace.toPeriod)) {
        return grace;
      }
    }
    return undefined;
  };

  const getAdjustment = (period: number) => {
    let total = 0;
    for (const a of adjustments) {
      if (a.fromPeriod && a.adjustmentYards) {
        if (period >= Number(a.fromPeriod) && (!a.toPeriod || period <= Number(a.toPeriod))) {
          total += Number(a.adjustmentYards) * 0.25;
        }
      }
    }
    return total;
  };

  const rows = [];
  let currentOwed = P;
  let totalPaymentAmount = 0;

  const keyPeriods = new Set([1, N]);
  tiers.forEach((t) => {
    if (t.fromPeriod) keyPeriods.add(Number(t.fromPeriod));
    if (t.toPeriod) keyPeriods.add(Number(t.toPeriod) + 1);
  });
  adjustments.forEach((a) => {
    if (a.fromPeriod) keyPeriods.add(Number(a.fromPeriod));
    if (a.toPeriod) keyPeriods.add(Number(a.toPeriod) + 1);
  });

  for (let p = 1; p <= N; p++) {
    const tier = getTier(p);
    const margin = tier?.rateMargin ? Number(tier.rateMargin) : Number(rateMargin);
    const isGracePeriod = tier?.isGracePeriod ?? false;
    const adj = getAdjustment(p);
    const R = Number(baseRate) + margin + adj;
    const r = R / 100 / 12;

    const interest = Math.round(currentOwed * r);
    let principal = 0;
    let payment = 0;

    if (isGracePeriod) {
      principal = 0;
      payment = interest;
    } else {
      const remainingN = N - p + 1;
      if (method === "equal_principal_interest") {
        if (r === 0) {
          payment = Math.round(currentOwed / remainingN);
        } else {
          const compound = Math.pow(1 + r, remainingN);
          payment = Math.round((currentOwed * r * compound) / (compound - 1));
        }
        principal = payment - interest;
      } else {
        principal = Math.round(currentOwed / remainingN);
        payment = principal + interest;
      }
    }

    if (keyPeriods.has(p)) {
      rows.push({
        period: p,
        rate: R.toFixed(3),
        isGracePeriod,
        payment,
        principal,
        interest,
        balance: currentOwed - principal,
      });
    }
    currentOwed -= principal;
    totalPaymentAmount += payment;
  }

  return (
    <div
      className="card"
      style={{
        marginTop: 16,
        padding: "14px 16px",
        backgroundColor: "var(--surface-2)",
        borderLeft: "4px solid var(--primary)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
        <h4 style={{ margin: 0, fontSize: "15px", fontWeight: "bold" }}>📊 台灣標準房貸試算 (本息平均攤還法)</h4>
        <span style={{ fontSize: "13px", color: "var(--muted)" }}>
          預期總繳金額：<strong style={{ color: "var(--text)", fontSize: "14px" }}>{totalPaymentAmount.toLocaleString()}</strong>
        </span>
      </div>
      <div className="muted" style={{ fontSize: "11px", marginBottom: 12, lineHeight: 1.5 }}>
        核心公式：每月應付本息金額 ＝ 貸款本金 × {`{[(1 ＋ 月利率)^月數 × 月利率] ÷ [(1 ＋ 月利率)^月數 － 1]}`} <br />
        寬限期只繳利息：尚未清償本金 × 月利率 (年利率 ÷ 12)
      </div>
      <table style={{ width: "100%", fontSize: "13px", textAlign: "right", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid var(--border)" }}>
            <th style={{ textAlign: "center", padding: "4px 8px" }}>期數</th>
            <th style={{ padding: "4px 8px" }}>適用利率</th>
            <th style={{ padding: "4px 8px" }}>應繳金額</th>
            <th style={{ padding: "4px 8px" }}>本金</th>
            <th style={{ padding: "4px 8px" }}>利息</th>
            <th style={{ padding: "4px 8px" }}>剩餘本金</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => (
            <tr key={idx} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
              <td style={{ textAlign: "center", padding: "6px 8px" }}>第 {r.period} 期</td>
              <td style={{ padding: "6px 8px" }}>
                {r.rate}% {r.isGracePeriod && <span className="muted">(寬)</span>}
              </td>
              <td style={{ padding: "6px 8px", fontWeight: "bold", color: "var(--primary)" }}>{r.payment.toLocaleString()}</td>
              <td style={{ padding: "6px 8px" }}>{r.principal.toLocaleString()}</td>
              <td style={{ padding: "6px 8px" }}>{r.interest.toLocaleString()}</td>
              <td style={{ padding: "6px 8px" }}>{Math.max(0, r.balance).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
