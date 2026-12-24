"""Génère docs/sw.js : la liste des fichiers gardés pour l'usage hors connexion."""
import hashlib, json, pathlib

root = pathlib.Path(__file__).resolve().parent.parent / 'docs'
files = sorted(p for p in root.rglob('*') if p.is_file() and p.name not in ('sw.js', '.nojekyll') and 'LICENSE' not in p.name)
digest = hashlib.sha256()
for p in files:
    digest.update(p.relative_to(root).as_posix().encode())
    digest.update(p.read_bytes())
assets = ['./'] + [p.relative_to(root).as_posix() for p in files]
(root / 'sw.js').write_text(f"""// Fichier généré par tools/build-sw.py : ne pas modifier à la main.
const CACHE = 'athanor-{digest.hexdigest()[:12]}';
const ASSETS = {json.dumps(assets)};

self.addEventListener('install', (event) => {{
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, {{ cache: 'reload' }})))));
}});

self.addEventListener('activate', (event) => {{
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('athanor-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
}});

self.addEventListener('fetch', (event) => {{
  if (event.request.method !== 'GET') return;
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(event.request, {{ ignoreSearch: true }}))
    .then((hit) => hit || fetch(event.request)));
}});
""")
print(len(assets), 'fichiers')
