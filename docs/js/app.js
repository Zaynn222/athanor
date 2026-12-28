import * as store from './store.js';
import { openPdf } from './pdf.js';
import { Viewer } from './viewer.js';
import { attachGestures } from './gestures.js';
import { SYMBOLS, icon } from './symbols.js';
import { $, el, newId } from './dom.js';
import { createAnnotations, ribbonShape } from './annotations.js';
import { exportBackup, shareBackup, importBackup, adopt, backupOverdue } from './backup.js';
import { createSearch } from './search.js';
import { createScan } from './scan.js';
import { createSpeech } from './speech.js';
import { createDisplay, createOutline } from './reading.js';
import { createShared } from './shared.js';
import { createEverywhere } from './everywhere.js';
import { createEmblems, emblemUrl, isEmblem, roman } from './emblems.js';
import { showPlanet, waxSeal, stamp } from './adornments.js';
import { createFurnace } from './furnace.js';
import { createBigScreen } from './grand-ecran.js';
import { createGravures, gravureImage } from './gravures.js';
import { buildDocument, hasNotes, hasShared } from './docx.js';
import { download, today } from './download.js';

const megabytes = (bytes) => `${(bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0)} Mo`;

let book = null;     // fiche du livre ouvert
let loading = null;  // chargement PDF.js en cours
let openToken = 0;
let fresh = null;  // ruban qui vient d'être posé
let returnTo = null; // où revenir : { page } ou { page, bookId, name }

const viewer = new Viewer($('stage'), $('holder'), {
  onRendered(page) {
    $('pageError').hidden = true;
    annotations.paint();
    scan.draw();
    speech.rendered(page);
    bigScreen.update();
  },
  onError(page, error) {
    console.error(error);
    $('pageError').textContent = `La page ${page} n’a pas pu être affichée.`;
    $('pageError').hidden = false;
  },
});

function message(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(message.timer);
  message.timer = setTimeout(() => { $('toast').hidden = true; }, 5000);
}

function ask(text, confirmLabel) {
  $('confirmText').textContent = text;
  $('confirmOk').textContent = confirmLabel;
  const dialog = $('confirm');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}

function save() {
  if (book) store.saveBook(book).catch(() => message('Impossible d’enregistrer. Vérifiez la place libre.'));
}

const recognized = (n) => (book ? store.readRecognized(book.id, n) : null);
viewer.recognized = recognized;
const search = createSearch({ viewer, goTo, recognized, repaint: () => annotations.paint() });
const gravures = createGravures({
  getBook: () => book, viewer, goTo, openBook, ask, message,
  changed: () => { book.changedAt = Date.now(); save(); annotations.paint(); },
});
const annotations = createAnnotations({
  getBook: () => book, save, viewer, goTo, ask, gravures, exportNotes: (one) => exportNotes([one]),
  shared: {
    startLink: (label) => shared.startLink(label), editTerm: (t, word) => shared.editTerm(t, word),
    linksOfBook: (b) => shared.linksOfBook(b), linkRow: (...args) => shared.linkRow(...args),
  },
  decorate: (sheet) => { search.paint(sheet); speech.paint(sheet); },
});
viewer.repaint = () => annotations.paint();

async function exportNotes(books, common) {
  if (!books.some(hasNotes) && !hasShared(common)) return message('Il n’y a pas encore de notes à exporter.');
  busy('Préparation du document…');
  try {
    const blob = await buildDocument(books, (b, g) => gravureImage(b, g, book?.id === b.id ? viewer.doc : null), common);
    const name = books.length === 1 ? books[0].name.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60) : 'mes-livres';
    download(blob, `athanor-notes-${name}-${today()}.docx`);
    message('Document créé, dans vos Téléchargements.');
  } catch (error) {
    console.error(error);
    message('Le document n’a pas pu être créé.');
  }
  busy(null);
}
const display = createDisplay({ viewer });
const furnace = createFurnace();
// Voix et reconnaissance gardent l'écran allumé ; la voix fait aussi baisser le feu.
function hold(who, on) {
  display.hold(who, on);
  if (who === 'speech') furnace.duck(on);
}
const showOutline = createOutline({ viewer, goTo });
const scan = createScan({
  getBook: () => book, viewer, message, hold,
  recognized: (n) => { search.forget(n); viewer.forget(n); },
});
const speech = createSpeech({
  getBook: () => book, viewer, goTo, scan, message, hold, ask, repaint: () => annotations.paint(),
  recognized: (n) => store.readRecognized(book.id, n), changed: () => save(),
  // La voix a tourné la page écran éteint : on retient où elle en est.
  readAway(page) {
    if (!book) return;
    book.lastPage = page;
    if (!book.finished && page === book.pages) book.finished = book.changedAt = Date.now();
    save();
  },
});
const shared = createShared({
  getBook: () => book, viewer, goTo, openBook, ask, message, saveOpenBook: save,
  searchAll: (word) => everywhere.open(word),
  setReturn: (back) => { returnTo = back; updateChrome(viewer.page); },
});
const everywhere = createEverywhere({
  openBook, getShared: () => shared.data, mark: (word) => search.mark(word), gravures,
  openNotebook: (which) => shared.openNotebook(which), editTerm: (t) => shared.editTerm(t), follow: (end) => shared.follow(end),
});
viewer.decorate = () => drawRibbons(viewer.page);
const emblems = createEmblems({
  async choose(id, n) {
    const record = await store.getBook(id);
    if (!record) return;
    record.emblem = n;
    record.changedAt = Date.now();
    await store.saveBook(record);
    await showLibrary();
  },
});

