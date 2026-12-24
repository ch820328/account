# account.sepancorp.com 深度審查修復清單（逐條追蹤）

> **來源**：`account.sepancorp.com 全站與預算頁深度審查報告`（Generated: `2026-12-24 12:08:04 CST`）  
> **目標**：依五大專業角色審查結果與相依性門控（`T1` → `T8`）逐條修復，讓專案總分從 **`57 / 100`（等第 C）** 提升至 **`83–88 / 100`**。

---

## 總覽與評分基準

| 評估維度 | 原始分數 | 權重 | 核心扣分摘要 |
| --- | :---: | :---: | --- |
| **五角色專案總評分** | **57 / 100** | 100% | 等第 C（產品 PMF 84，工程與帳務待加固） |
| 目標頁 `/budgets?tab=categories` | **61 / 100** | — | 119 KB 單包・426 行內 style・2 項 P0 |
| Financial Specialist（財務／薪稅／GSU／FIRE） | **68 / 100** | 20% | 緊跟 2026 稅改，但 FIRE/AMT/股利/二代健保/房貸調息有缺口 |
| Project Leader（專案治理／策略／維運） | **62 / 100** | 20% | 公開 JS 外洩個人資料與 DB Schema、排程滯後 83h、缺 CI 防線 |
| UI / UX Designer（視覺／體驗／響應式／無障礙） | **55 / 100** | 20% | 641–868px 導覽黑洞、AA 對比失敗、0 條 `:focus-visible`、缺 `h1` |
| Senior Web Developer（前端架構／效能／資安） | **52 / 100** | 20% | 純 CSR 守衛＋1 年快取、Drizzle 洩入前端、6–11x 重複打包、70% 缺 `onError` |
| Accounting Specialist（會計記帳／多幣別／對帳） | **50 / 100** | 20% | 寫死卡費/月薪、`/100` 零小數幣別錯帳、覆寫期初、4 軌截帳未橋接 |

---

## 修復總進度（T1–T8 相依性門控）

| 任務包 | 優先級 | 前置相依 | 負責角色 | 修復摘要 | 狀態 |
| --- | :---: | --- | --- | --- | :---: |
| **T1** | `P0` | 無 | Project Lead + Web Dev + Accounting | 清除公開 JS 個人真實帳單/月薪/雇主字串、切離 Drizzle Schema 與建立 Middleware 守衛 | [x] |
| **T2** | `P0` | 無 | UI/UX Designer + Web Dev | 修補 641–868px 導覽黑洞、WCAG AA 對比、全域 `:focus-visible` 與缺 `h1` 頁面 | [x] |
| **T3** | `P0` | 無 | Accounting + Web Dev | 修復 `/budgets?tab=categories` 切年汙染、JPY/KRW 100 倍錯帳與期初覆寫漏洞 | [x] |
| **T4** | `P1` | 需先完成 `T3` | Financial Specialist | 重構 FIRE 壓力測試、房貸調息重算、RSU 再平衡與台灣股利/AMT/二代健保 | [x] |
| **T5** | `P1` | 需先完成 `T1`、`T3` | Accounting Specialist | 落實伺服器端鎖帳、雙軌截帳橋接、取消 500 筆截斷與代墊 AR 勾稽 | [ ] |
| **T6** | `P1` | 需先完成 `T1` | Senior Web Developer | 安裝全域 `MutationCache.onError`、消除 11x 模組重複打包與拆分三大巨石檔 | [ ] |
| **T7** | `P1` | 需先完成 `T2`、`T3` | UI/UX + Web Dev | 修補 `BudgetModal` 洗表單/NaN/缺付款池、共用焦點鎖定 Modal 與除 emoji 遺毒 | [ ] |
| **T8** | `P2` | 需先完成 `T2`、`T6`、`T7` | Project Lead + UI/UX + Web Dev | 收斂 CSS Token/雙系統、補齊 iOS PWA 圖示、正名路由並建置自動化 CI 護欄 | [ ] |

---

## T1 · P0｜資安、個人隱私清除、切離 Drizzle Schema 與 Middleware 守衛

> **無前置相依，建議最優先立即止血（72 小時內）。對應警報：`P0-1`、`P0-2`**

- [x] **`T1-1` [P0-1] 清除對帳彈窗寫死的 9 月個人真實卡費與分期明細**
  - 取證位置：`dyn__6746.js:1425-1487`（`/reports` 對帳彈窗）
  - 問題：公開靜態 JS 硬編碼中信 `$77,036`、富邦 `$30,354`、富邦人壽保費 `$29,067`、電話費 `$1,287`、冰箱／升降書桌／寬頻分期與 9 月結清金額 `-$12,740`，導致個資外洩且每月彈窗永遠顯示凍結的 9 月舊數字。
  - 修復方向：移除全部寫死文字與金額，改由真實資料庫查詢動態呈現。
- [x] **`T1-2` [P0-1] 清除報表硬編碼常態月薪 `$170,200` 回退值**
  - 取證位置：`dyn__7193.js:110, 561`（`/reports`）
  - 問題：在無收入月份硬塞 `(依常態月薪 $170,200)`，外洩真實月薪且造假結餘與儲蓄率。
  - 修復方向：移除寫死回退金額；無收入月份應據實顯示 `$0` 或從使用者設定／資料庫動態讀取。
