# 全帳本備份與 Staging 還原演練標準作業程序（SOP）

本文件對應 `T5-6` 與 `T8-4`，規範 `schemaVersion: 2` 全帳本 JSON 備份與 PostgreSQL 實體備份的定期還原演練流程。

## 1. 備份層級

| 層級 | 產出方式 | 涵蓋資料 | 建議頻率 |
| --- | --- | --- | --- |
| **L1 資料庫冷備份** | Worker `db-backup` 排程（每日 03:00） | PostgreSQL 全庫 `pg_dump` | 每日（保留 14 天） |
| **L2 應用層全帳本 JSON** | `/settings` →「匯出全帳本 JSON (`schemaVersion: 2`)」 | `transactions`, `accounts`, `categories`, `transactionSplits`, `annualBudgets`, `categoryBudgets`, `loanPaymentSchedules`, `einvoices`, `monthConfirmations`, `rsuGrants`, `taxEstimates` | 每月月結鎖帳後 |

## 2. 季度 Staging 還原演練步驟

1. **準備隔離資料庫**：建立乾淨的 staging PostgreSQL schema（不可指向正式庫）。
2. **執行還原**：
   - L1：`pg_restore --clean --if-exists -d "$STAGING_DATABASE_URL" backup.dump`
   - L2：驗證 JSON `schemaVersion === 2`，確認 11 張核心資料表陣列筆數均非零。
3. **執行帳務恆等式驗算**：
   - 呼叫 `/api/health` 確認 `status: "ok"` 且 `staleJobs` / `failedJobs` 為空。
   - 抽驗最近 3 個已鎖帳月份：確認期初淨值 + 本期淨儲蓄（含代墊 AR）+ 未實現投資與匯兌損益與期末淨值一致。
   - 驗證已鎖帳月份呼叫 `transactions.create / update / delete / restore` 均回傳 `PRECONDITION_FAILED`。
4. **紀錄演練結果**：記錄 RTO（還原耗時）、RPO（資料落差）與異常項目。
