// Lecture à voix haute, phrase par phrase, avec la phrase en cours entourée sur la page.
import { $, el } from './dom.js';
import { prepare } from './prononciation.js';
import { skipped, edgeShapes, withoutMarks } from './texte-seul.js';
import * as voix from './voix.js';

const RATES = [0.8, 1, 1.2, 1.5, 2];
const LONGEST = 220; // Chrome coupe les phrases trop longues, et la voix se fabrique plus vite par petits bouts
// Un point après ces mots ne termine pas la phrase.
const NOT_AN_END = /(?<![\p{L}])(?:\p{Lu}|p|pp|cf|chap|vol|fig|trad|éd|av|ap|MM|Dr|St|J\.-C(?=\.\s+\p{Ll}))\.$/u;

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
export function sentencesOf(layer, omit = new Set()) {
  let text = '';
  const places = []; // pour chaque caractère : [nœud, position]
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (omit.has(node.parentElement)) continue;
      for (let i = 0; i < node.data.length; i++) { text += node.data[i]; places.push([node, i]); }
    } else if (node.tagName === 'BR' && text && !text.endsWith(' ')) {
      if (/\p{L}-$/u.test(text)) { text = text.slice(0, -1); places.pop(); } // mot coupé en fin de ligne
      else { text += ' '; places.push(null); }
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
    return { text: span.textContent, top: (r.top - box.top) / box.height, height: r.height / box.height, span };
  });
}

// Les mêmes pour une page qui n'est pas à l'écran (texte du PDF ou texte reconnu).
async function itemsOfPage(doc, n, recognized) {
  const page = await doc.getPage(n);
  const view = page.getViewport({ scale: 1 });
  const items = [];
  for (const item of (await page.getTextContent()).items) {
    if (!item.str?.trim()) continue;
    const size = Math.hypot(item.transform[2], item.transform[3]);
    const [, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]);
    items.push({ text: item.str, top: (y - size * 0.8) / view.height, height: size / view.height });
  }
  if (items.length) return items;
  const lines = await recognized(n) || [];
  return lines.map(([top, height, words]) => ({ text: words.map((w) => w[0]).join(' '), top, height }));
}

export const readSettings = () => ({ voice: null, notes: false, ...JSON.parse(localStorage.getItem('lecture') || '{}') });
export const ownWords = () => JSON.parse(localStorage.getItem('dico') || '[]');

// « 3-5, 9 » → [[3, 5], [9, 9]]
export const ranges = (text) => String(text || '').split(/[,;]/).map((part) => part.match(/^\s*(\d+)\s*(?:[-–à]\s*(\d+))?\s*$/))
  .filter(Boolean).map((m) => [Number(m[1]), Number(m[2] || m[1])]).filter(([a, b]) => a <= b);

