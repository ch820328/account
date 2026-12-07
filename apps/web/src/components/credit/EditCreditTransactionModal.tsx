"use client";

import React, { useState, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { CategoryOptions } from "@/components/CategoryOptions";
import { SplitAndTagModal } from "@/components/transactions/SplitAndTagModal";
import type { TransactionRow } from "@/components/TransactionList";

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface EditCreditTransactionModalProps {
  open: boolean;
  onClose: () => void;
  transaction: TransactionRow | null;
  categories?: CategoryLike[];
  onSuccess?: () => void;
}

export function EditCreditTransactionModal({
  open,
  onClose,
  transaction,
  categories = [],
  onSuccess,
}: EditCreditTransactionModalProps) {
  const utils = trpc.useUtils();
  const accountsQuery = trpc.accounts.list.useQuery(undefined, { enabled: open });
  const allAccounts = accountsQuery.data ?? [];

  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [accountId, setAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [statementMonth, setStatementMonth] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [splitTagOpen, setSplitTagOpen] = useState(false);

  const updateMutation = trpc.transactions.update.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.transactions.invalidate(),
        utils.accounts.invalidate(),
        utils.categories.invalidate(),
      ]);
      if (onSuccess) onSuccess();
      onClose();
    },
    onError: (err) => {
      setError(err.message || "更新失敗，請檢查輸入內容");
    },
  });

  const lastInitIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (open && transaction) {
      if (lastInitIdRef.current !== transaction.id) {
        lastInitIdRef.current = transaction.id;
        setError(null);
        setNote(transaction.note || "");
        const amtStr = String(Math.abs(Number(transaction.amountMinor) / 100));
        setAmount(amtStr);

        const d = new Date(transaction.occurredAt);
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, "0");
        const day = String(d.getDate()).padStart(2, "0");
        setOccurredAt(`${y}-${m}-${day}`);

        const matchedAccId = transaction.accountId || (allAccounts.length > 0 ? (allAccounts[0]?.id || "") : "");
        setAccountId(matchedAccId);
        setCategoryId(transaction.categoryId || "");
        setStatementMonth(transaction.statementMonth || "");
      }
    } else {
      lastInitIdRef.current = null;
    }
  }, [open, transaction, allAccounts]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !updateMutation.isPending) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, updateMutation.isPending, onClose]);

  if (!open || !transaction) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const numAmount = parseFloat(amount);
    if (!amount || isNaN(numAmount) || numAmount <= 0) {
      setError("請輸入大於 0 的正確金額");
      return;
    }

    if (!accountId && allAccounts.length > 0) {
      setError("請選擇扣款帳戶");
      return;
    }

    if (!occurredAt) {
      setError("請選擇消費日期");
      return;
    }

    const d = new Date(`${occurredAt}T12:00:00`);

    updateMutation.mutate({
      id: transaction.id,
      amount: amount.trim(),
      ...(accountId ? { accountId } : {}),
      categoryId: categoryId || null,
      occurredAt: d,
      note: note.trim() || null,
      statementMonth: statementMonth.trim() || null,
    });
  };

  // Filter credit accounts first, then other accounts
  const creditCards = allAccounts.filter((a) => a.type === "credit");
  const otherAccounts = allAccounts.filter((a) => a.type !== "credit");

  const selectedAccount = allAccounts.find((a) => a.id === accountId);
  const isCredit = selectedAccount
    ? selectedAccount.type === "credit"
    : Boolean(transaction.statementMonth) ||
      allAccounts.find((a) => a.id === transaction.accountId)?.type === "credit";

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0, 0, 0, 0.75)",
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget && !updateMutation.isPending) {
          onClose();
        }
      }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <div
        className="ff3-card"
        style={{
          width: "clamp(460px, 45vw, 680px)",
          maxWidth: "95vw",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          background: "#19222d",
          border: "1px solid var(--accent)",
          boxShadow: "0 16px 40px rgba(0, 0, 0, 0.6)",
          borderRadius: 12,
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid var(--border)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "rgba(255, 255, 255, 0.03)",
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8, color: "var(--fg)" }}>
              <span>✏️</span> {isCredit ? "編輯信用卡消費明細" : "編輯交易明細"}
            </h3>
            <p style={{ margin: "4px 0 0", fontSize: 12, color: "var(--muted)" }}>
              {isCredit
                ? "修改消費說明、金額、消費日期、信用卡與帳單期數"
                : "修改交易說明、金額、發生日期與扣款帳戶"}
            </p>
          </div>
          <button
            type="button"
            className="btn ghost"
            style={{ fontSize: 16, padding: "4px 8px" }}
            onClick={onClose}
            disabled={updateMutation.isPending}
          >
            ✕
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleSubmit}
          style={{
            padding: "20px",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 16,
          }}
        >
          {error && (
            <div
              style={{
                padding: "8px 12px",
                background: "rgba(239, 68, 68, 0.15)",
                border: "1px solid #ef4444",
                borderRadius: 6,
                color: "#fca5a5",
                fontSize: 12.5,
              }}
            >
              ⚠️ {error}
            </div>
          )}

          {/* Read-only Statement Summary (bank raw description used for dedup) */}
          {transaction.statementSummary && (
            <div
              style={{
                padding: "9px 12px",
                borderRadius: 8,
                background: "rgba(99, 102, 241, 0.08)",
                border: "1px solid rgba(99, 102, 241, 0.25)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, color: "#a5b4fc" }}>
                  📄 帳單摘要（銀行原始紀錄）
                </span>
                <span style={{ fontSize: 10.5, color: "var(--muted)" }}>
                  🔒 固定用於帳單重複比對
                </span>
              </div>
              <div style={{ fontSize: 13.5, color: "var(--fg)", fontFamily: "monospace", wordBreak: "break-word" }}>
                {transaction.statementSummary}
              </div>
            </div>
          )}

          {/* Note / Memo (user-editable personal note) */}
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <label style={{ fontSize: 12.5, fontWeight: 600, color: "var(--fg)" }}>
                📝 交易備註（個人記錄）
              </label>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                按 Enter 快速儲存，Shift+Enter 換行
              </span>
            </div>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  handleSubmit(e);
                }
              }}
              placeholder={
                transaction.statementSummary
                  ? "自由記錄實際買了什麼或補充說明（不影響帳單去重，也不會被正式帳單覆蓋）..."
                  : "例如：全聯買菜、台北富邦、餐廳聚餐，或原幣資訊如 [原幣: USD 6,088]..."
              }
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 6,
                background: "rgba(255, 255, 255, 0.06)",
                border: "1px solid var(--border)",
                color: "var(--fg)",
                fontSize: 14,
                fontWeight: 600,
                resize: "vertical",
                minHeight: 58,
                fontFamily: "inherit",
                lineHeight: 1.45,
              }}
              autoFocus
            />
          </div>

          {/* Amount & Date in 2 columns */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                {isCredit ? `實刷金額 (${transaction.currency || "NT$"}) *` : `交易金額 (${transaction.currency || "NT$"}) *`}
              </label>
              <input
                type="number"
                step="any"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid var(--border)",
                  color: "#f87171",
                  fontSize: 15,
                  fontWeight: 700,
                  fontFamily: "monospace",
                }}
              />
            </div>

            <div>
              <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                {isCredit ? "消費日期 (刷卡日) *" : "交易日期 *"}
              </label>
              <input
                type="date"
                required
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid var(--border)",
                  color: "var(--fg)",
                  fontSize: 14,
                }}
              />
            </div>
          </div>

          {/* Account & Category in 2 columns */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                {isCredit ? "扣款信用卡 *" : "支付 / 扣款帳戶 *"}
              </label>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                required
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid var(--border)",
                  color: "var(--fg)",
                  fontSize: 13.5,
                }}
              >
                {creditCards.length > 0 && (
                  <optgroup label="💳 信用卡片">
                    {creditCards.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} {c.currency !== "TWD" ? `[${c.currency}]` : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
                {otherAccounts.length > 0 && (
                  <optgroup label="🏦 銀行與現金帳戶">
                    {otherAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} {a.currency !== "TWD" ? `[${a.currency}]` : ""}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>

            <div>
              <label style={{ display: "block", fontSize: 12, color: "var(--muted)", marginBottom: 4 }}>
                消費分類
              </label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid var(--border)",
                  color: "var(--fg)",
                  fontSize: 13.5,
                }}
              >
                <CategoryOptions categories={categories} kind="expense" />
              </select>
            </div>
          </div>

          {/* Statement Month (for credit transactions) */}
          {(isCredit || Boolean(statementMonth)) && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label style={{ fontSize: 12, color: "var(--muted)" }}>
                  計入帳單月份 (期數)
                </label>
                <span style={{ fontSize: 11, color: "var(--muted)", opacity: 0.8 }}>
                  格式：YYYY-MM (留空將依信用卡結帳日自動推算)
                </span>
              </div>
              <input
                type="text"
                pattern="^\d{4}-\d{2}$"
                value={statementMonth}
                onChange={(e) => setStatementMonth(e.target.value)}
                placeholder="例如：2026-10"
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid var(--border)",
                  color: "var(--fg)",
                  fontSize: 13.5,
                  fontFamily: "monospace",
                }}
              />
            </div>
          )}

          {/* Actions */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--border)", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: 12.5 }}
              onClick={() => setSplitTagOpen(true)}
            >
              🏷️ 標籤 / 單筆拆帳
            </button>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={onClose}
                disabled={updateMutation.isPending}
              >
                取消
              </button>
              <button
                type="submit"
                className="btn"
                disabled={updateMutation.isPending}
                style={{
                  background: updateMutation.isPending ? "var(--muted)" : "var(--primary)",
                  color: "#fff",
                  fontWeight: 700,
                  padding: "8px 20px",
                }}
              >
                {updateMutation.isPending ? "儲存中..." : "儲存修改"}
              </button>
            </div>
          </div>
        </form>
      </div>
      {splitTagOpen && (
        <SplitAndTagModal
          transactionId={transaction.id}
          title={transaction.note || transaction.statementSummary || "交易明細"}
          amountMinor={transaction.amountMinor}
          currency={transaction.currency}
          onClose={() => setSplitTagOpen(false)}
        />
      )}
    </div>
  );
}

export const EditTransactionModal = EditCreditTransactionModal;
