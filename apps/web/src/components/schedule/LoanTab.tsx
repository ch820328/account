"use client";

import { AmountInput } from "@/components/AmountInput";
import { EditableRow } from "@/components/schedule/EditableRow";
import { trpc } from "@/lib/trpc";
import { isLiabilityType } from "@/lib/labels";
import { useEffect, useState, useMemo } from "react";
import { niceConfirm } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { LoanPrepaymentModal } from "./LoanPrepaymentModal";
import { LoanTaxReportModal } from "./LoanTaxReportModal";
import {
  type AdjustmentDraft,
  type LoanRow,
  AdjustmentEditor,
  AmortizationPreview,
  calculateLoanPaymentAmountForPeriod,
  toAdjustmentPayload,
  toGracePeriodTier,
  toTierPayload,
} from "./LoanAmortizationPreview";
import { LoanOverviewSummary } from "./LoanOverviewSummary";

export function LoanTab() {
  const utils = trpc.useUtils();
  const schedules = trpc.loanPayments.list.useQuery();
  const accounts = trpc.accounts.listWithBalances.useQuery();

  const baseRateQuery = trpc.loanPayments.getBaseRate.useQuery();
  const updateBaseRate = trpc.loanPayments.updateBaseRate.useMutation({
    onSuccess: () => {
      baseRateQuery.refetch();
      utils.loanPayments.list.invalidate();
      utils.forecast.projection.invalidate();
    },
  });
  const [localBaseRate, setLocalBaseRate] = useState("1.85");

  useEffect(() => {
    if (baseRateQuery.data !== undefined) {
      setLocalBaseRate(baseRateQuery.data);
    }
  }, [baseRateQuery.data]);

  const [name, setName] = useState("");
  const [openingBalance, setOpeningBalance] = useState("");
  const [sourceAccountId, setSourceAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [dayOfMonth, setDayOfMonth] = useState("1");
  const [firstRunDate, setFirstRunDate] = useState("");
  const [completedPeriods, setCompletedPeriods] = useState("");
  const [totalPeriods, setTotalPeriods] = useState("");
  const [amortizationMethod, setAmortizationMethod] = useState("flat");
  const [rateMargin, setRateMargin] = useState("0");
  const [gracePeriods, setGracePeriods] = useState("");
  const [adjustments, setAdjustments] = useState<AdjustmentDraft[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [prepayTarget, setPrepayTarget] = useState<LoanRow | null>(null);
  const [taxReportOpen, setTaxReportOpen] = useState(false);

  const assetAccounts = (accounts.data ?? []).filter((a) => !isLiabilityType(a.type)) as {
    id: string;
    name: string;
    currency: string;
  }[];
  const liabilityAccounts = (accounts.data ?? []).filter((a) => isLiabilityType(a.type)) as {
    id: string;
    balanceMinor: bigint;
    openingBalanceMinor: bigint;
    excludeFromNetWorth: boolean;
  }[];

  const invalidate = () =>
    Promise.all([
      utils.loanPayments.list.invalidate(),
      utils.accounts.list.invalidate(),
      utils.accounts.listWithBalances.invalidate(),
      utils.netWorth.summary.invalidate(),
      utils.forecast.projection.invalidate(),
    ]);

  const create = trpc.loanPayments.createWithLiability.useMutation();

  const update = trpc.loanPayments.update.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingId(null);
    },
  });
  const setActive = trpc.loanPayments.setActive.useMutation({ onSuccess: invalidate });
  const remove = trpc.loanPayments.delete.useMutation({ onSuccess: invalidate });

  useEffect(() => {
    if (!sourceAccountId && assetAccounts.length) setSourceAccountId(assetAccounts[0]!.id);
  }, [assetAccounts, sourceAccountId]);

  async function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!sourceAccountId) return;
    setError(null);
    setSaving(true);
    try {
      await create.mutateAsync({
        name,
        owedBalance: openingBalance || "0",
        sourceAccountId,
        amount: amortizationMethod === "flat" ? amount : "0",
        dayOfMonth: Number(dayOfMonth),
        firstRunDate: firstRunDate || undefined,
        completedPeriods: completedPeriods ? Number(completedPeriods) : undefined,
        totalPeriods: totalPeriods ? Number(totalPeriods) : undefined,
        excludeFromNetWorth: true,
        tiers: toTierPayload(toGracePeriodTier(gracePeriods), amortizationMethod),
        amortizationMethod,
        rateMargin,
        adjustments: toAdjustmentPayload(adjustments),
        note: note || undefined,
      });
      await invalidate();
      setName("");
      setOpeningBalance("");
      setAmount("");
      setNote("");
      setFirstRunDate("");
      setCompletedPeriods("");
      setTotalPeriods("");
      setRateMargin("0");
      setGracePeriods("");
      setAdjustments([]);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <p className="muted" style={{ margin: "0 0 16px" }}>
        房貸、信貸等每月還款：填目前欠款與每月扣款，系統會自動建立負債並逐月減少欠款。
      </p>

      <div
        className="card"
        style={{
          marginBottom: "16px",
          padding: "12px 16px",
          display: "flex",
          alignItems: "center",
          gap: "16px",
          justifyContent: "space-between",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h4 style={{ margin: 0, fontSize: "14px" }}>🏦 全域機動利率設定（指標利率）</h4>
        </div>
        <div style={{ display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <input
              style={{ width: "80px", textAlign: "right", margin: 0 }}
              value={localBaseRate}
              onChange={(e) => setLocalBaseRate(e.target.value)}
            />
            <span>%</span>
            <button
              type="button"
              className="btn ghost sm"
              style={{ padding: "4px 10px" }}
              onClick={() => updateBaseRate.mutate({ rate: localBaseRate })}
              disabled={updateBaseRate.isPending}
            >
              {updateBaseRate.isPending ? "儲存中…" : "儲存設定"}
            </button>
          </div>
          <button
            type="button"
            className="btn ghost sm"
            style={{ padding: "4px 12px", display: "flex", alignItems: "center", gap: 6 }}
            onClick={() => setTaxReportOpen(true)}
          >
            🧾 房貸利息所得稅報表
          </button>
        </div>
      </div>

      {/* Loan Overview Summary */}
      <LoanOverviewSummary
        schedules={schedules.data}
        liabilityAccounts={liabilityAccounts}
        baseRate={localBaseRate}
      />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginTop: 20,
          marginBottom: 12,
        }}
      >
        <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 600, display: "flex", alignItems: "center", gap: 8 }}>
          <span>📋</span> 房貸 / 貸款計畫列表
          {schedules.data && schedules.data.length > 0 && (
            <span className="badge muted-badge" style={{ fontSize: "11px" }}>
              {schedules.data.length} 筆
            </span>
          )}
        </h3>
        <button
          type="button"
          className="btn ghost sm"
          style={{ fontSize: "12px", display: "flex", alignItems: "center", gap: 4 }}
          onClick={() => setShowCreateForm((prev) => !prev)}
        >
          {showCreateForm ? "收合新增表單 ▲" : "+ 新增房貸 / 貸款計畫 ▼"}
        </button>
      </div>

      {(showCreateForm || !schedules.data || schedules.data.length === 0) && (
        <form className="card" onSubmit={submitCreate} style={{ marginBottom: 16 }}>
          <div className="grid cols-3">
            <label>
              名稱
              <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="房貸" />
            </label>
            <label>
              貸款總金額 (初始餘額)
              <AmountInput required value={openingBalance} onChange={setOpeningBalance} placeholder="8000000" />
            </label>
            <label>
              扣款銀行帳戶
              <select value={sourceAccountId} onChange={(e) => setSourceAccountId(e.target.value)}>
                {assetAccounts.length === 0 && <option value="">請先新增銀行帳戶</option>}
                {assetAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="grid cols-3" style={{ marginTop: 12 }}>
            <label>
              還款方式
              <select value={amortizationMethod} onChange={(e) => setAmortizationMethod(e.target.value)}>
                <option value="flat">每月固定金額</option>
                <option value="equal_principal_interest">本息平均攤還 (機動利率)</option>
                <option value="equal_principal">本金平均攤還 (機動利率)</option>
              </select>
            </label>
            {amortizationMethod === "flat" ? (
              <label>
                每月還款金額 (預設)
                <AmountInput required value={amount} onChange={setAmount} />
              </label>
            ) : (
              <label>
                加碼利率 (額外利率 %)
                <input required value={rateMargin} onChange={(e) => setRateMargin(e.target.value)} placeholder="如 +0.35 或 -0.1" />
              </label>
            )}
            <label>
              每月扣款日
              <input inputMode="numeric" min={1} max={31} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
            </label>
            <label>
              第一期扣款日 (選填，自動推算)
              <input type="date" value={firstRunDate} onChange={(e) => setFirstRunDate(e.target.value)} />
            </label>
          </div>
          <div className="grid cols-3" style={{ marginTop: 12 }}>
            <label>
              已繳期數 (選填)
              <input inputMode="numeric" value={completedPeriods} onChange={(e) => setCompletedPeriods(e.target.value)} placeholder="0" />
            </label>
            <label>
              總期數 (選填，機動利率建議填)
              <input inputMode="numeric" value={totalPeriods} onChange={(e) => setTotalPeriods(e.target.value)} placeholder="420" />
            </label>
          </div>
          <div className="grid cols-3" style={{ marginTop: 12 }}>
            {amortizationMethod !== "flat" && (
              <label>
                寬限期 (期數)
                <input inputMode="numeric" value={gracePeriods} onChange={(e) => setGracePeriods(e.target.value)} placeholder="如 36" />
                <span className="field-label" style={{ marginTop: 4 }}>
                  寬限期內僅繳息不還本
                </span>
              </label>
            )}
            <label>
              備註
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="選填" />
            </label>
          </div>

          {amortizationMethod !== "flat" && (
            <AdjustmentEditor adjustments={adjustments} onChange={setAdjustments} />
          )}
          {amortizationMethod !== "flat" && openingBalance && (
            <AmortizationPreview
              owed={openingBalance}
              totalPeriods={totalPeriods}
              baseRate={localBaseRate}
              rateMargin={rateMargin}
              tiers={toGracePeriodTier(gracePeriods)}
              adjustments={adjustments}
              method={amortizationMethod}
            />
          )}
          <div className="row-inline" style={{ marginTop: 12 }}>
            <button className="btn" type="submit" disabled={saving}>
              {saving ? "建立中…" : "新增房貸/貸款"}
            </button>
            {error && <span className="error-text">{error}</span>}
          </div>
        </form>
      )}

      {schedules.data && schedules.data.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {schedules.data.map((s) => (
            <LoanItem
              key={s.id}
              s={s}
              assetAccounts={assetAccounts}
              liabilityAccounts={liabilityAccounts}
              baseRate={localBaseRate}
              editing={editingId === s.id}
              saving={update.isPending && editingId === s.id}
              onEdit={() => setEditingId(s.id)}
              onClose={() => setEditingId(null)}
              onSave={(patch) => update.mutate({ id: s.id, ...patch })}
              onToggleActive={() => setActive.mutate({ id: s.id, active: !s.active })}
              onPrepay={() => setPrepayTarget(s)}
              onDelete={async () => {
                const ok = await niceConfirm("刪除房貸/貸款", `確定要刪除「${s.name}」計畫嗎？`, "danger");
                if (ok) remove.mutate({ id: s.id });
              }}
            />
          ))}
        </div>
      )}

      {taxReportOpen && <LoanTaxReportModal onClose={() => setTaxReportOpen(false)} />}

      {prepayTarget && (
        <LoanPrepaymentModal
          scheduleId={prepayTarget.id}
          scheduleName={prepayTarget.name}
          currency={prepayTarget.currency}
          currentOwedMinor={(() => {
            const liab = liabilityAccounts.find((a) => a.id === prepayTarget.liabilityAccountId);
            if (!liab) return 0n;
            return liab.balanceMinor < 0n ? -liab.balanceMinor : liab.balanceMinor;
          })()}
          sourceAccountId={prepayTarget.sourceAccountId}
          assetAccounts={assetAccounts}
          onClose={() => setPrepayTarget(null)}
          onSuccess={() => invalidate()}
        />
      )}
    </div>
  );
}

