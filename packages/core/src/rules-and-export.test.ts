import { describe, expect, it } from "vitest";
import {
  buildTransactionsCsv,
  matchCategorizationRule,
  validateSplitsTotal,
  type UserCategorizationRule,
} from "./rules-and-export";

describe("matchCategorizationRule", () => {
  const rules: UserCategorizationRule[] = [
    {
      id: "r1",
      name: "咖啡",
      pattern: "星巴克, louisa, cama",
      matchType: "contains",
      categoryId: "cat-coffee",
      noteOverride: null,
      priority: 20,
      enabled: true,
    },
    {
      id: "r2",
      name: "高優先訂閱",
      pattern: "^GOOGLE\\s+ONE|YOUTUBE\\s*PREMIUM",
      matchType: "regex",
      categoryId: "cat-sub",
      noteOverride: "Google 雲端訂閱",
      priority: 5,
      enabled: true,
    },
    {
      id: "r3",
      name: "停用規則",
      pattern: "7-11",
      matchType: "contains",
      categoryId: "cat-disabled",
      noteOverride: null,
      priority: 1,
      enabled: false,
    },
  ];

  it("matches regex rules with higher priority first", () => {
    const m = matchCategorizationRule("Google One 2TB (9441)", rules);
    expect(m).toEqual({
      ruleId: "r2",
      ruleName: "高優先訂閱",
      categoryId: "cat-sub",
      noteOverride: "Google 雲端訂閱",
    });
  });

  it("matches comma-separated contains keywords case-insensitively", () => {
    const m = matchCategorizationRule("LOUISA COFFEE 台北門市", rules);
    expect(m?.categoryId).toBe("cat-coffee");
  });

  it("skips disabled rules and safely ignores invalid regex", () => {
    expect(matchCategorizationRule("7-11 門市", rules)).toBeNull();
    const broken: UserCategorizationRule[] = [
      { id: "b", name: "bad", pattern: "[unclosed", matchType: "regex", categoryId: "x", priority: 1, enabled: true },
    ];
    expect(matchCategorizationRule("anything", broken)).toBeNull();
  });
});

describe("validateSplitsTotal", () => {
  it("accepts splits matching exact parent minor total", () => {
    expect(
      validateSplitsTotal(500000n, [
        { categoryId: "c1", amountMinor: 320000n, note: "食材" },
        { categoryId: "c2", amountMinor: 180000n, note: "日用品" },
      ]),
    ).toEqual({ ok: true });
  });

  it("rejects mismatched sum or fewer than 2 lines", () => {
    expect(validateSplitsTotal(500000n, [{ categoryId: "c1", amountMinor: 500000n }]).ok).toBe(false);
    expect(
      validateSplitsTotal(500000n, [
        { categoryId: "c1", amountMinor: 300000n },
        { categoryId: "c2", amountMinor: 100000n },
      ]).ok,
    ).toBe(false);
  });
});

describe("buildTransactionsCsv", () => {
  it("emits UTF-8 BOM and properly escapes commas/quotes", () => {
    const csv = buildTransactionsCsv([
      {
        occurredAt: "2026-12-01T10:00:00Z",
        type: "expense",
        accountName: "中國信託",
        categoryName: "🍱 食 · 外食",
        amountMinor: 35000n,
        currency: "TWD",
        statementSummary: 'COSTCO, "NEIHU"',
        note: "晚餐",
        tags: ["#家庭", "#週末"],
        source: "csv",
        isPaid: true,
      },
    ]);
    expect(csv.startsWith("\uFEFF日期,類型,")).toBe(true);
    expect(csv).toContain('"COSTCO, ""NEIHU"""');
    expect(csv).toContain("#家庭 #週末");
  });
});
