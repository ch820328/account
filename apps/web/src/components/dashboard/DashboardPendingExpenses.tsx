"use client";

import { trpc } from "@/lib/trpc";
import { niceToast } from "@/lib/confirm";
import { useState, useRef, useEffect, useMemo } from "react";
import { AccountOptions } from "@/components/AccountOptions";
import { AmountInput } from "@/components/AmountInput";
import dynamic from "next/dynamic";
import { todayIso } from "@/lib/labels";

const BillCycleModal = dynamic(
  () => import("@/components/forecast/BillCycleModal").then((m) => m.BillCycleModal),
  { ssr: false },
);

interface DashboardPendingExpensesProps {
  currentMonth: string; // e.g. "2026-09"
  onSettled?: () => void;
}

export function DashboardPendingExpenses({
  currentMonth,
  onSettled,
}: DashboardPendingExpensesProps) {
  const [yearStr, monthStr] = currentMonth.split("-");
  const targetYear = Number(yearStr) || new Date().getFullYear();
  const targetMonth = Number(monthStr) || new Date().getMonth() + 1;

  const utils = trpc.useUtils();
  const accountsQuery = trpc.accounts.listWithBalances.useQuery(
    { month: currentMonth },
    { staleTime: 60_000 },
  );
  const pendingQuery = trpc.annualBudgets.pendingMonthlyItems.useQuery(
    { year: targetYear, month: targetMonth },
    { staleTime: 10_000 }
  );
  const budgetListQuery = trpc.annualBudgets.list.useQuery(
    { year: targetYear },
    { staleTime: 30_000 }
  );

  const confirmMutation = trpc.annualBudgets.confirmSettlement.useMutation({
    onSuccess: async () => {
      setEditingItem(null);
      await Promise.all([
        pendingQuery.refetch(),
        utils.transactions.list.invalidate(),
        utils.transactions.monthlyBreakdown.invalidate(),
        utils.transactions.monthCategories.invalidate(),
        utils.accounts.listWithBalances.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.budgets.list.invalidate(),
        utils.netWorth.summary.invalidate(),
      ]);
      if (onSettled) onSettled();
    },
    onError: (err) => {
      void niceToast(`扣款失敗：${err.message}`, "error");
    },
  });

  // State for manual amount / account confirmation popup
  const [editingItem, setEditingItem] = useState<{
    budgetId: string;
    name: string;
    icon?: string | null;
    estimatedAmount: number;
    amount: string;
    accountId: string;
    accountName?: string | null;
    accountCurrency?: string;
    occurredAt: string;
    note: string;
    startDate?: string;
    endDate?: string;
    accrualEstimation?: {
      lastStartDate: string;
      lastEndDate: string;
      lastDays: number;
      lastAmount: number;
      dailyRate: number;
      daysSinceLast: number;
      accruedAmount: number;
    } | null;
  } | null>(null);

  const [billCycleBudgetId, setBillCycleBudgetId] = useState<string | null>(null);

  const amountInputRef = useRef<HTMLInputElement>(null);

  const editingBudgetId = editingItem?.budgetId ?? null;
  useEffect(() => {
    if (editingBudgetId) {
      setTimeout(() => {
        amountInputRef.current?.focus();
        amountInputRef.current?.select();
      }, 100);
    }
  }, [editingBudgetId]);

  const pendingItems = pendingQuery.data?.items || [];
  const accounts = accountsQuery.data || [];

  // Always open confirmation popup to let user review and confirm amount & account!
  const handleOpenConfirm = (item: (typeof pendingItems)[0]) => {
    let nextStart = "";
    if (item.accrualEstimation?.lastEndDate) {
      const [y, m, d] = item.accrualEstimation.lastEndDate.split("-").map(Number);
      if (y && m && d) {
        const nextDate = new Date(Date.UTC(y, m - 1, d + 1));
        nextStart = nextDate.toISOString().split("T")[0]!;
      }
    }

    setEditingItem({
      budgetId: item.budgetId,
      name: item.name,
      icon: item.icon,
      estimatedAmount: item.accrualEstimation ? item.accrualEstimation.accruedAmount : item.estimatedAmount,
      amount: String(item.accrualEstimation ? item.accrualEstimation.accruedAmount : item.estimatedAmount),
      accountId: item.accountId || accounts[0]?.id || "",
      accountName: item.accountName || accounts[0]?.name || "",
      accountCurrency: item.accountCurrency || accounts[0]?.currency || "TWD",
      occurredAt: todayIso(),
      note: item.name,
      startDate: nextStart,
      endDate: todayIso(),
      accrualEstimation: item.accrualEstimation,
    });
  };

  return (
    <div
      className="ff3-card"
      style={{
        marginBottom: 12,
        padding: "10px 14px",
        background: "linear-gradient(135deg, rgba(245, 158, 11, 0.08) 0%, rgba(30, 41, 59, 0.5) 100%)",
        border: "1px solid rgba(245, 158, 11, 0.3)",
        boxShadow: "0 6px 18px rgba(0, 0, 0, 0.2)",
      }}
    >
      {/* Card Header Banner */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 10,
          borderBottom: "1px solid rgba(245, 158, 11, 0.18)",
          paddingBottom: 7,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ color: "#fbbf24", fontSize: 12 }}>●</span>
          <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#fbbf24" }}>
            本月待確認固定支出 ({pendingItems.length} 筆待入帳)
          </h3>
          <span
            style={{
              fontSize: 11,
              padding: "2px 8px",
              borderRadius: 12,
              background: "rgba(245, 158, 11, 0.2)",
              color: "#fbbf24",
              fontWeight: 600,
            }}
          >
            {targetMonth}月份預排
          </span>
        </div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          真實轉帳或扣款後，直接點擊卡片即可開啟彈窗確認金額與帳戶！
        </div>
      </div>

      {/* Single-row horizontal scrollable list of Pending Items */}
      <div
        style={{
          display: "flex",
          flexWrap: "nowrap",
          overflowX: "auto",
          gap: 10,
          paddingBottom: 4,
          scrollbarWidth: "thin",
        }}
      >
        {pendingItems.map((item) => (
          <button
            key={item.budgetId}
            type="button"
            disabled={confirmMutation.isPending}
            onClick={() => handleOpenConfirm(item)}
            style={{
              flex: "0 0 218px",
              display: "flex",
              flexDirection: "column",
              justifyContent: "space-between",
              padding: "9px 12px",
              borderRadius: 10,
              background: "linear-gradient(145deg, rgba(26, 34, 52, 0.85) 0%, rgba(15, 23, 42, 0.95) 100%)",
              border: "1px solid rgba(245, 158, 11, 0.25)",
              cursor: "pointer",
              textAlign: "left",
              gap: 6,
              transition: "all 0.18s ease-in-out",
              position: "relative",
              overflow: "hidden",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.25)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = "translateY(-2px)";
              e.currentTarget.style.borderColor = "rgba(245, 158, 11, 0.6)";
              e.currentTarget.style.boxShadow = "0 6px 16px rgba(245, 158, 11, 0.18), 0 2px 8px rgba(0, 0, 0, 0.4)";
              e.currentTarget.style.background = "linear-gradient(145deg, rgba(35, 45, 70, 0.9) 0%, rgba(20, 30, 55, 0.98) 100%)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.borderColor = "rgba(245, 158, 11, 0.25)";
              e.currentTarget.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.25)";
              e.currentTarget.style.background = "linear-gradient(145deg, rgba(26, 34, 52, 0.85) 0%, rgba(15, 23, 42, 0.95) 100%)";
            }}
            title="點擊開啟核對彈窗，確認實付金額與帳戶後扣款入帳"
          >
            {/* Top row: Icon + Name + Amount */}
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6, width: "100%" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
                <span style={{ fontSize: 18, flexShrink: 0 }}>{item.icon || "●"}</span>
                <span
                  style={{
                    fontWeight: 700,
                    fontSize: 13.5,
                    color: "#f8fafc",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {item.name}
                </span>
              </div>
              <div
                style={{
                  fontSize: 14.5,
                  fontWeight: 800,
                  color: "#fbbf24",
                  fontFamily: "var(--font-mono, monospace)",
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                NT$ {item.estimatedAmount.toLocaleString()}
              </div>
            </div>

            {/* Bottom row: Accrual or Default Account Hint */}
            <div
              style={{
                fontSize: 10.5,
                color: "var(--muted)",
                display: "flex",
                flexDirection: "column",
                gap: 2,
                width: "100%",
              }}
            >
              {item.accrualEstimation ? (
                <div style={{ color: "#38bdf8", fontWeight: 600, fontSize: 10, display: "flex", alignItems: "center", gap: 4 }}>
                  <span style={{ color: "#38bdf8" }}>●</span> 累計 {item.accrualEstimation.daysSinceLast} 天（{item.accrualEstimation.lastEndDate.slice(5)} 至今 · 下期帳單預估約 ${item.accrualEstimation.accruedAmount.toLocaleString()}）
                </div>
              ) : (
                <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "rgba(255, 255, 255, 0.6)" }}>
                  {item.accountName ? (
                    <span>預設：{item.accountName}</span>
                  ) : (
                    <span style={{ color: "#f87171" }}>● 未設帳戶</span>
                  )}
                </div>
              )}
            </div>
          </button>
        ))}
      </div>

      {/* Confirmation & Amount Adjustment Modal Dialog */}
      {editingItem && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0, 0, 0, 0.75)",
            backdropFilter: "blur(6px)",
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 16,
          }}
          onClick={() => setEditingItem(null)}
        >
          <div
            className="ff3-card"
            style={{
              width: "clamp(560px, 50vw, 850px)",
              maxWidth: "95vw",
              maxHeight: "90vh",
              overflowY: "auto",
              background: "linear-gradient(180deg, #182234 0%, #0f172a 100%)",
              border: "1px solid rgba(245, 158, 11, 0.4)",
              boxShadow: "0 20px 50px rgba(0, 0, 0, 0.7), 0 0 25px rgba(245, 158, 11, 0.15)",
              borderRadius: 14,
              padding: "22px 26px",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                marginBottom: 16,
                borderBottom: "1px solid var(--border)",
                paddingBottom: 12,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 17, display: "flex", alignItems: "center", gap: 8, color: "var(--fg)" }}>
                  <span style={{ fontSize: 20 }}>{editingItem.icon || "●"}</span>
                  <span>核對並確認扣款：{editingItem.name}</span>
                </h3>
                <p className="muted" style={{ margin: "4px 0 0", fontSize: 12 }}>
                  請確認實際轉帳/刷卡金額與扣款帳戶，送出後將建立支出交易並扣減帳戶餘額。
                </p>
              </div>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 16, padding: "4px 10px", lineHeight: 1 }}
                onClick={() => setEditingItem(null)}
              >
                ✕
              </button>
            </div>

            {/* Estimated vs Actual Comparison Banner */}
            <div
              style={{
                padding: "12px 16px",
                background: "rgba(245, 158, 11, 0.1)",
                border: "1px solid rgba(245, 158, 11, 0.25)",
                borderRadius: 8,
                marginBottom: 16,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>項目預估金額</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: "#fbbf24" }}>
                  NT$ {editingItem.estimatedAmount.toLocaleString()}
                </div>
              </div>

              {Number(editingItem.amount) !== editingItem.estimatedAmount && !isNaN(Number(editingItem.amount)) && (
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>與預估差額</div>
                  <div
                    style={{
                      fontSize: 13,
                      fontWeight: 700,
                      color: Number(editingItem.amount) > editingItem.estimatedAmount ? "#ef4444" : "#10b981",
                    }}
                  >
                    {Number(editingItem.amount) > editingItem.estimatedAmount ? "+" : ""}
                    NT$ {(Number(editingItem.amount) - editingItem.estimatedAmount).toLocaleString()}
                  </div>
                </div>
              )}
            </div>

            {/* Form */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const rawNote = editingItem.note.trim() || editingItem.name;
                const cleanNote = rawNote.replace(/\[計費區間:[^\]]+\]\s*/g, "").trim();
                const finalNote = editingItem.startDate && editingItem.endDate
                  ? `[計費區間: ${editingItem.startDate} ~ ${editingItem.endDate}] ${cleanNote}`
                  : cleanNote;

                confirmMutation.mutate({
                  budgetId: editingItem.budgetId,
                  year: targetYear,
                  month: targetMonth,
                  amount: editingItem.amount,
                  accountId: editingItem.accountId,
                  occurredAt: editingItem.occurredAt ? `${editingItem.occurredAt}T12:00:00` : undefined,
                  note: finalNote || undefined,
                });
              }}
              style={{ display: "flex", flexDirection: "column", gap: 16 }}
            >
              {/* Amount Input */}
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <label style={{ fontSize: 13, fontWeight: 600, color: "var(--fg)" }}>
                    實付金額 (NT$)
                  </label>
                  {Number(editingItem.amount) !== editingItem.estimatedAmount && (
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ fontSize: 11, padding: "2px 8px", color: "var(--primary)" }}
                      onClick={() =>
                        setEditingItem({
                          ...editingItem,
                          amount: String(editingItem.estimatedAmount),
                        })
                      }
                    >
                      ↺ 還原為預估金額
                    </button>
                  )}
                </div>

                <AmountInput
                  ref={amountInputRef}
                  value={editingItem.amount}
                  onChange={(val) => setEditingItem({ ...editingItem, amount: val })}
                  placeholder="0"
                  className="input"
                  style={{
                    fontSize: 22,
                    fontWeight: 800,
                    fontFamily: "monospace",
                    letterSpacing: "0.5px",
                    color: "var(--expense)",
                  }}
                  required
                />
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
                  若本期水電瓦斯實際繳費或折扣有所變動，請直接輸入實際支付金額。
                </div>
              </div>

              {/* Account Selector */}
              <div>
                <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                  扣款帳戶 (銀行、信用卡或現金) <span style={{ color: "#ef4444" }}>*</span>
                </label>
                <select
                  value={editingItem.accountId}
                  onChange={(e) =>
                    setEditingItem({ ...editingItem, accountId: e.target.value })
                  }
                  className="input"
                  style={{ fontSize: 14 }}
                  required
                >
                  <AccountOptions accounts={accounts} />
                </select>
              </div>

              {/* Date & Note Grid */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1.2fr", gap: 14 }}>
                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    扣款入帳日期
                  </label>
                  <input
                    type="date"
                    className="input"
                    value={editingItem.occurredAt}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, occurredAt: e.target.value })
                    }
                    required
                  />
                </div>

                <div>
                  <label style={{ display: "block", fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                    交易備註說明
                  </label>
                  <input
                    type="text"
                    className="input"
                    value={editingItem.note}
                    onChange={(e) =>
                      setEditingItem({ ...editingItem, note: e.target.value })
                    }
                    placeholder="項目說明"
                  />
                </div>
              </div>

              {/* Billing Cycle Interval Section (For utilities / rolling allocations) */}
              <div
                style={{
                  padding: "12px 14px",
                  background: "rgba(59, 130, 246, 0.08)",
                  border: "1px solid rgba(59, 130, 246, 0.25)",
                  borderRadius: 8,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <label style={{ fontSize: 13, fontWeight: 600, color: "#93c5fd", display: "flex", alignItems: "center", gap: 6 }}>
                    <span>計費週期區間 (選填，水電瓦斯建議填寫以自動均攤)</span>
                  </label>
                  {editingItem.startDate && editingItem.endDate && (
                    <span
                      style={{
                        fontSize: 11,
                        padding: "2px 8px",
                        borderRadius: 9999,
                        background: "rgba(16, 185, 129, 0.2)",
                        color: "#34d399",
                        fontWeight: 600,
                        border: "1px solid rgba(16, 185, 129, 0.3)",
                      }}
                    >
                      共 {Math.max(1, Math.round((new Date(`${editingItem.endDate}T00:00:00+08:00`).getTime() - new Date(`${editingItem.startDate}T00:00:00+08:00`).getTime()) / 86400000) + 1)} 天
                    </span>
                  )}
                </div>

                {editingItem.accrualEstimation?.lastEndDate && (
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>
                    上期計費截止於 <b style={{ color: "var(--fg)" }}>{editingItem.accrualEstimation.lastEndDate}</b>，起始日已為您自動預填為隔日。
                  </div>
                )}

                <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr", gap: 8, alignItems: "center" }}>
                  <input
                    type="date"
                    className="input"
                    style={{ fontSize: 13 }}
                    value={editingItem.startDate || ""}
                    onChange={(e) => setEditingItem({ ...editingItem, startDate: e.target.value })}
                    placeholder="開始日"
                  />
                  <span style={{ color: "var(--muted)", fontSize: 13 }}>至</span>
                  <input
                    type="date"
                    className="input"
                    style={{ fontSize: 13 }}
                    value={editingItem.endDate || ""}
                    onChange={(e) => setEditingItem({ ...editingItem, endDate: e.target.value })}
                    placeholder="結束日"
                  />
                </div>

                {/* Quick Add Buttons */}
                {editingItem.startDate && (
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>快速設結束日：</span>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ fontSize: 11, padding: "2px 8px", background: "rgba(56, 189, 248, 0.15)", color: "#38bdf8" }}
                      onClick={() => setEditingItem({ ...editingItem, endDate: todayIso() })}
                    >
                      今天
                    </button>
                    {[
                      { label: "+1個月", months: 1 },
                      { label: "+2個月 (水/電常規)", months: 2 },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: 11, padding: "2px 8px", background: "rgba(255, 255, 255, 0.05)" }}
                        onClick={() => {
                          const [y, m, d] = (editingItem.startDate || "").split("-").map(Number);
                          if (y && m && d) {
                            const target = new Date(Date.UTC(y, m - 1 + btn.months, d - 1));
                            setEditingItem({
                              ...editingItem,
                              endDate: target.toISOString().split("T")[0]!,
                            });
                          }
                        }}
                      >
                        {btn.label}
                      </button>
                    ))}
                    {(editingItem.startDate || editingItem.endDate) && (
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: 11, padding: "2px 6px", color: "var(--muted)", marginLeft: "auto" }}
                        onClick={() => setEditingItem({ ...editingItem, startDate: "", endDate: "" })}
                      >
                        清除區間
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Modal Actions */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  gap: 12,
                  marginTop: 8,
                  paddingTop: 16,
                  borderTop: "1px solid var(--border)",
                }}
              >
                <button
                  type="button"
                  className="btn ghost"
                  style={{
                    marginRight: "auto",
                    fontSize: 12,
                    color: "#60a5fa",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                  onClick={() => {
                    const bId = editingItem.budgetId;
                    setEditingItem(null);
                    setBillCycleBudgetId(bId);
                  }}
                >
                  開啟完整帳單週期管理
                </button>

                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setEditingItem(null)}
                  disabled={confirmMutation.isPending}
                  style={{ padding: "8px 20px" }}
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="btn"
                  disabled={confirmMutation.isPending || !editingItem.amount || parseFloat(editingItem.amount) <= 0}
                  style={{
                    padding: "8px 24px",
                    fontWeight: 700,
                    background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                    borderColor: "#10b981",
                    color: "#fff",
                  }}
                >
                  {confirmMutation.isPending
                    ? "入帳處理中…"
                    : `確認扣款 NT$ ${Number(editingItem.amount || 0).toLocaleString()} 入帳`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bill Cycle Management Modal Triggered from Dashboard */}
      {billCycleBudgetId && (
        <BillCycleModal
          year={targetYear}
          budgetItems={budgetListQuery.data?.items || []}
          initialBudgetId={billCycleBudgetId}
          onClose={() => setBillCycleBudgetId(null)}
          onUpdated={() => {
            pendingQuery.refetch();
            utils.transactions.list.invalidate();
            utils.annualBudgets.list.invalidate();
            utils.accounts.listWithBalances.invalidate();
            if (onSettled) onSettled();
          }}
        />
      )}
    </div>
  );
}
