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

  it("parses Cathay, Esun, Taishin credit card CSVs", () => {
    const cathay = [
      "國泰世華銀行信用卡帳單",
      "消費日期,入帳日期,消費明細,卡號末四碼,臺幣金額",
      '2026/11/18,2026/11/19,全聯福利中心,8812,"1,250"',
    ].join("\n");
    const resC = parseCreditCardStatementText(cathay);
    expect(resC.bank).toBe("cathay");
    expect(resC.rows[0]).toEqual({
      occurredAt: "2026-11-18",
      note: "全聯福利中心 (8812)",
      amountMinor: "125000",
      type: "expense",
      isPayment: false,
    });

    const esun = [
      "玉山銀行信用卡明細",
      "消費日,入帳日,消費項目,卡號後四碼,台幣金額",
      "115/11/20,115/11/21,星巴克台北門市,3344,165",
    ].join("\n");
    const resE = parseCreditCardStatementText(esun);
    expect(resE.bank).toBe("esun");
    expect(resE.rows[0]?.occurredAt).toBe("2026-11-20");
    expect(resE.rows[0]?.note).toBe("星巴克台北門市 (3344)");

    const taishin = [
      "台新銀行信用卡未出帳明細",
      "消費日,特約商店名稱,卡號末四碼,新臺幣金額",
      "2026/11/22,蝦皮購物,7788,890",
    ].join("\n");
    const resT = parseCreditCardStatementText(taishin);
    expect(resT.bank).toBe("taishin");
    expect(resT.isUnbilled).toBe(true);
    expect(resT.rows[0]?.amountMinor).toBe("89000");
  });

  it("parses Taiwan bank savings CSV with separate debit/credit columns", () => {
    const bankCsv = [
      "交易日期,摘要,支出金額,存入金額,餘額",
      '2026/11/05,跨行轉出 房租,"25,000",,"120,000"',
      '2026/11/25,薪資入帳,,"150,000","270,000"',
    ].join("\n");
    const res = parseCreditCardStatementText(bankCsv);
    expect(res.bank).toBe("bank_savings");
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({ type: "expense", amountMinor: "2500000", note: "跨行轉出 房租" });
    expect(res.rows[1]).toMatchObject({ type: "income", amountMinor: "15000000", note: "薪資入帳" });
  });
});
