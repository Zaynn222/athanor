// Essais des surlignages, notes, étiquettes et sauvegardes (mêmes prérequis que e2e.js).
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
  await page.waitForSelector('#splash', { state: 'hidden' });
  const cdp = await context.newCDPSession(page);
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n, { timeout: 90000 });
  const add = (f) => page.setInputFiles('#file', path.join(FILES, f));
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };
  const close = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, context, cdp, shown, add, jump, close };
}

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const { page, cdp, shown, add, jump, close } = await session(device, errors);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const drag = async (a, b) => { await touch('touchStart', [a]); for (let i = 1; i <= 6; i++) await touch('touchMove', [[a[0] + (b[0] - a[0]) * i / 6, a[1] + (b[1] - a[1]) * i / 6]]); await touch('touchEnd', []); };
  const count = () => page.locator('.hl').count();

  await add('texte-3000.pdf'); await shown(1);
  await page.waitForSelector('.textLayer span');

  // Le simulateur ne sait pas faire d'appui long : on choisit un mot par double-clic.
  // (L'appui long est à vérifier sur la tablette.)
  const word = await page.locator('.textLayer span', { hasText: 'ligne 3 de la page 1.' }).boundingBox();
  const at = [word.x + word.width * 0.25, word.y + word.height / 2];
  await page.mouse.dblclick(...at);
  await page.waitForTimeout(500);
  const picked = await page.evaluate(() => document.getSelection().toString().trim());
  check(picked.length > 0 && await page.isVisible('#colorBar'), 'un mot est choisi, les couleurs apparaissent', `« ${picked} »`);
  await page.click('#colors button >> nth=1');
  check(await count() === 1 && await page.isHidden('#colorBar'), 'mot surligné');
  const hl = await page.locator('.hl').boundingBox();
  check(Math.abs(hl.y + hl.height / 2 - at[1]) < 6 && at[0] > hl.x - 30 && at[0] < hl.x + hl.width + 30, 'surlignage bien placé sur le mot', `${Math.round(hl.width)}×${Math.round(hl.height)}`);

  // Passage sur deux lignes, puis note et étiquettes.
  await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.textLayer span')].filter((s) => /ligne (7|8) de/.test(s.textContent));
    const range = document.createRange(); range.setStart(spans[0].firstChild, 3); range.setEnd(spans[1].firstChild, 20);
    document.getSelection().removeAllRanges(); document.getSelection().addRange(range);
  });
  await page.waitForSelector('#colorBar:not([hidden])');
  await page.click('#addNote');
  await page.waitForSelector('#editor[open]');
  check(await count() === 3, 'passage de deux lignes : deux bandes');
  await page.fill('#note', 'Comparer avec <img src=x onerror=alert(1)> le livre II.');
  await page.click('#editTags .chip:has-text("À revoir")');
  await page.fill('#newTag', 'Régule'); await page.press('#newTag', 'Enter');
  check(await page.isVisible('#editor'), '« Entrée » ajoute l’étiquette sans fermer');
  await page.screenshot({ path: `${SHOTS}/${name}-note.png` });
  await page.goBack().catch(() => {}); // fermeture sans bouton
  await page.reload(); await page.click('.book-open'); await shown(1);
  check(await count() === 3 && await page.locator('.note-badge').count() === 1, 'surlignages et note conservés après fermeture brutale');

  const badge = await page.locator('.hl >> nth=2').boundingBox();
  await page.touchscreen.tap(badge.x + badge.width / 2, badge.y + badge.height / 2);
  await page.waitForSelector('#editor[open]');
  check((await page.inputValue('#note')).startsWith('Comparer'), 'toucher un surlignage l’ouvre avec sa note');
  check(await page.locator('#editTags .chip[aria-pressed=true]').count() === 2, 'deux étiquettes retenues');
  await page.click('#editColors button >> nth=2');
  await page.click('#editor .primary');
  await page.screenshot({ path: `${SHOTS}/${name}-surligne.png` });
  const margin = await page.locator('.note-badge').boundingBox();
  await page.touchscreen.tap(margin.x + margin.width / 2, margin.y + margin.height / 2);
  await page.waitForSelector('#editor[open]');
  check(true, 'la pastille dans la marge ouvre la note');
  await page.click('#editor .primary');

  // Zone encadrée au doigt, sur une page scannée.
  await page.click('#back'); await add('jpx.pdf'); await shown(1);
  await page.click('#highlight');
  const box = await page.locator('.sheet').boundingBox();
  await drag([box.x + 60, box.y + 120], [box.x + 260, box.y + 220]);
  await page.waitForSelector('#colorBar:not([hidden])');
  await page.screenshot({ path: `${SHOTS}/${name}-zone.png` });
  await page.click('#colors button >> nth=0');
  const zone = await page.locator('.hl.zone').boundingBox();
  check(Math.abs(zone.x - box.x - 60) < 3 && Math.abs(zone.width - 200) < 4 && Math.abs(zone.height - 100) < 4, 'zone encadrée à l’endroit tracé');
  await drag([box.x + 300, box.y + 400], [box.x + 40, box.y + 402]);
  check(await page.isHidden('#colorBar') && (await page.textContent('#position')).startsWith('Page 1 '), 'en mode zone, un trait ne tourne pas la page');
  await page.click('#zoneDone');
  const free = await page.locator('.sheet').boundingBox();
  await drag([free.x + 330, free.y + 300], [free.x + 40, free.y + 300]); await shown(2);
  check(await count() === 0, 'mode terminé : le balayage revient, page 2 vierge');
  await jump(1);
  check(await page.locator('.hl.zone').count() === 1, 'la zone est retrouvée page 1');

  // Liste des repères.
  await page.click('#back'); await page.click('.book:has-text("texte-3000") .book-open'); await shown(1);
  await jump(40); await page.click('#mark'); await page.click('.choice >> nth=0');
  await page.click('#myMarks');
  check(await page.locator('.mark').count() === 3, 'liste : ruban et deux surlignages');
  await page.screenshot({ path: `${SHOTS}/${name}-liste.png` });
  await page.click('#filters .chip:has-text("Notes")');
  check(await page.locator('.mark').count() === 1, 'filtre Notes');
  await page.click('#filters .chip:has-text("Tout")'); await page.click('#tagFilters .chip:has-text("Régule")');
  check(await page.locator('.mark').count() === 1, 'filtre par étiquette');
  await page.click('.mark-go'); await shown(1);
  check(await count() === 3, 'un repère touché mène à sa page');

  // Sauvegarde, puis restauration sur un appareil neuf.
  await page.click('#back'); await page.waitForSelector('.book');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  const file = path.join(SHOTS, `${name}-sauvegarde.json`);
  await download.saveAs(file);
  const saved = JSON.parse(fs.readFileSync(file));
  check(saved.books.length === 2 && saved.books.flatMap((b) => b.highlights).length === 3, 'fichier de sauvegarde complet', `${fs.statSync(file).size} octets`);

  // Effacement confirmé.
  await page.click('.book:has-text("texte-3000") .book-open'); await shown(1);
  await page.click('#myMarks'); await page.click('.mark:has-text("Page 1") .icon-button >> nth=0');
  await page.click('#remove'); await page.click('#confirm button[value=cancel]');
  check(await count() === 3, 'annuler garde le surlignage');
  await page.click('#remove'); await page.click('#confirmOk');
  await page.waitForFunction(() => document.querySelectorAll('.hl').length < 3);
  check(true, 'surlignage effacé après confirmation');
  await page.click('#back'); await page.waitForSelector('.book');
  await page.setInputFiles('#backupFile', file);
  await page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration'));
  await page.click('.book:has-text("texte-3000") .book-open'); await shown(1);
  check(await count() === 3, 'la restauration rend le surlignage effacé, sans doublon');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await close();

  const fresh = await session(device, errors);
  const p = fresh.page;
  await p.setInputFiles('#backupFile', file);
  await p.waitForSelector('#toast:not([hidden])');
  check((await p.textContent('#toast')).includes('2 en attente'), 'appareil neuf : repères mis en attente', await p.textContent('#toast'));
  check(await p.locator('.book').count() === 0, 'aucun faux livre dans la bibliothèque');
  await fresh.add('texte-3000.pdf'); await fresh.shown(1);
  check(await p.locator('.hl').count() === 3, 'le PDF ajouté retrouve ses surlignages');
  await p.click('#myMarks');
  check(await p.locator('.mark').count() === 3, 'et son ruban');
  await p.click('#marks button.secondary'); await p.click('#back');
  const bad = path.join(SHOTS, 'mauvais.json');
  for (const content of ['pas du json', '{"app":"autre"}']) {
    fs.writeFileSync(bad, content);
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.setInputFiles('#backupFile', bad);
    await p.waitForFunction(() => document.querySelector('#toast').textContent.includes('pas une sauvegarde'));
  }
  check(true, 'fichiers étrangers refusés');
  errors.length = 0;
  fs.writeFileSync(bad, JSON.stringify({ app: 'athanor', version: 1, books: [{ fileName: 'texte-3000.pdf', size: saved.books.find((b) => b.fileName === 'texte-3000.pdf').size, highlights: [{ page: 'x' }, null, { page: 1, color: '__proto__', rects: [[0, 0, 1, 1]] }], bookmarks: [{ page: 1, symbol: 'constructor' }] }] }));
  await p.setInputFiles('#backupFile', bad); await p.waitForTimeout(500);
  await p.click('.book-open'); await fresh.shown(1);
  check(await p.locator('.hl').count() === 3 && errors.length === 0, 'données corrompues ignorées', errors.join(' | '));
  await fresh.close();
}

