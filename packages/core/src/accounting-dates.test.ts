import { describe, expect, it } from "vitest";
import {
  getAccountingDateParts,
  getAccountingMonthBounds,
  getAccountingMonthKey,
  getAccountingYearBounds,
  getTaipeiDateIso,
  getTaipeiDateParts,
  getTaipeiMonthBounds,
  getTaipeiMonthKey,
  makeClampedTaipeiDate,
  offsetMonthKey,
  resolveAccountingYearProgress,
} from "./accounting-dates";

describe("accounting-dates helpers", () => {
  it("extracts exact Taipei UTC+8 date parts across UTC midnight boundary", () => {
    // 2026-12-24 20:00 UTC == 2026-12-25 04:00 Taipei
    const utcEvening = new Date("2026-12-24T20:00:00.000Z");
    expect(getTaipeiDateParts(utcEvening)).toEqual({ year: 2026, month: 12, day: 25 });
    expect(getTaipeiDateIso(utcEvening)).toBe("2026-12-25");
    expect(getTaipeiMonthKey(utcEvening)).toBe("2026-12");
  });

  it("clamps dayOfMonth cleanly on short months including leap/non-leap Feb", () => {
    expect(getTaipeiDateIso(makeClampedTaipeiDate(2026, 2, 31))).toBe("2026-02-28");
    expect(getTaipeiDateIso(makeClampedTaipeiDate(2024, 2, 31))).toBe("2024-02-29");
    expect(getTaipeiDateIso(makeClampedTaipeiDate(2026, 4, 31))).toBe("2026-04-30");
  });

  it("splits payday=25 accounting months and years cleanly on Dec 24 vs Dec 25", () => {
    const dec24Evening = new Date("2026-12-24T23:59:59+08:00");
    const dec25Morning = new Date("2026-12-25T00:00:00+08:00");

    expect(getAccountingDateParts(dec24Evening, 25)).toEqual({ year: 2026, month: 12, day: 24 });
    expect(getAccountingMonthKey(dec24Evening, 25)).toBe("2026-12");

    expect(getAccountingDateParts(dec25Morning, 25)).toEqual({ year: 2027, month: 1, day: 25 });
    expect(getAccountingMonthKey(dec25Morning, 25)).toBe("2027-01");

    const { start: janStart, end: janEnd } = getAccountingMonthBounds("2027-01", 25);
    expect(getTaipeiDateIso(janStart)).toBe("2026-12-25");
    expect(getTaipeiDateIso(janEnd)).toBe("2027-01-25");

    const { start: yrStart, end: yrEnd } = getAccountingYearBounds(2027, 25);
    expect(getTaipeiDateIso(yrStart)).toBe("2026-12-25");
    expect(getTaipeiDateIso(yrEnd)).toBe("2027-12-25");
  });

  it("falls back to calendar bounds when paydayDay=1", () => {
    const janBounds = getAccountingMonthBounds("2027-01", 1);
    const calJan = getTaipeiMonthBounds("2027-01");
    expect(janBounds.start.getTime()).toBe(calJan.start.getTime());
    expect(janBounds.end.getTime()).toBe(calJan.end.getTime());
    expect(offsetMonthKey("2027-01", -1)).toBe("2026-12");
  });

  it("resolves accounting year progress accurately for past, current, and future years", () => {
    const onDec25 = new Date("2026-12-25T10:00:00+08:00");
    expect(resolveAccountingYearProgress(2026, 25, onDec25)).toMatchObject({
      isCurrentYear: false,
      currentMonthIdx: 13,
    });
    expect(resolveAccountingYearProgress(2027, 25, onDec25)).toMatchObject({
      isCurrentYear: true,
      currentMonthIdx: 1,
    });
    expect(resolveAccountingYearProgress(2028, 25, onDec25)).toMatchObject({
      isCurrentYear: false,
      currentMonthIdx: 1,
    });
  });
});