- [x] **`T1-3` [P0-1] 清除其餘公開 JS 個人識別資訊、雇主資訊與系統設定名稱（共 7 處）**
  - [x] `chunks__app__login__page:88`：移除帳號輸入框 `placeholder="sepan"`，改為通用提示（如「請輸入帳號」）。
  - [x] `chunks__app__payroll__page:788, 811`、`dyn__7998:3529`、`dyn__9369:709`：移除 `"Google SWE"` 寫死文案。
  - [x] `dyn__7489:177, 466, 586`、`dyn__7998:3444`、`dyn__2562:233`：移除 `"GOOG"`、`"Google 38/32/20/10"` 等雇主／股權寫死範例。
  - [x] `chunks__app__page:2106`：移除 fallback 入職日 `"2026-07-20"`，改由資料庫設定讀取。
  - [x] `chunks__app__settings__page:395`：移除前端揭露伺服器環境變數名稱 `"ALERT_WEBHOOK_URL"`。
  - [x] `chunks__2946:763-770`：移除寫死家庭稅務預設值（`dependentsCount: 4`、`marriedFilingJointly: true`、`youngChildrenCount: 1`），改由 DB 種子或設定頁管理。
- [x] **`T1-4` [P0-2] 切離伺服器端 Drizzle Schema 與 `drizzle-orm`，杜絕 25+ 張資料表外洩至瀏覽器**
  - 取證位置：`chunks__2946.js:331-1100`、`chunks__9745.js`（45 KB `drizzle-orm 0.38.4`）
  - 問題：共用 barrel 未切離 `server-only`，整份 Drizzle `pgTable` 定義（`user`、`session`、`api_tokens`、`audit_log`、`tax_estimates` 等 25+ 張表）被打包進每頁瀏覽器套件。
  - 修復方向：在 `src/db/schema.ts` 頂部加入 `import "server-only"`，拆離前端僅需的純 TypeScript 型別／常數檔案，驗證 build 後前端 bundle 不再包含 `drizzle-orm` 與表定義。
- [x] **`T1-5` [P0-2] 建立 Next.js `middleware.ts` 伺服器端登入守衛與移除公開靜態快取**
  - 問題：目前採「受保護路由預渲染 `HTTP 200 + s-maxage=31536000`＋純 CSR 登入檢查」，造成未登入可下載整頁 JS 與 2 輪網路瀑布、閃現首頁骨架、`/login` 缺 `returnTo` 回跳參數，且 `usePersistedTab` 在跳轉前即改寫 `localStorage`。
  - 修復方向：建立 `middleware.ts` 驗證 Session Cookie，未登入存取受保護路由回傳 `307 /login?returnTo=...`；受保護路由改為動態渲染（取消 `s-maxage=31536000`）；登入頁支援安全驗證後的 `returnTo` 跳轉。
- [x] **`T1-6` [P0 / 資安] 補齊 HTTP 安全標頭與防爬蟲設定**
  - 加上 `Strict-Transport-Security`（HSTS）。
  - 於 `next.config` 關閉 `X-Powered-By: Next.js`（`poweredByHeader: false`）。
  - 於 `robots.txt` 補上 `Disallow: /` 避免私有財務網站被搜尋引擎索引。
  - 檢視 CSP 政策，評估逐步收緊 `script-src` / `style-src` 的 `'unsafe-inline'`。
- [x] **`T1-7` [P1 / 維運] 修復滯後排程、強化 `/api/health` 與 API Token 安全**
  - 排查並修復 `net-worth-snapshot` 排程（報告實測最後執行於 `2026-12-20T16:47Z`，滯後 83 小時）。
  - 為 `/api/health` 加上各排程 SLA 新鮮度警示（過期時標記 degraded／告警）與適當快取控制（`Cache-Control: no-store`），並評估避免未授權公開細部排程時間戳。
  - `/settings` 排程管理頁補上「立即重跑」按鈕。
  - `/settings` API Token 管理補上「一鍵複製」、「關閉明文顯示」與「TTL 過期時間」機制。

---

## T2 · P0｜響應式導覽黑洞、WCAG 2.1 AA 對比與全站無障礙基礎

> **無前置相依。對應警報：`P0-4` 與第 04 節、第 10 節 Axe 4.10 稽核**

- [x] **`T2-1` [P0-4] 修補平板 `641–868px` 導覽黑洞與 `/reports` 寬度溢位**
  - 取證位置：`css:194, 1401`
  - 問題：`.sidebar-nav` 在 `<=868px` 隱藏，但 `.bottom-nav` 要到 `<=640px` 才顯示，造成 `641–868px` 完全失去導覽列與登出按鈕。
  - 修復方向：對齊斷點（例如 `<=868px` 顯示 `.bottom-nav` 或平板側欄抽屜，`>=869px` 顯示 `.sidebar-nav`），並修復 `/reports` 在 `961–1104px` 的水平溢位。
- [x] **`T2-2` [P0-4] 修復全部 9 項未達 WCAG 2.1 AA 標準的顏色對比與 Landmark 違規**
  - [x] 主按鈕 `.btn`（`css:845`，`#398bf7 / #21324c` = `3.81:1`）與 `.btn:hover`（`css:855`，`3.24:1`）→ 提升至 `>= 4.5:1`，並改為高視覺權重實心主鈕，修正「預設勾選框比主按鈕更搶眼」的階層反轉。
  - [x] 危險按鈕 `.btn.danger` / 支出徽章（`css:877, 153`，`#e55353 / #3c2d36` = `3.52:1`）→ 提升至 `>= 4.5:1`。
  - [x] 分段切換 `.seg button.active`（`css:918`，`#ffffff / #398bf7` = `3.38:1`）→ 提升至 `>= 4.5:1`。
  - [x] 收入徽章 `.badge.income`（`css:149`，`#26a69a / #1d3a3b` = `4.05:1`）→ 提升至 `>= 4.5:1`。
  - [x] 支出文字 `--expense on --surface`（`css:11, 83`，`#e55353 / #19222d` = `4.35:1`）→ 提升至 `>= 4.5:1`。
  - [x] 側欄群組標題 `.sidebar-group-title`（`css:1512`，`#6b7785 / #171f2a` = `3.62:1`）→ 提升至 `>= 4.5:1`。
  - [x] 建置時間 `.build-time`（`css:1001`，`#48525d / #10161d` = `2.28:1`）→ 提升至 `>= 4.5:1`，並移入 `<footer>` 等 landmark 內解決 Axe `region` 違規。
  - [x] 輸入框邊線 `input, select`（`css:763`，`rgba(255,255,255,.08)` = `1.27:1`）→ 提升至 `>= 3.0:1`（WCAG 1.4.11）。
