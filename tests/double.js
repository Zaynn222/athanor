// Double page : la voix lit toute la page de gauche, puis toute la page de droite.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const FILES = process.env.FILES, SHOTS = process.env.SHOTS || FILES, URL_ = 'http://localhost:8765/';
let failures = 0;
const check = (ok, label, extra = '') => { if (!ok) failures++; console.log(`${ok ? 'ok ' : 'KO '} ${label} ${extra}`); };
const LEFT = ['Le premier feu est doux et lent.', 'Il chauffe la matière sans la brûler.', 'L’artiste veille toute la nuit auprès du four.', 'Au matin la couleur noire apparaît dans le vase.'];
const RIGHT = ['Le second feu est plus vif.', 'Il blanchit la pierre et chasse toute humidité.', 'Alors le sage se réjouit beaucoup.', 'La blancheur annonce enfin la fin du grand travail.'];
const plain = (t) => t.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}]+/gu, ' ').trim();

// Un PDF à texte dont les lignes sont écrites en alternant gauche et droite, comme le font certains scanners.
async function makeText(file) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const cutIn = (s) => { const w = s.join(' ').split(' '); const out = []; while (w.length) out.push(w.splice(0, 7).join(' ')); return out; };
  const a = cutIn(LEFT), b = cutIn(RIGHT);
  const rows = a.map((t, i) => `<p style="left:18mm;top:${30 + i * 12}mm">${t}</p><p style="left:165mm;top:${32 + i * 12}mm">${b[i] || ''}</p>`).join('');
  await page.setContent(`<style>body{margin:0;font:14pt serif}p{position:absolute;margin:0;white-space:nowrap}</style>${rows}<p style="left:65mm;top:190mm">24</p><p style="left:220mm;top:190mm">25</p>`);
  await page.pdf({ path: file, width: '297mm', height: '210mm', printBackground: true });
  await browser.close();
}

async function listen(file, label, scanned) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'athanor-'));
  const context = await chromium.launchPersistentContext(dir, { viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });
  await context.addInitScript(() => {
    localStorage.setItem('lecture', '{"voice":"appareil"}');
    const spoken = []; let current = null;
    const voice = { name: 'Français', voiceURI: 'fr', lang: 'fr-FR', localService: true };
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => [voice], addEventListener() {}, speak(u) { current = u; spoken.push(u.text); }, cancel() { current = null; } } });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } set voice(v) {} };
    window.__spoken = spoken;
    window.__finish = () => { const u = current; current = null; u?.onend?.(); return Boolean(u); };
  });
  const page = context.pages()[0];
  page.setDefaultTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_);
  await page.waitForSelector('#splash', { state: 'hidden' });
  await page.setInputFiles('#file', file);
  await page.waitForSelector('#holder canvas'); await page.waitForSelector('#busy', { state: 'hidden' });
  if (scanned) {
    await page.click('#scanPage');
    await page.waitForSelector('.textLayer span', { state: 'attached' });
    await page.waitForSelector('#scanBanner', { state: 'hidden' });
  }
  await page.waitForTimeout(500);
  await page.click('#listenButton');
  for (let quiet = 0; quiet < 6;) {
    await page.waitForTimeout(250);
    quiet = await page.evaluate(() => window.__finish()) ? 0 : quiet + 1;
  }
  const spoken = await page.evaluate(() => window.__spoken);
  const expected = [...LEFT, ...RIGHT].map(plain);
  check(JSON.stringify(spoken.map(plain)) === JSON.stringify(expected), label, JSON.stringify(spoken) );
  check(errors.length === 0, 'aucune erreur', errors.slice(0, 3).join(' | '));
  await context.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  execFileSync('python3', ['-I', path.join(__dirname, 'double-page.py'), FILES]);
  await makeText(path.join(FILES, 'double-texte.pdf'));
  await listen(path.join(FILES, 'double-texte.pdf'), 'double page à texte : gauche puis droite', false);
  await listen(path.join(FILES, 'double-scan.pdf'), 'double page scannée : gauche puis droite', true);
  console.log(failures ? `\n${failures} échec(s)` : '\nTout est passé');
  process.exit(failures ? 1 : 0);
})();
