import type { TransactionRow } from "@/components/TransactionList";
import {
  formatDayHeader,
  getLocalDateKey,
  groupCreditTransactions as coreGroupCreditTransactions,
  isInstallmentTx as coreIsInstallmentTx,
  type DayGroup as CoreDayGroup,
  type PeriodGroup as CorePeriodGroup,
} from "@acc/core/credit-grouping";

export type DayGroup = CoreDayGroup<TransactionRow>;
export type PeriodGroup = CorePeriodGroup<TransactionRow>;

export { formatDayHeader, getLocalDateKey };

export function isInstallmentTx(t: TransactionRow): boolean {
  return coreIsInstallmentTx(t);
}

export function groupCreditTransactions(
  rows: TransactionRow[],
  sortDirection: "asc" | "desc" = "asc"
): { periodGroups: PeriodGroup[]; hasInstallments: boolean } {
  return coreGroupCreditTransactions<TransactionRow>(rows, sortDirection);
}
