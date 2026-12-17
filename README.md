# FUNPLANET 戰鬥陀螺

道館賽事平台：選手查看賽事、報名、現場出示報到碼；工作人員排賽、報到、判分與維護賽季積分。現場收費，系統不處理金流。

目前只服務一個場地。

## 技術

| | |
| --- | --- |
| 執行環境 | Node **26.13.0**（見 `.nvmrc`）、pnpm **9.15.9** |
| 前端 | Vite、React 19、React Router 7、PWA |
| 後端 | Express、Drizzle ORM |
| 資料庫 | PostgreSQL 18（Docker） |

pnpm workspace：

```
apps/web          選手頁與工作台
apps/api          HTTP API、migration、種子
packages/shared   前後端共用型別與文案
packages/domain   賽制、積分規則（無 I/O）
```

## 本機啟動

需要 Docker（跑 Postgres）與 Node 26.13.0。

```bash
nvm use          # 或安裝 Node 26.13.0
pnpm install
cp .env.example .env
docker compose up -d db
pnpm db:migrate
pnpm db:seed
pnpm dev
```

- 選手頁：http://localhost:5173
- API：http://localhost:3000（Vite 會把 `/api`、`/uploads` 代理過去）
- 工作台：http://localhost:5173/admin

`.env` 裡開發用測試登入預設開啟（`DEV_LOGIN=1`）。正式環境請關掉，並把 `APP_SECRET` 換成至少 32 字元的隨機字串。

### 種子帳號

密碼皆為 `funplanet-dev`：

| 帳號 | 身分 |
| --- | --- |
| `admin` | 管理員（站長） |
| `staff` | 工作人員（櫃台） |
| `referee` | 裁判 |

重建種子（會清空包含 session 在內的資料）：

```bash
pnpm db:seed -- --reset
```

## 常用指令

```bash
pnpm dev              # 同時跑 web 與 api
pnpm test             # domain + api 測試
pnpm verify           # 與 CI 相同：migration、型別、測試、建置（會清空測試庫）
pnpm typecheck
pnpm db:generate      # 依 schema 產生 Drizzle migration
pnpm db:migrate
pnpm db:seed
pnpm staff:create <帳號> [顯示名稱] [admin|staff|referee]
```

`staff:create` 會印出一次性初始密碼；該帳號第一次登入必須改密碼。

## 誰能做什麼

| | 裁判 | 工作人員 | 管理員 |
| --- | --- | --- | --- |
| 接手場次、判分 | ✓ | ✓ | ✓ |
| 建立／編輯賽事、報到掃描 | | ✓ | ✓ |
| 選手與戰隊 | | ✓ | ✓ |
| 工作人員帳號、賽季與積分規則、手動調分 | | | ✓ |
| 商城兌換單交付、取消 | | ✓ | ✓ |
| 任務、商品上架、點數稽核與手動調點 | | | ✓ |

**檢視前台**（只有帳號 `admin`，其他管理員不行）：會員清單按「檢視前台」，以該會員的角度唯讀瀏覽，30 分鐘後失效。伺服器擋下所有寫入，也不顯示報到碼與領取碼，開始與結束都寫入稽核。`admin` 帳號不能改名，其他管理員也不能變更它或重設它的密碼。

選手端：查看賽事與即時賽程、報名／取消、帳號與報到碼、點數商城。Google 登入可選；沒設 OAuth 時開發環境可用測試登入。

## 賽事

三種賽制：**單淘汰**、**瑞士制**、**循環賽**。

對戰給分：旋轉 +1、擊飛 +2、爆裂 +2、極限 +3。先得設定分數者獲勝（種子賽季為 4 分）。

賽事狀態：未公開 → 報名中 → 報到中 → 進行中 → 已結束（或已取消）。正取額滿後進入候補。

團體賽：

- **整隊報到**：工作台 **隊伍** 的每張隊伍卡顯示隊員是否已報到，按「整隊報到」一次報到全隊，也可以整隊取消報到。
- **買命**：每隊最多報名幾次設在賽事的「買命」欄位。隊伍滿員後，隊長在賽事頁按「全隊再報名一次」（工作台隊伍卡也可以），每位隊員各多一筆報名，組成新的一隊（例如「紅隊 #2」，`event_squads.origin_squad_id` 指回原隊）。首輪不會抽到自己隊；積分表依實際隊伍數選檔，每次報名的積分加總。選手不能自己再報名。

進行中的場次會出現在選手頁最上面的記分板，賽程表上以紅色「進行中」標示。

## 賽季積分

完賽後依**該場完賽人數**套用對應檔的名次積分。戰隊積分為隊員得分總和（以該場報名時所屬戰隊為準）。

預設規則對應「積分榮譽戰」海報：

| 完賽人數 | 冠軍 | 亞軍 | 季軍 |
| --- | --- | --- | --- |
| ≤ 20 | 3 | 1 | — |
| 21–40 | 5 | 3 | 2 |
| ≥ 41 | 10 | 5 | 3 |

