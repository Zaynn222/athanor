const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  for (const [file, size, scale, radius] of [['icon-192', 192, 0.82, 0.18], ['icon-512', 512, 0.82, 0.18], ['icon-maskable', 512, 0.64, 0]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const s = size * scale;
    await page.setContent(`<body style="margin:0"><div style="width:${size}px;height:${size}px;border-radius:${size * radius}px;background:radial-gradient(circle,#1B2756,#080C1D);display:flex;align-items:center;justify-content:center"><svg width="${s}" height="${s}" viewBox="0 0 100 100" fill="none" stroke="#D8C08A" stroke-width="2.4"><circle cx="50" cy="50" r="46"/><circle cx="50" cy="50" r="40" stroke-width="1.2"/><polygon points="50.0,12.0 54.6,38.9 76.9,23.1 61.1,45.4 88.0,50.0 61.1,54.6 76.9,76.9 54.6,61.1 50.0,88.0 45.4,61.1 23.1,76.9 38.9,54.6 12.0,50.0 38.9,45.4 23.1,23.1 45.4,38.9" fill="#D8C08A" fill-opacity=".22"/><circle cx="50" cy="50" r="7.5" fill="#A31F26"/></svg></div></body>`);
    await page.screenshot({ path: `docs/icons/${file}.png`, omitBackground: true });
    await page.close();
  }
  await browser.close();
})();
