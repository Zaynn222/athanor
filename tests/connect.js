// Essais des liens entre livres : recherche partout, liens, glossaire, carnet général (prérequis : e2e.js).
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
  const shown = (n, title) => page.waitForFunction(([n, title]) => document.querySelector('#holder canvas')?.getAttribute('aria-label') === `Page ${n}`
    && (!title || document.querySelector('#title').textContent === title)
    && !document.querySelector('#holder').classList.contains('loading') && document.querySelector('#busy').hidden, [n, title]);
  const add = (f) => page.setInputFiles('#file', path.join(FILES, f));
  const jump = async (n) => { await page.click('#gotoButton'); await page.fill('#pageNumber', String(n)); await page.click('#gotoForm button[value=ok]'); await shown(n); };
  const library = async () => { await page.click('#back'); await page.waitForSelector('#library:not([hidden]) .book'); };
  const close = (id) => page.click(`#${id} button:has-text("Fermer")`);
  const save = async (click, name) => {
    const [download] = await Promise.all([page.waitForEvent('download'), click()]);
    await download.saveAs(path.join(SHOTS, name));
    return path.join(SHOTS, name);
  };
  const end = async () => { await context.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { page, shown, add, jump, library, close, save, end };
}

async function run(name, device) {
  console.log(`\n=== ${name} ===`);
  const errors = [];
  const { page, shown, add, jump, library, close, save, end } = await session(device, errors);
  const everywhere = async (word) => {
    await page.click('#everywhereButton');
    await page.fill('#allInput', word); await page.press('#allInput', 'Enter');
    await page.waitForFunction(() => /résultat|Aucun|deux lettres/.test(document.querySelector('#allStatus').textContent), null, { timeout: 120000 });
  };
  const groups = () => page.evaluate(() => [...document.querySelectorAll('#allResults section')].map((s) => `${s.querySelector('h4').textContent}:${s.querySelectorAll('.result').length}`).join(' '));

  await add('sommaire.pdf'); await shown(1); await library();
  await add('texte-3000.pdf'); await shown(1); await library();
  await add('jpx.pdf'); await shown(1);

  // Glossaire depuis un surlignage, carnets.
  await library(); await page.click('.book:has-text("sommaire") .book-open'); await shown(1, 'sommaire');
  await page.locator('.textLayer span', { hasText: 'régule' }).dblclick({ position: { x: (await page.locator('.textLayer span', { hasText: 'régule' }).boundingBox()).width * 0.13, y: 6 } });
  await page.click('#addNote');
  await page.waitForSelector('#editor[open]');
  const quoted = (await page.textContent('#quote')).replace(/[«» ]/g, '');
  check(quoted === 'régule', 'mot surligné', quoted);
  await page.fill('#note', 'La matière lourde au fond du creuset.');
  await page.click('#editTerm');
  await page.fill('#termDefinition', 'Métal séparé sous la scorie ');
  await page.click('#signs button >> nth=7');
  await page.screenshot({ path: `${SHOTS}/${name}-terme.png` });
  await close('term');
  await page.click('#notebookButton');
  await page.fill('#notebookText', 'Carnet du livre : le creuset.');
  await page.click('#notebookTabs [data-tab=general]');
  check(await page.inputValue('#notebookText') === '', 'carnet général distinct du carnet du livre');
  await page.fill('#notebookText', 'Idée commune aux trois livres : la calcination.');
  await page.click('#stamp');
  check((await page.inputValue('#notebookText')).endsWith('\n[sommaire, p. 1] '), 'référence au livre et à la page insérée');
  await page.click('#notebookTabs [data-tab=livre]');
  check(await page.inputValue('#notebookText') === 'Carnet du livre : le creuset.', 'les deux carnets gardés');
  await close('notebook');

  // Lien entre deux livres.
  await page.click('#myMarks'); await page.click('#linkStart');
  await page.click('#linkHere');
  check(await page.isVisible('#linkBanner') && (await page.textContent('#toast')).includes('autre page'), 'pas de lien d’une page vers elle-même');
  await library();
  await page.click('.book:has-text("texte-3000") .book-open'); await shown(1, 'texte-3000');
  check(await page.isVisible('#linkBanner'), 'le lien en attente suit dans l’autre livre');
  await jump(120);
  await page.screenshot({ path: `${SHOTS}/${name}-lien.png` });
  await page.click('#linkHere');
  check(await page.isHidden('#linkBanner') && await page.textContent('#linkBadge') === '⇄ 1', 'lien créé, signalé sur la page');
  await page.click('#linkBadge');
  await page.fill('#linkList input', 'Même opération décrite'); await page.press('#linkList input', 'Enter');
  check(await page.isVisible('#links'), '« Entrée » ne ferme pas la liste des liens');
  await page.screenshot({ path: `${SHOTS}/${name}-liens.png` });
  await page.click('#linkList .mark-go'); await shown(1, 'sommaire');
  check((await page.textContent('#return')).includes('texte-3000, p. 120') && await page.textContent('#linkBadge') === '⇄ 1', 'le lien ouvre l’autre livre, avec retour');
  await page.click('#return'); await shown(120, 'texte-3000');
  check(await page.isHidden('#return'), 'retour au livre et à la page de départ');
  await jump(121);
  check(await page.isHidden('#linkBadge'), 'pas de pastille ailleurs');
  await page.click('#myMarks'); await page.click('#filters .chip:has-text("Liens")');
  check(await page.locator('#markList .mark').count() === 1 && (await page.textContent('#markList')).includes('Depuis la page 120'), 'liens listés dans les repères');
  await close('marks');

  // Recherche partout.
  await library();
  await everywhere('creuset');
  const got = await groups();
  check(got === 'Dans mes notes:2 sommaire:2', 'notes et livres fouillés ensemble, sans accents ni majuscules', got);
  check((await page.textContent('#allStatus')).includes('jpx (scanné, texte pas encore reconnu)'), 'livre scanné signalé');
  await page.screenshot({ path: `${SHOTS}/${name}-partout.png` });
  await page.click('#allResults section:has(h4:text("sommaire")) .result >> nth=1'); await shown(3, 'sommaire');
  check(await page.locator('.found').count() === 2, 'résultat : bon livre, bonne page, mots entourés');
  await library();
  let t = Date.now(); await everywhere('antimoine'); const first = Date.now() - t;
  check((await groups()).includes('texte-3000:100'), 'gros livre : résultats limités par livre', `${first / 1000}s`);
  await close('everywhere');
  t = Date.now(); await everywhere('page 2999.');
  check((await groups()) === 'texte-3000:1', 'recherche suivante rapide (texte gardé)', `${(Date.now() - t) / 1000}s`);
  await close('everywhere');

  // Glossaire.
  await page.click('#glossaryButton');
  check((await page.locator('#termList strong').allTextContents()).join() === 'régule', 'terme au glossaire');
  await page.click('#newTerm'); await page.fill('#termName', 'Athanor'); await page.fill('#termDefinition', 'Le four'); await close('term');
  await page.waitForFunction(() => document.querySelectorAll('#termList strong').length === 2);
  check((await page.locator('#termList strong').allTextContents()).join() === 'Athanor,régule', 'glossaire trié');
  await page.fill('#termFilter', 'scorie');
  check(await page.locator('#termList strong').count() === 1, 'filtre du glossaire sur la définition');
  await page.screenshot({ path: `${SHOTS}/${name}-glossaire.png` });
  await page.click('#termList .result'); await page.click('#termPassages');
  await page.waitForFunction(() => /résultat/.test(document.querySelector('#allStatus').textContent), null, { timeout: 120000 });
  check((await groups()).includes('sommaire:1'), 'passages du terme retrouvés', await groups());
  await close('everywhere');

  // Export et sauvegarde, puis appareil neuf.
  const doc = await save(() => page.click('#exportAll'), `${name}-commun.docx`);
  check(fs.statSync(doc).size > 1000, 'document exporté');
  const backup = await save(() => page.click('#backup'), `${name}-commun.json`);
  const data = JSON.parse(fs.readFileSync(backup));
  check(data.shared.terms.length === 2 && data.shared.links.length === 1 && data.shared.notebook.text.includes('calcination'), 'sauvegarde : carnet général, glossaire, liens');
  await page.click('.book:has-text("jpx") .icon-button'); await page.click('#confirmOk');
  await page.waitForFunction(() => document.querySelectorAll('.book').length === 2);
  check(errors.length === 0, 'aucune erreur ni alerte', errors.slice(0, 4).join(' | '));
  await end();

  const fresh = await session(device, errors);
  const p = fresh.page;
  for (let i = 0; i < 2; i++) {
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.setInputFiles('#backupFile', backup);
    await p.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Restauration'));
  }
  await p.click('#glossaryButton');
  check(await p.locator('#termList strong').count() === 2, 'appareil neuf : glossaire restauré deux fois, sans doublon');
  await fresh.close('glossary');
  await fresh.add('texte-3000.pdf'); await fresh.shown(121);
  check(true, 'appareil neuf : reprise à la page où l’on en était');
  await fresh.jump(120);
  await p.click('#linkBadge'); await p.click('#linkList .mark-go');
  await p.waitForFunction(() => document.querySelector('#toast').textContent.startsWith('Ajoutez d’abord'), null, { timeout: 15000 }).catch(() => {});
  check((await p.textContent('#toast')).includes('Ajoutez d’abord'), 'lien vers un livre absent : message clair');
  await p.click('#linkList .icon-button'); await p.click('#confirmOk');
  await p.waitForFunction(() => document.querySelector('#linkBadge').hidden && !document.querySelector('#links').open);
  check(true, 'lien effacé après confirmation');
  check(errors.length === 0, 'aucune erreur', errors.slice(0, 4).join(' | '));
  await fresh.end();
}

(async () => {
  await run('tablette', { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true });
  await run('telephone', { viewport: { width: 384, height: 780 }, deviceScaleFactor: 2.8, isMobile: true, hasTouch: true });
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
