"use client";

import React from "react";
import { Amount } from "@/components/Amount";
import { getCategoryFullName } from "@/lib/categories";
import type { TransactionRow } from "@/components/TransactionList";

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface CreditTransactionRowItemProps {
  t: TransactionRow;
  categories: CategoryLike[];
  isInstallment: boolean;
  isRefunded?: boolean;
  isLastItem?: boolean;
  onOpenPicker: (target: {
    id: string;
    categoryId: string | null;
    note: string;
    tx: TransactionRow;
  }) => void;
  onEdit: (t: TransactionRow) => void;
  onDelete: (t: TransactionRow) => void;
}

export function CreditTransactionRowItem({
  t,
  categories,
  isInstallment,
  isRefunded = false,
  isLastItem = false,
  onOpenPicker,
  onEdit,
  onDelete,
}: CreditTransactionRowItemProps) {
  const categoryLabel =
    getCategoryFullName(t.categoryId, categories) !== "未分類"
      ? getCategoryFullName(t.categoryId, categories)
      : t.categoryName ?? "信用卡支出";

  const isUncat = !t.categoryId || categoryLabel === "未分類" || categoryLabel === "信用卡支出";

  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        padding: "9px 14px",
        borderBottom: isLastItem ? "none" : "1px solid rgba(255, 255, 255, 0.04)",
        transition: "background 0.15s ease",
      }}
      className="hover-row"
    >
      {/* Left: Note, category, card and statement info */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          flex: 1,
          minWidth: 0,
          marginRight: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 3,
            overflow: "hidden",
          }}
        >
          <div
            onClick={() => onEdit(t)}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 2,
              cursor: "pointer",
              overflow: "hidden",
            }}
            title={`點擊編輯交易備註：${t.note || t.statementSummary || t.accountName}`}
          >
            <div
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: "var(--fg)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {t.note || t.statementSummary || t.accountName}
            </div>
            {t.note && t.statementSummary && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--muted)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {t.statementSummary}
              </div>
            )}
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
            }}
          >
            {/* Installment Badge */}
            {isInstallment && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "rgba(168, 85, 247, 0.15)",
                  color: "#c084fc",
                  border: "1px solid rgba(168, 85, 247, 0.35)",
                  fontWeight: 600,
                }}
              >
                ○ 分期付款
              </span>
            )}

            {/* Category pill with modal picker trigger */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPicker({
                  id: t.id,
                  categoryId: t.categoryId,
                  note: t.note || t.statementSummary || t.accountName,
                  tx: t,
                });
              }}
              style={{
                fontSize: 10.5,
                padding: "2px 8px",
                borderRadius: 5,
                background: isUncat ? "rgba(239, 68, 68, 0.16)" : "rgba(99, 102, 241, 0.12)",
                color: isUncat ? "#fca5a5" : "#a5b4fc",
                border: isUncat ? "1.5px solid #ef4444" : "1px solid rgba(99, 102, 241, 0.25)",
                boxShadow: isUncat ? "0 0 8px rgba(239, 68, 68, 0.28)" : "none",
                fontWeight: isUncat ? 700 : 500,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                transition: "all 0.15s ease",
              }}
              onMouseEnter={(e) => {
                if (isUncat) {
                  e.currentTarget.style.background = "rgba(239, 68, 68, 0.28)";
                  e.currentTarget.style.borderColor = "#f87171";
                } else {
                  e.currentTarget.style.background = "rgba(99, 102, 241, 0.25)";
                  e.currentTarget.style.borderColor = "rgba(99, 102, 241, 0.5)";
                  e.currentTarget.style.color = "#fff";
                }
              }}
              onMouseLeave={(e) => {
                if (isUncat) {
                  e.currentTarget.style.background = "rgba(239, 68, 68, 0.16)";
                  e.currentTarget.style.borderColor = "#ef4444";
                } else {
                  e.currentTarget.style.background = "rgba(99, 102, 241, 0.12)";
                  e.currentTarget.style.borderColor = "rgba(99, 102, 241, 0.25)";
                  e.currentTarget.style.color = "#a5b4fc";
                }
              }}
              title="點擊修改此筆消費分類"
            >
              <span>{categoryLabel}</span>
            </button>

            {/* Card Name */}
            <span
              style={{
                fontSize: 10.5,
                padding: "1px 6px",
                borderRadius: 4,
                background: "rgba(255, 255, 255, 0.06)",
                color: "var(--muted)",
              }}
            >
              {t.accountName}
            </span>

            {/* Statement month tag if differs from swipe */}
            {t.statementMonth && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 5px",
                  borderRadius: 4,
                  background: "rgba(234, 179, 8, 0.12)",
                  color: "#facc15",
                  border: "1px solid rgba(234, 179, 8, 0.3)",
                }}
                title={`計入 ${t.statementMonth} 月帳單`}
              >
                {t.statementMonth.slice(5)}月帳單
              </span>
            )}

            {/* Refunded pair indicator */}
            {isRefunded && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "rgba(148, 163, 184, 0.16)",
                  color: "#cbd5e1",
                  border: "1px solid rgba(148, 163, 184, 0.35)",
                  fontWeight: 600,
                }}
                title="此筆刷卡與退刷已互相沖銷（淨額 $0）"
              >
                ↩ 已退刷沖銷
              </span>
            )}

            {/* Custom funding sub-account badge */}
            {t.fundingAccountName && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "rgba(245, 158, 11, 0.15)",
                  color: "#fcd34d",
                  border: "1px solid rgba(245, 158, 11, 0.35)",
                  fontWeight: 600,
                }}
                title={`資金來源覆寫：由「${t.fundingAccountName}」支應（不影響信用卡帳單對帳）`}
              >
                💰 {t.fundingAccountName}
              </span>
            )}

            {/* Linked e-invoice badge */}
            {t.einvoice && (
              <span
                style={{
                  fontSize: 10.5,
                  padding: "1px 6px",
                  borderRadius: 4,
                  background: "rgba(16, 185, 129, 0.14)",
                  color: "#34d399",
                  border: "1px solid rgba(16, 185, 129, 0.3)",
                  fontWeight: 600,
                }}
                title={`${t.einvoice.sellerName}（${t.einvoice.invoiceNumber}）：${t.einvoice.items.map((it) => `${it.name} $${it.amountTwd}`).join("、")}`}
              >
                🧾 發票 {t.einvoice.items.length} 項
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Amount & Delete Action */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <div
          style={{
            fontFamily: "monospace",
            fontSize: 14,
            fontWeight: 700,
            whiteSpace: "nowrap",
            textAlign: "right",
            textDecoration: isRefunded ? "line-through" : "none",
            opacity: isRefunded ? 0.55 : 1,
          }}
        >
          <Amount
            value={t.amountMinor}
            currency={t.currency}
            kind={
              t.type === "expense"
                ? "expense"
                : t.type === "income"
                ? "income"
                : "neutral"
            }
            signed={t.type !== "transfer"}
          />
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onEdit(t);
          }}
          style={{
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            cursor: "pointer",
            padding: "3px 6px",
            borderRadius: "4px",
            fontSize: "12px",
            color: "var(--muted)",
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "#38bdf8";
            e.currentTarget.style.background = "rgba(56, 189, 248, 0.15)";
            e.currentTarget.style.borderColor = "rgba(56, 189, 248, 0.3)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = "var(--muted)";
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.04)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
          title="編輯此筆交易明細（品名、金額、日期、帳單月份）"
        >
          編輯
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(t);
          }}
          style={{
            background: "rgba(255, 255, 255, 0.04)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
            cursor: "pointer",
            padding: "3px 6px",
            borderRadius: "4px",
            fontSize: "12px",
            color: "var(--muted)",
            transition: "all 0.15s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = "#ef4444";
            e.currentTarget.style.background = "rgba(239, 68, 68, 0.15)";
            e.currentTarget.style.borderColor = "rgba(239, 68, 68, 0.3)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = "var(--muted)";
            e.currentTarget.style.background = "rgba(255, 255, 255, 0.04)";
            e.currentTarget.style.borderColor = "rgba(255, 255, 255, 0.1)";
          }}
          title="刪除此筆交易"
        >
          刪除
        </button>
      </div>
    </div>
  );
}
