// Confort : page entière ou pleine largeur, plein écran, pauses réglables, page suivante préparée, fenêtres.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, device);
  await context.addInitScript(() => { // fausse voix d'appareil, pour l'essai du plein écran pendant l'écoute
    localStorage.setItem('lecture', '{"voice":"appareil"}');
    const voice = { name: 'Français', voiceURI: 'fr', lang: 'fr-FR', localService: true };
    window.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [voice], addEventListener() {}, speak(u) { window.__spoken.push(u.text); }, cancel() {} } });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } set voice(v) {} };
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  const ready = () => page.waitForFunction(() => document.querySelector('#holder canvas') && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden);
  const width = () => page.evaluate(() => document.querySelector('#holder .frame').getBoundingClientRect().width);
  await page.setInputFiles('#file', path.join(FILES, 'pieges.pdf'));
  await ready();
  await page.waitForTimeout(600);

  const seen = (selector) => page.locator(selector).isVisible();
  const box = await page.locator('#stage').boundingBox();
  const middle = () => page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.75);
  await middle();
  await page.waitForSelector('#reader.immersive');
  await page.waitForTimeout(600);
  check(!(await seen('#reader .bar')) && !(await seen('#reader .top')), 'un toucher au milieu : plein écran');
  await page.screenshot({ path: `${SHOTS}/${name}-plein.png` });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForSelector('#reader:not(.immersive)');
  check(await seen('#reader .bar'), 'un second toucher : les barres reviennent');
  await page.mouse.click(box.x + 8, box.y + box.height / 2);
  await page.waitForTimeout(200);
  check(await page.locator('#reader.immersive').count() === 0, 'le bord de la page ne change rien');

  await page.click('#settingsButton');
  const close = await page.locator('#settings button:has-text("Fermer")').boundingBox();
  check(close.y + close.height <= device.viewport.height, 'bouton Fermer visible dans Affichage');
  check(await page.locator('#info').count() === 0, 'outil d’essai retiré');
  await page.click('#settings [data-fit=page]');
  await page.click('#settings button:has-text("Fermer")');
  await page.waitForTimeout(700); await ready();
  const whole = await page.evaluate(() => { const s = document.querySelector('#stage'); return s.scrollHeight <= s.clientHeight + 2; });
  const small = await width();
  check(whole, 'page entière : rien à faire défiler');
  await page.click('#settingsButton'); await page.click('#settings [data-fit=width]'); await page.click('#settings button:has-text("Fermer")');
  await page.waitForTimeout(700); await ready();
  check(await width() >= small - 1 && await width() >= device.viewport.width * (name === 'pc' ? 0.45 : 0.9), 'pleine largeur', `${Math.round(await width())} px`);
  await page.screenshot({ path: `${SHOTS}/${name}-largeur.png` });

  // Plein écran pendant l'écoute.
  await page.click('#next'); await ready();
  await page.click('#listenButton');
  await page.waitForSelector('.marks .spoken', { state: 'attached' });
  const said = await page.evaluate(() => window.__spoken.length);
  await page.click('#speechFull');
  await page.waitForTimeout(900); await ready();
  check(await seen('#speechBar') && !(await seen('#reader .bar')) && !(await seen('#reader .top')), 'plein écran pendant l’écoute : seules les commandes de la voix restent');
  check(await page.locator('.marks .spoken').count() > 0 && await page.evaluate(() => window.__spoken.length) === said, 'la phrase reste coloriée, la lecture ne repart pas');
  const fit = await page.evaluate(() => [...document.querySelectorAll('#speechBar button')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
  check(fit, 'les boutons de la voix tiennent à l’écran');
  await page.screenshot({ path: `${SHOTS}/${name}-plein-voix.png` });
  await page.click('#speechFull');
  check(await seen('#reader .bar'), 'le même bouton rend les barres');
  await page.click('#speechStop');

  await page.click('#back'); await page.waitForSelector('#library:not([hidden]) .book');
  const tops = await page.evaluate(() => ['backup', 'restore', 'send'].map((id) => Math.round(document.getElementById(id).getBoundingClientRect().top)));
  check(new Set(tops).size === 1, 'les trois boutons de sauvegarde sur une ligne', tops.join(' '));
  await page.screenshot({ path: `${SHOTS}/${name}-biblio.png` });
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await context.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await run('telephone', { viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await run('tablette', { viewport: { width: 800, height: 1280 }, isMobile: true, hasTouch: true });
  await run('pc', { viewport: { width: 1366, height: 690 } });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
