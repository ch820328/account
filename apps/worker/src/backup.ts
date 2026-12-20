import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { createGzip } from "node:zlib";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { PassThrough } from "node:stream";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

export function isR2Configured(): boolean {
  return !!(
    process.env.R2_ACCESS_KEY_ID &&
    process.env.R2_SECRET_ACCESS_KEY &&
    process.env.R2_BUCKET &&
    (process.env.R2_ENDPOINT || process.env.R2_ACCOUNT_ID)
  );
}

function r2Endpoint(): string {
  if (process.env.R2_ENDPOINT) return process.env.R2_ENDPOINT;
  return `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
}

/**
 * Encrypts a buffer using AES-256-GCM with a key derived from the passphrase.
 *
 * Output format (all bytes concatenated):
 *   [16 bytes salt][12 bytes IV][N bytes ciphertext][16 bytes GCM auth tag]
 *
 * To decrypt manually:
 *   openssl enc -d -aes-256-gcm ... (or use Node.js crypto.createDecipheriv)
 */
export function encryptBuffer(buffer: Buffer, passphrase: string): Buffer {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  // Derive a 32-byte key from the passphrase using scrypt (memory-hard KDF)
  const key = scryptSync(passphrase, salt, 32);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, encrypted, authTag]);
}

/** Decrypts a buffer produced by `encryptBuffer`. */
export function decryptBuffer(payload: Buffer, passphrase: string): Buffer {
  if (payload.length < 16 + 12 + 16) {
    throw new Error("Encrypted payload is too short");
  }
  const salt = payload.subarray(0, 16);
  const iv = payload.subarray(16, 28);
  const authTag = payload.subarray(payload.length - 16);
  const ciphertext = payload.subarray(28, payload.length - 16);
  const key = scryptSync(passphrase, salt, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function createR2Client(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: r2Endpoint(),
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    },
  });
}

async function uploadBufferToR2(key: string, rawBuffer: Buffer): Promise<string> {
  const passphrase = process.env.BACKUP_ENCRYPT_PASSPHRASE;
  const uploadBuffer = passphrase ? encryptBuffer(rawBuffer, passphrase) : rawBuffer;
  const s3 = createR2Client();
  await s3.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET!,
      Key: key,
      Body: uploadBuffer,
      ContentType: passphrase ? "application/octet-stream" : "application/gzip",
    }),
  );
  return key;
}

/** Resolve attachment upload directory across Docker (`/app/uploads`) and local pnpm dev (`apps/web/uploads`). */
export async function resolveWorkerUploadDir(): Promise<string | null> {
  const candidates = [
    process.env.UPLOAD_DIR?.trim(),
    path.resolve(process.cwd(), "uploads"),
    path.resolve(process.cwd(), "../../apps/web/uploads"),
    path.resolve(process.cwd(), "apps/web/uploads"),
  ].filter((c): c is string => Boolean(c));

  for (const dir of candidates) {
    try {
      const stat = await fs.stat(dir);
      if (stat.isDirectory()) return dir;
    } catch {
      // try next candidate
    }
  }
  return null;
}

/** Pack all files in `dirPath` into a compressed `.tar.gz` Buffer; returns null when directory has no files. */
export async function archiveDirectoryToTarGzBuffer(dirPath: string): Promise<Buffer | null> {
  const entries = await fs.readdir(dirPath).catch(() => [] as string[]);
  const visible = entries.filter((name) => !name.startsWith("."));
  if (visible.length === 0) return null;

  const tar = spawn("tar", ["-czf", "-", "-C", dirPath, "."], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  const chunks: Buffer[] = [];
  let stderr = "";
  tar.stdout.on("data", (c) => chunks.push(Buffer.from(c)));
  tar.stderr.on("data", (d) => (stderr += d.toString()));

  await new Promise<void>((resolve, reject) => {
    tar.on("error", reject);
    tar.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`tar exited ${code}: ${stderr}`)),
    );
  });

  return Buffer.concat(chunks);
}

/**
 * Dump the Postgres database, gzip it, optionally encrypt it, and upload to
 * Cloudflare R2. Skips silently if R2 is not configured.
 *
 * Encryption:
 *   Set BACKUP_ENCRYPT_PASSPHRASE in .env to enable AES-256-GCM encryption.
 *   The backup file will have a .enc suffix when encrypted.
 *   Keep the passphrase safe — without it, the backup cannot be decrypted.
 *
 * Returns the R2 object key on success, null if R2 is not configured.
 */
export async function backupDatabaseToR2(stamp?: string): Promise<string | null> {
  if (!isR2Configured()) return null;

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL not set");

  const passphrase = process.env.BACKUP_ENCRYPT_PASSPHRASE;
  const effectiveStamp = stamp ?? new Date().toISOString().replace(/[:.]/g, "-");
  const ext = passphrase ? "sql.gz.enc" : "sql.gz";
  const key = `backups/accounting-${effectiveStamp}.${ext}`;

  const parsedDb = new URL(databaseUrl);
  const pgEnv = { ...process.env };
  if (parsedDb.password) {
    pgEnv.PGPASSWORD = decodeURIComponent(parsedDb.password);
  }
  const pgArgs = ["--no-owner", "--no-privileges"];
  if (parsedDb.hostname) pgArgs.push("-h", parsedDb.hostname);
  if (parsedDb.port) pgArgs.push("-p", parsedDb.port);
  if (parsedDb.username) pgArgs.push("-U", decodeURIComponent(parsedDb.username));
  const dbName = parsedDb.pathname.replace(/^\//, "");
  if (dbName) pgArgs.push("-d", decodeURIComponent(dbName));

  const dump = spawn("pg_dump", pgArgs, {
    stdio: ["ignore", "pipe", "pipe"],
    env: pgEnv,
  });

  const gzip = createGzip();
  const body = new PassThrough();
  dump.stdout.on("error", (err) => body.destroy(err));
  gzip.on("error", (err) => body.destroy(err));
  dump.stdout.pipe(gzip).pipe(body);

  let stderr = "";
  dump.stderr.on("data", (d) => (stderr += d.toString()));

  const dumpDone = new Promise<void>((resolve, reject) => {
    dump.on("error", reject);
    dump.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`pg_dump exited ${code}: ${stderr}`)),
    );
  });

  // Buffer the gzipped stream (personal DBs are small; avoids multipart setup).
  const chunks: Buffer[] = [];
  const collected = new Promise<Buffer>((resolve, reject) => {
    body.on("data", (c) => chunks.push(Buffer.from(c)));
    body.on("end", () => resolve(Buffer.concat(chunks)));
    body.on("error", reject);
  });

  const [, rawBuffer] = await Promise.all([dumpDone, collected]);
  return uploadBufferToR2(key, rawBuffer);
}

/**
 * Archive uploaded original attachment files (PDFs, receipts) into `.tar.gz`,
 * optionally encrypt with AES-256-GCM, and upload to Cloudflare R2 alongside the DB dump.
 */
export async function backupUploadsToR2(stamp?: string): Promise<string | null> {
  if (!isR2Configured()) return null;
  const uploadDir = await resolveWorkerUploadDir();
  if (!uploadDir) return null;

  const tarBuffer = await archiveDirectoryToTarGzBuffer(uploadDir);
  if (!tarBuffer) return null;

  const passphrase = process.env.BACKUP_ENCRYPT_PASSPHRASE;
  const effectiveStamp = stamp ?? new Date().toISOString().replace(/[:.]/g, "-");
  const ext = passphrase ? "tar.gz.enc" : "tar.gz";
  const key = `backups/uploads-${effectiveStamp}.${ext}`;
  return uploadBufferToR2(key, tarBuffer);
}
