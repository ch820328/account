import {
  accounts,
  apiTokens,
  categories,
  categorizationRules,
  db,
  transactions,
} from "@acc/db";
import { guessCategoryFromMerchant, matchCategorizationRule } from "@acc/core";
import { fromDecimal } from "@acc/money";
import { createHash } from "crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  checkQuickEntryRateLimit,
  getIdempotentReceipt,
  saveIdempotentReceipt,
  type QuickEntryReceipt,
} from "@/lib/quick-entry-guard";

const quickEntrySchema = z.object({
  amount: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d+)?$/)]),
  note: z.string().max(200).optional(),
  type: z.enum(["expense", "income"]).default("expense"),
  accountId: z.string().uuid().optional(),
  accountName: z.string().max(80).optional(),
  categoryId: z.string().uuid().optional(),
  categoryName: z.string().max(80).optional(),
  currency: z.string().length(3).optional(),
  occurredAt: z.string().optional(),
  idempotencyKey: z.string().max(128).optional(),
});

/**
 * POST /api/quick-entry
 * Personal Access Token authenticated REST endpoint for iOS Shortcuts / Apple Pay automations.
 * Header: Authorization: Bearer acc_<token>
 */
export async function POST(req: Request) {
  const authHeader = req.headers.get("authorization") ?? "";
  const rawToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!rawToken) {
    return NextResponse.json({ error: "缺少 Authorization: Bearer <token>" }, { status: 401 });
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  const [tokenRow] = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
    .limit(1);

  if (!tokenRow) {
    return NextResponse.json({ error: "無效或已撤銷的 API Token" }, { status: 401 });
  }

  const ttlDays = Math.max(1, Number(process.env.API_TOKEN_TTL_DAYS ?? 365) || 365);
  const expiresAtMs = new Date(tokenRow.createdAt).getTime() + ttlDays * 24 * 60 * 60 * 1000;
  if (Date.now() > expiresAtMs) {
    return NextResponse.json({ error: "API Token 已超過有效期限，請於設定頁重新建立" }, { status: 401 });
  }

  const rateCheck = checkQuickEntryRateLimit(tokenHash);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      { error: "請求過於頻繁，請稍後再試" },
      { status: 429, headers: { "Retry-After": String(rateCheck.retryAfterSec) } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON 格式錯誤" }, { status: 400 });
  }

  const parsed = quickEntrySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "參數驗證失敗", issues: parsed.error.issues }, { status: 400 });
  }

  const input = parsed.data;
  const userId = tokenRow.userId;
  const rawIdempKey = (req.headers.get("idempotency-key") || input.idempotencyKey || "").trim();
  const idempCompositeKey = rawIdempKey ? `${tokenHash}:${rawIdempKey}` : null;

  if (idempCompositeKey) {
    const cached = getIdempotentReceipt(idempCompositeKey);
    if (cached) {
      return NextResponse.json(cached);
    }
  }

  const [userAccounts, userCats, userRules] = await Promise.all([
    db
      .select()
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.archived, false))),
    db.select().from(categories).where(eq(categories.userId, userId)),
    db
      .select()
      .from(categorizationRules)
      .where(and(eq(categorizationRules.userId, userId), eq(categorizationRules.enabled, true)))
      .orderBy(asc(categorizationRules.priority)),
  ]);

  let acct =
    (input.accountId && userAccounts.find((a) => a.id === input.accountId)) ||
    (input.accountName &&
      userAccounts.find((a) => a.name.toLowerCase().includes(input.accountName!.toLowerCase()))) ||
    userAccounts.find((a) => a.type === "credit") ||
    userAccounts.find((a) => a.type === "cash" || a.type === "bank") ||
    userAccounts[0];

  if (!acct) {
    return NextResponse.json({ error: "找不到可用帳戶" }, { status: 400 });
  }

  const noteText = input.note?.trim() ?? "";
  let categoryId: string | null = null;
  let finalNote = noteText;

  if (input.categoryId && userCats.some((c) => c.id === input.categoryId)) {
    categoryId = input.categoryId;
  } else if (input.categoryName) {
    const matchedCat = userCats.find((c) =>
      c.name.toLowerCase().includes(input.categoryName!.toLowerCase()),
    );
    categoryId = matchedCat?.id ?? null;
  }

  if (!categoryId && noteText) {
    const ruleHit = matchCategorizationRule(noteText, userRules);
    if (ruleHit) {
      categoryId = ruleHit.categoryId;
      if (ruleHit.noteOverride) finalNote = ruleHit.noteOverride;
    } else {
      categoryId = guessCategoryFromMerchant(noteText, userCats);
    }
  }

  const currency = (input.currency || acct.currency || "TWD").toUpperCase();
  const amountMinor = fromDecimal(String(input.amount), currency).amount;
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();

  const [created] = await db
    .insert(transactions)
    .values({
      userId,
      accountId: acct.id,
      categoryId,
      type: input.type,
      amountMinor,
      currency,
      occurredAt: isNaN(occurredAt.getTime()) ? new Date() : occurredAt,
      note: finalNote || null,
      source: "quick_api",
    })
    .returning();

  await db
    .update(apiTokens)
    .set({ lastUsedAt: new Date() })
    .where(eq(apiTokens.id, tokenRow.id));

  const catName = userCats.find((c) => c.id === categoryId)?.name ?? null;
  const receipt: QuickEntryReceipt = {
    ok: true,
    id: created!.id,
    accountName: acct.name,
    categoryName: catName,
    amountMinor: created!.amountMinor.toString(),
    currency,
  };
  if (idempCompositeKey) {
    saveIdempotentReceipt(idempCompositeKey, receipt);
  }
  return NextResponse.json(receipt);
}
