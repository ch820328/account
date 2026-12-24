"use client";

import { useState } from "react";
import { Amount } from "@/components/Amount";
import { SkeletonList } from "@/components/Skeleton";
import { ZeroState } from "@/components/ZeroState";
import { EditTransactionModal } from "@/components/credit/EditCreditTransactionModal";
import type { AccountOptionItem } from "@/components/AccountOptions";
import type { CategoryOptionItem } from "@/components/CategoryOptions";
import { getCategoryFullName } from "@/lib/categories";
import { niceConfirm } from "@/lib/confirm";
import { fmt, fmtDate } from "@/lib/format";
import { transactionSourceLabel } from "@/lib/labels";
import { trpc } from "@/lib/trpc";

export type TransactionRow = {
  id: string;
  type: "income" | "expense" | "transfer";
  amountMinor: bigint;
  currency: string;
  occurredAt: Date;
  statementSummary?: string | null;
  note: string | null;
  source?: string | null;
  accountId: string;
  accountName: string;
  accountType?: string | null;
  transferAccountId?: string | null;
  transferAccountName: string | null;
  fundingAccountId?: string | null;
  fundingAccountName?: string | null;
  categoryId: string | null;
  categoryName: string | null;
  isPaid?: boolean;
  statementMonth?: string | null;
  reimbursableMinor?: bigint | null;
  reimbursedAt?: Date | null;
  reimbursedTxId?: string | null;
  reimbursedTx?: {
    id: string;
    occurredAt: Date;
    note: string | null;
    source: string | null;
    amountMinor: bigint;
    currency: string;
  } | null;
  isReimbursement?: boolean;
  expenseScope?: "allowance" | "category" | null;
  attachments?: { id: string; filename: string; contentType: string; sizeBytes: number }[];
  einvoice?: {
    id: string;
    invoiceNumber: string;
    invoiceDate: string;
    sellerName: string;
    totalAmountMinor: bigint;
    items: { name: string; quantity: number; unitPriceTwd: number; amountTwd: number }[];
  } | null;
};

