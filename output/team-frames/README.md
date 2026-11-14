# 戰隊前三名專屬頭像框

使用內建 image_gen 繪圖工具獨立製作，採一致的星際裝甲環、側邊隊徽飾片與盾形晶石。

- gold：冠軍，香檳金與琥珀晶石，三層側飾。
- silver：亞軍，白銀與冰藍晶石，雙層側飾。
- bronze：季軍，赤銅與暖桃晶石，單層側飾。

網站素材位於 apps/web/public/team-frames/<色系>/：frame.gif 為 256 × 256、16 格、每格 160 ms、2.56 秒循環；frame.png 為靜態與減少動態效果備援。

中央與外側透明。GIF 使用單階透明，已逐格檢查中央半徑 60 px 無遮擋。動畫由圖檔提供，CSS 只負責定位與尺寸。

排行榜依所選賽季的戰隊名次套用，第四名起無框。這三款獨立於個人稱號，不授予或修改任何會員稱號。

sources/ 保存原始繪圖分格圖，*-prompt.txt 保存提示詞，generation-manifest.json 保存生成來源。執行 python3 output/team-frames/build.py 可重新編碼，需要 ImageMagick 與 Pillow。
