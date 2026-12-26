// Essais sur grand écran (PC) : double page, clavier, molette, glisser-déposer, envoi des notes.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

async function session(device) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  const page = context.pages()[0];
  page.setDefaultTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n);
  const facing = (n) => page.waitForFunction((n) => (document.querySelector('#facing canvas')?.getAttribute('aria-label') || '') === (n ? `Page ${n}` : ''), n);
  const drop = (file, type) => page.evaluate(([name, type, bytes]) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], name, { type }));
    for (const kind of ['dragenter', 'dragover', 'drop']) window.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
  }, [path.basename(file), type, [...fs.readFileSync(file)]]);
  const end = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, context, errors, shown, facing, drop, end };
}

async function run(name, viewport) {
  console.log(`\n=== ${name} ===`);
  const { page, errors, shown, facing, drop, end } = await session({ viewport });
  const box = (s) => page.locator(s).boundingBox();
  const fits = async () => {
    const frame = await box('#holder .frame'), stage = await box('#stage');
    return frame.height <= stage.height + 1 && frame.width <= stage.width + 1;
  };

  await drop(path.join(FILES, 'sommaire.pdf'), 'application/pdf');
  await shown(1);
  check(true, 'un PDF déposé sur la fenêtre s’ouvre');
  check(await fits(), 'la page entière tient à l’écran');
  await facing(0);
  const cover = await box('#holder .frame');
  check(Math.abs(cover.x + cover.width / 2 - viewport.width / 2) < 6, 'la couverture est au milieu, seule');

  await page.keyboard.press('ArrowRight'); await shown(2); await facing(3);
  const left = await box('#holder .frame'), right = await box('#facing .frame');
  check(left.x + left.width <= viewport.width / 2 + 2 && right.x >= viewport.width / 2 - 2 && Math.abs(left.width - right.width) < 3, 'deux pages côte à côte : 2 et 3');
  await page.screenshot({ path: `${SHOTS}/${name}-double.png` });
  await page.click('#facing'); await shown(3); await facing(2);
  check((await box('#holder .frame')).x >= viewport.width / 2 - 2, 'un clic sur la page de droite la rend active, sans la déplacer');

  // Surligner à la souris, puis retrouver le surlignage sur la page passive.
  const span = page.locator('#holder .textLayer span').first();
  const s = await span.boundingBox();
  await page.mouse.move(s.x + 2, s.y + s.height / 2); await page.mouse.down(); await page.mouse.move(s.x + s.width - 2, s.y + s.height / 2, { steps: 8 }); await page.mouse.up();
  await page.click('#colors button >> nth=0');
  await page.waitForSelector('#holder .hl');
  await page.click('#facing'); await shown(2); await facing(3);
  check(await page.locator('#facing .hl').count() > 0, 'le surlignage reste visible sur l’autre page');

  await page.click('#next'); await shown(4); await facing(5);
  await page.mouse.move(viewport.width / 2 - 100, viewport.height / 2);
  const settled = () => page.waitForFunction(() => { const s = document.querySelector('#stage'); return s.scrollHeight <= s.clientHeight + 2 && !document.querySelector('#holder').classList.contains('loading'); });
  await page.waitForTimeout(600); await settled();
  await page.mouse.wheel(0, 100); await shown(6); await facing(0);
  check(true, 'bouton et molette tournent la double page');
  await page.waitForTimeout(800); await settled(); await page.mouse.wheel(0, -100); await shown(4);
  await page.keyboard.press('Home'); await shown(1);
  await page.keyboard.press('End'); await shown(6);
  await page.keyboard.press('PageUp'); await shown(4);
  check(true, 'clavier : flèches, début, fin, page précédente');

  await page.keyboard.press('Control+f');
  check(await page.isVisible('#search'), 'Ctrl+F ouvre la recherche');
  await page.keyboard.press('Escape');

  const width = (await box('#holder .frame')).width;
  await page.mouse.move(viewport.width / 4, viewport.height / 2);
  await page.keyboard.down('Control'); await page.mouse.wheel(0, -100); await page.keyboard.up('Control');
  await page.waitForFunction((w) => document.querySelector('#holder .frame').getBoundingClientRect().width > w + 5, width);
  check(true, 'Ctrl + molette agrandit');
  await page.keyboard.press('-'); await page.waitForTimeout(600);

  await page.click('#settingsButton'); await page.uncheck('#spreadToggle'); await page.click('#settings button:has-text("Fermer")');
  await page.waitForFunction(() => !document.querySelector('#facing canvas'));
  await shown(4);
  await page.keyboard.press('ArrowRight'); await shown(5);
  check(await fits(), 'une seule page si on préfère');
  await page.screenshot({ path: `${SHOTS}/${name}-simple.png` });

  await page.click('#back'); await page.waitForSelector('#library:not([hidden]) .book');
  check(await page.getAttribute('#furnace', 'title') !== null, 'étiquettes au survol de la souris');
  await page.screenshot({ path: `${SHOTS}/${name}-bibliotheque.png` });

  // Envoyer les notes : ici, pas de menu de partage, un fichier est créé.
  await page.evaluate(() => { navigator.canShare = () => false; });
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#send')]);
  const file = path.join(SHOTS, download.suggestedFilename());
  await download.saveAs(file);
  check(/^athanor-notes-.*\.txt$/.test(path.basename(file)) && JSON.parse(fs.readFileSync(file)).books[0].highlights.length === 1, 'fichier de notes à envoyer');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await end();

  // L'autre appareil, un téléphone : partage et restauration.
  const phone = await session({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await phone.page.setInputFiles('#file', path.join(FILES, 'sommaire.pdf')); await phone.shown(1);
  check(await phone.page.locator('.page-area.spread').count() === 0, 'téléphone : une seule page');
  await phone.page.click('#back'); await phone.page.waitForSelector('#library:not([hidden]) .book');
  await phone.page.setInputFiles('#backupFile', file);
  await phone.page.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration faite : 1'));
  check(true, 'les notes du PC arrivent sur le téléphone');
  const shared = await phone.page.evaluate(async () => {
    let got = null;
    navigator.canShare = () => true;
    navigator.share = async (data) => { got = { name: data.files[0].name, type: data.files[0].type }; };
    document.querySelector('#send').click();
    for (let i = 0; i < 50 && !got; i++) await new Promise((r) => setTimeout(r, 100));
    return got;
  });
  check(shared?.type === 'text/plain', 'menu de partage du téléphone', shared?.name);
  check(phone.errors.length === 0, 'aucune erreur sur le téléphone', phone.errors.slice(0, 3).join(' | '));
  await phone.end();
}

(async () => {
  await run('pc', { width: 1366, height: 690 });
  await run('grand', { width: 1920, height: 950 });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