function TransactionItem({
  t,
  accounts,
  categories,
  editing,
  onStartEdit,
  onDelete,
}: {
  t: TransactionRow;
  accounts: AccountOptionItem[];
  categories: CategoryOptionItem[];
  editing: boolean;
  onStartEdit: () => void;
  onDelete: () => void;
}) {
  const sourceLabel = transactionSourceLabel(t.source);

  return (
    <div
      className={`ff3-card ff3-tx-row${editing ? " editing" : ""}`}
      style={{ marginBottom: 8, padding: "14px 18px" }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          width: "100%",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div
          style={{
            cursor: "pointer",
            display: "flex",
            flexDirection: "column",
            gap: 6,
            flex: 1,
            minWidth: 220,
          }}
          onClick={onStartEdit}
          title="點擊編輯"
        >
          {/* Firefly Flow Pills */}
          <div className="ff3-tx-flow">
            <span className="ff3-acc-pill">{t.accountName}</span>
            <span className="ff3-arrow">→</span>
            {t.type === "transfer" ? (
              <span className="ff3-acc-pill">{t.transferAccountName ?? "目標帳戶"}</span>
            ) : (() => {
              const fullName = getCategoryFullName(t.categoryId, categories);
              const isUncat = !t.categoryId || fullName === "未分類";
              return (
                <span
                  className="ff3-badge"
                  style={
                    isUncat
                      ? {
                          border: "1.5px solid #ef4444",
                          background: "rgba(239, 68, 68, 0.16)",
                          color: "#fca5a5",
                          boxShadow: "0 0 6px rgba(239, 68, 68, 0.25)",
                          fontWeight: 700,
                        }
                      : undefined
                  }
                >
                  {isUncat ? "未分類" : fullName}
                </span>
              );
            })()}
            {sourceLabel && (
              <span
                className="ff3-badge"
                style={{ background: "rgba(255,255,255,0.08)", color: "var(--muted)" }}
              >
                {sourceLabel}
              </span>
            )}
          </div>

          <div
            style={{
              fontSize: 12,
              color: "var(--muted)",
              display: "flex",
              gap: 8,
              alignItems: "center",
              flexWrap: "wrap",
            }}
          >
            <span>{fmtDate(t.occurredAt)}</span>
            {t.note && <span style={{ color: "var(--fg)", fontWeight: 500 }}>• {t.note}</span>}
            {t.statementSummary && (
              <span
                style={{
                  fontSize: 11.5,
                  color: t.note ? "var(--muted)" : "var(--fg)",
                  opacity: t.note ? 0.8 : 1,
                }}
                title={`帳單摘要：${t.statementSummary}`}
              >
                • {t.statementSummary}
              </span>
            )}
            {t.fundingAccountName && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  background: "rgba(245, 158, 11, 0.14)",
                  color: "#fcd34d",
                  border: "1px solid rgba(245, 158, 11, 0.35)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 600,
                }}
                title={`資金來源覆寫：由「${t.fundingAccountName}」支應（不影響實體扣款帳戶對帳）`}
              >
                💰 {t.fundingAccountName}
              </span>
            )}
            {t.type === "expense" && t.expenseScope === "allowance" && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  background: "rgba(168, 85, 247, 0.16)",
                  color: "#d8b4fe",
                  border: "1px solid rgba(168, 85, 247, 0.38)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 600,
                }}
                title="歸屬個人零用金（保留原分類供零用金透視圖統計）"
              >
                👛 個人零用金
              </span>
            )}
            {t.type === "expense" && t.expenseScope === "category" && t.accountName?.includes("現金") && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                  background: "rgba(56, 189, 248, 0.14)",
                  color: "#7dd3fc",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 600,
                }}
                title="此筆現金支出歸屬家庭／原大類預算（不計入個人零用金）"
              >
                🏠 家庭大類
              </span>
            )}
            {t.type === "expense" && t.reimbursableMinor && t.reimbursableMinor > 0n && (() => {
              const netMinor = t.amountMinor > t.reimbursableMinor ? t.amountMinor - t.reimbursableMinor : 0n;
              const settled = Boolean(t.reimbursedAt);
              const linkedPayroll = settled && t.reimbursedTx?.source === "payroll";
              const linkedDateLabel = t.reimbursedTx ? fmtDate(t.reimbursedTx.occurredAt) : null;
              return (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    background: settled ? "rgba(16, 185, 129, 0.14)" : "rgba(245, 158, 11, 0.16)",
                    color: settled ? "#34d399" : "#fbbf24",
                    border: settled
                      ? "1px solid rgba(16, 185, 129, 0.35)"
                      : "1px solid rgba(245, 158, 11, 0.42)",
                    borderRadius: 4,
                    padding: "1px 6px",
                    fontSize: 11,
                    fontWeight: 600,
                    fontFamily: "monospace",
                  }}
                  title={
                    settled
                      ? `已報帳核銷（${fmtDate(t.reimbursedAt!)}${linkedPayroll && linkedDateLabel ? ` · 關聯 ${linkedDateLabel} 薪資單` : ""}）：折抵 ${fmt(t.reimbursableMinor, t.currency)}，實付淨額 ${fmt(netMinor, t.currency)}${t.reimbursedTx?.note ? `\n對應入帳：${t.reimbursedTx.note}` : ""}`
                      : `待報帳應收（保守不計入淨值）：預計折抵 ${fmt(t.reimbursableMinor, t.currency)}，預算與報表實付淨額 ${fmt(netMinor, t.currency)}`
                  }
                >
                  {settled ? (linkedPayroll ? `✓ 已隨 ${linkedDateLabel} 薪資核銷` : "✓ 已報帳") : "🧾 待報帳"} −{fmt(t.reimbursableMinor, t.currency)} → 淨 {fmt(netMinor, t.currency)}
                </span>
              );
            })()}
            {t.type === "income" && t.isReimbursement && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "rgba(56, 189, 248, 0.14)",
                  color: "#7dd3fc",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 600,
                }}
                title="報帳退款入帳：已加回銀行真實餘額，但不計入薪資／個人收入報表"
              >
                🧾 報帳入帳（不計入收入）
              </span>
            )}
            {t.einvoice && (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  background: "rgba(16, 185, 129, 0.14)",
                  color: "#34d399",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  borderRadius: 4,
                  padding: "1px 6px",
                  fontSize: 11,
                  fontWeight: 600,
                }}
                title={`${t.einvoice.sellerName}（${t.einvoice.invoiceNumber}）：${t.einvoice.items.map((it) => `${it.name} $${it.amountTwd}`).join("、")}`}
              >
                🧾 發票 {t.einvoice.items.length} 項
              </span>
            )}
            {t.attachments && t.attachments.length > 0 && (
              <span
                style={{
                  display: "inline-flex",
                  gap: 6,
                  alignItems: "center",
                  flexWrap: "wrap",
                  marginLeft: 4,
                }}
              >
                {t.attachments.map((att) => (
                  <a
                    key={att.id}
                    href={`/api/attachments/${att.id}`}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      background: "rgba(56, 189, 248, 0.15)",
                      color: "#38bdf8",
                      border: "1px solid rgba(56, 189, 248, 0.3)",
                      borderRadius: 4,
                      padding: "1px 6px",
                      fontSize: 11,
                      textDecoration: "none",
                      fontWeight: 500,
                    }}
                    title={`預覽附件: ${att.filename} (${(att.sizeBytes / 1024).toFixed(0)} KB)`}
                  >
                    {att.filename}
                  </a>
                ))}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 700 }}>
            <Amount
              value={t.amountMinor}
              currency={t.currency}
              kind={t.type === "expense" ? "expense" : t.type === "income" ? "income" : "neutral"}
              signed={t.type !== "transfer"}
            />
          </div>

          {(() => {
            const currentAccount = accounts?.find((a) => a.id === t.accountId);
            const isCreditCard = currentAccount
              ? currentAccount.type === "credit"
              : t.accountType === "credit";

            if (!isCreditCard) {
              return (
                <span
                  style={{
                    fontSize: 11,
                    padding: "3px 8px",
                    background: "rgba(53, 196, 141, 0.12)",
                    color: "var(--income)",
                    borderRadius: 4,
                    whiteSpace: "nowrap",
                  }}
                >
                  ● 已扣款
                </span>
              );
            }

            const monthLabel = t.statementMonth
              ? `${t.statementMonth.slice(5)}月帳單`
              : "帳單待入";

            return (
              <span
                style={{
                  fontSize: 11,
                  padding: "3px 8px",
                  background: "rgba(99, 102, 241, 0.15)",
                  color: "#a5b4fc",
                  borderRadius: 4,
                  whiteSpace: "nowrap",
                  fontWeight: 600,
                  border: "1px solid rgba(99, 102, 241, 0.25)",
                }}
                title={t.statementMonth ? `${t.statementMonth} 期帳單` : "依結帳日自動計算"}
              >
                {monthLabel}
              </span>
            );
          })()}

          <button
            type="button"
            className="btn ghost"
            style={{ fontSize: 12, padding: "4px 8px" }}
            onClick={onStartEdit}
          >
            編輯
          </button>
          <button
            type="button"
            className="btn ghost"
            style={{ fontSize: 12, padding: "4px 8px", color: "var(--expense)" }}
            onClick={onDelete}
          >
            刪除
          </button>
        </div>
      </div>
    </div>
  );
}

