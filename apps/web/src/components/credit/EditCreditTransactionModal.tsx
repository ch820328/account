"use client";

import React, { useEffect, useMemo, useState } from "react";
import { formatLocalDateIso, getCreditStatementCycleOptions } from "@acc/core/pillars";
import { trpc } from "@/lib/trpc";
import { minorToDecimalInput } from "@/lib/format";
import { isAutoTransaction, transactionSourceLabel } from "@/lib/labels";
import { niceConfirm } from "@/lib/confirm";
import { AccountOptions, type AccountOptionItem } from "@/components/AccountOptions";
import { AmountInput } from "@/components/AmountInput";
import { CategoryOptions } from "@/components/CategoryOptions";
import { SplitAndTagModal } from "@/components/transactions/SplitAndTagModal";
import { Modal } from "@/components/ui/Modal";
import type { TransactionRow } from "@/components/TransactionList";

export type EditableTransaction = {
  id: string;
  type?: "income" | "expense" | "transfer";
  amountMinor: bigint | string | number;
  currency: string;
  occurredAt: Date | string;
  statementSummary?: string | null;
  note?: string | null;
  source?: string | null;
  accountId?: string | null;
  transferAccountId?: string | null;
  fundingAccountId?: string | null;
  categoryId?: string | null;
  statementMonth?: string | null;
  reimbursableMinor?: bigint | null;
  isReimbursement?: boolean;
  expenseScope?: "allowance" | "category" | null;
  attachments?: { id: string; filename: string; contentType: string; sizeBytes: number }[];
  einvoice?: TransactionRow["einvoice"];
};

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface EditCreditTransactionModalProps {
  open: boolean;
  onClose: () => void;
  transaction: EditableTransaction | null;
  categories?: CategoryLike[];
  accounts?: AccountOptionItem[];
  onSuccess?: () => void | Promise<unknown>;
}

const INPUT_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "6px 10px",
  borderRadius: 6,
  background: "rgba(255, 255, 255, 0.06)",
  border: "1px solid var(--border)",
  color: "var(--fg)",
  fontSize: 13,
  boxSizing: "border-box",
};

const LABEL_STYLE: React.CSSProperties = {
  display: "block",
  fontSize: 11.5,
  color: "var(--muted)",
  marginBottom: 3,
};

