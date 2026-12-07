"use client";

import { AmountInput } from "@/components/AmountInput";
import { fmt } from "@/lib/format";
import { TAIWAN_BANKS } from "@/lib/banks";
import { trpc } from "@/lib/trpc";
import { toDecimalString } from "@acc/money";
import Link from "next/link";
import { useEffect, useState } from "react";

export type AccountRow = {
  accountId: string;
  name: string;
  type: string;
  currency: string;
  balanceMinor: bigint;
  isLiability: boolean;
  balanceBaseMinor?: bigint;
  baseCurrency?: string;
  parentId?: string | null;
  bankCode?: string | null;
  accountNumber?: string | null;
  billingDay?: number | null;
  repaymentDay?: number | null;
  balanceUpdatedAt?: Date | string | null;
  cardNumber?: string | null;
  cardExpiry?: string | null;
  cardBrand?: string | null;
  archived?: boolean;
  createdAt?: Date | string | null;
};

export interface GroupedAccount {
  id: string;
  name: string;
  subtitle: string;
  accounts: AccountRow[];
  totalBaseMinor: bigint;
  totalsByCurrency: {
    currency: string;
    balanceMinor: bigint;
    assetBalanceMinor: bigint;
    creditBalanceMinor: bigint;
    hasAsset: boolean;
    hasCredit: boolean;
    netBalanceMinor: bigint;
  }[];
  foreignEquivalentBaseMinor: bigint;
}

export function parseErrorMessage(err: any): string {
  const msg = err.message || String(err);
  try {
    if (msg.startsWith("[") && msg.endsWith("]")) {
      const parsed = JSON.parse(msg);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const first = parsed[0];
        const fieldNameMap: Record<string, string> = {
          name: "名稱",
          currency: "幣別",
          openingBalance: "目前餘額",
          bankCode: "銀行代碼",
          accountNumber: "銀行帳號",
        };
        const path = first.path?.[0];
        const field = fieldNameMap[path] || path || "";
        const m = first.message;
        if (m.includes("at least 1 character") || m.includes("Required")) {
          return `${field || "欄位"}不能為空`;
        }
        return `${field ? field + "：" : ""}${m}`;
      }
    }
  } catch { }
  return msg;
}

export function getAccountMeta(a: AccountRow, omitBank = false) {
  const parts: string[] = [];
  parts.push(a.currency);
  if (a.bankCode && !omitBank) {
    parts.push(`${TAIWAN_BANKS[a.bankCode] || a.bankCode} (${a.bankCode})`);
  }
  if (a.type === "credit") {
    parts.push(`信用卡`);
    if (a.billingDay) parts.push(`結帳日: 每月 ${a.billingDay} 日`);
    if (a.repaymentDay) parts.push(`繳款日: 每月 ${a.repaymentDay} 日`);
  }
  return parts.join(" · ");
}

