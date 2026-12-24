"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { currencyExponent } from "@acc/money";
import { Amount } from "@/components/Amount";
import { CategoryOptions } from "@/components/CategoryOptions";
import { CategoryPickerModal } from "@/components/CategoryPickerModal";
import { EditTransactionModal, type EditableTransaction } from "@/components/credit/EditCreditTransactionModal";
import { partitionRefundedCreditPairs } from "@/lib/credit-refunds";
import { accountingMonthForIso } from "@/lib/labels";
import {
  detectFinalInstallments,
  summarizeCreditTransactionsByCard,
} from "./credit-summary";

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export interface UpcomingBillItem {
  date: string;
  name: string;
  kind: "income" | "expense" | "transfer" | "rsu";
  amountMinor: bigint | string | number;
  currency: string;
  note?: string;
  paid?: boolean;
  loanScheduleId?: string;
  transferAccountId?: string;
}

export interface PendingBudgetItem {
  budgetId?: string;
  name: string;
  estimatedAmount: number;
  originalAllocatedAmount?: number;
  accrualEstimation?: {
    lastStartDate: string;
    lastEndDate: string;
    lastDays: number;
    lastAmount: number;
    dailyRate: number;
    daysSinceLast: number;
    accruedAmount: number;
  } | null;
}

export interface TransactionListItem {
  id: string;
  statementSummary?: string | null;
  note?: string | null;
  occurredAt: Date | string;
  amountMinor: bigint | string | number;
  currency: string;
  accountId?: string | null;
  accountType?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  parentCategoryName?: string | null;
  accountName?: string | null;
  statementMonth?: string | null;
}

export interface CategoryOptionItem {
  id: string;
  name: string;
  kind?: string;
}

export type StatModalType =
  | "actual_expense" // 已經發生的開銷
  | "expected_expense" // 預期發生的開銷
  | "unscheduled_expense" // 非預定開銷
  | "income" // 本月總收入預估
  | "credit" // 信用卡開銷 (含排程)
  | "projected_balance" // 本月預估結餘
  | "net_worth"; // 總淨資產

export interface DashboardStatDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialType?: StatModalType;
  selectedMonth?: string;
  baseCurrency?: string;
  actualExpenseMinor: bigint;
  expectedExpenseMinor: bigint;
  totalProjectedExpenseMinor: bigint;
  unscheduledExpenseMinor?: bigint;
  actualIncomeMinor: bigint;
  expectedIncomeMinor: bigint;
  totalProjectedIncomeMinor: bigint;
  actualNetChange: bigint;
  projectedNetChange: bigint;
  netWorthTotal: bigint;
  creditExpenseTotal?: bigint;
  onChanged?: () => void;
}

