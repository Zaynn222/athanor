// Double page photographiée d'un seul coup (ou texte en deux colonnes) : repérer le pli,
// pour lire toute la colonne de gauche avant celle de droite. Tout est en proportion de la largeur.

const middle = (b) => b.left + b.width / 2;
const lineCount = (boxes) => {
  let count = 0;
  let last = -1;
  for (const b of [...boxes].sort((a, c) => a.top - c.top)) {
    if (b.top + b.height / 2 > last) { count++; last = b.top + b.height; }
  }
  return count;
};
const extent = (boxes) => Math.max(...boxes.map((b) => b.left + b.width)) - Math.min(...boxes.map((b) => b.left));

// La position du pli, ou null. Boîtes : { left, width, top, height }.
export function gutter(boxes) {
  const words = boxes.filter((b) => b.width > 0 && (b.text === undefined || b.text.trim()));
  const lines = lineCount(words);
  if (lines < 4) return null;
  const allowed = Math.floor(lines * 0.08) + 1; // quelques titres peuvent enjamber le pli
  let best = null;
  let run = null;
  for (let x = 0.36; x <= 0.64; x += 0.004) {
    const crossing = words.filter((b) => b.left < x && b.left + b.width > x).length;
    if (crossing > allowed) { run = null; continue; }
    run = run && run.crossing === crossing ? { ...run, to: x } : { from: x, to: x, crossing };
    if (!best || run.crossing < best.crossing || (run.crossing === best.crossing && run.to - run.from > best.to - best.from)) best = run;
  }
  if (!best || best.to - best.from < 0.016) return null;
  const x = (best.from + best.to) / 2;
  for (const side of [words.filter((b) => middle(b) < x), words.filter((b) => middle(b) >= x)]) {
    if (!side.length || lineCount(side) < 4 || extent(side) < 0.18) return null;
  }
  return x;
}

export const columnOf = (box, x) => (middle(box) < x ? 0 : 1);

// Texte reconnu : [haut, hauteur, [[mot, gauche, largeur]]]. Les lignes qui enjambent le pli
// sont coupées en deux, puis rangées colonne par colonne. Un titre à cheval reste à sa place.
export function orderLines(lines) {
  const x = gutter(lines.flatMap(([top, height, words]) => words.map(([, left, width]) => ({ left, width, top, height }))));
  if (x === null) return lines;
  const out = [];
  let sides = [[], []];
  const flush = () => { out.push(...sides[0], ...sides[1]); sides = [[], []]; };
  for (const [top, height, words] of [...lines].sort((a, b) => a[0] - b[0])) {
    if (words.some(([, left, width]) => left < x && left + width > x)) {
      flush();
      out.push([top, height, words]);
      continue;
    }
    for (const side of [0, 1]) {
      const own = words.filter(([, left, width]) => columnOf({ left, width }, x) === side);
      if (own.length) sides[side].push([top, height, own]);
    }
  }
  flush();
  return out;
}
