"use client";

import { useState, useMemo, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/lib/trpc";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { accountingMonthForIso, formatAccountingMonthRange, todayAccountingYearMonth } from "@/lib/labels";

import dynamic from "next/dynamic";
import { TransactionList } from "@/components/TransactionList";
import { CreditTransactionGroupedList } from "@/components/CreditTransactionGroupedList";
import { CreditCardSelector } from "@/components/CreditCardSelector";
import { InlineFetchingBadge, SkeletonDashboard, SkeletonTabPanel } from "@/components/Skeleton";
import { DashboardStats } from "@/components/dashboard/DashboardStats";
import { fmt } from "@/lib/format";

const DashboardAccountOverview = dynamic(
  () => import("@/components/dashboard/DashboardAccountOverview").then((m) => m.DashboardAccountOverview),
  { loading: () => <SkeletonTabPanel rows={3} chartHeight={0} /> },
);
const DashboardPendingExpenses = dynamic(
  () => import("@/components/dashboard/DashboardPendingExpenses").then((m) => m.DashboardPendingExpenses),
);
const DashboardPendingReimbursements = dynamic(
  () => import("@/components/dashboard/DashboardPendingReimbursements").then((m) => m.DashboardPendingReimbursements),
);
const ThreePoolCarryoverSankey = dynamic(
  () => import("@/components/ThreePoolCarryoverSankey").then((m) => m.ThreePoolCarryoverSankey),
  { loading: () => <SkeletonTabPanel rows={2} chartHeight={220} /> },
);

const QuickEntry = dynamic(
  () => import("@/components/QuickEntry").then((mod) => mod.QuickEntry),
  { ssr: false }
);
const CreditTransactionModal = dynamic(
  () => import("@/components/CreditTransactionModal").then((mod) => mod.CreditTransactionModal),
  { ssr: false }
);
const CategoryTransactionsModal = dynamic(
  () => import("@/components/CategoryTransactionsModal").then((mod) => mod.CategoryTransactionsModal),
  { ssr: false }
);

export default function HomePage() {
  const { ready, isPending } = useAuthGuard();
  const router = useRouter();
  const utils = trpc.useUtils();

  const [selectedMonth, setSelectedMonth] = useState(() => todayAccountingYearMonth());
  const manualMonthPickedRef = useRef(false);
  const [baseCurrency, setBaseCurrency] = useState<string>("TWD");
  const [quickOpen, setQuickOpen] = useState(false);
  const [creditModalOpen, setCreditModalOpen] = useState(false);
  const [selectedCatModal, setSelectedCatModal] = useState<{
    title: string;
    categoryId?: string | null;
    categoryIds?: string[];
    totalAmountMinor?: bigint;
  } | null>(null);

  // Month navigation helper
  const navigateMonth = (direction: number) => {
    manualMonthPickedRef.current = true;
    const parts = selectedMonth.split("-");
    const y = Number(parts[0] || 2026);
    const m = Number(parts[1] || 8);
    const d = new Date(y, m - 1 + direction, 1);
    const newY = d.getFullYear();
    const newM = String(d.getMonth() + 1).padStart(2, "0");
    setSelectedMonth(`${newY}-${newM}`);
  };

  const [selectedCreditCardId, setSelectedCreditCardId] = useState<string>("");

  // Queries (keepPreviousData prevents flicker when switching months)
  const balances = trpc.accounts.listWithBalances.useQuery(
    { month: selectedMonth },
    {
      enabled: ready,
      staleTime: 60_000,
      placeholderData: keepPreviousData,
    }
  );
  const breakdown = trpc.transactions.monthlyBreakdown.useQuery(
    { month: selectedMonth, baseCurrency },
    { enabled: ready, staleTime: 60_000, placeholderData: keepPreviousData }
  );
  const monthCats = trpc.transactions.monthCategories.useQuery(
    { month: selectedMonth, baseCurrency },
    { enabled: ready, staleTime: 60_000, placeholderData: keepPreviousData }
  );
  const netWorth = trpc.netWorth.summary.useQuery(
    { baseCurrency },
    {
      enabled: ready,
      staleTime: 60_000,
      placeholderData: keepPreviousData,
    }
  );
  const [yearStr, monthStr] = selectedMonth.split("-");
  const targetYear = Number(yearStr) || new Date().getFullYear();
  const targetMonth = Number(monthStr) || new Date().getMonth() + 1;

  // Pending fixed budget items for the month (待確認固定支出)
  const pendingQuery = trpc.annualBudgets.pendingMonthlyItems.useQuery(
    { year: targetYear, month: targetMonth },
    { enabled: ready, staleTime: 30_000, placeholderData: keepPreviousData }
  );

  // Monthly budget & unscheduled (non-planned) expense summary
  const budgetsSummary = trpc.budgets.list.useQuery(
    { month: selectedMonth, baseCurrency },
    { enabled: ready, staleTime: 60_000, placeholderData: keepPreviousData }
  );
  const paydayDay = budgetsSummary.data?.compensation?.paydayOfMonth ?? 25;

  useEffect(() => {
    if (!manualMonthPickedRef.current && budgetsSummary.data?.compensation?.paydayOfMonth !== undefined) {
      const resolved = todayAccountingYearMonth(budgetsSummary.data.compensation.paydayOfMonth);
      setSelectedMonth((prev) => (prev === resolved ? prev : resolved));
    }
  }, [budgetsSummary.data?.compensation?.paydayOfMonth]);

  const categories = trpc.categories.list.useQuery(undefined, {
    enabled: ready,
    staleTime: 5 * 60_000,
  });

  const accountsList = useMemo(() => balances.data || [], [balances.data]);
  const creditAccounts = useMemo(
    () => accountsList.filter((a) => a.type === "credit"),
    [accountsList]
  );

  // Left: 一般支出 (非信用卡，現金/活存等即時支出)
  const recentGeneral = trpc.transactions.list.useQuery(
    {
      limit: 15,
      type: "expense",
      month: selectedMonth,
      excludeAccountTypes: ["credit"],
    },
    { enabled: ready, staleTime: 30_000, placeholderData: keepPreviousData }
  );

  // Default to first credit card if none selected
  useEffect(() => {
    if (!selectedCreditCardId && creditAccounts.length > 0 && creditAccounts[0]?.id) {
      setSelectedCreditCardId(creditAccounts[0].id);
    }
  }, [creditAccounts, selectedCreditCardId]);

  // All credit expenses & refunds across all cards for the month (single query reused for selected card & grand total)
  const allCreditExpenses = trpc.transactions.list.useQuery(
    {
      limit: 5000,
      accountTypes: ["credit"],
      month: selectedMonth,
    },
    { enabled: ready, staleTime: 30_000, placeholderData: keepPreviousData }
  );

  // Right: 信用卡支出 (derived in-memory from allCreditExpenses for instant 0ms card switching)
  const selectedCardItems = useMemo(() => {
    const items = allCreditExpenses.data?.items ?? [];
    if (!selectedCreditCardId) return items;
    return items.filter((t) => t.accountId === selectedCreditCardId);
  }, [allCreditExpenses.data?.items, selectedCreditCardId]);

  // Credit upcoming bills (60d window so viewing next month e.g. 2027-01 in mid-Dec includes 1/25 items)
  const upcomingBills = trpc.transactions.upcoming.useQuery({ days: 60 }, {
    enabled: ready,
    staleTime: 30_000,
  });

  const creditUpcoming = useMemo(() => {
    if (!upcomingBills.data) return [];
    const targetCardIds = selectedCreditCardId ? [selectedCreditCardId] : creditAccounts.map((c) => c.id).filter(Boolean);
    return upcomingBills.data.filter((u) => {
      const matchAcc =
        (u.sourceAccountId && targetCardIds.includes(u.sourceAccountId)) ||
        (u.transferAccountId && targetCardIds.includes(u.transferAccountId));
      return matchAcc && !u.paid && accountingMonthForIso(u.date, paydayDay) === selectedMonth;
    });
  }, [upcomingBills.data, selectedCreditCardId, creditAccounts, selectedMonth, paydayDay]);

  const allCreditUpcoming = useMemo(() => {
    if (!upcomingBills.data) return [];
    const allCardIds = creditAccounts.map((c) => c.id).filter(Boolean);
    return upcomingBills.data.filter((u) => {
      const matchAcc =
        (u.sourceAccountId && allCardIds.includes(u.sourceAccountId)) ||
        (u.transferAccountId && allCardIds.includes(u.transferAccountId));
      return matchAcc && !u.paid && accountingMonthForIso(u.date, paydayDay) === selectedMonth;
    });
  }, [upcomingBills.data, creditAccounts, selectedMonth, paydayDay]);

  const actualCreditExpenseMinor = useMemo(() => {
    return selectedCardItems.reduce((acc, t) => {
      if (t.type === "expense") return acc + BigInt(t.amountMinor);
      if (t.type === "income") return acc - BigInt(t.amountMinor);
      return acc;
    }, 0n);
  }, [selectedCardItems]);

  const upcomingCreditExpenseMinor = useMemo(() => {
    const fromUpcoming = creditUpcoming.reduce((acc, u) => {
      if (!u.paid && u.kind === "expense") {
        return acc + BigInt(u.amountMinor);
      }
      return acc;
    }, 0n);
    const fromAnnualBudgets = (pendingQuery.data?.items ?? []).reduce((acc, item) => {
      if (item.accountType !== "credit") return acc;
      if (selectedCreditCardId && item.accountId !== selectedCreditCardId) return acc;
      return acc + BigInt(item.estimatedAmount) * 100n;
    }, 0n);
    return fromUpcoming + fromAnnualBudgets;
  }, [creditUpcoming, pendingQuery.data?.items, selectedCreditCardId]);

  const totalCreditExposureMinor = actualCreditExpenseMinor + upcomingCreditExpenseMinor;

  // Grand total calculations for ALL credit cards (信用卡淨支出加總，自動扣除退刷)
  const allCardsActualExpenseMinor = useMemo(() => {
    if (!allCreditExpenses.data?.items) return 0n;
    return allCreditExpenses.data.items.reduce((acc, t) => {
      if (t.type === "expense") return acc + BigInt(t.amountMinor);
      if (t.type === "income") return acc - BigInt(t.amountMinor);
      return acc;
    }, 0n);
  }, [allCreditExpenses.data?.items]);

  const allCardsUpcomingFromRulesMinor = useMemo(() => {
    return allCreditUpcoming.reduce((acc, u) => {
      if (!u.paid && u.kind === "expense") {
        return acc + BigInt(u.amountMinor);
      }
      return acc;
    }, 0n);
  }, [allCreditUpcoming]);

  const allCardsUpcomingFromBudgetsMinor = useMemo(() => {
    return (pendingQuery.data?.items ?? []).reduce((acc, item) => {
      if (item.accountType !== "credit") return acc;
      return acc + BigInt(item.estimatedAmount) * 100n;
    }, 0n);
  }, [pendingQuery.data?.items]);

  const allCardsUpcomingExpenseMinor = allCardsUpcomingFromRulesMinor + allCardsUpcomingFromBudgetsMinor;

  const allCardsTotalExposureMinor = allCardsActualExpenseMinor + allCardsUpcomingExpenseMinor;

  const cardTotalsMap = useMemo(() => {
    const map: Record<string, bigint> = {};
    if (allCreditExpenses.data?.items) {
      for (const t of allCreditExpenses.data.items) {
        if (!t.accountId) continue;
        if (t.type === "expense") {
          map[t.accountId] = (map[t.accountId] || 0n) + BigInt(t.amountMinor);
        } else if (t.type === "income") {
          map[t.accountId] = (map[t.accountId] || 0n) - BigInt(t.amountMinor);
        }
      }
    }
    return map;
  }, [allCreditExpenses.data?.items]);

  const creditCurrency = useMemo(() => {
    if (selectedCreditCardId) {
      const card = creditAccounts.find((c) => c.id === selectedCreditCardId);
      if (card?.currency) return card.currency;
    }
    return selectedCardItems[0]?.currency || "TWD";
  }, [selectedCreditCardId, creditAccounts, selectedCardItems]);

  const invalidateAll = async () => {
    await Promise.all([
      utils.transactions.list.invalidate(),
      utils.transactions.monthlyBreakdown.invalidate(),
      utils.transactions.monthCategories.invalidate(),
      utils.transactions.accountFlowSummary.invalidate(),
      utils.transactions.upcoming.invalidate(),
      utils.budgets.list.invalidate(),
      utils.annualBudgets.pendingMonthlyItems.invalidate(),
      utils.accounts.listWithBalances.invalidate(),
      utils.netWorth.summary.invalidate(),
    ]);
  };

  // 1. 已經發生的開銷 (Actual Expenses Already Occurred)
  const actualExpenseMinor = breakdown.data ? BigInt(breakdown.data.expenseMinor) : 0n;

  // 2. 預期發生的開銷 (Expected Expenses for this month)
  // - 待確認固定預算支出 (Pending Fixed Annual Budgets, includes credit-bound utility items)
  const pendingFixedExpensesMinor = useMemo(() => {
    return (
      pendingQuery.data?.items.reduce(
        (sum, item) => sum + BigInt(item.estimatedAmount) * 100n,
        0n
      ) ?? 0n
    );
  }, [pendingQuery.data?.items]);

  // - 信用卡定期/分期排程待繳 (Upcoming Credit Card Rules — avoids double-counting annual_budgets)
  const pendingCreditExpensesMinor = allCardsUpcomingFromRulesMinor;

  // - 其他未繳定期/分期/貸款排程 (Exclude inter-bank & cash transfers; only count loan repayments & expenses)
  const otherUpcomingExpensesMinor = useMemo(() => {
    if (!upcomingBills.data) return 0n;
    const creditIds = new Set(creditAccounts.map((c) => c.id).filter(Boolean));
    const loanIds = new Set(
      accountsList.filter((a) => a.type === "loan").map((a) => a.id),
    );
    return upcomingBills.data.reduce((sum, u) => {
      const isCredit =
        (u.sourceAccountId && creditIds.has(u.sourceAccountId)) ||
        (u.transferAccountId && creditIds.has(u.transferAccountId));
      if (u.paid || isCredit || accountingMonthForIso(u.date, paydayDay) !== selectedMonth) return sum;
      if (u.kind === "expense") {
        return sum + BigInt(u.amountMinor);
      }
      if (u.kind === "transfer" && u.transferAccountId && loanIds.has(u.transferAccountId)) {
        return sum + BigInt(u.amountMinor);
      }
      return sum;
    }, 0n);
  }, [upcomingBills.data, creditAccounts, accountsList, selectedMonth, paydayDay]);

  // Total Expected Expenses (預期發生的開銷)
  const expectedExpenseMinor = useMemo(() => {
    return pendingFixedExpensesMinor + pendingCreditExpensesMinor + otherUpcomingExpensesMinor;
  }, [
    pendingFixedExpensesMinor,
    pendingCreditExpensesMinor,
    otherUpcomingExpensesMinor,
  ]);

  // 本月總預計開銷 (已發生 + 預期發生)
  const totalProjectedExpenseMinor = actualExpenseMinor + expectedExpenseMinor;

  // 3. 收入 (Income)
  // 已經入帳的收入 (Actual Income)
  const actualIncomeMinor = breakdown.data ? BigInt(breakdown.data.incomeMinor) : 0n;

  // 預期發生的收入 (Expected Income e.g. 薪資發薪日待入帳)
  const expectedIncomeMinor = useMemo(() => {
    return (
      upcomingBills.data?.reduce((sum, u) => {
        if (!u.paid && u.kind === "income" && accountingMonthForIso(u.date, paydayDay) === selectedMonth) {
          return sum + BigInt(u.amountMinor);
        }
        return sum;
      }, 0n) ?? 0n
    );
  }, [upcomingBills.data, selectedMonth, paydayDay]);

  // 本月總預計收入 (已入帳 + 預期發生)
  const totalProjectedIncomeMinor = actualIncomeMinor + expectedIncomeMinor;

  // 4. 結餘與淨變動 (Net Cashflow)
  const actualNetChange = actualIncomeMinor - actualExpenseMinor;
  const projectedNetChange = totalProjectedIncomeMinor - totalProjectedExpenseMinor;
  const netWorthTotal = netWorth.data ? BigInt(netWorth.data.totalMinor) : 0n;

  const isInitialLoading =
    isPending ||
    !ready ||
    (balances.isLoading && !balances.data) ||
    (breakdown.isLoading && !breakdown.data);

  const isMonthRefreshing =
    !isInitialLoading && (breakdown.isFetching || balances.isFetching || monthCats.isFetching);

  if (isInitialLoading) {
    return <SkeletonDashboard />;
  }

  return (
    <>
      <div className="page-fade-in" style={{ width: "100%", margin: "0 auto", padding: "20px 4px 90px" }}>
        
        {/* Month Selector & Page Title Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 20,
            flexWrap: "wrap",
            gap: 12,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>
                收支看板
              </h1>
              {isMonthRefreshing && <InlineFetchingBadge label="更新資料中…" />}
            </div>
            <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
              週期 {formatAccountingMonthRange(selectedMonth, paydayDay)} · 當月即時收支、帳戶流向與預算現況
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {/* Multi-Currency Base Switcher */}
            <div
              className="ff3-card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 8px",
                margin: 0,
                background: "rgba(255, 255, 255, 0.04)",
              }}
            >
              <span style={{ fontSize: 12, color: "var(--muted)", marginRight: 2 }}>幣別:</span>
              {(["TWD", "USD"] as const).map((curr) => (
                <button
                  key={curr}
                  type="button"
                  className="btn ghost"
                  onClick={() => setBaseCurrency(curr)}
                  style={{
                    padding: "2px 8px",
                    fontSize: 12,
                    fontWeight: baseCurrency === curr ? 700 : 500,
                    background: baseCurrency === curr ? "rgba(255, 255, 255, 0.15)" : "transparent",
                    color: baseCurrency === curr ? "var(--fg)" : "var(--muted)",
                    borderRadius: 4,
                    border: baseCurrency === curr ? "1px solid var(--border)" : "1px solid transparent",
                  }}
                >
                  {curr}
                </button>
              ))}
            </div>

            {/* Month Navigation Pill */}
            <div
              className="ff3-card"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "6px 14px",
                margin: 0,
              }}
            >
              <button
                type="button"
                className="btn ghost"
                style={{ padding: "2px 8px", fontSize: 14 }}
                onClick={() => navigateMonth(-1)}
              >
                ◀
              </button>
              <span
                style={{
                  fontWeight: 700,
                  fontSize: 16,
                  fontFamily: "monospace",
                  letterSpacing: "0.5px",
                }}
              >
                {selectedMonth}
              </span>
              <button
                type="button"
                className="btn ghost"
                style={{ padding: "2px 8px", fontSize: 14 }}
                onClick={() => navigateMonth(1)}
              >
                ▶
              </button>
            </div>

            <button
              type="button"
              className="btn"
              style={{
                background: "var(--income)",
                color: "#000",
                fontWeight: 700,
                padding: "8px 16px",
                borderRadius: 8,
              }}
              onClick={() => setQuickOpen(true)}
            >
              ＋ 快速記帳
            </button>
          </div>
        </div>

        {/* Quick Entry Modal / Drawer */}
        {quickOpen && (
          <div
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(0,0,0,0.7)",
              zIndex: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
          >
            <div
              className="ff3-card"
              style={{ maxWidth: 520, width: "100%", border: "1px solid var(--accent)" }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 14,
                  borderBottom: "1px solid var(--border)",
                  paddingBottom: 10,
                }}
              >
                <h3 style={{ margin: 0, fontSize: 16 }}>＋ 快速新增交易</h3>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setQuickOpen(false)}
                >
                  ✕
                </button>
              </div>
              <QuickEntry
                onDone={() => {
                  invalidateAll();
                  setQuickOpen(false);
                }}
              />
            </div>
          </div>
        )}

        {/* 0. Pending Scheduled Budget Confirmations */}
        <DashboardPendingExpenses
          currentMonth={selectedMonth}
          onSettled={invalidateAll}
        />

        {/* 0.5 Pending Reimbursements Reminder (Conservative: excluded from net worth) */}
        <DashboardPendingReimbursements onSettled={invalidateAll} />

        {/* 1. Compact Single-Row KPI Strip (Hover for details, Click for modal) */}
        <DashboardStats
          layout="horizontal"
          actualExpenseMinor={actualExpenseMinor}
          expectedExpenseMinor={expectedExpenseMinor}
          totalProjectedExpenseMinor={totalProjectedExpenseMinor}
          unscheduledExpenseMinor={budgetsSummary.data?.unscheduledSummary?.monthTotalMinor}
          actualIncomeMinor={actualIncomeMinor}
          expectedIncomeMinor={expectedIncomeMinor}
          totalProjectedIncomeMinor={totalProjectedIncomeMinor}
          actualNetChange={actualNetChange}
          projectedNetChange={projectedNetChange}
          netWorthTotal={netWorthTotal}
          creditExpenseTotal={allCardsTotalExposureMinor}
          baseCurrency={baseCurrency}
          selectedMonth={selectedMonth}
        />

        {/* 1.5 Full-Width Unified Sankey Cashflow */}
        <div className="ff3-card" style={{ marginBottom: 18, padding: "12px 16px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10, borderBottom: "1px solid var(--border)", paddingBottom: 8, flexWrap: "wrap", gap: 8 }}>
            <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ color: "#38bdf8" }}>●</span> 當月現金流向與各大類預算實支對照 ({selectedMonth})
            </h3>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                已發生 <strong style={{ color: "var(--fg)" }}>{fmt(actualExpenseMinor, baseCurrency)}</strong>
                {expectedExpenseMinor > 0n && (
                  <span> + 預期 <strong>{fmt(expectedExpenseMinor, baseCurrency)}</strong> ＝ 全月預估 <strong>{fmt(totalProjectedExpenseMinor, baseCurrency)}</strong></span>
                )}
              </span>
              <button
                type="button"
                className="btn ghost"
                onClick={() => router.push("/budgets")}
                style={{
                  fontSize: 12,
                  padding: "4px 10px",
                  borderRadius: 6,
                  border: "1px solid rgba(99, 102, 241, 0.35)",
                  background: "rgba(99, 102, 241, 0.12)",
                  color: "#a5b4fc",
                  fontWeight: 600,
                }}
              >
                設定各大類預算 →
              </button>
            </div>
          </div>

          <ThreePoolCarryoverSankey
            selectedMonth={selectedMonth}
            currency={monthCats.data?.baseCurrency || baseCurrency}
            onSelectCategory={({ parentName, categoryId, categoryIds, totalAmountMinor }) => {
              setSelectedCatModal({
                title: parentName,
                categoryId: categoryId,
                categoryIds: categoryIds,
                totalAmountMinor: totalAmountMinor,
              });
            }}
          />
        </div>

        {/* 2. Account Overview Cards (Assets, Credit Cards synced with statement/unbilled CSVs, Mortgages) */}
        <DashboardAccountOverview
          accounts={accountsList}
          selectedMonth={selectedMonth}
          onRefresh={invalidateAll}
        />

        {/* 3. Dual-Panel Recent Transactions: General vs Credit Card */}
        <div
          style={{
            marginTop: 24,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))",
            gap: 20,
            alignItems: "start",
          }}
        >
          {/* Left Column: 🛒 一般支出 */}
          <div className="ff3-card" style={{ margin: 0 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 16,
                borderBottom: "1px solid var(--border)",
                paddingBottom: 12,
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ color: "#f87171" }}>●</span> 一般支出 ({selectedMonth})
                </h3>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                  現金、銀行活存等即時扣款明細
                </div>
              </div>
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 12 }}
                onClick={() => router.push(`/transactions?type=expense&tab=general&month=${selectedMonth}`)}
              >
                明細 ➔
              </button>
            </div>

            <TransactionList
              data={recentGeneral.data?.items}
              loading={recentGeneral.isLoading}
              accounts={accountsList}
              invalidate={invalidateAll}
            />
          </div>

          {/* Right Column: 💳 信用卡支出 (可切換信用卡) */}
          <div className="ff3-card" style={{ margin: 0 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 16,
                borderBottom: "1px solid var(--border)",
                paddingBottom: 12,
                flexWrap: "wrap",
                gap: 10,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ color: "#60a5fa" }}>●</span> 信用卡支出 ({selectedMonth})
                </h3>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                  請款入帳、帳單刷卡明細
                </div>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>全卡加總開銷 (含排程)</div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 800,
                      color: allCardsTotalExposureMinor > 0n ? "#ef4444" : "var(--fg)",
                      fontFamily: "var(--font-mono, monospace)",
                    }}
                  >
                    {fmt(-allCardsTotalExposureMinor, creditCurrency)}
                  </div>
                </div>

                <button
                  type="button"
                  className="btn"
                  style={{ fontSize: 12, padding: "5px 12px", fontWeight: 600 }}
                  onClick={() => setCreditModalOpen(true)}
                >
                  ＋ 手動記帳
                </button>

                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontSize: 12 }}
                  onClick={() => {
                    const accParam = selectedCreditCardId || creditAccounts.map((c) => c.id).join(",");
                    router.push(`/transactions?type=expense&account=${accParam}&month=${selectedMonth}`);
                  }}
                >
                  明細 ➔
                </button>
              </div>
            </div>

            {/* Realistic Credit Card Selector Buttons & Total Exposure Line */}
            <CreditCardSelector
              cards={creditAccounts}
              selectedCardId={selectedCreditCardId}
              onSelectCard={setSelectedCreditCardId}
              actualExpenseMinor={actualCreditExpenseMinor}
              upcomingExpenseMinor={upcomingCreditExpenseMinor}
              totalExposureMinor={totalCreditExposureMinor}
              currency={creditCurrency}
              cardTotalsMap={cardTotalsMap}
            />

            <CreditTransactionGroupedList
              data={selectedCardItems}
              loading={allCreditExpenses.isLoading && !allCreditExpenses.data}
              categories={categories.data}
              onManualAdd={() => setCreditModalOpen(true)}
              onImportCsv={() => router.push("/transactions")}
            />
          </div>
        </div>

        {/* Credit Transaction Manual Add Modal */}
        <CreditTransactionModal
          open={creditModalOpen}
          onClose={() => setCreditModalOpen(false)}
          defaultAccountId={selectedCreditCardId}
          creditAccounts={creditAccounts}
          month={selectedMonth}
          onSuccess={invalidateAll}
        />

        {/* Category Transactions Popup Modal */}
        <CategoryTransactionsModal
          isOpen={Boolean(selectedCatModal)}
          onClose={() => setSelectedCatModal(null)}
          title={selectedCatModal?.title || "分類明細"}
          month={selectedMonth}
          categoryId={selectedCatModal?.categoryId}
          categoryIds={selectedCatModal?.categoryIds}
          totalAmountMinor={selectedCatModal?.totalAmountMinor}
          currency={monthCats.data?.baseCurrency || "TWD"}
          onChanged={invalidateAll}
        />
      </div>
    </>
  );
}
