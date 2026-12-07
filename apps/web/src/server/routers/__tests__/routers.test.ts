import { describe, expect, it } from "vitest";
import { db } from "@acc/db";
import { appRouter } from "../index";

function createUnauthCaller() {
  return appRouter.createCaller({
    db,
    session: null,
    headers: new Headers(),
  });
}

function createFakeAuthCaller() {
  return appRouter.createCaller({
    db,
    session: {
      user: {
        id: "test-user-nonexistent",
        name: "Test User",
        email: "test@example.com",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      session: {
        id: "test-session",
        userId: "test-user-nonexistent",
        token: "test-token",
        expiresAt: new Date(Date.now() + 3600_000),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    } as never,
    headers: new Headers(),
  });
}

describe("tRPC appRouter auth & input validation", () => {
  it("blocks unauthenticated calls across all protected roadmap routers", async () => {
    const caller = createUnauthCaller();
    await expect(caller.rules.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.tags.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.einvoices.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.sinkingFunds.list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.security.listTokens()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller.transactions.listTrash()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("rejects malformed inputs via Zod & domain validation before touching DB", async () => {
    const caller = createFakeAuthCaller();

    // Invalid Taiwan barcode carrier
    await expect(
      caller.einvoices.saveCarrier({ carrierNo: "INVALID" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Invalid regex rule
    await expect(
      caller.rules.create({
        name: "Broken Regex",
        pattern: "[unclosed",
        matchType: "regex",
        categoryId: "00000000-0000-4000-8000-000000000001",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Invalid decimal on sinking fund
    await expect(
      caller.sinkingFunds.create({
        name: "Bad Fund",
        targetAmount: "not-a-number",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Empty batch delete rejected
    await expect(
      caller.transactions.batchDelete({ ids: [] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
