import "dotenv/config";
import {
  collectAllUsersFinancialRadar,
  generateDueLoanPayments,
  generateDuePayrolls,
  processDueRsuVests,
  generateDueDcaInvestments,
  recordJobRun,
  refreshFxRates,
  refreshPrices,
  snapshotAllUsersNetWorth,
} from "@acc/core";
import { db, sqlClient } from "@acc/db";
import cron from "node-cron";
import { backupDatabaseToR2, backupUploadsToR2 } from "./backup";

/**
 * Background worker. Runs scheduled jobs that don't belong in request handlers:
 *  - refresh FX rates (open.er-api.com)
 *  - generate due recurring / payroll / RSU / installment / loan transactions
 *  - refresh stock/ETF prices (TWSE + stooq)
 *  - daily net-worth snapshot for trend charts
 *  - nightly database backup to Cloudflare R2 (if configured)
 *
 * Alert webhook:
 *   Set ALERT_WEBHOOK_URL to a Discord/Slack/any webhook URL to receive
 *   push notifications when any job fails. Discord example:
 *     https://discord.com/api/webhooks/<id>/<token>
 */

const TZ = process.env.TZ ?? "Asia/Taipei";

// ---------------------------------------------------------------------------
// Webhook alert helper — POST to ALERT_WEBHOOK_URL on job failure.
// Discord-compatible (content field). Set ALERT_WEBHOOK_FIELD to "text"
// for Slack-compatible format.
// ---------------------------------------------------------------------------
async function sendWebhookMessage(text: string): Promise<void> {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const field = process.env.ALERT_WEBHOOK_FIELD === "text" ? "text" : "content";
  try {
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: text }),
    });
  } catch (alertErr) {
    console.error("[worker] Failed to send webhook message:", alertErr);
  }
}

async function sendFailureAlert(name: string, message: string): Promise<void> {
  const timestamp = new Date().toLocaleString("zh-TW", { timeZone: TZ });
  await sendWebhookMessage(
    `📛 **[會計系統] Worker 任務失敗**\n任務：${name}\n錯誤：${message}\n時間：${timestamp}`,
  );
}

// Deterministic 32-bit integer hash for PostgreSQL advisory locks per job name
function jobLockKey(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Keep within signed 32-bit integer range (offset namespace 0x414343 = "ACC")
  return h | 0;
}

function schedule(name: string, expr: string, fn: () => Promise<string | void>) {
  const lockId = jobLockKey(`acc-worker:${name}`);
  cron.schedule(
    expr,
    async () => {
      // Reserve a dedicated PostgreSQL connection to hold a session-level advisory lock,
      // guaranteeing only ONE worker process executes this cron tick even if multiple
      // dev terminals or containers are running concurrently.
      const reserved = await sqlClient.reserve().catch(() => null);
      if (!reserved) {
        console.error(`[worker] ${name} failed to reserve DB connection for advisory lock`);
        return;
      }

      let acquired = false;
      try {
        const lockRows = await reserved`SELECT pg_try_advisory_lock(${lockId}) AS acquired`;
        acquired = Boolean(lockRows[0]?.acquired);
        if (!acquired) {
          console.log(`[worker] ${name} skipped (already running in another worker instance)`);
          return;
        }

        const started = Date.now();
        console.log(`[worker] ${name} starting…`);
        try {
          const message = await fn();
          console.log(`[worker] ${name} done in ${Date.now() - started}ms`);
          await recordJobRun(db, name, "success", message || undefined).catch(() => {});
        } catch (err) {
          const errMsg = (err as Error).message;
          console.error(`[worker] ${name} failed:`, err);
          await recordJobRun(db, name, "error", errMsg).catch(() => {});
          // Send webhook alert (non-blocking)
          sendFailureAlert(name, errMsg).catch(() => {});
        }
      } finally {
        if (acquired) {
          await reserved`SELECT pg_advisory_unlock(${lockId})`.catch(() => {});
        }
        reserved.release();
      }
    },
    { timezone: TZ },
  );
  console.log(`[worker] scheduled "${name}" (${expr}, ${TZ})`);
}

