"use client";

import React from "react";
import { Amount } from "@/components/Amount";
import type { TransactionRow } from "@/components/TransactionList";
import { formatDayHeader, isInstallmentTx, type DayGroup } from "@acc/core/credit-grouping";
import { CreditTransactionRowItem } from "./CreditTransactionRowItem";

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface CreditDayGroupCardProps {
  group: DayGroup<TransactionRow>;
  badgeColor: string;
  categories: CategoryLike[];
  refundedTxIds?: Set<string>;
  onOpenPicker: (target: {
    id: string;
    categoryId: string | null;
    note: string;
    tx: TransactionRow;
  }) => void;
  onEdit: (t: TransactionRow) => void;
  onDelete: (t: TransactionRow) => void;
}

export function CreditDayGroupCard({
  group,
  badgeColor,
  categories,
  refundedTxIds,
  onOpenPicker,
  onEdit,
  onDelete,
}: CreditDayGroupCardProps) {
  const { title, weekday } = formatDayHeader(group.dateKey);

  return (
    <div
      style={{
        background: "rgba(255, 255, 255, 0.02)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      {/* Single-Day Group Header */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "7px 14px",
          background: "rgba(255, 255, 255, 0.05)",
          borderBottom: "1px solid var(--border)",
          fontSize: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
          <span style={{ color: badgeColor }}>●</span>
          <span style={{ color: "var(--fg)", letterSpacing: "0.3px" }}>{title}</span>
          <span style={{ color: "var(--muted)", fontWeight: 500, fontSize: 11 }}>
            ({weekday})
          </span>
          <span
            style={{
              background: "rgba(255, 255, 255, 0.08)",
              padding: "1px 6px",
              borderRadius: 10,
              fontSize: 11,
              color: "var(--muted)",
              fontWeight: 400,
            }}
          >
            {group.items.length} 筆
          </span>
        </div>

        {/* Day Subtotal */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <span style={{ color: "var(--muted)" }}>當日合計:</span>
          <span
            style={{
              fontFamily: "monospace",
              fontWeight: 700,
              color: "var(--expense)",
            }}
          >
            <Amount
              value={group.totalMinor}
              currency={group.currency}
              kind="expense"
              signed={true}
            />
          </span>
        </div>
      </div>

      {/* Transaction Items for this Day */}
      <div style={{ display: "flex", flexDirection: "column" }}>
        {group.items.map((t, index) => {
          const isInst = isInstallmentTx(t);
          return (
            <CreditTransactionRowItem
              key={t.id}
              t={t}
              categories={categories}
              isInstallment={isInst}
              isRefunded={refundedTxIds?.has(t.id) ?? false}
              isLastItem={index === group.items.length - 1}
              onOpenPicker={onOpenPicker}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          );
        })}
      </div>
    </div>
  );
}
