export interface GroupableTransaction {
  id: string;
  source?: string | null;
  occurredAt: Date | string;
  note?: string | null;
  type?: string | null;
  amountMinor: bigint | string;
  currency?: string | null;
  [key: string]: unknown;
}

export interface DayGroup<T extends GroupableTransaction = GroupableTransaction> {
  dateKey: string;
  dayNumber: number;
  items: T[];
  totalMinor: bigint;
  currency: string;
}

export interface PeriodGroup<T extends GroupableTransaction = GroupableTransaction> {
  id: string;
  sortKey: string;
  title: string;
  subTitle: string;
  isInstallment?: boolean;
  badgeBg: string;
  badgeBorder: string;
  badgeColor: string;
  accentColor: string;
  icon: string;
  dayGroups: DayGroup<T>[];
  totalMinor: bigint;
  currency: string;
  itemCount: number;
  _dayMap?: Map<string, DayGroup<T>>;
}

export function getLocalDateKey(dateInput: Date | string): string {
  const dt = new Date(dateInput);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDayHeader(dateKey: string): { title: string; weekday: string } {
  const parts = dateKey.split("-").map(Number);
  const dt = new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
  const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const day = String(dt.getDate()).padStart(2, "0");
  const y = dt.getFullYear();
  const weekday = `星期${weekdays[dt.getDay()]}`;
  return {
    title: `${y}/${m}/${day}`,
    weekday,
  };
}

export function isInstallmentTx(t: GroupableTransaction): boolean {
  if (t.source === "installment") return true;
  if (!t.note) return false;
  // Matches:
  // 1. Keyword "分期", "期數"
  // 2. Bank patterns: "單筆０４－０６", "分期06-06", "單筆 04/06" (full-width or half-width numbers)
  // 3. Parentheses notation: "(04/06)", "(分期 04/06)"
  const pattern =
    /(?:(?:單筆|分期)\s*[\d０-９]{1,2}\s*[－\-\/]\s*[\d０-９]{1,2}|\(\s*(?:分期\s*)?[\d０-９]{1,2}\s*[\/\-－]\s*[\d０-９]{1,2}\s*\)|分期|期數)/;
  return pattern.test(t.note);
}

/**
 * Groups credit card transactions into:
 * 1. "分期" (Installment) group pinned at the top if present.
 * 2. Decade groups: 上旬 (1~10), 中旬 (11~20), 下旬 (21~end).
 * 3. Daily sub-groups inside each decade group.
 */
export function groupCreditTransactions<T extends GroupableTransaction = GroupableTransaction>(
  rows: T[],
  sortDirection: "asc" | "desc" = "asc"
): { periodGroups: PeriodGroup<T>[]; hasInstallments: boolean } {
  if (!rows || rows.length === 0) {
    return { periodGroups: [], hasInstallments: false };
  }

  const baseCurrency = rows[0]?.currency || "TWD";
  const installmentRows: T[] = [];
  const regularRows: T[] = [];

  for (const t of rows) {
    if (isInstallmentTx(t)) {
      installmentRows.push(t);
    } else {
      regularRows.push(t);
    }
  }

  // 1. Build Installment Group (if any)
  let installmentGroup: PeriodGroup<T> | null = null;
  if (installmentRows.length > 0) {
    const instDayMap = new Map<string, DayGroup<T>>();
    let totalMinor = 0n;

    for (const t of installmentRows) {
      const key = getLocalDateKey(t.occurredAt);
      const dayNum = parseInt(key.slice(8), 10) || 1;
      if (!instDayMap.has(key)) {
        instDayMap.set(key, {
          dateKey: key,
          dayNumber: dayNum,
          items: [],
          totalMinor: 0n,
          currency: t.currency || "TWD",
        });
      }
      const dg = instDayMap.get(key)!;
      dg.items.push(t);
      if (t.type === "expense") {
        dg.totalMinor += BigInt(t.amountMinor);
        totalMinor += BigInt(t.amountMinor);
      } else if (t.type === "income") {
        dg.totalMinor -= BigInt(t.amountMinor);
        totalMinor -= BigInt(t.amountMinor);
      }
    }

    const sortedInstDayGroups = Array.from(instDayMap.values()).sort((a, b) =>
      sortDirection === "desc"
        ? b.dateKey.localeCompare(a.dateKey)
        : a.dateKey.localeCompare(b.dateKey)
    );

    installmentGroup = {
      id: "installment",
      sortKey: "0000-00-0",
      title: "分期",
      subTitle: "分期付款排程",
      isInstallment: true,
      badgeBg: "rgba(168, 85, 247, 0.14)",
      badgeBorder: "rgba(168, 85, 247, 0.4)",
      badgeColor: "#c084fc",
      accentColor: "#a855f7",
      icon: "💳",
      dayGroups: sortedInstDayGroups,
      totalMinor,
      currency: baseCurrency,
      itemCount: installmentRows.length,
    };
  }

  // 2. Build Regular Dynamic Decade Groups (上旬、中旬、下旬)
  const periodMap = new Map<string, PeriodGroup<T>>();

  for (const t of regularRows) {
    const dt = new Date(t.occurredAt);
    const y = dt.getFullYear();
    const m = dt.getMonth() + 1;
    const d = dt.getDate();

    let decade = 1;
    let title = `${m}/1 ~ 10`;
    let subTitle = `${m}月上旬`;
    let icon = "🌱";
    let badgeBg = "rgba(99, 102, 241, 0.12)";
    let badgeBorder = "rgba(99, 102, 241, 0.35)";
    let badgeColor = "#818cf8";
    let accentColor = "#6366f1";

    if (d <= 10) {
      decade = 1;
      title = `${m}/1 ~ 10`;
      subTitle = `${m}月上旬`;
      icon = "🌱";
      badgeBg = "rgba(99, 102, 241, 0.12)";
      badgeBorder = "rgba(99, 102, 241, 0.35)";
      badgeColor = "#818cf8";
      accentColor = "#6366f1";
    } else if (d <= 20) {
      decade = 2;
      title = `${m}/11 ~ 20`;
      subTitle = `${m}月中旬`;
      icon = "☀️";
      badgeBg = "rgba(56, 189, 248, 0.12)";
      badgeBorder = "rgba(56, 189, 248, 0.35)";
      badgeColor = "#38bdf8";
      accentColor = "#0284c7";
    } else {
      decade = 3;
      const lastDay = new Date(y, m, 0).getDate();
      title = `${m}/21 ~ ${lastDay}`;
      subTitle = `${m}月下旬`;
      icon = "🌙";
      badgeBg = "rgba(244, 114, 182, 0.12)";
      badgeBorder = "rgba(244, 114, 182, 0.35)";
      badgeColor = "#f472b6";
      accentColor = "#db2777";
    }

    const periodKey = `${y}-${String(m).padStart(2, "0")}-${decade}`;

    if (!periodMap.has(periodKey)) {
      periodMap.set(periodKey, {
        id: periodKey,
        sortKey: periodKey,
        title,
        subTitle,
        icon,
        badgeBg,
        badgeBorder,
        badgeColor,
        accentColor,
        dayGroups: [],
        totalMinor: 0n,
        currency: baseCurrency,
        itemCount: 0,
        _dayMap: new Map<string, DayGroup<T>>(),
      });
    }

    const period = periodMap.get(periodKey)!;
    period.itemCount += 1;
    if (t.type === "expense") {
      period.totalMinor += BigInt(t.amountMinor);
    } else if (t.type === "income") {
      period.totalMinor -= BigInt(t.amountMinor);
    }

    // Add directly to day group in O(1)
    const dateKey = getLocalDateKey(t.occurredAt);
    if (period._dayMap) {
      if (!period._dayMap.has(dateKey)) {
        period._dayMap.set(dateKey, {
          dateKey,
          dayNumber: d,
          items: [],
          totalMinor: 0n,
          currency: t.currency || "TWD",
        });
      }
      const dg = period._dayMap.get(dateKey)!;
      dg.items.push(t);
      if (t.type === "expense") {
        dg.totalMinor += BigInt(t.amountMinor);
      } else if (t.type === "income") {
        dg.totalMinor -= BigInt(t.amountMinor);
      }
    }
  }

  // Sort day groups inside each period
  for (const period of periodMap.values()) {
    period.dayGroups = Array.from(period._dayMap?.values() ?? []).sort((a, b) =>
      sortDirection === "desc"
        ? b.dateKey.localeCompare(a.dateKey)
        : a.dateKey.localeCompare(b.dateKey)
    );
  }

  // Sort regular dynamic period groups by chronological key
  const sortedRegularPeriods = Array.from(periodMap.values()).sort((a, b) =>
    sortDirection === "desc"
      ? b.sortKey.localeCompare(a.sortKey)
      : a.sortKey.localeCompare(b.sortKey)
  );

  // Installment is always placed at the very top
  const finalGroups = installmentGroup
    ? [installmentGroup, ...sortedRegularPeriods]
    : sortedRegularPeriods;

  return {
    periodGroups: finalGroups,
    hasInstallments: Boolean(installmentGroup),
  };
}
