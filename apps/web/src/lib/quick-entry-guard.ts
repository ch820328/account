/**
 * Sliding-window rate limit + idempotency cache for `POST /api/quick-entry`.
 * Protects single-user REST shortcuts against burst retries and duplicate entries.
 */

export interface QuickEntryReceipt {
  ok: true;
  id: string;
  accountName: string;
  categoryName: string | null;
  amountMinor: string;
  currency: string;
  deduplicated?: boolean;
}

const RATE_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 60;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

const requestLogByKey = new Map<string, number[]>();
const idempotencyCache = new Map<string, { expiresAt: number; receipt: QuickEntryReceipt }>();

export function checkQuickEntryRateLimit(
  key: string,
  nowMs: number = Date.now(),
  maxRequests: number = DEFAULT_MAX_REQUESTS,
): { allowed: boolean; retryAfterSec: number } {
  const cutoff = nowMs - RATE_WINDOW_MS;
  const timestamps = (requestLogByKey.get(key) ?? []).filter((t) => t > cutoff);

  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - nowMs) / 1000));
    requestLogByKey.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }

  timestamps.push(nowMs);
  requestLogByKey.set(key, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

export function getIdempotentReceipt(
  compositeKey: string,
  nowMs: number = Date.now(),
): QuickEntryReceipt | null {
  const entry = idempotencyCache.get(compositeKey);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs) {
    idempotencyCache.delete(compositeKey);
    return null;
  }
  return { ...entry.receipt, deduplicated: true };
}

export function saveIdempotentReceipt(
  compositeKey: string,
  receipt: QuickEntryReceipt,
  nowMs: number = Date.now(),
): void {
  if (idempotencyCache.size > 1000) {
    for (const [k, v] of idempotencyCache.entries()) {
      if (v.expiresAt <= nowMs) idempotencyCache.delete(k);
    }
  }
  idempotencyCache.set(compositeKey, {
    expiresAt: nowMs + IDEMPOTENCY_TTL_MS,
    receipt,
  });
}

export function _resetQuickEntryGuardsForTests(): void {
  requestLogByKey.clear();
  idempotencyCache.clear();
}
