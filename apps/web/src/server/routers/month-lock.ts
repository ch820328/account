import { type Database, monthConfirmations } from "@acc/db";
import { getAccountingMonthKey, getUserPaydayDay } from "@acc/core";
import { TRPCError } from "@trpc/server";
import { and, eq } from "drizzle-orm";

/**
 * Server-side month-close lock guard (T5-1):
 * Blocks creating, updating, deleting, or restoring transactions in any confirmed/locked month.
 */
export async function assertMonthNotLocked(
  db: Database,
  userId: string,
  occurredAt: Date | string,
  statementMonth?: string | null,
): Promise<void> {
  const paydayDay = await getUserPaydayDay(db, userId);
  const fiscalMonth =
    statementMonth && /^\d{4}-\d{2}$/.test(statementMonth)
      ? statementMonth
      : getAccountingMonthKey(occurredAt, paydayDay);

  const [locked] = await db
    .select({ id: monthConfirmations.id })
    .from(monthConfirmations)
    .where(
      and(
        eq(monthConfirmations.userId, userId),
        eq(monthConfirmations.month, fiscalMonth),
        eq(monthConfirmations.confirmed, true),
      ),
    )
    .limit(1);

  if (locked) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `帳期 ${fiscalMonth} 已完成月結鎖帳，禁止新增、修改、刪除或還原交易。若需更正請先於月報頁解除鎖帳。`,
    });
  }
}
