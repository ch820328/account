"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  calculateTaiwanTax,
  createDefaultDeductionConfig,
  normalizeDeductionConfig,
  resolveTaxRulesForYear,
  type TaiwanTaxDeductionConfig,
  type TaiwanTaxRuleSet,
  type TaxDeductionMode,
} from "@acc/core/tax";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";

interface TaxEstimateData {
  year: number;
  grossIncomeMinor: bigint;
  bonusIncomeMinor: bigint;
  stockGsuIncomeMinor: bigint;
  otherIncomeMinor: bigint;
  dependentsCount: number;
  elderlyDependentsCount: number;
  marriedFilingJointly: boolean;
  spouseHasSalary: boolean;
  spouseSalaryMinor?: bigint;
  youngChildrenCount: number;
  autoSyncIncome: boolean;
  withheldTaxMinor: bigint;
  installmentCount: number;
  installmentStartMonth: number;
  deductionConfig?: TaiwanTaxDeductionConfig | null;
  liveMortgageInterestMinor?: bigint;
  liveHealthInsMinor?: bigint;
  liveLaborInsMinor?: bigint;
  accountId: string | null;
}

interface MultiYearForecastRow {
  year: number;
  rsuShares: number;
  annualPayrollNetMinor: bigint;
  annualPayrollGrossMinor: bigint;
  annualBonusMinor: bigint;
  annualWithheldTaxMinor: bigint;
  annualRsuMinor: bigint;
  annualRsuTaxableMinor?: bigint;
  annualRsuSellableMinor: bigint;
  annualRsuRetainedMinor: bigint;
  annualCashIncomeMinor: bigint;
  annualSpendableIncomeMinor: bigint;
  totalAnnualIncomeMinor: bigint;
}

interface TaiwanTaxPanelProps {
  targetYear: number;
  currency: string;
  taxEstimate: TaxEstimateData | undefined;
  liveGrossMinor: bigint;
  liveBonusMinor: bigint;
  liveRsuMinor: bigint;
  liveWithheldMinor: bigint;
  livePensionSelfMinor?: bigint;
  multiYearForecast?: MultiYearForecastRow[];
  taxRuleVersions?: TaiwanTaxRuleSet[];
}

function minorToTwdStr(minor: bigint): string {
  return String(Math.round(Number(minor) / 100));
}

function twdStrToMinor(s: string): bigint {
  const n = Number(s.replace(/,/g, "").trim());
  if (!Number.isFinite(n) || n <= 0) return 0n;
  return BigInt(Math.round(n * 100));
}

