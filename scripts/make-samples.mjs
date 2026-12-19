#!/usr/bin/env node
// Genera la piccola biblioteca di campioni di Hi-Storia Studio.
//
// I suoni sono SINTETICI e ORIGINALI: prodotti da questo script con semplici
// tecniche di sintesi (rumore filtrato, oscillatori, inviluppi), senza usare
// registrazioni di terzi. Sono rilasciati in pubblico dominio (CC0 1.0).
// L'uscita è deterministica (generatore pseudocasuale con seme fisso).
//
//   node scripts/make-samples.mjs   →   custom/studio/samples/*.wav + catalog.json
import fs from 'node:fs';
import path from 'node:path';

const SR = 22050;
const OUT = path.resolve('custom/studio/samples');
fs.mkdirSync(OUT, { recursive: true });

function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Filtro biquadratico (RBJ). */
function biquad(type, f, q) {
  const w = 2 * Math.PI * f / SR, c = Math.cos(w), s = Math.sin(w), a = s / (2 * q);
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
  else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  else { b0 = a; b1 = 0; b2 = -a; } // passa banda
  const a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const fn = x => { const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  fn.set = (nf) => { const g = biquad(type, nf, q); return g; };
  return fn;
}
const buf = sec => new Float32Array(Math.round(sec * SR));
function normalize(x, peak) {
  let m = 0; for (const v of x) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / m;
  return x;
}
/** Rende un ambiente ripetibile senza scatti: dissolvenza incrociata coda→testa. */
function makeLoop(x, fade) {
  const n = Math.round(fade * SR), out = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) { const g = i / n; out[i] = out[i] * g + x[x.length - n + i] * (1 - g); }
  return out;
}
function fadeEdges(x, a, r) {
  const na = Math.round(a * SR), nr = Math.round(r * SR);
  for (let i = 0; i < na && i < x.length; i++) x[i] *= i / na;
  for (let i = 0; i < nr && i < x.length; i++) x[x.length - 1 - i] *= i / nr;
  return x;
}
function wav(x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
  return b;
}

// ---- Passi sul selciato -------------------------------------------------
function passi() {
  const r = rng(11), x = buf(3.0);
  const steps = [0.15, 0.72, 1.27, 1.84, 2.38];
  steps.forEach((t0, k) => {
    const lp = biquad('lp', 1800 + r() * 500, 0.7), bp = biquad('bp', 3200, 2.5);
    const start = Math.round((t0 + (r() - 0.5) * 0.03) * SR), heel = 0.09, toe = 0.07;
    const amp = k % 2 ? 0.85 : 1;
    for (let i = 0; i < 0.32 * SR; i++) {
      const t = i / SR, n = r() * 2 - 1;
      const envHeel = Math.exp(-t / 0.018) * (t < heel ? 1 : 0.15);
      const envToe = t > toe ? Math.exp(-(t - toe) / 0.03) * 0.7 : 0;
      const thump = Math.sin(2 * Math.PI * (75 - t * 60) * t) * Math.exp(-t / 0.025) * 0.8;
      const crunch = (r() < 0.012 ? (r() * 2 - 1) : 0) * Math.exp(-t / 0.08) * 0.9;
      const v = lp(n) * (envHeel + envToe) + thump + bp(crunch * 3);
      if (start + i < x.length) x[start + i] += v * amp;
    }
  });
  return normalize(fadeEdges(x, 0.005, 0.05), 0.7);
}

