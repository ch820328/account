"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { keepPreviousData } from "@tanstack/react-query";
import {
  calculateTaiwanTax,
  createDefaultDeductionConfig,
  createDefaultOtherTaxesConfig,
  inferMemberRelation,
  normalizeBirthDate,
  normalizeBirthYear,
  normalizeDeductionConfig,
  resolveTaxRulesForYear,
  TAX_MEMBER_RELATION_LABELS,
  type TaiwanOtherTaxesConfig,
  type TaiwanTaxDeductionConfig,
  type TaiwanTaxRuleSet,
  type TaxMemberRelation,
} from "@acc/core/tax";
import { trpc } from "@/lib/trpc";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { fmt, minorToTwdStr, twdStrToMinor } from "@/lib/format";
import { InlineFetchingBadge, SkeletonBudgetsPage, SkeletonTabPanel } from "@/components/Skeleton";
import { niceToast } from "@/lib/confirm";
import { WaterfallHoverRow } from "@/components/tax/TaxHoverComponents";

const PropertyAndVehicleTaxPanel = dynamic(
  () => import("@/components/tax/PropertyAndVehicleTaxPanel").then((m) => m.PropertyAndVehicleTaxPanel),
  { loading: () => <SkeletonTabPanel rows={4} chartHeight={0} /> },
);
const TaxRulesEditorPanel = dynamic(
  () => import("@/components/tax/TaxRulesEditorPanel").then((m) => m.TaxRulesEditorPanel),
  { loading: () => <SkeletonTabPanel rows={3} chartHeight={0} /> },
);
const TaxMultiYearTable = dynamic(
  () => import("@/components/tax/TaxMultiYearTable").then((m) => m.TaxMultiYearTable),
  { loading: () => <SkeletonTabPanel rows={4} chartHeight={0} /> },
);
const TaxDeductionsSection = dynamic(
  () => import("@/components/tax/TaxDeductionsSection").then((m) => m.TaxDeductionsSection),
  { loading: () => <SkeletonTabPanel rows={5} chartHeight={0} /> },
);
const TaiwanAdvancedTaxPanel = dynamic(
  () => import("@/components/tax/TaiwanAdvancedTaxPanel").then((m) => m.TaiwanAdvancedTaxPanel),
  { loading: () => <SkeletonTabPanel rows={3} chartHeight={0} /> },
);
const TaxResultDashboard = dynamic(
  () => import("@/components/tax/TaxResultDashboard").then((m) => m.TaxResultDashboard),
  { loading: () => <SkeletonTabPanel rows={3} chartHeight={160} /> },
);


