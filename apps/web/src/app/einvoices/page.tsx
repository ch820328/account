"use client";

import React, { useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useAuthGuard } from "@/lib/use-auth-guard";
import { usePersistentTab } from "@/lib/use-persistent-tab";
import { AccountOptions } from "@/components/AccountOptions";
import { CategoryOptions } from "@/components/CategoryOptions";
import { SkeletonTabPanel } from "@/components/Skeleton";
import { Modal } from "@/components/ui/Modal";
import { Tabs } from "@/components/ui/Tabs";
import { FeedbackBanner } from "@/components/ui/FeedbackBanner";
import { formatLocalDateIso } from "@acc/core/pillars";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";

const AttachmentsPanel = dynamic(
  () => import("@/components/einvoices/AttachmentsPanel").then((m) => m.AttachmentsPanel),
  { loading: () => <SkeletonTabPanel rows={4} chartHeight={100} /> },
);

const MonthlyDocumentChecklist = dynamic(
  () =>
    import("@/components/einvoices/MonthlyDocumentChecklist").then(
      (m) => m.MonthlyDocumentChecklist,
    ),
  { loading: () => <SkeletonTabPanel rows={6} chartHeight={80} /> },
);

const VALID_EINVOICE_TABS = ["checklist", "einvoices", "attachments"] as const;
type EinvoiceHubTab = (typeof VALID_EINVOICE_TABS)[number];

