const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const dir = __dirname;
  const out = process.argv[2];
  const jobs = [
    ['1-member-list', 375], ['2-member-detail', 375], ['3-member-records', 375], ['4-player-profile', 375],
    ['5-admin-record', 1200], ['6-admin-settings', 1200],
  ];
  for (const [n, w] of jobs) {
    const p = await b.newPage({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2 });
    await p.goto(`file://${dir}/${n}.html`);
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${n}.png`, fullPage: true });
    await p.close();
  }
  await b.close();
})();
