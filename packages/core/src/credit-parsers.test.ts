import { describe, expect, it } from "vitest";
import { parseCreditCardStatementText } from "./credit-parsers";

describe("credit-parsers (CTBC CSV & Fubon TXT)", () => {
  it("parses new CTBC unbilled CSV with payment row and merchant refund", () => {
    const sample = [
      "未出帳單明細",
      "資料時間：2026/12/04 15:02:39,單位：元",
      "",
      "交易序號,消費日,入帳日,摘要,卡號末四碼,新臺幣金額",
      ',2026/11/26,2026/11/26,網銀行動繳　　　　　　,,"-42,507"',
      "1,2026/12/01,2026/12/02,DIGITALOCEAN.COM,5842,395",
      '10,2026/11/26,2026/12/01,優食台灣股份有限公司,5842,"1,990"',
      '11,2026/11/26,2026/12/01,優食台灣股份有限公司,5842,"-1,990"',
    ].join("\n");

    const parsed = parseCreditCardStatementText(sample);
    expect(parsed.bank).toBe("ctbc");
    expect(parsed.isUnbilled).toBe(true);
    expect(parsed.isStatement).toBe(false);
    expect(parsed.statementMonth).toBe("2026-12");
    expect(parsed.hasPaymentRow).toBe(true);
    expect(parsed.rows).toHaveLength(4);

    // Payment row flagged as isPayment
    expect(parsed.rows[0]?.isPayment).toBe(true);
    // Regular charge
    expect(parsed.rows[1]).toEqual({
      occurredAt: "2026-12-01",
      note: "DIGITALOCEAN.COM (5842)",
      amountMinor: "39500",
      type: "expense",
      isPayment: false,
    });
    // Refund row NOT flagged as payment, preserved as income to net out the +1990 charge
    expect(parsed.rows[3]).toEqual({
      occurredAt: "2026-11-26",
      note: "優食台灣股份有限公司 (5842)",
      amountMinor: "199000",
      type: "income",
      isPayment: false,
    });
  });

  it("parses new CTBC billed CSV with 摘要 header", () => {
    const sample = [
      "帳單明細查詢",
      "資料時間：2026/12/04 15:02:30,單位：元",
      "",
      "消費日,入帳起息日,摘要,幣別,消費地金額,外幣折算日,消費地,末四碼,新臺幣金額",
      '2026/10/24,2026/10/27,網銀行動繳,,,,,, "-36,068"',
      '2026/11/01,2026/11/02,DIGITALOCEAN.COM,USD,12.00,2026/11/01,NL,5842,391',
    ].join("\n");

    const parsed = parseCreditCardStatementText(sample);
    expect(parsed.bank).toBe("ctbc");
    expect(parsed.isStatement).toBe(true);
    expect(parsed.statementMonth).toBe("2026-11");
    expect(parsed.hasPaymentRow).toBe(true);
    expect(parsed.rows.filter((r) => !r.isPayment)).toHaveLength(1);
  });

  it("parses Fubon unbilled fixed-width TXT", () => {
    const sample = [
      "未出帳單消費明細  ",
      "",
      "預計結帳日  2026/12/12  ",
      "臺幣加總金額  599  ",
      "",
      "消費日期    消費說明                                  入帳日期    消費卡號後四碼  外幣幣別          外幣金額      臺幣金額  ",
      "            524108******6005                                                                          ",
      "2026/11/30  11511電話費        092***3929             2026/11/30  6005                                                 599  ",
    ].join("\n");

    const parsed = parseCreditCardStatementText(sample);
    expect(parsed.bank).toBe("fubon");
    expect(parsed.isUnbilled).toBe(true);
    expect(parsed.isStatement).toBe(false);
    expect(parsed.statementMonth).toBe("2026-12");
    expect(parsed.rows).toEqual([
      {
        occurredAt: "2026-11-30",
        note: "11511電話費 092***3929 (6005)",
        amountMinor: "59900",
        type: "expense",
        isPayment: false,
      },
    ]);
  });
});
