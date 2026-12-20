# Home Accounting

自託管的個人財務與記帳系統。整合收支記帳、台灣多家銀行／信用卡對帳單匯入、自動分類規則與拆帳、年度預算與固定開銷、GSU 歸屬與綜所稅試算、儲蓄罐與 10 年 FIRE 壓力測試、持股與多幣別淨資產追蹤，所有資料完全保存在你自己的機器上。

- **技術棧**：TypeScript 全端 monorepo（pnpm + Turborepo）、Next.js App Router（UI + tRPC v11 + Better Auth 同源）、PostgreSQL + Drizzle ORM、背景 worker 跑 `node-cron`。
- **金額精確度**：一律以 `bigint` 最小單位（minor units）儲存，徹底避免浮點誤差；跨幣別支援歷史匯率快照換算。
- **對外部署**：Docker Compose + Cloudflare Tunnel（VM 不需對外開任何 port）。

## 系統架構與資金流向圖

```mermaid
flowchart LR
  subgraph Income["1. 三池收入來源 (依發薪日切分週期)"]
    SAL["月薪實拿 (25日發薪)"]
    BON["年度獎金 (3月)"]
    GSU["GSU / RSU 歸屬"]
  end

  subgraph Budget["2. 雙層預算引擎 (@acc/core)"]
    AB["annual_budgets - 固定開銷 / 水電 / 保費 / 稅務"]
    CB["category_budgets - 各大類年度天花板"]
    LN["loan_payment_schedules - 房貸攤還與寬限期"]
  end

  subgraph Execution["3. 實體支付與對帳驗證"]
    BANK["銀行活存 / 直扣轉帳"]
    CARD["信用卡未出帳與結帳對帳"]
    CASH["現金 / 個人零用金"]
    EINV["電子發票載具 CSV 自動核銷"]
    ATT["單據 PDF / 月度總整理清單"]
  end

  SAL --> CB
  BON --> AB
  GSU --> AB
  AB --> CB
  LN --> AB
  CB --> BANK
  CB --> CARD
  CB --> CASH
  CARD --> EINV
  BANK --> ATT
```

## 專案結構

```text
apps/
  web/       Next.js：前端介面 + tRPC API + Better Auth + PWA + Quick-Entry REST API
  worker/    node-cron：更新匯率／股價、產生定期排程、淨資產快照、每日財務雷達、每晚 R2 備份
packages/
  money/     bigint 金額運算（加減／換算／格式化）與單元測試
  db/        Drizzle schema、client、migrations、seed
  core/      共用業務邏輯（發薪日週期、銀行/載具解析、三池大類分配、GSU／貸款／稅務／壓力測試、財務雷達）
```

所有設定集中在 `.env`（參考 `.env.example`），port 與執行參數皆由 `.env` 控制。

## 快速啟動（Docker）

需求：Docker。

```bash
cp .env.example .env   # 首次啟動前調整 port、密碼與 secret
./run.sh               # 啟動整組 Docker（db + web + worker + migrate + admin）
```

瀏覽器開啟 `http://localhost:${WEB_PORT}` 即可使用。

```bash
./run.sh down      # 停止服務
./run.sh restart   # 重啟服務
./run.sh logs      # 查看日誌
./run.sh ps        # 檢視容器狀態
```

## 本機開發

需求：Node.js 22+、pnpm 11+、PostgreSQL（可用 Docker 啟動）。

```bash
pnpm install
docker compose up -d db
pnpm --filter @acc/db push
pnpm dev
```

### 測試與型別檢查

```bash
pnpm typecheck                  # 全 monorepo TypeScript 檢查
pnpm lint                       # ESLint 靜態與 React Hooks 檢查
pnpm test                       # 單元測試 + 隔離式資料庫整合測試 + Worker 加密測試
pnpm --filter @acc/web build    # Next.js 正式建置驗證
```

## 部署到 VM（Docker Compose + Cloudflare Tunnel）

```bash
git clone <repo> && cd home-accounting
cp .env.example .env
# 設定 POSTGRES_PASSWORD、BETTER_AUTH_SECRET，
# 並將 BETTER_AUTH_URL / NEXT_PUBLIC_APP_URL 設為你的網域（例如 https://finance.yourdomain.com）
docker compose -f docker-compose.prod.yml up -d --build
```

### Cloudflare Tunnel（免開 port）

```bash
cloudflared tunnel login
cloudflared tunnel create accounting
# 在 Cloudflare 設定 public hostname 指向 http://localhost:3000
cloudflared tunnel run accounting
```

### 自動備份（Cloudflare R2）

於 `.env` 填入 `R2_*` 後，`worker` 會依 `BACKUP_CRON`（預設每天 03:00）自動執行 `pg_dump` 並將已上傳單據目錄（`UPLOAD_DIR`）打包為 `.tar.gz`，以 AES-256-GCM 加密後一併上傳至 Cloudflare R2。