// Mise à jour depuis une version précédente : livres et repères doivent survivre.
// BASE = commit de l'ancienne version (par défaut, celle des touches finales).
const BASE = process.env.BASE || 'bb0119f';
async function upgrade() {
  console.log(`\n=== mise à jour depuis ${BASE} ===`);
  const { execSync } = require('child_process');
  const current = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-neuf-'));
  execSync(`cp -r docs/. ${current}/`);
  const restore = () => execSync(`rm -rf docs && cp -r ${current} docs`);
  const errors = [];
  try {
    execSync(`rm -rf docs && git archive ${BASE} docs | tar x`);
    const s = await session({ viewport: { width: 800, height: 1280 }, hasTouch: true, isMobile: true }, errors);
    await s.page.evaluate(() => navigator.serviceWorker.ready);
    await s.add('texte-3000.pdf'); await s.shown(1); await s.jump(12);
    await s.page.click('#mark'); await s.page.click('.choice >> nth=2');
    const annotated = BASE !== 'b868608'; // la toute première version n'avait pas le surlignage
    if (annotated) {
      await s.page.locator('.textLayer span', { hasText: 'ligne 3 de' }).dblclick({ position: { x: 60, y: 8 } });
      await s.page.click('#addNote'); await s.page.fill('#note', 'à conserver'); await s.page.click('#editor .primary');
    }
    restore();
    await s.page.close();
    let page = await s.context.newPage();
    await page.goto(URL_);
    await page.waitForTimeout(6000); // la nouvelle version se télécharge
    await page.close();
    page = await s.context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(URL_);
    check(await page.locator('#speechOptions').count() === 1, 'la nouvelle version s’installe après réouverture');
    await page.click('.book-open');
    await page.waitForSelector('.textLayer span', { state: 'attached' });
    check((await page.textContent('#position')).startsWith('Page 12 ') && await page.locator('#ribbons .ribbon').count() === 1, 'livre, page et ruban conservés');
    if (annotated) {
      await page.click('#myMarks');
      check((await page.textContent('.mark-note')) === 'à conserver', 'surlignage et note conservés');
    }
    check(errors.length === 0, 'aucune erreur', errors.join(' | '));
    await s.close();
  } finally {
    restore();
    fs.rmSync(current, { recursive: true, force: true });
  }
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true });
  await upgrade();
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
