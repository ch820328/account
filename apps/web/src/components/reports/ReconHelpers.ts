import { stripCategoryIcon } from "@acc/core/pillars";
import { formatShortDate } from "@/lib/format";
import { accountIcon } from "@/lib/labels";

export { accountIcon, formatShortDate as formatDate, stripCategoryIcon as stripEmojiPrefix };

export function shiftMonth(monthStr: string, delta: number): string {
  const [yStr, mStr] = monthStr.split("-");
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export type ReconTypeFilter =
  | "all"
  | "expense"
  | "income"
  | "transfer"
  | "unscheduled"
  | "uncategorized";