export function TransactionList({
  data,
  loading,
  accounts: accountsProp,
  categories: categoriesProp,
  invalidate,
}: {
  data: TransactionRow[] | { items?: TransactionRow[] } | undefined;
  loading: boolean;
  accounts?: AccountOptionItem[];
  categories?: CategoryOptionItem[];
  invalidate: () => Promise<unknown>;
}) {
  const accountsQuery = trpc.accounts.list.useQuery(undefined, { enabled: !accountsProp });
  const categoriesQuery = trpc.categories.list.useQuery(undefined, { enabled: !categoriesProp });
  const rawAccountsInput = accountsProp || accountsQuery.data;
  const accountsList: AccountOptionItem[] = Array.isArray(rawAccountsInput)
    ? rawAccountsInput
    : ((rawAccountsInput as { data?: AccountOptionItem[] } | undefined)?.data ?? []);
  const rawCategoriesInput = categoriesProp || categoriesQuery.data;
  const categoriesList: CategoryOptionItem[] = Array.isArray(rawCategoriesInput)
    ? rawCategoriesInput
    : ((rawCategoriesInput as { data?: CategoryOptionItem[] } | undefined)?.data ?? []);

  const [editingId, setEditingId] = useState<string | null>(null);
  const removeMutation = trpc.transactions.delete.useMutation({
    onSuccess: () => invalidate(),
  });

  const rows: TransactionRow[] = Array.isArray(data) ? data : data?.items || [];
  const editingTx = editingId ? rows.find((r) => r.id === editingId) ?? null : null;

  if (loading) return <SkeletonList rows={5} />;
  if (!rows || rows.length === 0) {
    return (
      <ZeroState
        icon="○"
        title="尚無交易紀錄"
        description="您可以透過快速記帳新增第一筆收支，或是調整篩選條件。"
        actionText="去記錄"
        actionHref="/entry"
      />
    );
  }

  return (
    <>
      <div className="list">
        {rows.map((t) => (
          <TransactionItem
            key={t.id}
            t={t}
            accounts={accountsList}
            categories={categoriesList}
            editing={editingId === t.id}
            onStartEdit={() => setEditingId(t.id)}
            onDelete={async () => {
              const ok = await niceConfirm("刪除交易", "確定要刪除這筆交易嗎？", "danger");
              if (ok) removeMutation.mutate({ id: t.id });
            }}
          />
        ))}
      </div>

      <EditTransactionModal
        open={Boolean(editingTx)}
        onClose={() => setEditingId(null)}
        transaction={editingTx}
        accounts={accountsList}
        categories={categoriesList}
        onSuccess={invalidate}
      />
    </>
  );
}
