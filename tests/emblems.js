// Essais des cinquante emblèmes : gravure du jour, galerie, emblème d'un livre, hors connexion.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

async function session(device, errors) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  const page = context.pages()[0];
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  const end = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, context, end };
}
const loaded = (page, selector) => page.waitForFunction((s) => [...document.querySelectorAll(s)].every((i) => i.complete && i.naturalWidth > 100), selector);

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const { page, context, end } = await session(device, errors);
  await context.setOffline(true); // tout doit marcher sans internet
  await page.reload(); await page.click('#splash');
  await loaded(page, '#dailyImage');
  const motto = await page.textContent('#dailyMotto');
  check(motto.length > 10, 'gravure du jour affichée hors connexion', motto.slice(0, 50));
  await page.screenshot({ path: `${SHOTS}/${name}-jour.png` });
  await page.click('#daily');
  check(await page.textContent('#emblemFrench') === motto && await page.isHidden('#emblemPick'), 'un toucher ouvre son emblème');
  const first = await page.textContent('#emblemTitle');
  await page.click('#emblemNext');
  check(await page.textContent('#emblemTitle') !== first, 'emblème suivant');
  await page.click('#emblem button:has-text("Fermer")');

  await page.click('#emblemsButton');
  check(await page.locator('#emblemGrid .thumb').count() === 50, 'cinquante emblèmes');
  await page.waitForFunction(() => {
    const box = document.querySelector('#emblems').getBoundingClientRect();
    return [...document.querySelectorAll('#emblemGrid img')].filter((i) => { const r = i.closest('button').getBoundingClientRect(); return r.bottom > box.top && r.top < box.bottom; })
      .every((i) => i.complete && i.naturalWidth > 100);
  });
  check(true, 'toutes les vignettes visibles se chargent');
  await page.screenshot({ path: `${SHOTS}/${name}-galerie.png` });
  await page.click('#emblemGrid .thumb >> nth=0');
  await page.click('#emblemPrevious');
  await loaded(page, '#emblemImage');
  check(await page.textContent('#emblemTitle') === 'Emblème L', 'le dernier précède le premier');
  await page.screenshot({ path: `${SHOTS}/${name}-embleme.png` });
  await page.click('#emblem button:has-text("Fermer")'); await page.click('#emblems button:has-text("Fermer")');
  // Toutes les images répondent sans internet.
  const missing = await page.evaluate(async () => {
    const bad = [];
    for (let n = 1; n <= 50; n++) if (!(await fetch(`img/emblemes/${n}.webp`).then((r) => r.ok, () => false))) bad.push(n);
    return bad;
  });
  check(missing.length === 0, 'les 50 gravures sont sur l’appareil', missing.join());
  check(new Set(await page.evaluate(async () => {
    const { emblemOfTheDay } = await import('./js/emblems.js');
    return Array.from({ length: 50 }, (_, i) => emblemOfTheDay(new Date(2027, 2, 1 + i)).n);
  })).size === 50, '50 jours, 50 gravures différentes');

  await page.setInputFiles('#file', path.join(FILES, 'sommaire.pdf'));
  await page.waitForSelector('#holder canvas'); await page.waitForSelector('#busy', { state: 'hidden' });
  await page.click('#back'); await page.waitForSelector('#library:not([hidden]) .book');
  await page.click('.book .seal');
  check(await page.textContent('#emblemsTitle') === 'Choisir un emblème' && await page.isHidden('#emblemNone'), 'le sceau ouvre le choix');
  await page.click('#emblemGrid .thumb >> nth=28');
  await page.click('#emblemPick');
  await page.waitForSelector('.book .seal img');
  check((await page.getAttribute('.book .seal img', 'src')).endsWith('/29.webp'), 'la salamandre orne le livre');
  await page.reload(); await page.click('#splash');
  await page.waitForSelector('.book .seal img');
  await page.screenshot({ path: `${SHOTS}/${name}-livre.png` });
  check(true, 'emblème retenu après réouverture');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup')]);
  const file = path.join(SHOTS, `${name}-emblemes.json`);
  await download.saveAs(file);
  check(JSON.parse(fs.readFileSync(file)).books[0].emblem === 29, 'emblème dans la sauvegarde');
  await page.click('.book .seal'); await page.click('#emblemNone');
  await page.waitForFunction(() => !document.querySelector('.book .seal img') && !document.querySelector('#emblems').open);
  check(true, 'retour au symbole planétaire');

  // Les gravures de rubrique.
  for (const [button, dialog, label] of [['#glossaryButton', '#glossary', 'glossaire'], ['#cabinetButton', '#cabinet', 'cabinet'], ['#everywhereButton', '#everywhere', 'recherche'], ['#generalButton', '#notebook', 'carnet']]) {
    await page.click(button);
    if (label !== 'carnet' || device.viewport.height >= 800) await loaded(page, `${dialog} .frontis img`);
    await page.screenshot({ path: `${SHOTS}/${name}-${label}.png` });
    await page.click(`${dialog} button:has-text("Fermer")`);
  }
  check(true, 'une gravure dans chaque rubrique');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await end();

  const fresh = await session(device, errors);
  await fresh.page.setInputFiles('#backupFile', file);
  await fresh.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration'));
  await fresh.page.setInputFiles('#file', path.join(FILES, 'sommaire.pdf'));
  await fresh.page.waitForSelector('#holder canvas'); await fresh.page.waitForSelector('#busy', { state: 'hidden' });
  await fresh.page.click('#back'); await fresh.page.waitForSelector('.book .seal img');
  check(true, 'appareil neuf : l’emblème revient avec le livre');
  await fresh.end();
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
