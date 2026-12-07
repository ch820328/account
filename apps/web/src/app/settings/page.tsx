"use client";
import { ExportDataButtons } from "@/components/transactions/BulkActionBar";
import { authClient, useSession } from "@/lib/auth-client";
import { niceConfirm } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { Skeleton, SkeletonList } from "@/components/Skeleton";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function SettingsPage() {
  const { data: session, isPending } = useSession();
  const router = useRouter();

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [saving, setSaving] = useState(false);

  const [tokenName, setTokenName] = useState("");
  const [newlyCreatedToken, setNewlyCreatedToken] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const enabled = !!session?.user;
  const jobs = trpc.security.jobRuns.useQuery(undefined, { enabled });
  const audit = trpc.security.auditLog.useQuery(undefined, { enabled });
  const radar = trpc.security.radarPreview.useQuery(undefined, { enabled });
  const tokens = trpc.security.listTokens.useQuery(undefined, { enabled });
  const trash = trpc.transactions.listTrash.useQuery(undefined, { enabled });

  const markChanged = trpc.security.markPasswordChanged.useMutation({
    onSuccess: () => utils.security.status.invalidate(),
  });
  const createToken = trpc.security.createToken.useMutation({
    onSuccess: (res) => {
      setNewlyCreatedToken(res.plainToken);
      setTokenName("");
      utils.security.listTokens.invalidate();
      utils.security.auditLog.invalidate();
    },
  });
  const revokeToken = trpc.security.revokeToken.useMutation({
    onSuccess: () => {
      utils.security.listTokens.invalidate();
      utils.security.auditLog.invalidate();
    },
  });
  const restoreTx = trpc.transactions.restore.useMutation({
    onSuccess: () => {
      utils.transactions.listTrash.invalidate();
      utils.transactions.invalidate();
      utils.security.auditLog.invalidate();
    },
  });
  const permanentDeleteTx = trpc.transactions.permanentDelete.useMutation({
    onSuccess: () => utils.transactions.listTrash.invalidate(),
  });

  const JOB_LABELS: Record<string, string> = {
    "recurring-generate": "排程產生",
    "fx-refresh": "匯率更新",
    "price-refresh": "股價更新",
    "net-worth-snapshot": "淨資產快照",
    "db-backup": "資料庫備份",
    "financial-radar": "每日財務雷達",
  };

  useEffect(() => {
    if (!isPending && !session?.user) router.replace("/login");
  }, [isPending, session, router]);

  if (isPending || !session?.user) {
    return (
      <>
        <div className="container">
          <Skeleton width={120} height={28} style={{ marginBottom: 20 }} />
          <SkeletonList rows={3} />
        </div>
      </>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setOk(false);
    if (next.length < 6) {
      setError("新密碼至少需 6 碼");
      return;
    }
    if (next !== confirm) {
      setError("兩次輸入的新密碼不一致");
      return;
    }
    setSaving(true);
    const res = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: true,
    });
    setSaving(false);
    if (res.error) {
      setError(res.error.message ?? "變更失敗，請確認目前密碼");
      return;
    }
    setOk(true);
    setCurrent("");
    setNext("");
    setConfirm("");
    markChanged.mutate();
  }

  return (
    <>
      <div className="container">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <h2 style={{ marginTop: 0, marginBottom: 0 }}>設定與系統安全</h2>
          <ExportDataButtons />
        </div>

        {/* Account info */}
        <div className="section-title">帳號與資料攜出</div>
        <div className="card">
          <div className="row" style={{ padding: 0, border: "none", background: "none" }}>
            <div className="meta">
              <span className="primary">{session.user.name || session.user.email}</span>
              <span className="secondary">使用者名稱：{session.user.username ?? "—"}</span>
            </div>
            <ExportDataButtons />
          </div>
        </div>

        {/* Live Financial Radar Preview */}
        <div className="section-title">主動財務雷達（即時掃描預覽）</div>
        <div className="card">
          <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
            背景 Worker 每日 09:00 會自動將以下提醒推送至 `ALERT_WEBHOOK_URL`（Discord / Slack）：信用卡繳款／結帳日、大類預算 80%/100%、訂閱漲價偵測、GSU 即將歸屬、月初上月對帳提醒。
          </div>
          {radar.isLoading ? (
            <div className="muted" style={{ fontSize: 13 }}>掃描中…</div>
          ) : (radar.data?.length ?? 0) === 0 ? (
            <div className="income" style={{ fontSize: 13 }}>● 目前沒有待處理的財務警示。</div>
          ) : (
            <div className="list">
              {radar.data!.map((a, idx) => (
                <div className="row" key={`${a.kind}-${idx}`}>
                  <div className="meta">
                    <span className="primary">
                      {a.severity === "danger" ? "●" : a.severity === "warn" ? "●" : "○"} {a.title}
                    </span>
                    <span className="secondary">{a.detail}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Personal API Tokens for iOS Shortcuts */}
        <div className="section-title">iOS 捷徑 / 個人 API Token（快速記帳接口）</div>
        <div className="card">
          <div className="muted" style={{ fontSize: 12, marginBottom: 12 }}>
            搭配 iOS「捷徑自動化」（例如 Apple Pay 刷卡觸發）呼叫 <code>POST /api/quick-entry</code>，自動分類並即時入帳。
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!tokenName.trim()) return;
              createToken.mutate({ name: tokenName.trim() });
            }}
            style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}
          >
            <input
              value={tokenName}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="Token 名稱（例如：iPhone Apple Pay 捷徑）"
              style={{ flex: "1 1 220px", maxWidth: 340 }}
              required
            />
            <button type="submit" className="btn" disabled={createToken.isPending}>
              {createToken.isPending ? "產生中…" : "+ 建立 API Token"}
            </button>
          </form>

          {newlyCreatedToken && (
            <div
              style={{
                padding: 12,
                borderRadius: 8,
                background: "rgba(34,197,94,0.12)",
                border: "1px solid rgba(34,197,94,0.4)",
                marginBottom: 12,
                fontSize: 12.5,
              }}
            >
              <div style={{ fontWeight: 700, color: "#4ade80", marginBottom: 4 }}>
                請立即複製此 Token（只會顯示一次，資料庫僅儲存 SHA-256 雜湊）：
              </div>
              <code style={{ display: "block", wordBreak: "break-all", padding: "6px 8px", background: "rgba(0,0,0,0.3)", borderRadius: 6 }}>
                {newlyCreatedToken}
              </code>
              <pre
                style={{
                  marginTop: 8,
                  padding: 8,
                  borderRadius: 6,
                  background: "rgba(0,0,0,0.3)",
                  fontSize: 11,
                  overflowX: "auto",
                }}
              >{`curl -X POST https://<你的網域>/api/quick-entry \\
  -H "Authorization: Bearer ${newlyCreatedToken}" \\
  -H "Content-Type: application/json" \\
  -d '{"amount": 165, "note": "星巴克拿鐵", "accountName": "中國信託"}'`}</pre>
            </div>
          )}

          {(tokens.data?.length ?? 0) === 0 ? (
            <div className="muted" style={{ fontSize: 13 }}>尚未建立任何 API Token。</div>
          ) : (
            <div className="list">
              {tokens.data!.map((t) => (
                <div className="row" key={t.id}>
                  <div className="meta">
                    <span className="primary">
                      {t.name} <code style={{ fontSize: 11, marginLeft: 6 }}>{t.tokenPrefix}…</code>
                    </span>
                    <span className="secondary">
                      建立於 {new Date(t.createdAt).toLocaleString("zh-TW")}
                      {t.lastUsedAt ? ` · 上次使用 ${new Date(t.lastUsedAt).toLocaleString("zh-TW")}` : " · 尚未使用"}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn ghost"
                    style={{ fontSize: 12, color: "var(--expense)" }}
                    onClick={async () => {
                      const ok = await niceConfirm("撤銷 API Token", `確定撤銷 Token「${t.name}」？`, "danger");
                      if (ok) {
                        revokeToken.mutate({ id: t.id });
                      }
                    }}
                  >
                    撤銷
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Soft-Deleted Transactions Trash Restore */}
        <div className="section-title">交易回收桶（誤刪還原）</div>
        <div className="card">
          {(trash.data?.length ?? 0) === 0 ? (
            <div className="muted" style={{ fontSize: 13 }}>回收桶目前是空的。刪除交易後可隨時在此一鍵還原。</div>
          ) : (
            <div className="list">
              {trash.data!.map((tx) => (
                <div className="row" key={tx.id}>
                  <div className="meta">
                    <span className="primary">
                      {tx.note || tx.statementSummary || "(無備註)"} ·{" "}
                      <span className={tx.type === "income" ? "income" : "expense"}>
                        {fmt(tx.amountMinor, tx.currency)}
                      </span>
                    </span>
                    <span className="secondary">
                      {new Date(tx.occurredAt).toISOString().slice(0, 10)} · {tx.accountName} · {tx.categoryName ?? "未分類"}
                      {tx.deletedAt ? ` · 刪除於 ${new Date(tx.deletedAt).toLocaleString("zh-TW")}` : ""}
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ fontSize: 12, padding: "4px 10px" }}
                      disabled={restoreTx.isPending}
                      onClick={() => restoreTx.mutate({ id: tx.id })}
                    >
                      還原
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      style={{ fontSize: 12, padding: "4px 10px", color: "var(--expense)" }}
                      disabled={permanentDeleteTx.isPending}
                      onClick={async () => {
                        const ok = await niceConfirm("永久清除交易", "確定永久刪除這筆交易？此操作無法復原。", "danger");
                        if (ok) {
                          permanentDeleteTx.mutate({ id: tx.id });
                        }
                      }}
                    >
                      永久清除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Change Password */}
        <div className="section-title">變更密碼（至少 6 碼）</div>
        <form className="card" onSubmit={submit}>
          <label>
            目前密碼
            <input
              type="password"
              required
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
            />
          </label>
          <label>
            新密碼
            <input
              type="password"
              required
              minLength={6}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              placeholder="至少 6 碼"
            />
          </label>
          <label>
            確認新密碼
            <input
              type="password"
              required
              minLength={6}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          {error && <div className="error">{error}</div>}
          {ok && <div className="income" style={{ fontSize: 14 }}>密碼已更新，其他裝置的登入已登出。</div>}
          <button className="btn" type="submit" disabled={saving}>
            {saving ? "更新中…" : "更新密碼"}
          </button>
        </form>

        {/* Background Worker Job Runs */}
        <div className="section-title">背景工作</div>
        {!jobs.data?.length ? (
          <div className="muted">尚無執行紀錄（每日排程執行後會出現）。</div>
        ) : (
          <div className="list">
            {jobs.data.map((j) => (
              <div className="row" key={j.name}>
                <div className="meta">
                  <span className="primary">
                    {JOB_LABELS[j.name] ?? j.name}
                    <span
                      className={`badge ${j.status === "success" ? "income" : j.status === "error" ? "expense" : "muted-badge"}`}
                    >
                      {j.status === "success" ? "成功" : j.status === "error" ? "失敗" : j.status}
                    </span>
                  </span>
                  <span className="secondary">
                    {new Date(j.ranAt).toLocaleString("zh-TW")}
                    {j.message ? ` · ${j.message}` : ""}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {(audit.data?.length ?? 0) > 0 && (
          <>
            <div className="section-title">最近操作紀錄 (Audit Log)</div>
            <div className="list">
              {audit.data!.map((a) => (
                <div className="row" key={a.id}>
                  <div className="meta">
                    <span className="primary">
                      {a.action === "delete"
                        ? "刪除"
                        : a.action === "restore"
                          ? "還原"
                          : a.action === "batch_update"
                            ? "批次更新"
                            : a.action === "batch_delete"
                              ? "批次刪除"
                              : a.action === "batch_rule_apply"
                                ? "規則套用"
                                : a.action === "create_token"
                                  ? "建立 Token"
                                  : a.action === "revoke_token"
                                    ? "撤銷 Token"
                                    : a.action === "password_change"
                                      ? "變更密碼"
                                      : a.action === "archive"
                                        ? "封存"
                                        : a.action}
                      {" · "}
                      {a.entity === "transaction"
                        ? "交易"
                        : a.entity === "account"
                          ? "帳戶"
                          : a.entity === "api_token"
                            ? "API Token"
                            : a.entity}
                    </span>
                    <span className="secondary">
                      {new Date(a.createdAt).toLocaleString("zh-TW")}
                      {a.summary ? ` · ${a.summary}` : ""}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
