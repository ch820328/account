import { describe, expect, it } from "vitest";
import {
  getTaipeiDateIso,
  getTaipeiDateParts,
  getTaipeiMonthBounds,
  getTaipeiMonthKey,
  offsetMonthKey,
} from "./dates";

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
});
