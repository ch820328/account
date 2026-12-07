"use client";

import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

export function EinvoicePanel() {
  const utils = trpc.useUtils();
  const carriersQuery = trpc.einvoices.carriers.useQuery();
  const listQuery = trpc.einvoices.list.useQuery({ onlyUnmatched: false });
  const accountsQuery = trpc.accounts.list.useQuery();

  const saveCarrier = trpc.einvoices.saveCarrier.useMutation({
    onSuccess: () => {
      utils.einvoices.carriers.invalidate();
      setCarrierNo("");
      setCarrierMsg("已儲存手機條碼載具");
    },
  });
  const deleteCarrier = trpc.einvoices.deleteCarrier.useMutation({
    onSuccess: () => utils.einvoices.carriers.invalidate(),
  });
  const importCsv = trpc.einvoices.importCsv.useMutation({
    onSuccess: (res) => {
      utils.einvoices.list.invalidate();
      setCsvText("");
      setImportMsg(`成功匯入 ${res.importedCount} 張新發票（略過重複 ${res.skippedCount} 張）`);
    },
  });
  const linkTx = trpc.einvoices.linkToTransaction.useMutation({
    onSuccess: () => {
      utils.einvoices.list.invalidate();
      utils.transactions.invalidate();
    },
  });
  const createTx = trpc.einvoices.createTransaction.useMutation({
    onSuccess: () => {
      utils.einvoices.list.invalidate();
      utils.transactions.invalidate();
    },
  });

  const [carrierNo, setCarrierNo] = useState("");
  const [carrierMsg, setCarrierMsg] = useState<string | null>(null);
  const [csvText, setCsvText] = useState("");
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [onlyUnmatched, setOnlyUnmatched] = useState(false);

  const accounts = accountsQuery.data ?? [];
  const defaultCashOrBank = accounts.find((a) => a.type === "cash" || a.type === "bank")?.id ?? accounts[0]?.id ?? "";
  const invoices = (listQuery.data ?? []).filter((inv) => (!onlyUnmatched ? true : !inv.transactionId));

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportErr(null);
    const buf = await file.arrayBuffer();
    let text = new TextDecoder("utf-8").decode(buf);
    if (text.includes("\uFFFD")) {
      try {
        text = new TextDecoder("big5").decode(buf);
      } catch {
        // keep utf-8 fallback
      }
    }
    setCsvText(text);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      {/* Carrier Barcode Management */}
      <div className="ff3-card" style={{ padding: 20 }}>
        <h3 style={{ margin: "0 0 6px" }}>📱 手機條碼載具設定</h3>
        <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
          綁定你的財政部手機條碼（例如 `/AB12345`），搭配下方電子發票 CSV 匯入自動補齊刷卡明細品項。
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setCarrierMsg(null);
            saveCarrier.mutate({ carrierNo: carrierNo.trim().toUpperCase(), defaultAccountId: defaultCashOrBank || null });
          }}
          style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}
        >
          <input
            value={carrierNo}
            onChange={(e) => setCarrierNo(e.target.value)}
            placeholder="輸入手機條碼，例如 /AB12345"
            style={{ maxWidth: 240 }}
            required
          />
          <button type="submit" className="btn" disabled={saveCarrier.isPending}>
            {saveCarrier.isPending ? "儲存中…" : "儲存載具"}
          </button>
          {carrierMsg && <span className="income" style={{ fontSize: 12 }}>{carrierMsg}</span>}
          {saveCarrier.error && <span className="error" style={{ fontSize: 12 }}>{saveCarrier.error.message}</span>}
        </form>
        {(carriersQuery.data?.length ?? 0) > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 12 }}>
            {carriersQuery.data!.map((c) => (
              <span
                key={c.id}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(56,189,248,0.12)",
                  border: "1px solid rgba(56,189,248,0.3)",
                  fontSize: 12.5,
                  fontFamily: "monospace",
                }}
              >
                {c.carrierNo}
                <button
                  type="button"
                  onClick={() => deleteCarrier.mutate({ id: c.id })}
                  style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* MOF CSV Import */}
      <div className="ff3-card" style={{ padding: 20 }}>
        <h3 style={{ margin: "0 0 6px" }}>📥 匯入財政部電子發票 CSV</h3>
        <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
          支援財政部整合服務平台「載具消費發票匯出 CSV」（`M| / D|` 含品項明細格式，或含「發票號碼,發票日期,賣方名稱,總金額,品項明細」標頭 CSV）。
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 10, flexWrap: "wrap" }}>
          <input type="file" accept=".csv,.txt" onChange={handleFileUpload} style={{ maxWidth: 280 }} />
          <button
            type="button"
            className="btn"
            disabled={!csvText.trim() || importCsv.isPending}
            onClick={() => {
              setImportErr(null);
              setImportMsg(null);
              importCsv.mutate(
                { csvText },
                { onError: (e) => setImportErr(e.message) },
              );
            }}
          >
            {importCsv.isPending ? "解析匯入中…" : "開始匯入發票"}
          </button>
        </div>
        <textarea
          rows={4}
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder="或直接貼上財政部匯出的 CSV 內容…"
          style={{ width: "100%", fontFamily: "monospace", fontSize: 12 }}
        />
        {importMsg && <div className="income" style={{ fontSize: 13, marginTop: 8 }}>✅ {importMsg}</div>}
        {importErr && <div className="error" style={{ fontSize: 13, marginTop: 8 }}>⚠️ {importErr}</div>}
      </div>

      {/* Invoice List + Smart Matching */}
      <div className="ff3-card" style={{ padding: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>🧾 已匯入電子發票 ({invoices.length})</h3>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={onlyUnmatched}
              onChange={(e) => setOnlyUnmatched(e.target.checked)}
              style={{ width: "auto" }}
            />
            僅顯示尚未配對交易
          </label>
        </div>

        {listQuery.isLoading ? (
          <div className="muted" style={{ fontSize: 13 }}>載入發票中…</div>
        ) : invoices.length === 0 ? (
          <div className="muted" style={{ fontSize: 13 }}>尚無發票資料，請從上方匯入 CSV。</div>
        ) : (
          <div className="list">
            {invoices.map((inv) => (
              <div className="row" key={inv.id} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                  <div className="meta">
                    <span className="primary">
                      {inv.sellerName}
                      <span className="badge" style={{ marginLeft: 6, fontFamily: "monospace" }}>{inv.invNum}</span>
                      {inv.transactionId ? (
                        <span className="badge income" style={{ marginLeft: 6 }}>✓ 已配對入帳</span>
                      ) : (
                        <span className="badge muted-badge" style={{ marginLeft: 6 }}>未配對</span>
                      )}
                    </span>
                    <span className="secondary">
                      {inv.invDate}
                      {inv.items.length > 0
                        ? ` · 品項：${inv.items.map((it) => `${it.name}${it.qty > 1 ? `×${it.qty}` : ""}`).join("、")}`
                        : ""}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, fontFamily: "monospace" }}>
                    {fmt(inv.amountMinor, "TWD")}
                  </div>
                </div>

                {!inv.transactionId && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingLeft: 8, borderLeft: "2px solid rgba(56,189,248,0.4)" }}>
                    {inv.candidates.map((cand) => (
                      <div key={cand.transactionId} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, fontSize: 12 }}>
                        <span>
                          🔗 建議配對：<strong>{cand.occurredAt}</strong> · {cand.accountName} · {cand.label}{" "}
                          <span className="muted">({cand.reason})</span>
                        </span>
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "4px 10px", fontSize: 11.5 }}
                          disabled={linkTx.isPending}
                          onClick={() =>
                            linkTx.mutate({
                              einvoiceId: inv.id,
                              transactionId: cand.transactionId,
                              enrichNote: true,
                            })
                          }
                        >
                          配對並補上明細
                        </button>
                      </div>
                    ))}
                    {defaultCashOrBank && (
                      <div>
                        <button
                          type="button"
                          className="btn ghost"
                          style={{ padding: "4px 10px", fontSize: 11.5 }}
                          disabled={createTx.isPending}
                          onClick={() =>
                            createTx.mutate({
                              einvoiceId: inv.id,
                              accountId: defaultCashOrBank,
                            })
                          }
                        >
                          + 直接建立為新交易（現金／預設帳戶）
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
