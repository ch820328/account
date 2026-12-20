import { describe, expect, it } from "vitest";
import { partitionRefundedCreditPairs } from "@/lib/credit-refunds";
import { accountingMonthForIso, formatAccountingMonthRange, formatAccountingYearRange } from "@/lib/labels";
import { accountIcon, shiftMonth, stripEmojiPrefix } from "@/components/reports/ReconHelpers";

describe("web UI helpers", () => {
  it("shifts YYYY-MM across year boundaries", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-06", 2)).toBe("2026-08");
  });

  it("formats account icons and strips emoji prefixes", () => {
    expect(accountIcon("credit")).toBe("💳");
    expect(accountIcon("loan")).toBe("🏠");
    expect(stripEmojiPrefix("🍱 食")).toBe("食");
  });

  it("partitions credit card charge + refund pairs cleanly", () => {
    const res = partitionRefundedCreditPairs([
      {
        id: "exp-1",
        accountId: "card-1",
        accountType: "credit",
        type: "expense",
        amountMinor: 199000n,
        currency: "TWD",
        occurredAt: "2026-11-26T12:00:00Z",
        statementMonth: "2026-12",
        statementSummary: "優食台灣股份有限公司 (5842)",
        note: null,
      },
      {
        id: "ref-1",
        accountId: "card-1",
        accountType: "credit",
        type: "income",
        amountMinor: 199000n,
        currency: "TWD",
        occurredAt: "2026-11-26T12:00:00Z",
        statementMonth: "2026-12",
        statementSummary: "優食台灣股份有限公司 (5842)",
        note: null,
      },
      {
        id: "exp-2",
        accountId: "card-1",
        accountType: "credit",
        type: "expense",
        amountMinor: 39500n,
        currency: "TWD",
        occurredAt: "2026-12-01T12:00:00Z",
        statementMonth: "2026-12",
        statementSummary: "DIGITALOCEAN.COM (5842)",
        note: null,
      },
    ]);

    expect(res.refundedPairs).toHaveLength(1);
    expect(res.refundedExpenseIds.has("exp-1")).toBe(true);
    expect(res.matchedRefundIds.has("ref-1")).toBe(true);
    expect(res.refundedExpenseIds.has("exp-2")).toBe(false);
  });

  it("formats payday-anchored month and year ranges for reports and headers", () => {
    expect(formatAccountingMonthRange("2026-11", 25)).toBe("11/1 ~ 11/24");
    expect(formatAccountingMonthRange("2026-12", 25)).toBe("11/25 ~ 12/24");
    expect(formatAccountingMonthRange("2027-01", 25)).toBe("2026/12/25 ~ 2027/1/24");
    expect(formatAccountingMonthRange("2027-02", 25)).toBe("1/25 ~ 2/24");
    expect(formatAccountingYearRange(2027, 25)).toBe("2026/12/25 ~ 2027/12/24");
    expect(formatAccountingMonthRange("2027-01", 10)).toBe("2026/12/10 ~ 2027/1/9");
    expect(formatAccountingMonthRange("2027-01", 1)).toBe("1/1 ~ 1/31");
    expect(accountingMonthForIso("2026-11-25T10:00:00+08:00", 25)).toBe("2026-12");
    expect(accountingMonthForIso("2026-12-25T10:00:00+08:00", 25)).toBe("2027-01");
  });
});
