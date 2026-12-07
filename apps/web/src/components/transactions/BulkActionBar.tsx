"use client";

import { CategoryOptions } from "@/components/CategoryOptions";
import { niceConfirm } from "@/lib/confirm";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

export function ExportDataButtons({ month, type }: { month?: string; type?: "income" | "expense" | "transfer" }) {
  const exportMut = trpc.transactions.exportData.useMutation();

  async function download(format: "csv" | "json") {
    const res = await exportMut.mutateAsync({
      month: month || undefined,
      type: type || undefined,
    });
    const content = format === "csv" ? res.csv : res.json;
    const mime = format === "csv" ? "text/csv;charset=utf-8;" : "application/json;charset=utf-8;";
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = month || new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `accounting-transactions-${stamp}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ display: "inline-flex", gap: 6 }}>
      <button
        type="button"
        className="btn ghost"
        style={{ fontSize: 12, padding: "6px 10px" }}
        disabled={exportMut.isPending}
        onClick={() => download("csv")}
        title="匯出 UTF-8 BOM CSV（Excel 可直接開啟）"
      >
        ⬇️ 匯出 CSV
      </button>
      <button
        type="button"
        className="btn ghost"
        style={{ fontSize: 12, padding: "6px 10px" }}
        disabled={exportMut.isPending}
        onClick={() => download("json")}
        title="匯出完整 JSON 備份"
      >
        ⬇️ JSON
      </button>
    </div>
  );
}

export function BulkActionBar({
  selectedIds,
  onClear,
  onDone,
}: {
  selectedIds: string[];
  onClear: () => void;
  onDone: () => void;
}) {
  const categoriesQuery = trpc.categories.list.useQuery();
  const tagsQuery = trpc.tags.list.useQuery();
  const batchUpdate = trpc.transactions.batchUpdate.useMutation({
    onSuccess: () => {
      onClear();
      onDone();
    },
  });
  const batchDelete = trpc.transactions.batchDelete.useMutation({
    onSuccess: () => {
      onClear();
      onDone();
    },
  });

  const [categoryId, setCategoryId] = useState("");
  const [tagId, setTagId] = useState("");

  if (selectedIds.length === 0) return null;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        padding: "10px 14px",
        borderRadius: 10,
        background: "rgba(37, 99, 235, 0.16)",
        border: "1px solid rgba(59, 130, 246, 0.45)",
        marginBottom: 12,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: 13 }}>
        已選取 {selectedIds.length} 筆交易
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          style={{ width: "auto", minWidth: 160, fontSize: 12 }}
        >
          <option value="">批次改分類…</option>
          <CategoryOptions categories={categoriesQuery.data ?? []} kind="expense" />
        </select>
        <button
          type="button"
          className="btn"
          style={{ fontSize: 12, padding: "6px 10px" }}
          disabled={!categoryId || batchUpdate.isPending}
          onClick={() => batchUpdate.mutate({ ids: selectedIds, categoryId })}
        >
          套用分類
        </button>

        {(tagsQuery.data?.length ?? 0) > 0 && (
          <>
            <select
              value={tagId}
              onChange={(e) => setTagId(e.target.value)}
              style={{ width: "auto", minWidth: 130, fontSize: 12 }}
            >
              <option value="">批次加標籤…</option>
              {tagsQuery.data!.map((t) => (
                <option key={t.id} value={t.id}>
                  #{t.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn ghost"
              style={{ fontSize: 12, padding: "6px 10px" }}
              disabled={!tagId || batchUpdate.isPending}
              onClick={() => batchUpdate.mutate({ ids: selectedIds, addTagId: tagId })}
            >
              套用標籤
            </button>
          </>
        )}

        <button
          type="button"
          className="btn ghost"
          style={{ fontSize: 12, padding: "6px 10px", color: "var(--expense)" }}
          disabled={batchDelete.isPending}
          onClick={async () => {
            const ok = await niceConfirm(
              "批次刪除交易",
              `確定將所選 ${selectedIds.length} 筆交易移至回收桶？（可在設定頁還原）`,
              "danger",
            );
            if (ok) {
              batchDelete.mutate({ ids: selectedIds });
            }
          }}
        >
          批次刪除
        </button>
        <button type="button" className="btn ghost" style={{ fontSize: 12, padding: "6px 10px" }} onClick={onClear}>
          取消選取
        </button>
      </div>
    </div>
  );
}
