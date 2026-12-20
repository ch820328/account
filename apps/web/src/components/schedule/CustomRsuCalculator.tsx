"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AmountInput } from "@/components/AmountInput";
import { DatePicker } from "@/components/DatePicker";
import { trpc } from "@/lib/trpc";
import {
  buildVestScheduleFromYearlyRatios,
  calculateVestDateIso,
} from "@acc/core/rsu-math";

export function CustomRsuCalculator({
  defaultSymbol = "GOOG",
  defaultLivePrice = null,
}: {
  defaultSymbol?: string;
  defaultLivePrice?: string | null;
}) {
  const nextYear = new Date().getFullYear() + 1;
  const [builderMode, setBuilderMode] = useState<"dummy_refresh" | "manual">("dummy_refresh");
  const [refreshYear, setRefreshYear] = useState<number>(nextYear);
  const [targetUsdAmount, setTargetUsdAmount] = useState<string>("50000");
  const [yearlyRatios, setYearlyRatios] = useState<[string, string, string, string]>([
    "38",
    "32",
    "20",
    "10",
  ]);

  const [grantName, setGrantName] = useState(`${nextYear} Refresh GSU (模擬)`);
  const [stockSymbol, setStockSymbol] = useState(defaultSymbol || "GOOG");
  const [market, setMarket] = useState<"US" | "TW">("US");
  const [frequency, setFrequency] = useState<"monthly" | "quarterly">("monthly");
  const [startDate, setStartDate] = useState(`${nextYear}-04-25`);
  const [estimatedPrice, setEstimatedPrice] = useState(defaultLivePrice || "281.75");
  const [brokerAccountId, setBrokerAccountId] = useState("");
  const [sellToCoverPct, setSellToCoverPct] = useState("0");

  const [periodsCount, setPeriodsCount] = useState<number>(48);
  const [periodVests, setPeriodVests] = useState<
    { periodIndex: number; vestDate: string; quantity: string }[]
  >([]);

  const [isFetchingPrice, setIsFetchingPrice] = useState(false);
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const accounts = trpc.accounts.list.useQuery();

  const [hasSyncedDefaultPrice, setHasSyncedDefaultPrice] = useState(false);
  useEffect(() => {
    if (!hasSyncedDefaultPrice && defaultLivePrice && Number(defaultLivePrice) > 0) {
      setEstimatedPrice(String(Number(defaultLivePrice).toFixed(2)));
      if (defaultSymbol) setStockSymbol(defaultSymbol);
      setHasSyncedDefaultPrice(true);
    }
  }, [defaultLivePrice, defaultSymbol, hasSyncedDefaultPrice]);

  const invalidate = () =>
    Promise.all([
      utils.rsu.list.invalidate(),
      utils.budgets.list.invalidate(),
      utils.annualBudgets.list.invalidate(),
    ]);

  const createMutation = trpc.rsu.create.useMutation({
    onSuccess: async () => {
      await invalidate();
      setSaveSuccessMsg(
        builderMode === "dummy_refresh"
          ? `成功建立模擬 Refresh GSU「${grantName || stockSymbol}」！預算管理與多年期稅務試算已即時納入。`
          : `成功建立「${grantName || stockSymbol}」GSU 授予計畫！`,
      );
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    },
    onError: (e) => {
      setSaveSuccessMsg(`建立失敗：${e.message}`);
    },
  });

  const ratioNums = useMemo(
    () => yearlyRatios.map((r) => Math.max(0, Number(r) || 0)),
    [yearlyRatios],
  );
  const ratioSum = useMemo(() => ratioNums.reduce((s, n) => s + n, 0), [ratioNums]);
  const estPriceNum = Number(estimatedPrice) || 0;
  const targetUsdNum = Number(targetUsdAmount.replace(/,/g, "")) || 0;
  const convertedShares = useMemo(() => {
    if (estPriceNum <= 0 || targetUsdNum <= 0) return 0;
    return Math.max(1, Math.round(targetUsdNum / estPriceNum));
  }, [targetUsdNum, estPriceNum]);

  const dummySchedulePreview = useMemo(() => {
    return buildVestScheduleFromYearlyRatios({
      totalShares: convertedShares,
      yearlyPcts: ratioNums,
      startDateIso: startDate,
      frequency,
    });
  }, [convertedShares, ratioNums, startDate, frequency]);

  useEffect(() => {
    if (builderMode === "dummy_refresh") {
      setPeriodsCount(dummySchedulePreview.vests.length);
      setPeriodVests(
        dummySchedulePreview.vests.map((v) => ({
          periodIndex: v.periodIndex,
          vestDate: v.vestDate,
          quantity: v.quantity,
        })),
      );
    }
  }, [builderMode, dummySchedulePreview]);

  useEffect(() => {
    if (builderMode !== "manual") return;
    setPeriodVests((prev) => {
      const result = [];
      const defaultAvgQty = "10";
      for (let i = 0; i < periodsCount; i++) {
        const vDate = calculateVestDateIso(startDate, i, frequency);
        const existing = prev[i];
        result.push({
          periodIndex: i + 1,
          vestDate: vDate,
          quantity: existing ? existing.quantity : defaultAvgQty,
        });
      }
      return result;
    });
  }, [builderMode, periodsCount, startDate, frequency]);

  useEffect(() => {
    const broker = accounts.data?.find((a) => a.type === "broker");
    if (!brokerAccountId && broker) setBrokerAccountId(broker.id);
  }, [accounts.data, brokerAccountId]);

  const handleSelectRefreshYear = (yr: number) => {
    setRefreshYear(yr);
    setStartDate(`${yr}-04-25`);
    setGrantName(`${yr} Refresh GSU (模擬)`);
  };

  const totalSharesSum = useMemo(() => {
    return periodVests.reduce((sum, p) => sum + (Number(p.quantity) || 0), 0);
  }, [periodVests]);

  const currSign = market === "TW" ? "NT$" : "$";
  const totalValuation = totalSharesSum * estPriceNum;

  const fixedDay = useMemo(() => {
    const parts = startDate.split("-");
    return parts[2] ? Number(parts[2]) : 25;
  }, [startDate]);

  const handleFetchStockPrice = async () => {
    if (!stockSymbol.trim()) return;
    setIsFetchingPrice(true);
    setFetchMsg(null);
    try {
      const res = await utils.rsu.fetchStockPrice.fetch({ symbol: stockSymbol.trim() });
      if (res.price != null) {
        setEstimatedPrice(String(res.price));
        setFetchMsg(`● 已自動抓取 ${res.symbol} 最新股價：$${res.price}`);
      } else {
        setFetchMsg(`● 找不到代號 ${stockSymbol} 的股價，請手動填寫。`);
      }
    } catch {
      setFetchMsg("● 抓取失敗，請手動填寫。");
    } finally {
      setIsFetchingPrice(false);
    }
  };

  const handleEvenSplit = () => {
    const promptShares = prompt(
      `請輸入要平均分配至 ${periodsCount} 期 的總股數：`,
      String(totalSharesSum || 240),
    );
    if (!promptShares) return;
    const total = Number(promptShares);
    if (!total || total <= 0) return;

    let remaining = total;
    const newVests = [...periodVests];
    for (let i = 0; i < periodsCount; i++) {
      const periodsLeft = periodsCount - i;
      const q = Math.ceil(remaining / periodsLeft);
      newVests[i] = {
        ...newVests[i]!,
        quantity: String(q),
      };
      remaining -= q;
    }
    setPeriodVests(newVests);
  };

  const handleYearlyRatioSplit = () => {
    const promptShares = prompt(
      `請輸入要按 4 年比例 (${ratioNums.join("%, ")}%) 分配的總股數：`,
      String(totalSharesSum || 240),
    );
    if (!promptShares) return;
    const total = Number(promptShares);
    if (!total || total <= 0) return;

    const { vests } = buildVestScheduleFromYearlyRatios({
      totalShares: total,
      yearlyPcts: ratioNums,
      startDateIso: startDate,
      frequency,
    });
    setPeriodsCount(vests.length);
    setPeriodVests(
      vests.map((v) => ({
        periodIndex: v.periodIndex,
        vestDate: v.vestDate,
        quantity: v.quantity,
      })),
    );
  };

  const handleSaveToDb = () => {
    createMutation.mutate({
      name: grantName || `${stockSymbol} GSU (${startDate})`,
      symbol: stockSymbol.trim().toUpperCase(),
      market,
      brokerAccountId: builderMode === "dummy_refresh" ? undefined : brokerAccountId || undefined,
      startDate,
      periods: periodVests.length,
      frequency,
      estimatedPrice: estimatedPrice || undefined,
      sellToCoverPct: Number(sellToCoverPct) || 0,
      isDummy: builderMode === "dummy_refresh",
      grantUsdAmount:
        builderMode === "dummy_refresh" && targetUsdNum > 0 ? String(targetUsdNum) : undefined,
      customVests: periodVests.map((v) => ({
        periodIndex: v.periodIndex,
        vestDate: v.vestDate,
        quantity: v.quantity,
      })),
    });
  };

  return (
    <div
      className="card"
      style={{
        marginBottom: 24,
        borderLeft:
          builderMode === "dummy_refresh" ? "4px solid #a855f7" : "4px solid var(--primary)",
        padding: 20,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 10,
          marginBottom: 16,
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: 17, fontWeight: "bold", display: "flex", alignItems: "center", gap: 8 }}>
            <span>
              {builderMode === "dummy_refresh"
                ? "建立模擬 Refresh GSU（依美金金額 × 即時股價自動排程）"
                : "建立正式 GSU 授予計畫（手動每期股數）"}
            </span>
          </h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
            {builderMode === "dummy_refresh"
              ? "輸入預估 Refresh 美金金額與 4 年歸屬比例，系統自動以目前股價換算整數股數，並將首次 Vest 預設排在 4 月（納入預算與多年期所得稅預估，不自動寫入實際持股）。"
              : "設定按月/按季發放、自訂首次時間與每期股數，建立正式授予紀錄。"}
          </p>
        </div>

        <div className="seg" style={{ margin: 0 }}>
          <button
            type="button"
            className={builderMode === "dummy_refresh" ? "active" : ""}
            onClick={() => {
              setBuilderMode("dummy_refresh");
              setStartDate(`${refreshYear}-04-25`);
              setGrantName(`${refreshYear} Refresh GSU (模擬)`);
              setFrequency("monthly");
            }}
            style={{ padding: "5px 12px", fontSize: 12.5 }}
          >
            模擬 Refresh GSU（美金換算）
          </button>
          <button
            type="button"
            className={builderMode === "manual" ? "active" : ""}
            onClick={() => {
              setBuilderMode("manual");
              setGrantName(`Google GSU ${new Date().getFullYear()}`);
            }}
            style={{ padding: "5px 12px", fontSize: 12.5 }}
          >
            正式 GSU（手動股數）
          </button>
        </div>
      </div>

      {builderMode === "dummy_refresh" && (
        <div
          style={{
            background: "rgba(168, 85, 247, 0.08)",
            border: "1px solid rgba(192, 132, 252, 0.3)",
            borderRadius: 10,
            padding: 14,
            marginBottom: 16,
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, alignItems: "end" }}>
            <div>
              <div style={{ fontSize: 12, color: "#d8b4fe", fontWeight: 700, marginBottom: 6 }}>
                Refresh 年度（首次 Vest 自動放 4 月）
              </div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {[nextYear, nextYear + 1, nextYear + 2, nextYear + 3].map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => handleSelectRefreshYear(yr)}
                    style={{
                      padding: "5px 11px",
                      borderRadius: 6,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: "pointer",
                      border:
                        refreshYear === yr
                          ? "1px solid #c084fc"
                          : "1px solid rgba(255,255,255,0.12)",
                      background:
                        refreshYear === yr ? "rgba(168, 85, 247, 0.28)" : "rgba(0,0,0,0.28)",
                      color: refreshYear === yr ? "#f3e8ff" : "var(--muted)",
                    }}
                  >
                    {yr} 年 (4月首發)
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, color: "#d8b4fe", fontWeight: 700, marginBottom: 6 }}>
                預設授予總金額（USD）
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={targetUsdAmount}
                  onChange={(e) => setTargetUsdAmount(e.target.value)}
                  style={{
                    width: 120,
                    fontFamily: "monospace",
                    fontWeight: 800,
                    fontSize: 14,
                    textAlign: "right",
                    padding: "5px 8px",
                  }}
                />
                {[30000, 50000, 80000, 100000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setTargetUsdAmount(String(preset))}
                    style={{
                      padding: "3px 7px",
                      fontSize: 11,
                      border:
                        targetUsdNum === preset
                          ? "1px solid #c084fc"
                          : "1px solid rgba(255,255,255,0.1)",
                    }}
                  >
                    ${preset / 1000}k
                  </button>
                ))}
              </div>
            </div>

            <div
              style={{
                background: "rgba(0,0,0,0.28)",
                border: "1px solid rgba(56, 189, 248, 0.25)",
                borderRadius: 8,
                padding: "8px 12px",
                fontFamily: "monospace",
              }}
            >
              <div style={{ fontSize: 11, color: "var(--muted)" }}>
                依目前股價換算整數股數（{stockSymbol}）
              </div>
              <div style={{ fontSize: 14.5, fontWeight: 800, color: "#7dd3fc", marginTop: 2 }}>
                US${targetUsdNum.toLocaleString()} ÷ ${estPriceNum.toFixed(2)} ＝{" "}
                <span style={{ color: "#34d399", fontSize: 16 }}>{convertedShares} 股</span>
              </div>
            </div>
          </div>

          <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10 }}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 8,
                marginBottom: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: "#d8b4fe" }}>
                4 年歸屬比例設定（總和：
                <strong style={{ color: ratioSum === 100 ? "#34d399" : "#fbbf24" }}>
                  {ratioSum}%
                </strong>
                {ratioSum !== 100 ? "，將依比例自動歸一化" : ""}）
              </span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {(
                  [
                    { label: "Google 38/32/20/10", vals: ["38", "32", "20", "10"] },
                    { label: "階梯 33/33/22/12", vals: ["33", "33", "22", "12"] },
                    { label: "平均 25/25/25/25", vals: ["25", "25", "25", "25"] },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setYearlyRatios([...preset.vals] as [string, string, string, string])}
                    style={{ padding: "2px 8px", fontSize: 11 }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              {[0, 1, 2, 3].map((idx) => {
                const yrShares = dummySchedulePreview.yearlyShares[idx] ?? 0;
                const yrUsd = yrShares * estPriceNum;
                const startYr = (Number(startDate.slice(0, 4)) || refreshYear) + idx;
                return (
                  <div
                    key={idx}
                    style={{
                      background: "rgba(0,0,0,0.28)",
                      border: "1px solid rgba(255,255,255,0.08)",
                      borderRadius: 8,
                      padding: "8px 10px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#cbd5e1" }}>
                        第 {idx + 1} 年
                      </span>
                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={yearlyRatios[idx]}
                          onChange={(e) => {
                            const next = [...yearlyRatios] as [string, string, string, string];
                            next[idx] = e.target.value;
                            setYearlyRatios(next);
                          }}
                          style={{
                            width: 50,
                            padding: "2px 5px",
                            textAlign: "right",
                            fontFamily: "monospace",
                            fontWeight: 700,
                            fontSize: 12,
                          }}
                        />
                        <span style={{ fontSize: 11, color: "var(--muted)" }}>%</span>
                      </div>
                    </div>
                    <div style={{ fontSize: 11.5, fontFamily: "monospace", color: "#34d399", fontWeight: 700, marginTop: 4 }}>
                      {yrShares} 股{" "}
                      <span style={{ color: "var(--muted)", fontWeight: 400 }}>
                        ≈ ${Math.round(yrUsd).toLocaleString()}
                      </span>
                    </div>
                    <div style={{ fontSize: 10, color: "var(--muted)", marginTop: 2 }}>
                      {startYr}/04 起 {frequency === "quarterly" ? "4季" : "12個月"}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <div className="grid cols-3" style={{ gap: 12, marginBottom: 12 }}>
        <label style={{ fontSize: 13 }}>
          計畫名稱
          <input
            value={grantName}
            onChange={(e) => setGrantName(e.target.value)}
            placeholder="如 2027 Refresh GSU (模擬)"
          />
        </label>
        <label style={{ fontSize: 13 }}>
          股票市場 (美股 / 台股)
          <select
            value={market}
            onChange={(e) => {
              const m = e.target.value as "US" | "TW";
              setMarket(m);
              if (m === "TW" && (stockSymbol === "GOOG" || stockSymbol === "GOOGL")) {
                setStockSymbol("2330");
              }
            }}
          >
            <option value="US">美股 (US - USD)</option>
            <option value="TW">台股 (TW - TWD)</option>
          </select>
        </label>
        <label style={{ fontSize: 13 }}>
          股票代號 (Symbol)
          <div style={{ display: "flex", gap: 6 }}>
            <input
              value={stockSymbol}
              onChange={(e) => setStockSymbol(e.target.value)}
              placeholder="GOOG"
            />
            <button
              type="button"
              className="btn ghost sm"
              onClick={handleFetchStockPrice}
              disabled={isFetchingPrice}
            >
              {isFetchingPrice ? "抓取中…" : "抓即時股價"}
            </button>
          </div>
        </label>
      </div>

      {fetchMsg && (
        <div
          style={{
            fontSize: 12,
            marginBottom: 12,
            color: fetchMsg.startsWith("● ") ? "var(--income)" : "var(--expense)",
          }}
        >
          {fetchMsg}
        </div>
      )}

      <div className="grid cols-4" style={{ gap: 12, marginBottom: 14 }}>
        <label style={{ fontSize: 13 }}>
          發放頻率
          <select
            value={frequency}
            onChange={(e) => {
              const f = e.target.value as "monthly" | "quarterly";
              setFrequency(f);
              if (f === "quarterly" && periodsCount === 48) setPeriodsCount(16);
              if (f === "monthly" && periodsCount === 16) setPeriodsCount(48);
            }}
          >
            <option value="monthly">按月 (Monthly - 48期)</option>
            <option value="quarterly">按季 (Quarterly - 16期)</option>
          </select>
        </label>

        <label style={{ fontSize: 13 }}>
          首次 Vest 日期{builderMode === "dummy_refresh" ? "（預設 4 月）" : ""}
          <div style={{ marginTop: 4 }}>
            <DatePicker value={startDate} onChange={setStartDate} />
          </div>
        </label>

        <label style={{ fontSize: 13 }}>
          換算股價基準 ({currSign})
          <AmountInput value={estimatedPrice} onChange={setEstimatedPrice} placeholder="281.75" />
        </label>

        <label style={{ fontSize: 13 }}>
          總期數 ({frequency === "quarterly" ? "季" : "月"})
          <input
            inputMode="numeric"
            value={periodsCount}
            disabled={builderMode === "dummy_refresh"}
            onChange={(e) => setPeriodsCount(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
          />
        </label>
      </div>

      {builderMode === "manual" && (
        <div className="grid cols-2" style={{ gap: 12, marginBottom: 16 }}>
          <label style={{ fontSize: 13 }}>
            入帳證券戶（選填）
            <select value={brokerAccountId} onChange={(e) => setBrokerAccountId(e.target.value)}>
              <option value="">不指定</option>
              {(accounts.data ?? [])
                .filter((a) => a.type === "broker")
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
            </select>
          </label>

          <label style={{ fontSize: 13 }}>
            預設賣股繳稅比例 %
            <AmountInput value={sellToCoverPct} onChange={setSellToCoverPct} placeholder="0" />
          </label>
        </div>
      )}

      <div
        style={{
          background: "rgba(74,144,226,0.08)",
          border: "1px solid rgba(74,144,226,0.2)",
          padding: 12,
          borderRadius: 8,
          marginBottom: 16,
        }}
      >
        <div style={{ fontSize: 12, color: "var(--primary)", fontWeight: "bold" }}>
          發放規則：首期 {startDate}，往後固定每{frequency === "quarterly" ? "季" : "月"} {fixedDay} 號解鎖（每期均為整數股數，下方表格可隨時微調）。
        </div>
      </div>

      <div style={{ background: "var(--surface-2)", padding: 16, borderRadius: 8, marginBottom: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 12,
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <div>
            <h4 style={{ margin: 0, fontSize: 14, fontWeight: "bold" }}>
              每一期股數排程預覽 (共 {periodsCount} 期)
            </h4>
            <span className="muted" style={{ fontSize: 12 }}>
              您可以直接修改任一期的整數股數，右側將自動算出預估金額。
            </span>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn ghost sm" onClick={handleEvenSplit} style={{ fontSize: 12 }}>
              自動平均分配總股數
            </button>
            <button
              type="button"
              className="btn ghost sm"
              onClick={handleYearlyRatioSplit}
              style={{ fontSize: 12 }}
            >
              按 4 年比例分配 ({ratioNums.join("/")})
            </button>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            gap: 16,
            background: "var(--surface)",
            padding: 12,
            borderRadius: 6,
            marginBottom: 12,
            border: "1px solid var(--border)",
            flexWrap: "wrap",
          }}
        >
          <div>
            <span className="muted" style={{ fontSize: 12 }}>總期數：</span>
            <strong style={{ fontSize: 14 }}>
              {periodsCount} 期 ({frequency === "quarterly" ? "按季" : "按月"})
            </strong>
          </div>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>總發放股數：</span>
            <strong style={{ fontSize: 14, color: "var(--income)" }}>
              {totalSharesSum.toLocaleString()} 股
            </strong>
          </div>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>預估總價值：</span>
            <strong style={{ fontSize: 14, color: "var(--primary)" }}>
              {currSign} {totalValuation.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </strong>
          </div>
        </div>

        <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6 }}>
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            <thead>
              <tr
                style={{
                  background: "var(--surface)",
                  borderBottom: "1px solid var(--border)",
                  position: "sticky",
                  top: 0,
                  zIndex: 1,
                }}
              >
                <th style={{ padding: "8px 12px", textAlign: "left" }}>期數</th>
                <th style={{ padding: "8px 12px", textAlign: "left" }}>預估發放日期 (固定 {fixedDay} 號)</th>
                <th style={{ padding: "8px 12px", textAlign: "right" }}>當期股數 (可直接修改)</th>
                <th style={{ padding: "8px 12px", textAlign: "right" }}>預估當期金額 ({currSign})</th>
              </tr>
            </thead>
            <tbody>
              {periodVests.map((v, idx) => {
                const qNum = Number(v.quantity) || 0;
                const pVal = qNum * estPriceNum;
                return (
                  <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.03)" }}>
                    <td style={{ padding: "6px 12px", fontWeight: "bold" }}>第 {v.periodIndex} 期</td>
                    <td style={{ padding: "6px 12px", color: "var(--muted)" }}>{v.vestDate}</td>
                    <td style={{ padding: "6px 12px", textAlign: "right" }}>
                      <input
                        style={{
                          width: 90,
                          textAlign: "right",
                          padding: "4px 8px",
                          fontSize: 13,
                          fontWeight: "bold",
                        }}
                        value={v.quantity}
                        onChange={(e) => {
                          const newVests = [...periodVests];
                          newVests[idx] = {
                            ...newVests[idx]!,
                            quantity: e.target.value,
                          };
                          setPeriodVests(newVests);
                        }}
                      />{" "}
                      股
                    </td>
                    <td style={{ padding: "6px 12px", textAlign: "right", fontWeight: "bold", color: "var(--primary)" }}>
                      {currSign} {pVal.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button
          type="button"
          className="btn primary"
          style={{
            padding: "11px 22px",
            fontSize: 14.5,
            fontWeight: "bold",
            background: builderMode === "dummy_refresh" ? "#7e22ce" : undefined,
            borderColor: builderMode === "dummy_refresh" ? "#a855f7" : undefined,
          }}
          disabled={createMutation.isPending || !stockSymbol || totalSharesSum <= 0}
          onClick={handleSaveToDb}
        >
          {createMutation.isPending
            ? "建立中…"
            : builderMode === "dummy_refresh"
              ? `建立模擬 Refresh GSU（${totalSharesSum} 股 · ${startDate} 首發）`
              : "確認建立正式 GSU 授予計畫"}
        </button>
        {saveSuccessMsg && (
          <span
            style={{
              fontSize: 13,
              fontWeight: "bold",
              color: !saveSuccessMsg.startsWith("建立失敗") ? "var(--income)" : "var(--expense)",
            }}
          >
            {saveSuccessMsg}
          </span>
        )}
      </div>
    </div>
  );
}
