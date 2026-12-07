"use client";

import { Amount } from "@/components/Amount";
import { niceConfirm } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

export function DcaSchedulePanel() {
  const utils = trpc.useUtils();
  const dcaQuery = trpc.dca.list.useQuery();
  const accountsQuery = trpc.accounts.list.useQuery();

  const createDca = trpc.dca.create.useMutation({
    onSuccess: () => {
      utils.dca.list.invalidate();
      setName("");
      setSymbol("");
      setAmount("");
      setShowForm(false);
    },
  });
  const updateDca = trpc.dca.update.useMutation({
    onSuccess: () => utils.dca.list.invalidate(),
  });
  const removeDca = trpc.dca.remove.useMutation({
    onSuccess: () => utils.dca.list.invalidate(),
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("0050");
  const [market, setMarket] = useState<"TW" | "US">("TW");
  const [accountId, setAccountId] = useState("");
  const [brokerAccountId, setBrokerAccountId] = useState("");
  const [amount, setAmount] = useState("10000");
  const [dayOfMonth, setDayOfMonth] = useState("6");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  const accounts = accountsQuery.data ?? [];
  const bankAccounts = accounts.filter((a) => a.type === "bank" || a.type === "cash");
  const brokerAccounts = accounts.filter((a) => a.type === "broker");
  const acctNameById = new Map(accounts.map((a) => [a.id, a.name]));

  const rows = dcaQuery.data ?? [];

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const selectedAcct = accountId || bankAccounts[0]?.id;
    if (!selectedAcct) {
      setError("請先建立扣款銀行帳戶");
      return;
    }
    if (!name.trim() || !symbol.trim() || !/^\d+(\.\d+)?$/.test(amount.trim())) {
      setError("請確認名稱、標的代號與金額格式正確");
      return;
    }
    createDca.mutate({
      name: name.trim(),
      accountId: selectedAcct,
      brokerAccountId: brokerAccountId || undefined,
      symbol: symbol.trim().toUpperCase(),
      market,
      amount: amount.trim(),
      currency: market === "TW" ? "TWD" : "USD",
      dayOfMonth: Math.min(31, Math.max(1, Number(dayOfMonth) || 6)),
      startDate,
    });
  }

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 12, flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0 }}>定期定額 (DCA) 投資排程</h3>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            設定後由背景 Worker 依每月指定扣款日自動入帳並累計持倉
          </div>
        </div>
        <button type="button" className="btn" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "收起表單" : "+ 新增定期定額"}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
            gap: 10,
            padding: 14,
            borderRadius: 10,
            background: "rgba(255,255,255,0.03)",
            border: "1px solid var(--border)",
            marginBottom: 14,
          }}
        >
          <label style={{ margin: 0 }}>
            排程名稱
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 每月 0050 定投" required />
          </label>
          <label style={{ margin: 0 }}>
            市場
            <select value={market} onChange={(e) => setMarket(e.target.value as "TW" | "US")}>
              <option value="TW">台股 (TW · TWD)</option>
              <option value="US">美股 (US · USD)</option>
            </select>
          </label>
          <label style={{ margin: 0 }}>
            標的代號
            <input value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="0050 / VOO" required />
          </label>
          <label style={{ margin: 0 }}>
            每期扣款金額 ({market === "TW" ? "TWD" : "USD"})
            <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="10000" required />
          </label>
          <label style={{ margin: 0 }}>
            扣款銀行帳戶
            <select value={accountId || bankAccounts[0]?.id || ""} onChange={(e) => setAccountId(e.target.value)}>
              {bankAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </label>
          <label style={{ margin: 0 }}>
            入帳券商帳戶（選填）
            <select value={brokerAccountId} onChange={(e) => setBrokerAccountId(e.target.value)}>
              <option value="">不指定</option>
              {brokerAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.currency})
                </option>
              ))}
            </select>
          </label>
          <label style={{ margin: 0 }}>
            每月扣款日
            <input
              type="number"
              min={1}
              max={31}
              value={dayOfMonth}
              onChange={(e) => setDayOfMonth(e.target.value)}
            />
          </label>
          <label style={{ margin: 0 }}>
            開始日期
            <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <button type="submit" className="btn" disabled={createDca.isPending} style={{ width: "100%" }}>
              {createDca.isPending ? "建立中…" : "建立定投排程"}
            </button>
          </div>
          {error && <div className="error" style={{ gridColumn: "1 / -1" }}>{error}</div>}
        </form>
      )}

      {dcaQuery.isLoading ? (
        <div className="muted" style={{ fontSize: 13 }}>載入排程中…</div>
      ) : rows.length === 0 ? (
        <div className="muted" style={{ fontSize: 13, padding: "12px 0" }}>
          尚未建立任何定期定額排程。
        </div>
      ) : (
        <div className="list">
          {rows.map((d) => (
            <div className="row" key={d.id} style={{ opacity: d.active ? 1 : 0.6 }}>
              <div className="meta">
                <span className="primary">
                  {d.name}
                  <span className="badge" style={{ marginLeft: 6 }}>
                    {d.market} · {d.symbol}
                  </span>
                  <span className={`badge ${d.active ? "income" : "muted-badge"}`} style={{ marginLeft: 6 }}>
                    {d.active ? "啟用中" : "已暫停"}
                  </span>
                </span>
                <span className="secondary">
                  每月 {d.dayOfMonth} 日扣款 · 來源：{acctNameById.get(d.accountId) ?? "銀行帳戶"}
                  {d.brokerAccountId ? ` → ${acctNameById.get(d.brokerAccountId) ?? "券商"}` : ""}
                  {" · 下次執行："}
                  {d.nextRunDate}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Amount value={d.amountMinor} currency={d.currency} kind="neutral" />
                <button
                  type="button"
                  className="btn ghost"
                  style={{ padding: "4px 8px", fontSize: 12 }}
                  disabled={updateDca.isPending}
                  onClick={() => updateDca.mutate({ id: d.id, active: !d.active })}
                >
                  {d.active ? "暫停" : "恢復"}
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ padding: "4px 8px", fontSize: 12, color: "var(--expense)" }}
                  disabled={removeDca.isPending}
                  onClick={async () => {
                    const ok = await niceConfirm("刪除定期定額", `確定刪除定期定額「${d.name}」？`, "danger");
                    if (ok) {
                      removeDca.mutate({ id: d.id });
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
  );
}
