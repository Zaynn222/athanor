// Essais de la reconnaissance de texte et de la voix (prérequis : FILES contient scan.pdf, voir tests/make-scan.py).
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

// Chromium d'essai n'a pas de voix : on en simule une, qui « parle » quand l'essai le demande.
const fakeVoice = () => {
  localStorage.setItem('lecture', '{"voice":"appareil"}');
  const spoken = []; let current = null;
  const voice = { name: 'Français', voiceURI: 'fr', lang: 'fr-FR', localService: true };
  Object.defineProperty(window, 'speechSynthesis', { value: {
    getVoices: () => [voice], addEventListener() {},
    speak(u) { current = u; spoken.push(u.text); }, cancel() { current = null; },
  } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } set voice(v) { this.v = v; } get voice() { return this.v; } };
  window.__spoken = spoken;
  window.__finish = () => { const u = current; current = null; u?.onend?.(); return Boolean(u); };
};

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  await context.addInitScript(fakeVoice);
  const page = context.pages()[0];
  page.setDefaultTimeout(90000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  const outside = [];
  context.on('request', (r) => { if (!r.url().startsWith(URL_) && /^https?:/.test(r.url())) outside.push(r.url()); });
  await page.goto(URL_);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n);
  const spoken = () => page.evaluate(() => window.__spoken.slice());
  const finish = () => page.evaluate(() => window.__finish());
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };

  await page.setInputFiles('#file', path.join(FILES, 'scan.pdf')); await shown(1);
  await page.waitForSelector('#scanBanner:not([hidden])');
  check((await page.textContent('#scanText')) === 'Page scannée. Reconnaître le texte ?', 'page scannée signalée');
  await page.screenshot({ path: `${SHOTS}/${name}-scan.png` });
  await context.setOffline(true); // tout doit marcher sans internet
  let t = Date.now();
  await page.click('#scanPage');
  await page.waitForSelector('.textLayer span', { state: 'attached' });
  await shown(1);
  const text = () => page.evaluate(() => document.querySelector('.textLayer').textContent);
  const got = await text();
  check(/antimoine/i.test(got) && /creu-/i.test(got) && /étoilé/i.test(got), 'mots reconnus, accents compris', `${(Date.now() - t) / 1000}s`);
  console.log('    lu :', got);
  check(await page.isHidden('#scanBanner'), 'bandeau retiré une fois le texte lu');

  // Le texte reconnu est posé sur les mots de l'image.
  const word = page.locator('.textLayer span', { hasText: 'antimoine' }).first();
  const w = await word.boundingBox(), sheet = await page.locator('.sheet').boundingBox();
  const expected = JSON.parse(fs.readFileSync(path.join(FILES, 'scan.json')));
  const rel = { x: (w.x - sheet.x) / sheet.width, y: (w.y + w.height / 2 - sheet.y) / sheet.height, w: w.width / sheet.width };
  check(Math.abs(rel.x - expected.x) < 0.015 && Math.abs(rel.y - expected.y) < 0.015 && Math.abs(rel.w - expected.w) < 0.03, 'texte bien placé sur l’image', JSON.stringify(rel));
  await word.dblclick({ position: { x: w.width * 0.3, y: w.height / 2 } });
  await page.waitForSelector('#colorBar:not([hidden])');
  await page.click('#colors button >> nth=0');
  check(await page.locator('.hl').count() >= 1, 'surlignage d’un mot d’une page scannée');

  // Tout le livre.
  await page.click('#settingsButton'); await page.click('#scanBook');
  await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Le texte du livre est prêt.', null, { timeout: 180000 });
  check(true, 'tout le livre reconnu');
  await page.click('#searchButton'); await page.fill('#searchInput', 'salamandre'); await page.press('#searchInput', 'Enter');
  await page.waitForFunction(() => /Trouvé|Aucun/.test(document.querySelector('#searchStatus').textContent));
  check((await page.locator('#results .result strong').allTextContents()).join() === 'Page 3', 'recherche dans le livre scanné');
  await page.click('#results .result'); await shown(3);
  check(await page.locator('.found').count() >= 1, 'mot entouré sur la page scannée');
  await page.click('#searchClear');

  // Voix : de la page 1 à la fin.
  await jump(1);
  await page.click('#listenButton');
  await page.waitForFunction(() => window.__spoken.length === 1);
  check(await page.isVisible('#speechBar') && await page.locator('.spoken').count() > 0, 'lecture commencée, phrase entourée', (await spoken())[0].slice(0, 60));
  await page.screenshot({ path: `${SHOTS}/${name}-voix.png` });
  await finish();
  check((await spoken()).length === 2, 'phrase suivante');
  await page.click('#speechPlay');
  check(!await finish(), 'pause : la voix se tait');
  await page.click('#speechPlay');
  check((await spoken()).at(-1) === (await spoken()).at(-2), 'reprise à la même phrase');
  await page.click('#speechRate');
  check(await page.textContent('#speechRate') === '1,2 ×', 'vitesse réglable');
  await page.click('#speechRate'); await page.click('#speechRate');
  check(await page.textContent('#speechRate') === '2 ×', 'vitesse double proposée');
  for (let i = 0; i < 40 && !(await page.textContent('#position')).startsWith('Page 2'); i++) await finish();
  await shown(2);
  await page.waitForFunction(() => /sel/i.test(window.__spoken.at(-1)));
  check(true, 'la page tourne et la lecture continue');
  await page.click('#next'); await shown(3);
  await page.waitForFunction(() => /salamandre/i.test(window.__spoken.at(-1)));
  check(true, 'page tournée à la main : la voix suit');
  for (let i = 0; i < 40 && await finish(); i++);
  await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Fin du livre.');
  check(await page.textContent('#speechPlay') === '▶', 'arrêt à la fin du livre');
  await page.click('#speechStop');
  check(await page.isHidden('#speechBar') && await page.locator('.spoken').count() === 0, 'lecture fermée');
  check((await spoken()).every((s) => s.length <= 220), 'phrases assez courtes pour le navigateur');

  // Habillage : frontispice et ambiances retenues.
  await page.click('#back'); await page.waitForSelector('.book');
  await page.click('#library [data-mood=rouge]');
  await page.reload();
  check(await page.isVisible('#splash'), 'frontispice à l’ouverture');
  await page.click('#splash');
  await page.waitForSelector('#splash', { state: 'hidden' });
  check(await page.evaluate(() => document.body.dataset.mood) === 'rouge', 'ambiance retenue');
  await page.click('#library [data-mood=noir]');
  await page.click('#splashToggle'); await page.reload();
  check(await page.isHidden('#splash'), 'frontispice désactivable');
  await page.click('.book-open'); await shown(3);

  // Recherche partout, fermeture brutale, retrait.
  await page.click('#back'); await page.waitForSelector('.book');
  await page.click('#everywhereButton'); await page.fill('#allInput', 'salamandre'); await page.press('#allInput', 'Enter');
  await page.waitForFunction(() => /résultat|Aucun/.test(document.querySelector('#allStatus').textContent));
  check((await page.textContent('#allStatus')).startsWith('1 résultat'), 'recherche partout dans un scan');
  await page.click('#everywhere button:has-text("Fermer")');
  await context.setOffline(false);
  await page.reload();
  await page.click('.book-open'); await shown(3);
  check((await text()).toLowerCase().includes('salamandre') && await page.isHidden('#scanBanner'), 'texte reconnu gardé après réouverture');
  await page.click('#back'); await page.click('.book .icon-button'); await page.click('#confirmOk');
  await page.waitForSelector('#empty:not([hidden])');
  const left = await page.evaluate(async () => { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('ocr'); let n = 0; for await (const k of d.keys()) n++; return n; });
  check(left === 0, 'retirer le livre efface le texte reconnu');

  // Voix sur un scan jamais reconnu : reconnu au passage.
  await page.setInputFiles('#file', path.join(FILES, 'scan.pdf')); await shown(1);
  await page.evaluate(() => { window.__spoken.length = 0; });
  await page.click('#listenButton');
  await page.waitForFunction(() => window.__spoken.some((s) => /antimoine/i.test(s)));
  check(true, 'voix sur page scannée : reconnaissance automatique');
  await page.click('#back'); await page.waitForSelector('.book');
  check(await page.isHidden('#speechBar'), 'quitter le livre arrête la voix');
  check(outside.length === 0, 'rien n’est envoyé à l’extérieur', outside.join(' '));
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await context.close(); fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
