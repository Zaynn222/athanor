// Lecture du texte seul (numéros, titres, notes), prononciation, pages choisies et voix d'Athanor.
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };

// Un petit livre plein de pièges : titre courant, numéros, notes, appels de note, phrase à cheval.
async function makeBook(file) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const sheet = (number, body, notes = '') => `<section><header>LE TRAITÉ DU FOURNEAU</header><main>${body}</main>${notes ? `<aside>${notes}</aside>` : ''}<footer>${number}</footer></section>`;
  await page.setContent(`<style>
    body { margin: 0; font: 15pt/1.6 serif; } section { position: relative; width: 148mm; height: 209mm; overflow: hidden; page-break-after: always; }
    header { position: absolute; top: 8mm; width: 100%; text-align: center; font-size: 10pt; } footer { position: absolute; bottom: 7mm; width: 100%; text-align: center; font-size: 10pt; }
    main { position: absolute; top: 24mm; left: 16mm; right: 16mm; } aside { position: absolute; bottom: 20mm; left: 16mm; right: 16mm; font-size: 9pt; line-height: 1.4; }
    p { margin: 0 0 8pt; } sup { font-size: 8pt; }</style>
    ${sheet(12, '<p>Préface de l’éditeur, à ne pas écouter.</p>')}
    ${sheet(13, '<p>Au XIVe siècle, l’athanor chauffait doucement.<sup>1</sup></p><p>M. Dupont en parle, cf. la p. 45 du chapitre IV.</p><p>Le feu doit rester égal pendant que la matière</p>', '1. Note savante sur le fourneau, que personne ne veut entendre.<br>2. Autre remarque, voir Fulcanelli.')}
    ${sheet(14, '<p>repose au fond du vase. Le ☿ monte alors.</p><p>Fin du chapitre.</p>')}
    ${sheet(15, '<p>Table des matières, à sauter.</p>')}
    ${sheet(16, '<p>Dernière page du traité.</p>')}`);
  await page.pdf({ path: file, width: '148mm', height: '210mm', printBackground: true });
  await browser.close();
}

const fakeVoice = () => {
  const spoken = []; let current = null;
  const voice = { name: 'Français', voiceURI: 'fr', lang: 'fr-FR', localService: true };
  Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [voice], addEventListener() {}, speak(u) { current = u; spoken.push(u.text); }, cancel() { current = null; } } });
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } set voice(v) {} };
  window.__spoken = spoken;
  window.__finish = () => { const u = current; current = null; u?.onend?.(); return Boolean(u); };
};

