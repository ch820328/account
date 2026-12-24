"use client";

import { useMemo } from "react";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { todayAccountingYearMonth } from "@/lib/labels";
import { getPillarColor, parseTargetMonths as coreParseTargetMonths } from "@acc/core/pillars";
import {
  distributeAnnualBudgetWithOverrides,
  parseMonthlyOverridesJson,
  type MonthlyOverrideEntry,
} from "@acc/core/category-envelopes";

export function BankVirtualChunksPanel() {
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;
  const currentMonth = useMemo(() => todayAccountingYearMonth(paydayDay), [paydayDay]);
  const [yearStr, monthStr] = currentMonth.split("-");
  const targetYear = Number(yearStr) || new Date().getFullYear();
  const targetMonth = Number(monthStr) || new Date().getMonth() + 1;

  const flowQuery = trpc.transactions.accountFlowSummary.useQuery(
    { month: currentMonth, baseCurrency: "TWD" },
    { staleTime: 60_000 },
  );
  const budgetsQuery = trpc.budgets.list.useQuery(
    { month: currentMonth, baseCurrency: "TWD" },
    { staleTime: 60_000 },
  );

  const bankCards = useMemo(() => {
    const flowData = flowQuery.data;
    const budgetData = budgetsQuery.data;
    if (!flowData || !budgetData) return [];

    const hireDateStr = budgetData.hireDate ?? null;
    const [hireY, hireM] = hireDateStr ? hireDateStr.split("-").map(Number) : [0, 0];
    const isHireYear = Boolean(hireY && hireM && targetYear === hireY);
    const rolloverStartMonth = isHireYear ? Math.min(Math.min(12, hireM! + 1), targetMonth) : 1;
    const bonusMonth = budgetData.compensation?.bonusMonth ?? 3;
    const stockFirstVestMonth = Math.max(
      1,
      Math.min(12, budgetData.compensation?.refreshRsuConfig?.firstVestMonth ?? 4),
    );
    const homeBankByCat = flowData.categoryHomeBankMap ?? {};

    const directSpentByCat = new Map<string, bigint>();
    for (const f of flowData.flows ?? []) {
      directSpentByCat.set(f.parentCategoryId, (directSpentByCat.get(f.parentCategoryId) ?? 0n) + f.amountMinor);
    }
    const creditSpentByCat = new Map<string, bigint>();
    for (const cf of flowData.creditFlows ?? []) {
      creditSpentByCat.set(cf.parentCategoryId, (creditSpentByCat.get(cf.parentCategoryId) ?? 0n) + cf.amountMinor);
    }
    const schedByCat = new Map<string, bigint>();
    for (const sf of flowData.scheduledFlows ?? []) {
      schedByCat.set(sf.parentCategoryId, (schedByCat.get(sf.parentCategoryId) ?? 0n) + sf.amountMinor);
    }
    for (const scf of flowData.scheduledCreditFlows ?? []) {
      schedByCat.set(scf.parentCategoryId, (schedByCat.get(scf.parentCategoryId) ?? 0n) + scf.amountMinor);
    }

    const catEnvelopes = (budgetData.groups ?? []).map((g) => {
      const annualTotalBudgetMinor = g.annualBudgetMinor ?? 0n;
      const savedOverrides = parseMonthlyOverridesJson(g.monthlyOverridesJson ?? null);
      const autoOverrides: Record<number, MonthlyOverrideEntry> = {};
      if ((g.bonusFundedKnownAnnualMinor ?? 0n) > 0n) {
        autoOverrides[bonusMonth] = {
          source: "bonus",
          amountMinor: g.bonusFundedKnownAnnualMinor,
        };
      }
      for (const si of g.stockFundedItems ?? []) {
        if (si.annualBaseMinor <= 0n) continue;
        const mos = coreParseTargetMonths(si.targetMonths, { fallbackAllMonths: false });
        const targetMos = mos.length > 0 ? mos : [stockFirstVestMonth];
        const perMo = si.annualBaseMinor / BigInt(targetMos.length);
        for (const mo of targetMos) {
          const prev = autoOverrides[mo];
          autoOverrides[mo] = {
            source: "stock",
            amountMinor: (prev?.source === "stock" ? (prev.amountMinor ?? 0n) : 0n) + perMo,
          };
        }
      }
      const overrides = { ...autoOverrides, ...savedOverrides };
      const dist = distributeAnnualBudgetWithOverrides(annualTotalBudgetMinor, overrides);
      const monthlyAddMinor = dist.months[Math.max(0, Math.min(11, targetMonth - 1))] ?? 0n;

      let priorAddSum = 0n;
      for (let m = rolloverStartMonth; m < targetMonth; m += 1) {
        priorAddSum += dist.months[m - 1] ?? 0n;
      }
      let priorActualSum = 0n;
      for (const ms of g.monthlySchedule ?? []) {
        if (ms.month >= rolloverStartMonth && ms.month < targetMonth) {
          priorActualSum += ms.actualMinor ?? 0n;
        }
      }
      const priorNetMinor = priorAddSum - priorActualSum;
      const priorCarryoverMinor = priorNetMinor > 0n ? priorNetMinor : 0n;
      const priorDeficitMinor = priorNetMinor < 0n ? -priorNetMinor : 0n;
      const curSpent = (directSpentByCat.get(g.parentId) ?? 0n) + (creditSpentByCat.get(g.parentId) ?? 0n);
      const schedMinor = schedByCat.get(g.parentId) ?? 0n;

      const grossAvailMinor = priorCarryoverMinor + monthlyAddMinor;
      const totalOutflowMinor = curSpent + schedMinor + priorDeficitMinor;
      const endCarryoverMinor = grossAvailMinor > totalOutflowMinor ? grossAvailMinor - totalOutflowMinor : 0n;

      return {
        id: g.parentId,
        name: g.parentName,
        color: getPillarColor(g.parentName),
        homeBankId: homeBankByCat[g.parentId] ?? null,
        monthlyAddMinor,
        endCarryoverMinor,
      };
    });

    const physicalBanks = (flowData.banks ?? []).filter((b) => b.type === "bank");
    return physicalBanks.map((b) => {
      const creditReserveMinor = (flowData.creditCards ?? [])
        .filter((c) => c.linkedBankId === b.id)
        .reduce((s, c) => s + c.billedMinor + c.scheduledMinor, 0n);

      const chunks = catEnvelopes
        .filter((e) => e.homeBankId === b.id && e.endCarryoverMinor > 0n)
        .sort((a, x) => Number(x.endCarryoverMinor - a.endCarryoverMinor));

      const assignedCategories = catEnvelopes
        .filter((e) => e.homeBankId === b.id)
        .map((e) => e.name);

      const virtualSumMinor = chunks.reduce((s, c) => s + c.endCarryoverMinor, 0n);
      const freeCashMinor = b.totalBalanceMinor - virtualSumMinor - creditReserveMinor;
      const barDenom = Math.max(
        1,
        Number(
          b.totalBalanceMinor > virtualSumMinor + creditReserveMinor
            ? b.totalBalanceMinor
            : virtualSumMinor + creditReserveMinor,
        ),
      );

      return {
        id: b.id,
        name: b.name,
        balanceMinor: b.totalBalanceMinor,
        currency: flowData.currency || "TWD",
        creditReserveMinor,
        virtualSumMinor,
        freeCashMinor,
        barDenom,
        chunks,
        assignedCategories,
      };
    });
  }, [flowQuery.data, budgetsQuery.data, targetYear, targetMonth]);

  if (bankCards.length === 0) return null;

  return (
    <div
      className="card"
      style={{
        marginBottom: 20,
        padding: "16px 18px",
        background: "linear-gradient(180deg, rgba(30, 41, 59, 0.52) 0%, rgba(15, 23, 42, 0.85) 100%)",
        border: "1px solid rgba(56, 189, 248, 0.22)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 14,
          paddingBottom: 10,
          borderBottom: "1px solid var(--border)",
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "#38bdf8" }}>●</span> 銀行虛擬預算切塊總覽（{currentMonth}・年度均攤 ÷12）
          </h3>
          <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
            每個銀行實體餘額 ＝ 歸屬大類虛擬滾存塊 ＋ 💳 信用卡待繳保留金 ＋ ✨ 自由未分配活存
          </div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 12 }}>
        {bankCards.map((bk) => (
          <div
            key={bk.id}
            style={{
              background: "rgba(15, 23, 42, 0.82)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              padding: "12px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 9,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 700, fontSize: 14 }}>🏦 {bk.name}</div>
              <div style={{ fontFamily: "monospace", fontSize: 13.5, fontWeight: 800, color: "#38bdf8" }}>
                實體餘額 {fmt(bk.balanceMinor, bk.currency)}
              </div>
            </div>

            {/* Stacked Virtual Chunks Bar */}
            <div
              style={{
                height: 14,
                borderRadius: 6,
                background: "#1e293b",
                overflow: "hidden",
                display: "flex",
                border: "1px solid rgba(255,255,255,0.06)",
              }}
            >
              {bk.chunks.map((ch) => (
                <div
                  key={ch.id}
                  style={{
                    width: `${(Number(ch.endCarryoverMinor) / bk.barDenom) * 100}%`,
                    background: ch.color,
                  }}
                  title={`${ch.name} 滾存：${fmt(ch.endCarryoverMinor, bk.currency)}`}
                />
              ))}
              {bk.creditReserveMinor > 0n && (
                <div
                  style={{
                    width: `${(Number(bk.creditReserveMinor) / bk.barDenom) * 100}%`,
                    background: "#f97316",
                  }}
                  title={`💳 信用卡待繳保留金：${fmt(bk.creditReserveMinor, bk.currency)}`}
                />
              )}
              {bk.freeCashMinor > 0n && (
                <div
                  style={{
                    width: `${(Number(bk.freeCashMinor) / bk.barDenom) * 100}%`,
                    background: "#10b981",
                  }}
                  title={`✨ 自由未分配活存：${fmt(bk.freeCashMinor, bk.currency)}`}
                />
              )}
            </div>

            {/* Virtual Chunk Pills */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {bk.chunks.map((ch) => (
                <span
                  key={ch.id}
                  style={{
                    fontSize: 11,
                    padding: "2px 7px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: 2, background: ch.color, display: "inline-block" }} />
                  <span>{ch.name}</span>
                  <strong style={{ fontFamily: "monospace" }}>{fmt(ch.endCarryoverMinor, bk.currency)}</strong>
                </span>
              ))}

              {bk.creditReserveMinor > 0n && (
                <span
                  style={{
                    fontSize: 11,
                    padding: "2px 7px",
                    borderRadius: 6,
                    background: "rgba(249, 115, 22, 0.14)",
                    border: "1px solid rgba(249, 115, 22, 0.45)",
                    color: "#fdba74",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 5,
                  }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: 2, background: "#f97316", display: "inline-block" }} />
                  <span>💳 卡費保留</span>
                  <strong style={{ fontFamily: "monospace" }}>{fmt(bk.creditReserveMinor, bk.currency)}</strong>
                </span>
              )}

              <span
                style={{
                  fontSize: 11,
                  padding: "2px 7px",
                  borderRadius: 6,
                  background: bk.freeCashMinor >= 0n ? "rgba(16, 185, 129, 0.12)" : "rgba(239, 68, 68, 0.12)",
                  border: bk.freeCashMinor >= 0n ? "1px solid rgba(16, 185, 129, 0.4)" : "1px solid rgba(239, 68, 68, 0.4)",
                  color: bk.freeCashMinor >= 0n ? "#6ee7b7" : "#fca5a5",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <span>{bk.freeCashMinor >= 0n ? "✨ 自由活存" : "⚠ 活存差額"}</span>
                <strong style={{ fontFamily: "monospace" }}>
                  {bk.freeCashMinor >= 0n ? "+" : ""}
                  {fmt(bk.freeCashMinor, bk.currency)}
                </strong>
              </span>
            </div>

            {bk.assignedCategories.length > 0 && (
              <div style={{ fontSize: 10.5, color: "var(--muted)" }}>
                歸屬大類：{bk.assignedCategories.join("、")}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
