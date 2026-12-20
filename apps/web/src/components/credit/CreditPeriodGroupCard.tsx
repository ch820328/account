"use client";

import React from "react";
import { Amount } from "@/components/Amount";
import type { TransactionRow } from "@/components/TransactionList";
import type { PeriodGroup } from "@acc/core/credit-grouping";
import { CreditDayGroupCard } from "./CreditDayGroupCard";

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface CreditPeriodGroupCardProps {
  period: PeriodGroup<TransactionRow>;
  isExpanded: boolean;
  onToggle: () => void;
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

export function CreditPeriodGroupCard({
  period,
  isExpanded,
  onToggle,
  categories,
  refundedTxIds,
  onOpenPicker,
  onEdit,
  onDelete,
}: CreditPeriodGroupCardProps) {
  const hasItems = period.itemCount > 0;

  return (
    <div
      style={{
        background: "rgba(255, 255, 255, 0.015)",
        border: `1px solid ${hasItems ? period.badgeBorder : "rgba(255, 255, 255, 0.07)"}`,
        borderRadius: 10,
        overflow: "hidden",
        transition: "border 0.15s ease",
      }}
    >
      {/* Level 1: Period Group Header */}
      <div
        onClick={onToggle}
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "9px 16px",
          background: hasItems
            ? `linear-gradient(90deg, ${period.badgeBg} 0%, rgba(255, 255, 255, 0.02) 100%)`
            : "rgba(255, 255, 255, 0.02)",
          cursor: "pointer",
          userSelect: "none",
          borderBottom: isExpanded ? `1px solid ${period.badgeBorder}` : "none",
        }}
        title="點擊可展開或收合此區間"
      >
        {/* Left: Chevron, Icon, Title, SubTitle, Count */}
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            style={{
              fontSize: 12,
              color: period.badgeColor,
              transform: isExpanded ? "rotate(90deg)" : "rotate(0deg)",
              transition: "transform 0.15s ease",
              display: "inline-block",
            }}
          >
            ▶
          </span>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 14 }}>{period.icon}</span>
            <span
              style={{
                fontWeight: 700,
                fontSize: 13.5,
                color: hasItems ? period.badgeColor : "var(--muted)",
                letterSpacing: "0.3px",
              }}
            >
              {period.title}
            </span>
            <span
              style={{
                fontSize: 12,
                color: hasItems ? "var(--fg)" : "var(--muted)",
                fontWeight: 600,
                opacity: 0.9,
              }}
            >
              ({period.subTitle})
            </span>
          </div>

          <span
            style={{
              fontSize: 11,
              padding: "1px 7px",
              borderRadius: 10,
              background: hasItems ? period.badgeBg : "rgba(255, 255, 255, 0.05)",
              color: hasItems ? period.badgeColor : "var(--muted)",
              fontWeight: 600,
              border: `1px solid ${hasItems ? period.badgeBorder : "rgba(255, 255, 255, 0.08)"}`,
            }}
          >
            {period.itemCount} 筆
          </span>
        </div>

        {/* Right: Period Subtotal */}
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
          <span style={{ color: "var(--muted)", fontSize: 11.5 }}>
            {period.isInstallment ? "分期合計:" : "區間合計:"}
          </span>
          <span
            style={{
              fontFamily: "monospace",
              fontWeight: 700,
              fontSize: 13.5,
              color: hasItems ? "var(--expense)" : "var(--muted)",
            }}
          >
            {hasItems ? (
              <Amount
                value={period.totalMinor}
                currency={period.currency}
                kind="expense"
                signed={true}
              />
            ) : (
              "$0"
            )}
          </span>
        </div>
      </div>

      {/* Level 2: Expanded Content (Day Groups) */}
      {isExpanded && (
        <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
          {period.dayGroups.map((group) => (
            <CreditDayGroupCard
              key={group.dateKey}
              group={group}
              badgeColor={period.badgeColor}
              categories={categories}
              refundedTxIds={refundedTxIds}
              onOpenPicker={onOpenPicker}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}
