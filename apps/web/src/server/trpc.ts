import { db } from "@acc/db";
import { TRPCError, initTRPC } from "@trpc/server";
import superjson from "superjson";
import { auth } from "./auth";

export async function createContext(opts: { headers: Headers }) {
  const session = await auth.api.getSession({ headers: opts.headers });
  return { db, session, headers: opts.headers };
}

export type Context = Awaited<ReturnType<typeof createContext>>;

// ---------------------------------------------------------------------------
// Rate Limiter Interface & In-Memory Implementation
// (Expandable to RedisRateLimiter for multi-instance / edge deployments)
// ---------------------------------------------------------------------------
export interface RateLimiter {
  check(key: string, limit?: number, windowMs?: number): Promise<boolean> | boolean;
}

export class MemoryRateLimiter implements RateLimiter {
  private buckets = new Map<string, { count: number; resetAt: number }>();
  private readonly maxBuckets: number;

  constructor(maxBuckets = 10_000) {
    this.maxBuckets = maxBuckets;
  }

  check(key: string, limit = 120, windowMs = 60_000): boolean {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
    }
    bucket.count++;
    this.buckets.set(key, bucket);

    // Periodic cleanup to prevent unbounded memory growth
    if (this.buckets.size > this.maxBuckets) {
      for (const [k, v] of this.buckets) {
        if (now > v.resetAt) this.buckets.delete(k);
      }
    }

    return bucket.count <= limit;
  }
}

export const defaultRateLimiter: RateLimiter = new MemoryRateLimiter();

function getClientIp(headers: Headers): string {
  return (
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    headers.get("x-real-ip") ??
    "local"
  );
}

// ---------------------------------------------------------------------------
// tRPC setup
// ---------------------------------------------------------------------------
const t = initTRPC.context<Context>().create({
  // superjson preserves bigint (money minor units), Date, etc. across the wire.
  transformer: superjson,
});

export const router = t.router;
export const publicProcedure = t.procedure;

const rateLimitMiddleware = t.middleware(async ({ ctx, next }) => {
  const ip = getClientIp(ctx.headers);
  const allowed = await defaultRateLimiter.check(ip);
  if (!allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: "請求過於頻繁，請稍後再試（每分鐘上限 120 次）",
    });
  }
  return next();
});

export const protectedProcedure = t.procedure
  .use(rateLimitMiddleware)
  .use(({ ctx, next }) => {
    if (!ctx.session?.user) {
      throw new TRPCError({ code: "UNAUTHORIZED" });
    }
    return next({ ctx: { ...ctx, user: ctx.session.user } });
  });
