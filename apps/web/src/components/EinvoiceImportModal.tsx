"use client";

import React, { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { AccountOptions, type AccountOptionItem } from "@/components/AccountOptions";
import { CategoryOptions, type CategoryOptionItem } from "@/components/CategoryOptions";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";

interface EinvoiceImportModalProps {
  open: boolean;
  onClose: () => void;
  accounts: AccountOptionItem[];
  categories: CategoryOptionItem[];
  onUpdated?: () => void | Promise<unknown>;
}

export function EinvoiceImportModal({
  open,
  onClose,
  accounts,
  categories,
  onUpdated,
}: EinvoiceImportModalProps) {
  const utils = trpc.useUtils();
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
  const [createAccountId, setCreateAccountId] = useState<string>(
    () => accounts.find((a) => a.type === "cash")?.id ?? accounts.find((a) => a.type === "bank")?.id ?? accounts[0]?.id ?? "",
  );
  const [createCategoryId, setCreateCategoryId] = useState<string>("");

  const listQuery = trpc.einvoices.list.useQuery(
    { matchFilter, search: search.trim() || undefined },
    { enabled: open },
  );

  const refreshAll = async () => {
    await Promise.all([
      utils.einvoices.list.invalidate(),
      utils.transactions.invalidate(),
    ]);
    if (onUpdated) await onUpdated();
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
      setImportResult((prev) =>
        prev
          ? { ...prev, autoMatched: res.matchedCount }
          : { totalParsed: 0, inserted: 0, updated: 0, skippedDuplicates: 0, autoMatched: res.matchedCount },
      );
      await refreshAll();
    },
    onError: (e) => setError(e.message),
  });

  const unlinkMutation = trpc.einvoices.unlinkTransaction.useMutation({
    onSuccess: () => refreshAll(),
  });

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
        // Fallback to Big5 if UTF-8 decoding produced replacement characters and header isn't found
        if (!text.includes("發票號碼") && text.includes("\uFFFD")) {
          try {
            text = new TextDecoder("big5").decode(buf);
          } catch {
            // Keep UTF-8 text
          }
        }
        files.push({ filename: f.name, content: text });
      }
      await importMutation.mutateAsync({ files, autoMatch: true });
    } catch (e: unknown) {
      setError(e instanceof Error && e.message ? e.message : "讀取檔案失敗");
    }
  };

  const items = listQuery.data?.items ?? [];
  const summary = listQuery.data?.summary ?? { total: 0, matched: 0, unmatched: 0 };

  return (
    <Modal
      open={open}
      onClose={onClose}
      maxWidth={820}
      title="🧾 電子發票載具存檔與消費配對"
      subtitle="支援一次上傳多份財政部載具 CSV（自動依發票號碼跨檔／跨期去重，並自動對應信用卡消費明細）"
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Upload & Auto-Match Toolbar */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px dashed rgba(56, 189, 248, 0.45)",
            background: "rgba(56, 189, 248, 0.06)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <label
              className="btn"
              style={{
                margin: 0,
                cursor: importMutation.isPending ? "wait" : "pointer",
                fontSize: 13,
                padding: "7px 14px",
              }}
            >
              {importMutation.isPending ? "匯入解析中…" : "＋ 選擇財政部載具 CSV（可多選）"}
              <input
                type="file"
                accept=".csv,text/csv"
                multiple
                disabled={importMutation.isPending}
                style={{ display: "none" }}
                onChange={(e) => {
                  void handleFilesSelected(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="btn ghost"
              disabled={autoMatchMutation.isPending}
              onClick={() => autoMatchMutation.mutate()}
              style={{ fontSize: 12.5, padding: "6px 12px" }}
            >
              {autoMatchMutation.isPending ? "比對中…" : "↻ 重新自動配對交易"}
            </button>
          </div>
          <div style={{ fontSize: 12, color: "var(--muted)" }}>
            共 <strong style={{ color: "var(--fg)" }}>{summary.total}</strong> 張 ·
            已配對 <strong style={{ color: "#34d399" }}>{summary.matched}</strong> ·
            未配對 <strong style={{ color: "#fbbf24" }}>{summary.unmatched}</strong>
          </div>
        </div>

        {error && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 8,
              background: "rgba(239, 68, 68, 0.14)",
              border: "1px solid rgba(239, 68, 68, 0.35)",
              color: "#fca5a5",
              fontSize: 12.5,
            }}
          >
            {error}
          </div>
        )}

        {importResult && (
          <div
            style={{
              padding: "10px 14px",
              borderRadius: 8,
              background: "rgba(16, 185, 129, 0.12)",
              border: "1px solid rgba(16, 185, 129, 0.3)",
              color: "#6ee7b7",
              fontSize: 12.5,
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
            }}
          >
            {importResult.totalParsed > 0 && (
              <>
                <span>解析 {importResult.totalParsed} 張發票</span>
                <span>新增 {importResult.inserted} 張</span>
                {importResult.updated > 0 && <span>更新 {importResult.updated} 張</span>}
                <span>略過重複 {importResult.skippedDuplicates} 張</span>
              </>
            )}
            <span>本次自動配對 {importResult.autoMatched} 筆消費</span>
          </div>
        )}

        {/* Filter & Search Row */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {(
            [
              ["all", "全部"],
              ["matched", "已配對交易"],
              ["unmatched", "未配對"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={matchFilter === val ? "btn" : "btn ghost"}
              onClick={() => setMatchFilter(val)}
              style={{ fontSize: 12, padding: "5px 11px" }}
            >
              {label}
            </button>
          ))}
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜尋賣方、發票號碼或商品名稱（例如：鮮奶、酷澎、好市多）…"
            style={{
              flex: 1,
              minWidth: 200,
              padding: "6px 10px",
              borderRadius: 6,
              background: "rgba(255,255,255,0.05)",
              border: "1px solid var(--border)",
              color: "var(--fg)",
              fontSize: 12.5,
            }}
          />
        </div>

        {/* Invoice List */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            maxHeight: "48vh",
            overflowY: "auto",
            paddingRight: 2,
          }}
        >
          {listQuery.isLoading ? (
            <div className="muted" style={{ padding: 20, textAlign: "center", fontSize: 13 }}>
              載入發票清單中…
            </div>
          ) : items.length === 0 ? (
            <div className="muted" style={{ padding: 24, textAlign: "center", fontSize: 13 }}>
              尚無符合條件的載具發票，請先上傳財政部匯出的 CSV 檔案。
            </div>
          ) : (
            items.map((inv) => {
              const lineItems = (inv.items as { name: string; quantity: number; unitPriceTwd: number; amountTwd: number }[]) ?? [];
              const isExpanded = expandedId === inv.id;
              const isMatched = Boolean(inv.matchedTransactionId);

              return (
                <div
                  key={inv.id}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 8,
                    background: "rgba(255,255,255,0.02)",
                    padding: "10px 12px",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                      cursor: "pointer",
                    }}
                    onClick={() => setExpandedId(isExpanded ? null : inv.id)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontSize: 12, fontFamily: "monospace", color: "var(--muted)" }}>
                          {inv.invoiceDate}
                        </span>
                        <span style={{ fontSize: 13.5, fontWeight: 600, color: "var(--fg)" }}>
                          {inv.sellerName}
                        </span>
                        <span style={{ fontSize: 11, fontFamily: "monospace", color: "var(--muted)" }}>
                          {inv.invoiceNumber}
                        </span>
                        <span
                          style={{
                            fontSize: 11,
                            padding: "1px 6px",
                            borderRadius: 4,
                            background: isMatched
                              ? "rgba(16, 185, 129, 0.14)"
                              : "rgba(245, 158, 11, 0.14)",
                            color: isMatched ? "#34d399" : "#fbbf24",
                            fontWeight: 600,
                          }}
                        >
                          {isMatched
                            ? `已配對 · ${inv.txAccountName || "交易"}`
                            : "未配對"}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 3 }}>
                        {lineItems.length > 0
                          ? lineItems
                              .slice(0, 3)
                              .map((it) => it.name)
                              .join("、") + (lineItems.length > 3 ? ` 等 ${lineItems.length} 項` : "")
                          : "無品項明細"}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14 }}>
                        {fmt(inv.totalAmountMinor, "TWD")}
                      </span>
                      <span style={{ fontSize: 11, color: "var(--muted)" }}>
                        {isExpanded ? "▲" : "▼"}
                      </span>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      style={{
                        marginTop: 10,
                        paddingTop: 10,
                        borderTop: "1px solid rgba(255,255,255,0.08)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {lineItems.length > 0 && (
                        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                          <thead>
                            <tr style={{ color: "var(--muted)", borderBottom: "1px solid rgba(255,255,255,0.08)" }}>
                              <th style={{ textAlign: "left", padding: "3px 4px", fontWeight: 500 }}>品名</th>
                              <th style={{ textAlign: "right", padding: "3px 4px", fontWeight: 500 }}>數量</th>
                              <th style={{ textAlign: "right", padding: "3px 4px", fontWeight: 500 }}>金額</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lineItems.map((it, idx) => (
                              <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)" }}>
                                <td style={{ padding: "4px 4px", color: "var(--fg)" }}>{it.name}</td>
                                <td style={{ padding: "4px 4px", textAlign: "right", color: "var(--muted)", fontFamily: "monospace" }}>
                                  {it.quantity}
                                </td>
                                <td
                                  style={{
                                    padding: "4px 4px",
                                    textAlign: "right",
                                    fontFamily: "monospace",
                                    color: it.amountTwd < 0 ? "#34d399" : "var(--fg)",
                                  }}
                                >
                                  ${it.amountTwd.toLocaleString()}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}

                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        {isMatched ? (
                          <>
                            <span style={{ fontSize: 12, color: "#6ee7b7" }}>
                              已對應：{inv.txAccountName} · {inv.txStatementSummary || inv.txNote || "無摘要"}
                            </span>
                            <button
                              type="button"
                              className="btn ghost"
                              style={{ fontSize: 11.5, padding: "3px 8px", color: "var(--muted)" }}
                              onClick={() => unlinkMutation.mutate({ einvoiceId: inv.id })}
                            >
                              解除配對
                            </button>
                          </>
                        ) : creatingForId === inv.id ? (
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", width: "100%" }}>
                            <select
                              value={createAccountId}
                              onChange={(e) => setCreateAccountId(e.target.value)}
                              style={{ padding: "4px 8px", borderRadius: 6, fontSize: 12, background: "#0f131c", border: "1px solid var(--border)", color: "var(--fg)" }}
                            >
                              <AccountOptions accounts={accounts} />
                            </select>
                            <select
                              value={createCategoryId}
                              onChange={(e) => setCreateCategoryId(e.target.value)}
                              style={{ padding: "4px 8px", borderRadius: 6, fontSize: 12, background: "#0f131c", border: "1px solid var(--border)", color: "var(--fg)" }}
                            >
                              <CategoryOptions categories={categories} kind="expense" />
                            </select>
                            <button
                              type="button"
                              className="btn"
                              disabled={createExpenseMutation.isPending || !createAccountId}
                              style={{ fontSize: 11.5, padding: "4px 10px" }}
                              onClick={() =>
                                createExpenseMutation.mutate({
                                  einvoiceId: inv.id,
                                  accountId: createAccountId,
                                  categoryId: createCategoryId || null,
                                })
                              }
                            >
                              確認補記
                            </button>
                            <button
                              type="button"
                              className="btn ghost"
                              style={{ fontSize: 11.5, padding: "4px 8px" }}
                              onClick={() => setCreatingForId(null)}
                            >
                              取消
                            </button>
                          </div>
                        ) : (
                          <>
                            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>
                              載具：{inv.carrierName} {inv.sellerBan ? `· 統編 ${inv.sellerBan}` : ""}
                            </span>
                            <button
                              type="button"
                              className="btn ghost"
                              style={{ fontSize: 11.5, padding: "3px 10px", color: "#38bdf8" }}
                              onClick={() => setCreatingForId(inv.id)}
                            >
                              ＋ 補記為支出並配對
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
}
