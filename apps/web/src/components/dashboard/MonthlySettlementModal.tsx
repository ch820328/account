"use client";

import React, { useState, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { toDecimalString } from "@acc/money";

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
  const [note, setNote] = useState("");

  const previewQuery = trpc.accounts.monthlySettlementPreview.useQuery(
    { month },
    { enabled: isOpen }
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
    const updates = rows.map((r) => ({
      accountId: r.accountId,
      newBalance:
        balanceInputs[r.accountId] !== undefined
          ? balanceInputs[r.accountId]!
          : toDecimalString({ amount: r.projectedEndingMinor, currency: r.currency }),
    }));
    await confirmMutation.mutateAsync({
      month,
      updates,
      note: note.trim() || `${month} 月底結算確認並更新帳戶餘額`,
    });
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
          width: "clamp(600px, 65vw, 960px)",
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
                📑 {month} 月度結算月報 & 帳戶餘額確認
              </h3>
              {data?.isConfirmed ? (
                <span
                  style={{
                    fontSize: 11.5,
                    padding: "2px 8px",
                    borderRadius: 6,
                    background: "rgba(16, 185, 129, 0.16)",
                    color: "#34d399",
                    fontWeight: 700,
                  }}
                >
                  ✅ 本月已確認結算
                </span>
              ) : (
                <span
                  style={{
                    fontSize: 11.5,
                    padding: "2px 8px",
                    borderRadius: 6,
                    background: "rgba(245, 158, 11, 0.16)",
                    color: "#fbbf24",
                    fontWeight: 700,
                  }}
                >
                  ⏳ 待月底確認結算
                </span>
              )}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              平日記帳與匯入信用卡帳單不會自動扣減銀行餘額；請於月底檢視以下月報，確認無誤後點擊下方按鈕一次更新各帳戶餘額。
            </div>
          </div>

          <button type="button" className="btn ghost" onClick={onClose} style={{ fontSize: 18 }}>
            ✕
          </button>
        </div>

        {previewQuery.isLoading ? (
          <div style={{ padding: 36, textAlign: "center", color: "var(--muted)" }}>
            正在彙整 {month} 月度結算月報…
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {/* 1. Monthly Overview Summary */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                gap: 12,
              }}
            >
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "rgba(16, 185, 129, 0.08)",
                  border: "1px solid rgba(16, 185, 129, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#34d399", fontWeight: 600 }}>本月總收入</div>
                <div style={{ fontSize: 18, fontWeight: 800, fontFamily: "monospace", color: "#10b981", marginTop: 4 }}>
                  {fmt(data?.totalIncomeMinor ?? 0n, "TWD")}
                </div>
              </div>

              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "rgba(239, 68, 68, 0.08)",
                  border: "1px solid rgba(239, 68, 68, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#f87171", fontWeight: 600 }}>本月總支出 (含卡費與利息)</div>
                <div style={{ fontSize: 18, fontWeight: 800, fontFamily: "monospace", color: "#ef4444", marginTop: 4 }}>
                  {fmt(data?.totalExpenseMinor ?? 0n, "TWD")}
                </div>
              </div>

              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "rgba(56, 189, 248, 0.08)",
                  border: "1px solid rgba(56, 189, 248, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#38bdf8", fontWeight: 600 }}>其中：信用卡當期帳單</div>
                <div style={{ fontSize: 18, fontWeight: 800, fontFamily: "monospace", color: "#38bdf8", marginTop: 4 }}>
                  {fmt(data?.totalCreditBillMinor ?? 0n, "TWD")}
                </div>
              </div>

              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  background: "rgba(99, 102, 241, 0.08)",
                  border: "1px solid rgba(99, 102, 241, 0.25)",
                }}
              >
                <div style={{ fontSize: 11.5, color: "#a5b4fc", fontWeight: 600 }}>本月淨現金流結餘</div>
                <div
                  style={{
                    fontSize: 18,
                    fontWeight: 800,
                    fontFamily: "monospace",
                    color:
                      (data?.totalIncomeMinor ?? 0n) >= (data?.totalExpenseMinor ?? 0n)
                        ? "#22c55e"
                        : "#f43f5e",
                    marginTop: 4,
                  }}
                >
                  {fmt((data?.totalIncomeMinor ?? 0n) - (data?.totalExpenseMinor ?? 0n), "TWD")}
                </div>
              </div>
            </div>

            {/* 2. Per-Account Settlement Table */}
            <div
              style={{
                background: "rgba(0, 0, 0, 0.25)",
                border: "1px solid rgba(255, 255, 255, 0.08)",
                borderRadius: 10,
                padding: "14px 16px",
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 10 }}>
                🏦 各銀行 / 現金帳戶月底餘額試算與確認
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.1)", color: "var(--muted)", textAlign: "right" }}>
                      <th style={{ textAlign: "left", padding: "8px 6px" }}>帳戶名稱 (幣別)</th>
                      <th style={{ padding: "8px 6px" }}>目前確認餘額</th>
                      <th style={{ padding: "8px 6px" }}>＋本月收入</th>
                      <th style={{ padding: "8px 6px" }}>－一般支出/房貸</th>
                      <th style={{ padding: "8px 6px" }}>－連動信用卡帳單</th>
                      <th style={{ padding: "8px 6px", width: 170 }}>結算後新餘額 (可微調)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const directOut = r.directExpenseMinor + r.loanTransferMinor;
                      return (
                        <tr key={r.accountId} style={{ borderBottom: "1px solid rgba(255,255,255,0.05)", textAlign: "right" }}>
                          <td style={{ textAlign: "left", padding: "10px 6px", fontWeight: 700 }}>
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
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace" }}>
                            {fmt(r.currentBalanceMinor, r.currency)}
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace", color: r.directIncomeMinor > 0n ? "#34d399" : "var(--muted)" }}>
                            {r.directIncomeMinor > 0n ? `+${fmt(r.directIncomeMinor, r.currency)}` : "-"}
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace", color: directOut > 0n ? "#fca5a5" : "var(--muted)" }}>
                            {directOut > 0n ? `-${fmt(directOut, r.currency)}` : "-"}
                          </td>
                          <td style={{ padding: "10px 6px", fontFamily: "monospace", color: r.linkedCreditBillMinor > 0n ? "#38bdf8" : "var(--muted)" }}>
                            {r.linkedCreditBillMinor > 0n ? `-${fmt(r.linkedCreditBillMinor, r.currency)}` : "-"}
                          </td>
                          <td style={{ padding: "8px 6px" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 4 }}>
                              <input
                                type="number"
                                step={r.currency === "USD" ? "0.01" : "1"}
                                value={balanceInputs[r.accountId] ?? ""}
                                onChange={(e) =>
                                  setBalanceInputs((prev) => ({
                                    ...prev,
                                    [r.accountId]: e.target.value,
                                  }))
                                }
                                style={{
                                  width: 130,
                                  padding: "5px 8px",
                                  textAlign: "right",
                                  fontFamily: "monospace",
                                  fontWeight: 700,
                                  fontSize: 13,
                                  borderRadius: 6,
                                  background: "rgba(0,0,0,0.45)",
                                  border: "1px solid rgba(255,255,255,0.2)",
                                  color: "var(--fg)",
                                }}
                              />
                              <button
                                type="button"
                                className="btn ghost"
                                style={{ padding: "3px 6px", fontSize: 10.5 }}
                                title="保持目前確認餘額不變"
                                onClick={() =>
                                  setBalanceInputs((prev) => ({
                                    ...prev,
                                    [r.accountId]: toDecimalString({ amount: r.currentBalanceMinor, currency: r.currency }),
                                  }))
                                }
                              >
                                原值
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 3. Settlement Note & Confirm Buttons */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
              <input
                type="text"
                placeholder="結算備註（選填，例如：11月底核對網銀與卡費後確認）"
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
                  暫不結算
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
                  {confirmMutation.isPending ? "更新中…" : `✅ 確認 ${month} 月報並更新帳戶餘額`}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
