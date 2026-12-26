// Sauvegarde et restauration des repères (les PDF eux-mêmes ne sont pas copiés).
import * as store from './store.js';
import { newId } from './dom.js';
import { SYMBOLS, COLORS } from './symbols.js';
import { INKS } from './ink.js';
import { download, today } from './download.js';

const text = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const integer = (value, fallback) => (Number.isInteger(value) && value >= 1 && value <= 1_000_000 ? value : fallback);
const time = (value) => (Number.isFinite(value) && value >= 0 ? value : 0);
const identifier = (value) => (typeof value === 'string' && /^[\w:-]{1,60}$/.test(value) ? value : newId());
const list = (value) => (Array.isArray(value) ? value : []);
const fileId = (value) => (typeof value === 'string' && /^[\w-]{1,60}$/.test(value) ? value : newId());
const unit = (n) => Number.isFinite(n) && n >= 0 && n <= 1;
const rect = (r) => Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n) && n >= 0 && n <= 1);

function mark(m) {
  if (!m || !integer(m.page) || !Object.hasOwn(SYMBOLS, m.symbol)) return null;
  return { id: identifier(m.id), page: m.page, symbol: m.symbol, name: text(m.name, 80), at: time(m.at) };
}

function highlight(h) {
  if (!h || !integer(h.page) || !Object.hasOwn(COLORS, h.color)) return null;
  const rects = list(h.rects).filter(rect).slice(0, 500);
  if (!rects.length) return null;
  return {
    id: identifier(h.id), page: h.page, color: h.color, rects, kind: h.kind === 'zone' ? 'zone' : 'text',
    text: text(h.text, 2000), note: text(h.note, 20000),
    tags: list(h.tags).map((t) => text(t, 30).trim()).filter(Boolean).slice(0, 20),
    at: time(h.at), updatedAt: time(h.updatedAt),
  };
}

function drawing(d) {
  if (!d || !integer(d.page) || !Object.hasOwn(INKS, d.color)) return null;
  const points = list(d.points).slice(0, 4000);
  if (points.length < 2 || points.length % 2 || !points.every(unit)) return null;
  return { id: identifier(d.id), page: d.page, color: d.color, width: unit(d.width) ? Math.min(d.width, 0.05) : 0.004, points, at: time(d.at), updatedAt: time(d.updatedAt) };
}

function gravure(g) {
  if (!g || !integer(g.page) || !rect(g.rect) || !(g.rect[2] > 0 && g.rect[3] > 0)) return null;
  return { id: fileId(g.id), page: g.page, rect: g.rect, title: text(g.title, 120), note: text(g.note, 20000), at: time(g.at), updatedAt: time(g.updatedAt) };
}

function end(e) {
  if (!e || typeof e.fileName !== 'string' || !Number.isFinite(e.size) || !integer(e.page)) return null;
  return { fileName: text(e.fileName, 300), size: e.size, pages: integer(e.pages, 1), name: text(e.name, 300), page: e.page, label: text(e.label, 120) };
}

// Carnet général, glossaire et liens.
export function sharedRecord(s) {
  return {
    notebook: { text: text(s?.notebook?.text, 500000), updatedAt: time(s?.notebook?.updatedAt) },
    terms: list(s?.terms).map((t) => t && text(t.term, 80).trim() ? { id: identifier(t.id), term: text(t.term, 80).trim(), definition: text(t.definition, 5000), at: time(t.at), updatedAt: time(t.updatedAt) } : null).filter(Boolean),
    links: list(s?.links).map((l) => {
      const a = end(l?.a);
      const b = end(l?.b);
      return a && b ? { id: identifier(l.id), a, b, note: text(l.note, 500), at: time(l.at), updatedAt: time(l.updatedAt) } : null;
    }).filter(Boolean),
    changedAt: time(s?.changedAt),
  };
}

const hasShared = (s) => Boolean(s.notebook.text || s.terms.length || s.links.length);

// Deux carnets différents sont gardés tous les deux.
function mergeNotebook(target, source) {
  const mine = target.notebook?.text || '';
  const theirs = source.notebook?.text || '';
  if (!theirs || mine.includes(theirs)) return 0;
  const joined = !mine || theirs.includes(mine) ? theirs : `${mine}\n\n— Restauré d’une sauvegarde —\n${theirs}`;
  target.notebook = { text: joined, updatedAt: Date.now() };
  return 1;
}

function mergeItems(target, source, keys) {
  let changes = 0;
  for (const key of keys) {
    target[key] ??= [];
    for (const item of source[key]) {
      const i = target[key].findIndex((x) => x.id === item.id);
      if (i < 0) { target[key].push(item); changes++; }
      else if ((item.updatedAt || 0) > (target[key][i].updatedAt || 0)) { target[key][i] = item; changes++; }
    }
  }
  return changes;
}

function pagesToRead(r) {
  if (!r || typeof r !== 'object') return null;
  const page = (n) => (Number.isInteger(n) && n > 0 ? n : undefined);
  return { from: page(r.from), to: page(r.to), skip: text(r.skip, 300) };
}

const wordsRecord = (words) => (Array.isArray(words) ? words : []).slice(0, 500)
  .filter((w) => Array.isArray(w) && typeof w[0] === 'string' && typeof w[1] === 'string').map((w) => [text(w[0], 40), text(w[1], 60)]);

