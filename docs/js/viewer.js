import { TextLayer } from './pdf.js';
import { buildLayer, isBlank } from './scan.js';

// Affiche une page à la fois et prépare les voisines à l'avance.
const MAX_PIXELS = 6_000_000;
const MAX_SIDE = 4096;
const WHOLE = { x: 0, y: 0, w: 1, h: 1 };

// Repère la partie imprimée d'une page d'après une miniature, pour rogner les marges.
function inkBox(canvas) {
  const { width, height } = canvas;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const light = new Uint8Array(width * height);
  const histogram = new Array(256).fill(0);
  for (let i = 0; i < light.length; i++) {
    light[i] = (data[i * 4] * 3 + data[i * 4 + 1] * 6 + data[i * 4 + 2]) / 10;
    histogram[light[i]]++;
  }
  let paper = 255;
  for (let seen = 0; paper > 0 && seen < light.length / 4; paper--) seen += histogram[paper]; // teinte du papier
  const rows = new Array(height).fill(0);
  const columns = new Array(width).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (light[y * width + x] < paper - 60) { rows[y]++; columns[x]++; }
    }
  }
  const inked = (n) => n >= 2; // un point isolé n'est qu'une poussière du scan
  const top = rows.findIndex(inked);
  const left = columns.findIndex(inked);
  if (top < 0 || left < 0) return WHOLE;
  const x = Math.max(0, left / width - 0.035);
  const y = Math.max(0, top / height - 0.035);
  const w = Math.min(1, (columns.findLastIndex(inked) + 1) / width + 0.035) - x;
  const h = Math.min(1, (rows.findLastIndex(inked) + 1) / height + 0.035) - y;
  if (w < 0.4) return WHOLE; // page presque vide : on ne rogne pas
  return h < 0.15 ? { x, y: 0, w, h: 1 } : { x, y, w, h }; // quelques lignes : on garde toute la hauteur
}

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
    this.crop = false;
    this.boxes = new Map();
    this.generation = 0;
    this.released = 0;
  }

  setDocument(doc, page, zoom) {
    this.close();
    this.boxes.clear();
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
    return `${this.stage.clientWidth}x${this.fit ? this.stage.clientHeight : ''}x${this.zoom.toFixed(3)}x${window.devicePixelRatio}x${this.crop}`;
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

  async box(page, number, entry) {
    let box = this.boxes.get(number);
    if (box) return box;
    const viewport = page.getViewport({ scale: 260 / page.getViewport({ scale: 1 }).width });
    const small = document.createElement('canvas');
    small.width = Math.ceil(viewport.width);
    small.height = Math.ceil(viewport.height);
    entry.task = page.render({ canvas: small, viewport });
    await entry.task.promise;
    box = inkBox(small);
    small.width = small.height = 0;
    this.boxes.set(number, box);
    return box;
  }

  async render(number, entry) {
    const started = performance.now();
    const page = await this.doc.getPage(number);
    entry.page = page;
    if (entry.cancelled) throw new Error('annulé');
    const crop = this.crop ? await this.box(page, number, entry) : WHOLE;
    if (entry.cancelled) throw new Error('annulé');
    const base = page.getViewport({ scale: 1 });
    let width = Math.max(100, this.stage.clientWidth - 24) * this.zoom / crop.w;
    if (this.fit) { // grand écran : au zoom 1, la page entière tient dans la fenêtre
      const tall = (this.stage.clientHeight - 24) / (base.height * crop.h) * base.width * this.zoom;
      width = Math.max(100, Math.min(width, tall));
    }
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
    let lines = null; // texte reconnu d'une page scannée
    try {
      const content = await page.getTextContent();
      sheet.dataset.text = isBlank(content.items.map((item) => item.str || '').join('')) ? 'non' : 'oui';
      if (sheet.dataset.text === 'non') lines = await this.recognized?.(number);
      if (!lines?.length && !entry.cancelled) await new TextLayer({ textContentSource: content, container: text, viewport }).render();
    } catch (error) {
      console.warn('Texte de la page illisible', error); // la page reste lisible et surlignable par zones
      sheet.dataset.text = 'non';
    }
    if (lines) sheet.dataset.known = 'oui';
    if (lines?.length) {
      buildLayer(text, lines, parseFloat(canvas.style.width), parseFloat(canvas.style.height), viewport.scale);
    }
    // Empêche la sélection de « sauter » quand on étire ses poignées entre deux lignes.
    const end = document.createElement('div');
    end.className = 'endOfContent';
    text.append(end);
    // Le cadre ne montre que la partie utile de la feuille (toute la feuille si on ne rogne pas).
    const frame = document.createElement('div');
    frame.className = 'frame';
    const [w, h] = [parseFloat(canvas.style.width), parseFloat(canvas.style.height)];
    frame.style.width = `${Math.floor(w * crop.w)}px`;
    frame.style.height = `${Math.floor(h * crop.h)}px`;
    sheet.style.left = `${-crop.x * w}px`;
    sheet.style.top = `${-crop.y * h}px`;
    sheet.style.setProperty('--crop-right', `${(1 - crop.x - crop.w) * w}px`);
    frame.append(sheet);
    return frame;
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
      const turned = old && old.querySelector('.sheet')?.dataset.page !== String(wanted);
      sheet.classList.toggle('turn', Boolean(turned)); // fondu seulement quand la page change
      this.holder.replaceChildren(sheet);
      const canvas = old?.querySelector('canvas');
      if (old && old !== sheet && ![...this.cache.values()].some((e) => e.canvas === canvas)) canvas.width = canvas.height = 0;
      this.holder.classList.remove('loading');
      if (!keepScroll) this.stage.scrollTo(0, 0);
      this.onRendered(wanted, entry.duration);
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

  // Une page a changé (texte reconnu) : on la prépare de nouveau.
  forget(number) {
    const entry = this.cache.get(number);
    if (!entry) return;
    this.cache.delete(number);
    this.release(entry);
    if (number === this.page) this.refresh();
  }

  refresh() {
    return this.show(this.page, { keepScroll: true });
  }
}
