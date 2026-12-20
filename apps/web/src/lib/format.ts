import { currencyExponent, money, toDecimalString } from "@acc/money";

/** Format bigint minor units with $ prefix and thousands separators as rounded integers. */
export function fmt(amountMinor: bigint, currency: string): string {
  const negative = amountMinor < 0n;
  const absMinor = negative ? -amountMinor : amountMinor;
  const exp = currencyExponent(currency);
  const absVal = Math.abs(Number(toDecimalString(money(absMinor, currency))));
  const num = new Intl.NumberFormat("zh-TW", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.round(absVal));
  const isTwd = currency.toUpperCase() === "TWD";
  const sym = isTwd ? "$" : `${currency} $`;
  return `${negative ? "−" : ""}${sym} ${num}`;
}

/** Convert bigint minor units to a rounded major integer for charts. */
export function toMajor(amountMinor: bigint, currency: string): number {
  const exp = currencyExponent(currency);
  return Math.round(Number(amountMinor) / 10 ** exp);
}

export function fmtDate(d: Date | string): string {
  if (!d) return "";
  if (d instanceof Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    return `${y}-${m}`;
  }
  return String(d).slice(0, 7);
}

/** Format Date or ISO string as local "YYYY/MM/DD". */
export function formatShortDate(d: Date | string): string {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return `${dt.getFullYear()}/${String(dt.getMonth() + 1).padStart(2, "0")}/${String(dt.getDate()).padStart(2, "0")}`;
}

/**
 * Compact TWD minor-unit formatter (e.g. "$12.5萬", "$296萬", "$8,500", or "12.5萬" when `showDollar: false`).
 */
export function fmtCompact(
  minor: bigint,
  opts?: { showDollar?: boolean; roundOver100Wan?: boolean },
): string {
  const showDollar = opts?.showDollar ?? true;
  const roundOver100Wan = opts?.roundOver100Wan ?? true;
  const v = Math.round(Number(minor) / 100);
  const abs = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  const prefix = showDollar ? "$" : "";
  if (abs >= 10000) {
    const wan = abs / 10000;
    const formatted =
      roundOver100Wan && wan >= 100
        ? String(Math.round(wan))
        : wan.toFixed(1).replace(/\.0$/, "");
    return `${sign}${prefix}${formatted}萬`;
  }
  return `${sign}${prefix}${abs.toLocaleString()}`;
}

/** Compact major-unit TWD formatter for long-horizon projections (億 / 萬). */
export function fmtWan(major: number): string {
  const sign = major < 0 ? "-" : "";
  const abs = Math.abs(major);
  if (abs >= 100_000_000) {
    return `${sign}${(abs / 100_000_000).toFixed(2).replace(/\.?0+$/, "")}億`;
  }
  if (abs >= 10_000) {
    const wan = abs / 10_000;
    return `${sign}${wan >= 100 ? Math.round(wan) : wan.toFixed(1).replace(/\.0$/, "")}萬`;
  }
  return `${sign}${Math.round(abs).toLocaleString()}`;
}

/** Convert TWD minor units (cents) to an integer TWD string for form inputs. */
export function minorToTwdStr(minor: bigint): string {
  return String(Math.round(Number(minor) / 100));
}

/** Parse a TWD integer string (allowing commas/spaces) into minor units (cents). */
export function twdStrToMinor(raw: string, opts?: { allowNegative?: boolean }): bigint {
  const cleaned = raw.replace(/[,\s$]/g, "");
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return 0n;
  if (!opts?.allowNegative && n <= 0) return 0n;
  return BigInt(Math.round(n * 100));
}

/**
 * Convert an absolute minor-unit amount to a decimal string suitable for `<AmountInput>` / `<input>`,
 * respecting currency exponent (e.g. TWD/USD = 2, JPY/KRW = 0).
 */
export function minorToDecimalInput(minor: bigint, currency: string): string {
  const absMinor = minor < 0n ? -minor : minor;
  const exp = currencyExponent(currency);
  if (exp === 0) return String(absMinor);
  const val = Number(absMinor) / 10 ** exp;
  return Number.isInteger(val) ? String(val) : val.toFixed(exp).replace(/0+$/, "").replace(/\.$/, "");
}

/** Format major-unit TWD integer as "NT$ 12,345". */
export function formatTwd(amount: number): string {
  return `NT$ ${Math.round(amount).toLocaleString("en-US")}`;
}

const ZOD_FIELD_LABELS: Record<string, string> = {
  name: "名稱",
  currency: "幣別",
  openingBalance: "目前餘額",
  bankCode: "銀行代碼",
  accountNumber: "銀行帳號",
};

/**
 * Safely extract a displayable message from an unknown caught value,
 * formatting JSON-encoded Zod issue arrays into localized Chinese messages.
 */
export function toErrorMessage(err: unknown, fallback = "操作失敗"): string {
  let msg: string;
  if (err instanceof Error && err.message) msg = err.message;
  else if (
    err &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    msg = (err as { message: string }).message;
  } else {
    msg = typeof err === "string" ? err : "";
  }
  if (!msg) return fallback;
  if (msg.startsWith("[") && msg.endsWith("]")) {
    try {
      const parsed = JSON.parse(msg);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const first = parsed[0] as { path?: (string | number)[]; message?: string };
        const path = String(first.path?.[0] ?? "");
        const field = ZOD_FIELD_LABELS[path] || path;
        const m = String(first.message ?? "");
        if (m.includes("at least 1 character") || m.includes("Required")) {
          return `${field || "欄位"}不能為空`;
        }
        return `${field ? `${field}：` : ""}${m}`;
      }
    } catch {
      // Fall back to raw message if not valid JSON
    }
  }
  return msg;
}
