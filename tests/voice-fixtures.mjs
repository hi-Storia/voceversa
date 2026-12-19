// Fixture per le prove di postproduzione: sintesi vocale italiana locale
// con varianti deterministiche:
// livello diverso, silenzi, rumore costante, ronzio, picchi.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readWav } from './audio-fixtures.mjs';

const DIR = new URL('./fixtures/voce/', import.meta.url);
export const SPEECH = ['mattina-a', 'mattina-b', 'mattina-c', 'porto-a', 'porto-b', 'porto-c', 'porto-d'];

// La copia di sviluppo conserva il corpus storico per i confronti. In un
// clone pubblico non si distribuiscono le voci Windows. Un processo separato
// genera ogni frase una sola volta per worker, senza file o richieste di rete.
const legacy = process.env.VV_TEST_VOICE !== 'espeak' && fs.existsSync(DIR);
const generator = fileURLToPath(new URL('./synthesize-voice.mjs', import.meta.url));
const cache = new Map();
export function speech(name) {
  if (!SPEECH.includes(name)) throw new Error('Voce di prova sconosciuta');
  if (legacy) {
    const w = readWav(fs.readFileSync(new URL(name + '.wav', DIR)));
    return { rate: w.rate, x: Float32Array.from(w.left) };
  }
  if (!cache.has(name)) {
    const pcm = execFileSync(process.execPath, [generator, name], { windowsHide: true });
    const x = new Float32Array(pcm.length / 2);
    for (let i = 0; i < x.length; i++) x[i] = pcm.readInt16LE(2 * i) / 32767;
    cache.set(name, x);
  }
  return { rate: 22050, x: cache.get(name).slice() };
}

function rnd(seed) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; }; }

/** Variante di una registrazione. Tutte le opzioni sono facoltative. */
export function variant(name, { gainDb = 0, padStart = 0, padEnd = 0, noiseDb = null, humDb = null, clip = null } = {}) {
  const { rate, x } = speech(name);
  const a = Math.round(padStart * rate), b = Math.round(padEnd * rate);
  const out = new Float32Array(a + x.length + b);
  const g = Math.pow(10, gainDb / 20);
  for (let i = 0; i < x.length; i++) out[a + i] = x[i] * g;
  if (noiseDb != null) { const r = rnd(11), k = Math.pow(10, noiseDb / 20) * Math.sqrt(3); for (let i = 0; i < out.length; i++) out[i] += r() * k; }
  if (humDb != null) { const k = Math.pow(10, humDb / 20) * Math.SQRT2; for (let i = 0; i < out.length; i++) { const t = i / rate; out[i] += k * (Math.sin(2 * Math.PI * 50 * t) + 0.3 * Math.sin(2 * Math.PI * 100 * t)); } }
  if (clip != null) for (let i = 0; i < out.length; i++) out[i] = Math.max(-clip, Math.min(clip, out[i] * 2.5));
  return { rate, x: out };
}

export function toWav({ rate, x }) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return b;
}
