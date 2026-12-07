import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/server/auth";
import { headers } from "next/headers";
import { db, attachments, transactions } from "@acc/db";
import { and, eq, isNull } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/pdf",
]);
const ALLOWED_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".pdf"]);

type DetectedKind = "pdf" | "png" | "jpeg" | "webp" | "heic";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);

/** Inspect raw file header magic bytes to prevent MIME/extension spoofing. */
function detectFileKindByMagicBytes(buf: Buffer): DetectedKind | null {
  if (buf.length < 12) return null;

  // PDF: %PDF-
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    return "pdf";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpeg";
  }
  // WebP: RIFF....WEBP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return "webp";
  }
  // HEIC / ISO BMFF: ....ftyp<brand>
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (HEIC_BRANDS.has(brand)) return "heic";
  }

  return null;
}

function expectedKindForExt(ext: string): DetectedKind | null {
  switch (ext) {
    case ".pdf":
      return "pdf";
    case ".png":
      return "png";
    case ".jpg":
    case ".jpeg":
      return "jpeg";
    case ".webp":
      return "webp";
    case ".heic":
      return "heic";
    default:
      return null;
  }
}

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

    // 2. File Size Validation (Max 10MB)
    if (file.size <= 0) {
      return NextResponse.json({ error: "檔案內容不可為空" }, { status: 400 });
    }
    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: `檔案過大 (${(file.size / (1024 * 1024)).toFixed(1)}MB)，單一檔案上限為 10MB` },
        { status: 400 },
      );
    }

    // 3. File Type & Extension Validation
    const ext = path.extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: "不支援的檔案格式，僅允許上傳 JPG、PNG、WebP、HEIC 圖片或 PDF 文件" },
        { status: 400 },
      );
    }

    // 4. Magic Bytes Signature Verification (prevent spoofed extensions / MIME types)
    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectFileKindByMagicBytes(buffer);
    const expected = expectedKindForExt(ext);
    if (!detected || !expected || detected !== expected) {
      return NextResponse.json(
        { error: "檔案內容格式與副檔名不符，請確認上傳的是有效的圖片或 PDF 文件" },
        { status: 400 },
      );
    }

    // Ensure uploads directory exists
    await fs.mkdir(UPLOAD_DIR, { recursive: true });

    // Generate safe unique filename
    const uniqueId = crypto.randomUUID();
    const safeStorageName = `${uniqueId}${ext}`;
    const storagePath = path.join(UPLOAD_DIR, safeStorageName);

    await fs.writeFile(storagePath, buffer);

    const [record] = await db
      .insert(attachments)
      .values({
        userId: session.user.id,
        transactionId,
        filename: file.name,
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
