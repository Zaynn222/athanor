// Reconnaissance du texte des pages scannées, faite sur l'appareil : aucune page n'est envoyée ailleurs.
import * as store from './store.js';
import { inkColumns } from './colonnes.js';
import { $ } from './dom.js';

const WIDTH = 2000;            // largeur de l'image lue, en points
const DOUBLE = 2800;           // … et pour une double page
const MAX_PIXELS = 6_000_000;
const asset = (name) => new URL(`../vendor/tesseract/${name}`, import.meta.url).href;

// Une page qui n'a presque aucun caractère est une image : un numéro seul ne compte pas.
export const isBlank = (text) => text.replace(/\s/g, '').length < 20;
export const textOfLines = (lines) => lines.map((line) => line[2].map((w) => w[0]).join(' ')).join('\n');

let ruler = null;

// Couche de texte invisible, posée sur les mots reconnus : sélection, surlignage, recherche et voix.
export function buildLayer(container, lines, width, height, scale) {
  ruler ??= document.createElement('canvas').getContext('2d');
  for (const [top, tall, words, column] of lines) {
    const size = Math.max(4, tall * height);
    ruler.font = `${size}px sans-serif`;
    words.forEach(([text, left, wide], i) => {
      const span = document.createElement('span');
      span.textContent = i < words.length - 1 ? `${text} ` : text;
      if (column !== undefined) span.dataset.column = column;
      span.style.left = `${left * 100}%`;
      span.style.top = `${top * 100}%`;
      span.style.fontFamily = 'sans-serif';
      span.style.setProperty('--font-height', `${size / scale}px`);
      span.style.setProperty('--scale-x', (wide * width) / (ruler.measureText(text).width || 1));
      container.append(span);
    });
    container.append(document.createElement('br'));
  }
}

