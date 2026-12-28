// Lecture à voix haute, phrase par phrase, avec la phrase en cours entourée sur la page.
import { $, el } from './dom.js';
import { prepare } from './prononciation.js';
import { skipped, edgeShapes, linesOf, withoutMarks, withoutSources } from './texte-seul.js';
import * as voix from './voix.js';

const RATES = [0.8, 1, 1.2, 1.5, 2];
const TIMERS = [0, 10, 20, 30, 45, 60]; // minutes avant l'arrêt
const LONGEST = 220; // Chrome coupe les phrases trop longues, et la voix se fabrique plus vite par petits bouts
// Un point après ces mots ne termine pas la phrase.
const NOT_AN_END = /(?<![\p{L}])(?:\p{Lu}|p|pp|cf|chap|vol|fig|trad|éd|av|ap|MM|Dr|St|v|J\.-C(?=\.\s+\p{Ll}))\.$/u;

export function cut(text) {
  const parts = [];
  for (const match of text.matchAll(/[^.!?…]+[.!?…»")\]]*|[.!?…]+/g)) {
    const from = match.index;
    const to = from + match[0].length;
    const last = parts.at(-1);
    // Un nombre à virgule écrit avec un point (3.14) reste entier.
    const glued = last && last[1] === from && (NOT_AN_END.test(text.slice(last[0], last[1]).trim()) || /^\d/.test(match[0]) && /\d\.$/.test(text.slice(last[0], last[1])));
    if (glued) last[1] = to;
    else parts.push([from, to]);
  }
  const pieces = [];
  for (let [from, end] of parts) {
    while (from < end) {
      let to = end;
      if (to - from > LONGEST) {
        const part = text.slice(from, from + LONGEST);
        const comma = Math.max(part.lastIndexOf(', '), part.lastIndexOf('; '), part.lastIndexOf(': '));
        to = from + (comma > 60 ? comma + 1 : part.lastIndexOf(' ') > 0 ? part.lastIndexOf(' ') : LONGEST);
      }
      pieces.push([from, to]);
      from = to;
    }
  }
  return pieces;
}

const finished = (text) => /[.!?…:][\s»")\]]*$/.test(text);

// Découpe le texte affiché en phrases, en gardant leur place sur la page. « omit » : les éléments à ne pas lire.
export function sentencesOf(layer, omit = new Set(), order = null) {
  let text = '';
  const places = []; // pour chaque caractère : [nœud, position]
  const add = (node) => {
    for (let i = 0; i < node.data.length; i++) { text += node.data[i]; places.push([node, i]); }
  };
  const newLine = () => {
    if (!text || text.endsWith(' ')) return;
    if (/\p{L}-$/u.test(text)) { text = text.slice(0, -1); places.pop(); } // mot coupé en fin de ligne
    else { text += ' '; places.push(null); }
  };
  if (order) { // colonnes : les morceaux sont donnés dans l'ordre de lecture
    let line = null;
    for (const item of order) {
      if (omit.has(item.span) || !item.span.firstChild) continue;
      const centre = item.top + item.height / 2;
      if (line && (line.column !== item.column || centre < line.top || centre > line.top + line.height)) newLine();
      if (item.text.trim()) line = item;
      add(item.span.firstChild);
    }
  } else {
    const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!omit.has(node.parentElement)) add(node);
      } else if (node.tagName === 'BR') newLine();
    }
  }
  const found = [];
  for (const [from, to] of cut(text)) {
    const spoken = text.slice(from, to).replace(/\s+/g, ' ').trim();
    if (/[\p{L}\p{N}]/u.test(spoken)) found.push({ text: spoken, places: places.slice(from, to).filter(Boolean) });
  }
  return found;
}

// Les morceaux de texte d'une page affichée, placés en proportion de la page.
function itemsOnScreen(sheet) {
  const box = sheet.getBoundingClientRect();
  return [...sheet.querySelectorAll('.textLayer span')].filter((span) => !span.firstElementChild).map((span) => {
    const r = span.getBoundingClientRect();
    return { text: span.textContent, top: (r.top - box.top) / box.height, height: r.height / box.height, left: (r.left - box.left) / box.width, width: r.width / box.width, span,
      ...(span.dataset.column && { column: Number(span.dataset.column) }) };
  });
}

