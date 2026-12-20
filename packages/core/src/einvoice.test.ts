import { describe, expect, it } from "vitest";
import {
  buildMonthlyDocumentChecklist,
  matchEinvoicesToTransactions,
  mergeParsedEinvoices,
  parseMofEinvoiceCsv,
} from "./einvoice";

const SAMPLE_MOF_CSV = `\uFEFF載具自訂名稱,發票日期,發票號碼,發票金額,發票狀態,折讓,賣方統一編號,賣方名稱,賣方地址,買方統編,消費明細_數量,消費明細_單價,消費明細_金額,消費明細_品名\r
手機條碼,20261128,HM68352741,1245,開立已確認,否,80033968,好市多股份有限公司中和分公司,中山路二段347號,,1,1245,1245,寶可夢晚安褲男XL\r
手機條碼,20261128,HM68352741,-256,開立已確認,否,80033968,好市多股份有限公司中和分公司,中山路二段347號,,1,-256,-256,褲型尿布回饋金\r
手機條碼,20260731,DT42705123,255,開立已確認,否,91002999,酷澎股份有限公司,臺北市信義區,,1,255,255,"Home Planet 筆電支架, 金屬灰, 1個"\r
捐贈或作廢之發票，字軌號碼均會隱末3碼\r
注意：本功能所下載之雲端發票明細檔案可能因賣方營業人後續作廢或折讓等原因而產生誤差。\r
`;

