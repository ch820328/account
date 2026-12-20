"use client";

import React, { useEffect, useState } from "react";
import { resolveTaxRulesForYear, type TaiwanTaxRuleSet } from "@acc/core/tax";
import { trpc } from "@/lib/trpc";

interface TaxRulesEditorPanelProps {
  open: boolean;
  targetYear: number;
  currentRules: TaiwanTaxRuleSet;
  taxRuleVersions?: TaiwanTaxRuleSet[];
  onSaved: (message: string) => void;
}

export function TaxRulesEditorPanel({
  open,
  targetYear,
  currentRules,
  taxRuleVersions,
  onSaved,
}: TaxRulesEditorPanelProps) {
  const utils = trpc.useUtils();

  const [editEffYear, setEditEffYear] = useState<number>(targetYear);
  const [editGenEx, setEditGenEx] = useState<string>(String(currentRules.generalExemptionTwd));
  const [editSenEx, setEditSenEx] = useState<string>(String(currentRules.seniorExemptionTwd));
  const [editStdSingle, setEditStdSingle] = useState<string>(String(currentRules.standardDeductionSingleTwd));
  const [editStdMarried, setEditStdMarried] = useState<string>(String(currentRules.standardDeductionMarriedTwd));
  const [editSalCap, setEditSalCap] = useState<string>(String(currentRules.salaryDeductionCapTwd));
  const [editBasicLiv, setEditBasicLiv] = useState<string>(String(currentRules.basicLivingExpensePerPersonTwd));
  const [editChild1, setEditChild1] = useState<string>(String(currentRules.childDeductionFirstTwd));
  const [editChild2, setEditChild2] = useState<string>(String(currentRules.childDeductionAdditionalTwd));
  const [editLabel, setEditLabel] = useState<string>(currentRules.sourceLabel);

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

  useEffect(() => {
    if (open) {
      loadRuleIntoEditor(currentRules);
    }
  }, [open, currentRules]);

  const saveRuleVersionMutation = trpc.annualBudgets.saveTaxRuleVersion.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.annualBudgets.getTaxWorkspace.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
      onSaved(`已儲存 ${editEffYear} 年（民國 ${editEffYear - 1911} 年度）起生效的稅制版本`);
    },
  });

  if (!open) return null;

  return (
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
            onClick={() => loadRuleIntoEditor(currentRules, Math.max(targetYear + 1, 2027))}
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
          {targetYear >= 2026 ? "70歲長輩／未滿18歲子女" : "70歲長輩免稅額"}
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
  );
}