// Page en colonnes : les morceaux colonne par colonne, de haut en bas. Sinon null.
function inColumns(items) {
  const lines = linesOf(items);
  if (!lines.some((line) => line.column !== undefined)) return null;
  return lines.flatMap((line) => line.items.sort((a, b) => a.left - b.left).map((item) => Object.assign(item, { column: line.column })));
}

// Les mêmes pour une page qui n'est pas à l'écran (texte du PDF ou texte reconnu).
async function itemsOfPage(doc, n, recognized) {
  const page = await doc.getPage(n);
  const view = page.getViewport({ scale: 1 });
  const items = [];
  for (const item of (await page.getTextContent()).items) {
    if (!item.str?.trim()) continue;
    const size = Math.hypot(item.transform[2], item.transform[3]);
    const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
    items.push({ text: item.str, top: (y - size * 0.8) / view.height, height: size / view.height, left: x / view.width, width: item.width / view.width });
  }
  if (items.length) return items;
  const lines = await recognized(n) || [];
  return lines.map(([top, height, words, column]) => {
    const last = words.at(-1);
    return { text: words.map((w) => w[0]).join(' '), top, height, left: words[0][1], width: last[1] + last[2] - words[0][1], ...(column !== undefined && { column }) };
  });
}

export const readSettings = () => ({ voice: null, notes: false, breath: 1, ...JSON.parse(localStorage.getItem('lecture') || '{}') });
export const ownWords = () => JSON.parse(localStorage.getItem('dico') || '[]');

// « 3-5, 9 » → [[3, 5], [9, 9]]
export const ranges = (text) => String(text || '').split(/[,;]/).map((part) => part.match(/^\s*(\d+)\s*(?:[-–à]\s*(\d+))?\s*$/))
  .filter(Boolean).map((m) => [Number(m[1]), Number(m[2] || m[1])]).filter(([a, b]) => a <= b);

