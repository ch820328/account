import { normalizeTaiwanDate, parseCsvLine } from "./credit-parsers";

export interface ParsedEinvoiceItem {
  name: string;
  qty: number;
  unitPriceMinor: string;
  subtotalMinor: string;
}

export interface ParsedEinvoiceRow {
  invNum: string;
  invDate: string; // YYYY-MM-DD
  invTime: string | null;
  sellerName: string;
  sellerBan: string | null;
  amountMinor: string;
  cardNo: string | null;
  items: ParsedEinvoiceItem[];
}

function normalizeCompactDate(raw: string): string | null {
  const clean = raw.trim().replace(/['"]/g, "");
  if (/^\d{8}$/.test(clean)) {
    return `${clean.slice(0, 4)}-${clean.slice(4, 6)}-${clean.slice(6, 8)}`;
  }
  if (/^\d{7}$/.test(clean)) {
    const rocYear = Number(clean.slice(0, 3)) + 1911;
    return `${rocYear}-${clean.slice(3, 5)}-${clean.slice(5, 7)}`;
  }
  return normalizeTaiwanDate(clean);
}

/**
 * Parses Taiwan Ministry of Finance (財政部電子發票整合服務平台) exports:
 *  1) Pipe-delimited `M|...` (master) + `D|...` (detail items) carrier CSV format
 *  2) Standard comma-delimited CSV with header (`發票號碼,發票日期,賣方名稱,總金額[,品項]`)
 */
export function parseTaiwanEinvoiceCsv(content: string): ParsedEinvoiceRow[] {
  const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
  const byInvNum = new Map<string, ParsedEinvoiceRow>();

  // Detect MOF pipe-delimited M| / D| format
  const hasPipeFormat = lines.some((l) => l.startsWith("M|") || l.startsWith("D|"));
  if (hasPipeFormat) {
    let lastInvNum: string | null = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const cols = line.split("|").map((c) => c.trim());
      if (cols[0] === "M" && cols.length >= 8) {
        // Common MOF format: M|載具名稱|載具號碼|發票日期|商店統編|商店店名|發票號碼|總金額|發票狀態
        const cardNo = cols[2] || null;
        const invDate = normalizeCompactDate(cols[3] ?? "");
        const sellerBan = cols[4] || null;
        const sellerName = cols[5] || "未知店家";
        const invNum = (cols[6] ?? "").toUpperCase();
        const amt = parseFloat((cols[7] ?? "0").replace(/,/g, ""));
        if (!invDate || !invNum || isNaN(amt) || amt <= 0) continue;
        lastInvNum = invNum;
        byInvNum.set(invNum, {
          invNum,
          invDate,
          invTime: null,
          sellerName,
          sellerBan,
          amountMinor: BigInt(Math.round(amt * 100)).toString(),
          cardNo,
          items: [],
        });
      } else if (cols[0] === "D" && cols.length >= 4) {
        // D|發票號碼|小計|品項名稱 (or D|發票號碼|品項名稱|數量|單價|小計)
        const targetNum = (cols[1] ?? "").toUpperCase() || lastInvNum;
        if (!targetNum || !byInvNum.has(targetNum)) continue;
        const parent = byInvNum.get(targetNum)!;
        const col2Num = parseFloat((cols[2] ?? "").replace(/,/g, ""));
        if (!isNaN(col2Num) && cols[3]) {
          parent.items.push({
            name: cols[3],
            qty: 1,
            unitPriceMinor: BigInt(Math.round(Math.abs(col2Num) * 100)).toString(),
            subtotalMinor: BigInt(Math.round(Math.abs(col2Num) * 100)).toString(),
          });
        } else if (cols[2]) {
          const qty = parseFloat(cols[3] ?? "1") || 1;
          const unit = parseFloat((cols[4] ?? cols[5] ?? "0").replace(/,/g, "")) || 0;
          const sub = parseFloat((cols[5] ?? String(qty * unit)).replace(/,/g, "")) || qty * unit;
          parent.items.push({
            name: cols[2],
            qty,
            unitPriceMinor: BigInt(Math.round(Math.abs(unit) * 100)).toString(),
            subtotalMinor: BigInt(Math.round(Math.abs(sub) * 100)).toString(),
          });
        }
      }
    }
    return [...byInvNum.values()];
  }

  // Standard header CSV format
  let headerIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 20); i++) {
    const l = lines[i]!;
    if (l.includes("發票號碼") && (l.includes("日期") || l.includes("金額"))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) return [];

  const header = parseCsvLine(lines[headerIdx]!).map((h) => h.trim());
  const idxNum = header.findIndex((h) => h.includes("發票號碼"));
  const idxDate = header.findIndex((h) => h.includes("日期"));
  const idxSeller = header.findIndex((h) => h.includes("賣方") || h.includes("商店") || h.includes("店家"));
  const idxBan = header.findIndex((h) => h.includes("統編"));
  const idxAmt = header.findIndex((h) => h.includes("金額"));
  const idxItem = header.findIndex((h) => h.includes("品項") || h.includes("明細") || h.includes("商品"));
  const idxCard = header.findIndex((h) => h.includes("載具"));

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const cols = parseCsvLine(line).map((c) => c.trim().replace(/^"|"$/g, ""));
    const invNum = (idxNum >= 0 ? cols[idxNum] : "")?.toUpperCase() ?? "";
    const invDate = normalizeCompactDate(idxDate >= 0 ? (cols[idxDate] ?? "") : "");
    const amt = parseFloat((idxAmt >= 0 ? (cols[idxAmt] ?? "") : "").replace(/,/g, ""));
    if (!invNum || !invDate || isNaN(amt) || amt <= 0) continue;

    const sellerName = (idxSeller >= 0 ? cols[idxSeller] : "") || "未知店家";
    const itemText = idxItem >= 0 ? (cols[idxItem] ?? "") : "";
    const items: ParsedEinvoiceItem[] = itemText
      ? itemText
          .split(/[;；、]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((name) => ({
            name,
            qty: 1,
            unitPriceMinor: "0",
            subtotalMinor: "0",
          }))
      : [];

    byInvNum.set(invNum, {
      invNum,
      invDate,
      invTime: null,
      sellerName,
      sellerBan: idxBan >= 0 ? (cols[idxBan] || null) : null,
      amountMinor: BigInt(Math.round(amt * 100)).toString(),
      cardNo: idxCard >= 0 ? (cols[idxCard] || null) : null,
      items,
    });
  }
  return [...byInvNum.values()];
}

