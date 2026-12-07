import { describe, expect, it } from "vitest";
import { daysUntilDayOfMonth, detectSubscriptionPriceHikes } from "./financial-radar";

describe("financial-radar helpers", () => {
  it("computes daysUntilDayOfMonth across month wrap", () => {
    expect(daysUntilDayOfMonth(10, 12, 30)).toBe(2);
    expect(daysUntilDayOfMonth(12, 12, 30)).toBe(0);
    expect(daysUntilDayOfMonth(29, 2, 30)).toBe(3);
  });

  it("detects recurring subscription price hikes > 5% and >= NT$10", () => {
    const alerts = detectSubscriptionPriceHikes([
      { merchantKey: "Netflix", occurredAt: "2026-10-15", amountMinor: 39000n },
      { merchantKey: "Netflix", occurredAt: "2026-11-15", amountMinor: 46000n },
      { merchantKey: "Spotify", occurredAt: "2026-10-15", amountMinor: 14900n },
      { merchantKey: "Spotify", occurredAt: "2026-11-15", amountMinor: 14900n },
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.title).toContain("Netflix");
    expect(alerts[0]!.detail).toContain("+17.9%");
  });
});