export function createScan({ getBook, viewer, message, hold, recognized }) {
  let worker = null;
  let starting = null;
  let queue = Promise.resolve();
  let job = null;       // lecture de tout le livre en cours
  let single = null;    // page isolée en cours
  let dismissed = null; // livre pour lequel le bandeau a été fermé
  let percent = 0;
  let part = [0, 1];     // colonne en cours, nombre de colonnes

  async function engine() {
    if (worker) return worker;
    starting ??= (async () => {
      const { default: Tesseract } = await import('../vendor/tesseract/tesseract.esm.min.js');
      return Tesseract.createWorker('fra', 1, {
        workerPath: asset('worker.min.js'),
        corePath: asset('tesseract-core-simd-lstm.wasm.js'),
        langPath: asset('').replace(/\/$/, ''),
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: (m) => { if (m.status === 'recognizing text') { percent = Math.round(((part[0] + m.progress) / part[1]) * 100); draw(); } },
        errorHandler: (error) => console.warn('Reconnaissance', error),
      });
    })();
    try { worker = await starting; } finally { starting = null; }
    return worker;
  }

  async function rest() {
    if (job || single) return;
    const old = worker;
    worker = null;
    await old?.terminate(); // rend la mémoire
  }

  async function picture(page) {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min((base.width > base.height * 1.1 ? DOUBLE : WIDTH) / base.width, Math.sqrt(MAX_PIXELS / (base.width * base.height)));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas;
  }

  // Les colonnes que l'on voit sur l'image : chacune est reconnue seule, dans l'ordre de lecture.
  function areas(canvas) {
    const small = document.createElement('canvas');
    small.width = 800;
    small.height = Math.round((canvas.height * 800) / canvas.width);
    const context = small.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0, small.width, small.height);
    const { data } = context.getImageData(0, 0, small.width, small.height);
    const gray = new Uint8Array(small.width * small.height);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
    const columns = inkColumns(gray, small.width, small.height);
    small.width = small.height = 0;
    if (columns.length < 2) return [];
    return columns.map(([from, to]) => ({ left: Math.round(from * canvas.width), top: 0, width: Math.floor((to - from) * canvas.width), height: canvas.height }));
  }

  async function read(canvas) {
    const columns = areas(canvas);
    if (!columns.length) return readArea(canvas);
    const lines = [];
    for (const [i, area] of columns.entries()) {
      part = [i, columns.length];
      for (const line of await readArea(canvas, area)) lines.push([...line, i]); // la colonne est retenue
    }
    part = [0, 1];
    return lines;
  }

  async function readArea(canvas, rectangle) {
    const { data } = await (await engine()).recognize(canvas, rectangle ? { rectangle } : {}, { blocks: true, text: false });
    const lines = [];
    for (const block of data.blocks || []) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          const words = line.words.filter((w) => w.text.trim() && w.confidence > 25)
            .map((w) => [w.text, w.bbox.x0 / canvas.width, (w.bbox.x1 - w.bbox.x0) / canvas.width]);
          if (words.length) lines.push([line.bbox.y0 / canvas.height, (line.bbox.y1 - line.bbox.y0) / canvas.height, words]);
        }
      }
    }
    return lines;
  }

  // Reconnaît une page si elle en a besoin. Les demandes passent une par une.
  function recognize(book, doc, n) {
    const run = queue.then(async () => {
      const known = await store.readRecognized(book.id, n);
      if (known) return known;
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      if (!isBlank(content.items.map((i) => i.str || '').join(''))) return null;
      percent = 0;
      part = [0, 1];
      const canvas = await picture(page);
      let lines;
      try { lines = await read(canvas); }
      finally { canvas.width = canvas.height = 0; }
      if (Math.abs(n - viewer.page) > 1) page.cleanup();
      if (!await store.getBook(book.id)) return null; // livre retiré entre-temps
      await store.writeRecognized(book.id, n, lines);
      if (getBook()?.id === book.id) recognized(n);
      return lines;
    });
    queue = run.catch(() => {});
    return run;
  }

  function failed(error) {
    console.error(error);
    message(error?.name === 'QuotaExceededError' ? 'Pas assez de place libre pour garder le texte.' : 'La reconnaissance du texte a échoué.');
  }

  async function page(n = viewer.page) {
    const book = getBook();
    const doc = viewer.doc;
    if (!book || !doc) return null;
    single = { n, book };
    hold('scan', true);
    draw();
    try { return await recognize(book, doc, n); }
    catch (error) { if (doc === viewer.doc) failed(error); return null; }
    finally {
      single = null;
      if (!job) hold('scan', false);
      draw();
      await rest();
    }
  }

  async function all() {
    const book = getBook();
    const doc = viewer.doc;
    if (!book || !doc || job) return;
    const mine = job = { book, done: 0, total: doc.numPages, read: 0, spent: 0 };
    hold('scan', true);
    draw();
    const first = viewer.page; // on commence par ce qui est sous les yeux
    try {
      for (let i = 0; i < doc.numPages && job === mine; i++) {
        const n = ((first - 1 + i) % doc.numPages) + 1;
        const started = performance.now();
        if (!await store.readRecognized(book.id, n) && await recognize(book, doc, n)) {
          mine.read++;
          mine.spent += performance.now() - started;
        }
        mine.done++;
        if (mine.done % 8 === 0) await doc.cleanup().catch(() => {});
        draw();
      }
      if (job === mine) message('Le texte du livre est prêt.');
    } catch (error) {
      if (job === mine) failed(error);
    }
    if (job === mine) job = null;
    if (!job && !single) hold('scan', false);
    draw();
    await rest();
  }

  function stop() {
    job = null;
    if (!single) hold('scan', false);
    draw();
  }

  const scanned = () => viewer.doc && $('holder').querySelector('.sheet')?.dataset.text === 'non';

  function draw() {
    const book = getBook();
    let text = '';
    if (job) {
      const left = job.read ? Math.ceil(((job.total - job.done) * job.spent) / job.read / 60000) : 0;
      text = `Reconnaissance : ${job.done} page(s) sur ${job.total}${left ? ` · environ ${left} min` : ''}`;
    } else if (single) {
      text = `Lecture de la page ${single.n}… ${percent} %`;
    } else if (book && scanned() && !$('holder').querySelector('.sheet')?.dataset.known && dismissed !== book.id) {
      text = 'Page scannée. Reconnaître le texte ?';
    }
    const busy = Boolean(job || single);
    $('scanBanner').hidden = !text;
    $('scanText').textContent = text;
    $('scanPage').hidden = busy;
    $('scanAll').hidden = busy;
    $('scanStop').hidden = !job;
    $('scanClose').hidden = busy;
  }

  async function onePage() {
    const n = viewer.page;
    const lines = await page(n);
    if (lines && !lines.length) message('Aucun texte reconnu sur cette page.');
  }

  $('scanPage').onclick = onePage;
  $('scanAll').onclick = all;
  $('scanStop').onclick = stop;
  $('scanClose').onclick = () => { dismissed = getBook()?.id; draw(); };
  $('scanBook').onclick = () => { $('settings').close(); all(); };

  return { page, draw, stop, reset() { dismissed = null; stop(); } };
}
