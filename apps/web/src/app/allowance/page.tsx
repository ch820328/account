"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { formatLocalDateIso, getPillarColor, stripCategoryIcon } from "@acc/core/pillars";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { todayAccountingYearMonth } from "@/lib/labels";
import { fmt } from "@/lib/format";
import { niceConfirm } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { AllowanceBreakdownCard } from "@/components/AllowanceBreakdownCard";
import { EditTransactionModal } from "@/components/credit/EditCreditTransactionModal";
import type { TransactionRow } from "@/components/TransactionList";

export default function AllowancePage() {
  const { isPending, ready } = useAuthGuard();
  const utils = trpc.useUtils();

  const [selectedMonth, setSelectedMonth] = useState<string>(() => todayAccountingYearMonth());
  const manualMonthRef = useRef(false);
  const [chartRange, setChartRange] = useState<"year" | "3m" | "month">("year");
  const [filterMonthOnly, setFilterMonthOnly] = useState<boolean>(false);
  const [scopeFilter, setScopeFilter] = useState<
    "all" | "card_allowance" | "cash_allowance" | "category" | "pick_card"
  >("all");
  const [search, setSearch] = useState("");
  const [editingTx, setEditingTx] = useState<TransactionRow | null>(null);
  const [updatingScopeId, setUpdatingScopeId] = useState<string | null>(null);

  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery(undefined, { enabled: ready });
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;

  useEffect(() => {
    if (!manualMonthRef.current && assumptionsQuery.data?.paydayDay !== undefined) {
      const resolved = todayAccountingYearMonth(assumptionsQuery.data.paydayDay);
      setSelectedMonth((prev) => (prev === resolved ? prev : resolved));
    }
  }, [assumptionsQuery.data?.paydayDay]);

  const accountsQuery = trpc.accounts.list.useQuery(undefined, { enabled: ready });
  const categoriesQuery = trpc.categories.list.useQuery(undefined, { enabled: ready });
  const isPickingCard = scopeFilter === "pick_card";
  const listQuery = trpc.transactions.list.useQuery(
    {
      limit: isPickingCard ? 300 : 500,
      cashOrAllowanceOnly: isPickingCard ? undefined : true,
      type: isPickingCard ? "expense" : undefined,
      month: filterMonthOnly || isPickingCard ? selectedMonth : undefined,
      search: search.trim() || undefined,
    },
    { enabled: ready },
  );

  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const categories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  const cashAccountIds = useMemo(
    () => new Set(accounts.filter((a) => a.type === "cash").map((a) => a.id)),
    [accounts],
  );
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const invalidateAll = async () => {
    await Promise.all([
      utils.transactions.invalidate(),
      utils.accounts.invalidate(),
      utils.budgets.invalidate(),
      utils.netWorth.invalidate(),
    ]);
  };

  const updateScopeMutation = trpc.transactions.update.useMutation({
    onSuccess: async () => {
      setUpdatingScopeId(null);
      await invalidateAll();
    },
    onError: () => {
      setUpdatingScopeId(null);
    },
  });

  const deleteMutation = trpc.transactions.delete.useMutation({
    onSuccess: async () => {
      await invalidateAll();
    },
  });

  const rawItems = useMemo(() => (listQuery.data?.items ?? []) as TransactionRow[], [listQuery.data?.items]);
  const filteredItems = useMemo(() => {
    return rawItems.filter((tx) => {
      const isCash = cashAccountIds.has(tx.accountId);
      const effectiveScope: "allowance" | "category" =
        tx.expenseScope ?? (isCash ? "allowance" : "category");
      if (scopeFilter === "pick_card") return !isCash && effectiveScope === "category";
      if (scopeFilter === "card_allowance") return !isCash && effectiveScope === "allowance";
      if (scopeFilter === "cash_allowance") return isCash && effectiveScope === "allowance";
      if (scopeFilter === "category") return isCash && effectiveScope === "category";
      return true;
    });
  }, [rawItems, cashAccountIds, scopeFilter]);

  const filteredSumMinor = useMemo(
    () => filteredItems.reduce((s, tx) => s + tx.amountMinor, 0n),
    [filteredItems],
  );

  // Group filtered transactions by parent category (sorted by subtotal desc)
  const groupedByCategory = useMemo(() => {
    const map = new Map<
      string,
      {
        parentId: string;
        parentName: string;
        color: string;
        subtotalMinor: bigint;
        items: TransactionRow[];
      }
    >();
    for (const tx of filteredItems) {
      const cat = tx.categoryId ? catById.get(tx.categoryId) : null;
      const parent = cat?.parentId ? catById.get(cat.parentId) : cat;
      const parentId = parent?.id ?? "__uncategorized__";
      const parentName = parent?.name ?? "未分類";
      const color = getPillarColor(stripCategoryIcon(parentName));
      const entry = map.get(parentId);
      if (entry) {
        entry.subtotalMinor += tx.amountMinor;
        entry.items.push(tx);
      } else {
        map.set(parentId, {
          parentId,
          parentName,
          color,
          subtotalMinor: tx.amountMinor,
          items: [tx],
        });
      }
    }
    return [...map.values()].sort((a, b) =>
      b.subtotalMinor > a.subtotalMinor ? 1 : b.subtotalMinor < a.subtotalMinor ? -1 : 0,
    );
  }, [filteredItems, catById]);

  if (isPending || !ready) {
    return (
      <div className="container" style={{ paddingTop: 40, color: "var(--muted)" }}>
        載入中…
      </div>
    );
  }

  return (
    <div className="container" style={{ maxWidth: 1280 }}>
      {/* Unified Single Header: Title + Year/Month + Range Switcher */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>👛 個人明細</h1>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>
            零用金年度流向圖（來源 → 零用金池 → 各大類去向）與現金／個人支付管理
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 4 }}>
            {(
              [
                { key: "year", label: `${selectedMonth.slice(0, 4)} 全年` },
                { key: "3m", label: "近三月" },
                { key: "month", label: "單月" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setChartRange(opt.key)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 7,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  border:
                    chartRange === opt.key
                      ? "1px solid rgba(168, 85, 247, 0.6)"
                      : "1px solid var(--border)",
                  background:
                    chartRange === opt.key ? "rgba(168, 85, 247, 0.2)" : "transparent",
                  color: chartRange === opt.key ? "#e9d5ff" : "var(--muted)",
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => {
              manualMonthRef.current = true;
              setSelectedMonth(e.target.value);
            }}
            style={{ width: 148, padding: "5px 10px", fontSize: 12.5 }}
            title={`切換基準年／月（每月 ${paydayDay} 號結算）`}
          />
        </div>
      </div>

      {/* 1. Annual Allowance Sankey Flow Diagram (Header merged above) */}
      <div style={{ marginBottom: 18 }}>
        <AllowanceBreakdownCard
          selectedMonth={selectedMonth}
          externalRange={chartRange}
          hideHeader
        />
      </div>

      {/* 2. Editable Cash & Allowance Transactions Panel */}
      <div className="ff3-card" style={{ margin: 0, padding: "16px 20px" }}>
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
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800 }}>
              {isPickingCard
                ? `➕ 從 ${selectedMonth} 刷卡／直扣挑選加入個人支出（${filteredItems.length} 筆）`
                : `👛 個人支出明細：現金與刷卡／直扣（${filteredItems.length} 筆）`}
            </h2>
            <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
              目前篩選合計：<strong style={{ color: "var(--fg)", fontFamily: "monospace" }}>{fmt(filteredSumMinor, "TWD")}</strong>
              {isPickingCard && (
                <span style={{ marginLeft: 8, color: "#c4b5fd" }}>
                  · 點擊右側「👛 零用金」即可將該筆刷卡歸入個人零用（保留原分類）
                </span>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
              {(
                [
                  { key: "all", label: "全部個人／現金" },
                  { key: "card_allowance", label: "💳 個人刷卡／直扣" },
                  { key: "cash_allowance", label: "💵 個人現金" },
                  { key: "category", label: "🏠 現金家庭大類" },
                  { key: "pick_card", label: "➕ 從刷卡挑選加入" },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setScopeFilter(tab.key)}
                  style={{
                    padding: "5px 10px",
                    borderRadius: 7,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: "pointer",
                    border:
                      scopeFilter === tab.key
                        ? tab.key === "pick_card"
                          ? "1px solid rgba(56, 189, 248, 0.65)"
                          : "1px solid rgba(168, 85, 247, 0.55)"
                        : "1px solid var(--border)",
                    background:
                      scopeFilter === tab.key
                        ? tab.key === "pick_card"
                          ? "rgba(56, 189, 248, 0.18)"
                          : "rgba(168, 85, 247, 0.18)"
                        : "transparent",
                    color:
                      scopeFilter === tab.key
                        ? tab.key === "pick_card"
                          ? "#7dd3fc"
                          : "#e9d5ff"
                        : "var(--muted)",
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                color: "var(--muted)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={filterMonthOnly}
                onChange={(e) => setFilterMonthOnly(e.target.checked)}
              />
              只看 {selectedMonth}
            </label>

            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜尋備註或商家…"
              style={{ width: 200, padding: "5px 10px", fontSize: 12.5 }}
            />
          </div>
        </div>

        {listQuery.isLoading ? (
          <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
            載入款項中…
          </div>
        ) : filteredItems.length === 0 ? (
          <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
            尚無符合條件的現金或零用金支出紀錄
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {groupedByCategory.map((group) => (
              <div
                key={group.parentId}
                style={{
                  borderRadius: 10,
                  background: "rgba(0, 0, 0, 0.22)",
                  border: `1px solid ${group.color}38`,
                  overflow: "hidden",
                }}
              >
                {/* Category Group Header */}
                <div
                  style={{
                    padding: "9px 14px",
                    background: `${group.color}14`,
                    borderBottom: `1px solid ${group.color}28`,
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: 999,
                        background: group.color,
                        display: "inline-block",
                        flexShrink: 0,
                      }}
                    />
                    <span style={{ fontSize: 14, fontWeight: 800, color: "var(--fg)" }}>
                      {group.parentName}
                    </span>
                    <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                      {group.items.length} 筆
                    </span>
                  </div>
                  <span
                    style={{
                      fontFamily: "monospace",
                      fontSize: 14,
                      fontWeight: 800,
                      color: group.color,
                    }}
                  >
                    {fmt(group.subtotalMinor, "TWD")}
                  </span>
                </div>

                {/* Transactions in this Category */}
                <div style={{ display: "flex", flexDirection: "column" }}>
                  {group.items.map((tx, idx) => {
                    const isCash = cashAccountIds.has(tx.accountId);
                    const effectiveScope: "allowance" | "category" =
                      tx.expenseScope ?? (isCash ? "allowance" : "category");
                    const cat = tx.categoryId ? catById.get(tx.categoryId) : null;
                    const subCatLabel = cat?.parentId ? cat.name : null;
                    const isBusy = updatingScopeId === tx.id;

                    const setScope = (nextScope: "allowance" | "category") => {
                      if (effectiveScope === nextScope || isBusy) return;
                      setUpdatingScopeId(tx.id);
                      updateScopeMutation.mutate({
                        id: tx.id,
                        expenseScope: nextScope,
                      });
                    };

                    return (
                      <div
                        key={tx.id}
                        style={{
                          padding: "9px 14px",
                          borderTop: idx === 0 ? "none" : "1px solid rgba(255,255,255,0.05)",
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 12,
                          flexWrap: "wrap",
                          opacity: isBusy ? 0.65 : 1,
                        }}
                      >
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                            <span style={{ fontFamily: "monospace", fontSize: 12, color: "var(--muted)" }}>
                              {formatLocalDateIso(tx.occurredAt)}
                            </span>
                            <span
                              style={{
                                fontSize: 11,
                                padding: "1px 6px",
                                borderRadius: 4,
                                background: isCash
                                  ? "rgba(16, 185, 129, 0.14)"
                                  : "rgba(249, 115, 22, 0.14)",
                                color: isCash ? "#34d399" : "#fb923c",
                                fontWeight: 600,
                              }}
                            >
                              {isCash ? "💵 現金" : `💳 ${tx.accountName}`}
                            </span>
                            {subCatLabel && (
                              <span
                                style={{
                                  fontSize: 11,
                                  padding: "1px 6px",
                                  borderRadius: 4,
                                  background: "rgba(255,255,255,0.06)",
                                  color: "var(--muted)",
                                }}
                              >
                                {subCatLabel}
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 13.5,
                              fontWeight: 600,
                              color: "var(--fg)",
                              marginTop: 3,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={tx.note || tx.statementSummary || ""}
                          >
                            {tx.note || tx.statementSummary || "（無備註）"}
                          </div>
                        </div>

                        {/* Quick Scope Toggle + Amount + Edit/Delete */}
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0, flexWrap: "wrap" }}>
                          <div style={{ display: "flex", gap: 3 }}>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setScope("allowance")}
                              style={{
                                padding: "3px 8px",
                                fontSize: 11,
                                fontWeight: 700,
                                borderRadius: 5,
                                cursor: isBusy ? "wait" : "pointer",
                                border:
                                  effectiveScope === "allowance"
                                    ? "1px solid rgba(168, 85, 247, 0.6)"
                                    : "1px solid var(--border)",
                                background:
                                  effectiveScope === "allowance"
                                    ? "rgba(168, 85, 247, 0.2)"
                                    : "transparent",
                                color: effectiveScope === "allowance" ? "#e9d5ff" : "var(--muted)",
                              }}
                            >
                              👛 零用金
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setScope("category")}
                              style={{
                                padding: "3px 8px",
                                fontSize: 11,
                                fontWeight: 700,
                                borderRadius: 5,
                                cursor: isBusy ? "wait" : "pointer",
                                border:
                                  effectiveScope === "category"
                                    ? "1px solid rgba(56, 189, 248, 0.6)"
                                    : "1px solid var(--border)",
                                background:
                                  effectiveScope === "category"
                                    ? "rgba(56, 189, 248, 0.18)"
                                    : "transparent",
                                color: effectiveScope === "category" ? "#bae6fd" : "var(--muted)",
                              }}
                            >
                              🏠 家庭大類
                            </button>
                          </div>

                          <span
                            style={{
                              fontFamily: "monospace",
                              fontSize: 14.5,
                              fontWeight: 800,
                              color: "var(--fg)",
                              minWidth: 74,
                              textAlign: "right",
                            }}
                          >
                            {fmt(tx.amountMinor, tx.currency)}
                          </span>

                          <button
                            type="button"
                            className="btn ghost"
                            onClick={() => setEditingTx(tx)}
                            style={{ fontSize: 11.5, padding: "4px 9px", border: "1px solid var(--border)" }}
                          >
                            編輯
                          </button>
                          <button
                            type="button"
                            className="btn ghost"
                            onClick={async () => {
                              const ok = await niceConfirm(
                                "刪除交易",
                                `確定要刪除「${tx.note || tx.statementSummary || "此筆支出"}」（${fmt(tx.amountMinor, tx.currency)}）嗎？`,
                              );
                              if (ok) deleteMutation.mutate({ id: tx.id });
                            }}
                            style={{ fontSize: 11.5, padding: "4px 8px", color: "#fca5a5" }}
                          >
                            刪除
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <EditTransactionModal
        open={Boolean(editingTx)}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
        accounts={accounts}
        categories={categories}
        onSuccess={invalidateAll}
      />
    </div>
  );
}