// ---- Porta che si apre e si chiude ----------------------------------------
function porta() {
  const r = rng(23), x = buf(2.6);
  const res = [biquad('bp', 900, 6), biquad('bp', 1700, 8), biquad('bp', 2600, 9)];
  let phase = 0;
  for (let i = 0; i < 1.35 * SR; i++) {
    const t = i / SR;
    const f = 95 + 60 * Math.sin(2 * Math.PI * 0.9 * t) + 25 * Math.sin(2 * Math.PI * 3.1 * t) + (r() - 0.5) * 6;
    phase += f / SR;
    const pulse = (phase % 1) < 0.08 ? 1 : 0; // attrito "a scatti" del cardine
    const env = Math.sin(Math.PI * Math.min(1, t / 1.35)) ** 0.6;
    x[i] += (res[0](pulse) + res[1](pulse) * 0.7 + res[2](pulse) * 0.4) * env * 0.9;
  }
  const slam = Math.round(1.55 * SR), lp = biquad('lp', 900, 0.8);
  for (let i = 0; i < 0.9 * SR && slam + i < x.length; i++) {
    const t = i / SR;
    const body = Math.sin(2 * Math.PI * 68 * t) * Math.exp(-t / 0.12) * 1.2 + Math.sin(2 * Math.PI * 131 * t) * Math.exp(-t / 0.07) * 0.5;
    const knock = lp(r() * 2 - 1) * Math.exp(-t / 0.03) * 1.6;
    const rattle = (r() * 2 - 1) * Math.exp(-t / 0.18) * 0.08 * (Math.sin(2 * Math.PI * 23 * t) > 0 ? 1 : 0.3);
    x[slam + i] += body + knock + rattle;
  }
  return normalize(fadeEdges(x, 0.01, 0.2), 0.75);
}

// ---- Campana ------------------------------------------------------------
function campana() {
  const x = buf(7.0), f0 = 196;
  const partials = [[0.5, 0.35, 5.5], [1, 1, 4.2], [1.183, 0.45, 3.0], [1.506, 0.55, 2.6], [2, 0.5, 2.2],
    [2.514, 0.25, 1.6], [2.662, 0.3, 1.4], [3.011, 0.2, 1.1], [4.166, 0.12, 0.8], [5.433, 0.07, 0.5]];
  const strike = (t0, a) => {
    const s0 = Math.round(t0 * SR);
    for (let i = 0; s0 + i < x.length; i++) {
      const t = i / SR; let v = 0;
      for (const [ratio, g, d] of partials) v += g * Math.sin(2 * Math.PI * f0 * ratio * t + ratio) * Math.exp(-t / d);
      v *= Math.min(1, t / 0.002) * (1 + 0.04 * Math.sin(2 * Math.PI * 2.3 * t));
      x[s0 + i] += v * a;
    }
  };
  strike(0.02, 1); strike(2.6, 0.8);
  return normalize(fadeEdges(x, 0.002, 0.6), 0.7);
}

// ---- Vento (ambiente, ripetibile) -----------------------------------------
function vento() {
  const r = rng(37), x = buf(12.0 + 1.5);
  let brown = 0, f = 500;
  const gust = t => 0.55 + 0.3 * Math.sin(2 * Math.PI * 0.11 * t) + 0.15 * Math.sin(2 * Math.PI * 0.37 * t + 1);
  let bp = biquad('bp', f, 1.4), hp = biquad('hp', 120, 0.7);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    brown = (brown + (r() * 2 - 1) * 0.08) * 0.995;
    if (i % 256 === 0) { f = 350 + 650 * gust(t); bp = Object.assign(biquad('bp', f, 1.4), {}); }
    x[i] = hp(bp(brown * 4 + (r() * 2 - 1) * 0.05)) * gust(t);
  }
  return normalize(makeLoop(x, 1.5), 0.5);
}

// ---- Piazza (ambiente, ripetibile) ----------------------------------------
function piazza() {
  const r = rng(53), x = buf(12.0 + 1.5);
  const voices = Array.from({ length: 9 }, (_, k) => ({
    f1: 350 + r() * 500, f2: 1100 + r() * 1300, rate: 3 + r() * 3, ph: r() * 6, pan: 0.4 + r() * 0.6,
    on: t => Math.sin(2 * Math.PI * (0.05 + r() * 0.0) * t + k) > -0.2
  }));
  const filt = voices.map(v => [biquad('bp', v.f1, 3), biquad('bp', v.f2, 4)]);
  const hp = biquad('hp', 150, 0.7), lp = biquad('lp', 3500, 0.7);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; let v = 0;
    voices.forEach((vo, k) => {
      const syll = Math.max(0, Math.sin(2 * Math.PI * vo.rate * t + vo.ph + Math.sin(t * 1.7 + k))) ** 1.5;
      const phrase = 0.5 + 0.5 * Math.sin(2 * Math.PI * (0.07 + k * 0.013) * t + k * 2);
      const n = r() * 2 - 1;
      v += (filt[k][0](n) + filt[k][1](n) * 0.6) * syll * phrase * vo.pan;
    });
    v += (r() * 2 - 1) * 0.015;
    x[i] = lp(hp(v));
  }
  // Qualche passo e un'imposta lontana.
  for (const t0 of [1.2, 1.7, 2.2, 6.4, 6.9, 9.3]) {
    const s0 = Math.round(t0 * SR), l = biquad('lp', 1200, 0.7);
    for (let i = 0; i < 0.12 * SR; i++) x[s0 + i] += l(r() * 2 - 1) * Math.exp(-i / SR / 0.02) * 0.25;
  }
  return normalize(makeLoop(x, 1.5), 0.45);
}