export default function TaxCalculatorPage() {
  const { ready } = useAuthGuard();
  const utils = trpc.useUtils();
  const currentYear = new Date().getFullYear();

  const [targetYear, setTargetYear] = useState<number>(Math.max(2027, currentYear));
  const [activeTaxTab, setActiveTaxTab] = useState<"income" | "property" | "vehicle">("income");
  const [showPayrollLines, setShowPayrollLines] = useState(false);
  const [showRsuDetails, setShowRsuDetails] = useState(false);
  const [showAdvancedSpecial, setShowAdvancedSpecial] = useState(false);
  const [showRulesEditor, setShowRulesEditor] = useState(false);

  const workspaceQuery = trpc.annualBudgets.getTaxWorkspace.useQuery(
    { year: targetYear },
    { enabled: ready, placeholderData: keepPreviousData, refetchOnWindowFocus: false },
  );

  const data = workspaceQuery.data;
  const currency = data?.currency || "TWD";
  const taxEstimate = data?.taxEstimate;
  const compensation = data?.compensation;
  const taxRuleVersions = data?.taxRuleVersions;
  const mortgageBreakdown = data?.mortgageBreakdown;
  const multiYearForecast = useMemo(() => data?.multiYearForecast ?? [], [data?.multiYearForecast]);
  const linkedTaxBudgets = data?.linkedTaxBudgets;
  const scheduledExpenses = useMemo(() => data?.scheduledExpenses ?? [], [data?.scheduledExpenses]);
  const scheduledExpenseAmountById = useMemo(
    () => data?.scheduledExpenseAmountById ?? {},
    [data?.scheduledExpenseAmountById],
  );
  const scheduledExpenseById = useMemo(
    () => new Map(scheduledExpenses.map((s) => [s.id, s])),
    [scheduledExpenses],
  );
  const insuranceScheduleOpts = useMemo(
    () => scheduledExpenses.filter((s) => s.isPersonalInsurance),
    [scheduledExpenses],
  );
  const otherScheduleOpts = useMemo(
    () => scheduledExpenses.filter((s) => !s.isPersonalInsurance),
    [scheduledExpenses],
  );

  // Editable form state synced from saved taxEstimate (neutral defaults before DB hydration)
  const [marriedFilingJointly, setMarriedFilingJointly] = useState<boolean>(false);
  const [spouseSalaryStr, setSpouseSalaryStr] = useState<string>("0");
  const [dependentsCount, setDependentsCount] = useState<number>(1);
  const [elderlyDependentsCount, setElderlyDependentsCount] = useState<number>(0);
  const [youngChildrenCount, setYoungChildrenCount] = useState<number>(0);
  const [installmentCount, setInstallmentCount] = useState<number>(1);
  const [otherIncomeStr, setOtherIncomeStr] = useState<string>("0");
  const [deductionConfig, setDeductionConfig] = useState<TaiwanTaxDeductionConfig>(() =>
    createDefaultDeductionConfig(1, false, 0),
  );
  const [isDirty, setIsDirty] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const lastHydratedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!taxEstimate) return;
    const hydrateKey = `${taxEstimate.year}_${taxEstimate.updatedAt ? new Date(taxEstimate.updatedAt).getTime() : "none"}`;
    if (lastHydratedKeyRef.current === hydrateKey) return;
    lastHydratedKeyRef.current = hydrateKey;

    setMarriedFilingJointly(taxEstimate.marriedFilingJointly);
    setSpouseSalaryStr(minorToTwdStr(taxEstimate.spouseSalaryMinor ?? 0n));
    setDependentsCount(taxEstimate.dependentsCount);
    setElderlyDependentsCount(taxEstimate.elderlyDependentsCount);
    setYoungChildrenCount(taxEstimate.youngChildrenCount);
    setInstallmentCount(taxEstimate.installmentCount);
    setOtherIncomeStr(minorToTwdStr(taxEstimate.otherIncomeMinor));
    const norm = normalizeDeductionConfig(
      taxEstimate.deductionConfig,
      taxEstimate.dependentsCount,
      taxEstimate.marriedFilingJointly,
      taxEstimate.youngChildrenCount,
    );
    setDeductionConfig(norm);
    if (norm.disabilityCount > 0 || norm.longTermCareCount > 0 || norm.educationTuitionCount > 0) {
      setShowAdvancedSpecial(true);
    }
    setIsDirty(false);
  }, [taxEstimate?.year, taxEstimate?.updatedAt, taxEstimate]);

  const markDirty = () => setIsDirty(true);

  const updateDeduction = (patch: Partial<TaiwanTaxDeductionConfig>) => {
    setDeductionConfig((prev) => ({ ...prev, ...patch }));
    markDirty();
  };

  const updateInsMember = (
    idx: number,
    patch: Partial<{
      label: string;
      relation: TaxMemberRelation;
      birthDate: string | null;
      birthYear: number | null;
      commercialTwd: number;
      linkedBudgetIds: string[];
    }>,
  ) => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    }));
    markDirty();
  };

  const linkScheduleToMember = (idx: number, budgetId: string) => {
    if (!budgetId) return;
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m, i) => {
        if (i !== idx) return m;
        const cur = m.linkedBudgetIds ?? [];
        if (cur.includes(budgetId)) return m;
        return { ...m, linkedBudgetIds: [...cur, budgetId] };
      }),
    }));
    markDirty();
  };

  const unlinkScheduleFromMember = (idx: number, budgetId: string) => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m, i) => {
        if (i !== idx) return m;
        return {
          ...m,
          linkedBudgetIds: (m.linkedBudgetIds ?? []).filter((id) => id !== budgetId),
        };
      }),
    }));
    markDirty();
  };

  const resizeHouseholdMembers = (nextCount: number, isMarried: boolean) => {
    const minCount = isMarried ? 2 : 1;
    const targetCount = Math.max(minCount, Math.min(15, nextCount));
    setDependentsCount(targetCount);
    setDeductionConfig((prev) => {
      let list = [...prev.insuranceMembers];
      // Ensure self exists at index 0
      const selfIdx = list.findIndex((m) => inferMemberRelation(m) === "self");
      if (selfIdx === -1) {
        list.unshift({
          id: "self",
          label: "本人",
          relation: "self",
          birthDate: null,
          birthYear: null,
          commercialTwd: 0,
          linkedBudgetIds: [],
        });
      } else if (selfIdx > 0) {
        const [selfItem] = list.splice(selfIdx, 1);
        list.unshift(selfItem!);
      }

      // Sync spouse based on marriedFilingJointly
      const spouseIdx = list.findIndex((m) => inferMemberRelation(m) === "spouse");
      if (isMarried && spouseIdx === -1) {
        list.splice(1, 0, {
          id: "spouse",
          label: "配偶",
          relation: "spouse",
          birthDate: null,
          birthYear: null,
          commercialTwd: 0,
          linkedBudgetIds: [],
        });
      } else if (!isMarried && spouseIdx !== -1) {
        list.splice(spouseIdx, 1);
      }

      // Grow or shrink to match targetCount
      while (list.length < targetCount) {
        const idx = list.length + 1;
        list.push({
          id: `dep_${Date.now()}_${idx}`,
          label: `眷屬 ${idx - minCount}`,
          relation: "parent",
          birthDate: null,
          birthYear: null,
          commercialTwd: 0,
          linkedBudgetIds: [],
        });
      }
      if (list.length > targetCount) {
        list = list.slice(0, targetCount);
      }
      return { ...prev, insuranceMembers: list };
    });
    markDirty();
  };

  const removeInsMember = (idx: number) => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.filter((_, i) => i !== idx),
    }));
    markDirty();
  };

  const fillAllInsuranceMax = () => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m) => {
        const linkedTwd = (m.linkedBudgetIds ?? []).reduce((sum, id) => {
          const amt = scheduledExpenseAmountById[id];
          return sum + (amt ? Math.round(Number(amt) / 100) : 0);
        }, 0);
        return { ...m, commercialTwd: Math.max(0, 24_000 - linkedTwd) };
      }),
    }));
    markDirty();
  };

  const minMembers = marriedFilingJointly ? 2 : 1;
  const clampedDependents = Math.max(minMembers, dependentsCount);
  const clampedElderly = Math.min(clampedDependents, Math.max(0, elderlyDependentsCount));

  const syncMembersToHousehold = () => {
    const fresh = createDefaultDeductionConfig(clampedDependents, marriedFilingJointly, youngChildrenCount);
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: fresh.insuranceMembers.map((m, idx) => ({
        ...m,
        label: prev.insuranceMembers[idx]?.label || m.label,
        relation: prev.insuranceMembers[idx]?.relation ?? m.relation,
        birthDate: prev.insuranceMembers[idx]?.birthDate ?? null,
        birthYear: prev.insuranceMembers[idx]?.birthYear ?? null,
        commercialTwd: prev.insuranceMembers[idx]?.commercialTwd ?? 0,
        linkedBudgetIds: prev.insuranceMembers[idx]?.linkedBudgetIds ?? [],
      })),
    }));
    markDirty();
  };

  const rules = useMemo(
    () => resolveTaxRulesForYear(targetYear, taxRuleVersions),
    [targetYear, taxRuleVersions],
  );

  const liveGrossMinor = compensation?.annualPayrollGrossMinor ?? 0n;
  const liveTaxExemptMinor =
    compensation?.annualTaxExemptPayrollMinor ?? compensation?.annualPensionSelfMinor ?? 0n;
  const effectiveGrossMinor =
    liveGrossMinor > liveTaxExemptMinor ? liveGrossMinor - liveTaxExemptMinor : liveGrossMinor;
  const effectiveBonusMinor = compensation?.annualBonusMinor ?? 0n;
  const effectiveRsuMinor = compensation?.annualRsuTaxableMinor ?? 0n;
  const effectiveWithheldMinor = compensation?.annualWithheldTaxMinor ?? 0n;
  const effectiveOtherMinor = twdStrToMinor(otherIncomeStr);
  const effectiveSpouseSalaryMinor = marriedFilingJointly ? twdStrToMinor(spouseSalaryStr) : 0n;
  const effectiveSpouseHasSalary = effectiveSpouseSalaryMinor > 0n;
  const effectiveStartMonth = installmentCount <= 1 ? 5 : 6;

  const liveMortgageInterestMinor =
    mortgageBreakdown?.totalMinor ?? taxEstimate?.liveMortgageInterestMinor ?? 0n;
  const liveHealthInsMinor =
    compensation?.annualHealthInsMinor ?? taxEstimate?.liveHealthInsMinor ?? 0n;
  const liveLaborInsMinor =
    compensation?.annualLaborInsMinor ?? taxEstimate?.liveLaborInsMinor ?? 0n;

  const totalPreExemptIncomeMinor =
    liveGrossMinor +
    effectiveBonusMinor +
    effectiveRsuMinor +
    effectiveSpouseSalaryMinor +
    effectiveOtherMinor;

  const taxExemptPayrollLines = useMemo(() => {
    const lines = compensation?.payrollLinesBreakdown ?? [];
    const explicit = lines.filter((l) => l.taxExempt);
    if (explicit.length > 0) return explicit;
    return lines.filter(
      (l) => l.kind === "deduction" && (l.name.includes("自提") || l.name.includes("退休金")),
    );
  }, [compensation?.payrollLinesBreakdown]);

  const liveCalc = useMemo(() => {
    return calculateTaiwanTax({
      incomeYear: targetYear,
      ruleVersions: taxRuleVersions,
      grossIncomeMinor: effectiveGrossMinor,
      bonusIncomeMinor: effectiveBonusMinor,
      stockGsuIncomeMinor: effectiveRsuMinor,
      otherIncomeMinor: effectiveOtherMinor,
      dependentsCount: clampedDependents,
      elderlyDependentsCount: clampedElderly,
      marriedFilingJointly,
      spouseHasSalary: effectiveSpouseHasSalary,
      spouseSalaryMinor: effectiveSpouseSalaryMinor,
      youngChildrenCount,
      withheldTaxMinor: effectiveWithheldMinor,
      installmentCount,
      installmentStartMonth: effectiveStartMonth,
      deductionConfig,
      liveMortgageInterestMinor,
      liveHealthInsMinor,
      liveLaborInsMinor,
      linkedBudgetAmountById: scheduledExpenseAmountById,
    });
  }, [
    targetYear,
    taxRuleVersions,
    effectiveGrossMinor,
    effectiveBonusMinor,
    effectiveRsuMinor,
    effectiveOtherMinor,
    clampedDependents,
    clampedElderly,
    marriedFilingJointly,
    effectiveSpouseHasSalary,
    effectiveSpouseSalaryMinor,
    youngChildrenCount,
    effectiveWithheldMinor,
    installmentCount,
    effectiveStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    scheduledExpenseAmountById,
  ]);

  const multiYearTaxRows = useMemo(() => {
    return multiYearForecast.map((row) => {
      const rowTaxExempt = row.annualTaxExemptPayrollMinor ?? liveTaxExemptMinor;
      const rowGross =
        row.annualPayrollGrossMinor > rowTaxExempt
          ? row.annualPayrollGrossMinor - rowTaxExempt
          : row.annualPayrollGrossMinor;
      const rowRsuMinor = row.annualRsuTaxableMinor ?? row.annualRsuMinor;
      const rowHealthIns = row.annualHealthInsMinor ?? liveHealthInsMinor;
      const rowLaborIns = row.annualLaborInsMinor ?? liveLaborInsMinor;
      const rowMortgageInterest = row.annualMortgageInterestMinor ?? liveMortgageInterestMinor;
      const calc = calculateTaiwanTax({
        incomeYear: row.year,
        ruleVersions: taxRuleVersions,
        grossIncomeMinor: rowGross,
        bonusIncomeMinor: row.annualBonusMinor,
        stockGsuIncomeMinor: rowRsuMinor,
        otherIncomeMinor: effectiveOtherMinor,
        dependentsCount: clampedDependents,
        elderlyDependentsCount: clampedElderly,
        marriedFilingJointly,
        spouseHasSalary: effectiveSpouseHasSalary,
        spouseSalaryMinor: effectiveSpouseSalaryMinor,
        youngChildrenCount,
        withheldTaxMinor: row.annualWithheldTaxMinor,
        installmentCount,
        installmentStartMonth: effectiveStartMonth,
        deductionConfig,
        liveMortgageInterestMinor: rowMortgageInterest,
        liveHealthInsMinor: rowHealthIns,
        liveLaborInsMinor: rowLaborIns,
        linkedBudgetAmountById: scheduledExpenseAmountById,
      });
      return { row, calc, rowGross, rowRsuMinor };
    });
  }, [
    multiYearForecast,
    taxRuleVersions,
    liveTaxExemptMinor,
    effectiveOtherMinor,
    clampedDependents,
    clampedElderly,
    marriedFilingJointly,
    effectiveSpouseHasSalary,
    effectiveSpouseSalaryMinor,
    youngChildrenCount,
    installmentCount,
    effectiveStartMonth,
    deductionConfig,
    liveMortgageInterestMinor,
    liveHealthInsMinor,
    liveLaborInsMinor,
    scheduledExpenseAmountById,
  ]);

  // Bracket distance helper for right-hand actionable insights
  const bracketInfo = useMemo(() => {
    const netTwd = Math.round(Number(liveCalc.netTaxableIncomeMinor) / 100);
    const brackets = liveCalc.ruleSet.brackets;
    let currentIdx = brackets.length - 1;
    for (let i = 0; i < brackets.length; i += 1) {
      const b = brackets[i]!;
      if (b.maxNetTwd === null || netTwd <= b.maxNetTwd) {
        currentIdx = i;
        break;
      }
    }
    const cur = brackets[currentIdx]!;
    const prev = currentIdx > 0 ? brackets[currentIdx - 1]! : null;
    const next = currentIdx < brackets.length - 1 ? brackets[currentIdx + 1]! : null;
    const prevMax = prev?.maxNetTwd ?? 0;
    const toDropBracket = prev ? Math.max(0, netTwd - prevMax) : 0;
    const toNextBracket = cur.maxNetTwd !== null ? Math.max(0, cur.maxNetTwd - netTwd) : null;
    return { currentIdx, cur, prev, next, netTwd, toDropBracket, toNextBracket };
  }, [liveCalc]);

  const saveMutation = trpc.annualBudgets.saveTaxEstimate.useMutation({
    onSuccess: async () => {
      setIsDirty(false);
      await Promise.all([
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.annualBudgets.getTaxEstimate.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      setActionMsg("已儲存設定並同步更新預算管理中的動態所得稅項目");
      setTimeout(() => setActionMsg(null), 3500);
    },
    onError: (err) => {
      void niceToast(`儲存稅務設定失敗：${err.message}`, "error");
    },
  });

  const applyBudgetMutation = trpc.annualBudgets.applyTaxToCashflow.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
      ]);
      setActionMsg(
        installmentCount <= 1
          ? `已寫入「${rules.filingYear} 年預算 · 綜合所得稅（${targetYear}年度所得）」（${rules.filingYear}/05 繳納）`
          : `已寫入「${rules.filingYear} 年預算 · 綜合所得稅（${targetYear}年度所得）」（${rules.filingYear}/06 起分${installmentCount}期）`,
      );
      setTimeout(() => setActionMsg(null), 4000);
    },
    onError: (err) => {
      void niceToast(`同步所得稅預算失敗：${err.message}`, "error");
    },
  });

  const otherTaxesConfig: TaiwanOtherTaxesConfig =
    deductionConfig.otherTaxes ?? createDefaultOtherTaxesConfig();

  const syncOtherTaxMutation = trpc.annualBudgets.syncOtherTaxesToBudget.useMutation({
    onSuccess: async (res) => {
      await Promise.all([
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      setActionMsg(`已同步「${res.synced.join("、")}」至 ${targetYear} 年預算`);
      setTimeout(() => setActionMsg(null), 4000);
    },
    onError: (err) => {
      void niceToast(`同步房屋／牌照稅失敗：${err.message}`, "error");
    },
  });

  const resolvedHousehold = liveCalc.resolvedHousehold;
  const effectiveDependents = resolvedHousehold.totalMembers;
  const effectiveElderly = resolvedHousehold.elderlyCount;
  const effectiveMinorChildrenExemption = resolvedHousehold.minorChildrenExemptionCount;
  const effectiveYoungChildren = resolvedHousehold.youngChildrenCount;

  const buildSavePayload = () => ({
    year: targetYear,
    grossIncome: minorToTwdStr(effectiveGrossMinor),
    bonusIncome: minorToTwdStr(effectiveBonusMinor),
    stockGsuIncome: minorToTwdStr(effectiveRsuMinor),
    otherIncome: otherIncomeStr || "0",
    dependentsCount: effectiveDependents,
    elderlyDependentsCount: effectiveElderly,
    marriedFilingJointly,
    spouseHasSalary: effectiveSpouseHasSalary,
    spouseSalary: marriedFilingJointly ? spouseSalaryStr || "0" : "0",
    youngChildrenCount: effectiveYoungChildren,
    autoSyncIncome: true,
    withheldTax: minorToTwdStr(effectiveWithheldMinor),
    installmentCount,
    installmentStartMonth: effectiveStartMonth,
    deductionConfig,
    accountId: taxEstimate?.accountId ?? null,
  });

  const handleSaveOnly = async () => {
    await saveMutation.mutateAsync(buildSavePayload());
  };

  const handleSaveAndSync = async () => {
    await saveMutation.mutateAsync(buildSavePayload());
    await applyBudgetMutation.mutateAsync({ year: targetYear });
  };

  if (!ready || (workspaceQuery.isLoading && !workspaceQuery.data)) {
    return <SkeletonBudgetsPage />;
  }

  const startYear = Math.min(2026, currentYear);
  const yearChoices = [startYear, startYear + 1, startYear + 2, startYear + 3, startYear + 4];

  const stdMinor = liveCalc.standardDeductionMinor;
  const itemMinor = liveCalc.itemizedBreakdown.itemizedTotalMinor;
  const maxGeneralMinor = stdMinor > itemMinor ? stdMinor : itemMinor;
  const stdBarPct = maxGeneralMinor > 0n ? Math.round((Number(stdMinor) / Number(maxGeneralMinor)) * 100) : 0;
  const itemBarPct = maxGeneralMinor > 0n ? Math.round((Number(itemMinor) / Number(maxGeneralMinor)) * 100) : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Top Page Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: 12,
        }}
      >
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: "#f8fafc" }}>
              稅金試算中心
            </h1>
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                padding: "3px 10px",
                borderRadius: 999,
                background: "rgba(245, 158, 11, 0.14)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                color: "#fcd34d",
              }}
            >
              {rules.sourceLabel}
            </span>
            {workspaceQuery.isFetching && <InlineFetchingBadge />}
          </div>
          <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5 }}>
            一站試算 <strong style={{ color: "#e2e8f0" }}>綜合所得稅（含列舉扣除）、房屋稅、地價稅、汽機車牌照稅與燃料費</strong>，即時載入薪資、GSU、房貸利息與記帳資料，並一鍵同步至年度預算。
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {/* Year Switcher */}
          <div
            style={{
              display: "inline-flex",
              padding: 3,
              borderRadius: 9,
              background: "rgba(0, 0, 0, 0.35)",
              border: "1px solid rgba(255, 255, 255, 0.1)",
              gap: 3,
            }}
          >
            {yearChoices.map((yr) => {
              const active = yr === targetYear;
              return (
                <button
                  key={yr}
                  type="button"
                  onClick={() => setTargetYear(yr)}
                  style={{
                    padding: "5px 11px",
                    borderRadius: 6,
                    fontSize: 12,
                    fontWeight: 700,
                    fontFamily: "monospace",
                    cursor: "pointer",
                    border: "none",
                    background: active ? "rgba(56, 189, 248, 0.24)" : "transparent",
                    color: active ? "#e0f2fe" : "var(--muted)",
                  }}
                >
                  {yr}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn ghost"
            onClick={() => void workspaceQuery.refetch()}
            disabled={workspaceQuery.isFetching}
            style={{ fontSize: 12, padding: "6px 11px" }}
          >
            {workspaceQuery.isFetching ? "載入中…" : "重新載入系統資料"}
          </button>

          <button
            type="button"
            className="btn ghost"
            onClick={() => setShowRulesEditor((v) => !v)}
            style={{
              fontSize: 12,
              padding: "6px 11px",
              borderColor: showRulesEditor ? "rgba(56, 189, 248, 0.55)" : undefined,
              color: showRulesEditor ? "#7dd3fc" : undefined,
            }}
          >
            稅制版本 ({taxRuleVersions?.length ?? 3})
          </button>

          <a
            href="https://www.etax.nat.gov.tw/etwmain/etw158w/15"
            target="_blank"
            rel="noopener noreferrer"
            className="btn ghost"
            style={{
              fontSize: 12,
              padding: "6px 11px",
              borderColor: "rgba(245, 158, 11, 0.35)",
              color: "#fcd34d",
              textDecoration: "none",
            }}
          >
            財政部試算核對 ↗
          </a>
        </div>
      </div>

      {/* Primary Tax Category Tabs */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
          gap: 10,
        }}
      >
        {(
          [
            { id: "income", label: "綜合所得稅（含列舉扣除）" },
            { id: "property", label: "房屋稅 & 地價稅" },
            { id: "vehicle", label: "汽機車牌照稅 & 燃料費" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            className={`chip${activeTaxTab === t.id ? " chip-on" : ""}`}
            onClick={() => setActiveTaxTab(t.id)}
            style={{
              width: "100%",
              padding: "11px 14px",
              fontSize: 13.5,
              fontWeight: 700,
              borderRadius: 10,
              justifyContent: "center",
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {activeTaxTab === "property" && (
        <PropertyAndVehicleTaxPanel
          mode="property"
          targetYear={targetYear}
          currency={currency}
          config={otherTaxesConfig}
          onChange={(next) => updateDeduction({ otherTaxes: next })}
          linkedTaxBudgets={linkedTaxBudgets}
          onSyncBudget={(items) => {
            if (items.length > 0) {
              syncOtherTaxMutation.mutate({ year: targetYear, items });
            }
          }}
          onSaveConfig={() => void handleSaveOnly()}
          isSyncing={syncOtherTaxMutation.isPending}
          isSaving={saveMutation.isPending}
          actionMsg={actionMsg}
        />
      )}

      {activeTaxTab === "vehicle" && (
        <PropertyAndVehicleTaxPanel
          mode="vehicle"
          targetYear={targetYear}
          currency={currency}
          config={otherTaxesConfig}
          onChange={(next) => updateDeduction({ otherTaxes: next })}
          linkedTaxBudgets={linkedTaxBudgets}
          onSyncBudget={(items) => {
            if (items.length > 0) {
              syncOtherTaxMutation.mutate({ year: targetYear, items });
            }
          }}
          onSaveConfig={() => void handleSaveOnly()}
          isSyncing={syncOtherTaxMutation.isPending}
          isSaving={saveMutation.isPending}
          actionMsg={actionMsg}
        />
      )}

      {activeTaxTab === "income" && (
      <>
      {/* Live Synced Data Sources Strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
          gap: 10,
        }}
      >
        <div
          className="ff3-card"
          style={{ padding: "12px 14px", margin: 0, borderLeft: "3px solid #38bdf8" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#7dd3fc", fontWeight: 700 }}>● 薪資單連動</span>
            <Link href="/payroll" style={{ fontSize: 11, color: "var(--muted)" }}>
              修改薪資單 ↗
            </Link>
          </div>
          <div style={{ fontSize: 16, fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
            {fmt(effectiveGrossMinor, currency)}
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
            {liveTaxExemptMinor > 0n
              ? `已減免稅項目 ${fmt(liveTaxExemptMinor, currency)} · 健勞保自動載入`
              : "尚無標記免稅項目（如勞退自提）"}
          </div>
        </div>

        <div
          className="ff3-card"
          style={{ padding: "12px 14px", margin: 0, borderLeft: "3px solid #a78bfa" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#c4b5fd", fontWeight: 700 }}>● 獎金與 GSU 連動</span>
            <Link href="/payroll" style={{ fontSize: 11, color: "var(--muted)" }}>
              管理 GSU ↗
            </Link>
          </div>
          <div style={{ fontSize: 16, fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
            {fmt(effectiveBonusMinor + effectiveRsuMinor, currency)}
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
            獎金 {fmt(effectiveBonusMinor, currency)} ＋ GSU {fmt(effectiveRsuMinor, currency)}
          </div>
        </div>

        <div
          className="ff3-card"
          style={{ padding: "12px 14px", margin: 0, borderLeft: "3px solid #34d399" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#6ee7b7", fontWeight: 700 }}>● 房貸年利息連動</span>
            <Link href="/accounts" style={{ fontSize: 11, color: "var(--muted)" }}>
              查看房貸 ↗
            </Link>
          </div>
          <div style={{ fontSize: 16, fontWeight: 800, fontFamily: "monospace", marginTop: 4 }}>
            {fmt(liveMortgageInterestMinor, currency)}
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 3 }}>
            {mortgageBreakdown && mortgageBreakdown.loans.length > 0
              ? `共 ${mortgageBreakdown.loans.length} 筆貸款（實支＋排程預估）`
              : "系統尚無啟用房貸排程，可下方手動填寫"}
          </div>
        </div>
      </div>

      {/* Collapsible Versioned Tax Rule Editor */}
      <TaxRulesEditorPanel
        open={showRulesEditor}
        targetYear={targetYear}
        currentRules={rules}
        taxRuleVersions={taxRuleVersions}
        onSaved={(msg) => {
          setActionMsg(msg);
          setTimeout(() => setActionMsg(null), 4000);
        }}
      />

      {/* Main 2-Column Workbench */}
      <div className="tax-workbench-grid">
        {/* LEFT COLUMN: Structured Interactive Inputs */}
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {/* Section 1: Income Sources (Auto-Synced + Spouse & Other Income) */}
          <section className="ff3-card" style={{ padding: "16px 18px", margin: 0, overflow: "visible" }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 12,
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
                  ① 所得來源明細（{targetYear} 年度）
                </h2>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                  系統自動帶入應稅月薪、獎金與 GSU，可即時展開核對細項或補充配偶／其他所得
                </div>
              </div>
              <Link href="/payroll" className="btn ghost" style={{ fontSize: 11.5, padding: "4px 10px" }}>
                前往薪資管理修改 ↗
              </Link>
            </div>

            {deductionConfig.priorEmployer && deductionConfig.priorEmployer.year === targetYear && (
              <div
                style={{
                  marginBottom: 10,
                  padding: "8px 11px",
                  borderRadius: 7,
                  background: "rgba(56, 189, 248, 0.1)",
                  border: "1px solid rgba(56, 189, 248, 0.32)",
                  fontSize: 11.5,
                  color: "#bae6fd",
                  display: "flex",
                  flexDirection: "column",
                  gap: 3,
                }}
              >
                <div style={{ fontWeight: 700, color: "#7dd3fc" }}>
                  ● 已套用 {targetYear} 年度年中轉職試算：{deductionConfig.priorEmployer.label}
                </div>
                <div style={{ fontFamily: "monospace", fontSize: 11, color: "#cbd5e1" }}>
                  前公司 {deductionConfig.priorEmployer.priorMonths} 個月（月薪 ${deductionConfig.priorEmployer.priorMonthlyGrossTwd.toLocaleString()}、勞保 ${deductionConfig.priorEmployer.priorMonthlyLaborInsTwd.toLocaleString()}／月、健保 ${deductionConfig.priorEmployer.priorMonthlyHealthInsTwd.toLocaleString()}／月）＋ 現職 {deductionConfig.priorEmployer.currentEmployerMonths} 個月
                  {deductionConfig.priorEmployer.priorBonusOrStockTwd > 0
                    ? ` ＋ 前公司股票／獎金保守估算 $${deductionConfig.priorEmployer.priorBonusOrStockTwd.toLocaleString()}（併入年度獎金）`
                    : ""}
                </div>
              </div>
            )}

            {/* Income Line Items Table */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                padding: "10px 12px",
                borderRadius: 8,
                background: "rgba(0, 0, 0, 0.25)",
                border: "1px solid rgba(255, 255, 255, 0.06)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ color: "#e2e8f0", fontWeight: 600 }}>本人薪資毛額（年計）</span>
                  <button
                    type="button"
                    onClick={() => setShowPayrollLines((v) => !v)}
                    style={{
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      fontSize: 11,
                      color: "#7dd3fc",
                      cursor: "pointer",
                    }}
                  >
                    {showPayrollLines ? "收合薪資細項 ▴" : "展開薪資細項 ▾"}
                  </button>
                </div>
                <span style={{ fontFamily: "monospace", fontWeight: 700 }}>
                  {fmt(liveGrossMinor, currency)}
                </span>
              </div>

              {liveTaxExemptMinor > 0n && (
                <div style={{ fontSize: 12, fontFamily: "monospace" }}>
                  <WaterfallHoverRow
                    label="− 免計入應稅薪資（勞退自提等）"
                    value={`−${fmt(liveTaxExemptMinor, currency)}`}
                    labelColor="#34d399"
                    valueColor="#34d399"
                    detailsTitle="免計入應稅薪資細項（扣繳憑單直接減除）"
                    details={taxExemptPayrollLines.map((l) => {
                      const months =
                        l.monthlyMinor > 0n
                          ? Number((Number(l.annualMinor) / Number(l.monthlyMinor)).toFixed(2))
                          : 12;
                      return {
                        label: l.name,
                        sub: `${fmt(l.monthlyMinor, currency)}／月 × ${months} 個月`,
                        value: `−${fmt(l.annualMinor, currency)}`,
                        color: "#6ee7b7",
                      };
                    })}
                    footerNote={`減除後本人應稅薪資：${fmt(effectiveGrossMinor, currency)}`}
                  />
                </div>
              )}

              {showPayrollLines && compensation && (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 6,
                    background: "rgba(15, 23, 42, 0.65)",
                    border: "1px solid rgba(255, 255, 255, 0.06)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 11.5,
                    fontFamily: "monospace",
                  }}
                >
                  {compensation.payrollLinesBreakdown.map((l, idx) => (
                    <div
                      key={`${l.name}-${idx}`}
                      style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}
                    >
                      <span style={{ color: l.taxExempt ? "#94a3b8" : "#cbd5e1" }}>
                        {l.kind === "earning" ? "＋" : "−"} {l.name}
                        {l.taxExempt && (
                          <span
                            style={{
                              marginLeft: 6,
                              fontSize: 10,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background: "rgba(148, 163, 184, 0.2)",
                              color: "#cbd5e1",
                            }}
                          >
                            免稅（不計入應稅薪資）
                          </span>
                        )}
                      </span>
                      <span style={{ color: l.kind === "earning" ? "#6ee7b7" : "#fca5a5" }}>
                        {fmt(l.monthlyMinor, currency)}／月 · {fmt(l.annualMinor, currency)}／年
                      </span>
                    </div>
                  ))}
                  {liveTaxExemptMinor > 0n && (
                    <div
                      style={{
                        borderTop: "1px dashed rgba(255,255,255,0.08)",
                        paddingTop: 5,
                        marginTop: 3,
                        display: "flex",
                        justifyContent: "space-between",
                        color: "#34d399",
                      }}
                    >
                      <span>免稅薪資／勞退自提減除小計</span>
                      <span>−{fmt(liveTaxExemptMinor, currency)}</span>
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5 }}>
                <span style={{ color: "#e2e8f0", fontWeight: 600 }}>
                  年度績效／年終獎金（{compensation?.bonusRatePct ?? 15}%）
                </span>
                <span style={{ fontFamily: "monospace", fontWeight: 700 }}>
                  {fmt(effectiveBonusMinor, currency)}
                </span>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12.5 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ color: "#e2e8f0", fontWeight: 600 }}>
                    GSU 股票所得（{compensation?.rsuTotalShares ?? 0} 股）
                  </span>
                  {(compensation?.rsuBreakdown.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowRsuDetails((v) => !v)}
                      style={{
                        background: "transparent",
                        border: "none",
                        padding: 0,
                        fontSize: 11,
                        color: "#c4b5fd",
                        cursor: "pointer",
                      }}
                    >
                      {showRsuDetails ? "收合 GSU 批次 ▴" : "展開 GSU 批次 ▾"}
                    </button>
                  )}
                </div>
                <span style={{ fontFamily: "monospace", fontWeight: 700 }}>
                  {fmt(effectiveRsuMinor, currency)}
                </span>
              </div>

              {showRsuDetails && compensation && compensation.rsuBreakdown.length > 0 && (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 6,
                    background: "rgba(15, 23, 42, 0.65)",
                    border: "1px solid rgba(255, 255, 255, 0.06)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                    fontSize: 11.5,
                    fontFamily: "monospace",
                  }}
                >
                  {compensation.rsuBreakdown.map((g) => (
                    <div key={g.grantId} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ color: "#cbd5e1" }}>
                        {g.grantName}（{g.symbol} · {g.totalShares} 股）
                      </span>
                      <span style={{ color: "#c4b5fd" }}>{fmt(g.taxableBaseMinor, currency)}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Editable Spouse Salary + Other Income */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                  gap: 10,
                  paddingTop: 8,
                  borderTop: "1px solid rgba(255, 255, 255, 0.07)",
                }}
              >
                {marriedFilingJointly && (
                  <label style={{ fontSize: 11.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 4 }}>
                    <span>
                      配偶年薪資（全職主婦填 0；填金額自動加計薪扣上限 ${(rules.salaryDeductionCapTwd / 10000).toFixed(1)} 萬）
                    </span>
                    <div style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={spouseSalaryStr}
                        onChange={(e) => {
                          setSpouseSalaryStr(e.target.value);
                          markDirty();
                        }}
                        style={{
                          width: "100%",
                          padding: "6px 10px 6px 24px",
                          fontFamily: "monospace",
                          fontWeight: 700,
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </label>
                )}

                <label style={{ fontSize: 11.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 4 }}>
                  <span>其他應稅所得（如股利併計、租金、兼職執行業務）</span>
                  <div style={{ position: "relative" }}>
                    <span style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "var(--muted)" }}>$</span>
                    <input
                      type="number"
                      min={0}
                      value={otherIncomeStr}
                      onChange={(e) => {
                        setOtherIncomeStr(e.target.value);
                        markDirty();
                      }}
                      style={{
                        width: "100%",
                        padding: "6px 10px 6px 24px",
                        fontFamily: "monospace",
                        fontWeight: 700,
                        textAlign: "right",
                      }}
                    />
                  </div>
                </label>
              </div>

              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: 11.5,
                  color: "#34d399",
                  paddingTop: 4,
                  fontFamily: "monospace",
                }}
              >
                <span>薪資單＋獎金全年已預扣所得稅</span>
                <strong>−{fmt(effectiveWithheldMinor, currency)}</strong>
              </div>
            </div>
          </section>

          {/* Section 2: Household Members & Payment Schedule */}
          <section className="ff3-card" style={{ padding: "16px 18px", margin: 0 }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
              ② 申報戶成員、免稅額與繳納方式
            </h2>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>申報身分</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => {
                      setMarriedFilingJointly(true);
                      resizeHouseholdMembers(Math.max(2, deductionConfig.insuranceMembers.length + (deductionConfig.insuranceMembers.some((m) => inferMemberRelation(m) === "spouse") ? 0 : 1)), true);
                    }}
                    style={{
                      flex: 1,
                      padding: "6px 8px",
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: marriedFilingJointly ? "1px solid #10b981" : "1px solid rgba(255,255,255,0.1)",
                      background: marriedFilingJointly ? "rgba(16,185,129,0.2)" : "rgba(0,0,0,0.25)",
                      color: marriedFilingJointly ? "#6ee7b7" : "var(--muted)",
                    }}
                  >
                    夫妻合併
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMarriedFilingJointly(false);
                      setSpouseSalaryStr("0");
                      const hasSpouse = deductionConfig.insuranceMembers.some((m) => inferMemberRelation(m) === "spouse");
                      resizeHouseholdMembers(Math.max(1, deductionConfig.insuranceMembers.length - (hasSpouse ? 1 : 0)), false);
                    }}
                    style={{
                      flex: 1,
                      padding: "6px 8px",
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: !marriedFilingJointly ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                      background: !marriedFilingJointly ? "rgba(56,189,248,0.2)" : "rgba(0,0,0,0.25)",
                      color: !marriedFilingJointly ? "#7dd3fc" : "var(--muted)",
                    }}
                  >
                    單身
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  標扣 ${((marriedFilingJointly ? rules.standardDeductionMarriedTwd : rules.standardDeductionSingleTwd) / 10000).toFixed(1)} 萬
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>
                  申報戶總人數
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    disabled={deductionConfig.insuranceMembers.length <= minMembers}
                    onClick={() =>
                      resizeHouseholdMembers(
                        deductionConfig.insuranceMembers.length - 1,
                        marriedFilingJointly,
                      )
                    }
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 38, textAlign: "center" }}>
                    {deductionConfig.insuranceMembers.length} 人
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    disabled={deductionConfig.insuranceMembers.length >= 15}
                    onClick={() =>
                      resizeHouseholdMembers(
                        deductionConfig.insuranceMembers.length + 1,
                        marriedFilingJointly,
                      )
                    }
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  免稅額 ${(rules.generalExemptionTwd / 10000).toFixed(1)} 萬／人
                  {effectiveDependents !== deductionConfig.insuranceMembers.length
                    ? ` · ${targetYear} 年計入 ${effectiveDependents} 人`
                    : ""}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
                  <span>其中滿 70 歲長輩</span>
                  <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "rgba(245,158,11,0.16)", color: "#fcd34d", fontWeight: 700 }}>
                    依生日計算
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", height: 32 }}>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, color: effectiveElderly > 0 ? "#fcd34d" : "var(--fg)" }}>
                    {effectiveElderly} 人
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  滿 70 歲 ${(rules.seniorExemptionTwd / 10000).toFixed(2)} 萬／人
                  {resolvedHousehold.age65PlusCount > effectiveElderly
                    ? ` · 另有 ${resolvedHousehold.age65PlusCount - effectiveElderly} 位 65–69 歲`
                    : ""}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
                  <span>未滿 18 歲子女</span>
                  <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "rgba(16,185,129,0.16)", color: "#6ee7b7", fontWeight: 700 }}>
                    依生日計算
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", height: 32 }}>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, color: resolvedHousehold.minorChildrenCount > 0 ? "#6ee7b7" : "var(--fg)" }}>
                    {resolvedHousehold.minorChildrenCount} 位
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  {targetYear >= 2026
                    ? `免稅額 $${(rules.seniorExemptionTwd / 10000).toFixed(2)} 萬／人（+50%）`
                    : "2026 年度起享 1.5 倍免稅額"}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6, display: "flex", alignItems: "center", gap: 6 }}>
                  <span>6 歲以下幼兒</span>
                  <span style={{ fontSize: 10, padding: "1px 5px", borderRadius: 4, background: "rgba(56,189,248,0.16)", color: "#7dd3fc", fontWeight: 700 }}>
                    依生日計算
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", height: 32 }}>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, color: effectiveYoungChildren > 0 ? "#7dd3fc" : "var(--fg)" }}>
                    {effectiveYoungChildren} 位
                  </span>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  第1胎 15萬 · 第2胎起 22.5萬
                </div>
              </div>
            </div>

            {/* Household Members & Birth Date Roster */}
            <div
              style={{
                marginTop: 14,
                padding: "12px 13px",
                borderRadius: 10,
                background: "rgba(15, 23, 42, 0.55)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
              }}
            >
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: "#e2e8f0" }}>
                  申報戶成員與出生年月日（共 {deductionConfig.insuranceMembers.length} 人，連動各年度年齡條款與下方商保成員）
                </div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                  由上方「申報戶總人數」控制人數；設定出生年月日後，系統將依「{targetYear} 年度」與多年度預估自動套用 6 歲以下幼兒特扣、未滿 18 歲子女 1.5 倍免稅額（2026 起）與滿 70 歲長輩 1.5 倍免稅額。
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {deductionConfig.insuranceMembers.map((member, idx) => {
                  const rel = inferMemberRelation(member);
                  const isHiddenSpouse = !marriedFilingJointly && rel === "spouse";
                  const bd = normalizeBirthDate(member.birthDate);
                  const by = bd ? Number(bd.slice(0, 4)) : normalizeBirthYear(member.birthYear);
                  const dateInputValue = bd ?? (by ? `${by}-01-01` : "");
                  const age = by !== null ? targetYear - by : null;
                  const isBorn = by === null || by <= targetYear;
                  const isYoungChild = isBorn && rel === "child" && age !== null && age >= 0 && age <= 6;
                  const isMinorChild15x =
                    isBorn && rel === "child" && age !== null && age >= 0 && age < 18 && targetYear >= 2026;
                  const isSenior70 =
                    isBorn && (rel === "self" || rel === "spouse" || rel === "parent") && age !== null && age >= 70;
                  const isAge65Plus = isBorn && age !== null && age >= 65;
                  const isParent60Plus = isBorn && rel === "parent" && age !== null && age >= 60;

                  return (
                    <div
                      key={member.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        flexWrap: "nowrap",
                        gap: 8,
                        padding: "6px 9px",
                        borderRadius: 7,
                        overflowX: "auto",
                        background: isHiddenSpouse ? "rgba(0,0,0,0.18)" : "rgba(0,0,0,0.28)",
                        border: isYoungChild
                          ? "1px solid rgba(56, 189, 248, 0.32)"
                          : isSenior70
                            ? "1px solid rgba(245, 158, 11, 0.35)"
                            : "1px solid rgba(255, 255, 255, 0.07)",
                        opacity: isHiddenSpouse ? 0.5 : 1,
                      }}
                    >
                      {/* 1. 稱謂（關係）下拉選單 */}
                      <select
                        value={rel}
                        onChange={(e) =>
                          updateInsMember(idx, { relation: e.target.value as TaxMemberRelation })
                        }
                        style={{
                          width: 116,
                          minWidth: 116,
                          height: 30,
                          flexShrink: 0,
                          padding: "0 24px 0 9px",
                          fontSize: 12,
                          fontWeight: 600,
                          borderRadius: 5,
                          appearance: "none",
                          WebkitAppearance: "none",
                          backgroundColor: "rgba(0,0,0,0.38)",
                          backgroundImage:
                            "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2394a3b8' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
                          backgroundRepeat: "no-repeat",
                          backgroundPosition: "right 8px center",
                          border: "1px solid rgba(255,255,255,0.12)",
                          color: "#e2e8f0",
                          cursor: "pointer",
                        }}
                      >
                        {(Object.keys(TAX_MEMBER_RELATION_LABELS) as TaxMemberRelation[]).map((k) => (
                          <option key={k} value={k}>
                            {TAX_MEMBER_RELATION_LABELS[k]}
                          </option>
                        ))}
                      </select>

                      {/* 2. 別稱 */}
                      <input
                        type="text"
                        value={member.label}
                        onChange={(e) => updateInsMember(idx, { label: e.target.value })}
                        placeholder="別稱"
                        style={{
                          width: 110,
                          minWidth: 96,
                          height: 30,
                          flexShrink: 0,
                          padding: "0 8px",
                          fontSize: 12,
                          fontWeight: 600,
                          borderRadius: 5,
                          background: "rgba(255,255,255,0.04)",
                          border: "1px solid rgba(255,255,255,0.1)",
                          color: "#e2e8f0",
                        }}
                      />

                      {/* 3. 出生年月日選項 */}
                      <input
                        type="date"
                        value={dateInputValue}
                        min="1900-01-01"
                        max="2100-12-31"
                        onChange={(e) => {
                          const v = e.target.value;
                          if (!v) {
                            updateInsMember(idx, { birthDate: null, birthYear: null });
                          } else {
                            const normDate = normalizeBirthDate(v);
                            const normYr = normDate ? Number(normDate.slice(0, 4)) : null;
                            updateInsMember(idx, { birthDate: normDate, birthYear: normYr });
                          }
                        }}
                        style={{
                          width: 146,
                          minWidth: 146,
                          height: 30,
                          flexShrink: 0,
                          padding: "0 7px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          fontWeight: 600,
                          borderRadius: 5,
                          colorScheme: "dark",
                          background: "rgba(0,0,0,0.38)",
                          border: by ? "1px solid rgba(56,189,248,0.4)" : "1px solid rgba(255,255,255,0.14)",
                          color: by ? "#7dd3fc" : "var(--muted)",
                        }}
                      />

                      {/* Live Age & Clause Badges */}
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          flex: 1,
                          minWidth: 0,
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isHiddenSpouse ? (
                          <span style={{ fontSize: 11, color: "var(--muted)" }}>單身不計入</span>
                        ) : by !== null && age !== null ? (
                          <>
                            <span style={{ fontSize: 11, fontFamily: "monospace", color: "#cbd5e1" }}>
                              {age >= 0 ? `${age} 歲` : `${by}年出生`}
                            </span>
                            {!isBorn && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(148,163,184,0.16)", color: "#94a3b8" }}>
                                本年度未計入
                              </span>
                            )}
                            {isMinorChild15x && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(16,185,129,0.18)", color: "#6ee7b7", fontWeight: 700 }}>
                                未滿18歲 · 1.5倍免稅額{!isYoungChild ? `（至 ${by + 17}）` : ""}
                              </span>
                            )}
                            {isYoungChild && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(56,189,248,0.18)", color: "#7dd3fc", fontWeight: 700 }}>
                                幼兒特扣 ≤6歲（至 {by + 6}）
                              </span>
                            )}
                            {isBorn && rel === "child" && age > 6 && !isMinorChild15x && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(245,158,11,0.14)", color: "#fbbf24" }}>
                                已滿 {age} 歲（一般免稅額）
                              </span>
                            )}
                            {isSenior70 && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(245,158,11,0.2)", color: "#fcd34d", fontWeight: 700 }}>
                                滿 70 歲 · 1.5 倍免稅額
                              </span>
                            )}
                            {isBorn && rel === "parent" && isAge65Plus && !isSenior70 && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(45,212,191,0.14)", color: "#5eead4" }}>
                                滿 65 歲（{by + 70} 起 1.5 倍）
                              </span>
                            )}
                            {isBorn && rel === "parent" && isParent60Plus && !isAge65Plus && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(16,185,129,0.14)", color: "#6ee7b7" }}>
                                滿 60 歲可列報
                              </span>
                            )}
                            {isBorn && rel === "parent" && age >= 0 && age < 60 && (
                              <span style={{ fontSize: 10.5, padding: "1px 6px", borderRadius: 4, background: "rgba(148,163,184,0.14)", color: "#94a3b8" }}>
                                未滿 60 歲
                              </span>
                            )}
                          </>
                        ) : (
                          <span style={{ fontSize: 11, color: "var(--muted)" }}>
                            未設定生日
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

          </section>

          {/* Section 3: Itemized Deductions & Per-Member Insurance */}
          <TaxDeductionsSection
            targetYear={targetYear}
            currency={currency}
            rules={rules}
            liveCalc={liveCalc}
            deductionConfig={deductionConfig}
            liveMortgageInterestMinor={liveMortgageInterestMinor}
            liveHealthInsMinor={liveHealthInsMinor}
            liveLaborInsMinor={liveLaborInsMinor}
            mortgageBreakdown={mortgageBreakdown}
            scheduledExpensesCount={scheduledExpenses.length}
            insuranceScheduleOpts={insuranceScheduleOpts}
            otherScheduleOpts={otherScheduleOpts}
            scheduledExpenseById={scheduledExpenseById}
            scheduledExpenseAmountById={scheduledExpenseAmountById}
            updateDeduction={updateDeduction}
            updateInsMember={updateInsMember}
            linkScheduleToMember={linkScheduleToMember}
            unlinkScheduleFromMember={unlinkScheduleFromMember}
            fillAllInsuranceMax={fillAllInsuranceMax}
            showAdvancedSpecial={showAdvancedSpecial}
            onToggleAdvancedSpecial={() => setShowAdvancedSpecial((v) => !v)}
          />

          {/* Section 3B: Taiwan Dividend Optimization, AMT NT$7.5M & 2nd-Gen NHI (T4-4) */}
          <TaiwanAdvancedTaxPanel
            currency={currency}
            regularNetTaxableMinor={liveCalc.netTaxableIncomeMinor}
            regularTaxMinor={liveCalc.calculatedTaxMinor}
            annualBonusMinor={effectiveBonusMinor}
            brackets={rules.brackets}
            currentNhiExtraTwd={deductionConfig.nhiExtraTwd}
            onApplyNhiExtraTwd={(twd) => {
              updateDeduction({ nhiExtraTwd: twd });
            }}
          />

          {/* Section 4: Multi-Year Tax Projection */}
          <TaxMultiYearTable
            rows={multiYearTaxRows}
            targetYear={targetYear}
            hasBirthYears={resolvedHousehold.hasBirthYears}
            priorEmployerYear={deductionConfig.priorEmployer?.year}
            effectiveSpouseSalaryMinor={effectiveSpouseSalaryMinor}
            effectiveOtherMinor={effectiveOtherMinor}
            currency={currency}
            onSelectYear={setTargetYear}
          />
        </div>

        {/* RIGHT COLUMN: Sticky Real-Time Tax Dashboard */}
        <TaxResultDashboard
          targetYear={targetYear}
          currency={currency}
          rules={rules}
          liveCalc={liveCalc}
          deductionConfig={deductionConfig}
          bracketInfo={bracketInfo}
          effectiveWithheldMinor={effectiveWithheldMinor}
          installmentCount={installmentCount}
          setInstallmentCount={setInstallmentCount}
          markDirty={markDirty}
          stdMinor={stdMinor}
          itemMinor={itemMinor}
          stdBarPct={stdBarPct}
          itemBarPct={itemBarPct}
          totalPreExemptIncomeMinor={totalPreExemptIncomeMinor}
          liveGrossMinor={liveGrossMinor}
          effectiveGrossMinor={effectiveGrossMinor}
          effectiveBonusMinor={effectiveBonusMinor}
          effectiveRsuMinor={effectiveRsuMinor}
          effectiveSpouseSalaryMinor={effectiveSpouseSalaryMinor}
          effectiveOtherMinor={effectiveOtherMinor}
          liveTaxExemptMinor={liveTaxExemptMinor}
          bonusRatePct={compensation?.bonusRatePct ?? 15}
          rsuTotalShares={compensation?.rsuTotalShares ?? 0}
          taxExemptPayrollLines={taxExemptPayrollLines}
          effectiveDependents={effectiveDependents}
          effectiveElderly={effectiveElderly}
          effectiveMinorChildrenExemption={effectiveMinorChildrenExemption}
          effectiveYoungChildren={effectiveYoungChildren}
          clampedDependents={clampedDependents}
          marriedFilingJointly={marriedFilingJointly}
          scheduledExpenseAmountById={scheduledExpenseAmountById}
          isSaving={saveMutation.isPending}
          isSyncingBudget={applyBudgetMutation.isPending}
          saveErrorMessage={saveMutation.isError ? saveMutation.error.message : null}
          isDirty={isDirty}
          actionMsg={actionMsg}
          onSaveAndSync={handleSaveAndSync}
          onSaveOnly={handleSaveOnly}
        />
      </div>
      </>
      )}
    </div>
  );
}
