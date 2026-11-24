# 第五級稱號頭像框：繪圖提示詞

四款各一個檔案，內容是完整提示詞，整份貼進繪圖工具即可。

| 檔案 | 稱號 | 稱號 id | 建議附上的參考圖 |
|---|---|---|---|
| [team-points-150.txt](team-points-150.txt) | 戰隊永恆動力爐 | `team-points-150` | `team-points-10`、`team-points-15` |
| [events-100.txt](events-100.txt) | 星球之魂 | `events-100` | `events-30`、`events-50` |
| [champion-25.txt](champion-25.txt) | 超新星 | `champion-25` | `champion-3`、`champion-10` |
| [xtreme-100.txt](xtreme-100.txt) | 極限奇點 | `xtreme-100` | `xtreme-10`、`xtreme-50` |

參考圖在 `apps/web/public/title-effects/<id>/frame.png`，只用來對齊材質與筆觸，不沿用造型。
四款請各開新對話產生，不要拿其中一款當另一款的參考，避免輪廓又變得相似。

## 輸出規格

- 繪圖工具輸出：一張正方形 PNG，4 欄 × 4 列共 16 格，真透明背景。
- 網站素材：`frame.gif` 256 × 256、16 格、每格 160 ms、無限循環；`frame.png` 為第 1 格。
- 每格圖案收在 224 × 224 內置中；中央半徑 60 px 內完全透明。GIF 只有單階透明，不要半透明光暈。

## 驗收

1. 四款縮到 44 px 並排，只看外輪廓就分得出來。
2. 與同類別舊款並排，金屬、寶石與筆觸像同一系列。
3. 16 格的造型與位置不變，只有光在動；第 16 格接回第 1 格不跳。
4. 中央開口沒有遮擋、底色或殘留白邊。

背景沒有去乾淨時，附上產出的圖再送這段：

```text
Edit the supplied sprite atlas only to remove the background. Alpha must be exactly 0 outside every frame and inside all 16 circular openings. No white or grey fill, no matte fringe, no checkerboard, no shadow on the backdrop. Keep the frames, colours, 4x4 grid, positions and all 16 lighting poses unchanged.
```