export function createSpeech({ getBook, viewer, goTo, scan, recognized, message, hold, repaint, ask, changed }) {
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
  let breath = null; // silence entre deux phrases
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
    clearTimeout(breath);
    synth?.cancel();
    player.pause();
  }

  function draw() {
    $('speechBar').hidden = !active;
    $('speechPlay').textContent = playing ? '❚❚' : '▶';
    $('speechPlay').setAttribute('aria-label', playing ? 'Pause' : 'Reprendre');
    $('speechRate').textContent = `${String(rate).replace('.', ',')} ×`;
    $('listenButton').setAttribute('aria-pressed', String(active));
  }

  // Ce que la voix dira (la page, elle, ne change pas).
  function words(sentence, athanor) {
    let text = sentence.text + (sentence.tail || '');
    if (!readSettings().notes) text = withoutMarks(text);
    return prepare(text, { own: ownWords(), builtIn: athanor });
  }

  function sound(text, voice) {
    const key = `${voice} ${text}`;
    let made = sounds.get(key);
    if (!made) {
      made = voix.synthesize(text, voix.SPEAKERS[voice]);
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
      const blob = await sound(text, voice);
      if (current !== token) return;
      if (player.src) URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(blob);
      player.playbackRate = rate; // la hauteur de la voix ne change pas
      player.onended = () => {
        if (current !== token) return;
        breath = setTimeout(() => move(1), (finished(text) ? 380 : 120) / rate);
      };
      await player.play();
      // On fabrique déjà les phrases suivantes pour enchaîner sans attendre.
      for (const following of sentences.slice(index + 1, index + 3)) {
        const next = words(following, true);
        if (/[\p{L}\p{N}]/u.test(next)) sound(next, voice).catch(() => {});
      }
    } catch (error) {
      if (current === token) failed(error, 'La voix n’a pas pu parler. Choisissez « Voix de l’appareil » dans les réglages de lecture.');
    }
  }

  function speakWithDevice(text) {
    if (!synth) return failed('absente', 'Ce navigateur ne sait pas lire à voix haute.');
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = chosen();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'fr-FR';
    utterance.rate = rate;
    utterance.onend = () => { if (current === utterance) move(1); };
    utterance.onerror = (event) => {
      if (current === utterance) failed(event.error, 'La voix n’a pas pu parler. Vérifiez qu’une voix française est installée sur l’appareil.');
    };
    current = utterance;
    synth.speak(utterance);
  }

  function show() {
    repaint();
    $('holder').querySelector('.spoken')?.scrollIntoView({ block: 'nearest' });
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
    const target = readable(viewer.page + step, step);
    if (!target) {
      message(step > 0 && viewer.page < getBook().pages ? 'Fin des pages à lire.' : 'Fin du livre.');
      return pause();
    }
    silence();
    sentences = [];
    backwards = step < 0;
    if (target !== viewer.page + step) carried = false;
    goTo(target);
  }

  function move(step) {
    const next = index + step;
    if (!sentences.length) return;
    // En quittant la page avec sa dernière phrase complétée, on saute le début déjà lu.
    if (step > 0 && index === sentences.length - 1 && sentences[index].tail) carried = true;
    if (next >= sentences.length) return turn(1);
    if (next < 0 && viewer.page > 1) return turn(-1);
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

  // Les phrases de la page affichée, sans les numéros, titres répétés et notes.
  async function gather(sheet, n) {
    const doc = viewer.doc;
    const scanned = sheet.dataset.text === 'non';
    const neighbours = await around(doc, n);
    const items = itemsOnScreen(sheet);
    const omit = new Set([...skipped(items, { neighbours, notes: readSettings().notes, scanned })].map((i) => i.span));
    const found = sentencesOf(sheet.querySelector('.textLayer'), omit);
    // Une phrase à cheval sur deux pages est lue d'un seul souffle.
    const last = found.at(-1);
    if (last && !finished(last.text) && readable(n + 1, 1) === n + 1) {
      const items2 = await itemsOfPage(doc, n + 1, recognized);
      const out = skipped(items2, { neighbours: await around(doc, n + 1), notes: readSettings().notes, scanned });
      let rest = items2.filter((i) => !out.has(i)).map((i) => i.text).join(' ').replace(/\s+/g, ' ').trim();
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

  // Appelé à chaque page affichée.
  async function rendered(n) {
    if (!active) return;
    const sheet = $('holder').querySelector('.sheet');
    if (n === page && sentences.length) { // zoom ou recadrage : on continue
      const same = await gather(sheet, n);
      if (!active || !sheet.isConnected) return;
      sentences = same;
      index = Math.min(index, sentences.length - 1);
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
    silence();
    hold('speech', false);
    draw();
  }

  function play() {
    playing = true;
    hold('speech', true);
    draw();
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
    pause();
    sentences = [];
    sounds.clear();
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

  // Entoure la phrase en cours.
  function paint(sheet) {
    const sentence = active && sentences[index];
    if (!sentence || Number(sheet.dataset.page) !== page || !sentence.places.length) return;
    const box = sheet.getBoundingClientRect();
    const marks = sheet.querySelector('.marks');
    let from = 0;
    for (let i = 1; i <= sentence.places.length; i++) {
      if (i < sentence.places.length && sentence.places[i][0] === sentence.places[from][0]) continue;
      const [node, start] = sentence.places[from];
      if (node.isConnected) {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, Math.min(node.length, sentence.places[i - 1][1] + 1));
        for (const r of range.getClientRects()) {
          marks.append(el('div', { className: 'spoken', style: `left:${(r.left - box.left) / box.width * 100}%;top:${(r.top - box.top) / box.height * 100}%;width:${r.width / box.width * 100}%;height:${r.height / box.height * 100}%` }));
        }
      }
      from = i;
    }
  }

  // ---------- Réglages de la lecture ----------

  const save = (change) => localStorage.setItem('lecture', JSON.stringify({ ...readSettings(), ...change }));

  function restart() {
    sounds.clear();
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
  // Application quittée : la voix se tait, on reprendra à la même phrase.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && playing) pause(); });

  return { rendered, paint, stop };
}
