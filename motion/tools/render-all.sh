#!/bin/zsh
# 一次輸出全部 Composition：MP4（60fps）＋ 透明背景 MOV（ProRes 4444）＋ 透明 WebM（VP9 alpha，網頁嵌入用）
# 用法：HF="node <skills>/hyperframes/scripts/plugin-cli.mjs" tools/render-all.sh
cd "$(dirname "$0")/.."
HF=${HF:-"npx --yes hyperframes@0.10.33"}
mkdir -p renders
for c in index:xtreme-finish spin-finish:spin-finish over-finish:over-finish burst-finish:burst-finish ranking-update:ranking-update; do
  file=${c%%:*}.html; name=${c##*:}
  eval $HF render -c $file --quality delivery --fps 60 -o renders/$name.mp4
  eval $HF render -c $file --quality delivery --fps 60 --format mov --variables "'{\"transparent\":true}'" -o renders/$name-alpha.mov
  eval $HF render -c $file --quality delivery --fps 60 --format webm --variables "'{\"transparent\":true}'" -o renders/$name-alpha.webm
done
echo "Render all complete"
