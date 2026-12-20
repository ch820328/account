import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { archiveDirectoryToTarGzBuffer, decryptBuffer, encryptBuffer } from "./backup";
import { decodeBackupPayload, extractTarGzBufferToDirectory, selectLatestBackupKeys } from "./restore";

describe("worker backup AES-256-GCM encryption", () => {
  it("encrypts and decrypts payloads round-trip cleanly", () => {
    const plaintext = Buffer.from("-- PostgreSQL SQL dump sample\nSELECT 1;\n", "utf8");
    const passphrase = "correct-horse-battery-staple";

    const encrypted = encryptBuffer(plaintext, passphrase);
    assert.ok(encrypted.length > plaintext.length + 16 + 12 + 16 - 1);
    assert.notDeepEqual(encrypted, plaintext);

    const decrypted = decryptBuffer(encrypted, passphrase);
    assert.deepEqual(decrypted, plaintext);
  });

  it("rejects wrong passphrase or tampered ciphertext via GCM auth tag", () => {
    const plaintext = Buffer.from("sensitive-ledger-data", "utf8");
    const encrypted = encryptBuffer(plaintext, "secret-1");

    assert.throws(() => decryptBuffer(encrypted, "secret-2"));

    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    assert.throws(() => decryptBuffer(tampered, "secret-1"));
  });

  it("archives uploaded files into tar.gz and skips empty directories", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "acc-upload-test-"));
    try {
      const emptyArchive = await archiveDirectoryToTarGzBuffer(tmpDir);
      assert.equal(emptyArchive, null);

      await fs.writeFile(path.join(tmpDir, "payslip-2026-12.pdf"), "%PDF-1.7 sample");
      const tarGz = await archiveDirectoryToTarGzBuffer(tmpDir);
      assert.ok(tarGz && tarGz.length > 0);

      // Verify encrypted tar.gz round-trips and extracts intact file list & restores cleanly
      const encrypted = encryptBuffer(tarGz, "uploads-pass");
      const decrypted = decodeBackupPayload(encrypted, "backups/uploads-2026-12-20.tar.gz.enc", "uploads-pass");
      const outFile = path.join(os.tmpdir(), `acc-verify-${Date.now()}.tar.gz`);
      const restoreDir = await fs.mkdtemp(path.join(os.tmpdir(), "acc-restore-test-"));
      await fs.writeFile(outFile, decrypted);
      try {
        const listing = execFileSync("tar", ["-tzf", outFile], { encoding: "utf8" });
        assert.match(listing, /payslip-2026-12\.pdf/);
        await extractTarGzBufferToDirectory(decrypted, restoreDir);
        const restoredContent = await fs.readFile(path.join(restoreDir, "payslip-2026-12.pdf"), "utf8");
        assert.equal(restoredContent, "%PDF-1.7 sample");
      } finally {
        await fs.unlink(outFile).catch(() => {});
        await fs.rm(restoreDir, { recursive: true, force: true });
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("selects latest DB and uploads keys and validates encrypted payload requirements", () => {
    const { dbKey, uploadsKey } = selectLatestBackupKeys([
      { Key: "backups/accounting-2026-12-19.sql.gz.enc", LastModified: new Date("2026-12-19T03:00:00Z") },
      { Key: "backups/accounting-2026-12-20.sql.gz.enc", LastModified: new Date("2026-12-20T03:00:00Z") },
      { Key: "backups/uploads-2026-12-18.tar.gz.enc", LastModified: new Date("2026-12-18T03:00:00Z") },
      { Key: "backups/uploads-2026-12-20.tar.gz.enc", LastModified: new Date("2026-12-20T03:00:00Z") },
    ]);
    assert.equal(dbKey, "backups/accounting-2026-12-20.sql.gz.enc");
    assert.equal(uploadsKey, "backups/uploads-2026-12-20.tar.gz.enc");

    const raw = Buffer.from("plain-bytes");
    assert.deepEqual(decodeBackupPayload(raw, "backups/accounting.sql.gz"), raw);
    assert.throws(() => decodeBackupPayload(raw, "backups/accounting.sql.gz.enc"));
  });
});