// ---------- Bibliothèque ----------

async function showLibrary() {
  const books = (await store.listBooks()).sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt));
  $('empty').hidden = books.length > 0;
  emblems.today();
  showPlanet();
  await shared.load();
  $('reminder').hidden = !backupOverdue(books, shared.data);
  // Chaque livre garde sa reliure : elle dépend de son rang d'arrivée.
  const ranks = [...books].sort((a, b) => a.addedAt - b.addedAt).map((b) => b.id);
  $('books').replaceChildren(...books.map((b) => {
    const rank = ranks.indexOf(b.id);
    const percent = b.pages > 1 ? Math.round(((b.lastPage - 1) / (b.pages - 1)) * 100) : 100;
    const count = (b.bookmarks?.length || 0) + (b.highlights?.length || 0) + (b.gravures?.length || 0);
    const open = el('button', { className: 'book-open' },
      el('span', { className: 'book-title', textContent: b.name }),
      el('span', { className: 'book-meta', textContent: `Page ${b.lastPage} sur ${b.pages} · ${percent} % · ${megabytes(b.size)}${count ? ` · ${count} repère${count > 1 ? 's' : ''}` : ''}` }),
      el('span', { className: 'book-progress' }, el('span', { style: `width:${percent}%` })));
    const spine = el('span', { className: 'spine', textContent: roman(rank + 1) });
    const seal = el('button', { type: 'button', className: 'seal', textContent: `${'☉☽☿♀♂♃♄'[rank % 7]}\uFE0E` });
    if (isEmblem(b.emblem)) seal.replaceChildren(el('img', { src: emblemUrl(b.emblem), alt: '' }));
    seal.setAttribute('aria-label', `Choisir l’emblème de ${b.name}`);
    seal.onclick = () => emblems.gallery(b);
    open.onclick = () => openBook(b.id);
    const remove = el('button', { className: 'icon-button', innerHTML: icon('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>') });
    remove.setAttribute('aria-label', `Retirer ${b.name}`);
    remove.onclick = async () => {
      if (!await ask(`Retirer « ${b.name} » ? Ses rubans, surlignages, notes, dessins, gravures et carnet seront perdus. Votre fichier d’origine n’est pas touché.`, 'Retirer')) return;
      await store.deleteBook(b.id);
      await showLibrary();
    };
    const card = el('li', { className: `book ${['red', 'blue', 'ivory'][rank % 3]}` }, spine, seal, open);
    if (b.finished) {
      const wax = el('button', { type: 'button', className: 'wax', innerHTML: waxSeal() });
      wax.setAttribute('aria-label', `Livre achevé : retirer le sceau de ${b.name}`);
      wax.onclick = () => unseal(b.id);
      card.append(wax);
    } else card.append(flask(percent, rank));
    card.append(remove);
    return card;
  }));
}

async function unseal(id) {
  if (!await ask('Retirer le sceau « livre achevé » ?', 'Retirer')) return;
  const record = await store.getBook(id);
  record.finished = null;
  record.changedAt = Date.now();
  await store.saveBook(record);
  await showLibrary();
}

