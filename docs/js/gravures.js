// Cabinet des gravures : des figures découpées dans les pages, avec titre et note.
import * as store from './store.js';
import { openPdf } from './pdf.js';
import { $, el, newId } from './dom.js';

// Dessine une partie d'une page, à bonne résolution et toujours aux couleurs d'origine.
async function renderRegion(doc, number, [x, y, w, h]) {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(1600 / (w * base.width), Math.sqrt(3_000_000 / (w * base.width * h * base.height)), 6);
  const full = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * full.width));
  canvas.height = Math.max(1, Math.round(h * full.height));
  const viewport = page.getViewport({ scale, offsetX: -x * full.width, offsetY: -y * full.height });
  await page.render({ canvas, viewport }).promise;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  canvas.width = canvas.height = 0;
  if (!blob) throw new Error('image vide');
  return blob;
}

// Rend l'image d'une gravure ; après une restauration, elle est redécoupée dans le PDF.
export async function gravureImage(book, gravure, openDoc) {
  try {
    return await store.readImage(gravure.id);
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
  let task = null;
  try {
    let doc = openDoc;
    if (!doc) {
      task = openPdf(await store.readFile(book.id), { onPassword: () => window.prompt(`Mot de passe de « ${book.name} » :`), onReadError: () => task.destroy() });
      doc = await task.promise;
    }
    if (gravure.page > doc.numPages) return null;
    const blob = await renderRegion(doc, gravure.page, gravure.rect);
    await store.writeImage(gravure.id, blob);
    return blob;
  } catch (error) {
    console.warn('Gravure impossible à redécouper', error);
    return null;
  } finally {
    await task?.destroy();
  }
}

export function createGravures({ getBook, viewer, goTo, openBook, ask, message, changed }) {
  let shown = null; // { book, gravure }
  let url = null;
  const thumbnails = [];

  const openDocFor = (book) => (getBook()?.id === book.id ? viewer.doc : null);

  function persist() {
    const { book, gravure } = shown;
    gravure.updatedAt = Date.now();
    book.changedAt = Date.now();
    store.saveBook(book).catch(() => message('Impossible d’enregistrer. Vérifiez la place libre.'));
  }

  async function show(book, gravure) {
    shown = { book, gravure };
    $('gravureTitle').value = gravure.title;
    $('gravureNote').value = gravure.note;
    $('gravureFrom').textContent = `${book.name} · page ${gravure.page}`;
    $('gravureImage').removeAttribute('src');
    $('gravureImage').alt = 'Chargement de la gravure…';
    if (!$('gravure').open) $('gravure').showModal();
    $('gravure').scrollTop = 0;
    const blob = await gravureImage(book, gravure, openDocFor(book));
    if (shown?.gravure !== gravure) return;
    URL.revokeObjectURL(url);
    url = blob ? URL.createObjectURL(blob) : null;
    if (url) $('gravureImage').src = url;
    $('gravureImage').alt = blob ? gravure.title || 'Gravure' : 'Image introuvable';
  }

  async function capture(rect) {
    const book = getBook();
    if (!book || !viewer.doc) return;
    const gravure = { id: newId(), page: viewer.page, rect, title: '', note: '', at: Date.now(), updatedAt: Date.now() };
    try {
      await store.writeImage(gravure.id, await renderRegion(viewer.doc, gravure.page, rect));
    } catch (error) {
      console.error(error);
      return message(error.name === 'QuotaExceededError' ? 'Pas assez de place libre.' : 'La gravure n’a pas pu être découpée.');
    }
    if (getBook() !== book) return store.removeImage(gravure.id);
    book.gravures.push(gravure);
    changed();
    await show(book, gravure);
  }

  async function gallery() {
    for (const u of thumbnails.splice(0)) URL.revokeObjectURL(u);
    const books = (await store.listBooks()).filter((b) => b.gravures?.length);
    $('noGravures').hidden = books.length > 0;
    const images = [];
    $('shelves').replaceChildren(...books.map((book) => el('section', {},
      el('h4', { textContent: book.name }),
      el('div', { className: 'grid' }, ...[...book.gravures].sort((a, b) => a.page - b.page).map((g) => {
        const image = el('img', { alt: '' });
        const button = el('button', { type: 'button', className: 'thumb' }, image,
          el('span', { textContent: g.title || `Page ${g.page}` }));
        button.onclick = () => show(book, g);
        images.push([book, g, image]);
        return button;
      })))));
    if (!$('cabinet').open) $('cabinet').showModal();
    for (const [book, g, image] of images) { // l'une après l'autre, pour ménager la mémoire
      if (!$('cabinet').open || !image.isConnected) return;
      const blob = await gravureImage(book, g, openDocFor(book));
      if (blob) { thumbnails.push(URL.createObjectURL(blob)); image.src = thumbnails.at(-1); }
    }
  }

  $('gravureTitle').oninput = () => { shown.gravure.title = $('gravureTitle').value; persist(); };
  $('gravureTitle').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); } };
  $('gravureNote').oninput = () => { shown.gravure.note = $('gravureNote').value; persist(); };
  $('gravurePage').onclick = async () => {
    const { book, gravure } = shown;
    $('gravure').close();
    $('cabinet').close();
    if (getBook()?.id === book.id) goTo(gravure.page, { jump: true });
    else await openBook(book.id, gravure.page);
  };
  $('gravureRemove').onclick = async () => {
    const { book, gravure } = shown;
    if (!await ask('Effacer cette gravure et sa note ?', 'Effacer')) return;
    book.gravures = book.gravures.filter((g) => g.id !== gravure.id);
    book.changedAt = Date.now();
    await store.saveBook(book);
    await store.removeImage(gravure.id);
    $('gravure').close();
    if (getBook()?.id === book.id) viewer.repaint?.();
    if ($('cabinet').open) await gallery();
  };
  $('gravure').addEventListener('close', () => {
    URL.revokeObjectURL(url);
    url = null;
    // Les titres modifiés doivent apparaître dans le cabinet.
    if ($('cabinet').open) gallery();
  });

  return { capture, gallery, show };
}