export function PhysicalCreditCard({
  a,
  name,
  isEditingMeta,
  editingMetaId,
  editName,
  editParentId,
  editBankCode,
  editBillingDay,
  editCardNumber,
  editCardExpiry,
  editCardBrand,
  setEditingMetaId,
  setEditName,
  setEditParentId,
  setEditBankCode,
  setEditBillingDay,
  setEditCardNumber,
  setEditCardExpiry,
  setEditCardBrand,
  setBalanceDraft,
  balanceDraft,
  assetAccounts,
  invalidate,
  setError,
  onSave,
}: {
  a: AccountRow;
  name: string;
  isEditingMeta: boolean;
  editingMetaId: string | null;
  editName: string;
  editParentId: string;
  editBankCode: string;
  editBillingDay: string;
  editCardNumber: string;
  editCardExpiry: string;
  editCardBrand: string;
  setEditingMetaId: (id: string | null) => void;
  setEditName: (v: string) => void;
  setEditParentId: (v: string) => void;
  setEditBankCode: (v: string) => void;
  setEditBillingDay: (v: string) => void;
  setEditCardNumber: (v: string) => void;
  setEditCardExpiry: (v: string) => void;
  setEditCardBrand: (v: string) => void;
  setBalanceDraft: (v: string) => void;
  balanceDraft: string;
  assetAccounts: AccountRow[];
  invalidate: () => void;
  setError: (msg: string | null) => void;
  onSave: (
    id: string,
    name: string,
    parentId: string,
    bankCode: string,
    billingDay: string,
    cardNumber: string,
    cardExpiry: string,
    cardBrand: string,
    balance?: string,
    prevBalanceMinor?: bigint
  ) => void;
}) {
  const [showRepayForm, setShowRepayForm] = useState(false);

  const formatCardNumber = (num?: string | null): string => {
    if (!num) return "•••• •••• •••• ••••";
    const cleaned = num.replace(/\s+/g, "");
    if (cleaned.length <= 4) return `•••• •••• •••• ${cleaned}`;
    return "•••• •••• •••• " + cleaned.slice(-4);
  };

  const renderCardBrandLogo = (brand?: string | null) => {
    const b = brand?.toLowerCase() || "visa";
    if (b === "visa")
      return <span style={{ fontStyle: "italic", fontWeight: 800, fontSize: "16px", color: "#f8fafc", fontFamily: "sans-serif" }}>VISA</span>;
    if (b === "mastercard")
      return <span style={{ fontWeight: 800, fontSize: "14px", color: "#eb001b", fontFamily: "sans-serif" }}>MasterCard</span>;
    if (b === "jcb")
      return (
        <span style={{ fontWeight: 800, fontSize: "14px", letterSpacing: "0.5px", fontFamily: "sans-serif" }}>
          <span style={{ color: "#005baa" }}>J</span>
          <span style={{ color: "#e3001b" }}>C</span>
          <span style={{ color: "#00933b" }}>B</span>
        </span>
      );
    if (b === "amex")
      return <span style={{ fontWeight: 800, fontSize: "13px", color: "#007bc1", textShadow: "1px 1px 0 #fff", fontFamily: "sans-serif" }}>AMEX</span>;
    return <span style={{ fontWeight: 700, textTransform: "uppercase" }}>{b}</span>;
  };

  return (
    <div
      style={{
        padding: "14px 16px",
        borderRadius: 10,
        background: "rgba(255, 255, 255, 0.02)",
        border: "1px solid rgba(255, 255, 255, 0.06)",
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", gap: "20px", alignItems: "flex-start" }}>
        <div className="physical-credit-card">
          <div className="card-top">
            <span className="card-bank-name">{a.name}</span>
            {renderCardBrandLogo(a.cardBrand)}
          </div>
          <div className="card-middle">
            <div className="card-chip" style={{ marginBottom: "8px" }}></div>
            <div className="card-number">{formatCardNumber(a.cardNumber)}</div>
          </div>
          <div className="card-bottom">
            <div>
              <div className="card-holder">Card Currency</div>
              <div className="card-holder-name">
                {a.currency} {name}
              </div>
            </div>
            <div className="card-meta-row">
              <div className="card-meta-item">
                <span className="card-meta-label">EXPIRY</span>
                <span className="card-meta-value">{a.cardExpiry || "---"}</span>
              </div>
            </div>
          </div>
        </div>

        <div style={{ flex: 1, minWidth: "280px", display: "flex", flexDirection: "column", gap: "10px" }}>
          <CreditCardStatement
            accountId={a.accountId}
            currency={a.currency}
            billingDayProp={a.billingDay}
            repaymentDayProp={a.repaymentDay}
            assetAccounts={assetAccounts}
            onRepaid={invalidate}
            onError={(msg) => setError(msg)}
            showRepayForm={showRepayForm}
            setShowRepayForm={setShowRepayForm}
            headerActions={
              <div className="row-inline">
                <button
                  className="btn ghost"
                  type="button"
                  onClick={() => setShowRepayForm(!showRepayForm)}
                  style={{ padding: "4px 8px", fontSize: "11px", whiteSpace: "nowrap" }}
                >
                  {showRepayForm ? "取消" : "手動還款"}
                </button>
                <button
                  className="btn ghost"
                  type="button"
                  title={editingMetaId === a.accountId ? "收合" : "編輯"}
                  onClick={() => {
                    setEditingMetaId(editingMetaId === a.accountId ? null : a.accountId);
                    setEditName(a.name);
                    setEditParentId(a.parentId ?? "");
                    setEditBankCode(a.bankCode ?? "");
                    setEditBillingDay(a.billingDay ? String(a.billingDay) : "");
                    setEditCardNumber(a.cardNumber ?? "");
                    setEditCardExpiry(a.cardExpiry ?? "");
                    setEditCardBrand(a.cardBrand ?? "visa");
                    setBalanceDraft(toDecimalString({ amount: a.balanceMinor, currency: a.currency }));
                  }}
                  style={{ padding: "4px 6px", display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}
                >
                  {editingMetaId === a.accountId ? (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  ) : (
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                      <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                    </svg>
                  )}
                </button>
                {editingMetaId !== a.accountId && (
                  <Link
                    className="btn ghost"
                    href={`/transactions?account=${a.accountId}`}
                    title="明細"
                    style={{ padding: "4px 6px", display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                      <polyline points="14 2 14 8 20 8"></polyline>
                      <line x1="16" y1="13" x2="8" y2="13"></line>
                      <line x1="16" y1="17" x2="8" y2="17"></line>
                      <polyline points="10 9 9 9 8 9"></polyline>
                    </svg>
                  </Link>
                )}
              </div>
            }
          />
        </div>
      </div>

      {isEditingMeta && (
        <div className="row-edit-panel" style={{ marginTop: "16px" }}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSave(a.accountId, editName, editParentId, editBankCode, editBillingDay, editCardNumber, editCardExpiry, editCardBrand, balanceDraft, a.balanceMinor);
            }}
          >
            <div className="grid cols-3">
              <label>
                帳戶名稱
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </label>
              <label>
                銀行代碼 (可選)
                <input value={editBankCode} onChange={(e) => setEditBankCode(e.target.value)} maxLength={3} />
              </label>
              <label>
                目前餘額 ({a.currency})
                <AmountInput value={balanceDraft} onChange={setBalanceDraft} />
              </label>
            </div>
            <div className="grid cols-3" style={{ marginTop: 10 }}>
              <label>
                卡片種類
                <select value={editCardBrand} onChange={(e) => setEditCardBrand(e.target.value)}>
                  <option value="visa">VISA</option>
                  <option value="mastercard">MasterCard</option>
                  <option value="jcb">JCB</option>
                  <option value="amex">AMEX</option>
                </select>
              </label>
              <label>
                卡片末四碼或識別號
                <input placeholder="例如: 1234" value={editCardNumber} onChange={(e) => setEditCardNumber(e.target.value)} />
              </label>
              <label>
                有效期限 (MM/YY，選填)
                <input placeholder="例如: 12/28" value={editCardExpiry} onChange={(e) => setEditCardExpiry(e.target.value)} />
              </label>
            </div>
            <div className="grid cols-2" style={{ marginTop: 10 }}>
              <label>
                結帳日 (每月的幾號)
                <input type="number" min={1} max={31} value={editBillingDay} onChange={(e) => setEditBillingDay(e.target.value)} />
              </label>
              <label style={{ color: "var(--accent)", fontWeight: "600" }}>
                🔗 對應自動扣款 / 還錢銀行帳戶（還錢帳戶）
                <select value={editParentId} onChange={(e) => setEditParentId(e.target.value)}>
                  <option value="">(自動依名稱配對 / 獨立帳戶)</option>
                  {assetAccounts
                    .filter((b) => b.type === "bank")
                    .map((b) => (
                      <option key={b.accountId} value={b.accountId}>
                        🏦 {b.name} ({b.currency})
                      </option>
                    ))}
                </select>
              </label>
            </div>
            <div className="row-inline" style={{ marginTop: "16px", justifyContent: "center", gap: "10px" }}>
              <button className="btn sm" type="submit">
                儲存設定
              </button>
              <button type="button" className="btn ghost sm" onClick={() => setEditingMetaId(null)}>
                取消
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export function CreditCardStatement({
  accountId,
  currency,
  billingDayProp,
  repaymentDayProp,
  assetAccounts,
  onRepaid,
  onError,
  showRepayForm,
  setShowRepayForm,
  headerActions,
}: {
  accountId: string;
  currency: string;
  billingDayProp?: number | null;
  repaymentDayProp?: number | null;
  assetAccounts: AccountRow[];
  onRepaid: () => void;
  onError?: (msg: string) => void;
  showRepayForm: boolean;
  setShowRepayForm: (val: boolean) => void;
  headerActions?: React.ReactNode;
}) {
  const billing = trpc.accounts.creditCardBilling.useQuery({ accountId }, { staleTime: 30_000 });
  const repayMutation = trpc.transactions.create.useMutation({
    onSuccess: () => {
      billing.refetch();
      onRepaid();
    },
    onError: (e) => {
      onError?.(parseErrorMessage(e));
    },
  });

  const [fromAccountId, setFromAccountId] = useState("");
  const [repayAmount, setRepayAmount] = useState("");
  const [repayDate, setRepayDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const [openCycle, setOpenCycle] = useState<"current" | "unbilled" | null>(null);

  useEffect(() => {
    if (billing.data) {
      const targetMinor =
        billing.data.currentStatement.dueMinor > 0n
          ? billing.data.currentStatement.dueMinor
          : billing.data.currentOutstandingMinor;
      setRepayAmount(toDecimalString({ amount: targetMinor, currency }));
    }
  }, [billing.data, currency]);

  useEffect(() => {
    const defaultFrom = assetAccounts.find((a) => a.type === "bank")?.accountId || assetAccounts[0]?.accountId;
    if (defaultFrom) {
      setFromAccountId(defaultFrom);
    }
  }, [assetAccounts]);

  if (billing.isLoading) {
    return <div className="muted" style={{ fontSize: "12px", marginTop: "8px" }}>載入帳單期數與明細中…</div>;
  }
  if (!billing.data) return null;

  const {
    billingDay,
    repaymentDay,
    currentOutstandingMinor,
    installmentRemainingMinor,
    unbilled,
    currentStatement,
  } = billing.data;

  const handleRepay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fromAccountId || !repayAmount) return;
    setError(null);
    repayMutation.mutate(
      {
        accountId: fromAccountId,
        type: "transfer",
        transferAccountId: accountId,
        amount: repayAmount,
        currency,
        occurredAt: new Date(repayDate),
        note: `結清信用卡帳單 (${currentStatement.statementName})`,
      },
      {
        onError: (err) => setError(err.message),
        onSuccess: () => {
          setShowRepayForm(false);
          setError(null);
        },
      }
    );
  };

  const renderTransactionRow = (t: {
    id: string;
    occurredAt: Date | string;
    statementSummary?: string | null;
    note: string | null;
    categoryName: string | null;
    amountMinor: bigint;
    type: string;
  }) => {
    const dateStr = typeof t.occurredAt === "string" ? t.occurredAt.slice(0, 10) : new Date(t.occurredAt).toISOString().slice(0, 10);
    const isIncome = t.type === "income";
    return (
      <div
        key={t.id}
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "7px 12px",
          borderBottom: "1px solid rgba(255, 255, 255, 0.04)",
          fontSize: "12px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0 }}>
          <span className="number-mono" style={{ color: "var(--muted)", fontSize: "11px", flexShrink: 0 }}>
            {dateStr}
          </span>
          <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {t.note || t.statementSummary || (t.type === "transfer" ? "還款轉帳" : "一般消費")}
          </span>
          {t.note && t.statementSummary && (
            <span
              style={{
                fontSize: "10.5px",
                color: "var(--muted)",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                maxWidth: 180,
              }}
              title={`帳單摘要：${t.statementSummary}`}
            >
              📄 {t.statementSummary}
            </span>
          )}
          {t.categoryName && (
            <span
              style={{
                fontSize: "10px",
                padding: "1px 6px",
                borderRadius: "4px",
                background: "rgba(255,255,255,0.06)",
                color: "var(--muted)",
                flexShrink: 0,
              }}
            >
              {t.categoryName}
            </span>
          )}
        </div>
        <span
          className="number-mono"
          style={{
            fontWeight: 600,
            color: isIncome ? "var(--income)" : "var(--expense)",
            flexShrink: 0,
            marginLeft: 8,
          }}
        >
          {isIncome ? "+" : "−"}
          {fmt(t.amountMinor, currency)}
        </span>
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      {/* 1. 合併第一行：每月結帳/繳款日 + 預期應付合計 + 操作按鈕 */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "10px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
          <span className="secondary" style={{ fontSize: "13px", color: "var(--muted)", fontWeight: 500 }}>
            📅 結帳日：每月 {billingDayProp ?? billingDay} 日 · 繳款日：每月 {repaymentDayProp ?? repaymentDay} 日
          </span>
          <span
            style={{
              fontSize: "12px",
              padding: "3px 10px",
              borderRadius: "6px",
              background: "rgba(255, 255, 255, 0.04)",
              border: "1px solid rgba(255, 255, 255, 0.08)",
              color: "var(--muted)",
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
            }}
          >
            <span>本期＋未結帳合計</span>
            <strong
              className="number-mono"
              style={{
                fontSize: "13.5px",
                color: currentOutstandingMinor > 0n ? "var(--expense)" : "var(--income)",
              }}
            >
              {fmt(currentOutstandingMinor, currency)}
            </strong>
          </span>
          {installmentRemainingMinor > 0n && (
            <span
              style={{
                fontSize: "12px",
                padding: "3px 10px",
                borderRadius: "6px",
                background: "rgba(255, 255, 255, 0.03)",
                border: "1px solid rgba(255, 255, 255, 0.07)",
                color: "var(--muted)",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <span>分期未到期</span>
              <strong className="number-mono" style={{ color: "var(--text)" }}>
                {fmt(installmentRemainingMinor, currency)}
              </strong>
            </span>
          )}
        </div>

        {headerActions}
      </div>

      {/* 2. 本期已出帳帳單 & 下期未結帳金額 — 並排一行兩個，收合時直接顯示總額 */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: "10px",
        }}
      >
        {/* Left: 本期已出帳帳單 */}
        <button
          type="button"
          onClick={() => setOpenCycle(openCycle === "current" ? null : "current")}
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            border:
              openCycle === "current"
                ? "1px solid rgba(255, 107, 107, 0.65)"
                : currentStatement.totalMinor > 0n
                  ? "1px solid rgba(255, 107, 107, 0.3)"
                  : "1px solid rgba(255, 255, 255, 0.08)",
            background:
              openCycle === "current"
                ? "rgba(255, 107, 107, 0.08)"
                : "rgba(255, 255, 255, 0.02)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            cursor: "pointer",
            textAlign: "left",
            width: "100%",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: "13.5px", fontWeight: 700, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              📑 {currentStatement.statementName}
            </div>
            <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {currentStatement.cycleStart} ~ {currentStatement.cycleEnd} · 截止 {currentStatement.dueDate}
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, gap: 2 }}>
            <span
              className="number-mono"
              style={{
                fontSize: "15px",
                fontWeight: 800,
                color: currentStatement.totalMinor > 0n ? "var(--expense)" : "var(--income)",
                whiteSpace: "nowrap",
              }}
            >
              {fmt(currentStatement.totalMinor, currency)}
            </span>
            <span style={{ fontSize: "11px", color: "var(--muted)", whiteSpace: "nowrap" }}>
              {currentStatement.transactions.length} 筆 {openCycle === "current" ? "▲" : "▼"}
            </span>
          </div>
        </button>

        {/* Right: 下期未結帳金額 */}
        <button
          type="button"
          onClick={() => setOpenCycle(openCycle === "unbilled" ? null : "unbilled")}
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            border:
              openCycle === "unbilled"
                ? "1px solid rgba(96, 165, 250, 0.65)"
                : "1px solid rgba(255, 255, 255, 0.08)",
            background:
              openCycle === "unbilled"
                ? "rgba(59, 130, 246, 0.08)"
                : "rgba(255, 255, 255, 0.02)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            cursor: "pointer",
            textAlign: "left",
            width: "100%",
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: "13.5px", fontWeight: 700, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              ⏳ 未結帳金額
            </div>
            <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {unbilled.cycleStart} ~ 至今 · 每月 {billingDay} 號結帳
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0, gap: 2 }}>
            <span
              className="number-mono"
              style={{
                fontSize: "15px",
                fontWeight: 800,
                color: "var(--text)",
                whiteSpace: "nowrap",
              }}
            >
              {fmt(unbilled.totalMinor, currency)}
            </span>
            <span style={{ fontSize: "11px", color: "var(--muted)", whiteSpace: "nowrap" }}>
              {unbilled.transactions.length} 筆 {openCycle === "unbilled" ? "▲" : "▼"}
            </span>
          </div>
        </button>
      </div>

      {/* Expanded Panel: Current Statement Details */}
      {openCycle === "current" && (
        <div
          style={{
            border: "1px solid rgba(255, 107, 107, 0.3)",
            borderRadius: "8px",
            background: "rgba(255, 107, 107, 0.03)",
            overflow: "hidden",
          }}
        >
          {currentStatement.transactions.length === 0 ? (
            <div style={{ padding: "16px", textAlign: "center", color: "var(--muted)", fontSize: "12px" }}>
              本期帳單週期內無刷卡紀錄
            </div>
          ) : (
            <div style={{ maxHeight: "280px", overflowY: "auto" }}>
              {currentStatement.transactions.map(renderTransactionRow)}
            </div>
          )}

          <div
            style={{
              padding: "10px 14px",
              background: "rgba(0,0,0,0.2)",
              borderTop: "1px solid rgba(255,255,255,0.05)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              flexWrap: "wrap",
              gap: "8px",
            }}
          >
            <span style={{ fontSize: "12px", color: "var(--muted)" }}>
              本期消費總計: <strong style={{ color: "var(--text)" }}>{fmt(currentStatement.totalMinor, currency)}</strong>
            </span>
            {currentStatement.dueMinor > 0n && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRepayAmount(toDecimalString({ amount: currentStatement.dueMinor, currency }));
                  setShowRepayForm(true);
                }}
                style={{
                  padding: "5px 12px",
                  fontSize: "12px",
                  fontWeight: 700,
                  background: "var(--income)",
                  color: "#000",
                }}
              >
                🏦 立即繳清本期帳單 ({fmt(currentStatement.dueMinor, currency)})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Expanded Panel: Unbilled Details */}
      {openCycle === "unbilled" && (
        <div
          style={{
            border: "1px solid rgba(96, 165, 250, 0.3)",
            borderRadius: "8px",
            background: "rgba(59, 130, 246, 0.03)",
            overflow: "hidden",
          }}
        >
          {unbilled.transactions.length === 0 ? (
            <div style={{ padding: "16px", textAlign: "center", color: "var(--muted)", fontSize: "12px" }}>
              目前尚無未結帳刷卡消費
            </div>
          ) : (
            <div style={{ maxHeight: "280px", overflowY: "auto" }}>
              {unbilled.transactions.map(renderTransactionRow)}
            </div>
          )}

          <div
            style={{
              padding: "8px 14px",
              background: "rgba(0,0,0,0.2)",
              borderTop: "1px solid rgba(255,255,255,0.05)",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <span style={{ fontSize: "12px", color: "var(--muted)" }}>
              本期累積未結帳: <strong style={{ color: "var(--text)" }}>{fmt(unbilled.totalMinor, currency)}</strong>
            </span>
            <Link
              href={`/transactions?account=${accountId}`}
              className="btn ghost"
              style={{ padding: "4px 10px", fontSize: "11px" }}
            >
              ＋ 查看所有刷卡交易
            </Link>
          </div>
        </div>
      )}

      {/* 4. 快速還款表單彈窗 / 展開列 */}
      {showRepayForm && (
        <form
          onSubmit={handleRepay}
          style={{
            marginTop: "6px",
            padding: "14px",
            background: "rgba(255,255,255,0.03)",
            borderRadius: "8px",
            border: "1px solid var(--accent)",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: "13px", marginBottom: "10px", color: "var(--text)" }}>
            💳 結清信用卡帳單 — 填寫扣款來源
          </div>
          <div className="grid cols-3" style={{ gap: "10px" }}>
            <label style={{ fontSize: "11px" }}>
              付款帳戶 (扣款銀行)
              <select
                style={{ fontSize: "12px", padding: "6px 8px" }}
                value={fromAccountId}
                onChange={(e) => setFromAccountId(e.target.value)}
                required
              >
                {assetAccounts
                  .filter((a) => ["bank", "cash", "wallet"].includes(a.type))
                  .map((a) => (
                    <option key={a.accountId} value={a.accountId}>
                      🏦 {a.name} ({fmt(a.balanceMinor, a.currency)})
                    </option>
                  ))}
              </select>
            </label>
            <label style={{ fontSize: "11px" }}>
              還款金額 ({currency})
              <AmountInput
                style={{ fontSize: "12px", padding: "6px 8px" }}
                required
                value={repayAmount}
                onChange={setRepayAmount}
              />
            </label>
            <label style={{ fontSize: "11px" }}>
              還款扣款日期
              <input
                style={{ fontSize: "12px", padding: "6px 8px" }}
                type="date"
                value={repayDate}
                onChange={(e) => setRepayDate(e.target.value)}
                required
              />
            </label>
          </div>
          {error && (
            <div className="error" style={{ fontSize: "11px", marginTop: "6px" }}>
              {error}
            </div>
          )}
          <div style={{ display: "flex", gap: "10px", marginTop: "12px", justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn ghost"
              style={{ padding: "5px 12px", fontSize: "12px" }}
              onClick={() => setShowRepayForm(false)}
            >
              取消
            </button>
            <button
              className="btn"
              style={{
                padding: "5px 16px",
                fontSize: "12px",
                fontWeight: 700,
                background: "var(--income)",
                color: "#000",
              }}
              type="submit"
              disabled={repayMutation.isPending}
            >
              {repayMutation.isPending ? "還款處理中…" : "確認扣款結清"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
