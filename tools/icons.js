const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  for (const [file, size, scale, radius] of [['icon-192', 192, 0.62, 0.18], ['icon-512', 512, 0.62, 0.18], ['icon-maskable', 512, 0.5, 0]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    const s = size * scale;
    await page.setContent(`<body style="margin:0"><div style="width:${size}px;height:${size}px;border-radius:${size * radius}px;background:#0E1630;display:flex;align-items:center;justify-content:center"><svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="#E8EDF5" stroke-width="1.3" stroke-linecap="round"><circle cx="12" cy="16" r="6"/><path stroke="#C0303C" d="M12 10V2M8.5 5h7"/></svg></div></body>`);
    await page.screenshot({ path: `docs/icons/${file}.png`, omitBackground: true });
    await page.close();
  }
  await browser.close();
})();
