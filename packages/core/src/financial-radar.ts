import {
  type Database,
  accounts,
  categories,
  categoryBudgets,
  monthConfirmations,
  rsuGrants,
  rsuVests,
  transactions,
  user,
} from "@acc/db";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import {
  getAccountingDateParts,
  getAccountingMonthKey,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getUserPaydayDay,
  offsetMonthKey,
} from "./dates";
import { computeAnnualBudgetList } from "./annual-budgets";
import { distributeAnnualBudgetWithOverrides, parseMonthlyOverridesJson } from "./category-envelopes";
import { getBaseCurrency } from "./currency";
import { latestFxRates, toBaseMinor } from "./net-worth";
import { isAutoCalculatedBudgetCategory } from "./pillars";
import { monthExpenseByCategoryId } from "./reports";

export interface RadarAlert {
  kind: "card_due" | "budget_warn" | "price_hike" | "gsu_vest" | "monthly_recon";
  severity: "info" | "warn" | "danger";
  title: string;
  detail: string;
}

export interface PriceHikeTxInput {
  merchantKey: string;
  occurredAt: string; // YYYY-MM-DD
  amountMinor: bigint;
}

/**
 * Pure helper: detects recurring merchant charges that jumped > 5% (and >= NT$10)
 * between the previous charge and the latest charge within 15–45 days.
 */
export function detectSubscriptionPriceHikes(txs: PriceHikeTxInput[]): RadarAlert[] {
  const byMerchant = new Map<string, PriceHikeTxInput[]>();
  for (const tx of txs) {
    const key = tx.merchantKey.trim().toLowerCase();
    if (!key) continue;
    const arr = byMerchant.get(key) ?? [];
    arr.push(tx);
    byMerchant.set(key, arr);
  }

  const alerts: RadarAlert[] = [];
  for (const [, list] of byMerchant) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
    const latest = sorted[sorted.length - 1]!;
    const prev = sorted[sorted.length - 2]!;

    const dayGap =
      (new Date(latest.occurredAt).getTime() - new Date(prev.occurredAt).getTime()) / 86400000;
    if (dayGap < 15 || dayGap > 45) continue;

    if (prev.amountMinor <= 0n || latest.amountMinor <= prev.amountMinor) continue;
    const diffMinor = latest.amountMinor - prev.amountMinor;
    const pct = Number(diffMinor) / Number(prev.amountMinor);
    if (pct > 0.05 && diffMinor >= 1000n) {
      alerts.push({
        kind: "price_hike",
        severity: "warn",
        title: `訂閱／固定消費漲價偵測：${latest.merchantKey}`,
        detail: `由 NT$${Math.round(Number(prev.amountMinor) / 100).toLocaleString()} (${prev.occurredAt}) 漲至 NT$${Math.round(Number(latest.amountMinor) / 100).toLocaleString()} (${latest.occurredAt})，漲幅 +${(pct * 100).toFixed(1)}%`,
      });
    }
  }
  return alerts;
}

/** Pure helper: days until an upcoming day-of-month (0..31). */
export function daysUntilDayOfMonth(todayDay: number, targetDay: number, daysInMonth: number): number {
  const clamped = Math.min(targetDay, daysInMonth);
  if (clamped >= todayDay) return clamped - todayDay;
  return daysInMonth - todayDay + clamped;
}

/** Pure helper: evaluate monthly category budget alerts from authoritative schedule + manual budgets. */
export function evaluateRadarCategoryBudgets(params: {
  currentMonthKey: string;
  acctMonth: number;
  cats: { id: string; name: string; parentId: string | null }[];
  budgets: { categoryId: string; amountMinor: bigint; monthlyOverridesJson: string | null }[];
  spentByCatId: Map<string, bigint>;
  childrenByParent: Map<string, string[]>;
  catById: Map<string, { id: string; name: string; parentId: string | null }>;
  autoCatMonthBudgetByRootId: Map<string, bigint>;
}): RadarAlert[] {
  const alerts: RadarAlert[] = [];
  const {
    currentMonthKey,
    acctMonth,
    cats,
    budgets,
    spentByCatId,
    childrenByParent,
    catById,
    autoCatMonthBudgetByRootId,
  } = params;

  const pushBudgetAlertIfNeeded = (catId: string, catName: string, monthlyBudgetMinor: bigint) => {
    if (monthlyBudgetMinor <= 0n) return;
    let spent = spentByCatId.get(catId) ?? 0n;
    for (const childId of childrenByParent.get(catId) ?? []) {
      spent += spentByCatId.get(childId) ?? 0n;
    }
    const pct = (Number(spent) / Number(monthlyBudgetMinor)) * 100;
    if (pct >= 100) {
      alerts.push({
        kind: "budget_warn",
        severity: "danger",
        title: `本月預算超支：${catName} (${pct.toFixed(0)}%)`,
        detail: `${currentMonthKey} 已支出 NT$${Math.round(Number(spent) / 100).toLocaleString()} / 本月預算 NT$${Math.round(Number(monthlyBudgetMinor) / 100).toLocaleString()}`,
      });
    } else if (pct >= 80) {
      alerts.push({
        kind: "budget_warn",
        severity: "warn",
        title: `本月預算達警戒線：${catName} (${pct.toFixed(0)}%)`,
        detail: `${currentMonthKey} 已支出 NT$${Math.round(Number(spent) / 100).toLocaleString()} / 本月預算 NT$${Math.round(Number(monthlyBudgetMinor) / 100).toLocaleString()}`,
      });
    }
  };

  for (const cat of cats) {
    if (!cat.parentId && isAutoCalculatedBudgetCategory(cat.name)) {
      pushBudgetAlertIfNeeded(cat.id, cat.name, autoCatMonthBudgetByRootId.get(cat.id) ?? 0n);
    }
  }

  for (const b of budgets) {
    if (b.amountMinor <= 0n) continue;
    const cat = catById.get(b.categoryId);
    if (!cat || isAutoCalculatedBudgetCategory(cat.name)) continue;
    const overrides = parseMonthlyOverridesJson(b.monthlyOverridesJson);
    const monthlyBudgetMinor =
      distributeAnnualBudgetWithOverrides(b.amountMinor, overrides).months[acctMonth - 1] ?? 0n;
    pushBudgetAlertIfNeeded(cat.id, cat.name, monthlyBudgetMinor);
  }

  return alerts;
}

