# FUNPLANET Fun星球戰鬥陀螺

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

選手端：查看賽事與即時賽程、報名／取消、帳號與報到碼。Google 登入可選；沒設 OAuth 時開發環境可用測試登入。

## 賽事

三種賽制：**單淘汰**、**瑞士制**、**循環賽**。

對戰給分：旋轉 +1、擊飛 +2、爆裂 +2、極限 +3。先得設定分數者獲勝（種子賽季為 4 分）。

賽事狀態：未公開 → 報名中 → 報到中 → 進行中 → 已結束（或已取消）。正取額滿後進入候補。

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

### Render Demo

倉庫根目錄的 `render.yaml` 會建立免費 Web 服務與 Postgres（新加坡區）。在 [Render Dashboard](https://dashboard.render.com) 選 **New → Blueprint**，授權 GitHub 後選 `VictorChen199811/funplanet`。

第一次啟動會自動 migration 並灌入種子資料。`DEMO=1` 會打開測試登入。

- 選手頁：用測試登入，名稱例如「阿光」
- 工作台：`/admin`，帳號 `admin` / `staff` / `referee`，密碼 `funplanet-dev`

免費 Web 閒置約 15 分鐘會休眠，第一次打開可能要等一分鐘。免費 Postgres 建立後 30 天到期。
