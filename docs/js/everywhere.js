// Recherche dans tous les livres et dans toutes les notes.
import * as store from './store.js';
import { openPdf } from './pdf.js';
import { $, el } from './dom.js';
import { normalize, foldQuery, extract } from './textsearch.js';
import { isBlank, textOfLines } from './scan.js';

const PER_BOOK = 100;

export function createEverywhere({ openBook, getShared, mark, gravures, openNotebook, editTerm, follow }) {
  let token = 0;

  // Texte page par page d'un livre : relu dans le PDF la première fois seulement.
  async function textsOf(book, mine, progress) {
    const cached = await store.readText(book.id);
    const pages = Array.isArray(cached?.pages) ? cached.pages : [];
    if (pages.length >= book.pages) return pages;
    let task = null;
    let kept = pages.length;
    try {
      task = openPdf(await store.readFile(book.id), { onPassword: () => window.prompt(`Mot de passe de « ${book.name} » :`), onReadError: () => task.destroy() });
      const doc = await task.promise;
      for (let n = pages.length + 1; n <= doc.numPages; n++) {
        if (mine !== token) break;
        try {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          pages.push(content.items.filter((i) => typeof i.str === 'string').map((i) => i.str + (i.hasEOL ? '\n' : '')).join(''));
          page.cleanup();
        } catch (error) {
          console.warn(`${book.name}, page ${n} illisible`, error);
          pages.push('');
        }
        if (n % 20 === 0) progress(n, doc.numPages);
        if (n % 100 === 0) {
          await doc.cleanup().catch(() => {});
          await store.writeText(book.id, { pages });
          kept = pages.length;
        }
      }
    } finally {
      // Même interrompu, ce qui a été lu servira la prochaine fois.
      if (pages.length > kept && await store.getBook(book.id)) await store.writeText(book.id, { pages }).catch(() => {});
      await task?.destroy();
    }
    return pages;
  }

  const piecesOf = (text) => text.split('\n').map((line, i, all) => [line, i < all.length - 1]);

  function row(title, parts, action) {
    const button = el('button', { type: 'button', className: 'result' }, el('strong', { textContent: title }),
      el('span', {}, `…${parts.before}`, el('mark', { textContent: parts.match }), `${parts.after}…`));
    button.onclick = action;
    return el('li', {}, button);
  }

  const group = (title) => {
    const list = el('ul', {});
    $('allResults').append(el('section', {}, el('h4', { textContent: title }), list));
    return list;
  };

  async function goPage(book, page, word) {
    $('everywhere').close();
    await openBook(book.id, page);
    if (word) mark(word);
  }

  // Toutes les notes écrites : [titre, texte, action].
  function notes(books) {
    const shared = getShared();
    const entries = [];
    if (shared.notebook.text) entries.push(['Carnet général', shared.notebook.text, () => { $('everywhere').close(); openNotebook('general'); }]);
    for (const t of shared.terms) entries.push([`Glossaire · ${t.term}`, `${t.term}\n${t.definition}`, () => editTerm(t)]);
    for (const l of shared.links) {
      entries.push([`Lien · ${l.a.name} p. ${l.a.page} ⇄ ${l.b.name} p. ${l.b.page}`, [l.note, l.a.label, l.b.label].join('\n'),
        () => { $('everywhere').close(); follow(l.a); }]);
    }
    for (const b of books) {
      const open = (page) => () => goPage(b, page);
      if (b.notebook?.text) entries.push([`Carnet · ${b.name}`, b.notebook.text, async () => { await goPage(b, b.lastPage); openNotebook('livre'); }]);
      for (const m of b.bookmarks || []) entries.push([`Ruban · ${b.name} · p. ${m.page}`, m.name, open(m.page)]);
      for (const h of b.highlights || []) entries.push([`Surlignage · ${b.name} · p. ${h.page}`, [h.text, h.note, ...h.tags].join('\n'), open(h.page)]);
      for (const g of b.gravures || []) entries.push([`Gravure · ${b.name} · p. ${g.page}`, `${g.title}\n${g.note}`, () => gravures.show(b, g)]);
    }
    return entries;
  }

  async function run() {
    const word = $('allInput').value.trim();
    const needle = foldQuery(word);
    const mine = ++token;
    $('allResults').replaceChildren();
    if (needle.length < 2) { $('allStatus').textContent = 'Écrivez au moins deux lettres.'; return; }
    $('allStatus').textContent = 'Recherche…';
    const books = (await store.listBooks()).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    if (mine !== token) return;

    let found = 0;
    const matches = notes(books).map(([title, text, action]) => [title, piecesOf(text), action])
      .filter(([, pieces]) => normalize(pieces).text.includes(needle));
    if (matches.length) {
      const list = group('Dans mes notes');
      for (const [title, pieces, action] of matches.slice(0, 200)) list.append(row(title, extract(pieces, needle), action));
      found += matches.length;
    }

    const silent = [];
    for (const book of books) {
      $('allStatus').textContent = `Recherche dans « ${book.name} »…`;
      let pages;
      try {
        pages = await textsOf(book, mine, (n, total) => { if (mine === token) $('allStatus').textContent = `Lecture de « ${book.name} » : page ${n} sur ${total} (la première fois seulement)`; });
      } catch (error) {
        console.warn(`« ${book.name} » illisible`, error);
        silent.push(`${book.name} (illisible)`);
        continue;
      }
      // Pages scannées : on prend le texte reconnu, quand il existe.
      let unread = 0;
      pages = [...pages];
      for (let i = 0; i < pages.length && mine === token; i++) {
        if (!isBlank(pages[i])) continue;
        const lines = await store.readRecognized(book.id, i + 1);
        if (lines) pages[i] = textOfLines(lines);
        else unread++;
      }
      if (mine !== token) return;
      if (unread && pages.some((p) => p.trim())) silent.push(`${unread} page(s) scannée(s) de ${book.name}`);
      if (!pages.some((p) => p.trim())) { silent.push(`${book.name} (scanné, texte pas encore reconnu)`); continue; }
      let list = null;
      let count = 0;
      for (let i = 0; i < pages.length && count < PER_BOOK; i++) {
        const pieces = piecesOf(pages[i]);
        if (!normalize(pieces).text.includes(needle)) continue;
        list ??= group(book.name);
        const parts = extract(pieces, needle);
        list.append(row(`Page ${i + 1}${parts.count > 1 ? ` · ${parts.count} fois` : ''}`, parts, () => goPage(book, i + 1, word)));
        count++;
        if (count % 20 === 0) await new Promise((resolve) => setTimeout(resolve));
        if (mine !== token) return;
      }
      if (count >= PER_BOOK) list.append(el('li', { textContent: `Seules les ${PER_BOOK} premières pages de ce livre sont affichées.` }));
      found += count;
    }
    $('allStatus').textContent = `${found ? `${found} résultat(s).` : 'Aucun résultat.'}${silent.length ? ` Non fouillé(s) : ${silent.join(', ')}.` : ''}`;
  }

  function open(word) {
    $('everywhere').showModal();
    if (word) { $('allInput').value = word; run(); }
  }

  $('everywhereButton').onclick = () => open();
  $('allRun').onclick = run;
  $('allInput').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); run(); } };
  // Fermer la fenêtre interrompt la lecture des livres.
  $('everywhere').addEventListener('close', () => {
    token++;
    if ($('allStatus').textContent.startsWith('Lecture') || $('allStatus').textContent.startsWith('Recherche')) $('allStatus').textContent = 'Recherche interrompue.';
  });

  return { open };
}