- [x] **`T2-3` [P0-4] 補齊全站全域 `:focus-visible` 鍵盤焦點指示器**
  - 問題：全站 1,566 行 CSS 目前 0 條 `:focus-visible`，且 checkbox 顯式移除了 `outline` 與 `box-shadow`。
  - 修復方向：定義清楚高對比的 `:focus-visible` 焦點外框，並恢復 checkbox 鍵盤焦點可見性。
- [x] **`T2-4` [P0-4] 補齊缺少 `<h1>` 標題地標的頁面**
  - 待補頁面：`/`（收支看板）、`/transactions`、`/accounts`、`/payroll`、`/settings`、`/categories`、`/entry`、`/login`。
- [x] **`T2-5` [P1 / 行動體驗] 放大過小的觸控目標至 `>= 44×44px`**
  - 檢視並調整 `/login` 輸入框（37px）與主按鈕（43px）、`.payroll-remove-btn`（24px）、`.sidebar-collapse-btn`（26px）等小按鈕的觸控熱區。
- [x] **`T2-6` [P1 / 無障礙] 裝飾性 emoji、Tooltip 與可點元素鍵盤支援**
  - 所有導覽與選項中的裝飾性 emoji 加上 `aria-hidden="true"`。
  - `FastTooltip` 補上鍵盤 `onFocus` / `onBlur` 支援（目前僅監聽滑鼠事件）。
  - 修復 `/einvoices` 1 處 `<div onClick>` 改為 `<button>` 或補上完整鍵盤操作支援。

---

## T3 · P0｜`/budgets?tab=categories` 核心缺陷、零小數幣別錯帳與期初餘額保護

> **無前置相依。對應警報：`P0-3` 與 `BC-01`、`BC-02`、`BC-04`、`BC-05` 及第 07 節**

- [x] **`T3-1` [P0-3 / BC-01] 修復 `/budgets?tab=categories` 切換年度跨年草稿汙染與 600ms debounce 覆寫**
  - 取證位置：`dyn__7998.js:3145-3228, 4187-4220`
  - 問題：`editingInputs` 與 `overrideDrafts` 僅以 `parentId` 為鍵、未包含 `targetYear`；600ms debounce 計時器僅於 unmount 清理，切年時可能以舊 closure 寫入錯年度。
  - 修復方向：在 `useEffect([targetYear])` 內取消所有 pending timer 並清空暫存（或先對 `prevYear` 顯式 flush），草稿 key 納入 `targetYear`；並確保 `usePersistedTab` 僅於確認登入後寫入 `localStorage`。
- [x] **`T3-2` [P0-3 / BC-02] 修復 `/budgets` 1 月 KPI 標籤、執行率分母口徑、2026-12 邊界與水位圖邏輯**
  - 取證位置：`budgets/page.js:937`、`dyn__7998.js:2418, 3207, 3325, 3411`
  - [x] 1 月（`et <= 1`）時改印 `已過月份實支 (尚無)`，不再印 `(1~1月)`。
  - [x] 修正 `execPct`（L3207）與卡片佔比（L2418）分母，統一納入全三池（含 GSU），不再只除月薪池。
  - [x] 發薪週期判斷統一為 `year >= 2027 || (year === 2026 && month >= 12)`，與首頁 `page.js:2106` 一致。
  - [x] 年度累積水位圖（L3411）改追蹤實際 `income` 現金流入，而非僅累加內部 `alloc` 撥款。
- [x] **`T3-3` [P0-3 / Accounting] 全面消除全站 15+ 處寫死 `/100` 與 `*100`（修復 JPY / KRW 100 倍錯帳）**
  - 取證位置：`accounts/page:1002`、`5307.VK/Vk/t9`、`dyn__7193:1467`、`dyn__6746:1886`、`dyn__9876:24,410`、`dyn__3151:487`、`chunks__6281:754` 及 CSV 匯入等。
  - 修復方向：盤點全站 `/ 100` 與 `* 100` 金額轉換處，統一改呼叫幣別精度工具（依 `JPY: 0, KRW: 0, TWD/USD: 2` 正確換算 minor unit）。
- [x] **`T3-4` [P0-3 / Accounting] 修復跨幣別直接加總與未換算台幣的統計錯誤**
  - [x] `/transactions`：不可直接跨幣別加總 `amountMinor`，改為依幣別分組顯示或折算基準幣（TWD）後合計。
  - [x] `MasterBudgetMatrix`（`dyn__3500.js:1030`）：滾動列與金額排序統一折算基準幣並標示原幣，避免列合計與 `tfoot` 總計打架。
  - [x] `DailyAmortizedExpenseModal`（`dyn__6918.js:22-27, 488`）：禁止將外幣 `annualAmountMinor` 寫死標記為 `currency: "TWD"` 計算排名，改為依匯率折算台幣。
- [x] **`T3-5` [P0-3 / Accounting] 封鎖直接覆寫 `openingBalanceMinor`，改以「餘額校正分錄」對帳**
  - 取證位置：`dyn__8103.js:323-349`、`accounts.setBalance`
  - 問題：網銀對帳允許直接改寫期初餘額不留軌跡，破壞「期初＋異動＝期末」會計恆等式。
  - 修復方向：鎖定開帳後之 `openingBalanceMinor` 不可隨意覆寫；餘額不符時自動建立一筆 `source=reconciliation` 帶理由碼的「餘額校正損益」分錄（`DR/CR 銀行現金 / CR/DR 餘額校正損益`）。
