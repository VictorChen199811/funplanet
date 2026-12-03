# 館主挑戰（爬塔）交接說明

在雲端 session 討論完、還沒開始實作。這份文件寫下所有已決定的事，新的 session 讀完就能接著做。
分支：`claude/amazing-heisenberg-38r9gm`。

## 1. 功能是什麼

- 選手到櫃台挑戰「館主」或「魔王」，由**工作人員在工作台登記勝或敗**。選手不能自己登記。
- 每個挑戰可以設好幾個**里程碑**（例如勝 1、3、10、20 場）。勝場達到門檻時，伺服器**自動發獎**。
- 每位會員的進度分開計算，畫面上看得到自己的進度。

## 2. 已經決定的事

| 問題 | 決定 |
| --- | --- |
| 敗場要不要記 | 要記，顯示「挑戰 12 次、勝 7 次」與勝率；只有勝場算進度 |
| 進度每季歸零嗎 | 不歸零，以挑戰本身為單位；要分季就另開一個新挑戰 |
| 里程碑能重複領嗎 | 不能，每人每個里程碑只領一次 |
| 一天能記幾次 | 不限，由工作人員判斷 |
| 進度要公開嗎 | 公開：每個挑戰有挑戰榜，選手簡介頁也顯示 |
| 獎勵種類 | 點數、裝飾（頭像框／裝飾稱號／排名條）、實體兌換券，同一個里程碑可以同時給，至少一項 |
| 前端風格 | 跟選手簡介頁（PLAYER CARD.）同一套「選手證」主題，挑戰榜沿用排名頁的排名列 |
| 底部導覽 | 改成「賽事、稱號、**挑戰**、排名、我的」，「挑戰」跟其他項目同樣式（不要凸起、不要特殊顏色） |
| 任務頁 | 收進點數商城（見第 5 節），讓出導覽列的位置 |
| 稱號 | 保留在導覽列，玩家已經習慣 |

我（Claude）預設、使用者沒有反對的細節：

- 挑戰榜排序：勝場多的在前，同勝場時挑戰次數少的在前，完全相同則並列（1、1、3）。
- 刪除記錯的紀錄：**已發的獎勵不收回**（跟一番賞刪除登記不退點一致），之後再達到同一門檻也不會重發。稽核紀錄要寫明。
- 已經有人領過的里程碑：不能改門檻和獎勵，只能停用。
- 新增里程碑時，勝場已超過門檻的選手：下一次登記勝場時補發。
- 館主頭像：後台上傳圖片；草圖裡用一個字（館、龍）代替。
- 館主用離子藍、魔王用星雲紫（選手證第 4–10 名那個紫）；勝場、已領取、點數用恆星金。

**還沒決定**：首頁橫幅要一直顯示，還是只在有啟用中的挑戰時才顯示。建議後者，沒有挑戰時整塊不出現。開工前請先問使用者。

## 3. 資料庫（新 migration，接在 `apps/api/drizzle/0066_*` 之後，編號 0067）

| 表 | 用途 |
| --- | --- |
| `challenges` | 挑戰本身：名稱、角色（館主／魔王）、說明、圖片、開始／結束時間、啟用、顯示在選手頁、軟刪除 |
| `challenge_milestones` | `challenge_id`、`wins` 門檻、`points`、裝飾 kind＋id（可空）、`product_id`（實體兌換券，可空）、停用 |
| `challenge_attempts` | 每次挑戰：`user_id`、`challenge_id`、`won`、備註、登記的工作人員、時間 |
| `challenge_rewards` | 已發的獎勵：`(user_id, milestone_id)` **unique**，記下發出的 `redemption_id` |

勝場數從 `challenge_attempts` 即時算出，不另存計數欄位。

## 4. 後端（`apps/api`）

- `services/challenges.ts`
  - `recordAttempt`：鎖住選手那一列 → 寫入紀錄 → 重算勝場 → 找出達標且還沒領的里程碑 → 在同一個交易裡發獎 → 寫稽核 → 發通知。
    - 點數：`applyPoints`（`services/rewards.ts`），`ref_key` 例如 `challenge:{milestoneId}:user:{userId}`，防止重複入帳。可能需要在 `@funplanet/shared` 的 `POINT_SOURCES` 加一個來源。
    - 裝飾：`giveDecoration`（`services/eventDecorations.ts`），跟福利發放 `services/benefits.ts` 的做法一樣。
    - 實體獎勵：比照 `issueVouchers`（`services/rewards.ts`），開一張 `cost: 0` 的兌換單，選手到「我的兌換券」出示領取碼。
    - 通知：`createNotifications` + `sendPush`（`services/notify.ts`）。
  - `deleteAttempt`、挑戰與里程碑的新增和修改、挑戰榜、會員進度。
