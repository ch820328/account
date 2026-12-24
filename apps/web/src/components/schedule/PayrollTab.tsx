"use client";

import { Amount } from "@/components/Amount";
import { SkeletonList } from "@/components/Skeleton";
import { EditableRow } from "@/components/schedule/EditableRow";
import { AmountInput } from "@/components/AmountInput";
import { trpc } from "@/lib/trpc";
import { useEffect, useMemo, useState } from "react";
import { niceConfirm } from "@/lib/confirm";
import { computeHireDateProration } from "@acc/core/rsu-math";

type LineDraft = {
  /** Stable client-side key so reordering preserves focus and animations */
  uid: string;
  name: string;
  kind: "earning" | "deduction";
  amount: string;
  taxExempt: boolean;
};

let uidCounter = 1;
function nextUid(): string {
  uidCounter += 1;
  return `pl_${uidCounter}`;
}

const DEFAULT_LINES: LineDraft[] = [
  { uid: "def_1", name: "基本薪資", kind: "earning", amount: "", taxExempt: false },
  { uid: "def_2", name: "伙食津貼", kind: "earning", amount: "", taxExempt: true },
  { uid: "def_3", name: "勞保費", kind: "deduction", amount: "", taxExempt: false },
  { uid: "def_4", name: "健保費", kind: "deduction", amount: "", taxExempt: false },
  { uid: "def_5", name: "代扣所得稅", kind: "deduction", amount: "", taxExempt: false },
  { uid: "def_6", name: "自提退休金", kind: "deduction", amount: "", taxExempt: true },
];

