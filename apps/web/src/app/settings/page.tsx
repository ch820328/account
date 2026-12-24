"use client";
import { ExportDataButtons } from "@/components/transactions/BulkActionBar";
import { authClient, useSession } from "@/lib/auth-client";
import { niceConfirm } from "@/lib/confirm";
import { fmt } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { SkeletonList, SkeletonSettingsPage } from "@/components/Skeleton";
import Link from "next/link";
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
  const [tokenCopied, setTokenCopied] = useState(false);
  const [jobActionNotice, setJobActionNotice] = useState<string | null>(null);
  const [jobActionError, setJobActionError] = useState<string | null>(null);
  const [runningJobName, setRunningJobName] = useState<string | null>(null);
  const [paydayNotice, setPaydayNotice] = useState<string | null>(null);
  const [paydayError, setPaydayError] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const enabled = !!session?.user;
  const assumptions = trpc.budgets.getCompensationAssumptions.useQuery(undefined, { enabled });
  const jobs = trpc.security.jobRuns.useQuery(undefined, { enabled });
  const audit = trpc.security.auditLog.useQuery(undefined, { enabled });
  const radar = trpc.security.radarPreview.useQuery(undefined, { enabled });
  const tokens = trpc.security.listTokens.useQuery(undefined, { enabled });
  const trash = trpc.transactions.listTrash.useQuery(undefined, { enabled });

  const setPaydayMutation = trpc.budgets.setPaydayDay.useMutation({
    onSuccess: async (_data, vars) => {
      setPaydayError(null);
      await Promise.all([
        utils.budgets.list.invalidate(),
        utils.budgets.getCompensationAssumptions.invalidate(),
        utils.annualBudgets.list.invalidate(),
        utils.transactions.list.invalidate(),
        utils.transactions.monthlyBreakdown.invalidate(),
        utils.transactions.monthCategories.invalidate(),
        utils.accounts.listWithBalances.invalidate(),
      ]);
      setPaydayNotice(`已儲存發薪日為每月 ${vars.paydayDay} 號，所有月度／年度預算已同步切換`);
      setTimeout(() => setPaydayNotice(null), 4000);
    },
    onError: (err) => {
      setPaydayError(err.message || "更新發薪日失敗，請稍後再試");
    },
  });

  const markChanged = trpc.security.markPasswordChanged.useMutation({
    onSuccess: () => utils.security.status.invalidate(),
  });
  const createToken = trpc.security.createToken.useMutation({
    onSuccess: (res) => {
      setNewlyCreatedToken(res.plainToken);
      setTokenCopied(false);
      setTokenName("");
      utils.security.listTokens.invalidate();
      utils.security.auditLog.invalidate();
    },
  });
  const runJobNow = trpc.security.runJobNow.useMutation({
    onSuccess: async (res, vars) => {
      setRunningJobName(null);
      setJobActionError(null);
      setJobActionNotice(`${JOB_LABELS[vars.name] ?? vars.name}完成：${res.message}`);
      await Promise.all([
        utils.security.jobRuns.invalidate(),
        utils.security.auditLog.invalidate(),
      ]);
      setTimeout(() => setJobActionNotice(null), 5000);
    },
    onError: (err) => {
      setRunningJobName(null);
      setJobActionError(err.message || "手動重跑排程失敗");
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
      utils.transactions.list.invalidate();
      utils.transactions.monthlyBreakdown.invalidate();
      utils.accounts.listWithBalances.invalidate();
      utils.budgets.list.invalidate();
      utils.netWorth.summary.invalidate();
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
    return <SkeletonSettingsPage />;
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
    try {
      const res = await authClient.changePassword({
        currentPassword: current,
        newPassword: next,
        revokeOtherSessions: true,
      });
      if (res.error) {
        setError(res.error.message ?? "變更失敗，請確認目前密碼");
        return;
      }
      setOk(true);
      setCurrent("");
      setNext("");
      setConfirm("");
      markChanged.mutate();
    } catch {
      setError("變更密碼失敗，請稍後再試");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <div className="container">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <h1 style={{ marginTop: 0, marginBottom: 0 }}>設定與系統安全</h1>
          <ExportDataButtons />
        </div>

        {/* Consolidated Tool & Secondary Pages Hub */}
        <div className="section-title">進階功能與管理工具</div>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
            gap: 10,
            marginBottom: 18,
          }}
        >
          {[
            { href: "/categories", icon: "🏷️", label: "分類與自動規則", desc: "管理大類、子分類與關鍵字自動分類" },
            { href: "/accounts?tab=networth", icon: "📈", label: "資產組合與淨值", desc: "淨資產走勢圖與資產負債配置" },
            { href: "/accounts?tab=lending", icon: "🤝", label: "借貸管理", desc: "追蹤房貸與親友個人借貸紀錄" },
            { href: "/reports?tab=audit", icon: "🔎", label: "查帳稽核", desc: "進階篩選、檢查異常與重複交易" },
            { href: "/einvoices?tab=attachments", icon: "📎", label: "單據管理", desc: "集中瀏覽所有上傳的發票與單據附件" },
          ].map((tool) => (
            <Link
              key={tool.href}
              href={tool.href}
              className="card"
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 4,
                padding: "12px 14px",
                textDecoration: "none",
                color: "var(--fg)",
                margin: 0,
              }}
            >
              <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                {tool.icon} {tool.label}
              </div>
              <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.4 }}>
                {tool.desc}
              </div>
            </Link>
          ))}
        </div>

        {/* Payday / Accounting Cycle Setting */}
        <div className="section-title">帳務週期與發薪結算日</div>
        <div className="card">
          <div className="row" style={{ padding: 0, border: "none", background: "none", flexWrap: "wrap", gap: 12 }}>
            <div className="meta" style={{ flex: "1 1 320px" }}>
              <span className="primary">每月發薪／預算結算日：每月 {assumptions.data?.paydayDay ?? 25} 號</span>
              <span className="secondary" style={{ lineHeight: 1.5 }}>
                自 2027 年起（2026-12-25 起算），所有於發薪日當天及之後發生的消費、信用卡帳單、水電扣款與分攤週期皆歸入下一個預算月份
                {assumptions.data?.paydayDay === 1
                  ? "（設定為 1 號時等同曆月 1 日～月底）。"
                  : `（目前設定為前月 ${assumptions.data?.paydayDay ?? 25} 日～當月 ${(assumptions.data?.paydayDay ?? 25) - 1} 日）。`}
              </span>
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <select
                aria-label="每月發薪結算日"
                value={assumptions.data?.paydayDay ?? 25}
                disabled={assumptions.isLoading || setPaydayMutation.isPending}
                onChange={(e) => {
                  const nextDay = Number(e.target.value);
                  if (!Number.isInteger(nextDay) || nextDay < 1 || nextDay > 31) return;
                  setPaydayError(null);
                  setPaydayMutation.mutate({ paydayDay: nextDay });
                }}
                style={{
                  padding: "6px 10px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  color: "var(--fg)",
                  fontWeight: 700,
                }}
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                  <option key={d} value={d}>
                    每月 {d} 號
                  </option>
                ))}
              </select>
              {setPaydayMutation.isPending && (
                <span className="muted" style={{ fontSize: 12 }}>更新中…</span>
              )}
            </div>
          </div>
          {paydayNotice && (
            <div style={{ marginTop: 10, fontSize: 12, fontWeight: 700, color: "#34d399" }}>
              ✓ {paydayNotice}
            </div>
          )}
          {paydayError && (
            <div style={{ marginTop: 10, fontSize: 12, fontWeight: 700, color: "#fca5a5" }}>
              ⚠ {paydayError}
            </div>
          )}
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
            背景 Worker 每日 09:00 會自動將以下提醒推送至已設定的通知 Webhook（Discord / Slack）：信用卡繳款／結帳日、大類預算 80%/100%、訂閱漲價偵測、GSU 即將歸屬、月初上月對帳提醒。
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
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                <div style={{ fontWeight: 700, color: "#4ade80" }}>
                  請立即複製此 Token（只會顯示一次，資料庫僅儲存 SHA-256 雜湊）：
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(newlyCreatedToken);
                        setTokenCopied(true);
                        setTimeout(() => setTokenCopied(false), 2500);
                      } catch {
                        // Clipboard API unavailable
                      }
                    }}
                  >
                    {tokenCopied ? "已複製" : "一鍵複製"}
                  </button>
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => {
                      setNewlyCreatedToken(null);
                      setTokenCopied(false);
                    }}
                  >
                    關閉明文
                  </button>
                </div>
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
                      {t.isExpired && (
                        <span className="badge expense" style={{ marginLeft: 6 }}>已過期</span>
                      )}
                    </span>
                    <span className="secondary">
                      建立於 {new Date(t.createdAt).toLocaleString("zh-TW")}
                      {" · "}有效至 {new Date(t.expiresAt).toLocaleDateString("zh-TW")}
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
        {jobActionNotice && (
          <div className="feedback-banner feedback-banner--success" style={{ marginBottom: 10 }}>
            {jobActionNotice}
          </div>
        )}
        {jobActionError && (
          <div className="feedback-banner feedback-banner--error" style={{ marginBottom: 10 }}>
            {jobActionError}
          </div>
        )}
        {!jobs.data?.length ? (
          <div className="muted">尚無執行紀錄（每日排程執行後會出現）。</div>
        ) : (
          <div className="list">
            {jobs.data.map((j) => {
              const runnableJob =
                j.name === "fx-refresh" ||
                j.name === "price-refresh" ||
                j.name === "net-worth-snapshot" ||
                j.name === "recurring-generate" ||
                j.name === "financial-radar"
                  ? j.name
                  : null;
              return (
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
                  {runnableJob && (
                    <button
                      type="button"
                      className="btn ghost sm"
                      disabled={runJobNow.isPending}
                      onClick={() => {
                        setRunningJobName(runnableJob);
                        runJobNow.mutate({ name: runnableJob });
                      }}
                    >
                      {runningJobName === runnableJob ? "執行中…" : "立即重跑"}
                    </button>
                  )}
                </div>
              );
            })}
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
