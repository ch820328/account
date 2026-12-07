/**
 * Pure, browser-safe parsers for Taiwan credit card statement exports:
 *  - CTBC (中國信託) billed CSV (`帳單明細查詢`) & unbilled CSV (`未出帳單明細`), both legacy (`消費說明`) and current (`摘要`) headers
 *  - Fubon (台北富邦) unbilled fixed-width TXT (`未出帳單消費明細`)
 *  - Generic CSV fallback (`Date, Amount, Note`)
 *
 * Shared between Web (`ImportCsvModal.tsx`) and CLI (`import-ctbc.ts`).
 */

export interface ParsedStatementRow {
  occurredAt: string; // YYYY-MM-DD
  note: string;
  amountMinor: string; // positive minor units (e.g. "39500" for NT$395)
  type: "expense" | "income";
  isPayment: boolean;
}

export type SupportedStatementBank =
  | "ctbc"
  | "fubon"
  | "cathay"
  | "esun"
  | "taishin"
  | "sinopac"
  | "bank_savings"
  | "generic";

export interface ParsedStatementResult {
  bank: SupportedStatementBank;
  isStatement: boolean;
  isUnbilled: boolean;
  statementMonth: string | null; // "YYYY-MM"
  hasPaymentRow: boolean;
  rows: ParsedStatementRow[];
}