async function session(device) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { ...device, acceptDownloads: true, args: ['--autoplay-policy=no-user-gesture-required'] });
  await context.addInitScript(fakeVoice);
  await context.addInitScript(() => { // ce que la voix fabrique, et la page affichée à ce moment
    window.__made = [];
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data, ...rest) {
      if (data?.text) window.__made.push([data.text, document.querySelector('#holder canvas')?.getAttribute('aria-label')]);
      return post.call(this, data, ...rest);
    };
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(120000);
  const errors = [], outside = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  context.on('request', (r) => { if (!r.url().startsWith(URL_) && /^https?:/.test(r.url())) outside.push(r.url()); });
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  await page.evaluate(() => navigator.serviceWorker.ready);
  const end = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, context, errors, outside, end };
}

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const book = path.join(FILES, 'pieges.pdf');
  const { page, context, errors, outside, end } = await session(device);
  const shown = (n) => page.waitForFunction((n) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, n);
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };
  const spoken = () => page.evaluate(() => window.__spoken.slice());
  // Laisse la voix simulée lire jusqu'à ce qu'elle s'arrête.
  const listenAll = async () => {
    const from = (await spoken()).length;
    for (let i = 0, quiet = 0; i < 80 && quiet < 6; i++) {
      await page.waitForTimeout(250);
      quiet = await page.evaluate(() => window.__finish()) ? 0 : quiet + 1;
    }
    return (await spoken()).slice(from);
  };
  const open = async () => { await page.setInputFiles('#file', book); await shown(1); };

  await open();
  await page.click('#listenButton');
  await page.click('#confirm button[value=cancel]'); // « Télécharger les voix ? » : pas maintenant
  await page.waitForSelector('#speechBar:not([hidden])');
  await page.click('#speechStop');

  // Pages choisies : commencer à la 2, sauter la 4.
  await jump(2);
  await page.click('#settingsButton'); await page.click('#readingButton');
  await page.click('#fromHere'); await page.fill('#readSkip', '4'); await page.press('#readSkip', 'Tab');
  await page.screenshot({ path: `${SHOTS}/${name}-reglages.png` });
  await page.click('#speechSettings button:has-text("Fermer")');
  await jump(1);
  await page.evaluate(() => { window.__spoken.length = 0; });
  await page.click('#listenButton');
  const heard = await listenAll();
  console.log('    ', heard.join(' | '));
  const all = heard.join(' ');
  check(!/Préface/.test(all) && heard[0].startsWith('Au '), 'commence à la page choisie, la préface est sautée');
  check(!/TRAITÉ DU FOURNEAU/i.test(all), 'le titre répété n’est pas lu');
  check(!/\b1[2-6]\b/.test(all), 'les numéros de page ne sont pas lus');
  check(!/Note savante|Fulcanelli/.test(all), 'les notes de bas de page ne sont pas lues');
  check(!/doucement\.? ?1/.test(all), 'l’appel de note n’est pas lu');
  check(heard.some((s) => /pendant que la matière repose au fond du vase\./.test(s)) && !heard.some((s) => /^repose/.test(s)), 'phrase à cheval lue d’un seul souffle');
  check(/quatorzième siècle/.test(all) && /monsieur Dupont/.test(all) && /voir la page 45 du chapitre quatre/.test(all), 'chiffres romains et abréviations');
  check(/Le Mercure monte/.test(all), 'symbole lu par son nom');
  check(!/Table des matières/.test(all) && /Dernière page/.test(all), 'page sautée');

  // « Lire aussi les notes » et dictionnaire personnel.
  await page.click('#speechStop');
  await jump(2);
  await page.click('#settingsButton'); await page.click('#readingButton');
  await page.check('#readNotes');
  await page.fill('#wordWritten', 'Dupont'); await page.fill('#wordSpoken', 'Dupon'); await page.click('#addWord');
  await page.click('#speechSettings button:has-text("Fermer")');
  await page.evaluate(() => { window.__spoken.length = 0; });
  await page.click('#listenButton');
  const again = (await listenAll()).join(' ');
  check(/Note savante/.test(again), 'les notes sont lues si on le demande');
  check(/monsieur Dupon(?!t)/.test(again), 'dictionnaire personnel appliqué');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#back').then(() => page.click('#backup'))]);
  const saved = path.join(SHOTS, `${name}-lecture.json`);
  await download.saveAs(saved);
  const data = JSON.parse(fs.readFileSync(saved));
  check(data.books[0].reading.from === 2 && data.books[0].reading.skip === '4' && data.words[0][0] === 'Dupont', 'pages et dictionnaire dans la sauvegarde');

  // Les voix d'Athanor : téléchargement, puis lecture hors connexion.
  await page.reload(); await page.click('#splash');
  await page.click('.book-open'); await shown(5).catch(() => {});
  await jump(2);
  await page.click('#settingsButton'); await page.click('#readingButton');
  await page.waitForSelector('#speechSettings[open]');
  await page.uncheck('#readNotes');
  await page.click('#speakers [data-voice=homme]'); await page.click('#confirmOk');
  await page.waitForFunction(() => document.querySelector('#voiceStatus').textContent.includes('sur cet appareil'));
  check(await page.getAttribute('#speakers [data-voice=homme]', 'aria-pressed') === 'true', 'voix d’homme installée et choisie');
  await page.click('#speechSettings button:has-text("Fermer")');
  await context.setOffline(true);
  await page.evaluate(() => {
    window.__spoken.length = 0; window.__plays = [];
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { this.addEventListener('loadedmetadata', () => window.__plays.push(this.duration), { once: true }); return play.call(this); };
  });
  const t = Date.now();
  await page.click('#listenButton');
  await page.waitForFunction(() => window.__plays.length >= 1);
  const first = (Date.now() - t) / 1000;
  await page.waitForSelector('.marks .spoken', { state: 'attached' });
  await page.screenshot({ path: `${SHOTS}/${name}-lecture.png` });
  await page.click('#speechRate'); await page.click('#speechRate'); await page.click('#speechRate'); // 2 ×
  await page.waitForFunction(() => window.__plays.length >= 4, null, { timeout: 90000 });
  check(true, 'les phrases s’enchaînent hors connexion', `(première en ${first}s)`);
  check((await spoken()).length === 0, 'la voix de l’appareil n’est pas utilisée');
  await page.click('#speechStop');
  check(await page.isHidden('#speechBar'), 'arrêt');

  // Pauses réglables, et première phrase de la page suivante fabriquée avant de tourner.
  const firstLength = async (breath) => {
    await jump(2);
    await page.click('#settingsButton'); await page.click('#readingButton');
    await page.waitForSelector('#speechSettings[open]');
    await page.click(`#breaths [data-breath="${breath}"]`);
    await page.click('#speechSettings button:has-text("Fermer")');
    await page.evaluate(() => { window.__plays.length = 0; window.__made.length = 0; });
    await page.click('#listenButton');
    await page.waitForFunction(() => window.__plays.length >= 1);
    const length = await page.evaluate(() => window.__plays[0]);
    return length;
  };
  const short = await firstLength(0.6);
  await page.click('#speechStop');
  const long = await firstLength(2);
  check(long - short > 0.25, 'pauses longues : plus de silence', `${short.toFixed(2)} s contre ${long.toFixed(2)} s`);
  await page.waitForFunction(() => window.__made.some(([text, shownPage]) => /^le mercure monte/i.test(text) && shownPage === 'Page 2'), null, { timeout: 90000 });
  check(true, 'la page suivante est préparée avant d’y arriver');
  await page.click('#speechStop');
  await page.click('#settingsButton'); await page.click('#readingButton');
  await page.click('#breaths [data-breath="1"]');
  await page.click('#speechSettings button:has-text("Fermer")');

  // ---------- Confort d'écoute ----------
  const highlighted = () => page.evaluate(() => {
    const marks = [...document.querySelectorAll('.marks .spoken')];
    if (!marks.length) return '';
    const m = marks[0].getBoundingClientRect();
    const span = [...document.querySelectorAll('.textLayer span')].find((s) => { const r = s.getBoundingClientRect(); return Math.abs(r.top + r.height / 2 - (m.top + m.height / 2)) < r.height / 2 && r.height > 8; });
    return span?.textContent || '';
  });
  await jump(2);
  await page.click('#listenButton');
  await page.waitForSelector('.marks .spoken', { state: 'attached' });
  await page.locator('.textLayer span', { hasText: 'Dupont' }).click();
  await page.waitForTimeout(300);
  check((await highlighted()).includes('Dupont'), 'toucher une phrase : la lecture reprend là', await highlighted());
  await page.screenshot({ path: `${SHOTS}/${name}-phrase.png` });
  const buttons = await page.$$eval('#speechBar button', (all) => all.map((b) => b.getBoundingClientRect()).map((r) => [r.left, r.right, r.top]));
  check(buttons.every(([l, r, t]) => l >= 0 && r <= device.viewport.width && Math.abs(t - buttons[0][2]) < 3), 'les boutons tiennent sur une ligne');

  // Minuterie : le temps écoulé, la lecture s'arrête à la fin de la phrase.
  await page.click('#speechTimer');
  check((await page.textContent('#speechTimer')) === '10’', 'minuterie réglée sur 10 minutes');
  await page.evaluate(() => { const now = Date.now; window.__shift = 11 * 60000; Date.now = () => now() + window.__shift; });
  await page.waitForFunction(() => document.querySelector('#speechPlay').textContent === '▶', null, { timeout: 30000 });
  check((await page.textContent('#toast')).includes('minuterie'), 'la minuterie arrête la lecture');
  await page.evaluate(() => { window.__shift = 0; });

  // Écran éteint : le navigateur ne dessine plus rien, la voix continue et tourne les pages.
  await page.click('#speechRate'); await page.click('#speechRate'); await page.click('#speechRate'); await page.click('#speechRate'); await page.click('#speechRate');
  await page.click('#speechPlay');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.__raf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__hidden ? 'hidden' : 'visible' });
    window.__hidden = true; document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => /Page [35]/.test(navigator.mediaSession.metadata?.album), null, { timeout: 90000 });
  check(await page.getAttribute('#holder canvas', 'aria-label') === 'Page 2', 'écran éteint : la voix avance sans dessiner la page', await page.evaluate(() => navigator.mediaSession.metadata.album));
  const album = await page.evaluate(() => navigator.mediaSession.metadata.album);
  await page.click('#speechPlay'); // pause depuis l'écran verrouillé
  await page.evaluate(() => { window.requestAnimationFrame = window.__raf; window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await shown(Number(album.slice(5)));
  await page.waitForSelector('.marks .spoken', { state: 'attached' });
  check(true, 'écran rallumé : la bonne page, la phrase entourée', album);
  await page.click('#speechStop');

  check(outside.length === 0, 'aucune connexion à un autre site', outside[0] || '');
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await end();
}

(async () => {
  await makeBook(path.join(FILES, 'pieges.pdf'));
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