function parseAmount(s: string): number {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function previewTotals(lines: LineDraft[]) {
  let earn = 0;
  let ded = 0;
  let taxExempt = 0;
  for (const l of lines) {
    const val = parseAmount(l.amount);
    if (l.kind === "earning") earn += val;
    else ded += val;
    if (l.taxExempt) taxExempt += val;
  }
  const taxable = Math.max(0, earn - taxExempt);
  return { earn, ded, net: earn - ded, taxExempt, taxable };
}

interface PayrollFormValues {
  name: string;
  depositAccountId: string;
  dayOfMonth: string;
  lines: LineDraft[];
}

function PayrollForm({
  accounts,
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  accounts: { id: string; name: string; currency: string }[];
  initial: PayrollFormValues;
  submitLabel: string;
  pending: boolean;
  error: string | null;
  onSubmit: (values: {
    name: string;
    depositAccountId: string;
    dayOfMonth: number;
    lines: { name: string; kind: "earning" | "deduction"; amount: string; taxExempt: boolean }[];
  }) => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [depositAccountId, setDepositAccountId] = useState(initial.depositAccountId);
  const [dayOfMonth, setDayOfMonth] = useState(initial.dayOfMonth);
  const [lines, setLines] = useState<LineDraft[]>(initial.lines);
  const [draggedUid, setDraggedUid] = useState<string | null>(null);
  const [dragOverUid, setDragOverUid] = useState<string | null>(null);

  const totals = useMemo(() => previewTotals(lines), [lines]);

  useEffect(() => {
    if (!depositAccountId && accounts.length) setDepositAccountId(accounts[0]!.id);
  }, [accounts, depositAccountId]);

  const moveLineInKind = (kind: "earning" | "deduction", uid: string, delta: -1 | 1) => {
    setLines((prev) => {
      const sameKind = prev.filter((l) => l.kind === kind);
      const otherKind = prev.filter((l) => l.kind !== kind);
      const pos = sameKind.findIndex((l) => l.uid === uid);
      const target = pos + delta;
      if (pos < 0 || target < 0 || target >= sameKind.length) return prev;
      const reordered = [...sameKind];
      const [moved] = reordered.splice(pos, 1);
      reordered.splice(target, 0, moved!);
      return kind === "earning" ? [...reordered, ...otherKind] : [...otherKind, ...reordered];
    });
  };

  const dropLineOnTarget = (kind: "earning" | "deduction", sourceUid: string, targetUid: string) => {
    if (!sourceUid || sourceUid === targetUid) return;
    setLines((prev) => {
      const sameKind = prev.filter((l) => l.kind === kind);
      const otherKind = prev.filter((l) => l.kind !== kind);
      const fromIdx = sameKind.findIndex((l) => l.uid === sourceUid);
      const toIdx = sameKind.findIndex((l) => l.uid === targetUid);
      if (fromIdx < 0 || toIdx < 0) return prev;
      const reordered = [...sameKind];
      const [moved] = reordered.splice(fromIdx, 1);
      reordered.splice(toIdx, 0, moved!);
      return kind === "earning" ? [...reordered, ...otherKind] : [...otherKind, ...reordered];
    });
  };

  const earningLines = lines.filter((l) => l.kind === "earning");
  const deductionLines = lines.filter((l) => l.kind === "deduction");

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!depositAccountId) return;
        const ordered = [...earningLines, ...deductionLines];
        const validLines = ordered
          .filter((l) => l.name.trim() && l.amount.trim() !== "")
          .map((l) => ({
            name: l.name.trim(),
            kind: l.kind,
            amount: l.amount.trim(),
            taxExempt: l.taxExempt,
          }));
        onSubmit({
          name,
          depositAccountId,
          dayOfMonth: Number(dayOfMonth),
          lines:
            validLines.length > 0
              ? validLines
              : ordered
                  .filter((l) => l.name.trim())
                  .map((l) => ({
                    name: l.name.trim(),
                    kind: l.kind,
                    amount: l.amount.trim() || "0",
                    taxExempt: l.taxExempt,
                  })),
        });
      }}
    >
      <div className="grid cols-3">
        <label>
          名稱
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          入帳帳戶
          <select value={depositAccountId} onChange={(e) => setDepositAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.currency})
              </option>
            ))}
          </select>
        </label>
        <label>
          每月入帳日
          <input
            inputMode="numeric"
            min={1}
            max={31}
            value={dayOfMonth}
            onChange={(e) => setDayOfMonth(e.target.value)}
          />
        </label>
      </div>

      <div className="payroll-grid">
        <div>
          <div
            className="section-title"
            style={{ marginTop: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}
          >
            <span>收入項目</span>
            <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
              可拖曳或點 ↑↓ 排序 · 點「免稅」不計入應稅薪資
            </span>
          </div>
          {earningLines.map((line, pos) => (
            <PayrollLineRow
              key={line.uid}
              line={line}
              canMoveUp={pos > 0}
              canMoveDown={pos < earningLines.length - 1}
              isDragging={draggedUid === line.uid}
              isDragOver={dragOverUid === line.uid && draggedUid !== line.uid}
              onMoveUp={() => moveLineInKind("earning", line.uid, -1)}
              onMoveDown={() => moveLineInKind("earning", line.uid, 1)}
              onDragStart={() => setDraggedUid(line.uid)}
              onDragOver={() => {
                if (draggedUid && earningLines.some((x) => x.uid === draggedUid)) {
                  setDragOverUid(line.uid);
                }
              }}
              onDragEnd={() => {
                setDraggedUid(null);
                setDragOverUid(null);
              }}
              onDrop={() => {
                if (draggedUid) dropLineOnTarget("earning", draggedUid, line.uid);
                setDraggedUid(null);
                setDragOverUid(null);
              }}
              onChange={(l) => setLines((prev) => prev.map((x) => (x.uid === line.uid ? l : x)))}
              onRemove={() => setLines((prev) => prev.filter((x) => x.uid !== line.uid))}
            />
          ))}
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              setLines((prev) => [
                ...prev,
                { uid: nextUid(), name: "", kind: "earning", amount: "", taxExempt: false },
              ])
            }
          >
            + 收入
          </button>
        </div>
        <div>
          <div
            className="section-title"
            style={{ marginTop: 8, display: "flex", justifyContent: "space-between", alignItems: "center" }}
          >
            <span>扣款項目</span>
            <span className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
              如勞退自提 6% 可標記「免稅」
            </span>
          </div>
          {deductionLines.map((line, pos) => (
            <PayrollLineRow
              key={line.uid}
              line={line}
              canMoveUp={pos > 0}
              canMoveDown={pos < deductionLines.length - 1}
              isDragging={draggedUid === line.uid}
              isDragOver={dragOverUid === line.uid && draggedUid !== line.uid}
              onMoveUp={() => moveLineInKind("deduction", line.uid, -1)}
              onMoveDown={() => moveLineInKind("deduction", line.uid, 1)}
              onDragStart={() => setDraggedUid(line.uid)}
              onDragOver={() => {
                if (draggedUid && deductionLines.some((x) => x.uid === draggedUid)) {
                  setDragOverUid(line.uid);
                }
              }}
              onDragEnd={() => {
                setDraggedUid(null);
                setDragOverUid(null);
              }}
              onDrop={() => {
                if (draggedUid) dropLineOnTarget("deduction", draggedUid, line.uid);
                setDraggedUid(null);
                setDragOverUid(null);
              }}
              onChange={(l) => setLines((prev) => prev.map((x) => (x.uid === line.uid ? l : x)))}
              onRemove={() => setLines((prev) => prev.filter((x) => x.uid !== line.uid))}
            />
          ))}
          <button
            type="button"
            className="btn ghost"
            onClick={() =>
              setLines((prev) => [
                ...prev,
                { uid: nextUid(), name: "", kind: "deduction", amount: "", taxExempt: false },
              ])
            }
          >
            + 扣款
          </button>
        </div>
      </div>

      <div className="card" style={{ background: "var(--surface-2)", marginTop: 10 }}>
        <div
          className="row-inline"
          style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "8px 16px" }}
        >
          <span className="income">收入 ${totals.earn.toLocaleString()}</span>
          <span className="expense">扣款 ${totals.ded.toLocaleString()}</span>
          <span className="primary" style={{ fontWeight: 700 }}>
            實領 ${totals.net.toLocaleString()}
          </span>
          <span style={{ color: "#6ee7b7", fontSize: 13 }}>
            免稅排除 ${totals.taxExempt.toLocaleString()}
          </span>
          <span style={{ color: "#cbd5e1", fontSize: 13 }}>
            月應稅薪資 <strong>${totals.taxable.toLocaleString()}</strong>
          </span>
        </div>
        <div className="muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.5 }}>
          「免稅」僅指不計入扣繳憑單之薪資所得（如勞退自提 6% 月上限 $9,000、伙食費 ≤ $3,000、合規加班費）。員工自付之健保費與勞保費屬於報稅階段的「列舉扣除額」（2026/115 年度起勞保比照健保皆無上限全額列舉、不占商業保險每人 $24,000 額度），於此處維持「應稅」即可。
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      <div className="row-inline">
        <button className="btn" type="submit" disabled={pending}>
          {pending ? "儲存中…" : submitLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            取消
          </button>
        )}
      </div>
    </form>
  );
}

