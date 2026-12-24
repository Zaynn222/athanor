// Stockage local : les PDF dans le système de fichiers privé (OPFS),
// les informations (dernière page, rubans) dans IndexedDB.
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
export const listBooks = async () => (await everything()).filter((b) => !b.pending);
// Annotations restaurées dont le PDF n'a pas encore été ajouté.
export const listPending = async () => (await everything()).filter((b) => b.pending);
export const deleteRecord = (id) => run('readwrite', (s) => s.delete(id));
export const getBook = (id) => run('readonly', (s) => s.get(id));
export const saveBook = (book) => run('readwrite', (s) => s.put(book));

async function folder() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('livres', { create: true });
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