// La fiole se remplit avec la lecture : noir, puis blanc, puis rouge.
function flask(percent, rank) {
  const shape = 'M13 4h8v12c7 3 11 8 11 15 0 9-7 15-15 15S2 40 2 31c0-7 4-12 11-15z';
  const color = percent < 34 ? '#0B0B10' : percent < 67 ? '#F6F1E4' : '#B3242D';
  const box = el('span', { className: 'flask', innerHTML: `<svg viewBox="0 0 34 50" width="30" height="44" aria-hidden="true"><clipPath id="flask${rank}"><path d="${shape}"/></clipPath><rect y="${46 - 32 * percent / 100}" width="34" height="50" fill="${color}" clip-path="url(#flask${rank})"/><path d="${shape}M11 4h12" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>` });
  return box;
}

async function importFile(file) {
  if (!file) return;
  const existing = (await store.listBooks()).find((b) => b.fileName === file.name && b.size === file.size);
  if (existing) { message('Ce livre est déjà dans la bibliothèque.'); return openBook(existing.id); }
  const { quota, usage } = await navigator.storage.estimate();
  if (quota && quota - usage < file.size * 1.05) return message('Pas assez de place libre pour ce livre.');
  await navigator.storage.persist?.();

  const id = newId();
  busy(`Copie du livre… 0 %`);
  let task;
  try {
    await store.writeFile(id, file, (p) => busy(`Copie du livre… ${Math.round(p * 100)} %`));
    busy('Lecture du livre…');
    let cancelled = false;
    task = openPdf(await store.readFile(id), {
      onPassword: (wrong) => {
        const answer = window.prompt(wrong ? 'Mot de passe incorrect. Réessayez :' : 'Ce PDF est protégé. Mot de passe :');
        cancelled = answer === null;
        return answer;
      },
      onReadError: () => task.destroy(),
    });
    const doc = await task.promise.catch((e) => { throw cancelled ? new Error('annulé') : e; });
    await store.saveBook({
      id, name: file.name.replace(/\.pdf$/i, ''), fileName: file.name, size: file.size,
      pages: doc.numPages, lastPage: 1, zoom: 1, bookmarks: [], highlights: [], drawings: [], gravures: [], addedAt: Date.now(),
    });
    await adopt(await store.getBook(id));
    await task.destroy();
    busy(null);
    await openBook(id);
  } catch (error) {
    console.error(error);
    await task?.destroy();
    await store.removeFile(id).catch(() => {});
    busy(null);
    if (error.message !== 'annulé') {
      message(error.name === 'QuotaExceededError' ? 'Pas assez de place libre pour ce livre.' : 'Ce fichier n’a pas pu être ouvert. Est-ce bien un PDF complet ?');
    }
  }
}

function busy(text) {
  $('busy').hidden = !text;
  $('busyText').textContent = text || '';
}

// ---------- Lecture ----------

async function openBook(id, startPage) {
  const token = ++openToken;
  const record = await store.getBook(id);
  if (!record) return;
  if (startPage) record.lastPage = Math.min(startPage, record.pages);
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  if (book?.id !== id) { speech.stop(); scan.reset(); }
  annotations.reset();
  bigScreen.empty();
  viewer.close(); // on peut venir d'un autre livre ouvert, en suivant un lien
  book = record;
  book.bookmarks ??= [];
  book.highlights ??= []; // livres ajoutés avec une version précédente
  book.drawings ??= [];
  book.gravures ??= [];
  returnTo = null;
  $('library').hidden = true;
  $('reader').hidden = false;
  display.keepAwake();
  search.reset();
  if (history.state?.view !== 'reader') history.pushState({ view: 'reader' }, '');
  $('title').textContent = book.name;
  $('pageError').hidden = true;
  updateChrome(book.lastPage);
  busy('Ouverture…');
  loading?.destroy();
  let task;
  try {
    task = loading = openPdf(await store.readFile(id), {
      onPassword: (wrong) => window.prompt(wrong ? 'Mot de passe incorrect. Réessayez :' : 'Ce PDF est protégé. Mot de passe :'),
      onReadError: () => message('Lecture du fichier impossible.'),
    });
    const doc = await task.promise;
    if (token !== openToken) return;
    await viewer.setDocument(doc, book.lastPage, book.zoom);
    if (token !== openToken) return;
    book.openedAt = Date.now();
    save();
    busy(null);
  } catch (error) {
    if (token !== openToken) return;
    console.error(error);
    busy(null);
    message('Ce livre n’a pas pu être ouvert.');
    history.back();
  }
}

function closeBook() {
  bigScreen.empty();
  immerse(false);
  openToken++;
  speech.stop();
  scan.reset();
  annotations.reset();
  search.reset();
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  viewer.close();
  loading?.destroy();
  loading = null;
  book = null;
  busy(null);
  $('reader').hidden = true;
  $('library').hidden = false;
  shared.drawBanner();
  display.keepAwake();
  showLibrary();
}