- [x] **`T3-6` [P1 / BC-04] 修復 `/budgets?tab=categories` 自動儲存靜默失敗與重設先刪草稿**
  - 取證位置：`dyn__7998.js:3180-3228, 3315-3328, 4215-4232`
  - 修復方向：為 `setBatch`、`setMonthlyOverrides`、`setFundingSource`、`refreshMarketQuotes` 補齊錯誤 Toast 提示；為 `np()`、`nf()` 補上 `try...catch...finally` 防止 `setTimeout` 拋出 Unhandled Promise Rejection；`onResetOverrides` 改在 `mutateAsync` 成功後才清除本地草稿。
- [x] **`T3-7` [P1 / BC-05] 修復 BigInt 均分尾差、同月多池覆蓋、SVG 漸層 ID 碰撞與 390px 溢位**
  - 取證位置：`dyn__7998.js:1859, 2317, 2777, 3105-3130, 3266-3284`、`3383.ff`、`BillCycleModal`
  - [x] 多月均分將餘數尾差 `remainder = total - perMonth * BigInt(len)` 補入最後一個月（plug）。
  - [x] 同月同時有 `bonus` 與 `stock` 時改為保留多筆來源／合併計算，不再讓後者覆蓋前者。
  - [x] SVG 漸層 ID 改用 `React.useId()` 產生唯一 ID，解決 `零用金`/`其他`（`#64748b`）與自訂分類（`#94a3b8`）漸層串色。
  - [x] 修正底層對照條 `minmax(130px,180px) 1fr minmax(230px,280px)`（最小寬 392px）在 390px 手機版爆版。

---

## T4 · P1｜財務模型重構（FIRE 壓力測試、房貸調息、RSU 再平衡與台灣稅制）

> **前置相依：需先完成 `T3`。對應第 06 節與 `StressTestFirePanel`、`SinkingFundsPanel`**

- [x] **`T4-1` [P0 / Financial] 重構 10 年 FIRE 與壓力測試模型（`StressTestFirePanel`）**
  - 取證位置：`dyn__2562.js`（全檔 629 行，特別是 L38、L506）
  - [x] 修正 FIRE 達標條件：只計入可投資流動資產（`TW_Stocks + US_ETFs + Vested_GSU`，排除活存緊急預備金與自住房產），並扣除剩餘房貸本金：`(Liquid_Investable - Remaining_Mortgage_Principal) >= 25 * Living_Expense_Ex_Mortgage`。
  - [x] 避免房貸已含於年度預算時被重複扣除。
  - [x] 修正現金薪資 0% 稅、GSU 固定 20% 稅的高估問題，改接實際邊際稅率。
  - [x] 熊市壓力測試導入序列報酬風險（SORR，例如前期暴跌劇本）或蒙地卡羅模擬，取代固定 `+4.5%` 直線成長；房貸年息改以複利月攤還而非單利近似。
  - [x] 查詢失敗時顯示錯誤狀態，嚴禁靜默帶入 300 萬／1,200 萬假數字並宣稱「實盤淨資產」。
- [x] **`T4-2` [P1 / Financial] 修復房貸調息重新攤還與提前還本實質利率試算**
  - 取證位置：`dyn__2562.js:567-624`（`8482:bd()`）、`dyn__900.js:1214`（`b()`）、`L1630`
  - [x] 調息事件（如新青安到期、央行升息）改依「當下剩餘本金與剩餘期數」重新攤還，消除與預覽表 `b()` 的矛盾。
  - [x] 修正總利息註腳 `N - openingBalance`（L1630）誤拿原始貸款減剩餘月付的錯誤。
  - [x] 提前還本彈窗納入 30 萬購屋利息稅盾（`Effective_Mortgage_Rate = Nominal_Rate * (1 - Marginal_Tax_Rate)`）、違約金與 ETF 機會成本對照。
- [x] **`T4-3` [P1 / Financial] 修復 RSU/GSU、資產再平衡與淨值佔比分母錯誤**
  - [x] `dyn__7489.js:360-378`：正式 grant（已扣 sell-to-cover）與模擬 Refresh（未扣 STC 毛股數）統一淨股口徑後再加總；補上記錄歸屬日成本基礎（`Vest FMV × FX`）以利 AMT 已實現資本利得申報。
  - [x] `dyn__1449.js:46, 54`：移除寫死匯率 `FX = 32` 改讀即時匯率；修正 `usStocks + rsuAccount` 重複計入美股及從外幣現金誤扣股票市值；區分單一雇主股與分散 ETF（如 VOO）、新增債券桶，並將目標配置比例持久化儲存（避免重整歸零）。
  - [x] `dyn__5683.js:369`：修正淨值資產佔比分母 `C.total + C.liabilities`（誤把負債加進分母使佔比腰斬）。
  - [x] DCA 定期定額若使用台幣帳戶扣款美金標的，補上匯差提醒。
- [x] **`T4-4` [P1 / Financial] 補齊台灣高薪族群三大稅務／保費試算與薪資成長稅率**
  - 取證位置：`/tax`、`/payroll`、`dyn__9369.js:779`
  - [x] **台灣股利擇優試算**：自動比較「合併計稅 8.5% 抵減（上限 8 萬）」與「28% 分開計稅」取較低稅額。
  - [x] **海外所得最低稅負制（AMT 750 萬）**：海外所得達 100 萬計入基本所得額，超過 750 萬乘 20%，與一般綜所稅取高者，並切分美股 ETF 股利／價差與跨國服務 GSU。
  - [x] **二代健保補充保費（2.11%）自動試算**：計算年度獎金超過 4 個月投保薪資部分及單筆股利／利息（上限 1,000 萬），並自動回饋至無上限健保列舉扣除（取代目前僅有手動框 `nhiExtraTwd`）。
  - [x] 修正 `dyn__9369.js:779` 5 年薪資成長模擬對未來調薪寫死 `95%` 實領，改套用實際邊際稅率。
