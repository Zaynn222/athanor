// En-têtes, numéros et mentions à ne pas lire, sur des pages scannées (sans navigateur).
import { skipped, edgeShapes } from '../docs/js/texte-seul.js';
let failures = 0;
const line = (text, top, height = 0.022) => ({ text, top, height, left: 0.12, width: 0.7 });
const body = ['Le premier feu est doux et lent.', 'Il chauffe la matière sans la brûler.', 'L’artiste veille toute la nuit.', 'Au matin la couleur noire apparaît.'];
const page = (head, foot = [], start = 0.2) => [...head, ...body.map((t, i) => line(t, start + i * 0.032)), ...foot];
const check = (label, items, gone, options = {}) => {
  const out = [...skipped(items, { scanned: true, ...options })].map((i) => i.text);
  const ok = JSON.stringify(out.sort()) === JSON.stringify([...gone].sort());
  if (!ok) failures++;
  console.log(`${ok ? 'ok ' : 'KO '} ${label}${ok ? '' : ` : ${JSON.stringify(out)}`}`);
};

check('titre courant avec son numéro', page([line('24 LE TRAITÉ DU FOURNEAU', 0.07)]), ['24 LE TRAITÉ DU FOURNEAU']);
check('titre en capitales, sans pages voisines', page([line('DE LA PIERRE DES SAGES', 0.13)]), ['DE LA PIERRE DES SAGES']);
check('titre puis numéro', page([line('Les douze clefs 57', 0.08)]), ['Les douze clefs 57']);
check('numéro mal reconnu en bas', page([], [line('- l2 -', 0.92)]), ['- l2 -']);
check('mention de numérisation et repère d’imprimeur', page([], [line('B 2', 0.88), line('Digitized by Google', 0.95)]), ['B 2', 'Digitized by Google']);
check('taches et pli', page([line('| .', 0.02), line('~ j', 0.5)]), ['| .', '~ j']);
check('titre répété avec une faute', page([line('La clef des mystéres', 0.1)]), ['La clef des mystéres'],
  { neighbours: [edgeShapes(page([line('La clef des mystères', 0.1)]))] });
check('titre de chapitre gardé', page([line('CHAPITRE IV', 0.15)]), []);
check('grand titre gardé', page([line('DE L’ANTIMOINE', 0.1, 0.04)]), []);
check('première ligne du texte gardée', page([line('Prenez ensuite le vase', 0.108), line('et fermez-le bien, 3', 0.14)], [], 0.172), []);
check('première phrase avec appel de note gardée', page([line('Le feu chauffait doucement. 1', 0.12)]), []);
check('première phrase sans point, appel de note', page([line('comme le dit Hermès, 12', 0.12)]), []);
check('fin de phrase en bas gardée', page([line('Nous le verrons en 1618.', 0.9)], [], 0.772), []);
console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
process.exit(failures ? 1 : 0);
