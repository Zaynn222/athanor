import { TextLayer } from './pdf.js';

// Affiche une page à la fois et prépare les voisines à l'avance.
const MAX_PIXELS = 6_000_000;
const MAX_SIDE = 4096;

export class Viewer {
  constructor(stage, holder, { onRendered, onError }) {
    this.stage = stage;
    this.holder = holder;
    this.onRendered = onRendered;
    this.onError = onError;
    this.cache = new Map();
    this.doc = null;
    this.page = 1;
    this.zoom = 1;
    this.generation = 0;
    this.released = 0;
  }

  setDocument(doc, page, zoom) {
    this.close();
    this.doc = doc;
    this.zoom = zoom || 1;
    return this.show(page);
  }

  close() {
    this.generation++;
    for (const entry of this.cache.values()) this.release(entry);
    this.cache.clear();
    this.holder.replaceChildren();
    this.doc = null;
  }

  // Rend la mémoire d'une page quittée : le dessin et les images décodées.
  release(entry) {
    entry.cancelled = true;
    entry.task?.cancel();
    const free = () => {
      if (entry.canvas && !entry.canvas.isConnected) entry.canvas.width = entry.canvas.height = 0;
      entry.page?.cleanup();
      if (++this.released % 8 === 0) this.doc?.cleanup().catch(() => {}); // refusé pendant un rendu : on réessaiera
    };
    entry.promise.then(free, free);
  }

  key() {
    return `${this.stage.clientWidth}x${this.zoom.toFixed(3)}x${window.devicePixelRatio}`;
  }

  entry(number) {
    const key = this.key();
    let entry = this.cache.get(number);
    if (entry && entry.key === key) return entry;
    if (entry) this.release(entry);
    entry = { key, cancelled: false };
    entry.promise = this.render(number, entry);
    entry.promise.then((sheet) => { entry.sheet = sheet; }, () => {});
    entry.promise.catch(() => {
      if (this.cache.get(number) === entry) this.cache.delete(number);
    });
    this.cache.set(number, entry);
    return entry;
  }

  async render(number, entry) {
    const started = performance.now();
    const page = await this.doc.getPage(number);
    entry.page = page;
    if (entry.cancelled) throw new Error('annulé');
    const base = page.getViewport({ scale: 1 });
    const width = Math.max(100, this.stage.clientWidth - 24) * this.zoom;
    const viewport = page.getViewport({ scale: width / base.width });
    let ratio = Math.min(window.devicePixelRatio || 1, 2);
    ratio = Math.min(ratio, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height)),
      MAX_SIDE / viewport.width, MAX_SIDE / viewport.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Page ${number}`);
    entry.canvas = canvas;
    entry.task = page.render({ canvas, viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] });
    await entry.task.promise;
    entry.duration = performance.now() - started;

    // La « feuille » superpose le dessin de la page, les surlignages et le texte sélectionnable.
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.dataset.page = number;
    sheet.style.width = canvas.style.width;
    sheet.style.height = canvas.style.height;
    sheet.style.setProperty('--total-scale-factor', viewport.scale);
    sheet.style.setProperty('--scale-round-x', '1px');
    sheet.style.setProperty('--scale-round-y', '1px');
    const marks = document.createElement('div');
    marks.className = 'marks';
    const text = document.createElement('div');
    text.className = 'textLayer';
    sheet.append(canvas, marks, text);
    try {
      const content = await page.getTextContent();
      sheet.dataset.text = content.items.some((item) => item.str?.trim()) ? 'oui' : 'non';
      if (!entry.cancelled) await new TextLayer({ textContentSource: content, container: text, viewport }).render();
      // Empêche la sélection de « sauter » quand on étire ses poignées entre deux lignes.
      const end = document.createElement('div');
      end.className = 'endOfContent';
      text.append(end);
    } catch (error) {
      console.warn('Texte de la page illisible', error); // la page reste lisible et surlignable par zones
      sheet.dataset.text = 'non';
    }
    return sheet;
  }

  // Résout à true quand la page demandée est à l'écran.
  async show(number, { keepScroll = false } = {}) {
    if (!this.doc) return false;
    const generation = ++this.generation;
    this.page = Math.min(Math.max(1, Math.round(number)), this.doc.numPages);
    const wanted = this.page;
    // On abandonne les rendus devenus inutiles pour servir la page demandée.
    for (const [n, entry] of this.cache) {
      if (Math.abs(n - wanted) > 1) { this.release(entry); this.cache.delete(n); }
    }
    const entry = this.entry(wanted);
    this.holder.classList.add('loading');
    try {
      const sheet = await entry.promise;
      if (generation !== this.generation) return false;
      const old = this.holder.firstElementChild;
      this.holder.replaceChildren(sheet);
      const canvas = old?.querySelector('canvas');
      if (old && old !== sheet && ![...this.cache.values()].some((e) => e.canvas === canvas)) canvas.width = canvas.height = 0;
      this.holder.classList.remove('loading');
      if (!keepScroll) this.stage.scrollTo(0, 0);
      this.onRendered(wanted, entry.duration, sheet);
    } catch (error) {
      if (generation !== this.generation) return false;
      this.holder.classList.remove('loading');
      this.holder.replaceChildren();
      this.onError(wanted, error);
      return false;
    }
    this.prepare(wanted, generation);
    return true;
  }

  async prepare(center, generation) {
    for (const n of [center + 1, center - 1]) {
      if (generation !== this.generation || !this.doc) return;
      if (n >= 1 && n <= this.doc.numPages) await this.entry(n).promise.catch(() => {});
    }
  }

  refresh() {
    return this.show(this.page, { keepScroll: true });
  }
}
