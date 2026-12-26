// Essais des touches finales : planète, sceau de cire, fourneau, ruban, document exporté.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

// On observe le son : moteurs créés, étincelles lancées, volume demandé.
const listen = () => {
  localStorage.setItem('lecture', '{"voice":"appareil"}');
  const Real = window.AudioContext;
  window.__audio = { contexts: [], sparks: 0, levels: [] };
  window.AudioContext = class extends Real {
    constructor() { super(); window.__audio.contexts.push(this); }
    createBufferSource() { window.__audio.sparks++; return super.createBufferSource(); }
  };
  const set = AudioParam.prototype.setTargetAtTime;
  AudioParam.prototype.setTargetAtTime = function (value, ...rest) { window.__audio.levels.push(value); return set.call(this, value, ...rest); };
  const voice = { name: 'Français', voiceURI: 'fr', lang: 'fr-FR', localService: true };
  Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [voice], addEventListener() {}, speak() {}, cancel() {} } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } set voice(v) {} };
};

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true });
  await context.addInitScript(listen);
  const page = context.pages()[0];
  page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n);
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };
  const library = async () => { await page.click('#back'); await page.waitForSelector('#library:not([hidden]) #planet span'); };
  const audio = () => page.evaluate(() => ({ n: window.__audio.contexts.length, state: window.__audio.contexts[0]?.state, sparks: window.__audio.sparks, level: window.__audio.levels.at(-1) }));
  const save = async (click, file) => { const [d] = await Promise.all([page.waitForEvent('download'), click()]); await d.saveAs(path.join(SHOTS, file)); return path.join(SHOTS, file); };

  check(await page.isVisible('#alembic'), 'bibliothèque vide : l’alambic');
  const day = await page.evaluate(() => [new Date().getDay(), document.querySelector('#planet').textContent]);
  check(day[1].includes(['Soleil', 'Lune', 'Mars', 'Mercure', 'Jupiter', 'Vénus', 'Saturne'][day[0]]), 'planète du jour', day[1]);
  await page.screenshot({ path: `${SHOTS}/${name}-vide.png` });

  check((await audio()).n === 0, 'aucun son au départ');
  await page.click('#furnace');
  await page.waitForTimeout(1200);
  let a = await audio();
  check(a.state === 'running' && a.sparks > 4 && a.level > 0.5, 'le fourneau crépite', JSON.stringify(a));
  check(await page.getAttribute('#furnace', 'aria-pressed') === 'true', 'flamme ravivée');

  await page.setInputFiles('#file', path.join(FILES, 'sommaire.pdf')); await shown(1);
  check(await page.isHidden('#alembic'), 'l’alambic disparaît avec le premier livre');
  await page.click('#listenButton'); await page.waitForTimeout(300);
  check((await audio()).level < 0.2, 'le feu baisse pendant la voix');
  await page.click('#speechStop'); await page.waitForTimeout(100);
  check((await audio()).level > 0.5, 'puis remonte');
  await page.click('#settingsButton'); await page.click('#fireToggle');
  await page.waitForFunction(() => window.__audio.contexts[0].state === 'suspended');
  check(true, 'le feu s’éteint depuis « Affichage »');
  await page.click('#settings button:has-text("Fermer")');

  await page.click('#mark'); await page.click('#choices button >> nth=0');
  check(await page.locator('.ribbon.drop').count() === 1 && await page.locator('.stamp').count() === 1, 'ruban qui tombe et cachet');
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${SHOTS}/${name}-cachet.png` });
  await page.waitForSelector('.stamp', { state: 'detached' });

  // Sauter à la dernière page ne suffit pas.
  await jump(6);
  await library();
  check(await page.locator('.wax').count() === 0, 'sauter à la fin ne donne pas de sceau');
  await page.click('.book-open'); await shown(6);
  await page.click('#previous'); await shown(5);
  check(await page.locator('.frame.turn').count() === 1, 'fondu au changement de page');
  await page.click('#next'); await shown(6);
  check((await page.textContent('#toast')).startsWith('Livre achevé'), 'dernière page atteinte : livre achevé');
  await library();
  check(await page.locator('.wax').count() === 1 && await page.locator('.book .flask').count() === 0, 'sceau de cire sur le volume');
  await page.click('.book .seal'); await page.click('#emblemGrid .thumb >> nth=28'); await page.click('#emblemPick');
  await page.waitForSelector('.book .seal img');
  await page.screenshot({ path: `${SHOTS}/${name}-sceau.png` });

  const doc = await save(() => page.click('#exportAll'), `${name}-orne.docx`);
  const bytes = fs.readFileSync(doc);
  check(bytes.includes('word/media/image2.jpg') && bytes.includes('ATHANOR') && bytes.includes('salamandre'), 'document : page de titre, gravures et devise');
  const backup = await save(() => page.click('#backup'), `${name}-sceau.json`);
  check(JSON.parse(fs.readFileSync(backup)).books[0].finished > 0, 'sceau dans la sauvegarde');
  await page.click('.wax'); await page.click('#confirmOk');
  await page.waitForSelector('.book .flask');
  check(await page.locator('.wax').count() === 0, 'sceau retiré après confirmation');

  // Feu allumé, application rouverte : il repart au premier toucher.
  await page.click('#furnace'); await page.reload(); await page.click('#splash');
  await page.waitForSelector('#furnace.lit');
  await page.click('#planet'); await page.waitForTimeout(400);
  check((await audio()).state === 'running', 'le feu allumé est retrouvé');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await context.close(); fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
