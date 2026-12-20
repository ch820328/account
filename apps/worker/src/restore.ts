import "dotenv/config";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { GetObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import {
  createR2Client,
  decryptBuffer,
  isR2Configured,
  resolveWorkerUploadDir,
} from "./backup";

export interface BackupObjectEntry {
  Key?: string;
  LastModified?: Date;
  Size?: number;
}

export function selectLatestBackupKeys(objects: BackupObjectEntry[]): {
  dbKey: string | null;
  uploadsKey: string | null;
} {
  const sorted = [...objects]
    .filter((o): o is BackupObjectEntry & { Key: string } => Boolean(o.Key))
    .sort((a, b) => {
      const ta = a.LastModified ? a.LastModified.getTime() : 0;
      const tb = b.LastModified ? b.LastModified.getTime() : 0;
      if (tb !== ta) return tb - ta;
      return b.Key.localeCompare(a.Key);
    });

  const dbKey =
    sorted.find((o) => /^backups\/accounting-.*\.sql\.gz(\.enc)?$/.test(o.Key))?.Key ?? null;
  const uploadsKey =
    sorted.find((o) => /^backups\/uploads-.*\.tar\.gz(\.enc)?$/.test(o.Key))?.Key ?? null;

  return { dbKey, uploadsKey };
}

export function decodeBackupPayload(
  payload: Buffer,
  key: string,
  passphrase?: string,
): Buffer {
  if (!key.endsWith(".enc")) return payload;
  if (!passphrase) {
    throw new Error(`Backup "${key}" is encrypted (.enc), but BACKUP_ENCRYPT_PASSPHRASE is not set`);
  }
  return decryptBuffer(payload, passphrase);
}

export async function extractTarGzBufferToDirectory(
  tarBuffer: Buffer,
  targetDir: string,
): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  const tar = spawn("tar", ["-xzf", "-", "-C", targetDir], {
    stdio: ["pipe", "ignore", "pipe"],
  });

  let stderr = "";
  tar.stderr.on("data", (d) => (stderr += d.toString()));

  const exitPromise = new Promise<void>((resolve, reject) => {
    tar.on("error", reject);
    tar.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`tar extract exited ${code}: ${stderr}`)),
    );
  });

  tar.stdin.write(tarBuffer);
  tar.stdin.end();
  await exitPromise;
}

export async function verifyTarGzBuffer(tarBuffer: Buffer): Promise<string[]> {
  const tar = spawn("tar", ["-tzf", "-"], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  tar.stdout.on("data", (d) => (stdout += d.toString()));
  tar.stderr.on("data", (d) => (stderr += d.toString()));

  const exitPromise = new Promise<void>((resolve, reject) => {
    tar.on("error", reject);
    tar.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`tar verify exited ${code}: ${stderr}`)),
    );
  });

  tar.stdin.write(tarBuffer);
  tar.stdin.end();
  await exitPromise;

  return stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

export async function restoreSqlGzToDatabase(
  sqlGzBuffer: Buffer,
  databaseUrl: string,
): Promise<void> {
  const sqlBuffer = gunzipSync(sqlGzBuffer);
  const parsedDb = new URL(databaseUrl);
  const pgEnv = { ...process.env };
  if (parsedDb.password) {
    pgEnv.PGPASSWORD = decodeURIComponent(parsedDb.password);
  }
  const pgArgs = ["--set", "ON_ERROR_STOP=1"];
  if (parsedDb.hostname) pgArgs.push("-h", parsedDb.hostname);
  if (parsedDb.port) pgArgs.push("-p", parsedDb.port);
  if (parsedDb.username) pgArgs.push("-U", decodeURIComponent(parsedDb.username));
  const dbName = parsedDb.pathname.replace(/^\//, "");
  if (dbName) pgArgs.push("-d", decodeURIComponent(dbName));

  const psql = spawn("psql", pgArgs, {
    stdio: ["pipe", "pipe", "pipe"],
    env: pgEnv,
  });

  let stderr = "";
  psql.stderr.on("data", (d) => (stderr += d.toString()));

  const exitPromise = new Promise<void>((resolve, reject) => {
    psql.on("error", reject);
    psql.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`psql exited ${code}: ${stderr}`)),
    );
  });

  psql.stdin.write(sqlBuffer);
  psql.stdin.end();
  await exitPromise;
}

