import { db, jobRuns } from "@acc/db";
import { evaluateJobHealth } from "@/lib/health-sla";
import { desc, sql } from "drizzle-orm";

/**
 * GET /api/health
 *
 * Returns service health status including DB connectivity, latest job run statuses,
 * and SLA freshness degradation alerts. Never cached.
 */
export async function GET() {
  const headers = { "Cache-Control": "no-store, max-age=0" };
  try {
    await db.execute(sql`SELECT 1`);

    const rows = await db
      .select({
        name: jobRuns.name,
        status: jobRuns.status,
        ranAt: jobRuns.ranAt,
      })
      .from(jobRuns)
      .orderBy(desc(jobRuns.ranAt))
      .limit(50);

    const jobStatus: Record<string, { status: string; ranAt: string }> = {};
    for (const row of rows) {
      if (!jobStatus[row.name]) {
        jobStatus[row.name] = {
          status: row.status,
          ranAt: row.ranAt instanceof Date ? row.ranAt.toISOString() : String(row.ranAt),
        };
      }
    }

    const { status, staleJobs, failedJobs } = evaluateJobHealth(jobStatus);

    return Response.json(
      {
        status,
        db: "connected",
        jobs: jobStatus,
        staleJobs,
        failedJobs,
        ts: new Date().toISOString(),
      },
      { status: 200, headers },
    );
  } catch {
    return Response.json(
      {
        status: "error",
        db: "unreachable",
        ts: new Date().toISOString(),
      },
      { status: 503, headers },
    );
  }
}
