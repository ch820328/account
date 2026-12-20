import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENT_SIZE,
  detectFileKindByMagicBytes,
  sanitizeAttachmentFilename,
  validateAttachmentPayload,
} from "@/lib/attachment-validation";

describe("attachment-validation (magic bytes & sanitization)", () => {
  const validPdfHeader = Buffer.concat([Buffer.from("%PDF-1.7\n1 0 obj"), Buffer.alloc(16)]);
  const validPngHeader = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(16),
  ]);
  const validJpegHeader = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
  const validWebpHeader = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(8)]);
  const validHeicHeader = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(8)]);

  it("detects valid PDF, PNG, JPEG, WebP, and HEIC signatures", () => {
    expect(detectFileKindByMagicBytes(validPdfHeader)).toBe("pdf");
    expect(detectFileKindByMagicBytes(validPngHeader)).toBe("png");
    expect(detectFileKindByMagicBytes(validJpegHeader)).toBe("jpeg");
    expect(detectFileKindByMagicBytes(validWebpHeader)).toBe("webp");
    expect(detectFileKindByMagicBytes(validHeicHeader)).toBe("heic");
  });

  it("rejects spoofed extensions, HTML payloads, oversized files, and empty buffers", () => {
    const htmlSpoof = Buffer.from("<!DOCTYPE html><script>alert(1)</script>");
    const resSpoof = validateAttachmentPayload({
      filename: "evil.pdf",
      mimeType: "application/pdf",
      buffer: htmlSpoof,
    });
    expect(resSpoof.ok).toBe(false);

    const pngAsPdf = validateAttachmentPayload({
      filename: "receipt.pdf",
      mimeType: "application/pdf",
      buffer: validPngHeader,
    });
    expect(pngAsPdf.ok).toBe(false);

    const empty = validateAttachmentPayload({
      filename: "empty.png",
      mimeType: "image/png",
      buffer: Buffer.alloc(0),
    });
    expect(empty.ok).toBe(false);

    const oversized = validateAttachmentPayload({
      filename: "huge.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(MAX_ATTACHMENT_SIZE + 1),
    });
    expect(oversized.ok).toBe(false);
  });

  it("sanitizes directory traversal and control characters in filenames", () => {
    expect(sanitizeAttachmentFilename("../../etc/passwd\r\n.pdf")).toBe("passwd.pdf");
    expect(sanitizeAttachmentFilename("C:\\Users\\test\\receipt.png")).toBe("receipt.png");

    const valid = validateAttachmentPayload({
      filename: "../statements/2026-12.pdf",
      mimeType: "application/pdf",
      buffer: validPdfHeader,
    });
    expect(valid).toEqual({
      ok: true,
      ext: ".pdf",
      sanitizedName: "2026-12.pdf",
      kind: "pdf",
    });
  });
});
