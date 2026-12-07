"use client";

import React, { useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { currencyExponent } from "@acc/money";
import { Amount } from "@/components/Amount";
import { PieChart } from "@/components/PieChart";
import { SkeletonList, SkeletonStatGrid } from "@/components/Skeleton";
import { CategoryPickerModal } from "@/components/CategoryPickerModal";
import { EditTransactionModal } from "@/components/credit/EditCreditTransactionModal";
import type { TransactionRow } from "@/components/TransactionList";
import { getCategoryFullName } from "@/lib/categories";
import { transactionSourceLabel } from "@/lib/labels";
import { niceConfirm } from "@/lib/confirm";
import { partitionRefundedCreditPairs } from "@/lib/credit-refunds";

interface MonthlyReconciliationTabProps {
  selectedMonth: string; // YYYY-MM
  onChangeMonth: (month: string) => void;
  baseCurrency?: string;
}

function shiftMonth(monthStr: string, delta: number): string {
  const [yStr, mStr] = monthStr.split("-");
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatDate(d: Date | string): string {
  const dt = new Date(d);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}

function accountIcon(type: string | null | undefined): string {
  if (type === "credit") return "💳";
  if (type === "cash") return "💵";
  if (type === "investment" || type === "broker") return "📈";
  if (type === "loan") return "🏠";
  return "🏦";
}

function stripEmojiPrefix(name: string): string {
  return name.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+\s*/, "").trim() || name;
}

type TypeFilter = "all" | "expense" | "income" | "transfer" | "unscheduled" | "uncategorized";

export function MonthlyReconciliationTab({
  selectedMonth,
  onChangeMonth,
  baseCurrency = "TWD",
}: MonthlyReconciliationTabProps) {
  const utils = trpc.useUtils();

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [selectedParentCatName, setSelectedParentCatName] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState<"date_desc" | "amount_desc">("date_desc");

  const [pickerTarget, setPickerTarget] = useState<{
    id: string;
    categoryId: string | null;
    note: string;
    kind: "income" | "expense";
  } | null>(null);
  const [editingTx, setEditingTx] = useState<TransactionRow | null>(null);
  const ledgerRef = useRef<HTMLDivElement | null>(null);

  const selectedYear = Number(selectedMonth.slice(0, 4));
  const selectedMonthNum = Number(selectedMonth.slice(5, 7));

  // Queries
  const txsQuery = trpc.transactions.list.useQuery({
    month: selectedMonth,
    limit: 500,
  });

  const breakdownQuery = trpc.transactions.monthlyBreakdown.useQuery({
    month: selectedMonth,
  });

  const monthCatsQuery = trpc.transactions.monthCategories.useQuery({
    month: selectedMonth,
  });

  const budgetsQuery = trpc.budgets.list.useQuery({
    month: selectedMonth,
  });

  const categoriesQuery = trpc.categories.list.useQuery();
  const confirmationsQuery = trpc.transactions.getMonthConfirmations.useQuery();
  const fxRatesQuery = trpc.accounts.activeFxRates.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
  });

  const invalidateAll = async () => {
    await Promise.all([
      utils.transactions.list.invalidate(),
      utils.transactions.monthlyBreakdown.invalidate(),
      utils.transactions.monthCategories.invalidate(),
      utils.transactions.annualBreakdown.invalidate(),
      utils.transactions.history.invalidate(),
      utils.transactions.auditDuplicates.invalidate(),
      utils.budgets.list.invalidate(),
      utils.accounts.listWithBalances.invalidate(),
      utils.netWorth.summary.invalidate(),
    ]);
  };

  const updateCategoryMutation = trpc.transactions.update.useMutation({
    onSuccess: invalidateAll,
  });

  const deleteMutation = trpc.transactions.delete.useMutation({
    onSuccess: invalidateAll,
  });

  const toggleConfirmMutation = trpc.transactions.toggleMonthConfirmation.useMutation({
    onSuccess: () => {
      utils.transactions.getMonthConfirmations.invalidate();
    },
  });

  const allCategories = categoriesQuery.data ?? [];
  const base = breakdownQuery.data?.baseCurrency ?? baseCurrency;

  const fxRatesMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of fxRatesQuery.data?.rates ?? []) {
      map.set(r.currency.toUpperCase(), r.rate);
    }
    return map;
  }, [fxRatesQuery.data?.rates]);

  const toBaseMinor = (minor: bigint, currency: string): bigint => {
    const cur = (currency || base).toUpperCase();
    if (cur === base.toUpperCase()) return minor;
    const rate = fxRatesMap.get(cur);
    if (!rate) return minor;
    return BigInt(Math.round(Number(minor) * rate));
  };

  // Map categoryId -> root parent category name
  const rootParentNameByCatId = useMemo(() => {
    const byId = new Map(allCategories.map((c) => [c.id, c]));
    const out = new Map<string, string>();
    for (const c of allCategories) {
      const parent = c.parentId ? byId.get(c.parentId) : c;
      out.set(c.id, parent?.name ?? c.name);
    }
    return out;
  }, [allCategories]);

  // Confirmation map for 12-month strip
  const confirmedMonthsSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of confirmationsQuery.data ?? []) {
      if (c.confirmed) set.add(c.month);
    }
    return set;
  }, [confirmationsQuery.data]);
  const isCurrentMonthConfirmed = confirmedMonthsSet.has(selectedMonth);

  const rawItems = txsQuery.data?.items ?? [];

  // Identify refunded credit card pairs so reconciliation clearly flags them ($0 net)
  const { refundedExpenseIds, matchedRefundIds, refundedPairs } = useMemo(
    () => partitionRefundedCreditPairs(rawItems),
    [rawItems],
  );

  // Pair auto-generated loan repayment transfers with their corresponding loan interest expense rows
  // so each mortgage displays cleanly as a single concise row (本金 + 利息) instead of 2 confusing rows.
  const { pairedLoanTransferIds, loanPairByExpenseId } = useMemo(() => {
    const transferIds = new Set<string>();
    const byExpenseId = new Map<
      string,
      {
        sourceAccountId: string;
        sourceAccountName: string;
        totalPaymentMinor: bigint;
        principalMinor: bigint;
        interestMinor: bigint;
      }
    >();

    const loanTransfers = rawItems.filter(
      (t) => t.source === "loan" && t.type === "transfer" && Boolean(t.transferAccountId),
    );
    const loanExpenses = rawItems.filter((t) => t.source === "loan" && t.type === "expense");

    for (const exp of loanExpenses) {
      const matchedTransfer = loanTransfers.find(
        (tr) => !transferIds.has(tr.id) && tr.transferAccountId === exp.accountId,
      );
      if (matchedTransfer) {
        transferIds.add(matchedTransfer.id);
        const totalPaymentMinor = BigInt(matchedTransfer.amountMinor);
        const interestMinor = BigInt(exp.amountMinor);
        const principalMinor = totalPaymentMinor > interestMinor ? totalPaymentMinor - interestMinor : 0n;
        byExpenseId.set(exp.id, {
          sourceAccountId: matchedTransfer.accountId,
          sourceAccountName: matchedTransfer.accountName,
          totalPaymentMinor,
          principalMinor,
          interestMinor,
        });
      }
    }

    return { pairedLoanTransferIds: transferIds, loanPairByExpenseId: byExpenseId };
  }, [rawItems]);

  // Unscheduled tx IDs for selected month
  const unscheduledTxIdSet = useMemo(
    () => new Set(budgetsQuery.data?.unscheduledSummary?.monthTxIds ?? []),
    [budgetsQuery.data?.unscheduledSummary?.monthTxIds],
  );

  // Count uncategorized active expenses
  const uncategorizedCount = useMemo(() => {
    return rawItems.filter(
      (t) =>
        t.type === "expense" &&
        t.source !== "payroll" &&
        !refundedExpenseIds.has(t.id) &&
        !t.categoryId,
    ).length;
  }, [rawItems, refundedExpenseIds]);

  // Per-account monthly reconciliation summary
  const accountSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        accountId: string;
        accountName: string;
        accountType: string;
        txCount: number;
        incomeMinor: bigint;
        expenseMinor: bigint;
        transferMinor: bigint;
        creditNetMinor: bigint;
        uncatCount: number;
      }
    >();

    for (const t of rawItems) {
      if (t.source === "payroll") continue;
      const amtBase = toBaseMinor(BigInt(t.amountMinor), t.currency);
      let entry = map.get(t.accountId);
      if (!entry) {
        entry = {
          accountId: t.accountId,
          accountName: t.accountName,
          accountType: t.accountType,
          txCount: 0,
          incomeMinor: 0n,
          expenseMinor: 0n,
          transferMinor: 0n,
          creditNetMinor: 0n,
          uncatCount: 0,
        };
        map.set(t.accountId, entry);
      }

      entry.txCount++;
      if (t.accountType === "credit") {
        if (t.type === "expense") {
          entry.creditNetMinor += amtBase;
          if (!t.categoryId && !refundedExpenseIds.has(t.id)) entry.uncatCount++;
        } else if (t.type === "income") {
          entry.creditNetMinor -= amtBase;
        }
      } else {
        if (t.type === "income") entry.incomeMinor += amtBase;
        else if (t.type === "expense") {
          entry.expenseMinor += amtBase;
          if (!t.categoryId) entry.uncatCount++;
        } else if (t.type === "transfer") {
          entry.transferMinor += amtBase;
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.accountType === "credit" && b.accountType !== "credit") return -1;
      if (a.accountType !== "credit" && b.accountType === "credit") return 1;
      return b.txCount - a.txCount;
    });
  }, [rawItems, refundedExpenseIds, fxRatesMap, base]);

  // Monthly budget vs actual by parent category
  const categoryComparison = useMemo(() => {
    const groups = budgetsQuery.data?.groups ?? [];
    return groups
      .filter((g) => g.selectedMonthExpectedMinor > 0n || g.actualMinor > 0n)
      .map((g) => ({
        parentId: g.parentId,
        parentName: g.parentName,
        cleanName: stripEmojiPrefix(g.parentName),
        expectedMinor: g.selectedMonthExpectedMinor,
        actualMinor: g.actualMinor,
      }));
  }, [budgetsQuery.data?.groups]);

  // Filtered & sorted transactions for the reconciliation ledger
  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const list = rawItems.filter((t) => {
      if (t.source === "payroll") return false;
      // Hide redundant loan internal transfer row except when explicitly inspecting the Transfers tab
      if (pairedLoanTransferIds.has(t.id) && typeFilter !== "transfer") return false;

      if (selectedAccountId) {
        const loanPair = loanPairByExpenseId.get(t.id);
        const matchesLoanSource = loanPair && loanPair.sourceAccountId === selectedAccountId;
        if (t.accountId !== selectedAccountId && !matchesLoanSource) return false;
      }
      if (selectedParentCatName) {
        const pName = (t.categoryId ? rootParentNameByCatId.get(t.categoryId) : undefined) || t.categoryName || "未分類";
        if (pName !== selectedParentCatName) return false;
      }

      if (typeFilter === "expense") {
        if (t.type !== "expense") return false;
      } else if (typeFilter === "income") {
        if (t.type !== "income" || t.accountType === "credit") return false;
      } else if (typeFilter === "transfer") {
        if (t.type !== "transfer") return false;
      } else if (typeFilter === "unscheduled") {
        if (!unscheduledTxIdSet.has(t.id)) return false;
      } else if (typeFilter === "uncategorized") {
        if (t.type !== "expense" || refundedExpenseIds.has(t.id) || Boolean(t.categoryId)) return false;
      }

      if (q) {
        const fullCat = getCategoryFullName(t.categoryId, allCategories);
        const amtStr = String(Number(t.amountMinor) / 100);
        const hay = `${t.note ?? ""} ${t.statementSummary ?? ""} ${t.accountName} ${t.categoryName ?? ""} ${fullCat} ${amtStr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    if (sortBy === "amount_desc") {
      return [...list].sort((a, b) => {
        const ba = toBaseMinor(BigInt(a.amountMinor), a.currency);
        const bb = toBaseMinor(BigInt(b.amountMinor), b.currency);
        return bb > ba ? 1 : bb < ba ? -1 : 0;
      });
    }
    return list;
  }, [
    rawItems,
    selectedAccountId,
    selectedParentCatName,
    typeFilter,
    searchTerm,
    sortBy,
    rootParentNameByCatId,
    unscheduledTxIdSet,
    refundedExpenseIds,
    pairedLoanTransferIds,
    loanPairByExpenseId,
    allCategories,
    fxRatesMap,
    base,
  ]);

  // Net subtotal of currently filtered ledger rows
  const filteredTotals = useMemo(() => {
    let income = 0n;
    let expense = 0n;
    let transfer = 0n;
    for (const t of filteredItems) {
      if (refundedExpenseIds.has(t.id) || matchedRefundIds.has(t.id)) continue;
      const amt = toBaseMinor(BigInt(t.amountMinor), t.currency);
      if (t.type === "income") {
        if (t.accountType === "credit") expense -= amt;
        else income += amt;
      } else if (t.type === "expense") {
        expense += amt;
      } else if (t.type === "transfer") {
        transfer += amt;
      }
    }
    return { income, expense: expense > 0n ? expense : 0n, transfer };
  }, [filteredItems, refundedExpenseIds, matchedRefundIds, fxRatesMap, base]);

  const incomeMinor = breakdownQuery.data?.incomeMinor ?? 0n;
  const expenseMinor = breakdownQuery.data?.expenseMinor ?? 0n;
  const netMinor = incomeMinor - expenseMinor;
  const savingsRate =
    incomeMinor > 0n
      ? Number(((incomeMinor - expenseMinor) * 10000n) / incomeMinor) / 100
      : 0;
  const unscheduledMonthMinor = budgetsQuery.data?.unscheduledSummary?.monthTotalMinor ?? 0n;
  const unscheduledMonthCount = budgetsQuery.data?.unscheduledSummary?.monthTxIds?.length ?? 0;

  // Monthly total expected budget & Sankey flow data (same unified Sankey as Dashboard)
  const totalMonthBudgetMinor = budgetsQuery.data?.totalBudgetMinor ?? 0n;
  const monthlyExpectedIncomeMinor = budgetsQuery.data?.monthlyExpectedIncomeMinor ?? 0n;
  const sankeyIncomeMinor = incomeMinor > 0n ? incomeMinor : monthlyExpectedIncomeMinor;
  const monthBudgetDiffMinor = totalMonthBudgetMinor - expenseMinor;
  const monthBudgetUsagePct =
    totalMonthBudgetMinor > 0n
      ? Math.round((Number(expenseMinor) / Number(totalMonthBudgetMinor)) * 100)
      : 0;

  const pieChartGroups = useMemo(() => {
    if (!monthCatsQuery.data?.totals) return [];
    const cur = monthCatsQuery.data.baseCurrency || base;
    const exp = currencyExponent(cur);
    const divisor = 10 ** exp;
    const groupsMap = new Map<
      string,
      { parentName: string; items: { name: string; value: number; categoryId?: string | null }[] }
    >();
    for (const t of monthCatsQuery.data.totals) {
      const pName = t.parentName || "待分類項目";
      if (!groupsMap.has(pName)) {
        groupsMap.set(pName, { parentName: pName, items: [] });
      }
      groupsMap.get(pName)!.items.push({
        name: t.name,
        value: Number(t.expenseMinor) / divisor,
        categoryId: t.categoryId,
      });
    }
    return Array.from(groupsMap.values());
  }, [monthCatsQuery.data?.totals, monthCatsQuery.data?.baseCurrency, base]);

  const isLoadingMain = txsQuery.isLoading && !txsQuery.data;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Month Navigator + 12-Month Status Strip + Reconciliation Toggle */}
      <div
        className="ff3-card"
        style={{
          padding: "14px 18px",
          border: isCurrentMonthConfirmed
            ? "1px solid rgba(16, 185, 129, 0.35)"
            : "1px solid rgba(255, 255, 255, 0.08)",
          background: isCurrentMonthConfirmed
            ? "rgba(16, 185, 129, 0.04)"
            : "rgba(255, 255, 255, 0.02)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {/* Prev / Current / Next Month */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                background: "rgba(0, 0, 0, 0.35)",
                border: "1px solid rgba(255, 255, 255, 0.12)",
                borderRadius: 8,
                padding: "2px 4px",
              }}
            >
              <button
                type="button"
                className="btn ghost"
                onClick={() => onChangeMonth(shiftMonth(selectedMonth, -1))}
                style={{ padding: "4px 9px", fontSize: 12 }}
                title="上一個月"
              >
                ◀
              </button>
              <span
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  fontFamily: "monospace",
                  padding: "4px 12px",
                  color: "#38bdf8",
                }}
              >
                {selectedYear} 年 {selectedMonthNum} 月
              </span>
              <button
                type="button"
                className="btn ghost"
                onClick={() => onChangeMonth(shiftMonth(selectedMonth, 1))}
                style={{ padding: "4px 9px", fontSize: 12 }}
                title="下一個月"
              >
                ▶
              </button>
            </div>

            <span
              style={{
                fontSize: 11.5,
                padding: "3px 9px",
                borderRadius: 6,
                fontWeight: 700,
                background: isCurrentMonthConfirmed
                  ? "rgba(16, 185, 129, 0.18)"
                  : "rgba(245, 158, 11, 0.16)",
                color: isCurrentMonthConfirmed ? "#6ee7b7" : "#fde68a",
                border: isCurrentMonthConfirmed
                  ? "1px solid rgba(16, 185, 129, 0.35)"
                  : "1px solid rgba(245, 158, 11, 0.35)",
              }}
            >
              {isCurrentMonthConfirmed ? "✅ 已完成對帳確認" : "⏳ 尚未標記對帳完成"}
            </span>
          </div>

          <button
            type="button"
            disabled={toggleConfirmMutation.isPending}
            onClick={() =>
              toggleConfirmMutation.mutate({
                month: selectedMonth,
                confirmed: !isCurrentMonthConfirmed,
              })
            }
            style={{
              padding: "7px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: isCurrentMonthConfirmed
                ? "rgba(148, 163, 184, 0.35)"
                : "rgba(16, 185, 129, 0.45)",
              background: isCurrentMonthConfirmed
                ? "rgba(255, 255, 255, 0.05)"
                : "rgba(16, 185, 129, 0.18)",
              color: isCurrentMonthConfirmed ? "var(--muted)" : "#6ee7b7",
              fontSize: 12.5,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            {toggleConfirmMutation.isPending
              ? "更新中…"
              : isCurrentMonthConfirmed
                ? "↩️ 取消對帳確認"
                : "✅ 標記本月已完成對帳"}
          </button>
        </div>

        {/* 12-Month Quick Jump Strip for Selected Year */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            gap: 5,
          }}
        >
          {Array.from({ length: 12 }, (_, idx) => {
            const mKey = `${selectedYear}-${String(idx + 1).padStart(2, "0")}`;
            const isActive = mKey === selectedMonth;
            const isConfirmed = confirmedMonthsSet.has(mKey);
            return (
              <button
                key={mKey}
                type="button"
                onClick={() => {
                  onChangeMonth(mKey);
                  setSelectedAccountId(null);
                  setSelectedParentCatName(null);
                }}
                style={{
                  padding: "5px 4px",
                  borderRadius: 6,
                  border: "1px solid",
                  borderColor: isActive
                    ? "rgba(56, 189, 248, 0.65)"
                    : isConfirmed
                      ? "rgba(16, 185, 129, 0.3)"
                      : "rgba(255, 255, 255, 0.08)",
                  background: isActive
                    ? "rgba(56, 189, 248, 0.22)"
                    : isConfirmed
                      ? "rgba(16, 185, 129, 0.08)"
                      : "rgba(0, 0, 0, 0.22)",
                  color: isActive ? "#e0f2fe" : isConfirmed ? "#6ee7b7" : "var(--muted)",
                  fontSize: 11.5,
                  fontWeight: isActive ? 800 : 600,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 3,
                }}
                title={`${mKey}${isConfirmed ? "（已對帳確認）" : ""}`}
              >
                <span>{idx + 1}月</span>
                {isConfirmed && <span style={{ fontSize: 10 }}>✓</span>}
              </button>
            );
          })}
        </div>
        {/* Reconciliation Lock Shield Banner */}
        {isCurrentMonthConfirmed && (
          <div
            style={{
              marginTop: 8,
              padding: "8px 12px",
              borderRadius: 8,
              background: "rgba(16, 185, 129, 0.1)",
              border: "1px solid rgba(16, 185, 129, 0.35)",
              color: "#6ee7b7",
              fontSize: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
            }}
          >
            <span>🔒 <strong>{selectedMonth} 已啟用對帳保護鎖</strong>：編輯或刪除本月交易時將跳出二次確認，防止誤動已核對歷史帳本。</span>
          </div>
        )}
      </div>

      {/* 5 Monthly KPI Cards */}
      {isLoadingMain ? (
        <SkeletonStatGrid count={5} minWidth={190} />
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
            gap: 12,
          }}
        >
          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(16, 185, 129, 0.2)",
              background: "rgba(16, 185, 129, 0.04)",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>🟢 本月實收</div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "var(--income)", marginTop: 4 }}>
              <Amount value={incomeMinor} currency={base} kind="income" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              已自動排除信用卡刷退灌水
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(239, 68, 68, 0.22)",
              background: "rgba(239, 68, 68, 0.04)",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>🔴 本月實支</div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "var(--expense)", marginTop: 4 }}>
              <Amount value={expenseMinor} currency={base} kind="expense" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              含銀行扣繳與當期信用卡帳單
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>🔵 本月淨結餘</span>
              {incomeMinor > 0n && (
                <span
                  style={{
                    fontSize: 10.5,
                    padding: "1px 6px",
                    borderRadius: 4,
                    background: netMinor >= 0n ? "rgba(16, 185, 129, 0.16)" : "rgba(239, 68, 68, 0.16)",
                    color: netMinor >= 0n ? "#6ee7b7" : "#fca5a5",
                    fontWeight: 700,
                  }}
                >
                  儲蓄率 {savingsRate.toFixed(1)}%
                </span>
              )}
            </div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 800,
                fontFamily: "monospace",
                color: netMinor >= 0n ? "var(--income)" : "var(--expense)",
                marginTop: 4,
              }}
            >
              {netMinor > 0n ? "+" : ""}
              <Amount value={netMinor} currency={base} kind="auto" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              實收 − 實支 單月現金淨額
            </div>
          </div>

          <div
            className="ff3-card"
            role="button"
            tabIndex={0}
            onClick={() => setTypeFilter((f) => (f === "unscheduled" ? "all" : "unscheduled"))}
            style={{
              padding: "14px 16px",
              border:
                typeFilter === "unscheduled"
                  ? "1px solid rgba(192, 132, 252, 0.55)"
                  : "1px solid rgba(168, 85, 247, 0.22)",
              background: "rgba(168, 85, 247, 0.06)",
              cursor: "pointer",
            }}
            title="點擊篩選本月非預定開銷明細"
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, color: "#d8b4fe", fontWeight: 700 }}>✨ 非預定開銷</span>
              <span style={{ fontSize: 10.5, color: "#e9d5ff" }}>{unscheduledMonthCount} 筆</span>
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#e9d5ff", marginTop: 4 }}>
              <Amount value={unscheduledMonthMinor} currency={base} />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              點擊快速篩選非排程交易
            </div>
          </div>

          <div
            className="ff3-card"
            role="button"
            tabIndex={0}
            onClick={() => {
              if (uncategorizedCount > 0) {
                setTypeFilter((f) => (f === "uncategorized" ? "all" : "uncategorized"));
              }
            }}
            style={{
              padding: "14px 16px",
              border:
                uncategorizedCount > 0
                  ? "1px solid rgba(239, 68, 68, 0.4)"
                  : "1px solid rgba(16, 185, 129, 0.22)",
              background:
                uncategorizedCount > 0
                  ? "rgba(239, 68, 68, 0.07)"
                  : "rgba(16, 185, 129, 0.04)",
              cursor: uncategorizedCount > 0 ? "pointer" : "default",
            }}
            title={uncategorizedCount > 0 ? "點擊篩選未分類支出進行補分類" : "所有支出皆已分類完成"}
          >
            <div style={{ fontSize: 12, color: uncategorizedCount > 0 ? "#fca5a5" : "#6ee7b7", fontWeight: 700 }}>
              {uncategorizedCount > 0 ? "⚠️ 待補分類支出" : "✅ 分類檢核通過"}
            </div>
            <div
              style={{
                fontSize: 20,
                fontWeight: 800,
                fontFamily: "monospace",
                color: uncategorizedCount > 0 ? "#ef4444" : "#34d399",
                marginTop: 4,
              }}
            >
              {uncategorizedCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>筆</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              {refundedPairs.length > 0
                ? `含 ${refundedPairs.length} 組已退刷抵銷`
                : "本月無刷退抵銷項目"}
            </div>
          </div>
        </div>
      )}

      {/* Unified Monthly Cashflow Sankey (matching Dashboard, considering Actual Total vs Monthly Budget) */}
      <div
        className="ff3-card"
        style={{
          padding: "16px 18px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 14,
            paddingBottom: 10,
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 17 }}>🌊</span>
            <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "var(--fg)" }}>
              {selectedMonth} 交易流向與月預算總額對照
            </h3>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              flexWrap: "wrap",
              fontSize: 12,
              fontFamily: "monospace",
            }}
          >
            <span style={{ color: "var(--muted)" }}>
              實支 <strong style={{ color: "var(--expense)" }}>{fmt(expenseMinor, base)}</strong>
              {totalMonthBudgetMinor > 0n && (
                <>
                  {" / "}月預算總額 <strong style={{ color: "#e0f2fe" }}>{fmt(totalMonthBudgetMinor, base)}</strong>
                </>
              )}
            </span>
            {totalMonthBudgetMinor > 0n && (
              <span
                style={{
                  padding: "2px 8px",
                  borderRadius: 5,
                  fontWeight: 700,
                  fontSize: 11.5,
                  background:
                    monthBudgetDiffMinor >= 0n
                      ? "rgba(16, 185, 129, 0.16)"
                      : "rgba(239, 68, 68, 0.18)",
                  color: monthBudgetDiffMinor >= 0n ? "#6ee7b7" : "#fca5a5",
                  border:
                    monthBudgetDiffMinor >= 0n
                      ? "1px solid rgba(16, 185, 129, 0.3)"
                      : "1px solid rgba(239, 68, 68, 0.35)",
                }}
              >
                使用 {monthBudgetUsagePct}% ·{" "}
                {monthBudgetDiffMinor >= 0n
                  ? `結餘 +${fmt(monthBudgetDiffMinor, base)}`
                  : `超支 -${fmt(-monthBudgetDiffMinor, base)}`}
              </span>
            )}
          </div>
        </div>

        {pieChartGroups.length > 0 &&
        monthCatsQuery.data?.totals &&
        monthCatsQuery.data.totals.some((t) => Number(t.expenseMinor) > 0) ? (
          <PieChart
            size={340}
            data={pieChartGroups}
            currency={monthCatsQuery.data.baseCurrency || base}
            selectedMonth={selectedMonth}
            centerTitle={`${selectedMonth} 實支`}
            subtitle={
              totalMonthBudgetMinor > 0n
                ? `月預算總額 ${fmt(totalMonthBudgetMinor, base)}`
                : undefined
            }
            incomeMinor={sankeyIncomeMinor}
            actualIncomeMinor={incomeMinor}
            projectedExpenseMinor={
              totalMonthBudgetMinor > expenseMinor ? totalMonthBudgetMinor : expenseMinor
            }
            onSelectCategory={({ parentName, subCategoryName }) => {
              setSelectedParentCatName((prev) => (prev === parentName ? null : parentName));
              if (subCategoryName && subCategoryName !== parentName) {
                setSearchTerm(subCategoryName);
              } else {
                setSearchTerm("");
              }
              setTimeout(() => {
                ledgerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
              }, 50);
            }}
          />
        ) : (
          <div style={{ textAlign: "center", padding: "32px 16px", color: "var(--muted)", fontSize: 13 }}>
            {selectedMonth} 尚無支出資料可繪製交易流向圖。
          </div>
        )}
      </div>

      {/* Per-Account & Credit Card Monthly Reconciliation Cards */}
      {accountSummaries.length > 0 && (
        <div
          className="ff3-card"
          style={{
            padding: "14px 16px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--fg)" }}>
              🏦 各帳戶／信用卡本月對帳小計（點卡片直接篩選下方明細）
            </div>
            {selectedAccountId && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setSelectedAccountId(null)}
                style={{ fontSize: 11.5, padding: "3px 8px" }}
              >
                ✕ 顯示全部帳戶
              </button>
            )}
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
              gap: 10,
            }}
          >
            {accountSummaries.map((acc) => {
              const isSelected = selectedAccountId === acc.accountId;
              const isCredit = acc.accountType === "credit";
              return (
                <div
                  key={acc.accountId}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setSelectedAccountId(isSelected ? null : acc.accountId)
                  }
                  style={{
                    padding: "10px 12px",
                    borderRadius: 9,
                    cursor: "pointer",
                    border: isSelected
                      ? "1.5px solid #38bdf8"
                      : "1px solid rgba(255, 255, 255, 0.08)",
                    background: isSelected
                      ? "rgba(56, 189, 248, 0.12)"
                      : "rgba(0, 0, 0, 0.24)",
                    transition: "all 0.15s ease",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--fg)" }}>
                      {accountIcon(acc.accountType)} {acc.accountName}
                    </span>
                    <span style={{ fontSize: 11, color: "var(--muted)" }}>{acc.txCount} 筆</span>
                  </div>
                  {isCredit ? (
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                      <span style={{ fontSize: 11, color: "#a5b4fc" }}>當期帳單淨額</span>
                      <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14, color: "#f87171" }}>
                        {fmt(acc.creditNetMinor > 0n ? acc.creditNetMinor : 0n, base)}
                      </span>
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11.5, fontFamily: "monospace" }}>
                      {acc.incomeMinor > 0n && (
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <span style={{ color: "var(--muted)" }}>入帳</span>
                          <span style={{ color: "var(--income)", fontWeight: 600 }}>+{fmt(acc.incomeMinor, base)}</span>
                        </div>
                      )}
                      {acc.expenseMinor > 0n && (
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <span style={{ color: "var(--muted)" }}>支出</span>
                          <span style={{ color: "var(--expense)", fontWeight: 600 }}>-{fmt(acc.expenseMinor, base)}</span>
                        </div>
                      )}
                      {acc.transferMinor > 0n && (
                        <div style={{ display: "flex", justifyContent: "space-between" }}>
                          <span style={{ color: "var(--muted)" }}>轉帳／還款</span>
                          <span style={{ color: "#93c5fd", fontWeight: 600 }}>{fmt(acc.transferMinor, base)}</span>
                        </div>
                      )}
                    </div>
                  )}
                  {acc.uncatCount > 0 && (
                    <div style={{ fontSize: 10.5, color: "#fca5a5", marginTop: 4 }}>
                      ⚠️ {acc.uncatCount} 筆未分類
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Monthly Category Budget vs Actual Strip */}
      {categoryComparison.length > 0 && (
        <div
          className="ff3-card"
          style={{
            padding: "14px 16px",
            border: "1px solid rgba(255, 255, 255, 0.08)",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 10,
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 700, color: "var(--fg)" }}>
              🎯 本月各大類「預算 vs 實支」（點大類篩選明細）
            </div>
            {selectedParentCatName && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => setSelectedParentCatName(null)}
                style={{ fontSize: 11.5, padding: "3px 8px" }}
              >
                ✕ 顯示全部大類
              </button>
            )}
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(215px, 1fr))",
              gap: 8,
            }}
          >
            {categoryComparison.map((c) => {
              const isSelected = selectedParentCatName === c.parentName;
              const pct =
                c.expectedMinor > 0n
                  ? Math.min(100, Math.round((Number(c.actualMinor) / Number(c.expectedMinor)) * 100))
                  : c.actualMinor > 0n
                    ? 100
                    : 0;
              const isOver = c.expectedMinor > 0n && c.actualMinor > c.expectedMinor;
              return (
                <div
                  key={c.parentId}
                  role="button"
                  tabIndex={0}
                  onClick={() =>
                    setSelectedParentCatName(isSelected ? null : c.parentName)
                  }
                  style={{
                    padding: "8px 10px",
                    borderRadius: 7,
                    cursor: "pointer",
                    border: isSelected
                      ? "1.5px solid #38bdf8"
                      : "1px solid rgba(255, 255, 255, 0.06)",
                    background: isSelected
                      ? "rgba(56, 189, 248, 0.12)"
                      : "rgba(0, 0, 0, 0.22)",
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, marginBottom: 4 }}>
                    <span style={{ fontWeight: 700, color: "var(--fg)" }}>{c.parentName}</span>
                    <span style={{ fontFamily: "monospace", fontSize: 11.5, color: isOver ? "#f87171" : "var(--fg)" }}>
                      <strong>{fmt(c.actualMinor, base)}</strong>
                      <span style={{ color: "var(--muted)" }}> / {fmt(c.expectedMinor, base)}</span>
                    </span>
                  </div>
                  <div style={{ height: 4, borderRadius: 2, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                    <div
                      style={{
                        height: "100%",
                        width: `${pct}%`,
                        background: isOver ? "#ef4444" : pct >= 85 ? "#f59e0b" : "#10b981",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Full Interactive Single-Transaction Reconciliation Ledger */}
      <div
        ref={ledgerRef}
        className="ff3-card"
        style={{
          padding: "16px 18px",
          border: "1px solid rgba(255, 255, 255, 0.08)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
            marginBottom: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 700, color: "var(--fg)" }}>
              🧾 {selectedMonth} 單筆交易對帳明細（支援即時編輯、改分類、刪除）
            </div>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
              目前篩選：<strong>{filteredItems.length} 筆</strong>
              {filteredTotals.income > 0n && (
                <> · 實收 <strong style={{ color: "var(--income)", fontFamily: "monospace" }}>{fmt(filteredTotals.income, base)}</strong></>
              )}
              {filteredTotals.expense > 0n && (
                <> · 實支 <strong style={{ color: "var(--expense)", fontFamily: "monospace" }}>{fmt(filteredTotals.expense, base)}</strong></>
              )}
              {filteredTotals.transfer > 0n && (
                <> · 轉帳 <strong style={{ color: "#93c5fd", fontFamily: "monospace" }}>{fmt(filteredTotals.transfer, base)}</strong></>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "date_desc" | "amount_desc")}
              style={{
                padding: "5px 9px",
                borderRadius: 6,
                background: "rgba(0, 0, 0, 0.35)",
                border: "1px solid rgba(255, 255, 255, 0.14)",
                color: "var(--fg)",
                fontSize: 12,
              }}
            >
              <option value="date_desc">日期：新 → 舊</option>
              <option value="amount_desc">金額：大 → 小</option>
            </select>

            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜尋備註、帳單摘要、分類、金額..."
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                background: "rgba(0, 0, 0, 0.3)",
                border: "1px solid rgba(255, 255, 255, 0.14)",
                color: "var(--fg)",
                fontSize: 12,
                minWidth: 220,
              }}
            />
          </div>
        </div>

        {/* Type Filter Pills */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          {(
            [
              { key: "all", label: "全部明細" },
              { key: "expense", label: "🔴 支出" },
              { key: "income", label: "🟢 收入" },
              { key: "transfer", label: "🔁 轉帳 / 還款" },
              { key: "unscheduled", label: `✨ 非預定 (${unscheduledMonthCount})` },
              { key: "uncategorized", label: `⚠️ 未分類 (${uncategorizedCount})` },
            ] as const
          ).map((tab) => {
            const active = typeFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setTypeFilter(tab.key)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 6,
                  border: "1px solid",
                  borderColor: active ? "rgba(56, 189, 248, 0.55)" : "rgba(255, 255, 255, 0.1)",
                  background: active ? "rgba(56, 189, 248, 0.18)" : "transparent",
                  color: active ? "#e0f2fe" : "var(--muted)",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Transaction Rows */}
        {isLoadingMain ? (
          <SkeletonList rows={6} />
        ) : filteredItems.length === 0 ? (
          <div style={{ padding: "36px 16px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
            此篩選條件下無交易明細。
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {filteredItems.map((t) => {
              const isRefundedPair = refundedExpenseIds.has(t.id) || matchedRefundIds.has(t.id);
              const isCreditRefund = t.type === "income" && t.accountType === "credit";
              const isUnsched = unscheduledTxIdSet.has(t.id);
              const loanPair = loanPairByExpenseId.get(t.id);
              const srcLabel = transactionSourceLabel(t.source);
              const fullCat = getCategoryFullName(t.categoryId, allCategories);
              const isUncat = t.type !== "transfer" && (!t.categoryId || fullCat === "未分類");
              const rawTitle = t.note || t.statementSummary || (t.type === "transfer" ? `${t.accountName} ➔ ${t.transferAccountName ?? "目標帳戶"}` : "(無摘要)");
              const displayTitle = loanPair ? rawTitle.replace(/\s*-\s*利息$/, "").trim() || t.accountName : rawTitle;
              const isForeign = t.currency && t.currency.toUpperCase() !== base.toUpperCase();
              const fxRate = isForeign ? fxRatesMap.get(t.currency.toUpperCase()) : undefined;

              return (
                <div
                  key={t.id}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    padding: "10px 14px",
                    borderRadius: 8,
                    background: isRefundedPair
                      ? "rgba(148, 163, 184, 0.05)"
                      : "rgba(255, 255, 255, 0.025)",
                    border: isUncat
                      ? "1px solid rgba(239, 68, 68, 0.32)"
                      : "1px solid rgba(255, 255, 255, 0.06)",
                    opacity: isRefundedPair ? 0.65 : 1,
                    flexWrap: "wrap",
                  }}
                >
                  {/* Left: Date, Account, Badges, Title & Statement Summary */}
                  <div
                    style={{ flex: 1, minWidth: 240, cursor: "pointer" }}
                    onClick={() =>
                      setEditingTx({
                        id: t.id,
                        type: t.type,
                        amountMinor: BigInt(t.amountMinor),
                        currency: t.currency,
                        occurredAt: new Date(t.occurredAt),
                        statementSummary: t.statementSummary,
                        note: t.note,
                        source: t.source,
                        accountId: t.accountId,
                        accountName: t.accountName,
                        transferAccountId: t.transferAccountId,
                        transferAccountName: t.transferAccountName,
                        categoryId: t.categoryId,
                        categoryName: t.categoryName,
                        isPaid: t.isPaid,
                        statementMonth: t.statementMonth,
                        attachments: t.attachments,
                      })
                    }
                    title="點擊編輯此筆交易"
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                      <span style={{ fontSize: 11.5, fontFamily: "monospace", color: "var(--muted)", fontWeight: 600 }}>
                        {formatDate(t.occurredAt)}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: "1px 6px",
                          borderRadius: 4,
                          background: "rgba(255, 255, 255, 0.06)",
                          color: "var(--fg)",
                        }}
                      >
                        {loanPair
                          ? `🏦 ${loanPair.sourceAccountName} ➔ ${accountIcon(t.accountType)} ${t.accountName}`
                          : `${accountIcon(t.accountType)} ${t.accountName}${t.type === "transfer" && t.transferAccountName ? ` ➔ ${t.transferAccountName}` : ""}`}
                      </span>
                      {loanPair && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 4,
                            background: "rgba(56, 189, 248, 0.14)",
                            color: "#bae6fd",
                            fontFamily: "monospace",
                          }}
                        >
                          本金 {fmt(loanPair.principalMinor, t.currency)} · 利息 {fmt(loanPair.interestMinor, t.currency)}
                        </span>
                      )}
                      {t.statementMonth && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(99, 102, 241, 0.16)",
                            color: "#a5b4fc",
                          }}
                        >
                          🗓️ {t.statementMonth} 帳單
                        </span>
                      )}
                      {srcLabel && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(255, 255, 255, 0.05)",
                            color: "var(--muted)",
                          }}
                        >
                          {srcLabel}
                        </span>
                      )}
                      {isUnsched && !isRefundedPair && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(168, 85, 247, 0.18)",
                            color: "#e9d5ff",
                          }}
                        >
                          ✨ 非預定
                        </span>
                      )}
                      {isRefundedPair && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 4,
                            background: "rgba(16, 185, 129, 0.16)",
                            color: "#6ee7b7",
                            fontWeight: 700,
                          }}
                        >
                          ↩️ 已退刷抵銷 $0
                        </span>
                      )}
                      {isCreditRefund && !isRefundedPair && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "1px 6px",
                            borderRadius: 4,
                            background: "rgba(56, 189, 248, 0.16)",
                            color: "#7dd3fc",
                          }}
                        >
                          ↩️ 刷退 / 折抵
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        fontSize: 13.5,
                        fontWeight: 600,
                        color: "var(--fg)",
                        textDecoration: isRefundedPair ? "line-through" : "none",
                      }}
                    >
                      {displayTitle}
                    </div>
                    {t.note && t.statementSummary && (
                      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                        📄 帳單摘要：{t.statementSummary}
                      </div>
                    )}
                    {t.attachments && t.attachments.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                        {t.attachments.map((att) => (
                          <a
                            key={att.id}
                            href={`/api/attachments/${att.id}`}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{
                              fontSize: 10.5,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background: "rgba(56, 189, 248, 0.14)",
                              border: "1px solid rgba(56, 189, 248, 0.3)",
                              color: "#38bdf8",
                              textDecoration: "none",
                            }}
                          >
                            📎 {att.filename}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Middle: Category Picker Trigger */}
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    {t.type !== "transfer" ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPickerTarget({
                            id: t.id,
                            categoryId: t.categoryId ?? null,
                            note: displayTitle,
                            kind: t.type === "income" && !isCreditRefund ? "income" : "expense",
                          })
                        }
                        style={{
                          fontSize: 11,
                          padding: "4px 9px",
                          borderRadius: 6,
                          background: isUncat ? "rgba(239, 68, 68, 0.16)" : "rgba(99, 102, 241, 0.12)",
                          border: isUncat ? "1.5px solid #ef4444" : "1px solid rgba(99, 102, 241, 0.28)",
                          color: isUncat ? "#fca5a5" : "#c7d2fe",
                          fontWeight: isUncat ? 700 : 500,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                        }}
                        title="點擊快速修改分類"
                      >
                        <span>🏷️ {isUncat ? "未分類" : fullCat}</span>
                        <span style={{ fontSize: 9, opacity: 0.7 }}>✏️</span>
                      </button>
                    ) : (
                      <span
                        style={{
                          fontSize: 11,
                          padding: "4px 9px",
                          borderRadius: 6,
                          background: "rgba(59, 130, 246, 0.14)",
                          color: "#93c5fd",
                        }}
                      >
                        🔁 內部轉帳
                      </span>
                    )}

                    {/* Amount */}
                    <div style={{ textAlign: "right", minWidth: 94 }}>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: 700,
                          fontFamily: "monospace",
                          color:
                            t.type === "transfer"
                              ? "#93c5fd"
                              : t.type === "income"
                                ? "var(--income)"
                                : "var(--expense)",
                          textDecoration: isRefundedPair ? "line-through" : "none",
                        }}
                      >
                        {t.type === "income" ? "+" : t.type === "expense" ? "-" : ""}
                        {fmt(BigInt(t.amountMinor), t.currency)}
                      </div>
                      {isForeign && fxRate && (
                        <div style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "monospace" }}>
                          ≈ NT$ {Math.round((Number(t.amountMinor) / 100) * fxRate).toLocaleString()}
                        </div>
                      )}
                    </div>

                    {/* Edit Button */}
                    <button
                      type="button"
                      onClick={async () => {
                        if (isCurrentMonthConfirmed) {
                          const ok = await niceConfirm(
                            "本月已鎖定對帳",
                            `${selectedMonth} 已標記完成對帳，確定仍要編輯「${displayTitle}」嗎？`,
                          );
                          if (!ok) return;
                        }
                        setEditingTx({
                          id: t.id,
                          type: t.type,
                          amountMinor: BigInt(t.amountMinor),
                          currency: t.currency,
                          occurredAt: new Date(t.occurredAt),
                          statementSummary: t.statementSummary,
                          note: t.note,
                          source: t.source,
                          accountId: t.accountId,
                          accountName: t.accountName,
                          transferAccountId: t.transferAccountId,
                          transferAccountName: t.transferAccountName,
                          categoryId: t.categoryId,
                          categoryName: t.categoryName,
                          isPaid: t.isPaid,
                          statementMonth: t.statementMonth,
                          attachments: t.attachments,
                        });
                      }}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 6,
                        background: "rgba(56, 189, 248, 0.12)",
                        border: "1px solid rgba(56, 189, 248, 0.3)",
                        color: "#38bdf8",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                      title="編輯交易（備註、金額、日期、帳戶、分類、帳單期數）"
                    >
                      ✏️ 編輯
                    </button>

                    {/* Delete Button */}
                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={async () => {
                        const ok = await niceConfirm(
                          isCurrentMonthConfirmed ? "🔒 本月已鎖定對帳 — 刪除交易" : "刪除交易",
                          `${isCurrentMonthConfirmed ? `【提醒】${selectedMonth} 已完成對帳鎖定！\n` : ""}確定要刪除 ${formatDate(t.occurredAt)}「${displayTitle}」（${fmt(BigInt(t.amountMinor), t.currency)}）嗎？（刪除後仍可至設定頁回收桶還原）`,
                          "danger",
                        );
                        if (ok) {
                          await deleteMutation.mutateAsync({ id: t.id });
                        }
                      }}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 6,
                        background: "rgba(239, 68, 68, 0.12)",
                        border: "1px solid rgba(239, 68, 68, 0.3)",
                        color: "#fca5a5",
                        fontSize: 11.5,
                        cursor: "pointer",
                      }}
                      title="刪除此筆交易"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Cascading Category Picker Modal */}
      <CategoryPickerModal
        isOpen={!!pickerTarget}
        onClose={() => setPickerTarget(null)}
        categories={allCategories}
        currentCategoryId={pickerTarget?.categoryId}
        transactionNote={pickerTarget?.note}
        kind={pickerTarget?.kind ?? "expense"}
        onSelect={(newCatId) => {
          if (pickerTarget && newCatId !== pickerTarget.categoryId) {
            updateCategoryMutation.mutate({
              id: pickerTarget.id,
              categoryId: newCatId || null,
            });
          }
        }}
      />

      {/* Full Transaction Edit Modal */}
      <EditTransactionModal
        open={!!editingTx}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
        categories={allCategories}
        onSuccess={() => {
          invalidateAll();
        }}
      />
    </div>
  );
}
