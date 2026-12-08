"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData } from "@tanstack/react-query";
import {
  calculateTaiwanTax,
  createDefaultDeductionConfig,
  createDefaultOtherTaxesConfig,
  normalizeDeductionConfig,
  resolveTaxRulesForYear,
  type TaiwanOtherTaxesConfig,
  type TaiwanTaxDeductionConfig,
  type TaiwanTaxRuleSet,
  type TaxDeductionMode,
} from "@acc/core/tax";
import { trpc } from "@/lib/trpc";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { fmt } from "@/lib/format";
import { InlineFetchingBadge, SkeletonBudgetsPage } from "@/components/Skeleton";
import { PropertyAndVehicleTaxPanel } from "@/components/tax/PropertyAndVehicleTaxPanel";

function minorToTwdStr(minor: bigint): string {
  return String(Math.round(Number(minor) / 100));
}

function twdStrToMinor(s: string): bigint {
  const n = Number(s.replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n <= 0) return 0n;
  return BigInt(Math.round(n * 100));
}

interface WaterfallDetailLine {
  label: string;
  sub?: string;
  value: string;
  color?: string;
}

function WaterfallHoverRow({
  label,
  value,
  valueColor,
  labelColor,
  bold,
  topBorder,
  indent,
  detailsTitle,
  details,
  footerNote,
}: {
  label: string;
  value: string;
  valueColor?: string;
  labelColor?: string;
  bold?: boolean;
  topBorder?: boolean;
  indent?: boolean;
  detailsTitle: string;
  details: WaterfallDetailLine[];
  footerNote?: string;
}) {
  const [open, setOpen] = useState(false);
  const hasDetails = details.length > 0;

  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 8,
        paddingTop: topBorder ? 6 : 1,
        marginTop: topBorder ? 2 : 0,
        paddingLeft: indent ? 10 : 0,
        borderTop: topBorder ? "1px dashed rgba(255,255,255,0.1)" : undefined,
        fontWeight: bold ? 700 : 500,
        cursor: hasDetails ? "help" : "default",
      }}
      onMouseEnter={() => hasDetails && setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <span
        style={{
          color: labelColor ?? (bold ? "#f8fafc" : "#34d399"),
          borderBottom: hasDetails ? "1px dashed rgba(255, 255, 255, 0.22)" : undefined,
        }}
      >
        {label}
      </span>
      <span style={{ color: valueColor ?? labelColor ?? (bold ? "#f8fafc" : "#34d399") }}>
        {value}
      </span>

      {open && hasDetails && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 6px)",
            right: 0,
            zIndex: 90,
            width: 315,
            maxWidth: "85vw",
            padding: "10px 12px",
            borderRadius: 9,
            background: "rgba(15, 23, 42, 0.98)",
            border: "1px solid rgba(56, 189, 248, 0.45)",
            boxShadow: "0 12px 28px rgba(0, 0, 0, 0.58)",
            color: "#e2e8f0",
            fontSize: 11.5,
            fontWeight: 500,
            lineHeight: 1.45,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              paddingBottom: 5,
              marginBottom: 6,
              borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
              fontWeight: 700,
              color: "#7dd3fc",
            }}
          >
            {detailsTitle}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            {details.map((d, i) => (
              <div
                key={`${d.label}-${i}`}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ color: "#f1f5f9" }}>{d.label}</div>
                  {d.sub && (
                    <div style={{ fontSize: 10, color: "var(--muted)" }}>{d.sub}</div>
                  )}
                </div>
                <span
                  style={{
                    fontFamily: "monospace",
                    fontWeight: 700,
                    color: d.color ?? "#e2e8f0",
                    whiteSpace: "nowrap",
                  }}
                >
                  {d.value}
                </span>
              </div>
            ))}
          </div>
          {footerNote && (
            <div
              style={{
                marginTop: 6,
                paddingTop: 5,
                borderTop: "1px dashed rgba(255, 255, 255, 0.1)",
                fontSize: 10.5,
                color: "var(--muted)",
              }}
            >
              {footerNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface DetectedTxItem {
  id: string;
  date: string;
  label: string;
  categoryName: string | null;
  amountMinor: bigint;
}

function DetectedExpenseHover({
  title,
  items,
  totalMinor,
  currency,
  align = "right",
  children,
}: {
  title: string;
  items: DetectedTxItem[];
  totalMinor: bigint;
  currency: string;
  align?: "left" | "right";
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);

  return (
    <span
      style={{ position: "relative", display: "inline-flex", alignItems: "center" }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {open && items.length > 0 && (
        <div
          style={{
            position: "absolute",
            bottom: "calc(100% + 6px)",
            ...(align === "right" ? { right: 0 } : { left: 0 }),
            zIndex: 80,
            width: 320,
            maxWidth: "85vw",
            padding: "10px 12px",
            borderRadius: 9,
            background: "rgba(15, 23, 42, 0.98)",
            border: "1px solid rgba(245, 158, 11, 0.45)",
            boxShadow: "0 12px 28px rgba(0, 0, 0, 0.55)",
            color: "#e2e8f0",
            fontSize: 11.5,
            lineHeight: 1.4,
            pointerEvents: "auto",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              paddingBottom: 6,
              marginBottom: 6,
              borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
              fontWeight: 700,
              color: "#fcd34d",
            }}
          >
            <span>{title}</span>
            <span style={{ fontFamily: "monospace", fontSize: 11 }}>共 {items.length} 筆</span>
          </div>

          <div
            style={{
              maxHeight: 210,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 5,
            }}
          >
            {items.map((it) => (
              <div
                key={it.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "flex-start",
                  gap: 8,
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      color: "#f1f5f9",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    title={it.label}
                  >
                    {it.label}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--muted)", fontFamily: "monospace" }}>
                    {it.date}
                    {it.categoryName ? ` · ${it.categoryName}` : ""}
                  </div>
                </div>
                <span
                  style={{
                    fontFamily: "monospace",
                    fontWeight: 700,
                    color: "#e2e8f0",
                    whiteSpace: "nowrap",
                  }}
                >
                  {fmt(it.amountMinor, currency)}
                </span>
              </div>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              paddingTop: 6,
              marginTop: 6,
              borderTop: "1px dashed rgba(255, 255, 255, 0.12)",
              fontFamily: "monospace",
              fontWeight: 800,
              color: "#6ee7b7",
            }}
          >
            <span>合計</span>
            <span>{fmt(totalMinor, currency)}</span>
          </div>
        </div>
      )}
    </span>
  );
}

export default function TaxCalculatorPage() {
  const { ready } = useAuthGuard();
  const utils = trpc.useUtils();
  const currentYear = new Date().getFullYear();

  const [targetYear, setTargetYear] = useState<number>(currentYear);
  const [activeTaxTab, setActiveTaxTab] = useState<"income" | "property" | "vehicle">("income");
  const [showPayrollLines, setShowPayrollLines] = useState(false);
  const [showRsuDetails, setShowRsuDetails] = useState(false);
  const [showLoanBreakdown, setShowLoanBreakdown] = useState(true);
  const [showAdvancedSpecial, setShowAdvancedSpecial] = useState(false);
  const [showRulesEditor, setShowRulesEditor] = useState(false);

  const workspaceQuery = trpc.annualBudgets.getTaxWorkspace.useQuery(
    { year: targetYear },
    { enabled: ready, placeholderData: keepPreviousData },
  );

  const data = workspaceQuery.data;
  const currency = data?.currency || "TWD";
  const taxEstimate = data?.taxEstimate;
  const compensation = data?.compensation;
  const taxRuleVersions = data?.taxRuleVersions;
  const mortgageBreakdown = data?.mortgageBreakdown;
  const multiYearForecast = data?.multiYearForecast ?? [];
  const detectedExpenses = data?.detectedExpenses;
  const linkedTaxBudgets = data?.linkedTaxBudgets;
  const scheduledExpenses = data?.scheduledExpenses ?? [];
  const scheduledExpenseAmountById = data?.scheduledExpenseAmountById ?? {};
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

  // Editable form state synced from saved taxEstimate
  const [marriedFilingJointly, setMarriedFilingJointly] = useState<boolean>(true);
  const [spouseSalaryStr, setSpouseSalaryStr] = useState<string>("0");
  const [dependentsCount, setDependentsCount] = useState<number>(4);
  const [elderlyDependentsCount, setElderlyDependentsCount] = useState<number>(0);
  const [youngChildrenCount, setYoungChildrenCount] = useState<number>(1);
  const [installmentCount, setInstallmentCount] = useState<number>(1);
  const [otherIncomeStr, setOtherIncomeStr] = useState<string>("0");
  const [deductionConfig, setDeductionConfig] = useState<TaiwanTaxDeductionConfig>(() =>
    createDefaultDeductionConfig(4, true, 1),
  );
  const [isDirty, setIsDirty] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!taxEstimate) return;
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
  }, [
    taxEstimate?.year,
    taxEstimate?.updatedAt,
    taxEstimate?.marriedFilingJointly,
    taxEstimate?.spouseSalaryMinor,
    taxEstimate?.dependentsCount,
    taxEstimate?.elderlyDependentsCount,
    taxEstimate?.youngChildrenCount,
    taxEstimate?.installmentCount,
    taxEstimate?.deductionConfig,
  ]);

  const markDirty = () => setIsDirty(true);

  const updateDeduction = (patch: Partial<TaiwanTaxDeductionConfig>) => {
    setDeductionConfig((prev) => ({ ...prev, ...patch }));
    markDirty();
  };

  const updateInsMember = (
    idx: number,
    patch: Partial<{ label: string; commercialTwd: number; linkedBudgetIds: string[] }>,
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

  const addInsMember = () => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: [
        ...prev.insuranceMembers,
        {
          id: `member_${Date.now()}_${prev.insuranceMembers.length + 1}`,
          label: `直系親屬 ${prev.insuranceMembers.length + 1}`,
          commercialTwd: 0,
          linkedBudgetIds: [],
        },
      ],
    }));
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

  // Versioned Tax Rule Editor state
  const [editEffYear, setEditEffYear] = useState<number>(targetYear);
  const [editGenEx, setEditGenEx] = useState<string>(String(rules.generalExemptionTwd));
  const [editSenEx, setEditSenEx] = useState<string>(String(rules.seniorExemptionTwd));
  const [editStdSingle, setEditStdSingle] = useState<string>(String(rules.standardDeductionSingleTwd));
  const [editStdMarried, setEditStdMarried] = useState<string>(String(rules.standardDeductionMarriedTwd));
  const [editSalCap, setEditSalCap] = useState<string>(String(rules.salaryDeductionCapTwd));
  const [editBasicLiv, setEditBasicLiv] = useState<string>(String(rules.basicLivingExpensePerPersonTwd));
  const [editChild1, setEditChild1] = useState<string>(String(rules.childDeductionFirstTwd));
  const [editChild2, setEditChild2] = useState<string>(String(rules.childDeductionAdditionalTwd));
  const [editLabel, setEditLabel] = useState<string>(rules.sourceLabel);

  const loadRuleIntoEditor = (r: TaiwanTaxRuleSet, overrideYear?: number) => {
    const yr = overrideYear ?? r.effectiveFromYear ?? r.incomeYear;
    setEditEffYear(yr);
    setEditGenEx(String(r.generalExemptionTwd));
    setEditSenEx(String(r.seniorExemptionTwd));
    setEditStdSingle(String(r.standardDeductionSingleTwd));
    setEditStdMarried(String(r.standardDeductionMarriedTwd));
    setEditSalCap(String(r.salaryDeductionCapTwd));
    setEditBasicLiv(String(r.basicLivingExpensePerPersonTwd));
    setEditChild1(String(r.childDeductionFirstTwd));
    setEditChild2(String(r.childDeductionAdditionalTwd));
    setEditLabel(
      overrideYear ? `財政部 ${yr - 1911} 年度公告標準（${yr + 1}年5月申報）` : r.sourceLabel,
    );
  };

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
      const rowGross =
        row.annualPayrollGrossMinor > liveTaxExemptMinor
          ? row.annualPayrollGrossMinor - liveTaxExemptMinor
          : row.annualPayrollGrossMinor;
      const calc = calculateTaiwanTax({
        incomeYear: row.year,
        ruleVersions: taxRuleVersions,
        grossIncomeMinor: rowGross,
        bonusIncomeMinor: row.annualBonusMinor,
        stockGsuIncomeMinor: row.annualRsuTaxableMinor ?? row.annualRsuMinor,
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
        liveMortgageInterestMinor,
        liveHealthInsMinor,
        liveLaborInsMinor,
        linkedBudgetAmountById: scheduledExpenseAmountById,
      });
      return { row, calc };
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
  });

  const saveRuleVersionMutation = trpc.annualBudgets.saveTaxRuleVersion.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      setActionMsg(`已儲存 ${editEffYear} 年（民國 ${editEffYear - 1911} 年度）起生效的稅制版本`);
      setTimeout(() => setActionMsg(null), 4000);
    },
  });

  const buildSavePayload = () => ({
    year: targetYear,
    grossIncome: minorToTwdStr(effectiveGrossMinor),
    bonusIncome: minorToTwdStr(effectiveBonusMinor),
    stockGsuIncome: minorToTwdStr(effectiveRsuMinor),
    otherIncome: otherIncomeStr || "0",
    dependentsCount: clampedDependents,
    elderlyDependentsCount: clampedElderly,
    marriedFilingJointly,
    spouseHasSalary: effectiveSpouseHasSalary,
    spouseSalary: marriedFilingJointly ? spouseSalaryStr || "0" : "0",
    youngChildrenCount,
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

  const yearChoices = Array.from(
    new Set([currentYear - 1, currentYear, currentYear + 1, currentYear + 2, currentYear + 3]),
  ).sort((a, b) => a - b);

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
            onClick={() => {
              if (!showRulesEditor) loadRuleIntoEditor(rules);
              setShowRulesEditor((v) => !v);
            }}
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

        <div
          className="ff3-card"
          style={{ padding: "12px 14px", margin: 0, borderLeft: "3px solid #fbbf24" }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11.5, color: "#fcd34d", fontWeight: 700 }}>● 今年記帳偵測</span>
            <Link href="/transactions" style={{ fontSize: 11, color: "var(--muted)" }}>
              查看交易 ↗
            </Link>
          </div>
          <div style={{ fontSize: 13.5, fontWeight: 700, fontFamily: "monospace", marginTop: 5, color: "#e2e8f0" }}>
            醫療 {fmt(detectedExpenses?.medicalMinor ?? 0n, currency)} · 捐贈{" "}
            {fmt(detectedExpenses?.donationMinor ?? 0n, currency)}
          </div>
          <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
            醫療 {detectedExpenses?.medicalCount ?? 0} 筆 · 保險參考{" "}
            {fmt(detectedExpenses?.insuranceMinor ?? 0n, currency)}
          </div>
        </div>
      </div>

      {/* Collapsible Versioned Tax Rule Editor */}
      {showRulesEditor && (
        <div
          className="ff3-card"
          style={{
            padding: "14px 16px",
            margin: 0,
            border: "1px solid rgba(56, 189, 248, 0.35)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: "#7dd3fc" }}>
              綜合所得稅生效版本管理（系統依所得年度自動切換公式）
            </span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {(taxRuleVersions ?? []).map((ver) => {
                const yr = ver.effectiveFromYear ?? ver.incomeYear;
                const active = editEffYear === yr;
                return (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => loadRuleIntoEditor(ver)}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 6,
                      fontSize: 11.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: active ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
                      background: active ? "rgba(56,189,248,0.22)" : "rgba(0,0,0,0.3)",
                      color: active ? "#e0f2fe" : "var(--muted)",
                    }}
                  >
                    {yr}（{yr - 1911}年）起
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => loadRuleIntoEditor(rules, Math.max(targetYear + 1, 2027))}
                style={{
                  padding: "3px 9px",
                  borderRadius: 6,
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  border: "1px dashed rgba(52, 211, 153, 0.5)",
                  background: "rgba(16,185,129,0.12)",
                  color: "#6ee7b7",
                }}
              >
                + 新增未來生效年度
              </button>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
              gap: 8,
              fontSize: 11,
            }}
          >
            <label style={{ color: "var(--muted)" }}>
              生效所得年度
              <input
                type="number"
                value={editEffYear}
                onChange={(e) => setEditEffYear(Number(e.target.value) || 2026)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              一般免稅額
              <input
                type="number"
                value={editGenEx}
                onChange={(e) => setEditGenEx(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              70歲長輩免稅額
              <input
                type="number"
                value={editSenEx}
                onChange={(e) => setEditSenEx(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              標扣(單身)
              <input
                type="number"
                value={editStdSingle}
                onChange={(e) => setEditStdSingle(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              標扣(夫妻)
              <input
                type="number"
                value={editStdMarried}
                onChange={(e) => setEditStdMarried(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              薪資特扣上限
              <input
                type="number"
                value={editSalCap}
                onChange={(e) => setEditSalCap(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              每人基本生活費
              <input
                type="number"
                value={editBasicLiv}
                onChange={(e) => setEditBasicLiv(e.target.value)}
                style={{ marginTop: 3, fontFamily: "monospace", fontSize: 12 }}
              />
            </label>
            <label style={{ color: "var(--muted)" }}>
              幼兒第1胎 / 第2胎+
              <div style={{ display: "flex", gap: 4, marginTop: 3 }}>
                <input
                  type="number"
                  value={editChild1}
                  onChange={(e) => setEditChild1(e.target.value)}
                  style={{ fontFamily: "monospace", fontSize: 11.5 }}
                />
                <input
                  type="number"
                  value={editChild2}
                  onChange={(e) => setEditChild2(e.target.value)}
                  style={{ fontFamily: "monospace", fontSize: 11.5 }}
                />
              </div>
            </label>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <input
              value={editLabel}
              onChange={(e) => setEditLabel(e.target.value)}
              placeholder="版本說明（如：財政部 116 年度公告標準）"
              style={{ flex: 1, minWidth: 220, fontSize: 12 }}
            />
            <button
              type="button"
              className="btn"
              disabled={saveRuleVersionMutation.isPending}
              onClick={() => {
                const baseMatch = resolveTaxRulesForYear(editEffYear, taxRuleVersions);
                saveRuleVersionMutation.mutate({
                  effectiveFromYear: editEffYear,
                  generalExemptionTwd: Number(editGenEx) || baseMatch.generalExemptionTwd,
                  seniorExemptionTwd: Number(editSenEx) || baseMatch.seniorExemptionTwd,
                  standardDeductionSingleTwd: Number(editStdSingle) || baseMatch.standardDeductionSingleTwd,
                  standardDeductionMarriedTwd: Number(editStdMarried) || baseMatch.standardDeductionMarriedTwd,
                  salaryDeductionCapTwd: Number(editSalCap) || baseMatch.salaryDeductionCapTwd,
                  childDeductionFirstTwd: Number(editChild1) || baseMatch.childDeductionFirstTwd,
                  childDeductionAdditionalTwd: Number(editChild2) || baseMatch.childDeductionAdditionalTwd,
                  basicLivingExpensePerPersonTwd: Number(editBasicLiv) || baseMatch.basicLivingExpensePerPersonTwd,
                  brackets: baseMatch.brackets,
                  sourceLabel: editLabel.trim() || `財政部 ${editEffYear - 1911} 年度公告標準`,
                });
              }}
              style={{ fontSize: 12, padding: "6px 14px" }}
            >
              {saveRuleVersionMutation.isPending ? "儲存中…" : `儲存 ${editEffYear} 年起生效版本`}
            </button>
          </div>
        </div>
      )}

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
                    details={taxExemptPayrollLines.map((l) => ({
                      label: l.name,
                      sub: `${fmt(l.monthlyMinor, currency)}／月 × 12 個月`,
                      value: `−${fmt(l.annualMinor, currency)}`,
                      color: "#6ee7b7",
                    }))}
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
                gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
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
                      markDirty();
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
                      markDirty();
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
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>申報戶總人數</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setDependentsCount((v) => Math.max(minMembers, v - 1));
                      markDirty();
                    }}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 38, textAlign: "center" }}>
                    {clampedDependents} 人
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setDependentsCount((v) => Math.min(15, v + 1));
                      markDirty();
                    }}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  免稅額 ${(rules.generalExemptionTwd / 10000).toFixed(1)} 萬／人
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>其中滿 70 歲長輩</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setElderlyDependentsCount((v) => Math.max(0, v - 1));
                      markDirty();
                    }}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 38, textAlign: "center", color: clampedElderly > 0 ? "#fcd34d" : "var(--fg)" }}>
                    {clampedElderly} 人
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setElderlyDependentsCount((v) => Math.min(clampedDependents, v + 1));
                      markDirty();
                    }}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  滿 70 歲 ${(rules.seniorExemptionTwd / 10000).toFixed(2)} 萬／人
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginBottom: 6 }}>6 歲以下幼兒</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setYoungChildrenCount((v) => Math.max(0, v - 1));
                      markDirty();
                    }}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 38, textAlign: "center", color: youngChildrenCount > 0 ? "#7dd3fc" : "var(--fg)" }}>
                    {youngChildrenCount} 位
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 11px", fontSize: 14 }}
                    onClick={() => {
                      setYoungChildrenCount((v) => Math.min(6, v + 1));
                      markDirty();
                    }}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  第1胎 15萬 · 第2胎起 22.5萬
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: 12,
                paddingTop: 10,
                borderTop: "1px solid rgba(255, 255, 255, 0.07)",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                隔年（{rules.filingYear} 年）預算排程繳納方式：
              </span>
              <div style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>
                {(
                  [
                    { cnt: 1, label: "5月一次繳清" },
                    { cnt: 3, label: "6月起分3期" },
                    { cnt: 6, label: "6月起分6期" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.cnt}
                    type="button"
                    onClick={() => {
                      setInstallmentCount(opt.cnt);
                      markDirty();
                    }}
                    style={{
                      padding: "4px 11px",
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                      border: installmentCount === opt.cnt ? "1px solid #f59e0b" : "1px solid rgba(255,255,255,0.1)",
                      background: installmentCount === opt.cnt ? "rgba(245,158,11,0.2)" : "transparent",
                      color: installmentCount === opt.cnt ? "#fcd34d" : "var(--muted)",
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* Section 3: Itemized Deductions & Per-Member Insurance */}
          <section
            className="ff3-card"
            style={{
              padding: "16px 18px",
              margin: 0,
              border:
                liveCalc.appliedDeductionMethod === "itemized"
                  ? "1px solid rgba(52, 211, 153, 0.35)"
                  : undefined,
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
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
                  ③ 列舉扣除額與每人保險費設定
                </h2>
                <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
                  系統會即時與標準扣除額比較，自動選取對您最省稅的申報方式
                </div>
              </div>

              <div style={{ display: "inline-flex", gap: 4 }}>
                {(
                  [
                    { id: "auto", label: "自動擇優（推薦）" },
                    { id: "itemized", label: "強制列舉" },
                    { id: "standard", label: "強制標準" },
                  ] as { id: TaxDeductionMode; label: string }[]
                ).map((opt) => {
                  const active = deductionConfig.mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateDeduction({ mode: opt.id })}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        fontSize: 11.5,
                        fontWeight: 700,
                        cursor: "pointer",
                        border: active
                          ? "1px solid rgba(52, 211, 153, 0.6)"
                          : "1px solid rgba(255, 255, 255, 0.1)",
                        background: active ? "rgba(16, 185, 129, 0.2)" : "rgba(0, 0, 0, 0.25)",
                        color: active ? "#6ee7b7" : "var(--muted)",
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {deductionConfig.mode === "standard" ? (
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 8,
                  background: "rgba(56, 189, 248, 0.08)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                  fontSize: 12.5,
                  color: "#bae6fd",
                }}
              >
                目前強制採用標準扣除額 <strong>{fmt(liveCalc.standardDeductionMinor, currency)}</strong>。切換回「自動擇優」或「強制列舉」即可編輯房貸利息、健勞保與商業保險費。
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {/* 3A: Self-Use Mortgage Interest + Savings Offset */}
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: 9,
                    background: "rgba(0, 0, 0, 0.26)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                        自用住宅購屋借款利息
                      </span>
                      <span style={{ fontSize: 11, color: "var(--muted)", fontFamily: "monospace" }}>
                        上限 $300,000／戶
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button
                        type="button"
                        onClick={() =>
                          updateDeduction({
                            autoSyncMortgageInterest: !deductionConfig.autoSyncMortgageInterest,
                          })
                        }
                        style={{
                          padding: "3px 9px",
                          borderRadius: 6,
                          fontSize: 11,
                          fontWeight: 700,
                          cursor: "pointer",
                          border: deductionConfig.autoSyncMortgageInterest
                            ? "1px solid rgba(56, 189, 248, 0.5)"
                            : "1px solid rgba(255, 255, 255, 0.14)",
                          background: deductionConfig.autoSyncMortgageInterest
                            ? "rgba(56, 189, 248, 0.16)"
                            : "rgba(0, 0, 0, 0.25)",
                          color: deductionConfig.autoSyncMortgageInterest ? "#7dd3fc" : "var(--muted)",
                        }}
                      >
                        {deductionConfig.autoSyncMortgageInterest ? "● 自動同步系統房貸" : "○ 手動輸入金額"}
                      </button>
                      <span style={{ fontFamily: "monospace", fontSize: 13, fontWeight: 800, color: "#34d399" }}>
                        實扣 {fmt(liveCalc.itemizedBreakdown.mortgageInterestEffectiveMinor, currency)}
                      </span>
                    </div>
                  </div>

                  {deductionConfig.autoSyncMortgageInterest ? (
                    mortgageBreakdown && mortgageBreakdown.loans.length > 0 ? (
                      <div
                        style={{
                          padding: "8px 10px",
                          borderRadius: 6,
                          background: "rgba(15, 23, 42, 0.55)",
                          border: "1px solid rgba(255, 255, 255, 0.05)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 5,
                          fontSize: 11.5,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <button
                            type="button"
                            onClick={() => setShowLoanBreakdown((v) => !v)}
                            style={{
                              background: "transparent",
                              border: "none",
                              padding: 0,
                              fontSize: 11,
                              color: "#7dd3fc",
                              cursor: "pointer",
                            }}
                          >
                            {showLoanBreakdown ? "▾" : "▸"} 各筆房貸利息明細（共 {mortgageBreakdown.loans.length} 筆）
                          </button>
                          <span style={{ fontFamily: "monospace", color: "#7dd3fc", fontWeight: 700 }}>
                            年利息合計 {fmt(liveMortgageInterestMinor, currency)}
                          </span>
                        </div>
                        {showLoanBreakdown &&
                          mortgageBreakdown.loans.map((loan, i) => (
                            <div
                              key={`${loan.scheduleId ?? "manual"}-${i}`}
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                alignItems: "center",
                                fontFamily: "monospace",
                                color: "#cbd5e1",
                              }}
                            >
                              <span>
                                {loan.name}{" "}
                                <span style={{ color: "var(--muted)", fontSize: 10.5 }}>
                                  （實支 {loan.actualMonths} 月 ＋ 排程推估 {loan.projectedMonths} 月）
                                </span>
                              </span>
                              <span>{fmt(loan.totalMinor, currency)}</span>
                            </div>
                          ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                        系統尚未偵測到 {targetYear} 年房貸排程，可點上方「改為手動輸入」自行填入預估年利息。
                      </div>
                    )
                  ) : (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                      <span style={{ fontSize: 12, color: "var(--muted)" }}>手動輸入全年自用住宅房貸利息</span>
                      <div style={{ position: "relative", width: 150 }}>
                        <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                        <input
                          type="number"
                          min={0}
                          value={deductionConfig.mortgageInterestTwd || ""}
                          placeholder="0"
                          onChange={(e) =>
                            updateDeduction({
                              mortgageInterestTwd: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          style={{
                            width: "100%",
                            padding: "5px 10px 5px 22px",
                            fontFamily: "monospace",
                            fontWeight: 700,
                            textAlign: "right",
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Savings Interest Special Deduction */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      paddingTop: 6,
                      borderTop: "1px dashed rgba(255, 255, 255, 0.08)",
                    }}
                  >
                    <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                      儲蓄投資特別扣除額（銀行利息，上限 27 萬 · 依法須先從房貸利息中減除）
                    </span>
                    <div style={{ position: "relative", width: 140 }}>
                      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={deductionConfig.savingsInterestTwd || ""}
                        placeholder="0"
                        onChange={(e) =>
                          updateDeduction({
                            savingsInterestTwd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "4px 10px 4px 22px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* 3B: Social Mandatory Insurance (NHI + Labor/National Pension) */}
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: 9,
                    background: "rgba(0, 0, 0, 0.26)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                        社會強制保險（全民健保・勞保／國保）
                      </span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: 999,
                          background: liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                            ? "rgba(16, 185, 129, 0.16)"
                            : "rgba(245, 158, 11, 0.16)",
                          color: liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                            ? "#6ee7b7"
                            : "#fcd34d",
                        }}
                      >
                        {liveCalc.itemizedBreakdown.isSocialInsUncappedRule
                          ? "2026+ 新制：健保與勞保皆全額無上限"
                          : "≤2025 舊制：健保無上限；勞保併入本人 2.4 萬額度"}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        updateDeduction({
                          autoSyncPayrollSocialInsurance:
                            !deductionConfig.autoSyncPayrollSocialInsurance,
                        })
                      }
                      style={{
                        padding: "3px 9px",
                        borderRadius: 6,
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: "pointer",
                        border: deductionConfig.autoSyncPayrollSocialInsurance
                          ? "1px solid rgba(56, 189, 248, 0.5)"
                          : "1px solid rgba(255, 255, 255, 0.14)",
                        background: deductionConfig.autoSyncPayrollSocialInsurance
                          ? "rgba(56, 189, 248, 0.16)"
                          : "rgba(0, 0, 0, 0.25)",
                        color: deductionConfig.autoSyncPayrollSocialInsurance
                          ? "#7dd3fc"
                          : "var(--muted)",
                      }}
                    >
                      {deductionConfig.autoSyncPayrollSocialInsurance
                        ? "● 自動同步薪資單 × 12"
                        : "○ 手動填寫"}
                    </button>
                  </div>

                  {deductionConfig.autoSyncPayrollSocialInsurance && (
                    <div
                      style={{
                        display: "flex",
                        gap: 16,
                        flexWrap: "wrap",
                        fontSize: 12,
                        fontFamily: "monospace",
                        color: "#7dd3fc",
                        padding: "6px 10px",
                        borderRadius: 6,
                        background: "rgba(56, 189, 248, 0.08)",
                      }}
                    >
                      <span>薪資單健保年計：{fmt(liveHealthInsMinor, currency)}</span>
                      <span>薪資單勞保年計：{fmt(liveLaborInsMinor, currency)}</span>
                    </div>
                  )}

                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10 }}>
                    <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                      {deductionConfig.autoSyncPayrollSocialInsurance
                        ? "額外／眷屬・媽媽・二代健保（年）"
                        : "全年全家健保費（無上限）"}
                      <div style={{ position: "relative" }}>
                        <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                        <input
                          type="number"
                          min={0}
                          value={deductionConfig.nhiExtraTwd || ""}
                          placeholder="0"
                          onChange={(e) =>
                            updateDeduction({
                              nhiExtraTwd: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          style={{
                            width: "100%",
                            padding: "5px 10px 5px 22px",
                            fontSize: 12,
                            fontFamily: "monospace",
                            textAlign: "right",
                          }}
                        />
                      </div>
                    </label>

                    <label style={{ fontSize: 11.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                      {deductionConfig.autoSyncPayrollSocialInsurance
                        ? "額外／配偶・媽媽國民年金或勞保（年）"
                        : "全年勞保・國民年金（年）"}
                      <div style={{ position: "relative" }}>
                        <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                        <input
                          type="number"
                          min={0}
                          value={deductionConfig.laborInsExtraTwd || ""}
                          placeholder="0"
                          onChange={(e) =>
                            updateDeduction({
                              laborInsExtraTwd: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          style={{
                            width: "100%",
                            padding: "5px 10px 5px 22px",
                            fontSize: 12,
                            fontFamily: "monospace",
                            textAlign: "right",
                          }}
                        />
                      </div>
                    </label>
                  </div>
                </div>

                {/* 3C: Per-Member Commercial Personal Insurance ($24,000 cap each) */}
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: 9,
                    background: "rgba(0, 0, 0, 0.26)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div>
                      <span style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0" }}>
                        商業人身保險費（每人上限 $24,000／年）
                      </span>
                      {(detectedExpenses?.insuranceMinor ?? 0n) > 0n && (
                        <DetectedExpenseHover
                          title="今年記帳保費來源明細"
                          items={detectedExpenses?.insuranceItems ?? []}
                          totalMinor={detectedExpenses!.insuranceMinor}
                          currency={currency}
                          align="left"
                        >
                          <span
                            style={{
                              marginLeft: 8,
                              fontSize: 11,
                              color: "#fcd34d",
                              fontFamily: "monospace",
                              borderBottom: "1px dashed rgba(252, 211, 77, 0.55)",
                              cursor: "help",
                            }}
                          >
                            今年記帳保費參考：{fmt(detectedExpenses!.insuranceMinor, currency)}（{detectedExpenses!.insuranceCount} 筆）
                          </span>
                        </DetectedExpenseHover>
                      )}
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {deductionConfig.insuranceMembers.length !== clampedDependents && (
                        <button
                          type="button"
                          onClick={syncMembersToHousehold}
                          style={{
                            padding: "4px 9px",
                            borderRadius: 6,
                            fontSize: 11,
                            fontWeight: 600,
                            cursor: "pointer",
                            border: "1px solid rgba(56, 189, 248, 0.35)",
                            background: "rgba(56, 189, 248, 0.1)",
                            color: "#7dd3fc",
                          }}
                        >
                          同步為 {clampedDependents} 位成員
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={fillAllInsuranceMax}
                        style={{
                          padding: "4px 10px",
                          borderRadius: 6,
                          fontSize: 11.5,
                          fontWeight: 700,
                          cursor: "pointer",
                          border: "1px solid rgba(52, 211, 153, 0.45)",
                          background: "rgba(16, 185, 129, 0.16)",
                          color: "#6ee7b7",
                        }}
                      >
                        一鍵全填滿 $24,000
                      </button>
                      <button
                        type="button"
                        onClick={addInsMember}
                        style={{
                          padding: "4px 9px",
                          borderRadius: 6,
                          fontSize: 11.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          border: "1px solid rgba(255, 255, 255, 0.14)",
                          background: "rgba(0, 0, 0, 0.25)",
                          color: "#cbd5e1",
                        }}
                      >
                        ＋ 新增成員
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
                      gap: 10,
                    }}
                  >
                    {deductionConfig.insuranceMembers.map((member, idx) => {
                      const linkedIds = member.linkedBudgetIds ?? [];
                      const linkedTwd = linkedIds.reduce((sum, id) => {
                        const amt = scheduledExpenseAmountById[id];
                        return sum + (amt ? Math.round(Number(amt) / 100) : 0);
                      }, 0);
                      const totalRawTwd = linkedTwd + Math.max(0, member.commercialTwd || 0);
                      const isLegacyMergedRow =
                        !liveCalc.itemizedBreakdown.isSocialInsUncappedRule && idx === 0;
                      const laborTwd =
                        Number(liveCalc.itemizedBreakdown.laborSocialInsRawMinor) / 100;
                      const effTwd = isLegacyMergedRow
                        ? Math.min(24_000, totalRawTwd + laborTwd)
                        : Math.min(24_000, totalRawTwd);
                      const hitCap = effTwd >= 24_000;

                      return (
                        <div
                          key={member.id}
                          style={{
                            display: "flex",
                            flexDirection: "column",
                            gap: 7,
                            padding: "9px 10px",
                            borderRadius: 8,
                            background: "rgba(15, 23, 42, 0.6)",
                            border:
                              linkedIds.length > 0
                                ? "1px solid rgba(56, 189, 248, 0.28)"
                                : "1px solid rgba(255, 255, 255, 0.08)",
                          }}
                        >
                          {/* Row 1: Member Name + Manual/Extra Amount + Recognized Readout + Remove */}
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <input
                              type="text"
                              value={member.label}
                              onChange={(e) => updateInsMember(idx, { label: e.target.value })}
                              placeholder="成員稱謂"
                              style={{
                                width: 118,
                                minWidth: 96,
                                padding: "4px 8px",
                                fontSize: 12,
                                fontWeight: 600,
                                borderRadius: 5,
                                background: "rgba(255,255,255,0.04)",
                                border: "1px solid rgba(255,255,255,0.1)",
                                color: "#e2e8f0",
                              }}
                            />
                            <div style={{ position: "relative", flex: 1, minWidth: 88 }}>
                              <span
                                style={{
                                  position: "absolute",
                                  left: 7,
                                  top: "50%",
                                  transform: "translateY(-50%)",
                                  fontSize: 11,
                                  color: "var(--muted)",
                                }}
                              >
                                $
                              </span>
                              <input
                                type="number"
                                min={0}
                                value={member.commercialTwd || ""}
                                placeholder={linkedIds.length > 0 ? "手動加計" : "手動金額"}
                                onChange={(e) =>
                                  updateInsMember(idx, {
                                    commercialTwd: Math.max(0, Number(e.target.value) || 0),
                                  })
                                }
                                style={{
                                  width: "100%",
                                  padding: "4px 7px 4px 18px",
                                  fontSize: 12,
                                  fontFamily: "monospace",
                                  fontWeight: 700,
                                  textAlign: "right",
                                  borderRadius: 5,
                                  background: "rgba(0,0,0,0.35)",
                                  border: "1px solid rgba(255,255,255,0.14)",
                                  color: "var(--fg)",
                                }}
                              />
                            </div>
                            <span
                              style={{
                                fontFamily: "monospace",
                                fontSize: 11,
                                fontWeight: 700,
                                color: hitCap ? "#34d399" : "var(--muted)",
                                whiteSpace: "nowrap",
                              }}
                              title={`原合計 $${totalRawTwd.toLocaleString()}，認列上限 $24,000`}
                            >
                              →${effTwd.toLocaleString()}
                            </span>
                            {deductionConfig.insuranceMembers.length > 1 && (
                              <button
                                type="button"
                                onClick={() => removeInsMember(idx)}
                                title="移除此成員"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  width: 20,
                                  height: 20,
                                  borderRadius: 4,
                                  border: "none",
                                  background: "transparent",
                                  color: "var(--muted)",
                                  cursor: "pointer",
                                  padding: 0,
                                }}
                              >
                                <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                                  <path
                                    d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5"
                                    stroke="currentColor"
                                    strokeWidth="1.5"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              </button>
                            )}
                          </div>

                          {/* Row 2: Linked Scheduled Expenses (from annual_budgets) */}
                          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 5 }}>
                            {linkedIds.map((bid) => {
                              const opt = scheduledExpenseById.get(bid);
                              const twdVal = opt
                                ? Math.round(Number(opt.twdAnnualMinor) / 100)
                                : 0;
                              return (
                                <span
                                  key={bid}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 5,
                                    padding: "2px 7px",
                                    borderRadius: 999,
                                    fontSize: 10.5,
                                    fontFamily: "monospace",
                                    background: "rgba(56, 189, 248, 0.14)",
                                    border: "1px solid rgba(56, 189, 248, 0.35)",
                                    color: "#bae6fd",
                                  }}
                                >
                                  <span>
                                    ● {opt ? opt.name : "已移除排程"} ${twdVal.toLocaleString()}
                                    {opt && opt.currency !== "TWD"
                                      ? ` (${opt.currency} ${(Number(opt.nativeAnnualMinor) / 100).toLocaleString()})`
                                      : ""}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => unlinkScheduleFromMember(idx, bid)}
                                    title="取消連動此排程"
                                    style={{
                                      border: "none",
                                      background: "transparent",
                                      color: "#7dd3fc",
                                      cursor: "pointer",
                                      padding: 0,
                                      display: "inline-flex",
                                      alignItems: "center",
                                    }}
                                  >
                                    <svg width="9" height="9" viewBox="0 0 12 12" fill="none">
                                      <path
                                        d="M2.5 2.5L9.5 9.5M9.5 2.5L2.5 9.5"
                                        stroke="currentColor"
                                        strokeWidth="1.8"
                                        strokeLinecap="round"
                                      />
                                    </svg>
                                  </button>
                                </span>
                              );
                            })}

                            {scheduledExpenses.length > 0 && (
                              <select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) {
                                    linkScheduleToMember(idx, e.target.value);
                                  }
                                }}
                                style={{
                                  flex: linkedIds.length === 0 ? 1 : "0 1 auto",
                                  minWidth: 145,
                                  padding: "3px 7px",
                                  fontSize: 11,
                                  borderRadius: 5,
                                  background: "rgba(0, 0, 0, 0.3)",
                                  border: "1px dashed rgba(255, 255, 255, 0.16)",
                                  color: "var(--muted)",
                                  cursor: "pointer",
                                }}
                              >
                                <option value="">＋ 連動預訂排程支出…</option>
                                {insuranceScheduleOpts.length > 0 && (
                                  <optgroup label="保險相關排程">
                                    {insuranceScheduleOpts
                                      .filter((s) => !linkedIds.includes(s.id))
                                      .map((s) => {
                                        const twd = Math.round(Number(s.twdAnnualMinor) / 100);
                                        const fxNote =
                                          s.currency !== "TWD"
                                            ? ` · ${s.currency} ${(Number(s.nativeAnnualMinor) / 100).toLocaleString()}`
                                            : "";
                                        return (
                                          <option key={s.id} value={s.id}>
                                            {s.name}（${twd.toLocaleString()}
                                            {fxNote}）
                                          </option>
                                        );
                                      })}
                                  </optgroup>
                                )}
                                {otherScheduleOpts.length > 0 && (
                                  <optgroup label="其他年度固定排程">
                                    {otherScheduleOpts
                                      .filter((s) => !linkedIds.includes(s.id))
                                      .map((s) => {
                                        const twd = Math.round(Number(s.twdAnnualMinor) / 100);
                                        return (
                                          <option key={s.id} value={s.id}>
                                            {s.name}（${twd.toLocaleString()}）
                                          </option>
                                        );
                                      })}
                                  </optgroup>
                                )}
                              </select>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, fontFamily: "monospace" }}>
                    <span style={{ color: "var(--muted)" }}>
                      商業保險認列合計（上限 {fmt(BigInt(deductionConfig.insuranceMembers.length * 24_000 * 100), currency)}）
                    </span>
                    <span style={{ color: "#34d399", fontWeight: 700 }}>
                      {fmt(liveCalc.itemizedBreakdown.commercialInsuranceEffectiveMinor, currency)}
                    </span>
                  </div>
                </div>

                {/* 3D: Medical, Donations, Disaster Loss with One-Click Import from Logged Transactions */}
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: 9,
                    background: "rgba(0, 0, 0, 0.26)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>醫藥及生育費（無上限）</span>
                      {(detectedExpenses?.medicalMinor ?? 0n) > 0n && (
                        <DetectedExpenseHover
                          title="醫藥及生育費來源明細"
                          items={detectedExpenses?.medicalItems ?? []}
                          totalMinor={detectedExpenses!.medicalMinor}
                          currency={currency}
                          align="right"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              updateDeduction({
                                medicalTwd: Math.round(Number(detectedExpenses!.medicalMinor) / 100),
                              })
                            }
                            style={{
                              padding: "1px 6px",
                              borderRadius: 4,
                              fontSize: 10.5,
                              cursor: "pointer",
                              border: "1px solid rgba(245, 158, 11, 0.4)",
                              background: "rgba(245, 158, 11, 0.14)",
                              color: "#fcd34d",
                              fontFamily: "monospace",
                            }}
                          >
                            帶入 {fmt(detectedExpenses!.medicalMinor, currency)}
                          </button>
                        </DetectedExpenseHover>
                      )}
                    </div>
                    <div style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={deductionConfig.medicalTwd || ""}
                        placeholder="0"
                        onChange={(e) =>
                          updateDeduction({ medicalTwd: Math.max(0, Number(e.target.value) || 0) })
                        }
                        style={{
                          width: "100%",
                          padding: "5px 10px 5px 22px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                      <span style={{ fontSize: 11.5, color: "var(--muted)" }}>一般公益捐贈（上限 20%）</span>
                      {(detectedExpenses?.donationMinor ?? 0n) > 0n && (
                        <DetectedExpenseHover
                          title="一般公益捐贈來源明細"
                          items={detectedExpenses?.donationItems ?? []}
                          totalMinor={detectedExpenses!.donationMinor}
                          currency={currency}
                          align="right"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              updateDeduction({
                                donationGeneralTwd: Math.round(
                                  Number(detectedExpenses!.donationMinor) / 100,
                                ),
                              })
                            }
                            style={{
                              padding: "1px 6px",
                              borderRadius: 4,
                              fontSize: 10.5,
                              cursor: "pointer",
                              border: "1px solid rgba(245, 158, 11, 0.4)",
                              background: "rgba(245, 158, 11, 0.14)",
                              color: "#fcd34d",
                              fontFamily: "monospace",
                            }}
                          >
                            帶入 {fmt(detectedExpenses!.donationMinor, currency)}
                          </button>
                        </DetectedExpenseHover>
                      )}
                    </div>
                    <div style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={deductionConfig.donationGeneralTwd || ""}
                        placeholder="0"
                        onChange={(e) =>
                          updateDeduction({
                            donationGeneralTwd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "5px 10px 5px 22px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 11.5, color: "var(--muted)" }}>政府／國防／專案捐贈（無上限）</span>
                    <div style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={deductionConfig.donationUnlimitedTwd || ""}
                        placeholder="0"
                        onChange={(e) =>
                          updateDeduction({
                            donationUnlimitedTwd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "5px 10px 5px 22px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <span style={{ fontSize: 11.5, color: "var(--muted)" }}>災害損失（國稅局核定）</span>
                    <div style={{ position: "relative" }}>
                      <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 11.5, color: "var(--muted)" }}>$</span>
                      <input
                        type="number"
                        min={0}
                        value={deductionConfig.disasterLossTwd || ""}
                        placeholder="0"
                        onChange={(e) =>
                          updateDeduction({
                            disasterLossTwd: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        style={{
                          width: "100%",
                          padding: "5px 10px 5px 22px",
                          fontSize: 12,
                          fontFamily: "monospace",
                          textAlign: "right",
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Collapsible Advanced Special Deductions */}
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAdvancedSpecial((v) => !v)}
                    style={{
                      background: "transparent",
                      border: "none",
                      padding: 0,
                      fontSize: 11.5,
                      color: "var(--muted)",
                      cursor: "pointer",
                    }}
                  >
                    {showAdvancedSpecial ? "▾" : "▸"} 進階特別扣除額（身心障礙・大專學費・長期照顧）
                    {liveCalc.otherSpecialDeductionsMinor > 0n && (
                      <span style={{ marginLeft: 8, color: "#6ee7b7", fontFamily: "monospace" }}>
                        已套用 {fmt(liveCalc.otherSpecialDeductionsMinor, currency)}
                      </span>
                    )}
                  </button>

                  {showAdvancedSpecial && (
                    <div
                      style={{
                        marginTop: 8,
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(195px, 1fr))",
                        gap: 8,
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: "rgba(0, 0, 0, 0.25)",
                        border: "1px solid rgba(255, 255, 255, 0.06)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                        <span style={{ color: "var(--muted)" }}>
                          身心障礙（${(rules.salaryDeductionCapTwd / 10000).toFixed(1)}萬）
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                disabilityCount: Math.max(0, deductionConfig.disabilityCount - 1),
                              })
                            }
                          >
                            −
                          </button>
                          <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                            {deductionConfig.disabilityCount}
                          </span>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                disabilityCount: Math.min(10, deductionConfig.disabilityCount + 1),
                              })
                            }
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                        <span style={{ color: "var(--muted)" }}>大專學費（2.5萬）</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                educationTuitionCount: Math.max(
                                  0,
                                  deductionConfig.educationTuitionCount - 1,
                                ),
                              })
                            }
                          >
                            −
                          </button>
                          <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                            {deductionConfig.educationTuitionCount}
                          </span>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                educationTuitionCount: Math.min(
                                  10,
                                  deductionConfig.educationTuitionCount + 1,
                                ),
                              })
                            }
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
                        <span style={{ color: "var(--muted)" }}>
                          長照（{targetYear >= 2025 ? "18" : "12"}萬·排富）
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                longTermCareCount: Math.max(0, deductionConfig.longTermCareCount - 1),
                              })
                            }
                          >
                            −
                          </button>
                          <span style={{ fontFamily: "monospace", fontWeight: 700, minWidth: 20, textAlign: "center" }}>
                            {deductionConfig.longTermCareCount}
                          </span>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "2px 9px" }}
                            onClick={() =>
                              updateDeduction({
                                longTermCareCount: Math.min(10, deductionConfig.longTermCareCount + 1),
                              })
                            }
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Section 4: Multi-Year Tax Projection */}
          {multiYearTaxRows.length > 1 && (
            <section className="ff3-card" style={{ padding: "16px 18px", margin: 0, overflowX: "auto" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 800, color: "#f8fafc" }}>
                  ④ 多年度所得稅預估（點列可切換試算年度）
                </h2>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>
                  套用目前家庭與列舉扣除設定
                </span>
              </div>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 12,
                  fontFamily: "monospace",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <thead>
                  <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                    <th style={{ textAlign: "left", padding: "6px 6px" }}>所得年</th>
                    <th style={{ textAlign: "left", padding: "6px 6px" }}>繳稅年</th>
                    <th style={{ textAlign: "center", padding: "6px 6px" }}>扣除方式</th>
                    <th style={{ textAlign: "right", padding: "6px 6px" }}>所得總額</th>
                    <th style={{ textAlign: "right", padding: "6px 6px" }}>所得淨額</th>
                    <th style={{ textAlign: "center", padding: "6px 6px" }}>級距</th>
                    <th style={{ textAlign: "right", padding: "6px 6px" }}>全年應納</th>
                    <th style={{ textAlign: "right", padding: "6px 6px" }}>補繳／退稅</th>
                  </tr>
                </thead>
                <tbody>
                  {multiYearTaxRows.map(({ row, calc }) => {
                    const isCur = row.year === targetYear;
                    return (
                      <tr
                        key={row.year}
                        onClick={() => setTargetYear(row.year)}
                        className="hover-row"
                        style={{
                          cursor: "pointer",
                          background: isCur ? "rgba(56, 189, 248, 0.12)" : "transparent",
                          borderBottom: "1px solid rgba(255,255,255,0.05)",
                        }}
                      >
                        <td style={{ padding: "7px 6px", fontWeight: 700, color: isCur ? "#7dd3fc" : "var(--fg)" }}>
                          {row.year}
                        </td>
                        <td style={{ padding: "7px 6px", color: "#93c5fd" }}>{row.year + 1}/05</td>
                        <td style={{ textAlign: "center", padding: "7px 6px" }}>
                          <span
                            style={{
                              fontSize: 10.5,
                              padding: "1px 6px",
                              borderRadius: 4,
                              background:
                                calc.appliedDeductionMethod === "itemized"
                                  ? "rgba(16, 185, 129, 0.18)"
                                  : "rgba(148, 163, 184, 0.16)",
                              color:
                                calc.appliedDeductionMethod === "itemized" ? "#6ee7b7" : "#cbd5e1",
                            }}
                          >
                            {calc.appliedDeductionMethod === "itemized" ? "列舉" : "標準"}
                          </span>
                        </td>
                        <td style={{ textAlign: "right", padding: "7px 6px" }}>
                          {fmt(calc.totalIncomeMinor, currency)}
                        </td>
                        <td style={{ textAlign: "right", padding: "7px 6px", color: "#93c5fd" }}>
                          {fmt(calc.netTaxableIncomeMinor, currency)}
                        </td>
                        <td style={{ textAlign: "center", padding: "7px 6px", fontWeight: 700, color: calc.bracketRatePercent >= 30 ? "#f87171" : "#fbbf24" }}>
                          {calc.bracketRatePercent}%
                        </td>
                        <td style={{ textAlign: "right", padding: "7px 6px" }}>
                          {fmt(calc.calculatedTaxMinor, currency)}
                        </td>
                        <td style={{ textAlign: "right", padding: "7px 6px", fontWeight: 800, color: calc.refundMinor > 0n ? "#34d399" : "#fbbf24" }}>
                          {calc.refundMinor > 0n
                            ? `退 +${fmt(calc.refundMinor, currency)}`
                            : fmt(calc.taxDueMinor, currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          )}
        </div>

        {/* RIGHT COLUMN: Sticky Real-Time Tax Dashboard */}
        <aside className="tax-sticky-summary" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Hero Tax Result Card */}
          <div
            className="ff3-card"
            style={{
              padding: "18px 20px",
              margin: 0,
              background:
                liveCalc.refundMinor > 0n
                  ? "linear-gradient(135deg, rgba(16, 185, 129, 0.16) 0%, rgba(15, 23, 42, 0.96) 65%)"
                  : "linear-gradient(135deg, rgba(245, 158, 11, 0.15) 0%, rgba(15, 23, 42, 0.96) 65%)",
              border:
                liveCalc.refundMinor > 0n
                  ? "1px solid rgba(52, 211, 153, 0.4)"
                  : "1px solid rgba(245, 158, 11, 0.4)",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: "#bae6fd" }}>
                {liveCalc.refundMinor > 0n
                  ? `${rules.filingYear} 年 5 月預計退稅`
                  : `${rules.filingYear} 年 5 月預計補繳`}
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.08)",
                  color: "#e2e8f0",
                  fontFamily: "monospace",
                }}
              >
                級距 {liveCalc.bracketRatePercent}% · 實質 {liveCalc.effectiveTaxRatePct}%
              </span>
            </div>

            <div
              style={{
                fontSize: 30,
                fontWeight: 900,
                fontFamily: "monospace",
                color: liveCalc.refundMinor > 0n ? "#34d399" : "#fbbf24",
                marginTop: 6,
                letterSpacing: "-0.5px",
              }}
            >
              {liveCalc.refundMinor > 0n
                ? `+${fmt(liveCalc.refundMinor, currency)}`
                : fmt(liveCalc.taxDueMinor, currency)}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: 12,
                fontFamily: "monospace",
                color: "var(--muted)",
                marginTop: 8,
                paddingTop: 8,
                borderTop: "1px solid rgba(255,255,255,0.08)",
              }}
            >
              <span>全年應納：{fmt(liveCalc.calculatedTaxMinor, currency)}</span>
              <span style={{ color: "#34d399" }}>已預扣：−{fmt(effectiveWithheldMinor, currency)}</span>
            </div>

            {liveCalc.taxDueMinor > 0n && installmentCount > 1 && (
              <div style={{ fontSize: 11.5, color: "#fde68a", marginTop: 6, fontFamily: "monospace" }}>
                分 {installmentCount} 期（{rules.filingYear} 年 {liveCalc.installmentMonths.join("/")} 月）每期{" "}
                {fmt(liveCalc.installmentAmountMinor, currency)}
              </div>
            )}
          </div>

          {/* Standard vs Itemized Visual Comparison */}
          <div className="ff3-card" style={{ padding: "14px 16px", margin: 0 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
                標準 vs 列舉扣除額比較
              </span>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: liveCalc.appliedDeductionMethod === "itemized" ? "#6ee7b7" : "#7dd3fc",
                }}
              >
                目前採用：{liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除" : "標準扣除"}
              </span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: "monospace", fontSize: 11.5 }}>
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                  <span style={{ color: "var(--muted)" }}>標準扣除額</span>
                  <span>{fmt(stdMinor, currency)}</span>
                </div>
                <div style={{ height: 7, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      width: `${stdBarPct}%`,
                      background:
                        liveCalc.appliedDeductionMethod === "standard" ? "#38bdf8" : "rgba(148,163,184,0.45)",
                      borderRadius: 999,
                      transition: "width 0.25s ease",
                    }}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                  <span style={{ color: "var(--muted)" }}>列舉扣除額合計</span>
                  <span style={{ color: "#6ee7b7", fontWeight: 700 }}>{fmt(itemMinor, currency)}</span>
                </div>
                <div style={{ height: 7, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                  <div
                    style={{
                      height: "100%",
                      width: `${itemBarPct}%`,
                      background:
                        liveCalc.appliedDeductionMethod === "itemized" ? "#10b981" : "rgba(52,211,153,0.45)",
                      borderRadius: 999,
                      transition: "width 0.25s ease",
                    }}
                  />
                </div>
              </div>
            </div>

            <div
              style={{
                marginTop: 10,
                padding: "8px 10px",
                borderRadius: 7,
                fontSize: 11.5,
                background:
                  liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n
                    ? "rgba(16, 185, 129, 0.14)"
                    : "rgba(255, 255, 255, 0.04)",
                color:
                  liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n ? "#6ee7b7" : "var(--muted)",
              }}
            >
              {liveCalc.itemizedBreakdown.taxSavedByItemizedMinor > 0n ? (
                <>
                  走列舉比標準多扣 <strong>{fmt(liveCalc.itemizedBreakdown.itemizedAdvantageMinor, currency)}</strong>
                  ，預估直接省稅{" "}
                  <strong>{fmt(liveCalc.itemizedBreakdown.taxSavedByItemizedMinor, currency)}</strong>
                </>
              ) : itemMinor < stdMinor ? (
                <>
                  列舉尚差 <strong>{fmt(stdMinor - itemMinor, currency)}</strong> 才會超過標準扣除額
                </>
              ) : (
                "列舉與標準扣除額相同"
              )}
            </div>
          </div>

          {/* Progressive Tax Bracket Meter */}
          <div className="ff3-card" style={{ padding: "14px 16px", margin: 0 }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0", marginBottom: 8 }}>
              累進稅率級距位置
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
              {liveCalc.ruleSet.brackets.map((b, idx) => {
                const active = idx === bracketInfo.currentIdx;
                const passed = idx < bracketInfo.currentIdx;
                return (
                  <div
                    key={b.ratePercent}
                    style={{
                      padding: "6px 4px",
                      borderRadius: 6,
                      textAlign: "center",
                      fontFamily: "monospace",
                      fontSize: 11.5,
                      fontWeight: active ? 800 : 600,
                      border: active
                        ? "1px solid #f59e0b"
                        : "1px solid rgba(255, 255, 255, 0.07)",
                      background: active
                        ? "rgba(245, 158, 11, 0.22)"
                        : passed
                          ? "rgba(56, 189, 248, 0.14)"
                          : "rgba(0, 0, 0, 0.25)",
                      color: active ? "#fde68a" : passed ? "#7dd3fc" : "var(--muted)",
                    }}
                  >
                    {b.ratePercent}%
                  </div>
                );
              })}
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 8, lineHeight: 1.5 }}>
              {bracketInfo.prev && (
                <div>
                  • 再多{" "}
                  <strong style={{ color: "#6ee7b7", fontFamily: "monospace" }}>
                    ${bracketInfo.toDropBracket.toLocaleString()}
                  </strong>{" "}
                  免稅／扣除額即可降回 {bracketInfo.prev.ratePercent}% 級距
                </div>
              )}
              {bracketInfo.next && bracketInfo.toNextBracket !== null && (
                <div>
                  • 距離跨入 {bracketInfo.next.ratePercent}% 級距還有{" "}
                  <strong style={{ color: "#fcd34d", fontFamily: "monospace" }}>
                    ${bracketInfo.toNextBracket.toLocaleString()}
                  </strong>{" "}
                  空間
                </div>
              )}
            </div>
          </div>

          {/* Waterfall Breakdown */}
          <div className="ff3-card" style={{ padding: "14px 16px", margin: 0, overflow: "visible" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
                完整計稅瀑布明細
              </span>
              <span style={{ fontSize: 10.5, color: "var(--muted)" }}>滑鼠移上各列看細項</span>
            </div>
            {(() => {
              const generalMembers = Math.max(0, clampedDependents - clampedElderly);
              const grossIncomeDetails: WaterfallDetailLine[] = [
                {
                  label: "本人全年薪資毛額",
                  sub: "月薪收入項目 × 12（未扣免稅前）",
                  value: fmt(liveGrossMinor, currency),
                },
                ...(effectiveBonusMinor > 0n
                  ? [
                      {
                        label: `年度獎金（${compensation?.bonusRatePct ?? 15}%）`,
                        value: fmt(effectiveBonusMinor, currency),
                      },
                    ]
                  : []),
                ...(effectiveRsuMinor > 0n
                  ? [
                      {
                        label: `GSU 股票所得（${compensation?.rsuTotalShares ?? 0} 股）`,
                        value: fmt(effectiveRsuMinor, currency),
                      },
                    ]
                  : []),
                ...(effectiveSpouseSalaryMinor > 0n
                  ? [{ label: "配偶年薪資", value: fmt(effectiveSpouseSalaryMinor, currency) }]
                  : []),
                ...(effectiveOtherMinor > 0n
                  ? [{ label: "其他應稅所得", value: fmt(effectiveOtherMinor, currency) }]
                  : []),
              ];

              const exemptDetails: WaterfallDetailLine[] =
                taxExemptPayrollLines.length > 0
                  ? taxExemptPayrollLines.map((l) => ({
                      label: l.name,
                      sub: `${fmt(l.monthlyMinor, currency)}／月 × 12`,
                      value: `−${fmt(l.annualMinor, currency)}`,
                      color: "#6ee7b7",
                    }))
                  : [
                      {
                        label: "尚無標記免稅項目",
                        sub: "可至薪資管理將勞退自提等開啟免稅",
                        value: fmt(0n, currency),
                      },
                    ];

              const exemptionDetails: WaterfallDetailLine[] = [
                ...(generalMembers > 0
                  ? [
                      {
                        label: `一般免稅額（${generalMembers} 人）`,
                        sub: `每人 $${rules.generalExemptionTwd.toLocaleString()}`,
                        value: `−$${(generalMembers * rules.generalExemptionTwd).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(clampedElderly > 0
                  ? [
                      {
                        label: `滿 70 歲長輩（${clampedElderly} 人）`,
                        sub: `每人 $${rules.seniorExemptionTwd.toLocaleString()}（+50%）`,
                        value: `−$${(clampedElderly * rules.seniorExemptionTwd).toLocaleString()}`,
                        color: "#fcd34d",
                      },
                    ]
                  : []),
              ];

              const ib = liveCalc.itemizedBreakdown;
              const generalDedDetails: WaterfallDetailLine[] =
                liveCalc.appliedDeductionMethod === "itemized"
                  ? [
                      ...(ib.mortgageInterestEffectiveMinor > 0n
                        ? [
                            {
                              label: "自用住宅購屋借款利息",
                              sub:
                                ib.savingsInterestDeductionMinor > 0n
                                  ? `原 ${fmt(ib.mortgageInterestRawMinor, currency)} − 儲蓄利息，上限 $300,000`
                                  : "上限 $300,000／戶",
                              value: `−${fmt(ib.mortgageInterestEffectiveMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.nhiMinor > 0n
                        ? [
                            {
                              label: "全民健保費（無上限）",
                              value: `−${fmt(ib.nhiMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.laborSocialInsUncappedMinor > 0n
                        ? [
                            {
                              label: "勞保／國保（2026+ 無上限）",
                              value: `−${fmt(ib.laborSocialInsUncappedMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.commercialInsuranceEffectiveMinor > 0n
                        ? [
                            {
                              label: `商業人身保險（${deductionConfig.insuranceMembers.length} 人）`,
                              sub: deductionConfig.insuranceMembers
                                .map((m, i) => {
                                  const linkedTwd = (m.linkedBudgetIds ?? []).reduce((s, id) => {
                                    const amt = scheduledExpenseAmountById[id];
                                    return s + (amt ? Math.round(Number(amt) / 100) : 0);
                                  }, 0);
                                  const rawTwd = linkedTwd + Math.max(0, m.commercialTwd || 0);
                                  const labor =
                                    !ib.isSocialInsUncappedRule && i === 0
                                      ? Number(ib.laborSocialInsRawMinor) / 100
                                      : 0;
                                  const eff = Math.min(24_000, rawTwd + labor);
                                  return `${m.label} $${eff.toLocaleString()}`;
                                })
                                .join(" · "),
                              value: `−${fmt(ib.commercialInsuranceEffectiveMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.medicalMinor > 0n
                        ? [
                            {
                              label: "醫藥及生育費（無上限）",
                              value: `−${fmt(ib.medicalMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.donationEffectiveMinor > 0n
                        ? [
                            {
                              label: "公益／政府捐贈",
                              value: `−${fmt(ib.donationEffectiveMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                      ...(ib.disasterLossMinor > 0n
                        ? [
                            {
                              label: "災害損失",
                              value: `−${fmt(ib.disasterLossMinor, currency)}`,
                              color: "#6ee7b7",
                            },
                          ]
                        : []),
                    ]
                  : [
                      {
                        label: marriedFilingJointly ? "夫妻合併標準扣除額" : "單身標準扣除額",
                        sub: `目前列舉合計 ${fmt(ib.itemizedTotalMinor, currency)}`,
                        value: `−${fmt(liveCalc.standardDeductionMinor, currency)}`,
                        color: "#7dd3fc",
                      },
                    ];

              const totalDeductionsDetails: WaterfallDetailLine[] = [
                {
                  label: `免稅額（${clampedDependents} 人）`,
                  value: `−${fmt(liveCalc.exemptionsMinor, currency)}`,
                  color: "#6ee7b7",
                },
                {
                  label: liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除額" : "標準扣除額",
                  value: `−${fmt(liveCalc.appliedGeneralDeductionMinor, currency)}`,
                  color: "#6ee7b7",
                },
                {
                  label: "薪資特別扣除額",
                  value: `−${fmt(liveCalc.salaryDeductionMinor, currency)}`,
                  color: "#6ee7b7",
                },
                ...(liveCalc.childDeductionMinor > 0n
                  ? [
                      {
                        label: `幼兒學前特扣（${youngChildrenCount} 位）`,
                        value: `−${fmt(liveCalc.childDeductionMinor, currency)}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(liveCalc.savingsInterestDeductionMinor > 0n
                  ? [
                      {
                        label: "儲蓄投資特扣",
                        value: `−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(liveCalc.otherSpecialDeductionsMinor > 0n
                  ? [
                      {
                        label: "進階特別扣除額",
                        value: `−${fmt(liveCalc.otherSpecialDeductionsMinor, currency)}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
                ...(liveCalc.basicLivingDiffMinor > 0n
                  ? [
                      {
                        label: "基本生活費差額",
                        value: `−${fmt(liveCalc.basicLivingDiffMinor, currency)}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
              ];

              const salaryDedDetails: WaterfallDetailLine[] = [
                {
                  label: "本人薪資特別扣除額",
                  sub: `上限 $${rules.salaryDeductionCapTwd.toLocaleString()}`,
                  value: `−$${Math.min(Math.round(Number(effectiveGrossMinor + effectiveBonusMinor) / 100), rules.salaryDeductionCapTwd).toLocaleString()}`,
                  color: "#6ee7b7",
                },
                ...(effectiveSpouseSalaryMinor > 0n
                  ? [
                      {
                        label: "配偶薪資特別扣除額",
                        sub: `上限 $${rules.salaryDeductionCapTwd.toLocaleString()}`,
                        value: `−$${Math.min(Math.round(Number(effectiveSpouseSalaryMinor) / 100), rules.salaryDeductionCapTwd).toLocaleString()}`,
                        color: "#6ee7b7",
                      },
                    ]
                  : []),
              ];

              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 12, fontFamily: "monospace" }}>
                  {/* 1. Pre-Exempt Gross Total */}
                  <WaterfallHoverRow
                    label="所得總額（未扣免稅前）"
                    value={fmt(totalPreExemptIncomeMinor, currency)}
                    labelColor="#f8fafc"
                    valueColor="#f8fafc"
                    bold
                    detailsTitle="全年所得毛額組成"
                    details={grossIncomeDetails}
                  />

                  {/* 2. Tax-Exempt Payroll Deductions (e.g. 勞退自提) */}
                  <WaterfallHoverRow
                    label="− 免計入應稅薪資（勞退自提等）"
                    value={`−${fmt(liveTaxExemptMinor, currency)}`}
                    labelColor="#6ee7b7"
                    valueColor="#6ee7b7"
                    detailsTitle="免稅薪資／勞退自提明細"
                    details={exemptDetails}
                    footerNote="發薪即免計入扣繳憑單，無論標扣或列舉皆可減稅"
                  />

                  {/* 3. Reported Gross Taxable Income */}
                  <WaterfallHoverRow
                    label="＝ 申報綜合所得總額"
                    value={fmt(liveCalc.totalIncomeMinor, currency)}
                    labelColor="#e2e8f0"
                    valueColor="#e2e8f0"
                    bold
                    topBorder
                    detailsTitle="報稅申報所得總額"
                    details={[
                      { label: "所得毛額", value: fmt(totalPreExemptIncomeMinor, currency) },
                      {
                        label: "減：免計入應稅薪資",
                        value: `−${fmt(liveTaxExemptMinor, currency)}`,
                        color: "#6ee7b7",
                      },
                    ]}
                  />

                  {/* 4. Total Exemptions & Deductions Summary + Sub-rows */}
                  <WaterfallHoverRow
                    label="− 免稅與各項扣除總額"
                    value={`−${fmt(liveCalc.totalDeductionsMinor, currency)}`}
                    labelColor="#34d399"
                    valueColor="#34d399"
                    bold
                    topBorder
                    detailsTitle="免稅額與各項扣除加總"
                    details={totalDeductionsDetails}
                  />

                  <WaterfallHoverRow
                    label={`· 免稅額（${clampedDependents} 人）`}
                    value={`−${fmt(liveCalc.exemptionsMinor, currency)}`}
                    labelColor="var(--muted)"
                    valueColor="#34d399"
                    indent
                    detailsTitle="申報戶免稅額明細"
                    details={exemptionDetails}
                  />

                  <WaterfallHoverRow
                    label={`· ${liveCalc.appliedDeductionMethod === "itemized" ? "列舉扣除額" : "標準扣除額"}`}
                    value={`−${fmt(liveCalc.appliedGeneralDeductionMinor, currency)}`}
                    labelColor="var(--muted)"
                    valueColor="#34d399"
                    indent
                    detailsTitle={
                      liveCalc.appliedDeductionMethod === "itemized"
                        ? "列舉扣除額細項"
                        : "標準扣除額"
                    }
                    details={generalDedDetails}
                    footerNote={
                      liveCalc.appliedDeductionMethod === "itemized" && ib.taxSavedByItemizedMinor > 0n
                        ? `較標準扣除多扣 ${fmt(ib.itemizedAdvantageMinor, currency)}，省稅 ${fmt(ib.taxSavedByItemizedMinor, currency)}`
                        : undefined
                    }
                  />

                  <WaterfallHoverRow
                    label="· 薪資特別扣除額"
                    value={`−${fmt(liveCalc.salaryDeductionMinor, currency)}`}
                    labelColor="var(--muted)"
                    valueColor="#34d399"
                    indent
                    detailsTitle="薪資所得特別扣除額"
                    details={salaryDedDetails}
                  />

                  {liveCalc.childDeductionMinor > 0n && (
                    <WaterfallHoverRow
                      label={`· 幼兒學前特扣（${youngChildrenCount} 位）`}
                      value={`−${fmt(liveCalc.childDeductionMinor, currency)}`}
                      labelColor="var(--muted)"
                      valueColor="#34d399"
                      indent
                      detailsTitle="幼兒學前特別扣除額（不排富）"
                      details={[
                        {
                          label: "第 1 名 6 歲以下子女",
                          value: `−$${rules.childDeductionFirstTwd.toLocaleString()}`,
                          color: "#6ee7b7",
                        },
                        ...(youngChildrenCount > 1
                          ? [
                              {
                                label: `第 2 名起（${youngChildrenCount - 1} 位）`,
                                sub: `每位 $${rules.childDeductionAdditionalTwd.toLocaleString()}`,
                                value: `−$${((youngChildrenCount - 1) * rules.childDeductionAdditionalTwd).toLocaleString()}`,
                                color: "#6ee7b7",
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}

                  {liveCalc.savingsInterestDeductionMinor > 0n && (
                    <WaterfallHoverRow
                      label="· 儲蓄投資特扣"
                      value={`−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`}
                      labelColor="var(--muted)"
                      valueColor="#34d399"
                      indent
                      detailsTitle="儲蓄投資特別扣除額"
                      details={[
                        {
                          label: "銀行定存／活存利息（上限 $270,000）",
                          value: `−${fmt(liveCalc.savingsInterestDeductionMinor, currency)}`,
                          color: "#6ee7b7",
                        },
                      ]}
                    />
                  )}

                  {liveCalc.otherSpecialDeductionsMinor > 0n && (
                    <WaterfallHoverRow
                      label="· 進階特別扣除額"
                      value={`−${fmt(liveCalc.otherSpecialDeductionsMinor, currency)}`}
                      labelColor="var(--muted)"
                      valueColor="#34d399"
                      indent
                      detailsTitle="進階特別扣除額明細"
                      details={[
                        ...(deductionConfig.disabilityCount > 0
                          ? [
                              {
                                label: `身心障礙（${deductionConfig.disabilityCount} 人）`,
                                value: `−$${(deductionConfig.disabilityCount * rules.salaryDeductionCapTwd).toLocaleString()}`,
                                color: "#6ee7b7",
                              },
                            ]
                          : []),
                        ...(deductionConfig.educationTuitionCount > 0
                          ? [
                              {
                                label: `大專教育學費（${deductionConfig.educationTuitionCount} 人）`,
                                value: `−$${(deductionConfig.educationTuitionCount * 25_000).toLocaleString()}`,
                                color: "#6ee7b7",
                              },
                            ]
                          : []),
                        ...(deductionConfig.longTermCareCount > 0
                          ? [
                              {
                                label: `長期照顧（${deductionConfig.longTermCareCount} 人）`,
                                value: `−$${(deductionConfig.longTermCareCount * (targetYear >= 2025 ? 180_000 : 120_000)).toLocaleString()}`,
                                color: "#6ee7b7",
                              },
                            ]
                          : []),
                      ]}
                    />
                  )}

                  {liveCalc.basicLivingDiffMinor > 0n && (
                    <WaterfallHoverRow
                      label="· 基本生活費差額"
                      value={`−${fmt(liveCalc.basicLivingDiffMinor, currency)}`}
                      labelColor="var(--muted)"
                      valueColor="#34d399"
                      indent
                      detailsTitle="基本生活費差額（納稅者權利保護法）"
                      details={[
                        {
                          label: `基本生活費總額（${clampedDependents} 人 × $${rules.basicLivingExpensePerPersonTwd.toLocaleString()}）`,
                          value: fmt(liveCalc.basicLivingTotalMinor, currency),
                        },
                        {
                          label: "差額加計扣除",
                          value: `−${fmt(liveCalc.basicLivingDiffMinor, currency)}`,
                          color: "#6ee7b7",
                        },
                      ]}
                    />
                  )}

                  {/* 5. Net Taxable Income & Tax */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      fontWeight: 700,
                      color: "#93c5fd",
                      paddingTop: 6,
                      borderTop: "1px dashed rgba(255,255,255,0.1)",
                    }}
                  >
                    <span>＝ 綜合所得淨額</span>
                    <span>{fmt(liveCalc.netTaxableIncomeMinor, currency)}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", color: "var(--muted)", fontSize: 11 }}>
                    <span>× {liveCalc.bracketRatePercent}% − 累進差額 {fmt(liveCalc.bracketProgressiveDifferenceMinor, currency)}</span>
                    <span style={{ color: "#f8fafc", fontWeight: 700 }}>
                      {fmt(liveCalc.calculatedTaxMinor, currency)}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Save & Sync Buttons */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="btn"
                disabled={saveMutation.isPending || applyBudgetMutation.isPending}
                onClick={handleSaveAndSync}
                style={{
                  width: "100%",
                  padding: "9px 14px",
                  fontSize: 13,
                  fontWeight: 800,
                  background: "rgba(245, 158, 11, 0.22)",
                  border: "1px solid rgba(245, 158, 11, 0.55)",
                  color: "#fde68a",
                }}
              >
                {saveMutation.isPending || applyBudgetMutation.isPending
                  ? "儲存與同步中…"
                  : installmentCount <= 1
                    ? `儲存並同步至 ${rules.filingYear} 年 5 月預算`
                    : `儲存並同步至 ${rules.filingYear} 年 6 月起分 ${installmentCount} 期`}
              </button>

              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={saveMutation.isPending}
                  onClick={handleSaveOnly}
                  style={{ flex: 1, fontSize: 12, padding: "6px 10px" }}
                >
                  僅儲存試算設定
                </button>
                <Link
                  href="/budgets"
                  className="btn ghost"
                  style={{ flex: 1, fontSize: 12, padding: "6px 10px", textAlign: "center" }}
                >
                  前往預算管理 ↗
                </Link>
              </div>

              {isDirty && !actionMsg && (
                <div style={{ fontSize: 11, color: "#fcd34d", textAlign: "center" }}>
                  ● 有未儲存的變更（右側金額已即時試算）
                </div>
              )}
              {actionMsg && (
                <div style={{ fontSize: 11.5, color: "#34d399", textAlign: "center" }}>
                  ✓ {actionMsg}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
      </>
      )}
    </div>
  );
}
