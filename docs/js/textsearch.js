// Comparaison de texte sans tenir compte des majuscules, accents, ligatures, « ſ » long ni coupures en fin de ligne.
const SPECIAL = { 'œ': 'oe', 'æ': 'ae', '’': "'", '‘': "'" };

function fold(char) {
  if (char >= ' ' && char <= '~') return char.toLowerCase();
  const plain = char.normalize('NFKD').replace(/\p{M}|\u00AD/gu, '').toLowerCase();
  return SPECIAL[plain] ?? plain;
}

// pieces : [[texte, finDeLigne], …]. « map » redonne l'origine [morceau, position] de chaque caractère.
export function normalize(pieces, withMap = false) {
  let text = '';
  const map = [];
  const push = (char, piece, offset) => { text += char; if (withMap) map.push([piece, offset]); };
  pieces.forEach(([str, endOfLine], piece) => {
    let offset = 0;
    for (const char of str) {
      for (const c of fold(char)) {
        if (/\s/.test(c)) { if (text && !text.endsWith(' ')) push(' ', piece, offset); }
        else push(c, piece, offset);
      }
      offset += char.length;
    }
    if (!endOfLine) return;
    if (/\p{L}-$/u.test(text)) { // mot coupé : on recolle les deux moitiés
      text = text.slice(0, -1);
      map.pop();
    } else if (text && !text.endsWith(' ')) push(' ', piece, Math.max(0, str.length - 1));
  });
  return { text, map };
}

export const foldQuery = (query) => normalize([[query, false]]).text.trim();

export function positions(text, needle) {
  const found = [];
  for (let i = text.indexOf(needle); needle && i >= 0; i = text.indexOf(needle, i + needle.length)) found.push(i);
  return found;
}

// Premier passage trouvé, avec un peu de texte autour, dans son écriture d'origine.
export function extract(pieces, needle) {
  const { text, map } = normalize(pieces, true);
  const found = positions(text, needle);
  const original = pieces.map(([s, eol]) => (eol ? `${s} ` : s));
  const starts = [0];
  for (const s of original) starts.push(starts.at(-1) + s.length);
  const joined = original.join('');
  const at = ([piece, offset]) => starts[piece] + offset;
  const a = at(map[found[0]]);
  const b = at(map[found[0] + needle.length - 1]) + 1;
  return { count: found.length, before: joined.slice(Math.max(0, a - 45), a), match: joined.slice(a, b), after: joined.slice(b, b + 60) };
}
