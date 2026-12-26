"""Génère docs/sw.js : la liste des fichiers gardés pour l'usage hors connexion."""
import hashlib, json, pathlib

root = pathlib.Path(__file__).resolve().parent.parent / 'docs'
files = sorted(p for p in root.rglob('*') if p.is_file() and p.name not in ('sw.js', '.nojekyll') and 'LICENSE' not in p.name)
# Les voix (lourdes) sont téléchargées à la demande par l'application, pas à l'installation.
files = [p for p in files if p.parent != root / 'vendor' / 'voix']
digest = hashlib.sha256()
for p in files:
    digest.update(p.relative_to(root).as_posix().encode())
    digest.update(p.read_bytes())
is_emblem = lambda p: p.parent == root / 'img' / 'emblemes'
assets = ['./'] + [p.relative_to(root).as_posix() for p in files if not is_emblem(p)]
emblems = [p.relative_to(root).as_posix() for p in files if is_emblem(p)]
fingerprint = hashlib.sha256()
for p in files:
    if is_emblem(p):
        fingerprint.update(p.name.encode())
        fingerprint.update(p.read_bytes())
(root / 'sw.js').write_text(f"""// Fichier généré par tools/build-sw.py : ne pas modifier à la main.
const CACHE = 'athanor-{digest.hexdigest()[:12]}';
const ASSETS = {json.dumps(assets)};
const PICTURES = 'gravures-{fingerprint.hexdigest()[:12]}'; // change seulement si les gravures changent
const EMBLEMS = {json.dumps(emblems)};

async function keepPictures() {{
  const cache = await caches.open(PICTURES);
  const have = new Set((await cache.keys()).map((request) => request.url));
  await cache.addAll(EMBLEMS.filter((url) => !have.has(new URL(url, self.location).href)));
}}

self.addEventListener('install', (event) => {{
  event.waitUntil(Promise.all([
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, {{ cache: 'reload' }})))),
    keepPictures(),
  ]));
}});

self.addEventListener('activate', (event) => {{
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('athanor-') && k !== CACHE) || (k.startsWith('gravures-') && k !== PICTURES)).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
}});

// En-têtes qui autorisent le calcul sur plusieurs cœurs (la voix en a besoin). Tout vient de la même adresse.
function isolated(response) {{
  if (!response || !response.ok || response.type === 'opaque') return response;
  const headers = new Headers(response.headers);
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(response.body, {{ status: response.status, statusText: response.statusText, headers }});
}}

self.addEventListener('fetch', (event) => {{
  if (event.request.method !== 'GET') return;
  const url = event.request.url;
  event.respondWith(caches.open(url.includes('/vendor/voix/') ? 'voix-1' : url.includes('/img/emblemes/') ? PICTURES : CACHE)
    .then((cache) => cache.match(event.request, {{ ignoreSearch: true }}))
    .then((hit) => hit || fetch(event.request))
    .then(isolated));
}});
""")
print(len(assets), 'fichiers')
