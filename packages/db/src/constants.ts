/* ------------------------------------------------------------------ */
/* Pure domain enum constants (client-safe: zero drizzle-orm imports). */
/* ------------------------------------------------------------------ */

export const ACCOUNT_TYPES = [
  "cash",
  "bank",
  "credit",
  "broker",
  "wallet",
  "loan",
  "mortgage",
] as const;

export const LIABILITY_ACCOUNT_TYPES = ["credit", "loan", "mortgage"] as const;
export const CATEGORY_KINDS = ["income", "expense"] as const;
export const TRANSACTION_TYPES = ["income", "expense", "transfer"] as const;

/** Recurring rules can also model scheduled transfers between accounts. */
export const RECURRING_KINDS = ["income", "expense", "transfer"] as const;

/** Where a transaction came from — manual entry vs an automated schedule. */
export const TRANSACTION_SOURCES = [
  "manual",
  "recurring",
  "payroll",
  "installment",
  "loan",
  "rsu",
  "csv",
  "quick_api",
  "reconciliation",
] as const;

export const RULE_MATCH_TYPES = ["contains", "regex"] as const;
export const FREQUENCIES = ["daily", "weekly", "monthly", "yearly"] as const;
export const PAYROLL_LINE_KINDS = ["earning", "deduction"] as const;
export const RSU_VEST_STATUSES = ["pending", "vested", "sold"] as const;
export const MARKETS = ["TW", "US"] as const;
export const INSTRUMENT_TYPES = ["stock", "etf", "fund", "crypto"] as const;

/** Personal IOU ledger entry kinds (money lent to / borrowed from a person). */
export const LOAN_LEDGER_KINDS = ["lend", "collect", "borrow", "repay"] as const;
