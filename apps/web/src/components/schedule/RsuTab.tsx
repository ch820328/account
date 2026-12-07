"use client";

import { AmountInput } from "@/components/AmountInput";
import { SkeletonList } from "@/components/Skeleton";
import { DatePicker } from "@/components/DatePicker";
import { EditableRow } from "@/components/schedule/EditableRow";
import { trpc } from "@/lib/trpc";
import { todayIso } from "@/lib/labels";
import React, { useEffect, useState, useMemo } from "react";
import { niceConfirm } from "@/lib/confirm";
import {
  buildVestScheduleFromYearlyRatios,
  calculateVestDateIso,
  computeAnnualStackedRefreshShares,
  computeHireDateProration,
} from "@acc/core/rsu-math";

type GrantRow = {
  id: string;
  name: string;
  symbol: string;
  market: "TW" | "US";
  brokerAccountId: string | null;
  totalQuantity: string;
  startDate: string;
  periods: number;
  frequency?: "monthly" | "quarterly";
  estimatedPrice?: string | null;
  sellToCoverPct: string;
  isDummy?: boolean;
  grantUsdAmount?: string | null;
  active: boolean;
  vestedCount: number;
  nextVest: { vestDate: string; quantity: string } | null;
  currentPrice: string | null;
  priceCurrency: string;
  vests: {
    id: string;
    grantId: string;
    periodIndex: number;
    vestDate: string;
    quantity: string;
    status: "pending" | "vested" | "sold";
    vestPrice: string | null;
    sellToCoverPct: string | null;
    soldDate: string | null;
    soldPrice: string | null;
    soldFee: string | null;
    sells?: {
      id: string;
      soldDate: string;
      quantity: string;
      soldPrice: string;
      soldFee: string;
      receivedAmount: string;
      receivedAccountId: string;
    }[];
    attachments?: {
      id: string;
      filename: string;
      sizeBytes: number;
      note: string | null;
    }[];
  }[];
};

