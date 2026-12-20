export function parseIsoDate(iso: string): Date {
  const parts = iso.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return new Date(y, m - 1, d);
}

export function formatIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

type Frequency = "daily" | "weekly" | "monthly" | "yearly";

export interface RecurringSchedule {
  frequency: Frequency;
  interval: number;
  dayOfMonth: number | null;
  weekday: number | null;
}

/** Advance one occurrence from a given date (exclusive of `from`). */
export function advanceRecurringDate(from: string, schedule: RecurringSchedule): string {
  const d = parseIsoDate(from);
  const interval = schedule.interval || 1;

  switch (schedule.frequency) {
    case "daily":
      d.setDate(d.getDate() + interval);
      break;
    case "weekly": {
      const target = schedule.weekday ?? d.getDay();
      d.setDate(d.getDate() + 7 * interval);
      const diff = (target - d.getDay() + 7) % 7;
      d.setDate(d.getDate() + diff);
      break;
    }
    case "monthly": {
      const dom = schedule.dayOfMonth ?? d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + interval);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(dom, lastDay));
      break;
    }
    case "yearly": {
      const dom = d.getDate();
      d.setDate(1);
      d.setFullYear(d.getFullYear() + interval);
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(dom, lastDay));
      break;
    }
  }

  return formatIsoDate(d);
}

/** First run on or after anchor date. */
export function initialNextRunDate(
  anchorDate: string,
  schedule: RecurringSchedule,
): string {
  const anchor = parseIsoDate(anchorDate);
  if (schedule.frequency === "monthly" && schedule.dayOfMonth) {
    let targetYear = anchor.getFullYear();
    let targetMonth = anchor.getMonth();
    let lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
    let d = new Date(targetYear, targetMonth, Math.min(schedule.dayOfMonth, lastDay));
    if (d < anchor) {
      targetMonth += 1;
      lastDay = new Date(targetYear, targetMonth + 1, 0).getDate();
      d = new Date(targetYear, targetMonth, Math.min(schedule.dayOfMonth, lastDay));
    }
    return formatIsoDate(d);
  }
  if (schedule.frequency === "weekly" && schedule.weekday != null) {
    const d = new Date(anchor);
    const diff = (schedule.weekday - d.getDay() + 7) % 7;
    d.setDate(d.getDate() + diff);
    return formatIsoDate(d);
  }
  return anchorDate;
}
