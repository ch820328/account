"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SkeletonReportsPage, SkeletonTabPanel } from "@/components/Skeleton";
import { Tabs } from "@/components/ui/Tabs";
import { useSession } from "@/lib/auth-client";
import { formatAccountingMonthRange, formatAccountingYearRange, todayAccountingYearMonth } from "@/lib/labels";
import { trpc } from "@/lib/trpc";
import { usePersistentTab } from "@/lib/use-persistent-tab";

const MonthlyReconciliationTab = dynamic(
  () => import("@/components/reports/MonthlyReconciliationTab").then((m) => m.MonthlyReconciliationTab),
  { loading: () => <SkeletonTabPanel rows={6} chartHeight={180} /> },
);
const AnnualReportTab = dynamic(
  () => import("@/components/reports/AnnualReportTab").then((m) => m.AnnualReportTab),
  { loading: () => <SkeletonTabPanel rows={6} chartHeight={220} /> },
);
const AuditPanel = dynamic(
  () => import("@/components/reports/AuditPanel").then((m) => m.AuditPanel),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={120} /> },
);

const VALID_REPORT_TABS = ["monthly", "annual", "audit"] as const;
type ReportTab = (typeof VALID_REPORT_TABS)[number];

export default function ReportsPage() {
  const { data: session, isPending } = useSession();
  const router = useRouter();

  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery(undefined, {
    enabled: !!session?.user,
  });
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;
  const currentMonthKey = useMemo(() => todayAccountingYearMonth(paydayDay), [paydayDay]);
  const currentYear = useMemo(() => Number(currentMonthKey.slice(0, 4)) || new Date().getFullYear(), [currentMonthKey]);
  const manualMonthRef = useRef(false);
  const [reportTab, setReportTab] = usePersistentTab<ReportTab>(
    "tab:reports_view_v1",
    VALID_REPORT_TABS,
    "monthly",
  );
  const [selectedMonth, setSelectedMonth] = useState<string>(currentMonthKey);
  const [targetYear, setTargetYear] = useState<number>(currentYear);

  useEffect(() => {
    if (!manualMonthRef.current && assumptionsQuery.data?.paydayDay !== undefined) {
      setSelectedMonth(currentMonthKey);
      setTargetYear(currentYear);
    }
  }, [assumptionsQuery.data?.paydayDay, currentMonthKey, currentYear]);

  const handleSelectMonth = (m: string) => {
    manualMonthRef.current = true;
    setSelectedMonth(m);
    const y = Number(m.slice(0, 4));
    if (Number.isFinite(y) && y !== targetYear) setTargetYear(y);
  };

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  const annualBreakdownQuery = trpc.transactions.annualBreakdown.useQuery(
    { year: targetYear },
    { enabled: !!session?.user },
  );

  if (isPending || !session?.user || (annualBreakdownQuery.isLoading && !annualBreakdownQuery.data)) {
    return <SkeletonReportsPage />;
  }

  const base = annualBreakdownQuery.data?.baseCurrency ?? "TWD";

  return (
    <div className="container" style={{ paddingBottom: 60 }}>
      {/* Header & Year Navigation Toolbar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 16,
          marginBottom: 20,
          padding: "16px 20px",
          background: "rgba(255, 255, 255, 0.03)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>
              {reportTab === "monthly"
                ? `${selectedMonth} 月度對帳報表`
                : reportTab === "audit"
                ? "帳務異常與疑似重複查帳"
                : `${targetYear} 年度財務決算與資產報告`}
            </h1>
          </div>
          <div style={{ fontSize: 13, color: "var(--muted)", marginTop: 4 }}>
            {reportTab === "monthly"
              ? `週期 ${formatAccountingMonthRange(selectedMonth, paydayDay)} · 單月收支核對、帳戶／信用卡帳單小計、預算實支對照與即時單筆交易編輯（基準幣別：${base}）`
              : reportTab === "audit"
              ? "自動掃描同分類、同金額且短期內重複發生的支出群組，協助揪出跨帳戶重複記帳或重複扣款"
              : `週期 ${formatAccountingYearRange(targetYear, paydayDay)} · 全年度收支總覽、12 個月現金流軌跡、資金結構分項與各大分類決算排行（基準幣別：${base}）`}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {reportTab === "annual" && (
            <>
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
                  onClick={() => setTargetYear((y) => y - 1)}
                  style={{ padding: "4px 8px", fontSize: 12 }}
                  title="前一年"
                >
                  ◀
                </button>
                <span
                  style={{
                    fontSize: 14,
                    fontWeight: 700,
                    fontFamily: "monospace",
                    padding: "4px 10px",
                    color: "#38bdf8",
                    letterSpacing: "0.5px",
                  }}
                >
                  {targetYear} 年度
                </span>
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setTargetYear((y) => y + 1)}
                  style={{ padding: "4px 8px", fontSize: 12 }}
                  title="後一年"
                >
                  ▶
                </button>
              </div>

              {targetYear !== currentYear && (
                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setTargetYear(currentYear)}
                  style={{ fontSize: 12, padding: "5px 10px", color: "var(--accent)" }}
                >
                  回到今年 ({currentYear})
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => setReportTab("audit")}
            className="btn ghost"
            style={{
              fontSize: 12,
              padding: "6px 12px",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              background: reportTab === "audit" ? "rgba(245, 158, 11, 0.16)" : "rgba(255, 255, 255, 0.05)",
              borderColor: reportTab === "audit" ? "rgba(245, 158, 11, 0.45)" : undefined,
              color: reportTab === "audit" ? "#fde68a" : undefined,
            }}
          >
            <span>疑似重複查帳</span>
          </button>

          <Link
            href="/budgets"
            className="btn ghost"
            style={{
              fontSize: 12,
              padding: "6px 12px",
              textDecoration: "none",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              background: "rgba(255, 255, 255, 0.05)",
            }}
          >
            <span>年度預算管理</span>
          </Link>
        </div>
      </div>

      {/* Report Mode Tabs: Monthly Reconciliation vs Annual Report vs Duplicate Audit */}
      <Tabs
        ariaLabel="報表與查帳模式切換"
        value={reportTab}
        onChange={setReportTab}
        options={[
          { id: "monthly", label: "月度對帳報表（單筆編輯與對帳）", accent: "blue" },
          { id: "annual", label: `${targetYear} 年度財務決算報告`, accent: "indigo" },
          { id: "audit", label: "疑似重複查帳", accent: "amber" },
        ]}
      />

      {reportTab === "monthly" ? (
        <MonthlyReconciliationTab
          selectedMonth={selectedMonth}
          onChangeMonth={handleSelectMonth}
          baseCurrency={base}
          paydayDay={paydayDay}
        />
      ) : reportTab === "audit" ? (
        <AuditPanel embedded />
      ) : (
        <AnnualReportTab
          targetYear={targetYear}
          base={base}
          breakdown={annualBreakdownQuery.data}
          onSwitchToMonthlyMonth={(m) => {
            handleSelectMonth(m);
            setReportTab("monthly");
          }}
        />
      )}
    </div>
  );
}
