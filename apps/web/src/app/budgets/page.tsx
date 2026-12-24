"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { keepPreviousData } from "@tanstack/react-query";
import { InlineFetchingBadge, SkeletonBudgetsPage, SkeletonTabPanel } from "@/components/Skeleton";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { usePersistentTab } from "@/lib/use-persistent-tab";
import { trpc } from "@/lib/trpc";
import { Amount } from "@/components/Amount";
import type { BudgetItem, ForecastAccount } from "@/components/forecast/types";
import { AnnualTransitionChecklist } from "@/components/forecast/AnnualTransitionChecklist";

const BudgetModal = dynamic(
  () => import("@/components/forecast/BudgetModal").then((m) => m.BudgetModal),
  { ssr: false },
);
const DailyAmortizedExpenseModal = dynamic(
  () => import("@/components/forecast/DailyAmortizedExpenseModal").then((m) => m.DailyAmortizedExpenseModal),
  { ssr: false },
);
const MasterBudgetMatrix = dynamic(
  () => import("@/components/forecast/MasterBudgetMatrix").then((m) => m.MasterBudgetMatrix),
  { loading: () => <SkeletonTabPanel rows={6} chartHeight={0} /> },
);
const MajorCategoryBudgetsManager = dynamic(
  () => import("@/components/forecast/MajorCategoryBudgetsManager").then((m) => m.MajorCategoryBudgetsManager),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={260} /> },
);
const SinkingFundsPanel = dynamic(
  () => import("@/components/forecast/SinkingFundsPanel").then((m) => m.SinkingFundsPanel),
  { loading: () => <SkeletonTabPanel rows={4} chartHeight={0} /> },
);
const StressTestFirePanel = dynamic(
  () => import("@/components/forecast/StressTestFirePanel").then((m) => m.StressTestFirePanel),
  { loading: () => <SkeletonTabPanel rows={4} chartHeight={220} /> },
);

const VALID_BUDGET_TABS = ["allocation", "envelopes", "matrix", "funds", "stress"] as const;
const BUDGET_TAB_ALIASES = { categories: "envelopes" } as const;
type BudgetTab = (typeof VALID_BUDGET_TABS)[number];