function updateChrome(page) {
  if (!book) return;
  const ratio = book.pages > 1 ? (page - 1) / (book.pages - 1) : 1;
  $('position').textContent = `Page ${page} sur ${book.pages}`;
  $('percent').textContent = `${Math.round(ratio * 100)} % lu`;
  $('marker').style.left = `${ratio * 100}%`;
  $('previous').disabled = page <= 1;
  $('next').disabled = page >= book.pages;
  $('return').hidden = !returnTo || (!returnTo.bookId && returnTo.page === page);
  $('return').textContent = returnTo ? `↩ ${returnTo.name ? `${returnTo.name}, p. ${returnTo.page}` : `Revenir page ${returnTo.page}`}` : '';
  $('stage').classList.toggle('with-return', !$('return').hidden);
  drawRibbons(page);
  shared.pageChanged();
  shared.drawBanner();
}

function goTo(page, { jump = false } = {}) {
  if (!book || !viewer.doc) return;
  const target = Math.min(Math.max(1, page), book.pages);
  if (target === viewer.page) return;
  if (jump) returnTo = { page: viewer.page };
  // Arrivé au bout en tournant les pages (pas en sautant à la fin) : le livre reçoit son sceau.
  else if (target === book.pages && viewer.page === target - 1) finishBook();
  annotations.pageChanged();
  book.lastPage = target;
  save();
  updateChrome(target);
  viewer.show(target);
  shared.pageChanged(); // après le changement de page
}

function finishBook() {
  if (!book || book.finished) return;
  book.finished = book.changedAt = Date.now();
  save();
  stamp(document.querySelector('.page-area'));
  message('Livre achevé : il reçoit son sceau de cire.');
}

// ---------- Rubans ----------

function drawRibbons(page) {
  const here = book.bookmarks.filter((m) => m.page === page);
  $('ribbons').replaceChildren(...here.map((mark) => {
    const button = el('button', { className: 'ribbon' }, ribbonShape(mark.symbol));
    button.setAttribute('aria-label', `Ruban ${mark.name || SYMBOLS[mark.symbol].label}`);
    button.onclick = () => annotations.openList();
    if (mark.id === fresh) button.classList.add('drop'); // il vient d'être posé
    return button;
  }));
}

function openPlace() {
  if (!viewer.doc) return;
  $('placeTitle').textContent = `Poser un ruban page ${viewer.page}`;
  $('markName').value = '';
  $('place').showModal();
}

function place(symbol) {
  const name = $('markName').value.trim();
  const same = book.bookmarks.find((m) => m.page === viewer.page && m.symbol === symbol);
  if (same) same.name = name || same.name;
  else book.bookmarks.push({ id: newId(), page: viewer.page, symbol, name, at: Date.now() });
  book.changedAt = Date.now();
  save();
  fresh = same ? same.id : book.bookmarks.at(-1).id;
  drawRibbons(viewer.page);
  fresh = null;
  $('place').close();
  stamp(document.querySelector('.page-area'));
}

// ---------- Aller à la page, mesures ----------

function openGoTo() {
  if (!viewer.doc) return;
  for (const input of [$('pageNumber'), $('pageSlider')]) {
    input.max = book.pages;
    input.value = viewer.page;
  }
  $('goto').showModal();
  $('pageNumber').focus();
  $('pageNumber').select();
  showOutline();
}


// ---------- Branchements ----------

