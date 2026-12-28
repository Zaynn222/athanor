// Repère ce qui ne fait pas partie du texte : numéros de page, titres répétés, notes de bas de page et appels de note.
// Chaque morceau : { text, top, height, left, width } en proportion de la page (et tout ce qu'on veut retrouver ensuite).
import { gutter, columnOf } from './colonnes.js';

const EDGE = 0.11; // bandes du haut et du bas où vivent les numéros et les titres courants

// Les lignes dans l'ordre de lecture : sur une double page, toute la gauche puis toute la droite.
export function linesOf(items) {
  const x = gutter(items);
  if (x === null) return columnLines(items);
  return [0, 1].flatMap((side) => columnLines(items.filter((i) => columnOf(i, x) === side)).map((line) => ({ ...line, column: side })));
}

function columnLines(items) {
  const lines = [];
  for (const item of items) {
    if (!item.text.trim()) continue;
    const middle = item.top + item.height / 2;
    let line = lines.at(-1);
    if (!line || middle < line.top || middle > line.top + line.height) {
      line = lines.find((l) => middle >= l.top && middle <= l.top + l.height && Math.abs(l.height - item.height) < l.height * 0.6);
    }
    if (!line) { lines.push({ top: item.top, height: item.height, items: [item] }); continue; }
    line.items.push(item);
    if (item.height > line.height) { line.top = item.top; line.height = item.height; }
  }
  for (const line of lines) line.text = line.items.map((i) => i.text).join(' ').replace(/\s+/g, ' ').trim();
  return lines.sort((a, b) => a.top - b.top);
}

// Taille des caractères la plus courante : celle du texte.
function bodyHeight(lines) {
  const sizes = lines.map((l) => [l.height, l.text.length]).sort((a, b) => a[0] - b[0]);
  let half = sizes.reduce((n, s) => n + s[1], 0) / 2;
  for (const [height, length] of sizes) if ((half -= length) <= 0) return height;
  return 0;
}

const inEdge = (line) => line.top < EDGE || line.top + line.height > 1 - EDGE;
export const shape = (text) => text.toLowerCase().replace(/\d+|(?<![\p{L}])[ivxlc]+(?![\p{L}])/gu, '').replace(/[^\p{L}]+/gu, '');
const pageNumber = /^[\s\-–—[\]().·•*]*(?:page|p\.)?\s*(\d{1,4}|[ivxl]{1,7}|[IVXL]{1,7})[\s\-–—[\]().·•*]*$/i;

// Titres et pieds de page d'une page voisine.
export const edgeShapes = (items) => new Set(linesOf(items).filter(inEdge).map((l) => shape(l.text)).filter((s) => s.length > 2));

// Rend les morceaux à ne pas lire.
export function skipped(items, { neighbours = [], notes = false, scanned = false } = {}) {
  const lines = linesOf(items);
  const out = new Set();
  const drop = (line) => { line.gone = true; line.items.forEach((i) => out.add(i)); };
  for (const line of lines) {
    if (inEdge(line) && (pageNumber.test(line.text) || (shape(line.text).length > 2 && neighbours.some((set) => set.has(shape(line.text)))))) drop(line);
  }
  if (notes) return out;
  const body = bodyHeight(lines.filter((l) => !l.gone));
  if (!body) return out;
  // Notes : en remontant du bas, les lignes écrites plus petit que le texte.
  const small = body * (scanned ? 0.76 : 0.89);
  for (const column of [0, 1]) { // chaque page d'une double page a ses notes
    const own = lines.filter((l) => !l.gone && (l.column || 0) === column);
    const block = [];
    for (let i = own.length - 1; i >= 0; i--) {
      if (own[i].height >= small || own[i].top < 0.4) break;
      block.push(own[i]);
    }
    if (block.length < own.length) block.forEach(drop);
  }
  // Appels de note : petits chiffres ou astérisques glissés dans une ligne.
  for (const line of lines) {
    if (line.gone) continue;
    for (const item of line.items) {
      if (item.height < line.height * 0.82 && /^\s*[([]?(\d{1,3}|[*†‡]{1,3})[)\]]?\s*$/.test(item.text)) out.add(item);
    }
  }
  return out;
}

// Appels de note restés collés au texte.
export const withoutMarks = (text) => text.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰†‡]+|\*+|\[\d{1,3}\]|(?<=\p{L}{2,}[»"]?)\(\d{1,3}\)|(?<=\p{Ll}{3,}[»"]?)\d{1,3}(?![\p{L}\p{N}])/gu, '');
