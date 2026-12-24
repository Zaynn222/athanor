// Confort de lecture : apparence, écran allumé, sommaire et carnet du livre.
import { $, el } from './dom.js';

const settings = { theme: 'clair', crop: false, awake: true };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem('reading') || '{}'));
} catch { /* réglages illisibles : valeurs par défaut */ }

export function createDisplay({ viewer }) {
  let lock = null;
  let idle = null;
  let asking = false;

  const reading = () => !$('reader').hidden && document.visibilityState === 'visible';

  async function sleepAllowed() {
    clearTimeout(idle);
    const old = lock;
    lock = null;
    await old?.release().catch(() => {});
  }

  // L'écran reste allumé pendant la lecture, et s'éteint après 10 minutes sans le toucher.
  async function keepAwake() {
    clearTimeout(idle);
    if (!settings.awake || !reading() || !navigator.wakeLock) return sleepAllowed();
    idle = setTimeout(sleepAllowed, 600_000);
    if ((lock && !lock.released) || asking) return;
    asking = true;
    try { lock = await navigator.wakeLock.request('screen'); }
    catch { lock = null; /* refusé, par exemple en économie de batterie */ }
    asking = false;
    if (!reading()) sleepAllowed();
  }

  function apply() {
    document.body.dataset.theme = settings.theme;
    viewer.crop = settings.crop;
    for (const button of $('themes').children) button.setAttribute('aria-pressed', String(button.dataset.theme === settings.theme));
    $('cropToggle').checked = settings.crop;
    $('awakeToggle').checked = settings.awake;
  }

  function change(values) {
    Object.assign(settings, values);
    localStorage.setItem('reading', JSON.stringify(settings));
    apply();
  }

  for (const button of $('themes').children) button.onclick = () => change({ theme: button.dataset.theme });
  $('cropToggle').onchange = () => { change({ crop: $('cropToggle').checked }); if (viewer.doc) viewer.refresh(); };
  $('awakeToggle').onchange = () => { change({ awake: $('awakeToggle').checked }); keepAwake(); };
  $('settingsButton').onclick = () => $('settings').showModal();
  document.addEventListener('visibilitychange', keepAwake);
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, () => { if (reading()) keepAwake(); }, { passive: true });
  apply();
  return { keepAwake };
}

export function createOutline({ viewer, goTo }) {
  let loaded = null;

  async function pageOf(doc, dest) {
    try {
      const target = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
      const ref = target?.[0];
      if (ref === undefined || ref === null) return null;
      return 1 + (Number.isInteger(ref) ? ref : await doc.getPageIndex(ref));
    } catch {
      return null;
    }
  }

  return async function showOutline() {
    const doc = viewer.doc;
    if (!doc || loaded === doc) return;
    loaded = doc;
    $('outline').replaceChildren();
    $('outlineTitle').textContent = 'Sommaire : lecture…';
    const items = [];
    const walk = (list, depth) => {
      for (const item of list || []) {
        if (items.length >= 1500) return;
        items.push({ ...item, depth });
        if (depth < 4) walk(item.items, depth + 1);
      }
    };
    try { walk(await doc.getOutline(), 0); } catch (error) { console.warn('Sommaire illisible', error); }
    if (doc !== viewer.doc) return;
    $('outlineTitle').textContent = items.length ? 'Sommaire' : 'Ce PDF n’a pas de sommaire.';
    for (const item of items) {
      const page = await pageOf(doc, item.dest);
      if (doc !== viewer.doc) return;
      if (!page) continue;
      const button = el('button', { type: 'button', className: 'chapter', style: `padding-left:${8 + item.depth * 18}px` },
        el('span', { textContent: item.title }), el('span', { textContent: String(page) }));
      button.onclick = () => { $('goto').close(); goTo(page, { jump: true }); };
      $('outline').append(el('li', {}, button));
    }
  };
}

export function createNotebook({ getBook, save, viewer }) {
  $('notebookButton').onclick = () => {
    const book = getBook();
    if (!book) return;
    $('notebookText').value = book.notebook?.text || '';
    $('stamp').textContent = `Insérer p. ${viewer.page}`;
    $('notebook').showModal();
  };
  const store = () => {
    const book = getBook();
    if (!book) return;
    book.notebook = { text: $('notebookText').value, updatedAt: Date.now() };
    book.changedAt = Date.now();
    save();
  };
  // Chaque frappe est enregistrée.
  $('notebookText').oninput = store;
  $('stamp').onclick = () => {
    const area = $('notebookText');
    const before = area.value.slice(0, area.selectionStart);
    area.setRangeText(`${before && !before.endsWith('\n') ? '\n' : ''}[p. ${viewer.page}] `, area.selectionStart, area.selectionEnd, 'end');
    area.focus();
    store();
  };
}