export default function BudgetsPage() {
  const { ready } = useAuthGuard();
  const utils = trpc.useUtils();

  const [targetYear, setTargetYear] = useState<number>(() => Math.max(2027, new Date().getFullYear()));
  const [activeTab, setActiveTab] = usePersistentTab<BudgetTab>(
    "tab:budgets_view_v4",
    VALID_BUDGET_TABS,
    "allocation",
    "tab",
    ready,
    BUDGET_TAB_ALIASES,
  );

  // Modal states
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<BudgetItem | null>(null);
  const [dailyModalOpen, setDailyModalOpen] = useState(false);
  const [paydayError, setPaydayError] = useState<string | null>(null);
  const [paydaySavedNotice, setPaydaySavedNotice] = useState<string | null>(null);

  // Queries
  const budgetsQuery = trpc.annualBudgets.list.useQuery(
    { year: targetYear },
    { enabled: ready, placeholderData: keepPreviousData }
  );
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery(undefined, {
    enabled: ready,
  });

  const accountsQuery = trpc.accounts.list.useQuery(undefined, { enabled: ready });
  const categoriesQuery = trpc.categories.list.useQuery(undefined, { enabled: ready });

  // Mutations
  const setPaydayMutation = trpc.budgets.setPaydayDay.useMutation({
    onSuccess: async (_data, vars) => {
      setPaydayError(null);
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.budgets.getCompensationAssumptions.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.transactions.monthlyBreakdown.invalidate(),
        utils.transactions.monthCategories.invalidate(),
        utils.accounts.listWithBalances.invalidate(),
      ]);
      setPaydaySavedNotice(`已更新為每月 ${vars.paydayDay} 號結算`);
      setTimeout(() => setPaydaySavedNotice(null), 3500);
    },
    onError: (err) => {
      setPaydayError(err.message || "更新發薪日失敗，請稍後再試");
    },
  });
  const createMutation = trpc.annualBudgets.create.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.list.invalidate(),
        utils.annualBudgets.cashflowProjection.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      setModalOpen(false);
      setEditingItem(null);
    },
  });

  const updateMutation = trpc.annualBudgets.update.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.list.invalidate(),
        utils.annualBudgets.cashflowProjection.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      setModalOpen(false);
      setEditingItem(null);
    },
  });

  const deleteMutation = trpc.annualBudgets.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.list.invalidate(),
        utils.annualBudgets.cashflowProjection.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
    },
  });

  if (!ready || (budgetsQuery.isLoading && !budgetsQuery.data)) {
    return (
      <>
        <SkeletonBudgetsPage />
      </>
    );
  }

  const budgetItems = (budgetsQuery.data?.items ?? []) as BudgetItem[];
  const currentMonthIdx = budgetsQuery.data?.currentMonthIdx ?? new Date().getMonth() + 1;
  const accounts = (accountsQuery.data ?? []) as ForecastAccount[];
  const categories = categoriesQuery.data ?? [];

  const safeToSpend = budgetsQuery.data?.safeToSpendSummary;
  const majorCategoryEnvelopes = budgetsQuery.data?.majorCategoryEnvelopes ?? [];
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;

  const remainingMonths = safeToSpend?.remainingMonths ?? Math.max(1, 12 - currentMonthIdx + 1);

  const dailyAmortized = safeToSpend?.dailyAmortized;
  const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || (targetYear % 400 === 0);
  const daysInYear = dailyAmortized?.daysInYear ?? (isLeap ? 366 : 365);
  const totalAnnualBudgetMinor = BigInt(safeToSpend?.totalAnnualBudgetMinor || "0");
  const dailyBudgetMinor = dailyAmortized?.dailyBudgetMinor
    ? BigInt(dailyAmortized.dailyBudgetMinor)
    : daysInYear > 0 ? totalAnnualBudgetMinor / BigInt(daysInYear) : 0n;
  const elapsedDays = dailyAmortized?.elapsedDays ?? 0;
  const elapsedAmortizedSpentMinor = dailyAmortized?.elapsedAmortizedSpentMinor
    ? BigInt(dailyAmortized.elapsedAmortizedSpentMinor)
    : dailyBudgetMinor * BigInt(elapsedDays);

  function handleStartAdd() {
    setEditingItem(null);
    setModalOpen(true);
  }

  function handleStartEdit(item: BudgetItem) {
    setEditingItem(item);
    setModalOpen(true);
  }

  async function handleSubmitBudget(data: {
    id?: string;
    year: number;
    name: string;
    icon: string;
    annualAmount: string;
    currency?: string;
    allocationType: "rolling" | "fixed_months";
    fundingSource: "salary" | "bonus" | "stock";
    targetMonths?: string | null;
    accountId?: string | null;
    categoryId?: string | null;
    matchPattern?: string | null;
    note?: string | null;
  }) {
    if (data.id) {
      await updateMutation.mutateAsync({
        id: data.id,
        year: data.year,
        name: data.name,
        icon: data.icon,
        annualAmount: data.annualAmount,
        currency: data.currency,
        allocationType: data.allocationType,
        fundingSource: data.fundingSource,
        targetMonths: data.targetMonths,
        accountId: data.accountId,
        categoryId: data.categoryId,
        matchPattern: data.matchPattern,
        note: data.note,
      });
    } else {
      await createMutation.mutateAsync({
        year: data.year,
        name: data.name,
        icon: data.icon,
        annualAmount: data.annualAmount,
        currency: data.currency,
        allocationType: data.allocationType,
        fundingSource: data.fundingSource,
        targetMonths: data.targetMonths ?? undefined,
        accountId: data.accountId,
        categoryId: data.categoryId,
        matchPattern: data.matchPattern ?? undefined,
        note: data.note ?? undefined,
      });
    }
  }

  return (
    <>
      <div style={{ width: "100%", padding: "20px 4px" }}>
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            flexWrap: "wrap",
            gap: 16,
            marginBottom: 20,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <h1 style={{ fontSize: 24, fontWeight: 800, margin: 0, whiteSpace: "nowrap", flexShrink: 0 }}>
                年度預算與固定開銷管理
              </h1>
              {budgetsQuery.isFetching && !budgetsQuery.isLoading && (
                <InlineFetchingBadge label="切換年度中…" />
              )}
              {/* Year Switcher (pill style matching previous month switcher) */}
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 10,
                  background: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(255, 255, 255, 0.12)",
                  borderRadius: 8,
                  padding: "4px 10px",
                  flexShrink: 0,
                }}
              >
                <button
                  type="button"
                  className="btn ghost"
                  style={{ padding: "2px 8px", fontSize: 13 }}
                  disabled={targetYear <= 2024}
                  onClick={() => setTargetYear((y) => Math.max(2024, y - 1))}
                  aria-label="上一年"
                >
                  ◀
                </button>
                <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 15, whiteSpace: "nowrap" }}>
                  對照年份：{targetYear}
                </span>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ padding: "2px 8px", fontSize: 13 }}
                  onClick={() => setTargetYear((y) => y + 1)}
                  aria-label="下一年"
                >
                  ▶
                </button>
              </div>
              {/* Payday Cutoff Setting */}
              <div
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  background: "rgba(0, 0, 0, 0.35)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                  borderRadius: 8,
                  padding: "4px 10px",
                  flexShrink: 0,
                }}
                title="自 2027 年起（2026-12-25 起算），所有年度預算、月度大類預算與固定開銷皆以此發薪日（含當日）切分月度週期"
              >
                <span className="muted" style={{ fontSize: 12.5, whiteSpace: "nowrap" }}>
                  發薪結算日：
                </span>
                <select
                  aria-label="每月發薪結算日"
                  value={paydayDay}
                  disabled={setPaydayMutation.isPending}
                  onChange={(e) => {
                    const nextDay = Number(e.target.value);
                    if (!Number.isInteger(nextDay) || nextDay < 1 || nextDay > 31 || nextDay === paydayDay) return;
                    setPaydayError(null);
                    setPaydayMutation.mutate({ paydayDay: nextDay });
                  }}
                  style={{
                    padding: "2px 6px",
                    borderRadius: 6,
                    border: "1px solid rgba(56, 189, 248, 0.35)",
                    background: "rgba(15, 23, 42, 0.8)",
                    color: "#7dd3fc",
                    fontFamily: "monospace",
                    fontWeight: 700,
                    fontSize: 13,
                    cursor: setPaydayMutation.isPending ? "wait" : "pointer",
                  }}
                >
                  {Array.from({ length: 31 }, (_, idx) => idx + 1).map((day) => (
                    <option key={day} value={day}>
                      每月 {day} 號
                    </option>
                  ))}
                </select>
                <span className="muted" style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>
                  {paydayDay === 1
                    ? "曆月 1～月底"
                    : `前月 ${paydayDay} 日～當月 ${paydayDay - 1} 日`}
                </span>
                {paydaySavedNotice && (
                  <span style={{ fontSize: 11.5, color: "#34d399", fontWeight: 700, whiteSpace: "nowrap" }}>
                    ✓ {paydaySavedNotice}
                  </span>
                )}
                {paydayError && (
                  <span style={{ fontSize: 11.5, color: "#fca5a5", fontWeight: 700, whiteSpace: "nowrap" }}>
                    {paydayError}
                  </span>
                )}
              </div>
            </div>
            <p style={{ color: "var(--muted)", margin: "6px 0 0", fontSize: 13, maxWidth: 1080 }}>
              扣除已過月份實支與後續已排定之固定開銷，精準掌握<strong>「後續剩下可花」</strong>安全額度；並按<strong>食、衣、住、行、育、樂</strong>六大分類歸納管理 12 個月預算排程。
            </p>
          </div>

          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              className="btn"
              onClick={handleStartAdd}
              style={{ fontSize: 13, padding: "8px 18px", fontWeight: 700 }}
            >
              ＋ 設定固定開銷 / 預算
            </button>
          </div>
        </div>

        {/* Top KPI Safe-to-Spend Dashboard */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 12,
            marginBottom: 20,
          }}
        >
          {/* Card 1: Daily Amortized Living Cost (Hero Card) */}
          <button
            type="button"
            className="ff3-card"
            onClick={() => setDailyModalOpen(true)}
            style={{
              cursor: "pointer",
              textAlign: "left",
              width: "100%",
              color: "inherit",
              border: "1px solid var(--border)",
              padding: "16px 18px",
              borderLeft: "4px solid #f59e0b",
              background: "linear-gradient(135deg, rgba(245, 158, 11, 0.14) 0%, rgba(0,0,0,0.25) 100%)",
              boxShadow: "0 4px 16px rgba(245, 158, 11, 0.08)",
              transition: "transform 0.15s ease",
            }}
            title="點擊查看每日生活成本與各分類每日均攤明細"
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 700 }}>
                <span style={{ color: "#f59e0b" }}>●</span> 每日預期生活成本
              </div>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  background: "rgba(245, 158, 11, 0.25)",
                  color: "#fef3c7",
                  padding: "2px 6px",
                  borderRadius: 4,
                  border: "1px solid rgba(245, 158, 11, 0.4)",
                }}
              >
                看明細
              </span>
            </div>
            <div style={{ fontSize: 22, fontWeight: 900, fontFamily: "monospace", color: "#fbbf24" }}>
              <Amount value={dailyBudgetMinor} currency="TWD" />
              <span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}> / 天</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              今年已過 {elapsedDays} 天 · 累計已花 <span style={{ color: "#38bdf8", fontWeight: 700 }}><Amount value={elapsedAmortizedSpentMinor} currency="TWD" /></span>
            </div>
          </button>

          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              borderLeft: "4px solid #6366f1",
              background: "linear-gradient(135deg, rgba(99,102,241,0.08) 0%, rgba(0,0,0,0.2) 100%)",
            }}
          >
            <div style={{ fontSize: 12, color: "#a5b4fc", fontWeight: 600, marginBottom: 4 }}>
              <span style={{ color: "#818cf8" }}>●</span> 全年度總預算池
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "var(--fg)" }}>
              <Amount value={BigInt(safeToSpend?.totalAnnualBudgetMinor || "0")} currency="TWD" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              固定開銷與日常預算總規模
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              borderLeft: "4px solid #60a5fa",
              background: "linear-gradient(135deg, rgba(96,165,250,0.08) 0%, rgba(0,0,0,0.2) 100%)",
            }}
          >
            <div style={{ fontSize: 12, color: "#60a5fa", fontWeight: 600, marginBottom: 4 }}>
              <span style={{ color: "#60a5fa" }}>●</span>{" "}
              {currentMonthIdx <= 1
                ? "已過月份實支 (尚無)"
                : `已過月份實支 (1~${currentMonthIdx - 1}月)`}
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#60a5fa" }}>
              <Amount value={BigInt(safeToSpend?.pastSpentMinor || "0")} currency="TWD" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              過去月份已入帳之實際總花費
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              borderLeft: "4px solid #f59e0b",
              background: "linear-gradient(135deg, rgba(245,158,11,0.08) 0%, rgba(0,0,0,0.2) 100%)",
            }}
          >
            <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 600, marginBottom: 4 }}>
              <span style={{ color: "#f59e0b" }}>○</span> 後續固定預期支出 ({currentMonthIdx}~12月)
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#fbbf24" }}>
              <Amount value={BigInt(safeToSpend?.futureFixedMinor || "0")} currency="TWD" />
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              已排程管理費、保險、稅金 (先鎖定扣除)
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              borderLeft: "4px solid #10b981",
              background: "linear-gradient(135deg, rgba(16,185,129,0.12) 0%, rgba(0,0,0,0.25) 100%)",
            }}
          >
            <div style={{ fontSize: 12, color: "#34d399", fontWeight: 700, marginBottom: 4 }}>
              <span style={{ color: "#10b981" }}>●</span> 後續剩下可花（自由支配額度）
            </div>
            <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace", color: "#10b981" }}>
              <Amount value={BigInt(safeToSpend?.safeToSpendMinor || "0")} currency="TWD" />
            </div>
            <div style={{ fontSize: 11, color: "#34d399", marginTop: 4 }}>
              扣除已過實支與未來固定開銷後
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "16px 18px",
              borderLeft: "4px solid #38bdf8",
              background: "linear-gradient(135deg, rgba(56,189,248,0.08) 0%, rgba(0,0,0,0.2) 100%)",
            }}
          >
            <div style={{ fontSize: 12, color: "#38bdf8", fontWeight: 600, marginBottom: 4 }}>
              <span style={{ color: "#38bdf8" }}>○</span> 後續平均每月安全可花
            </div>
            <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#38bdf8" }}>
              <Amount value={BigInt(safeToSpend?.monthlySafeToSpendMinor || "0")} currency="TWD" />
              <span style={{ fontSize: 11, fontWeight: 400, color: "var(--muted)" }}> /月</span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
              由後續剩餘 {remainingMonths} 個月平均分攤
            </div>
          </div>
        </div>

        <AnnualTransitionChecklist
          targetYear={targetYear}
          paydayDay={paydayDay}
          onSelectYear={setTargetYear}
          onSelectTab={setActiveTab}
          onOpenAddModal={handleStartAdd}
        />

        {/* View Switcher Tabs (5 Equal-Width Annual Tabs) */}
        <div
          role="tablist"
          aria-label="年度預算管理分頁"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: 10,
            marginBottom: 18,
          }}
        >
          {(
            [
              { id: "allocation", label: "年度預算分配" },
              { id: "envelopes", label: "年度大類預算設定" },
              { id: "matrix", label: `年度固定開銷總表 (${budgetItems.length})` },
              { id: "funds", label: "儲蓄罐 / 專款目標" },
              { id: "stress", label: "10年壓力測試 / FIRE" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`chip${activeTab === tab.id ? " chip-on" : ""}`}
              onClick={() => setActiveTab(tab.id)}
              style={{
                width: "100%",
                fontSize: 14,
                padding: "12px 14px",
                fontWeight: 700,
                borderRadius: 10,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
                whiteSpace: "nowrap",
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Annual 3-Pool Budget Allocation + Sankey Flow */}
        {activeTab === "allocation" && (
          <MajorCategoryBudgetsManager
            targetYear={targetYear}
            onSelectYear={setTargetYear}
            section="allocation"
          />
        )}

        {/* Tab 2: Annual Major Category Envelopes & Dynamic Allocation */}
        {activeTab === "envelopes" && (
          <MajorCategoryBudgetsManager
            targetYear={targetYear}
            onSelectYear={setTargetYear}
            section="categories"
          />
        )}

        {/* Tab 3: Annual Fixed Expense Master Matrix */}
        {activeTab === "matrix" && (
          <MasterBudgetMatrix
            targetYear={targetYear}
            currentMonthIdx={currentMonthIdx}
            budgetItems={budgetItems}
            onStartEdit={handleStartEdit}
            onStartAdd={handleStartAdd}
            onDelete={async (id) => {
              await deleteMutation.mutateAsync({ id });
            }}
            onSettled={() => {
              budgetsQuery.refetch();
            }}
          />
        )}

        {/* Tab 5: Sinking Funds (Piggy Banks) */}
        {activeTab === "funds" && <SinkingFundsPanel />}

        {/* Tab 6: 10-Year Multi-Scenario Stress Test & FIRE Simulator */}
        {activeTab === "stress" && <StressTestFirePanel targetYear={targetYear} />}
      </div>

      {/* Budget Modal Editor (only mount when open so bundle stays lazy) */}
      {modalOpen && (
        <BudgetModal
          isOpen={modalOpen}
          targetYear={targetYear}
          editingItem={editingItem}
          accounts={accounts}
          categories={categories}
          isSubmitting={createMutation.isPending || updateMutation.isPending}
          onClose={() => {
            setModalOpen(false);
            setEditingItem(null);
          }}
          onSubmit={handleSubmitBudget}
          onDelete={async (id) => {
            await deleteMutation.mutateAsync({ id });
          }}
        />
      )}
      {/* Daily Amortized Expense Breakdown Modal */}
      {dailyModalOpen && (
        <DailyAmortizedExpenseModal
          isOpen={dailyModalOpen}
          onClose={() => setDailyModalOpen(false)}
          targetYear={targetYear}
          totalAnnualBudgetMinor={totalAnnualBudgetMinor}
          dailyAmortized={dailyAmortized}
          budgetItems={budgetItems}
          majorCategoryEnvelopes={majorCategoryEnvelopes}
          onStartEdit={(item) => {
            setDailyModalOpen(false);
            handleStartEdit(item);
          }}
        />
      )}
    </>
  );
}
