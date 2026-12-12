// ============================================================================
// BX Player：把 Composition 即時嵌入 Web 賽事系統（不需預先渲染影片）
//
//   import { mountBX } from "/motion/embed/bx-player.js";
//   const p = await mountBX(document.querySelector("#overlay"), {
//     comp: "xtreme-finish",                // xtreme-finish | spin-finish | over-finish | burst-finish | ranking-update | advance
//     vars: { winnerName: "KAITO", scoreBefore: 1, scoreAfter: 4 },
//     alpha: true,                          // 透明背景，疊在直播畫面上
//     onEnd: () => p.destroy(),
//   });
//   p.play();  p.seek(1.2);  p.pause();
//
// 需與 motion/ 同源（iframe 內直接呼叫時間軸）。跨網域時請改用預先渲染的 WebM（alpha）/ MP4。
// ============================================================================
const FILES = {
  "xtreme-finish": "index.html",
  "spin-finish": "spin-finish.html",
  "over-finish": "over-finish.html",
  "burst-finish": "burst-finish.html",
  "ranking-update": "ranking-update.html",
  advance: "advance.html",
};

export async function mountBX(container, { comp = "xtreme-finish", vars = {}, alpha = false, base = new URL("../", import.meta.url).href, onEnd } = {}) {
  const url = new URL(FILES[comp] ?? FILES["xtreme-finish"], base);
  url.searchParams.set("vars", JSON.stringify(vars));
  if (alpha) url.searchParams.set("alpha", "1");

  const frame = document.createElement("iframe");
  frame.src = url.href;
  frame.setAttribute("allowtransparency", "true");
  Object.assign(frame.style, { position: "absolute", left: "0", top: "0", width: "1920px", height: "1080px", border: "0",
    background: "transparent", transformOrigin: "0 0", pointerEvents: "none",
    colorScheme: "normal" }); // 和 iframe 內文件配色一致，外層是深色配色時才不會變成白底
  container.style.position ||= "relative";
  container.style.overflow = "hidden";
  container.appendChild(frame);

  const fit = () => { frame.style.transform = `scale(${container.clientWidth / 1920})`; };
  const ro = new ResizeObserver(fit);
  ro.observe(container);
  fit();

  // 等待 composition 建好（字型、圖片、3D 初始化完成後才會出現 __bx）
  const bx = await new Promise((resolve) => {
    const check = () => { const w = frame.contentWindow; if (w?.__bx) resolve(w.__bx); else setTimeout(check, 50); };
    frame.addEventListener("load", check, { once: true });
  });
  bx.tl.eventCallback("onComplete", () => onEnd?.());

  return {
    duration: bx.duration,
    play: () => bx.tl.play(0),
    pause: () => bx.tl.pause(),
    seek: (t) => { bx.tl.pause(); bx.tl.seek(t); bx.render(t); },
    destroy: () => { ro.disconnect(); frame.remove(); },
  };
}
