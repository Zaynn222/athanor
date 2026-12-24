// Essai de bout en bout. Usage :
//   python3 -m http.server 8765 --directory docs
//   FILES=<dossier des PDF d'essai> node tests/e2e.js
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };
const rss = () => Math.round(execSync("ps -eo rss,args | grep -- '--type=renderer' | grep -v grep || true").toString()
  .trim().split('\n').reduce((max, l) => Math.max(max, parseInt(l) || 0), 0) / 1024);

async function run(name, device, throttle) {
  console.log(`\n=== ${name} ===`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, device);
  const page = context.pages()[0] || await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  const cdp = await context.newCDPSession(page);
  if (throttle) await cdp.send('Emulation.setCPUThrottlingRate', { rate: throttle });
  await page.goto(URL_);
  await page.evaluate(() => navigator.serviceWorker.ready);

  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n, { timeout: 90000 });
  const timed = async (action, n) => { const t = Date.now(); await action(); await shown(n); return (Date.now() - t) / 1000; };
  const add = (f) => page.setInputFiles('#file', path.join(FILES, f));
  const ink = () => page.evaluate(() => { const c = document.querySelector('#holder canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4 * 97) if (d[i] < 120) n++; return n; });
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); };

  check(await page.isVisible('#empty'), 'bibliothèque vide au départ');
  await add('abime.pdf');
  await page.waitForSelector('#toast:not([hidden])');
  check(await page.locator('.book').count() === 0, 'fichier abîmé refusé avec un message', await page.textContent('#toast'));
  errors.length = 0;

  const t0 = Date.now();
  await add('gros-scan.pdf'); await shown(1);
  check(true, 'import de 295 Mo et première page', `${(Date.now() - t0) / 1000}s, mémoire ${rss()} Mo`);
  check(await ink() > 50, 'la page contient bien du contenu');
  await page.screenshot({ path: `${SHOTS}/${name}-lecture.png` });
  await page.waitForTimeout(1500);
  check(true, 'page suivante', `${await timed(() => page.click('#next'), 2)}s`);
  check(true, 'saut à la page 250', `${await timed(() => jump(250), 250)}s`);
  check(await page.isVisible('#return'), 'bouton retour proposé');
  check(true, 'retour à la page 2', `${await timed(() => page.click('#return'), 2)}s, mémoire ${rss()} Mo`);
  // Rafale de tournes : la dernière demande doit gagner.
  for (let i = 0; i < 25; i++) await page.click('#next');
  await shown(27);
  check((await page.textContent('#position')).startsWith('Page 27 '), 'rafale de 25 tournes');
  for (let i = 0; i < 12; i++) await jump(20 + i * 22);
  await shown(262);
  check(rss() < 1200, 'mémoire après 40 pages', `${rss()} Mo`);

  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (from, to) => { await touch('touchStart', [[from, 500]]); for (let i = 1; i <= 5; i++) await touch('touchMove', [[from + (to - from) * i / 5, 500]]); await touch('touchEnd', []); };
  await swipe(320, 60); await shown(263);
  await swipe(60, 320); await shown(262);
  check(true, 'balayage du doigt dans les deux sens');
  const width = () => page.evaluate(() => document.querySelector('#holder canvas').getBoundingClientRect().width);
  const before = await width();
  await touch('touchStart', [[150, 450], [230, 450]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[150 - i * 8, 450], [230 + i * 8, 450]]);
  await touch('touchEnd', []);
  await page.waitForFunction((w) => !document.querySelector('#holder').style.transform && document.querySelector('#holder canvas').getBoundingClientRect().width > w * 1.5, before);
  check(await ink() > 20, 'zoom à deux doigts', `x${(await width() / before).toFixed(1)}`);
  await touch('touchStart', [[60, 450], [320, 450]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[60 + i * 15, 450], [320 - i * 15, 450]]);
  await touch('touchEnd', []);
  await page.waitForFunction((w) => !document.querySelector('#holder').style.transform && Math.abs(document.querySelector('#holder canvas').getBoundingClientRect().width - w) < 3, before);
  check((await page.textContent('#position')).startsWith('Page 262 '), 'dézoom, sans tourner la page');

  await page.click('#mark'); await page.fill('#markName', 'essai'); await page.press('#markName', 'Enter');
  check(await page.isVisible('#place'), '« Entrée » ne ferme pas la fenêtre du ruban');
  await page.fill('#markName', 'Étoile <b>du régule</b>'); await page.click('.choice >> nth=4');
  check(await page.locator('#ribbons .ribbon').count() === 1, 'ruban posé');
  await jump(10); await shown(10);
  check(await page.locator('#ribbons .ribbon').count() === 0, 'pas de ruban sur une autre page');
  await page.click('#mark'); await page.click('.choice >> nth=1');
  await page.click('#myMarks');
  check((await page.locator('.mark-text strong').allTextContents()).join('|') === 'Antimoine|Étoile <b>du régule</b>', 'liste triée par page, texte non interprété');
  await page.screenshot({ path: `${SHOTS}/${name}-rubans.png` });
  await page.click('.mark-go >> nth=1'); await shown(262);
  check(true, 'ruban touché : retour à sa page');

  await page.reload();
  await page.waitForSelector('.book');
  check((await page.textContent('.book-meta')).startsWith('Page 262 sur 287'), 'progression conservée après fermeture');
  const t1 = Date.now();
  await page.click('.book-open'); await shown(262);
  check(await page.locator('#ribbons .ribbon').count() === 1, 'reprise à la bonne page avec son ruban', `${(Date.now() - t1) / 1000}s`);
  await page.goBack(); await page.waitForSelector('#library:not([hidden])');
  check(true, 'bouton retour d’Android : bibliothèque');

  await add('gros-scan.pdf'); await shown(262);
  await page.click('#back');
  await page.waitForSelector('.book');
  check(await page.locator('.book').count() === 1, 'pas de doublon');

  await add('texte-3000.pdf'); await shown(1);
  check(true, 'livre de 3000 pages : saut à la fin', `${await timed(() => jump(99999), 3000)}s`);
  check(await page.isDisabled('#next'), 'pas de page après la dernière');
  await jump(1500); await shown(1500);
  await page.click('#settingsButton'); await page.click('#info'); console.log(await page.textContent('#measureText')); await page.click('#measures button'); await page.click('#settings button:has-text("Fermer")');
  await page.screenshot({ path: `${SHOTS}/${name}-texte.png` });
  await page.click('#back');

  await add('jpx.pdf'); await shown(1);
  check(await ink() > 50, 'images JPEG 2000 (scans) affichées');
  await page.click('#back');

  await page.waitForSelector('.book');
  await page.screenshot({ path: `${SHOTS}/${name}-bibliotheque.png` });
  await page.click('.book:has-text("jpx") .icon-button'); await page.click('#confirm button[value=cancel]');
  check(await page.locator('.book').count() === 3, 'annuler ne supprime rien');
  await page.click('.book:has-text("jpx") .icon-button'); await page.click('#confirmOk');
  await page.waitForFunction(() => document.querySelectorAll('.book').length === 2);
  check(true, 'livre retiré après confirmation');

  await context.setOffline(true);
  await page.reload(); await page.waitForSelector('.book');
  await page.click('.book:has-text("gros-scan") .book-open'); await shown(262);
  check(true, 'fonctionne sans internet');

  const small = await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.offsetParent && (b.getBoundingClientRect().height < 40)).map((b) => b.id || b.className));
  check(small.length === 0, 'boutons assez grands', small.join());
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 5).join(' | '));
  await context.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true }, 4);
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true }, 4);
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
