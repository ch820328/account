/**
 * Pure, client-safe Taiwan MOF E-Invoice (財政部電子發票載具) CSV parser,
 * multi-file deduplicator, credit-card / expense auto-matcher, and monthly document checklist builder.
 */

import { getTaipeiDateIso, getTaipeiMonthKey } from "./accounting-dates";

export interface EinvoiceItem {
  name: string;
  quantity: number;
  unitPriceTwd: number;
  amountTwd: number;
}

export interface ParsedEinvoice {
  invoiceNumber: string;
  invoiceDate: string; // YYYY-MM-DD
  carrierName: string;
  totalAmountMinor: bigint; // TWD cents (major * 100)
  status: string;
  hasAllowance: boolean;
  sellerBan: string | null;
  sellerName: string;
  sellerAddress: string | null;
  buyerBan: string | null;
  items: EinvoiceItem[];
}

export interface MatchableTransaction {
  id: string;
  occurredAt: Date | string;
  amountMinor: bigint;
  currency: string;
  type: string;
  accountType?: string | null;
  accountName?: string | null;
  statementSummary?: string | null;
  note?: string | null;
}

export interface EinvoiceMatchSuggestion {
  invoiceNumber: string;
  transactionId: string;
  confidence: "auto_high" | "auto_medium";
  score: number;
  dayDiff: number;
  sellerMatched: boolean;
}