export function EditCreditTransactionModal({
  open,
  onClose,
  transaction,
  categories: categoriesProp,
  accounts: accountsProp,
  onSuccess,
}: EditCreditTransactionModalProps) {
  const utils = trpc.useUtils();
  const accountsQuery = trpc.accounts.list.useQuery(undefined, {
    enabled: open && !accountsProp,
  });
  const categoriesQuery = trpc.categories.list.useQuery(undefined, {
    enabled: open && !categoriesProp,
  });
  const einvoiceQuery = trpc.einvoices.byTransactionId.useQuery(
    { transactionId: transaction?.id ?? "00000000-0000-0000-0000-000000000000" },
    { enabled: open && Boolean(transaction?.id) && !transaction?.einvoice },
  );
  const resolvedEinvoice = transaction?.einvoice ?? einvoiceQuery.data ?? null;
  const allAccounts = useMemo(
    () => accountsProp ?? accountsQuery.data ?? [],
    [accountsProp, accountsQuery.data],
  );
  const categories = useMemo(
    () => categoriesProp ?? categoriesQuery.data ?? [],
    [categoriesProp, categoriesQuery.data],
  );

  const [txType, setTxType] = useState<"expense" | "income" | "transfer">("expense");
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [occurredAt, setOccurredAt] = useState("");
  const [accountId, setAccountId] = useState("");
  const [transferAccountId, setTransferAccountId] = useState("");
  const [fundingAccountId, setFundingAccountId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [statementMonth, setStatementMonth] = useState("");
  const [reimbursableAmount, setReimbursableAmount] = useState("");
  const [isReimbursement, setIsReimbursement] = useState(false);
  const [expenseScope, setExpenseScope] = useState<"allowance" | "category" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [splitTagOpen, setSplitTagOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const invalidateAll = async () => {
    await Promise.all([
      utils.transactions.invalidate(),
      utils.accounts.invalidate(),
      utils.categories.invalidate(),
      utils.budgets.invalidate(),
      utils.netWorth.invalidate(),
    ]);
    if (onSuccess) await onSuccess();
  };

  const updateMutation = trpc.transactions.update.useMutation({
    onSuccess: async () => {
      await invalidateAll();
      onClose();
    },
    onError: (err) => {
      setError(err.message || "更新失敗，請檢查輸入內容");
    },
  });

  const deleteAttachmentMutation = trpc.attachments.delete.useMutation({
    onSuccess: async () => {
      await invalidateAll();
    },
  });

  const lastInitIdRef = React.useRef<string | null>(null);

  useEffect(() => {
    if (open && transaction) {
      if (lastInitIdRef.current !== transaction.id) {
        lastInitIdRef.current = transaction.id;
        setError(null);
        setUploadError(null);
        setTxType(transaction.type ?? "expense");
        setNote(transaction.note || "");
        const txAmountMinor = BigInt(transaction.amountMinor);
        const txOccurredAt =
          transaction.occurredAt instanceof Date
            ? transaction.occurredAt
            : new Date(transaction.occurredAt);
        setAmount(minorToDecimalInput(txAmountMinor, transaction.currency));
        setOccurredAt(formatLocalDateIso(txOccurredAt));

        const matchedAccId =
          transaction.accountId || (allAccounts.length > 0 ? allAccounts[0]?.id || "" : "");
        setAccountId(matchedAccId);
        setTransferAccountId(transaction.transferAccountId || "");
        setFundingAccountId(transaction.fundingAccountId || "");
        setCategoryId(transaction.categoryId || "");
        setStatementMonth(transaction.statementMonth || "");
        setReimbursableAmount(
          transaction.reimbursableMinor && transaction.reimbursableMinor > 0n
            ? minorToDecimalInput(transaction.reimbursableMinor, transaction.currency)
            : "",
        );
        setIsReimbursement(Boolean(transaction.isReimbursement));
        setExpenseScope(transaction.expenseScope ?? null);
      }
    } else {
      lastInitIdRef.current = null;
    }
  }, [open, transaction, allAccounts]);

  if (!open || !transaction) return null;

  const auto = isAutoTransaction(transaction.source);
  const sourceLabel = transactionSourceLabel(transaction.source);

  const selectedAccount = allAccounts.find((a) => a.id === accountId);
  const isCredit = selectedAccount
    ? selectedAccount.type === "credit"
    : Boolean(transaction.statementMonth) ||
      allAccounts.find((a) => a.id === transaction.accountId)?.type === "credit";

  const cycleInfo = isCredit
    ? getCreditStatementCycleOptions(occurredAt, selectedAccount?.billingDay)
    : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const numAmount = parseFloat(amount);
    if (!amount || Number.isNaN(numAmount) || numAmount <= 0) {
      setError("請輸入大於 0 的正確金額");
      return;
    }

    if (!accountId && allAccounts.length > 0) {
      setError("請選擇扣款帳戶");
      return;
    }

    if (txType === "transfer" && !transferAccountId) {
      setError("轉帳交易請選擇目標帳戶");
      return;
    }

    if (!occurredAt) {
      setError("請選擇消費日期");
      return;
    }

    const d = new Date(`${occurredAt}T12:00:00`);

    const trimmedReimb = reimbursableAmount.trim();
    const numReimb = trimmedReimb ? parseFloat(trimmedReimb) : 0;
    if (txType === "expense" && trimmedReimb && (Number.isNaN(numReimb) || numReimb < 0 || numReimb > numAmount)) {
      setError("報帳折抵金額須介於 0 與交易金額之間");
      return;
    }

    updateMutation.mutate({
      id: transaction.id,
      type: txType,
      amount: amount.trim(),
      ...(accountId ? { accountId } : {}),
      transferAccountId: txType === "transfer" ? transferAccountId || null : null,
      fundingAccountId: txType === "expense" ? fundingAccountId || null : null,
      categoryId: txType === "transfer" ? null : categoryId || null,
      occurredAt: d,
      note: note.trim() || null,
      statementMonth: isCredit ? statementMonth.trim() || null : null,
      reimbursableAmount: txType === "expense" && numReimb > 0 ? trimmedReimb : null,
      isReimbursement: txType === "income" ? isReimbursement : false,
      expenseScope: txType === "expense" ? expenseScope : null,
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        disableClose={updateMutation.isPending}
        maxWidth={860}
        title={isCredit ? "編輯信用卡交易" : "編輯交易紀錄"}
        subtitle={
          auto && sourceLabel ? `由「${sourceLabel}」排程自動產生（修改僅影響此筆）` : undefined
        }
        headerRight={
          <button
            type="button"
            className="btn ghost"
            onClick={() => setSplitTagOpen(true)}
            style={{
              fontSize: 12,
              padding: "4px 10px",
              color: "#a5b4fc",
              border: "1px solid rgba(99, 102, 241, 0.35)",
              background: "rgba(99, 102, 241, 0.1)",
            }}
            title="新增標籤或將此筆交易拆分給多個分類"
          >
            標籤 / 拆帳
          </button>
        }
      >
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {error && (
            <div
              style={{
                padding: "8px 12px",
                borderRadius: 8,
                background: "rgba(239, 68, 68, 0.15)",
                border: "1px solid rgba(239, 68, 68, 0.35)",
                color: "#fca5a5",
                fontSize: 12.5,
              }}
            >
              {error}
            </div>
          )}

          {/* Statement Summary (Full-Width Compact Banner) */}
          {transaction.statementSummary && (
            <div
              style={{
                padding: "7px 11px",
                borderRadius: 8,
                background: "rgba(99, 102, 241, 0.08)",
                border: "1px solid rgba(99, 102, 241, 0.24)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 11, color: "#a5b4fc", fontWeight: 600 }}>
                帳單摘要（銀行原始紀錄）
              </span>
              <span style={{ fontSize: 12.5, color: "var(--fg)", fontFamily: "monospace" }}>
                {transaction.statementSummary}
              </span>
            </div>
          )}

          {/* Main 2-Column Wide Grid (No Vertical Scrolling on Desktop) */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
              gap: 14,
              alignItems: "start",
            }}
          >
            {/* LEFT COLUMN: Core Transaction Fields */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Row 1: Type + Amount + Date */}
              <div style={{ display: "grid", gridTemplateColumns: "0.8fr 1fr 1.15fr", gap: 8 }}>
                <div>
                  <label style={LABEL_STYLE}>交易種類</label>
                  <select
                    value={txType}
                    onChange={(e) => {
                      const next = e.target.value as "expense" | "income" | "transfer";
                      setTxType(next);
                      if (next === "transfer") {
                        setCategoryId("");
                      } else {
                        setTransferAccountId("");
                        if (next !== (transaction.type ?? "expense")) setCategoryId("");
                      }
                    }}
                    style={INPUT_STYLE}
                  >
                    <option value="expense">支出</option>
                    <option value="income">收入</option>
                    <option value="transfer">轉帳</option>
                  </select>
                </div>
                <div>
                  <label style={LABEL_STYLE}>金額 ({transaction.currency})</label>
                  <AmountInput
                    value={amount}
                    onChange={setAmount}
                    required
                    style={{ ...INPUT_STYLE, fontFamily: "monospace", fontWeight: 700 }}
                  />
                </div>
                <div>
                  <label style={LABEL_STYLE}>消費 / 交易日期</label>
                  <input
                    type="date"
                    value={occurredAt}
                    onChange={(e) => setOccurredAt(e.target.value)}
                    required
                    style={INPUT_STYLE}
                  />
                </div>
              </div>

              {/* Row 2: Account + Category (or Transfer Target) */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div>
                  <label style={LABEL_STYLE}>{txType === "transfer" ? "轉出帳戶" : "帳戶 / 信用卡"}</label>
                  <select
                    value={accountId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setAccountId(nextId);
                      const nextAcc = allAccounts.find((a) => a.id === nextId);
                      if (nextAcc && nextAcc.type !== "credit") {
                        setStatementMonth("");
                      }
                    }}
                    style={INPUT_STYLE}
                  >
                    <AccountOptions accounts={allAccounts} />
                  </select>
                </div>

                {txType === "transfer" ? (
                  <div>
                    <label style={LABEL_STYLE}>轉入目標帳戶</label>
                    <select
                      value={transferAccountId}
                      onChange={(e) => setTransferAccountId(e.target.value)}
                      style={INPUT_STYLE}
                    >
                      <option value="">選擇目標帳戶</option>
                      <AccountOptions accounts={allAccounts.filter((a) => a.id !== accountId)} />
                    </select>
                  </div>
                ) : (
                  <div>
                    <label style={LABEL_STYLE}>分類</label>
                    <select
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      style={INPUT_STYLE}
                    >
                      <CategoryOptions
                        categories={categories}
                        kind={txType === "income" ? "income" : "expense"}
                      />
                    </select>
                  </div>
                )}
              </div>

              {/* Row 3: Credit Statement Month + Funding Source Override */}
              {(isCredit && cycleInfo) || txType === "expense" ? (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: isCredit && cycleInfo && txType === "expense" ? "1fr 1.25fr" : "1fr",
                    gap: 8,
                  }}
                >
                  {isCredit && cycleInfo && (
                    <div>
                      <label style={LABEL_STYLE}>計入帳單期數</label>
                      <select
                        value={statementMonth || cycleInfo.defaultKey}
                        onChange={(e) => setStatementMonth(e.target.value)}
                        style={INPUT_STYLE}
                      >
                        {statementMonth &&
                          !cycleInfo.options.some((o) => o.key === statementMonth) && (
                            <option value={statementMonth}>{statementMonth} 帳單（自訂）</option>
                          )}
                        {cycleInfo.options.map((o) => (
                          <option key={o.key} value={o.key}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {txType === "expense" && (
                    <div>
                      <label style={LABEL_STYLE} title="選填：覆寫虛擬子帳戶或專款歸屬，留空則依實體帳戶">
                        資金來源帳戶（選填）
                      </label>
                      <select
                        value={fundingAccountId}
                        onChange={(e) => setFundingAccountId(e.target.value)}
                        style={INPUT_STYLE}
                      >
                        <option value="">跟隨預設（不覆寫）</option>
                        {allAccounts
                          .filter((a) => !a.archived && a.type !== "credit" && a.type !== "loan")
                          .map((a) => {
                            const parent = a.parentId ? allAccounts.find((p) => p.id === a.parentId) : null;
                            const label = parent ? `${parent.name} ▸ ${a.name}（虛擬子帳戶）` : a.name;
                            return (
                              <option key={a.id} value={a.id}>
                                {label}
                              </option>
                            );
                          })}
                      </select>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Row 4: Note */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 3 }}>
                  <label style={{ fontSize: 11.5, color: "var(--muted)" }}>交易備註（個人記錄）</label>
                  <span style={{ fontSize: 10.5, color: "var(--muted)", opacity: 0.72 }}>
                    Enter 儲存 · Shift+Enter 換行
                  </span>
                </div>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="輸入個人備註、消費細節…"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      e.currentTarget.form?.requestSubmit();
                    }
                  }}
                  style={{ ...INPUT_STYLE, resize: "vertical", fontFamily: "inherit" }}
                />
              </div>

              {/* Income Reimbursement Flag */}
              {txType === "income" && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: isReimbursement ? "rgba(56, 189, 248, 0.1)" : "rgba(255, 255, 255, 0.03)",
                    border: isReimbursement ? "1px solid rgba(56, 189, 248, 0.35)" : "1px solid var(--border)",
                    cursor: "pointer",
                    fontSize: 12,
                    color: isReimbursement ? "#7dd3fc" : "var(--fg)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={isReimbursement}
                    onChange={(e) => setIsReimbursement(e.target.checked)}
                  />
                  <span>🧾 報帳退款入帳（加回銀行餘額，但不計入收入報表）</span>
                </label>
              )}
            </div>

            {/* RIGHT COLUMN: Budget Scope, Reimbursement, E-Invoice, Attachments */}
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {/* Expense Budget Scope: 👛 個人零用金 vs 🏠 家庭／原大類 */}
              {txType === "expense" && (() => {
                const isCashAcc = selectedAccount?.type === "cash";
                const effectiveScope: "allowance" | "category" =
                  expenseScope ?? (isCashAcc ? "allowance" : "category");
                return (
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 6,
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: "rgba(255, 255, 255, 0.03)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--fg)" }}>
                        預算歸屬（保留原分類）
                      </div>
                      <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 1 }}>
                        {effectiveScope === "allowance"
                          ? "計入零用金透視圖，不重複扣大類"
                          : "計入原大類預算（食/衣/住/樂…）"}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        onClick={() => setExpenseScope("allowance")}
                        style={{
                          padding: "3px 8px",
                          fontSize: 11,
                          fontWeight: 700,
                          borderRadius: 6,
                          cursor: "pointer",
                          border:
                            effectiveScope === "allowance"
                              ? "1px solid rgba(168, 85, 247, 0.6)"
                              : "1px solid var(--border)",
                          background:
                            effectiveScope === "allowance"
                              ? "rgba(168, 85, 247, 0.2)"
                              : "transparent",
                          color: effectiveScope === "allowance" ? "#e9d5ff" : "var(--muted)",
                        }}
                      >
                        👛 個人零用金
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpenseScope("category")}
                        style={{
                          padding: "3px 8px",
                          fontSize: 11,
                          fontWeight: 700,
                          borderRadius: 6,
                          cursor: "pointer",
                          border:
                            effectiveScope === "category"
                              ? "1px solid rgba(56, 189, 248, 0.6)"
                              : "1px solid var(--border)",
                          background:
                            effectiveScope === "category"
                              ? "rgba(56, 189, 248, 0.18)"
                              : "transparent",
                          color: effectiveScope === "category" ? "#bae6fd" : "var(--muted)",
                        }}
                      >
                        🏠 家庭大類
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Reimbursement Offset (Expense) */}
              {txType === "expense" && (() => {
                const numAmt = parseFloat(amount) || 0;
                const numReimb = parseFloat(reimbursableAmount) || 0;
                const netPreview = Math.max(0, numAmt - numReimb);
                const applyPct = (pct: number) => {
                  if (numAmt <= 0) return;
                  setReimbursableAmount(String(Math.round(numAmt * pct)));
                };
                return (
                  <div
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      background: numReimb > 0 ? "rgba(245, 158, 11, 0.09)" : "rgba(255, 255, 255, 0.03)",
                      border: numReimb > 0 ? "1px solid rgba(245, 158, 11, 0.35)" : "1px solid var(--border)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <label style={{ fontSize: 11.5, color: numReimb > 0 ? "#fcd34d" : "var(--muted)", fontWeight: 600 }}>
                        🧾 公司報帳／代墊折抵
                      </label>
                      <div style={{ display: "flex", gap: 4 }}>
                        {[
                          { label: "50%", pct: 0.5 },
                          { label: "2/3", pct: 2 / 3 },
                          { label: "100%", pct: 1 },
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            onClick={() => applyPct(btn.pct)}
                            style={{
                              padding: "1px 6px",
                              fontSize: 10.5,
                              fontWeight: 600,
                              borderRadius: 4,
                              border: "1px solid rgba(245, 158, 11, 0.35)",
                              background: "rgba(245, 158, 11, 0.14)",
                              color: "#fde68a",
                              cursor: "pointer",
                            }}
                          >
                            {btn.label}
                          </button>
                        ))}
                        {reimbursableAmount && (
                          <button
                            type="button"
                            onClick={() => setReimbursableAmount("")}
                            style={{
                              padding: "1px 5px",
                              fontSize: 10.5,
                              borderRadius: 4,
                              border: "1px solid var(--border)",
                              background: "transparent",
                              color: "var(--muted)",
                              cursor: "pointer",
                            }}
                          >
                            清除
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <AmountInput
                        value={reimbursableAmount}
                        onChange={setReimbursableAmount}
                        placeholder="0（未報帳留空）"
                        style={{ ...INPUT_STYLE, flex: 1, fontFamily: "monospace", fontWeight: 600 }}
                      />
                      {numReimb > 0 && (
                        <div style={{ fontSize: 11.5, fontFamily: "monospace", color: "#34d399", fontWeight: 700, whiteSpace: "nowrap" }}>
                          淨付 ${Math.round(netPreview).toLocaleString()}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Linked E-Invoice Itemized Receipt */}
              {resolvedEinvoice && (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(16, 185, 129, 0.08)",
                    border: "1px solid rgba(16, 185, 129, 0.28)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 4,
                      fontSize: 11.5,
                      gap: 6,
                    }}
                  >
                    <span style={{ color: "#34d399", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      🧾 {resolvedEinvoice.sellerName}
                    </span>
                    <span style={{ color: "var(--muted)", fontFamily: "monospace", fontSize: 10.5, flexShrink: 0 }}>
                      {resolvedEinvoice.invoiceNumber}
                    </span>
                  </div>
                  {resolvedEinvoice.items.length > 0 && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 110, overflowY: "auto" }}>
                      {resolvedEinvoice.items.map((it, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 8,
                            fontSize: 11.5,
                            color: "var(--fg)",
                          }}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {it.name}
                            {it.quantity !== 1 ? ` ×${it.quantity}` : ""}
                          </span>
                          <span
                            style={{
                              fontFamily: "monospace",
                              flexShrink: 0,
                              color: it.amountTwd < 0 ? "#34d399" : "var(--muted)",
                            }}
                          >
                            ${it.amountTwd.toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Attachments (Compact) */}
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "rgba(255, 255, 255, 0.02)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)", fontWeight: 600 }}>
                    單據 / PDF 附件
                  </span>
                  <label
                    style={{
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      margin: 0,
                      fontSize: 11.5,
                      color: "var(--primary)",
                      fontWeight: 600,
                    }}
                  >
                    <span>＋ 上傳</span>
                    <input
                      type="file"
                      style={{ display: "none" }}
                      accept=".pdf,.jpg,.jpeg,.png,.webp,.heic"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setUploading(true);
                        setUploadError(null);
                        try {
                          const formData = new FormData();
                          formData.append("file", file);
                          formData.append("transactionId", transaction.id);
                          const res = await fetch("/api/attachments", {
                            method: "POST",
                            body: formData,
                          });
                          if (!res.ok) {
                            const data = await res.json();
                            throw new Error(data.error || "上傳失敗");
                          }
                          await invalidateAll();
                        } catch (err: unknown) {
                          setUploadError(err instanceof Error && err.message ? err.message : "上傳失敗");
                        } finally {
                          setUploading(false);
                          e.target.value = "";
                        }
                      }}
                    />
                  </label>
                </div>
                {transaction.attachments && transaction.attachments.length > 0 ? (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                    {transaction.attachments.map((att) => (
                      <div
                        key={att.id}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "2px 7px",
                          borderRadius: 5,
                          background: "rgba(56, 189, 248, 0.12)",
                          border: "1px solid rgba(56, 189, 248, 0.25)",
                          fontSize: 11.5,
                        }}
                      >
                        <a
                          href={`/api/attachments/${att.id}`}
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "#38bdf8", textDecoration: "none" }}
                        >
                          {att.filename} ({(att.sizeBytes / 1024).toFixed(0)} KB)
                        </a>
                        <button
                          type="button"
                          className="btn ghost"
                          style={{ padding: "0 3px", fontSize: 10.5, color: "var(--expense)" }}
                          onClick={async () => {
                            const ok = await niceConfirm("刪除附件", `確定要刪除附件「${att.filename}」嗎？`, "danger");
                            if (ok) deleteAttachmentMutation.mutate({ id: att.id });
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>目前無附帶單據</div>
                )}
                {uploading && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>上傳中…</div>}
                {uploadError && <div style={{ fontSize: 11, color: "var(--expense)", marginTop: 4 }}>{uploadError}</div>}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: 10,
              paddingTop: 8,
              borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            }}
          >
            <button
              type="button"
              className="btn ghost"
              onClick={onClose}
              disabled={updateMutation.isPending}
            >
              取消
            </button>
            <button type="submit" className="btn" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "儲存中…" : "儲存變更"}
            </button>
          </div>
        </form>
      </Modal>

      {splitTagOpen && (
        <SplitAndTagModal
          transactionId={transaction.id}
          title={transaction.note || transaction.statementSummary || "交易明細"}
          amountMinor={BigInt(transaction.amountMinor)}
          currency={transaction.currency}
          onClose={() => {
            setSplitTagOpen(false);
            void invalidateAll();
          }}
        />
      )}
    </>
  );
}

/** Unified alias so any consumer can edit any transaction (bank, cash, or credit card). */
export const EditTransactionModal = EditCreditTransactionModal;
