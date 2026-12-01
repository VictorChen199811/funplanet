# 前端 UI/UX 規範（apps/web）

寫或改 `apps/web` 的任何畫面前先讀這份。設計語言是「黑白為主、細線、方角、大量留白」的編輯風格；
顏色只用來傳遞意義（榮譽、稱號種類、直播中），不用來裝飾。所有樣式都以
[src/styles/global.css](src/styles/global.css) 的 token 與共用 class 為準，這份文件只說「什麼時候用哪個」。

## 1. 最重要的規則：按鈕長得像按鈕

**不要預設用 `btn-link`（文字＋底線）做操作。** 底線文字在這個網站代表「段落裡的連結」，
拿來當按鈕會讓頁面看起來像未完成的草稿，也很難點（沒有 44px 點擊範圍）。

選擇順序：

| 情境 | 用法 |
| --- | --- |
| 頁面或表單的主要動作（送出、儲存、報名），一個區塊最多一個 | `btn` |
| 次要動作（取消、返回、篩選、匯出、新增一列） | `btn btn-outline` |
| 表格列、卡片內、清單項目旁的動作（編輯、查看、移除） | `btn btn-outline btn-small` |
| 段落文字中的導覽連結（「查看規則」「前往選手頁」） | `<Link>` / `<a>`，沿用全域底線樣式 |
| 會讓東西從前台消失的操作（停用、下架、刪除） | `btn btn-outline btn-small`，並放在最後、用確認對話框擋一次 |

`btn-link` 只剩這些合法用途，其他地方一律換成上表：

- 句子裡的一個字詞本身可以點，而且必須和文字同一行（例：「沒有帳號？註冊」）。
- 非常密集的工具列裡、已經有其他實體按鈕時的「重設」「全部清除」這種低優先動作。

修改到既有程式碼時，順手把該區塊的 `btn-link` 依上表換掉；不要在新程式碼新增 `btn-link`。

其他按鈕規則：

- 一律用 `<button type="button">`（表單送出用 `type="submit"`）；導覽用 `<Link className="btn ...">`，不要用 button + navigate。
- 點擊範圍至少 44×44px；`btn-small`（36px）只用在列內，且列與列之間要有 `--space-2` 以上間距。
- 文字是動詞開頭、2–6 個字：「儲存變更」「新增級距」，不要「確定」「OK」「點此」。
- 一組按鈕用 `.cluster` 排列，主要按鈕放最前（左）；表單底部的「取消」放主要按鈕右邊、用 `btn-outline`。
- 只有圖示的按鈕必須有 `aria-label`。
- 非同步動作：送出中設 `disabled` 並把文字換成進行式（「儲存中…」），不要讓使用者連點。

## 2. 色彩

只用 `:root` 的 token，**不要在 module.css 寫新的 hex / rgb**。需要新顏色時先加 token 並寫註解說明用途。

- 文字：標題 `--ink`、內文 `--text`、輔助說明 `--gray`。
- 底色：頁面 `--paper`、卡片與輸入框 `--white`、表單底與按下狀態 `--wash`。
- 分隔線：`--line`；強調分隔（表頭、對話框標題列）用 `--ink`。
- 紅色 `--live` 只代表「直播中」與破壞性操作，不要拿來當一般強調或錯誤裝飾。
- 金 / 銀 / 銅只用於名次與榮譽；稱號種類色（team / attendance / battle）只透過 `data-title-category` 取用。
- 深色區塊（導覽列、選手證）用 `--night` 系列，並設 `color-scheme: dark`。

## 3. 字級、間距、圓角

- 字級只用 `--fs-xs` ~ `--fs-2xl`（13 / 15 / 17 / 22 / 30 / 44），字重只用 400 與 600。
- 間距只用 `--space-1` ~ `--space-8`（4 的倍數），不要寫 `margin: 10px`、`gap: 6px`。
- 圓角一律 `--radius`（2px）。不要做膠囊按鈕、大圓角卡片；頭像等真的圓形的東西例外。
- 不用陰影表現層次，用 1px 線與底色差；對話框以外不要 `box-shadow`。
- 數字（積分、名次、金額、時間）加 `.num` 讓位數對齊。

## 4. 版面

- 頁面外框用 `.page`（一般）或 `.page-wide`（表格多的後台）；標題 `.page-title`、導言 `.page-lede`。
- 區段用 `.section` + `.section-title`，說明文字用 `.section-note`。
- 垂直堆疊用 `.stack`，水平排列用 `.cluster`，表單欄位用 `.form-grid`。先找共用 class，沒有才寫 module.css。
- 手機優先：先確認 375px 寬沒有水平捲動，再處理 ≥640px 與 ≥900px。
- 表格在手機上加 `.table-scroll` 或 `.table-stack`（每格要有 `data-label`）。

## 5. 元件模式

- **表單**：`.field` > `.field-label` + 輸入 + `.field-hint`；輸入用 `.input` / `.select` / `.textarea`，勾選用 `.check`。
  標籤一定要有，不要只靠 placeholder。錯誤訊息放在欄位下方或表單頂端的 `.notice.notice-error`。
- **訊息**：一般提示 `.notice`，錯誤 `.notice notice-error`。成功訊息簡短、能自動消失或留在原處，不要用 `alert()`。
- **對話框**：用 `FormDialog`（原生 `<dialog>`），不要自己做遮罩。破壞性確認的按鈕文字要寫出結果（「刪除這場賽事」）。
- **頁籤**：`.tabs` + `.tab`，選中狀態用 `aria-selected` 或 `aria-current`，不要另寫 active class。
- **空狀態**：說明「為什麼是空的」＋下一步按鈕（`btn btn-outline`），不要只寫「無資料」。
- **載入**：保留版面高度（骨架或固定高度），避免內容跳動。

## 6. 互動與無障礙

- 所有可點元素要有 hover 與 `:focus-visible` 狀態；不要移除 outline。
- 轉場 200ms `ease`，只轉 color / background / border / opacity / transform；全域已處理 `prefers-reduced-motion`。
- 文字與底色對比至少 4.5:1；`--gray` 不要放在 `--wash` 上寫小字。
- 語意標籤：可點擊的東西是 `<button>` 或 `<a>`，不要在 `<div>` 上加 `onClick`。
- 文案用台灣繁體中文、全形標點，數字與中文之間加半形空格。

## 7. 交付前檢查

- [ ] 沒有新增 `btn-link` 當作一般操作按鈕
- [ ] 沒有新的硬編碼顏色、px 間距、字級、圓角
- [ ] 375px 寬無水平捲動，按鈕點擊範圍 ≥ 44px（列內 ≥ 36px）
- [ ] 鍵盤可以 Tab 到每個操作並看到 focus 框
- [ ] 有在瀏覽器實際看過畫面（`.claude/launch.json` 的 `dev`）