/** RFC 4180 CSV parser supporting quoted fields, embedded commas, escaped quotes (""), and CRLF. */
function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
      } else if (ch === "\r") {
        if (clean[i + 1] === "\n") i++;
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (ch === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else {
        field += ch;
      }
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number(raw.replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function normalizeFullWidth(s: string): string {
  return s
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .trim();
}

/**
 * Parse a single MOF E-Invoice CSV file (`載具查詢消費發票` export with item details).
 * Groups multi-row line items by `發票號碼` and sums line item amounts (including negative discounts).
 */
export function parseMofEinvoiceCsv(csvText: string): ParsedEinvoice[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) return [];

  // Locate header row (contains 發票號碼 & 發票日期)
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const r = rows[i]!;
    if (r.some((c) => c.includes("發票號碼")) && r.some((c) => c.includes("發票日期"))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) return [];

  const header = rows[headerIdx]!.map((c) => c.trim());
  const col = (name: string) => header.findIndex((h) => h === name || h.includes(name));

  const iCarrier = col("載具自訂名稱");
  const iDate = col("發票日期");
  const iNumber = col("發票號碼");
  const iInvAmt = col("發票金額");
  const iStatus = col("發票狀態");
  const iAllowance = col("折讓");
  const iSellerBan = col("賣方統一編號");
  const iSellerName = col("賣方名稱");
  const iSellerAddr = col("賣方地址");
  const iBuyerBan = col("買方統編");
  const iQty = col("消費明細_數量");
  const iUnitPrice = col("消費明細_單價");
  const iLineAmt = col("消費明細_金額");
  const iItemName = col("消費明細_品名");

  if (iNumber === -1 || iDate === -1) return [];

  const byNumber = new Map<
    string,
    {
      inv: Omit<ParsedEinvoice, "totalAmountMinor">;
      totalTwd: number;
    }
  >();

  for (let rIdx = headerIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx]!;
    const rawDate = (r[iDate] ?? "").trim().replace(/[-/]/g, "");
    const rawNum = (r[iNumber] ?? "").trim().toUpperCase();
    // Skip disclaimer / footer rows or malformed lines
    if (!/^\d{8}$/.test(rawDate) || !rawNum || rawNum.length < 8) continue;

    const invoiceDate = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    const lineAmt = iLineAmt >= 0 && r[iLineAmt]?.trim() !== ""
      ? parseNumber(r[iLineAmt])
      : parseNumber(iInvAmt >= 0 ? r[iInvAmt] : "0");
    const qty = iQty >= 0 && r[iQty]?.trim() !== "" ? parseNumber(r[iQty]) : 1;
    const unitPrice = iUnitPrice >= 0 && r[iUnitPrice]?.trim() !== ""
      ? parseNumber(r[iUnitPrice])
      : lineAmt;
    const itemName = (iItemName >= 0 ? r[iItemName] ?? "" : "").trim();

    let entry = byNumber.get(rawNum);
    if (!entry) {
      const sellerName = normalizeFullWidth((iSellerName >= 0 ? r[iSellerName] ?? "" : "") || "未知賣方");
      const sellerAddr = iSellerAddr >= 0 ? normalizeFullWidth(r[iSellerAddr] ?? "") : "";
      const sellerBan = iSellerBan >= 0 ? (r[iSellerBan] ?? "").trim() : "";
      const buyerBan = iBuyerBan >= 0 ? (r[iBuyerBan] ?? "").trim() : "";
      const carrierName = (iCarrier >= 0 ? r[iCarrier] ?? "" : "").trim() || "手機條碼";
      const status = (iStatus >= 0 ? r[iStatus] ?? "" : "").trim() || "開立已確認";
      const hasAllowance = (iAllowance >= 0 ? r[iAllowance] ?? "" : "").trim() === "是";

      entry = {
        inv: {
          invoiceNumber: rawNum,
          invoiceDate,
          carrierName,
          status,
          hasAllowance,
          sellerBan: sellerBan || null,
          sellerName,
          sellerAddress: sellerAddr || null,
          buyerBan: buyerBan || null,
          items: [],
        },
        totalTwd: 0,
      };
      byNumber.set(rawNum, entry);
    }

    entry.totalTwd += lineAmt;
    if (itemName) {
      entry.inv.items.push({
        name: itemName,
        quantity: qty,
        unitPriceTwd: unitPrice,
        amountTwd: lineAmt,
      });
    }
  }

  return Array.from(byNumber.values()).map(({ inv, totalTwd }) => ({
    ...inv,
    totalAmountMinor: BigInt(Math.round(totalTwd * 100)),
  }));
}

/**
 * Deduplicate invoices across multiple uploaded CSV files (e.g. overlapping date ranges).
 * Keeps the version with more item details if the same `invoiceNumber` appears in multiple files,
 * never concatenating duplicate line items.
 */
export function mergeParsedEinvoices(batches: ParsedEinvoice[][]): {
  invoices: ParsedEinvoice[];
  inBatchDuplicates: number;
} {
  const map = new Map<string, ParsedEinvoice>();
  let inBatchDuplicates = 0;

  for (const batch of batches) {
    for (const inv of batch) {
      const existing = map.get(inv.invoiceNumber);
      if (!existing) {
        map.set(inv.invoiceNumber, inv);
      } else {
        inBatchDuplicates++;
        if (inv.items.length > existing.items.length) {
          map.set(inv.invoiceNumber, inv);
        }
      }
    }
  }

  const invoices = Array.from(map.values()).sort((a, b) =>
    b.invoiceDate.localeCompare(a.invoiceDate) || b.invoiceNumber.localeCompare(a.invoiceNumber),
  );
  return { invoices, inBatchDuplicates };
}

/** Brand keyword aliases bridging Taiwan invoice legal names vs credit card statement merchant text. */
const SELLER_BRAND_ALIASES: [RegExp, RegExp][] = [
  [/酷澎/i, /coupang|酷澎/i],
  [/好市多/i, /costco|好市多/i],
  [/google|youtube/i, /google|youtube|play/i],
  [/香港商驚奇學習|amazingtalker/i, /香港商驚|amazingtalker/i],
  [/樂比亞|lopia/i, /lopia|樂比亞|global\s*mall/i],
  [/統康|家樂福/i, /家樂福|carrefour|統康/i],
  [/統一超商/i, /統一超商|7-11|7-eleven|統一/i],
  [/全家便利/i, /全家|familymart/i],
  [/全聯/i, /全聯|px\s*mart/i],
  [/富邦媒體|momo/i, /momo|富邦媒體/i],
  [/蝦皮|樂購/i, /蝦皮|shopee|樂購/i],
  [/優步|uber/i, /uber/i],
  [/富胖達|foodpanda/i, /foodpanda|富胖達/i],
  [/中油|台灣中油/i, /中油|cpc/i],
  [/中華電信/i, /中華電信/i],
  [/台灣大哥大/i, /台灣大哥大|台哥大/i],
  [/遠傳/i, /遠傳/i],
];

function isSellerMatch(sellerName: string, txText: string): boolean {
  const s = normalizeFullWidth(sellerName).toLowerCase();
  const t = normalizeFullWidth(txText).toLowerCase();
  if (!s || !t) return false;

  for (const [sellerRe, txRe] of SELLER_BRAND_ALIASES) {
    if (sellerRe.test(s) && txRe.test(t)) return true;
  }

  // Strip common corporate suffixes and check meaningful 2+ char prefix overlap
  const core = s
    .replace(/(股份)?有限公司.*$/, "")
    .replace(/台灣分公司.*$/, "")
    .replace(/(企業社|商行|小吃店|生活百貨行|百貨行|工作室)$/, "")
    .trim();
  if (core.length >= 2 && t.includes(core)) return true;
  if (core.length >= 4 && t.includes(core.slice(0, 3))) return true;
  return false;
}

function toDayNumber(dateInput: Date | string): number {
  if (typeof dateInput === "string" && /^\d{4}-\d{2}-\d{2}/.test(dateInput)) {
    const [y, m, d] = dateInput.slice(0, 10).split("-").map(Number);
    return Math.floor(Date.UTC(y!, m! - 1, d!) / 86_400_000);
  }
  const dt = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  // Convert to UTC+8 calendar day
  const taipeiMs = dt.getTime() + 8 * 3_600_000;
  return Math.floor(taipeiMs / 86_400_000);
}

/**
 * Pure 1-to-1 greedy matcher pairing unmatched e-invoices with expense transactions.
 * - Requires exact TWD amount match and date delta within [-2, +6] days (credit card posting lag).
 * - Prioritizes credit card accounts, seller/brand match, and smallest date delta.
 */
export function matchEinvoicesToTransactions(
  invoices: {
    invoiceNumber: string;
    invoiceDate: string;
    totalAmountMinor: bigint;
    sellerName: string;
    carrierName?: string | null;
    status: string;
    matchedTransactionId?: string | null;
  }[],
  transactions: MatchableTransaction[],
  alreadyLinkedTxIds: Set<string> = new Set(),
): EinvoiceMatchSuggestion[] {
  const candidatesByAmount = new Map<bigint, MatchableTransaction[]>();
  for (const tx of transactions) {
    if (tx.type !== "expense") continue;
    if (tx.currency.toUpperCase() !== "TWD") continue;
    if (alreadyLinkedTxIds.has(tx.id)) continue;
    const list = candidatesByAmount.get(tx.amountMinor);
    if (list) list.push(tx);
    else candidatesByAmount.set(tx.amountMinor, [tx]);
  }

  interface CandidateEdge {
    invoiceNumber: string;
    transactionId: string;
    score: number;
    dayDiff: number;
    sellerMatched: boolean;
    isCredit: boolean;
    candidateCountForInvoice: number;
  }

  const edges: CandidateEdge[] = [];

  const isPreTaxCrossBorderSeller = (sellerName: string): boolean =>
    /google\s*asia\s*pacific|香港商驚奇學習/i.test(sellerName);
  const isStrictBrandTx = (txText: string): boolean =>
    /google|youtube|netflix|digitalocean|cloudflare|nintendo/i.test(txText);

  for (const inv of invoices) {
    if (inv.matchedTransactionId) continue;
    if (inv.totalAmountMinor <= 0n) continue;
    if (inv.status.includes("作廢")) continue;

    const invDay = toDayNumber(inv.invoiceDate);
    const invEdges: Omit<CandidateEdge, "candidateCountForInvoice">[] = [];
    const seenTxIds = new Set<string>();
    const preTaxOnly = isPreTaxCrossBorderSeller(inv.sellerName);

    // 1. Exact TWD amount match (skip for always-pre-tax cross-border sellers like Google Asia Pacific,
    //    so e.g. a $790 pre-tax invoice = $830 billed doesn't steal a different $790 billed tx!)
    const sameAmt = preTaxOnly ? [] : (candidatesByAmount.get(inv.totalAmountMinor) ?? []);
    for (const tx of sameAmt) {
      const txDay = toDayNumber(tx.occurredAt);
      const dayDiff = txDay - invDay; // positive = tx posted after invoice, negative = tx before invoice
      if (dayDiff < -30 || dayDiff > 6) continue;

      const txText = `${tx.statementSummary ?? ""} ${tx.note ?? ""}`;
      const sellerMatched = isSellerMatch(inv.sellerName, txText);
      if (dayDiff < -2 && !sellerMatched) continue;
      // Prevent unrelated domestic receipts (e.g. breakfast shop) from stealing Google/Netflix/etc. card charges
      if (isStrictBrandTx(txText) && !sellerMatched) continue;
      const isCredit = tx.accountType === "credit";

      let score = 100 - Math.min(Math.abs(dayDiff), 8) * 10;
      if (dayDiff >= 0 && dayDiff <= 3) score += 10; // typical credit card posting window
      if (sellerMatched) score += 50;
      if (isCredit) score += 15;

      seenTxIds.add(tx.id);
      invEdges.push({
        invoiceNumber: inv.invoiceNumber,
        transactionId: tx.id,
        score,
        dayDiff,
        sellerMatched,
        isCredit,
      });
    }

    // 2. Cross-border 5% VAT-inclusive match:
    // Taiwan MOF CSV for cross-border e-commerce (e.g. Google Play / YouTube / AmazingTalker)
    // records pre-tax sales amount (e.g. $456 -> $479 billed, $219 -> $230 billed, $10,610 -> $11,141 billed).
    // Require seller/brand match to prevent false positives, and allow [-6, +6] day window for delayed issuance.
    const vatRoundedTwd = Math.round((Number(inv.totalAmountMinor) / 100) * 1.05);
    const vatCandidateAmounts = [
      BigInt(vatRoundedTwd) * 100n,
      BigInt(vatRoundedTwd - 1) * 100n,
      BigInt(vatRoundedTwd + 1) * 100n,
    ];
    for (const targetAmt of vatCandidateAmounts) {
      if (targetAmt === inv.totalAmountMinor || targetAmt <= 0n) continue;
      const vatMatches = candidatesByAmount.get(targetAmt);
      if (!vatMatches) continue;
      for (const tx of vatMatches) {
        if (seenTxIds.has(tx.id)) continue;
        const txDay = toDayNumber(tx.occurredAt);
        const dayDiff = txDay - invDay;
        if (dayDiff < -6 || dayDiff > 6) continue;

        const txText = `${tx.statementSummary ?? ""} ${tx.note ?? ""}`;
        const sellerMatched = isSellerMatch(inv.sellerName, txText);
        if (!sellerMatched) continue;

        const isCredit = tx.accountType === "credit";
        const isExactVat = targetAmt === BigInt(vatRoundedTwd) * 100n;
        let score = 95 - Math.abs(dayDiff) * 10 + 50;
        if (isExactVat) score += 8;
        if (isCredit) score += 15;

        seenTxIds.add(tx.id);
        invEdges.push({
          invoiceNumber: inv.invoiceNumber,
          transactionId: tx.id,
          score,
          dayDiff,
          sellerMatched: true,
          isCredit,
        });
      }
    }

    for (const e of invEdges) {
      edges.push({ ...e, candidateCountForInvoice: invEdges.length });
    }
  }

  // Greedy 1-to-1 assignment by highest score
  edges.sort((a, b) => b.score - a.score || Math.abs(a.dayDiff) - Math.abs(b.dayDiff));

  const usedInvoices = new Set<string>();
  const usedTxIds = new Set<string>(alreadyLinkedTxIds);
  const matches: EinvoiceMatchSuggestion[] = [];

  for (const e of edges) {
    if (usedInvoices.has(e.invoiceNumber) || usedTxIds.has(e.transactionId)) continue;

    // Auto-link rules:
    // - High confidence: seller matches within [-2, +6] days, OR unique exact-amount credit-card match within [-1, +4] days
    // - Medium confidence: unique exact-amount match within [-1, +5] days (handles LINE PAY / 街口 / generic bank labels)
    let confidence: "auto_high" | "auto_medium" | null = null;
    if (e.sellerMatched) {
      confidence = "auto_high";
    } else if (e.candidateCountForInvoice === 1 && e.isCredit && e.dayDiff >= -1 && e.dayDiff <= 4) {
      confidence = "auto_high";
    } else if (e.candidateCountForInvoice === 1 && e.dayDiff >= -1 && e.dayDiff <= 5) {
      confidence = "auto_medium";
    }

    if (!confidence) continue;

    usedInvoices.add(e.invoiceNumber);
    usedTxIds.add(e.transactionId);
    matches.push({
      invoiceNumber: e.invoiceNumber,
      transactionId: e.transactionId,
      confidence,
      score: e.score,
      dayDiff: e.dayDiff,
      sellerMatched: e.sellerMatched,
    });
  }

  return matches;
}

export interface ChecklistAccountInput {
  id: string;
  name: string;
  type: string;
  currency: string;
  parentId?: string | null;
}

export interface ChecklistTransactionInput {
  id: string;
  accountId: string;
  occurredAt: Date | string;
  amountMinor: bigint;
  currency: string;
  type: string;
  source: string;
  statementSummary?: string | null;
  statementMonth?: string | null;
  note?: string | null;
}

export interface ChecklistEinvoiceInput {
  id: string;
  invoiceDate: string;
  matchedTransactionId?: string | null;
}

export interface ChecklistRsuVestInput {
  id: string;
  symbol: string;
  vestDate: string;
  quantity: string;
  status: string;
}

export interface ChecklistAttachmentInput {
  id: string;
  transactionId?: string | null;
  filename: string;
  contentType: string;
  sizeBytes: number;
  note?: string | null;
}

export interface MonthlyChecklistAttachment {
  id: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  note: string | null;
}

export interface MonthlyChecklistAccountCell {
  accountId: string;
  accountName: string;
  currency: string;
  txCount: number;
  csvCount: number;
  statementTaggedCount: number;
  /** Latest actual transaction record date (`occurredAt` in Taipei time), NOT upload timestamp. */
  latestRecordDate: string | null;
  attachments: MonthlyChecklistAttachment[];
}

export interface MonthlyChecklistPayrollRecord {
  transactionId: string;
  paidDate: string;
  accountId: string;
  accountName: string;
  amountMinor: string;
  currency: string;
  note: string | null;
  attachments: MonthlyChecklistAttachment[];
}

export interface MonthlyChecklistRsuVest {
  vestId: string;
  symbol: string;
  vestDate: string;
  quantity: string;
  status: string;
  attachments: MonthlyChecklistAttachment[];
}

export interface MonthlyDocumentChecklistRow {
  monthKey: string;
  monthIndex: number;
  isCurrentMonth: boolean;
  isFutureMonth: boolean;
  cards: MonthlyChecklistAccountCell[];
  banks: MonthlyChecklistAccountCell[];
  einvoice: {
    totalCount: number;
    matchedCount: number;
    unmatchedCount: number;
    /** Latest actual e-invoice date (`invoiceDate`), NOT upload timestamp. */
    latestRecordDate: string | null;
  };
  payroll: {
    records: MonthlyChecklistPayrollRecord[];
    latestRecordDate: string | null;
    hasPayslipPdf: boolean;
  };
  rsu: {
    vests: MonthlyChecklistRsuVest[];
    latestRecordDate: string | null;
    hasAllConfirmPdfs: boolean;
  };
  otherAttachments: MonthlyChecklistAttachment[];
}

export interface MonthlyDocumentChecklistResult {
  year: number;
  todayIso: string;
  cardColumns: { accountId: string; accountName: string; currency: string }[];
  bankColumns: { accountId: string; accountName: string; currency: string }[];
  months: MonthlyDocumentChecklistRow[];
}

function extractExplicitYearMonth(text: string): string | null {
  const m = text.match(/(?:^|[^\d])(20\d{2})[-/]?(0[1-9]|1[0-2])(?:$|[^\d])/);
  if (!m) return null;
  return `${m[1]}-${m[2]}`;
}

function isReleaseConfirmDoc(att: ChecklistAttachmentInput): boolean {
  const hay = `${att.filename} ${att.note ?? ""}`.toLowerCase();
  return hay.includes("release confirm") || hay.includes("gsu");
}

function pickBrandKeyword(name: string): string | null {
  const keywords = ["中信", "中國信託", "富邦", "台北富邦", "國泰", "玉山", "台新", "永豐", "華南"];
  for (const kw of keywords) {
    if (name.includes(kw)) return kw;
  }
  return null;
}

function attachmentMatchesAccount(
  att: ChecklistAttachmentInput,
  account: ChecklistAccountInput,
  allAccounts: ChecklistAccountInput[],
): boolean {
  const hay = `${att.note ?? ""} ${att.filename}`;
  if (hay.includes(account.name)) return true;

  // Fallback by bank brand only when no other account name matched and brand isn't ambiguous across same-brand credit vs bank
  const anyExact = allAccounts.some((a) => hay.includes(a.name));
  if (anyExact) return false;

  const brand = pickBrandKeyword(account.name);
  if (!brand) return false;
  const hayHasBrand =
    hay.includes(brand) || (brand === "中國信託" && hay.includes("中信")) || (brand === "台北富邦" && hay.includes("富邦"));
  if (!hayHasBrand) return false;

  if (account.type === "credit") {
    return !hay.includes("存摺") && !hay.includes("活存");
  }
  if (account.type === "bank") {
    return hay.includes("存摺") || hay.includes("活存") || hay.includes("銀行");
  }
  return false;
}

function toChecklistAtt(att: ChecklistAttachmentInput): MonthlyChecklistAttachment {
  return {
    id: att.id,
    filename: att.filename,
    contentType: att.contentType,
    sizeBytes: att.sizeBytes,
    note: att.note ?? null,
  };
}

/**
 * Build a 12-month calendar checklist summarizing what records & documents already exist
 * for each month (`YYYY-01` .. `YYYY-12`), strictly tracking actual record dates rather than upload timestamps.
 */
export function buildMonthlyDocumentChecklist(params: {
  year: number;
  todayIso?: string;
  accounts: ChecklistAccountInput[];
  transactions: ChecklistTransactionInput[];
  einvoices: ChecklistEinvoiceInput[];
  rsuVests: ChecklistRsuVestInput[];
  attachments: ChecklistAttachmentInput[];
}): MonthlyDocumentChecklistResult {
  const todayIso = params.todayIso ?? getTaipeiDateIso();
  const currentMonthKey = todayIso.slice(0, 7);

  const cardAccounts = params.accounts.filter((a) => a.type === "credit");
  const bankAccounts = params.accounts.filter((a) => a.type === "bank" && !a.parentId);
  const accountById = new Map(params.accounts.map((a) => [a.id, a]));
  const txById = new Map(params.transactions.map((t) => [t.id, t]));

  const months: MonthlyDocumentChecklistRow[] = [];

  for (let m = 1; m <= 12; m++) {
    const monthKey = `${params.year}-${String(m).padStart(2, "0")}`;
    const consumedAttIds = new Set<string>();

    // 1. Payroll records occurring in this calendar month
    const payrollTxs = params.transactions
      .filter((t) => t.source === "payroll" && getTaipeiMonthKey(t.occurredAt) === monthKey)
      .sort((a, b) => getTaipeiDateIso(a.occurredAt).localeCompare(getTaipeiDateIso(b.occurredAt)));

    const payrollRecords: MonthlyChecklistPayrollRecord[] = payrollTxs.map((tx) => {
      const paidDate = getTaipeiDateIso(tx.occurredAt);
      const linked = params.attachments.filter((a) => a.transactionId === tx.id);
      for (const a of linked) consumedAttIds.add(a.id);
      return {
        transactionId: tx.id,
        paidDate,
        accountId: tx.accountId,
        accountName: accountById.get(tx.accountId)?.name ?? "銀行帳戶",
        amountMinor: tx.amountMinor.toString(),
        currency: tx.currency,
        note: tx.note ?? null,
        attachments: linked.map(toChecklistAtt),
      };
    });

    const latestPayrollDate =
      payrollRecords.length > 0 ? payrollRecords[payrollRecords.length - 1]!.paidDate : null;

    // 2. GSU / RSU vests in this calendar month
    const monthVests = params.rsuVests
      .filter((v) => v.vestDate.slice(0, 7) === monthKey)
      .sort((a, b) => a.vestDate.localeCompare(b.vestDate));

    const rsuVestItems: MonthlyChecklistRsuVest[] = monthVests.map((v) => {
      const matched = params.attachments.filter((a) => {
        if (consumedAttIds.has(a.id) || !isReleaseConfirmDoc(a)) return false;
        return Boolean(a.note?.includes(v.vestDate) || a.filename.includes(v.vestDate));
      });
      for (const a of matched) consumedAttIds.add(a.id);
      return {
        vestId: v.id,
        symbol: v.symbol,
        vestDate: v.vestDate,
        quantity: v.quantity,
        status: v.status,
        attachments: matched.map(toChecklistAtt),
      };
    });

    const latestRsuDate =
      rsuVestItems.length > 0 ? rsuVestItems[rsuVestItems.length - 1]!.vestDate : null;

    // 3. Credit card accounts & physical bank accounts
    const buildAccountCell = (acc: ChecklistAccountInput): MonthlyChecklistAccountCell => {
      const monthTxs = params.transactions.filter(
        (t) => t.accountId === acc.id && getTaipeiMonthKey(t.occurredAt) === monthKey,
      );
      let latestRecordDate: string | null = null;
      let csvCount = 0;
      for (const t of monthTxs) {
        const iso = getTaipeiDateIso(t.occurredAt);
        if (!latestRecordDate || iso > latestRecordDate) latestRecordDate = iso;
        if (t.statementSummary || t.source === "csv") csvCount++;
      }
      const statementTaggedCount = params.transactions.filter(
        (t) => t.accountId === acc.id && t.statementMonth === monthKey,
      ).length;

      const matchedAtts = params.attachments.filter((a) => {
        if (consumedAttIds.has(a.id)) return false;
        if (a.transactionId) {
          const linkedTx = txById.get(a.transactionId);
          return Boolean(
            linkedTx &&
              linkedTx.accountId === acc.id &&
              getTaipeiMonthKey(linkedTx.occurredAt) === monthKey,
          );
        }
        const explicitYm = extractExplicitYearMonth(`${a.note ?? ""} ${a.filename}`);
        return explicitYm === monthKey && attachmentMatchesAccount(a, acc, params.accounts);
      });
      for (const a of matchedAtts) consumedAttIds.add(a.id);

      return {
        accountId: acc.id,
        accountName: acc.name,
        currency: acc.currency,
        txCount: monthTxs.length,
        csvCount,
        statementTaggedCount,
        latestRecordDate,
        attachments: matchedAtts.map(toChecklistAtt),
      };
    };

    const cards = cardAccounts.map(buildAccountCell);
    const banks = bankAccounts.map(buildAccountCell);

    // 4. E-invoices in this calendar month (by invoiceDate)
    const monthEinvoices = params.einvoices.filter((inv) => inv.invoiceDate.slice(0, 7) === monthKey);
    let latestEinvoiceDate: string | null = null;
    let matchedCount = 0;
    for (const inv of monthEinvoices) {
      if (!latestEinvoiceDate || inv.invoiceDate > latestEinvoiceDate) {
        latestEinvoiceDate = inv.invoiceDate;
      }
      if (inv.matchedTransactionId) matchedCount++;
    }

    // 5. Remaining attachments explicitly belonging to this calendar month (by linked tx date or explicit YYYY-MM)
    const otherAttachments = params.attachments
      .filter((a) => {
        if (consumedAttIds.has(a.id)) return false;
        if (a.transactionId) {
          const linkedTx = txById.get(a.transactionId);
          return Boolean(linkedTx && getTaipeiMonthKey(linkedTx.occurredAt) === monthKey);
        }
        const explicitYm = extractExplicitYearMonth(`${a.note ?? ""} ${a.filename}`);
        return explicitYm === monthKey;
      })
      .map(toChecklistAtt);

    months.push({
      monthKey,
      monthIndex: m,
      isCurrentMonth: monthKey === currentMonthKey,
      isFutureMonth: monthKey > currentMonthKey,
      cards,
      banks,
      einvoice: {
        totalCount: monthEinvoices.length,
        matchedCount,
        unmatchedCount: monthEinvoices.length - matchedCount,
        latestRecordDate: latestEinvoiceDate,
      },
      payroll: {
        records: payrollRecords,
        latestRecordDate: latestPayrollDate,
        hasPayslipPdf: payrollRecords.some((r) => r.attachments.length > 0),
      },
      rsu: {
        vests: rsuVestItems,
        latestRecordDate: latestRsuDate,
        hasAllConfirmPdfs:
          rsuVestItems.length > 0 && rsuVestItems.every((v) => v.attachments.length > 0),
      },
      otherAttachments,
    });
  }

  return {
    year: params.year,
    todayIso,
    cardColumns: cardAccounts.map((a) => ({
      accountId: a.id,
      accountName: a.name,
      currency: a.currency,
    })),
    bankColumns: bankAccounts.map((a) => ({
      accountId: a.id,
      accountName: a.name,
      currency: a.currency,
    })),
    months,
  };
}
