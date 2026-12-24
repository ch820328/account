"use client";

import { CategoryOptions } from "@/components/CategoryOptions";
import { fmt, minorToDecimalInput } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { currencyExponent } from "@acc/money";
import { useEffect, useState } from "react";

interface SplitLineDraft {
  categoryId: string;
  amount: string;
  note: string;
}

export function SplitAndTagModal({
  transactionId,
  title,
  amountMinor,
  currency,
  onClose,
}: {
  transactionId: string;
  title: string;
  amountMinor: bigint;
  currency: string;
  onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const categoriesQuery = trpc.categories.list.useQuery();
  const allTagsQuery = trpc.tags.list.useQuery();
  const txTagsQuery = trpc.tags.forTransaction.useQuery({ transactionId });
  const splitsQuery = trpc.transactions.getSplits.useQuery({ transactionId });

  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [newTagName, setNewTagName] = useState("");
  const [lines, setLines] = useState<SplitLineDraft[]>([]);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (txTagsQuery.data) {
      setSelectedTagIds(txTagsQuery.data.map((t) => t.id));
    }
  }, [txTagsQuery.data]);

  useEffect(() => {
    if (splitsQuery.data) {
      if (splitsQuery.data.splits.length > 0) {
        setLines(
          splitsQuery.data.splits.map((s) => ({
            categoryId: s.categoryId ?? "",
            amount: minorToDecimalInput(s.amountMinor, currency),
            note: s.note ?? "",
          })),
        );
      } else {
        setLines([]);
      }
    }
  }, [splitsQuery.data]);

  const createTag = trpc.tags.create.useMutation({
    onSuccess: (created) => {
      utils.tags.list.invalidate();
      if (created) {
        setSelectedTagIds((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      }
      setNewTagName("");
    },
  });
  const saveTags = trpc.tags.setForTransaction.useMutation();
  const saveSplits = trpc.transactions.setSplits.useMutation();

  const exp = currencyExponent(currency);
  const divisor = 10 ** exp;
  const totalMajor = Number(amountMinor) / divisor;
  const splitSum = lines.reduce((s, l) => s + (parseFloat(l.amount) || 0), 0);
  const remaining = Math.round((totalMajor - splitSum) * divisor) / divisor;

  async function handleSaveAll() {
    setErr(null);
    try {
      await saveTags.mutateAsync({ transactionId, tagIds: selectedTagIds });
      if (lines.length > 0) {
        await saveSplits.mutateAsync({
          transactionId,
          splits: lines.map((l) => ({
            categoryId: l.categoryId || null,
            amount: l.amount.trim(),
            note: l.note.trim() || null,
          })),
        });
      } else {
        await saveSplits.mutateAsync({ transactionId, splits: [] });
      }
      await Promise.all([
        utils.transactions.invalidate(),
        utils.tags.list.invalidate(),
      ]);
      onClose();
    } catch (e) {
      setErr((e as Error).message || "儲存失敗");
    }
  }

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1300,
        background: "rgba(0,0,0,0.65)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{ width: "100%", maxWidth: 780, maxHeight: "90vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>標籤與單筆拆帳</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {title} · 原金額 {fmt(amountMinor, currency)}
            </div>
          </div>
          <button type="button" className="btn ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        {/* Tags section */}
        <div style={{ marginBottom: 18 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>標籤 (#Tags)</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
            {(allTagsQuery.data ?? []).map((t) => {
              const active = selectedTagIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    setSelectedTagIds((prev) =>
                      prev.includes(t.id) ? prev.filter((id) => id !== t.id) : [...prev, t.id],
                    )
                  }
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: 12,
                    cursor: "pointer",
                    border: `1px solid ${active ? t.color : "var(--border)"}`,
                    background: active ? `${t.color}28` : "transparent",
                    color: active ? t.color : "var(--muted)",
                  }}
                >
                  {active ? "✓ " : ""}#{t.name}
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="快速建立新標籤…"
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn ghost"
              disabled={!newTagName.trim() || createTag.isPending}
              onClick={() => createTag.mutate({ name: newTagName.trim() })}
            >
              + 建立
            </button>
          </div>
        </div>

        {/* Splits section */}
        <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>單筆多分類拆帳 (Split Transaction)</div>
              <div className="muted" style={{ fontSize: 11 }}>
                保留原帳單摘要不影響 CSV 去重，報表自動按拆帳子分類計入
              </div>
            </div>
            {lines.length === 0 ? (
              <button
                type="button"
                className="btn ghost"
                style={{ fontSize: 12 }}
                onClick={() =>
                  setLines([
                    { categoryId: "", amount: String(Math.round(totalMajor / 2)), note: "" },
                    { categoryId: "", amount: String(totalMajor - Math.round(totalMajor / 2)), note: "" },
                  ])
                }
              >
                + 啟用拆帳
              </button>
            ) : (
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontSize: 12 }}
                  onClick={() => setLines((prev) => [...prev, { categoryId: "", amount: String(Math.max(0, remaining)), note: "" }])}
                >
                  + 加一列
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  style={{ fontSize: 12, color: "var(--expense)" }}
                  onClick={() => setLines([])}
                >
                  清除拆帳
                </button>
              </div>
            )}
          </div>

          {lines.length > 0 && (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {lines.map((line, idx) => (
                  <div key={idx} style={{ display: "grid", gridTemplateColumns: "1.4fr 0.9fr 1.2fr auto", gap: 6, alignItems: "center" }}>
                    <select
                      value={line.categoryId}
                      onChange={(e) =>
                        setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, categoryId: e.target.value } : l)))
                      }
                    >
                      <option value="">選擇分類…</option>
                      <CategoryOptions categories={categoriesQuery.data ?? []} kind="expense" />
                    </select>
                    <input
                      value={line.amount}
                      onChange={(e) =>
                        setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, amount: e.target.value } : l)))
                      }
                      placeholder="金額"
                    />
                    <input
                      value={line.note}
                      onChange={(e) =>
                        setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, note: e.target.value } : l)))
                      }
                      placeholder="子項目備註"
                    />
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ padding: "4px 8px", fontSize: 12 }}
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
              <div
                style={{
                  marginTop: 10,
                  fontSize: 12,
                  color: Math.abs(remaining) < 0.001 ? "var(--income)" : "var(--expense)",
                  fontWeight: 600,
                }}
              >
                {Math.abs(remaining) < 0.001
                  ? "● 拆帳金額總和完全相符"
                  : `● 尚餘未分配差額：${remaining > 0 ? "+" : ""}${remaining} ${currency}`}
              </div>
            </>
          )}
        </div>

        {err && <div className="error" style={{ marginTop: 10 }}>{err}</div>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="btn"
            disabled={saveTags.isPending || saveSplits.isPending}
            onClick={handleSaveAll}
          >
            {saveTags.isPending || saveSplits.isPending ? "儲存中…" : "儲存標籤與拆帳"}
          </button>
        </div>
      </div>
    </div>
  );
}