describe("MOF e-invoice parser, deduplication, and matcher", () => {
  it("parses multi-item receipts with negative discount rows, quoted commas, and skips footers", () => {
    const parsed = parseMofEinvoiceCsv(SAMPLE_MOF_CSV);
    expect(parsed).toHaveLength(2);

    const costco = parsed.find((p) => p.invoiceNumber === "HM68352741")!;
    expect(costco.invoiceDate).toBe("2026-11-28");
    expect(costco.totalAmountMinor).toBe(98_900n); // (1245 - 256) * 100
    expect(costco.items).toHaveLength(2);
    expect(costco.items[1]!.amountTwd).toBe(-256);

    const coupang = parsed.find((p) => p.invoiceNumber === "DT42705123")!;
    expect(coupang.totalAmountMinor).toBe(25_500n);
    expect(coupang.items[0]!.name).toBe("Home Planet 筆電支架, 金屬灰, 1個");
  });

  it("deduplicates overlapping CSV uploads without duplicating line items", () => {
    const batch1 = parseMofEinvoiceCsv(SAMPLE_MOF_CSV);
    const batch2 = parseMofEinvoiceCsv(SAMPLE_MOF_CSV);
    const { invoices, inBatchDuplicates } = mergeParsedEinvoices([batch1, batch2]);
    expect(invoices).toHaveLength(2);
    expect(inBatchDuplicates).toBe(2);
    expect(invoices.find((i) => i.invoiceNumber === "HM68352741")!.items).toHaveLength(2);
    expect(invoices.find((i) => i.invoiceNumber === "HM68352741")!.totalAmountMinor).toBe(98_900n);
  });

  it("matches invoices to credit card transactions with brand aliases and posting lag", () => {
    const invoices = parseMofEinvoiceCsv(SAMPLE_MOF_CSV);
    const matches = matchEinvoicesToTransactions(invoices, [
      {
        id: "tx-costco",
        occurredAt: new Date("2026-11-30T12:00:00+08:00"),
        amountMinor: 98_900n,
        currency: "TWD",
        type: "expense",
        accountType: "credit",
        statementSummary: "COSTCO WHOLESALE ZHONGHE",
      },
      {
        id: "tx-coupang",
        occurredAt: new Date("2026-08-01T12:00:00+08:00"),
        amountMinor: 25_500n,
        currency: "TWD",
        type: "expense",
        accountType: "credit",
        statementSummary: "COUPANG TW",
      },
    ]);

    expect(matches).toHaveLength(2);
    expect(matches.find((m) => m.invoiceNumber === "HM68352741")).toMatchObject({
      transactionId: "tx-costco",
      confidence: "auto_high",
      sellerMatched: true,
    });
    expect(matches.find((m) => m.invoiceNumber === "DT42705123")).toMatchObject({
      transactionId: "tx-coupang",
      confidence: "auto_high",
      sellerMatched: true,
    });
  });

  it("builds a 12-month calendar checklist tracking latest record dates rather than upload timestamps", () => {
    const checklist = buildMonthlyDocumentChecklist({
      year: 2026,
      todayIso: "2026-12-20",
      accounts: [
        { id: "card-ctbc", name: "中國信託卡", type: "credit", currency: "TWD", parentId: "bank-ctbc" },
        { id: "card-fubon", name: "台北富邦卡", type: "credit", currency: "TWD", parentId: "bank-fubon" },
        { id: "bank-fubon", name: "台北富邦", type: "bank", currency: "TWD", parentId: null },
      ],
      transactions: [
        {
          id: "tx-card-1",
          accountId: "card-ctbc",
          occurredAt: new Date("2026-12-05T10:00:00+08:00"),
          amountMinor: 50_000n,
          currency: "TWD",
          type: "expense",
          source: "csv",
          statementSummary: "SHOP A",
        },
        {
          id: "tx-card-2",
          accountId: "card-ctbc",
          occurredAt: new Date("2026-12-18T22:00:00+08:00"),
          amountMinor: 120_000n,
          currency: "TWD",
          type: "expense",
          source: "csv",
          statementSummary: "SHOP B",
        },
        {
          id: "tx-payroll-12",
          accountId: "bank-fubon",
          occurredAt: new Date("2026-11-25T10:00:00+08:00"),
          amountMinor: 16_000_000n,
          currency: "TWD",
          type: "income",
          source: "payroll",
          note: "月薪入帳",
        },
      ],
      einvoices: [
        { id: "inv-1", invoiceDate: "2026-12-03", matchedTransactionId: "tx-card-1" },
        { id: "inv-2", invoiceDate: "2026-12-19", matchedTransactionId: null },
      ],
      rsuVests: [
        { id: "vest-12", symbol: "GOOG", vestDate: "2026-12-25", quantity: "42", status: "pending" },
      ],
      attachments: [
        {
          id: "att-pay",
          transactionId: "tx-payroll-12",
          filename: "202611_payslip.pdf",
          contentType: "application/pdf",
          sizeBytes: 1024,
          note: "11月薪資單",
        },
        {
          id: "att-gsu",
          transactionId: null,
          filename: "Release Confirmation Dec 2026.pdf",
          contentType: "application/pdf",
          sizeBytes: 2048,
          note: "GSU Release Confirm 2026-12-25",
        },
        {
          id: "att-card",
          transactionId: null,
          filename: "statement.pdf",
          contentType: "application/pdf",
          sizeBytes: 4096,
          note: "[帳單] 2026-12 中國信託卡",
        },
        {
          id: "att-utility",
          transactionId: null,
          filename: "taipei_water_2026-12.pdf",
          contentType: "application/pdf",
          sizeBytes: 512,
          note: "自來水費帳單",
        },
      ],
    });

    const nov = checklist.months.find((m) => m.monthKey === "2026-11")!;
    expect(nov.payroll.latestRecordDate).toBe("2026-11-25");
    expect(nov.payroll.hasPayslipPdf).toBe(true);
    expect(nov.rsu.vests).toHaveLength(0);

    const dec = checklist.months.find((m) => m.monthKey === "2026-12")!;
    expect(dec.isCurrentMonth).toBe(true);
    expect(dec.isFutureMonth).toBe(false);
    const ctbcDec = dec.cards.find((c) => c.accountId === "card-ctbc")!;
    expect(ctbcDec.txCount).toBe(2);
    expect(ctbcDec.latestRecordDate).toBe("2026-12-18");
    expect(ctbcDec.attachments).toHaveLength(1);
    expect(dec.einvoice.totalCount).toBe(2);
    expect(dec.einvoice.unmatchedCount).toBe(1);
    expect(dec.einvoice.latestRecordDate).toBe("2026-12-19");
    expect(dec.rsu.vests).toHaveLength(1);
    expect(dec.rsu.hasAllConfirmPdfs).toBe(true);
    expect(dec.otherAttachments.map((a) => a.id)).toEqual(["att-utility"]);
  });
});