- `routes/staffChallenges.ts`：管理員管挑戰與里程碑；工作人員（staff 以上，不含裁判）登記勝敗、查某位選手。
- `routes/members.ts`：`GET /members/me/challenges`。
- 公開：挑戰列表、挑戰榜、某位選手的挑戰成績（選手簡介頁用）。
- `packages/shared`：型別、稽核文案（`auditLabels`）。
- `packages/domain`：純函式 `reachedMilestones(wins, milestones, claimed)`，方便單元測試。

## 5. 前端（`apps/web`）

寫畫面前先讀 `apps/web/CLAUDE.md`。選手證主題本身用了一些寫死的顏色值，新的顏色請收成有註解的 token。

### 選手端（草圖：`apps/web/src/mockups/ChallengesMock.tsx`，開發環境開 `/mock/challenges`）

| 路由 | 內容 | 截圖 |
| --- | --- | --- |
| `/challenges` | `PassHero`「CHALLENGE / BOSS.」＋每個館主一張切角卡：WIN／LOSE／TRIES／RATE、里程碑進度條、Next Reward、里程碑列表 | `shots/member-1-list.png`、`member-1-list-desktop.png` |
| `/challenges/:id` | 「BOSS 01 RANKS.」＋頁籤＋你的名次＋挑戰榜（直接用 `pages/Rankings.tsx` 的 `Rung`，單位「勝」） | `shots/member-2-ranks.png` |
| `/challenges/:id/me` | 「BOSS 01 LOG.」＋「RECORDS 挑戰紀錄」數字卡與逐筆紀錄，達標那筆標出拿到的獎勵 | `shots/member-3-log.png` |
| `/players/:id` | 在「About 自我介紹」和「Records 戰績」之間加「BOSS 館主挑戰」區塊 | `shots/member-4-player.png` |

### 入口

- **首頁橫幅**（`pages/Home.tsx`）：放在賽季標題下方、遊戲頁籤上方。已登入顯示自己的進度；沒登入顯示挑戰介紹並帶去登入；有限時魔王時加紫色「限時登場」標籤；好幾個挑戰時顯示最接近下一個獎勵的那個。截圖 `shots/entry-home-banner-*.png`（產生腳本 `entry-banner.cjs`，是截圖時注入假的 HTML，不是正式程式）。
- **底部導覽與電腦版側欄**（`components/Layout.tsx` 的 `NAV`）：`賽事、稱號、挑戰、排名、我的`，跟其他項目同樣式。截圖 `shots/entry-bottom-nav.png`。電腦版側欄只有「點數商城」維持金色，「館主挑戰」是一般項目。
- 選手簡介頁的區塊（上表）。

### 任務收進點數商城

- 商城頁（`pages/Shop.tsx`）上方加「商品」「任務」兩個頁籤；持有點數和「掃描 QR code 領點數」留在頁籤上方。
- 「任務」頁籤搬入現在 `pages/Missions.tsx` 的內容：分類篩選、目前任務、已完成。
- `/missions` 轉到商城的任務頁籤，舊書籤不會壞。
- `pages/ShopClaim.tsx` 的「回到任務」改成回商城的任務頁籤。
- 實體任務 QR code 連到 `/shop/claim`，不受影響。

### 工作台（亮色後台，跟其他後台頁一致）

- 「登記勝負」：選挑戰 → 找選手（沿用 `admin/StaffBoards.tsx` 的 `PlayerFinder`，也能掃報到碼）→ 大按鈕「登記勝場」「登記敗場」。按下前先提示「這一勝會發出什麼」，右側是該選手紀錄（可刪除）和剛剛登記的幾筆。截圖 `shots/5-admin-record.png`。
- 「挑戰設定」（只有管理員）：挑戰清單＋編輯表單＋里程碑表（勝場、點數、裝飾、實體兌換券、已發人數）。截圖 `shots/6-admin-settings.png`。
- 路由加在 `admin/AdminApp.tsx`，側欄加「館主挑戰」。

## 6. 實作完要清掉的草圖

- 刪除 `apps/web/src/mockups/`，以及 `apps/web/src/App.tsx` 裡 `mock(...)` 和 `/mock/...` 這幾條開發用路由。
- `docs/mockups/challenges/` 可以留著當設計紀錄，或一起刪掉（問使用者）。

## 7. 測試

- domain：里程碑判定（剛好達標、一次跨好幾個門檻、已領過的不重發）。
- api：登記後自動發點數、裝飾、兌換券；同一門檻不重發；刪除紀錄後再勝不重發；裁判不能登記；挑戰榜排序與並列；同時送兩次勝場不會重複發獎。
- 在瀏覽器看過 375px 寬沒有橫向捲動，最後跑 `pnpm verify`。

## 8. 本機開發

照 `README.md`：`docker compose up -d db`、`pnpm db:migrate`、`pnpm db:seed`、`pnpm dev`。
選手頁 http://localhost:5173 ，工作台 http://localhost:5173/admin （`admin` / `funplanet-dev`）。
