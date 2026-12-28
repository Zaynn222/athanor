// Repère ce qui ne fait pas partie du texte : numéros de page, titres répétés, notes de bas de page et appels de note.
// Chaque morceau : { text, top, height, left, width } en proportion de la page (et tout ce qu'on veut retrouver ensuite).
import { gutters, columnOf } from './colonnes.js';

const EDGE = 0.16; // bandes du haut et du bas où vivent les numéros et les titres courants

// Les lignes dans l'ordre de lecture : une colonne après l'autre, de gauche à droite.
export function linesOf(items) {
  // Page scannée : la colonne de chaque morceau a été relevée à la reconnaissance.
  if (items.some((i) => i.column !== undefined)) {
    const columns = [...new Set(items.map((i) => i.column ?? 0))].sort((a, b) => a - b);
    return columns.flatMap((side) => columnLines(items.filter((i) => (i.column ?? 0) === side)).map((line) => ({ ...line, column: side })));
  }
  const cuts = gutters(items);
  if (!cuts.length) return columnLines(items);
  return [0, ...cuts].flatMap((_, side) => columnLines(items.filter((i) => columnOf(i, cuts) === side)).map((line) => ({ ...line, column: side })));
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

const nearEdge = (line) => line.top < EDGE || line.top + line.height > 1 - EDGE;
export const shape = (text) => text.toLowerCase().replace(/\d+|(?<![\p{L}])[ivxlc]+(?![\p{L}])/gu, '').replace(/[^\p{L}]+/gu, '');
const pageNumber = /^[\s\-–—[\]().·•*]*(?:page|p\.)?\s*(\d{1,4}|[ivxl]{1,7}|[IVXL]{1,7})[\s\-–—[\]().·•*]*$/i;

// Titres et pieds de page d'une page voisine.
export const edgeShapes = (items) => new Set(linesOf(items).filter(nearEdge).map((l) => shape(l.text)).filter((s) => s.length > 2));

// Deux titres presque pareils : la reconnaissance d'un scan se trompe parfois d'une lettre.
const pairs = (s) => new Set(Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2)));
function alike(a, b) {
  if (a === b) return true;
  if (a.length < 6 || b.length < 6) return false;
  const x = pairs(a), y = pairs(b);
  return (2 * [...x].filter((p) => y.has(p)).length) / (x.size + y.size) >= 0.75;
}

const looseNumber = (text) => pageNumber.test(text) || (/\d/.test(text) && /^[^\p{L}\d]*[\dIlOo]{1,4}[^\p{L}\d]*$/u.test(text));
// Titre courant de dictionnaire : « 202/Chakra », « Chambre/203 » (la barre est parfois mal reconnue).
const folio = /^\W*\d{1,4}\s*[\/|!]\s*\p{L}[\p{L}\s'’()\-]{0,40}\W*$|^\W*\p{L}[\p{L}\s'’()\-]{0,40}[\/|!]\s*\d{1,4}\W*$/u;
const heading = /^\W*(chapitre|chap\.|livre|partie|section|préface|introduction|avant|conclusion|table|épître|discours)(?!\p{L})/iu;
const numbered = (text) => /^\d{1,4}\s*[.|\-–—]?\s+\p{L}/u.test(text) || /\p{L}[\s.|,\-–—]+\d{1,4}$/u.test(text);
function capitals(text) {
  const letters = text.match(/\p{L}/gu) || [];
  return letters.length >= 4 && letters.filter((c) => c === c.toUpperCase()).length >= letters.length * 0.8;
}
// Mentions ajoutées par ceux qui ont numérisé le livre.
const stamp = /digiti[sz]ed by|num[ée]ris[ée] par|google|gallica|bnf\.fr|archive\.org/i;

// La première ou la dernière ligne d'une page est-elle un en-tête, un numéro, une mention à sauter ?
function furniture(line, next, top, body, neighbours) {
  if (top ? line.top > 0.16 : line.top + line.height < 0.84) return false;
  if (looseNumber(line.text) || stamp.test(line.text) || (top && folio.test(line.text))) return true;
  const own = shape(line.text);
  if (own.length > 2 && neighbours.some((set) => [...set].some((other) => alike(own, other)))) return true;
  if (!next) return false;
  const gap = top ? next.top - (line.top + line.height) : line.top - (next.top + next.height);
  if (gap < body * 0.7) return false; // collée au texte : elle en fait partie
  // Une phrase (avec ou sans appel de note) n'est pas un en-tête.
  const last = line.items?.at(-1);
  if (/[.!?;:,»]\s*[\d*†]{0,3}$/.test(line.text) || (line.items?.length > 1 && last.height < line.height * 0.82)) return false;
  if (!top) return /^[A-Z]{1,2}\s?\d{0,2}$/.test(line.text); // repère de l'imprimeur
  // En-tête reconnaissable sans voir les pages voisines : petit, isolé, numéroté ou en capitales.
  return line.height <= body * 1.2 && line.text.length < 70 && !heading.test(line.text) && (numbered(line.text) || capitals(line.text));
}

// Rend les morceaux à ne pas lire.
export function skipped(items, { neighbours = [], notes = false, scanned = false } = {}) {
  const lines = linesOf(items);
  const out = new Set();
  const drop = (line) => { line.gone = true; line.items.forEach((i) => out.add(i)); };
  if (scanned) { // taches, ombre du pli, lettres isolées
    for (const line of lines) if (!/\p{L}{2,}/u.test(line.text)) drop(line);
  }
  const size = bodyHeight(lines.filter((l) => !l.gone));
  const columns = [...new Set(lines.map((l) => l.column || 0))];
  for (const column of columns) {
    const own = lines.filter((l) => !l.gone && (l.column || 0) === column);
    for (const top of [true, false]) {
      for (let count = 0; count < 3 && own.length; count++) {
        const line = own[top ? 0 : own.length - 1];
        if (!furniture(line, own[top ? 1 : own.length - 2], top, size, neighbours)) break;
        drop(line);
        own.splice(top ? 0 : own.length - 1, 1);
      }
    }
  }
  if (notes) return out;
  const body = bodyHeight(lines.filter((l) => !l.gone));
  if (!body) return out;
  // Notes : en remontant du bas, les lignes écrites plus petit que le texte.
  const small = body * (scanned ? 0.76 : 0.89);
  for (const column of columns) { // chaque colonne a ses notes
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

// Références de sources entre parenthèses : « (DAVS, 44, 82) », « (OVIM, XI, v. 732-743) ».
const sources = /\s*\((?=[^()]{0,70}\))(?:[^()]*?\p{Lu}{4}[^()]*|[^()]*?\d+\s*[,.]\s*\d+[^()]*|\p{L}{3,8}\.?\s*,\s*[IVXL\d][^()]*)\)/gu;
export const withoutSources = (text) => text.replace(sources, '');
// Appels de note restés collés au texte.
export const withoutMarks = (text) => text.replace(/(?<=\p{L})[°®]|[|~^_•]/gu, '').replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰†‡]+|\*+|\[\d{1,3}\]|(?<=\p{L}{2,}[»"]?)\(\d{1,3}\)|(?<=\p{Ll}{3,}[»"]?)\d{1,3}(?![\p{L}\p{N}])/gu, '');
