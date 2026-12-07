import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as quickEntryPost } from "@/app/api/quick-entry/route";
import {
  createIsolatedTestUser,
  snapshotRealUsersCounts,
  type IsolatedTestContext,
} from "./test-harness";

describe("Integration: Personal API Token, iOS Quick-Entry REST API, Financial Radar & Audit Log", () => {
  let ctx: IsolatedTestContext;
  let beforeProd: Awaited<ReturnType<typeof snapshotRealUsersCounts>>;
  let creditId: string;
  let foodCatId: string;

  beforeAll(async () => {
    beforeProd = await snapshotRealUsersCounts();
    ctx = await createIsolatedTestUser("sec_quick_api");

    await ctx.caller.categories.seedDefaults();
    const cats = await ctx.caller.categories.list();
    foodCatId = cats.find((c) => c.name === "外食")!.id;

    const todayDay = new Date().getDate();
    const credit = await ctx.caller.accounts.create({
      name: "測試中國信託卡",
      side: "liability",
      subtype: "credit",
      currency: "TWD",
      billingDay: todayDay,
      repaymentDay: todayDay,
    });
    creditId = credit!.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
    const afterProd = await snapshotRealUsersCounts();
    expect(afterProd).toEqual(beforeProd);
  });

  it("issues PAT, accepts POST /api/quick-entry with auto-categorization, and rejects after revoke", async () => {
    const token = await ctx.caller.security.createToken({ name: "iPhone Apple Pay 測試" });
    expect(token.plainToken.startsWith("acc_")).toBe(true);

    // 1. Authorized quick-entry call (should match 麥當勞 -> 外食)
    const req1 = new Request("http://localhost:3000/api/quick-entry", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.plainToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: 185,
        note: "麥當勞大麥克套餐",
        accountName: "中國信託",
      }),
    });
    const res1 = await quickEntryPost(req1);
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as {
      ok: boolean;
      id: string;
      accountName: string;
      categoryName: string | null;
      amountMinor: string;
    };
    expect(body1.ok).toBe(true);
    expect(body1.accountName).toBe("測試中國信託卡");
    expect(body1.categoryName).toBe("外食");
    expect(body1.amountMinor).toBe("18500");

    // 2. Verify token lastUsedAt was recorded
    const tokenList = await ctx.caller.security.listTokens();
    const foundToken = tokenList.find((t) => t.id === token.id)!;
    expect(foundToken.lastUsedAt).not.toBeNull();

    // 3. Revoke token -> subsequent call MUST return 401
    await ctx.caller.security.revokeToken({ id: token.id });
    const req2 = new Request("http://localhost:3000/api/quick-entry", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.plainToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ amount: 100, note: "應該被拒" }),
    });
    const res2 = await quickEntryPost(req2);
    expect(res2.status).toBe(401);
  });

  it("triggers financial radar alerts for card due day & category budget overspend and records audit logs", async () => {
    // Set monthly budget NT$100 for 外食 (we already spent NT$185 above -> 185% overspend!)
    await ctx.caller.budgets.set({ categoryId: foodCatId, amount: "100" });

    const alerts = await ctx.caller.security.radarPreview();
    expect(alerts.some((a) => a.kind === "card_due")).toBe(true);
    expect(alerts.some((a) => a.kind === "budget_warn" && a.severity === "danger")).toBe(true);

    // Audit log should contain create_token and revoke_token
    const logs = await ctx.caller.security.auditLog();
    expect(logs.some((l) => l.action === "create_token")).toBe(true);
    expect(logs.some((l) => l.action === "revoke_token")).toBe(true);
  });
});
