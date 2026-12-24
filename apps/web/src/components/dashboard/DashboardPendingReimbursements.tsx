"use client";

import React, { useState } from "react";
import { fmt, fmtDate, minorToDecimalInput } from "@/lib/format";
import { parseTaipeiDateNoon, todayIso } from "@/lib/labels";
import { trpc } from "@/lib/trpc";
import { Modal } from "@/components/ui/Modal";
import { AmountInput } from "@/components/AmountInput";
import { AccountOptions } from "@/components/AccountOptions";

interface DashboardPendingReimbursementsProps {
  onSettled?: () => void | Promise<unknown>;
}

/** Extract an explicit subsidy amount (e.g. `學習補助 $7,421`) from a payroll note for quick-fill. */
function extractSubsidyHint(note: string | null | undefined): { label: string; rawAmount: string } | null {
  if (!note) return null;
  const match = note.match(/((?:學習|教育|醫療|進修|交通)?補助)[^$\d]{0,8}\$?([\d,]+)/);
  if (!match?.[1] || !match[2]) return null;
  const normalized = match[2].replace(/,/g, "");
  if (!normalized || Number(normalized) <= 0) return null;
  return { label: match[1], rawAmount: normalized };
}

export function DashboardPendingReimbursements({ onSettled }: DashboardPendingReimbursementsProps) {
  const utils = trpc.useUtils();
  const pendingQuery = trpc.transactions.pendingReimbursements.useQuery();
  const accountsQuery = trpc.accounts.list.useQuery();

  const [settlingId, setSettlingId] = useState<string | null>(null);
  const [mode, setMode] = useState<"mark_only" | "create_income">("mark_only");
  const [depositAccountId, setDepositAccountId] = useState("");
  const [linkedPayrollTxId, setLinkedPayrollTxId] = useState("");
  const [actualAmount, setActualAmount] = useState("");
  const [settledDate, setSettledDate] = useState(() => todayIso());
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const payrollHistoryQuery = trpc.payroll.history.useQuery(undefined, {
    enabled: Boolean(settlingId),
  });

  const settleMutation = trpc.transactions.settleReimbursement.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.transactions.invalidate(),
        utils.accounts.invalidate(),
        utils.budgets.invalidate(),
        utils.netWorth.invalidate(),
      ]);
      if (onSettled) await onSettled();
      setSettlingId(null);
      setErrMsg(null);
    },
    onError: (err) => {
      setErrMsg(err.message || "核銷失敗，請稍後再試");
    },
  });

  const data = pendingQuery.data;
  if (!data || data.items.length === 0) return null;

  const bankAccounts = (accountsQuery.data ?? []).filter(
    (a) => !a.archived && (a.type === "bank" || a.type === "cash"),
  );
  const activeItem = data.items.find((it) => it.id === settlingId) ?? null;
  const payrollRecords = (payrollHistoryQuery.data ?? []).slice(0, 12);
  const selectedPayroll = payrollRecords.find((p) => p.id === linkedPayrollTxId) ?? null;
  const subsidyHint = mode === "mark_only" ? extractSubsidyHint(selectedPayroll?.note) : null;

  const openSettleModal = (item: (typeof data.items)[number]) => {
    setSettlingId(item.id);
    setMode("mark_only");
    setActualAmount(minorToDecimalInput(item.reimbursableMinor, item.currency));
    setSettledDate(todayIso());
    setDepositAccountId(bankAccounts[0]?.id ?? "");
    setLinkedPayrollTxId("");
    setErrMsg(null);
  };

  const handleSelectPayrollTx = (txId: string) => {
    setLinkedPayrollTxId(txId);
    const chosen = payrollRecords.find((p) => p.id === txId);
    if (chosen) {
      setSettledDate(chosen.paidDate);
    }
  };

  const handleConfirmSettle = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeItem) return;
    setErrMsg(null);
    if (mode === "create_income" && !depositAccountId) {
      setErrMsg("請選擇報帳入帳的銀行帳戶");
      return;
    }
    settleMutation.mutate({
      id: activeItem.id,
      mode,
      depositAccountId: mode === "create_income" ? depositAccountId : undefined,
      linkedTransactionId: mode === "mark_only" && linkedPayrollTxId ? linkedPayrollTxId : undefined,
      settledAt: parseTaipeiDateNoon(settledDate),
      actualAmount: actualAmount.trim() || undefined,
    });
  };

  return (
    <>
      <div
        className="ff3-card"
        style={{
          margin: "0 0 14px",
          padding: "12px 16px",
          background: "linear-gradient(135deg, rgba(245, 158, 11, 0.08) 0%, rgba(15, 23, 42, 0.92) 70%)",
          border: "1px solid rgba(245, 158, 11, 0.35)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13.5, fontWeight: 700, color: "#fcd34d" }}>
              🧾 待報帳應收（{data.items.length} 筆）
            </span>
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
              保守不計入淨值 · 待公司匯款入帳後點選核銷
            </span>
          </div>
          <div
            style={{
              fontSize: 14,
              fontWeight: 800,
              fontFamily: "monospace",
              color: "#fbbf24",
            }}
          >
            待回收 {fmt(data.totalPendingBaseMinor, data.baseCurrency)}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 10,
            overflowX: "auto",
            paddingBottom: 2,
          }}
        >
          {data.items.map((item) => (
            <div
              key={item.id}
              style={{
                flex: "0 0 auto",
                minWidth: 250,
                maxWidth: 320,
                padding: "9px 12px",
                borderRadius: 8,
                background: "rgba(15, 23, 42, 0.78)",
                border: "1px solid rgba(245, 158, 11, 0.28)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
              }}
            >
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: "var(--fg)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  title={item.note || item.statementSummary || item.categoryName || "代墊項目"}
                >
                  {item.note || item.statementSummary || item.categoryName || "代墊項目"}
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                  {fmtDate(item.occurredAt)} · {item.accountName}
                  {item.categoryName ? ` · ${item.categoryName}` : ""}
                </div>
                <div style={{ fontSize: 11, fontFamily: "monospace", marginTop: 3, color: "#cbd5e1" }}>
                  原 {fmt(item.amountMinor, item.currency)} →{" "}
                  <span style={{ color: "#fbbf24", fontWeight: 700 }}>
                    待報帳 {fmt(item.reimbursableMinor, item.currency)}
                  </span>{" "}
                  <span style={{ color: "#34d399" }}>(自付 {fmt(item.netMinor, item.currency)})</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openSettleModal(item)}
                style={{
                  flexShrink: 0,
                  padding: "5px 10px",
                  borderRadius: 6,
                  border: "1px solid rgba(245, 158, 11, 0.5)",
                  background: "rgba(245, 158, 11, 0.18)",
                  color: "#fde68a",
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                核銷入帳
              </button>
            </div>
          ))}
        </div>
      </div>

      <Modal
        open={Boolean(activeItem)}
        onClose={() => setSettlingId(null)}
        disableClose={settleMutation.isPending}
        maxWidth={640}
        title="🧾 報帳核銷入帳"
        subtitle={activeItem ? `${activeItem.note || activeItem.statementSummary || "代墊項目"} · 原消費 ${fmt(activeItem.amountMinor, activeItem.currency)}` : undefined}
      >
        {activeItem && (
          <form onSubmit={handleConfirmSettle} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {errMsg && (
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  background: "rgba(239, 68, 68, 0.15)",
                  border: "1px solid rgba(239, 68, 68, 0.35)",
                  color: "#fca5a5",
                  fontSize: 12.5,
                }}
              >
                {errMsg}
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 8 }}>
              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                  padding: "10px 12px",
                  borderRadius: 8,
                  cursor: "pointer",
                  background: mode === "mark_only" ? "rgba(16, 185, 129, 0.12)" : "rgba(255,255,255,0.03)",
                  border: mode === "mark_only" ? "1px solid rgba(16, 185, 129, 0.45)" : "1px solid var(--border)",
                }}
              >
                <input
                  type="radio"
                  name="settleMode"
                  checked={mode === "mark_only"}
                  onChange={() => setMode("mark_only")}
                  style={{ width: "auto", marginTop: 2 }}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--fg)" }}>
                    已隨薪資入帳（僅標記核銷結案）
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                    若報帳金額已包含在你的薪資轉帳內，選此項即可清除待報帳提醒，不重複記一筆銀行入帳。
                  </div>
                </div>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 8,
                  padding: "10px 12px",
                  borderRadius: 8,
                  cursor: "pointer",
                  background: mode === "create_income" ? "rgba(56, 189, 248, 0.12)" : "rgba(255,255,255,0.03)",
                  border: mode === "create_income" ? "1px solid rgba(56, 189, 248, 0.45)" : "1px solid var(--border)",
                }}
              >
                <input
                  type="radio"
                  name="settleMode"
                  checked={mode === "create_income"}
                  onChange={() => setMode("create_income")}
                  style={{ width: "auto", marginTop: 2 }}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--fg)" }}>
                    同步在銀行記一筆「報帳入帳」（不計入收入）
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                    若公司另外匯款或你想單獨記一筆入帳，將加回指定銀行餘額，且不灌水個人收入報表。
                  </div>
                </div>
              </label>
            </div>

            {mode === "mark_only" && (
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "rgba(15, 23, 42, 0.55)",
                  border: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: "#cbd5e1" }}>
                    對照並綁定薪資單（可選，會自動帶入發薪日並記錄關聯）
                  </label>
                  {selectedPayroll?.attachments[0] && (
                    <a
                      href={`/api/attachments/${selectedPayroll.attachments[0].id}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{ fontSize: 11.5, color: "#7dd3fc", textDecoration: "underline", whiteSpace: "nowrap" }}
                    >
                      開啟薪資單 PDF ↗
                    </a>
                  )}
                </div>

                <select
                  value={linkedPayrollTxId}
                  onChange={(e) => handleSelectPayrollTx(e.target.value)}
                  disabled={payrollHistoryQuery.isLoading}
                  style={{ width: "100%", padding: "8px 10px", fontSize: 12.5 }}
                >
                  <option value="">
                    {payrollHistoryQuery.isLoading
                      ? "讀取近期薪資紀錄中…"
                      : "不綁定特定薪資交易（僅標記核銷結案）"}
                  </option>
                  {payrollRecords.map((p) => {
                    const hint = extractSubsidyHint(p.note);
                    const prefix = hint ? "✨ " : "";
                    const hintTag = hint ? `（含${hint.label} $${Number(hint.rawAmount).toLocaleString()}）` : "";
                    const pdfTag = p.hasPayslipPdf ? " [PDF]" : "";
                    return (
                      <option key={p.id} value={p.id}>
                        {`${prefix}${p.monthKey} (${p.paidDate}) · ${p.accountName} · 實發 ${fmt(p.amountMinor, p.currency)}${hintTag}${pdfTag}`}
                      </option>
                    );
                  })}
                </select>

                {selectedPayroll && (
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 6,
                      background: "rgba(16, 185, 129, 0.08)",
                      border: "1px solid rgba(16, 185, 129, 0.28)",
                      fontSize: 11.5,
                      color: "#cbd5e1",
                      lineHeight: 1.5,
                    }}
                  >
                    <div style={{ fontWeight: 700, color: "#6ee7b7", marginBottom: 2 }}>
                      對應薪資入帳明細（{selectedPayroll.paidDate} · {selectedPayroll.accountName}）
                    </div>
                    <div style={{ wordBreak: "break-word" }}>
                      {selectedPayroll.note || `實領入帳 ${fmt(selectedPayroll.amountMinor, selectedPayroll.currency)}`}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 4 }}>
                  <label style={{ fontSize: 12, color: "var(--muted)" }}>
                    實際核銷金額 ({activeItem.currency})
                  </label>
                  {subsidyHint && actualAmount.trim() !== subsidyHint.rawAmount && (
                    <button
                      type="button"
                      onClick={() => setActualAmount(subsidyHint.rawAmount)}
                      style={{
                        padding: "1px 6px",
                        borderRadius: 4,
                        border: "1px solid rgba(16, 185, 129, 0.45)",
                        background: "rgba(16, 185, 129, 0.14)",
                        color: "#6ee7b7",
                        fontSize: 11,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      帶入{subsidyHint.label} ${Number(subsidyHint.rawAmount).toLocaleString()}
                    </button>
                  )}
                </div>
                <AmountInput
                  value={actualAmount}
                  onChange={setActualAmount}
                  required
                  style={{ width: "100%", padding: "8px 10px", fontFamily: "monospace", fontWeight: 700 }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                  入帳日期
                </label>
                <input
                  type="date"
                  value={settledDate}
                  onChange={(e) => setSettledDate(e.target.value)}
                  required
                  style={{ width: "100%", padding: "8px 10px" }}
                />
              </div>
            </div>

            {mode === "create_income" && (
              <div>
                <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                  入帳銀行帳戶
                </label>
                <select
                  value={depositAccountId}
                  onChange={(e) => setDepositAccountId(e.target.value)}
                  style={{ width: "100%", padding: "8px 10px" }}
                >
                  <AccountOptions accounts={bankAccounts} />
                </select>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setSettlingId(null)}
                disabled={settleMutation.isPending}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn primary"
                disabled={settleMutation.isPending}
              >
                {settleMutation.isPending ? "處理中…" : "確認核銷"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