export function createSpeech({ getBook, viewer, goTo, scan, recognized, message, hold, repaint, ask, changed, readAway }) {
  const synth = window.speechSynthesis;
  const player = new Audio();
  let active = false;
  let playing = false;
  let sentences = [];
  let index = 0;
  let page = 0;     // page dont viennent les phrases
  let current = null;
  let backwards = false;
  let carried = false; // le début de la page suivante a déjà été lu avec la fin de la précédente
  let away = false;      // écran éteint : la lecture a continué sans dessiner les pages
  let scannedBook = false;
  let timer = 0;         // minutes choisies
  let deadline = 0;
  let clock = null;
  let asked = 0;         // numéro de la dernière préparation d'une page hors écran
  let preparedPage = 0;
  let downloading = false;
  let installed = false;
  let rate = Number(localStorage.getItem('rate')) || 1;
  const sounds = new Map(); // voix déjà fabriquées ou en cours

  const french = () => (synth?.getVoices() || []).filter((v) => v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));
  // Voix d'Athanor choisie (femme ou homme), ou null pour la voix de l'appareil.
  const own = () => (installed && readSettings().voice in voix.SPEAKERS ? readSettings().voice : null);

  function chosen() {
    const voices = french();
    return voices.find((v) => v.voiceURI === localStorage.getItem('voice')) || voices.find((v) => v.lang.replace('_', '-') === 'fr-FR') || voices[0];
  }

  function silence() {
    current = null;
    synth?.cancel();
    player.pause();
  }

  function draw() {
    $('speechBar').hidden = !active;
    $('speechPlay').textContent = playing ? '❚❚' : '▶';
    $('speechPlay').setAttribute('aria-label', playing ? 'Pause' : 'Reprendre');
    $('speechRate').textContent = `${String(rate).replace('.', ',')} ×`;
    $('listenButton').setAttribute('aria-pressed', String(active));
    const left = deadline ? Math.max(1, Math.ceil((deadline - Date.now()) / 60000)) : 0;
    $('speechTimer').textContent = left ? `${left}’` : '⏾';
    $('speechTimer').setAttribute('aria-label', left ? `Arrêt dans ${left} minutes` : 'Arrêter après un moment');
    if (navigator.mediaSession) navigator.mediaSession.playbackState = !active ? 'none' : playing ? 'playing' : 'paused';
  }

  // Commandes sur l'écran verrouillé et les écouteurs.
  function announce() {
    if (!navigator.mediaSession || !window.MediaMetadata) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: getBook().name, artist: 'Athanor', album: `Page ${page}`,
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] });
  }

  // Ce que la voix dira (la page, elle, ne change pas).
  function words(sentence, athanor) {
    let text = sentence.text + (sentence.tail || '');
    if (!readSettings().notes) text = withoutMarks(withoutSources(text));
    return prepare(text, { own: ownWords(), builtIn: athanor });
  }

  // Silence après une phrase ; plus long à la fin d'un paragraphe (un blanc ou un retrait la sépare de la suivante).
  function breathAfter(i, list = sentences) {
    const sentence = list[i];
    if (!finished(sentence.text + (sentence.tail || ''))) return 0.12 * readSettings().breath;
    const next = list[i + 1];
    const here = next && sentence.places.length ? rectsOf(sentence).at(-1) : null;
    const after = here && next.places.length ? rectsOf(next)[0] : null;
    const paragraph = after && after.top - here.bottom > here.height * 0.9;
    return (paragraph ? 0.8 : 0.38) * readSettings().breath;
  }

  function sound(text, voice, breath = 0.38) {
    const key = `${voice} ${text}`; // un changement de pauses vide la réserve
    let made = sounds.get(key);
    if (!made) {
      made = voix.synthesize(text, voix.SPEAKERS[voice], breath);
      made.catch(() => sounds.delete(key));
      sounds.set(key, made);
      if (sounds.size > 8) sounds.delete(sounds.keys().next().value);
    }
    return made;
  }

  function failed(error, hint) {
    console.warn('Voix', error);
    pause();
    message(hint);
  }

  async function speak() {
    silence();
    if (!playing || index >= sentences.length) return;
    const sentence = sentences[index];
    const voice = own();
    const text = words(sentence, Boolean(voice));
    if (!/[\p{L}\p{N}]/u.test(text)) return move(1);
    if (!voice) return speakWithDevice(text);
    const token = current = {};
    try {
      const blob = await sound(text, voice, breathAfter(index));
      if (current !== token) return;
      if (player.src) URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(blob);
      player.playbackRate = rate; // la hauteur de la voix ne change pas
      player.onended = () => { if (current === token) advance(); };
      await player.play();
      announce();
      // On fabrique déjà les phrases suivantes pour enchaîner sans attendre.
      for (let i = index + 1; i < Math.min(sentences.length, index + 3); i++) prepareSound(sentences, i, voice);
      if (index >= sentences.length - 2) prepareNextPage(voice).catch((e) => console.warn('Page suivante', e));
    } catch (error) {
      if (current === token) failed(error, 'La voix n’a pas pu parler. Choisissez « Voix de l’appareil » dans les réglages de lecture.');
    }
  }

  function prepareSound(list, i, voice) {
    const next = words(list[i], true);
    if (/[\p{L}\p{N}]/u.test(next)) sound(next, voice, breathAfter(i, list)).catch(() => {});
  }

  // La première phrase de la page suivante est fabriquée d'avance : pas de blanc quand la page tourne.
  async function prepareNextPage(voice) {
    const doc = viewer.doc;
    const n = readable(page + 1, 1);
    if (!n || n === preparedPage) return;
    preparedPage = n;
    const found = await textSentences(doc, n);
    const first = n === page + 1 && sentences.at(-1)?.tail ? 1 : 0;
    if (active && doc === viewer.doc && found[first]) prepareSound(found, first, voice);
  }

  // Les phrases d'une page qui n'est pas à l'écran.
  async function textSentences(doc, n) {
    const lines = linesOf(await clean(doc, n, scannedBook));
    let text = '';
    for (const line of lines) text = /\p{L}-$/u.test(text) ? text.slice(0, -1) + line.text : `${text} ${line.text}`.trim();
    const found = cut(text).map(([from, to]) => ({ text: text.slice(from, to).trim(), places: [] })).filter((s) => /[\p{L}\p{N}]/u.test(s.text));
    return joinNext(found, doc, n, scannedBook);
  }

  function speakWithDevice(text) {
    if (!synth) return failed('absente', 'Ce navigateur ne sait pas lire à voix haute.');
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = chosen();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'fr-FR';
    utterance.rate = rate;
    utterance.onend = () => { if (current === utterance) advance(); };
    utterance.onerror = (event) => {
      if (current === utterance) failed(event.error, 'La voix n’a pas pu parler. Vérifiez qu’une voix française est installée sur l’appareil.');
    };
    current = utterance;
    synth.speak(utterance);
  }

  // La page suit la voix : la phrase en cours reste à l'écran.
  function show() {
    if (away) return;
    repaint();
    const mark = $('holder').querySelector('.spoken');
    if (!mark) return;
    const view = $('stage').getBoundingClientRect();
    const at = mark.getBoundingClientRect();
    if (at.top < view.top || at.bottom > view.bottom - view.height * 0.12) mark.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  // Une phrase vient de se terminer.
  function advance() {
    if (deadline && Date.now() >= deadline) {
      setTimer(0);
      pause();
      return message('La minuterie a arrêté la lecture.');
    }
    move(1);
  }

  function setTimer(minutes) {
    timer = minutes;
    deadline = minutes ? Date.now() + minutes * 60000 : 0;
    clearInterval(clock);
    clock = minutes ? setInterval(draw, 15000) : null;
    draw();
  }

  // Première page à lire à partir de « n », selon les pages choisies pour ce livre. 0 : il n'y en a plus.
  function readable(n, step) {
    const book = getBook();
    const { from = 1, to = book.pages, skip = '' } = book.reading || {};
    const jumps = ranges(skip);
    for (let p = n; p >= 1 && p <= book.pages; p += step) {
      if (p < from) { if (step < 0) return 0; p = from - step; continue; }
      if (p > to) { if (step > 0) return 0; p = to - step; continue; }
      if (!jumps.some(([a, b]) => p >= a && p <= b)) return p;
    }
    return 0;
  }

  function turn(step) {
    const here = away ? page : viewer.page;
    const target = readable(here + step, step);
    if (!target) {
      message(step > 0 && here < getBook().pages ? 'Fin des pages à lire.' : 'Fin du livre.');
      return pause();
    }
    silence();
    sentences = [];
    backwards = step < 0;
    if (target !== (away ? page : viewer.page) + step) carried = false;
    if (document.visibilityState === 'hidden' && own()) return readHidden(target, step);
    goTo(target);
  }

  function move(step) {
    const next = index + step;
    if (!sentences.length) return;
    // En quittant la page avec sa dernière phrase complétée, on saute le début déjà lu.
    if (step > 0 && index === sentences.length - 1 && sentences[index].tail) carried = true;
    if (next >= sentences.length) return turn(1);
    if (next < 0 && page > 1) return turn(-1);
    index = Math.max(0, next);
    show();
    speak();
  }

  async function around(doc, n) {
    const sets = [];
    for (const p of [n - 2, n - 1, n + 1, n + 2]) {
      if (p >= 1 && p <= doc.numPages) sets.push(edgeShapes(await itemsOfPage(doc, p, recognized)));
    }
    return sets;
  }

  // Les morceaux d'une page hors écran, sans ce qui ne se lit pas.
  async function clean(doc, n, scanned) {
    const items = await itemsOfPage(doc, n, recognized);
    const out = skipped(items, { neighbours: await around(doc, n), notes: readSettings().notes, scanned });
    return items.filter((i) => !out.has(i));
  }

  // Les phrases de la page affichée, sans les numéros, titres répétés et notes.
  async function gather(sheet, n) {
    const doc = viewer.doc;
    const scanned = sheet.dataset.text === 'non';
    const neighbours = await around(doc, n);
    const items = itemsOnScreen(sheet);
    const omit = new Set([...skipped(items, { neighbours, notes: readSettings().notes, scanned })].map((i) => i.span));
    return joinNext(sentencesOf(sheet.querySelector('.textLayer'), omit, inColumns(items)), doc, n, scanned);
  }

  // Une phrase à cheval sur deux pages est lue d'un seul souffle.
  async function joinNext(found, doc, n, scanned) {
    const last = found.at(-1);
    if (last && !finished(last.text) && readable(n + 1, 1) === n + 1) {
      let rest = linesOf(await clean(doc, n + 1, scanned)).map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
      const [first] = cut(rest);
      if (first) {
        rest = rest.slice(...first);
        if (rest.length < LONGEST && finished(rest)) {
          last.tail = /\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(rest) ? rest : ` ${rest}`;
          if (last.tail === rest) last.text = last.text.slice(0, -1);
        }
      }
    }
    return found;
  }

  // Écran éteint : le navigateur ne dessine plus les pages, on lit directement leur texte.
  async function readHidden(n, step) {
    const doc = viewer.doc;
    const mine = ++asked;
    const skipFirst = carried && step > 0;
    carried = false;
    away = true;
    page = n;
    sentences = [];
    readAway(n);
    const found = await textSentences(doc, n);
    if (mine !== asked || !active || !away || doc !== viewer.doc) return;
    sentences = found;
    index = step < 0 ? Math.max(0, found.length - 1) : skipFirst ? 1 : 0;
    if (index >= found.length) {
      if (!found.length && scannedBook) return pause(); // page à reconnaître : on attend l'écran
      return turn(step);
    }
    backwards = false;
    speak();
  }

  // L'écran revient : on affiche la page où en est la voix.
  function comeBack() {
    if (!away) return;
    if (viewer.page !== page) return goTo(page);
    away = false;
    rendered(page);
  }

  const letters = (text) => text.toLowerCase().replace(/[^\p{L}]+/gu, '');

  // Appelé à chaque page affichée.
  async function rendered(n) {
    if (!active || (away && n !== page)) return;
    const sheet = $('holder').querySelector('.sheet');
    scannedBook = sheet.dataset.text === 'non';
    away = false;
    if (n === page && sentences.length) { // zoom, recadrage, retour à l'écran : on continue
      const same = await gather(sheet, n);
      if (!active || !sheet.isConnected) return;
      const start = letters(sentences[index]?.text || '').slice(0, 24);
      const found = same.findIndex((s) => start && letters(s.text).startsWith(start));
      sentences = same;
      index = found >= 0 ? found : Math.max(0, Math.min(index, sentences.length - 1));
      return show();
    }
    silence();
    sentences = [];
    page = n;
    const skipFirst = carried && !backwards;
    carried = false;
    const found = await gather(sheet, n);
    if (!active || !sheet.isConnected || page !== n) return;
    sentences = found;
    index = backwards ? Math.max(0, sentences.length - 1) : skipFirst ? 1 : 0;
    if (!sentences.length) {
      if (!playing) return;
      if (sheet.dataset.text === 'non') {
        const lines = await scan.page(n); // page scannée : on la reconnaît, elle sera réaffichée
        if (!active || viewer.page !== n || lines?.length) return;
        if (!lines && !sheet.dataset.known) return pause();
      }
      return turn(backwards ? -1 : 1); // page sans texte (figure, page blanche)
    }
    backwards = false;
    if (index >= sentences.length) return turn(1);
    show();
    speak();
  }

  function pause() {
    playing = false;
    asked++;
    silence();
    hold('speech', false);
    draw();
  }

  function play() {
    playing = true;
    hold('speech', true);
    draw();
    if (away && sentences.length) return speak();
    const target = readable(viewer.page, 1);
    if (!target) return turn(1);
    if (target !== viewer.page) {
      message(`La lecture reprend à la page ${target}.`);
      sentences = [];
      return goTo(target);
    }
    if (sentences.length && page === viewer.page) speak();
    else rendered(viewer.page);
  }

  function stop() {
    if (!active) return;
    active = false;
    away = false;
    setTimer(0);
    pause();
    sentences = [];
    sounds.clear();
    preparedPage = 0;
    voix.release();
    page = 0;
    carried = false;
    repaint();
  }

  // Propose de télécharger les voix d'Athanor. Rend true si elles sont là.
  async function install() {
    if (installed) return true;
    if (downloading) return false;
    if (!await ask(`Télécharger les voix d’Athanor, femme et homme ? Environ ${voix.SIZE_MB} Mo, une seule fois, de préférence en Wi-Fi.`, 'Télécharger')) return false;
    downloading = true;
    try {
      await voix.download((percent) => {
        $('voiceStatus').textContent = `Téléchargement des voix : ${percent} %`;
        message(`Téléchargement des voix : ${percent} %`);
      });
      installed = true;
      message('Les voix sont prêtes, même sans internet.');
    } catch (error) {
      console.warn('Téléchargement des voix', error);
      message(error?.name === 'QuotaExceededError' ? 'Pas assez de place libre pour les voix.' : 'Le téléchargement des voix n’a pas abouti. Réessayez avec internet.');
    }
    downloading = false;
    drawSettings();
    return installed;
  }

  async function start() {
    if (!viewer.doc) return;
    installed = await voix.downloaded();
    if (readSettings().voice === null) { // première écoute : on propose les nouvelles voix
      const yes = await install();
      save({ voice: yes ? 'femme' : 'appareil' });
    }
    if (!own() && synth?.getVoices().length && !french().length) {
      return message('Aucune voix française : Paramètres Android, « Synthèse vocale », puis installez le français.');
    }
    active = true;
    sentences = [];
    page = 0;
    play();
  }

  // Les rectangles qu'occupe une phrase sur la page.
  function rectsOf(sentence) {
    const rects = [];
    let from = 0;
    for (let i = 1; i <= sentence.places.length; i++) {
      if (i < sentence.places.length && sentence.places[i][0] === sentence.places[from][0]) continue;
      const [node, start] = sentence.places[from];
      if (node.isConnected) {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, Math.min(node.length, sentence.places[i - 1][1] + 1));
        rects.push(...range.getClientRects());
      }
      from = i;
    }
    return rects;
  }

  // Entoure la phrase en cours.
  function paint(sheet) {
    const sentence = active && sentences[index];
    if (!sentence || Number(sheet.dataset.page) !== page) return;
    const box = sheet.getBoundingClientRect();
    sheet.querySelector('.marks').append(...rectsOf(sentence).map((r) => el('div', { className: 'spoken',
      style: `left:${(r.left - box.left) / box.width * 100}%;top:${(r.top - box.top) / box.height * 100}%;width:${r.width / box.width * 100}%;height:${r.height / box.height * 100}%` })));
  }

  // Un toucher sur une phrase : la lecture reprend là.
  function touched(x, y) {
    const sheet = $('holder').querySelector('.sheet');
    if (!active || !sheet || Number(sheet.dataset.page) !== page) return;
    const found = sentences.findIndex((s) => rectsOf(s).some((r) => x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 4 && y <= r.bottom + 4));
    if (found < 0) return;
    index = found;
    backwards = false;
    if (!playing) {
      playing = true;
      hold('speech', true);
      draw();
    }
    show();
    speak();
  }

  // ---------- Réglages de la lecture ----------

  const save = (change) => localStorage.setItem('lecture', JSON.stringify({ ...readSettings(), ...change }));

  function restart() {
    sounds.clear();
    preparedPage = 0;
    if (!active) return;
    silence();
    sentences = [];
    page = 0;
    repaint();
    if (playing) rendered(viewer.page);
  }

  function drawSettings() {
    const list = french();
    const voice = own() || 'appareil';
    for (const chip of $('speakers').children) chip.setAttribute('aria-pressed', String(chip.dataset.voice === voice));
    $('voiceRow').hidden = voice !== 'appareil' || list.length < 2;
    $('voice').replaceChildren(...list.map((v) => el('option', { value: v.voiceURI, textContent: v.name })));
    if (chosen()) $('voice').value = chosen().voiceURI;
    $('voiceStatus').textContent = installed ? 'Les voix d’Athanor sont sur cet appareil.' : `Femme et Homme : environ ${voix.SIZE_MB} Mo à télécharger une fois.`;
    $('readNotes').checked = readSettings().notes;
    for (const chip of $('breaths').children) chip.setAttribute('aria-pressed', String(Number(chip.dataset.breath) === readSettings().breath));
    const book = getBook();
    $('readFrom').value = book?.reading?.from || '';
    $('readTo').value = book?.reading?.to || '';
    $('readSkip').value = book?.reading?.skip || '';
    $('wordList').replaceChildren(...ownWords().map(([word, spoken], i) => {
      const remove = el('button', { type: 'button', className: 'icon-button', textContent: '✕' });
      remove.setAttribute('aria-label', `Retirer ${word}`);
      remove.onclick = () => { saveWords(ownWords().filter((_, n) => n !== i)); };
      return el('li', {}, el('span', { textContent: `${word} → ${spoken}` }), remove);
    }));
  }

  function saveWords(list) {
    localStorage.setItem('dico', JSON.stringify(list));
    drawSettings();
    restart();
  }

  async function openSettings() {
    installed = await voix.downloaded();
    drawSettings();
    $('speechSettings').showModal();
  }

  function savePages() {
    const book = getBook();
    const number = (id) => Math.min(book.pages, Math.max(0, Math.round(Number($(id).value) || 0))) || undefined;
    const reading = { from: number('readFrom'), to: number('readTo'), skip: $('readSkip').value.trim().slice(0, 300) };
    book.reading = reading.from || reading.to || reading.skip ? reading : null;
    book.changedAt = Date.now();
    changed();
    restart();
  }

  for (const chip of $('speakers').children) {
    chip.onclick = async () => {
      const voice = chip.dataset.voice;
      if (voice !== 'appareil' && !await install()) return;
      save({ voice });
      drawSettings();
      restart();
    };
  }
  for (const chip of $('breaths').children) {
    chip.onclick = () => { save({ breath: Number(chip.dataset.breath) }); drawSettings(); restart(); };
  }
  $('readNotes').onchange = () => { save({ notes: $('readNotes').checked }); restart(); };
  for (const id of ['readFrom', 'readTo', 'readSkip']) $(id).onchange = savePages;
  $('fromHere').onclick = () => { $('readFrom').value = viewer.page; savePages(); };
  $('toHere').onclick = () => { $('readTo').value = viewer.page; savePages(); };
  $('addWord').onclick = () => {
    const word = $('wordWritten').value.trim();
    const spoken = $('wordSpoken').value.trim();
    if (!word || !spoken) return message('Écrivez le mot, puis comment le dire.');
    $('wordWritten').value = $('wordSpoken').value = '';
    saveWords([...ownWords().filter(([w]) => w.toLowerCase() !== word.toLowerCase()), [word, spoken]]);
  };
  $('tryWord').onclick = () => {
    const spoken = $('wordSpoken').value.trim() || $('wordWritten').value.trim();
    if (!spoken) return;
    const voice = own();
    if (active) pause();
    if (voice) return void sound(prepare(spoken), voice).then((blob) => { player.onended = null; player.src = URL.createObjectURL(blob); player.playbackRate = 1; return player.play(); }).catch((error) => console.warn('Voix', error));
    speakWithDevice(spoken);
  };

  $('holder').addEventListener('click', (event) => {
    const { clientX, clientY } = event;
    // Après les surlignages : s'ils ouvrent une fenêtre, ou si l'on annote, la voix ne bouge pas.
    setTimeout(() => {
      if (document.querySelector('dialog[open]') || $('highlight').getAttribute('aria-pressed') === 'true' || !document.getSelection().isCollapsed) return;
      touched(clientX, clientY);
    });
  });
  $('speechTimer').onclick = () => {
    const next = TIMERS[(TIMERS.indexOf(timer) + 1) % TIMERS.length];
    setTimer(next);
    message(next ? `La lecture s’arrêtera dans ${next} minutes.` : 'Minuterie arrêtée.');
  };
  for (const [action, run] of [['play', () => active && play()], ['pause', () => active && pause()], ['stop', () => stop()], ['previoustrack', () => move(-1)], ['nexttrack', () => move(1)]]) {
    try { navigator.mediaSession?.setActionHandler(action, run); } catch { /* commande inconnue de ce navigateur */ }
  }
  $('listenButton').onclick = () => (active ? stop() : start());
  $('speechOptions').onclick = openSettings;
  $('readingButton').onclick = () => { $('settings').close(); openSettings(); };
  $('speechPlay').onclick = () => (playing ? pause() : play());
  $('speechPrevious').onclick = () => move(-1);
  $('speechNext').onclick = () => move(1);
  $('speechStop').onclick = stop;
  $('speechRate').onclick = () => {
    rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    localStorage.setItem('rate', rate);
    draw();
    if (!playing) return;
    if (own()) player.playbackRate = rate;
    else speak();
  };
  $('voice').onchange = () => { localStorage.setItem('voice', $('voice').value); restart(); };
  synth?.addEventListener?.('voiceschanged', () => { if ($('speechSettings').open) drawSettings(); });
  // Écran éteint : les voix d'Athanor continuent ; la voix de l'appareil, elle, ne le peut pas.
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.visibilityState === 'visible') return comeBack();
    if (!playing) return;
    if (!own()) return pause();
    if (!sentences.length || page !== viewer.page) readHidden(viewer.page, 1); // la page n'avait pas fini de s'afficher
  });

  return { rendered, paint, stop };
}
