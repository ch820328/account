"use client";

import { simulateTenYearScenarios } from "@acc/core/stress-test";
import { fmtWan } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useMemo, useState } from "react";

export function StressTestFirePanel({ targetYear }: { targetYear: number }) {
  const netWorthQuery = trpc.netWorth.summary.useQuery();
  const budgetsQuery = trpc.annualBudgets.list.useQuery({ year: targetYear });
  const accountsQuery = trpc.accounts.listWithBalances.useQuery();

  // Derive realistic starting baselines from user's live DB (liquid investable only,
  // actual loan/mortgage accounts even if excluded from net worth, and living expense ex-mortgage)
  const hasLoadError = netWorthQuery.isError || budgetsQuery.isError;
  const isBaselineReady = Boolean(netWorthQuery.data && budgetsQuery.data);

  const defaults = useMemo(() => {
    const nw = netWorthQuery.data;
    const investable = nw ? Math.max(0, Math.round(Number(nw.investmentsMinor) / 100)) : 0;
    const loanAccounts = (accountsQuery.data ?? []).filter(
      (a) => a.type === "loan" || a.type === "mortgage",
    );
    const loanPrincipalTwd = loanAccounts.reduce(
      (sum, a) => sum + Math.round(Math.abs(Number(a.balanceMinor)) / 100),
      0,
    );
    const mortgage =
      loanPrincipalTwd > 0
        ? loanPrincipalTwd
        : nw
          ? Math.max(0, Math.round(Number(nw.liabilitiesMinor) / 100))
          : 0;
    const totalAnnualBudget = budgetsQuery.data?.safeToSpendSummary?.totalAnnualBudgetMinor
      ? Math.round(Number(BigInt(budgetsQuery.data.safeToSpendSummary.totalAnnualBudgetMinor)) / 100)
      : 0;
    const annualLoanItemsTwd = (budgetsQuery.data?.items ?? [])
      .filter((it) => it.isAutoLoan)
      .reduce((sum, it) => sum + Math.round(Number(it.annualAmountMinor) / 100), 0);
    const livingExMortgage = Math.max(0, totalAnnualBudget - annualLoanItemsTwd);
    return { investable, mortgage, annualBudget: livingExMortgage };
  }, [netWorthQuery.data, budgetsQuery.data, accountsQuery.data]);

  const [annualCashSalary, setAnnualCashSalary] = useState(2_200_000);
  const [cashTaxRatePct, setCashTaxRatePct] = useState(20);
  const [annualGsuUsd, setAnnualGsuUsd] = useState(40_000);
  const [gsuTaxRatePct, setGsuTaxRatePct] = useState(30);
  const [gsuShockPct, setGsuShockPct] = useState(0);
  const [fxRate, setFxRate] = useState(32);
  const [mortgageRateDelta, setMortgageRateDelta] = useState(0);
  const [inflationPct, setInflationPct] = useState(2.0);
  const [investReturnPct, setInvestReturnPct] = useState(6.5);
  const [useSorrCrash, setUseSorrCrash] = useState(false);
  const [prepayYear2Wan, setPrepayYear2Wan] = useState(200);

  const sim = useMemo(
    () =>
      simulateTenYearScenarios({
        startYear: targetYear,
        years: 10,
        startingInvestableTwd: defaults.investable,
        startingMortgagePrincipalTwd: defaults.mortgage,
        baseMortgageRatePct: 2.2,
        mortgageTermYears: 30,
        annualCashSalaryTwd: annualCashSalary,
        cashSalaryTaxRatePct: cashTaxRatePct,
        annualRaisePct: 3,
        annualGsuUsd,
        gsuTaxRatePct,
        baseFxRate: 32,
        annualLivingExpenseTwd: Math.max(360_000, defaults.annualBudget),
        gsuPriceShockPct: gsuShockPct,
        fxRateOverride: fxRate,
        mortgageRateDeltaPct: mortgageRateDelta,
        inflationPct,
        investReturnPct,
        annualReturnOverrides: useSorrCrash
          ? [-25, -10, 4, investReturnPct, investReturnPct, investReturnPct, investReturnPct, investReturnPct, investReturnPct, investReturnPct]
          : undefined,
        prepayYear2AmountTwd: prepayYear2Wan * 10_000,
      }),
    [
      targetYear,
      defaults,
      annualCashSalary,
      cashTaxRatePct,
      annualGsuUsd,
      gsuTaxRatePct,
      gsuShockPct,
      fxRate,
      mortgageRateDelta,
      inflationPct,
      investReturnPct,
      useSorrCrash,
      prepayYear2Wan,
    ],
  );

  // Build crisp responsive SVG dual-line chart (Strategy A Invest vs Strategy B Prepay vs FIRE Target)
  const chart = useMemo(() => {
    const w = 720;
    const h = 230;
    const padL = 62;
    const padR = 20;
    const padT = 16;
    const padB = 30;
    const vals = sim.points.flatMap((p) => [p.investedNetWorthTwd, p.prepayNetWorthTwd, p.fireTargetTwd]);
    const minV = Math.min(0, ...vals);
    const maxV = Math.max(1, ...vals);
    const xAt = (i: number) => padL + (i / Math.max(1, sim.points.length - 1)) * (w - padL - padR);
    const yAt = (v: number) => padT + ((maxV - v) / Math.max(1, maxV - minV)) * (h - padT - padB);

    const pathFor = (getter: (p: (typeof sim.points)[number]) => number) =>
      sim.points.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(1)},${yAt(getter(p)).toFixed(1)}`).join(" ");

    return {
      w,
      h,
      minV,
      maxV,
      xAt,
      yAt,
      investPath: pathFor((p) => p.investedNetWorthTwd),
      prepayPath: pathFor((p) => p.prepayNetWorthTwd),
      firePath: pathFor((p) => p.fireTargetTwd),
    };
  }, [sim]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {hasLoadError && (
        <div className="feedback-banner feedback-banner--error" role="alert">
          無法讀取實盤淨資產或預算基線，目前無法以實盤數據進行試算，請稍後重新整理再試。
        </div>
      )}
      {/* Top KPI Cards */}
      <div className="grid cols-4" style={{ gap: 12 }}>
        <div className="ff3-card" style={{ padding: 14, borderLeft: "4px solid #38bdf8" }}>
          <div className="muted" style={{ fontSize: 12 }}>策略 A：持續投入 ETF（第 10 年淨值）</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "#38bdf8", fontFamily: "monospace", marginTop: 4 }}>
            NT$ {fmtWan(sim.finalInvestedNetWorthTwd)}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>假設年化報酬 {investReturnPct}%</div>
        </div>
        <div className="ff3-card" style={{ padding: 14, borderLeft: "4px solid #a855f7" }}>
          <div className="muted" style={{ fontSize: 12 }}>策略 B：第 2 年提前還款 {prepayYear2Wan} 萬</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "#c084fc", fontFamily: "monospace", marginTop: 4 }}>
            NT$ {fmtWan(sim.finalPrepayNetWorthTwd)}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            10 年共省房貸利息約 NT$ {fmtWan(sim.totalInterestSavedByPrepayTwd)}
          </div>
        </div>
        <div className="ff3-card" style={{ padding: 14, borderLeft: "4px solid #10b981" }}>
          <div className="muted" style={{ fontSize: 12 }}>策略勝出差距 (投資 − 提前還款)</div>
          <div
            style={{
              fontSize: 20,
              fontWeight: 800,
              color: sim.strategyDeltaTwd >= 0 ? "#34d399" : "#f59e0b",
              fontFamily: "monospace",
              marginTop: 4,
            }}
          >
            {sim.strategyDeltaTwd >= 0 ? "+" : ""}
            {fmtWan(sim.strategyDeltaTwd)}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            {sim.strategyDeltaTwd >= 0 ? "投資大盤勝出" : "提前還房貸較划算"}
          </div>
        </div>
        <div className="ff3-card" style={{ padding: 14, borderLeft: "4px solid #f59e0b" }}>
          <div className="muted" style={{ fontSize: 12 }}>4% 法則 FIRE 達標預測</div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "#fbbf24", fontFamily: "monospace", marginTop: 4 }}>
            {sim.fireYear ? `${sim.fireYear} 年達標` : "10 年後持續累積"}
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>
            第 10 年 FIRE 門檻 NT$ {fmtWan(sim.points[sim.points.length - 1]!.fireTargetTwd)}
          </div>
        </div>
      </div>

      {/* Interactive Stress Sliders */}
      <div className="ff3-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>10 年多情境壓力測試拉桿 (Scenario Forking)</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              {isBaselineReady
                ? `起始基線帶入可投資部位（投資資產 ${fmtWan(defaults.investable)} / 房貸餘額 ${fmtWan(defaults.mortgage)} / 不含房貸生活費 ${fmtWan(defaults.annualBudget)}）`
                : "載入實盤基線中…"}
            </div>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: 12, padding: "4px 10px" }}
              onClick={() => {
                setGsuShockPct(0);
                setFxRate(32);
                setMortgageRateDelta(0);
                setInflationPct(2);
                setInvestReturnPct(6.5);
                setUseSorrCrash(false);
              }}
            >
              基準情境
            </button>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: 12, padding: "4px 10px", color: "#fca5a5" }}
              onClick={() => {
                setGsuShockPct(-30);
                setFxRate(29);
                setMortgageRateDelta(1.0);
                setInflationPct(3.5);
                setInvestReturnPct(5.5);
                setUseSorrCrash(true);
              }}
            >
              熊市 SORR（前兩年 -25%/-10% ＋ 升息）
            </button>
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 14 }}>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>RSU / GSU 股價衝擊</span>
              <strong>{gsuShockPct >= 0 ? "+" : ""}{gsuShockPct}%</strong>
            </div>
            <input type="range" min={-40} max={40} step={5} value={gsuShockPct} onChange={(e) => setGsuShockPct(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>USD / TWD 匯率</span>
              <strong>{fxRate.toFixed(1)}</strong>
            </div>
            <input type="range" min={28} max={36} step={0.5} value={fxRate} onChange={(e) => setFxRate(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>房貸利率升息幅度</span>
              <strong>+{mortgageRateDelta.toFixed(2)}%</strong>
            </div>
            <input type="range" min={0} max={1.5} step={0.125} value={mortgageRateDelta} onChange={(e) => setMortgageRateDelta(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>年通膨率</span>
              <strong>{inflationPct.toFixed(1)}%</strong>
            </div>
            <input type="range" min={1} max={4.5} step={0.5} value={inflationPct} onChange={(e) => setInflationPct(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>ETF 年化報酬率</span>
              <strong>{investReturnPct.toFixed(1)}%</strong>
            </div>
            <input type="range" min={3} max={10} step={0.5} value={investReturnPct} onChange={(e) => setInvestReturnPct(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>策略 B 第 2 年提前還款</span>
              <strong>{prepayYear2Wan} 萬</strong>
            </div>
            <input type="range" min={0} max={600} step={50} value={prepayYear2Wan} onChange={(e) => setPrepayYear2Wan(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            年現金薪資＋獎金稅前 (TWD)
            <input
              type="number"
              step={100000}
              value={annualCashSalary}
              onChange={(e) => setAnnualCashSalary(Math.max(0, Number(e.target.value) || 0))}
            />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>現金薪資有效稅率</span>
              <strong>{cashTaxRatePct}%</strong>
            </div>
            <input type="range" min={0} max={40} step={2} value={cashTaxRatePct} onChange={(e) => setCashTaxRatePct(Number(e.target.value))} />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            年 GSU 歸屬基準 (USD)
            <input
              type="number"
              step={5000}
              value={annualGsuUsd}
              onChange={(e) => setAnnualGsuUsd(Math.max(0, Number(e.target.value) || 0))}
            />
          </label>
          <label style={{ margin: 0, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>GSU 邊際稅負 (STC/所得稅)</span>
              <strong>{gsuTaxRatePct}%</strong>
            </div>
            <input type="range" min={10} max={45} step={2} value={gsuTaxRatePct} onChange={(e) => setGsuTaxRatePct(Number(e.target.value))} />
          </label>
        </div>
      </div>

      {/* SVG Dual Curve Comparison Chart */}
      <div className="ff3-card" style={{ padding: 18 }}>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12, marginBottom: 10 }}>
          <span style={{ color: "#38bdf8", fontWeight: 700 }}>━━ 策略 A：投資 ETF 淨資產</span>
          <span style={{ color: "#c084fc", fontWeight: 700 }}>━━ 策略 B：提前還房貸淨資產</span>
          <span style={{ color: "#fbbf24", fontWeight: 700 }}>╌╌ 4% FIRE 目標門檻</span>
        </div>
        <div style={{ overflowX: "auto" }}>
          <svg viewBox={`0 0 ${chart.w} ${chart.h}`} style={{ width: "100%", maxHeight: 250 }}>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const v = chart.minV + t * (chart.maxV - chart.minV);
              const y = chart.yAt(v);
              return (
                <g key={t}>
                  <line x1={62} y1={y} x2={chart.w - 20} y2={y} stroke="rgba(255,255,255,0.08)" />
                  <text x={56} y={y + 4} textAnchor="end" fontSize={10} fill="#94a3b8">
                    {fmtWan(v)}
                  </text>
                </g>
              );
            })}
            <path d={chart.firePath} fill="none" stroke="#fbbf24" strokeWidth={2} strokeDasharray="5 5" />
            <path d={chart.prepayPath} fill="none" stroke="#c084fc" strokeWidth={2.5} />
            <path d={chart.investPath} fill="none" stroke="#38bdf8" strokeWidth={3} />
            {sim.points.map((p, i) => (
              <text key={p.year} x={chart.xAt(i)} y={chart.h - 8} textAnchor="middle" fontSize={10.5} fill="#cbd5e1">
                {p.year}
              </text>
            ))}
          </svg>
        </div>

        {/* Yearly table */}
        <div style={{ overflowX: "auto", marginTop: 14 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--border)", color: "var(--muted)", textAlign: "right" }}>
                <th style={{ textAlign: "left", padding: "6px 8px" }}>年份</th>
                <th style={{ padding: "6px 8px" }}>預估總收入</th>
                <th style={{ padding: "6px 8px" }}>生活開銷(含通膨)</th>
                <th style={{ padding: "6px 8px" }}>房貸支出</th>
                <th style={{ padding: "6px 8px", color: "#38bdf8" }}>策略 A 淨值</th>
                <th style={{ padding: "6px 8px", color: "#c084fc" }}>策略 B 淨值</th>
                <th style={{ padding: "6px 8px", color: "#fbbf24" }}>FIRE 門檻</th>
              </tr>
            </thead>
            <tbody>
              {sim.points.map((p) => (
                <tr key={p.year} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)", textAlign: "right", fontFamily: "monospace" }}>
                  <td style={{ textAlign: "left", padding: "6px 8px", fontWeight: 700 }}>
                    {p.year}
                    {p.fireReached && (
                      <span className="badge income" style={{ marginLeft: 6 }}>
                        FIRE 達標
                      </span>
                    )}
                  </td>
                  <td style={{ padding: "6px 8px" }}>{fmtWan(p.annualIncomeTwd)}</td>
                  <td style={{ padding: "6px 8px" }}>{fmtWan(p.annualExpenseTwd)}</td>
                  <td style={{ padding: "6px 8px" }}>{fmtWan(p.annualMortgagePaymentTwd)}</td>
                  <td style={{ padding: "6px 8px", color: "#38bdf8", fontWeight: 700 }}>{fmtWan(p.investedNetWorthTwd)}</td>
                  <td style={{ padding: "6px 8px", color: "#c084fc" }}>{fmtWan(p.prepayNetWorthTwd)}</td>
                  <td style={{ padding: "6px 8px", color: "#fbbf24" }}>{fmtWan(p.fireTargetTwd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
