import { describe, expect, it } from "vitest";
import {
  formatEinvoiceNote,
  matchEinvoiceToTransactions,
  parseTaiwanEinvoiceCsv,
} from "./einvoice-parser";

describe("parseTaiwanEinvoiceCsv", () => {
  it("parses MOF pipe-delimited M/D carrier export with line items", () => {
    const sample = [
      "M|手機條碼|/AB12345|20261125|22555003|統一超商股份有限公司|AB12345678|145|正常",
      "D|AB12345678|65|CITY CAFE 大熱拿鐵",
      "D|AB12345678|80|御飯糰鮪魚",
    ].join("\n");

    const parsed = parseTaiwanEinvoiceCsv(sample);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.invNum).toBe("AB12345678");
    expect(parsed[0]!.invDate).toBe("2026-11-25");
    expect(parsed[0]!.amountMinor).toBe("14500");
    expect(parsed[0]!.items).toHaveLength(2);
    expect(formatEinvoiceNote(parsed[0]!.sellerName, parsed[0]!.items, parsed[0]!.invNum)).toContain(
      "CITY CAFE 大熱拿鐵、御飯糰鮪魚",
    );
  });

  it("parses standard header CSV with ROC date", () => {
    const sample = [
      "發票號碼,發票日期,賣方名稱,總金額,品項明細",
      "CD87654321,115/11/26,全聯實業,320,鮮奶;雞蛋;高麗菜",
    ].join("\n");

    const parsed = parseTaiwanEinvoiceCsv(sample);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.invDate).toBe("2026-11-26");
    expect(parsed[0]!.items.map((i) => i.name)).toEqual(["鮮奶", "雞蛋", "高麗菜"]);
  });
});

describe("matchEinvoiceToTransactions", () => {
  it("scores exact amount + date proximity + seller overlap highest", () => {
    const matches = matchEinvoiceToTransactions(
      { invDate: "2026-11-25", amountMinor: 14500n, sellerName: "統一超商股份有限公司" },
      [
        {
          id: "tx-1",
          occurredAt: "2026-11-25T12:00:00+08:00",
          amountMinor: 14500n,
          statementSummary: "統一超商 1234 (9441)",
          accountName: "中國信託",
        },
        {
          id: "tx-2",
          occurredAt: "2026-11-27T12:00:00+08:00",
          amountMinor: 14500n,
          statementSummary: "未知商店",
          accountName: "現金",
        },
        {
          id: "tx-3",
          occurredAt: "2026-11-25T12:00:00+08:00",
          amountMinor: 99900n,
          statementSummary: "統一超商",
          accountName: "中國信託",
        },
      ],
    );
    expect(matches).toHaveLength(2);
    expect(matches[0]!.transactionId).toBe("tx-1");
    expect(matches[0]!.score).toBe(100);
  });
});
