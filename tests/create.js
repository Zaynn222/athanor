// Essais du dessin, des gravures et de l'export en document (mêmes prérequis que e2e.js).
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

async function session(device, errors) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  const page = context.pages()[0];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (a, b) => { await touch('touchStart', [a]); for (let i = 1; i <= 8; i++) await touch('touchMove', [[a[0] + (b[0] - a[0]) * i / 8, a[1] + (b[1] - a[1]) * i / 8]]); await touch('touchEnd', []); };
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n, { timeout: 90000 });
  const add = (f) => page.setInputFiles('#file', path.join(FILES, f));
  const save = async (click, name) => {
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), click()]);
    const file = path.join(SHOTS, name);
    await download.saveAs(file);
    return { file, name: download.suggestedFilename() };
  };
  const close = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, context, touch, drag, shown, add, save, close };
}
// Part de pixels sombres d'une image affichée.
const darkness = (page, selector) => page.evaluate(async (selector) => {
  const img = document.querySelector(selector); await img.decode();
  const c = new OffscreenCanvas(img.naturalWidth, img.naturalHeight).getContext('2d'); c.drawImage(img, 0, 0);
  const d = c.getImageData(0, 0, img.naturalWidth, img.naturalHeight).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 120) n++;
  return { share: n / (d.length / 4), width: img.naturalWidth, height: img.naturalHeight };
}, selector);

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const { page, touch, drag, shown, add, save, close } = await session(device, errors);
  const strokes = () => page.locator('.ink path').count();
  const box = () => page.locator('.sheet').boundingBox();
  const closeDialog = (id) => page.click(`#${id} button:has-text("Fermer")`);

  await add('sommaire.pdf'); await shown(1);
  await page.click('#highlight'); await page.click('#tools [data-tool=dessin]');
  let b = await box();
  const at = (x, y) => [b.x + b.width * x, b.y + b.height * y];
  await drag(at(0.2, 0.4), at(0.8, 0.4));
  await page.click('#inks [data-ink=rouge]'); await page.click('#thick');
  await drag(at(0.2, 0.5), at(0.8, 0.55));
  await drag(at(0.3, 0.6), at(0.3, 0.7));
  check(await strokes() === 3 && (await page.textContent('#position')).startsWith('Page 1 '), 'trois traits, la page ne tourne pas');
  const line = await page.locator('.ink path >> nth=0').boundingBox();
  check(Math.abs(line.x - at(0.2, 0.4)[0]) < 3 && Math.abs(line.width - b.width * 0.6) < 5, 'le trait suit le doigt');
  await page.screenshot({ path: `${SHOTS}/${name}-dessin.png` });
  await page.click('#undo');
  check(await strokes() === 2, 'annuler retire le dernier trait');
  await page.click('#eraser'); await drag(at(0.5, 0.35), at(0.5, 0.45));
  check(await strokes() === 1, 'la gomme efface le trait touché, lui seul');
  await page.click('#eraser');
  // Zoom à deux doigts : aucun trait ne doit rester.
  await touch('touchStart', [at(0.4, 0.3)]); await touch('touchStart', [at(0.4, 0.3), at(0.6, 0.3)]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [at(0.4 - i * 0.03, 0.3), at(0.6 + i * 0.03, 0.3)]);
  await touch('touchEnd', []);
  await page.waitForFunction((w) => !document.querySelector('#holder').style.transform && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('.sheet').offsetWidth > w * 1.3, b.width);
  check(await strokes() === 1, 'zoomer ne laisse pas de gribouillis');
  const mid = await page.locator('#stage').boundingBox();
  const c = [mid.x + mid.width / 2, mid.y + mid.height / 2];
  await touch('touchStart', [[c[0] - 150, c[1]], [c[0] + 150, c[1]]]);
  for (let i = 1; i <= 8; i++) await touch('touchMove', [[c[0] - 150 + i * 17, c[1]], [c[0] + 150 - i * 17, c[1]]]);
  await touch('touchEnd', []);
  await page.waitForFunction((w) => !document.querySelector('#holder').style.transform && Math.abs(document.querySelector('.sheet').offsetWidth - w) < 3, b.width);
  const panel = await page.locator('#zoneHint').boundingBox(), stage = await page.locator('#stage').boundingBox();
  check(panel.y + panel.height <= stage.y + 1 && panel.height < 200, 'les outils ne cachent pas la page', `${Math.round(panel.height)} px`);
  if (await page.evaluate(() => document.querySelector('#stage').scrollHeight > document.querySelector('#stage').clientHeight + 20)) {
    const view = await page.locator('#stage').boundingBox(), x = view.x + view.width / 2, y = view.y + view.height * 0.7;
    const before = await strokes();
    await touch('touchStart', [[x - 60, y]]); await touch('touchStart', [[x - 60, y], [x + 60, y]]);
    for (let i = 1; i <= 6; i++) await touch('touchMove', [[x - 60, y - i * 20], [x + 60, y - i * 20]]);
    await touch('touchEnd', []);
    await page.waitForFunction(() => document.querySelector('#stage').scrollTop > 40);
    check(await strokes() === before, 'deux doigts déplacent la page sans dessiner');
  }
  await page.click('#zoneDone');
  await page.reload(); await page.click('.book-open'); await shown(1);
  check(await strokes() === 1, 'dessin conservé après fermeture brutale');

  // Gravure (la page 6 contient un carré noir), en mode nuit.
  await page.click('#gotoButton'); await page.fill('#pageNumber', '6'); await page.click('#gotoForm button[value=ok]'); await shown(6);
  await page.click('#settingsButton'); await page.click('#themes [data-theme=nuit]'); await closeDialog('settings');
  await page.click('#highlight'); await page.click('#tools [data-tool=gravure]');
  b = await box();
  const sx = b.width / 595, sy = b.height / 842;
  await drag([b.x + 190 * sx, b.y + 332 * sy], [b.x + 410 * sx, b.y + 552 * sy]);
  await page.waitForSelector('#gravureImage[src]');
  const dark = await darkness(page, '#gravureImage');
  check(dark.share > 0.7 && dark.width >= 800 && Math.abs(dark.width / dark.height - 1) < 0.05, 'figure découpée nette, aux couleurs d’origine', `${dark.width}×${dark.height}, ${Math.round(dark.share * 100)} % sombre`);
  await page.fill('#gravureTitle', 'Le carré & <l’étoile>'); await page.press('#gravureTitle', 'Enter');
  check(await page.isVisible('#gravure'), '« Entrée » ne ferme pas la gravure');
  await page.fill('#gravureNote', 'À comparer\navec le livre II.');
  await page.screenshot({ path: `${SHOTS}/${name}-gravure.png` });
  await closeDialog('gravure');
  await page.click('#zoneDone');
  b = await box();
  await page.touchscreen.tap(b.x + 190 * sx, b.y + 332 * sy);
  await page.waitForSelector('#gravure[open]');
  check(await page.inputValue('#gravureTitle') === 'Le carré & <l’étoile>', 'le coin de la gravure la rouvre');
  await closeDialog('gravure');
  await page.click('#settingsButton'); await page.click('#themes [data-theme=clair]'); await closeDialog('settings');

  // Quelques notes, puis les listes.
  await page.click('#gotoButton'); await page.fill('#pageNumber', '1'); await page.click('#gotoForm button[value=ok]'); await shown(1);
  await page.locator('.textLayer span', { hasText: 'Première' }).dblclick({ position: { x: 20, y: 6 } });
  await page.click('#addNote'); await page.fill('#note', 'Note "importante"'); await page.click('#editTags .chip:has-text("Important")'); await page.click('#editor .primary');
  await page.click('#mark'); await page.fill('#markName', 'Début'); await page.click('.choice >> nth=0');
  await page.click('#notebookButton'); await page.fill('#notebookText', 'Carnet : première ligne.\nSeconde ligne \u0007 étrange.'); await closeDialog('notebook');
  await page.click('#myMarks');
  check(await page.locator('.mark').count() === 4, 'liste : ruban, surlignage, gravure et dessin');
  await page.screenshot({ path: `${SHOTS}/${name}-liste.png` });
  await page.click('#filters .chip:has-text("Gravures")'); check(await page.locator('.mark').count() === 1, 'filtre Gravures');
  await page.click('#filters .chip:has-text("Dessins")'); check(await page.locator('.mark').count() === 1, 'filtre Dessins');
  await page.click('#filters .chip:has-text("Tout")');
  const one = await save(() => page.click('#exportBook'), `${name}-notes.docx`);
  check(/^athanor-notes-sommaire-.*\.docx$/.test(one.name), 'export d’un livre', one.name);

  // Cabinet et export depuis la bibliothèque.
  await page.click('#back'); await page.waitForSelector('.book');
  await page.click('#cabinetButton'); await page.waitForSelector('.thumb img[src]');
  await page.screenshot({ path: `${SHOTS}/${name}-cabinet.png` });
  await page.click('.thumb'); await page.waitForSelector('#gravureImage[src]');
  await page.click('#gravurePage'); await shown(6);
  check(true, 'du cabinet à la page de la gravure, livre rouvert');
  await page.click('#back'); await page.waitForSelector('.book');
  await save(() => page.click('#exportAll'), `${name}-tout.docx`);
  check(true, 'export de tous les livres');
  const backup = await save(() => page.click('#backup'), `${name}-creations.json`);
  const size = fs.statSync(backup.file).size;
  check(size < 5000, 'sauvegarde légère (images non copiées)', `${size} octets`);

  // Effacement d'une gravure, puis restauration.
  await page.click('#cabinetButton'); await page.click('.thumb'); await page.click('#gravureRemove'); await page.click('#confirm button[value=cancel]');
  await page.click('#gravureRemove'); await page.click('#confirmOk');
  await page.waitForSelector('#noGravures:not([hidden])');
  check(await page.locator('.thumb').count() === 0, 'gravure effacée après confirmation');
  await closeDialog('cabinet');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await close();

  const fresh = await session(device, errors);
  await fresh.page.setInputFiles('#backupFile', backup.file);
  await fresh.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration'));
  await fresh.add('sommaire.pdf'); await fresh.shown(6);
  check(true, 'appareil neuf : reprise à la page de la sauvegarde');
  await fresh.page.click('#gotoButton'); await fresh.page.fill('#pageNumber', '1'); await fresh.page.click('#gotoForm button[value=ok]'); await fresh.shown(1);
  check(await fresh.page.locator('.ink path').count() === 1, 'appareil neuf : dessin retrouvé');
  await fresh.page.click('#back'); await fresh.page.waitForSelector('.book');
  await fresh.page.click('#cabinetButton'); await fresh.page.waitForSelector('.thumb img[src]');
  check((await darkness(fresh.page, '.thumb img')).share > 0.7, 'appareil neuf : gravure redécoupée dans le PDF');
  await fresh.page.click('#cabinet button:has-text("Fermer")');
  await fresh.page.click('.book .icon-button'); await fresh.page.click('#confirmOk');
  await fresh.page.waitForSelector('#empty:not([hidden])');
  const left = await fresh.page.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('gravures'); const names = []; for await (const n of d.keys()) names.push(n); return names.length; });
  check(left === 0, 'retirer un livre efface aussi ses images');
  await fresh.close();
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
