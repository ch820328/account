"use client";

import React, { useState, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { fromDecimal, toDecimalString } from "@acc/money";

interface MonthlySettlementModalProps {
  isOpen: boolean;
  month: string;
  onClose: () => void;
  onConfirmed: () => void;
}

export function MonthlySettlementModal({
  isOpen,
  month,
  onClose,
  onConfirmed,
}: MonthlySettlementModalProps) {
  const [balanceInputs, setBalanceInputs] = useState<Record<string, string>>({});
  const [autoAdjust, setAutoAdjust] = useState(true);
  const [note, setNote] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const previewQuery = trpc.accounts.monthlySettlementPreview.useQuery(
    { month },
    { enabled: isOpen },
  );

  const confirmMutation = trpc.accounts.confirmMonthlySettlement.useMutation({
    onSuccess: () => {
      previewQuery.refetch();
      onConfirmed();
      onClose();
    },
  });

  useEffect(() => {
    if (previewQuery.data?.accountRows) {
      const next: Record<string, string> = {};
      for (const r of previewQuery.data.accountRows) {
        next[r.accountId] = toDecimalString({ amount: r.projectedEndingMinor, currency: r.currency });
      }
      setBalanceInputs(next);
      if (previewQuery.data.note) {
        setNote(previewQuery.data.note);
      }
    }
  }, [previewQuery.data]);

  if (!isOpen) return null;

  const data = previewQuery.data;
  const rows = data?.accountRows ?? [];

  const handleConfirm = async () => {
    setConfirmError(null);
    const updates = rows.map((r) => ({
      accountId: r.accountId,
      newBalance:
        balanceInputs[r.accountId] !== undefined && balanceInputs[r.accountId] !== ""
          ? balanceInputs[r.accountId]!
          : toDecimalString({ amount: r.projectedEndingMinor, currency: r.currency }),
    }));
    try {
      await confirmMutation.mutateAsync({
        month,
        updates,
        autoAdjust,
        note: note.trim() || `當前網銀餘額對帳確認（${month}）`,
      });
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : "結算確認失敗，請稍後再試");
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.78)",
        backdropFilter: "blur(5px)",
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
          width: "clamp(640px, 72vw, 1020px)",
          maxWidth: "96vw",
          maxHeight: "90vh",
          overflowY: "auto",
          background: "var(--bg)",
          border: "1px solid rgba(99, 102, 241, 0.35)",
          borderRadius: 14,
          padding: 24,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            marginBottom: 16,
            paddingBottom: 12,
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h3 style={{ margin: 0, fontSize: 19, fontWeight: 800 }}>
                當前網銀餘額對帳 & 自動補正
              </h3>
              <span
                style={{
                  fontSize: 11.5,
                  padding: "2px 8px",
                  borderRadius: 6,
                  background: "rgba(56, 189, 248, 0.16)",
                  color: "#38bdf8",
                  fontWeight: 700,
                }}
              >
                以當前餘額為錨點 · 歷史自動逆推
              </span>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              只需輸入<strong>今天最新的真實網銀餘額</strong>（不需填寫過去月份，亦不重複扣除尚未繳款的信用卡刷卡）。若與理論當前餘額有落差，系統會自動產生一筆獨立的「餘額校正」紀錄（不計入預算與所得稅）。
            </div>
          </div>

          <button type="button" className="btn ghost" onClick={onClose} style={{ fontSize: 18 }}>
            ✕
          </button>
        </div>

        {previewQuery.isLoading ? (
          <div style={{ padding: 36, textAlign: "center", color: "var(--muted)" }}>
            正在計算各帳戶理論當前餘額…
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* 1. Reference Month Overview */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                gap: 12,
              }}
            >
              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  background: "rgba(16, 185, 129, 0.08)",
                  border: "1px solid rgba(16, 185, 129, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#34d399", fontWeight: 600 }}>{month} 已記總收入</div>
                <div style={{ fontSize: 17, fontWeight: 800, fontFamily: "monospace", color: "#10b981", marginTop: 4 }}>
                  {fmt(data?.totalIncomeMinor ?? 0n, "TWD")}
                </div>
              </div>

              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  background: "rgba(239, 68, 68, 0.08)",
                  border: "1px solid rgba(239, 68, 68, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#f87171", fontWeight: 600 }}>{month} 已記總支出</div>
                <div style={{ fontSize: 17, fontWeight: 800, fontFamily: "monospace", color: "#ef4444", marginTop: 4 }}>
                  {fmt(data?.totalExpenseMinor ?? 0n, "TWD")}
                </div>
              </div>

              <div
                style={{
                  padding: "10px 14px",
                  borderRadius: 10,
                  background: "rgba(56, 189, 248, 0.08)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#38bdf8", fontWeight: 600 }}>當期卡費（未扣活存參考）</div>
                <div style={{ fontSize: 17, fontWeight: 800, fontFamily: "monospace", color: "#38bdf8", marginTop: 4 }}>
                  {fmt(data?.totalCreditBillMinor ?? 0n, "TWD")}
                </div>
              </div>
            </div>

            {/* 2. Per-Account Current Balance Reconciliation Table */}
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: 10,
                padding: "14px 16px",
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
                各銀行 / 現金帳戶當前餘額對帳（依原幣計算）
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.1)", color: "var(--muted)", textAlign: "right" }}>
                      <th style={{ textAlign: "left", padding: "8px 6px" }}>帳戶名稱 (幣別)</th>
                      <th style={{ padding: "8px 6px" }}>上次錨定餘額</th>
                      <th style={{ padding: "8px 6px" }}>期間已記淨變動</th>
                      <th style={{ padding: "8px 6px" }}>理論當前餘額</th>
                      <th style={{ padding: "8px 6px", width: 175 }}>實際當前網銀餘額</th>
                      <th style={{ padding: "8px 6px", width: 125 }}>對帳落差</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const rawInput = balanceInputs[r.accountId] ?? "";
                      let diffMinor = 0n;
                      let parseOk = false;
                      if (rawInput.trim() !== "" && /^-?\d+(\.\d+)?$/.test(rawInput.trim())) {
                        try {
                          const typedMinor = fromDecimal(rawInput.trim(), r.currency).amount;
                          diffMinor = typedMinor - r.projectedEndingMinor;
                          parseOk = true;
                        } catch {
                          parseOk = false;
                        }
                      }
                      const anchorLabel = r.balanceUpdatedAt
                        ? new Date(r.balanceUpdatedAt).toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" })
                        : "未設";

                      return (
                        <tr key={r.accountId} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)", textAlign: "right" }}>
                          <td style={{ textAlign: "left", padding: "10px 6px", fontWeight: 700 }}>
                            <div>
                              {r.name}{" "}
                              <span
                                style={{
                                  fontSize: 11,
                                  padding: "1px 5px",
                                  borderRadius: 4,
                                  background: r.currency === "USD" ? "rgba(56, 189, 248, 0.15)" : "rgba(255,255,255,0.07)",
                                  color: r.currency === "USD" ? "#38bdf8" : "var(--muted)",
                                }}
                              >
                                {r.currency}
                              </span>
                            </div>
                            <div style={{ fontSize: 10.5, color: "var(--muted)", fontWeight: 400, marginTop: 2 }}>
                              上次對帳：{anchorLabel}
                              {r.linkedCreditBillMinor > 0n ? ` · 未繳卡費 ${fmt(r.linkedCreditBillMinor, r.currency)}` : ""}
                            </div>
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace" }}>
                            {fmt(r.currentBalanceMinor, r.currency)}
                          </td>
                          <td
                            style={{
                              padding: "10px 6px",
                              fontFamily: "monospace",
                              color:
                                r.netChangeMinor > 0n
                                  ? "#34d399"
                                  : r.netChangeMinor < 0n
                                    ? "#fca5a5"
                                    : "var(--muted)",
                            }}
                          >
                            {r.netChangeMinor === 0n
                              ? "-"
                              : `${r.netChangeMinor > 0n ? "+" : ""}${fmt(r.netChangeMinor, r.currency)}`}
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace", fontWeight: 700, color: "#e2e8f0" }}>
                            {fmt(r.projectedEndingMinor, r.currency)}
                          </td>
                          <td style={{ padding: "8px 6px" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
                              <input
                                type="number"
                                step={r.currency === "USD" ? "0.01" : "1"}
                                value={rawInput}
                                onChange={(e) =>
                                  setBalanceInputs((prev) => ({
                                    ...prev,
                                    [r.accountId]: e.target.value,
                                  }))
                                }
                                style={{
                                  width: 128,
                                  padding: "5px 8px",
                                  textAlign: "right",
                                  fontFamily: "monospace",
                                  fontWeight: 700,
                                  fontSize: 13,
                                  borderRadius: 6,
                                  background: "rgba(0,0,0,0.45)",
                                  border:
                                    parseOk && diffMinor !== 0n
                                      ? "1px solid rgba(251, 191, 36, 0.7)"
                                      : "1px solid rgba(255,255,255,0.2)",
                                  color: "var(--fg)",
                                }}
                              />
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "3px 6px", fontSize: 10.5 }}
                                title="重設為理論當前餘額"
                                onClick={() =>
                                  setBalanceInputs((prev) => ({
                                    ...prev,
                                    [r.accountId]: toDecimalString({
                                      amount: r.projectedEndingMinor,
                                      currency: r.currency,
                                    }),
                                  }))
                                }
                              >
                                理論值
                              </button>
                            </div>
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace", fontWeight: 700 }}>
                            {!parseOk ? (
                              <span style={{ color: "var(--muted)" }}>-</span>
                            ) : diffMinor === 0n ? (
                              <span style={{ color: "#34d399" }}>✓ 吻合</span>
                            ) : (
                              <span style={{ color: diffMinor > 0n ? "#38bdf8" : "#fbbf24" }}>
                                {diffMinor > 0n ? `+${fmt(diffMinor, r.currency)}` : fmt(diffMinor, r.currency)}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Auto-reconcile toggle */}
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "10px 14px",
                borderRadius: 8,
                background: "rgba(56, 189, 248, 0.06)",
                border: "1px solid rgba(56, 189, 248, 0.22)",
                cursor: "pointer",
                fontSize: 12.5,
              }}
            >
              <input
                type="checkbox"
                checked={autoAdjust}
                onChange={(e) => setAutoAdjust(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: "#38bdf8" }}
              />
              <span>
                <strong>有落差時自動補正</strong>：為每個有落差的帳戶自動補記一筆{" "}
                <code style={{ color: "#7dd3fc" }}>餘額校正</code> 紀錄（獨立標記，<strong>不會</strong>計入大類預算與所得稅）。取消勾選則直接覆寫錨點餘額、不留校正紀錄。
              </span>
            </label>

            {/* 3. Note & Confirm Buttons */}
            {confirmError && (
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "rgba(239, 68, 68, 0.14)",
                  border: "1px solid rgba(239, 68, 68, 0.45)",
                  color: "#fca5a5",
                  fontSize: 12.5,
                }}
              >
                {confirmError}
              </div>
            )}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <input
                type="text"
                placeholder="對帳備註（選填，例如：12/12 核對網銀餘額）"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: 240,
                  padding: "8px 12px",
                  borderRadius: 8,
                  background: "rgba(0,0,0,0.3)",
                  border: "1px solid rgba(255,255,255,0.14)",
                  color: "var(--fg)",
                  fontSize: 13,
                }}
              />

              <div style={{ display: "flex", gap: 10 }}>
                <button type="button" className="btn ghost" onClick={onClose}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={confirmMutation.isPending}
                  onClick={handleConfirm}
                  style={{
                    background: "#10b981",
                    color: "#000",
                    fontWeight: 800,
                    padding: "8px 18px",
                    borderRadius: 8,
                  }}
                >
                  {confirmMutation.isPending
                    ? "對帳更新中…"
                    : autoAdjust
                      ? "確認當前餘額並自動補正落差"
                      : "直接更新當前餘額（不補校正）"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
