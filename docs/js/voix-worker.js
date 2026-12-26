// Fabrique la voix hors de la page, pour que la lecture ne fige rien.
importScripts('../vendor/voix/piper_phonemize.js');

const base = new URL('../vendor/voix/', self.location).href;
let starting = null;

async function start() {
  const ort = await import('../vendor/voix/ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths = base;
  // Plusieurs cœurs quand le navigateur le permet (page « isolée » par le service worker).
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const config = await (await fetch(`${base}fr.json`)).json();
  const session = await ort.InferenceSession.create(`${base}fr.onnx`, { executionProviders: ['wasm'] });
  const lines = [];
  const speller = await createPiperPhonemize({ print: (line) => lines.push(line), printErr: (line) => console.warn(line), locateFile: (file) => base + file });
  return { ort, config, session, lines, speller };
}

async function synthesize(text, sid) {
  starting ??= start().catch((error) => { starting = null; throw error; });
  const { ort, config, session, lines, speller } = await starting;
  lines.length = 0;
  speller.callMain(['-l', config.espeak.voice, '--input', JSON.stringify([{ text }]), '--espeak_data', '/espeak-ng-data']);
  const ids = lines.flatMap((line) => { try { return JSON.parse(line).phoneme_ids || []; } catch { return []; } });
  if (!ids.length) return { samples: new Float32Array(0), rate: config.audio.sample_rate };
  const whole = (values) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [values.length]);
  const result = await session.run({
    input: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
    input_lengths: whole([ids.length]),
    // Variation, lenteur, régularité : réglés pour que les fins de mots ne soient pas avalées.
    scales: new ort.Tensor('float32', Float32Array.of(0.55, 1.12, 0.6), [3]),
    sid: whole([sid]),
  });
  return { samples: new Float32Array(result.output.data), rate: config.audio.sample_rate };
}

let queue = Promise.resolve();
self.onmessage = ({ data: { id, text, sid } }) => {
  queue = queue.then(async () => {
    try {
      const { samples, rate } = await synthesize(text, sid);
      self.postMessage({ id, samples, rate }, [samples.buffer]);
    } catch (error) {
      self.postMessage({ id, error: String(error?.message || error) });
    }
  });
};
