"use client";

import { useState } from "react";
import { Amount } from "@/components/Amount";
import { AmountInput } from "@/components/AmountInput";
import { minorToDecimalInput } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import Link from "next/link";
import {
  type AccountRow,
  type GroupedAccount,
  PhysicalCreditCard,
  getAccountMeta,
} from "./PhysicalCreditCard";

export const CURRENCY_FLAGS: Record<string, string> = {
  TWD: "🇹🇼",
  USD: "",
};

export const ASSET_SUBTYPES: { value: string; label: string }[] = [
  { value: "bank", label: "銀行" },
  { value: "cash", label: "現金" },
  { value: "wallet", label: "電子錢包" },
  { value: "credit", label: "信用卡 (負債)" },
];

export interface AccountGroupCardProps {
  group: GroupedAccount;
  base: string;
  editingMetaId: string | null;
  editName: string;
  editParentId: string;
  editBankCode: string;
  editAccountNumber: string;
  editBillingDay: string;
  editRepaymentDay: string;
  editType: string;
  editCardNumber: string;
  editCardExpiry: string;
  editCardBrand: string;
  balanceDraft: string;
  setEditingMetaId: (id: string | null) => void;
  setEditName: (v: string) => void;
  setEditParentId: (v: string) => void;
  setEditBankCode: (v: string) => void;
  setEditAccountNumber: (v: string) => void;
  setEditBillingDay: (v: string) => void;
  setEditRepaymentDay: (v: string) => void;
  setEditType: (v: string) => void;
  setEditCardNumber: (v: string) => void;
  setEditCardExpiry: (v: string) => void;
  setEditCardBrand: (v: string) => void;
  setBalanceDraft: (v: string) => void;
  assetAccounts: AccountRow[];
  invalidate: () => void;
  setError: (msg: string | null) => void;
  onSaveCreditMeta: (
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
  onSaveAccountEdit: (a: AccountRow, includeType?: boolean) => void;
  onDelete: (id: string, name: string) => void;
  isSaving: boolean;
  isDeleting: boolean;
}

export function AccountGroupCard({
  group: g,
  base,
  editingMetaId,
  editName,
  editParentId,
  editBankCode,
  editAccountNumber,
  editBillingDay,
  editRepaymentDay,
  editType,
  editCardNumber,
  editCardExpiry,
  editCardBrand,
  balanceDraft,
  setEditingMetaId,
  setEditName,
  setEditParentId,
  setEditBankCode,
  setEditAccountNumber,
  setEditBillingDay,
  setEditRepaymentDay,
  setEditType,
  setEditCardNumber,
  setEditCardExpiry,
  setEditCardBrand,
  setBalanceDraft,
  assetAccounts,
  invalidate,
  setError,
  onSaveCreditMeta,
  onSaveAccountEdit,
  onDelete,
  isSaving,
  isDeleting,
}: AccountGroupCardProps) {
  const [quickBalId, setQuickBalId] = useState<string | null>(null);
  const [quickBalVal, setQuickBalVal] = useState<string>("");

  const setBalanceMutation = trpc.accounts.setBalance.useMutation({
    onSuccess: () => {
      setQuickBalId(null);
      setQuickBalVal("");
      setError(null);
      invalidate();
    },
    onError: (err) => {
      setError(err.message || "更新餘額失敗");
    },
  });

  const formatUpdatedTag = (dt?: Date | string | null) => {
    if (!dt) return "參考餘額 · 點擊更新";
    const d = new Date(dt);
    if (Number.isNaN(d.getTime())) return "參考餘額 · 點擊更新";
    return `參考餘額 · ${d.getMonth() + 1}/${d.getDate()} 更新`;
  };

  const handleSaveQuickBalance = (a: AccountRow) => {
    const cleaned = quickBalVal.trim().replace(/,/g, "");
    if (!cleaned || Number.isNaN(Number(cleaned))) {
      setError("請輸入正確金額");
      return;
    }
    setBalanceMutation.mutate({
      id: a.accountId,
      balance: cleaned,
    });
  };

  const isGroupCard =
    g.accounts.length > 1 ||
    ["cash", "wallet", "rsu_group"].includes(g.id) ||
    g.id.startsWith("bank_") ||
    g.id.startsWith("broker_") ||
    g.accounts.some((a) => a.type === "broker");

  if (!isGroupCard) {
    const a = g.accounts[0]!;
    const isEditingMeta = editingMetaId === a.accountId;
    if (a.type === "credit") {
      return (
        <PhysicalCreditCard
          key={a.accountId}
          a={a}
          name={g.name}
          isEditingMeta={isEditingMeta}
          editingMetaId={editingMetaId}
          editName={editName}
          editParentId={editParentId}
          editBankCode={editBankCode}
          editBillingDay={editBillingDay}
          editCardNumber={editCardNumber}
          editCardExpiry={editCardExpiry}
          editCardBrand={editCardBrand}
          setEditingMetaId={setEditingMetaId}
          setEditName={setEditName}
          setEditParentId={setEditParentId}
          setEditBankCode={setEditBankCode}
          setEditBillingDay={setEditBillingDay}
          setEditCardNumber={setEditCardNumber}
          setEditCardExpiry={setEditCardExpiry}
          setEditCardBrand={setEditCardBrand}
          setBalanceDraft={setBalanceDraft}
          balanceDraft={balanceDraft}
          assetAccounts={assetAccounts}
          invalidate={invalidate}
          setError={setError}
          onSave={onSaveCreditMeta}
        />
      );
    }
    return (
      <div className={`list-item${isEditingMeta ? " editing" : ""}`} key={a.accountId}>
        <div className="row">
          <div className="meta">
            <span className="primary">{a.name}</span>
            <span className="secondary" style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap" }}>
              {getAccountMeta(a)}
              {a.accountNumber && (
                <span style={{ display: "inline-flex", alignItems: "center", marginLeft: "6px" }}>
                  · {a.type === "broker" ? "證券帳號" : "帳號"}: {a.accountNumber}
                </span>
              )}
            </span>
          </div>
          <div className="row-inline">
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "2px" }}>
              <Amount value={a.balanceMinor} currency={a.currency} kind="neutral" />
              {a.balanceBaseMinor !== undefined && a.baseCurrency && a.currency !== a.baseCurrency && (
                <span className="muted" style={{ fontSize: "11px" }}>
                  ≈ <Amount value={a.balanceBaseMinor} currency={a.baseCurrency} kind="neutral" variant="inline" />
                </span>
              )}
            </div>
            {a.type === "rsu" ? (
              <Link className="btn ghost" href="/payroll" style={{ padding: "6px 10px", fontSize: "12px", whiteSpace: "nowrap" }}>
                管理
              </Link>
            ) : (
              <>
                {!isEditingMeta && (
                  <>
                    <button
                      className="btn ghost"
                      type="button"
                      title="編輯"
                      onClick={() => {
                        setEditingMetaId(a.accountId);
                        setEditName(a.name);
                        setEditBankCode(a.bankCode ?? "");
                        setEditAccountNumber(a.accountNumber ?? "");
                        setEditBillingDay(a.billingDay ? String(a.billingDay) : "");
                        setEditRepaymentDay(a.repaymentDay ? String(a.repaymentDay) : "");
                        setEditType(a.type);
                        setBalanceDraft(minorToDecimalInput(a.balanceMinor, a.currency));
                      }}
                      style={{ padding: "6px 8px", display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                        <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                      </svg>
                    </button>
                    <Link
                      className="btn ghost"
                      href={`/transactions?account=${a.accountId}`}
                      title="明細"
                      style={{ padding: "6px 8px", display: "inline-flex", alignItems: "center", whiteSpace: "nowrap" }}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                        <polyline points="14 2 14 8 20 8"></polyline>
                        <line x1="16" y1="13" x2="8" y2="13"></line>
                        <line x1="16" y1="17" x2="8" y2="17"></line>
                        <polyline points="10 9 9 9 8 9"></polyline>
                      </svg>
                    </Link>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        {isEditingMeta && (
          <div className="row-edit-panel" style={{ marginTop: "10px" }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onSaveAccountEdit(a, true);
              }}
            >
              <div className="grid cols-3">
                <label>
                  帳戶名稱
                  <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
                </label>
                <label>
                  目前餘額（{a.currency}）
                  <AmountInput value={balanceDraft} onChange={setBalanceDraft} />
                </label>
                <label>
                  帳戶類型
                  <select value={editType} onChange={(e) => setEditType(e.target.value)}>
                    {ASSET_SUBTYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                {editType !== "cash" && editType !== "wallet" && editType !== "broker" && (
                  <label>
                    銀行代碼 (可選)
                    <input value={editBankCode} onChange={(e) => setEditBankCode(e.target.value)} maxLength={3} />
                  </label>
                )}
                {editType !== "credit" && editType !== "cash" && editType !== "wallet" && (
                  <label>
                    {editType === "broker" ? "證券帳號 (可選)" : "銀行帳號 (可選)"}
                    <input value={editAccountNumber} onChange={(e) => setEditAccountNumber(e.target.value)} />
                  </label>
                )}
              </div>
              {a.type === "credit" && (
                <div className="grid cols-2" style={{ marginTop: 10 }}>
                  <label>
                    結帳日 (每月的幾號)
                    <input type="number" min={1} max={31} value={editBillingDay} onChange={(e) => setEditBillingDay(e.target.value)} />
                  </label>
                  <label>
                    繳款日 (每月的幾號)
                    <input type="number" min={1} max={31} value={editRepaymentDay} onChange={(e) => setEditRepaymentDay(e.target.value)} />
                  </label>
                </div>
              )}
              <div className="row-inline" style={{ marginTop: "12px", justifyContent: "center", gap: "10px" }}>
                <button className="btn sm" type="submit" disabled={isSaving}>
                  {isSaving ? "儲存中…" : "儲存"}
                </button>
                <button type="button" className="btn ghost sm" onClick={() => setEditingMetaId(null)}>
                  取消
                </button>
                <button type="button" className="btn danger sm" onClick={() => onDelete(a.accountId, a.name)} disabled={isDeleting}>
                  {isDeleting ? "刪除中…" : "刪除"}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  const depositAccounts = g.accounts.filter((a) => a.type !== "credit");
  const creditAccounts = g.accounts.filter((a) => a.type === "credit");
  const fmtInt = (val: bigint) =>
    Math.round(Number(val) / 100).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

  const twdSummary = g.totalsByCurrency.find((t) => t.currency === "TWD");
  const usdSummary = g.totalsByCurrency.find((t) => t.currency === "USD");

  const getCurrencyTitle = (a: AccountRow) => {
    if (a.type === "rsu") return a.name;
    if (a.type === "cash") return `${CURRENCY_FLAGS[a.currency] || ""} ${a.currency === "USD" ? "美金現金 (USD)" : "台幣現金 (TWD)"}`;
    if (a.type === "wallet") return `${CURRENCY_FLAGS[a.currency] || ""} ${a.name}`;
    if (a.type === "broker") return `${a.name} (${a.currency})`;
    if (a.currency === "USD") return "美金活存 (USD)";
    if (a.currency === "TWD") return "🇹🇼 台幣活存 (TWD)";
    return `${CURRENCY_FLAGS[a.currency] || ""} ${a.currency}`;
  };

  return (
    <div
      className="card"
      key={g.id}
      style={{
        padding: "18px 20px",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      {/* Clean Bank / Group Header with Uniform Horizontal KPI Pills */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
          paddingBottom: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <h3 style={{ margin: 0, fontSize: "17px", color: "var(--fg)", textTransform: "none", fontWeight: 800 }}>
            {g.name}
          </h3>
          <span className="secondary" style={{ fontSize: "12px", color: "var(--muted)" }}>
            {g.subtitle}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          {twdSummary && twdSummary.hasAsset && (
            <div
              style={{
                padding: "5px 12px",
                borderRadius: 8,
                background: "rgba(38, 166, 154, 0.1)",
                border: "1px solid rgba(38, 166, 154, 0.22)",
                display: "flex",
                alignItems: "baseline",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--muted)" }}>🇹🇼 台幣活存</span>
              <span style={{ fontSize: 15, fontWeight: 800, fontFamily: "monospace", color: "var(--income)" }}>
                $ {fmtInt(twdSummary.assetBalanceMinor)}
              </span>
            </div>
          )}

          {usdSummary && usdSummary.hasAsset && (
            <div
              style={{
                padding: "5px 12px",
                borderRadius: 8,
                background: "rgba(59, 130, 246, 0.1)",
                border: "1px solid rgba(59, 130, 246, 0.22)",
                display: "flex",
                alignItems: "baseline",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--muted)" }}>美金活存</span>
              <span style={{ fontSize: 15, fontWeight: 800, fontFamily: "monospace", color: "#60a5fa" }}>
                <Amount value={usdSummary.assetBalanceMinor} currency="USD" kind="neutral" variant="inline" />
              </span>
              {g.foreignEquivalentBaseMinor !== 0n && (
                <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace" }}>
                  (≈ <Amount value={g.foreignEquivalentBaseMinor} currency={base} kind="neutral" variant="inline" />)
                </span>
              )}
            </div>
          )}

          {twdSummary && twdSummary.hasCredit && (
            <div
              style={{
                padding: "5px 12px",
                borderRadius: 8,
                background: "rgba(229, 83, 83, 0.1)",
                border: "1px solid rgba(229, 83, 83, 0.24)",
                display: "flex",
                alignItems: "baseline",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--muted)" }}>刷卡未繳</span>
              <span style={{ fontSize: 15, fontWeight: 800, fontFamily: "monospace", color: "var(--expense)" }}>
                -$ {fmtInt(twdSummary.creditBalanceMinor)}
              </span>
            </div>
          )}

          {twdSummary && twdSummary.hasAsset && twdSummary.hasCredit && (
            <div
              style={{
                padding: "5px 12px",
                borderRadius: 8,
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid rgba(255, 255, 255, 0.1)",
                display: "flex",
                alignItems: "baseline",
                gap: 6,
              }}
            >
              <span style={{ fontSize: 11, color: "var(--muted)" }}>台幣淨額</span>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  fontFamily: "monospace",
                  color: twdSummary.netBalanceMinor < 0n ? "var(--expense)" : "var(--fg)",
                }}
              >
                {twdSummary.netBalanceMinor < 0n ? "-$" : "$"} {fmtInt(twdSummary.netBalanceMinor < 0n ? -twdSummary.netBalanceMinor : twdSummary.netBalanceMinor)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Section 1: TWD & USD Deposit / Cash Accounts (Clean 2-column fixed layout) */}
      {depositAccounts.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: depositAccounts.length === 1 ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))",
            gap: 12,
          }}
        >
          {depositAccounts.map((a) => {
            const isEditingMeta = editingMetaId === a.accountId;
            return (
              <div
                key={a.accountId}
                style={{
                  padding: "12px 16px",
                  borderRadius: 10,
                  background: isEditingMeta ? "rgba(59, 130, 246, 0.06)" : "rgba(255, 255, 255, 0.025)",
                  border: isEditingMeta
                    ? "1px solid rgba(59, 130, 246, 0.45)"
                    : "1px solid rgba(255, 255, 255, 0.07)",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "var(--fg)" }}>
                      {getCurrencyTitle(a)}
                    </div>
                    {a.accountNumber && (
                      <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 3, fontFamily: "monospace" }}>
                        {a.type === "broker" ? "證券帳號" : "帳號"}：{a.accountNumber}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                    {quickBalId === a.accountId ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <input
                          type="number"
                          step="any"
                          value={quickBalVal}
                          onChange={(e) => setQuickBalVal(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleSaveQuickBalance(a);
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setQuickBalId(null);
                            }
                          }}
                          autoFocus
                          style={{
                            width: 118,
                            padding: "5px 8px",
                            borderRadius: 6,
                            background: "rgba(0, 0, 0, 0.45)",
                            border: "1px solid rgba(56, 189, 248, 0.55)",
                            color: "var(--fg)",
                            fontFamily: "monospace",
                            fontWeight: 700,
                            fontSize: 14,
                            textAlign: "right",
                          }}
                        />
                        <button
                          type="button"
                          className="btn"
                          disabled={setBalanceMutation.isPending}
                          onClick={() => handleSaveQuickBalance(a)}
                          style={{ padding: "5px 9px", fontSize: 12 }}
                        >
                          {setBalanceMutation.isPending ? "…" : "存"}
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => setQuickBalId(null)}
                          style={{ padding: "5px 7px", fontSize: 12 }}
                        >
                          ✕
                        </button>
                      </div>
                    ) : (
                      <div
                        role={a.type !== "rsu" ? "button" : undefined}
                        tabIndex={a.type !== "rsu" ? 0 : undefined}
                        onClick={() => {
                          if (a.type === "rsu") return;
                          setQuickBalId(a.accountId);
                          setQuickBalVal(minorToDecimalInput(a.balanceMinor, a.currency));
                        }}
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "flex-end",
                          gap: 2,
                          cursor: a.type !== "rsu" ? "pointer" : "default",
                          padding: "3px 6px",
                          borderRadius: 6,
                          transition: "background 0.15s ease",
                        }}
                        onMouseEnter={(e) => {
                          if (a.type !== "rsu") e.currentTarget.style.background = "rgba(56, 189, 248, 0.1)";
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = "transparent";
                        }}
                        title={a.type !== "rsu" ? "點擊直接更新目前參考金額（按 Enter 儲存）" : undefined}
                      >
                        <span style={{ fontSize: 17, fontWeight: 800, fontFamily: "monospace", display: "inline-flex", alignItems: "center", gap: 5 }}>
                          <Amount
                            value={a.balanceMinor}
                            currency={a.currency}
                            kind={a.currency === "USD" ? "neutral" : a.isLiability ? "expense" : "income"}
                            signed={a.isLiability}
                            variant="inline"
                          />
                          {a.type !== "rsu" && <span style={{ fontSize: 10.5, opacity: 0.55 }}>編輯</span>}
                        </span>
                        {a.balanceBaseMinor !== undefined && a.baseCurrency && a.currency !== a.baseCurrency ? (
                          <span className="muted" style={{ fontSize: 11, fontFamily: "monospace" }}>
                            ≈ <Amount value={a.balanceBaseMinor} currency={a.baseCurrency} kind="neutral" variant="inline" /> · {formatUpdatedTag(a.balanceUpdatedAt)}
                          </span>
                        ) : (
                          a.type !== "rsu" && (
                            <span className="muted" style={{ fontSize: 10.5 }}>
                              {formatUpdatedTag(a.balanceUpdatedAt)}
                            </span>
                          )
                        )}
                      </div>
                    )}

                    {a.type === "rsu" ? (
                      <Link className="btn ghost" href="/payroll" style={{ padding: "5px 10px", fontSize: "12px", whiteSpace: "nowrap" }}>
                        管理
                      </Link>
                    ) : (
                      !isEditingMeta && (
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            className="btn ghost"
                            type="button"
                            title="編輯"
                            onClick={() => {
                              setEditingMetaId(a.accountId);
                              setEditName(a.name);
                              setEditBankCode(a.bankCode ?? "");
                              setEditAccountNumber(a.accountNumber ?? "");
                              setEditBillingDay(a.billingDay ? String(a.billingDay) : "");
                              setEditRepaymentDay(a.repaymentDay ? String(a.repaymentDay) : "");
                              setEditType(a.type);
                              setEditParentId(a.parentId ?? "");
                              setBalanceDraft(minorToDecimalInput(a.balanceMinor, a.currency));
                            }}
                            style={{ padding: "6px 8px", display: "inline-flex", alignItems: "center" }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                              <path d="M18.5 2.5a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                          </button>
                          <Link
                            className="btn ghost"
                            href={`/transactions?account=${a.accountId}`}
                            title="明細"
                            style={{ padding: "6px 8px", display: "inline-flex", alignItems: "center" }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
                              <polyline points="14 2 14 8 20 8"></polyline>
                              <line x1="16" y1="13" x2="8" y2="13"></line>
                              <line x1="16" y1="17" x2="8" y2="17"></line>
                              <polyline points="10 9 9 9 8 9"></polyline>
                            </svg>
                          </Link>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {isEditingMeta && (
                  <div className="row-edit-panel" style={{ marginTop: "12px" }}>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        onSaveAccountEdit(a, false);
                      }}
                    >
                      <div className={a.type === "cash" || a.type === "wallet" || a.type === "broker" ? "grid cols-2" : "grid cols-3"}>
                        <label>
                          帳戶名稱
                          <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
                        </label>
                        <label>
                          目前餘額（{a.currency}）
                          <AmountInput value={balanceDraft} onChange={setBalanceDraft} />
                        </label>
                        {a.type !== "cash" && a.type !== "wallet" && a.type !== "broker" && (
                          <label>
                            銀行代碼 (可選)
                            <input value={editBankCode} onChange={(e) => setEditBankCode(e.target.value)} maxLength={3} />
                          </label>
                        )}
                        {a.type !== "cash" && a.type !== "wallet" && (
                          <label>
                            {a.type === "broker" ? "證券帳號 (可選)" : "銀行帳號 (可選)"}
                            <input value={editAccountNumber} onChange={(e) => setEditAccountNumber(e.target.value)} />
                          </label>
                        )}
                      </div>
                      <div className="row-inline" style={{ marginTop: "12px", justifyContent: "center", gap: "10px" }}>
                        <button className="btn sm" type="submit" disabled={isSaving}>
                          {isSaving ? "儲存中…" : "儲存"}
                        </button>
                        <button type="button" className="btn ghost sm" onClick={() => setEditingMetaId(null)}>
                          取消
                        </button>
                        <button
                          type="button"
                          className="btn danger sm"
                          onClick={() => onDelete(a.accountId, `${a.name} (${a.currency})`)}
                          disabled={isDeleting}
                        >
                          {isDeleting ? "刪除中…" : "刪除"}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Section 2: Credit Cards linked to this institution */}
      {creditAccounts.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {creditAccounts.map((a) => (
            <PhysicalCreditCard
              key={a.accountId}
              a={a}
              name={g.name}
              isEditingMeta={editingMetaId === a.accountId}
              editingMetaId={editingMetaId}
              editName={editName}
              editParentId={editParentId}
              editBankCode={editBankCode}
              editBillingDay={editBillingDay}
              editCardNumber={editCardNumber}
              editCardExpiry={editCardExpiry}
              editCardBrand={editCardBrand}
              setEditingMetaId={setEditingMetaId}
              setEditName={setEditName}
              setEditParentId={setEditParentId}
              setEditBankCode={setEditBankCode}
              setEditBillingDay={setEditBillingDay}
              setEditCardNumber={setEditCardNumber}
              setEditCardExpiry={setEditCardExpiry}
              setEditCardBrand={setEditCardBrand}
              setBalanceDraft={setBalanceDraft}
              balanceDraft={balanceDraft}
              assetAccounts={assetAccounts}
              invalidate={invalidate}
              setError={setError}
              onSave={onSaveCreditMeta}
            />
          ))}
        </div>
      )}
    </div>
  );
}