export function TaiwanTaxPanel({
  targetYear,
  currency,
  taxEstimate,
  liveGrossMinor,
  liveBonusMinor,
  liveRsuMinor,
  liveWithheldMinor,
  livePensionSelfMinor = 0n,
  multiYearForecast = [],
  taxRuleVersions,
}: TaiwanTaxPanelProps) {
  const utils = trpc.useUtils();
  const [expanded, setExpanded] = useState(true);
  const [showRulesEditor, setShowRulesEditor] = useState(false);
  const [showItemizedSection, setShowItemizedSection] = useState(true);
  const [showAdvancedSpecial, setShowAdvancedSpecial] = useState(false);

  const [marriedFilingJointly, setMarriedFilingJointly] = useState<boolean>(
    taxEstimate?.marriedFilingJointly ?? true,
  );
  const [spouseSalaryStr, setSpouseSalaryStr] = useState<string>(
    minorToTwdStr(taxEstimate?.spouseSalaryMinor ?? 0n),
  );
  const [dependentsCount, setDependentsCount] = useState<number>(taxEstimate?.dependentsCount ?? 4);
  const [elderlyDependentsCount, setElderlyDependentsCount] = useState<number>(
    taxEstimate?.elderlyDependentsCount ?? 0,
  );
  const [youngChildrenCount, setYoungChildrenCount] = useState<number>(
    taxEstimate?.youngChildrenCount ?? 1,
  );
  const [installmentCount, setInstallmentCount] = useState<number>(
    taxEstimate?.installmentCount ?? 1,
  );
  const [otherIncomeStr, setOtherIncomeStr] = useState<string>(
    minorToTwdStr(taxEstimate?.otherIncomeMinor ?? 0n),
  );
  const [deductionConfig, setDeductionConfig] = useState<TaiwanTaxDeductionConfig>(() =>
    normalizeDeductionConfig(
      taxEstimate?.deductionConfig,
      taxEstimate?.dependentsCount ?? 4,
      taxEstimate?.marriedFilingJointly ?? true,
      taxEstimate?.youngChildrenCount ?? 1,
    ),
  );

  const [mofStatusMsg, setMofStatusMsg] = useState<string | null>(null);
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
  }, [
    taxEstimate?.year,
    taxEstimate?.marriedFilingJointly,
    taxEstimate?.spouseSalaryMinor,
    taxEstimate?.dependentsCount,
    taxEstimate?.elderlyDependentsCount,
    taxEstimate?.youngChildrenCount,
    taxEstimate?.installmentCount,
    taxEstimate?.deductionConfig,
  ]);

  const liveMortgageInterestMinor = taxEstimate?.liveMortgageInterestMinor ?? 0n;
  const liveHealthInsMinor = taxEstimate?.liveHealthInsMinor ?? 0n;
  const liveLaborInsMinor = taxEstimate?.liveLaborInsMinor ?? 0n;

  const updateDeduction = (patch: Partial<TaiwanTaxDeductionConfig>) => {
    setDeductionConfig((prev) => ({ ...prev, ...patch }));
  };

  const updateInsMember = (idx: number, patch: Partial<{ label: string; commercialTwd: number }>) => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    }));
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
        },
      ],
    }));
  };

  const removeInsMember = (idx: number) => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.filter((_, i) => i !== idx),
    }));
  };

  const fillAllInsuranceMax = () => {
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: prev.insuranceMembers.map((m) => ({ ...m, commercialTwd: 24000 })),
    }));
  };

  const syncMembersToHousehold = () => {
    const fresh = createDefaultDeductionConfig(clampedDependents, marriedFilingJointly, youngChildrenCount);
    setDeductionConfig((prev) => ({
      ...prev,
      insuranceMembers: fresh.insuranceMembers.map((m, idx) => ({
        ...m,
        label: prev.insuranceMembers[idx]?.label || m.label,
        commercialTwd: prev.insuranceMembers[idx]?.commercialTwd ?? 0,
      })),
    }));
  };

  // Always auto-sync live pre-tax salary (minus tax-exempt voluntary pension), March 15% bonus, and 100% GSU
  const effectiveGrossMinor =
    liveGrossMinor > livePensionSelfMinor ? liveGrossMinor - livePensionSelfMinor : liveGrossMinor;
  const effectiveBonusMinor = liveBonusMinor;
  const effectiveRsuMinor = liveRsuMinor;
  const effectiveWithheldMinor = liveWithheldMinor;
  const effectiveOtherMinor = twdStrToMinor(otherIncomeStr);
  const effectiveSpouseSalaryMinor = marriedFilingJointly ? twdStrToMinor(spouseSalaryStr) : 0n;
  const effectiveSpouseHasSalary = effectiveSpouseSalaryMinor > 0n;

  const minMembers = marriedFilingJointly ? 2 : 1;
  const clampedDependents = Math.max(minMembers, dependentsCount);
  const clampedElderly = Math.min(clampedDependents, Math.max(0, elderlyDependentsCount));

  const rules = useMemo(
    () => resolveTaxRulesForYear(targetYear, taxRuleVersions),
    [targetYear, taxRuleVersions],
  );

  // Versioned rule editor state (allows adding/updating any effectiveFromYear without touching code)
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

  const effectiveStartMonth = installmentCount <= 1 ? 5 : 6;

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
  ]);

  const multiYearTaxRows = useMemo(() => {
    return multiYearForecast.map((row) => {
      const rowGross =
        row.annualPayrollGrossMinor > livePensionSelfMinor
          ? row.annualPayrollGrossMinor - livePensionSelfMinor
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
      });
      return { row, calc };
    });
  }, [
    multiYearForecast,
    taxRuleVersions,
    livePensionSelfMinor,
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
  ]);

  const saveMutation = trpc.annualBudgets.saveTaxEstimate.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.annualBudgets.getTaxEstimate.invalidate(),
      ]);
      setActionMsg("已儲存設定，預算管理中的動態所得稅項目已同步更新");
      setTimeout(() => setActionMsg(null), 3500);
    },
  });

  const applyBudgetMutation = trpc.annualBudgets.applyTaxToCashflow.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.annualBudgets.list.invalidate(),
      ]);
      setActionMsg(
        installmentCount <= 1
          ? `已確認寫入「${rules.filingYear} 年預算 · 綜合所得稅（${targetYear}年度所得）」（${rules.filingYear}/05 繳納 · 獎金支付）`
          : `已確認寫入「${rules.filingYear} 年預算 · 綜合所得稅（${targetYear}年度所得）」（${rules.filingYear}/06 起分${installmentCount}期 · 獎金支付）`,
      );
      setTimeout(() => setActionMsg(null), 4000);
    },
  });

  const checkRulesMutation = trpc.annualBudgets.checkTaxRules.useMutation({
    onSuccess: async (res) => {
      setMofStatusMsg(res.note);
      if (res.liveDetected) {
        await utils.budgets.list.invalidate();
      }
    },
  });

  const saveRuleVersionMutation = trpc.annualBudgets.saveTaxRuleVersion.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.annualBudgets.getTaxEstimate.invalidate(),
      ]);
      setActionMsg(`已儲存 ${editEffYear} 年（民國 ${editEffYear - 1911} 年度）起生效的稅制版本`);
      setTimeout(() => setActionMsg(null), 4000);
    },
  });

  const handleSave = async () => {
    await saveMutation.mutateAsync({
      year: targetYear,
      grossIncome: minorToTwdStr(effectiveGrossMinor),
      bonusIncome: minorToTwdStr(effectiveBonusMinor),
      stockGsuIncome: minorToTwdStr(effectiveRsuMinor),
      otherIncome: otherIncomeStr || "0",
      dependentsCount: clampedDependents,
      elderlyDependentsCount: clampedElderly,
      marriedFilingJointly,
      spouseHasSalary: effectiveSpouseHasSalary,
      spouseSalary: marriedFilingJointly ? (spouseSalaryStr || "0") : "0",
      youngChildrenCount,
      autoSyncIncome: true,
      withheldTax: minorToTwdStr(effectiveWithheldMinor),
      installmentCount,
      installmentStartMonth: effectiveStartMonth,
      deductionConfig,
      accountId: taxEstimate?.accountId ?? null,
    });
  };

  const handleSaveAndSync = async () => {
    await handleSave();
    await applyBudgetMutation.mutateAsync({ year: targetYear });
  };

  return (
    <div
      className="ff3-card"
      style={{
        padding: "16px 20px",
        margin: 0,
        background:
          "linear-gradient(135deg, rgba(245, 158, 11, 0.07) 0%, rgba(15, 23, 42, 0.95) 55%, rgba(56, 189, 248, 0.06) 100%)",
        border: "1px solid rgba(245, 158, 11, 0.28)",
      }}
    >
      {/* Header Row */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div>
          <h4 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {targetYear} 年度所得稅試算
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 800,
                padding: "2px 9px",
                borderRadius: 999,
                background: "rgba(56, 189, 248, 0.16)",
                border: "1px solid rgba(56, 189, 248, 0.45)",
                color: "#7dd3fc",
              }}
            >
              明年（{rules.filingYear} 年 5 月）繳納 · 排入 {rules.filingYear} 年預算
            </span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: "2px 8px",
                borderRadius: 999,
                background: "rgba(245, 158, 11, 0.14)",
                border: "1px solid rgba(245, 158, 11, 0.35)",
                color: "#fcd34d",
              }}
            >
              {rules.sourceLabel}
            </span>
          </h4>
          <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 4, lineHeight: 1.45 }}>
            台灣綜所稅採「隔年 5 月申報」：本區試算 <strong style={{ color: "#e2e8f0" }}>{targetYear} 年所得</strong>（月薪＋獎金＋GSU），自動排入 <strong style={{ color: "#7dd3fc" }}>{rules.filingYear} 年預算 5 月</strong>；而上方 {targetYear} 年預算 5 月列帳的是 <strong style={{ color: "#fde68a" }}>{targetYear - 1} 年度所得稅</strong>。
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ textAlign: "right", fontFamily: "monospace", marginRight: 6 }}>
            <div style={{ fontSize: 10.5, color: "#bae6fd", fontWeight: 700 }}>
              {liveCalc.refundMinor > 0n
                ? `${rules.filingYear} 年 5 月預計退稅（${targetYear} 所得）`
                : `${rules.filingYear} 年 5 月預計補繳（${targetYear} 所得）`}
            </div>
            <div
              style={{
                fontSize: 16,
                fontWeight: 800,
                color: liveCalc.refundMinor > 0n ? "#34d399" : "#fbbf24",
              }}
            >
              {liveCalc.refundMinor > 0n
                ? `+${fmt(liveCalc.refundMinor, currency)}`
                : fmt(liveCalc.taxDueMinor, currency)}
              <span style={{ fontSize: 11, color: "var(--muted)", marginLeft: 6 }}>
                (級距 {liveCalc.bracketRatePercent}% · 實質 {liveCalc.effectiveTaxRatePct}%)
              </span>
            </div>
          </div>

          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              if (!showRulesEditor) loadRuleIntoEditor(rules);
              setShowRulesEditor((v) => !v);
            }}
            style={{
              fontSize: 11.5,
              padding: "5px 10px",
              borderRadius: 7,
              border: showRulesEditor
                ? "1px solid rgba(56, 189, 248, 0.55)"
                : "1px solid rgba(255, 255, 255, 0.14)",
              color: showRulesEditor ? "#7dd3fc" : "#cbd5e1",
            }}
          >
            稅制版本 ({(taxRuleVersions?.length ?? 3)}版)
          </button>

          <Link
            href="/tax"
            className="btn ghost"
            style={{
              fontSize: 11.5,
              padding: "5px 10px",
              borderRadius: 7,
              border: "1px solid rgba(56, 189, 248, 0.45)",
              color: "#7dd3fc",
              textDecoration: "none",
            }}
          >
            開啟完整試算頁面 ↗
          </Link>

          <a
            href="https://www.etax.nat.gov.tw/etwmain/etw158w/15"
            target="_blank"
            rel="noopener noreferrer"
            className="btn ghost"
            style={{
              fontSize: 11.5,
              padding: "5px 10px",
              borderRadius: 7,
              border: "1px solid rgba(245, 158, 11, 0.35)",
              color: "#fcd34d",
              textDecoration: "none",
            }}
            title="另開財政部稅務入口網綜合所得稅線上試算頁核對"
          >
            財政部試算核對 ↗
          </a>

          <button
            type="button"
            className="btn ghost"
            onClick={() => setExpanded((v) => !v)}
            style={{ fontSize: 11.5, padding: "5px 10px" }}
          >
            {expanded ? "▲ 收合" : "▼ 展開設定與明細"}
          </button>
        </div>
      </div>

      {mofStatusMsg && (
        <div
          style={{
            marginTop: 8,
            padding: "6px 10px",
            borderRadius: 7,
            background: "rgba(56, 189, 248, 0.1)",
            border: "1px solid rgba(56, 189, 248, 0.25)",
            fontSize: 11.5,
            color: "#bae6fd",
          }}
        >
          {mofStatusMsg}
        </div>
      )}

      {/* Time-Versioned Tax Rule Manager (Switch & Save Effective Year Rules Without Hardcoding) */}
      {showRulesEditor && (
        <div
          style={{
            marginTop: 10,
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(15, 23, 42, 0.85)",
            border: "1px solid rgba(56, 189, 248, 0.35)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 800, color: "#7dd3fc" }}>
              綜合所得稅生效版本管理（系統依所得年度自動切換對應生效公式）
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
                      fontSize: 11,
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
                  fontSize: 11,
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
              gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
              gap: 8,
              fontSize: 11,
            }}
          >
            <label style={{ color: "var(--muted)" }}>
              生效所得年度 (西元)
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
              style={{ flex: 1, minWidth: 220, fontSize: 11.5 }}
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
              style={{
                fontSize: 11.5,
                padding: "5px 12px",
                background: "rgba(56, 189, 248, 0.22)",
                border: "1px solid rgba(56, 189, 248, 0.5)",
                color: "#e0f2fe",
                fontWeight: 700,
              }}
            >
              {saveRuleVersionMutation.isPending ? "儲存中…" : `儲存 ${editEffYear} 年起生效版本`}
            </button>
          </div>
        </div>
      )}

      {expanded && (
        <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 12 }}>
          {/* Row 1 & Row 2: Compact Family, Dependents & Spouse Salary Controls */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              padding: "12px 14px",
              borderRadius: 10,
              background: "rgba(0, 0, 0, 0.28)",
              border: "1px solid rgba(255, 255, 255, 0.07)",
            }}
          >
            {/* Row 1: 4 Equal Columns */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                gap: 12,
              }}
            >
              {/* Filing Status */}
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>申報身分（標準扣除額）</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    onClick={() => setMarriedFilingJointly(true)}
                    style={{
                      flex: 1,
                      padding: "5px 8px",
                      borderRadius: 6,
                      fontSize: 11.5,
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
                    }}
                    style={{
                      flex: 1,
                      padding: "5px 8px",
                      borderRadius: 6,
                      fontSize: 11.5,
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

              {/* Total Household Members */}
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>
                  申報戶總人數（含本人配偶扶養）
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setDependentsCount((v) => Math.max(minMembers, v - 1))}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 36, textAlign: "center" }}>
                    {clampedDependents} 人
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setDependentsCount((v) => Math.min(15, v + 1))}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  一般免稅額 ${(rules.generalExemptionTwd / 10000).toFixed(1)} 萬／人
                </div>
              </div>

              {/* Elderly Dependents (70+) */}
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>
                  其中滿 70 歲長輩（免稅額 +50%）
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setElderlyDependentsCount((v) => Math.max(0, v - 1))}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 36, textAlign: "center", color: clampedElderly > 0 ? "#fcd34d" : "var(--fg)" }}>
                    {clampedElderly} 人
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setElderlyDependentsCount((v) => Math.min(clampedDependents, v + 1))}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  滿 70 歲每人 ${(rules.seniorExemptionTwd / 10000).toFixed(2)} 萬
                </div>
              </div>

              {/* Preschool Children (<= 6 yrs) */}
              <div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>
                  6 歲以下幼兒人數（不排富）
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setYoungChildrenCount((v) => Math.max(0, v - 1))}
                  >
                    −
                  </button>
                  <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 800, minWidth: 36, textAlign: "center", color: youngChildrenCount > 0 ? "#7dd3fc" : "var(--fg)" }}>
                    {youngChildrenCount} 位
                  </span>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "3px 10px", fontSize: 14 }}
                    onClick={() => setYoungChildrenCount((v) => Math.min(6, v + 1))}
                  >
                    +
                  </button>
                </div>
                <div style={{ fontSize: 10.5, color: "var(--muted)", marginTop: 4 }}>
                  第1胎 15萬 · 第2胎起 22.5萬
                </div>
              </div>
            </div>

            {/* Row 2: Spouse Salary Input + Compact Inline Options */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 12,
                paddingTop: 10,
                borderTop: "1px solid rgba(255, 255, 255, 0.07)",
              }}
            >
              {/* Spouse Annual Salary Input (Inline) */}
              {marriedFilingJointly && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "#cbd5e1", fontWeight: 600, whiteSpace: "nowrap" }}>
                    配偶年薪資
                  </span>
                  <div style={{ position: "relative", width: 125 }}>
                    <span
                      style={{
                        position: "absolute",
                        left: 8,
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
                      placeholder="0"
                      value={spouseSalaryStr}
                      onChange={(e) => setSpouseSalaryStr(e.target.value)}
                      style={{
                        width: "100%",
                        padding: "4px 8px 4px 20px",
                        fontSize: 12,
                        fontFamily: "monospace",
                        fontWeight: 700,
                        textAlign: "right",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.35)",
                        border: "1px solid rgba(255,255,255,0.16)",
                        color: "var(--fg)",
                      }}
                    />
                  </div>
                  <span style={{ fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap" }}>
                    （填金額自動加計所得並扣薪扣上限 ${(rules.salaryDeductionCapTwd / 10000).toFixed(1)} 萬）
                  </span>
                </div>
              )}

              {/* Payment Timing Pills: May 1-pay (default) vs June+ Credit Card Installments */}
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--muted)", flexWrap: "wrap" }}>
                <span>繳納方式：</span>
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
                    onClick={() => setInstallmentCount(opt.cnt)}
                    style={{
                      padding: "3px 9px",
                      borderRadius: 5,
                      fontSize: 11.5,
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
          </div>

          {/* Itemized Deductions & Per-Member Insurance Settings */}
          <div
            style={{
              padding: "12px 14px",
              borderRadius: 10,
              background: "rgba(0, 0, 0, 0.28)",
              border:
                liveCalc.appliedDeductionMethod === "itemized"
                  ? "1px solid rgba(52, 211, 153, 0.35)"
                  : "1px solid rgba(255, 255, 255, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            {/* Header & Mode Selector */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, fontWeight: 800, color: "#e2e8f0" }}>
                  一般扣除額與列舉扣除設定
                </span>
                <div style={{ display: "inline-flex", gap: 4 }}>
                  {(
                    [
                      { id: "auto", label: "自動擇優" },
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
                          padding: "3px 9px",
                          borderRadius: 6,
                          fontSize: 11,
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

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {liveCalc.appliedDeductionMethod === "itemized" ? (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "3px 9px",
                      borderRadius: 999,
                      fontFamily: "monospace",
                      background:
                        liveCalc.itemizedBreakdown.itemizedAdvantageMinor >= 0n
                          ? "rgba(16, 185, 129, 0.16)"
                          : "rgba(245, 158, 11, 0.16)",
                      border:
                        liveCalc.itemizedBreakdown.itemizedAdvantageMinor >= 0n
                          ? "1px solid rgba(52, 211, 153, 0.45)"
                          : "1px solid rgba(245, 158, 11, 0.45)",
                      color:
                        liveCalc.itemizedBreakdown.itemizedAdvantageMinor >= 0n
                          ? "#6ee7b7"
                          : "#fcd34d",
                    }}
                  >
                    ● 採列舉 {fmt(liveCalc.itemizedBreakdown.itemizedTotalMinor, currency)}
                    {liveCalc.itemizedBreakdown.itemizedAdvantageMinor >= 0n
                      ? `（較標扣多扣 ${fmt(liveCalc.itemizedBreakdown.itemizedAdvantageMinor, currency)} · 省稅 ${fmt(liveCalc.itemizedBreakdown.taxSavedByItemizedMinor, currency)}）`
                      : `（低於標扣 ${fmt(liveCalc.standardDeductionMinor, currency)}，建議改自動擇優）`}
                  </span>
                ) : (
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      padding: "3px 9px",
                      borderRadius: 999,
                      fontFamily: "monospace",
                      background: "rgba(56, 189, 248, 0.14)",
                      border: "1px solid rgba(56, 189, 248, 0.35)",
                      color: "#7dd3fc",
                    }}
                  >
                    ● 採標準 {fmt(liveCalc.standardDeductionMinor, currency)}（目前列舉{" "}
                    {fmt(liveCalc.itemizedBreakdown.itemizedTotalMinor, currency)}）
                  </span>
                )}

                <button
                  type="button"
                  className="btn ghost"
                  onClick={() => setShowItemizedSection((v) => !v)}
                  style={{ fontSize: 11, padding: "3px 8px" }}
                >
                  {showItemizedSection ? "▲ 收合明細" : "▼ 展開填寫"}
                </button>
              </div>
            </div>

            {showItemizedSection && deductionConfig.mode !== "standard" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {/* Row A: Mortgage Interest + Social Insurance (2-column grid) */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: 10,
                  }}
                >
                  {/* Card 1: Self-use Mortgage Interest + Savings Interest Offset */}
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(255, 255, 255, 0.07)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#e2e8f0" }}>
                        自用住宅購屋借款利息
                      </span>
                      <span style={{ fontSize: 10.5, color: "var(--muted)", fontFamily: "monospace" }}>
                        上限 $300,000／戶
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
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
                        {deductionConfig.autoSyncMortgageInterest
                          ? "● 自動同步系統房貸利息"
                          : "○ 改為手動輸入"}
                      </button>

                      {deductionConfig.autoSyncMortgageInterest ? (
                        <span style={{ fontFamily: "monospace", fontSize: 12.5, fontWeight: 700, color: "#7dd3fc" }}>
                          {fmt(liveMortgageInterestMinor, currency)}／年
                        </span>
                      ) : (
                        <div style={{ position: "relative", width: 130 }}>
                          <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: "var(--muted)" }}>$</span>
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
                              padding: "4px 8px 4px 20px",
                              fontSize: 12,
                              fontFamily: "monospace",
                              fontWeight: 700,
                              textAlign: "right",
                              borderRadius: 6,
                              background: "rgba(0,0,0,0.35)",
                              border: "1px solid rgba(255,255,255,0.16)",
                              color: "var(--fg)",
                            }}
                          />
                        </div>
                      )}
                    </div>

                    {/* Savings Interest Special Deduction (legally offsets mortgage interest) */}
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        paddingTop: 6,
                        borderTop: "1px dashed rgba(255,255,255,0.08)",
                      }}
                    >
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>
                        減：儲蓄投資利息（特扣上限 27 萬）
                      </span>
                      <div style={{ position: "relative", width: 115 }}>
                        <span style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: "var(--muted)" }}>$</span>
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
                            padding: "3px 8px 3px 20px",
                            fontSize: 11.5,
                            fontFamily: "monospace",
                            textAlign: "right",
                            borderRadius: 6,
                            background: "rgba(0,0,0,0.3)",
                            border: "1px solid rgba(255,255,255,0.14)",
                            color: "var(--fg)",
                          }}
                        />
                      </div>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: "monospace" }}>
                      <span style={{ color: "var(--muted)" }}>房貸利息實扣認列</span>
                      <span style={{ color: "#34d399", fontWeight: 700 }}>
                        {fmt(liveCalc.itemizedBreakdown.mortgageInterestEffectiveMinor, currency)}
                      </span>
                    </div>
                  </div>

                  {/* Card 2: Social Mandatory Insurance (NHI + Labor/National Pension) */}
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "rgba(15, 23, 42, 0.55)",
                      border: "1px solid rgba(255, 255, 255, 0.07)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#e2e8f0" }}>
                        社會保險（健保・勞保／國保）
                      </span>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 700,
                          padding: "1px 7px",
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
                          ? "2026+ 新制：健保與勞保皆無上限"
                          : "≤2025 舊制：勞保併入 2.4 萬額度"}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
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
                          ? "● 自動同步薪資單健保／勞保 × 12"
                          : "○ 手動填寫健保／勞保"}
                      </button>

                      {deductionConfig.autoSyncPayrollSocialInsurance && (
                        <span style={{ fontFamily: "monospace", fontSize: 11, color: "#7dd3fc" }}>
                          健保 {fmt(liveHealthInsMinor, currency)} · 勞保 {fmt(liveLaborInsMinor, currency)}
                        </span>
                      )}
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 }}>
                        {deductionConfig.autoSyncPayrollSocialInsurance
                          ? "額外／眷屬・二代健保（年）"
                          : "全年健保費（無上限）"}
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
                            padding: "4px 8px",
                            fontSize: 11.5,
                            fontFamily: "monospace",
                            textAlign: "right",
                            borderRadius: 6,
                            background: "rgba(0,0,0,0.3)",
                            border: "1px solid rgba(255,255,255,0.14)",
                            color: "var(--fg)",
                          }}
                        />
                      </label>
                      <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 3 }}>
                        {deductionConfig.autoSyncPayrollSocialInsurance
                          ? "額外／家人勞保・國保（年）"
                          : "全年勞保・國保（年）"}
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
                            padding: "4px 8px",
                            fontSize: 11.5,
                            fontFamily: "monospace",
                            textAlign: "right",
                            borderRadius: 6,
                            background: "rgba(0,0,0,0.3)",
                            border: "1px solid rgba(255,255,255,0.14)",
                            color: "var(--fg)",
                          }}
                        />
                      </label>
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: "monospace" }}>
                      <span style={{ color: "var(--muted)" }}>社會保險無上限認列合計</span>
                      <span style={{ color: "#34d399", fontWeight: 700 }}>
                        {fmt(
                          liveCalc.itemizedBreakdown.nhiMinor +
                            liveCalc.itemizedBreakdown.laborSocialInsUncappedMinor,
                          currency,
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Row B: Per-Member Commercial Personal Insurance ($24,000 cap each + 1-click fill max) */}
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "rgba(15, 23, 42, 0.55)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <div>
                      <span style={{ fontSize: 12, fontWeight: 700, color: "#e2e8f0" }}>
                        商業人身保險費（每人上限 $24,000／年）
                      </span>
                      <span style={{ fontSize: 10.5, color: "var(--muted)", marginLeft: 8 }}>
                        限本人、配偶及受扶養直系親屬，每人獨立計算上限
                      </span>
                    </div>

                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {deductionConfig.insuranceMembers.length !== clampedDependents && (
                        <button
                          type="button"
                          onClick={syncMembersToHousehold}
                          style={{
                            padding: "3px 8px",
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
                          padding: "3px 9px",
                          borderRadius: 6,
                          fontSize: 11,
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
                          padding: "3px 8px",
                          borderRadius: 6,
                          fontSize: 11,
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
                      gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))",
                      gap: 8,
                    }}
                  >
                    {deductionConfig.insuranceMembers.map((member, idx) => {
                      const isLegacyMergedRow =
                        !liveCalc.itemizedBreakdown.isSocialInsUncappedRule && idx === 0;
                      const laborTwd =
                        Number(liveCalc.itemizedBreakdown.laborSocialInsRawMinor) / 100;
                      const effTwd = isLegacyMergedRow
                        ? Math.min(24_000, Math.max(0, member.commercialTwd) + laborTwd)
                        : Math.min(24_000, Math.max(0, member.commercialTwd));
                      const hitCap = effTwd >= 24_000;
                      return (
                        <div
                          key={member.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 6,
                            padding: "6px 8px",
                            borderRadius: 7,
                            background: "rgba(0, 0, 0, 0.28)",
                            border: "1px solid rgba(255, 255, 255, 0.08)",
                          }}
                        >
                          <input
                            type="text"
                            value={member.label}
                            onChange={(e) => updateInsMember(idx, { label: e.target.value })}
                            placeholder="成員稱謂"
                            style={{
                              width: 82,
                              minWidth: 68,
                              padding: "3px 6px",
                              fontSize: 11.5,
                              fontWeight: 600,
                              borderRadius: 5,
                              background: "rgba(255,255,255,0.04)",
                              border: "1px solid rgba(255,255,255,0.1)",
                              color: "#e2e8f0",
                            }}
                          />
                          <div style={{ position: "relative", flex: 1, minWidth: 80 }}>
                            <span style={{ position: "absolute", left: 6, top: "50%", transform: "translateY(-50%)", fontSize: 10.5, color: "var(--muted)" }}>$</span>
                            <input
                              type="number"
                              min={0}
                              value={member.commercialTwd || ""}
                              placeholder="0"
                              onChange={(e) =>
                                updateInsMember(idx, {
                                  commercialTwd: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              style={{
                                width: "100%",
                                padding: "3px 6px 3px 16px",
                                fontSize: 11.5,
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
                              fontSize: 10.5,
                              color: hitCap ? "#34d399" : "var(--muted)",
                              whiteSpace: "nowrap",
                            }}
                            title={
                              isLegacyMergedRow
                                ? "2025以前舊制：本人勞保與商業保險合併計算 $24,000 上限"
                                : "認列金額（上限 $24,000）"
                            }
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
                      );
                    })}
                  </div>

                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, fontFamily: "monospace" }}>
                    <span style={{ color: "var(--muted)" }}>
                      商業保險認列合計（上限 {fmt(BigInt(deductionConfig.insuranceMembers.length * 24_000 * 100), currency)}）
                    </span>
                    <span style={{ color: "#34d399", fontWeight: 700 }}>
                      {fmt(liveCalc.itemizedBreakdown.commercialInsuranceEffectiveMinor, currency)}
                    </span>
                  </div>
                </div>

                {/* Row C: Medical, Donations, Disaster Loss */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                    gap: 8,
                    padding: "10px 12px",
                    borderRadius: 8,
                    background: "rgba(15, 23, 42, 0.55)",
                    border: "1px solid rgba(255, 255, 255, 0.07)",
                  }}
                >
                  <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                    醫藥及生育費（無上限）
                    <input
                      type="number"
                      min={0}
                      value={deductionConfig.medicalTwd || ""}
                      placeholder="0"
                      onChange={(e) =>
                        updateDeduction({ medicalTwd: Math.max(0, Number(e.target.value) || 0) })
                      }
                      style={{
                        padding: "4px 8px",
                        fontSize: 12,
                        fontFamily: "monospace",
                        textAlign: "right",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.14)",
                        color: "var(--fg)",
                      }}
                    />
                  </label>
                  <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                    一般公益捐贈（上限所得 20%）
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
                        padding: "4px 8px",
                        fontSize: 12,
                        fontFamily: "monospace",
                        textAlign: "right",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.14)",
                        color: "var(--fg)",
                      }}
                    />
                  </label>
                  <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                    政府／國防／專案捐贈（無上限）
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
                        padding: "4px 8px",
                        fontSize: 12,
                        fontFamily: "monospace",
                        textAlign: "right",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.14)",
                        color: "var(--fg)",
                      }}
                    />
                  </label>
                  <label style={{ fontSize: 10.5, color: "var(--muted)", display: "flex", flexDirection: "column", gap: 4 }}>
                    災害損失（無上限，核定金額）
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
                        padding: "4px 8px",
                        fontSize: 12,
                        fontFamily: "monospace",
                        textAlign: "right",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.3)",
                        border: "1px solid rgba(255,255,255,0.14)",
                        color: "var(--fg)",
                      }}
                    />
                  </label>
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
                      fontSize: 11,
                      color: "var(--muted)",
                      cursor: "pointer",
                    }}
                  >
                    {showAdvancedSpecial ? "▾" : "▸"} 進階特別扣除額（身心障礙・大專學費・長期照顧）
                    {liveCalc.otherSpecialDeductionsMinor > 0n && (
                      <span style={{ marginLeft: 6, color: "#6ee7b7", fontFamily: "monospace" }}>
                        已套用 {fmt(liveCalc.otherSpecialDeductionsMinor, currency)}
                      </span>
                    )}
                  </button>

                  {showAdvancedSpecial && (
                    <div
                      style={{
                        marginTop: 8,
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                        gap: 8,
                        padding: "8px 12px",
                        borderRadius: 8,
                        background: "rgba(15, 23, 42, 0.45)",
                        border: "1px solid rgba(255, 255, 255, 0.06)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
                        <span style={{ color: "var(--muted)" }}>
                          身心障礙（${(rules.salaryDeductionCapTwd / 10000).toFixed(1)}萬／人）
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "1px 8px", fontSize: 13 }}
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
                            style={{ padding: "1px 8px", fontSize: 13 }}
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

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
                        <span style={{ color: "var(--muted)" }}>大專學費（2.5萬／人）</span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "1px 8px", fontSize: 13 }}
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
                            style={{ padding: "1px 8px", fontSize: 13 }}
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

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5 }}>
                        <span style={{ color: "var(--muted)" }}>
                          長照（{targetYear >= 2025 ? "18" : "12"}萬 · 稅率≥20%排富）
                        </span>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <button
                            type="button"
                            className="btn ghost"
                            style={{ padding: "1px 8px", fontSize: 13 }}
                            onClick={() =>
                              updateDeduction({
                                longTermCareCount: Math.max(
                                  0,
                                  deductionConfig.longTermCareCount - 1,
                                ),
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
                            style={{ padding: "1px 8px", fontSize: 13 }}
                            onClick={() =>
                              updateDeduction({
                                longTermCareCount: Math.min(
                                  10,
                                  deductionConfig.longTermCareCount + 1,
                                ),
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
          </div>

          {/* Row 2: Transparent Tax Calculation Breakdown */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))",
              gap: 8,
              fontFamily: "monospace",
            }}
          >
            <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(0,0,0,0.24)" }}>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>① 綜合所得總額（已扣勞退自提免稅）</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#f8fafc", marginTop: 2 }}>
                {fmt(liveCalc.totalIncomeMinor, currency)}
              </div>
              <div style={{ fontSize: 9.5, color: "var(--muted)", marginTop: 2, lineHeight: 1.35 }}>
                應稅月薪 {fmt(effectiveGrossMinor, currency)}
                {livePensionSelfMinor > 0n ? ` (已扣自提 ${fmt(livePensionSelfMinor, currency)})` : ""}
                <br />＋獎金 {fmt(effectiveBonusMinor, currency)} ＋全額GSU {fmt(effectiveRsuMinor, currency)}
                {effectiveSpouseSalaryMinor > 0n ? ` ＋配偶 ${fmt(effectiveSpouseSalaryMinor, currency)}` : ""}
              </div>
            </div>

            <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(0,0,0,0.24)" }}>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>② 免稅＋各項扣除總計</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#34d399", marginTop: 2 }}>
                −{fmt(liveCalc.totalDeductionsMinor, currency)}
              </div>
              <div style={{ fontSize: 9.5, color: "var(--muted)", marginTop: 2, lineHeight: 1.35 }}>
                免稅{(Number(liveCalc.exemptionsMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬 ·{" "}
                {liveCalc.appliedDeductionMethod === "itemized" ? "列舉" : "標扣"}
                {(Number(liveCalc.appliedGeneralDeductionMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬 · 薪扣
                {(Number(liveCalc.salaryDeductionMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬
                {liveCalc.childDeductionMinor > 0n
                  ? ` · 幼兒${(Number(liveCalc.childDeductionMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬`
                  : ""}
                {liveCalc.savingsInterestDeductionMinor > 0n
                  ? ` · 儲蓄${(Number(liveCalc.savingsInterestDeductionMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬`
                  : ""}
                {liveCalc.otherSpecialDeductionsMinor > 0n
                  ? ` · 特扣${(Number(liveCalc.otherSpecialDeductionsMinor) / 1000000).toFixed(1).replace(/\.0$/, "")}萬`
                  : ""}
                {liveCalc.basicLivingDiffMinor > 0n
                  ? ` · 基生差${(Number(liveCalc.basicLivingDiffMinor) / 1000000).toFixed(1)}萬`
                  : ""}
              </div>
            </div>

            <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(0,0,0,0.24)" }}>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>③ 綜合所得淨額</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#93c5fd", marginTop: 2 }}>
                {fmt(liveCalc.netTaxableIncomeMinor, currency)}
              </div>
              <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>
                適用 {liveCalc.bracketRatePercent}%（差額 {fmt(liveCalc.bracketProgressiveDifferenceMinor, currency)}）
              </div>
            </div>

            <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(0,0,0,0.24)" }}>
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>④ 全年應納 − 已預扣</div>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#e2e8f0", marginTop: 2 }}>
                {fmt(liveCalc.calculatedTaxMinor, currency)}
              </div>
              <div style={{ fontSize: 10, color: "#34d399", marginTop: 2 }}>
                已預扣 −{fmt(effectiveWithheldMinor, currency)}
              </div>
            </div>

            <div
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background:
                  liveCalc.refundMinor > 0n
                    ? "rgba(16, 185, 129, 0.14)"
                    : "rgba(245, 158, 11, 0.14)",
                border:
                  liveCalc.refundMinor > 0n
                    ? "1px solid rgba(16, 185, 129, 0.35)"
                    : "1px solid rgba(245, 158, 11, 0.4)",
              }}
            >
              <div style={{ fontSize: 10.5, color: "#fde68a", fontWeight: 700 }}>
                ⑤ {liveCalc.refundMinor > 0n ? `${rules.filingYear} 年 5 月預計退稅` : `${rules.filingYear} 年 5 月需補繳`}
              </div>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 800,
                  color: liveCalc.refundMinor > 0n ? "#34d399" : "#fbbf24",
                  marginTop: 2,
                }}
              >
                {liveCalc.refundMinor > 0n
                  ? `+${fmt(liveCalc.refundMinor, currency)}`
                  : fmt(liveCalc.taxDueMinor, currency)}
              </div>
              <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>
                {liveCalc.taxDueMinor > 0n
                  ? installmentCount <= 1
                    ? `排入 ${rules.filingYear} 年 5 月預算（結算 ${targetYear} 所得）`
                    : `排入 ${rules.filingYear} 年 ${liveCalc.installmentMonths.join("/")}月（每期 ${fmt(liveCalc.installmentAmountMinor, currency)}）`
                  : "免補繳"}
              </div>
            </div>
          </div>

          {/* Multi-Year Tax Projection (2026~2030 based on RSU vesting schedule & live dependents settings) */}
          {multiYearTaxRows.length > 1 && (
            <div
              style={{
                padding: "10px 12px",
                borderRadius: 9,
                background: "rgba(0, 0, 0, 0.24)",
                border: "1px solid rgba(255, 255, 255, 0.06)",
                overflowX: "auto",
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 700, color: "#cbd5e1", marginBottom: 6 }}>
                各年度所得稅與「實際繳稅年度（排入該年預算）」對照表
              </div>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: 11.5,
                  fontFamily: "monospace",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <thead>
                  <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                    <th style={{ textAlign: "left", padding: "4px 6px" }}>所得年度</th>
                    <th style={{ textAlign: "left", padding: "4px 6px" }}>實際繳稅年（排入預算）</th>
                    <th style={{ textAlign: "left", padding: "4px 6px" }}>適用稅制</th>
                    <th style={{ textAlign: "right", padding: "4px 6px" }}>GSU股數</th>
                    <th style={{ textAlign: "right", padding: "4px 6px" }}>綜合所得總額</th>
                    <th style={{ textAlign: "right", padding: "4px 6px" }}>綜合所得淨額</th>
                    <th style={{ textAlign: "center", padding: "4px 6px" }}>級距</th>
                    <th style={{ textAlign: "right", padding: "4px 6px" }}>全年應納</th>
                    <th style={{ textAlign: "right", padding: "4px 6px" }}>繳稅時補繳／退稅</th>
                  </tr>
                </thead>
                <tbody>
                  {multiYearTaxRows.map(({ row, calc }) => {
                    const isCur = row.year === targetYear;
                    const filingYr = row.year + 1;
                    return (
                      <tr
                        key={row.year}
                        style={{
                          background: isCur ? "rgba(245, 158, 11, 0.1)" : "transparent",
                          borderBottom: "1px solid rgba(255,255,255,0.04)",
                        }}
                      >
                        <td style={{ padding: "5px 6px", fontWeight: 700, color: isCur ? "#fcd34d" : "var(--fg)", whiteSpace: "nowrap" }}>
                          {row.year} 年所得
                        </td>
                        <td style={{ padding: "5px 6px", fontWeight: 700, color: "#7dd3fc", whiteSpace: "nowrap" }}>
                          → {filingYr} 年 5 月繳納
                          {filingYr === new Date().getFullYear() + 1 && (
                            <span style={{ marginLeft: 5, fontSize: 10, color: "#34d399" }}>★明年繳</span>
                          )}
                        </td>
                        <td style={{ padding: "5px 6px", fontSize: 10.5, color: "var(--muted)", whiteSpace: "nowrap" }}>
                          {calc.ruleSet.effectiveFromYear ?? calc.ruleSet.incomeYear}（{(calc.ruleSet.effectiveFromYear ?? calc.ruleSet.incomeYear) - 1911}）年起
                        </td>
                        <td style={{ textAlign: "right", padding: "5px 6px", color: "#7dd3fc" }}>
                          {row.rsuShares} 股
                        </td>
                        <td style={{ textAlign: "right", padding: "5px 6px", color: "#f8fafc" }}>
                          {fmt(calc.totalIncomeMinor, currency)}
                        </td>
                        <td style={{ textAlign: "right", padding: "5px 6px", color: "#93c5fd" }}>
                          {fmt(calc.netTaxableIncomeMinor, currency)}
                        </td>
                        <td style={{ textAlign: "center", padding: "5px 6px", color: calc.bracketRatePercent >= 30 ? "#f87171" : "#fbbf24", fontWeight: 700 }}>
                          {calc.bracketRatePercent}%
                        </td>
                        <td style={{ textAlign: "right", padding: "5px 6px", color: "#e2e8f0" }}>
                          {fmt(calc.calculatedTaxMinor, currency)}
                        </td>
                        <td style={{ textAlign: "right", padding: "5px 6px", fontWeight: 800, color: calc.refundMinor > 0n ? "#34d399" : "#fbbf24" }}>
                          {calc.refundMinor > 0n
                            ? `退 +${fmt(calc.refundMinor, currency)}`
                            : fmt(calc.taxDueMinor, currency)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Action Footer */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ fontSize: 11.5, color: "#34d399" }}>
              {actionMsg
                ? `✓ ${actionMsg}`
                : `${targetYear} 年所得稅已自動排入「${rules.filingYear} 年預算 · 綜合所得稅（${targetYear}年度所得）」（${rules.filingYear} 年 5 月繳納 · 獎金支付）`}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn"
                disabled={saveMutation.isPending || applyBudgetMutation.isPending}
                onClick={handleSaveAndSync}
                style={{
                  fontSize: 12,
                  padding: "6px 14px",
                  background: "rgba(245, 158, 11, 0.2)",
                  border: "1px solid rgba(245, 158, 11, 0.5)",
                  color: "#fde68a",
                  fontWeight: 700,
                }}
              >
                {saveMutation.isPending || applyBudgetMutation.isPending
                  ? "儲存中…"
                  : installmentCount <= 1
                    ? `儲存並同步至 ${rules.filingYear} 年 5 月預算`
                    : `儲存並同步至 ${rules.filingYear} 年 6 月起分 ${installmentCount} 期`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