/**
 * Collects actionable financial radar alerts for a single user on `now`.
 */
export async function collectUserFinancialRadarAlerts(
  db: Database,
  userId: string,
  now: Date = new Date(),
): Promise<RadarAlert[]> {
  const alerts: RadarAlert[] = [];
  const paydayDay = await getUserPaydayDay(db, userId);
  const todayIso = getTaipeiDateIso(now);
  const { day } = getTaipeiDateParts(now);
  const daysInMonth = new Date(Date.UTC(getTaipeiDateParts(now).year, getTaipeiDateParts(now).month, 0)).getUTCDate();
  const { year: acctYear, month: acctMonth } = getAccountingDateParts(now, paydayDay);
  const currentMonthKey = getAccountingMonthKey(now, paydayDay);

  // 1. Credit card billing / repayment reminders (0-3 days ahead)
  const cards = await db
    .select({
      name: accounts.name,
      billingDay: accounts.billingDay,
      repaymentDay: accounts.repaymentDay,
    })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.type, "credit"), eq(accounts.archived, false)));

  for (const c of cards) {
    if (c.repaymentDay) {
      const d = daysUntilDayOfMonth(day, c.repaymentDay, daysInMonth);
      if (d <= 3) {
        alerts.push({
          kind: "card_due",
          severity: d === 0 ? "danger" : "warn",
          title: `信用卡繳款提醒：${c.name}`,
          detail: d === 0 ? "今天為繳款截止日，請確認帳戶餘額足夠自動扣繳。" : `距離每月 ${c.repaymentDay} 日繳款截止還有 ${d} 天。`,
        });
      }
    }
    if (c.billingDay) {
      const d = daysUntilDayOfMonth(day, c.billingDay, daysInMonth);
      if (d <= 2) {
        alerts.push({
          kind: "card_due",
          severity: "info",
          title: `信用卡結帳日將近：${c.name}`,
          detail: d === 0 ? "今天結帳，明日即可匯出本期帳單 CSV 匯入對帳。" : `距離結帳日（每月 ${c.billingDay} 日）還有 ${d} 天。`,
        });
      }
    }
  }

  // 2. Category monthly budget >= 80% / 100% alerts
  //    Auto-calculated categories (貸款/醫療保險/稅費) always read authoritative live schedules via computeAnnualBudgetList
  //    rather than cached `category_budgets` snapshots.
  const base = getBaseCurrency();
  const [budgets, cats, spentByCatId, annualList, rates] = await Promise.all([
    db
      .select()
      .from(categoryBudgets)
      .where(and(eq(categoryBudgets.userId, userId), eq(categoryBudgets.year, acctYear))),
    db.select().from(categories).where(eq(categories.userId, userId)),
    monthExpenseByCategoryId(db, userId, now, paydayDay),
    computeAnnualBudgetList(db, userId, acctYear),
    latestFxRates(db),
  ]);
  const childrenByParent = new Map<string, string[]>();
  for (const c of cats) {
    if (c.parentId) {
      const arr = childrenByParent.get(c.parentId) ?? [];
      arr.push(c.id);
      childrenByParent.set(c.parentId, arr);
    }
  }
  const catById = new Map(cats.map((c) => [c.id, c]));
  const autoCatMonthBudgetByRootId = new Map<string, bigint>();
  for (const ab of annualList.items) {
    const rootId = ab.parentCategoryId || ab.categoryId;
    if (!rootId) continue;
    const itemCur = (ab.currency || base).toUpperCase();
    const rawAlloc = ab.months[acctMonth - 1]?.allocatedMinor ?? 0n;
    const baseAlloc = itemCur === base ? rawAlloc : toBaseMinor(rawAlloc, itemCur, base, rates);
    autoCatMonthBudgetByRootId.set(rootId, (autoCatMonthBudgetByRootId.get(rootId) ?? 0n) + baseAlloc);
  }

  alerts.push(
    ...evaluateRadarCategoryBudgets({
      currentMonthKey,
      acctMonth,
      cats,
      budgets,
      spentByCatId,
      childrenByParent,
      catById,
      autoCatMonthBudgetByRootId,
    }),
  );

  // 3. Subscription price-hike detection (last 75 days of credit/recurring expenses)
  const lookback = new Date(now.getTime() - 75 * 86400000);
  const recentTxs = await db
    .select({
      occurredAt: transactions.occurredAt,
      amountMinor: transactions.amountMinor,
      statementSummary: transactions.statementSummary,
      note: transactions.note,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.type, "expense"),
        isNull(transactions.deletedAt),
        gte(transactions.occurredAt, lookback),
      ),
    )
    .orderBy(desc(transactions.occurredAt))
    .limit(400);

  const hikeCandidates: PriceHikeTxInput[] = recentTxs
    .map((t) => {
      const raw = (t.statementSummary || t.note || "").replace(/\(\d{4}\)/g, "").trim();
      return {
        merchantKey: raw.slice(0, 32),
        occurredAt: getTaipeiDateIso(t.occurredAt),
        amountMinor: t.amountMinor,
      };
    })
    .filter((x) => x.merchantKey.length >= 3);

  alerts.push(...detectSubscriptionPriceHikes(hikeCandidates).slice(0, 5));

  // 4. Upcoming GSU vests within next 3 days
  const threeDaysOut = getTaipeiDateIso(new Date(now.getTime() + 3 * 86400000));
  const upcomingVests = await db
    .select({
      grantName: rsuGrants.name,
      symbol: rsuGrants.symbol,
      vestDate: rsuVests.vestDate,
      quantity: rsuVests.quantity,
    })
    .from(rsuVests)
    .innerJoin(rsuGrants, eq(rsuVests.grantId, rsuGrants.id))
    .where(
      and(
        eq(rsuGrants.userId, userId),
        eq(rsuGrants.active, true),
        eq(rsuGrants.isDummy, false),
        eq(rsuVests.status, "pending"),
        gte(rsuVests.vestDate, todayIso),
        lte(rsuVests.vestDate, threeDaysOut),
      ),
    );

  for (const v of upcomingVests) {
    alerts.push({
      kind: "gsu_vest",
      severity: "info",
      title: `GSU 即將歸屬：${v.grantName} (${v.symbol})`,
      detail: `${v.vestDate} 預計歸屬 ${v.quantity} 股，記得檢視賣股與匯率策略。`,
    });
  }

  // 5. Monthly reconciliation reminder (1st–5th of month if last month not confirmed)
  if (day <= 5) {
    const prevMonth = offsetMonthKey(currentMonthKey, -1);
    const [conf] = await db
      .select({ confirmed: monthConfirmations.confirmed })
      .from(monthConfirmations)
      .where(and(eq(monthConfirmations.userId, userId), eq(monthConfirmations.month, prevMonth)))
      .limit(1);
    if (!conf?.confirmed) {
      alerts.push({
        kind: "monthly_recon",
        severity: "info",
        title: `上月對帳提醒：${prevMonth}`,
        detail: `${prevMonth} 尚未標記完成對帳，可前往「報表 → 本月對帳」核對帳單與收支結餘。`,
      });
    }
  }

  return alerts;
}

/** Runs radar scan across all users and returns formatted notification payloads. */
export async function collectAllUsersFinancialRadar(
  db: Database,
  now: Date = new Date(),
): Promise<{ userCount: number; alertCount: number; messages: string[] }> {
  const users = await db.select({ id: user.id, name: user.name }).from(user);
  const messages: string[] = [];
  let alertCount = 0;

  for (const u of users) {
    const alerts = await collectUserFinancialRadarAlerts(db, u.id, now);
    if (alerts.length === 0) continue;
    alertCount += alerts.length;
    const icon = (sev: RadarAlert["severity"]) =>
      sev === "danger" ? "🚨" : sev === "warn" ? "⚠️" : "💡";
    const lines = alerts.map((a) => `${icon(a.severity)} **${a.title}**\n　${a.detail}`);
    messages.push(`📡 **[會計系統] 每日財務雷達 (${getTaipeiDateIso(now)})**\n${lines.join("\n")}`);
  }
  return { userCount: users.length, alertCount, messages };
}
