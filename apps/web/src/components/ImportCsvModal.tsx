"use client";

import { useEffect, useState } from "react";
import { parseCreditCardStatementText, type ParsedStatementRow } from "@acc/core/credit-parsers";
import { trpc } from "@/lib/trpc";
import { todayAccountingYearMonth } from "@/lib/labels";
import { AccountOptions } from "@/components/AccountOptions";

interface ImportCsvModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  accounts: {
    id: string;
    name: string;
    type?: string;
    currency: string;
    cardNumber?: string | null;
  }[];
  defaultMonth?: string;
  defaultAccountId?: string;
}

type ParsedRow = ParsedStatementRow;

export function ImportCsvModal({
  isOpen,
  onClose,
  onSuccess,
  accounts,
  defaultMonth,
  defaultAccountId,
}: ImportCsvModalProps) {
  // Pre-select specified account, CTBC credit card, or first credit card
  const ctbcCard = accounts.find((a) => a.type === "credit" && a.name.includes("中國信託"));
  const fallbackAccId =
    defaultAccountId || ctbcCard?.id || accounts.find((a) => a.type === "credit")?.id || accounts[0]?.id || "";

  const assumptionsQuery = trpc.budgets.getCompensationAssumptions.useQuery();
  const paydayDay = assumptionsQuery.data?.paydayDay ?? 25;
  const [accountId, setAccountId] = useState(fallbackAccId);
  const [fileName, setFileName] = useState<string>("");
  const [parsedRows, setParsedRows] = useState<ParsedRow[]>([]);
  const [skipPayments, setSkipPayments] = useState(true);
  const [isStatement, setIsStatement] = useState(false);
  const [statementMonth, setStatementMonth] = useState(defaultMonth || todayAccountingYearMonth(paydayDay));

  useEffect(() => {
    if (!isOpen) return;
    if (defaultAccountId) setAccountId(defaultAccountId);
    if (defaultMonth) setStatementMonth(defaultMonth);
  }, [isOpen, defaultAccountId, defaultMonth]);

  useEffect(() => {
    if (!defaultMonth && !fileName && !isStatement && assumptionsQuery.data?.paydayDay !== undefined) {
      setStatementMonth(todayAccountingYearMonth(assumptionsQuery.data.paydayDay));
    }
  }, [defaultMonth, fileName, isStatement, assumptionsQuery.data?.paydayDay]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<{
    imported: number;
    updated: number;
    skipped: number;
    potentialDuplicates: {
      importedDate: string;
      importedNote: string;
      importedAmountMinor: string;
      existingDate: string;
      existingAccountName: string;
      existingNote: string;
      existingAmountMinor: string;
      reason: string;
    }[];
  } | null>(null);

  const importMutation = trpc.transactions.importCsv.useMutation({
    onSuccess: (res) => {
      setResultMsg({
        imported: res.importedCount,
        updated: res.updatedCount ?? 0,
        skipped: res.skippedCount,
        potentialDuplicates: res.potentialDuplicates ?? [],
      });
      onSuccess();
    },
    onError: (err) => {
      setErrorMsg(`匯入失敗：${err.message}`);
    },
  });

  if (!isOpen) return null;

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setFileName(file.name);
    setErrorMsg(null);
    setResultMsg(null);

    try {
      // 1. Read file with Big5 fallback detection
      const text = await readFileWithEncoding(file);
      const parsed = parseCreditCardStatementText(text);

      setIsStatement(parsed.isStatement);
      if (parsed.statementMonth) {
        setStatementMonth(parsed.statementMonth);
      }

      // Auto-select matching credit card / bank account when issuer is detected
      const issuerKeywords: Record<string, string> = {
        fubon: "富邦",
        cathay: "國泰",
        esun: "玉山",
        taishin: "台新",
        sinopac: "永豐",
      };
      if (parsed.bank === "bank_savings") {
        const bankAcct = accounts.find((a) => a.type === "bank");
        if (bankAcct) setAccountId(bankAcct.id);
      } else if (parsed.bank in issuerKeywords) {
        const kw = issuerKeywords[parsed.bank]!;
        const matchedCard = accounts.find((a) => a.type === "credit" && a.name.includes(kw));
        if (matchedCard) setAccountId(matchedCard.id);
      } else if (parsed.bank === "ctbc" && ctbcCard) {
        setAccountId(ctbcCard.id);
      }

      if (parsed.rows.length === 0) {
        setErrorMsg("未能自檔案解析出有效交易紀錄，請確認檔案格式是否正確。");
        setParsedRows([]);
        return;
      }

      setParsedRows(parsed.rows);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(`解析檔案失敗：${msg}`);
      setParsedRows([]);
    }
  }

  function readFileWithEncoding(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      // Try UTF-8 first
      reader.readAsText(file, "UTF-8");
      reader.onload = () => {
        const result = reader.result as string;
        // Check for Big5 mojibake or missing Chinese headers
        if (result.includes("\uFFFD") || (!result.includes("消費日") && !result.includes("帳單"))) {
          // Re-read as Big5 (standard for CTBC & Fubon Taiwan exports)
          const big5Reader = new FileReader();
          big5Reader.readAsText(file, "Big5");
          big5Reader.onload = () => resolve(big5Reader.result as string);
          big5Reader.onerror = () => reject(new Error("無法以 Big5 編碼讀取檔案"));
        } else {
          resolve(result);
        }
      };
      reader.onerror = () => reject(new Error("讀取檔案失敗"));
    });
  }

  const effectiveRows = skipPayments ? parsedRows.filter((r) => !r.isPayment) : parsedRows;

  return (
    <div
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(0, 0, 0, 0.75)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="ff3-card"
        style={{
          width: "clamp(580px, 50vw, 1050px)",
          maxWidth: "95vw",
          background: "var(--bg)",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          borderRadius: 12,
          padding: 24,
          maxHeight: "90vh",
          overflowY: "auto",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
            匯入信用卡 / 銀行交易 CSV
          </h3>
          <button type="button" className="btn ghost" onClick={onClose} style={{ fontSize: 18 }}>
            ✕
          </button>
        </div>

        {resultMsg ? (
          <div style={{ textAlign: "center", padding: "24px 0" }}>
            
            <h4 style={{ fontSize: 18, fontWeight: 700, margin: "0 0 8px" }}>匯入完成！</h4>
            <div style={{ color: "var(--fg)", fontSize: 14, margin: "0 0 16px", display: "flex", flexDirection: "column", gap: 6 }}>
              <div>
                成功寫入 <strong>{resultMsg.imported}</strong> 筆新交易紀錄。
              </div>
              {resultMsg.updated > 0 && (
                <div style={{ color: "#34d399", fontWeight: 600 }}>
                  ● 成功比對並更新 <strong>{resultMsg.updated}</strong> 筆先前未出帳項目為「{statementMonth} 月已出帳」！
                </div>
              )}
              {resultMsg.skipped > 0 && (
                <div style={{ color: "var(--muted)", fontSize: 13 }}>
                  系統自動為您過濾掉 <strong>{resultMsg.skipped}</strong> 筆已存在的重複項目！
                </div>
              )}
              {resultMsg.potentialDuplicates.length > 0 && (
                <div
                  style={{
                    marginTop: 10,
                    padding: "12px 14px",
                    borderRadius: 8,
                    background: "rgba(245, 158, 11, 0.12)",
                    border: "1px solid rgba(245, 158, 11, 0.45)",
                    textAlign: "left",
                    fontSize: 12.5,
                  }}
                >
                  <div style={{ fontWeight: 700, color: "#fbbf24", marginBottom: 6 }}>
                    ● 偵測到 {resultMsg.potentialDuplicates.length} 筆跨帳戶疑似重複記帳（建議核對是否需刪掉手動那筆）：
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {resultMsg.potentialDuplicates.map((d, i) => (
                      <div key={i} style={{ color: "var(--fg)", lineHeight: 1.45 }}>
                        <span style={{ color: "#fbbf24", fontWeight: 600 }}>[{d.reason}]</span>{" "}
                        本次匯入 <code>{d.importedDate}</code> {d.importedNote}（NT${" "}
                        {Math.round(Number(d.importedAmountMinor) / 100).toLocaleString()}）↔ 既有{" "}
                        <strong>{d.existingAccountName}</strong> <code>{d.existingDate}</code>{" "}
                        {d.existingNote}（NT${" "}
                        {Math.round(Number(d.existingAmountMinor) / 100).toLocaleString()}）
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <button type="button" className="btn" onClick={onClose}>
              完成並返回交易清單
            </button>
          </div>
        ) : (
          <div>
            {/* Account selection */}
            <div style={{ marginBottom: 14 }}>
              <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 4 }}>
                指定入帳帳戶 *
              </label>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <AccountOptions accounts={accounts} />
              </select>
            </div>

            {/* File Upload Box */}
            <div
              style={{
                border: "2px dashed rgba(255,255,255,0.18)",
                borderRadius: 8,
                padding: "24px 16px",
                textAlign: "center",
                marginBottom: 16,
                background: "rgba(0,0,0,0.15)",
                cursor: "pointer",
              }}
              onClick={() => document.getElementById("csvFileInput")?.click()}
            >
              <input
                id="csvFileInput"
                type="file"
                accept=".csv,.txt,text/csv,text/plain"
                style={{ display: "none" }}
                onChange={handleFileChange}
              />
              
              <div style={{ fontSize: 14, fontWeight: 600 }}>
                {fileName ? `已選擇：${fileName}` : "點擊選擇或拖曳 CSV / TXT 檔案至此"}
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                支援中國信託（CTBC）CSV、台北富邦未出帳 TXT（自動處理 Big5 編碼）與一般標準 CSV
              </div>
            </div>

            {/* Statement option */}
            <div style={{ background: "rgba(255, 255, 255, 0.04)", borderRadius: 8, padding: "10px 14px", marginBottom: 14, border: "1px solid rgba(255, 255, 255, 0.08)" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", fontWeight: 600 }}>
                <input
                  type="checkbox"
                  checked={isStatement}
                  onChange={(e) => setIsStatement(e.target.checked)}
                />
                <span>此檔案為「已出帳」信用卡帳單明細</span>
              </label>
              {isStatement && (
                <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10, fontSize: 12, flexWrap: "wrap" }}>
                  <span style={{ color: "var(--muted)" }}>歸屬帳單月份：</span>
                  <input
                    type="month"
                    value={statementMonth}
                    onChange={(e) => setStatementMonth(e.target.value)}
                    style={{
                      padding: "4px 8px",
                      borderRadius: 6,
                      background: "rgba(0,0,0,0.3)",
                      border: "1px solid rgba(255,255,255,0.2)",
                      color: "var(--fg)",
                      fontSize: 12,
                    }}
                  />
                  <span style={{ color: "#a5b4fc", fontSize: 11 }}>
                    系統比對到先前未出帳的消費將自動更新為「已出帳」，新項目亦自動標記此帳單月。
                  </span>
                </div>
              )}
            </div>

            {/* Skip payments option */}
            {parsedRows.some((r) => r.isPayment) && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, marginBottom: 14, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={skipPayments}
                  onChange={(e) => setSkipPayments(e.target.checked)}
                />
                <span>自動略過信用卡繳款項目（如：網銀行動繳 -146,265 元，避免重複計入）</span>
              </label>
            )}

            {/* Preview table */}
            {effectiveRows.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginBottom: 6 }}>
                  <span>解析預覽（共 {effectiveRows.length} 筆待檢查）</span>
                  <span>匯入時若資料庫已有相同紀錄將自動跳過</span>
                </div>

                <div
                  style={{
                    maxHeight: 180,
                    overflowY: "auto",
                    background: "rgba(0,0,0,0.25)",
                    borderRadius: 6,
                    padding: "6px 10px",
                    fontSize: 12,
                  }}
                >
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <thead>
                      <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.08)", textAlign: "left", color: "var(--muted)" }}>
                        <th style={{ padding: "4px" }}>日期</th>
                        <th style={{ padding: "4px" }}>摘要</th>
                        <th style={{ padding: "4px", textAlign: "right" }}>金額</th>
                      </tr>
                    </thead>
                    <tbody>
                      {effectiveRows.slice(0, 15).map((r, idx) => (
                        <tr key={idx} style={{ borderBottom: "1px solid rgba(255,255,255,0.03)" }}>
                          <td style={{ padding: "4px", fontFamily: "monospace" }}>{r.occurredAt}</td>
                          <td style={{ padding: "4px" }}>{r.note}</td>
                          <td style={{ padding: "4px", textAlign: "right", fontFamily: "monospace" }}>
                            NT$ {(Number(r.amountMinor) / 100).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {effectiveRows.length > 15 && (
                    <div style={{ textAlign: "center", fontSize: 11, color: "var(--muted)", marginTop: 6 }}>
                      ... 尚有 {effectiveRows.length - 15} 筆交易未全部展開
                    </div>
                  )}
                </div>
              </div>
            )}

            {errorMsg && (
              <div style={{ color: "var(--expense)", fontSize: 12, marginBottom: 14 }}>
                ● {errorMsg}
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
              <button type="button" className="btn ghost" onClick={onClose}>
                取消
              </button>
              <button
                type="button"
                className="btn"
                disabled={effectiveRows.length === 0 || importMutation.isPending || !accountId}
                onClick={async () => {
                  await importMutation.mutateAsync({
                    accountId,
                    isStatement,
                    statementMonth: statementMonth || null,
                    hasPaymentRow: parsedRows.some((r) => r.isPayment),
                    transactions: effectiveRows.map((r) => ({
                      occurredAt: r.occurredAt,
                      amountMinor: r.amountMinor,
                      type: r.type,
                      note: r.note,
                      currency: "TWD",
                      statementMonth: statementMonth || null,
                    })),
                  });
                }}
              >
                {importMutation.isPending ? "檢查與匯入中…" : `開始匯入 (${effectiveRows.length} 筆)`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
