"use client";

import { useState } from "react";
import Link from "next/link";
import { trpc } from "@/lib/trpc";

interface AnnualTransitionChecklistProps {
  targetYear: number;
  paydayDay: number;
  onSelectYear: (year: number) => void;
  onSelectTab: (tab: "allocation" | "categories" | "matrix" | "funds" | "stress") => void;
  onOpenAddModal: () => void;
}

const STORAGE_KEY = "acc:budgets:checklist-collapsed:v1";

export function AnnualTransitionChecklist({
  targetYear,
  paydayDay,
  onSelectYear,
  onSelectTab,
  onOpenAddModal,
}: AnnualTransitionChecklistProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [copyNotice, setCopyNotice] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const readinessQuery = trpc.annualBudgets.yearReadiness.useQuery(
    { targetYear },
    { staleTime: 30_000 },
  );

  const copyMutation = trpc.annualBudgets.copyFromPriorYear.useMutation({
    onSuccess: async (res, vars) => {
      setCopyError(null);
      setCopyNotice(
        `已從 ${vars.fromYear} 複製 ${res.copiedCategoryCount} 筆大類預算、${res.copiedAnnualCount} 項年度固定開銷至 ${vars.toYear} 年`,
      );
      await Promise.all([
        utils.annualBudgets.yearReadiness.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
    },
    onError: (err) => {
      setCopyNotice(null);
      setCopyError(err.message || "複製年度預算失敗");
    },
  });

  const data = readinessQuery.data;
  if (!data) return null;

  const hasCategories = data.categoryBudgetCount > 0;
  const hasAnnuals = data.effectiveAnnualBudgetCount > 0;
  const hasPrevCategories = data.prevCategoryBudgetCount > 0;
  const hasPrevAnnuals = data.prevAnnualBudgetCount > 0;
  const canCopyAllFromPrev = (!hasCategories && hasPrevCategories) || (!hasAnnuals && hasPrevAnnuals);
  const isYearEndSeason = data.taipeiMonth >= 11;
  const nextYearNeedsPrep =
    isYearEndSeason &&
    targetYear <= data.taipeiYear &&
    (data.nextCategoryBudgetCount === 0 || data.nextEffectiveAnnualBudgetCount === 0);
  const allTargetYearReady = hasCategories && hasAnnuals;

  function toggleCollapsed(next: boolean) {
    setCollapsed(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors in restricted environments
    }
  }

  if (collapsed && allTargetYearReady && !nextYearNeedsPrep) {
    return (
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
        <button
          type="button"
          className="btn ghost"
          onClick={() => toggleCollapsed(false)}
          style={{
            fontSize: 12,
            padding: "4px 10px",
            borderRadius: 999,
            border: "1px solid rgba(16, 185, 129, 0.28)",
            color: "#6ee7b7",
          }}
        >
          ✓ {targetYear} 年度切換檢查清單（已備妥） · 展開
        </button>
      </div>
    );
  }

  if (collapsed) {
    return (
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: "#fbbf24" }}>
          ⚠ {targetYear} 年度切換尚有項目未完成設定
        </span>
        <button
          type="button"
          className="btn ghost"
          onClick={() => toggleCollapsed(false)}
          style={{ fontSize: 12, padding: "4px 10px" }}
        >
          展開年度檢查清單
        </button>
      </div>
    );
  }

  const cycleLabel =
    paydayDay === 1
      ? "每月 1 日～月底（曆月制）"
      : `前月 ${paydayDay} 日～當月 ${paydayDay - 1} 日（發薪週期制）`;

  return (
    <div
      className="ff3-card"
      style={{
        marginBottom: 18,
        padding: "14px 18px",
        borderLeft: `4px solid ${allTargetYearReady ? "#10b981" : "#f59e0b"}`,
        background: allTargetYearReady
          ? "linear-gradient(135deg, rgba(16,185,129,0.08) 0%, rgba(15,23,42,0.55) 100%)"
          : "linear-gradient(135deg, rgba(245,158,11,0.10) 0%, rgba(15,23,42,0.55) 100%)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontSize: 14, fontWeight: 800, color: "var(--fg)" }}>
            📋 {targetYear} 年度啟用／切換檢查清單
          </span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "2px 8px",
              borderRadius: 999,
              background: allTargetYearReady ? "rgba(16,185,129,0.2)" : "rgba(245,158,11,0.2)",
              color: allTargetYearReady ? "#6ee7b7" : "#fde68a",
              border: `1px solid ${allTargetYearReady ? "rgba(16,185,129,0.35)" : "rgba(245,158,11,0.35)"}`,
            }}
          >
            {allTargetYearReady ? "✓ 基礎預算已備妥" : "尚缺明年度設定"}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {canCopyAllFromPrev && (
            <button
              type="button"
              className="btn"
              disabled={copyMutation.isPending}
              onClick={() => {
                setCopyNotice(null);
                copyMutation.mutate({
                  fromYear: data.prevYear,
                  toYear: targetYear,
                  includeCategoryBudgets: !hasCategories && hasPrevCategories,
                  includeAnnualBudgets: !hasAnnuals && hasPrevAnnuals,
                });
              }}
              style={{ fontSize: 12, padding: "5px 12px", fontWeight: 700 }}
            >
              {copyMutation.isPending
                ? "複製中…"
                : `一鍵從 ${data.prevYear} 複製到 ${targetYear}`}
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            onClick={() => toggleCollapsed(true)}
            style={{ fontSize: 12, padding: "4px 10px" }}
          >
            收合
          </button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 10,
        }}
      >
        {/* Step 1: Payday Boundary */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0,0,0,0.25)",
            border: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: "#7dd3fc", marginBottom: 4 }}>
            ✓ 1. 發薪結算基準日
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.5 }}>
            目前設為每月 <strong style={{ color: "var(--fg)" }}>{paydayDay}</strong> 號（{cycleLabel}）
          </div>
        </div>

        {/* Step 2: Category Budgets */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0,0,0,0.25)",
            border: `1px solid ${hasCategories ? "rgba(16,185,129,0.25)" : "rgba(245,158,11,0.35)"}`,
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: hasCategories ? "#6ee7b7" : "#fbbf24",
              marginBottom: 4,
            }}
          >
            {hasCategories ? "✓" : "○"} 2. 大類滾動預算（category_budgets）
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
            {hasCategories
              ? `${targetYear} 年已設定 ${data.categoryBudgetCount} 個子分類預算`
              : `${targetYear} 年尚未設定任何大類子分類預算`}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn ghost"
              onClick={() => onSelectTab("categories")}
              style={{ fontSize: 11.5, padding: "3px 8px" }}
            >
              {hasCategories ? "微調大類預算" : "前往設定"}
            </button>
            {!hasCategories && hasPrevCategories && (
              <button
                type="button"
                className="btn"
                disabled={copyMutation.isPending}
                onClick={() =>
                  copyMutation.mutate({
                    fromYear: data.prevYear,
                    toYear: targetYear,
                    includeCategoryBudgets: true,
                    includeAnnualBudgets: false,
                  })
                }
                style={{ fontSize: 11.5, padding: "3px 8px" }}
              >
                複製 {data.prevYear} ({data.prevCategoryBudgetCount})
              </button>
            )}
          </div>
        </div>

        {/* Step 3: Annual Fixed Budgets */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0,0,0,0.25)",
            border: `1px solid ${hasAnnuals ? "rgba(16,185,129,0.25)" : "rgba(245,158,11,0.35)"}`,
          }}
        >
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              color: hasAnnuals ? "#6ee7b7" : "#fbbf24",
              marginBottom: 4,
            }}
          >
            {hasAnnuals ? "✓" : "○"} 3. 年度固定開銷（annual_budgets）
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
            {hasAnnuals
              ? data.inheritedAnnualBudgetCount > 0
                ? `${targetYear} 年共 ${data.effectiveAnnualBudgetCount} 項生效（含 ${data.inheritedAnnualBudgetCount} 項自動沿用前期）`
                : `${targetYear} 年已排定 ${data.annualBudgetCount} 項固定／專款開銷`
              : `${targetYear} 年尚未建立任何年度固定開銷項目`}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn ghost"
              onClick={() => (hasAnnuals ? onSelectTab("matrix") : onOpenAddModal())}
              style={{ fontSize: 11.5, padding: "3px 8px" }}
            >
              {hasAnnuals ? "檢視固定總表" : "＋ 新增項目"}
            </button>
            {!hasAnnuals && hasPrevAnnuals && (
              <button
                type="button"
                className="btn"
                disabled={copyMutation.isPending}
                onClick={() =>
                  copyMutation.mutate({
                    fromYear: data.prevYear,
                    toYear: targetYear,
                    includeCategoryBudgets: false,
                    includeAnnualBudgets: true,
                  })
                }
                style={{ fontSize: 11.5, padding: "3px 8px" }}
              >
                複製 {data.prevYear} ({data.prevAnnualBudgetCount})
              </button>
            )}
          </div>
        </div>

        {/* Step 4: Year-end Next-Year Check & Payroll/Tax Alignment */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(0,0,0,0.25)",
            border: "1px solid rgba(255,255,255,0.08)",
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 700, color: "#c4b5fd", marginBottom: 4 }}>
            {nextYearNeedsPrep ? "📅" : "✓"} 4. 薪資假設與次年度預備
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
            {isYearEndSeason && targetYear <= data.taipeiYear
              ? `${data.nextYear} 年：大類 ${data.nextCategoryBudgetCount} 筆 / 固定 ${data.nextEffectiveAnnualBudgetCount} 項`
              : `${data.nextYear} 年預備：大類 ${data.nextCategoryBudgetCount} 筆 / 固定 ${data.nextEffectiveAnnualBudgetCount} 項`}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Link
              href="/payroll"
              style={{ fontSize: 11.5, color: "#a5b4fc", textDecoration: "underline" }}
            >
              核對薪資與 RSU 假設 →
            </Link>
            {nextYearNeedsPrep && (
              <button
                type="button"
                className="btn ghost"
                onClick={() => onSelectYear(data.nextYear)}
                style={{ fontSize: 11.5, padding: "2px 8px" }}
              >
                切換至 {data.nextYear} 年
              </button>
            )}
          </div>
        </div>
      </div>

      {(copyNotice || copyError) && (
        <div
          style={{
            marginTop: 10,
            fontSize: 12,
            fontWeight: 600,
            color: copyError ? "#fca5a5" : "#6ee7b7",
          }}
        >
          {copyError ? `⚠ ${copyError}` : `✓ ${copyNotice}`}
        </div>
      )}
    </div>
  );
}
