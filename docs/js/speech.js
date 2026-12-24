// Lecture à voix haute, phrase par phrase, avec la phrase en cours entourée sur la page.
import { $, el } from './dom.js';

const RATES = [0.8, 1, 1.2, 1.5, 2];
const LONGEST = 220; // Chrome coupe les phrases trop longues

// Découpe le texte affiché en phrases, en gardant leur place sur la page.
export function sentencesOf(layer) {
  let text = '';
  const places = []; // pour chaque caractère : [nœud, position]
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      for (let i = 0; i < node.data.length; i++) { text += node.data[i]; places.push([node, i]); }
    } else if (node.tagName === 'BR' && text) {
      if (/\p{L}-$/u.test(text)) { text = text.slice(0, -1); places.pop(); } // mot coupé en fin de ligne
      else { text += ' '; places.push(null); }
    }
  }
  const found = [];
  for (const match of text.matchAll(/[^.!?…]+[.!?…»")\]]*|[.!?…]+/g)) {
    let from = match.index;
    const end = from + match[0].length;
    while (from < end) {
      let to = end;
      if (to - from > LONGEST) {
        const part = text.slice(from, from + LONGEST);
        const cut = Math.max(part.lastIndexOf(', '), part.lastIndexOf('; '), part.lastIndexOf(': '));
        to = from + (cut > 60 ? cut + 1 : part.lastIndexOf(' ') > 0 ? part.lastIndexOf(' ') : LONGEST);
      }
      const spoken = text.slice(from, to).replace(/\s+/g, ' ').trim();
      if (/[\p{L}\p{N}]/u.test(spoken)) found.push({ text: spoken, places: places.slice(from, to).filter(Boolean) });
      from = to;
    }
  }
  return found;
}

export function createSpeech({ getBook, viewer, goTo, scan, message, hold, repaint }) {
  const synth = window.speechSynthesis;
  let active = false;
  let playing = false;
  let sentences = [];
  let index = 0;
  let page = 0;     // page dont viennent les phrases
  let current = null;
  let backwards = false;
  let rate = Number(localStorage.getItem('rate')) || 1;

  const french = () => (synth?.getVoices() || []).filter((v) => v.lang.toLowerCase().startsWith('fr'))
    .sort((a, b) => Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));

  function chosen() {
    const voices = french();
    return voices.find((v) => v.voiceURI === localStorage.getItem('voice')) || voices.find((v) => v.lang.replace('_', '-') === 'fr-FR') || voices[0];
  }

  function silence() {
    current = null;
    synth?.cancel();
  }

  function draw() {
    $('speechBar').hidden = !active;
    $('speechPlay').textContent = playing ? '❚❚' : '▶';
    $('speechPlay').setAttribute('aria-label', playing ? 'Pause' : 'Reprendre');
    $('speechRate').textContent = `${String(rate).replace('.', ',')} ×`;
    $('listenButton').setAttribute('aria-pressed', String(active));
  }

  function speak() {
    silence();
    if (!playing || index >= sentences.length) return;
    const utterance = new SpeechSynthesisUtterance(sentences[index].text);
    const voice = chosen();
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'fr-FR';
    utterance.rate = rate;
    utterance.onend = () => { if (current === utterance) move(1); };
    utterance.onerror = (event) => {
      if (current !== utterance) return;
      console.warn('Voix', event.error);
      pause();
      message('La voix n’a pas pu parler. Vérifiez qu’une voix française est installée sur l’appareil.');
    };
    current = utterance;
    synth.speak(utterance);
  }

  function show() {
    repaint();
    $('holder').querySelector('.spoken')?.scrollIntoView({ block: 'nearest' });
  }

  function turn(step) {
    const target = viewer.page + step;
    if (target < 1 || target > getBook().pages) {
      message('Fin du livre.');
      return pause();
    }
    silence();
    sentences = [];
    backwards = step < 0;
    goTo(target);
  }

  function move(step) {
    const next = index + step;
    if (!sentences.length) return;
    if (next >= sentences.length) return turn(1);
    if (next < 0 && viewer.page > 1) return turn(-1);
    index = Math.max(0, next);
    show();
    speak();
  }

  // Appelé à chaque page affichée.
  async function rendered(n) {
    if (!active) return;
    const sheet = $('holder').querySelector('.sheet');
    const same = n === page && sentences.length;
    sentences = sentencesOf(sheet.querySelector('.textLayer'));
    page = n;
    if (same) { index = Math.min(index, sentences.length - 1); return show(); } // zoom ou recadrage : on continue
    silence();
    index = backwards ? Math.max(0, sentences.length - 1) : 0;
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
    if (sentences.length && page === viewer.page) speak();
    else rendered(viewer.page);
  }

  function stop() {
    if (!active) return;
    active = false;
    pause();
    sentences = [];
    page = 0;
    repaint();
  }

  function start() {
    if (!viewer.doc) return;
    if (!synth) return message('Ce navigateur ne sait pas lire à voix haute.');
    if (synth.getVoices().length && !french().length) {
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

  function voices() {
    const list = french();
    $('voiceRow').hidden = list.length < 2;
    $('voice').replaceChildren(...list.map((v) => el('option', { value: v.voiceURI, textContent: v.name })));
    const voice = chosen();
    if (voice) $('voice').value = voice.voiceURI;
  }

  $('listenButton').onclick = () => (active ? stop() : start());
  $('speechPlay').onclick = () => (playing ? pause() : play());
  $('speechPrevious').onclick = () => move(-1);
  $('speechNext').onclick = () => move(1);
  $('speechStop').onclick = stop;
  $('speechRate').onclick = () => {
    rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    localStorage.setItem('rate', rate);
    draw();
    if (playing) speak();
  };
  $('voice').onchange = () => { localStorage.setItem('voice', $('voice').value); if (playing) speak(); };
  synth?.addEventListener?.('voiceschanged', voices);
  voices();
  // Application quittée : la voix se tait, on reprendra à la même phrase.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && playing) pause(); });

  return { rendered, paint, stop };
}
