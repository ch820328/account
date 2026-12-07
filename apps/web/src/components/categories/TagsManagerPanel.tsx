"use client";

import { niceConfirm } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

const PRESET_COLORS = ["#38bdf8", "#a855f7", "#22c55e", "#f59e0b", "#ef4444", "#ec4899", "#14b8a6"];

export function TagsManagerPanel() {
  const utils = trpc.useUtils();
  const tagsQuery = trpc.tags.list.useQuery();
  const createTag = trpc.tags.create.useMutation({
    onSuccess: () => {
      utils.tags.list.invalidate();
      setName("");
    },
  });
  const deleteTag = trpc.tags.delete.useMutation({
    onSuccess: () => utils.tags.list.invalidate(),
  });

  const [name, setName] = useState("");
  const [color, setColor] = useState(PRESET_COLORS[0]!);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    createTag.mutate({ name: name.trim(), color });
  }

  const rows = tagsQuery.data ?? [];

  return (
    <div className="card">
      <h3 style={{ marginTop: 0, marginBottom: 4 }}>標籤與專案管理 (Tags)</h3>
      <div className="muted" style={{ fontSize: 12, marginBottom: 14 }}>
        跨分類追蹤旅遊（例如 #2026東京）、裝潢專案或公司代墊報帳，並可在交易頁依標籤篩選與批次套用。
      </div>

      <form
        onSubmit={onSubmit}
        style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 16 }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="輸入新標籤名稱（如：2026日本行、可報帳）"
          style={{ flex: "1 1 220px", maxWidth: 320 }}
          required
        />
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          {PRESET_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              aria-label={c}
              style={{
                width: 22,
                height: 22,
                borderRadius: "50%",
                background: c,
                border: color === c ? "2px solid #fff" : "2px solid transparent",
                cursor: "pointer",
              }}
            />
          ))}
        </div>
        <button type="submit" className="btn" disabled={createTag.isPending}>
          {createTag.isPending ? "建立中…" : "+ 建立標籤"}
        </button>
      </form>

      {tagsQuery.isLoading ? (
        <div className="muted" style={{ fontSize: 13 }}>載入中…</div>
      ) : rows.length === 0 ? (
        <div className="muted" style={{ fontSize: 13 }}>尚無任何標籤。</div>
      ) : (
        <div className="list">
          {rows.map((t) => (
            <div className="row" key={t.id}>
              <div className="meta">
                <span className="primary" style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <span
                    style={{
                      display: "inline-block",
                      padding: "2px 10px",
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 600,
                      background: `${t.color}22`,
                      color: t.color,
                      border: `1px solid ${t.color}55`,
                    }}
                  >
                    #{t.name}
                  </span>
                </span>
                <span className="secondary">
                  {t.txCount} 筆交易 · 累計 {fmt(t.totalMinor, "TWD")}
                </span>
              </div>
              <button
                type="button"
                className="btn ghost"
                style={{ padding: "4px 8px", fontSize: 12, color: "var(--expense)" }}
                onClick={async () => {
                  const ok = await niceConfirm("刪除標籤", `確定刪除標籤 #${t.name}？（不會刪除交易本身）`, "danger");
                  if (ok) {
                    deleteTag.mutate({ id: t.id });
                  }
                }}
              >
                刪除
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
