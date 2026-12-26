# Athanor

Lecteur de grands PDF, hors connexion, pour tablette et téléphone Android.
Rubans, surlignages, notes, étiquettes, sauvegarde, recherche, sommaire,
carnet, modes sépia et nuit, recadrage des marges, dessin au doigt,
cabinet des gravures, export des notes en document Word,
recherche dans tous les livres, liens entre passages, carnet général et glossaire, lecture à voix haute et reconnaissance du texte des
pages scannées (sur l'appareil, avec Tesseract).
Habillage « vieux traité » : trois ambiances et frontispice tiré d'*Atalanta fugiens*
(Michael Maier, 1618, numérisation e-rara.ch, domaine public).
Les 50 emblèmes avec leurs devises traduites, une gravure du jour et un emblème au choix par livre.
Voix femme et homme intégrées (Piper UPMC, CC BY-SA 4.0), lecture du texte seul (numéros, titres répétés et notes sautés), pages à lire et dictionnaire de prononciation.
Un toucher au milieu de la page : plein écran. Page entière ou pleine largeur, pauses de la voix réglables.
Sur PC : page entière, deux pages côte à côte, clavier, molette, glisser-déposer. Envoi des notes d'un appareil à l'autre.
Planète du jour, sceau de cire sur les livres achevés, crépitement du fourneau (calculé par l'appareil).
Les livres et les repères restent sur l'appareil.

- `docs/` : l'application, à publier telle quelle (GitHub Pages, dossier `/docs`)
- `tools/build-sw.py` : à relancer après tout changement dans `docs/`
- `tests/e2e.js`, `tests/annotations.js`, `tests/reading.js`, `tests/create.js`, `tests/connect.js`, `tests/voice.js` (après `python3 tests/make-scan.py $FILES`) : essais de bout en bout (voir l'en-tête de `e2e.js`)
