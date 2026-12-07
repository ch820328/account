export function shiftMonth(monthStr: string, delta: number): string {
  const [yStr, mStr] = monthStr.split("-");
  const d = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function formatDate(d: Date | string): string {
  const dt = new Date(d);
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}

export function accountIcon(type: string | null | undefined): string {
  if (type === "credit") return "💳";
  if (type === "cash") return "💵";
  if (type === "investment" || type === "broker") return "📈";
  if (type === "loan") return "🏠";
  return "🏦";
}

export function stripEmojiPrefix(name: string): string {
  return name.replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+\s*/, "").trim() || name;
}

export type ReconTypeFilter =
  | "all"
  | "expense"
  | "income"
  | "transfer"
  | "unscheduled"
  | "uncategorized";
