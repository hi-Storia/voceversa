// Analisi dei livelli di registrazione (modulo puro): pause volute contro
// problemi del microfono, silenzi ai bordi, proposta di taglio.
import { test, expect } from '@playwright/test';
import { classifyLevel, analyzeTake, trimProposal, KEEP_BEFORE, KEEP_AFTER } from '../custom/studio/levels.js';
import { speech, variant } from './voice-fixtures.mjs';

const STEP = 0.05;
const run = (seq, state = { hadSpeech: false, hadSignal: false }) => { const h = []; let r; for (const v of seq) { h.push(v); r = classifyLevel(h, STEP, state); } return { r, state }; };
const speechLike = (n, peak) => Array.from({ length: n }, (_, i) => (i % 6 < 3 ? peak : peak / 8)); // sillabe e piccole pause
const steady = (n, v) => Array.from({ length: n }, () => v);

test('livello: voce buona, voce bassa, picchi', () => {
  expect(run(speechLike(40, 0.4)).r.kind).toBe('ok');
  expect(run(speechLike(40, 0.015)).r.kind).toBe('low');
  const h = speechLike(40, 0.4);
  expect(classifyLevel(h, STEP, { hadSpeech: true, hadSignal: true }, true).kind).toBe('hot');
});

test('livello: una pausa dopo aver parlato non è un allarme', () => {
  const { state } = run(speechLike(60, 0.4));
  expect(run(steady(80, 0.004), state).r.kind).toBe('pause'); // solo rumore di fondo costante
  expect(run(steady(80, 0), state).r.kind).toBe('pause'); // silenzio digitale (riduzione del rumore del browser)
});

test('livello: nessun segnale dall\'inizio è un problema del microfono, ma non subito', () => {
  expect(run(steady(20, 0)).r.kind).toBe('waiting'); // 1 s: ancora presto
  expect(run(steady(70, 0)).r.kind).toBe('nosignal'); // 3,5 s
  expect(run(steady(70, 0.005)).r.kind).toBe('waiting'); // rumore costante: il microfono funziona, non si parla ancora
});

test('silenzi ai bordi: misurati sul parlato con rumore di fondo e proposta di taglio', () => {
  const v = variant('mattina-a', { padStart: 1.5, padEnd: 2.0, noiseDb: -62 });
  const base = analyzeTake([speech('mattina-a').x], v.rate);
  const an = analyzeTake([v.x], v.rate);
  expect(an.empty).toBe(false);
  expect(an.lead).toBeCloseTo(base.lead + 1.5, 1);
  expect(an.trail).toBeCloseTo(base.trail + 2.0, 1);
  expect(an.floorDb).toBeLessThan(-55);
  const tp = trimProposal(an);
  expect(tp.trimIn).toBeCloseTo(an.lead - KEEP_BEFORE, 2);
  expect(tp.trimOut).toBeCloseTo(an.trail - KEEP_AFTER, 2);
});

test('silenzi ai bordi: un clic isolato non è l\'inizio della voce; nessuna proposta per silenzi brevi', () => {
  const v = variant('mattina-b', { padStart: 1.2, noiseDb: -65 });
  const at = Math.round(0.3 * v.rate);
  for (let i = 0; i < 40; i++) v.x[at + i] = 0.6 * (i % 2 ? 1 : -1); // clic di < 1 ms
  const an = analyzeTake([v.x], v.rate);
  expect(an.lead).toBeGreaterThan(1.1);
  const short = analyzeTake([variant('mattina-b', { padStart: 0.3, padEnd: 0.3, noiseDb: -65 }).x], v.rate);
  expect(trimProposal({ ...short, lead: 0.4, trail: 0.5 })).toBeNull();
});

test('registrazione vuota: solo rumore molto basso', () => {
  const rate = 48000, x = new Float32Array(rate * 3);
  for (let i = 0; i < x.length; i++) x[i] = (Math.random() * 2 - 1) * 0.0005;
  const an = analyzeTake([x], rate);
  expect(an.empty).toBe(true);
  expect(trimProposal(an)).toBeNull();
});