function LoanItem({
  s,
  assetAccounts,
  liabilityAccounts,
  baseRate,
  editing,
  saving,
  onEdit,
  onClose,
  onSave,
  onToggleActive,
  onDelete,
  onPrepay,
}: {
  s: LoanRow & { liabilityAccountId?: string };
  assetAccounts: { id: string; name: string; currency: string }[];
  liabilityAccounts: { id: string; balanceMinor: bigint; openingBalanceMinor: bigint; excludeFromNetWorth: boolean }[];
  baseRate: string;
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onClose: () => void;
  onSave: (patch: {
    name: string;
    amount: string;
    dayOfMonth: number;
    completedPeriods?: number;
    totalPeriods: number | null;
    excludeFromNetWorth?: boolean;
    tiers: ReturnType<typeof toTierPayload>;
    adjustments: { fromPeriod: number; toPeriod?: number; adjustmentRate: string }[];
    note?: string | null;
    amortizationMethod: string;
    rateMargin: string;
    owedBalance?: string;
    sourceAccountId?: string;
  }) => void;
  onToggleActive: () => void;
  onDelete: () => void;
  onPrepay: () => void;
}) {
  const [name, setName] = useState(s.name);
  const [amount, setAmount] = useState(String(Number(s.amountMinor) / 100));
  const [openingBalance, setOpeningBalance] = useState(
    s.liabilityAccountId
      ? String(Number((liabilityAccounts.find((a) => a.id === s.liabilityAccountId)?.openingBalanceMinor ?? 0n) * -1n) / 100)
      : ""
  );
  const [dayOfMonth, setDayOfMonth] = useState(String(s.dayOfMonth));
  const [completedPeriods, setCompletedPeriods] = useState(String(s.completedPeriods));
  const [totalPeriods, setTotalPeriods] = useState(s.totalPeriods != null ? String(s.totalPeriods) : "");
  const [gracePeriods, setGracePeriods] = useState("");
  const [adjustments, setAdjustments] = useState<AdjustmentDraft[]>([]);
  const [note, setNote] = useState(s.note ?? "");
  const [amortizationMethod, setAmortizationMethod] = useState(s.amortizationMethod ?? "flat");
  const [rateMargin, setRateMargin] = useState(s.rateMargin ?? "0");
  const [sourceAccountId, setSourceAccountId] = useState(s.sourceAccountId);

  useEffect(() => {
    if (editing) {
      setName(s.name);
      setAmount(String(Number(s.amountMinor) / 100));
      setDayOfMonth(String(s.dayOfMonth));
      setCompletedPeriods(String(s.completedPeriods));
      setTotalPeriods(s.totalPeriods != null ? String(s.totalPeriods) : "");
      setNote(s.note ?? "");
      setAmortizationMethod(s.amortizationMethod ?? "flat");
      setRateMargin(s.rateMargin ?? "0");
      setSourceAccountId(s.sourceAccountId);
      const graceTier = s.tiers.find((t) => (t as any).isGracePeriod);
      setGracePeriods(graceTier ? String(graceTier.toPeriod) : "");
      setAdjustments(
        (s.adjustments || []).map((a) => ({
          fromPeriod: String(a.fromPeriod),
          toPeriod: a.toPeriod ? String(a.toPeriod) : "",
          adjustmentYards: String(Number(a.adjustmentRate) / 0.25),
        }))
      );
    }
  }, [editing, s]);

  const curPeriod = (s.completedPeriods || 0) + 1;
  const nextPeriod = curPeriod + 1;

  const curPayment = useMemo(() => {
    return calculateLoanPaymentAmountForPeriod({
      schedule: s,
      liabilityAccounts,
      baseRate,
      period: curPeriod,
    });
  }, [s, liabilityAccounts, baseRate, curPeriod]);

  const nextPayment = useMemo(() => {
    return calculateLoanPaymentAmountForPeriod({
      schedule: s,
      liabilityAccounts,
      baseRate,
      period: nextPeriod,
    });
  }, [s, liabilityAccounts, baseRate, nextPeriod]);

  const curAdj = useMemo(() => {
    let adjTotal = 0;
    if (s.adjustments) {
      for (const a of s.adjustments) {
        if (curPeriod >= a.fromPeriod && (!a.toPeriod || curPeriod <= a.toPeriod)) {
          adjTotal += Number(a.adjustmentRate);
        }
      }
    }
    return adjTotal;
  }, [s.adjustments, curPeriod]);

  const effectiveRate = Number(baseRate) + Number(s.rateMargin || 0) + curAdj;

  const progress = s.totalPeriods != null ? ` · 已繳 ${s.completedPeriods}/${s.totalPeriods} 期` : "";

  let methodLabel = "固定金額";
  if (s.amortizationMethod === "equal_principal_interest" || s.amortizationMethod === "equal_principal") {
    const typeName = s.amortizationMethod === "equal_principal_interest" ? "本息攤還" : "本金攤還";
    const rateDisplay = `${effectiveRate.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}%`;
    if (curAdj !== 0) {
      const yards = (curAdj / 0.25).toFixed(1).replace(/\.0$/, "");
      const adjDesc = curAdj < 0 ? `青安補貼 ${curAdj}% (${yards}碼)` : `調整 +${curAdj}% (${yards}碼)`;
      methodLabel = `${typeName} · 利率 ${rateDisplay} (${adjDesc})`;
    } else {
      const margin = Number(s.rateMargin || 0);
      const marginDesc = margin !== 0 ? `加碼 ${margin > 0 ? "+" : ""}${margin}%` : "依指標利率";
      methodLabel = `${typeName} · 利率 ${rateDisplay} (${marginDesc})`;
    }
  }

  const secondaryLabel = `每月 · 下次 ${s.nextRunDate?.slice(0, 7)}${progress} · ${methodLabel}`;

  return (
    <EditableRow
      editing={editing}
      onEdit={onEdit}
      onClose={onClose}
      onDelete={onDelete}
      active={s.active}
      onToggleActive={onToggleActive}
      primary={
        <>
          {s.name}
          {!s.active && <span className="badge muted-badge">已暫停</span>}
        </>
      }
      secondary={secondaryLabel}
      right={
        <div style={{ textAlign: "right", display: "flex", flexDirection: "column", gap: 3, alignItems: "flex-end" }}>
          <div style={{ fontSize: "13px", fontWeight: "bold", color: "var(--expense)" }}>
            本期 (第 {curPeriod} 期): {curPayment.amount > 0 ? fmt(BigInt(Math.round(curPayment.amount * 100)), s.currency) : "計算中"}
            {curPayment.isGrace && (
              <span className="badge" style={{ marginLeft: 6, fontSize: "10px", background: "rgba(81,207,102,0.15)", color: "var(--income)", border: "none" }}>
                寬限期
              </span>
            )}
          </div>
          <div style={{ fontSize: "12px", color: "var(--muted)", display: "flex", alignItems: "center", gap: 4 }}>
            <span>
              下期 (第 {nextPeriod} 期): {nextPayment.amount > 0 ? fmt(BigInt(Math.round(nextPayment.amount * 100)), s.currency) : "計算中"}
            </span>
            {curPayment.isGrace && !nextPayment.isGrace && (
              <span className="badge" style={{ fontSize: "10px", background: "rgba(255,107,107,0.15)", color: "var(--expense)", border: "none" }}>
                ⚠️ 寬限期結束切換本息
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn ghost sm"
            style={{ fontSize: "11px", padding: "2px 8px", marginTop: 4, display: "flex", alignItems: "center", gap: 4 }}
            onClick={(e) => {
              e.stopPropagation();
              onPrepay();
            }}
          >
            💰 提前還本試算
          </button>
        </div>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave({
            name,
            amount: amortizationMethod === "flat" ? amount : "0",
            owedBalance: openingBalance || undefined,
            dayOfMonth: Number(dayOfMonth),
            completedPeriods: completedPeriods ? Number(completedPeriods) : 0,
            totalPeriods: totalPeriods ? Number(totalPeriods) : null,
            excludeFromNetWorth: true,
            tiers: toTierPayload(toGracePeriodTier(gracePeriods), amortizationMethod),
            adjustments: toAdjustmentPayload(adjustments),
            amortizationMethod,
            rateMargin,
            note: note || null,
            sourceAccountId,
          });
        }}
      >
        <div className="grid cols-3">
          <label>
            名稱
            <input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            還款方式
            <select value={amortizationMethod} onChange={(e) => setAmortizationMethod(e.target.value)}>
              <option value="flat">每月固定金額</option>
              <option value="equal_principal_interest">本息平均攤還 (機動利率)</option>
              <option value="equal_principal">本金平均攤還 (機動利率)</option>
            </select>
          </label>
          {amortizationMethod === "flat" ? (
            <label>
              每月還款金額 (預設)
              <AmountInput required value={amount} onChange={setAmount} />
            </label>
          ) : (
            <label>
              加碼利率 (額外利率 %)
              <input required value={rateMargin} onChange={(e) => setRateMargin(e.target.value)} placeholder="如 +0.35 或 -0.1" />
            </label>
          )}
        </div>
        <div className="grid cols-3" style={{ marginTop: 12 }}>
          <label>
            貸款總金額 (初始餘額)
            <AmountInput required value={openingBalance} onChange={setOpeningBalance} />
          </label>
          <label>
            扣款銀行帳戶
            <select value={sourceAccountId} onChange={(e) => setSourceAccountId(e.target.value)}>
              {assetAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </label>
          <label>
            每月扣款日
            <input inputMode="numeric" min={1} max={31} value={dayOfMonth} onChange={(e) => setDayOfMonth(e.target.value)} />
          </label>
        </div>
        <div className="grid cols-3" style={{ marginTop: 12 }}>
          <label>
            已繳期數
            <input inputMode="numeric" value={completedPeriods} onChange={(e) => setCompletedPeriods(e.target.value)} />
          </label>
          <label>
            總期數
            <input inputMode="numeric" value={totalPeriods} onChange={(e) => setTotalPeriods(e.target.value)} />
          </label>
        </div>
        <div className="grid cols-3" style={{ marginTop: 12 }}>
          {amortizationMethod !== "flat" && (
            <label>
              寬限期 (期數)
              <input inputMode="numeric" placeholder="例如: 36" value={gracePeriods} onChange={(e) => setGracePeriods(e.target.value)} />
              <span className="field-label" style={{ marginTop: 4 }}>
                寬限期內僅繳息不還本
              </span>
            </label>
          )}
          <label>
            備註
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {amortizationMethod !== "flat" && (
          <AdjustmentEditor adjustments={adjustments} onChange={setAdjustments} />
        )}
        {editing && amortizationMethod !== "flat" && (
          <AmortizationPreview
            owed={
              openingBalance ||
              String(Number((liabilityAccounts.find((a) => a.id === s.liabilityAccountId)?.openingBalanceMinor ?? 0n) * -1n) / 100)
            }
            totalPeriods={totalPeriods}
            baseRate={baseRate}
            rateMargin={rateMargin}
            tiers={toGracePeriodTier(gracePeriods)}
            adjustments={adjustments}
            method={amortizationMethod}
          />
        )}
        <div className="row-inline" style={{ marginTop: 12 }}>
          <button className="btn sm" type="submit" disabled={saving}>
            {saving ? "儲存中…" : "儲存"}
          </button>
        </div>
      </form>
    </EditableRow>
  );
}