$('file').onchange = async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  await importFile(file);
};
$('add').onclick = () => $('file').click();
$('back').onclick = () => history.back();
window.addEventListener('popstate', () => { if (!$('reader').hidden) closeBook(); });
const bigScreen = createBigScreen({ getBook: () => book, viewer, display, goTo, addBook: importFile, restore, reachedEnd: finishBook, message });
// Un toucher au milieu de la page masque les barres ; un autre les rend. Sans gêner surlignages, voix ni sélection.
let selected = false;
let hinted = false;
const immerse = (on) => {
  $('reader').classList.toggle('immersive', on);
  $('speechFull').setAttribute('aria-pressed', String(on));
  $('speechFull').setAttribute('aria-label', on ? 'Quitter le plein écran' : 'Plein écran');
  if ($('speechFull').title) $('speechFull').title = $('speechFull').getAttribute('aria-label');
};
// Pendant l'écoute, toucher une phrase la fait lire : le plein écran a son propre bouton.
$('speechFull').onclick = () => immerse(!$('reader').classList.contains('immersive'));
$('stage').addEventListener('pointerdown', () => { selected = !document.getSelection().isCollapsed; });
$('stage').addEventListener('click', (event) => {
  const { clientX } = event;
  setTimeout(() => {
    const box = $('stage').getBoundingClientRect();
    if (selected || !document.getSelection().isCollapsed || document.querySelector('dialog[open]')) return;
    if (!$('speechBar').hidden || !$('zoneHint').hidden || !$('colorBar').hidden) return;
    if (clientX < box.left + box.width * 0.25 || clientX > box.right - box.width * 0.25) return;
    const on = !$('reader').classList.contains('immersive');
    immerse(on);
    if (on && !hinted) message('Touchez la page pour faire revenir les barres.');
    hinted ||= on;
  });
});
$('previous').onclick = () => bigScreen.turn(-1);
$('next').onclick = () => bigScreen.turn(1);
$('mark').onclick = openPlace;
$('myMarks').onclick = () => annotations.openList();
$('cabinetButton').onclick = () => gravures.gallery();
$('exportAll').onclick = async () => exportNotes(await store.listBooks(), shared.data);
$('backup').onclick = async () => {
  try {
    const name = await exportBackup();
    message(`Sauvegarde créée : ${name}, dans vos Téléchargements.`);
    await showLibrary();
  } catch (error) {
    console.error(error);
    message('La sauvegarde a échoué.');
  }
};
$('restore').onclick = () => $('backupFile').click();
$('backupFile').onchange = async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (file) await restore(file);
};
async function restore(file) {
  try {
    const { restored, waiting } = await importBackup(file);
    message(`Restauration faite : ${restored} livre(s) mis à jour${waiting ? `, ${waiting} en attente de leur PDF` : ''}.`);
    await showLibrary();
  } catch (error) {
    console.error(error);
    message('Ce fichier n’est pas une sauvegarde Athanor lisible.');
  }
}
$('send').onclick = async () => {
  try {
    const sent = await shareBackup();
    if (sent === 'fichier') message('Fichier créé dans vos Téléchargements : envoyez-le à l’autre appareil, puis touchez « Restaurer ».');
    if (sent) await showLibrary();
  } catch (error) {
    console.error(error);
    message('L’envoi a échoué. Essayez « Sauvegarder mes repères ».');
  }
};
$('gotoButton').onclick = openGoTo;
$('progress').onclick = openGoTo;
$('return').onclick = async () => {
  const back = returnTo;
  returnTo = null;
  if (!back.bookId) return goTo(back.page);
  await openBook(back.bookId, back.page);
};
// « Entrée » sur le clavier range le clavier au lieu de fermer la fenêtre sans poser le ruban.
$('markName').onkeydown = (event) => {
  if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); }
};
$('pageSlider').oninput = () => { $('pageNumber').value = $('pageSlider').value; };
$('pageNumber').oninput = () => { $('pageSlider').value = $('pageNumber').value; };
$('gotoForm').onsubmit = (event) => {
  if (event.submitter?.value !== 'ok') return;
  const page = Number.parseInt($('pageNumber').value, 10);
  if (Number.isFinite(page)) goTo(page, { jump: true });
};
$('choices').replaceChildren(...Object.entries(SYMBOLS).map(([key, s]) => {
  const button = el('button', { type: 'button', className: 'choice' }, ribbonShape(key), el('span', { textContent: s.label }));
  button.onclick = () => place(key);
  return button;
}));

attachGestures($('stage'), $('holder'), viewer, {
  turn: (step) => bigScreen.turn(step),
  swipeAllowed: () => annotations.canSwipe(),
  zoomed: (zoom) => { if (book) { book.zoom = zoom; save(); } },
});

let resizeTimer;
new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const current = viewer.cache.get(viewer.page);
    if (viewer.doc && current && current.key !== viewer.key()) viewer.refresh();
    bigScreen.update();
  }, 250);
}).observe($('stage'));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);

// Revenu un autre jour : la gravure et la planète changent.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !$('library').hidden) { emblems.today(); showPlanet(); }
});

(async () => {
  if (history.state?.view === 'reader') history.replaceState(null, '');
  try {
    if (!navigator.storage?.getDirectory) throw new Error('stockage absent');
    await store.cleanOrphans();
    await showLibrary();
  } catch (error) {
    console.error(error);
    message('Ce navigateur ne permet pas d’enregistrer les livres. Utilisez Chrome, hors navigation privée.');
  }
})();
