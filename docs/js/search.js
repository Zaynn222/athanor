// Recherche dans le livre ouvert.
import { $, el } from './dom.js';
import { normalize, foldQuery, positions, extract } from './textsearch.js';
import { isBlank, textOfLines } from './scan.js';

const MAX_PAGES = 300;

export function createSearch({ viewer, goTo, repaint, recognized }) {
  let texts = new Map(); // texte des pages déjà lues
  let token = 0;
  let query = '';
  let results = [];
  let status = '';

  function show() {
    $('searchStatus').textContent = status;
    $('clearSearch').hidden = !query;
    $('searchChip').hidden = !query;
    $('searchAgain').textContent = `« ${query} »`;
  }

  function row({ page, count, before, match, after }) {
    const snippet = el('span', {}, `…${before}`, el('mark', { textContent: match }), `${after}…`);
    const button = el('button', { type: 'button', className: 'result' },
      el('strong', { textContent: `Page ${page}${count > 1 ? ` · ${count} fois` : ''}` }), snippet);
    button.onclick = () => {
      $('search').close();
      goTo(page, { jump: true });
      repaint();
    };
    return el('li', {}, button);
  }

  async function run() {
    const doc = viewer.doc;
    const needle = foldQuery($('searchInput').value);
    const mine = ++token;
    results = [];
    $('results').replaceChildren();
    query = needle.length >= 2 ? $('searchInput').value.trim() : '';
    repaint();
    if (!doc || !query) { status = 'Écrivez au moins deux lettres.'; return show(); }
    let empty = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      let entry = texts.get(n);
      if (!entry) {
        try {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          let pieces = content.items.filter((i) => typeof i.str === 'string').map((i) => [i.str, i.hasEOL]);
          if (isBlank(pieces.map(([s]) => s).join(''))) {
            const lines = await recognized(n);
            pieces = lines ? textOfLines(lines).split('\n').map((line) => [line, true]) : pieces;
          }
          entry = { pieces, text: normalize(pieces).text };
          texts.set(n, entry);
          if (Math.abs(n - viewer.page) > 1) page.cleanup();
        } catch (error) {
          if (mine !== token) return;
          console.warn(`Page ${n} illisible`, error);
          entry = { pieces: [], text: '' };
        }
        if (n % 50 === 0) await doc.cleanup().catch(() => {});
      }
      if (mine !== token) return;
      if (!entry.text.trim()) empty++;
      else if (entry.text.includes(needle)) {
        const result = { page: n, ...extract(entry.pieces, needle) };
        results.push(result);
        $('results').append(row(result));
        if (results.length >= MAX_PAGES) { status = `Plus de ${MAX_PAGES} pages : précisez la recherche.`; return show(); }
      }
      if (n % 20 === 0) {
        status = `Recherche… page ${n} sur ${doc.numPages}, ${results.length} trouvée(s)`;
        show();
        await new Promise((resolve) => setTimeout(resolve)); // laisse l'écran répondre
        if (mine !== token) return;
      }
    }
    if (empty === doc.numPages) status = 'Pages scannées : ouvrez « Affichage » puis « Reconnaître le texte du livre » avant de chercher.';
    else {
      status = results.length ? `Trouvé sur ${results.length} page(s).` : 'Aucun résultat.';
      if (empty) status += ` ${empty} page(s) sans texte n’ont pas pu être fouillées.`;
    }
    show();
    repaint();
  }

  // Entoure sur la page affichée les passages trouvés.
  function paint(sheet) {
    const needle = foldQuery(query);
    if (needle.length < 2) return;
    const layer = sheet.querySelector('.textLayer');
    const nodes = [];
    const pieces = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) { nodes.push(node); pieces.push([node.data, false]); }
      else if (node.tagName === 'BR' && pieces.length) pieces.at(-1)[1] = true;
    }
    const { text, map } = normalize(pieces, true);
    const box = sheet.getBoundingClientRect();
    const marks = sheet.querySelector('.marks');
    for (const start of positions(text, needle).slice(0, 100)) {
      const [first, from] = map[start];
      const [last, to] = map[start + needle.length - 1];
      for (let piece = first; piece <= last; piece++) {
        const range = document.createRange();
        range.setStart(nodes[piece], piece === first ? from : 0);
        range.setEnd(nodes[piece], piece === last ? Math.min(to + 1, nodes[piece].length) : nodes[piece].length);
        for (const r of range.getClientRects()) {
          marks.append(el('div', { className: 'found', style: `left:${(r.left - box.left) / box.width * 100}%;top:${(r.top - box.top) / box.height * 100}%;width:${r.width / box.width * 100}%;height:${r.height / box.height * 100}%` }));
        }
      }
    }
  }

  function clear() {
    token++;
    query = status = '';
    results = [];
    $('searchInput').value = '';
    $('results').replaceChildren();
    show();
    repaint();
  }

  function open() {
    if (!viewer.doc) return;
    show();
    $('search').showModal();
    if (!query) $('searchInput').focus();
  }

  $('searchButton').onclick = open;
  $('searchAgain').onclick = open;
  $('searchRun').onclick = run;
  $('searchInput').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); run(); } };
  $('clearSearch').onclick = clear;
  $('searchClear').onclick = clear;

  // Met en évidence sur les pages un mot venu de la recherche dans tous les livres.
  function mark(word) {
    query = word;
    $('searchInput').value = word;
    status = '';
    show();
    repaint();
  }

  return { paint, mark, forget: (n) => texts.delete(n), reset() { texts = new Map(); clear(); } };
}