export function parseCsvLine(text: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      inQuotes = !inQuotes;
    } else if (c === "," && !inQuotes) {
      result.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

/** Detect bank bill-payment settlement rows (NOT merchant refunds). */
export function isCardPaymentNote(rawNote: string): boolean {
  const n = rawNote.normalize("NFKC").trim();
  return (
    n.includes("網銀行動繳") ||
    n.includes("信用卡款") ||
    n.includes("自動扣款") ||
    n.includes("自動扣繳") ||
    n.includes("他行轉帳繳") ||
    n.includes("繳款") ||
    n.includes("轉帳繳")
  );
}

/** Parse Taiwan ROC or Gregorian date string (`115/10/30` or `2026/11/30`) into `YYYY-MM-DD`. */
export function normalizeTaiwanDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/['"]/g, "");
  const parts = cleaned.split(/[/-]/);
  if (parts.length !== 3) return null;
  let y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!y || !m || !d) return null;
  if (y < 1911) y += 1911; // ROC year (e.g. 115 -> 2026)
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseCreditCardStatementText(content: string): ParsedStatementResult {
  const lines = content.split(/\r?\n/);

  // 1. Fubon fixed-width TXT (`未出帳單消費明細`)
  if (content.includes("未出帳單消費明細") && content.includes("預計結帳日")) {
    const rows: ParsedStatementRow[] = [];
    let hasPaymentRow = false;
    let statementMonth: string | null = null;

    const closeMatch = content.match(/預計結帳日\s+(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (closeMatch && closeMatch[1] && closeMatch[2]) {
      statementMonth = `${closeMatch[1]}-${closeMatch[2].padStart(2, "0")}`;
    }

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      // Format: YYYY/MM/DD   <description>   YYYY/MM/DD   <last4>   [fx...]   <twdAmount>
      const m = line.match(
        /^(\d{4}\/\d{2}\/\d{2})\s+(.+?)\s+(\d{4}\/\d{2}\/\d{2})\s+(\d{4})(?:\s+.*?)?\s+(-?[\d,]+(?:\.\d+)?)$/,
      );
      if (!m) continue;
      const occurredAt = normalizeTaiwanDate(m[1]!);
      if (!occurredAt) continue;
      const rawNote = m[2]!.replace(/\s+/g, " ").trim();
      const last4 = m[4]!.trim();
      const numAmount = parseFloat(m[5]!.replace(/,/g, ""));
      if (isNaN(numAmount) || numAmount === 0) continue;

      const isPayment = isCardPaymentNote(rawNote);
      if (isPayment) hasPaymentRow = true;

      rows.push({
        occurredAt,
        note: last4 ? `${rawNote} (${last4})` : rawNote,
        amountMinor: BigInt(Math.round(Math.abs(numAmount) * 100)).toString(),
        type: numAmount < 0 || isPayment ? "income" : "expense",
        isPayment,
      });
    }

    return {
      bank: "fubon",
      isStatement: false,
      isUnbilled: true,
      statementMonth,
      hasPaymentRow,
      rows,
    };
  }

  // 2. Locate CSV header line (Taiwan Credit Cards, Bank Savings CSV, or Generic)
  let headerIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 30); i++) {
    const l = lines[i]!.trim();
    if (
      l.includes("消費日") ||
      l.includes("交易日期") ||
      l.includes("記帳日") ||
      (l.toLowerCase().includes("date") && l.toLowerCase().includes("amount"))
    ) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    return {
      bank: "generic",
      isStatement: false,
      isUnbilled: false,
      statementMonth: null,
      hasPaymentRow: false,
      rows: [],
    };
  }

  const headerCols = parseCsvLine(lines[headerIdx]!).map((c) => c.trim().replace(/^"|"$/g, ""));

  // 2a. Taiwan Bank Savings Account CSV (separate debit / credit columns: 支出/提款 vs 存入/存款)
  const debitIdx = headerCols.findIndex((c) => c.includes("支出") || c.includes("提款") || c.includes("借方"));
  const creditIdx = headerCols.findIndex((c) => c.includes("存入") || c.includes("存款") || c.includes("貸方"));
  const savingsDateIdx = headerCols.findIndex((c) => c.includes("交易日期") || c.includes("記帳日") || c.includes("日期"));
  const savingsNoteIdx = headerCols.findIndex(
    (c) => c.includes("摘要") || c.includes("備註") || c.includes("說明") || c.includes("交易明細"),
  );

  if (savingsDateIdx !== -1 && debitIdx !== -1 && creditIdx !== -1) {
    const rows: ParsedStatementRow[] = [];
    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (!line) continue;
      const cols = parseCsvLine(line);
      const occurredAt = normalizeTaiwanDate(cols[savingsDateIdx] ?? "");
      if (!occurredAt) continue;
      const debitRaw = (cols[debitIdx] ?? "").replace(/[",\s]/g, "");
      const creditRaw = (cols[creditIdx] ?? "").replace(/[",\s]/g, "");
      const debitAmt = parseFloat(debitRaw) || 0;
      const creditAmt = parseFloat(creditRaw) || 0;
      const rawNote = (savingsNoteIdx !== -1 ? (cols[savingsNoteIdx] ?? "") : "")
        .replace(/^"|"$/g, "")
        .trim();

      if (debitAmt > 0) {
        rows.push({
          occurredAt,
          note: rawNote || "銀行提款/支出",
          amountMinor: BigInt(Math.round(Math.abs(debitAmt) * 100)).toString(),
          type: "expense",
          isPayment: false,
        });
      } else if (creditAmt > 0) {
        rows.push({
          occurredAt,
          note: rawNote || "銀行存款/入帳",
          amountMinor: BigInt(Math.round(Math.abs(creditAmt) * 100)).toString(),
          type: "income",
          isPayment: false,
        });
      }
    }
    return {
      bank: "bank_savings",
      isStatement: false,
      isUnbilled: false,
      statementMonth: null,
      hasPaymentRow: false,
      rows,
    };
  }

  // 2b. Identify Taiwan Credit Card issuer
  const joinedHeader = headerCols.join(",");
  const detectCreditBank = (): SupportedStatementBank => {
    if (content.includes("國泰世華") || (joinedHeader.includes("消費明細") && joinedHeader.includes("臺幣金額"))) {
      return "cathay";
    }
    if (content.includes("玉山銀行") || content.includes("玉山信用卡") || joinedHeader.includes("消費項目")) {
      return "esun";
    }
    if (content.includes("台新銀行") || content.includes("台新信用卡") || joinedHeader.includes("特約商店名稱")) {
      return "taishin";
    }
    if (content.includes("永豐銀行") || content.includes("永豐信用卡")) {
      return "sinopac";
    }
    if (
      (headerCols.some((c) => c.includes("消費日") || c.includes("交易日期")) &&
        headerCols.some((c) => c.includes("金額")))
    ) {
      return "ctbc";
    }
    return "generic";
  };

  const detectedBank = detectCreditBank();
  const isTaiwanCreditCsv = detectedBank !== "generic";

  const isUnbilled = content.includes("未出帳單明細") || content.includes("未出帳明細");
  const isStatement =
    !isUnbilled &&
    (content.includes("帳單明細查詢") ||
      headerCols.some((c) => c.includes("入帳起息日") || c.includes("外幣折算日") || c.includes("入帳日")) ||
      content.includes("製表時間"));

  let dateIdx = -1;
  let noteIdx = -1;
  let amountIdx = -1;
  let cardIdx = -1;

  if (isTaiwanCreditCsv) {
    for (let i = 0; i < headerCols.length; i++) {
      const col = headerCols[i]!;
      if (dateIdx === -1 && (col.includes("消費日") || col.includes("交易日期"))) dateIdx = i;
      else if (
        noteIdx === -1 &&
        (col.includes("摘要") ||
          col.includes("消費說明") ||
          col.includes("消費明細") ||
          col.includes("消費項目") ||
          col.includes("特約商店") ||
          col.includes("商店名稱") ||
          col.includes("交易說明"))
      ) {
        noteIdx = i;
      } else if (
        col.includes("新臺幣金額") ||
        col.includes("臺幣金額") ||
        col.includes("台幣金額") ||
        col.includes("帳單金額") ||
        (col.includes("金額") && amountIdx === -1)
      ) {
        amountIdx = i;
      } else if (col.includes("末四碼") || col.includes("後四碼")) {
        cardIdx = i;
      }
    }
  }

  const rows: ParsedStatementRow[] = [];
  let hasPaymentRow = false;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;

    if (isTaiwanCreditCsv && dateIdx !== -1 && amountIdx !== -1) {
      const cols = parseCsvLine(line);
      if (cols.length <= Math.max(dateIdx, amountIdx)) continue;

      const occurredAt = normalizeTaiwanDate(cols[dateIdx] ?? "");
      const rawNote = noteIdx !== -1 ? (cols[noteIdx] ?? "").replace(/^"|"$/g, "").trim() : "";
      const rawAmount = (cols[amountIdx] ?? "").trim().replace(/[",\s]/g, "");
      const cardLast4 = cardIdx !== -1 ? (cols[cardIdx] ?? "").trim().replace(/['"]/g, "") : "";

      if (!occurredAt || !rawAmount) continue;
      const numAmount = parseFloat(rawAmount);
      if (isNaN(numAmount) || numAmount === 0) continue;

      // Distinguish bill repayment vs merchant refund (negative non-payment amount = income refund)
      const isPayment = isCardPaymentNote(rawNote);
      if (isPayment) hasPaymentRow = true;

      const noteWithCard = cardLast4 ? `${rawNote} (${cardLast4})`.trim() : rawNote;

      rows.push({
        occurredAt,
        note: noteWithCard,
        amountMinor: BigInt(Math.round(Math.abs(numAmount) * 100)).toString(),
        type: numAmount < 0 || isPayment ? "income" : "expense",
        isPayment,
      });
    } else {
      const cols = parseCsvLine(line);
      if (cols.length >= 2) {
        const occurredAt = normalizeTaiwanDate(cols[0] ?? "");
        const rawAmount = (cols[1] ?? "").trim().replace(/[",\s]/g, "");
        const rawNote = (cols[2] ?? "").trim();
        if (!occurredAt || !rawAmount) continue;
        const numAmount = parseFloat(rawAmount);
        if (isNaN(numAmount) || numAmount === 0) continue;

        const isPayment = isCardPaymentNote(rawNote);
        if (isPayment) hasPaymentRow = true;

        rows.push({
          occurredAt,
          note: rawNote,
          amountMinor: BigInt(Math.round(Math.abs(numAmount) * 100)).toString(),
          type: numAmount < 0 || isPayment ? "income" : "expense",
          isPayment,
        });
      }
    }
  }

  // Infer statementMonth ("YYYY-MM")
  let statementMonth: string | null = null;
  const nonPaymentRows = rows.filter((r) => !r.isPayment);

  const reportTimeMatch = content.match(/製表時間[：:]\s*(\d{4})\/(\d{1,2})/);
  const dataTimeMatch = content.match(/資料時間[：:]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);

  if (reportTimeMatch && reportTimeMatch[1] && reportTimeMatch[2]) {
    statementMonth = `${reportTimeMatch[1]}-${reportTimeMatch[2].padStart(2, "0")}`;
  } else if (isStatement && nonPaymentRows.length > 0) {
    const months = nonPaymentRows.map((r) => r.occurredAt.slice(0, 7)).sort();
    statementMonth = months[months.length - 1] ?? null;
  } else if (isUnbilled && dataTimeMatch) {
    const y = Number(dataTimeMatch[1]);
    const m = Number(dataTimeMatch[2]);
    const day = Number(dataTimeMatch[3]);
    const target = day >= 25 ? new Date(Date.UTC(y, m, 1)) : new Date(Date.UTC(y, m - 1, 1));
    statementMonth = `${target.getUTCFullYear()}-${String(target.getUTCMonth() + 1).padStart(2, "0")}`;
  }

  return {
    bank: detectedBank,
    isStatement,
    isUnbilled,
    statementMonth,
    hasPaymentRow,
    rows,
  };
}
