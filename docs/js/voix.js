// Les voix d'Athanor : téléchargées une fois, puis utilisées sans internet.
const STORE = 'voix-1'; // le même nom que dans le service worker
const FILES = [ // nom et taille approximative, pour l'avancement
  ['fr.onnx', 76_700_000], ['piper_phonemize.data', 18_100_000], ['ort-wasm-simd-threaded.wasm', 14_900_000],
  ['piper_phonemize.wasm', 640_000], ['piper_phonemize.js', 121_000], ['ort.wasm.min.mjs', 54_000],
  ['ort-wasm-simd-threaded.mjs', 25_000], ['fr.json', 5_000],
];
export const SIZE_MB = Math.round(FILES.reduce((n, [, size]) => n + size, 0) / 1e6);
export const SPEAKERS = { femme: 0, homme: 1 };
const address = (name) => new URL(`vendor/voix/${name}`, document.baseURI).href;

export async function downloaded() {
  if (!window.caches) return false;
  const cache = await caches.open(STORE);
  for (const [name] of FILES) if (!await cache.match(address(name))) return false;
  return true;
}

// onProgress(pourcentage). Les fichiers déjà là ne sont pas repris : un téléchargement coupé continue.
export async function download(onProgress) {
  navigator.storage?.persist?.();
  const cache = await caches.open(STORE);
  const total = FILES.reduce((n, [, size]) => n + size, 0);
  let done = 0;
  for (const [name, size] of FILES) {
    if (!await cache.match(address(name))) {
      const response = await fetch(address(name), { cache: 'no-store' });
      if (!response.ok) throw new Error(`${name} : ${response.status}`);
      const parts = [];
      let got = 0;
      for (const reader = response.body.getReader(); ;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        parts.push(value);
        got += value.length;
        onProgress(Math.min(99, Math.round(((done + Math.min(got, size)) / total) * 100)));
      }
      await cache.put(address(name), new Response(new Blob(parts), { headers: { 'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream' } }));
    }
    done += size;
  }
  onProgress(100);
}

let worker = null;
let next = 0;
const waiting = new Map();

function engine() {
  if (worker) return worker;
  worker = new Worker('js/voix-worker.js');
  worker.onmessage = ({ data }) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) job?.reject(new Error(data.error));
    else job?.resolve(wav(data.samples, data.rate, job.pause));
  };
  worker.onerror = (event) => {
    for (const job of waiting.values()) job.reject(new Error(event.message || 'voix'));
    waiting.clear();
    release();
  };
  return worker;
}

export function synthesize(text, sid, pause = 0) {
  const id = ++next;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, pause });
    engine().postMessage({ id, text, sid });
  });
}

// Rend la mémoire quand la lecture s'arrête.
export function release() {
  worker?.terminate();
  worker = null;
  for (const job of waiting.values()) job.reject(new Error('arrêt'));
  waiting.clear();
}

function wav(voiced, rate, pause = 0) {
  const samples = new Float32Array(voiced.length + Math.round(pause * rate));
  samples.set(voiced);
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  const gain = Math.min(4, 0.9 / (peak || 1));
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const words = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  words(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); words(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  words(36, 'data'); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i] * gain)) * 32767, true);
  return new Blob([view], { type: 'audio/wav' });
}
