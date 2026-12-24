// La galerie des emblèmes, la gravure du jour et l'emblème choisi pour chaque livre.
import { EMBLEMS } from './atalante.js';
import { $, el } from './dom.js';

export const emblemUrl = (n) => `img/emblemes/${n}.webp`;
export const isEmblem = (n) => Number.isInteger(n) && n >= 1 && n <= EMBLEMS.length;

export function roman(n) {
  let out = '';
  for (const [value, sign] of [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (n >= value) { out += sign; n -= value; }
  }
  return out;
}

// Un emblème par jour (heure de l'appareil) ; les cinquante passent avant qu'aucun ne revienne.
export function emblemOfTheDay(date = new Date()) {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
  return EMBLEMS[(day * 7 + 41) % EMBLEMS.length];
}

export function createEmblems({ choose }) {
  let current = 1;
  let book = null; // livre pour lequel on choisit, sinon simple visite

  function show(n) {
    current = ((n - 1 + EMBLEMS.length) % EMBLEMS.length) + 1;
    const emblem = EMBLEMS[current - 1];
    $('emblemTitle').textContent = `Emblème ${roman(current)}`;
    $('emblemImage').src = emblemUrl(current);
    $('emblemImage').alt = `Gravure de l’emblème ${roman(current)}`;
    $('emblemFrench').textContent = `« ${emblem.french} »`;
    $('emblemLatin').textContent = emblem.latin;
    $('emblemPick').hidden = !book;
    if (book) $('emblemPick').textContent = `Donner à « ${book.name} »`;
    if (!$('emblem').open) $('emblem').showModal();
    $('emblem').scrollTop = 0;
  }

  function gallery(forBook = null) {
    book = forBook;
    $('emblemsTitle').textContent = book ? 'Choisir un emblème' : 'Atalante fugitive';
    $('emblemsHint').textContent = book ? `Pour « ${book.name} » : touchez une gravure.` : 'Michael Maier, 1618 : cinquante emblèmes.';
    $('emblemNone').hidden = !book?.emblem;
    if (!$('emblemGrid').childElementCount) {
      $('emblemGrid').replaceChildren(...EMBLEMS.map(({ n }) => {
        const button = el('button', { type: 'button', className: 'thumb' },
          el('img', { src: emblemUrl(n), alt: '', loading: 'lazy', width: 130, height: 115 }), el('span', { textContent: roman(n) }));
        button.setAttribute('aria-label', `Emblème ${roman(n)}`);
        button.onclick = () => show(n);
        return button;
      }));
    }
    $('emblems').showModal();
  }

  function today() {
    const emblem = emblemOfTheDay();
    $('dailyImage').src = emblemUrl(emblem.n);
    $('dailyMotto').textContent = `« ${emblem.french} »`;
    $('dailyNumber').textContent = `Emblème ${roman(emblem.n)}, 1618`;
    $('daily').onclick = () => { book = null; show(emblem.n); };
  }

  async function give(n) {
    const target = book;
    $('emblem').close();
    $('emblems').close();
    await choose(target.id, n);
  }

  $('emblemPrevious').onclick = () => show(current - 1);
  $('emblemNext').onclick = () => show(current + 1);
  $('emblemPick').onclick = () => give(current);
  $('emblemNone').onclick = () => give(null);
  $('emblemsButton').onclick = () => gallery();

  return { gallery, today };
}