檔數、人數上限與各名次分數可在工作台 **設定** 裡改，不必改程式。舊的兩檔格式讀取時會自動轉成多檔。

排名先比積分，再比冠軍數、亞軍數、季軍數；完全相同則並列。

### 手動調分

工作台 **積分**（管理員）：搜尋選手、看該季明細，加減分並填原因。可選擇是否計入戰隊積分。每次調整寫入 `season_point_adjustments`，並留下 audit log（誰、何時、對誰、加減多少、原因）。

## 任務與點數商城

商城用的是**點數**，和賽季排名積分分開計算。選手頁右上角的「點數商城」顯示目前點數、上架商品、可做的任務，以及掃描任務 QR code 的入口。

任務類型（`missions.kind`，新增類型時在 `@funplanet/shared` 的 `MissionConfigs` 加一個欄位）：

| 類型 | 何時發點 | 限制 |
| --- | --- | --- |
| 參加比賽 | 賽事完賽結算時，發給有上場的選手 | 每人每週上限（台北時間週一 00:00 起算） |
| 掃描 QR code | 選手掃描任務 QR code | 每人一次；可設總領取人數上限 |
| 一次性 QR code | 選手掃描其中一張 QR code | 每張只能掃一次；同一人掃不同張可以重複完成 |

所有任務都可以設定開始／結束時間與停用，也可以取消「顯示在商城的任務列表」：選手在商城看不到這個任務，但仍然可以完成。QR code 可在工作台 **任務** 列印張貼；按「重新產生」後舊的 QR code 立即失效。工作人員可以在任務頁查看、出示、下載與列印現有的 QR code（一次性的可以重印未使用的）；新增、修改任務，以及產生、重新產生、作廢 QR code 只有管理員可以。

一次性 QR code 任務在工作台 **任務** 按「QR code」，輸入張數（一次最多 200 張）產生並列印，每張標有編號。面板會顯示已產生、已使用、未使用、已作廢的張數，可以重印未使用的，或一次作廢所有未使用的。每張 QR 記在 `mission_codes`，入帳的 `ref_key` 是 `mission:{任務}:code:{張}`，同一張不會入帳兩次。

### 賽事下注

會員用商城點數猜單場勝方，與莊家（館方）對賭：猜中由莊家依賠率賠付，猜錯的點數歸莊家。**預設關閉**，`admin` 帳號在儀表板開啟「賽事下注」後，管理員再到每場賽事個別開放。商城點數可以兌換實體商品，開放前請先確認當地法規。

- 只限戰鬥陀螺個人賽。對戰組合確定後開放，裁判第一次接手該場時截止，放棄判分也不再開放。
- 每場只能押一方，送出後不能更改。每人每場與每日（台北時間，單場與前三名合計）上限由 `admin` 帳號在工作台 **點數商城 → 商城 → 下注** 調整，預設 50 與 200 點。
- **猜前三名**：開始報到後開放，可以押已報到的選手（開賽後是賽程上的選手），第一場被裁判接手後截止。不公開名單的賽事等開賽後才開放。每人最多押 3 位，合計不超過每場上限；押的是會員，買命時任一條命進前三名都算中。
- **單場賠率**依雙方過去的勝率計算，不受下注金額影響，下注時鎖定（`match_bets.odds`，單位是百分之一倍，含本金）。戰績只算這場之前、已結束的戰鬥陀螺個人賽，不含輪空；每人先加 5 勝 5 敗，沒有戰績的人就是 50%。預估勝率 p = a(1−b) ÷ (a(1−b) + b(1−a))，賠率 = 1 ÷ p，限制在 1.1 到 10 倍。算法在 `packages/shared/src/betting.ts`。
- 猜前三名的派彩：先拿回本金，沒猜中的點數由進前三名且有人押的選手各分一等份，同一位選手的份依下注比例分。合計不到 2 倍（含本金）時由莊家補到 2 倍；全部沒猜中時點數都歸莊家。賠率會隨另外兩位前三名是誰而不同，畫面顯示範圍。
- 參賽者也能猜前三名，包括押自己。押的選手沒上場或被換下、賽事取消都自動退點；撤回賽程時保留。
- 完賽結算時才派彩，因為此後勝負不能再改；零頭捨去，歸莊家。
- 更正比分、換選手、現場補報或撤回賽程讓對戰組合改變時，該場下注自動退點。
- 小孩帳號不能下注。單場下注不能押自己或自家小孩的場次。工作人員與還沒參賽過的會員都可以下注。第一次下注要自己聲明已滿 18 歲。
- 和「指定冠亞戰對手」互斥，同一場只能用其中一項。
- 同一頁有下注統計，可選期間（依下注時間）：下注總額、會員獲得點數、莊家淨輸贏、等待結算、已退點，以及每位會員的淨輸贏與每場賽事的下注。點會員名稱會開啟視窗，列出這位會員的全部點數異動。
- 下注紀錄在 `match_bets` 與 `podium_bets`，點數異動的 `ref_key` 是 `bet:{id}:stake`／`payout`／`refund`，前三名的開頭是 `podium:`。