- [x] **`T4-5` [P1 / Financial] 強化儲蓄罐（`SinkingFundsPanel`）財務連動**
  - 取證位置：`dyn__8846.js`
  - 納入外幣高利活存、連動真實月生活費計算「緊急預備金可支撐月數」，並可連動 `/tax` 預估明年 5 月繳稅預備金。

---

## T5 · P1｜會計防線加固（伺服器端鎖帳、雙軌截帳、取消截斷與 AR 勾稽）

> **前置相依：需先完成 `T1`、`T3`。對應第 07 節**

- [x] **`T5-1` [P1 / Accounting] 落實伺服器端月結鎖帳強制檢查**
  - 問題：`month_confirmations` 目前僅於單頁前端彈窗提醒，後端與他頁皆未阻擋異動。
  - 修復方向：於後端所有交易新增／修改／刪除／還原與對帳 mutation 強制檢查目標月份是否已鎖帳，已鎖帳則直接拒絕並回傳明確錯誤碼。
- [x] **`T5-2` [P1 / Accounting] 建立雙時間軸與四軌截帳橋接**
  - 問題：發薪 25 號制（`chunks__2946:981`）、信用卡帳單月（`statementMonth`）、水電均攤曆月（`dyn__3151:659`）與單據自然月盤點（`dyn__1973:115`）四軌互不橋接。
  - 修復方向：每筆交易明確區分並保留 `occurredAt`（自然交易日：對帳、發票配對、報稅）與 `fiscalMonth`（歸屬帳期：發薪週期／帳單月）；跨期水電帳單以最小單位最大餘數均攤，並以「預付費用 (Prepaid)／應付費用 (Accrued)」過渡科目呈現現金支付與權責認列差額。
- [x] **`T5-3` [P1 / Accounting] 取消月報、交易頁與對帳客戶端 `limit: 500 / 1,000` 靜默截斷**
  - 問題：資料筆數超過客戶端上限即靜默漏算小計與對帳配對。
  - 修復方向：統計小計與對帳配對改由伺服器端 SQL 聚合或完整 cursor 分頁處理，若觸及任何上限須有明確提示而非靜默截斷。
- [x] **`T5-4` [P1 / Accounting] 代墊款 AR 勾稽、借貸模型與配對防呆**
  - [x] **代墊款 AR 勾稽**：代墊款（`reimbursableMinor`）改為 `DR 自付費用 + DR 應收代墊款 (AR) / CR 銀行或信用卡`，入帳沖銷 AR（差額列費用／其他收入），讓淨值與損益表勾稽。
  - [x] **民間借貸（`dyn__2969.js`）**：帳戶欄預設連動現金流（避免預設「無」脫離帳務），並補上到期日、帳齡與利息計提。
  - [x] **房貸轉帳配對（`dyn__7193:1402`）**：補上 `loanPaymentScheduleId` 外鍵關聯。
  - [x] **刷退配對（`3227._`）**：增加商家／帳戶等比對條件，避免 24 小時內同金額無商家比對就誤抵銷。
  - [x] **月結恆等式驗算**：建立每月自動檢查 `期初淨值 + 本期淨儲蓄 (含代墊 AR) + 未實現投資與匯兌損益 === 期末淨值`。
- [x] **`T5-5` [P1 / Accounting] 鎖定歷史月報匯率並區分已實現／未實現匯兌損益（IAS 21）**
  - 問題：歷史月報隨每日即期匯率改寫過去損益。
  - 修復方向：歷史損益依交易當時 `fxRateToBase` 鎖定，資產負債表月底重評價差額獨立揭露於「未實現匯兌損益」。
- [x] **`T5-6` [P1 / Accounting] 稽核軌跡持久化、完整帳本備份還原與發票拆單配對**
  - [ ] 將「重複查核忽略清單」從瀏覽器 `localStorage` 移至資料庫（待安排正式 DB Migration 建立資料表）。
  - [x] 升級匯出與備份功能，納入完整帳本（`schemaVersion: 2`，含 `transactions`、`accounts`、`transaction_splits`、`loans`、`einvoices`、`budgets`、`month_confirmations`、稅務與 RSU），並完成實庫整合測試。
  - [ ] `/einvoices` 支援 1 對多拆單發票配對（待安排正式 DB Migration 新增多對多關聯表）。

---

## T6 · P1｜前端工程架構（全域錯誤網、快取衛生、消除重複打包與拆分巨石檔）

> **前置相依：需先完成 `T1`。對應第 05 節、`BC-03` 與第 08 節**

- [x] **`T6-1` [P1 / Web Dev] 安裝全域 `MutationCache.onError` 並補齊各頁靜默錯誤**
  - 取證位置：`8435`（`QueryClient`）、`/tax`（0/4）、`/settings`（1/9）、`SinkingFundsPanel`（0/3）、`/allowance`（1/2）
  - 修復方向：於全域 `QueryClient` 設定 `mutationCache: new MutationCache({ onError })` 顯示統一錯誤通知（允許個別 mutation 覆寫），徹底終結全站約 70% mutation 失敗無提示的問題。
