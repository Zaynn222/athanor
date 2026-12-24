// Dessin au doigt : des traits enregistrés en proportion de la page, affichés en SVG.
import { newId } from './dom.js';

export const INKS = {
  encre: { label: 'Encre noire', value: '#14141C' },
  rouge: { label: 'Encre rouge', value: '#B0202C' },
  bleu: { label: 'Encre bleue', value: '#1F4FBF' },
  argent: { label: 'Encre argent', value: '#7C869C' },
};
export const WIDTHS = { fin: 0.004, epais: 0.011 }; // en proportion de la largeur de page

const SVG = 'http://www.w3.org/2000/svg';

function path(stroke, height) {
  const node = document.createElementNS(SVG, 'path');
  const p = stroke.points;
  let d = `M${p[0] * 1000} ${p[1] * height}`;
  for (let i = 2; i < p.length; i += 2) d += `L${p[i] * 1000} ${p[i + 1] * height}`;
  if (p.length === 2) d += 'l0.1 0'; // un simple point reste visible
  node.setAttribute('d', d);
  node.setAttribute('stroke', INKS[stroke.color].value);
  node.setAttribute('stroke-width', stroke.width * 1000);
  return node;
}

export function paintInk(sheet, strokes) {
  sheet.querySelector('.ink')?.remove();
  const height = 1000 * parseFloat(sheet.style.height) / parseFloat(sheet.style.width);
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'ink');
  svg.setAttribute('viewBox', `0 0 1000 ${height}`);
  svg.append(...strokes.map((s) => path(s, height)));
  sheet.querySelector('.marks').after(svg);
  return { svg, height };
}

export function startStroke(layer, color, width, [x, y]) {
  const stroke = { id: newId(), color, width, points: [x, y] };
  let node = path(stroke, layer.height);
  layer.svg.append(node);
  return {
    stroke,
    add([nx, ny]) {
      const p = stroke.points;
      if (p.length >= 4000 || Math.hypot(nx - p.at(-2), ny - p.at(-1)) < 0.002) return;
      p.push(Math.round(nx * 10000) / 10000, Math.round(ny * 10000) / 10000);
      const next = path(stroke, layer.height);
      node.replaceWith(next);
      node = next;
    },
    cancel() { node.remove(); },
  };
}

// Vrai si le point touche le trait (pour la gomme). « ratio » = hauteur / largeur de la page.
export function hits(stroke, [x, y], ratio, reach = 0.015) {
  const p = stroke.points;
  const limit = reach + stroke.width / 2;
  for (let i = 0; i < p.length; i += 2) {
    const ax = p[i];
    const ay = p[i + 1] * ratio;
    const bx = p[i + 2] ?? ax;
    const by = (p[i + 3] ?? p[i + 1]) * ratio;
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y * ratio - ay) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - ax - t * dx, y * ratio - ay - t * dy) <= limit) return true;
  }
  return false;
}