export function RsuTab() {
  const utils = trpc.useUtils();
  const grants = trpc.rsu.list.useQuery();
  const accounts = trpc.accounts.list.useQuery();

  const [editingId, setEditingId] = useState<string | null>(null);

  const invalidate = () =>
    Promise.all([
      utils.rsu.list.invalidate(),
      utils.forecast.projection.invalidate(),
      utils.budgets.list.invalidate(),
      utils.annualBudgets.list.invalidate(),
    ]);

  const update = trpc.rsu.update.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingId(null);
    },
  });
  const setActive = trpc.rsu.setActive.useMutation({ onSuccess: invalidate });
  const setDummy = trpc.rsu.setDummy.useMutation({ onSuccess: invalidate });
  const remove = trpc.rsu.delete.useMutation({ onSuccess: invalidate });

  const grantList = (grants.data as GrantRow[] | undefined) ?? [];
  const primaryGrant = grantList.find((g) => !g.isDummy) ?? grantList[0];
  const [showManualBuilder, setShowManualBuilder] = useState(false);

  return (
    <div>
      {/* Single-setting Recurring Annual Refresh GSU Simulator (auto-stacks every year starting April) */}
      <RecurringRefreshRsuCard
        grants={grantList}
        defaultSymbol={primaryGrant?.symbol || "GOOG"}
        defaultLivePrice={primaryGrant?.currentPrice ?? null}
      />

      {/* Collapsible Formal Grant Creator */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 22, marginBottom: 12 }}>
        <div className="section-title" style={{ margin: 0 }}>GSU 授予與解鎖紀錄清單</div>
        <button
          type="button"
          className="btn ghost"
          onClick={() => setShowManualBuilder((v) => !v)}
          style={{ fontSize: 12.5, padding: "6px 12px" }}
        >
          {showManualBuilder ? "收合新增正式 GSU ▲" : "＋ 新增正式 GSU 授予計畫"}
        </button>
      </div>

      {showManualBuilder && (
        <CustomRsuCalculator
          defaultSymbol={primaryGrant?.symbol || "GOOG"}
          defaultLivePrice={primaryGrant?.currentPrice ?? null}
        />
      )}

      {grants.isLoading ? (
        <SkeletonList rows={3} />
      ) : !grantList.length ? (
        <div className="muted">尚無 GSU 授予計畫。</div>
      ) : (
        <div className="list">
          {grantList.map((g) => (
            <RsuItem
              key={g.id}
              g={g}
              accounts={accounts.data ?? []}
              editing={editingId === g.id}
              saving={update.isPending && editingId === g.id}
              onEdit={() => setEditingId(g.id)}
              onClose={() => setEditingId(null)}
              onSave={(patch) => update.mutate({ id: g.id, ...patch })}
              onToggleActive={() => setActive.mutate({ id: g.id, active: !g.active })}
              onPromoteToReal={() => setDummy.mutate({ id: g.id, isDummy: false })}
              onDelete={async () => {
                const ok = await niceConfirm("刪除 GSU 計畫", `確定要刪除「${g.name}」計畫嗎？`, "danger");
                if (ok) remove.mutate({ id: g.id });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function RsuItem({
  g,
  accounts,
  editing,
  saving,
  onEdit,
  onClose,
  onSave,
  onToggleActive,
  onPromoteToReal,
  onDelete,
}: {
  g: GrantRow;
  accounts: { id: string; name: string; type: string; currency: string }[];
  editing: boolean;
  saving: boolean;
  onEdit: () => void;
  onClose: () => void;
  onSave: (patch: {
    name: string;
    symbol: string;
    market: "TW" | "US";
    brokerAccountId: string | null;
    startDate: string;
    periods: number;
    frequency: "monthly" | "quarterly";
    estimatedPrice?: string;
    sellToCoverPct: number;
  }) => void;
  onToggleActive: () => void;
  onPromoteToReal: () => void;
  onDelete: () => void;
}) {
  const locked = g.vestedCount > 0;
  const [name, setName] = useState(g.name);
  const [symbol, setSymbol] = useState(g.symbol);
  const [market, setMarket] = useState<"TW" | "US">(g.market);
  const [brokerAccountId, setBrokerAccountId] = useState(g.brokerAccountId ?? "");
  const [startDate, setStartDate] = useState(g.startDate);
  const [periods, setPeriods] = useState(String(g.periods));
  const [frequency, setFrequency] = useState<"monthly" | "quarterly">(g.frequency || "monthly");
  const [estimatedPrice, setEstimatedPrice] = useState(g.estimatedPrice || "");
  const [sellToCoverPct, setSellToCoverPct] = useState(String(Number(g.sellToCoverPct)));

  const [showVests, setShowVests] = useState(true);
  const [sellingVestId, setSellingVestId] = useState<string | null>(null);
  const [soldPrice, setSoldPrice] = useState("");
  const [soldDate, setSoldDate] = useState(todayIso());
  const [soldFee, setSoldFee] = useState("0");
  const [sellQty, setSellQty] = useState("");
  const [receivedAmount, setReceivedAmount] = useState("");
  const [receivedAccountId, setReceivedAccountId] = useState("");

  const [editingVestId, setEditingVestId] = useState<string | null>(null);
  const [editVestQty, setEditVestQty] = useState("");
  const [editVestPrice, setEditVestPrice] = useState("");
  const [editVestCoverPct, setEditVestCoverPct] = useState("");

  const utils = trpc.useUtils();
  const invalidate = () =>
    Promise.all([
      utils.rsu.list.invalidate(),
      utils.netWorth.summary.invalidate(),
      utils.forecast.projection.invalidate(),
      utils.holdings.list.invalidate(),
    ]);

  const sellMutation = trpc.rsu.sellVest.useMutation({
    onSuccess: async () => {
      await invalidate();
      setSellingVestId(null);
      setSoldPrice("");
      setSoldFee("0");
      setSellQty("");
      setReceivedAmount("");
      setReceivedAccountId("");
    },
  });

  const updateVestMutation = trpc.rsu.updateVest.useMutation({
    onSuccess: async () => {
      await invalidate();
      setEditingVestId(null);
      setEditVestQty("");
      setEditVestPrice("");
      setEditVestCoverPct("");
    },
  });

  useEffect(() => {
    if (editing) {
      setName(g.name);
      setSymbol(g.symbol);
      setMarket(g.market);
      setBrokerAccountId(g.brokerAccountId ?? "");
      setStartDate(g.startDate);
      setPeriods(String(g.periods));
      setFrequency(g.frequency || "monthly");
      setEstimatedPrice(g.estimatedPrice || "");
      setSellToCoverPct(String(Number(g.sellToCoverPct)));
    }
  }, [editing, g]);

  const currSign = g.priceCurrency === "USD" ? "$" : "NT$";
  // Prefer live market quote for pending shares; fall back to grant estimatedPrice
  const estPriceNum = Number(g.currentPrice) || Number(g.estimatedPrice) || 0;
  const totalGrantVal = Number(g.totalQuantity) * estPriceNum;

  // Calculate actual total vested income & vested shares (using recorded release FMV)
  const { totalVestedIncome, totalVestedShares, totalSoldSharesAll } = useMemo(() => {
    let income = 0;
    let shares = 0;
    let sold = 0;
    for (const v of g.vests) {
      if (v.status === "vested" || v.status === "sold") {
        const qty = Number(v.quantity) || 0;
        const prc = Number(v.vestPrice) || estPriceNum;
        income += qty * prc;
        shares += qty;
      }
      for (const s of v.sells ?? []) {
        sold += Number(s.quantity) || 0;
      }
    }
    return { totalVestedIncome: income, totalVestedShares: shares, totalSoldSharesAll: sold };
  }, [g.vests, estPriceNum]);

  type LocalVestDraft = {
    id: string;
    grantId: string;
    periodIndex: number;
    vestDate: string;
    quantity: string;
    status: "pending" | "vested" | "sold";
    vestPrice: string | null;
    sellToCoverPct: string | null;
    soldDate: string | null;
    soldPrice: string | null;
    soldFee: string | null;
    sells?: any[];
    attachments?: {
      id: string;
      filename: string;
      sizeBytes: number;
      note: string | null;
    }[];
  };

  const [vestDrafts, setVestDrafts] = useState<LocalVestDraft[]>(g.vests);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "vested" | "sold">("all");
  const [saveSuccessNotice, setSaveSuccessNotice] = useState<string | null>(null);

  useEffect(() => {
    setVestDrafts(g.vests);
  }, [g.vests]);

  const batchUpdateMutation = trpc.rsu.updateVestsBatch.useMutation({
    onSuccess: async () => {
      await invalidate();
      setSaveSuccessNotice("✅ 已成功儲存所有期數的變更！");
      setTimeout(() => setSaveSuccessNotice(null), 4000);
    },
  });

  const updateDraft = (id: string, patch: Partial<{ vestDate: string; quantity: string }>) => {
    setVestDrafts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const dirtyRowIds = useMemo(() => {
    const origMap = new Map(g.vests.map((v) => [v.id, v]));
    const set = new Set<string>();
    for (const draft of vestDrafts) {
      const orig = origMap.get(draft.id);
      if (orig && (orig.vestDate !== draft.vestDate || orig.quantity !== draft.quantity)) {
        set.add(draft.id);
      }
    }
    return set;
  }, [vestDrafts, g.vests]);

  const hasDirty = dirtyRowIds.size > 0;

  const handleSaveAllDirty = () => {
    const dirtyItems = vestDrafts.filter((v) => dirtyRowIds.has(v.id));
    if (dirtyItems.length === 0) return;
    batchUpdateMutation.mutate({
      grantId: g.id,
      vests: dirtyItems.map((v) => ({
        id: v.id,
        vestDate: v.vestDate,
        quantity: v.quantity,
      })),
    });
  };

  const handleSaveSingleRow = (vId: string) => {
    const draft = vestDrafts.find((v) => v.id === vId);
    if (!draft) return;
    updateVestMutation.mutate({
      vestId: draft.id,
      vestDate: draft.vestDate,
      quantity: draft.quantity,
    });
  };

  const handleResetDirty = () => {
    setVestDrafts(g.vests);
  };

  const filteredVests = useMemo(() => {
    if (statusFilter === "all") return vestDrafts;
    return vestDrafts.filter((v) => v.status === statusFilter);
  }, [vestDrafts, statusFilter]);

  const draftTotalShares = useMemo(() => {
    return vestDrafts.reduce((sum, v) => sum + (Number(v.quantity) || 0), 0);
  }, [vestDrafts]);

  const draftTotalValuation = draftTotalShares * estPriceNum;

  return (
    <div>
      <EditableRow
        editing={editing}
        onEdit={onEdit}
        onClose={onClose}
        onDelete={onDelete}
        active={g.active}
        onToggleActive={onToggleActive}
        primary={
          <>
            {g.name}
            <span className="badge">{g.symbol} ({g.market})</span>
            {g.isDummy && (
              <span
                className="badge"
                style={{
                  background: "rgba(168, 85, 247, 0.18)",
                  border: "1px solid rgba(192, 132, 252, 0.45)",
                  color: "#d8b4fe",
                }}
              >
                🧪 模擬 Refresh{g.grantUsdAmount ? ` · US$${Number(g.grantUsdAmount).toLocaleString()}` : ""}
              </span>
            )}
            <span className="badge muted-badge">{g.frequency === "quarterly" ? "按季發放" : "按月發放"}</span>
            {!g.active && <span className="badge muted-badge">已暫停</span>}
          </>
        }
        secondary={
          <>
            總計 {draftTotalShares} 股 ({g.periods} 期) · 總現值: {currSign} {draftTotalValuation.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            {totalVestedShares > 0
              ? ` · 已解鎖 ${totalVestedShares} 股（應稅所得 ${currSign}${totalVestedIncome.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${totalSoldSharesAll === 0 ? " · 目前均未賣出" : ` · 已賣 ${totalSoldSharesAll} 股`}）`
              : ""}
            {g.nextVest ? ` · 下次 ${g.nextVest.vestDate}（${g.nextVest.quantity} 股）` : " · 已全數解鎖"}
          </>
        }
        right={
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            {g.isDummy && (
              <button
                type="button"
                className="btn ghost"
                onClick={onPromoteToReal}
                style={{
                  padding: "4px 9px",
                  fontSize: "11.5px",
                  border: "1px solid rgba(16, 185, 129, 0.4)",
                  color: "#6ee7b7",
                }}
                title="實際核發後可一鍵轉為正式 GSU 計畫"
              >
                ✅ 轉為正式
              </button>
            )}
            <button
              type="button"
              className="btn ghost"
              onClick={() => setShowVests(!showVests)}
              style={{ padding: "4px 10px", fontSize: "12px" }}
            >
              {showVests ? "收合表格明細 ▲" : "展開每期表格編輯 ▼"}
            </button>
          </div>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({
              name,
              symbol,
              market,
              brokerAccountId: brokerAccountId || null,
              startDate,
              periods: Number(periods),
              frequency,
              estimatedPrice: estimatedPrice || undefined,
              sellToCoverPct: Number(sellToCoverPct) || 0,
            });
          }}
        >
          <div className="grid cols-3">
            <label>
              計畫名稱
              <input required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              股票代號
              <input required value={symbol} onChange={(e) => setSymbol(e.target.value)} />
            </label>
            <label>
              市場
              <select value={market} onChange={(e) => setMarket(e.target.value as "TW" | "US")}>
                <option value="US">US (美股)</option>
                <option value="TW">TW (台股)</option>
              </select>
            </label>
          </div>
          <div className="grid cols-3">
            <label>
              發放頻率
              <select value={frequency} onChange={(e) => setFrequency(e.target.value as "monthly" | "quarterly")} disabled={locked}>
                <option value="monthly">按月 (Monthly)</option>
                <option value="quarterly">按季 (Quarterly)</option>
              </select>
            </label>
            <label>
              首次發放時間
              <div style={{ marginTop: 4 }}>
                <DatePicker
                  value={startDate}
                  onChange={setStartDate}
                  disabled={locked}
                />
              </div>
            </label>
            <label>
              預估發放時股價 ({currSign})
              <AmountInput
                value={estimatedPrice}
                onChange={setEstimatedPrice}
                placeholder="如 185.00"
              />
            </label>
          </div>
          <div className="grid cols-2">
            <label>
              入帳證券戶（選填）
              <select value={brokerAccountId} onChange={(e) => setBrokerAccountId(e.target.value)}>
                <option value="">不指定</option>
                {accounts.filter((a) => a.type === "broker").map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.currency})
                  </option>
                ))}
              </select>
            </label>
            <label>
              賣股繳稅預扣 %
              <AmountInput
                value={sellToCoverPct}
                onChange={setSellToCoverPct}
              />
            </label>
          </div>
          {locked && (
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
              已有已入帳期數，頻率與首次日期無法修改。
            </div>
          )}
          <div className="row-inline" style={{ marginTop: 12 }}>
            <button className="btn" type="submit" disabled={saving}>
              {saving ? "儲存中…" : "儲存設定"}
            </button>
            <button type="button" className="btn ghost" onClick={onClose}>
              取消
            </button>
          </div>
        </form>
      </EditableRow>

      {/* Per-period Vesting Schedule Table UI */}
      {showVests && (
        <div style={{ marginTop: "14px", display: "grid", gap: "10px" }}>
          {/* Table Toolbar & Summary */}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, background: "var(--surface-2)", padding: "12px 14px", borderRadius: 8, border: "1px solid var(--border)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontWeight: "bold", fontSize: 14 }}>
                📋 每一期解鎖與所得表格 (共 {vestDrafts.length} 期)
              </span>

              {/* Status filter tabs */}
              <div className="seg" style={{ margin: 0 }}>
                <button
                  type="button"
                  className={statusFilter === "all" ? "active" : ""}
                  onClick={() => setStatusFilter("all")}
                  style={{ padding: "3px 8px", fontSize: 12 }}
                >
                  全部 ({vestDrafts.length})
                </button>
                <button
                  type="button"
                  className={statusFilter === "pending" ? "active" : ""}
                  onClick={() => setStatusFilter("pending")}
                  style={{ padding: "3px 8px", fontSize: 12 }}
                >
                  ⏳ 待解鎖 ({vestDrafts.filter((v) => v.status === "pending").length})
                </button>
                <button
                  type="button"
                  className={statusFilter === "vested" ? "active" : ""}
                  onClick={() => setStatusFilter("vested")}
                  style={{ padding: "3px 8px", fontSize: 12 }}
                >
                  ✅ 已解鎖 ({vestDrafts.filter((v) => v.status === "vested").length})
                </button>
                <button
                  type="button"
                  className={statusFilter === "sold" ? "active" : ""}
                  onClick={() => setStatusFilter("sold")}
                  style={{ padding: "3px 8px", fontSize: 12 }}
                >
                  💰 已結清 ({vestDrafts.filter((v) => v.status === "sold").length})
                </button>
              </div>
            </div>

            {/* Batch actions when table has unsaved edits */}
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span className="muted" style={{ fontSize: 12 }}>
                即時參考股價：{currSign} {estPriceNum.toFixed(2)}（已解鎖期數改採實際 Release FMV 計稅）
              </span>

              {hasDirty && (
                <>
                  <button
                    type="button"
                    className="btn primary sm"
                    onClick={handleSaveAllDirty}
                    disabled={batchUpdateMutation.isPending}
                    style={{ padding: "5px 12px", fontSize: 12, fontWeight: "bold", boxShadow: "0 0 10px rgba(59,130,246,0.3)" }}
                  >
                    {batchUpdateMutation.isPending ? "儲存中…" : `💾 儲存修改 (${dirtyRowIds.size} 筆)`}
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={handleResetDirty}
                    disabled={batchUpdateMutation.isPending}
                    style={{ padding: "5px 10px", fontSize: 12 }}
                  >
                    ↩️ 放棄修改
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Unsaved changes / success banner */}
          {hasDirty && (
            <div style={{ background: "rgba(245, 158, 11, 0.12)", border: "1px solid rgba(245, 158, 11, 0.3)", padding: "8px 12px", borderRadius: 6, fontSize: 12, color: "var(--warning, #f59e0b)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span>⚠️ 您已修改了 {dirtyRowIds.size} 期的解鎖日期或股數，總股數目前計算為 <strong>{draftTotalShares} 股</strong>（原 {g.totalQuantity} 股）。請點擊儲存以套用。</span>
              <button type="button" className="btn sm primary" onClick={handleSaveAllDirty} disabled={batchUpdateMutation.isPending}>
                💾 立即儲存
              </button>
            </div>
          )}

          {saveSuccessNotice && (
            <div style={{ background: "rgba(16, 185, 129, 0.12)", border: "1px solid rgba(16, 185, 129, 0.3)", padding: "8px 12px", borderRadius: 6, fontSize: 12, color: "var(--income)" }}>
              {saveSuccessNotice}
            </div>
          )}

          {/* Interactive Editable Table */}
          <div style={{ maxHeight: 520, overflowY: "auto", overflowX: "auto", border: "1px solid var(--border)", borderRadius: 8, background: "var(--surface)" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
              <thead>
                <tr style={{ background: "var(--surface-2)", borderBottom: "1px solid var(--border)", position: "sticky", top: 0, zIndex: 3 }}>
                  <th style={{ padding: "10px 12px", textAlign: "left", width: 70 }}>期數</th>
                  <th style={{ padding: "10px 12px", textAlign: "left", width: 165 }}>解鎖日期 (可點擊修改)</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 145 }}>發放股數 (可直接改)</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 105 }}>稅後實得</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 120 }}>股價基準 / 實際</th>
                  <th style={{ padding: "10px 12px", textAlign: "right", width: 125 }}>當期金額</th>
                  <th style={{ padding: "10px 12px", textAlign: "center", width: 95 }}>狀態</th>
                  <th style={{ padding: "10px 12px", textAlign: "center", width: 120 }}>Release 文件</th>
                  <th style={{ padding: "10px 12px", textAlign: "center", width: 170 }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {filteredVests.map((v) => {
                  const pct = v.sellToCoverPct !== null && v.sellToCoverPct !== undefined ? v.sellToCoverPct : g.sellToCoverPct;
                  const netQty = Number(v.quantity) * (1 - Number(pct) / 100);
                  const isVested = v.status === "vested";
                  const isSold = v.status === "sold";
                  const isPending = v.status === "pending";

                  const sales = v.sells ?? [];
                  const totalSoldShares = sales.reduce((sum, s) => sum + Number(s.quantity), 0);
                  const remainingQty = netQty - totalSoldShares;

                  const actualReleasePrice = Number(v.vestPrice) || 0;
                  const actualReleaseVal = Number(v.quantity) * actualReleasePrice;
                  const estPeriodVal = Number(v.quantity) * estPriceNum;
                  const rowVal = isVested ? actualReleaseVal : estPeriodVal;

                  const isDirty = dirtyRowIds.has(v.id);

                  return (
                    <React.Fragment key={v.id}>
                      <tr
                        style={{
                          borderBottom: "1px solid var(--border)",
                          background: isDirty ? "rgba(59, 130, 246, 0.08)" : undefined,
                          transition: "background 0.2s",
                        }}
                      >
                        {/* Period Index */}
                        <td style={{ padding: "8px 12px", fontWeight: "bold" }}>
                          第 {v.periodIndex} 期
                          {isDirty && <span style={{ marginLeft: 4, color: "var(--primary)" }}>●</span>}
                        </td>

                        {/* Vest Date Input */}
                        <td style={{ padding: "8px 12px" }}>
                          <DatePicker
                            value={v.vestDate}
                            onChange={(val) => updateDraft(v.id, { vestDate: val })}
                            isDirty={isDirty}
                          />
                        </td>

                        {/* Quantity Input */}
                        <td style={{ padding: "8px 12px", textAlign: "right" }}>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5 }}>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={v.quantity}
                              onChange={(e) => updateDraft(v.id, { quantity: e.target.value })}
                              style={{
                                width: 68,
                                padding: "4px 8px",
                                textAlign: "right",
                                fontSize: 12,
                                fontWeight: 600,
                                borderRadius: 6,
                                border: isDirty
                                  ? "1px solid var(--accent, #398bf7)"
                                  : "1px solid rgba(255, 255, 255, 0.1)",
                                background: isDirty
                                  ? "rgba(59, 130, 246, 0.1)"
                                  : "rgba(255, 255, 255, 0.04)",
                                color: "var(--text, #e2e8f0)",
                                fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
                                outline: "none",
                                transition: "all 0.15s ease",
                              }}
                            />
                            <span className="muted" style={{ fontSize: 11 }}>股</span>
                          </div>
                        </td>

                        {/* Net Shares */}
                        <td style={{ padding: "8px 12px", textAlign: "right" }}>
                          <span style={{ fontWeight: "bold" }}>
                            {Number.isInteger(netQty) ? netQty : netQty.toFixed(2)} 股
                          </span>
                          <div className="muted" style={{ fontSize: 10 }}>
                            {Number(pct) > 0 ? `預扣 ${pct}%` : "未賣出 · 整股"}
                          </div>
                        </td>

                        {/* Share Price */}
                        <td style={{ padding: "8px 12px", textAlign: "right" }}>
                          {isVested && actualReleasePrice > 0 ? (
                            <div>
                              <span style={{ color: "var(--income)", fontWeight: "bold" }}>
                                {currSign} {actualReleasePrice.toFixed(2)}
                              </span>
                              <div className="muted" style={{ fontSize: 10 }}>實際 FMV</div>
                            </div>
                          ) : (
                            <div>
                              <span className="muted">{currSign} {estPriceNum.toFixed(2)}</span>
                              <div className="muted" style={{ fontSize: 10 }}>即時估價</div>
                            </div>
                          )}
                        </td>

                        {/* Total Value */}
                        <td style={{ padding: "8px 12px", textAlign: "right", fontWeight: "bold" }}>
                          <span style={{ color: isVested ? "var(--income)" : "var(--primary)" }}>
                            {currSign} {rowVal.toLocaleString(undefined, { minimumFractionDigits: isVested ? 2 : 0, maximumFractionDigits: isVested ? 2 : 0 })}
                          </span>
                        </td>

                        {/* Status Badge */}
                        <td style={{ padding: "8px 12px", textAlign: "center" }}>
                          {isPending && <span className="badge" style={{ background: "rgba(74,144,226,0.15)", color: "var(--primary)", fontSize: 11 }}>⏳ 待解鎖</span>}
                          {isVested && <span className="badge" style={{ background: "rgba(81,207,102,0.15)", color: "var(--income)", fontSize: 11 }}>✅ 已解鎖</span>}
                          {isSold && <span className="badge muted-badge" style={{ background: "rgba(255,255,255,0.08)", fontSize: 11 }}>💰 已結清</span>}
                        </td>

                        {/* Release Confirm PDF Links */}
                        <td style={{ padding: "8px 12px", textAlign: "center", whiteSpace: "nowrap" }}>
                          {v.attachments && v.attachments.length > 0 ? (
                            <div style={{ display: "inline-flex", flexDirection: "column", gap: 4, alignItems: "center" }}>
                              {v.attachments.map((doc) => (
                                <a
                                  key={doc.id}
                                  href={`/api/attachments/${doc.id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="btn ghost sm"
                                  style={{
                                    padding: "2px 8px",
                                    fontSize: 11,
                                    border: "1px solid rgba(56, 189, 248, 0.38)",
                                    color: "#7dd3fc",
                                    textDecoration: "none",
                                    fontWeight: 700,
                                  }}
                                  title={doc.filename}
                                >
                                  📄 PDF ↗
                                </a>
                              ))}
                            </div>
                          ) : (
                            <span className="muted" style={{ fontSize: 11 }}>—</span>
                          )}
                        </td>

                        {/* Actions */}
                        <td style={{ padding: "8px 12px", textAlign: "center" }}>
                          <div style={{ display: "flex", gap: 4, justifyContent: "center", alignItems: "center", flexWrap: "wrap" }}>
                            {isDirty && (
                              <button
                                type="button"
                                className="btn primary sm"
                                onClick={() => handleSaveSingleRow(v.id)}
                                title="儲存此期修改"
                                style={{ padding: "2px 8px", fontSize: 11 }}
                              >
                                💾 存此列
                              </button>
                            )}

                            {editingVestId !== v.id && (
                              <button
                                type="button"
                                className="btn ghost sm"
                                onClick={() => {
                                  setEditingVestId(v.id);
                                  setEditVestQty(v.quantity);
                                  setEditVestPrice(v.vestPrice || String(estPriceNum || ""));
                                  setEditVestCoverPct(v.sellToCoverPct || String(Number(g.sellToCoverPct)));
                                }}
                                style={{ padding: "2px 8px", fontSize: 11, border: "1px solid var(--border)" }}
                              >
                                ✍️ {isVested ? "調整所得" : "實際 Release"}
                              </button>
                            )}

                            {isVested && remainingQty > 0 && sellingVestId !== v.id && (
                              <button
                                type="button"
                                className="btn ghost sm"
                                onClick={() => {
                                  setSellingVestId(v.id);
                                  setSoldPrice(g.currentPrice || v.vestPrice || "");
                                  setSellQty(remainingQty.toFixed(2));
                                  setReceivedAmount("");
                                }}
                                style={{ padding: "2px 8px", fontSize: 11, border: "1px solid var(--border)" }}
                              >
                                💰 賣出 ({remainingQty.toFixed(1)})
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expandable Form: Input Actual Release Price */}
                      {editingVestId === v.id && (
                        <tr style={{ background: "var(--surface-2)" }}>
                          <td colSpan={9} style={{ padding: "12px 16px" }}>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                updateVestMutation.mutate({
                                  vestId: v.id,
                                  vestDate: v.vestDate,
                                  quantity: editVestQty || v.quantity,
                                  vestPrice: editVestPrice,
                                  sellToCoverPct: editVestCoverPct,
                                  status: "vested",
                                });
                              }}
                              style={{ display: "grid", gap: 10, background: "var(--surface)", padding: 14, borderRadius: 6, border: "1px solid var(--primary)" }}
                            >
                              <div style={{ fontWeight: "bold", fontSize: 13, color: "var(--primary)" }}>
                                📝 填寫第 {v.periodIndex} 期 ({v.vestDate}) 實際 Release 數據：
                              </div>
                              <div className="grid cols-3" style={{ gap: 10 }}>
                                <label style={{ fontSize: 11 }}>
                                  實際 Release 股價 ({g.priceCurrency})
                                  <AmountInput
                                    style={{ fontSize: 12, padding: "6px" }}
                                    required
                                    value={editVestPrice}
                                    onChange={setEditVestPrice}
                                    placeholder={`如 ${estPriceNum}`}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  當期發放股數
                                  <AmountInput
                                    style={{ fontSize: 12, padding: "6px" }}
                                    required
                                    value={editVestQty}
                                    onChange={setEditVestQty}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  賣股繳稅預扣 %
                                  <AmountInput
                                    style={{ fontSize: 12, padding: "6px" }}
                                    value={editVestCoverPct}
                                    onChange={setEditVestCoverPct}
                                  />
                                </label>
                              </div>

                              {Number(editVestQty) > 0 && Number(editVestPrice) > 0 && (
                                <div style={{ fontSize: 12, background: "rgba(16,185,129,0.1)", padding: "8px 12px", borderRadius: 4, color: "var(--income)", fontWeight: "bold" }}>
                                  💡 試算：解鎖總額/所得 = {editVestQty} 股 × {currSign}{editVestPrice} = {currSign}{(Number(editVestQty) * Number(editVestPrice)).toLocaleString()}
                                </div>
                              )}

                              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                                <button className="btn primary" style={{ padding: "4px 14px", fontSize: 12 }} type="submit" disabled={updateVestMutation.isPending}>
                                  {updateVestMutation.isPending ? "儲存中…" : "💾 確認寫入實際解鎖所得"}
                                </button>
                                <button type="button" className="btn ghost" style={{ padding: "4px 12px", fontSize: 12 }} onClick={() => setEditingVestId(null)}>
                                  取消
                                </button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}

                      {/* Expandable Form: Sell Stock */}
                      {sellingVestId === v.id && (
                        <tr style={{ background: "var(--surface-2)" }}>
                          <td colSpan={9} style={{ padding: "12px 16px" }}>
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                sellMutation.mutate({
                                  vestId: v.id,
                                  soldPrice,
                                  soldDate,
                                  soldFee,
                                  quantity: sellQty,
                                  receivedAmount: receivedAmount || undefined,
                                  receivedAccountId: receivedAccountId || undefined,
                                });
                              }}
                              style={{ display: "grid", gap: 8, background: "var(--surface)", padding: 12, borderRadius: 6, border: "1px solid var(--border)" }}
                            >
                              <div style={{ fontWeight: "bold", fontSize: 13 }}>
                                💰 賣出第 {v.periodIndex} 期解鎖股票 (賸餘 {remainingQty.toFixed(2)} 股)：
                              </div>
                              <div className="grid cols-3" style={{ gap: 8 }}>
                                <label style={{ fontSize: 11 }}>
                                  賣出股數
                                  <AmountInput
                                    style={{ fontSize: 11, padding: 4 }}
                                    required
                                    value={sellQty}
                                    onChange={setSellQty}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  賣出每股價格 ({g.priceCurrency})
                                  <AmountInput
                                    style={{ fontSize: 11, padding: 4 }}
                                    required
                                    value={soldPrice}
                                    onChange={setSoldPrice}
                                  />
                                </label>
                                <label style={{ fontSize: 11 }}>
                                  賣出日期
                                  <div style={{ marginTop: 2 }}>
                                    <DatePicker
                                      value={soldDate}
                                      onChange={setSoldDate}
                                    />
                                  </div>
                                </label>
                              </div>
                              <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                                <button className="btn primary" style={{ padding: "4px 12px", fontSize: 11 }} type="submit" disabled={sellMutation.isPending}>
                                  {sellMutation.isPending ? "送出中…" : "確認分批賣出"}
                                </button>
                                <button type="button" className="btn ghost" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => setSellingVestId(null)}>
                                  取消
                                </button>
                              </div>
                            </form>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function RecurringRefreshRsuCard({
  grants = [],
  defaultSymbol = "GOOG",
  defaultLivePrice = null,
}: {
  grants?: GrantRow[];
  defaultSymbol?: string;
  defaultLivePrice?: string | null;
}) {
  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;

  const usdNum = assumptionsQuery.data?.annualRefreshRsuUsd ?? 0;
  const startYear = assumptionsQuery.data?.refreshRsuStartYear ?? nextYear;
  const firstVestMonth = assumptionsQuery.data?.refreshRsuFirstVestMonth ?? 4;
  const ratioNums: [number, number, number, number] = assumptionsQuery.data?.refreshRsuRatios ?? [38, 32, 20, 10];
  const hireDate = assumptionsQuery.data?.hireDate ?? null;
  const perfCutoffMmdd = assumptionsQuery.data?.perfCutoffMmdd ?? "12-31";

  const livePriceNum = Number(defaultLivePrice) || 281.75;
  const sharesPerGrant = usdNum > 0 && livePriceNum > 0 ? Math.max(1, Math.round(usdNum / livePriceNum)) : 0;
  const firstYearProration = useMemo(
    () => computeHireDateProration(hireDate, startYear, perfCutoffMmdd),
    [hireDate, startYear, perfCutoffMmdd],
  );
  const firstYearUsd = Math.round(usdNum * firstYearProration.factor);
  const firstYearShares =
    usdNum > 0 && livePriceNum > 0 && firstYearProration.factor > 0
      ? Math.max(1, Math.round((usdNum * firstYearProration.factor) / livePriceNum))
      : 0;

  // Sum real (formal) grant shares by calendar year so preview includes 第一包正式 GSU + 每年模擬 Refresh
  const realSharesByYear = useMemo(() => {
    const map = new Map<number, number>();
    for (const g of grants) {
      if (!g.active || g.isDummy) continue;
      for (const v of g.vests) {
        const y = parseInt(v.vestDate.slice(0, 4), 10);
        if (!Number.isFinite(y)) continue;
        const pct = v.sellToCoverPct != null ? Number(v.sellToCoverPct) : Number(g.sellToCoverPct || 0);
        const netQty = Number(v.quantity) * (1 - Math.min(100, Math.max(0, pct)) / 100);
        map.set(y, (map.get(y) ?? 0) + netQty);
      }
    }
    return map;
  }, [grants]);

  const previewYears = useMemo(() => {
    const firstYr = Math.min(currentYear, startYear);
    const yrs = [firstYr, firstYr + 1, firstYr + 2, firstYr + 3, firstYr + 4, firstYr + 5];
    return yrs.map((yr) => {
      const realShares = Math.round((realSharesByYear.get(yr) ?? 0) * 100) / 100;
      const refresh = computeAnnualStackedRefreshShares({
        annualRefreshUsd: usdNum,
        livePriceUsd: livePriceNum,
        startYear,
        targetYear: yr,
        yearlyPcts: ratioNums,
        hireDateIso: hireDate,
        perfCutoffMmdd,
        firstVestMonth,
        vestDay: 25,
        frequency: "monthly",
      });
      const totalShares = Math.round((realShares + refresh.totalRefreshShares) * 100) / 100;
      return {
        ...refresh,
        realShares,
        totalShares,
      };
    });
  }, [currentYear, realSharesByYear, usdNum, livePriceNum, startYear, ratioNums, hireDate, perfCutoffMmdd, firstVestMonth]);

  return (
    <div
      className="card"
      style={{
        marginBottom: 20,
        borderLeft: "4px solid #a855f7",
        padding: 16,
        background: "linear-gradient(135deg, rgba(168, 85, 247, 0.08) 0%, rgba(15, 23, 42, 0.92) 60%)",
      }}
    >
      <div style={{ marginBottom: 10 }}>
        <h3
          style={{
            margin: 0,
            fontSize: 15.5,
            fontWeight: 800,
            display: "flex",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <span>📈 整年 GSU 總歸屬試算（第一包正式 GSU ＋ 每年模擬 Refresh 疊加）</span>
        </h3>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            marginTop: 6,
            fontSize: 12,
            fontFamily: "monospace",
            color: "#cbd5e1",
          }}
        >
          <span>
            即時股價：<strong style={{ color: "#7dd3fc" }}>{defaultSymbol} US${livePriceNum.toFixed(2)}</strong>
          </span>
          <span style={{ opacity: 0.3 }}>|</span>
          {usdNum > 0 ? (
            <>
              <span>
                年度 Refresh：<strong style={{ color: "#d8b4fe" }}>US${usdNum.toLocaleString()}</strong>（{sharesPerGrant} 股／筆 · 每年 {firstVestMonth} 月發放 · {ratioNums.join("/")}%）
              </span>
              {firstYearProration.isProrated && (
                <>
                  <span style={{ opacity: 0.3 }}>|</span>
                  <span style={{ color: "#fbbf24" }}>
                    ⚡ {startYear} 首筆依在職 {firstYearProration.daysWorked}/{firstYearProration.daysInYear} 天折算 {(firstYearProration.factor * 100).toFixed(1)}%（US${firstYearUsd.toLocaleString()} ≈ {firstYearShares} 股）
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="muted">年度模擬 Refresh 目前為關閉（$0），僅計算正式 GSU（可於上方 Google SWE 設定調整）</span>
          )}
        </div>
      </div>

      {/* Live Full-Year Total GSU Preview (First Formal Grant + Stacked Annual Refresh) */}
      <div style={{ background: "rgba(0,0,0,0.24)", border: "1px solid rgba(192, 132, 252, 0.2)", borderRadius: 8, padding: "10px 12px", overflowX: "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(125px, 1fr))", gap: 8 }}>
          {previewYears.map((py) => {
            const parts: string[] = [];
            if (py.realShares > 0) parts.push(`第一包:${py.realShares}`);
            for (const b of py.breakdownByGrantYear) {
              parts.push(
                `${String(b.grantYear).slice(2)}年筆${b.prorationFactor < 1 ? `(${Math.round(b.prorationFactor * 100)}%)` : ""}:${b.shares}`,
              );
            }
            const isCurYr = py.targetYear === currentYear;
            return (
              <div
                key={py.targetYear}
                style={{
                  background: isCurYr ? "rgba(56, 189, 248, 0.08)" : "rgba(168, 85, 247, 0.08)",
                  border: isCurYr
                    ? "1px solid rgba(56, 189, 248, 0.28)"
                    : "1px solid rgba(192, 132, 252, 0.22)",
                  borderRadius: 7,
                  padding: "7px 9px",
                  fontFamily: "monospace",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: isCurYr ? "#7dd3fc" : "#d8b4fe" }}>
                    {py.targetYear} 年
                  </span>
                  {py.totalRefreshShares > 0 && (
                    <span style={{ fontSize: 9.5, color: "#c084fc" }}>
                      含模擬+{py.totalRefreshShares}
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "#34d399", marginTop: 2 }}>
                  {py.totalShares} 股
                </div>
                <div style={{ fontSize: 10.5, color: "#bae6fd" }}>
                  ≈ US${Math.round(py.totalShares * livePriceNum).toLocaleString()}
                </div>
                <div style={{ fontSize: 9.5, color: "var(--muted)", marginTop: 3, lineHeight: 1.35 }}>
                  {parts.length > 0 ? parts.join(" + ") : "無歸屬"}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CustomRsuCalculator({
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
  const [yearlyRatios, setYearlyRatios] = useState<[string, string, string, string]>(["38", "32", "20", "10"]);

  const [grantName, setGrantName] = useState(`${nextYear} Refresh GSU (模擬)`);
  const [stockSymbol, setStockSymbol] = useState(defaultSymbol || "GOOG");
  const [market, setMarket] = useState<"US" | "TW">("US");
  const [frequency, setFrequency] = useState<"monthly" | "quarterly">("monthly");
  // Refresh GSU defaults to first vest in April (4/25)
  const [startDate, setStartDate] = useState(`${nextYear}-04-25`);
  const [estimatedPrice, setEstimatedPrice] = useState(defaultLivePrice || "281.75");
  const [brokerAccountId, setBrokerAccountId] = useState("");
  const [sellToCoverPct, setSellToCoverPct] = useState("0");

  const [periodsCount, setPeriodsCount] = useState<number>(48);

  // Array of period items: { periodIndex, vestDate, quantity }
  const [periodVests, setPeriodVests] = useState<{ periodIndex: number; vestDate: string; quantity: string }[]>([]);

  const [isFetchingPrice, setIsFetchingPrice] = useState(false);
  const [fetchMsg, setFetchMsg] = useState<string | null>(null);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const accounts = trpc.accounts.list.useQuery();

  // Sync live price & symbol once primary grant loads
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
      utils.forecast.projection.invalidate(),
      utils.budgets.list.invalidate(),
      utils.annualBudgets.list.invalidate(),
    ]);

  const createMutation = trpc.rsu.create.useMutation({
    onSuccess: async () => {
      await invalidate();
      setSaveSuccessMsg(
        builderMode === "dummy_refresh"
          ? `🎉 成功建立模擬 Refresh GSU「${grantName || stockSymbol}」！預算管理與多年期稅務試算已即時納入。`
          : `🎉 成功建立「${grantName || stockSymbol}」GSU 授予計畫！`,
      );
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    },
    onError: (e) => {
      setSaveSuccessMsg(`❌ 建立失敗：${e.message}`);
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

  // Auto-populate periodVests in dummy_refresh mode whenever USD amount, price, ratios, startDate, or frequency changes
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

  // Re-generate schedule list in manual mode when periodsCount, startDate, or frequency changes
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

  // Live total calculation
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
        setFetchMsg(`✅ 已自動抓取 ${res.symbol} 最新股價：$${res.price}`);
      } else {
        setFetchMsg(`⚠️ 找不到代號 ${stockSymbol} 的股價，請手動填寫。`);
      }
    } catch {
      setFetchMsg("⚠️ 抓取失敗，請手動填寫。");
    } finally {
      setIsFetchingPrice(false);
    }
  };

  // Quick Distribute Helper: Even Split
  const handleEvenSplit = () => {
    const promptShares = prompt(`請輸入要平均分配至 ${periodsCount} 期 的總股數：`, String(totalSharesSum || 240));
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

  // Quick Distribute Helper: 4-Year Custom Split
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
      brokerAccountId: builderMode === "dummy_refresh" ? undefined : (brokerAccountId || undefined),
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
      {/* Mode Switcher */}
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
                ? "🧪 建立模擬 Refresh GSU（依美金金額 × 即時股價自動排程）"
                : "📐 建立正式 GSU 授予計畫（手動每期股數）"}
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
            🧪 模擬 Refresh GSU（美金換算）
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
            📐 正式 GSU（手動股數）
          </button>
        </div>
      </div>

      {/* Dummy Refresh Quick Config Panel (USD -> Shares + 4-Year Ratio + April First Vest) */}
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
          {/* Row 1: Refresh Year + Target USD Amount + Auto-converted Shares */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, alignItems: "end" }}>
            <div>
              <div style={{ fontSize: 12, color: "#d8b4fe", fontWeight: 700, marginBottom: 6 }}>
                📅 Refresh 年度（首次 Vest 自動放 4 月）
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
                💵 預設授予總金額（USD）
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

          {/* Row 2: 4-Year Vesting Ratio Inputs + Presets */}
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
                📊 4 年歸屬比例設定（總和：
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
                      {yrShares} 股 <span style={{ color: "var(--muted)", fontWeight: 400 }}>≈ ${Math.round(yrUsd).toLocaleString()}</span>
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
          <input value={grantName} onChange={(e) => setGrantName(e.target.value)} placeholder="如 2027 Refresh GSU (模擬)" />
        </label>
        <label style={{ fontSize: 13 }}>
          股票市場 (美股 / 台股)
          <select value={market} onChange={(e) => {
            const m = e.target.value as "US" | "TW";
            setMarket(m);
            if (m === "TW" && (stockSymbol === "GOOG" || stockSymbol === "GOOGL")) setStockSymbol("2330");
          }}>
            <option value="US">美股 (US - USD)</option>
            <option value="TW">台股 (TW - TWD)</option>
          </select>
        </label>
        <label style={{ fontSize: 13 }}>
          股票代號 (Symbol)
          <div style={{ display: "flex", gap: 6 }}>
            <input value={stockSymbol} onChange={(e) => setStockSymbol(e.target.value)} placeholder="GOOG" />
            <button type="button" className="btn ghost sm" onClick={handleFetchStockPrice} disabled={isFetchingPrice}>
              {isFetchingPrice ? "抓取中…" : "🔄 抓即時股價"}
            </button>
          </div>
        </label>
      </div>

      {fetchMsg && (
        <div style={{ fontSize: 12, marginBottom: 12, color: fetchMsg.startsWith("✅") ? "var(--income)" : "var(--expense)" }}>
          {fetchMsg}
        </div>
      )}

      <div className="grid cols-4" style={{ gap: 12, marginBottom: 14 }}>
        <label style={{ fontSize: 13 }}>
          發放頻率
          <select value={frequency} onChange={(e) => {
            const f = e.target.value as "monthly" | "quarterly";
            setFrequency(f);
            if (f === "quarterly" && periodsCount === 48) setPeriodsCount(16);
            if (f === "monthly" && periodsCount === 16) setPeriodsCount(48);
          }}>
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
              {(accounts.data ?? []).filter((a) => a.type === "broker").map((a) => (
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

      <div style={{ background: "rgba(74,144,226,0.08)", border: "1px solid rgba(74,144,226,0.2)", padding: 12, borderRadius: 8, marginBottom: 16 }}>
        <div style={{ fontSize: 12, color: "var(--primary)", fontWeight: "bold" }}>
          📌 發放規則：首期 {startDate}，往後固定每{frequency === "quarterly" ? "季" : "月"} {fixedDay} 號解鎖（每期均為整數股數，下方表格可隨時微調）。
        </div>
      </div>

      {/* Per-period Custom Shares Editing Section */}
      <div style={{ background: "var(--surface-2)", padding: 16, borderRadius: 8, marginBottom: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <div>
            <h4 style={{ margin: 0, fontSize: 14, fontWeight: "bold" }}>
              ✏️ 每一期股數排程預覽 (共 {periodsCount} 期)
            </h4>
            <span className="muted" style={{ fontSize: 12 }}>
              您可以直接修改任一期的整數股數，右側將自動算出預估金額。
            </span>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn ghost sm" onClick={handleEvenSplit} style={{ fontSize: 12 }}>
              ⚡ 自動平均分配總股數
            </button>
            <button type="button" className="btn ghost sm" onClick={handleYearlyRatioSplit} style={{ fontSize: 12 }}>
              📈 按 4 年比例分配 ({ratioNums.join("/")})
            </button>
          </div>
        </div>

        {/* Live Calculation Summary Banner */}
        <div style={{ display: "flex", gap: 16, background: "var(--surface)", padding: 12, borderRadius: 6, marginBottom: 12, border: "1px solid var(--border)", flexWrap: "wrap" }}>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>總期數：</span>
            <strong style={{ fontSize: 14 }}>{periodsCount} 期 ({frequency === "quarterly" ? "按季" : "按月"})</strong>
          </div>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>總發放股數：</span>
            <strong style={{ fontSize: 14, color: "var(--income)" }}>{totalSharesSum.toLocaleString()} 股</strong>
          </div>
          <div>
            <span className="muted" style={{ fontSize: 12 }}>預估總價值：</span>
            <strong style={{ fontSize: 14, color: "var(--primary)" }}>
              {currSign} {totalValuation.toLocaleString(undefined, { maximumFractionDigits: 0 })}
            </strong>
          </div>
        </div>

        {/* Scrollable Per-period Inputs */}
        <div style={{ maxHeight: 300, overflowY: "auto", border: "1px solid var(--border)", borderRadius: 6 }}>
          <table style={{ width: "100%", fontSize: 12, borderCollapse: "collapse" }}>
            <thead>
              <tr style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)", position: "sticky", top: 0, zIndex: 1 }}>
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
                    <td style={{ padding: "6px 12px", color: "var(--muted)" }}>📅 {v.vestDate}</td>
                    <td style={{ padding: "6px 12px", textAlign: "right" }}>
                      <input
                        style={{ width: 90, textAlign: "right", padding: "4px 8px", fontSize: 13, fontWeight: "bold" }}
                        value={v.quantity}
                        onChange={(e) => {
                          const newVests = [...periodVests];
                          newVests[idx] = {
                            ...newVests[idx]!,
                            quantity: e.target.value,
                          };
                          setPeriodVests(newVests);
                        }}
                      /> 股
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

      {/* Save Button */}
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
              ? `🧪 建立模擬 Refresh GSU（${totalSharesSum} 股 · ${startDate} 首發）`
              : "💾 確認建立正式 GSU 授予計畫"}
        </button>
        {saveSuccessMsg && (
          <span style={{ fontSize: 13, fontWeight: "bold", color: saveSuccessMsg.startsWith("🎉") ? "var(--income)" : "var(--expense)" }}>
            {saveSuccessMsg}
          </span>
        )}
      </div>
    </div>
  );
}