function record(b) {
  if (!b || typeof b.fileName !== 'string' || !Number.isFinite(b.size)) return null;
  return {
    fileName: text(b.fileName, 300), name: text(b.name, 300), size: b.size,
    pages: integer(b.pages, 1), lastPage: integer(b.lastPage, 1),
    bookmarks: list(b.bookmarks).map(mark).filter(Boolean),
    highlights: list(b.highlights).map(highlight).filter(Boolean),
    drawings: list(b.drawings).map(drawing).filter(Boolean),
    gravures: list(b.gravures).map(gravure).filter(Boolean),
    notebook: { text: text(b.notebook?.text, 500000), updatedAt: time(b.notebook?.updatedAt) },
    finished: time(b.finished) || null,
    reading: pagesToRead(b.reading),
    emblem: Number.isInteger(b.emblem) && b.emblem >= 1 && b.emblem <= 50 ? b.emblem : null,
  };
}

export const sameBook = (a, b) => a.size === b.size && (a.fileName === b.fileName || a.pages === b.pages);

// Ajoute ce qui manque et garde la version la plus récente : rien n'est effacé.
export function merge(target, source) {
  let changes = mergeItems(target, source, ['bookmarks', 'highlights', 'drawings', 'gravures']) + mergeNotebook(target, source);
  if (!target.reading && source.reading) { target.reading = source.reading; changes++; }
  if (!target.finished && source.finished) { target.finished = source.finished; changes++; }
  if (!target.emblem && source.emblem) { target.emblem = source.emblem; changes++; }
  if ((target.lastPage || 1) === 1) target.lastPage = Math.min(source.lastPage, target.pages);
  return changes;
}

async function backupText() {
  const all = [...await store.listBooks(), ...await store.listPending()];
  const data = { app: 'athanor', version: 1, exportedAt: new Date().toISOString(), books: all.map(record).filter(Boolean), shared: sharedRecord(await store.getShared()), words: wordsRecord(JSON.parse(localStorage.getItem('dico') || '[]')) };
  return JSON.stringify(data);
}

export async function exportBackup() {
  const name = `athanor-sauvegarde-${today()}.json`;
  download(new Blob([await backupText()], { type: 'application/json' }), name);
  localStorage.setItem('lastBackup', String(Date.now()));
  return name;
}

// Vers un autre appareil, par le menu de partage quand il existe (fichier « texte » : le seul accepté partout).
// Rend 'partage', 'fichier' (rangé dans les Téléchargements) ou null (envoi abandonné).
export async function shareBackup() {
  const file = new File([await backupText()], `athanor-notes-${today()}.txt`, { type: 'text/plain' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Mes notes Athanor' }); }
    catch (error) {
      if (error.name === 'AbortError') return null;
      throw error;
    }
    localStorage.setItem('lastBackup', String(Date.now()));
    return 'partage';
  }
  download(file, file.name);
  localStorage.setItem('lastBackup', String(Date.now()));
  return 'fichier';
}

export async function importBackup(file) {
  if (file.size > 50 * 1048576) throw new Error('format');
  const data = JSON.parse(await file.text());
  if (data?.app !== 'athanor' || data.version !== 1) throw new Error('format');
  const books = await store.listBooks();
  const pending = await store.listPending();
  const result = { restored: 0, waiting: 0 };
  for (const source of list(data.books).map(record).filter(Boolean)) {
    const found = books.find((b) => sameBook(b, source));
    if (found) {
      merge(found, source);
      await store.saveBook(found);
      result.restored++;
    } else if (source.bookmarks.length || source.highlights.length || source.drawings.length || source.gravures.length || source.notebook.text || source.emblem || source.finished || source.reading || source.lastPage > 1) {
      const waiting = pending.find((b) => sameBook(b, source));
      if (waiting) { merge(waiting, source); await store.saveBook(waiting); }
      else await store.saveBook({ ...source, id: `attente:${newId()}`, pending: true });
      result.waiting++;
    }
  }
  // Le dictionnaire de prononciation : on ajoute les mots qui manquent.
  const words = wordsRecord(JSON.parse(localStorage.getItem('dico') || '[]'));
  for (const [word, spoken] of wordsRecord(data.words)) if (!words.some(([w]) => w.toLowerCase() === word.toLowerCase())) words.push([word, spoken]);
  localStorage.setItem('dico', JSON.stringify(words));
  const shared = sharedRecord(await store.getShared());
  const incoming = sharedRecord(data.shared);
  if (hasShared(incoming)) {
    mergeItems(shared, incoming, ['terms', 'links']);
    mergeNotebook(shared, incoming);
    await store.saveShared(shared);
  }
  return result;
}

// Quand un PDF est ajouté, on lui rend les repères qui l'attendaient.
export async function adopt(book) {
  for (const waiting of await store.listPending()) {
    if (!sameBook(book, waiting)) continue;
    merge(book, waiting);
    await store.saveBook(book);
    await store.deleteRecord(waiting.id);
  }
}

export function backupOverdue(books, shared) {
  const last = Number(localStorage.getItem('lastBackup')) || 0;
  const changed = [...books, shared || {}].some((b) => (b.changedAt || 0) > last);
  return changed && Date.now() - last > 7 * 86400_000;
}
