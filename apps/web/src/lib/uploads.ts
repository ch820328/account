import path from "node:path";

/**
 * Resolve the physical attachment upload directory consistently across dev & Docker standalone.
 * Honours `UPLOAD_DIR` env override when set; otherwise resolves `./uploads` from cwd.
 */
export function getUploadDir(): string {
  const configured = process.env.UPLOAD_DIR?.trim();
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), "uploads");
}
