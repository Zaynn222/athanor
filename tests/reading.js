// Essais de la recherche, du sommaire, du carnet et de l'affichage (mêmes prérequis que e2e.js).
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  const page = context.pages()[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n, { timeout: 90000 });
  const add = (f) => page.setInputFiles('#file', path.join(FILES, f));
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };
  const closeDialog = (id) => page.click(`#${id} button:has-text("Fermer")`);
  const search = async (word) => {
    await page.click('#searchButton'); await page.fill('#searchInput', word); await page.press('#searchInput', 'Enter');
    await page.waitForFunction(() => /Trouvé|Aucun|pages scannées|deux lettres|précisez/.test(document.querySelector('#searchStatus').textContent), null, { timeout: 120000 });
    return page.textContent('#searchStatus');
  };
  const results = () => page.locator('.result strong').allTextContents();

  await add('sommaire.pdf'); await shown(1);

  // Sommaire
  await page.click('#gotoButton');
  await page.waitForFunction(() => document.querySelectorAll('.chapter').length === 3);
  check((await page.locator('.chapter').allTextContents()).join('|') === 'Œuvre au noir1|Le creuset3|Œuvre au rouge5', 'sommaire avec ses pages, sous-chapitre et destination nommée');
  await page.screenshot({ path: `${SHOTS}/${name}-sommaire.png` });
  await page.click('.chapter >> nth=2'); await shown(5);
  check(await page.isVisible('#return'), 'un chapitre mène à sa page, retour possible');
  await jump(1);

  // Recherche
  await search('CREUSET');
  check((await results()).join('|') === 'Page 1|Page 3 · 2 fois', 'majuscules ignorées, mot coupé en fin de ligne retrouvé', (await results()).join('|'));
  await page.screenshot({ path: `${SHOTS}/${name}-recherche.png` });
  await page.click('.result >> nth=1'); await shown(3);
  check(await page.locator('.found').count() === 2 && await page.isVisible('#searchChip'), 'les deux mots sont entourés sur la page');
  await jump(1);
  check(await page.locator('.found').count() === 2, 'mot coupé entouré sur ses deux lignes');
  await page.screenshot({ path: `${SHOTS}/${name}-trouve.png` });
  await search('regule etoile');
  check((await results()).join() === 'Page 1' && (await page.textContent('.result mark')) === 'régule étoilé', 'sans accents : trouvé, extrait avec accents');
  await closeDialog('search'); await search('oeuf');
  check((await results()).join() === 'Page 5', '« oeuf » trouve « œuf »');
  await closeDialog('search'); await search('zzz');
  check((await results()).length === 0 && (await page.textContent('#searchStatus')).includes('1 page(s) sans texte'), 'rien trouvé, page sans texte signalée');
  await page.click('#clearSearch');
  check(await page.locator('.found').count() === 0 && await page.isHidden('#searchChip'), 'recherche effacée');
  await closeDialog('search');

  // Carnet
  await jump(3); await page.click('#notebookButton');
  await page.fill('#notebookText', 'Impression : le feu doit être doux.');
  await page.click('#stamp'); await page.keyboard.type('voir le creuset');
  check(await page.inputValue('#notebookText') === 'Impression : le feu doit être doux.\n[p. 3] voir le creuset', 'numéro de page inséré dans le carnet');
  await page.screenshot({ path: `${SHOTS}/${name}-carnet.png` });
  await page.reload(); await page.click('.book-open'); await shown(3);
  await page.click('#notebookButton');
  check((await page.inputValue('#notebookText')).endsWith('voir le creuset'), 'carnet conservé après fermeture brutale');
  await closeDialog('notebook');

  // Sauvegarde et fusion du carnet
  await page.click('#back'); await page.waitForSelector('.book');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  const file = path.join(SHOTS, `${name}-carnet.json`);
  await download.saveAs(file);
  await page.click('.book-open'); await shown(3);
  await page.click('#notebookButton'); await page.fill('#notebookText', 'Nouveau texte.'); await closeDialog('notebook');
  await page.click('#back'); await page.waitForSelector('.book');
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await page.setInputFiles('#backupFile', file);
    await page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration'));
  }
  await page.click('.book-open'); await shown(3); await page.click('#notebookButton');
  const merged = await page.inputValue('#notebookText');
  check(merged.startsWith('Nouveau texte.') && merged.split('voir le creuset').length === 2, 'restaurer garde les deux carnets, sans répéter');
  await closeDialog('notebook');

  // Modes et recadrage
  await jump(1);
  const sizes = () => page.evaluate(() => {
    const word = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent.startsWith('Première'));
    const f = document.querySelector('.frame').getBoundingClientRect(), w = word.getBoundingClientRect();
    return { word: w.width, frame: f.width, left: w.left - f.left, inside: w.left >= f.left && w.right <= f.right + 1 };
  });
  await page.locator('.textLayer span', { hasText: 'Première' }).dblclick({ position: { x: 20, y: 8 } });
  await page.click('#colors button >> nth=0');
  const offset = () => page.evaluate(() => { const a = document.querySelector('.hl').getBoundingClientRect(); const w = [...document.querySelectorAll('.textLayer span')].find((s) => s.textContent.startsWith('Première')).getBoundingClientRect(); return [(a.left - w.left) / w.width, (a.top - w.top) / w.height, a.width / w.width]; });
  const beforeCrop = await sizes(), placed = await offset();
  await page.click('#settingsButton'); await page.check('#cropToggle'); await page.click('#themes [data-theme=sepia]');
  await page.screenshot({ path: `${SHOTS}/${name}-reglages.png` });
  await closeDialog('settings');
  await page.waitForFunction((w) => document.querySelector('.textLayer span')?.getBoundingClientRect().width > w * 1.3 && !document.querySelector('#holder').classList.contains('loading'), beforeCrop.word);
  const after = await sizes(), placedAfter = await offset();
  check(after.inside && after.word > beforeCrop.word * 1.3, 'marges rognées : texte agrandi', `x${(after.word / beforeCrop.word).toFixed(1)}`);
  check(placed.every((v, i) => Math.abs(v - placedAfter[i]) < 0.08), 'le surlignage reste sur son mot');
  await page.screenshot({ path: `${SHOTS}/${name}-sepia.png` });
  await page.click('#settingsButton'); await page.click('#themes [data-theme=nuit]'); await closeDialog('settings');
  await page.screenshot({ path: `${SHOTS}/${name}-nuit.png` });
  check(await page.evaluate(() => getComputedStyle(document.querySelector('.sheet canvas')).filter.includes('invert')), 'mode nuit');
  await jump(6); // page presque entièrement graphique
  check(await page.locator('.frame').count() === 1, 'page avec une seule figure affichée');
  await page.reload(); await page.click('.book-open'); await shown(6);
  check(await page.evaluate(() => document.body.dataset.theme === 'nuit'), 'réglages retenus');
  await page.click('#settingsButton'); await page.click('#themes [data-theme=clair]'); await page.uncheck('#cropToggle'); await closeDialog('settings');

  // Pages scannées : pas de texte à chercher.
  await page.click('#back'); await add('jpx.pdf'); await shown(1);
  check((await search('antimoine')).includes('pages scannées'), 'livre scanné : explication claire');
  await closeDialog('search');

  // Recadrage d'un scan bruité.
  await page.click('#settingsButton'); await page.check('#cropToggle'); await closeDialog('settings');
  await page.waitForFunction(() => { const f = document.querySelector('.frame'), s = f?.querySelector('.sheet'); return s && f.offsetWidth < s.offsetWidth * 0.95; });
  check(true, 'marges d’un scan rognées malgré le grain');
  await page.screenshot({ path: `${SHOTS}/${name}-scan-rogne.png` });
  await page.click('#settingsButton'); await page.uncheck('#cropToggle'); await closeDialog('settings');

  // Gros livre : recherche longue, interrompue puis complète.
  await page.click('#back'); await add('texte-3000.pdf'); await shown(1);
  await page.click('#searchButton'); await page.fill('#searchInput', 'page 2999.'); await page.press('#searchInput', 'Enter');
  await page.waitForFunction(() => document.querySelector('#searchStatus').textContent.startsWith('Recherche'));
  await closeDialog('search');
  const t = Date.now(); await page.click('#next'); await shown(2);
  check(Date.now() - t < 3000, 'on tourne les pages pendant la recherche', `${(Date.now() - t) / 1000}s`);
  await page.click('#back'); await page.waitForSelector('.book');
  await page.click('.book:has-text("texte-3000") .book-open'); await shown(2);
  const start = Date.now();
  await search('page 2999.');
  check((await results())[0] === 'Page 2999 · 30 fois', 'recherche dans 3 000 pages', `${(Date.now() - start) / 1000}s`);
  await closeDialog('search');
  await search('antimoine');
  check((await results()).length === 300, 'résultats limités à 300 pages');
  await closeDialog('search');

  const overflow = await page.evaluate(() => [...document.querySelectorAll('.top button, .bar button')].filter((b) => b.offsetParent).filter((b) => b.getBoundingClientRect().right > window.innerWidth + 1 || b.getBoundingClientRect().left < -1).length);
  check(overflow === 0, 'tous les boutons tiennent dans l’écran');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await context.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
