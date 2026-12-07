import { type Database, recurringRules, transactions } from "@acc/db";
import { and, eq, lte } from "drizzle-orm";
import { todayIsoDate } from "./sync";

export function parseIsoDate(iso: string): Date {
  const parts = iso.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return new Date(y, m - 1, d);
}

export function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

type Frequency = "daily" | "weekly" | "monthly" | "yearly";

interface RecurringSchedule {
  frequency: Frequency;
  interval: number;
  dayOfMonth: number | null;
  weekday: number | null;
}

/** Advance one occurrence from a given date (exclusive of `from`). */
export function advanceRecurringDate(from: string, schedule: RecurringSchedule): string {
  const d = parseIsoDate(from);
  const interval = schedule.interval || 1;

  switch (schedule.frequency) {
    case "daily":
      d.setDate(d.getDate() + interval);
      break;
    case "weekly": {
      const target = schedule.weekday ?? d.getDay();
      d.setDate(d.getDate() + 7 * interval);
      const diff = (target - d.getDay() + 7) % 7;
      d.setDate(d.getDate() + diff);
      break;
    }
    case "monthly": {
      const dom = schedule.dayOfMonth ?? d.getDate();
      // Set day to 1 first so adding months never overflows (e.g. Jan 31 + 1
      // must land in Feb, not spill into March), then clamp to the real day.
      d.setDate(1);
      d.setMonth(d.getMonth() + interval);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(dom, lastDay));
      break;
    }
    case "yearly":
      d.setFullYear(d.getFullYear() + interval);
      break;
  }

  return formatIsoDate(d);
}

/** First run on or after anchor date. */
export function initialNextRunDate(
  anchorDate: string,
  schedule: RecurringSchedule,
): string {
  const anchor = parseIsoDate(anchorDate);
  if (schedule.frequency === "monthly" && schedule.dayOfMonth) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), schedule.dayOfMonth);
    if (d < anchor) d.setMonth(d.getMonth() + 1);
    const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(schedule.dayOfMonth, lastDay));
    return formatIsoDate(d);
  }
  if (schedule.frequency === "weekly" && schedule.weekday != null) {
    const d = new Date(anchor);
    const diff = (schedule.weekday - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + diff);
    return formatIsoDate(d);
  }
  return anchorDate;
}

export interface GenerateRecurringResult {
  processed: number;
  created: number;
}

/** Insert due recurring transactions and advance next_run_date. */
export async function generateDueRecurringTransactions(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<GenerateRecurringResult> {
  const due = await db
    .select()
    .from(recurringRules)
    .where(and(eq(recurringRules.active, true), eq(recurringRules.autoCommit, true), lte(recurringRules.nextRunDate, asOf)));

  let created = 0;

  for (const rule of due) {
    if (rule.endDate && rule.endDate < asOf) {
      await db
        .update(recurringRules)
        .set({ active: false })
        .where(eq(recurringRules.id, rule.id));
      continue;
    }

    const schedule: RecurringSchedule = {
      frequency: rule.frequency,
      interval: rule.interval,
      dayOfMonth: rule.dayOfMonth,
      weekday: rule.weekday,
    };

    // Atomic per rule: acquire row-level lock + idempotency guard so concurrent
    // workers or retries can never double-post the same recurring occurrence.
    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(recurringRules)
        .where(eq(recurringRules.id, rule.id))
        .for("update")
        .limit(1);

      if (!fresh || !fresh.active || !fresh.autoCommit || fresh.nextRunDate > asOf) {
        return;
      }

      let runDate = fresh.nextRunDate;
      while (runDate <= asOf) {
        if (fresh.endDate && runDate > fresh.endDate) break;

        const occurredAt = parseIsoDate(runDate);
        const [existingTx] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            and(
              eq(transactions.recurringRuleId, fresh.id),
              eq(transactions.occurredAt, occurredAt),
              eq(transactions.source, "recurring"),
            ),
          )
          .limit(1);

        if (!existingTx) {
          await tx.insert(transactions).values({
            userId: fresh.userId,
            accountId: fresh.accountId,
            transferAccountId: fresh.kind === "transfer" ? fresh.transferAccountId : null,
            categoryId: fresh.kind === "transfer" ? null : fresh.categoryId,
            type: fresh.kind,
            amountMinor: fresh.amountMinor,
            currency: fresh.currency,
            occurredAt,
            note: fresh.note ?? fresh.name,
            source: "recurring",
            recurringRuleId: fresh.id,
          });
          created += 1;
        }

        runDate = advanceRecurringDate(runDate, schedule);
      }

      await tx
        .update(recurringRules)
        .set({ nextRunDate: runDate })
        .where(eq(recurringRules.id, fresh.id));
    });
  }

  return { processed: due.length, created };
}
