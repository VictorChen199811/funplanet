# Beyblade X — Cinematic Esports Motion System

用 HyperFrames（HTML → 影片）製作的賽事轉播**純文字**動態系統：撞擊、定格、震動、衝擊波全部由主標文字驅動。
每個 Composition 都是時間的純函式：
任何一格都能單獨重建，因此可以預覽、跳格、平行渲染，也可以即時嵌入 Web 賽事系統。

| Composition | 檔案 | 主題色 | 長度 | 打擊等級 | 招牌動作 |
| --- | --- | --- | --- | --- | --- |
| Xtreme Finish（品質基準） | `index.html` | Stellar Gold | 3.0s | ultimate | 左側高速斬擊衝入、字由左砸入；長斜斬 + 右緣第二次閃光 |
| Spin Finish | `spin-finish.html` | Ion Blue | 2.5s | light | 三道離子環旋轉減速、收束，字以 Y 軸翻轉落定；定場時環慢轉 |
| Over Finish | `over-finish.html` | Aurora Green | 2.0s | medium | 字從縱深高速推到眼前；火花與斬痕朝右上方越界飛出 |
| Burst Finish | `burst-finish.html` | Nebula Purple | 2.5s | heavy | 先一次試探擊 → 散落的字收合成字 → 六道放射斬 + 碎片爆裂 |
| Ranking Update | `ranking-update.html` | Titanium Silver | 7.0s | — | 依資料自動計算名次升降、積分滾動、重新排序 |
| Advance（晉級／冠軍） | `advance.html` | Titanium Silver（冠軍 Stellar Gold） | 3.4s | medium（冠軍 ultimate） | 一排箭頭推進、字斜切衝入；晉級列「NEXT ››› 下一輪」與往右延伸的軌道。`champion: true` 換成冠軍字卡 |

輸出：1920×1080、60 fps。`renders/` 內有 MP4，以及透明背景的 MOV（ProRes 4444）與 WebM（VP9 alpha）。

## 架構

```
assets/bx/
  tokens.css      Design Tokens：色彩主題（data-theme）、字級、斜切幾何、金屬字、機械底板、比分條
  finish.css      Finish 共用版面
  presets.js      Color Themes（JS 版）、IMPACT 打擊等級、RHYTHM 共用節奏、粒子 / 衝擊波 Effect Presets
  core.js         Seed 亂數、緩動、封閉解彈簧、Hit Stop 時間扭曲、方向性 Camera Shake、外部變數、註冊
  fx2d.js         Canvas：火花（線性阻力 + 重力封閉解，帶方向拖尾）、金屬碎片（翻滾 + 刃口反光）、撞擊光芒
  svgfx.js        SVG：透視衝擊波、錐形斬擊、集中線
  finish.js       Finish 引擎 + 四種招牌動作（SIGNATURES）：字卡時間軸、衝擊格、背景鏤空字、render(t)
embed/            Web 賽事系統即時嵌入播放器（bx-player.js）與測試頁
tools/            render-all.sh（一次輸出全部格式）、serve.mjs（本機預覽）
```

### 打擊的時間結構（所有 Finish 共用）

1. **蓄力**：各自的招牌預備動作（斬痕、離子環、縱深推進、試探擊）。
2. **撞擊**：主標最後一個字落地的那一格就是撞擊。依等級定格 4–9 格：第 1 格白閃、接著 1–2 格「黑色字剪影 × 主題色底」的衝擊格，其餘為銳利定格。
3. **釋放**：同一格觸發方向性震動、衝擊波、斬痕、火花 / 碎片、底板砸入。
4. **回彈與餘震**：整字後座力彈簧 → 完全靜止；FINISH、得分牌、比分條依序進場；背景鏤空大字被推一下後極慢漂移。
5. **退場**：比進場短 40–50%，一次乾淨的動作。

背景層震得比字多（1.3 倍），形成前後景深。Hit Stop 只凍結粒子的模擬時間（`makeTimeWarp`），震動與字卡用真實時間，所以定格與震動能精確同步。

## 外部資料

每個 Composition 在 `<html data-composition-variables>` 宣告變數，三種方式都可以傳入：

- HyperFrames：`render --variables '{"winnerName":"…"}'`、`--batch rows.json`、或 Studio 的 Variables 面板
- 網址：`index.html?vars={"winnerName":"…"}&alpha=1`
- 頁面：`window.BX_VARS = {…}`

Finish 變數：`winnerName`、`opponentName`、`scoreBefore`、`scoreAfter`、`opponentScore`、`points`、
`matchLabel`、`eventName`、`eventLogo`（圖片路徑）、`transparent`。

Ranking Update：`title`、`roundLabel`、`eventName`、`eventLogo`、`leaderboard`（JSON 陣列：
`[{ "name", "prevRank", "rank", "prevPoints", "points" }]`，最多 8 列）、`transparent`。

素材請放在 `assets/` 底下並用相對路徑（例如 `assets/logos/event.png`）。

## 指令

```bash
# 預覽（HyperFrames Studio）
npx hyperframes preview

# 渲染單一 Composition
npx hyperframes render -c spin-finish.html --quality delivery --fps 60 -o renders/spin-finish.mp4

# 透明背景版本
npx hyperframes render -c index.html --format mov --variables '{"transparent":true}' -o renders/xtreme-finish-alpha.mov

# 全部輸出（MP4 + MOV alpha + WebM alpha）
tools/render-all.sh
```

## 嵌入 Web 賽事系統

- **預先渲染（建議用於正式直播）**：WebM alpha 可直接用 `<video muted playsinline>` 疊在畫面上；MOV 給導播軟體（vMix、OBS、Resolume）。
- **即時嵌入（資料即時變動時）**：

```js
import { mountBX } from "/motion/embed/bx-player.js";
const p = await mountBX(container, { comp: "burst-finish", alpha: true, vars: { winnerName: "KAITO" } });
p.play();
```

測試頁：`node tools/serve.mjs` 後開 `http://127.0.0.1:4180/embed/`。
