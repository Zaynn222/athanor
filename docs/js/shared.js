// Ce qui relie les livres : carnets, glossaire et liens entre passages.
import * as store from './store.js';
import { $, el, newId } from './dom.js';
import { icon } from './symbols.js';
import { sameBook, sharedRecord } from './backup.js';
import { foldQuery } from './textsearch.js';

export const SIGNS = ['☉', '☽', '☿', '♀', '♂', '♃', '♄', '♁', '△', '▽'];

export function createShared({ getBook, viewer, goTo, openBook, ask, message, saveOpenBook, searchAll, setReturn }) {
  let data = sharedRecord(null);
  let tab = 'livre';
  let start = null; // première extrémité d'un lien en cours
  let term = null;  // terme du glossaire ouvert

  async function load() {
    data = sharedRecord(await store.getShared());
  }

  function persist() {
    data.changedAt = Date.now();
    store.saveShared(data).catch(() => message('Impossible d’enregistrer. Vérifiez la place libre.'));
  }

  // ---------- Carnets ----------

  function showTab(next) {
    const book = getBook();
    tab = book ? next : 'general';
    $('notebookTabs').hidden = !book;
    for (const button of $('notebookTabs').children) button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
    $('notebookTitle').textContent = tab === 'general' ? 'Carnet général' : 'Carnet de ce livre';
    $('notebookText').value = (tab === 'general' ? data.notebook : book.notebook)?.text || '';
    $('stamp').hidden = !book;
    if (book) $('stamp').textContent = `Insérer p. ${viewer.page}`;
  }

  function openNotebook(which) {
    showTab(which);
    $('notebook').showModal();
  }

  function writeNotebook() {
    const value = { text: $('notebookText').value, updatedAt: Date.now() };
    if (tab === 'general') {
      data.notebook = value;
      return persist();
    }
    const book = getBook();
    if (!book) return;
    book.notebook = value;
    book.changedAt = Date.now();
    saveOpenBook();
  }

  // ---------- Liens entre passages ----------

  const endHere = (label) => {
    const book = getBook();
    return { fileName: book.fileName, size: book.size, pages: book.pages, name: book.name, page: viewer.page, label: label.trim().slice(0, 120) };
  };
  const isHere = (end) => getBook() && sameBook(getBook(), end) && end.page === viewer.page;
  const linksHere = () => data.links.filter((l) => isHere(l.a) || isHere(l.b));
  const linksOfBook = (book) => data.links.flatMap((link) => [['a', 'b'], ['b', 'a']]
    .filter(([from]) => sameBook(book, link[from]))
    .map(([from, to]) => ({ link, from: link[from], to: link[to] })));
  const caption = (end) => `${end.name} · p. ${end.page}${end.label ? ` · ${end.label}` : ''}`;

  function drawBanner() {
    $('linkBanner').hidden = !start;
    if (!start) return;
    $('linkFrom').textContent = `Lien depuis ${caption(start)}`;
    $('linkHere').disabled = !getBook();
  }

  function startLink(label = '') {
    if (!getBook()) return;
    start = endHere(label);
    drawBanner();
    message('Allez à l’autre passage, dans ce livre ou un autre, puis touchez « Lier ici ».');
  }

  function finishLink() {
    if (!getBook() || !start) return;
    const other = endHere('');
    if (sameBook(other, start) && other.page === start.page) return message('Choisissez une autre page que celle de départ.');
    data.links.push({ id: newId(), a: start, b: other, note: '', at: Date.now(), updatedAt: Date.now() });
    start = null;
    persist();
    drawBanner();
    pageChanged();
    message('Lien créé.');
  }

  async function follow(to) {
    const books = await store.listBooks();
    const target = books.find((b) => sameBook(b, to));
    if (!target) return message(`Ajoutez d’abord le livre « ${to.name} » à la bibliothèque.`);
    for (const id of ['links', 'marks']) $(id).close();
    const here = getBook();
    if (here?.id === target.id) return goTo(to.page, { jump: true });
    const back = here ? { bookId: here.id, page: viewer.page, name: here.name } : null;
    await openBook(target.id, to.page);
    if (back) setReturn(back);
  }

  async function removeLink(link, redraw) {
    if (!await ask('Effacer ce lien ?', 'Effacer')) return;
    data.links = data.links.filter((l) => l.id !== link.id);
    persist();
    pageChanged();
    redraw();
  }

  function linkRow(link, to, redraw) {
    const go = el('button', { type: 'button', className: 'mark-go' },
      el('span', { className: 'swatch', textContent: '⇄' }),
      el('span', { className: 'mark-text' }, el('strong', { textContent: to.label || `Page ${to.page}` }),
        el('span', { textContent: `${to.name} · page ${to.page}` }),
        ...(link.note ? [el('span', { className: 'mark-note', textContent: link.note })] : [])));
    go.onclick = () => follow(to);
    const remove = el('button', { type: 'button', className: 'icon-button', innerHTML: icon('<path d="M6 6l12 12M18 6L6 18"/>') });
    remove.setAttribute('aria-label', 'Effacer ce lien');
    remove.onclick = () => removeLink(link, redraw);
    return el('li', { className: 'mark' }, go, remove);
  }

  function openLinks() {
    const links = linksHere();
    if (!links.length) return $('links').close();
    $('linkList').replaceChildren(...links.map((link) => {
      const to = isHere(link.a) ? link.b : link.a;
      const row = linkRow(link, to, openLinks);
      const note = el('input', { type: 'text', maxLength: 500, value: link.note, placeholder: 'Pourquoi ce lien ?', autocomplete: 'off' });
      note.setAttribute('aria-label', 'Note du lien');
      note.oninput = () => { link.note = note.value; link.updatedAt = Date.now(); persist(); };
      note.onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); note.blur(); } };
      return el('li', { className: 'link' }, el('ul', {}, row), note);
    }));
    if (!$('links').open) $('links').showModal();
  }

  function pageChanged() {
    const count = getBook() ? linksHere().length : 0;
    $('linkBadge').hidden = !count;
    $('linkBadge').textContent = `⇄ ${count}`;
    $('linkBadge').setAttribute('aria-label', `${count} lien(s) sur cette page`);
  }

  // ---------- Glossaire ----------

  function drawGlossary() {
    const needle = foldQuery($('termFilter').value);
    const terms = data.terms.filter((t) => foldQuery(`${t.term} ${t.definition}`).includes(needle))
      .sort((a, b) => a.term.localeCompare(b.term, 'fr'));
    $('noTerms').hidden = terms.length > 0;
    $('termList').replaceChildren(...terms.map((t) => {
      const button = el('button', { type: 'button', className: 'result' }, el('strong', { textContent: t.term }),
        el('span', { className: 'mark-note', textContent: t.definition }));
      button.onclick = () => editTerm(t);
      return el('li', {}, button);
    }));
  }

  function openGlossary() {
    $('termFilter').value = '';
    drawGlossary();
    $('glossary').showModal();
  }

  // « draft » : terme pas encore enregistré tant qu'il n'a pas de nom.
  function editTerm(existing, proposed = '') {
    const same = data.terms.find((t) => foldQuery(t.term) === foldQuery(proposed));
    term = existing || (proposed && same) || { id: newId(), term: proposed.slice(0, 80), definition: '', at: Date.now(), updatedAt: Date.now() };
    $('termName').value = term.term;
    $('termDefinition').value = term.definition;
    $('term').showModal();
    if (proposed && !data.terms.includes(term)) writeTerm();
  }

  function writeTerm() {
    term.term = $('termName').value.trim();
    term.definition = $('termDefinition').value;
    term.updatedAt = Date.now();
    const saved = data.terms.includes(term);
    if (term.term && !saved) data.terms.push(term);
    if (!term.term && saved) return; // un nom effacé par mégarde ne supprime pas le terme
    if (term.term) persist();
  }

  $('termName').oninput = writeTerm;
  $('termDefinition').oninput = writeTerm;
  $('termName').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); } };
  $('signs').replaceChildren(...SIGNS.map((sign) => {
    const button = el('button', { type: 'button', className: 'sign', textContent: `${sign}\uFE0E` });
    button.onclick = () => {
      const area = $('termDefinition');
      area.setRangeText(sign, area.selectionStart, area.selectionEnd, 'end');
      writeTerm();
    };
    return button;
  }));
  $('termPassages').onclick = () => {
    if (!term.term) return message('Écrivez d’abord le terme.');
    $('term').close();
    $('glossary').close();
    searchAll(term.term);
  };
  $('termRemove').onclick = async () => {
    if (data.terms.includes(term)) {
      if (!await ask(`Effacer « ${term.term} » du glossaire ?`, 'Effacer')) return;
      data.terms = data.terms.filter((t) => t !== term);
      persist();
    }
    $('term').close();
  };
  $('term').addEventListener('close', () => {
    if (term?.term && data.terms.includes(term)) $('termName').value = term.term;
    if ($('glossary').open) drawGlossary();
  });
  $('termFilter').oninput = drawGlossary;
  $('termFilter').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); } };
  $('newTerm').onclick = () => editTerm(null);

  $('notebookText').oninput = writeNotebook;
  for (const button of $('notebookTabs').children) button.onclick = () => showTab(button.dataset.tab);
  $('stamp').onclick = () => {
    const area = $('notebookText');
    const before = area.value.slice(0, area.selectionStart);
    const where = tab === 'general' ? `${getBook().name}, p. ${viewer.page}` : `p. ${viewer.page}`;
    area.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}[${where}] `, area.selectionStart, area.selectionEnd, 'end');
    area.focus();
    writeNotebook();
  };
  $('linkHere').onclick = finishLink;
  $('linkCancel').onclick = () => { start = null; drawBanner(); };
  $('linkBadge').onclick = openLinks;
  $('notebookButton').onclick = () => openNotebook('livre');
  $('generalButton').onclick = () => openNotebook('general');
  $('glossaryButton').onclick = openGlossary;

  return {
    load, openNotebook, editTerm, startLink, pageChanged, drawBanner, linkRow, linksOfBook, follow,
    get data() { return data; },
  };
}
