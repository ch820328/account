import { type Database, installmentSchedules, transactions } from "@acc/db";
import { and, eq, lte } from "drizzle-orm";
import { advanceRecurringDate, initialNextRunDate, parseIsoDate } from "./recurring";
import { todayIsoDate } from "./sync";

export interface GenerateInstallmentsResult {
  processed: number;
  created: number;
}

export async function generateDueInstallments(
  db: Database,
  asOf: string = todayIsoDate(),
): Promise<GenerateInstallmentsResult> {
  const due = await db
    .select()
    .from(installmentSchedules)
    .where(
      and(eq(installmentSchedules.active, true), lte(installmentSchedules.nextRunDate, asOf)),
    );

  let created = 0;

  for (const schedule of due) {
    if (
      schedule.totalPeriods != null &&
      schedule.completedPeriods >= schedule.totalPeriods
    ) {
      await db
        .update(installmentSchedules)
        .set({ active: false })
        .where(eq(installmentSchedules.id, schedule.id));
      continue;
    }

    const monthly = {
      frequency: "monthly" as const,
      interval: 1,
      dayOfMonth: schedule.dayOfMonth,
      weekday: null,
    };

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select()
        .from(installmentSchedules)
        .where(eq(installmentSchedules.id, schedule.id))
        .for("update")
        .limit(1);

      if (!fresh || !fresh.active || fresh.nextRunDate > asOf) {
        return;
      }

      let runDate = fresh.nextRunDate;
      let completed = fresh.completedPeriods;

      while (runDate <= asOf) {
        if (fresh.totalPeriods != null && completed >= fresh.totalPeriods) break;

        const occurredAt = parseIsoDate(runDate);
        const [existingTx] = await tx
          .select({ id: transactions.id })
          .from(transactions)
          .where(
            and(
              eq(transactions.installmentScheduleId, fresh.id),
              eq(transactions.occurredAt, occurredAt),
              eq(transactions.source, "installment"),
            ),
          )
          .limit(1);

        if (!existingTx) {
          await tx.insert(transactions).values({
            userId: fresh.userId,
            accountId: fresh.accountId,
            categoryId: fresh.categoryId,
            type: "expense",
            amountMinor: fresh.amountMinor,
            currency: fresh.currency,
            occurredAt,
            note: fresh.note ?? fresh.name,
            source: "installment",
            installmentScheduleId: fresh.id,
          });
          created += 1;
        }
        completed += 1;

        runDate = advanceRecurringDate(runDate, monthly);
      }

      const done = fresh.totalPeriods != null && completed >= fresh.totalPeriods;
      await tx
        .update(installmentSchedules)
        .set({
          nextRunDate: runDate,
          completedPeriods: completed,
          active: done ? false : fresh.active,
        })
        .where(eq(installmentSchedules.id, fresh.id));
    });
  }

  return { processed: due.length, created };
}

export function firstInstallmentDate(dayOfMonth: number, anchor?: string): string {
  return initialNextRunDate(anchor ?? todayIsoDate(), {
    frequency: "monthly",
    interval: 1,
    dayOfMonth,
    weekday: null,
  });
}
