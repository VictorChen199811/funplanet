const { chromium } = require('playwright');
const CSS = `
.bx-banner{--a:#7ad7f0;--as:#b7f3ff;position:relative;display:block;margin:0 0 24px;padding:1.5px;text-decoration:none;
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);
  background:linear-gradient(160deg,var(--as),rgb(232 241 255/22%) 30%,var(--a) 70%,#e4c56a)}
.bx-face{display:grid;grid-template-columns:minmax(0,1fr) 96px;gap:16px;align-items:center;padding:16px;
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px);
  background:linear-gradient(110deg,#121d36,#070b16 55%,rgb(48 78 160/40%))}
.bx-wide{font-family:'Archivo Variable',sans-serif;font-stretch:125%;font-variation-settings:'wdth' 125;font-weight:900;text-transform:uppercase}
.bx-eye{font-size:11px;letter-spacing:.06em;color:var(--a)}
.bx-title{margin-top:4px;font-size:24px;line-height:1.1;color:#e8f1ff}
.bx-title em{font-style:normal;color:var(--a)}
.bx-sub{margin-top:8px;font-size:15px;color:#e8f1ff}
.bx-sub b{color:#e4c56a}
.bx-bar{position:relative;height:6px;margin-top:10px;background:rgb(232 241 255/10%)}
.bx-bar i{position:absolute;inset:0 auto 0 0;width:70%;background:linear-gradient(90deg,var(--a),#e4c56a);box-shadow:0 0 10px rgb(228 197 106/50%)}
.bx-meta{display:flex;justify-content:space-between;margin-top:4px;font-size:11px;color:rgb(232 241 255/55%)}
.bx-pic{display:grid;place-items:center;aspect-ratio:1;font-size:44px;font-weight:600;color:var(--a);
  background:radial-gradient(circle,rgb(122 215 240/22%) 1px,transparent 1.4px) 0 0/7px 7px,linear-gradient(rgb(122 215 240/8%),rgb(48 78 160/38%)),#0c1426}
.bx-cta{grid-column:1/-1;display:flex;align-items:center;justify-content:center;min-height:48px;font-weight:600;letter-spacing:.1em;color:#04141c;background:var(--a);
  clip-path:polygon(12px 0,100% 0,100% calc(100% - 12px),calc(100% - 12px) 100%,0 100%,0 12px)}
.bx-badge{display:inline-block;margin-bottom:8px;padding:2px 8px;font-size:11px;font-weight:600;background:#b39dff;color:#0b0620}
@media(min-width:900px){.bx-face{grid-template-columns:120px minmax(0,1fr) auto;padding:20px 24px}.bx-pic{grid-row:1;grid-column:1}.bx-cta{grid-column:auto;padding:0 32px}.bx-title{font-size:30px}}
/* 底部導覽：中間凸起的挑戰鈕 */
.bx-navitem{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding-bottom:9px;font-size:13px;font-weight:600;color:#e4c56a;text-decoration:none}
.bx-gem{position:absolute;top:-18px;left:50%;width:46px;height:46px;translate:-50% 0;rotate:45deg;
  background:linear-gradient(135deg,#7ad7f0,#304ea0);border:2px solid #e4c56a;box-shadow:0 0 16px rgb(122 215 240/55%)}
.bx-gem-in{position:absolute;top:-6px;left:50%;translate:-50% 0;font-size:20px;font-weight:900;color:#04141c;font-family:'Archivo Variable',sans-serif}
/* 桌機側欄 */
.bx-side{display:grid;gap:2px;margin:-8px 0 16px;padding:10px 12px;text-decoration:none;color:#e8f1ff;font-size:15px;font-weight:600;
  background:rgb(10 16 32/78%);box-shadow:inset 0 0 0 1.5px #7ad7f0, 0 0 18px rgb(122 215 240/25%);
  clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px)}
.bx-side small{font-size:12px;font-weight:400;color:#e4c56a}
`;
const BANNER = `<a class="bx-banner" href="/mock/challenges"><div class="bx-face">
  <div><span class="bx-badge">魔王・黑曜龍 限時登場</span><p class="bx-wide bx-eye">Boss Challenge · 館主挑戰</p>
  <p class="bx-title">挑戰<em>館主・阿傑</em></p>
  <p class="bx-sub">你已 <b>7</b> 勝，再 <b>3</b> 勝得頭像框「館主認證」</p>
  <div class="bx-bar"><i></i></div><div class="bx-meta"><span>STAGE 2/4</span><span>7 / 10 WINS</span></div></div>
  <div class="bx-pic">館</div>
  <span class="bx-cta">去挑戰</span></div></a>`;
(async () => {
  const b = await chromium.launch();
  for (const [n,w,h] of [['entry-mobile',375,812],['entry-desktop',1280,800]]) {
    const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 2 });
    await p.goto('http://localhost:5173/'); await p.waitForTimeout(2500);
    await p.addStyleTag({ content: CSS });
    await p.evaluate(({ BANNER }) => {
      // A：首頁橫幅，放在賽季標題下方、遊戲頁籤上方
      const tabs = document.querySelector('main .tabs') || document.querySelector('.tabs');
      const row = getComputedStyle(tabs.parentElement).display === 'flex' ? tabs.parentElement : tabs;
      row.insertAdjacentHTML('beforebegin', BANNER);
    }, { BANNER });
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${process.argv[2]}/entry-home-banner-${n}.png` });
  }
  await b.close();
})();
