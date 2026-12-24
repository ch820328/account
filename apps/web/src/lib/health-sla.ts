/** Max allowed staleness (hours) per scheduled job before health reports degraded. */
export const JOB_SLA_HOURS: Record<string, number> = {
  "fx-refresh": 36,
  "recurring-generate": 36,
  "net-worth-snapshot": 36,
  "db-backup": 36,
  "financial-radar": 36,
  // Runs weekdays (Mon-Fri), allow weekend gap + buffer
  "price-refresh": 96,
};

export function evaluateJobHealth(
  jobs: Record<string, { status: string; ranAt: string }>,
  nowMs = Date.now(),
): { staleJobs: string[]; failedJobs: string[]; status: "ok" | "degraded" } {
  const staleJobs: string[] = [];
  const failedJobs: string[] = [];

  for (const [name, info] of Object.entries(jobs)) {
    if (info.status === "error") {
      failedJobs.push(name);
    }
    const maxHours = JOB_SLA_HOURS[name];
    if (maxHours) {
      const ranMs = Date.parse(info.ranAt);
      if (!Number.isFinite(ranMs) || nowMs - ranMs > maxHours * 3600 * 1000) {
        staleJobs.push(name);
      }
    }
  }

  return {
    staleJobs,
    failedJobs,
    status: failedJobs.length > 0 || staleJobs.length > 0 ? "degraded" : "ok",
  };
}
