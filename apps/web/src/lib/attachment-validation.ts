import path from "node:path";

export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10MB

export const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/pdf",
]);

export const ALLOWED_ATTACHMENT_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".heic",
  ".pdf",
]);

export type DetectedAttachmentKind = "pdf" | "png" | "jpeg" | "webp" | "heic";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);

/** Inspect raw file header magic bytes to prevent MIME/extension spoofing. */
export function detectFileKindByMagicBytes(buf: Buffer): DetectedAttachmentKind | null {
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

export function expectedKindForExt(ext: string): DetectedAttachmentKind | null {
  switch (ext.toLowerCase()) {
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

/** Strip directories and control/CRLF characters from uploaded filenames before persisting. */
export function sanitizeAttachmentFilename(rawName: string): string {
  const base = path.basename(rawName.replace(/\\/g, "/")).replace(/[\r\n\0]/g, "").trim();
  return base || "attachment";
}

export function validateAttachmentPayload(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): { ok: true; ext: string; sanitizedName: string; kind: DetectedAttachmentKind } | { ok: false; error: string } {
  const sanitizedName = sanitizeAttachmentFilename(params.filename);
  const size = params.buffer.byteLength;
  if (size <= 0) {
    return { ok: false, error: "檔案內容不可為空" };
  }
  if (size > MAX_ATTACHMENT_SIZE) {
    return {
      ok: false,
      error: `檔案過大 (${(size / (1024 * 1024)).toFixed(1)}MB)，單一檔案上限為 10MB`,
    };
  }

  const ext = path.extname(sanitizedName).toLowerCase();
  if (!ALLOWED_ATTACHMENT_EXTENSIONS.has(ext) || !ALLOWED_ATTACHMENT_MIME_TYPES.has(params.mimeType)) {
    return {
      ok: false,
      error: "不支援的檔案格式，僅允許上傳 JPG、PNG、WebP、HEIC 圖片或 PDF 文件",
    };
  }

  const detected = detectFileKindByMagicBytes(params.buffer);
  const expected = expectedKindForExt(ext);
  if (!detected || !expected || detected !== expected) {
    return {
      ok: false,
      error: "檔案內容格式與副檔名不符，請確認上傳的是有效的圖片或 PDF 文件",
    };
  }

  return { ok: true, ext, sanitizedName, kind: detected };
}
