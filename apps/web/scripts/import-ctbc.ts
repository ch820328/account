import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { loadRootEnv } from "@acc/db/env";

loadRootEnv();

async function main() {
  const { db, sqlClient } = await import("@acc/db");
  const {
    getTaipeiMonthKey,
    importAccountTransactions,
    parseCreditCardStatementText,
  } = await import("@acc/core");

  const userId = "JepQfXlPx52LZmo5AJZelPQKVm7upnXO";
  const ctbcAccountId = "7ae10ed5-2906-4a4c-8e36-75768a744ff3"; // 中國信託 credit
  const fubonAccountId = "f43e7f4a-71e0-4b22-816d-01767cacab6d"; // 台北富邦 credit

  // Accept CLI file paths or auto-discover latest CTBC CSVs in ~/Downloads
  let files = process.argv.slice(2);
  if (files.length === 0) {
    const dlDir = path.join(os.homedir(), "Downloads");
    const allFiles = fs.readdirSync(dlDir);
    const latestStmt = allFiles
      .filter((f) => f.startsWith("帳單明細查詢_") && f.endsWith(".csv"))
      .sort()
      .pop();
    const latestUnbilled = allFiles
      .filter((f) => f.startsWith("未出帳單明細_") && f.endsWith(".csv"))
      .sort()
      .pop();
    if (latestStmt) files.push(path.join(dlDir, latestStmt));
    if (latestUnbilled) files.push(path.join(dlDir, latestUnbilled));
  }

  if (files.length === 0) {
    console.log("找不到信用卡明細檔案");
    await sqlClient.end();
    return;
  }

  for (const filePath of files) {
    const buffer = fs.readFileSync(filePath);
    let text = new TextDecoder("utf-8").decode(buffer);
    if (text.includes("\uFFFD") || (!text.includes("消費日") && !text.includes("帳單"))) {
      text = new TextDecoder("big5").decode(buffer);
    }

    const parsed = parseCreditCardStatementText(text);
    if (parsed.rows.length === 0) {
      console.log(`⚠️ 跳過無有效交易的檔案: ${filePath}`);
      continue;
    }

    const accountId = parsed.bank === "fubon" ? fubonAccountId : ctbcAccountId;
    const bankLabel = parsed.bank === "fubon" ? "台北富邦" : "中國信託";
    const statementMonth = parsed.statementMonth || getTaipeiMonthKey();

    const effectiveRows = parsed.rows.filter((r) => !r.isPayment);
    const skippedPayments = parsed.rows.length - effectiveRows.length;

    console.log(
      `\n📂 [${bankLabel}][${parsed.isStatement ? "已出帳單" : "未出帳單"}] ${path.basename(filePath)} -> 歸屬帳單月份 ${statementMonth}`,
    );

    const res = await importAccountTransactions(db, {
      userId,
      accountId,
      rows: effectiveRows.map((r) => ({
        occurredAt: r.occurredAt,
        amountMinor: r.amountMinor,
        type: r.type,
        note: r.note,
        currency: "TWD",
        statementMonth,
      })),
      defaultSource: "csv",
      statementMonth: parsed.isStatement ? statementMonth : null,
      settleBeforeStatementMonth: statementMonth,
      markPriorStatementsPaid: parsed.hasPaymentRow,
    });

    console.log(
      `   ✅ 新增 ${res.importedCount} 筆，更新歸屬 ${res.updatedCount} 筆，跳過重複 ${res.skippedCount - res.updatedCount} 筆，略過繳款紀錄 ${skippedPayments} 筆`,
    );
    if (res.settledPriorCycles) {
      console.log(`   💳 偵測到繳款紀錄，已自動將早於 ${statementMonth} 的帳單標記為「已繳清」`);
    }
    if (res.potentialDuplicates.length > 0) {
      console.log(`   ⚠️ 偵測到 ${res.potentialDuplicates.length} 筆跨帳戶疑似重複記帳：`);
      for (const d of res.potentialDuplicates) {
        const impAmt = Math.round(Number(d.importedAmountMinor) / 100).toLocaleString();
        const exAmt = Math.round(Number(d.existingAmountMinor) / 100).toLocaleString();
        console.log(
          `      - [${d.reason}] 本次 ${d.importedDate} ${d.importedNote} ($${impAmt}) ↔ 既有 ${d.existingAccountName} ${d.existingDate} ${d.existingNote} ($${exAmt})`,
        );
      }
    }
  }

  await sqlClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
