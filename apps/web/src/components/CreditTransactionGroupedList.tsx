"use client";

import { useMemo, useState } from "react";
import { SkeletonList } from "@/components/Skeleton";
import { ZeroState } from "@/components/ZeroState";
import type { TransactionRow } from "@/components/TransactionList";
import { trpc } from "@/lib/trpc";
import { niceConfirm, niceToast } from "@/lib/confirm";
import { CategoryPickerModal } from "@/components/CategoryPickerModal";
import { groupCreditTransactions } from "@acc/core/credit-grouping";
import { partitionRefundedCreditPairs } from "@/lib/credit-refunds";
import { CreditPeriodGroupCard } from "@/components/credit/CreditPeriodGroupCard";
import { EditCreditTransactionModal } from "@/components/credit/EditCreditTransactionModal";

interface CategoryLike {
  id: string;
  name: string;
  kind?: string;
  parentId?: string | null;
}

interface CreditTransactionGroupedListProps {
  data: TransactionRow[] | undefined;
  loading: boolean;
  categories?: CategoryLike[];
  onManualAdd?: () => void;
  onImportCsv?: () => void;
}

export function CreditTransactionGroupedList({
  data,
  loading,
  categories = [],
  onManualAdd,
  onImportCsv,
}: CreditTransactionGroupedListProps) {
  const rawRows: TransactionRow[] = useMemo(
    () =>
      Array.isArray(data)
        ? data
        : ((data as unknown as { items?: TransactionRow[] })?.items || []),
    [data],
  );
  const rows = useMemo(
    () => rawRows.filter((r) => r.type !== "transfer"),
    [rawRows],
  );

  // Identify matched charge + refund pairs; hidden by default to keep list clean
  const { refundedTxIds, refundedPairCount } = useMemo(() => {
    const { refundedExpenseIds, matchedRefundIds, refundedPairs } =
      partitionRefundedCreditPairs(rows);
    return {
      refundedTxIds: new Set<string>([...refundedExpenseIds, ...matchedRefundIds]),
      refundedPairCount: refundedPairs.length,
    };
  }, [rows]);

  const [showRefunded, setShowRefunded] = useState(false);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc");
  const [expandedPeriods, setExpandedPeriods] = useState<Record<string, boolean>>({});

  const visibleRows = useMemo(
    () => (showRefunded ? rows : rows.filter((r) => !refundedTxIds.has(r.id))),
    [rows, refundedTxIds, showRefunded],
  );

  const utils = trpc.useUtils();
  const [pickerTarget, setPickerTarget] = useState<{
    id: string;
    categoryId: string | null;
    note: string;
    tx: TransactionRow;
  } | null>(null);

  const [editingTx, setEditingTx] = useState<TransactionRow | null>(null);

  const categoriesQuery = trpc.categories.list.useQuery(undefined, {
    enabled: !categories || categories.length === 0,
  });
  const allCategories = categories && categories.length > 0 ? categories : (categoriesQuery.data ?? []);

  const updateMutation = trpc.transactions.update.useMutation({
    onSuccess: () => {
      utils.transactions.invalidate();
      utils.categories.invalidate();
    },
  });

  const handleUpdateCategory = async (t: TransactionRow, newCategoryId: string | null) => {
    if (t.categoryId === newCategoryId) return;
    try {
      await updateMutation.mutateAsync({
        id: t.id,
        categoryId: newCategoryId,
      });
    } catch (err) {
      void niceToast((err as Error).message || "修改分類失敗", "error");
    }
  };

  const deleteMutation = trpc.transactions.delete.useMutation({
    onSuccess: () => {
      utils.transactions.invalidate();
      utils.accounts.invalidate();
      utils.categories.invalidate();
    },
  });

  const handleDelete = async (t: TransactionRow) => {
    const ok = await niceConfirm(
      "刪除交易",
      `確定要刪除「${t.note || t.accountName}」這筆交易嗎？\n金額：-$${(Number(t.amountMinor) / 100).toLocaleString()}`,
      "danger"
    );
    if (!ok) return;
    try {
      await deleteMutation.mutateAsync({ id: t.id });
    } catch (err) {
      void niceToast((err as Error).message || "刪除失敗", "error");
    }
  };

  // Group visible transactions into installment group and decade periods
  const { periodGroups, hasInstallments } = useMemo(() => {
    return groupCreditTransactions(visibleRows, sortDirection);
  }, [visibleRows, sortDirection]);

  if (loading) return <SkeletonList rows={6} />;

  if (!rows || rows.length === 0) {
    return (
      <ZeroState
        icon="○"
        title="尚無信用卡交易紀錄"
        description="您可以手動記錄單筆刷卡或分期，也可以匯入中信或各家信用卡對帳單 CSV。"
        actionText="＋ 手動新增交易"
        onActionClick={onManualAdd}
        secondaryActionText="匯入 CSV"
        onSecondaryActionClick={onImportCsv}
        secondaryActionHref={!onImportCsv ? "/transactions" : undefined}
      />
    );
  }

  const togglePeriod = (id: string) => {
    setExpandedPeriods((prev) => ({
      ...prev,
      [id]: !prev[id],
    }));
  };

  const hasAnyExpanded = Object.values(expandedPeriods).some(Boolean);

  const toggleAllPeriods = () => {
    if (hasAnyExpanded) {
      setExpandedPeriods({});
    } else {
      const allOpen: Record<string, boolean> = {};
      periodGroups.forEach((g) => {
        allOpen[g.id] = true;
      });
      setExpandedPeriods(allOpen);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Group View Sub-Header / Sort & Collapse Controls */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "4px 6px",
          fontSize: 12,
          color: "var(--muted)",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span>區間分群檢視：</span>
          {hasInstallments && (
            <>
              <span style={{ color: "#c084fc", fontWeight: 600 }}>● 分期</span>
              <span style={{ opacity: 0.4 }}>•</span>
            </>
          )}
          <span style={{ color: "#818cf8", fontWeight: 600 }}>上旬 (1~10)</span>
          <span style={{ opacity: 0.4 }}>•</span>
          <span style={{ color: "#38bdf8", fontWeight: 600 }}>中旬 (11~20)</span>
          <span style={{ opacity: 0.4 }}>•</span>
          <span style={{ color: "#f472b6", fontWeight: 600 }}>下旬 (21~底)</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {refundedPairCount > 0 && (
            <button
              type="button"
              onClick={() => setShowRefunded((prev) => !prev)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "3px 8px",
                borderRadius: 5,
                background: showRefunded ? "rgba(148, 163, 184, 0.2)" : "rgba(255, 255, 255, 0.04)",
                border: "1px solid rgba(148, 163, 184, 0.25)",
                color: showRefunded ? "#e2e8f0" : "var(--muted)",
                cursor: "pointer",
                fontSize: 11,
              }}
              title="切換是否顯示已退刷互相沖銷的紀錄"
            >
              {showRefunded ? `隱藏退刷 (${refundedPairCount})` : `已隱藏 ${refundedPairCount} 組退刷`}
            </button>
          )}
          <button
            type="button"
            onClick={toggleAllPeriods}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 5,
              background: "rgba(255, 255, 255, 0.05)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              color: "var(--fg)",
              cursor: "pointer",
              fontSize: 11.5,
            }}
            title="全部展開或收合"
          >
            <span>{hasAnyExpanded ? "全部折疊" : "全部展開"}</span>
          </button>

          <button
            type="button"
            onClick={() => setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"))}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "3px 8px",
              borderRadius: 5,
              background: "rgba(255, 255, 255, 0.05)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              color: "var(--fg)",
              cursor: "pointer",
              fontSize: 11.5,
            }}
            title="切換群組排序方向"
          >
            <span>順序:</span>
            <span style={{ fontWeight: 700, color: "#fbbf24" }}>
              {sortDirection === "asc" ? "舊 ➔ 新 (時間正序)" : "新 ➔ 舊 (時間倒序)"}
            </span>
            <span style={{ fontSize: 10 }}>⇅</span>
          </button>
        </div>
      </div>

      {/* Render Period Groups (分期 group at top, then decade groups like 8/21~31, 9/1~10) */}
      {periodGroups.map((period) => (
        <CreditPeriodGroupCard
          key={period.id}
          period={period}
          isExpanded={Boolean(expandedPeriods[period.id])}
          onToggle={() => togglePeriod(period.id)}
          categories={allCategories}
          refundedTxIds={refundedTxIds}
          onOpenPicker={setPickerTarget}
          onEdit={setEditingTx}
          onDelete={handleDelete}
        />
      ))}

      {/* Cascading Two-Column Category Picker Modal */}
      <CategoryPickerModal
        isOpen={!!pickerTarget}
        onClose={() => setPickerTarget(null)}
        categories={allCategories}
        currentCategoryId={pickerTarget?.categoryId}
        transactionNote={pickerTarget?.note}
        kind="expense"
        onSelect={async (newCatId) => {
          if (pickerTarget && newCatId !== pickerTarget.categoryId) {
            await handleUpdateCategory(pickerTarget.tx, newCatId || null);
          }
        }}
      />

      {/* Full Transaction Edit Modal */}
      <EditCreditTransactionModal
        open={!!editingTx}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
        categories={allCategories}
      />
    </div>
  );
}