### 兌換

兌換：選手兌換時立即扣點並扣庫存，產生「待領取」兌換單與領取碼。到櫃台由工作人員在 **兌換** 頁掃碼交付；待領取的兌換單可以取消，點數與庫存會退回。

### 防篡改

- 用戶端只送任務 QR 代碼或商品 id，點數一律由伺服器決定。任務 QR 與領取碼都以 `APP_SECRET` 做 HMAC 簽章。
- 所有點數異動都經過 `applyPoints`：鎖住選手那一列，寫入 `point_ledger` 並更新 `users.point_balance`，兩者在同一個交易裡。
- `point_ledger.ref_key` 唯一，同一件事不會重複入帳（重複掃碼、重複結算）。
- `point_ledger` 由資料庫 trigger 禁止 UPDATE／DELETE。每位選手的紀錄以 HMAC 串成雜湊鏈，工作台 **點數** 的「驗證帳本」會逐筆重算，並核對餘額是否等於帳本加總。
- 掃碼連續失敗會暫時擋下；後台操作（任務、商品、重新產生 QR、產生／作廢一次性 QR、交付、取消、手動調點）都寫入 `audit_logs`。

## 環境變數

見 `.env.example`。重點：

| 變數 | 說明 |
| --- | --- |
| `DATABASE_URL` | 本機預設連 `localhost:5432`，使用者／密碼／庫名皆為 `funplanet` |
| `PUBLIC_URL` | 對外網址；OAuth 回呼與推播連結用它 |
| `APP_SECRET` | session 與報到碼 HMAC |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 可選。重新導向 URI：`{PUBLIC_URL}/api/members/google/callback` |
| `DEV_LOGIN` | 僅開發環境。正式環境請保持關閉 |
| `VAPID_*` | Web Push。可用 `pnpm --filter @funplanet/api exec web-push generate-vapid-keys` 產生 |

測試庫：`funplanet_test`（Docker 初次啟動時由 `docker/db-init` 建立）。

## 部署

本機 Docker：

```bash
docker compose up -d --build
```

會起 Postgres 與 `app`（先 build 前端，再由 API 在 3000 提供靜態檔與接口）。請用正式 `.env`：關掉 `DEV_LOGIN`、換成夠長的 `APP_SECRET`、設好 `PUBLIC_URL` 與資料庫連線。上傳檔寫在 `apps/api/uploads`。

### Render

Demo `funplanet-demo` 綁定 `uat` 分支，使用 `autoDeployTrigger: commit`：每次推送或合併到 `uat` 後，Render 自動建置與部署，不等待 CI 檢查。首次套用需將 `render.yaml` 更新到 Blueprint 追蹤的分支並同步；服務的部署分支與 Blueprint 追蹤設定檔的分支可以不同。若直接在 Render 服務設定頁調整，將 Branch 設為 `uat`、Auto-Deploy 設為 On Commit。

倉庫根目錄的 `render.yaml` 會建立兩組服務，都在新加坡區。Demo 已經在跑的話，把這份檔案推上 Blueprint 所追蹤的分支，到 [Render Dashboard](https://dashboard.render.com) 打開該 Blueprint，同步後確認要新增的付費資源。

| | Demo `funplanet-demo` | 正式 `funplanet` |
| --- | --- | --- |
| Web | 免費，閒置約 15 分鐘會休眠 | `0.5c-512mb`，每月 7 美元，不休眠 |
| Postgres | 免費，建立後 30 天到期 | `0.1c-256mb`、1 GB，每月 6 美元，不到期 |
| 上傳檔 | 重新部署後消失 | 1 GB 持久磁碟，每月 0.25 美元 |
| 資料 | `DEMO=1`，測試登入與種子帳號 | 空庫，只有場地與一位管理員 |

費用約每月 13 美元，跟現有的免費 Demo 分開計。同步 Blueprint 才會開始計費。

Demo 第一次啟動會自動 migration 並灌入種子資料。

- 選手頁：用測試登入，名稱例如「阿光」
- 工作台：`/admin`，帳號 `admin` / `staff` / `referee`，密碼 `funplanet-dev`

正式環境不開測試登入，也不灌種子。第一次啟動會 migration、建立場地 `home`，以及管理員（預設帳號 `admin`）。初始密碼印在該次部署的啟動日誌，格式像 `已建立管理員 admin。初始密碼：……`。第一次登入必須改密碼。之後要加工作人員，用工作台或：

```bash
pnpm staff:create <帳號> [顯示名稱] [admin|staff|referee]
```

想自己指定第一組密碼時，在服務第一次啟動前設 `INITIAL_ADMIN_PASSWORD`（至少 8 個字元）。Google 登入與推播可之後在服務的環境變數補上 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`。Google 重新導向 URI 用正式網址：`https://<正式網域>/api/members/google/callback`。