export interface MatchableTx {
  id: string;
  occurredAt: Date | string;
  amountMinor: bigint;
  statementSummary?: string | null;
  note?: string | null;
  accountName: string;
}

export interface EinvoiceTxCandidate {
  transactionId: string;
  score: number;
  dayDiff: number;
  reason: string;
}

/**
 * Matches an e-invoice to candidate existing transactions by exact amount & date proximity (±2 days),
 * prioritizing merchant name overlap.
 */
export function matchEinvoiceToTransactions(
  invoice: { invDate: string; amountMinor: bigint; sellerName: string },
  txs: MatchableTx[],
): EinvoiceTxCandidate[] {
  const invTs = new Date(`${invoice.invDate}T12:00:00+08:00`).getTime();
  const sellerTokens = invoice.sellerName
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(股份有限公司|有限公司|分公司|門市|店)/g, "")
    .trim();

  const results: EinvoiceTxCandidate[] = [];
  for (const tx of txs) {
    if (tx.amountMinor !== invoice.amountMinor) continue;
    const txTs = new Date(tx.occurredAt).getTime();
    const dayDiff = Math.abs(txTs - invTs) / 86400000;
    if (dayDiff > 2.5) continue;

    let score = dayDiff < 0.8 ? 80 : dayDiff < 1.6 ? 60 : 40;
    const text = `${tx.statementSummary ?? ""} ${tx.note ?? ""}`.normalize("NFKC").toLowerCase();
    const nameMatch =
      sellerTokens.length >= 2 &&
      (text.includes(sellerTokens.slice(0, Math.min(4, sellerTokens.length))) ||
        sellerTokens.includes(text.trim().slice(0, 4)));
    if (nameMatch) score += 20;

    results.push({
      transactionId: tx.id,
      score,
      dayDiff: Math.round(dayDiff * 10) / 10,
      reason: nameMatch
        ? `金額相符 + 日期差 ${Math.round(dayDiff)} 天 + 店家名稱吻合`
        : `金額相符 + 日期差 ${Math.round(dayDiff)} 天`,
    });
  }

  return results.sort((a, b) => b.score - a.score);
}

export function formatEinvoiceNote(
  sellerName: string,
  items: ParsedEinvoiceItem[],
  invNum: string,
): string {
  if (items.length === 0) return `${sellerName} [${invNum}]`;
  const summary = items
    .slice(0, 5)
    .map((it) => (it.qty > 1 ? `${it.name}×${it.qty}` : it.name))
    .join("、");
  const suffix = items.length > 5 ? ` 等${items.length}項` : "";
  return `${sellerName}：${summary}${suffix} [${invNum}]`;
}
