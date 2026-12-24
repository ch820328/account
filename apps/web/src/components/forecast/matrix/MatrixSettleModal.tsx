import React from "react";
import { AccountOptions } from "@/components/AccountOptions";
import { ModalDialog } from "@/components/ModalDialog";

export interface SettleModalItem {
  budgetId: string;
  name: string;
  icon?: string | null;
  month: number;
  amount: string;
  accountId: string;
  note?: string | null;
}

interface MatrixSettleModalProps {
  targetYear: number;
  settleModalItem: SettleModalItem;
  accounts: React.ComponentProps<typeof AccountOptions>["accounts"];
  isPending: boolean;
  onClose: () => void;
  onConfirm: (item: SettleModalItem) => void;
  onChange: (updated: SettleModalItem) => void;
}

export function MatrixSettleModal({
  targetYear,
  settleModalItem,
  accounts,
  isPending,
  onClose,
  onConfirm,
  onChange,
}: MatrixSettleModalProps) {
  const selectedAccount = accounts?.find((a) => (a.id ?? a.accountId) === settleModalItem.accountId);
  const accCurrency = selectedAccount?.currency?.toUpperCase() || "TWD";

  const usdMatch = settleModalItem.note?.match(/USD\s*([\d,]+(?:\.\d+)?)/i);
  const rawUsdAmount = usdMatch && usdMatch[1] ? usdMatch[1].replace(/,/g, "") : null;

  const isUsdAccount = accCurrency === "USD";
  const numAmount = parseFloat(settleModalItem.amount.replace(/,/g, "")) || 0;

  return (
    <ModalDialog
      isOpen={true}
      onClose={onClose}
      disableDismiss={isPending}
      ariaLabel={`直接扣款入帳：${settleModalItem.name}`}
      backdropStyle={{ backgroundColor: "rgba(0,0,0,0.7)", zIndex: 1000 }}
    >
      <div
        className="ff3-card"
        style={{
          width: "clamp(480px, 50vw, 850px)",
          maxWidth: "95vw",
          background: "#19222d",
          border: "1px solid var(--accent)",
          boxShadow: "0 12px 36px rgba(0,0,0,0.5)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
            borderBottom: "1px solid var(--border)",
            paddingBottom: 10,
          }}
        >
          <h3 style={{ margin: 0, fontSize: 16, display: "flex", alignItems: "center", gap: 6 }}>
            <span>直接扣款入帳：{settleModalItem.name}</span>
          </h3>
          <button
            type="button"
            className="btn ghost"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onConfirm(settleModalItem);
          }}
        >
          <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 6, background: "rgba(99,102,241,0.1)", color: "#a5b4fc", fontSize: 12 }}>
            預算歸屬：<strong>{targetYear} 年 {settleModalItem.month} 月份</strong>。確認後系統將自動生成真實交易紀錄並扣減帳戶餘額。
          </div>

          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 4 }}>
              實付扣款金額 ({accCurrency === "TWD" ? "NT$" : accCurrency}) *
            </label>
            <input
              type="number"
              min="0"
              step="any"
              required
              value={settleModalItem.amount}
              onChange={(e) =>
                onChange({ ...settleModalItem, amount: e.target.value })
              }
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: 6,
                background: "rgba(255,255,255,0.06)",
                border: "1px solid var(--border)",
                color: "var(--fg)",
                fontSize: 15,
                fontWeight: 700,
              }}
              autoFocus
            />

            {isUsdAccount && rawUsdAmount && (
              <div style={{ marginTop: 6, fontSize: 12, color: "#38bdf8", display: "flex", alignItems: "center", gap: 8 }}>
                <span>預算備註原幣為 <strong>USD {rawUsdAmount}</strong></span>
                {settleModalItem.amount !== rawUsdAmount && (
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "2px 8px", fontSize: 11, border: "1px solid #38bdf8", color: "#38bdf8", borderRadius: 4 }}
                    onClick={() => onChange({ ...settleModalItem, amount: rawUsdAmount })}
                  >
                    帶入原幣 USD {rawUsdAmount}
                  </button>
                )}
              </div>
            )}

            {isUsdAccount && numAmount > 10000 && (
              <div style={{ marginTop: 6, padding: "6px 10px", borderRadius: 4, background: "rgba(239,68,68,0.15)", border: "1px solid #ef4444", color: "#fca5a5", fontSize: 12 }}>
                ● 注意：您選擇的是美金帳戶，目前扣款金額為 <strong>{settleModalItem.amount} 美金</strong>（約合台幣數百萬元）。若您是直接以台幣扣繳，請將扣款帳戶切換為台幣活存帳戶；若確為美金扣繳，請輸入美金原幣金額。
              </div>
            )}
          </div>

          <div style={{ marginBottom: 18 }}>
            <label style={{ fontSize: 12, color: "var(--muted)", display: "block", marginBottom: 4 }}>
              扣款帳戶 (銀行活存、信用卡或現金) *
            </label>
            <select
              required
              value={settleModalItem.accountId}
              onChange={(e) =>
                onChange({ ...settleModalItem, accountId: e.target.value })
              }
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: 6,
                background: "rgba(255,255,255,0.06)",
                border: "1px solid var(--border)",
                color: "var(--fg)",
                fontSize: 14,
              }}
            >
              <option value="">請選擇扣款帳戶</option>
              <AccountOptions accounts={accounts} />
            </select>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <button
              type="button"
              className="btn ghost"
              onClick={onClose}
              disabled={isPending}
            >
              取消
            </button>
            <button
              type="submit"
              className="btn"
              disabled={isPending}
              style={{
                background: isPending ? "var(--muted)" : "var(--income)",
                color: "#000",
                fontWeight: 700,
                cursor: isPending ? "not-allowed" : "pointer",
              }}
            >
              {isPending ? "入帳中..." : "確定扣款入帳"}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