- [x] **`T6-2` [P1 / Web Dev] 修復 React Query 漏清快取、過度失效與重複查詢**
  - [x] **補齊漏失效（Under-invalidation）**：`/settings` 還原交易（`restore`, L197）補清 `accounts` / `budgets` / `netWorth`；首頁 `confirmSettlement`（L1242）補清 `budgets.list` 與 `netWorth.summary`。
  - [x] **縮減過度失效（Over-invalidation）**：精準指定首頁單次編輯（目前清 9 群組）與 `setPaydayDay`（目前清 6 個完整 router 樹）之 invalidate 範圍。
  - [x] **消除重複查詢**：整併首頁 17 個 `useQuery` 中以不同參數重複呼叫 2 次的 `listWithBalances`、`pendingMonthlyItems`、`budgets.list`；順帶精簡 `/transactions` 的 18 個 `useQuery`。
- [x] **`T6-3` [P1 / Web Dev] 消除 Webpack `minSize: 20KB` 造成的 6–11x 重複打包與 110 KB Legacy Polyfills**
  - 問題：`4426` (BetterAuth) 重複 11 次、`8435` (tRPC + `QueryClientProvider`，具 React Context 實例分裂風險) 與 `5122/5307` 各重複 10 次、`8952` (Swal) 重複 9 次、`6704/5885/5919` 各重複 6 次；且無條件發送 `110.0 KB` `chunks__polyfills`。
  - 修復方向：優化 Next.js / Webpack `splitChunks` 與共用模組組織，確保 `QueryClientProvider` / auth client 等核心模組僅單一實例；調整 `browserslist` 移除不必要的舊瀏覽器 polyfills。
- [x] **`T6-4` [P1 / Web Dev / BC-03] 拆分三大巨石檔並優化 `/budgets?tab=categories` 渲染效能**
  - [x] **`/tax`（136.4 KB / 4,692 行 / 508 行內 style）**：拆分子分頁與稅務計算引擎，導入 `next/dynamic` 延遲載入。
  - [x] **`dyn__7998`（119.0 KB / 4,272 行 / 426 行內 style）**：將 `tab=allocation` 與 `tab=categories` 拆分為獨立動態包；12 張大類卡改預設折疊（提供「展開超支項 / 全部展開」）；將輸入草稿下沉至子卡、`nx()` / `nm()` 改用 `useMemo`、子元件包 `React.memo`；修正 Skeleton（`chunks__5936:417`）由 6 個假分頁對齊實際 5 個分頁。
  - [x] **`/` 首頁（101.6 KB / 3,456 行 / 330 行內 style）**：拆分為獨立卡片與對帳元件。
- [x] **`T6-5` [P2 / 架構升級] 拆分 `(public)/login` 與 `(app)` Server Layout 預取**
  - 配合 `T1-5` Middleware，於 `(app)/layout.tsx` 在伺服器端預取共用 session / 基礎資料，徹底消滅「先載入 JS → 查 session → 再發 17 支 query」的雙重瀑布。

---

## T7 · P1｜彈窗可靠性、共用焦點鎖定 Modal、除 emoji 遺毒與同頁元件修復

> **前置相依：需先完成 `T2`、`T3`。對應 `BC-06` 與第 02 節同頁 5 元件／共用模組橫評**

- [x] **`T7-1` [P1] 修復 `BudgetModal` 洗表單、`NaN` 繞過驗證、缺付款池選擇器與誤關**
  - 取證位置：`dyn__3277.js`（L17, 36–79, 318, 331）
  - [x] 移除 `useEffect(..., [p, u, x, K])` 對 `activeFxRates` 與 `accounts` 的依賴，避免背景匯率刷新洗掉使用者尚未儲存的表單。
  - [x] 在 UI 補上 `fundingSource`（月薪／獎金／GSU）選擇控制項。
  - [x] 修正 `0 >= Number(C)` 遇 `"."` / `"-"` 變成 `NaN` 繞過驗證，改為 `!Number.isFinite(val) || val <= 0`。
  - [x] 為 `onDelete` 補上 `catch` 錯誤處理；送出中鎖定遮罩點擊避免重複送出或誤關。
- [x] **`T7-2` [P1 / A11y] 建立共用無障礙 Modal 基底並全面套用**
  - 實作共用 Modal（含 `role="dialog"`、`aria-modal="true"`、Focus Trap 焦點鎖定、關閉時還原觸發焦點、`Escape` 鍵關閉）。
  - 套用至：`CommandPalette`、`BottomNav` 抽屜、`BudgetModal`、`MasterBudgetMatrix` 核銷彈窗、`DailyAmortizedExpenseModal`（點編輯前先關閉本窗，解決雙層 `zIndex: 9999` 疊加）。
- [x] **`T7-3` [P1 / BC-06] 清除全站 4 處「批次除 emoji 遺毒」與殘留死碼**
  - [x] `dyn__7998.js:3632`：移除 `(e.isDummy, "")` 死碼，改渲染明確的「模擬」pill 標籤。
  - [x] `dyn__2562.js:506`：移除 `(e.fireReached, "")` 死碼，恢復 FIRE 達標標記。
  - [x] `dyn__6918.js:554`：修復前 3 名序號空白（`1===n||2===n||3===n?"":"#"+n` → 正確顯示 `#1`、`#2`、`#3` 或名次徽章）。
  - [x] `chunks__5841.js:909`：清除殘留的 `32×32` 空白紅框。
- [x] **`T7-4` [P1 / BC-06] 修復 `/budgets` 頁語意無障礙、除錯資訊外露與 KPI 過載**
  - 取證位置：`budgets/page.js:389, 422, 809, 1054`、`dyn__7998.js:2513, 2728, 3437`
  - [x] KPI #1（每日預期生活成本）由 `<div onClick>` 改為 `<button type="button">`。
  - [x] 5 個分頁補上 `role="tablist"` / `role="tab"` / `aria-selected`。
  - [x] 每張大類卡的 25 個輸入控制項補 `aria-label`，展開鈕補 `aria-expanded`。
  - [x] 年度檢查清單移除向使用者直接印出的 SQL 表名 `(category_budgets)` 與 `(annual_budgets)`。
  - [x] 整併 `/budgets?tab=categories` 上方 6 張＋分頁內 4 張重疊 KPI 為 4–5 張精選 KPI 帶（Anti-Slop 降噪）。
