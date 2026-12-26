// Grand écran (PC) : page entière, deux pages côte à côte, clavier, molette et glisser-déposer.
import { $, el } from './dom.js';
import { paintInk } from './ink.js';
import { COLORS } from './symbols.js';

const mouse = window.matchMedia('(hover: hover) and (pointer: fine)');

export function createBigScreen({ getBook, viewer, display, goTo, addBook, restore, reachedEnd, message }) {
  const area = document.querySelector('.page-area');
  const facing = $('facing');
  let shown = null;
  let token = 0;
  let turned = 0;
  let wheeled = 0;
  let choice = JSON.parse(localStorage.getItem('spread') || 'null'); // null : selon l'appareil

  const wide = () => window.innerWidth >= 900 && window.innerWidth > window.innerHeight;
  const spread = () => wide() && (choice ?? mouse.matches);

  // Comme un livre : la première page seule, puis 2-3, 4-5…
  const partner = (page, last) => {
    const other = page === 1 ? 0 : page % 2 ? page - 1 : page + 1;
    return other <= last ? other : 0;
  };

  function layout() {
    const whole = display.fit() ? display.fit() === 'page' : mouse.matches && window.innerWidth >= 900;
    viewer.fit = whole;
    for (const chip of $('fits').children) chip.setAttribute('aria-pressed', String((chip.dataset.fit === 'page') === whole));
    const doc = viewer.doc;
    const alone = doc && !partner(viewer.page, doc.numPages); // couverture ou dernière page : au milieu
    area.classList.toggle('spread', spread() && !alone);
    $('spreadRow').hidden = !wide();
    $('spreadToggle').checked = spread();
  }

  function empty() {
    token++;
    for (const canvas of facing.querySelectorAll('canvas')) canvas.width = canvas.height = 0;
    facing.replaceChildren();
    shown = null;
  }

  // La page d'en face est une image (avec ses surlignages) : un clic la rend active.
  async function update() {
    layout();
    const book = getBook();
    const doc = viewer.doc;
    if (!book || !doc || !spread()) return empty();
    const page = viewer.page;
    // La page impaire est à droite, la paire à gauche (la première page est à droite, comme une couverture).
    area.classList.toggle('active-right', page % 2 === 1);
    const other = partner(page, doc.numPages);
    if (!other) return empty();
    const key = `${other} ${viewer.key()}`;
    if (shown !== key) {
      empty();
      const mine = token;
      const frame = await viewer.render(other, { cancelled: false }).catch(() => null);
      if (!frame || mine !== token || doc !== viewer.doc) return;
      frame.querySelector('.textLayer')?.remove();
      facing.replaceChildren(frame);
      shown = key;
    }
    decorate(book, other);
  }

  function decorate(book, n) {
    const sheet = facing.querySelector('.sheet');
    const marks = sheet.querySelector('.marks');
    marks.replaceChildren();
    paintInk(sheet, book.drawings.filter((d) => d.page === n));
    for (const h of book.highlights.filter((x) => x.page === n)) {
      for (const [x, y, w, height] of h.rects) {
        marks.append(el('div', { className: `hl${h.kind === 'zone' ? ' zone' : ''}`, style: `left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${height * 100}%;--c:${COLORS[h.color].value}` }));
      }
    }
    facing.setAttribute('aria-label', `Page ${n} : cliquer pour travailler dessus`);
  }

  // Tourner : une page, ou une double page.
  function turn(step) {
    const book = getBook();
    if (!book || !viewer.doc) return;
    if (!spread()) return goTo(viewer.page + step);
    const first = viewer.page === 1 ? 1 : viewer.page - (viewer.page % 2);
    const target = step > 0 ? (first === 1 ? 2 : first + 2) : first <= 2 ? 1 : first - 2;
    if (step > 0 && target > book.pages) return;
    goTo(target);
    // La dernière page est visible à droite : le livre est achevé.
    if (step > 0 && target + 1 === book.pages) reachedEnd();
  }

  function zoom(factor) {
    const next = Math.min(4, Math.max(1, viewer.zoom * factor));
    if (next === viewer.zoom) return;
    viewer.zoom = next;
    viewer.refresh().then(update);
    const book = getBook();
    if (book) book.zoom = next;
  }

  facing.onclick = () => { const book = getBook(); if (book) goTo(partner(viewer.page, book.pages)); };

  // La molette : d'abord dans la page, puis d'une page à l'autre ; avec Ctrl, le zoom.
  area.addEventListener('wheel', (event) => {
    if (!viewer.doc) return;
    event.preventDefault();
    if (event.ctrlKey) return zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15);
    const stage = $('stage');
    const down = event.deltaY > 0;
    const room = down ? stage.scrollHeight - stage.clientHeight - stage.scrollTop : stage.scrollTop;
    const now = Date.now();
    if (room > 2 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      stage.scrollBy(event.deltaX, event.deltaY);
      turned = 0;
      wheeled = now;
      return;
    }
    if (now - wheeled > 250) turned = 0; // nouveau geste
    wheeled = now;
    turned += event.deltaY;
    if (Math.abs(turned) >= 60) {
      turn(turned > 0 ? 1 : -1);
      turned = 0;
      wheeled = now + 250; // une page par geste
    }
  }, { passive: false });

  document.addEventListener('keydown', (event) => {
    if ($('reader').hidden || document.querySelector('dialog[open]') || event.altKey) return;
    if (event.target.matches('input, textarea, select')) return;
    const { key } = event;
    if (event.ctrlKey || event.metaKey) {
      if (key.toLowerCase() === 'f') { event.preventDefault(); $('searchButton').click(); }
      return;
    }
    if (key === 'ArrowRight' || key === 'PageDown') turn(1);
    else if (key === 'ArrowLeft' || key === 'PageUp') turn(-1);
    else if (key === 'Home') goTo(1, { jump: true });
    else if (key === 'End') goTo(getBook().pages, { jump: true });
    else if (key === '+' || key === '=') zoom(1.15);
    else if (key === '-') zoom(1 / 1.15);
    else if (key === ' ' && !event.target.matches('button')) { // espace : pause de la voix, ou page suivante
      if (!$('speechBar').hidden) $('speechPlay').click();
      else turn(event.shiftKey ? -1 : 1);
    } else return;
    event.preventDefault();
  });

  // Glisser-déposer un livre (PDF) ou une sauvegarde sur la fenêtre.
  const files = (event) => [...(event.dataTransfer?.types || [])].includes('Files');
  let depth = 0;
  const hint = (on) => { $('dropHint').hidden = !on; };
  window.addEventListener('dragenter', (event) => { if (files(event)) { depth++; hint(true); } });
  window.addEventListener('dragleave', (event) => { if (files(event) && --depth <= 0) { depth = 0; hint(false); } });
  window.addEventListener('dragover', (event) => { if (files(event)) event.preventDefault(); });
  window.addEventListener('drop', async (event) => {
    if (!files(event)) return;
    event.preventDefault();
    depth = 0;
    hint(false);
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    const [file] = event.dataTransfer.files;
    if (!file) return;
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') await addBook(file);
    else if (/\.(json|txt)$/i.test(file.name)) await restore(file);
    else message('Déposez un livre au format PDF, ou une sauvegarde Athanor.');
  });

  for (const chip of $('fits').children) {
    chip.onclick = () => {
      display.setFit(chip.dataset.fit);
      layout();
      if (viewer.doc) viewer.refresh().then(update);
    };
  }

  $('spreadToggle').onchange = () => {
    choice = $('spreadToggle').checked;
    localStorage.setItem('spread', JSON.stringify(choice));
    layout();
    update();
  };

  // Avec une souris : une petite étiquette dit à quoi sert chaque dessin.
  if (mouse.matches) for (const button of document.querySelectorAll('button[aria-label]')) if (!button.title) button.title = button.getAttribute('aria-label');

  window.addEventListener('resize', layout);
  layout();

  return { update, turn, empty, spread };
}
