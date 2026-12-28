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

// La position d'un blanc vertical entre deux colonnes de texte, ou null. Boîtes : { left, width, top, height }.
function split(words) {
  const lines = lineCount(words);
  if (lines < 4) return null;
  const from = Math.min(...words.map((b) => b.left));
  const size = extent(words);
  const allowed = Math.floor(lines * 0.08) + 1; // quelques titres peuvent enjamber le pli
  let best = null;
  let run = null;
  for (let x = from + size * 0.3; x <= from + size * 0.7; x += 0.002) {
    const crossing = words.filter((b) => b.left < x && b.left + b.width > x).length;
    if (crossing > allowed) { run = null; continue; }
    run = run && run.crossing === crossing ? { ...run, to: x } : { from: x, to: x, crossing };
    if (!best || run.crossing < best.crossing || (run.crossing === best.crossing && run.to - run.from > best.to - best.from)) best = run;
  }
  if (!best || best.to - best.from < 0.008) return null;
  const x = (best.from + best.to) / 2;
  for (const side of [words.filter((b) => middle(b) < x), words.filter((b) => middle(b) >= x)]) {
    if (!side.length || lineCount(side) < 4 || extent(side) < 0.12) return null;
  }
  return x;
}

// Toutes les séparations, de gauche à droite : le pli d'une double page, puis les colonnes de chaque page.
export function gutters(boxes, depth = 0) {
  const words = boxes.filter((b) => b.width > 0 && (b.text === undefined || b.text.trim()));
  const x = words.length ? split(words) : null;
  if (x === null) return [];
  if (depth > 1) return [x]; // huit colonnes au plus
  return [...gutters(words.filter((b) => middle(b) < x), depth + 1), x, ...gutters(words.filter((b) => middle(b) >= x), depth + 1)];
}

export const columnOf = (box, cuts) => cuts.filter((x) => middle(box) >= x).length;

// Les colonnes visibles sur l'image d'une page scannée (niveaux de gris, ligne par ligne) :
// les bandes verticales qui portent de l'encre, séparées par du blanc. Rend pour chacune la zone
// à reconnaître [début, fin], en proportion, coupée au milieu du vrai blanc qui la sépare de sa voisine.
export function inkColumns(gray, width, height) {
  const top = Math.floor(height * 0.12); // sans les titres courants
  const bottom = Math.floor(height * 0.92);
  const empty = [];
  const shares = [];
  for (let x = 0; x < width; x++) {
    let ink = 0;
    for (let y = top; y < bottom; y++) if (gray[y * width + x] < 150) ink++;
    const share = ink / (bottom - top);
    shares.push(share > 0.55 ? 0 : share);
    empty.push(share <= 0.03 || share > 0.55); // blanc, ou trait du pli et bords noirs
  }
  const gap = Math.max(3, Math.floor(width * 0.008));
  const blocks = [];
  let start = null;
  let run = 0;
  for (let x = 0; x <= width; x++) {
    if (x === width || empty[x]) {
      run++;
      if (start !== null && (run >= gap || x === width)) { blocks.push([start / width, (x - run + 1) / width]); start = null; }
    } else {
      start ??= x;
      run = 0;
    }
  }
  const columns = blocks.filter(([a, b]) => b - a >= 0.12);
  // Le milieu de la plus large bande la moins encrée : les lignes plus longues que les autres
  // ne sont pas rognées, et la colonne voisine n'est pas entamée.
  const cut = (from, to) => {
    const slice = shares.slice(Math.round(from * width), Math.round(to * width));
    const least = Math.min(...slice);
    let best = [0, 0];
    for (let i = 0, run = 0; i < slice.length; i++) {
      run = slice[i] <= least + 0.002 ? run + 1 : 0;
      if (run > best[1] - best[0]) best = [i + 1 - run, i + 1];
    }
    return from + (best[0] + best[1]) / 2 / width;
  };
  // Blanc étroit entre deux colonnes : on coupe en son milieu (les scans penchent un peu).
  const cuts = columns.slice(1).map(([from], i) => {
    const to = columns[i][1];
    return from - to < 0.04 ? (to + from) / 2 : cut(to, from);
  });
  // Après la dernière colonne : on suit les lignes qui dépassent, sans aller jusqu'aux bords du scan.
  const end = (to) => {
    let last = Math.round(to * width);
    for (let x = last; x < width && x - last <= width * 0.015; x++) if (shares[x] > 0.002) last = x;
    return Math.min(1, last / width + 0.012);
  };
  return columns.map(([from, to], i) => [i ? cuts[i - 1] : Math.max(0, from - 0.015), i < cuts.length ? cuts[i] : end(to)]);
}

// Texte reconnu : [haut, hauteur, [[mot, gauche, largeur]]]. Les lignes qui enjambent une séparation
// sont coupées, puis rangées colonne par colonne. Un titre à cheval sur le tout reste à sa place.
export function orderLines(lines) {
  const cuts = gutters(lines.flatMap(([top, height, words]) => words.map(([, left, width]) => ({ left, width, top, height }))));
  if (!cuts.length) return lines;
  const out = [];
  let columns = cuts.map(() => []).concat([[]]);
  const flush = () => { out.push(...columns.flat()); columns = columns.map(() => []); };
  for (const [top, height, words] of [...lines].sort((a, b) => a[0] - b[0])) {
    if (words.some(([, left, width]) => cuts.some((x) => left < x && left + width > x))) {
      flush();
      out.push([top, height, words]);
      continue;
    }
    columns.forEach((column, i) => {
      const own = words.filter(([, left, width]) => columnOf({ left, width }, cuts) === i);
      if (own.length) column.push([top, height, own]);
    });
  }
  flush();
  return out;
}
