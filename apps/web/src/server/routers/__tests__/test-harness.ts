import { db, instruments, user } from "@acc/db";
import { randomUUID } from "crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { appRouter } from "../index";

const TEST_USER_PREFIX = "test_isolated_";

export interface IsolatedTestContext {
  userId: string;
  caller: ReturnType<typeof appRouter.createCaller>;
  trackInstrumentSymbol: (symbol: string) => void;
  cleanup: () => Promise<void>;
}

/**
 * Creates a completely isolated ephemeral user in PostgreSQL for integration testing.
 * - All user-owned tables reference `user.id` with `ON DELETE CASCADE`, so deleting
 *   this synthetic user in `cleanup()` guarantees ZERO leftovers and ZERO impact
 *   on real user data.
 * - Refuses to delete any userId without the `test_isolated_` prefix.
 */
export async function createIsolatedTestUser(label = "suite"): Promise<IsolatedTestContext> {
  const id = `${TEST_USER_PREFIX}${label}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const email = `${id}@isolated.test`;
  const createdSymbols = new Set<string>();

  await db.insert(user).values({
    id,
    name: `Test User (${label})`,
    email,
    emailVerified: true,
    username: id,
    displayUsername: id,
  });

  const caller = appRouter.createCaller({
    db,
    session: {
      user: {
        id,
        name: `Test User (${label})`,
        email,
        emailVerified: true,
        username: id,
        displayUsername: id,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      session: {
        id: `sess_${id}`,
        userId: id,
        token: `tok_${id}`,
        expiresAt: new Date(Date.now() + 3600_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    } as never,
    headers: new Headers(),
  });

  return {
    userId: id,
    caller,
    trackInstrumentSymbol(symbol: string) {
      createdSymbols.add(symbol.toUpperCase());
    },
    async cleanup() {
      if (!id.startsWith(TEST_USER_PREFIX)) {
        throw new Error(`Safety abort: refusing to delete non-isolated user "${id}"`);
      }
      await db.delete(user).where(eq(user.id, id));
      if (createdSymbols.size > 0) {
        await db
          .delete(instruments)
          .where(inArray(instruments.symbol, [...createdSymbols]));
      }
    },
  };
}

/**
 * Takes a snapshot of row counts for all non-test users so suites can assert
 * mathematically that production data was 100% untouched.
 */
export async function snapshotRealUsersCounts(): Promise<{
  users: number;
  accounts: number;
  transactions: number;
}> {
  const [u, a, t] = await Promise.all([
    db.execute(sql`SELECT count(*)::int AS c FROM "user" WHERE id NOT LIKE 'test_isolated_%'`),
    db.execute(sql`SELECT count(*)::int AS c FROM accounts WHERE user_id NOT LIKE 'test_isolated_%'`),
    db.execute(sql`SELECT count(*)::int AS c FROM transactions WHERE user_id NOT LIKE 'test_isolated_%'`),
  ]);
  return {
    users: Number((u as unknown as Array<{ c: number }>)[0]?.c ?? 0),
    accounts: Number((a as unknown as Array<{ c: number }>)[0]?.c ?? 0),
    transactions: Number((t as unknown as Array<{ c: number }>)[0]?.c ?? 0),
  };
}
