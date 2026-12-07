"use client";

import { CategoryOptions } from "@/components/CategoryOptions";
import { niceConfirm } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useState } from "react";

export function RulesManagerPanel() {
  const utils = trpc.useUtils();
  const rulesQuery = trpc.rules.list.useQuery();
  const categoriesQuery = trpc.categories.list.useQuery();

  const createRule = trpc.rules.create.useMutation({
    onSuccess: () => {
      utils.rules.list.invalidate();
      setName("");
      setPattern("");
      setNoteOverride("");
      setShowForm(false);
    },
  });
  const updateRule = trpc.rules.update.useMutation({
    onSuccess: () => utils.rules.list.invalidate(),
  });
  const deleteRule = trpc.rules.delete.useMutation({
    onSuccess: () => utils.rules.list.invalidate(),
  });
  const seedDefaults = trpc.rules.seedDefaults.useMutation({
    onSuccess: (res) => {
      utils.rules.list.invalidate();
      setStatusMsg(`已匯入 ${res.inserted} 條台灣常見商家內建規則`);
    },
  });
  const applyRules = trpc.rules.applyToExisting.useMutation({
    onSuccess: (res, vars) => {
      if (vars.dryRun) {
        setPreview(res);
      } else {
        setPreview(null);
        setStatusMsg(`已套用規則並更新 ${res.updatedCount} 筆既有交易`);
        utils.transactions.list.invalidate();
      }
    },
  });

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [pattern, setPattern] = useState("");
  const [matchType, setMatchType] = useState<"contains" | "regex">("contains");
  const [categoryId, setCategoryId] = useState("");
  const [noteOverride, setNoteOverride] = useState("");
  const [priority, setPriority] = useState("50");
  const [onlyUncategorized, setOnlyUncategorized] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    matchedCount: number;
    updatedCount: number;
    samples: Array<{
      txId: string;
      text: string;
      occurredAt: string;
      amountMinor: bigint;
      ruleName: string;
      newCategoryName: string;
    }>;
  } | null>(null);

  const cats = categoriesQuery.data ?? [];
  const rules = rulesQuery.data ?? [];

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormErr(null);
    if (!name.trim() || !pattern.trim() || !categoryId) {
      setFormErr("請填寫規則名稱、匹配關鍵字與目標分類");
      return;
    }
    createRule.mutate(
      {
        name: name.trim(),
        pattern: pattern.trim(),
        matchType,
        categoryId,
        noteOverride: noteOverride.trim() || null,
        priority: Number(priority) || 100,
      },
      {
        onError: (err) => setFormErr(err.message),
      },
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>自動分類規則引擎</h3>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              匯入信用卡帳單時會優先依「優先序（數字越小越優先）」匹配你的自訂規則，支援逗號多關鍵字與正規表示式 (Regex)。
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn ghost"
              disabled={seedDefaults.isPending}
              onClick={() => seedDefaults.mutate()}
            >
              {seedDefaults.isPending ? "匯入中…" : "匯入台灣內建商家規則"}
            </button>
            <button type="button" className="btn" onClick={() => setShowForm((v) => !v)}>
              {showForm ? "收起表單" : "+ 新增規則"}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div
            style={{
              padding: "8px 12px",
              borderRadius: 8,
              background: "rgba(34,197,94,0.12)",
              border: "1px solid rgba(34,197,94,0.3)",
              color: "#4ade80",
              fontSize: 13,
              marginBottom: 12,
            }}
          >
            ● {statusMsg}
          </div>
        )}

        {showForm && (
          <form
            onSubmit={onSubmit}
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
              gap: 10,
              padding: 14,
              borderRadius: 10,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border)",
              marginBottom: 14,
            }}
          >
            <label style={{ margin: 0 }}>
              規則名稱
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 外送餐飲" required />
            </label>
            <label style={{ margin: 0 }}>
              匹配方式
              <select value={matchType} onChange={(e) => setMatchType(e.target.value as "contains" | "regex")}>
                <option value="contains">包含關鍵字（逗號分隔）</option>
                <option value="regex">正規表示式 (Regex)</option>
              </select>
            </label>
            <label style={{ margin: 0, gridColumn: "span 2" }}>
              關鍵字或 Regex
              <input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder={matchType === "contains" ? "ubereats, foodpanda, 優食台灣" : "^GOOGLE\\s+ONE|YOUTUBE"}
                required
              />
            </label>
            <label style={{ margin: 0 }}>
              套用分類
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
                <option value="">選擇支出分類…</option>
                <CategoryOptions categories={cats} kind="expense" />
              </select>
            </label>
            <label style={{ margin: 0 }}>
              自動填寫備註（選填）
              <input
                value={noteOverride}
                onChange={(e) => setNoteOverride(e.target.value)}
                placeholder="留空則保留原備註"
              />
            </label>
            <label style={{ margin: 0 }}>
              優先序（小優先）
              <input type="number" min={1} max={9999} value={priority} onChange={(e) => setPriority(e.target.value)} />
            </label>
            <div style={{ display: "flex", alignItems: "flex-end" }}>
              <button type="submit" className="btn" disabled={createRule.isPending} style={{ width: "100%" }}>
                {createRule.isPending ? "儲存中…" : "建立規則"}
              </button>
            </div>
            {formErr && <div className="error" style={{ gridColumn: "1 / -1" }}>{formErr}</div>}
          </form>
        )}

        {/* Dry-run & Apply bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
            padding: "10px 12px",
            borderRadius: 8,
            background: "rgba(56, 189, 248, 0.06)",
            border: "1px solid rgba(56, 189, 248, 0.2)",
            marginBottom: 14,
          }}
        >
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, margin: 0, fontSize: 13 }}>
            <input
              type="checkbox"
              checked={onlyUncategorized}
              onChange={(e) => setOnlyUncategorized(e.target.checked)}
              style={{ width: "auto" }}
            />
            僅套用於「目前未分類」的支出交易
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn ghost"
              disabled={applyRules.isPending || rules.length === 0}
              onClick={() => applyRules.mutate({ dryRun: true, onlyUncategorized })}
            >
 試跑預覽
            </button>
            <button
              type="button"
              className="btn"
              disabled={applyRules.isPending || rules.length === 0}
              onClick={async () => {
                const ok = await niceConfirm("套用分類規則", "確定套用所有啟用規則更新既有交易？");
                if (ok) {
                  applyRules.mutate({ dryRun: false, onlyUncategorized });
                }
              }}
            >
              套用至歷史交易
            </button>
          </div>
        </div>

        {preview && (
          <div
            style={{
              padding: 12,
              borderRadius: 8,
              background: "rgba(255,255,255,0.03)",
              border: "1px solid var(--border)",
              marginBottom: 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <strong>試跑結果：將匹配並更新 {preview.matchedCount} 筆交易</strong>
              <button type="button" className="btn ghost" style={{ padding: "3px 8px", fontSize: 12 }} onClick={() => setPreview(null)}>
                關閉
              </button>
            </div>
            {preview.samples.length === 0 ? (
              <div className="muted" style={{ fontSize: 12 }}>目前沒有需要變更分類的交易。</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                {preview.samples.map((s) => (
                  <div key={s.txId} style={{ display: "flex", justifyContent: "space-between", fontSize: 12, gap: 8 }}>
                    <span>
                      <span className="muted">{s.occurredAt}</span> · {s.text}
                    </span>
                    <span style={{ whiteSpace: "nowrap" }}>
                      <span className="badge">{s.ruleName}</span> → <strong>{s.newCategoryName}</strong> ({fmt(s.amountMinor, "TWD")})
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {rulesQuery.isLoading ? (
          <div className="muted" style={{ fontSize: 13 }}>載入規則中…</div>
        ) : rules.length === 0 ? (
          <div className="muted" style={{ fontSize: 13, padding: "8px 0" }}>
            尚未建立自訂規則。可點上方「匯入台灣內建商家規則」快速開始，或手動新增個人專屬規則。
          </div>
        ) : (
          <div className="list">
            {rules.map((r) => (
              <div className="row" key={r.id} style={{ opacity: r.enabled ? 1 : 0.55 }}>
                <div className="meta" style={{ minWidth: 0 }}>
                  <span className="primary">
                    <span className="badge muted-badge" style={{ marginRight: 6 }}>#{r.priority}</span>
                    {r.name}
                    <span className="badge" style={{ marginLeft: 6 }}>{r.matchType === "regex" ? "Regex" : "關鍵字"}</span>
                    <span className="badge income" style={{ marginLeft: 6 }}>→ {r.categoryName ?? "未知分類"}</span>
                  </span>
                  <span className="secondary" style={{ wordBreak: "break-all" }}>
                    {r.pattern}
                    {r.noteOverride ? ` · 自動備註：${r.noteOverride}` : ""}
                  </span>
                </div>
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 8px", fontSize: 12 }}
                    onClick={() => updateRule.mutate({ id: r.id, enabled: !r.enabled })}
                  >
                    {r.enabled ? "停用" : "啟用"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ padding: "4px 8px", fontSize: 12, color: "var(--expense)" }}
                    onClick={async () => {
                      const ok = await niceConfirm("刪除分類規則", `確定刪除規則「${r.name}」？`, "danger");
                      if (ok) {
                        deleteRule.mutate({ id: r.id });
                      }
                    }}
                  >
                    刪除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
