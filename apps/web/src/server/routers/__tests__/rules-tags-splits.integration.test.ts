import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createIsolatedTestUser,
  snapshotRealUsersCounts,
  type IsolatedTestContext,
} from "./test-harness";

describe("Integration: Categorization Rules Engine, Tags & Split Transactions", () => {
  let ctx: IsolatedTestContext;
  let beforeProd: Awaited<ReturnType<typeof snapshotRealUsersCounts>>;
  let creditId: string;
  let foodCatId: string;
  let goodsCatId: string;
  let subCatId: string;

  beforeAll(async () => {
    beforeProd = await snapshotRealUsersCounts();
    ctx = await createIsolatedTestUser("rules_tags_splits");

    await ctx.caller.categories.seedDefaults();
    const cats = await ctx.caller.categories.list();
    foodCatId = cats.find((c) => c.name === "食材")!.id;
    goodsCatId = cats.find((c) => c.name === "生活用品")!.id;
    subCatId = cats.find((c) => c.name === "數位訂閱")!.id;

    const credit = await ctx.caller.accounts.create({
      name: "規則測試卡",
      side: "liability",
      subtype: "credit",
      currency: "TWD",
    });
    creditId = credit!.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
    const afterProd = await snapshotRealUsersCounts();
    expect(afterProd).toEqual(beforeProd);
  });

  it("creates user rules, seeds built-in rules, dry-runs & applies to existing txs, and takes precedence on CSV import", async () => {
    // Seed built-in Taiwan merchant rules
    const seeded = await ctx.caller.rules.seedDefaults();
    expect(seeded.inserted).toBeGreaterThan(5);

    // Create high-priority regex rule overriding default
    const customRule = await ctx.caller.rules.create({
      name: "專屬雲端訂閱",
      pattern: "^ACME\\s+CLOUD",
      matchType: "regex",
      categoryId: subCatId,
      noteOverride: "ACME 雲端月費",
      priority: 1,
    });
    expect(customRule!.priority).toBe(1);

    // Create an uncategorized transaction matching the custom rule
    const rawTx = await ctx.caller.transactions.create({
      accountId: creditId,
      type: "expense",
      amount: "299",
      occurredAt: new Date("2026-09-10T12:00:00+08:00"),
      note: "ACME CLOUD PRO PLAN",
    });

    // Dry-run preview must detect it without mutating DB
    const dry = await ctx.caller.rules.applyToExisting({ dryRun: true, onlyUncategorized: true });
    expect(dry.matchedCount).toBe(1);
    expect(dry.updatedCount).toBe(0);

    // Apply for real -> updates categoryId & noteOverride
    const applied = await ctx.caller.rules.applyToExisting({ dryRun: false, onlyUncategorized: true });
    expect(applied.updatedCount).toBe(1);

    const listed = await ctx.caller.transactions.list({ month: "2026-09" });
    const updated = listed.items.find((x) => x.id === rawTx!.id)!;
    expect(updated.categoryId).toBe(subCatId);
    expect(updated.note).toBe("ACME 雲端月費");

    // Verify CSV import automatically uses user's custom rule first
    await ctx.caller.transactions.importCsv({
      accountId: creditId,
      statementMonth: "2026-09",
      isStatement: true,
      transactions: [
        {
          occurredAt: "2026-09-15",
          amountMinor: "49900",
          type: "expense",
          statementSummary: "ACME CLOUD ENTERPRISE (1111)",
          note: "",
          currency: "TWD",
        },
      ],
    });
    const afterImport = await ctx.caller.transactions.list({ month: "2026-09" });
    const csvTx = afterImport.items.find((x) => x.statementSummary?.includes("ACME CLOUD ENTERPRISE"))!;
    expect(csvTx.categoryId).toBe(subCatId);
    expect(csvTx.note).toBe("ACME 雲端月費");
  });

  it("manages tags, filters transactions by tagId, and aggregates tag stats", async () => {
    const tag = await ctx.caller.tags.create({ name: "2026東京行", color: "#a855f7" });
    const tx = await ctx.caller.transactions.create({
      accountId: creditId,
      categoryId: foodCatId,
      type: "expense",
      amount: "1500",
      occurredAt: new Date("2026-08-05T12:00:00+08:00"),
      note: "築地壽司",
    });

    await ctx.caller.tags.setForTransaction({ transactionId: tx!.id, tagIds: [tag!.id] });

    const filtered = await ctx.caller.transactions.list({ tagId: tag!.id });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]!.tags.map((t) => t.name)).toEqual(["2026東京行"]);

    const tagStats = await ctx.caller.tags.list();
    const tokyo = tagStats.find((t) => t.id === tag!.id)!;
    expect(tokyo.txCount).toBe(1);
    expect(tokyo.totalMinor).toBe(150000n);
  });

  it("validates split totals and attributes split legs accurately to monthCategories & categoryTotals", async () => {
    const costco = await ctx.caller.transactions.create({
      accountId: creditId,
      categoryId: foodCatId,
      type: "expense",
      amount: "5000",
      occurredAt: new Date("2026-07-12T12:00:00+08:00"),
      note: "好市多採買",
    });

    // Reject mismatched split sum
    await expect(
      ctx.caller.transactions.setSplits({
        transactionId: costco!.id,
        splits: [
          { categoryId: foodCatId, amount: "3000", note: "生鮮" },
          { categoryId: goodsCatId, amount: "1000", note: "衛生紙" },
        ],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    // Accept exact split ($3,200 食材 + $1,800 生活用品 = $5,000)
    const splitRes = await ctx.caller.transactions.setSplits({
      transactionId: costco!.id,
      splits: [
        { categoryId: foodCatId, amount: "3200", note: "生鮮肉品" },
        { categoryId: goodsCatId, amount: "1800", note: "洗衣精衛生紙" },
      ],
    });
    expect(splitRes.count).toBe(2);

    // Verify monthCategories expands split legs into each sub-category!
    const monthCats = await ctx.caller.transactions.monthCategories({ month: "2026-07" });
    const foodRow = monthCats.totals.find((t) => t.categoryId === foodCatId);
    const goodsRow = monthCats.totals.find((t) => t.categoryId === goodsCatId);
    expect(foodRow?.expenseMinor).toBe(320000n);
    expect(goodsRow?.expenseMinor).toBe(180000n);

    // Verify transactions.list reports splitCount = 2
    const listed = await ctx.caller.transactions.list({ month: "2026-07" });
    const row = listed.items.find((x) => x.id === costco!.id)!;
    expect(row.splitCount).toBe(2);
  });
});