export function DashboardStatDetailModal({
  isOpen,
  onClose,
  initialType = "actual_expense",
  selectedMonth = getCurrentYearMonth(),
  baseCurrency = "TWD",
  actualExpenseMinor,
  expectedExpenseMinor,
  totalProjectedExpenseMinor,
  unscheduledExpenseMinor = 0n,
  actualIncomeMinor,
  expectedIncomeMinor,
  totalProjectedIncomeMinor,
  actualNetChange,
  projectedNetChange,
  netWorthTotal,
  creditExpenseTotal = 0n,
  onChanged,
}: DashboardStatDetailModalProps) {
  const utils = trpc.useUtils();
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;
  const [activeTab, setActiveTab] = useState<StatModalType>(initialType);
  const [expenseFilter, setExpenseFilter] = useState<"all" | "credit" | "bank">("all");
  const [unscheduledCatFilter, setUnscheduledCatFilter] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [pickerTarget, setPickerTarget] = useState<{
    id: string;
    categoryId: string | null;
    note: string;
  } | null>(null);
  const [editingTx, setEditingTx] = useState<EditableTransaction | null>(null);

  // Sync tab with initialType when reopened
  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialType);
      setSearchTerm("");
      setUnscheduledCatFilter(null);
    }
  }, [isOpen, initialType]);

  // Handle ESC (only close when no nested child modal is open)
  useEffect(() => {
    if (!isOpen || editingTx || pickerTarget) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, editingTx, pickerTarget, onClose]);

  // Query categories
  const categoriesQuery = trpc.categories.list.useQuery(undefined, { enabled: isOpen });
  const allCategories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);

  // Query active FX rates
  const fxRatesQuery = trpc.accounts.activeFxRates.useQuery(undefined, {
    enabled: isOpen,
    staleTime: 5 * 60 * 1000,
  });
  const fxRatesMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of fxRatesQuery.data?.rates || []) {
      map.set(r.currency.toUpperCase(), r.rate);
    }
    return map;
  }, [fxRatesQuery.data?.rates]);

  // Query all transactions for current month (includes credit card refunds so refunded pairs cancel out)
  const expensesQuery = trpc.transactions.list.useQuery(
    {
      month: selectedMonth,
      limit: 5000,
    },
    { enabled: isOpen && (activeTab === "actual_expense" || activeTab === "credit" || activeTab === "unscheduled_expense") }
  );

  // Query unscheduled classification for selected month
  const unscheduledBudgetsQuery = trpc.budgets.list.useQuery(
    { month: selectedMonth },
    { enabled: isOpen && activeTab === "unscheduled_expense" }
  );

  // Query payroll profiles
  const payrollQuery = trpc.payroll.list.useQuery(undefined, {
    enabled: isOpen && activeTab === "income",
  });

  // Query Net Worth summary
  const netWorthQuery = trpc.netWorth.summary.useQuery(undefined, {
    enabled: isOpen && (activeTab === "net_worth" || activeTab === "projected_balance"),
  });

  // Query upcoming scheduled bills
  const upcomingBillsQuery = trpc.transactions.upcoming.useQuery(undefined, {
    enabled: isOpen && activeTab === "expected_expense",
  });
  const modalAccountsQuery = trpc.accounts.list.useQuery(undefined, {
    enabled: isOpen && activeTab === "expected_expense",
    staleTime: 5 * 60_000,
  });

  // Query pending monthly budget items
  const selectedParts = (selectedMonth || getCurrentYearMonth()).split("-");
  const currentYearNum = Number(selectedParts[0]) || undefined;
  const currentMonthNum = Number(selectedParts[1]) || new Date().getMonth() + 1;
  const pendingBudgetsQuery = trpc.annualBudgets.pendingMonthlyItems.useQuery(
    { year: currentYearNum, month: currentMonthNum },
    { enabled: isOpen && activeTab === "expected_expense" }
  );

  // Mutation for updating transaction category
  const updateMutation = trpc.transactions.update.useMutation({
    onSuccess: async () => {
      await Promise.all([
        expensesQuery.refetch(),
        utils.transactions.monthCategories.invalidate(),
        utils.transactions.monthlyBreakdown.invalidate(),
        utils.transactions.accountFlowSummary.invalidate(),
        utils.transactions.list.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      if (onChanged) onChanged();
    },
  });

  // Partition exact credit-card charge + refund pairs so cancelled charges don't inflate expenses
  const { refundedExpenseIds, refundedPairs } = useMemo(() => {
    const list = expensesQuery.data?.items ?? [];
    return partitionRefundedCreditPairs(list);
  }, [expensesQuery.data?.items]);

  // All active credit card expense items for the selected month (unaffected by search filter)
  const allCreditItems = useMemo(() => {
    const list = expensesQuery.data?.items ?? [];
    return list.filter(
      (t) => t.type === "expense" && !refundedExpenseIds.has(t.id) && t.accountType === "credit",
    );
  }, [expensesQuery.data?.items, refundedExpenseIds]);

  const creditCardSummaries = useMemo(
    () => summarizeCreditTransactionsByCard(allCreditItems, baseCurrency, fxRatesMap),
    [allCreditItems, baseCurrency, fxRatesMap],
  );

  const finalInstallmentsSummary = useMemo(
    () => detectFinalInstallments(allCreditItems, baseCurrency, fxRatesMap),
    [allCreditItems, baseCurrency, fxRatesMap],
  );

  // Filtered active expense items (excluding refunded credit card charge pairs)
  const expenseItems = useMemo(() => {
    const list = expensesQuery.data?.items ?? [];
    return list.filter((t) => {
      if (t.type !== "expense") return false;
      if (refundedExpenseIds.has(t.id)) return false;
      if (activeTab === "credit" || expenseFilter === "credit") {
        if (t.accountType !== "credit") return false;
      }
      if (expenseFilter === "bank") {
        if (t.accountType !== "bank" && t.accountType !== "cash") return false;
      }
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const noteMatch = (t.note || "").toLowerCase().includes(query);
        const summaryMatch = (t.statementSummary || "").toLowerCase().includes(query);
        const catMatch = (t.categoryName || "").toLowerCase().includes(query);
        const accMatch = (t.accountName || "").toLowerCase().includes(query);
        return noteMatch || summaryMatch || catMatch || accMatch;
      }
      return true;
    });
  }, [expensesQuery.data?.items, refundedExpenseIds, activeTab, expenseFilter, searchTerm]);

  // Map categoryId -> root parent category name for accurate unscheduled category filtering
  const rootParentNameByCatId = useMemo(() => {
    const byId = new Map(allCategories.map((c) => [c.id, c]));
    const out = new Map<string, string>();
    for (const c of allCategories) {
      const parent = c.parentId ? byId.get(c.parentId) : c;
      out.set(c.id, parent?.name ?? c.name);
    }
    return out;
  }, [allCategories]);

  // Filtered unscheduled expense items (matching exact server-side unscheduled classification)
  const unscheduledMonthTxIdSet = useMemo(() => {
    const ids = unscheduledBudgetsQuery.data?.unscheduledSummary?.monthTxIds ?? [];
    return new Set(ids);
  }, [unscheduledBudgetsQuery.data?.unscheduledSummary?.monthTxIds]);

  const unscheduledExpenseItems = useMemo(() => {
    const list = expensesQuery.data?.items ?? [];
    if (unscheduledMonthTxIdSet.size === 0) return [];
    return list.filter((t) => {
      if (!unscheduledMonthTxIdSet.has(t.id)) return false;
      const pName = (t.categoryId ? rootParentNameByCatId.get(t.categoryId) : undefined) || t.categoryName || "未分類";
      if (unscheduledCatFilter && pName !== unscheduledCatFilter) return false;
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const noteMatch = (t.note || "").toLowerCase().includes(query);
        const summaryMatch = (t.statementSummary || "").toLowerCase().includes(query);
        const catMatch = (t.categoryName || "").toLowerCase().includes(query);
        const parentMatch = pName.toLowerCase().includes(query);
        const accMatch = (t.accountName || "").toLowerCase().includes(query);
        return noteMatch || summaryMatch || catMatch || parentMatch || accMatch;
      }
      return true;
    });
  }, [expensesQuery.data?.items, unscheduledMonthTxIdSet, unscheduledCatFilter, rootParentNameByCatId, searchTerm]);

  if (!isOpen) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        background: "rgba(0, 0, 0, 0.75)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        animation: "fadeIn 0.15s ease-out",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        style={{
          background: "#121826",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          borderRadius: 14,
          width: "100%",
          maxWidth: 920,
          height: "88vh",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          boxShadow: "0 25px 60px -15px rgba(0, 0, 0, 0.8), 0 0 30px rgba(99, 102, 241, 0.1)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header Bar */}
        <div
          style={{
            flexShrink: 0,
            padding: "16px 20px",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            background: "linear-gradient(180deg, rgba(255, 255, 255, 0.03) 0%, transparent 100%)",
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700, color: "var(--fg)", display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#60a5fa", fontSize: 12 }}>●</span>
              <span>{selectedMonth} 財務指標全面對帳詳情</span>
            </h2>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
              點擊不同指標標籤切換查看已發生開銷、薪資收入單、信用卡帳單與淨資產組成
            </div>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "rgba(255, 255, 255, 0.06)",
              border: "1px solid rgba(255, 255, 255, 0.1)",
              borderRadius: 8,
              width: 32,
              height: 32,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              color: "var(--muted)",
              fontSize: 16,
              transition: "all 0.15s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.color = "var(--fg)";
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.12)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.color = "var(--muted)";
              e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)";
            }}
          >
            ✕
          </button>
        </div>

        {/* Indicator Tabs */}
        <div
          style={{
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            overflowX: "auto",
            padding: "12px 16px",
            gap: 8,
            minHeight: 60,
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
            background: "rgba(0, 0, 0, 0.25)",
            scrollbarWidth: "none",
          }}
        >
          <button
            onClick={() => setActiveTab("actual_expense")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "actual_expense" ? "rgba(239, 68, 68, 0.5)" : "transparent",
              background: activeTab === "actual_expense" ? "rgba(239, 68, 68, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "actual_expense" ? "#fca5a5" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#ef4444" }}>●</span> 已發生開銷</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(actualExpenseMinor, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("expected_expense")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "expected_expense" ? "rgba(245, 158, 11, 0.5)" : "transparent",
              background: activeTab === "expected_expense" ? "rgba(245, 158, 11, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "expected_expense" ? "#fde68a" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#f59e0b" }}>○</span> 預期開銷與預算</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(expectedExpenseMinor, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("unscheduled_expense")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "unscheduled_expense" ? "rgba(192, 132, 252, 0.55)" : "transparent",
              background: activeTab === "unscheduled_expense" ? "rgba(168, 85, 247, 0.18)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "unscheduled_expense" ? "#e9d5ff" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#c084fc" }}>○</span> 非預定開銷</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(unscheduledExpenseMinor, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("income")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "income" ? "rgba(16, 185, 129, 0.5)" : "transparent",
              background: activeTab === "income" ? "rgba(16, 185, 129, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "income" ? "#6ee7b7" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#10b981" }}>●</span> 預估總收入 (薪資實領淨額)</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(totalProjectedIncomeMinor, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("credit")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "credit" ? "rgba(99, 102, 241, 0.5)" : "transparent",
              background: activeTab === "credit" ? "rgba(99, 102, 241, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "credit" ? "#c7d2fe" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#818cf8" }}>●</span> 信用卡全卡帳單</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(creditExpenseTotal, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("projected_balance")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "projected_balance" ? "rgba(59, 130, 246, 0.5)" : "transparent",
              background: activeTab === "projected_balance" ? "rgba(59, 130, 246, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "projected_balance" ? "#93c5fd" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#60a5fa" }}>●</span> 預估結餘試算</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(projectedNetChange, baseCurrency)})</span>
          </button>

          <button
            onClick={() => setActiveTab("net_worth")}
            style={{
              flexShrink: 0,
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid",
              borderColor: activeTab === "net_worth" ? "rgba(168, 85, 247, 0.5)" : "transparent",
              background: activeTab === "net_worth" ? "rgba(168, 85, 247, 0.15)" : "rgba(255, 255, 255, 0.03)",
              color: activeTab === "net_worth" ? "#e9d5ff" : "var(--muted)",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 6,
              whiteSpace: "nowrap",
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><span style={{ color: "#c084fc" }}>○</span> 總淨資產結構</span>
            <span style={{ fontSize: 11, opacity: 0.8 }}>({fmt(netWorthTotal, baseCurrency)})</span>
          </button>
        </div>

        {/* Modal Scrollable Content Area */}
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "20px" }}>
          {/* TAB 1: ACTUAL EXPENSE (已發生開銷總覽) */}
          {activeTab === "actual_expense" && (
            <div>
              {/* Summary Cards */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 16 }}>
                <div style={{ padding: "12px 16px", borderRadius: 10, background: "rgba(239, 68, 68, 0.1)", border: "1px solid rgba(239, 68, 68, 0.2)" }}>
                  <div style={{ fontSize: 12, color: "#fca5a5" }}>本月已付總開銷</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#ef4444", fontFamily: "monospace", marginTop: 4 }}>
                    <Amount value={actualExpenseMinor} currency={baseCurrency} />
                  </div>
                </div>

                <div style={{ padding: "12px 16px", borderRadius: 10, background: "rgba(99, 102, 241, 0.1)", border: "1px solid rgba(99, 102, 241, 0.2)" }}>
                  <div style={{ fontSize: 12, color: "#c7d2fe" }}><span style={{ color: "#818cf8" }}>●</span> 信用卡請款開銷</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#818cf8", fontFamily: "monospace", marginTop: 4 }}>
                    <Amount value={creditExpenseTotal} currency={baseCurrency} />
                  </div>
                </div>

                <div style={{ padding: "12px 16px", borderRadius: 10, background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.2)" }}>
                  <div style={{ fontSize: 12, color: "#6ee7b7" }}><span style={{ color: "#34d399" }}>●</span> 活存帳戶自動扣繳</div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: "#34d399", fontFamily: "monospace", marginTop: 4 }}>
                    <Amount value={actualExpenseMinor > creditExpenseTotal ? actualExpenseMinor - creditExpenseTotal : 0n} currency={baseCurrency} />
                  </div>
                </div>
              </div>

              {/* Filter and Search Bar */}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
                <div style={{ display: "flex", gap: 6 }}>
                  {(["all", "credit", "bank"] as const).map((f) => (
                    <button
                      key={f}
                      onClick={() => setExpenseFilter(f)}
                      style={{
                        padding: "5px 12px",
                        borderRadius: 6,
                        border: "1px solid",
                        borderColor: expenseFilter === f ? "rgba(255, 255, 255, 0.3)" : "rgba(255, 255, 255, 0.08)",
                        background: expenseFilter === f ? "rgba(255, 255, 255, 0.15)" : "transparent",
                        color: expenseFilter === f ? "var(--fg)" : "var(--muted)",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {f === "all" ? "全部交易" : f === "credit" ? "僅信用卡" : "僅活存扣繳"}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  placeholder="搜尋消費備註、分類或帳戶..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    background: "rgba(0, 0, 0, 0.3)",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    color: "var(--fg)",
                    fontSize: 12,
                    minWidth: 200,
                  }}
                />
              </div>

              {/* Transaction List */}
              <TransactionListTable
                items={expenseItems}
                currency={baseCurrency}
                fxRates={fxRatesMap}
                onOpenPicker={(t) =>
                  setPickerTarget({
                    id: t.id,
                    categoryId: t.categoryId ?? null,
                    note: t.note || t.statementSummary || "消費紀錄",
                  })
                }
                onEdit={(t) => setEditingTx(t)}
              />

              {/* Cancelled / Refunded Credit Card Pairs (kept in DB for CSV dedup, excluded from totals) */}
              {refundedPairs.length > 0 && expenseFilter !== "bank" && (
                <div
                  style={{
                    marginTop: 14,
                    padding: "10px 14px",
                    borderRadius: 8,
                    background: "rgba(148, 163, 184, 0.06)",
                    border: "1px dashed rgba(148, 163, 184, 0.25)",
                  }}
                >
                  <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--muted)", marginBottom: 6 }}>
                    已退刷抵銷（{refundedPairs.length} 組，淨額 $0 · 不計入本月開銷與收入，保留原紀錄避免匯入帳單時重抓）
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    {refundedPairs.map(({ expense }) => {
                      const d = new Date(expense.occurredAt);
                      const dStr = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
                      return (
                        <div
                          key={expense.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            fontSize: 12,
                            color: "var(--muted)",
                            gap: 8,
                          }}
                        >
                          <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            <span style={{ fontFamily: "monospace", marginRight: 8 }}>{dStr}</span>
                            <span style={{ textDecoration: "line-through", opacity: 0.75 }}>
                              {expense.note || expense.statementSummary || "信用卡消費"}
                            </span>
                          </div>
                          <span style={{ fontFamily: "monospace", flexShrink: 0, opacity: 0.75 }}>
                            <span style={{ textDecoration: "line-through", marginRight: 6 }}>
                              {fmt(BigInt(expense.amountMinor), expense.currency || baseCurrency)}
                            </span>
                            <strong style={{ color: "#34d399" }}>已退刷 $0</strong>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 1.5: UNSCHEDULED EXPENSE (本月非預定開銷) */}
          {activeTab === "unscheduled_expense" && (() => {
            const unsched = unscheduledBudgetsQuery.data?.unscheduledSummary;
            const monthTotal = unsched?.monthTotalMinor ?? unscheduledExpenseMinor;
            const avg3 = unsched?.avg3MonthMinor ?? 0n;
            const monthCatBreakdown = (unsched?.byCategory ?? [])
              .filter((c) => c.monthMinor > 0n)
              .sort((a, b) => Number(b.monthMinor - a.monthMinor));
            const isLoading = expensesQuery.isLoading || unscheduledBudgetsQuery.isLoading;

            return (
              <div>
                {/* Summary Cards */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12, marginBottom: 14 }}>
                  <div style={{ padding: "12px 16px", borderRadius: 10, background: "rgba(168, 85, 247, 0.12)", border: "1px solid rgba(192, 132, 252, 0.3)" }}>
                    <div style={{ fontSize: 12, color: "#d8b4fe" }}><span style={{ color: "#c084fc" }}>○</span> {selectedMonth} 非預定開銷（{unscheduledMonthTxIdSet.size} 筆）</div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: "#e9d5ff", fontFamily: "monospace", marginTop: 4 }}>
                      <Amount value={monthTotal} currency={baseCurrency} />
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                      已排除固定排程、房貸與所得稅
                    </div>
                  </div>

                  <div style={{ padding: "12px 16px", borderRadius: 10, background: "rgba(255, 255, 255, 0.03)", border: "1px solid rgba(255, 255, 255, 0.08)" }}>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>近三月平均（非預定）</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: "#c084fc", fontFamily: "monospace", marginTop: 4 }}>
                      <Amount value={avg3} currency={baseCurrency} />
                      <span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}> /月</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                      占本月已發生開銷{" "}
                      {actualExpenseMinor > 0n
                        ? `${Math.round((Number(monthTotal) / Number(actualExpenseMinor)) * 100)}%`
                        : "0%"}
                    </div>
                  </div>
                </div>

                {/* Category Filter Chips + Search Bar */}
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => setUnscheduledCatFilter(null)}
                      style={{
                        padding: "5px 10px",
                        borderRadius: 6,
                        border: "1px solid",
                        borderColor: unscheduledCatFilter === null ? "rgba(192, 132, 252, 0.55)" : "rgba(255, 255, 255, 0.08)",
                        background: unscheduledCatFilter === null ? "rgba(168, 85, 247, 0.22)" : "transparent",
                        color: unscheduledCatFilter === null ? "#f3e8ff" : "var(--muted)",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      全部大類 ({unscheduledMonthTxIdSet.size})
                    </button>
                    {monthCatBreakdown.map((cat) => {
                      const active = unscheduledCatFilter === cat.parentName;
                      return (
                        <button
                          key={cat.parentId}
                          type="button"
                          onClick={() => setUnscheduledCatFilter(active ? null : cat.parentName)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid",
                            borderColor: active ? "rgba(192, 132, 252, 0.55)" : "rgba(255, 255, 255, 0.08)",
                            background: active ? "rgba(168, 85, 247, 0.22)" : "rgba(0, 0, 0, 0.22)",
                            color: active ? "#f3e8ff" : "var(--fg)",
                            fontSize: 12,
                            cursor: "pointer",
                            fontFamily: "monospace",
                          }}
                        >
                          {cat.parentName} {fmt(cat.monthMinor, baseCurrency)}
                        </button>
                      );
                    })}
                  </div>

                  <input
                    type="text"
                    placeholder="搜尋非預定消費備註、分類或帳戶..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    style={{
                      padding: "6px 12px",
                      borderRadius: 6,
                      background: "rgba(0, 0, 0, 0.3)",
                      border: "1px solid rgba(255, 255, 255, 0.15)",
                      color: "var(--fg)",
                      fontSize: 12,
                      minWidth: 200,
                    }}
                  />
                </div>

                {isLoading ? (
                  <div style={{ color: "var(--muted)", fontSize: 12, padding: 16 }}>載入非預定開銷明細中...</div>
                ) : (
                  <TransactionListTable
                    items={unscheduledExpenseItems}
                    currency={baseCurrency}
                    fxRates={fxRatesMap}
                    onOpenPicker={(t) =>
                      setPickerTarget({
                        id: t.id,
                        categoryId: t.categoryId ?? null,
                        note: t.note || "消費紀錄",
                      })
                    }
                    onEdit={(t) => setEditingTx(t)}
                  />
                )}
              </div>
            );
          })()}

          {/* TAB 2: EXPECTED EXPENSE (預期開銷與預算) */}
          {activeTab === "expected_expense" && (() => {
            const rawUpcoming = (upcomingBillsQuery.data ?? []) as UpcomingBillItem[];
            const loanAccIds = new Set(
              (modalAccountsQuery.data ?? [])
                .filter((a) => a.type === "loan")
                .map((a) => a.id),
            );
            const expenseBills = rawUpcoming.filter((b) => {
              if (b.paid) return false;
              if (b.kind === "expense") return true;
              if (b.kind === "transfer") {
                return Boolean(b.loanScheduleId) || Boolean(b.transferAccountId && loanAccIds.has(b.transferAccountId));
              }
              return false;
            });
            const thisMonthBills = expenseBills.filter((b) => accountingMonthForIso(b.date, paydayDay) === selectedMonth);
            const nextMonthBills = expenseBills.filter((b) => accountingMonthForIso(b.date, paydayDay) !== selectedMonth);
            const pendingBudgets = (pendingBudgetsQuery.data?.items ?? []) as PendingBudgetItem[];

            const thisMonthBillsTotalMinor = thisMonthBills.reduce((acc, b) => acc + BigInt(b.amountMinor), 0n);
            const pendingBudgetsTotalMinor = pendingBudgets.reduce((acc, b) => acc + BigInt(b.estimatedAmount) * 100n, 0n);
            const monthNumber = selectedMonth.slice(5).replace(/^0/, "");

            if (upcomingBillsQuery.isLoading || pendingBudgetsQuery.isLoading) {
              return <div style={{ color: "var(--muted)", fontSize: 12, padding: 16 }}>載入排程與預算明細中...</div>;
            }

            return (
              <div>
                <div style={{ padding: "16px", borderRadius: 10, background: "rgba(245, 158, 11, 0.1)", border: "1px solid rgba(245, 158, 11, 0.25)", marginBottom: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: "#fbbf24" }}>本月預期發生開銷構成</div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: "#fbbf24", fontFamily: "monospace" }}>
                      <Amount value={expectedExpenseMinor} currency={baseCurrency} />
                    </div>
                  </div>
                  <div style={{ fontSize: 13, color: "var(--fg)", lineHeight: 1.6, marginBottom: 12 }}>
                    預期開銷 <strong>{fmt(expectedExpenseMinor, baseCurrency)}</strong> 是由本月
                    {thisMonthBills.length > 0 && (
                      <>「待扣排程支出 <strong>{fmt(thisMonthBillsTotalMinor, baseCurrency)}</strong>」</>
                    )}
                    {thisMonthBills.length > 0 && pendingBudgets.length > 0 && " 加上 "}
                    {pendingBudgets.length > 0 && (
                      <>「{monthNumber} 月待繳固定生活預算 <strong>{fmt(pendingBudgetsTotalMinor, baseCurrency)}</strong>」</>
                    )}
                    精確構成：
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                    <div style={{ padding: "10px 14px", borderRadius: 8, background: "rgba(0,0,0,0.3)", border: "1px solid rgba(245, 158, 11, 0.2)" }}>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>① 排程待扣支出（{thisMonthBills.length} 筆）</div>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#f59e0b", fontFamily: "monospace", marginTop: 2 }}>
                        {fmt(thisMonthBillsTotalMinor, baseCurrency)}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={thisMonthBills.map((b) => `${b.name} ${fmt(BigInt(b.amountMinor), b.currency)}`).join(" + ")}>
                        {thisMonthBills.length > 0
                          ? thisMonthBills.map((b) => `${b.name} ${fmt(BigInt(b.amountMinor), b.currency)}`).join(" + ")
                          : "本月無待扣排程"}
                      </div>
                    </div>
                    <div style={{ padding: "10px 14px", borderRadius: 8, background: "rgba(0,0,0,0.3)", border: "1px solid rgba(245, 158, 11, 0.2)" }}>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>② {monthNumber} 月固定生活預算待繳（{pendingBudgets.length} 筆）</div>
                      <div style={{ fontSize: 17, fontWeight: 700, color: "#f59e0b", fontFamily: "monospace", marginTop: 2 }}>
                        {fmt(pendingBudgetsTotalMinor, baseCurrency)}
                      </div>
                      <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={pendingBudgets.map((b) => `${b.name} $${b.estimatedAmount}`).join(" + ")}>
                        {pendingBudgets.length > 0
                          ? pendingBudgets.map((b) => `${b.name} $${b.estimatedAmount}`).join(" + ")
                          : "預算已全數核銷"}
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ marginBottom: 16 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                    {/* Section 1: This Month Pending Bills */}
                    <div>
                      <h4 style={{ margin: "0 0 8px 0", fontSize: 14, color: "#f59e0b", display: "flex", alignItems: "center", gap: 6 }}>
                        <span>●</span>
                        <span>① 本月待扣支出排程（房貸／定期轉帳）</span>
                      </h4>
                      {thisMonthBills.length > 0 ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {thisMonthBills.map((bill, idx) => (
                            <div
                              key={idx}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                padding: "10px 14px",
                                borderRadius: 8,
                                background: "rgba(255, 255, 255, 0.03)",
                                border: "1px solid rgba(245, 158, 11, 0.2)",
                              }}
                            >
                              <div>
                                <div style={{ fontWeight: 600, fontSize: 13, color: "var(--fg)" }}>{bill.name}</div>
                                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                                  {bill.kind === "transfer" ? "預計轉帳日" : "預計扣款日"}：{bill.date}
                                </div>
                              </div>
                              <div style={{ fontWeight: 700, fontFamily: "monospace", color: "#f59e0b" }}>
                                {fmt(BigInt(bill.amountMinor), bill.currency)}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div style={{ padding: "12px", borderRadius: 8, background: "rgba(0,0,0,0.2)", color: "var(--muted)", fontSize: 12 }}>
                          本月月底前無待執行的支出扣繳排程。
                        </div>
                      )}
                    </div>

                    {/* Section 2: This Month Pending Fixed Budgets */}
                    <div>
                      <h4 style={{ margin: "0 0 8px 0", fontSize: 14, color: "#38bdf8", display: "flex", alignItems: "center", gap: 6 }}>
                        <span>●</span>
                        <span>② {monthNumber} 月固定生活預算待繳項目（水電瓦斯與管理費）</span>
                      </h4>
                      {pendingBudgets.length > 0 ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {pendingBudgets.map((item, idx) => {
                            const hasAccrual = !!item.accrualEstimation;
                            return (
                              <div
                                key={idx}
                                style={{
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  padding: "9px 14px",
                                  borderRadius: 8,
                                  background: hasAccrual ? "rgba(56, 189, 248, 0.05)" : "rgba(255, 255, 255, 0.03)",
                                  border: hasAccrual ? "1px solid rgba(56, 189, 248, 0.3)" : "1px solid rgba(56, 189, 248, 0.15)",
                                }}
                              >
                                <div>
                                  <div style={{ fontWeight: 600, fontSize: 13, color: "var(--fg)", display: "flex", alignItems: "center", gap: 6 }}>
                                    <span>{item.name}</span>
                                    {hasAccrual && (
                                      <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 4, background: "rgba(56, 189, 248, 0.18)", color: "#38bdf8", fontWeight: 600 }}>
                                        按日換算
                                      </span>
                                    )}
                                  </div>
                                  <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                                    {hasAccrual && item.accrualEstimation ? (
                                      <>
                                        已自上次結算 ({item.accrualEstimation.lastEndDate.slice(5)}) 累計{" "}
                                        <strong style={{ color: "#38bdf8" }}>{item.accrualEstimation.daysSinceLast} 天</strong>
                                        （日均 ${item.accrualEstimation.dailyRate}）
                                        {item.originalAllocatedAmount && (
                                          <span style={{ opacity: 0.7, marginLeft: 4 }}>
                                            • 原月額度 ${item.originalAllocatedAmount}
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      `${monthNumber} 月預算保留額度`
                                    )}
                                  </div>
                                </div>
                                <div style={{ textAlign: "right" }}>
                                  <div style={{ fontWeight: 700, fontFamily: "monospace", color: "#38bdf8", fontSize: 14 }}>
                                    $ {item.estimatedAmount}
                                  </div>
                                  {hasAccrual && item.originalAllocatedAmount && item.originalAllocatedAmount !== item.estimatedAmount && (
                                    <div style={{ fontSize: 10, color: "var(--muted)" }}>
                                      預估應繳
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div style={{ padding: "12px", borderRadius: 8, background: "rgba(0,0,0,0.2)", color: "var(--muted)", fontSize: 12 }}>
                          {monthNumber} 月所有固定生活預算均已核銷完畢。
                        </div>
                      )}
                    </div>

                    {/* Section 3: Next Month Early Preview */}
                    {nextMonthBills.length > 0 && (
                      <div>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                          <h4 style={{ margin: 0, fontSize: 13, color: "var(--muted)", display: "flex", alignItems: "center", gap: 6 }}>
                            <span>○</span>
                            <span>次月月初排程預告（未來 30 天內）</span>
                          </h4>
                          <span style={{ fontSize: 11, color: "var(--muted)", background: "rgba(255,255,255,0.06)", padding: "2px 8px", borderRadius: 10 }}>
                            不計入 {monthNumber} 月開銷
                          </span>
                        </div>
                        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                          {nextMonthBills.map((bill, idx) => (
                            <div
                              key={idx}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                padding: "9px 14px",
                                borderRadius: 8,
                                background: "rgba(255, 255, 255, 0.02)",
                                border: "1px solid rgba(255, 255, 255, 0.05)",
                              }}
                            >
                              <div>
                                <div style={{ fontWeight: 500, fontSize: 13, color: "rgba(255,255,255,0.8)" }}>{bill.name}</div>
                                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                                  {bill.kind === "transfer" ? "預計轉帳日" : "下次扣款日"}：{bill.date}
                                </div>
                              </div>
                              <div style={{ fontWeight: 600, fontFamily: "monospace", color: "var(--muted)" }}>
                                {fmt(BigInt(bill.amountMinor), bill.currency)}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div style={{ fontSize: 12, color: "var(--muted)", background: "rgba(0,0,0,0.2)", padding: "10px 14px", borderRadius: 8, lineHeight: 1.5 }}>
                      <strong>定期轉帳說明</strong>：孝親（每月 10 號）、宜宸（每月 1 號）、涵筠（每月 1 號）為銀行固定轉帳項目。若 {monthNumber} 月份的款項您已實際自網銀轉帳付出，可至帳戶交易頁補記入帳，系統便會將其列入本月已支出。
                    </div>
                  </div>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <Link
                    href="/budgets"
                    style={{
                      padding: "8px 16px",
                      borderRadius: 6,
                      background: "rgba(255, 255, 255, 0.1)",
                      color: "var(--fg)",
                      fontSize: 13,
                      textDecoration: "none",
                      fontWeight: 600,
                    }}
                  >
                    前往年度預算與固定開銷全景 ➔
                  </Link>
                </div>
              </div>
            );
          })()}

          {/* TAB 3: INCOME (預估收入與薪資單結構) */}
          {activeTab === "income" && (
            <div>
              {(() => {
                const payrollProfiles = payrollQuery.data ?? [];
                let totalEarnings = 0n;
                let totalDeductions = 0n;
                let totalNet = 0n;
                for (const p of payrollProfiles) {
                  totalEarnings += p.totals.earningsMinor;
                  totalDeductions += p.totals.deductionsMinor;
                  totalNet += p.totals.netMinor;
                }
                const displayGross = totalEarnings > 0n ? totalEarnings : totalProjectedIncomeMinor;

                return (
                  <div
                    style={{
                      padding: "18px 20px",
                      borderRadius: 12,
                      background: "linear-gradient(180deg, rgba(16, 185, 129, 0.12) 0%, rgba(16, 185, 129, 0.04) 100%)",
                      border: "1px solid rgba(16, 185, 129, 0.28)",
                      marginBottom: 16,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
                      <div>
                        <div style={{ fontSize: 15, fontWeight: 700, color: "#34d399", display: "flex", alignItems: "center", gap: 6 }}>
                          <span>●</span> 本月實領收入淨額（發薪日待入帳）
                        </div>
                        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                          收支看板依實領金額（Net Pay）計入本月可支配收入，避免總額造成收支與可支配資金之誤會。
                        </div>
                      </div>
                      <div style={{ fontSize: 26, fontWeight: 800, color: "#10b981", fontFamily: "var(--font-mono, monospace)" }}>
                        <Amount value={totalProjectedIncomeMinor} currency={baseCurrency} />
                      </div>
                    </div>

                    {/* 3-Pill Breakdown: 實領入帳 / 應發總額 / 法定扣除 */}
                    {totalEarnings > 0n && (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                          gap: 10,
                          marginTop: 12,
                          paddingTop: 12,
                          borderTop: "1px dashed rgba(16, 185, 129, 0.2)",
                        }}
                      >
                        <div style={{ background: "rgba(16, 185, 129, 0.15)", padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(16, 185, 129, 0.35)" }}>
                          <div style={{ fontSize: 11, color: "#6ee7b7", fontWeight: 600 }}>實領入帳淨額（收支看板收入）</div>
                          <div style={{ fontSize: 16, fontWeight: 800, color: "#10b981", fontFamily: "monospace", marginTop: 2 }}>
                            {fmt(totalNet > 0n ? totalNet : totalProjectedIncomeMinor, baseCurrency)}
                          </div>
                        </div>

                        <div style={{ background: "rgba(0,0,0,0.25)", padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(255, 255, 255, 0.1)" }}>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>薪資應發總額（計稅總額）</div>
                          <div style={{ fontSize: 15, fontWeight: 700, color: "var(--fg)", fontFamily: "monospace", marginTop: 2 }}>
                            + {fmt(totalEarnings, baseCurrency)}
                          </div>
                        </div>

                        <div style={{ background: "rgba(0,0,0,0.25)", padding: "8px 12px", borderRadius: 8, border: "1px solid rgba(239, 68, 68, 0.25)" }}>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>法定扣除項目總計</div>
                          <div style={{ fontSize: 15, fontWeight: 700, color: "#f87171", fontFamily: "monospace", marginTop: 2 }}>
                            - {fmt(totalDeductions, baseCurrency)}
                          </div>
                        </div>
                      </div>
                    )}

                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 12, display: "flex", alignItems: "center", gap: 6, lineHeight: 1.5 }}>
                      <span>
                        提醒：收支看板以「實領入帳金額」作為實質進帳收入。綜合所得稅年度申報與預估計算一律維持以「薪資應發總額」計算。
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Payroll Profiles */}
              {payrollQuery.isLoading ? (
                <div style={{ color: "var(--muted)", padding: 16 }}>載入薪資單結構中...</div>
              ) : payrollQuery.data && payrollQuery.data.length > 0 ? (
                <div>
                  {payrollQuery.data.map((p) => {
                    const earnings = p.lines.filter((l) => l.kind === "earning");
                    const deductions = p.lines.filter((l) => l.kind === "deduction");

                    return (
                      <div
                        key={p.id}
                        style={{
                          borderRadius: 10,
                          background: "rgba(0, 0, 0, 0.25)",
                          border: "1px solid rgba(255, 255, 255, 0.08)",
                          padding: "16px",
                          marginBottom: 14,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, borderBottom: "1px solid rgba(255, 255, 255, 0.06)", paddingBottom: 10 }}>
                          <div>
                            <span style={{ fontSize: 15, fontWeight: 700, color: "var(--fg)" }}>{p.name} 薪資單結構</span>
                            <span style={{ marginLeft: 8, fontSize: 11, padding: "2px 8px", borderRadius: 4, background: "rgba(16, 185, 129, 0.15)", color: "#34d399" }}>
                              每月 {p.dayOfMonth} 日發薪
                            </span>
                          </div>
                          <div style={{ fontSize: 12, color: "var(--muted)" }}>
                            下次撥款日：{p.nextRunDate}
                          </div>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
                          {/* Earnings */}
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "#34d399", marginBottom: 8 }}>應領薪資項目</div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {earnings.map((e) => (
                                <div key={e.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: 6 }}>
                                  <span style={{ color: "var(--fg)" }}>{e.name}</span>
                                  <span style={{ fontFamily: "monospace", color: "#34d399", fontWeight: 600 }}>
                                    + {fmt(BigInt(e.amountMinor), p.currency)}
                                  </span>
                                </div>
                              ))}
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 10px", borderTop: "1px dashed rgba(255,255,255,0.1)", marginTop: 4 }}>
                                <span style={{ color: "var(--muted)" }}>應發總額</span>
                                <span style={{ fontFamily: "monospace", color: "#34d399", fontWeight: 700 }}>
                                  {fmt(p.totals.earningsMinor, p.currency)}
                                </span>
                              </div>
                            </div>
                          </div>

                          {/* Deductions */}
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "#f87171", marginBottom: 8 }}>法定扣除項目</div>
                            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                              {deductions.map((d) => (
                                <div key={d.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 10px", background: "rgba(255, 255, 255, 0.03)", borderRadius: 6 }}>
                                  <span style={{ color: "var(--fg)" }}>{d.name}</span>
                                  <span style={{ fontFamily: "monospace", color: "#f87171", fontWeight: 600 }}>
                                    - {fmt(BigInt(d.amountMinor), p.currency)}
                                  </span>
                                </div>
                              ))}
                              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, padding: "6px 10px", borderTop: "1px dashed rgba(255,255,255,0.1)", marginTop: 4 }}>
                                <span style={{ color: "var(--muted)" }}>扣除總額</span>
                                <span style={{ fontFamily: "monospace", color: "#f87171", fontWeight: 700 }}>
                                  - {fmt(p.totals.deductionsMinor, p.currency)}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Net Pay Total Bar */}
                        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid rgba(255, 255, 255, 0.08)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ fontSize: 14, fontWeight: 700, color: "var(--fg)" }}>實領入帳金額 (Net Pay)</span>
                          <span style={{ fontSize: 20, fontWeight: 800, color: "#10b981", fontFamily: "monospace" }}>
                            {fmt(p.totals.netMinor, p.currency)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div style={{ padding: 16, color: "var(--muted)" }}>尚無設定薪資單。</div>
              )}

              {/* Section: Upcoming RSU Stocks */}
              {(() => {
                const rawUpcoming = (upcomingBillsQuery.data ?? []) as UpcomingBillItem[];
                const rsuBills = rawUpcoming.filter(
                  (b) => b.kind === "rsu" && !b.paid && accountingMonthForIso(b.date, paydayDay) === selectedMonth
                );
                if (rsuBills.length === 0) return null;
                return (
                  <div style={{ marginTop: 16 }}>
                    <h4 style={{ margin: "0 0 10px 0", fontSize: 14, color: "#c084fc", display: "flex", alignItems: "center", gap: 6 }}>
                      <span>●</span>
                      <span>本月待歸屬受限股票（GSU / 獨立證券帳戶計算）</span>
                    </h4>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {rsuBills.map((rsu, idx) => (
                        <div
                          key={idx}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "12px 14px",
                            borderRadius: 8,
                            background: "rgba(168, 85, 247, 0.08)",
                            border: "1px solid rgba(168, 85, 247, 0.2)",
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13, color: "var(--fg)" }}>{rsu.name}</div>
                            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                              預計歸屬日：{rsu.date} · 數量：{rsu.note}
                            </div>
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontWeight: 700, fontFamily: "monospace", color: "#c084fc", fontSize: 14 }}>
                              {BigInt(rsu.amountMinor) > 0n ? fmt(BigInt(rsu.amountMinor), rsu.currency || "USD") : "待歸屬"}
                            </div>
                            <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>
                              歸入獨立證券帳戶 · 不混入現金流
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, background: "rgba(0,0,0,0.2)", padding: "8px 12px", borderRadius: 6, lineHeight: 1.5 }}>
                      <strong>股票獨立帳戶說明</strong>：GSU 為公司股票資產，歸屬後存於您的專屬「證券/投資帳戶」獨立管理與換算淨值，不會併入銀行活存作為可動支現金流。
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB 4: CREDIT (信用卡全卡帳單與分期負擔) */}
          {activeTab === "credit" && (
            <div>
              {/* Dynamic Card Summary Boxes */}
              {expensesQuery.isLoading ? (
                <div style={{ padding: 16, color: "var(--muted)", marginBottom: 16 }}>載入信用卡消費明細中...</div>
              ) : creditCardSummaries.length > 0 ? (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12, marginBottom: 16 }}>
                  {creditCardSummaries.map((card, idx) => {
                    const palette =
                      idx % 2 === 0
                        ? {
                            bg: "rgba(99, 102, 241, 0.12)",
                            border: "1px solid rgba(99, 102, 241, 0.25)",
                            title: "#c7d2fe",
                            accent: "#818cf8",
                          }
                        : {
                            bg: "rgba(59, 130, 246, 0.12)",
                            border: "1px solid rgba(59, 130, 246, 0.25)",
                            title: "#bfdbfe",
                            accent: "#60a5fa",
                          };
                    return (
                      <div
                        key={card.key}
                        style={{
                          padding: "14px 18px",
                          borderRadius: 10,
                          background: palette.bg,
                          border: palette.border,
                        }}
                      >
                        <div style={{ fontSize: 12, color: palette.title, display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <span>
                            <span style={{ color: palette.accent }}>●</span> {card.accountName}
                          </span>
                          <span style={{ opacity: 0.8 }}>{card.count} 筆</span>
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800, color: palette.accent, fontFamily: "monospace", margin: "4px 0" }}>
                          {fmt(card.totalBaseMinor, baseCurrency)}
                        </div>
                        {card.topItems.length > 0 && (
                          <div
                            style={{
                              fontSize: 11,
                              color: "var(--muted)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={card.topItems.map((item) => `${item.label} ${fmt(item.baseMinor, baseCurrency)}`).join("、")}
                          >
                            主要項目：
                            {card.topItems.map((item) => `${item.label} ${fmt(item.baseMinor, baseCurrency)}`).join("、")}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  style={{
                    padding: "14px 18px",
                    borderRadius: 10,
                    background: "rgba(255, 255, 255, 0.03)",
                    border: "1px solid rgba(255, 255, 255, 0.08)",
                    color: "var(--muted)",
                    fontSize: 13,
                    marginBottom: 16,
                  }}
                >
                  {selectedMonth} 尚無信用卡消費紀錄。
                </div>
              )}

              {/* Dynamic Installment Payoff Alert Box */}
              {finalInstallmentsSummary.items.length > 0 && (
                <div style={{ padding: "12px 16px", borderRadius: 8, background: "rgba(16, 185, 129, 0.1)", border: "1px solid rgba(16, 185, 129, 0.25)", marginBottom: 16, display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ color: "#10b981", fontSize: 14 }}>●</span>
                  <div style={{ fontSize: 12, color: "var(--fg)", lineHeight: 1.5 }}>
                    <strong>
                      好消息：{selectedMonth} 有 {finalInstallmentsSummary.items.length} 筆分期付款迎來最後一期！
                    </strong>
                    <br />
                    {finalInstallmentsSummary.items
                      .map((item) => `${item.label} (${fmt(item.baseMinor, baseCurrency)}, ${item.progressText})`)
                      .join("、")}
                    {" 於本期結清，"}
                    <strong>
                      下個月起固定信用卡負擔預計可減輕 {fmt(finalInstallmentsSummary.totalBaseMinor, baseCurrency)}
                    </strong>
                    。
                  </div>
                </div>
              )}

              {/* Transactions List Filter */}
              <div style={{ marginBottom: 12 }}>
                <input
                  type="text"
                  placeholder="搜尋信用卡消費..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  style={{
                    padding: "6px 12px",
                    borderRadius: 6,
                    background: "rgba(0, 0, 0, 0.3)",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    color: "var(--fg)",
                    fontSize: 12,
                    width: "100%",
                    maxWidth: 300,
                  }}
                />
              </div>

              <TransactionListTable
                items={expenseItems}
                currency={baseCurrency}
                fxRates={fxRatesMap}
                onOpenPicker={(t) =>
                  setPickerTarget({
                    id: t.id,
                    categoryId: t.categoryId ?? null,
                    note: t.note || t.statementSummary || "消費紀錄",
                  })
                }
                onEdit={(t) => setEditingTx(t)}
              />
            </div>
          )}

          {/* TAB 5: PROJECTED BALANCE (收支結餘與現金流試算) */}
          {activeTab === "projected_balance" && (
            <div>
              <div style={{ padding: "20px", borderRadius: 12, background: "rgba(0,0,0,0.3)", border: "1px solid rgba(255,255,255,0.08)", marginBottom: 16 }}>
                <h3 style={{ margin: "0 0 16px 0", fontSize: 16, color: "var(--fg)" }}>全月收支結餘試算方程式</h3>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, padding: "16px", background: "rgba(255,255,255,0.02)", borderRadius: 8 }}>
                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontSize: 12, color: "#34d399" }}><span style={{ color: "#10b981" }}>●</span> 預期總收入</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#10b981", fontFamily: "monospace", marginTop: 4 }}>
                      <Amount value={totalProjectedIncomeMinor} currency={baseCurrency} />
                    </div>
                  </div>

                  <div style={{ fontSize: 20, color: "var(--muted)" }}>−</div>

                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontSize: 12, color: "#fca5a5" }}><span style={{ color: "#ef4444" }}>●</span> 預期總支出</div>
                    <div style={{ fontSize: 20, fontWeight: 800, color: "#ef4444", fontFamily: "monospace", marginTop: 4 }}>
                      <Amount value={totalProjectedExpenseMinor} currency={baseCurrency} />
                    </div>
                  </div>

                  <div style={{ fontSize: 20, color: "var(--muted)" }}>=</div>

                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontSize: 12, color: "#93c5fd" }}><span style={{ color: "#60a5fa" }}>●</span> 全月預估結餘</div>
                    <div style={{ fontSize: 22, fontWeight: 800, color: projectedNetChange >= 0n ? "#34d399" : "#ef4444", fontFamily: "monospace", marginTop: 4 }}>
                      <Amount value={projectedNetChange} currency={baseCurrency} signed />
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: 16, fontSize: 12, color: "var(--muted)", lineHeight: 1.6 }}>
                  • <strong>目前已實現淨額（收 - 支）</strong>：<span style={{ color: actualNetChange >= 0n ? "#34d399" : "#ef4444", fontWeight: 700 }}>{fmt(actualNetChange, baseCurrency)}</span>
                  <br />
                  • 說明：{currentMonthNum} 月份發薪日設定為每月 {paydayDay} 號；
                  {expectedIncomeMinor > 0n
                    ? `尚有 ${fmt(expectedIncomeMinor, baseCurrency)} 預期收入待入帳，入帳後實現淨額將隨之更新。`
                    : "已計入本月已實現與預期收支項目。"}
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: NET WORTH (總淨資產結構) */}
          {activeTab === "net_worth" && (
            <div>
              <div style={{ padding: "16px", borderRadius: 10, background: "rgba(168, 85, 247, 0.1)", border: "1px solid rgba(168, 85, 247, 0.25)", marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  <div style={{ fontSize: 13, color: "#d8b4fe" }}><span style={{ color: "#c084fc" }}>○</span> 個人總淨資產 (Net Worth)</div>
                  <div style={{ fontSize: 24, fontWeight: 800, color: "#c084fc", fontFamily: "monospace", marginTop: 4 }}>
                    <Amount value={netWorthTotal} currency={baseCurrency} />
                  </div>
                </div>
                <Link
                  href="/net-worth"
                  style={{
                    padding: "8px 14px",
                    borderRadius: 6,
                    background: "rgba(168, 85, 247, 0.2)",
                    border: "1px solid rgba(168, 85, 247, 0.4)",
                    color: "#f3e8ff",
                    fontSize: 12,
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                >
                  前往完整資產負債分析 ➔
                </Link>
              </div>

              {/* Net Worth breakdown */}
              {netWorthQuery.isLoading ? (
                <div style={{ color: "var(--muted)", padding: 16 }}>載入資產結構中...</div>
              ) : netWorthQuery.data ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ padding: "12px", borderRadius: 8, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--fg)", marginBottom: 6 }}><span style={{ color: "#10b981" }}>●</span> 銀行流動性資產與現鈔</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      包含銀行台幣活存、美金活存與現金，提供日常開銷與緊急備用金之流動性防禦。
                    </div>
                  </div>

                  <div style={{ padding: "12px", borderRadius: 8, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.06)" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--fg)", marginBottom: 6 }}><span style={{ color: "#ef4444" }}>●</span> 信用卡未結款負債</div>
                    <div style={{ fontSize: 12, color: "var(--muted)" }}>
                      反映當前信用卡已刷卡但尚未扣款之負債總額，於次月帳單日扣款時自動結清。
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {/* Cascading Two-Column Category Picker Modal */}
      <CategoryPickerModal
        isOpen={!!pickerTarget}
        onClose={() => setPickerTarget(null)}
        categories={allCategories}
        currentCategoryId={pickerTarget?.categoryId}
        transactionNote={pickerTarget?.note}
        kind="expense"
        onSelect={(newCatId) => {
          if (pickerTarget && newCatId !== pickerTarget.categoryId) {
            updateMutation.mutate({
              id: pickerTarget.id,
              categoryId: newCatId || null,
            });
          }
        }}
      />

      {/* Universal Transaction Edit Modal (Note, Amount, Date, Category, etc.) */}
      <EditTransactionModal
        open={!!editingTx}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
        categories={allCategories}
        onSuccess={async () => {
          await Promise.all([
            expensesQuery.refetch(),
            utils.transactions.monthCategories.invalidate(),
            utils.transactions.monthlyBreakdown.invalidate(),
            utils.transactions.list.invalidate(),
          ]);
          if (onChanged) onChanged();
        }}
      />
    </div>
  );
}

// Sub-component: Transaction Table
function TransactionListTable({
  items,
  currency,
  fxRates,
  onOpenPicker,
  onEdit,
}: {
  items: TransactionListItem[];
  currency: string;
  fxRates?: Map<string, number>;
  onOpenPicker: (t: TransactionListItem) => void;
  onEdit?: (t: TransactionListItem) => void;
}) {
  if (items.length === 0) {
    return (
      <div style={{ padding: "32px 16px", textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
        查無符合條件的明細交易紀錄。
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((t) => {
        const d = new Date(t.occurredAt);
        const dateStr = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
        const isForeign = t.currency && t.currency.toUpperCase() !== currency.toUpperCase();

        return (
          <div
            key={t.id}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 14px",
              borderRadius: 8,
              background: "rgba(255, 255, 255, 0.03)",
              border: "1px solid rgba(255, 255, 255, 0.05)",
              gap: 12,
              transition: "background 0.15s ease",
            }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)")}
            onMouseLeave={(e) => (e.currentTarget.style.background = "rgba(255, 255, 255, 0.03)")}
          >
            {/* Left: Date & Note (Clickable to Edit Note) */}
            <div
              style={{
                flex: 1,
                minWidth: 0,
                cursor: onEdit ? "pointer" : "default",
                padding: "2px 4px",
                borderRadius: 6,
              }}
              onClick={() => onEdit && onEdit(t)}
              title={onEdit ? "點擊快速修改交易備註 (Note) 與明細" : undefined}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 3 }}>
                <span style={{ fontSize: 11, fontFamily: "monospace", color: "var(--muted)" }}>{dateStr}</span>
                <span style={{ fontSize: 11, padding: "1px 6px", borderRadius: 4, background: "rgba(255,255,255,0.06)", color: "var(--muted)" }}>
                  {t.accountName || "未知帳戶"}
                  {isForeign ? ` [${t.currency.toUpperCase()}]` : ""}
                </span>
                {t.statementMonth && (
                  <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "rgba(99, 102, 241, 0.15)", color: "#a5b4fc" }}>
                    {t.statementMonth} 帳單
                  </span>
                )}
              </div>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--fg)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span>{t.note || t.statementSummary || "(無摘要)"}</span>
              </div>
              {t.note && t.statementSummary && (
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--muted)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    marginTop: 2,
                  }}
                  title={`帳單摘要：${t.statementSummary}`}
                >
                  帳單摘要：{t.statementSummary}
                </div>
              )}
            </div>

            {/* Middle: Category Tag (Click to edit with red outline when uncategorized) */}
            <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 8 }}>
              {(() => {
                const categoryLabel = t.parentCategoryName ? `${t.parentCategoryName} · ${t.categoryName}` : t.categoryName || "未分類";
                const isUncat = !t.categoryId || categoryLabel === "未分類" || !t.categoryName;
                return (
                  <button
                    type="button"
                    onClick={() => onOpenPicker(t)}
                    style={{
                      fontSize: 11,
                      padding: "3px 8px",
                      borderRadius: 6,
                      background: isUncat ? "rgba(239, 68, 68, 0.16)" : "rgba(255, 255, 255, 0.06)",
                      border: isUncat ? "1.5px solid #ef4444" : "1px solid rgba(255, 255, 255, 0.12)",
                      color: isUncat ? "#fca5a5" : "var(--fg)",
                      boxShadow: isUncat ? "0 0 8px rgba(239, 68, 68, 0.28)" : "none",
                      fontWeight: isUncat ? 700 : 500,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      transition: "all 0.15s ease",
                    }}
                    onMouseEnter={(e) => {
                      if (isUncat) {
                        e.currentTarget.style.background = "rgba(239, 68, 68, 0.28)";
                        e.currentTarget.style.borderColor = "#f87171";
                      } else {
                        e.currentTarget.style.background = "rgba(99, 102, 241, 0.25)";
                        e.currentTarget.style.borderColor = "rgba(99, 102, 241, 0.5)";
                        e.currentTarget.style.color = "#fff";
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (isUncat) {
                        e.currentTarget.style.background = "rgba(239, 68, 68, 0.16)";
                        e.currentTarget.style.borderColor = "#ef4444";
                      } else {
                        e.currentTarget.style.background = "rgba(255, 255, 255, 0.06)";
                        e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.12)";
                        e.currentTarget.style.color = "var(--fg)";
                      }
                    }}
                    title="點擊修改分類"
                  >
                    <span>{categoryLabel}</span>
                  </button>
                );
              })()}

              {/* Dedicated Edit Note button */}
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(t)}
                  style={{
                    fontSize: 11,
                    padding: "3px 7px",
                    borderRadius: 6,
                    background: "rgba(56, 189, 248, 0.1)",
                    border: "1px solid rgba(56, 189, 248, 0.3)",
                    color: "#38bdf8",
                    fontWeight: 500,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 3,
                    transition: "all 0.15s ease",
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = "rgba(56, 189, 248, 0.22)";
                    e.currentTarget.style.borderColor = "#38bdf8";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = "rgba(56, 189, 248, 0.1)";
                    e.currentTarget.style.borderColor = "rgba(56, 189, 248, 0.3)";
                  }}
                  title="點擊編輯交易備註 (Note) 與金額"
                >
                  <span>備註</span>
                </button>
              )}
            </div>

            {/* Right: Amount */}
            <div style={{ flexShrink: 0, textAlign: "right", minWidth: 90 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "#ef4444", fontFamily: "monospace" }}>
                - {fmt(BigInt(t.amountMinor), t.currency || currency)}
              </div>
              {isForeign && (() => {
                const rate = fxRates?.get(t.currency.toUpperCase());
                if (!rate) return null;
                const exp = currencyExponent(t.currency);
                const twdVal = Math.round((Number(t.amountMinor) / 10 ** exp) * rate);
                return (
                  <div style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace", marginTop: 2 }}>
                    ≈ NT$ {twdVal.toLocaleString()}
                  </div>
                );
              })()}
            </div>
          </div>
        );
      })}
    </div>
  );
}