function startCronJobs() {
  // Refresh FX rates every day at 06:00.
  schedule("fx-refresh", "0 6 * * *", async () => {
    const { written } = await refreshFxRates(db);
    return `${written} 筆匯率更新`;
  });

  // Generate due scheduled transactions every day at 00:10.
  schedule("recurring-generate", "10 0 * * *", async () => {
    const payroll = await generateDuePayrolls(db);
    const rsu = await processDueRsuVests(db);
    const loans = await generateDueLoanPayments(db);
    const dca = await generateDueDcaInvestments(db);
    return `薪資=${payroll.created}, GSU=${rsu.vested}, 貸款=${loans.created}, 定投=${dca.created}`;
  });

  // Refresh instrument prices every weekday at 18:00 (after TW/US market data).
  schedule("price-refresh", "0 18 * * 1-5", async () => {
    const { updated, failed } = await refreshPrices(db);
    return `${updated} 檔更新, ${failed} 檔失敗`;
  });

  // Weekly net-worth snapshot at Sunday 23:59 (end of Sunday).
  schedule("net-worth-snapshot", "59 23 * * 0", async () => {
    const { users } = await snapshotAllUsersNetWorth(db);
    return `${users} 位使用者`;
  });

  // Nightly database + attachment uploads backup to Cloudflare R2.
  schedule("db-backup", process.env.BACKUP_CRON ?? "0 3 * * *", async () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const [dbKey, uploadsKey] = await Promise.all([
      backupDatabaseToR2(stamp),
      backupUploadsToR2(stamp),
    ]);
    if (!dbKey && !uploadsKey) return "略過（未設定 R2）";
    return [dbKey ? `DB: ${dbKey}` : null, uploadsKey ? `附件: ${uploadsKey}` : "附件: 無新增檔案"]
      .filter(Boolean)
      .join(" · ");
  });

  // Daily proactive financial radar (09:00 Asia/Taipei): card dues, budget 80%/100%, price hikes, GSU vest, monthly recon.
  schedule("financial-radar", process.env.RADAR_CRON ?? "0 9 * * *", async () => {
    const res = await collectAllUsersFinancialRadar(db);
    for (const msg of res.messages) {
      await sendWebhookMessage(msg);
    }
    return `掃描 ${res.userCount} 位使用者，發出 ${res.alertCount} 則提醒`;
  });

  console.log("[worker] leader lock acquired. Waiting for scheduled jobs…");
}

// Acquire a singleton PostgreSQL session advisory lock on startup so only ONE
// worker process across the entire machine/cluster ever schedules cron jobs.
const WORKER_LEADER_LOCK_ID = jobLockKey("acc-worker:leader-singleton");

async function bootstrap() {
  const leaderConn = await sqlClient.reserve();
  const rows = await leaderConn`SELECT pg_try_advisory_lock(${WORKER_LEADER_LOCK_ID}) AS acquired`;
  if (!rows[0]?.acquired) {
    leaderConn.release();
    console.log(
      "[worker] Another worker instance is already active (leader lock held). Standing by idle to prevent duplicate cron runs.",
    );
    // Keep process alive quietly so `turbo run dev` doesn't exit/fail other tasks.
    setInterval(() => {}, 60 * 60 * 1000);
    return;
  }

  const cleanup = () => {
    leaderConn`SELECT pg_advisory_unlock(${WORKER_LEADER_LOCK_ID})`
      .catch(() => {})
      .finally(() => {
        leaderConn.release();
        process.exit(0);
      });
  };
  process.once("SIGINT", cleanup);
  process.once("SIGTERM", cleanup);

  startCronJobs();
}

bootstrap().catch((err) => {
  console.error("[worker] failed to start:", err);
  process.exit(1);
});