async function downloadR2Key(key: string): Promise<Buffer> {
  const s3 = createR2Client();
  const res = await s3.send(
    new GetObjectCommand({
      Bucket: process.env.R2_BUCKET!,
      Key: key,
    }),
  );
  if (!res.Body) {
    throw new Error(`Empty response body for key "${key}"`);
  }
  const bytes = await res.Body.transformToByteArray();
  return Buffer.from(bytes);
}

async function listR2Backups(): Promise<BackupObjectEntry[]> {
  const s3 = createR2Client();
  const res = await s3.send(
    new ListObjectsV2Command({
      Bucket: process.env.R2_BUCKET!,
      Prefix: "backups/",
    }),
  );
  return res.Contents ?? [];
}

async function runCli() {
  const args = process.argv.slice(2);
  const listOnly = args.includes("--list");
  const apply = args.includes("--apply");
  const onlyIdx = args.indexOf("--only");
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : undefined;
  const restoreDb = !only || only === "db";
  const restoreUploads = !only || only === "uploads";

  if (!isR2Configured()) {
    console.error("[restore] R2 is not configured (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET / R2_ENDPOINT).");
    process.exit(1);
  }

  const objects = await listR2Backups();
  if (listOnly) {
    const sorted = [...objects].sort(
      (a, b) => (b.LastModified?.getTime() ?? 0) - (a.LastModified?.getTime() ?? 0),
    );
    console.log(`[restore] Found ${sorted.length} object(s) in R2 backups/:`);
    for (const obj of sorted.slice(0, 20)) {
      console.log(`  - ${obj.Key} (${obj.Size ?? 0} bytes, ${obj.LastModified?.toISOString() ?? "unknown"})`);
    }
    return;
  }

  const { dbKey, uploadsKey } = selectLatestBackupKeys(objects);
  const passphrase = process.env.BACKUP_ENCRYPT_PASSPHRASE;
  console.log(`[restore] Mode: ${apply ? "APPLY (LIVE RESTORE)" : "DRY-RUN (decrypt + verify only)"}`);

  if (restoreDb) {
    if (!dbKey) {
      console.log("[restore] No DB backup found in R2.");
    } else {
      console.log(`[restore] Downloading DB backup: ${dbKey}`);
      const raw = await downloadR2Key(dbKey);
      const gz = decodeBackupPayload(raw, dbKey, passphrase);
      const sql = gunzipSync(gz);
      console.log(`[restore] Verified DB payload (${sql.byteLength} bytes SQL).`);
      if (apply) {
        const dbUrl = process.env.DATABASE_URL;
        if (!dbUrl) throw new Error("DATABASE_URL is not set");
        await restoreSqlGzToDatabase(gz, dbUrl);
        console.log("[restore] DB restore completed.");
      }
    }
  }

  if (restoreUploads) {
    if (!uploadsKey) {
      console.log("[restore] No uploads archive found in R2.");
    } else {
      console.log(`[restore] Downloading uploads archive: ${uploadsKey}`);
      const raw = await downloadR2Key(uploadsKey);
      const tarGz = decodeBackupPayload(raw, uploadsKey, passphrase);
      const entries = await verifyTarGzBuffer(tarGz);
      console.log(`[restore] Verified uploads archive (${entries.length} entries).`);
      if (apply) {
        const targetDir =
          (await resolveWorkerUploadDir()) ??
          path.resolve(process.cwd(), "apps/web/uploads");
        await extractTarGzBufferToDirectory(tarGz, targetDir);
        console.log(`[restore] Uploads extracted to ${targetDir}.`);
      }
    }
  }

  if (!apply) {
    console.log("[restore] Dry-run complete. Re-run with --apply to write DB and attachment files.");
  }
}

const invokedPath = process.argv[1];
if (invokedPath && path.basename(invokedPath).startsWith("restore.")) {
  runCli().catch((err) => {
    console.error("[restore] Failed:", err);
    process.exit(1);
  });
}
