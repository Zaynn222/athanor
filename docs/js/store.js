// Stockage local : les PDF dans le système de fichiers privé (OPFS),
// les informations (dernière page, rubans) dans IndexedDB.
import { orderLines, gutters } from './colonnes.js';
const DB = 'athanor';
let dbPromise;

function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('books', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(mode, action) {
  const base = await db();
  return new Promise((resolve, reject) => {
    const tx = base.transaction('books', mode);
    const req = action(tx.objectStore('books'));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const everything = () => run('readonly', (s) => s.getAll());
export const listBooks = async () => (await everything()).filter((b) => !b.pending && !b.kind);
// Annotations restaurées dont le PDF n'a pas encore été ajouté.
export const listPending = async () => (await everything()).filter((b) => b.pending);
// Carnet général, glossaire et liens : une seule fiche à part.
export const getShared = () => getBook('commun');
export const saveShared = (shared) => saveBook({ ...shared, id: 'commun', kind: 'commun' });
export const deleteRecord = (id) => run('readwrite', (s) => s.delete(id));
export const getBook = (id) => run('readonly', (s) => s.get(id));
export const saveBook = (book) => run('readwrite', (s) => s.put(book));

async function folder(name = 'livres') {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(name, { create: true });
}

export async function writeImage(id, blob) {
  const handle = await (await folder('gravures')).getFileHandle(`${id}.jpg`, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
}

export async function readImage(id) {
  const dir = await folder('gravures');
  const file = await (await dir.getFileHandle(`${id}.jpg`)).getFile();
  if (!file.size) throw new DOMException('image vide', 'NotFoundError');
  return file;
}

export async function removeImage(id) {
  await (await folder('gravures')).removeEntry(`${id}.jpg`).catch((e) => {
    if (e.name !== 'NotFoundError') throw e;
  });
}

export async function writeFile(id, file, onProgress) {
  const dir = await folder();
  const handle = await dir.getFileHandle(`${id}.pdf`, { create: true });
  const writable = await handle.createWritable();
  let done = 0;
  const counter = new TransformStream({
    transform(chunk, controller) {
      done += chunk.byteLength;
      onProgress?.(done / file.size);
      controller.enqueue(chunk);
    },
  });
  await file.stream().pipeThrough(counter).pipeTo(writable);
}

export async function readFile(id) {
  const dir = await folder();
  return (await dir.getFileHandle(`${id}.pdf`)).getFile();
}

export async function removeFile(id) {
  const dir = await folder();
  await dir.removeEntry(`${id}.pdf`).catch((e) => {
    if (e.name !== 'NotFoundError') throw e;
  });
}

export async function deleteBook(id) {
  const book = await getBook(id);
  for (const gravure of book?.gravures || []) await removeImage(gravure.id);
  await removeText(id);
  await removeRecognized(id);
  await run('readwrite', (s) => s.delete(id));
  await removeFile(id);
}

// Efface les copies restées sans fiche (import interrompu depuis plus d'une heure).
export async function cleanOrphans() {
  const known = new Set((await listBooks()).map((b) => `${b.id}.pdf`));
  const dir = await folder();
  for await (const [name, handle] of dir.entries()) {
    if (known.has(name)) continue;
    const { lastModified } = await handle.getFile().catch(() => ({ lastModified: Date.now() }));
    if (Date.now() - lastModified > 3600_000) await dir.removeEntry(name).catch(() => {});
  }
}

// Texte des livres, gardé pour que la recherche suivante soit rapide.
export async function readText(id) {
  try {
    const dir = await folder('textes');
    return JSON.parse(await (await (await dir.getFileHandle(`${id}.json`)).getFile()).text());
  } catch {
    return null; // absent ou abîmé : il sera relu dans le PDF
  }
}

export async function writeText(id, data) {
  const handle = await (await folder('textes')).getFileHandle(`${id}.json`, { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify(data));
  await writable.close();
}

export async function removeText(id) {
  await (await folder('textes')).removeEntry(`${id}.json`).catch(() => {});
}

// Texte reconnu sur les pages scannées : un petit fichier par page.
const scanName = (id, page) => `${id}.${page}.json`;

export async function readRecognized(id, page) {
  try {
    const handle = await (await folder('ocr')).getFileHandle(scanName(id, page));
    const lines = JSON.parse(await (await handle.getFile()).text());
    // Lignes qui portent leur colonne : déjà dans l'ordre de lecture.
    if (lines?.v === 2) return lines.lines[0]?.length > 3 ? lines.lines : orderLines(lines.lines);
    if (!Array.isArray(lines)) return null;
    // Ancienne reconnaissance d'une page en colonnes : ses lignes traversaient les colonnes, elle est à refaire.
    const boxes = lines.flatMap(([top, height, words]) => words.map(([, left, width]) => ({ left, width, top, height })));
    return gutters(boxes).length ? null : lines;
  } catch {
    return null; // pas encore reconnue, ou fichier abîmé
  }
}

export async function writeRecognized(id, page, lines) {
  const handle = await (await folder('ocr')).getFileHandle(scanName(id, page), { create: true });
  const writable = await handle.createWritable();
  await writable.write(JSON.stringify({ v: 2, lines }));
  await writable.close();
}

export async function removeRecognized(id) {
  const dir = await folder('ocr');
  const names = [];
  for await (const name of dir.keys()) if (name.startsWith(`${id}.`)) names.push(name);
  for (const name of names) await dir.removeEntry(name).catch(() => {});
}
