import { describe, expect, it } from "vitest";
import {
  detectCrossAccountDuplicates,
  extractCardDigits,
  inferCsvTransactionSource,
  isPlaceholderNote,
  normalizeNoteForDedup,
} from "./csv-import";

describe("csv-import shared helpers", () => {
  it("normalizes merchant notes and strips card suffixes including quoted zeros", () => {
    expect(normalizeNoteForDedup("Ｕｂｅｒ　Ｅａｔｓ   TAIPEI (9441)")).toBe("uber eats taipei");
    expect(normalizeNoteForDedup("GOOGLE PAYMENT CORP ('0255)")).toBe("google payment corp");
  });

  it("extracts trailing card last-4 digits", () => {
    expect(extractCardDigits("台灣自來水股份有限公司 (9441)")).toBe("9441");
    expect(extractCardDigits("國外交易手續費 ('0255)")).toBe("0255");
    expect(extractCardDigits("現金消費")).toBeNull();
  });

  it("detects bank placeholder descriptions", () => {
    expect(isPlaceholderNote("連鎖商店消費 (9441)")).toBe(true);
    expect(isPlaceholderNote("美食外食 ('0255)")).toBe(true);
    expect(isPlaceholderNote("全聯實業股份有限公司 (9441)")).toBe(false);
  });

  it("infers installment vs csv source accurately", () => {
    expect(inferCsvTransactionSource("綜所稅單筆０６－０６ (9441)")).toBe("installment");
    expect(inferCsvTransactionSource("綠界－今網寬頻分期06-06 (9441)")).toBe("installment");
    expect(inferCsvTransactionSource("星巴克 (9441)")).toBe("csv");
  });

  it("detects cross-account duplicate by annual budget match (e.g. $1,000 manual vs $962 credit card land tax)", () => {
    const warnings = detectCrossAccountDuplicates({
      inserted: [
        {
          accountId: "credit-ctbc",
          categoryId: "cat-tax",
          type: "expense",
          amountMinor: 96200n,
          occurredAt: new Date("2026-10-28T12:00:00+08:00"),
          note: "１１５年地價稅 (9441)",
        },
      ],
      otherAccountTxs: [
        {
          accountId: "bank-huanan",
          accountName: "華南銀行",
          categoryId: "cat-tax",
          amountMinor: 100000n,
          occurredAt: new Date("2026-10-28T12:00:00+08:00"),
          note: "地價稅",
        },
      ],
      budgets: [
        {
          name: "地價稅",
          accountId: "bank-huanan",
          categoryId: "cat-tax",
          allocationType: "fixed_months",
          matchPattern: null,
        },
      ],
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.reason).toBe("同年度預算項目「地價稅」");
    expect(warnings[0]?.existingAccountName).toBe("華南銀行");
  });

  it("detects cross-account duplicate by exact same amount within ±20 days (e.g. $381 water bill)", () => {
    const warnings = detectCrossAccountDuplicates({
      inserted: [
        {
          accountId: "credit-ctbc",
          categoryId: "cat-util",
          type: "expense",
          amountMinor: 38100n,
          occurredAt: new Date("2026-10-30T12:00:00+08:00"),
          note: "台灣自來水股份有限公司 (9441)",
        },
      ],
      otherAccountTxs: [
        {
          accountId: "bank-ctbc",
          accountName: "中國信託",
          categoryId: "cat-util",
          amountMinor: 38100n,
          occurredAt: new Date("2026-10-15T12:00:00+08:00"),
          note: "[計費區間: 2026-08-14 ~ 2026-10-15] 水費",
        },
      ],
      budgets: [],
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.reason).toBe("跨帳戶同金額");
  });
});