- [x] **`T7-5` [P1] 修補 `/budgets` 其餘同頁元件與 `Shared Helpers (7982)` 缺陷**
  - [x] **`MasterBudgetMatrix`（`dyn__3500.js`）**：核銷彈窗帳戶 `<select>`（L1530）補空白 `<option value="">` 避免視覺與 state 不一致；金額輸入補 `min="0"` 禁負數；修正無 `onStartEdit` 時 `tfoot` 少第 17 欄對齊錯位；互動 `<td>` 與拖曳排序補鍵盤替代方案。
  - [x] **`DailyAmortizedExpenseModal`（`dyn__6918.js`）**：大類比對（L291）移除 `.includes(e.name)`（避免「食/住/行」誤中「零食/住宿/銀行」），改用精準 ID／名稱比對；手風琴標題改用 `<button>`。
  - [x] **`SinkingFundsPanel`（`dyn__8846.js`）**：正確處理 `sinkingFunds.list` 的 `isLoading` / `isError`（避免載入中閃 `$0` 與空狀態）；移除原生 `window.prompt`（L337）改用表單彈窗；補表單驗證與已配置／月存檢查；新增成功後重置 `icon` / `color` / `targetDate`；刪除鈕補 `disabled={isPending}`。
  - [x] **`Shared Helpers`（`dyn__7982.js`）**：`AccountOptions` (5324) 補上證券帳戶型別映射避免掉進「其他」；`AmountInput` (5919) 防止單獨 `"."`/`"-"` 造成 `NaN` 並修復千分位重排游標跳尾；`6704.AG` 修正 `new Date('YYYY-MM-DD')` 在負時區退一天；`6704.rb / Ec` 改精準比對避免「住院醫療」誤歸「住」。

---

## T8 · P2｜樣式收斂、IA 正名、iOS PWA 圖示與自動化 CI 護欄

> **前置相依：需先完成 `T2`、`T6`、`T7`。對應第 03、04、05 節**

- [x] **`T8-1` [P2 / CSS] 收斂 CSS Token／雙樣式系統並清理 1,900+ 行內 `style={}`**
  - [x] 將散落色碼（`#4f8cff`、`#35c48d`、`#ff6b6b` 等）收斂回 `:root` CSS Token，並清除 9 處不必要 `!important` 與重複的 `::-webkit-file-upload-button` 規則。
  - [ ] 全站既有 1,900+ 處 JSX 行內 `style={}` 與 `.card`/`.ff3-card` 全面搬遷為語意 CSS class（後續迭代分頁重構，避免大規模改動視覺回歸）。
- [x] **`T8-2` [P2 / IA] 清理資訊架構、補齊側欄入口與消除圖示衝突**
  - `/budgets?tab=categories` 正名為 `?tab=envelopes`（保留舊參數自動相容導向），避免與頂層 `/categories` 撞名。
  - 桌機側欄補回 `/entry`（行動快記）與 `/categories` 入口。
  - 解除重複 emoji 衝突（📋 重複用於「報表查帳」與「單據總整理」；🔍 重複用於「快速跳轉」與「重複查帳」），逐步統一為 SVG 圖示。
- [x] **`T8-3` [P2 / PWA] 補齊 iOS / Android PWA 圖示與修正 Manifest 捷徑**
  - 補齊 `192×192`、`512×512` 與 `180×180`（`apple-touch-icon`）PNG 圖示，避免 iOS 加入主畫面退化成網頁截圖。
  - 將 `manifest.webmanifest` 捷徑中仍指向舊跳轉頁 `/net-worth` 的連結更新為正確目標頁。
- [x] **`T8-4` [P2 / CI 護欄] 建置自動化品質與安全閘門**
  - 啟用 TypeScript `strict` 模式。
  - 設定 Biome / ESLint 規則：禁止前端匯入 `src/db/*`（防止 Drizzle Schema 再次外洩）並啟用 `no-unused-expressions`（防止除 emoji 死碼）。
  - 建立 14 頁 Playwright 煙霧測試與 Lighthouse / Axe 無障礙 CI 閘門。
  - 規劃「全帳本 JSON 備份＋Staging 還原演練」標準流程。

---

## 附錄 A｜核心公式與會計分錄參考

### 財務專家建議補齊公式
```text
1. 正確 FIRE 達標條件（消除毛資產誤判與房貸重複扣除）：
   Liquid_Investable = TW_Stocks + US_ETFs + Vested_GSU   // 不含活存緊急預備金與自住房產
   FIRE_Achieved = (Liquid_Investable - Remaining_Mortgage_Principal) >= 25 * Living_Expense_Ex_Mortgage

2. 台灣股利擇優 + 海外所得 AMT 750 萬模型：
   Dividend_Tax = min(
     Progressive(Income + Div) - min(80_000, Div * 8.5%),
     Progressive(Income) + Div * 28%
   )
   AMT_Basic_Income = Net_Taxable + (Overseas_Income >= 1_000_000 ? Overseas_Income : 0)
   Final_Tax = max(Regular_Tax, max(0, (AMT_Basic_Income - 7_500_000) * 20%))

3. 二代健保補充保費 2.11%（獎金與單筆股利／利息）：
   Bonus_NHI = min(10_000_000, max(0, Annual_Bonus - 4 * Insured_Salary)) * 2.11%
   // 自動回饋至無上限健保列舉

4. 房貸提前還本實質門檻（納入 30 萬購屋利息稅盾）：
   Effective_Mortgage_Rate = Nominal_Rate * (1 - Marginal_Tax_Rate)
   // 例：2.2% 在 30% 稅率實質僅 1.54%
```

