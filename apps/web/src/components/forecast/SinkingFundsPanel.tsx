"use client";

import { Amount } from "@/components/Amount";
import { niceConfirm, niceToast } from "@/lib/confirm";
import { fmt, toErrorMessage } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

const PRESETS = [
  { name: "緊急預備金 (6個月)", icon: "🛡️", target: "600000", monthly: "20000", color: "#22c55e" },
  { name: "明年所得稅準備金", icon: "🧾", target: "250000", monthly: "20000", color: "#f59e0b" },
  { name: "年度家庭旅遊基金", icon: "✈️", target: "150000", monthly: "12500", color: "#38bdf8" },
  { name: "換車 / 裝潢基金", icon: "🚗", target: "800000", monthly: "15000", color: "#a855f7" },
];

export function SinkingFundsPanel() {
  const utils = trpc.useUtils();
  const currentYear = new Date().getFullYear();
  const fundsQuery = trpc.sinkingFunds.list.useQuery();
  const netWorthQuery = trpc.netWorth.summary.useQuery(undefined, { staleTime: 60_000 });
  const budgetsQuery = trpc.annualBudgets.list.useQuery({ year: currentYear }, { staleTime: 60_000 });
  const taxEstimateQuery = trpc.annualBudgets.getTaxEstimate.useQuery({ year: currentYear }, { staleTime: 60_000 });

  const [formError, setFormError] = useState<string | null>(null);
  const [customAdjustId, setCustomAdjustId] = useState<string | null>(null);
  const [customAdjustVal, setCustomAdjustVal] = useState("");

  const createFund = trpc.sinkingFunds.create.useMutation({
    onSuccess: () => {
      utils.sinkingFunds.list.invalidate();
      setName("");
      setIcon("🎯");
      setColor("#38bdf8");
      setTargetAmount("");
      setAllocatedAmount("0");
      setMonthlyContribution("0");
      setTargetDate("");
      setNote("");
      setFormError(null);
      setShowForm(false);
    },
    onError: (err) => {
      const msg = toErrorMessage(err, "建立儲蓄罐失敗");
      setFormError(msg);
      niceToast(msg, "error");
    },
  });
  const adjustFund = trpc.sinkingFunds.adjustAllocated.useMutation({
    onSuccess: () => {
      utils.sinkingFunds.list.invalidate();
      setCustomAdjustId(null);
      setCustomAdjustVal("");
    },
    onError: (err) => {
      niceToast(toErrorMessage(err, "調整金額失敗"), "error");
    },
  });
  const deleteFund = trpc.sinkingFunds.delete.useMutation({
    onSuccess: () => utils.sinkingFunds.list.invalidate(),
    onError: (err) => {
      niceToast(toErrorMessage(err, "刪除儲蓄罐失敗"), "error");
    },
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("🎯");
  const [color, setColor] = useState("#38bdf8");
  const [targetAmount, setTargetAmount] = useState("");
  const [allocatedAmount, setAllocatedAmount] = useState("0");
  const [monthlyContribution, setMonthlyContribution] = useState("0");
  const [targetDate, setTargetDate] = useState("");
  const [note, setNote] = useState("");

  const data = fundsQuery.data;
  const totalCashWithFxMinor = netWorthQuery.data?.cashAndBankMinor ?? data?.liquidCashMinor ?? 0n;
  const foreignCashMinor =
    totalCashWithFxMinor > (data?.liquidCashMinor ?? 0n)
      ? totalCashWithFxMinor - (data?.liquidCashMinor ?? 0n)
      : 0n;
  const annualBudgetMinor = budgetsQuery.data?.safeToSpendSummary?.totalAnnualBudgetMinor
    ? BigInt(budgetsQuery.data.safeToSpendSummary.totalAnnualBudgetMinor)
    : 0n;
  const monthlyExpenseMajor = annualBudgetMinor > 0n ? Number(annualBudgetMinor) / 100 / 12 : 0;
  const emergencyRunwayMonths =
    monthlyExpenseMajor > 0 ? Number(totalCashWithFxMinor) / 100 / monthlyExpenseMajor : null;
  const estTaxDueMinor = taxEstimateQuery.data?.taxDueMinor ?? 0n;

  function applyPreset(p: (typeof PRESETS)[number]) {
    setName(p.name);
    setIcon(p.icon);
    setColor(p.color);
    const dynamicTarget =
      p.name.includes("所得稅") && estTaxDueMinor > 0n
        ? String(Math.round(Number(estTaxDueMinor) / 100))
        : p.name.includes("緊急預備金") && monthlyExpenseMajor > 0
          ? String(Math.round(monthlyExpenseMajor * 6))
          : p.target;
    setTargetAmount(dynamicTarget);
    setMonthlyContribution(p.monthly);
    setAllocatedAmount("0");
    setFormError(null);
    setShowForm(true);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const trimmedName = name.trim();
    const targetNum = Number(targetAmount.trim());
    const allocNum = Number((allocatedAmount.trim() || "0"));
    const monthlyNum = Number((monthlyContribution.trim() || "0"));

    if (!trimmedName) {
      setFormError("請填寫儲蓄罐名稱");
      return;
    }
    if (!Number.isFinite(targetNum) || targetNum <= 0) {
      setFormError("目標金額必須為大於 0 的數字");
      return;
    }
    if (!Number.isFinite(allocNum) || allocNum < 0) {
      setFormError("目前已存金額不可為負數");
      return;
    }
    if (!Number.isFinite(monthlyNum) || monthlyNum < 0) {
      setFormError("每月提撥金額不可為負數");
      return;
    }

    createFund.mutate({
      name: trimmedName,
      icon: icon.trim() || "",
      color,
      targetAmount: targetAmount.trim(),
      allocatedAmount: allocatedAmount.trim() || "0",
      monthlyContribution: monthlyContribution.trim() || "0",
      targetDate: targetDate || null,
      note: note.trim() || null,
    });
  }

  if (fundsQuery.isLoading && !data) {
    return <div className="ff3-card muted" style={{ padding: 20 }}>載入儲蓄罐資料中…</div>;
  }

  if (fundsQuery.isError) {
    return (
      <div className="feedback-banner feedback-banner--error" role="alert">
        無法載入儲蓄罐資料：{toErrorMessage(fundsQuery.error, "請稍後重試")}
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Free Cash Hero */}
      <div className="grid cols-3" style={{ gap: 12 }}>
        <div className="ff3-card" style={{ padding: 16 }}>
          <div className="muted" style={{ fontSize: 12, marginBottom: 4 }}>活存＋現金總額（含外幣折算）</div>
          <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace" }}>
            <Amount value={totalCashWithFxMinor} currency="TWD" kind="income" />
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
            台幣 {fmt(data?.liquidCashMinor ?? 0n, "TWD")}
            {foreignCashMinor > 0n ? ` · 含外幣活存約 ${fmt(foreignCashMinor, "TWD")}` : ""}
            {emergencyRunwayMonths !== null ? ` · 可支撐約 ${emergencyRunwayMonths.toFixed(1)} 個月開銷` : ""}
          </div>
        </div>
        <div className="ff3-card" style={{ padding: 16, borderLeft: "4px solid #f59e0b" }}>
          <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 600, marginBottom: 4 }}>已劃撥至儲蓄罐（專款專用）</div>
          <div style={{ fontSize: 22, fontWeight: 800, fontFamily: "monospace", color: "#fbbf24" }}>
            <Amount value={data?.totalAllocatedMinor ?? 0n} currency="TWD" />
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
            總目標 {fmt(data?.totalTargetMinor ?? 0n, "TWD")}
            {estTaxDueMinor > 0n ? ` · 預估明年 5 月稅款 ${fmt(estTaxDueMinor, "TWD")}` : ""}
          </div>
        </div>
        <div className="ff3-card" style={{ padding: 16, borderLeft: "4px solid #10b981" }}>
          <div style={{ fontSize: 12, color: "#34d399", fontWeight: 700, marginBottom: 4 }}>○ 真正可自由動用現金</div>
          <div
            style={{
              fontSize: 22,
              fontWeight: 800,
              fontFamily: "monospace",
              color: (data?.freeCashMinor ?? 0n) >= 0n ? "#10b981" : "var(--expense)",
            }}
          >
            <Amount value={data?.freeCashMinor ?? 0n} currency="TWD" />
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
            扣除專款儲蓄罐後的真實安全可動用餘額
          </div>
        </div>
      </div>

      {/* Sinking Funds List & Quick Presets */}
      <div className="ff3-card" style={{ padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
          <div>
            <h3 style={{ margin: 0 }}>儲蓄罐 / 專款目標 (Sinking Funds)</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              將活存邏輯切分為虛擬水庫（參考 Firefly III Piggy Banks），避免大筆預備金造成「現金很多可以亂花」的錯覺。
            </div>
          </div>
          <button type="button" className="btn" onClick={() => setShowForm((v) => !v)}>
            {showForm ? "收起表單" : "+ 新增儲蓄罐"}
          </button>
        </div>

        {/* Preset quick buttons */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
          <span className="muted" style={{ fontSize: 12, alignSelf: "center" }}>快速範本：</span>
          {PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              className="btn ghost"
              style={{ fontSize: 12, padding: "4px 10px" }}
              onClick={() => applyPreset(p)}
            >
              <span aria-hidden="true">{p.icon}</span> {p.name}
            </button>
          ))}
        </div>

        {showForm && (
          <form
            onSubmit={handleSubmit}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 10,
              padding: 14,
              borderRadius: 10,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border)",
              marginBottom: 16,
            }}
          >
            {formError && (
              <div className="feedback-banner feedback-banner--error" role="alert" style={{ gridColumn: "1 / -1", marginBottom: 0 }}>
                {formError}
              </div>
            )}
            <label style={{ margin: 0 }}>
              名稱
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="緊急預備金" required />
            </label>
            <label style={{ margin: 0 }}>
              圖示
              <input value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="🎯" />
            </label>
            <label style={{ margin: 0 }}>
              目標金額 (TWD)
              <input type="number" min="1" step="any" value={targetAmount} onChange={(e) => setTargetAmount(e.target.value)} placeholder="500000" required />
            </label>
            <label style={{ margin: 0 }}>
              目前已存金額 (TWD)
              <input type="number" min="0" step="any" value={allocatedAmount} onChange={(e) => setAllocatedAmount(e.target.value)} placeholder="0" />
            </label>
            <label style={{ margin: 0 }}>
              預計每月提撥 (TWD)
              <input type="number" min="0" step="any" value={monthlyContribution} onChange={(e) => setMonthlyContribution(e.target.value)} placeholder="15000" />
            </label>
            <label style={{ margin: 0 }}>
              目標日期（選填）
              <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
            </label>
            <label style={{ margin: 0 }}>
              備註
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="用途說明…" />
            </label>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <button type="submit" className="btn" disabled={createFund.isPending} style={{ width: "100%" }}>
                {createFund.isPending ? "建立中…" : "建立儲蓄罐"}
              </button>
            </div>
          </form>
        )}

        {(data?.items.length ?? 0) === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>尚未建立儲蓄罐，可點上方快速範本一鍵建立。</div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: 12 }}>
            {data!.items.map((f) => {
              const target = Number(f.targetAmountMinor) / 100;
              const allocated = Number(f.allocatedAmountMinor) / 100;
              const monthly = Number(f.monthlyContributionMinor) / 100;
              const pct = target > 0 ? Math.min(100, (allocated / target) * 100) : 0;
              const remain = Math.max(0, target - allocated);
              const monthsLeft = monthly > 0 && remain > 0 ? Math.ceil(remain / monthly) : null;
              const isAdjustingThis = customAdjustId === f.id;

              return (
                <div
                  key={f.id}
                  style={{
                    padding: 14,
                    borderRadius: 10,
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid var(--border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>
                      <span aria-hidden="true">{f.icon}</span> {f.name}
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 700, color: f.color }}>
                      {pct.toFixed(1)}%
                    </span>
                  </div>
                  <div style={{ height: 8, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: f.color, transition: "width 0.25s" }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, fontFamily: "monospace" }}>
                    <span>已存 {fmt(f.allocatedAmountMinor, "TWD")}</span>
                    <span className="muted">目標 {fmt(f.targetAmountMinor, "TWD")}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {remain === 0
                      ? "已達標！"
                      : `尚差 ${fmt(BigInt(Math.round(remain * 100)), "TWD")}${monthsLeft ? ` · 按每月 ${fmt(f.monthlyContributionMinor, "TWD")} 約 ${monthsLeft} 個月達標` : ""}`}
                    {f.targetDate ? ` · 目標日 ${f.targetDate}` : ""}
                  </div>

                  {isAdjustingThis ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const num = Number(customAdjustVal);
                        if (Number.isFinite(num) && num !== 0) {
                          adjustFund.mutate({ id: f.id, deltaAmount: num });
                        }
                      }}
                      style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4 }}
                    >
                      <input
                        type="number"
                        step="any"
                        aria-label="存入正數或提領負數金額"
                        placeholder="正數存入／負數提領"
                        value={customAdjustVal}
                        onChange={(e) => setCustomAdjustVal(e.target.value)}
                        style={{ flex: 1, minHeight: 34, padding: "4px 8px", fontSize: 12 }}
                        autoFocus
                      />
                      <button type="submit" className="btn sm" disabled={adjustFund.isPending}>
                        套用
                      </button>
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => {
                          setCustomAdjustId(null);
                          setCustomAdjustVal("");
                        }}
                      >
                        取消
                      </button>
                    </form>
                  ) : (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: 11.5, padding: "4px 8px" }}
                        disabled={adjustFund.isPending}
                        onClick={() => adjustFund.mutate({ id: f.id, deltaAmount: 10000 })}
                      >
                        +$1萬
                      </button>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: 11.5, padding: "4px 8px" }}
                        disabled={adjustFund.isPending}
                        onClick={() => {
                          setCustomAdjustId(f.id);
                          setCustomAdjustVal(String(monthly || 10000));
                        }}
                      >
                        ±自訂金額
                      </button>
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ fontSize: 11.5, padding: "4px 8px", color: "var(--expense)", marginLeft: "auto" }}
                        disabled={deleteFund.isPending}
                        onClick={async () => {
                          const ok = await niceConfirm("刪除儲蓄罐", `確定刪除儲蓄罐「${f.name}」？`, "danger");
                          if (ok) {
                            deleteFund.mutate({ id: f.id });
                          }
                        }}
                      >
                        刪除
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
