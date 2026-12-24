// Surlignages (texte ou zone), notes, étiquettes et liste des repères.
import { $, el, newId } from './dom.js';
import { SYMBOLS, COLORS, BASE_TAGS, icon } from './symbols.js';
import { listBooks } from './store.js';

const clamp = (n) => Math.min(1, Math.max(0, n));

export function ribbonShape(symbol) {
  const s = SYMBOLS[symbol] || SYMBOLS.soleil;
  return el('span', { className: 'ribbon-shape', style: `background:${s.color}`, innerHTML: icon(s.path, 24) });
}

export function createAnnotations({ getBook, save, viewer, goTo, ask, decorate }) {
  let pending = null;   // passage choisi, en attente d'une couleur
  let editing = null;   // surlignage ouvert dans la fenêtre
  let zoneMode = false;
  let draw = null;
  let filter = 'tout';
  let tagFilter = null;
  let flashId = null;
  let knownTags = [];

  const sheet = () => $('holder').querySelector('.sheet');
  const changed = () => { const book = getBook(); book.changedAt = Date.now(); save(); };

  // ---------- Affichage sur la page ----------

  function paint() {
    const book = getBook();
    const page = sheet();
    if (!book || !page) return;
    const layer = page.querySelector('.marks');
    layer.replaceChildren();
    for (const h of book.highlights.filter((x) => x.page === Number(page.dataset.page))) {
      for (const [x, y, w, height] of h.rects) {
        layer.append(el('div', { className: `hl${h.kind === 'zone' ? ' zone' : ''}${h.id === flashId ? ' flash' : ''}`,
          style: `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${height * 100}%;--c:${COLORS[h.color].value}` }));
      }
      if (h.note) {
        const [, y, , height] = h.rects[0];
        layer.append(el('span', { className: 'note-badge', innerHTML: icon('<path d="M4 20l1-5L16 4l4 4L9 19z"/>', 14),
          style: `top:${(y + height / 2) * 100}%` }));
      }
    }
    decorate(page);
    if (flashId) reveal(layer.querySelector('.flash'));
  }

  // Amène un repère à l'écran quand la page est zoomée.
  function reveal(node) {
    if (!node) return;
    const a = node.getBoundingClientRect();
    const b = $('stage').getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) $('stage').scrollTop += a.top - b.top - b.height / 3;
    if (a.left < b.left || a.right > b.right) $('stage').scrollLeft += a.left - b.left - 16;
  }

  // ---------- Choisir un passage ----------

  function showColors(choice) {
    pending = choice;
    $('colorBar').hidden = false;
    $('colorBar').classList.toggle('top-side', choice.rects[0][1] > 0.55);
    $('return').hidden = true;
  }

  function hideColors() {
    pending = null;
    $('colorBar').hidden = true;
    sheet()?.querySelector('.drawing')?.remove();
  }

  function readSelection() {
    const selection = document.getSelection();
    const page = sheet();
    if (!page || !selection.rangeCount || selection.isCollapsed) return null;
    const layer = page.querySelector('.textLayer');
    const range = selection.getRangeAt(0);
    if (!range.intersectsNode(layer)) return null;
    const box = page.getBoundingClientRect();
    const lines = [];
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!range.intersectsNode(node)) continue;
      const part = document.createRange();
      part.selectNodeContents(node);
      if (node === range.startContainer) part.setStart(node, range.startOffset);
      if (node === range.endContainer) part.setEnd(node, range.endOffset);
      for (const r of part.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        // Les morceaux d'une même ligne sont réunis en une seule bande.
        const line = lines.find((l) => Math.abs((l.top + l.bottom) / 2 - (r.top + r.bottom) / 2) < r.height / 2
          && r.left - l.right < r.height * 2 && l.left - r.right < r.height * 2);
        if (line) {
          line.left = Math.min(line.left, r.left); line.right = Math.max(line.right, r.right);
          line.top = Math.min(line.top, r.top); line.bottom = Math.max(line.bottom, r.bottom);
        } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      }
    }
    const rects = lines.map((l) => {
      const x = clamp((l.left - box.left) / box.width);
      const y = clamp((l.top - box.top) / box.height);
      return [x, y, clamp((l.right - box.left) / box.width) - x, clamp((l.bottom - box.top) / box.height) - y];
    }).filter((r) => r[2] > 0 && r[3] > 0);
    if (!rects.length) return null;
    return { page: Number(page.dataset.page), rects, kind: 'text', text: selection.toString().replace(/\s+/g, ' ').trim().slice(0, 2000) };
  }

  let selectionTimer;
  document.addEventListener('selectionchange', () => {
    const layer = sheet()?.querySelector('.textLayer');
    const selection = document.getSelection();
    layer?.classList.toggle('selecting', !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(layer));
    if (zoneMode || $('reader').hidden || document.querySelector('dialog[open]')) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      const choice = readSelection();
      if (choice) showColors(choice);
      else if (pending?.kind === 'text') hideColors();
    }, 250);
  });

  function add(color, openEditor) {
    const book = getBook();
    if (!book || !pending) return;
    const h = { id: newId(), color, note: '', tags: [], at: Date.now(), updatedAt: Date.now(), ...pending };
    book.highlights.push(h);
    changed();
    document.getSelection().removeAllRanges();
    hideColors();
    paint();
    if (openEditor) edit(h);
  }

  // ---------- Zone encadrée au doigt ----------

  function setZoneMode(on) {
    zoneMode = on;
    draw = null;
    document.getSelection().removeAllRanges();
    hideColors();
    $('stage').classList.toggle('zoning', on);
    $('zoneHint').hidden = !on;
    $('highlight').setAttribute('aria-pressed', String(on));
  }

  const holder = $('holder');
  const point = (event, box) => [clamp((event.clientX - box.left) / box.width), clamp((event.clientY - box.top) / box.height)];

  function cancelDraw() {
    draw?.node.remove();
    draw = null;
  }

  holder.addEventListener('pointerdown', (event) => {
    if (!zoneMode || !sheet()) return;
    if (!event.isPrimary) return cancelDraw(); // deux doigts : on zoome, on ne dessine pas
    hideColors();
    const box = sheet().getBoundingClientRect();
    draw = { box, from: point(event, box), node: el('div', { className: 'drawing' }) };
    sheet().append(draw.node);
    holder.setPointerCapture(event.pointerId);
  });
  holder.addEventListener('pointermove', (event) => {
    if (!draw || !event.isPrimary) return;
    const [x, y] = point(event, draw.box);
    const [fx, fy] = draw.from;
    draw.rect = [Math.min(x, fx), Math.min(y, fy), Math.abs(x - fx), Math.abs(y - fy)];
    Object.assign(draw.node.style, { left: `${draw.rect[0] * 100}%`, top: `${draw.rect[1] * 100}%`,
      width: `${draw.rect[2] * 100}%`, height: `${draw.rect[3] * 100}%` });
  });
  holder.addEventListener('pointerup', (event) => {
    if (!draw || !event.isPrimary) return;
    const { rect, box } = draw;
    if (rect && rect[2] * box.width > 12 && rect[3] * box.height > 8) {
      showColors({ page: Number(sheet().dataset.page), rects: [rect], kind: 'zone', text: '' });
      draw = null;
    } else cancelDraw();
  });
  holder.addEventListener('pointercancel', cancelDraw);

  // Toucher un surlignage l'ouvre.
  holder.addEventListener('click', (event) => {
    const book = getBook();
    const page = sheet();
    if (!book || !page || zoneMode || !document.getSelection().isCollapsed) return;
    const box = page.getBoundingClientRect();
    const [x, y] = point(event, box);
    const mx = 6 / box.width;
    const my = 6 / box.height;
    const here = book.highlights.filter((h) => h.page === Number(page.dataset.page));
    // La pastille de note, dans la marge, ouvre aussi le surlignage.
    const right = page.parentElement.getBoundingClientRect().right; // bord visible si les marges sont rognées
    const badge = here.findLast((h) => h.note && right - event.clientX < 30 && right >= event.clientX
      && Math.abs(event.clientY - box.top - (h.rects[0][1] + h.rects[0][3] / 2) * box.height) < 14);
    const hit = badge || here.findLast((h) => h.rects.some(([rx, ry, w, height]) => x >= rx - mx && x <= rx + w + mx && y >= ry - my && y <= ry + height + my));
    if (hit) edit(hit);
  });

  // ---------- Fenêtre d'un surlignage ----------

  function touch() {
    editing.updatedAt = Date.now();
    changed();
    paint();
  }

  const same = (a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' }) === 0;

  function drawEditor() {
    $('quote').textContent = editing.text ? `« ${editing.text} »` : 'Zone encadrée';
    for (const button of $('editColors').children) button.setAttribute('aria-pressed', String(button.dataset.color === editing.color));
    const tags = [...knownTags];
    for (const t of editing.tags) if (!tags.some((k) => same(k, t))) tags.push(t);
    $('editTags').replaceChildren(...tags.map((tag) => {
      const on = editing.tags.some((t) => same(t, tag));
      const chip = el('button', { type: 'button', className: 'chip', textContent: tag });
      chip.setAttribute('aria-pressed', String(on));
      chip.onclick = () => {
        editing.tags = on ? editing.tags.filter((t) => !same(t, tag)) : [...editing.tags, tag];
        touch();
        drawEditor();
      };
      return chip;
    }));
  }

  async function edit(h) {
    editing = h;
    const books = await listBooks();
    knownTags = [...BASE_TAGS];
    for (const tag of [...books, getBook()].flatMap((b) => b.highlights || []).flatMap((x) => x.tags)) {
      if (!knownTags.some((k) => same(k, tag))) knownTags.push(tag);
    }
    $('editTitle').textContent = `Page ${h.page}`;
    $('note').value = h.note;
    $('newTag').value = '';
    drawEditor();
    $('editor').showModal();
    $('editor').scrollTop = 0;
  }

  function addTag() {
    const tag = $('newTag').value.trim().slice(0, 30);
    if (!tag || !editing) return;
    const existing = knownTags.find((k) => same(k, tag));
    if (!existing) knownTags.push(tag);
    if (!editing.tags.some((t) => same(t, tag))) { editing.tags.push(existing || tag); touch(); }
    $('newTag').value = '';
    drawEditor();
  }

  $('editColors').replaceChildren(...Object.entries(COLORS).map(([key, c]) => {
    const button = el('button', { type: 'button', className: 'dot', style: `--c:${c.value}` });
    button.dataset.color = key;
    button.setAttribute('aria-label', c.label);
    button.onclick = () => { editing.color = key; touch(); drawEditor(); };
    return button;
  }));
  // Chaque frappe est enregistrée : fermer la fenêtre ne fait rien perdre.
  $('note').oninput = () => { editing.note = $('note').value; touch(); };
  $('addTag').onclick = addTag;
  $('newTag').onkeydown = (event) => { if (event.key === 'Enter') { event.preventDefault(); addTag(); } };
  $('editor').addEventListener('close', () => { if (getBook()) addTag(); editing = null; });
  $('remove').onclick = async () => {
    const h = editing;
    const extra = h.note ? ' et sa note' : '';
    if (!await ask(`Effacer ce surlignage${extra} ?`, 'Effacer')) return;
    const book = getBook();
    book.highlights = book.highlights.filter((x) => x.id !== h.id);
    changed();
    $('editor').close();
    paint();
  };

  $('colors').replaceChildren(...Object.entries(COLORS).map(([key, c]) => {
    const button = el('button', { type: 'button', className: 'dot', style: `--c:${c.value}` });
    button.setAttribute('aria-label', `Surligner en ${c.label.toLowerCase()}`);
    button.onpointerdown = (event) => event.preventDefault(); // garde la sélection
    button.onclick = () => add(key, false);
    return button;
  }));
  $('addNote').onpointerdown = (event) => event.preventDefault();
  $('addNote').onclick = () => add('or', true);
  $('highlight').onclick = () => setZoneMode(!zoneMode);
  $('zoneDone').onclick = () => setZoneMode(false);

  // ---------- Liste des repères ----------

  function chip(label, on, action) {
    const button = el('button', { type: 'button', className: 'chip', textContent: label });
    button.setAttribute('aria-pressed', String(on));
    button.onclick = action;
    return button;
  }

  function openList() {
    const book = getBook();
    if (!book) return;
    const tags = [...new Set(book.highlights.flatMap((h) => h.tags))];
    if (tagFilter && !tags.includes(tagFilter)) tagFilter = null;
    $('filters').replaceChildren(...[['tout', 'Tout'], ['rubans', 'Rubans'], ['surlignages', 'Surlignages'], ['notes', 'Notes']]
      .map(([key, label]) => chip(label, filter === key, () => { filter = key; openList(); })));
    $('tagFilters').replaceChildren(...tags.map((t) => chip(`# ${t}`, tagFilter === t, () => { tagFilter = tagFilter === t ? null : t; openList(); })));

    const marks = (filter === 'tout' || filter === 'rubans') && !tagFilter ? book.bookmarks : [];
    const highlights = filter === 'rubans' ? [] : book.highlights
      .filter((h) => (filter !== 'notes' || h.note) && (!tagFilter || h.tags.includes(tagFilter)));
    const items = [...marks.map((m) => ({ page: m.page, y: 0, mark: m })), ...highlights.map((h) => ({ page: h.page, y: h.rects[0][1], h }))]
      .sort((a, b) => a.page - b.page || a.y - b.y);
    $('noMarks').hidden = items.length > 0;
    $('markList').replaceChildren(...items.map(row));
    if (!$('marks').open) $('marks').showModal();
  }

  function row({ page, mark, h }) {
    const title = mark ? mark.name || SYMBOLS[mark.symbol].label : h.text || 'Zone encadrée';
    const details = [`Page ${page}`, ...(h ? h.tags.map((t) => `# ${t}`) : [])].join(' · ');
    const body = el('span', { className: 'mark-text' }, el('strong', { textContent: title }), el('span', { textContent: details }));
    if (h?.note) body.append(el('span', { className: 'mark-note', textContent: h.note }));
    const go = el('button', { type: 'button', className: 'mark-go' },
      mark ? ribbonShape(mark.symbol) : el('span', { className: 'swatch', style: `--c:${COLORS[h.color].value}` }), body);
    go.onclick = () => {
      $('marks').close();
      if (h) {
        flashId = h.id;
        setTimeout(() => { flashId = null; }, 2500);
      }
      goTo(page, { jump: true });
      paint();
    };
    const action = el('button', { type: 'button', className: 'icon-button',
      innerHTML: icon(mark ? '<path d="M6 6l12 12M18 6L6 18"/>' : '<path d="M4 20l1-5L16 4l4 4L9 19z"/>') });
    action.setAttribute('aria-label', mark ? `Enlever le ruban page ${page}` : `Modifier le surlignage page ${page}`);
    action.onclick = async () => {
      if (h) { $('marks').close(); return edit(h); }
      if (!await ask(`Enlever le ruban de la page ${page} ?`, 'Enlever')) return;
      const book = getBook();
      book.bookmarks = book.bookmarks.filter((m) => m.id !== mark.id);
      changed();
      viewer.decorate?.();
      openList();
    };
    return el('li', { className: 'mark' }, go, action);
  }

  return {
    paint,
    openList,
    reset() { setZoneMode(false); filter = 'tout'; tagFilter = null; },
    pageChanged() { hideColors(); document.getSelection().removeAllRanges(); },
    canSwipe: () => !zoneMode && document.getSelection().isCollapsed,
  };
}
