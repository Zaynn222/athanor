// Le feu du fourneau : un crépitement calculé par l'appareil, sans enregistrement.
import { $ } from './dom.js';

const VOLUME = 0.55;

export function createFurnace() {
  let wanted = localStorage.getItem('fire') === '1';
  let context = null;
  let master = null;
  let noise = null;
  let timer = null;
  let ducked = false;
  let next = 0;

  const level = () => (ducked ? VOLUME * 0.25 : VOLUME);

  // Une étincelle : un très court éclat de bruit, plus ou moins aigu et fort.
  function crack(at, strength) {
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    const length = 0.004 + Math.random() * 0.03;
    source.buffer = noise;
    filter.type = 'bandpass';
    filter.frequency.value = 700 + Math.random() * 3800;
    filter.Q.value = 0.8 + Math.random() * 2;
    gain.gain.setValueAtTime(strength, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    source.connect(filter).connect(gain).connect(master);
    source.start(at, Math.random() * 1.5, length + 0.01);
  }

  function sparks() {
    next = Math.max(next, context.currentTime);
    while (next < context.currentTime + 0.5) {
      const burst = Math.random() < 0.08 ? 3 + Math.floor(Math.random() * 5) : 1;
      for (let i = 0; i < burst; i++) crack(next + i * 0.018, Math.random() ** 3 * 0.9 + 0.03);
      next += 0.03 + Math.random() ** 2 * 0.35;
    }
  }

  function build() {
    context = new AudioContext();
    master = context.createGain();
    master.gain.value = 0;
    master.connect(context.destination);
    // Deux secondes de bruit, qui servent aux étincelles et au souffle grave du foyer.
    noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const rumble = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
    const white = noise.getChannelData(0);
    const deep = rumble.getChannelData(0);
    let last = 0;
    for (let i = 0; i < white.length; i++) {
      white[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * white[i]) / 1.02;
      deep[i] = last * 3.5;
    }
    const breath = context.createBufferSource();
    const low = context.createBiquadFilter();
    const soft = context.createGain();
    breath.buffer = rumble;
    breath.loop = true;
    low.type = 'lowpass';
    low.frequency.value = 500;
    soft.gain.value = 0.35;
    breath.connect(low).connect(soft).connect(master);
    breath.start();
  }

  function draw() {
    $('furnace').classList.toggle('lit', wanted);
    $('furnace').setAttribute('aria-pressed', String(wanted));
    $('fireToggle').checked = wanted;
  }

  function burn() {
    const on = wanted && document.visibilityState === 'visible';
    if (!on) {
      clearInterval(timer);
      timer = null;
      context?.suspend();
      return;
    }
    if (!context) build();
    context.resume();
    master.gain.setTargetAtTime(level(), context.currentTime, 0.4);
    if (!timer) { sparks(); timer = setInterval(sparks, 200); }
  }

  function set(on) {
    wanted = on;
    localStorage.setItem('fire', on ? '1' : '0');
    draw();
    burn();
  }

  $('furnace').onclick = () => set(!wanted);
  $('fireToggle').onchange = () => set($('fireToggle').checked);
  document.addEventListener('visibilitychange', () => { if (context) burn(); });
  // Le navigateur n'autorise le son qu'après un premier toucher.
  document.addEventListener('pointerup', () => { if (wanted && !context) burn(); });
  draw();

  return {
    // La voix parle : le feu baisse.
    duck(on) {
      ducked = on;
      if (context && wanted) master.gain.setTargetAtTime(level(), context.currentTime, 0.2);
    },
  };
}
