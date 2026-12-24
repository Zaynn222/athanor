// La planète du jour, le sceau de cire et les petits dessins de l'application.
import { $, el } from './dom.js';

// Du dimanche au samedi : l'astre, son métal et sa couleur.
export const PLANETS = [
  ['Dimanche', 'du Soleil', '☉', 'l’or', '#C9A227'],
  ['Lundi', 'de la Lune', '☽', 'l’argent', '#9FAABB'],
  ['Mardi', 'de Mars', '♂', 'le fer', '#C0563C'],
  ['Mercredi', 'de Mercure', '☿', 'le vif-argent', '#5F9AB0'],
  ['Jeudi', 'de Jupiter', '♃', 'l’étain', '#7F92C8'],
  ['Vendredi', 'de Vénus', '♀', 'le cuivre', '#3F9C7E'],
  ['Samedi', 'de Saturne', '♄', 'le plomb', '#8D849E'],
];

export function showPlanet(date = new Date()) {
  const [day, of, sign, metal, color] = PLANETS[date.getDay()];
  $('planet').replaceChildren(el('span', { textContent: `${sign}\uFE0E` }), `${day}, jour ${of} · ${metal}`);
  document.body.style.setProperty('--day', color);
}

const blob = 'M50 3c9 0 12 8 20 10s17 1 20 10-2 14 1 22 8 15 3 23-13 6-18 13-6 16-16 17-12-6-20-5-15 7-23 2-5-14-11-20S-1 68 2 59s10-11 9-20-6-18 2-24 15-1 22-5S41 3 50 3z';
const star = Array.from({ length: 16 }, (_, i) => {
  const r = i % 2 ? 9 : 27;
  const a = (i * Math.PI) / 8 - Math.PI / 2;
  return `${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`;
}).join(' ');

export const waxSeal = () => `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${blob}" fill="#8E1620"/><circle cx="50" cy="50" r="34" fill="#A81D29" stroke="#6D0F17" stroke-width="3"/><polygon points="${star}" fill="#6D0F17"/><path d="M27 34a30 30 0 0 1 22-15" fill="none" stroke="#E06A70" stroke-width="3" stroke-linecap="round" opacity=".7"/></svg>`;

// Un cachet se pose un instant sur la page.
export function stamp(parent) {
  const seal = el('div', { className: 'stamp', innerHTML: waxSeal() });
  parent.append(seal);
  setTimeout(() => seal.remove(), 1300);
}