export default function EinvoicesPage() {
  const { isPending, ready } = useAuthGuard();
  const [activeTab, setActiveTab] = usePersistentTab<EinvoiceHubTab>(
    "tab:einvoices",
    VALID_EINVOICE_TABS,
    "einvoices",
  );
  const utils = trpc.useUtils();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [month, setMonth] = useState<string>("");
  const [matchFilter, setMatchFilter] = useState<"all" | "matched" | "unmatched">("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    totalParsed: number;
    inserted: number;
    updated: number;
    skippedDuplicates: number;
    autoMatched: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creatingForId, setCreatingForId] = useState<string | null>(null);
  const [linkingInvoiceId, setLinkingInvoiceId] = useState<string | null>(null);
  const [linkLookbackDays, setLinkLookbackDays] = useState<number>(30);
  const [createAccountId, setCreateAccountId] = useState<string>("");
  const [createCategoryId, setCreateCategoryId] = useState<string>("");
  const [createScope, setCreateScope] = useState<"allowance" | "category">("allowance");

  const listQuery = trpc.einvoices.list.useQuery(
    {
      month: month || undefined,
      matchFilter,
      search: search.trim() || undefined,
    },
    { enabled: ready },
  );
  const accountsQuery = trpc.accounts.list.useQuery(undefined, { enabled: ready });
  const categoriesQuery = trpc.categories.list.useQuery(undefined, { enabled: ready });

  const accounts = accountsQuery.data ?? [];
  const categories = categoriesQuery.data ?? [];

  const refreshAll = async () => {
    await Promise.all([
      utils.einvoices.list.invalidate(),
      utils.einvoices.monthlyChecklist.invalidate(),
      utils.transactions.invalidate(),
    ]);
  };

  const importMutation = trpc.einvoices.importCsv.useMutation({
    onSuccess: async (res) => {
      setImportResult(res);
      setError(null);
      await refreshAll();
    },
    onError: (e) => setError(e.message),
  });

  const autoMatchMutation = trpc.einvoices.autoMatchAll.useMutation({
    onSuccess: async (res) => {
      setError(null);
      setImportResult({
        totalParsed: 0,
        inserted: 0,
        updated: 0,
        skippedDuplicates: 0,
        autoMatched: res.matchedCount,
      });
      await refreshAll();
    },
    onError: (e) => setError(e.message),
  });

  const unlinkMutation = trpc.einvoices.unlinkTransaction.useMutation({
    onSuccess: () => refreshAll(),
  });

  const linkMutation = trpc.einvoices.linkTransaction.useMutation({
    onSuccess: async () => {
      setLinkingInvoiceId(null);
      await refreshAll();
    },
    onError: (e) => setError(e.message),
  });

  const candidatesQuery = trpc.einvoices.candidateTransactions.useQuery(
    {
      einvoiceId: linkingInvoiceId ?? "00000000-0000-0000-0000-000000000000",
      lookbackDays: linkLookbackDays,
    },
    { enabled: Boolean(linkingInvoiceId) },
  );

  const createExpenseMutation = trpc.einvoices.createExpenseFromInvoice.useMutation({
    onSuccess: async () => {
      setCreatingForId(null);
      await refreshAll();
    },
    onError: (e) => setError(e.message),
  });

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setError(null);
    setImportResult(null);
    try {
      const files: { filename: string; content: string }[] = [];
      for (const f of Array.from(fileList)) {
        const buf = await f.arrayBuffer();
        let text = new TextDecoder("utf-8").decode(buf);
        if (!text.includes("發票號碼") && text.includes("\uFFFD")) {
          try {
            text = new TextDecoder("big5").decode(buf);
          } catch {
            // keep utf-8
          }
        }
        files.push({ filename: f.name, content: text });
      }
      await importMutation.mutateAsync({ files, autoMatch: true });
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "讀取檔案失敗");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const items = useMemo(() => listQuery.data?.items ?? [], [listQuery.data?.items]);
  const summary = listQuery.data?.summary ?? { total: 0, matched: 0, unmatched: 0 };

  const filteredTotalMinor = useMemo(
    () => items.reduce((s, it) => s + BigInt(it.totalAmountMinor), 0n),
    [items],
  );

  const defaultAccountId =
    createAccountId ||
    accounts.find((a) => a.type === "cash")?.id ||
    accounts.find((a) => a.type === "bank")?.id ||
    accounts[0]?.id ||
    "";

  if (isPending || !ready) {
    return (
      <div className="container" style={{ paddingTop: 40, color: "var(--muted)" }}>
        載入中…
      </div>
    );
  }

  return (
    <div className="container" style={{ maxWidth: 1280 }}>
      {/* Hub Tab Switcher */}
      <Tabs
        ariaLabel="載具與單據分頁"
        variant="pills"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { id: "checklist", label: "📋 月度單據總整理" },
          { id: "einvoices", label: "🧾 電子發票載具" },
          { id: "attachments", label: "📎 單據與帳單附件" },
        ]}
      />

      {activeTab === "checklist" ? (
        <MonthlyDocumentChecklist
          accounts={accounts}
          onImportEinvoiceFiles={handleFilesSelected}
          isImportingEinvoices={importMutation.isPending}
          onJumpToEinvoiceMonth={(m) => {
            setMonth(m);
            setActiveTab("einvoices");
          }}
        />
      ) : activeTab === "attachments" ? (
        <AttachmentsPanel embedded />
      ) : (
      <>
      {/* Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: 22, fontWeight: 800 }}>🧾 載具發票明細</h1>
          <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 3 }}>
            檢視財政部電子發票載具存檔、商品品項與信用卡／支出自動配對狀態
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            style={{ display: "none" }}
            onChange={(e) => void handleFilesSelected(e.target.files)}
          />
          <button
            type="button"
            className="btn primary"
            disabled={importMutation.isPending}
            onClick={() => fileInputRef.current?.click()}
          >
            {importMutation.isPending ? "匯入中…" : "+ 匯入載具 CSV"}
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={autoMatchMutation.isPending}
            onClick={() => autoMatchMutation.mutate()}
            style={{ border: "1px solid var(--border)" }}
          >
            {autoMatchMutation.isPending ? "配對中…" : "🔄 重新自動配對"}
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {error && <FeedbackBanner tone="error">{error}</FeedbackBanner>}
      {importResult && (
        <FeedbackBanner
          tone="success"
          style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
        >
          <span>
            {importResult.totalParsed > 0
              ? `匯入完成：解析 ${importResult.totalParsed} 筆，新增 ${importResult.inserted} 筆，更新 ${importResult.updated} 筆，略過重複 ${importResult.skippedDuplicates} 筆，新自動配對 ${importResult.autoMatched} 筆。`
              : `自動配對完成：本次新配對 ${importResult.autoMatched} 筆交易。`}
          </span>
          <button
            type="button"
            onClick={() => setImportResult(null)}
            style={{ background: "none", border: "none", color: "#6ee7b7", cursor: "pointer", fontSize: 14 }}
          >
            ✕
          </button>
        </FeedbackBanner>
      )}

      {/* Summary Strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
          gap: 10,
          marginBottom: 14,
        }}
      >
        <div className="ff3-card" style={{ margin: 0, padding: "12px 14px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>載具發票總數</div>
          <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", marginTop: 2 }}>
            {summary.total} 筆
          </div>
        </div>
        <div className="ff3-card" style={{ margin: 0, padding: "12px 14px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>已自動配對交易</div>
          <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#34d399", marginTop: 2 }}>
            {summary.matched} 筆
          </div>
        </div>
        <div className="ff3-card" style={{ margin: 0, padding: "12px 14px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>尚未配對</div>
          <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#fbbf24", marginTop: 2 }}>
            {summary.unmatched} 筆
          </div>
        </div>
        <div className="ff3-card" style={{ margin: 0, padding: "12px 14px" }}>
          <div style={{ fontSize: 11.5, color: "var(--muted)" }}>目前篩選合計</div>
          <div style={{ fontSize: 20, fontWeight: 800, fontFamily: "monospace", color: "#38bdf8", marginTop: 2 }}>
            {fmt(filteredTotalMinor, "TWD")}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div
        className="ff3-card"
        style={{
          margin: "0 0 14px",
          padding: "12px 14px",
          display: "flex",
          gap: 10,
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: 6 }}>
          {(
            [
              { key: "all", label: `全部 (${summary.total})` },
              { key: "matched", label: `已配對 (${summary.matched})` },
              { key: "unmatched", label: `未配對 (${summary.unmatched})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setMatchFilter(tab.key)}
              style={{
                padding: "6px 12px",
                borderRadius: 8,
                fontSize: 12.5,
                fontWeight: 700,
                cursor: "pointer",
                border:
                  matchFilter === tab.key
                    ? "1px solid rgba(56, 189, 248, 0.5)"
                    : "1px solid var(--border)",
                background:
                  matchFilter === tab.key ? "rgba(56, 189, 248, 0.16)" : "transparent",
                color: matchFilter === tab.key ? "#7dd3fc" : "var(--muted)",
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          style={{ width: 155, padding: "6px 10px", fontSize: 12.5 }}
          title="篩選發票月份（留空顯示全部月份）"
        />
        {month && (
          <button
            type="button"
            className="btn ghost"
            onClick={() => setMonth("")}
            style={{ fontSize: 12, padding: "5px 8px" }}
          >
            全部月份
          </button>
        )}

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="搜尋商家、發票號碼、商品品項（例如 Google、酷澎）…"
          style={{ flex: 1, minWidth: 220, padding: "6px 12px", fontSize: 13 }}
        />
      </div>

      {/* Invoice List */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {listQuery.isLoading ? (
          <div className="ff3-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
            載入載具明細中…
          </div>
        ) : items.length === 0 ? (
          <div className="ff3-card" style={{ padding: 28, textAlign: "center", color: "var(--muted)" }}>
            沒有符合篩選條件的載具發票
          </div>
        ) : (
          items.map((inv) => {
            const isExpanded = expandedId === inv.id;
            const isMatched = Boolean(inv.matchedTransactionId);
            const lineItems = inv.items ?? [];
            const itemPreview = lineItems
              .slice(0, 3)
              .map((li) => li.name)
              .join("、");

            const isCrossBorder = Boolean(inv.carrierName?.includes("跨境"));
            const invAmtMinor = BigInt(inv.totalAmountMinor);
            const displayInvAmount =
              invAmtMinor % 100n !== 0n
                ? `$ ${(Number(invAmtMinor) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : fmt(invAmtMinor, "TWD");

            const accountBadgeLabel = (() => {
              if (!isMatched) return null;
              const name = inv.txAccountName || "已配對帳戶";
              if (inv.txAccountType === "credit") {
                return `💳 ${name.includes("卡") ? name : `${name}信用卡`}`;
              }
              if (inv.txAccountType === "cash") return `💵 ${name}`;
              return `🏦 ${name}`;
            })();

            return (
              <div
                key={inv.id}
                className="ff3-card"
                style={{
                  margin: 0,
                  padding: "12px 16px",
                  border: isMatched
                    ? "1px solid rgba(16, 185, 129, 0.25)"
                    : "1px solid rgba(255, 255, 255, 0.08)",
                }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setExpandedId(isExpanded ? null : inv.id);
                    }
                  }}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    cursor: "pointer",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span style={{ fontFamily: "monospace", fontSize: 12.5, color: "var(--muted)" }}>
                        {inv.invoiceDate}
                      </span>
                      {isCrossBorder && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: 4,
                            background: "rgba(99, 102, 241, 0.16)",
                            color: "#a5b4fc",
                            border: "1px solid rgba(99, 102, 241, 0.35)",
                          }}
                        >
                          跨境電商
                        </span>
                      )}
                      <span style={{ fontWeight: 700, fontSize: 14, color: "var(--fg)" }}>
                        {inv.sellerName}
                      </span>
                      <span style={{ fontFamily: "monospace", fontSize: 11.5, color: "var(--muted)" }}>
                        {inv.invoiceNumber}
                      </span>
                      {isMatched ? (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: "1px 7px",
                            borderRadius: 4,
                            background: "rgba(16, 185, 129, 0.16)",
                            color: "#34d399",
                            border: "1px solid rgba(16, 185, 129, 0.35)",
                          }}
                        >
                          ✓ {accountBadgeLabel}
                        </span>
                      ) : (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: "1px 7px",
                            borderRadius: 4,
                            background: "rgba(245, 158, 11, 0.14)",
                            color: "#fbbf24",
                            border: "1px solid rgba(245, 158, 11, 0.32)",
                          }}
                        >
                          未配對
                        </span>
                      )}
                    </div>
                    {itemPreview && (
                      <div
                        style={{
                          fontSize: 12,
                          color: "var(--muted)",
                          marginTop: 3,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {itemPreview}
                        {lineItems.length > 3 ? ` …等 ${lineItems.length} 項` : ""}
                      </div>
                    )}
                    {isMatched && inv.txAmountMinor !== null && (
                      <div style={{ fontSize: 11.5, color: "#6ee7b7", marginTop: 3 }}>
                        對應交易：{inv.txStatementSummary || inv.txNote || "支出"}（
                        {fmt(BigInt(inv.txAmountMinor), "TWD")}）
                      </div>
                    )}
                  </div>

                  {/* Row-level actions + Amount */}
                  <div
                    style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isMatched ? (
                      <button
                        type="button"
                        className="btn ghost"
                        disabled={unlinkMutation.isPending}
                        onClick={() => unlinkMutation.mutate({ einvoiceId: inv.id })}
                        style={{
                          fontSize: 11.5,
                          padding: "3px 8px",
                          border: "1px solid var(--border)",
                          color: "var(--muted)",
                        }}
                      >
                        解除配對
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => {
                            setLinkLookbackDays(30);
                            setLinkingInvoiceId(inv.id);
                          }}
                          style={{
                            fontSize: 11.5,
                            padding: "4px 9px",
                            border: "1px solid rgba(16, 185, 129, 0.45)",
                            background: "rgba(16, 185, 129, 0.12)",
                            color: "#6ee7b7",
                            fontWeight: 600,
                            whiteSpace: "nowrap",
                          }}
                        >
                          🔗 手動連動
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => {
                            setExpandedId(inv.id);
                            setCreatingForId(inv.id);
                            setCreateAccountId(defaultAccountId);
                            setCreateCategoryId("");
                            const defAcc = accounts.find((a) => a.id === defaultAccountId);
                            setCreateScope(defAcc?.type === "cash" ? "allowance" : "category");
                          }}
                          style={{
                            fontSize: 11.5,
                            padding: "4px 9px",
                            border: "1px solid rgba(56, 189, 248, 0.35)",
                            color: "#7dd3fc",
                            whiteSpace: "nowrap",
                          }}
                        >
                          + 轉記支出
                        </button>
                      </>
                    )}
                    <span
                      onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                      style={{
                        fontFamily: "monospace",
                        fontSize: 15,
                        fontWeight: 800,
                        color: "var(--fg)",
                        minWidth: 74,
                        textAlign: "right",
                        cursor: "pointer",
                      }}
                    >
                      {displayInvAmount}
                    </span>
                    <span
                      onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                      style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}
                    >
                      {isExpanded ? "▲" : "▼"}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div
                    style={{
                      marginTop: 10,
                      paddingTop: 10,
                      borderTop: "1px solid rgba(255, 255, 255, 0.08)",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    {lineItems.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                        {lineItems.map((li, idx) => (
                          <div
                            key={idx}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              fontSize: 12.5,
                              color: "var(--fg)",
                            }}
                          >
                            <span>
                              {li.name}
                              {li.quantity !== 1 ? ` ×${li.quantity}` : ""}
                            </span>
                            <span
                              style={{
                                fontFamily: "monospace",
                                color: li.amountTwd < 0 ? "#34d399" : "var(--muted)",
                              }}
                            >
                              ${li.amountTwd.toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>無商品明細資料</div>
                    )}

                    {!isMatched && creatingForId === inv.id && (
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                        <select
                          value={defaultAccountId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setCreateAccountId(nextId);
                            const acc = accounts.find((a) => a.id === nextId);
                            setCreateScope(acc?.type === "cash" ? "allowance" : "category");
                          }}
                          style={{ width: 170, padding: "5px 8px", fontSize: 12 }}
                        >
                          <AccountOptions accounts={accounts} />
                        </select>
                        <select
                          value={createCategoryId}
                          onChange={(e) => setCreateCategoryId(e.target.value)}
                          style={{ width: 170, padding: "5px 8px", fontSize: 12 }}
                        >
                          <option value="">選擇分類（選填）</option>
                          <CategoryOptions categories={categories} kind="expense" />
                        </select>
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            type="button"
                            onClick={() => setCreateScope("allowance")}
                            style={{
                              padding: "4px 8px",
                              fontSize: 11.5,
                              fontWeight: 700,
                              borderRadius: 6,
                              cursor: "pointer",
                              border:
                                createScope === "allowance"
                                  ? "1px solid rgba(168, 85, 247, 0.6)"
                                  : "1px solid var(--border)",
                              background:
                                createScope === "allowance" ? "rgba(168, 85, 247, 0.2)" : "transparent",
                              color: createScope === "allowance" ? "#e9d5ff" : "var(--muted)",
                            }}
                          >
                            👛 零用金
                          </button>
                          <button
                            type="button"
                            onClick={() => setCreateScope("category")}
                            style={{
                              padding: "4px 8px",
                              fontSize: 11.5,
                              fontWeight: 700,
                              borderRadius: 6,
                              cursor: "pointer",
                              border:
                                createScope === "category"
                                  ? "1px solid rgba(56, 189, 248, 0.6)"
                                  : "1px solid var(--border)",
                              background:
                                createScope === "category" ? "rgba(56, 189, 248, 0.18)" : "transparent",
                              color: createScope === "category" ? "#bae6fd" : "var(--muted)",
                            }}
                          >
                            🏠 家庭大類
                          </button>
                        </div>
                        <button
                          type="button"
                          className="btn primary"
                          disabled={createExpenseMutation.isPending || !defaultAccountId}
                          onClick={() =>
                            createExpenseMutation.mutate({
                              einvoiceId: inv.id,
                              accountId: defaultAccountId,
                              categoryId: createCategoryId || undefined,
                              expenseScope: createScope,
                            })
                          }
                          style={{ fontSize: 12, padding: "5px 10px" }}
                        >
                          確認轉記支出
                        </button>
                        <button
                          type="button"
                          className="btn ghost"
                          onClick={() => setCreatingForId(null)}
                          style={{ fontSize: 12, padding: "5px 8px" }}
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
      {/* Manual Link Modal: Candidate Transactions from [invoiceDate - 7d, invoiceDate] */}
      {(() => {
        const linkingInv = items.find((it) => it.id === linkingInvoiceId) ?? null;
        const candidates = candidatesQuery.data?.candidates ?? [];
        return (
          <Modal
            open={Boolean(linkingInv)}
            onClose={() => setLinkingInvoiceId(null)}
            disableClose={linkMutation.isPending}
            maxWidth={780}
            title="🔗 手動連動交易紀錄"
            subtitle={
              linkingInv
                ? `${linkingInv.invoiceDate} · ${linkingInv.sellerName}（${linkingInv.invoiceNumber}）· 金額 ${fmt(BigInt(linkingInv.totalAmountMinor), "TWD")}`
                : undefined
            }
          >
            {linkingInv && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ fontSize: 12, color: "var(--muted)" }}>
                    發票日期（<strong>{linkingInv.invoiceDate}</strong>）當天往前 <strong>{linkLookbackDays} 天內</strong> 的未綁定支出：
                  </div>
                  <div style={{ display: "flex", gap: 4 }}>
                    {[7, 14, 30].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setLinkLookbackDays(d)}
                        style={{
                          padding: "2px 8px",
                          fontSize: 11,
                          fontWeight: 700,
                          borderRadius: 5,
                          cursor: "pointer",
                          border:
                            linkLookbackDays === d
                              ? "1px solid rgba(56, 189, 248, 0.55)"
                              : "1px solid var(--border)",
                          background:
                            linkLookbackDays === d ? "rgba(56, 189, 248, 0.18)" : "transparent",
                          color: linkLookbackDays === d ? "#7dd3fc" : "var(--muted)",
                        }}
                      >
                        前 {d} 天
                      </button>
                    ))}
                  </div>
                </div>

                {candidatesQuery.isLoading ? (
                  <div style={{ padding: 24, textAlign: "center", color: "var(--muted)", fontSize: 13 }}>
                    搜尋往前 7 天內的交易紀錄中…
                  </div>
                ) : candidates.length === 0 ? (
                  <div
                    style={{
                      padding: 20,
                      textAlign: "center",
                      color: "var(--muted)",
                      fontSize: 13,
                      borderRadius: 8,
                      background: "rgba(255,255,255,0.03)",
                      border: "1px solid var(--border)",
                    }}
                  >
                    此發票往前 7 天內找不到任何支出交易紀錄（可能是現金消費未記帳，可直接改用「轉記成支出交易」）。
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "62vh", overflowY: "auto" }}>
                    {candidates.map((c) => {
                      const isAlreadyLinked = Boolean(c.linkedInvoiceNumber);
                      return (
                        <div
                          key={c.id}
                          style={{
                            padding: "9px 12px",
                            borderRadius: 8,
                            background: c.exactAmount && !isAlreadyLinked
                              ? "rgba(16, 185, 129, 0.1)"
                              : "rgba(255, 255, 255, 0.03)",
                            border: c.exactAmount && !isAlreadyLinked
                              ? "1px solid rgba(16, 185, 129, 0.4)"
                              : "1px solid var(--border)",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ fontFamily: "monospace", fontSize: 11.5, color: "var(--muted)" }}>
                                {formatLocalDateIso(c.occurredAt)}
                              </span>
                              <span style={{ fontSize: 12, color: "#93c5fd", fontWeight: 600 }}>
                                {c.accountName}
                              </span>
                              {c.exactAmount && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: "1px 5px",
                                    borderRadius: 4,
                                    background: "rgba(16, 185, 129, 0.2)",
                                    color: "#34d399",
                                    fontWeight: 700,
                                  }}
                                >
                                  金額吻合
                                </span>
                              )}
                              {isAlreadyLinked && (
                                <span
                                  style={{
                                    fontSize: 10,
                                    padding: "1px 5px",
                                    borderRadius: 4,
                                    background: "rgba(245, 158, 11, 0.16)",
                                    color: "#fbbf24",
                                  }}
                                >
                                  已綁 {c.linkedInvoiceNumber}
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                fontSize: 12.5,
                                color: "var(--fg)",
                                marginTop: 2,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                              title={c.statementSummary || c.note || ""}
                            >
                              {c.statementSummary || c.note || "（無摘要）"}
                            </div>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                            <span
                              style={{
                                fontFamily: "monospace",
                                fontSize: 13.5,
                                fontWeight: 700,
                                color: c.exactAmount ? "#34d399" : "var(--fg)",
                              }}
                            >
                              {fmt(BigInt(c.amountMinor), c.currency)}
                            </span>
                            <button
                              type="button"
                              className="btn primary"
                              disabled={linkMutation.isPending}
                              onClick={() =>
                                linkMutation.mutate({
                                  einvoiceId: linkingInv.id,
                                  transactionId: c.id,
                                })
                              }
                              style={{ fontSize: 11.5, padding: "4px 10px" }}
                            >
                              連動
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </Modal>
        );
      })()}
      </>
      )}
    </div>
  );
}
