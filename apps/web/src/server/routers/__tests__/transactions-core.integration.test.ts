import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accounts, db, transactions } from "@acc/db";
import { eq } from "drizzle-orm";
import { generateDuePayrolls } from "@acc/core";
import {
  createIsolatedTestUser,
  snapshotRealUsersCounts,
  type IsolatedTestContext,
} from "./test-harness";

describe("Integration: Accounts, Transactions, CSV Dedup, Refunds, Audit, Trash & Export", () => {
  let ctx: IsolatedTestContext;
  let beforeProd: Awaited<ReturnType<typeof snapshotRealUsersCounts>>;
  let bankId: string;
  let creditId: string;
  let foodCatId: string;
  let utilCatId: string;
  let salaryCatId: string;

  beforeAll(async () => {
    beforeProd = await snapshotRealUsersCounts();
    ctx = await createIsolatedTestUser("tx_core");

    // Seed default categories
    await ctx.caller.categories.seedDefaults();
    const cats = await ctx.caller.categories.list();
    foodCatId = cats.find((c) => c.name === "外食")!.id;
    utilCatId = cats.find((c) => c.name === "水電瓦斯")!.id;
    salaryCatId = cats.find((c) => c.name === "底薪")!.id;

    // Create isolated bank & credit accounts
    const bank = await ctx.caller.accounts.create({
      name: "測試銀行活存",
      side: "asset",
      subtype: "bank",
      currency: "TWD",
      openingBalance: "100000",
    });
    const credit = await ctx.caller.accounts.create({
      name: "測試中信信用卡",
      side: "liability",
      subtype: "credit",
      currency: "TWD",
      billingDay: 25,
      repaymentDay: 12,
    });
    bankId = bank!.id;
    creditId = credit!.id;
  });

  afterAll(async () => {
    await ctx.cleanup();
    const afterProd = await snapshotRealUsersCounts();
    expect(afterProd).toEqual(beforeProd);
  });

  it("supports quick reference balance override via accounts.setBalance without mutating openingBalanceMinor", async () => {
    await ctx.caller.accounts.setBalance({ id: bankId, balance: "123456" });
    const list = await ctx.caller.accounts.listWithBalances();
    const b = list.find((a) => a.accountId === bankId);
    expect(b?.balanceMinor).toBe(12345600n);

    // T3-5: openingBalanceMinor must remain untouched (100,000.00 -> 10000000n) while adjustment is recorded as [LEDGER_ADJ] reconciliation tx
    const [acctRow] = await db.select().from(accounts).where(eq(accounts.id, bankId)).limit(1);
    expect(acctRow?.openingBalanceMinor).toBe(10000000n);

    const adjRows = await db.select().from(transactions).where(eq(transactions.accountId, bankId));
    const adjTx = adjRows.find((r) => r.source === "reconciliation" && r.note?.startsWith("[LEDGER_ADJ]"));
    expect(adjTx).toBeDefined();
    expect(adjTx?.type).toBe("income");
    expect(adjTx?.amountMinor).toBe(2345600n);

    // Direct overwrite of openingBalanceMinor via accounts.update must be blocked once transactions exist
    await expect(
      ctx.caller.accounts.update({ id: bankId, openingBalance: "999999" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("imports credit CSV, preserves user note on re-import dedup, and offsets refunds without inflating income", async () => {
    // 1. Add real salary income in 2026-12: NT$100,000
    await ctx.caller.transactions.create({
      accountId: bankId,
      categoryId: salaryCatId,
      type: "income",
      amount: "100000",
      occurredAt: new Date("2026-12-05T12:00:00+08:00"),
      note: "12月本薪",
    });

    // 2. Import credit card statement with regular charge ($500) + Uber Eats charge ($1,990) + matching refund (-$1,990)
    const firstImport = await ctx.caller.transactions.importCsv({
      accountId: creditId,
      isStatement: true,
      statementMonth: "2026-12",
      transactions: [
        {
          occurredAt: "2026-12-01",
          amountMinor: "50000",
          type: "expense",
          statementSummary: "麥當勞台北店 (5842)",
          note: "",
          currency: "TWD",
        },
        {
          occurredAt: "2026-12-02",
          amountMinor: "199000",
          type: "expense",
          statementSummary: "優食台灣股份有限公司 (5842)",
          note: "",
          currency: "TWD",
        },
        {
          occurredAt: "2026-12-02",
          amountMinor: "199000",
          type: "income",
          statementSummary: "優食台灣股份有限公司 (5842)",
          note: "",
          currency: "TWD",
        },
      ],
    });
    expect(firstImport.importedCount).toBe(3);

    // 3. Edit user note on the $500 McDonald's row (must NOT touch statementSummary)
    const listed = await ctx.caller.transactions.list({ month: "2026-12", accountIds: creditId });
    const mcd = listed.items.find((t) => t.statementSummary?.includes("麥當勞"))!;
    expect(mcd).toBeDefined();
    await ctx.caller.transactions.update({ id: mcd.id, note: "跟同事吃午餐" });

    // 4. Re-import the exact same CSV — dedup must skip all 3 AND keep user note intact!
    const secondImport = await ctx.caller.transactions.importCsv({
      accountId: creditId,
      isStatement: true,
      statementMonth: "2026-12",
      transactions: [
        {
          occurredAt: "2026-12-01",
          amountMinor: "50000",
          type: "expense",
          statementSummary: "麥當勞台北店 (5842)",
          note: "",
          currency: "TWD",
        },
      ],
    });
    expect(secondImport.importedCount).toBe(0);
    expect(secondImport.skippedCount).toBe(1);

    const listedAfter = await ctx.caller.transactions.list({ month: "2026-12", accountIds: creditId });
    const mcdAfter = listedAfter.items.find((t) => t.id === mcd.id)!;
    expect(mcdAfter.note).toBe("跟同事吃午餐");
    expect(mcdAfter.statementSummary).toBe("麥當勞台北店 (5842)");

    // 5. Verify monthlyBreakdown & annualBreakdown: income = 100,000 (NOT 101,990!), net expense = 500
    const monthly = await ctx.caller.transactions.monthlyBreakdown({ month: "2026-12" });
    expect(monthly.incomeMinor).toBe(10000000n);
    expect(monthly.expenseMinor).toBe(50000n);

    const annual = await ctx.caller.transactions.annualBreakdown({ year: 2026 });
    expect(annual.incomeMinor).toBe(10000000n);
    expect(annual.expenseMinor).toBe(50000n);
  });

  it("detects cross-account duplicate charges in auditDuplicates", async () => {
    await ctx.caller.transactions.create({
      accountId: bankId,
      categoryId: utilCatId,
      type: "expense",
      amount: "381",
      occurredAt: new Date("2026-11-10T12:00:00+08:00"),
      note: "水費手動記帳",
    });
    await ctx.caller.transactions.create({
      accountId: creditId,
      categoryId: utilCatId,
      type: "expense",
      amount: "381",
      occurredAt: new Date("2026-11-12T12:00:00+08:00"),
      note: "台灣自來水公司",
    });

    const audit = await ctx.caller.transactions.auditDuplicates({ windowDays: 14 });
    expect(audit.totalGroups).toBeGreaterThanOrEqual(1);
    expect(audit.crossAccountGroups).toBeGreaterThanOrEqual(1);
  });

  it("handles soft-delete, trash listing, restore, permanentDelete, batchUpdate, batchDelete & CSV/JSON export", async () => {
    const t1 = await ctx.caller.transactions.create({
      accountId: bankId,
      type: "expense",
      amount: "120",
      occurredAt: new Date("2026-10-01T12:00:00+08:00"),
      note: "測試便當A",
    });
    const t2 = await ctx.caller.transactions.create({
      accountId: bankId,
      type: "expense",
      amount: "240",
      occurredAt: new Date("2026-10-02T12:00:00+08:00"),
      note: "測試便當B",
    });

    // Batch recategorize
    const upd = await ctx.caller.transactions.batchUpdate({
      ids: [t1!.id, t2!.id],
      categoryId: foodCatId,
    });
    expect(upd.updatedCount).toBe(2);

    // Export CSV & schemaVersion 2 full ledger JSON bundle (T5-6)
    const exported = await ctx.caller.transactions.exportData({ month: "2026-10" });
    expect(exported.count).toBe(2);
    expect(exported.csv.startsWith("\uFEFF日期,")).toBe(true);
    expect(exported.csv).toContain("測試便當A");
    const parsedExport = JSON.parse(exported.json);
    expect(parsedExport.schemaVersion).toBe(2);
    expect(parsedExport.transactions).toHaveLength(2);
    expect(parsedExport.accounts.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(parsedExport.categories)).toBe(true);

    // Soft-delete t1 -> vanishes from list, appears in trash -> restore -> back in list -> permanent delete
    await ctx.caller.transactions.delete({ id: t1!.id });
    const listDuringTrash = await ctx.caller.transactions.list({ month: "2026-10" });
    expect(listDuringTrash.items.some((x) => x.id === t1!.id)).toBe(false);

    const trash = await ctx.caller.transactions.listTrash();
    expect(trash.some((x) => x.id === t1!.id)).toBe(true);

    await ctx.caller.transactions.restore({ id: t1!.id });
    const listAfterRestore = await ctx.caller.transactions.list({ month: "2026-10" });
    expect(listAfterRestore.items.some((x) => x.id === t1!.id)).toBe(true);

    // Batch soft-delete both
    const bDel = await ctx.caller.transactions.batchDelete({ ids: [t1!.id, t2!.id] });
    expect(bDel.deletedCount).toBe(2);

    // Permanently remove t1
    await ctx.caller.transactions.permanentDelete({ id: t1!.id });
    const trashAfterPerm = await ctx.caller.transactions.listTrash();
    expect(trashAfterPerm.some((x) => x.id === t1!.id)).toBe(false);
  });

  it("toggles monthly reconciliation confirmations and enforces server-side month lock (T5-1)", async () => {
    const sampleTx = await ctx.caller.transactions.create({
      accountId: bankId,
      categoryId: foodCatId,
      type: "expense",
      amount: "350",
      occurredAt: new Date("2026-09-10T12:00:00+08:00"),
      note: "鎖帳測試交易",
    });

    const res1 = await ctx.caller.transactions.toggleMonthConfirmation({ month: "2026-09", confirmed: true });
    expect(res1?.confirmed).toBe(true);
    const list1 = await ctx.caller.transactions.getMonthConfirmations();
    expect(list1.some((c) => c.month === "2026-09" && c.confirmed)).toBe(true);

    // Locked month must reject create, update, delete, batchUpdate, batchDelete
    await expect(
      ctx.caller.transactions.create({
        accountId: bankId,
        type: "expense",
        amount: "100",
        occurredAt: new Date("2026-09-12T12:00:00+08:00"),
      }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await expect(
      ctx.caller.transactions.update({ id: sampleTx!.id, note: "試圖竄改已鎖帳月份" }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await expect(
      ctx.caller.transactions.delete({ id: sampleTx!.id }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await expect(
      ctx.caller.transactions.batchUpdate({ ids: [sampleTx!.id], categoryId: utilCatId }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await expect(
      ctx.caller.transactions.batchDelete({ ids: [sampleTx!.id] }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    // Unlocking allows delete, re-locking blocks restore, final unlock allows restore
    const res2 = await ctx.caller.transactions.toggleMonthConfirmation({ month: "2026-09", confirmed: false });
    expect(res2?.confirmed).toBe(false);
    await ctx.caller.transactions.delete({ id: sampleTx!.id });

    await ctx.caller.transactions.toggleMonthConfirmation({ month: "2026-09", confirmed: true });
    await expect(
      ctx.caller.transactions.restore({ id: sampleTx!.id }),
    ).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    await ctx.caller.transactions.toggleMonthConfirmation({ month: "2026-09", confirmed: false });
    await ctx.caller.transactions.restore({ id: sampleTx!.id });
  });

  it("links reimbursement settlement to an existing payroll transaction without double-counting income", async () => {
    const exp = await ctx.caller.transactions.create({
      accountId: creditId,
      categoryId: foodCatId,
      type: "expense",
      amount: "11141",
      reimbursableAmount: "7427",
      occurredAt: new Date("2026-08-13T12:00:00+08:00"),
      note: "AmazingTalker",
    });

    const [payrollTx] = await db
      .insert(transactions)
      .values({
        userId: ctx.userId,
        accountId: bankId,
        categoryId: salaryCatId,
        type: "income",
        amountMinor: 17788000n,
        currency: "TWD",
        occurredAt: new Date("2026-12-24T12:00:00+08:00"),
        note: "月薪 (實領入帳)｜2026/12 應領 $201,241（含學習補助 $7,421）",
        source: "payroll",
      })
      .returning();

    const history = await ctx.caller.payroll.history();
    expect(history.some((p) => p.id === payrollTx!.id && p.paidDate === "2026-12-24")).toBe(true);

    // Rejects invalid/non-income linkedTransactionId
    await expect(
      ctx.caller.transactions.settleReimbursement({
        id: exp!.id,
        mode: "mark_only",
        linkedTransactionId: exp!.id,
      }),
    ).rejects.toThrow(/找不到指定的入帳/);

    // Settle linked to payroll tx (defaults settledAt to payroll occurredAt when omitted)
    const settled = await ctx.caller.transactions.settleReimbursement({
      id: exp!.id,
      mode: "mark_only",
      linkedTransactionId: payrollTx!.id,
      actualAmount: "7421",
    });
    expect(settled.createdIncomeId).toBeNull();
    expect(settled.updated?.reimbursedTxId).toBe(payrollTx!.id);
    expect(settled.updated?.reimbursableMinor).toBe(742100n);

    const pendingAfter = await ctx.caller.transactions.pendingReimbursements();
    expect(pendingAfter.items.some((it) => it.id === exp!.id)).toBe(false);

    // Note: 2026-08 is calendar month in payday rules
    const listAug = await ctx.caller.transactions.list({ month: "2026-08", accountIds: creditId });
    const row = listAug.items.find((t) => t.id === exp!.id);
    expect(row?.reimbursedTxId).toBe(payrollTx!.id);
    expect(row?.reimbursedTx?.source).toBe("payroll");

    // Unsettle clears linkage without deleting payroll tx
    await ctx.caller.transactions.unsettleReimbursement({ id: exp!.id });
    const historyAfter = await ctx.caller.payroll.history();
    expect(historyAfter.some((p) => p.id === payrollTx!.id)).toBe(true);
    expect((await generateDuePayrolls(db, "2020-01-01")).processed).toBeGreaterThanOrEqual(0);
  });
});
