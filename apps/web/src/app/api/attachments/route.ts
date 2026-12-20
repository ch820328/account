import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { headers } from "next/headers";
import { db, attachments, transactions } from "@acc/db";
import { and, eq, isNull } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { validateAttachmentPayload } from "@/lib/attachment-validation";
import { getUploadDir } from "@/lib/uploads";

const UPLOAD_DIR = getUploadDir();

export async function POST(req: NextRequest) {
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (!session?.user) {
      return NextResponse.json({ error: "未授權" }, { status: 401 });
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const rawTxId = formData.get("transactionId");
    const transactionId = typeof rawTxId === "string" && rawTxId.trim() ? rawTxId.trim() : null;
    const note = (formData.get("note") as string) || null;

    if (!file) {
      return NextResponse.json({ error: "未提供檔案" }, { status: 400 });
    }

    // 1. Verify transaction ownership when attaching to a transaction (prevent IDOR)
    if (transactionId) {
      const [ownedTx] = await db
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.id, transactionId),
            eq(transactions.userId, session.user.id),
            isNull(transactions.deletedAt),
          ),
        )
        .limit(1);

      if (!ownedTx) {
        return NextResponse.json(
          { error: "找不到指定的交易紀錄或無權限附掛此單據" },
          { status: 403 },
        );
      }
    }

    // 2. Validate size, extension, MIME, magic bytes & filename sanitization
    const buffer = Buffer.from(await file.arrayBuffer());
    const validation = validateAttachmentPayload({
      filename: file.name,
      mimeType: file.type,
      buffer,
    });
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    // Ensure uploads directory exists
    await fs.mkdir(UPLOAD_DIR, { recursive: true });

    // Generate safe unique filename
    const uniqueId = crypto.randomUUID();
    const safeStorageName = `${uniqueId}${validation.ext}`;
    const storagePath = path.join(UPLOAD_DIR, safeStorageName);

    await fs.writeFile(storagePath, buffer);

    const [record] = await db
      .insert(attachments)
      .values({
        userId: session.user.id,
        transactionId,
        filename: validation.sanitizedName,
        fileKey: safeStorageName,
        contentType: file.type || "application/octet-stream",
        sizeBytes: buffer.byteLength,
        note: note || null,
      })
      .returning();

    return NextResponse.json({ success: true, attachment: record });
  } catch (error: unknown) {
    console.error("Upload error:", error);
    const message = error instanceof Error ? error.message : "上傳失敗";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
