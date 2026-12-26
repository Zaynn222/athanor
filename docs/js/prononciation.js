// Prépare une phrase pour la voix : abréviations, chiffres romains, symboles et mots difficiles.

// Mots que le moteur dit mal (seulement pour les voix d'Athanor).
const BUILT_IN = [['athanor', 'atanor'], ['Jupiter', 'Jupitèr'], ['rubedo', 'rubédo'], ['nigredo', 'nigrédo'], ['albedo', 'albédo']];

const SIGNS = {
  '☉': 'Soleil', '☽': 'Lune', '☾': 'Lune', '☿': 'Mercure', '♀': 'Vénus', '♂': 'Mars', '♃': 'Jupiter', '♄': 'Saturne', '♁': 'antimoine',
  '🜂': 'feu', '🜄': 'eau', '🜁': 'air', '🜃': 'terre', '△': 'feu', '▽': 'eau', '&': 'et',
};

const SHORT = [
  [/\bav\.\s*J\.-?\s*C\./g, 'avant Jésus-Christ'], [/\bap\.\s*J\.-?\s*C\./g, 'après Jésus-Christ'],
  [/\bpp\.\s*(?=\d)/g, 'pages '], [/\bp\.\s*(?=\d)/g, 'page '], [/\bcf\.\s*/gi, 'voir '],
  [/\bMM\.(?=\s+\p{Lu})/gu, 'messieurs'], [/\bM\.(?=\s+\p{Lu})/gu, 'monsieur'], [/\bMme\b/g, 'madame'], [/\bMlle\b/g, 'mademoiselle'],
  [/\bDr\b\.?/g, 'docteur'], [/\bSte\b(?=[\s-]\p{Lu})/gu, 'sainte'], [/\bSt\b\.?(?=[\s-]\p{Lu})/gu, 'saint'],
  [/\bchap\.\s*/gi, 'chapitre '], [/\bvol\.\s*(?=[\dIVX])/gi, 'volume '], [/\bfig\.\s*(?=\d)/gi, 'figure '],
  [/\btrad\.\s*/g, 'traduction '], [/\béd\.\s*/g, 'édition '], [/\bibid\.?/gi, 'ibidem'], [/\bn[°º]\s*/gi, 'numéro '],
  [/\betc\.(?=\s+\p{Ll}|\s*[,;:)])/gu, 'et cetera'], [/\betc\b/g, 'et cetera'],
];

const UNITS = ['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

export function cardinal(n) { // de 1 à 100
  if (n === 100) return 'cent';
  if (n < 20) return UNITS[n];
  const ten = Math.floor(n / 10);
  const rest = ten === 7 || ten === 9 ? (n % 10) + 10 : n % 10;
  if (!rest) return TENS[ten] + (ten === 8 ? 's' : '');
  return `${TENS[ten]}${(rest === 1 || rest === 11) && ten < 8 ? ' et ' : '-'}${UNITS[rest]}`;
}

export function ordinal(n, feminine = false) {
  if (n === 1) return feminine ? 'première' : 'premier';
  let word = cardinal(n).replace(/quatre-vingts$/, 'quatre-vingt');
  word = word.replace(/cinq$/, 'cinqu').replace(/neuf$/, 'neuv').replace(/e$/, '');
  return `${word}ième`;
}

export function fromRoman(text) {
  const values = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  if (!/^(C|XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(text) || !text) return 0;
  let total = 0;
  for (let i = 0; i < text.length; i++) total += values[text[i]] < values[text[i + 1]] ? -values[text[i]] : values[text[i]];
  return total;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const whole = (word) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'giu');

export function prepare(sentence, { own = [], builtIn = true } = {}) {
  let text = sentence.normalize('NFC');
  for (const [pattern, spoken] of SHORT) text = text.replace(pattern, spoken);
  // « XIVe siècle », « 2ème », « 1re » : l'ordinal en toutes lettres.
  text = text.replace(/(?<![\p{L}\p{N}])([IVXLC]+|\d{1,2})\s?(ers?|res?|ère|èmes?|emes?|es?|ᵉ)(?![\p{L}\p{N}])/gu, (all, number, ending) => {
    const n = /\d/.test(number) ? Number(number) : fromRoman(number);
    if (!n || n > 100) return all;
    // « Ce », « Le », « De » commencent comme des chiffres romains : un nombre romain seul suivi de « e » doit en être un vrai.
    if (!/\d/.test(number) && number.length === 1 && !'IVX'.includes(number)) return all;
    return ordinal(n, /^(re|res|ère)$/.test(ending)) + (ending.endsWith('s') && n > 1 ? 's' : '');
  });
  // « chapitre IV », « Louis XIV ».
  text = text.replace(/(?<![\p{L}])(chapitre|livre|tome|partie|volume|planche|figure|emblème|article|Louis|Henri|Charles|Jean|Philippe|François)\s+([IVXLC]+)(?![\p{L}\p{N}])/giu, (all, before, roman) => {
    const n = fromRoman(roman);
    return n ? `${before} ${cardinal(n)}` : all;
  });
  text = text.replace(/[☉☽☾☿♀♂♃♄♁🜁🜂🜃🜄△▽&]\uFE0E?/gu, (sign) => ` ${SIGNS[sign.replace('\uFE0E', '')]} `);
  for (const [word, spoken] of own) if (word && spoken) text = text.replace(whole(word), () => spoken);
  if (builtIn) for (const [word, spoken] of BUILT_IN) text = text.replace(whole(word), spoken);
  // Les citations sont détachées par une courte pause.
  text = text.replace(/\s*[«“]\s*/g, ', ').replace(/\s*[»”]\s*/g, ', ').replace(/\s+[—–]\s+/g, ', ');
  return text.replace(/\s+/g, ' ').replace(/([.,;:!?…])(?:\s*,)+/g, '$1').replace(/\s+([,.…])/g, '$1').replace(/^[\s,;]+|[\s,]+$/g, '').trim();
}
