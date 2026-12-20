import { describe, expect, it } from "vitest";
import {
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getAccountingYearBounds,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getTaipeiMonthBounds,
  getTaipeiMonthKey,
  offsetMonthKey,
} from "./dates";
import { prorateTransactionByPeriod } from "./annual-budgets";

describe("dates (Taipei UTC+8 helpers)", () => {
  it("converts UTC timestamps across midnight into correct Taipei dates", () => {
    // 2026-11-30 16:30:00 UTC === 2026-12-01 00:30:00 Asia/Taipei
    const d = new Date("2026-11-30T16:30:00.000Z");
    expect(getTaipeiDateParts(d)).toEqual({ year: 2026, month: 12, day: 1 });
    expect(getTaipeiDateIso(d)).toBe("2026-12-01");
    expect(getTaipeiMonthKey(d)).toBe("2026-12");
  });

  it("computes exact UTC+8 month boundaries", () => {
    const { start, end } = getTaipeiMonthBounds("2026-11");
    expect(start.toISOString()).toBe("2026-10-31T16:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T16:00:00.000Z");
  });

  it("offsets month keys across year boundaries cleanly", () => {
    expect(offsetMonthKey("2026-01", -1)).toBe("2025-12");
    expect(offsetMonthKey("2026-12", 1)).toBe("2027-01");
    expect(offsetMonthKey("2026-11", -2)).toBe("2026-09");
  });

  it("applies payday-anchored boundaries (25th inclusive) from 2026-11-25 onward", () => {
    const nov26Bounds = getAccountingMonthBounds("2026-11");
    expect(getTaipeiDateIso(nov26Bounds.start)).toBe("2026-11-01");
    expect(getTaipeiDateIso(nov26Bounds.end)).toBe("2026-11-25");

    const dec26Bounds = getAccountingMonthBounds("2026-12");
    expect(getTaipeiDateIso(dec26Bounds.start)).toBe("2026-11-25");
    expect(getTaipeiDateIso(dec26Bounds.end)).toBe("2026-12-25");

    const jan27Bounds = getAccountingMonthBounds("2027-01");
    expect(getTaipeiDateIso(jan27Bounds.start)).toBe("2026-12-25");
    expect(getTaipeiDateIso(jan27Bounds.end)).toBe("2027-01-25");

    const feb27Bounds = getAccountingMonthBounds("2027-02");
    expect(getTaipeiDateIso(feb27Bounds.start)).toBe("2027-01-25");
    expect(getTaipeiDateIso(feb27Bounds.end)).toBe("2027-02-25");

    const yr27Bounds = getAccountingYearBounds(2027);
    expect(getTaipeiDateIso(yr27Bounds.start)).toBe("2026-12-25");
    expect(getTaipeiDateIso(yr27Bounds.end)).toBe("2027-12-25");

    expect(getAccountingMonthKey("2026-11-24T23:59:59+08:00")).toBe("2026-11");
    expect(getAccountingMonthKey("2026-11-25T00:00:00+08:00")).toBe("2026-12");
    expect(getAccountingMonthKey("2026-12-24T23:59:59+08:00")).toBe("2026-12");
    expect(getAccountingMonthKey("2026-12-25T00:00:00+08:00")).toBe("2027-01");
    expect(getAccountingMonthKey("2027-01-24T23:59:59+08:00")).toBe("2027-01");
    expect(getAccountingMonthKey("2027-01-25T00:00:00+08:00")).toBe("2027-02");
  });

  it("supports configurable paydayDay values (e.g. 10, 31 with Feb clamping, and 1)", () => {
    // Custom payday = 10th
    expect(getAccountingMonthKey("2026-12-09T23:59:59+08:00", 10)).toBe("2026-12");
    expect(getAccountingMonthKey("2026-12-10T00:00:00+08:00", 10)).toBe("2027-01");
    expect(getAccountingMonthKey("2027-01-09T23:59:59+08:00", 10)).toBe("2027-01");
    expect(getAccountingMonthKey("2027-01-10T00:00:00+08:00", 10)).toBe("2027-02");

    const jan10 = getAccountingMonthBounds("2027-01", 10);
    expect(getTaipeiDateIso(jan10.start)).toBe("2026-12-10");
    expect(getTaipeiDateIso(jan10.end)).toBe("2027-01-10");

    // Custom payday = 31st -> February clamps to Feb 28 (non-leap 2027)
    const feb31 = getAccountingMonthBounds("2027-02", 31);
    expect(getTaipeiDateIso(feb31.start)).toBe("2027-01-31");
    expect(getTaipeiDateIso(feb31.end)).toBe("2027-02-28");

    const mar31 = getAccountingMonthBounds("2027-03", 31);
    expect(getTaipeiDateIso(mar31.start)).toBe("2027-02-28");
    expect(getTaipeiDateIso(mar31.end)).toBe("2027-03-31");

    expect(getAccountingMonthKey("2027-02-27T23:59:59+08:00", 31)).toBe("2027-02");
    expect(getAccountingMonthKey("2027-02-28T00:00:00+08:00", 31)).toBe("2027-03");

    // Payday = 1st -> aligns directly with calendar months
    const jan1 = getAccountingMonthBounds("2027-01", 1);
    expect(getTaipeiDateIso(jan1.start)).toBe("2027-01-01");
    expect(getTaipeiDateIso(jan1.end)).toBe("2027-02-01");
    expect(getAccountingMonthKey("2026-12-31T23:59:59+08:00", 1)).toBe("2026-12");
    expect(getAccountingMonthKey("2027-01-01T00:00:00+08:00", 1)).toBe("2027-01");
  });

  it("prorates utility billing intervals across payday-anchored periods", () => {
    // 36-day bill (2026-12-20 ~ 2027-01-24), total $3,600 -> $100/day
    const amount = 360000n;
    // With paydayDay = 25: Dec 20..24 (5 days) in 2026-12, Dec 25..Jan 24 (31 days) in 2027-01
    const res2026 = prorateTransactionByPeriod(amount, "2026-12-20", "2027-01-24", 2026, 25);
    const res2027 = prorateTransactionByPeriod(amount, "2026-12-20", "2027-01-24", 2027, 25);
    expect(res2026.get(12)).toBe(50000n);
    expect(res2027.get(1)).toBe(310000n);
    expect(res2027.get(2)).toBeUndefined();

    // With paydayDay = 10: Dec 20..Jan 09 (21 days) in 2027-01, Jan 10..Jan 24 (15 days) in 2027-02
    const res10 = prorateTransactionByPeriod(amount, "2026-12-20", "2027-01-24", 2027, 10);
    expect(res10.get(1)).toBe(210000n);
    expect(res10.get(2)).toBe(150000n);
  });
});
