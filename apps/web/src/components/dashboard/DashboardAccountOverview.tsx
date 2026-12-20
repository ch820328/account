"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Amount } from "@/components/Amount";
import { niceConfirm } from "@/lib/confirm";

const MonthlySettlementModal = dynamic(
  () => import("./MonthlySettlementModal").then((m) => m.MonthlySettlementModal),
  { ssr: false },
);
import { trpc } from "@/lib/trpc";
import { toDecimalString } from "@acc/money";
import Link from "next/link";

type CardBreakdownItem = {
  last4: string;
  statementMinor: bigint;
  unbilledMinor: bigint;
};

type Account = {
  id?: string;
  accountId?: string;
  parentId?: string | null;
  name: string;
  type: string;
  currency: string;
  balanceMinor?: bigint;
  openingBalanceMinor?: bigint;
  billingDay?: number | null;
  repaymentDay?: number | null;
  cardNumber?: string | null;
  statementBillMinor?: bigint;
  unbilledNextMinor?: bigint;
  cardBreakdown?: CardBreakdownItem[];
  vestedRsuShares?: number;
  vestedRsuSymbol?: string | null;
  vestedRsuValueBaseMinor?: bigint;
  baseCurrency?: string;
};

type DashboardAccountOverviewProps = {
  accounts: Account[];
  selectedMonth?: string;
  onRefresh?: () => void;
};

