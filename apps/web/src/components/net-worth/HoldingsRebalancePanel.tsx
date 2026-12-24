"use client";

import { Amount } from "@/components/Amount";
import { niceConfirm } from "@/lib/confirm";
import { fmt, toMajor } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useEffect, useMemo, useState } from "react";

const REBALANCE_TARGETS_KEY = "acc:rebalance-targets-v1";

interface NetWorthAssetBuckets {
  baseCurrency: string;
  twdCashMinor: bigint;
  foreignCashMinor: bigint;
  twStocksMinor: bigint;
  usStocksMinor: bigint;
  rsuAccountMinor: bigint;
  netWorthMinor: bigint;
}

export function HoldingsRebalancePanel({ buckets }: { buckets: NetWorthAssetBuckets }) {
  const utils = trpc.useUtils();
  const holdingsQuery = trpc.holdings.list.useQuery();
  const fxRatesQuery = trpc.accounts.activeFxRates.useQuery(undefined, { staleTime: 5 * 60_000 });
  const fxRateMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of fxRatesQuery.data?.rates ?? []) {
      map.set(r.currency.toUpperCase(), r.rate);
    }
    return map;
  }, [fxRatesQuery.data?.rates]);
  const saveManual = trpc.holdings.saveManual.useMutation({
    onSuccess: () => {
      utils.holdings.list.invalidate();
      utils.netWorth.summary.invalidate();
      setSymbol("");
      setName("");
      setQuantity("");
      setPrice("");
      setShowForm(false);
    },
  });
  const removeHolding = trpc.holdings.remove.useMutation({
    onSuccess: () => {
      utils.holdings.list.invalidate();
      utils.netWorth.summary.invalidate();
    },
  });

  const [showForm, setShowForm] = useState(false);
  const [symbol, setSymbol] = useState("");
  const [market, setMarket] = useState<"TW" | "US">("TW");
  const [name, setName] = useState("");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Target allocation sliders (%) — persisted in localStorage so reload doesn't reset (T4-3)
  const [targetTwStockPct, setTargetTwStockPct] = useState(30);
  const [targetUsStockPct, setTargetUsStockPct] = useState(30);
  const [targetGsuPct, setTargetGsuPct] = useState(15);
  const [targetBondPct, setTargetBondPct] = useState(5);
  const [targetTwdCashPct, setTargetTwdCashPct] = useState(15);
  const [targetFxCashPct, setTargetFxCashPct] = useState(5);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(REBALANCE_TARGETS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Record<string, number>>;
        if (typeof parsed.tw === "number") setTargetTwStockPct(parsed.tw);
        if (typeof parsed.us === "number") setTargetUsStockPct(parsed.us);
        if (typeof parsed.gsu === "number") setTargetGsuPct(parsed.gsu);
        if (typeof parsed.bond === "number") setTargetBondPct(parsed.bond);
        if (typeof parsed.twd === "number") setTargetTwdCashPct(parsed.twd);
        if (typeof parsed.fx === "number") setTargetFxCashPct(parsed.fx);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        REBALANCE_TARGETS_KEY,
        JSON.stringify({
          tw: targetTwStockPct,
          us: targetUsStockPct,
          gsu: targetGsuPct,
          bond: targetBondPct,
          twd: targetTwdCashPct,
          fx: targetFxCashPct,
        }),
      );
    } catch {
      // ignore storage errors
    }
  }, [targetTwStockPct, targetUsStockPct, targetGsuPct, targetBondPct, targetTwdCashPct, targetFxCashPct]);

  const base = buckets.baseCurrency;
  const rows = useMemo(() => holdingsQuery.data ?? [], [holdingsQuery.data]);

  const totalAssetsMajor = useMemo(() => {
    const totalMinor =
      buckets.twdCashMinor +
      buckets.foreignCashMinor +
      buckets.twStocksMinor +
      buckets.usStocksMinor;
    return Math.max(0, toMajor(totalMinor, base));
  }, [buckets, base]);

  const concentrationAlerts = useMemo(() => {
    const items: Array<{ label: string; valueMajor: number; sharePct: number; level: "warn" | "danger" }> = [];
    if (totalAssetsMajor <= 0) return items;

    const rsuMajor = toMajor(buckets.rsuAccountMinor, base);
    if (rsuMajor > 0) {
      const pct = (rsuMajor / totalAssetsMajor) * 100;
      if (pct >= 20) {
        items.push({
          label: "GSU 單一公司持股帳戶",
          valueMajor: rsuMajor,
          sharePct: pct,
          level: pct >= 35 ? "danger" : "warn",
        });
      }
    }

    for (const h of rows) {
      if (h.marketValueMinor == null) continue;
      // Convert using live FX rates (no hardcoded FX=32 — T4-3)
      const rawMajor = toMajor(h.marketValueMinor, h.currency);
      const liveRate = h.currency.toUpperCase() === base.toUpperCase() ? 1 : (fxRateMap.get(h.currency.toUpperCase()) ?? 1);
      const estBaseMajor = rawMajor * liveRate;
      const pct = (estBaseMajor / totalAssetsMajor) * 100;
      if (pct >= 20) {
        items.push({
          label: `${h.symbol} (${h.name})`,
          valueMajor: estBaseMajor,
          sharePct: pct,
          level: pct >= 35 ? "danger" : "warn",
        });
      }
    }
    return items;
  }, [rows, buckets.rsuAccountMinor, totalAssetsMajor, base, fxRateMap]);

  const targetSum =
    targetTwStockPct + targetUsStockPct + targetGsuPct + targetBondPct + targetTwdCashPct + targetFxCashPct;

  const rebalanceRows = useMemo(() => {
    // Separate diversified US ETFs vs single-company GSU, add Bonds bucket, and stop double-counting / deducting GSU from foreignCash (T4-3)
    const bondActualMajor = rows
      .filter((h) => /bond|債|tlt|bnd|agg|ief|shy|00679b|00687b/i.test(`${h.symbol} ${h.name}`))
      .reduce((sum, h) => {
        if (h.marketValueMinor == null) return sum;
        const raw = toMajor(h.marketValueMinor, h.currency);
        const rate = h.currency.toUpperCase() === base.toUpperCase() ? 1 : (fxRateMap.get(h.currency.toUpperCase()) ?? 1);
        return sum + raw * rate;
      }, 0);
    const actuals = [
      { key: "tw", label: "台股部位", color: "var(--income)", actual: toMajor(buckets.twStocksMinor, base), targetPct: targetTwStockPct },
      { key: "us", label: "美股 ETF 部位", color: "#a78bfa", actual: Math.max(0, toMajor(buckets.usStocksMinor, base) - bondActualMajor), targetPct: targetUsStockPct },
      { key: "gsu", label: "GSU 單股部位", color: "#f59e0b", actual: toMajor(buckets.rsuAccountMinor, base), targetPct: targetGsuPct },
      { key: "bond", label: "債券部位 (Bonds)", color: "#2dd4bf", actual: bondActualMajor, targetPct: targetBondPct },
      { key: "twd", label: `${base} 現金／活存`, color: "var(--accent)", actual: toMajor(buckets.twdCashMinor, base), targetPct: targetTwdCashPct },
      { key: "fx", label: "外幣現金", color: "#60b4ff", actual: Math.max(0, toMajor(buckets.foreignCashMinor, base)), targetPct: targetFxCashPct },
    ];
    const total = actuals.reduce((s, a) => s + a.actual, 0);
    return actuals.map((a) => {
      const actualPct = total > 0 ? (a.actual / total) * 100 : 0;
      const normalizedTargetPct = targetSum > 0 ? (a.targetPct / targetSum) * 100 : 0;
      const targetValue = (total * normalizedTargetPct) / 100;
      const diff = targetValue - a.actual;
      return { ...a, actualPct, normalizedTargetPct, targetValue, diff };
    });
  }, [buckets, base, rows, fxRateMap, targetTwStockPct, targetUsStockPct, targetGsuPct, targetBondPct, targetTwdCashPct, targetFxCashPct, targetSum]);

  function handleEdit(h: (typeof rows)[number]) {
    setSymbol(h.symbol);
    setMarket(h.market === "US" ? "US" : "TW");
    setName(h.name);
    setQuantity(h.quantity);
    setPrice(h.price ?? "");
    setFormError(null);
    setShowForm(true);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!symbol.trim() || !quantity.trim() || !price.trim()) {
      setFormError("請填寫代號、股數與參考現價");
      return;
    }
    if (!/^\d+(\.\d+)?$/.test(quantity.trim()) || !/^\d+(\.\d+)?$/.test(price.trim())) {
      setFormError("股數與現價請輸入正數");
      return;
    }
    saveManual.mutate({
      symbol: symbol.trim().toUpperCase(),
      market,
      name: name.trim() || undefined,
      quantity: quantity.trim(),
      price: price.trim(),
    });
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Concentration Alert Banner */}
      {concentrationAlerts.length > 0 && (
        <div
          className="card"
          style={{
            borderColor: "rgba(245, 158, 11, 0.45)",
            background: "rgba(245, 158, 11, 0.08)",
          }}
        >
          <div style={{ fontWeight: 700, fontSize: 14, color: "#fbbf24", marginBottom: 6 }}>
            ● 單一標的集中度風險提醒
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 13 }}>
            {concentrationAlerts.map((a) => (
              <div key={a.label}>
                <strong>{a.label}</strong> 約佔總資產{" "}
                <span style={{ fontWeight: 700, color: a.level === "danger" ? "var(--expense)" : "#fbbf24" }}>
                  {a.sharePct.toFixed(1)}%
                </span>
                （約 {fmt(BigInt(Math.round(a.valueMajor * 100)), base)}），建議搭配下方再平衡試算分批分散配置。
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Holdings List + Manual Add/Edit */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0 }}>股票 / ETF 持倉管理</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              背景 Worker 每日自動更新 TWSE（台股）與 Stooq（美股）收盤報價
            </div>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setShowForm((v) => !v);
              setFormError(null);
            }}
          >
            {showForm ? "收起表單" : "+ 新增 / 更新持倉"}
          </button>
        </div>

        {showForm && (
          <form
            onSubmit={handleSubmit}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
              gap: 10,
              padding: 14,
              borderRadius: 10,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border)",
              marginBottom: 14,
            }}
          >
            <label style={{ margin: 0 }}>
              市場
              <select value={market} onChange={(e) => setMarket(e.target.value as "TW" | "US")}>
                <option value="TW">台股 (TW · TWD)</option>
                <option value="US">美股 (US · USD)</option>
              </select>
            </label>
            <label style={{ margin: 0 }}>
              股票代號
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder={market === "TW" ? "例如 0050 / 2330" : "例如 VOO / VTI"}
                required
              />
            </label>
            <label style={{ margin: 0 }}>
              名稱（選填）
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={market === "TW" ? "元大台灣50" : "Vanguard S&P 500"}
              />
            </label>
            <label style={{ margin: 0 }}>
              持有股數
              <input
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="例如 1000"
                required
              />
            </label>
            <label style={{ margin: 0 }}>
              最新單價 ({market === "TW" ? "TWD" : "USD"})
              <input
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder={market === "TW" ? "例如 195.5" : "例如 540.2"}
                required
              />
            </label>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
              <button type="submit" className="btn" disabled={saveManual.isPending} style={{ width: "100%" }}>
                {saveManual.isPending ? "儲存中…" : "儲存持倉"}
              </button>
            </div>
            {formError && (
              <div className="error" style={{ gridColumn: "1 / -1" }}>
                {formError}
              </div>
            )}
          </form>
        )}

        {holdingsQuery.isLoading ? (
          <div className="muted" style={{ fontSize: 13 }}>載入持倉中…</div>
        ) : rows.length === 0 ? (
          <div className="muted" style={{ fontSize: 13, padding: "12px 0" }}>
            尚未建立手動持倉。點右上角「+ 新增 / 更新持倉」即可納入台股／美股 ETF 市值與淨資產追蹤。
          </div>
        ) : (
          <div className="list">
            {rows.map((h) => (
              <div className="row" key={h.id}>
                <div className="meta">
                  <span className="primary">
                    <strong>{h.symbol}</strong> · {h.name}
                    <span className="badge" style={{ marginLeft: 6 }}>{h.market}</span>
                  </span>
                  <span className="secondary">
                    {h.quantity} 股
                    {h.price ? ` · 現價 ${h.currency} ${h.price}` : ""}
                    {h.priceAsOf ? ` (${h.priceAsOf})` : ""}
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {h.marketValueMinor != null ? (
                    <Amount value={h.marketValueMinor} currency={h.currency} kind="income" />
                  ) : (
                    <span className="muted">—</span>
                  )}
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 8px", fontSize: 12 }}
                    onClick={() => handleEdit(h)}
                  >
                    編輯
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 8px", fontSize: 12, color: "var(--expense)" }}
                    disabled={removeHolding.isPending}
                    onClick={async () => {
                      const ok = await niceConfirm("移除持倉紀錄", `確定移除 ${h.symbol} (${h.name}) 持倉紀錄？`, "danger");
                      if (ok) {
                        removeHolding.mutate({ id: h.id });
                      }
                    }}
                  >
                    刪除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Asset Allocation & Rebalance Calculator */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>目標配置與再平衡試算</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              拖曳調整理想配置比例，即時計算各類資產應加碼或減碼金額（目標總和：{targetSum}%）
            </div>
          </div>
          {targetSum !== 100 && (
            <span className="badge" style={{ background: "rgba(245,158,11,0.18)", color: "#fbbf24" }}>
              目前權重總和 {targetSum}%（將自動正規化為 100%）
            </span>
          )}
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, marginBottom: 16 }}>
          {[
            { label: "台股目標 (%)", val: targetTwStockPct, set: setTargetTwStockPct },
            { label: "美股 / GSU 目標 (%)", val: targetUsStockPct, set: setTargetUsStockPct },
            { label: `${base} 現金目標 (%)`, val: targetTwdCashPct, set: setTargetTwdCashPct },
            { label: "外幣現金目標 (%)", val: targetFxCashPct, set: setTargetFxCashPct },
          ].map((s) => (
            <label key={s.label} style={{ margin: 0, fontSize: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                <span>{s.label}</span>
                <strong>{s.val}%</strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={s.val}
                onChange={(e) => s.set(Number(e.target.value))}
                style={{ width: "100%" }}
              />
            </label>
          ))}
        </div>

        <div className="list">
          {rebalanceRows.map((r) => {
            const actionLabel = Math.abs(r.diff) < 1000 ? "已平衡" : r.diff > 0 ? "建議加碼" : "建議減碼";
            const actionColor = Math.abs(r.diff) < 1000 ? "var(--muted)" : r.diff > 0 ? "var(--income)" : "var(--expense)";
            return (
              <div className="row" key={r.key}>
                <div className="meta">
                  <span className="primary" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span style={{ width: 10, height: 10, borderRadius: "50%", background: r.color }} />
                    {r.label}
                  </span>
                  <span className="secondary">
                    實際 {r.actualPct.toFixed(1)}% ({fmt(BigInt(Math.round(r.actual * 100)), base)}) → 目標 {r.normalizedTargetPct.toFixed(1)}%
                  </span>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: actionColor }}>
                    {actionLabel} {r.diff >= 0 ? "+" : ""}
                    {fmt(BigInt(Math.round(r.diff * 100)), base)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