type ProfileRow = {
  id: string;
  name: string;
  depositAccountId: string;
  dayOfMonth: number;
  nextRunDate: string;
  currency: string;
  active: boolean;
  totals: { earningsMinor: bigint; deductionsMinor: bigint; netMinor: bigint };
  lines: { id: string; name: string; kind: string; amountMinor: bigint; taxExempt?: boolean }[];
};

export function PayrollTab() {
  const utils = trpc.useUtils();
  const profiles = trpc.payroll.list.useQuery();
  const history = trpc.payroll.history.useQuery();
  const accounts = trpc.accounts.list.useQuery();
  const assumptions = trpc.budgets.getCompensationAssumptions.useQuery();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [createKey, setCreateKey] = useState(0);

  const invalidate = () =>
    Promise.all([
      utils.payroll.list.invalidate(),
      utils.payroll.history.invalidate(),
      utils.budgets.list.invalidate(),
      utils.budgets.getCompensationAssumptions.invalidate(),
      utils.annualBudgets.list.invalidate(),
    ]);

  const create = trpc.payroll.create.useMutation({
    onSuccess: async () => {
      await invalidate();
      setCreateError(null);
      setCreateKey((k) => k + 1);
      setShowCreateForm(false);
    },
    onError: (e) => setCreateError(e.message),
  });

  const update = trpc.payroll.update.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingId(null);
      setEditError(null);
    },
    onError: (e) => setEditError(e.message),
  });

  const setActive = trpc.payroll.setActive.useMutation({ onSuccess: invalidate });
  const remove = trpc.payroll.delete.useMutation({ onSuccess: invalidate });

  const accountOptions = accounts.data ?? [];
  const profileList = (profiles.data as ProfileRow[] | undefined) ?? [];
  const activeProfile = profileList.find((p) => p.active) ?? profileList[0];
  const historyList = history.data ?? [];
  const totalHistoryNetMinor = historyList.reduce((sum, h) => sum + h.amountMinor, 0n);
  const payslipPdfCount = historyList.filter((h) => h.hasPayslipPdf).length;

  const savedRaisePct = assumptions.data?.annualRaisePct ?? 0;
  const savedRaiseMonth = assumptions.data?.raiseMonth ?? 3;
  const savedBonusRatePct = assumptions.data?.bonusRatePct ?? 15;
  const savedBonusMonth = assumptions.data?.bonusMonth ?? 3;
  const savedHireDate = assumptions.data?.hireDate ?? null;
  const savedPerfCutoff = assumptions.data?.perfCutoffMmdd ?? "12-31";

  // Live 5-year salary + bonus projection computed from top-level compensation settings
  const raisePreviewYears = useMemo(() => {
    if (!activeProfile) return [];
    const baseYear = new Date().getFullYear();
    const monthlyGross = Number(activeProfile.totals.earningsMinor) / 100;
    const monthlyNet = Number(activeProfile.totals.netMinor) / 100;
    const baseSalaryLine = activeProfile.lines
      .filter(
        (l) =>
          l.kind === "earning" &&
          (l.name.includes("基本薪資") || l.name.includes("本薪") || l.name.includes("月薪")),
      )
      .reduce((s, l) => s + Number(l.amountMinor) / 100, 0);
    const baseSalary = baseSalaryLine > 0 ? baseSalaryLine : monthlyGross;
    const fixedAllowances = Math.max(0, monthlyGross - baseSalary);
    const r = savedRaisePct / 100;
    const preMonths = Math.max(0, Math.min(11, savedRaiseMonth - 1));
    const postMonths = 12 - preMonths;

    let cumFactor = 1;
    return [0, 1, 2, 3, 4].map((k) => {
      const year = baseYear + k;
      const proration = computeHireDateProration(savedHireDate, year, savedPerfCutoff);
      if (k === 0 || r <= 0) {
        const annualGross = Math.round(monthlyGross * 12);
        const bonusAmt = Math.round(annualGross * (savedBonusRatePct / 100) * proration.factor);
        return {
          year,
          effectiveYearRaisePct: 0,
          raiseProrated: false,
          bonusProrationFactor: proration.factor,
          postRaiseMonthlyGross: Math.round(monthlyGross),
          postRaiseMonthlyNet: Math.round(monthlyNet),
          annualNet: Math.round(monthlyNet * 12),
          bonusAmt,
        };
      }
      const prevFactor = cumFactor;
      const yrRate = r * proration.factor;
      cumFactor = prevFactor * (1 + yrRate);

      const prevGross = Math.round(baseSalary * prevFactor) + fixedAllowances;
      const postGross = Math.round(baseSalary * cumFactor) + fixedAllowances;
      const prevInc = Math.max(0, prevGross - monthlyGross);
      const postInc = Math.max(0, postGross - monthlyGross);
      // Estimate marginal take-home retention by annual income bracket instead of hardcoded 95% (T4-4)
      const estAnnualGross = postGross * 12;
      const marginalTaxRate =
        estAnnualGross > 5_000_000
          ? 0.40
          : estAnnualGross > 2_660_000
            ? 0.30
            : estAnnualGross > 1_330_000
              ? 0.20
              : estAnnualGross > 590_000
                ? 0.12
                : 0.05;
      const raiseNetFactor = 1 - marginalTaxRate;
      const prevNet = monthlyNet + prevInc * raiseNetFactor;
      const postNet = monthlyNet + postInc * raiseNetFactor;
      const annualGross = Math.round(prevGross * preMonths + postGross * postMonths);
      const annualNet = Math.round(prevNet * preMonths + postNet * postMonths);
      const bonusAmt = Math.round(annualGross * (savedBonusRatePct / 100) * proration.factor);
      return {
        year,
        effectiveYearRaisePct: Math.round(yrRate * 10000) / 100,
        raiseProrated: proration.isProrated,
        bonusProrationFactor: proration.factor,
        postRaiseMonthlyGross: Math.round(postGross),
        postRaiseMonthlyNet: Math.round(postNet),
        annualNet,
        bonusAmt,
      };
    });
  }, [activeProfile, savedRaisePct, savedRaiseMonth, savedBonusRatePct, savedHireDate, savedPerfCutoff]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {/* Section 1: Normal Baseline Payslip Template (Used for Future Forecasting) */}
      <div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 10,
          }}
        >
          <div>
            <div className="section-title" style={{ margin: 0, display: "flex", alignItems: "center", gap: 8 }}>
              <span>常態薪資單範本（未來編列基準）</span>
            </div>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              計算未來月份預算、現金流與綜合所得稅時，均先以此常態結構編列；每個月收到真實薪資單後，下方收錄紀錄會以實際金額與 PDF 留存覆蓋。
            </p>
          </div>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setShowCreateForm((v) => !v)}
            style={{ fontSize: 12.5, padding: "6px 12px" }}
          >
            {showCreateForm ? "收合新增表單 ▲" : "＋ 新增其他薪資範本"}
          </button>
        </div>

        {(showCreateForm || (!profiles.isLoading && profileList.length === 0)) && (
          <div className="card" style={{ marginBottom: 14 }}>
            <PayrollForm
              key={createKey}
              accounts={accountOptions}
              initial={{
                name: "月薪",
                depositAccountId: accountOptions[0]?.id ?? "",
                dayOfMonth: "25",
                lines: DEFAULT_LINES,
              }}
              submitLabel="新增薪資範本"
              pending={create.isPending}
              error={createError}
              onSubmit={(v) => {
                setCreateError(null);
                create.mutate(v);
              }}
              onCancel={profileList.length > 0 ? () => setShowCreateForm(false) : undefined}
            />
          </div>
        )}

        {profiles.isLoading ? (
          <SkeletonList rows={3} />
        ) : !profileList.length ? (
          <div className="muted">尚無常態薪資單範本。</div>
        ) : (
          <div className="list">
            {profileList.map((p) => (
              <EditableRow
                key={p.id}
                editing={editingId === p.id}
                onEdit={() => {
                  setEditError(null);
                  setEditingId(p.id);
                }}
                onClose={() => setEditingId(null)}
                onDelete={async () => {
                  const ok = await niceConfirm("刪除薪資範本", `確定要刪除「${p.name}」常態薪資範本嗎？`, "danger");
                  if (ok) remove.mutate({ id: p.id });
                }}
                active={p.active}
                onToggleActive={() => setActive.mutate({ id: p.id, active: !p.active })}
                primary={
                  <>
                    {p.name}
                    <span
                      className="badge"
                      style={{
                        background: "rgba(16, 185, 129, 0.16)",
                        border: "1px solid rgba(16, 185, 129, 0.35)",
                        color: "#6ee7b7",
                      }}
                    >
                      未來預估基準
                    </span>
                    {!p.active && <span className="badge muted-badge">已暫停</span>}
                  </>
                }
                secondary={
                  <>
                    每月 {p.dayOfMonth} 日發薪（{savedBonusMonth} 月獎金 {savedBonusRatePct}% · {savedRaiseMonth} 月調薪 {savedRaisePct}%） · 下次預估入帳 {p.nextRunDate} · 應發{" "}
                    <Amount value={p.totals.earningsMinor} currency={p.currency} kind="income" variant="inline" /> − 扣款{" "}
                    <Amount value={p.totals.deductionsMinor} currency={p.currency} kind="expense" variant="inline" /> ＝ 實領{" "}
                    <Amount value={p.totals.netMinor} currency={p.currency} kind="income" variant="inline" />
                    <span className="payroll-mini-table">
                      {p.lines.map((l) => (
                        <span key={l.id} className={l.kind === "earning" ? "income" : "expense"}>
                          {l.name}
                          {l.taxExempt && (
                            <span
                              style={{
                                marginLeft: 4,
                                fontSize: 10,
                                padding: "0 4px",
                                borderRadius: 4,
                                background: "rgba(148, 163, 184, 0.16)",
                                border: "1px solid rgba(148, 163, 184, 0.35)",
                                color: "#cbd5e1",
                              }}
                            >
                              免稅
                            </span>
                          )}{" "}
                          <Amount
                            value={l.amountMinor}
                            currency={p.currency}
                            kind={l.kind === "earning" ? "income" : "expense"}
                            signed={l.kind === "deduction"}
                            variant="inline"
                          />
                        </span>
                      ))}
                    </span>
                  </>
                }
              >
                {editingId === p.id && (
                  <PayrollForm
                    accounts={accountOptions}
                    initial={{
                      name: p.name,
                      depositAccountId: p.depositAccountId,
                      dayOfMonth: String(p.dayOfMonth),
                      lines: p.lines.map((l) => ({
                        uid: l.id,
                        name: l.name,
                        kind: l.kind as "earning" | "deduction",
                        amount: String(Number(l.amountMinor) / 100),
                        taxExempt: Boolean(l.taxExempt),
                      })),
                    }}
                    submitLabel="儲存常態薪資單"
                    pending={update.isPending}
                    error={editError}
                    onSubmit={(v) => {
                      setEditError(null);
                      update.mutate({ id: p.id, ...v });
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                )}
              </EditableRow>
            ))}
          </div>
        )}
      </div>

      {/* Section 1.5: Display-only 5-Year Salary & Bonus Forecast (Computed from Top-Level Compensation Rules) */}
      {raisePreviewYears.length > 0 && (
        <div
          className="card"
          style={{
            borderLeft: "4px solid #10b981",
            padding: 16,
            background: "linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(15, 23, 42, 0.92) 60%)",
          }}
        >
          <div style={{ marginBottom: 12 }}>
            <div
              style={{
                fontSize: 15,
                fontWeight: 800,
                color: "#ecfdf5",
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span>未來 5 年月薪與獎金試算</span>
              <span className="muted" style={{ fontSize: 12, fontWeight: 500 }}>
                （依上方薪酬規則設定：{savedRaiseMonth} 月調薪 {savedRaisePct}% · {savedBonusMonth} 月獎金 {savedBonusRatePct}% · 考績結算 {savedPerfCutoff.replace("-", "/")}）
              </span>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(135px, 1fr))", gap: 8, overflowX: "auto" }}>
            {raisePreviewYears.map((row, idx) => (
              <div
                key={row.year}
                style={{
                  background: idx === 0 ? "rgba(56, 189, 248, 0.08)" : "rgba(16, 185, 129, 0.08)",
                  border: idx === 0 ? "1px solid rgba(56, 189, 248, 0.25)" : "1px solid rgba(16, 185, 129, 0.22)",
                  borderRadius: 7,
                  padding: "8px 10px",
                  fontFamily: "monospace",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 11,
                    fontWeight: 700,
                    color: idx === 0 ? "#7dd3fc" : row.raiseProrated ? "#fbbf24" : "#6ee7b7",
                  }}
                >
                  <span>{row.year} 年</span>
                  <span>
                    {idx === 0
                      ? "基準年"
                      : row.effectiveYearRaisePct > 0
                        ? `${savedRaiseMonth}月+${row.effectiveYearRaisePct}%${row.raiseProrated ? "折算" : ""}`
                        : "持平"}
                  </span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 800, color: "#f8fafc", marginTop: 4 }}>
                  月實拿 ${row.postRaiseMonthlyNet.toLocaleString()}
                </div>
                <div style={{ fontSize: 10.5, color: "#a7f3d0", marginTop: 2 }}>
                  年實拿 ${row.annualNet.toLocaleString()}
                </div>
                <div style={{ fontSize: 10, color: row.bonusProrationFactor < 1 ? "#fbbf24" : "#fde68a", marginTop: 2 }}>
                  {savedBonusMonth}月獎金 ${row.bonusAmt.toLocaleString()}
                  {row.bonusProrationFactor === 0
                    ? " (未入職)"
                    : row.bonusProrationFactor < 1
                      ? ` (${(row.bonusProrationFactor * 100).toFixed(1)}%)`
                      : ""}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Section 2: Monthly Actual Payslips & History Archive (with Direct PDF Links) */}
      <div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 10,
          }}
        >
          <div>
            <div className="section-title" style={{ margin: 0 }}>
              每月薪資單收錄與歷史紀錄
            </div>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              已收錄真實薪資單的月份會附上原檔 PDF 連結供隨時查閱；尚未收到薪資單的未來月份則以「常態薪資單」先行預估。
            </p>
          </div>
          {historyList.length > 0 && (
            <div
              style={{
                display: "flex",
                gap: 12,
                alignItems: "center",
                padding: "6px 12px",
                borderRadius: 8,
                background: "var(--surface-2)",
                border: "1px solid var(--border)",
                fontSize: 12,
                fontFamily: "monospace",
              }}
            >
              <span>
                已收錄 <strong style={{ color: "#6ee7b7" }}>{payslipPdfCount}</strong> 份薪資單 PDF
              </span>
              <span style={{ opacity: 0.3 }}>|</span>
              <span>
                歷史實領累計{" "}
                <strong style={{ color: "var(--income)" }}>
                  <Amount
                    value={totalHistoryNetMinor}
                    currency={activeProfile?.currency || "TWD"}
                    kind="income"
                    variant="inline"
                  />
                </strong>
              </span>
            </div>
          )}
        </div>

        <div
          style={{
            border: "1px solid var(--border)",
            borderRadius: 10,
            background: "var(--surface)",
            overflowX: "auto",
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr
                style={{
                  background: "var(--surface-2)",
                  borderBottom: "1px solid var(--border)",
                  color: "var(--muted)",
                }}
              >
                <th style={{ padding: "10px 12px", textAlign: "left", whiteSpace: "nowrap" }}>月份 / 發薪日</th>
                <th style={{ padding: "10px 12px", textAlign: "left", whiteSpace: "nowrap" }}>狀態</th>
                <th style={{ padding: "10px 12px", textAlign: "left", whiteSpace: "nowrap" }}>入帳帳戶</th>
                <th style={{ padding: "10px 12px", textAlign: "right", whiteSpace: "nowrap" }}>實領金額</th>
                <th style={{ padding: "10px 12px", textAlign: "left" }}>薪資單摘要明細</th>
                <th style={{ padding: "10px 12px", textAlign: "center", whiteSpace: "nowrap" }}>薪資單文件</th>
              </tr>
            </thead>
            <tbody>
              {/* Upcoming next-month baseline estimate row */}
              {activeProfile && (
                <tr
                  style={{
                    borderBottom: "1px solid var(--border)",
                    background: "rgba(56, 189, 248, 0.05)",
                  }}
                >
                  <td style={{ padding: "10px 12px", fontFamily: "monospace", fontWeight: 700, whiteSpace: "nowrap" }}>
                    <div>{activeProfile.nextRunDate.slice(0, 7)}</div>
                    <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
                      預計 {activeProfile.nextRunDate}
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                    <span
                      className="badge"
                      style={{
                        background: "rgba(56, 189, 248, 0.14)",
                        border: "1px solid rgba(56, 189, 248, 0.35)",
                        color: "#7dd3fc",
                        fontSize: 11,
                      }}
                    >
                      常態預估
                    </span>
                  </td>
                  <td style={{ padding: "10px 12px", color: "var(--muted)", whiteSpace: "nowrap" }}>
                    {accountOptions.find((a) => a.id === activeProfile.depositAccountId)?.name || "薪轉帳戶"}
                  </td>
                  <td
                    style={{
                      padding: "10px 12px",
                      textAlign: "right",
                      fontFamily: "monospace",
                      fontWeight: 700,
                      color: "#7dd3fc",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Amount
                      value={activeProfile.totals.netMinor}
                      currency={activeProfile.currency}
                      kind="neutral"
                      variant="inline"
                    />
                  </td>
                  <td style={{ padding: "10px 12px", fontSize: 11.5, color: "var(--muted)" }}>
                    依上方「常態薪資單範本」預估編列（收到真實薪資單後覆蓋更新）
                  </td>
                  <td style={{ padding: "10px 12px", textAlign: "center", color: "var(--muted)", fontSize: 11.5 }}>
                    待收錄
                  </td>
                </tr>
              )}

              {history.isLoading ? (
                <tr>
                  <td colSpan={6} style={{ padding: "16px 12px", textAlign: "center" }} className="muted">
                    載入歷史薪資單紀錄中…
                  </td>
                </tr>
              ) : historyList.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: "16px 12px", textAlign: "center" }} className="muted">
                    尚無已收錄的歷史薪資單紀錄。
                  </td>
                </tr>
              ) : (
                historyList.map((row) => (
                  <tr key={row.id} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                    <td style={{ padding: "10px 12px", fontFamily: "monospace", fontWeight: 700, whiteSpace: "nowrap" }}>
                      <div>{row.monthKey}</div>
                      <div className="muted" style={{ fontSize: 11, fontWeight: 400 }}>
                        {row.paidDate}
                      </div>
                    </td>
                    <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>
                      {row.hasPayslipPdf ? (
                        <span
                          className="badge"
                          style={{
                            background: "rgba(16, 185, 129, 0.14)",
                            border: "1px solid rgba(16, 185, 129, 0.35)",
                            color: "#6ee7b7",
                            fontSize: 11,
                          }}
                        >
                          ● 真實薪資單
                        </span>
                      ) : (
                        <span className="badge muted-badge" style={{ fontSize: 11 }}>
                          已入帳
                        </span>
                      )}
                    </td>
                    <td style={{ padding: "10px 12px", whiteSpace: "nowrap" }}>{row.accountName}</td>
                    <td
                      style={{
                        padding: "10px 12px",
                        textAlign: "right",
                        fontFamily: "monospace",
                        fontWeight: 800,
                        whiteSpace: "nowrap",
                      }}
                    >
                      <Amount value={row.amountMinor} currency={row.currency} kind="income" variant="inline" />
                    </td>
                    <td style={{ padding: "10px 12px", fontSize: 11.5, color: "var(--muted)", lineHeight: 1.45 }}>
                      {row.note || "—"}
                    </td>
                    <td style={{ padding: "10px 12px", textAlign: "center", whiteSpace: "nowrap" }}>
                      {row.attachments.length > 0 ? (
                        <div style={{ display: "inline-flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
                          {row.attachments.map((att) => (
                            <a
                              key={att.id}
                              href={`/api/attachments/${att.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn ghost sm"
                              style={{
                                padding: "3px 9px",
                                fontSize: 11.5,
                                border: "1px solid rgba(56, 189, 248, 0.38)",
                                color: "#7dd3fc",
                                textDecoration: "none",
                                fontWeight: 700,
                              }}
                              title={att.filename}
                            >
                              薪資單 PDF ↗
                            </a>
                          ))}
                        </div>
                      ) : (
                        <span className="muted" style={{ fontSize: 11.5 }}>
                          —
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function PayrollLineRow({
  line,
  canMoveUp,
  canMoveDown,
  isDragging,
  isDragOver,
  onMoveUp,
  onMoveDown,
  onDragStart,
  onDragOver,
  onDragEnd,
  onDrop,
  onChange,
  onRemove,
}: {
  line: LineDraft;
  canMoveUp: boolean;
  canMoveDown: boolean;
  isDragging: boolean;
  isDragOver: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
  onChange: (l: LineDraft) => void;
  onRemove: () => void;
}) {
  return (
    <div
      className={`payroll-line${isDragging ? " dragging" : ""}${isDragOver ? " drag-over" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        onDragOver();
      }}
      onDragEnd={onDragEnd}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
    >
      {/* Drag Handle + Up/Down Controls */}
      <span
        title="拖曳調整順序"
        style={{
          cursor: "grab",
          color: "var(--muted)",
          fontSize: 13,
          userSelect: "none",
          padding: "0 2px",
          letterSpacing: "-1px",
          flexShrink: 0,
        }}
      >
        ⋮⋮
      </span>
      <div style={{ display: "inline-flex", flexDirection: "column", gap: 1, flexShrink: 0 }}>
        <button
          type="button"
          disabled={!canMoveUp}
          onClick={onMoveUp}
          title="上移一列"
          style={{
            background: "transparent",
            border: "none",
            padding: "0 3px",
            lineHeight: 1,
            fontSize: 10,
            color: canMoveUp ? "var(--muted)" : "rgba(255,255,255,0.16)",
            cursor: canMoveUp ? "pointer" : "default",
          }}
        >
          ▲
        </button>
        <button
          type="button"
          disabled={!canMoveDown}
          onClick={onMoveDown}
          title="下移一列"
          style={{
            background: "transparent",
            border: "none",
            padding: "0 3px",
            lineHeight: 1,
            fontSize: 10,
            color: canMoveDown ? "var(--muted)" : "rgba(255,255,255,0.16)",
            cursor: canMoveDown ? "pointer" : "default",
          }}
        >
          ▼
        </button>
      </div>

      <input
        placeholder="項目名稱"
        value={line.name}
        onChange={(e) => onChange({ ...line, name: e.target.value })}
      />
      <AmountInput
        placeholder="0"
        value={line.amount}
        onChange={(val) => onChange({ ...line, amount: val })}
      />

      {/* Tax-Exempt Left/Right Sliding Toggle Switch (Left=應稅 red, Right=免稅 gray) */}
      <button
        type="button"
        role="switch"
        aria-checked={line.taxExempt}
        onClick={() => onChange({ ...line, taxExempt: !line.taxExempt })}
        title={
          line.taxExempt
            ? "免稅項目：計算綜合所得稅時將從應稅薪資扣除（點擊切回應稅）"
            : "應稅項目：計入年度應稅薪資所得（點擊切換為免稅）"
        }
        style={{
          position: "relative",
          flexShrink: 0,
          width: 62,
          height: 26,
          padding: 0,
          borderRadius: 999,
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: line.taxExempt ? "flex-start" : "flex-end",
          background: line.taxExempt
            ? "rgba(148, 163, 184, 0.14)"
            : "rgba(239, 68, 68, 0.2)",
          border: line.taxExempt
            ? "1px solid rgba(148, 163, 184, 0.32)"
            : "1px solid rgba(239, 68, 68, 0.48)",
          transition: "background-color 180ms ease, border-color 180ms ease",
          userSelect: "none",
        }}
      >
        <span
          style={{
            position: "absolute",
            top: 3,
            left: 3,
            width: 18,
            height: 18,
            borderRadius: "50%",
            background: line.taxExempt ? "#94a3b8" : "#f87171",
            boxShadow: "0 1px 3px rgba(0,0,0,0.45)",
            transform: line.taxExempt ? "translateX(36px)" : "translateX(0px)",
            transition: "transform 180ms cubic-bezier(0.4, 0, 0.2, 1), background-color 180ms ease",
          }}
        />
        <span
          style={{
            fontSize: 11,
            fontWeight: 700,
            lineHeight: 1,
            paddingLeft: line.taxExempt ? 9 : 0,
            paddingRight: line.taxExempt ? 0 : 9,
            color: line.taxExempt ? "#cbd5e1" : "#fca5a5",
            transition: "color 180ms ease",
          }}
        >
          {line.taxExempt ? "免稅" : "應稅"}
        </span>
      </button>

      <button
        type="button"
        className="payroll-remove-btn"
        onClick={onRemove}
        title="刪除此項"
        aria-label="刪除此項"
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path
            d="M3 3L9 9M9 3L3 9"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      </button>
    </div>
  );
}