### 會計雙重勾稽分錄模型
```text
【日常消費／信用卡刷卡】         DR 費用科目 (Expense)               CR 銀行現金 或 信用卡負債 (Liability)
【信用卡繳款（非費用）】         DR 信用卡負債 (Liability)           CR 銀行現金 (Cash)
【公司／親友代墊（修正淨值勾稽）】 DR 費用 (自付額) + DR 應收代墊款 (AR) CR 銀行或信用卡 (全額)
【代墊入帳沖銷】                DR 銀行現金                         CR 應收代墊款 (AR)（差額列費用/其他收入）
【房貸繳款（綁定 scheduleId）】  DR 房貸負債 (本金) + DR 利息費用     CR 銀行現金
【網銀餘額對帳（取代覆寫期初）】 DR/CR 銀行現金                      CR/DR 餘額校正損益 (source=reconciliation, 留理由碼)

月結恆等式驗算：期初淨值 + 本期淨儲蓄 (含代墊 AR) + 未實現投資與匯兌損益 === 期末淨值
```

---

## 附錄 B｜全站 14 模組評分矩陣（驗收對照）

| 路由 / 模組 | 分類 | 套件體積 | 行內 Style | Query / Mut | onError | H1 | 原始評分 | 首要風險 |
| --- | --- | ---: | ---: | :---: | :---: | :---: | :---: | --- |
| `/budgets?tab=categories` | 核心目標 | 119.0 KB | 426 | 3 / 5 | 3/5 | 父頁有 | **61** | 切年草稿汙染、12 卡預設全展開無 memo、靜默錯 |
| `/budgets`（外殼） | 核心目標 | 31.6 KB | 92 | 5 / 5 | 2/5 | 有 | **64** | 1 月印 1~1 月、KPI #1 非 button、Skeleton 6 分頁 |
| `/`（收支看板） | 日常記帳 | 101.6 KB | 330 | 17 / 5 | 2/5 | 缺 `h1` | **58** | 102KB＋17 重複 query＋`confirmSettlement` 漏清快取 |
| `/transactions` | 日常記帳 | 42.5 KB | 176 | 18 / 7 | 4/7 | 缺 `h1` | **62** | 跨幣別直接加總 minor、1,000 筆客戶端截斷、18 query |
| `/allowance` | 日常記帳 | 12.0 KB | 46 | 4 / 2 | 1/2 | 有 | **73** | 僅 1/2 mutation 有 `onError` |
| `/einvoices` | 日常記帳 | 19.2 KB | 82 | 4 / 5 | 4/5 | 有 | **75** | 1:1 配對不支援拆單、1 處 `div onClick` 缺鍵盤 |
| `/payroll` | 預算薪稅 | 29.6 KB | 68 | 1 / 1 | 1/1 | 缺 `h1` | **65** | 5 年調薪寫死 95% 實領、公開 Google SWE、缺 `h1` |
| `/tax` | 預算薪稅 | 136.4 KB | 508 | 1 / 4 | 0/4 | 有 | **56** | 全站最大 136KB＋508 行內 style＋0 dynamic＋0 `onError`＋缺股利/AMT/二代健保 |
| `/accounts` | 帳戶報表 | 68.7 KB | 169 | 7 / 6 | 9/6 | 缺 `h1` | **64** | 直接覆寫期初餘額、JPY/KRW `/100` 錯帳、房貸調息未重算 |
| `/reports` | 帳戶報表 | 5.4 KB | 13 | 2 / 0 | N/A | 有 | **58** | 寫死月薪 `$170,200`、寫死 9 月個人卡費、961–1104px 溢位 |
| `/settings` | 系統管理 | 24.4 KB | 45 | 8 / 9 | 1/9 | 缺 `h1` | **57** | 9 mutation 僅 1 `onError`、`restore` 漏清快取、洩漏 `ALERT_WEBHOOK_URL` |
| `/categories` | 隱藏頂層 | 25.8 KB | 69 | 1 / 4 | 2/4 | 缺 `h1` | **66** | 與 `/budgets?tab=categories` 命名撞車、桌機側欄無入口 |
| `/entry` | 行動快記 | 8.5 KB | 3 | 0 / 0 | N/A | 缺 `h1` | **74** | 桌機側欄無入口、缺 `h1` |
| `/login` | 驗證入口 | 3.0 KB | 2 | 0 / 0 | try/catch | 缺 `h1` | **50** | placeholder 洩 `sepan`、缺 `returnTo`、主鈕 3.81:1、閃現首頁骨架 |

---

## 附錄 C｜停建清單（Deliberate Non-Goals）與 30 / 60 / 90 天節奏

- **明確停建（Non-Goals）**：在完成 Day 1–60 加固（`T1`–`T7`）前，**暫停新增任何新垂直理財頁或新客製 SVG 圖表**；亦不可再將個人家庭數據寫死於公開程式碼或 Schema 預設值。
- **Day 1–30（立即止血）**：完成 `T1`、`T2` 與 `T6-1`（清除個資與 Drizzle 外洩、上線 Middleware＋HSTS＋`robots.txt`、修導覽與無障礙、全域 `MutationCache.onError`、修 `net-worth-snapshot`）。
- **Day 31–60（品質加固）**：完成 `T3`、`T4`、`T5`、`T6`、`T7`（消滅 `/100`、鎖期初、修 FIRE 與房貸調息、拆三大巨石檔與修復重複打包、上線 TS `strict` / Lint / Playwright 煙霧測試）。
- **Day 61–90（長期槓桿）**：完成 `T6-5` 與 `T8`（`(app)` Server Layout 預取消滅雙重瀑布、全帳本備份與還原演練、收斂 CSS Token＋SVG 圖示、補齊稅務模型與 Lighthouse/Axe CI 閘門）。
