"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { TopBar } from "@/components/TopBar";
import { SkeletonAuditPage, SkeletonList } from "@/components/Skeleton";
import { EditTransactionModal } from "@/components/credit/EditCreditTransactionModal";
import type { TransactionRow } from "@/components/TransactionList";
import { useSession } from "@/lib/auth-client";
import { trpc } from "@/lib/trpc";
import { fmt } from "@/lib/format";
import { transactionSourceLabel } from "@/lib/labels";
import { niceConfirm } from "@/lib/confirm";

const DISMISSED_STORAGE_PREFIX = "acc_audit_dismissed_v1_";

function formatDate(d: Date | string): string {
  const dt = new Date(d);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}

function accountIcon(type: string): string {
  if (type === "credit") return "💳";
  if (type === "cash") return "💵";
  if (type === "investment") return "📈";
  return "🏦";
}

export default function AuditPage() {
  const { data: session, isPending } = useSession();
  const router = useRouter();
  const utils = trpc.useUtils();

  const [windowDays, setWindowDays] = useState<number>(30);
  const [riskFilter, setRiskFilter] = useState<"all" | "cross" | "tight">("all");
  const [hideForeignFees, setHideForeignFees] = useState<boolean>(false);
  const [hideInstallments, setHideInstallments] = useState<boolean>(false);
  const [showDismissed, setShowDismissed] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [dismissedKeys, setDismissedKeys] = useState<Set<string>>(new Set());
  const [editingTx, setEditingTx] = useState<TransactionRow | null>(null);

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  // Load user-specific dismissed group keys from localStorage
  useEffect(() => {
    const uid = session?.user?.id;
    if (!uid) return;
    try {
      const raw = localStorage.getItem(`${DISMISSED_STORAGE_PREFIX}${uid}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) setDismissedKeys(new Set(arr));
      }
    } catch {
      // Ignore storage errors
    }
  }, [session?.user?.id]);

  const persistDismissed = (next: Set<string>) => {
    setDismissedKeys(next);
    const uid = session?.user?.id;
    if (!uid) return;
    try {
      localStorage.setItem(`${DISMISSED_STORAGE_PREFIX}${uid}`, JSON.stringify([...next]));
    } catch {
      // Ignore storage errors
    }
  };

  const toggleDismiss = (groupKey: string) => {
    const next = new Set(dismissedKeys);
    if (next.has(groupKey)) next.delete(groupKey);
    else next.add(groupKey);
    persistDismissed(next);
  };

  const auditQuery = trpc.transactions.auditDuplicates.useQuery(
    { windowDays },
    { enabled: !!session?.user },
  );

  const categoriesQuery = trpc.categories.list.useQuery(undefined, {
    enabled: !!session?.user,
  });

  const deleteMutation = trpc.transactions.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.transactions.auditDuplicates.invalidate(),
        utils.transactions.list.invalidate(),
        utils.transactions.monthlyBreakdown.invalidate(),
        utils.transactions.monthCategories.invalidate(),
        utils.budgets.list.invalidate(),
      ]);
    },
  });

  const allGroups = auditQuery.data?.groups ?? [];

  const { visibleGroups, activeCount, dismissedCount, crossAccountActiveCount, visibleTxCount } = useMemo(() => {
    let active = 0;
    let dismissed = 0;
    let crossActive = 0;

    const q = searchTerm.trim().toLowerCase();

    const filtered = allGroups.filter((g) => {
      const isDismissed = dismissedKeys.has(g.groupKey);
      if (isDismissed) dismissed++;
      else {
        active++;
        if (g.isCrossAccount) crossActive++;
      }

      if (!showDismissed && isDismissed) return false;
      if (riskFilter === "cross" && !g.isCrossAccount) return false;
      if (riskFilter === "tight" && g.minDiffDays > 1) return false;
      if (hideForeignFees && g.isForeignFee) return false;
      if (hideInstallments && g.isInstallmentSeries) return false;

      if (q) {
        const catStr = `${g.parentCategoryName ?? ""} ${g.categoryName}`.toLowerCase();
        const amtStr = String(Number(g.amountMinor) / 100);
        const itemMatch = g.items.some((t) => {
          const text = `${t.note ?? ""} ${t.statementSummary ?? ""} ${t.accountName}`.toLowerCase();
          return text.includes(q);
        });
        if (!catStr.includes(q) && !amtStr.includes(q) && !itemMatch) return false;
      }

      return true;
    });

    const txCount = filtered.reduce((s, g) => s + g.items.length, 0);
    return {
      visibleGroups: filtered,
      activeCount: active,
      dismissedCount: dismissed,
      crossAccountActiveCount: crossActive,
      visibleTxCount: txCount,
    };
  }, [allGroups, dismissedKeys, showDismissed, riskFilter, hideForeignFees, hideInstallments, searchTerm]);

  if (isPending || !session?.user) {
    return (
      <>
        <TopBar />
        <SkeletonAuditPage />
      </>
    );
  }

  return (
    <>
      <TopBar />
      <div className="container" style={{ paddingBottom: 60 }}>
        {/* Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 16,
            marginBottom: 18,
            padding: "16px 20px",
            background: "rgba(255, 255, 255, 0.03)",
            border: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: 12,
          }}
        >
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 22 }}>🔍</span>
              <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>
                帳務異常與疑似重複查核
              </h1>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 4 }}>
              自動掃描「<strong>同分類、同金額且相隔 ≤ {windowDays} 天</strong>」的支出群組，協助揪出跨帳戶重複記帳或重複扣款（已自動排除刷退抵銷項目）
            </div>
          </div>

          {/* Window Days Selector */}
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              background: "rgba(0, 0, 0, 0.35)",
              border: "1px solid rgba(255, 255, 255, 0.12)",
              borderRadius: 8,
              padding: "3px",
            }}
          >
            <span style={{ fontSize: 11.5, color: "var(--muted)", padding: "0 8px" }}>檢查區間</span>
            {[7, 14, 30, 60].map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setWindowDays(d)}
                style={{
                  padding: "5px 10px",
                  borderRadius: 6,
                  border: "none",
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 600,
                  background: windowDays === d ? "rgba(56, 189, 248, 0.22)" : "transparent",
                  color: windowDays === d ? "#38bdf8" : "var(--muted)",
                }}
              >
                {d} 天內
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(245, 158, 11, 0.25)",
              background: "rgba(245, 158, 11, 0.06)",
            }}
          >
            <div style={{ fontSize: 12, color: "#fbbf24", fontWeight: 600 }}>⚠️ 待檢查疑似重複組</div>
            <div style={{ fontSize: 24, fontWeight: 800, fontFamily: "monospace", color: "#fde68a", marginTop: 4 }}>
              {activeCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>組</span>
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: crossAccountActiveCount > 0 ? "1px solid rgba(239, 68, 68, 0.35)" : "1px solid rgba(255, 255, 255, 0.08)",
              background: crossAccountActiveCount > 0 ? "rgba(239, 68, 68, 0.08)" : "rgba(255, 255, 255, 0.02)",
            }}
          >
            <div style={{ fontSize: 12, color: crossAccountActiveCount > 0 ? "#fca5a5" : "var(--muted)", fontWeight: 600 }}>
              🚨 跨帳戶重複（高風險）
            </div>
            <div
              style={{
                fontSize: 24,
                fontWeight: 800,
                fontFamily: "monospace",
                color: crossAccountActiveCount > 0 ? "#ef4444" : "#34d399",
                marginTop: 4,
              }}
            >
              {crossAccountActiveCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>組</span>
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(255, 255, 255, 0.08)",
            }}
          >
            <div style={{ fontSize: 12, color: "var(--muted)", fontWeight: 600 }}>📋 目前顯示交易筆數</div>
            <div style={{ fontSize: 24, fontWeight: 800, fontFamily: "monospace", color: "var(--fg)", marginTop: 4 }}>
              {visibleTxCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>筆</span>
            </div>
          </div>

          <div
            className="ff3-card"
            style={{
              padding: "14px 16px",
              border: "1px solid rgba(16, 185, 129, 0.2)",
              background: "rgba(16, 185, 129, 0.04)",
            }}
          >
            <div style={{ fontSize: 12, color: "#6ee7b7", fontWeight: 600 }}>✅ 已確認正常（忽略）</div>
            <div style={{ fontSize: 24, fontWeight: 800, fontFamily: "monospace", color: "#34d399", marginTop: 4 }}>
              {dismissedCount} <span style={{ fontSize: 12, fontWeight: 500, color: "var(--muted)" }}>組</span>
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div
          className="ff3-card"
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            border: "1px solid rgba(255, 255, 255, 0.08)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {(
              [
                { key: "all", label: "全部群組" },
                { key: "cross", label: "🚨 僅跨帳戶" },
                { key: "tight", label: "⚡ 同日或隔日 (≤1天)" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRiskFilter(opt.key)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 6,
                  border: "1px solid",
                  borderColor: riskFilter === opt.key ? "rgba(56, 189, 248, 0.5)" : "rgba(255, 255, 255, 0.1)",
                  background: riskFilter === opt.key ? "rgba(56, 189, 248, 0.18)" : "transparent",
                  color: riskFilter === opt.key ? "#e0f2fe" : "var(--muted)",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                {opt.label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setHideForeignFees((v) => !v)}
              style={{
                padding: "5px 11px",
                borderRadius: 6,
                border: "1px solid",
                borderColor: hideForeignFees ? "rgba(168, 85, 247, 0.5)" : "rgba(255, 255, 255, 0.1)",
                background: hideForeignFees ? "rgba(168, 85, 247, 0.18)" : "transparent",
                color: hideForeignFees ? "#e9d5ff" : "var(--muted)",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {hideForeignFees ? "✓ 已隱藏國外手續費" : "隱藏國外手續費"}
            </button>

            <button
              type="button"
              onClick={() => setHideInstallments((v) => !v)}
              style={{
                padding: "5px 11px",
                borderRadius: 6,
                border: "1px solid",
                borderColor: hideInstallments ? "rgba(168, 85, 247, 0.5)" : "rgba(255, 255, 255, 0.1)",
                background: hideInstallments ? "rgba(168, 85, 247, 0.18)" : "transparent",
                color: hideInstallments ? "#e9d5ff" : "var(--muted)",
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {hideInstallments ? "✓ 已隱藏分期付款" : "隱藏分期付款"}
            </button>

            {dismissedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowDismissed((v) => !v)}
                style={{
                  padding: "5px 11px",
                  borderRadius: 6,
                  border: "1px solid",
                  borderColor: showDismissed ? "rgba(16, 185, 129, 0.5)" : "rgba(255, 255, 255, 0.1)",
                  background: showDismissed ? "rgba(16, 185, 129, 0.15)" : "transparent",
                  color: showDismissed ? "#6ee7b7" : "var(--muted)",
                  fontSize: 12,
                  cursor: "pointer",
                }}
              >
                {showDismissed ? `隱藏已確認 (${dismissedCount})` : `顯示已確認 (${dismissedCount})`}
              </button>
            )}
          </div>

          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="搜尋分類、帳戶、帳單摘要、備註或金額..."
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              background: "rgba(0, 0, 0, 0.3)",
              border: "1px solid rgba(255, 255, 255, 0.14)",
              color: "var(--fg)",
              fontSize: 12,
              minWidth: 230,
            }}
          />
        </div>

        {/* Results */}
        {auditQuery.isLoading ? (
          <SkeletonList rows={5} />
        ) : visibleGroups.length === 0 ? (
          <div
            className="ff3-card"
            style={{
              padding: "48px 24px",
              textAlign: "center",
              border: "1px solid rgba(16, 185, 129, 0.25)",
              background: "rgba(16, 185, 129, 0.04)",
            }}
          >
            <div style={{ fontSize: 32, marginBottom: 8 }}>✅</div>
            <div style={{ fontSize: 16, fontWeight: 700, color: "#34d399" }}>
              目前條件下查無疑似重複的帳務項目！
            </div>
            <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 6 }}>
              所有同分類、同金額且 {windowDays} 天內的消費都已核對無誤。
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {visibleGroups.map((group) => {
              const isDismissed = dismissedKeys.has(group.groupKey);
              const catFull = group.parentCategoryName
                ? `${group.parentCategoryName} · ${group.categoryName}`
                : group.categoryName;

              return (
                <div
                  key={group.groupKey}
                  className="ff3-card"
                  style={{
                    padding: "14px 16px",
                    border: group.isCrossAccount
                      ? "1px solid rgba(239, 68, 68, 0.4)"
                      : group.minDiffDays <= 1
                      ? "1px solid rgba(245, 158, 11, 0.35)"
                      : "1px solid rgba(255, 255, 255, 0.09)",
                    background: group.isCrossAccount
                      ? "rgba(239, 68, 68, 0.04)"
                      : "rgba(255, 255, 255, 0.02)",
                    opacity: isDismissed ? 0.55 : 1,
                  }}
                >
                  {/* Group Header */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      flexWrap: "wrap",
                      gap: 10,
                      marginBottom: 10,
                      paddingBottom: 8,
                      borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 700,
                          padding: "3px 9px",
                          borderRadius: 6,
                          background: "rgba(99, 102, 241, 0.16)",
                          color: "#c7d2fe",
                          border: "1px solid rgba(99, 102, 241, 0.3)",
                        }}
                      >
                        🏷️ {catFull}
                      </span>

                      <span
                        style={{
                          fontSize: 16,
                          fontWeight: 800,
                          fontFamily: "monospace",
                          color: "#f87171",
                        }}
                      >
                        {fmt(group.amountMinor, group.currency)}
                      </span>

                      <span
                        style={{
                          fontSize: 11.5,
                          padding: "2px 7px",
                          borderRadius: 5,
                          background: "rgba(255, 255, 255, 0.07)",
                          color: "var(--fg)",
                          fontWeight: 600,
                        }}
                      >
                        {group.items.length} 筆
                      </span>

                      <span
                        style={{
                          fontSize: 11.5,
                          padding: "2px 7px",
                          borderRadius: 5,
                          background:
                            group.minDiffDays === 0
                              ? "rgba(239, 68, 68, 0.18)"
                              : "rgba(245, 158, 11, 0.15)",
                          color: group.minDiffDays === 0 ? "#fca5a5" : "#fde68a",
                          fontWeight: 600,
                        }}
                      >
                        {group.minDiffDays === 0 ? "同日發生" : `最短間隔 ${group.minDiffDays} 天`}
                      </span>

                      {group.isCrossAccount && (
                        <span
                          style={{
                            fontSize: 11,
                            padding: "2px 7px",
                            borderRadius: 5,
                            background: "rgba(239, 68, 68, 0.22)",
                            color: "#fecaca",
                            border: "1px solid rgba(239, 68, 68, 0.45)",
                            fontWeight: 700,
                          }}
                        >
                          🚨 跨帳戶重複嫌疑
                        </span>
                      )}

                      {group.isForeignFee && (
                        <span
                          style={{
                            fontSize: 11,
                            padding: "2px 7px",
                            borderRadius: 5,
                            background: "rgba(148, 163, 184, 0.15)",
                            color: "var(--muted)",
                          }}
                        >
                          🌐 國外手續費
                        </span>
                      )}

                      {group.isInstallmentSeries && (
                        <span
                          style={{
                            fontSize: 11,
                            padding: "2px 7px",
                            borderRadius: 5,
                            background: "rgba(168, 85, 247, 0.15)",
                            color: "#d8b4fe",
                          }}
                        >
                          🔄 分期付款
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleDismiss(group.groupKey)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: 6,
                        border: "1px solid",
                        borderColor: isDismissed ? "rgba(56, 189, 248, 0.4)" : "rgba(16, 185, 129, 0.35)",
                        background: isDismissed ? "rgba(56, 189, 248, 0.12)" : "rgba(16, 185, 129, 0.12)",
                        color: isDismissed ? "#7dd3fc" : "#6ee7b7",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {isDismissed ? "↩️ 取消忽略" : "✓ 確認正常（忽略）"}
                    </button>
                  </div>

                  {/* Group Transaction Rows */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {group.items.map((t, idx) => {
                      const nextOlder = group.items[idx + 1];
                      const diffFromOlder = nextOlder
                        ? Math.round(
                            (new Date(t.occurredAt).getTime() - new Date(nextOlder.occurredAt).getTime()) / 86400000,
                          )
                        : null;
                      const srcLabel = transactionSourceLabel(t.source);
                      const displayTitle = t.note || t.statementSummary || "(無摘要)";

                      return (
                        <div
                          key={t.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: 10,
                            padding: "8px 12px",
                            borderRadius: 8,
                            background: "rgba(0, 0, 0, 0.25)",
                            border: "1px solid rgba(255, 255, 255, 0.05)",
                            flexWrap: "wrap",
                          }}
                        >
                          <div style={{ flex: 1, minWidth: 220 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap", marginBottom: 3 }}>
                              <span style={{ fontSize: 12, fontFamily: "monospace", fontWeight: 700, color: "var(--fg)" }}>
                                {formatDate(t.occurredAt)}
                              </span>
                              <span
                                style={{
                                  fontSize: 11,
                                  padding: "1px 6px",
                                  borderRadius: 4,
                                  background: "rgba(255, 255, 255, 0.07)",
                                  color: "var(--fg)",
                                }}
                              >
                                {accountIcon(t.accountType)} {t.accountName}
                              </span>
                              {t.statementMonth && (
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    padding: "1px 6px",
                                    borderRadius: 4,
                                    background: "rgba(99, 102, 241, 0.16)",
                                    color: "#a5b4fc",
                                  }}
                                >
                                  🗓️ {t.statementMonth} 帳單
                                </span>
                              )}
                              {srcLabel && (
                                <span
                                  style={{
                                    fontSize: 10.5,
                                    padding: "1px 6px",
                                    borderRadius: 4,
                                    background: "rgba(255, 255, 255, 0.05)",
                                    color: "var(--muted)",
                                  }}
                                >
                                  {srcLabel}
                                </span>
                              )}
                              {diffFromOlder !== null && (
                                <span style={{ fontSize: 10.5, color: "#fbbf24", fontFamily: "monospace" }}>
                                  (距前筆 {diffFromOlder === 0 ? "同日" : `+${diffFromOlder} 天`})
                                </span>
                              )}
                            </div>

                            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--fg)" }}>
                              {displayTitle}
                            </div>
                            {t.note && t.statementSummary && (
                              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
                                📄 帳單摘要：{t.statementSummary}
                              </div>
                            )}
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                            <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 13.5, color: "#f87171" }}>
                              - {fmt(t.amountMinor, t.currency)}
                            </span>

                            <button
                              type="button"
                              onClick={() =>
                                setEditingTx({
                                  id: t.id,
                                  type: t.type as "income" | "expense" | "transfer",
                                  amountMinor: t.amountMinor,
                                  currency: t.currency,
                                  occurredAt: new Date(t.occurredAt),
                                  statementSummary: t.statementSummary,
                                  note: t.note,
                                  source: t.source,
                                  accountId: t.accountId,
                                  accountName: t.accountName,
                                  transferAccountName: null,
                                  categoryId: t.categoryId,
                                  categoryName: t.categoryName,
                                  statementMonth: t.statementMonth,
                                })
                              }
                              style={{
                                padding: "4px 8px",
                                borderRadius: 6,
                                background: "rgba(56, 189, 248, 0.12)",
                                border: "1px solid rgba(56, 189, 248, 0.3)",
                                color: "#38bdf8",
                                fontSize: 11.5,
                                cursor: "pointer",
                              }}
                              title="編輯此筆交易"
                            >
                              ✏️ 編輯
                            </button>

                            <button
                              type="button"
                              disabled={deleteMutation.isPending}
                              onClick={async () => {
                                const ok = await niceConfirm(
                                  "刪除重複交易",
                                  `確定要刪除 ${formatDate(t.occurredAt)}「${displayTitle}」（${fmt(t.amountMinor, t.currency)}）嗎？`,
                                  "danger",
                                );
                                if (ok) {
                                  await deleteMutation.mutateAsync({ id: t.id });
                                }
                              }}
                              style={{
                                padding: "4px 8px",
                                borderRadius: 6,
                                background: "rgba(239, 68, 68, 0.12)",
                                border: "1px solid rgba(239, 68, 68, 0.3)",
                                color: "#fca5a5",
                                fontSize: 11.5,
                                cursor: "pointer",
                              }}
                              title="刪除此筆交易"
                            >
                              🗑️ 刪除
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Modal */}
      <EditTransactionModal
        open={!!editingTx}
        onClose={() => setEditingTx(null)}
        transaction={editingTx}
        categories={categoriesQuery.data ?? []}
        onSuccess={() => {
          utils.transactions.auditDuplicates.invalidate();
        }}
      />
    </>
  );
}