export function DashboardAccountOverview({
  accounts,
  selectedMonth = "2026-11",
  onRefresh,
}: DashboardAccountOverviewProps) {
  const [settlementOpen, setSettlementOpen] = useState(false);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [balanceDraft, setBalanceDraft] = useState<string>("");

  // Quick Add Card modal state per bank
  const [addingCardForBank, setAddingCardForBank] = useState<{
    bankId: string;
    bankName: string;
  } | null>(null);
  const [newCardName, setNewCardName] = useState("");
  const [newCardLast4, setNewCardLast4] = useState("");
  const [newCardBillingDay, setNewCardBillingDay] = useState("25");
  const [newCardRepaymentDay, setNewCardRepaymentDay] = useState("25");

  const utils = trpc.useUtils();

  const invalidateAll = async () => {
    await Promise.all([
      utils.accounts.listWithBalances.invalidate(),
      utils.accounts.list.invalidate(),
      utils.netWorth.summary.invalidate(),
    ]);
    onRefresh?.();
  };

  const setBalanceMutation = trpc.accounts.setBalance.useMutation({
    onSuccess: async () => {
      setEditingAccId(null);
      await invalidateAll();
    },
  });

  const createAccountMutation = trpc.accounts.create.useMutation({
    onSuccess: async () => {
      setAddingCardForBank(null);
      setNewCardName("");
      setNewCardLast4("");
      await invalidateAll();
    },
  });

  const deleteAccountMutation = trpc.accounts.delete.useMutation({
    onSuccess: async () => {
      await invalidateAll();
    },
  });

  // Only keep TWD & USD accounts
  const validAccounts = accounts.filter((a) => a.currency === "TWD" || a.currency === "USD");

  const knownBanks = [
    { key: "ctbc", label: "中國信託", keywords: ["中國信託", "中信"] },
    { key: "fubon", label: "台北富邦", keywords: ["台北富邦", "富邦"] },
    { key: "huanan", label: "華南銀行", keywords: ["華南銀行", "華南"] },
    { key: "cathay", label: "國泰世華", keywords: ["國泰世華", "國泰"] },
    { key: "esun", label: "玉山銀行", keywords: ["玉山銀行", "玉山"] },
    { key: "taishin", label: "台新銀行", keywords: ["台新銀行", "台新"] },
    { key: "sinopac", label: "永豐銀行", keywords: ["永豐銀行", "永豐"] },
    { key: "megabank", label: "兆豐銀行", keywords: ["兆豐銀行", "兆豐"] },
    { key: "first", label: "第一銀行", keywords: ["第一銀行", "第一"] },
    { key: "land", label: "土地銀行", keywords: ["土地銀行", "土銀"] },
  ];

  const bankGroups: {
    key: string;
    label: string;
    twdBank?: Account;
    usdBank?: Account;
    credits: Account[];
    loans: Account[];
  }[] = [];

  const assignedAccountIds = new Set<string>();
  const getAccId = (a: Account) => a.id || a.accountId || "";

  for (const b of knownBanks) {
    const matchedBanks = validAccounts.filter(
      (a) => a.type === "bank" && b.keywords.some((kw) => a.name.includes(kw))
    );
    const bankIds = new Set(matchedBanks.map(getAccId).filter(Boolean));

    const matchedCredits = validAccounts.filter(
      (a) =>
        a.type === "credit" &&
        ((a.parentId && bankIds.has(a.parentId)) ||
          b.keywords.some((kw) => a.name.includes(kw)))
    );
    const matchedLoans = validAccounts.filter(
      (a) =>
        ["loan", "mortgage"].includes(a.type) &&
        ((a.parentId && bankIds.has(a.parentId)) ||
          b.keywords.some((kw) => a.name.includes(kw)))
    );

    if (matchedBanks.length > 0 || matchedCredits.length > 0 || matchedLoans.length > 0) {
      matchedBanks.forEach((a) => assignedAccountIds.add(getAccId(a)));
      matchedCredits.forEach((a) => assignedAccountIds.add(getAccId(a)));
      matchedLoans.forEach((a) => assignedAccountIds.add(getAccId(a)));

      const twdBank = matchedBanks.find((a) => a.currency === "TWD");
      const usdBank = matchedBanks.find((a) => a.currency === "USD");

      bankGroups.push({
        key: b.key,
        label: b.label,
        twdBank,
        usdBank,
        credits: matchedCredits,
        loans: matchedLoans,
      });
    }
  }

  const standaloneAssets = validAccounts.filter(
    (a) => ["cash", "wallet", "bank", "broker"].includes(a.type) && !assignedAccountIds.has(getAccId(a))
  );
  const standaloneLoans = validAccounts.filter(
    (a) => ["loan", "mortgage"].includes(a.type) && !assignedAccountIds.has(getAccId(a))
  );

  const handleEnableUsdAccount = async (bankLabel: string, parentTwdId?: string) => {
    await createAccountMutation.mutateAsync({
      name: bankLabel,
      side: "asset",
      subtype: "bank",
      type: "bank",
      currency: "USD",
      openingBalance: "0",
      parentId: parentTwdId || null,
    });
  };

  const handleCreateCreditCard = async () => {
    if (!addingCardForBank) return;
    const cardLabel = newCardName.trim()
      ? `${addingCardForBank.bankName} - ${newCardName.trim()}`
      : addingCardForBank.bankName;
    await createAccountMutation.mutateAsync({
      name: cardLabel,
      side: "liability",
      subtype: "credit",
      type: "credit",
      currency: "TWD",
      openingBalance: "0",
      parentId: addingCardForBank.bankId || null,
      cardNumber: newCardLast4.trim() || null,
      billingDay: Number(newCardBillingDay) || 25,
      repaymentDay: Number(newCardRepaymentDay) || 25,
    });
  };

  const renderBalanceEditor = (acc: Account) => {
    const accId = getAccId(acc);
    const isEditing = editingAccId === accId;
    const balMinor = acc.balanceMinor ?? 0n;

    if (isEditing) {
      return (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <input
            type="number"
            step={acc.currency === "USD" ? "0.01" : "1"}
            value={balanceDraft}
            onChange={(e) => setBalanceDraft(e.target.value)}
            onKeyDown={async (e) => {
              if (e.key === "Enter") {
                await setBalanceMutation.mutateAsync({
                  id: accId,
                  balance: balanceDraft || "0",
                });
              } else if (e.key === "Escape") {
                setEditingAccId(null);
              }
            }}
            autoFocus
            style={{
              width: 110,
              padding: "3px 6px",
              fontSize: 13,
              fontFamily: "monospace",
              textAlign: "right",
              borderRadius: 5,
              background: "rgba(0,0,0,0.5)",
              border: "1px solid var(--accent)",
              color: "var(--fg)",
            }}
          />
          <button
            type="button"
            className="btn"
            style={{ padding: "3px 7px", fontSize: 11 }}
            onClick={async () => {
              await setBalanceMutation.mutateAsync({
                id: accId,
                balance: balanceDraft || "0",
              });
            }}
          >
            存
          </button>
          <button
            type="button"
            className="btn ghost"
            style={{ padding: "3px 5px", fontSize: 11 }}
            onClick={() => setEditingAccId(null)}
          >
            ✕
          </button>
        </div>
      );
    }

    return (
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14, color: "var(--fg)" }}>
          <Amount value={balMinor} currency={acc.currency} />
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingAccId(accId);
            setBalanceDraft(toDecimalString({ amount: balMinor, currency: acc.currency }));
          }}
          style={{
            background: "none",
            border: "none",
            color: "var(--muted)",
            cursor: "pointer",
            fontSize: 11,
            padding: "2px 4px",
          }}
          title="手動修改帳戶確認餘額"
        >
          編輯
        </button>
      </div>
    );
  };

  return (
    <>
      <div style={{ marginBottom: 24 }}>
        {/* Section Header + Month-End Settlement Report Button */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: "bold", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#10b981" }}>●</span> 金融機構與帳戶關聯視圖（僅保留 TWD / USD）
            </h3>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
              銀行活存顯示<strong>目前確認餘額</strong>（日常記帳不自動直接扣款）；信用卡自動連動<strong>{selectedMonth} 預期帳單與未出帳消費明細</strong>。
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn"
              onClick={() => setSettlementOpen(true)}
              style={{
                fontSize: 12.5,
                padding: "7px 14px",
                borderRadius: 8,
                background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                color: "#000",
                fontWeight: 800,
              }}
            >
              {selectedMonth} 月底結算月報 & 確認更新餘額
            </button>

            <Link href="/accounts" style={{ fontSize: 13, color: "var(--accent)", fontWeight: 600 }}>
              管理帳戶與多卡設定 ➔
            </Link>
          </div>
        </div>

        {/* 2-Column Grid: Bank Institution Cards followed by Cash & Stock Card */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(460px, 1fr))", gap: 16, alignItems: "start" }}>
            {bankGroups.map((group) => {
              const parentTwdId = group.twdBank ? getAccId(group.twdBank) : "";

              return (
                <div
                  key={group.key}
                  className="ff3-card"
                  style={{
                    background: "rgba(255, 255, 255, 0.02)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    borderRadius: 10,
                    padding: 16,
                    boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
                  }}
                >
                  {/* Bank Header & Quick Toggle Buttons (USD Account / Multi-Credit Cards) */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 12,
                      paddingBottom: 8,
                      borderBottom: "1px solid var(--border)",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <div style={{ fontSize: 15, fontWeight: "bold", color: "var(--fg)", display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ color: "#60a5fa", fontSize: 11 }}>●</span>
                      <span>{group.label}</span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {!group.usdBank && (
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => handleEnableUsdAccount(group.label, parentTwdId)}
                          style={{
                            fontSize: 11,
                            padding: "2px 8px",
                            borderRadius: 6,
                            border: "1px solid rgba(56, 189, 248, 0.3)",
                            color: "#38bdf8",
                          }}
                        >
                          ＋ 啟用美金戶 (USD)
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn ghost"
                        onClick={() =>
                          setAddingCardForBank({
                            bankId: parentTwdId,
                            bankName: group.label,
                          })
                        }
                        style={{
                          fontSize: 11,
                          padding: "2px 8px",
                          borderRadius: 6,
                          border: "1px solid rgba(168, 85, 247, 0.3)",
                          color: "#c084fc",
                        }}
                      >
                        ＋ 新增信用卡
                      </button>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {/* 1. TWD Bank Account */}
                    {group.twdBank && (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "8px 12px",
                          background: "rgba(255,255,255,0.04)",
                          borderRadius: 6,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14 }}>{group.twdBank.name}</div>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>台幣活存 • TWD（確認餘額）</div>
                        </div>
                        {renderBalanceEditor(group.twdBank)}
                      </div>
                    )}

                    {/* 2. Linked Credit Cards (Multiple cards supported + dynamically synced to statement & unbilled CSVs) */}
                    {group.credits.map((card) => {
                      const cardId = getAccId(card);
                      const stmtMinor = card.statementBillMinor ?? card.balanceMinor ?? 0n;
                      const unbilledMinor = card.unbilledNextMinor ?? 0n;
                      const breakdown = card.cardBreakdown ?? [];

                      return (
                        <div
                          key={cardId}
                          style={{
                            marginLeft: 16,
                            padding: "9px 12px",
                            background: "rgba(239, 68, 68, 0.06)",
                            borderLeft: "3px solid var(--expense)",
                            borderRadius: "0 6px 6px 0",
                            display: "flex",
                            flexDirection: "column",
                            gap: 6,
                          }}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 13, color: "var(--fg)", display: "flex", alignItems: "center", gap: 5 }}>
                                <span style={{ color: "var(--muted)" }}>↳</span>
                                <span style={{ color: "#f87171", fontSize: 10 }}>○</span>
                                <span>{card.name}</span>
                                {card.cardNumber && (
                                  <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace" }}>
                                    ({card.cardNumber.slice(-4)})
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 10.5, color: "var(--muted)", marginLeft: 16 }}>
                                {selectedMonth} 預期帳單（與消費明細自動連動）
                              </div>
                            </div>

                            <div style={{ textAlign: "right" }}>
                              <div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 13.5 }}>
                                <Amount value={stmtMinor} currency={card.currency} kind="expense" />
                              </div>
                              {unbilledMinor > 0n && (
                                <div style={{ fontSize: 10.5, color: "#fbbf24", fontFamily: "monospace" }}>
                                  下期未出帳: <Amount value={unbilledMinor} currency={card.currency} />
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Sub-cards last-4 breakdown if multiple cards appear in CSV */}
                          {breakdown.length > 1 && (
                            <div
                              style={{
                                marginLeft: 16,
                                paddingTop: 6,
                                borderTop: "1px dashed rgba(255,255,255,0.08)",
                                display: "flex",
                                flexWrap: "wrap",
                                gap: 10,
                                fontSize: 11,
                                color: "var(--muted)",
                                fontFamily: "monospace",
                              }}
                            >
                              {breakdown.map((b) => (
                                <span
                                  key={b.last4}
                                  style={{
                                    padding: "2px 7px",
                                    borderRadius: 4,
                                    background: "rgba(0,0,0,0.25)",
                                    border: "1px solid rgba(255,255,255,0.05)",
                                  }}
                                >
                                  卡號 {b.last4}: <strong style={{ color: "var(--fg)" }}>${(Number(b.statementMinor) / 100).toLocaleString()}</strong>
                                  {b.unbilledMinor > 0n && (
                                    <span style={{ color: "#fbbf24" }}>
                                      {" "}(未出帳 ${(Number(b.unbilledMinor) / 100).toLocaleString()})
                                    </span>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Inline Add Credit Card Form */}
                    {addingCardForBank && addingCardForBank.bankName === group.label && (
                      <div
                        style={{
                          marginLeft: 16,
                          padding: "10px 12px",
                          borderRadius: 8,
                          background: "rgba(168, 85, 247, 0.08)",
                          border: "1px solid rgba(168, 85, 247, 0.3)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                          fontSize: 12,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: "#c084fc" }}>
                          ＋ 為「{group.label}」新增信用卡
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 90px 70px 70px", gap: 6 }}>
                          <input
                            placeholder="卡別名稱 (如: LINE Pay卡)"
                            value={newCardName}
                            onChange={(e) => setNewCardName(e.target.value)}
                            style={{ padding: "4px 8px", fontSize: 12 }}
                          />
                          <input
                            placeholder="末四碼 (5842)"
                            maxLength={16}
                            value={newCardLast4}
                            onChange={(e) => setNewCardLast4(e.target.value)}
                            style={{ padding: "4px 8px", fontSize: 12, fontFamily: "monospace" }}
                          />
                          <input
                            type="number"
                            placeholder="結帳日"
                            value={newCardBillingDay}
                            onChange={(e) => setNewCardBillingDay(e.target.value)}
                            style={{ padding: "4px 6px", fontSize: 12 }}
                            title="每月結帳日"
                          />
                          <input
                            type="number"
                            placeholder="繳款日"
                            value={newCardRepaymentDay}
                            onChange={(e) => setNewCardRepaymentDay(e.target.value)}
                            style={{ padding: "4px 6px", fontSize: 12 }}
                            title="每月繳款日"
                          />
                        </div>
                        <div style={{ display: "flex", justifyContent: "flex-end", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ fontSize: 11, padding: "3px 8px" }}
                            onClick={() => setAddingCardForBank(null)}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ fontSize: 11, padding: "3px 10px" }}
                            disabled={createAccountMutation.isPending}
                            onClick={handleCreateCreditCard}
                          >
                            新增卡片
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 3. USD Sub-Account (if enabled for this bank) */}
                    {group.usdBank && (
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          padding: "8px 12px",
                          background: "rgba(56, 189, 248, 0.05)",
                          border: "1px solid rgba(56, 189, 248, 0.14)",
                          borderRadius: 6,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5, display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ color: "#38bdf8", fontSize: 10 }}>○</span>
                            <span>{group.usdBank.name} (USD)</span>
                          </div>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>外幣活存 • USD（確認餘額）</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          {renderBalanceEditor(group.usdBank)}
                          {(group.usdBank.balanceMinor ?? 0n) === 0n && (
                            <button
                              type="button"
                              onClick={async () => {
                                const id = getAccId(group.usdBank!);
                                if (!id) return;
                                const ok = await niceConfirm(
                                  "確認移除美金帳戶",
                                  `確定要刪除「${group.label} 美金活存 (USD)」嗎？此操作無法復原。`,
                                  "danger"
                                );
                                if (ok) await deleteAccountMutation.mutateAsync({ id });
                              }}
                              style={{
                                background: "none",
                                border: "none",
                                color: "var(--muted)",
                                cursor: "pointer",
                                fontSize: 11,
                              }}
                              title="停用此美金帳戶"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 4. Linked Mortgages / Loans */}
                    {group.loans.map((acc) => (
                      <div
                        key={getAccId(acc)}
                        style={{
                          marginLeft: 16,
                          padding: "8px 12px",
                          background: "rgba(245, 158, 11, 0.06)",
                          borderLeft: "3px solid #f59e0b",
                          borderRadius: "0 6px 6px 0",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13, color: "var(--fg)", display: "flex", alignItems: "center", gap: 5 }}>
                            <span style={{ color: "var(--muted)" }}>↳</span>
                            <span style={{ color: "#f59e0b", fontSize: 10 }}>○</span>
                            <span>{acc.name}</span>
                          </div>
                          <div style={{ fontSize: 10, color: "var(--muted)", marginLeft: 16 }}>
                            {acc.type === "mortgage" ? "房屋貸款" : "個人貸款"}
                          </div>
                        </div>
                        <div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 13 }}>
                          <Amount value={acc.balanceMinor ?? 0n} currency={acc.currency} kind="expense" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}

          {/* Cash & Stock Accounts Card */}
          <div className="ff3-card" style={{ margin: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: "bold", display: "flex", alignItems: "center", gap: 6 }}>
                  <span style={{ color: "#10b981", fontSize: 11 }}>●</span> 現金與股票帳戶 ({standaloneAssets.length})
                </h3>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {standaloneAssets.map((acc) => {
                  const isGsuBroker = acc.type === "broker" && (acc.vestedRsuShares ?? 0) > 0;
                  return (
                    <div
                      key={getAccId(acc)}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 12px",
                        background: isGsuBroker ? "rgba(168, 85, 247, 0.08)" : "rgba(255,255,255,0.03)",
                        borderLeft: isGsuBroker ? "3px solid #a855f7" : undefined,
                        borderRadius: isGsuBroker ? "0 6px 6px 0" : 6,
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{acc.name}</div>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          {isGsuBroker
                            ? `已解鎖持股 ${acc.vestedRsuShares} 股${acc.vestedRsuSymbol ? ` (${acc.vestedRsuSymbol})` : ""}`
                            : `${acc.type.toUpperCase()} • ${acc.currency}（確認餘額）`}
                        </div>
                      </div>
                      {isGsuBroker ? (
                        <div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14, color: "#c084fc" }}>
                          <Amount value={acc.vestedRsuValueBaseMinor ?? 0n} currency={acc.baseCurrency ?? "TWD"} />
                        </div>
                      ) : (
                        renderBalanceEditor(acc)
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {standaloneLoans.length > 0 && (
              <div className="ff3-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: "bold", display: "flex", alignItems: "center", gap: 6 }}>
                    <span style={{ color: "#f59e0b", fontSize: 11 }}>●</span> 獨立房屋與個人貸款 ({standaloneLoans.length})
                  </h3>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {standaloneLoans.map((acc) => (
                    <div
                      key={getAccId(acc)}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        padding: "8px 12px",
                        background: "rgba(245, 158, 11, 0.06)",
                        borderLeft: "3px solid #f59e0b",
                        borderRadius: "0 6px 6px 0",
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 14 }}>{acc.name}</div>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          {acc.type === "mortgage" ? "房屋貸款" : "個人貸款"} • {acc.currency}
                        </div>
                      </div>
                      <div style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14 }}>
                        <Amount value={acc.balanceMinor ?? 0n} currency={acc.currency} kind="expense" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </div>
      </div>

      {/* Month-End Settlement Report Modal (lazy-loaded on open) */}
      {settlementOpen && (
        <MonthlySettlementModal
          isOpen={settlementOpen}
          month={selectedMonth}
          onClose={() => setSettlementOpen(false)}
          onConfirmed={invalidateAll}
        />
      )}
    </>
  );
}