// ---- Pioggia (ambiente, ripetibile) ---------------------------------------
function pioggia() {
  const r = rng(71), x = buf(12.0 + 1.5);
  const hp = biquad('hp', 900, 0.6), lp = biquad('lp', 7000, 0.6);
  for (let i = 0; i < x.length; i++) x[i] = lp(hp(r() * 2 - 1)) * 0.18;
  for (let d = 0; d < 2600; d++) {
    const s0 = Math.floor(r() * (x.length - 2000)), f = 1800 + r() * 4200, a = 0.15 + r() * 0.5, dec = 0.003 + r() * 0.01;
    const bp = biquad('bp', f, 6);
    for (let i = 0; i < 0.04 * SR; i++) x[s0 + i] += bp((i < 3 ? 1 : 0) * a * 12) * Math.exp(-i / SR / dec);
  }
  return normalize(makeLoop(x, 1.5), 0.45);
}

const SAMPLES = [
  { id: 'passi-selciato', title: 'Passi sul selciato', category: 'effetto', tags: ['passi', 'camminare', 'strada'], fn: passi, loop: false },
  { id: 'porta-legno', title: 'Porta di legno', category: 'effetto', tags: ['porta', 'cigolio', 'chiusura'], fn: porta, loop: false },
  { id: 'campana', title: 'Campana', category: 'effetto', tags: ['campana', 'rintocco', 'chiesa'], fn: campana, loop: false },
  { id: 'vento', title: 'Vento', category: 'ambiente', tags: ['vento', 'esterno', 'tempesta'], fn: vento, loop: true },
  { id: 'piazza', title: 'Piazza animata', category: 'ambiente', tags: ['piazza', 'voci', 'mercato', 'folla'], fn: piazza, loop: true },
  { id: 'pioggia', title: 'Pioggia', category: 'ambiente', tags: ['pioggia', 'temporale'], fn: pioggia, loop: true }
];

const catalog = {
  format: 2,
  description: 'Biblioteca iniziale di Hi-Storia Studio. Suoni sintetici originali, generati da scripts/make-samples.mjs.',
  samples: []
};
for (const s of SAMPLES) {
  const x = s.fn();
  const file = `${s.id}.wav`;
  fs.writeFileSync(path.join(OUT, file), wav(x));
  catalog.samples.push({
    id: s.id, title: s.title, category: s.category, tags: s.tags, file,
    duration: +(x.length / SR).toFixed(3), loopable: s.loop,
    origin: 'sintetico', nature: 'sintetico', place: null, year: null,
    context: "Suono generato al computer: evoca l'atmosfera, non documenta un luogo o un'epoca.",
    author: 'Hi-Storia (generato da scripts/make-samples.mjs)',
    license: 'CC0-1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
  });
  console.log(`✓ ${file} ${(x.length / SR).toFixed(2)} s`);
}
// Le registrazioni reali (scripts/import-real-samples.mjs) restano nel catalogo.
try {
  const old = JSON.parse(fs.readFileSync(path.join(OUT, 'catalog.json'), 'utf8'));
  catalog.samples.push(...old.samples.filter(x => x.origin !== 'sintetico'));
  if (old.samples.some(x => x.origin !== 'sintetico')) catalog.description = old.description;
} catch (e) { /* primo avvio: nessun catalogo */ }
fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