```bash
pnpm --filter @acc/worker restore -- --list      # 查看 R2 備份清單
pnpm --filter @acc/worker restore                 # Dry-run 下載、解密並驗證 DB 與單據壓縮檔完整性
pnpm --filter @acc/worker restore -- --apply     # 實際從 R2 最新備份還原 DB 與單據檔案
```

> 建議在 Cloudflare R2 Bucket 設定 Object Lifecycle Rule（例如 `backups/` 前綴超過 60–90 天自動過期刪除），即可自動控制備份儲存空間。

## 主要環境變數

| 變數 | 說明 |
| --- | --- |
| `COMPOSE_PROJECT_NAME` | Docker Compose 專案名稱 |
| `TZ` | Worker 排程時區（如 `Asia/Taipei`） |
| `POSTGRES_USER` / `PASSWORD` / `DB` | PostgreSQL 帳密與資料庫名 |
| `DB_PORT` | PostgreSQL 對外 port |
| `DATABASE_URL` | 資料庫連線字串 |
| `WEB_PORT` / `WEB_INTERNAL_PORT` | 網站對外／容器內 port |
| `BETTER_AUTH_SECRET` | Better Auth 簽章密鑰（`openssl rand -base64 32`） |
| `BETTER_AUTH_URL` / `NEXT_PUBLIC_APP_URL` | 對外網址 |
| `SESSION_EXPIRES_DAYS` | 登入 session 有效天數（預設 `30`，滑動續期） |
| `SESSION_UPDATE_MINUTES` | 操作後重新延長 session 的間隔分鐘（預設 `15`） |
| `APP_BASE_CURRENCY` | 報表基準幣別（預設 `TWD`） |
| `ALERT_WEBHOOK_URL` | 每日財務雷達通知 Webhook（Discord / Slack） |
| `R2_*` / `BACKUP_CRON` | Cloudflare R2 自動備份設定 |

## 核心功能

- **儀表板與現金流**：待確認固定開銷一鍵核銷、已發生／預期／非預定開銷即時追蹤、三池累積 Sankey 現金流與大類預算對照；支援可設定**發薪結算日**（`paydayDay`，預設 25 號），自 2026-12（`11/25～12/24`）起全站報表與預算皆依發薪日切分月度週期。
- **載具與單據總整理（`/einvoices`）**：支援財政部電子發票載具 CSV 匯入、多檔去重、自動比對刷卡消費紀錄，並提供**按自然月與檔案內最後紀錄日期**盤點的「月度單據總整理」與「帳單／薪資單／GSU PDF 附件庫」。
- **多銀行帳單與交易管理**：支援中信／富邦／國泰／玉山／台新／永豐 CSV／TXT 帳單匯入與去重（含解鎖加密 PDF 腳本）、自動分類規則引擎、個人零用金明細（`/allowance`）、單筆拆帳、軟刪除與回收桶還原。
- **年度預算與財務規劃**：年度固定開銷矩陣、水電瓦斯按日均攤並事後校準、月薪／獎金／GSU 三池預算調撥、台灣綜所稅試算（`/tax`）、專款儲蓄罐（Sinking Funds）、10 年壓力測試與 FIRE 模擬。
- **薪酬、GSU 與借貸**：薪資單結構、GSU 授予與歸屬期程（含 Refresh 模擬）、房貸本息／寬限期／提前還本試算與利息報表、民間借貸追蹤。
- **淨資產與投資**：多幣別帳戶餘額、持股與 GSU 集中度警示、目標配置再平衡試算、定期定額（DCA）排程與歷史淨資產走勢。
- **月度對帳與稽核**：單月對帳鎖定保護、疑似重複記帳查帳、單據 PDF／圖片上傳與 magic bytes 安全檢核。
- **行動端與快捷記帳**：支援 PWA 安裝，並提供個人 API Token（SHA-256 雜湊儲存）供 iOS 捷徑呼叫 `POST /api/quick-entry` 快速記帳（含速率限制與 `Idempotency-Key` 防重複重試）。

## 背景排程（Worker）

| 工作 | 時間 | 說明 |
| --- | --- | --- |
| `recurring-generate` | 每日 00:10 | 產生到期定期／薪資／GSU／貸款／定投排程交易 |
| `db-backup` | `BACKUP_CRON`（預設 03:00） | `pg_dump` + 附件原檔打包並以 AES-256-GCM 加密上傳至 Cloudflare R2 |
| `fx-refresh` | 每日 06:00 | 更新最新多幣別匯率 |
| `financial-radar` | 每日 09:00 | 掃描帳單、預算警戒、訂閱變動與 GSU 歸屬並推送通知 |
| `price-refresh` | 平日 18:00 | 更新台股（TWSE）與美股（Stooq）收盤價 |
| `net-worth-snapshot` | 每週日 23:59 | 寫入週度淨資產快照 |
