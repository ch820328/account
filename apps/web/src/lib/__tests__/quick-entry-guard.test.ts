import { beforeEach, describe, expect, it } from "vitest";
import {
  _resetQuickEntryGuardsForTests,
  checkQuickEntryRateLimit,
  getIdempotentReceipt,
  saveIdempotentReceipt,
} from "@/lib/quick-entry-guard";

describe("quick-entry-guard (rate limit & idempotency)", () => {
  beforeEach(() => {
    _resetQuickEntryGuardsForTests();
  });

  it("enforces sliding-window per-token rate limit and resets after window", () => {
    const tokenKey = "token-hash-1";
    const t0 = 1_700_000_000_000;

    expect(checkQuickEntryRateLimit(tokenKey, t0, 2)).toEqual({ allowed: true, retryAfterSec: 0 });
    expect(checkQuickEntryRateLimit(tokenKey, t0 + 1000, 2)).toEqual({ allowed: true, retryAfterSec: 0 });

    const blocked = checkQuickEntryRateLimit(tokenKey, t0 + 2000, 2);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(58);

    // After 60s window expires for first timestamp, allows again
    expect(checkQuickEntryRateLimit(tokenKey, t0 + 60_001, 2)).toEqual({ allowed: true, retryAfterSec: 0 });
  });

  it("returns deduplicated cached receipt for identical idempotency key within TTL", () => {
    const key = "token-hash-1:apple-pay-tx-99";
    const t0 = 1_700_000_000_000;

    expect(getIdempotentReceipt(key, t0)).toBeNull();

    saveIdempotentReceipt(
      key,
      {
        ok: true,
        id: "tx-uuid-1",
        accountName: "中國信託",
        categoryName: "餐飲",
        amountMinor: "12500",
        currency: "TWD",
      },
      t0,
    );

    const replay = getIdempotentReceipt(key, t0 + 5000);
    expect(replay?.id).toBe("tx-uuid-1");
    expect(replay?.deduplicated).toBe(true);

    // Expires after 24h TTL
    expect(getIdempotentReceipt(key, t0 + 24 * 3600 * 1000 + 1)).toBeNull();
  });
});
