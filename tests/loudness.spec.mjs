// Verifica della misura di loudness e true peak con segnali di prova
// costruiti secondo EBU Tech 3341 (tolleranza della norma: ±0,1 LU).
import { test, expect } from '@playwright/test';
import { integratedLoudness, truePeakLinear, samplePeakLinear, toDb, kWeighting, normalizationGain, measure } from '../custom/studio/loudness.js';

const sine = (rate, seconds, dbfs, freq = 1000, phase = 0) => {
  const a = Math.pow(10, dbfs / 20), n = Math.round(rate * seconds), x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = a * Math.sin(2 * Math.PI * freq * i / rate + phase);
  return x;
};
const concat = (...parts) => { const n = parts.reduce((s, p) => s + p.length, 0), out = new Float32Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const stereo = x => [x, x];
const R = 48000;

test('filtro K: progetto generico identico ai coefficienti della norma a 48 kHz', () => {
  // Il ramo generico viene esercitato chiedendo 48000.0001 Hz.
  const spec = kWeighting(48000), gen = kWeighting(48000.0001);
  for (let s = 0; s < 2; s++) for (const k of ['a', 'b']) for (let i = 0; i < 3; i++) expect(gen[s][k][i]).toBeCloseTo(spec[s][k][i], 4);
});

test('EBU 3341 caso 1 e 2: sinusoide 1 kHz a −23 e −33 dBFS → −23 e −33 LUFS', () => {
  expect(integratedLoudness(stereo(sine(R, 20, -23)), R).integrated).toBeCloseTo(-23, 1);
  expect(integratedLoudness(stereo(sine(R, 20, -33)), R).integrated).toBeCloseTo(-33, 1);
});

test('EBU 3341 caso 3: −36 / −23 / −36 dBFS (10, 60, 10 s) → −23 LUFS (soglia relativa)', () => {
  const x = concat(sine(R, 10, -36), sine(R, 60, -23), sine(R, 10, -36));
  expect(Math.abs(integratedLoudness(stereo(x), R).integrated + 23)).toBeLessThan(0.1);
});

test('EBU 3341 caso 4: −72 / −36 / −23 / −36 / −72 dBFS → −23 LUFS (soglia assoluta)', () => {
  const x = concat(sine(R, 10, -72), sine(R, 10, -36), sine(R, 60, -23), sine(R, 10, -36), sine(R, 10, -72));
  expect(Math.abs(integratedLoudness(stereo(x), R).integrated + 23)).toBeLessThan(0.1);
});

test('EBU 3341 caso 5: −26 / −20 / −26 dBFS (20, 20,1, 20 s) → −23 LUFS', () => {
  const x = concat(sine(R, 20, -26), sine(R, 20.1, -20), sine(R, 20, -26));
  expect(Math.abs(integratedLoudness(stereo(x), R).integrated + 23)).toBeLessThan(0.1);
});

test('altre frequenze di campionamento: 44,1 e 22,05 kHz entro 0,1 LU', () => {
  for (const r of [44100, 22050]) expect(Math.abs(integratedLoudness(stereo(sine(r, 20, -23)), r).integrated + 23)).toBeLessThan(0.1);
});

test('mono: un canale conta una volta (−3 LU rispetto allo stesso segnale in stereo)', () => {
  expect(integratedLoudness([sine(R, 10, -23)], R).integrated).toBeCloseTo(-26.01, 1);
});

test('silenzio: nessun valore inventato', () => {
  expect(integratedLoudness(stereo(new Float32Array(R * 5)), R).integrated).toBe(-Infinity);
});

test('true peak: un picco fra due campioni viene trovato (fs/4, fase 45°)', () => {
  const x = sine(R, 1, 0, R / 4, Math.PI / 4); // campioni a ±0,707, picco reale 1,0
  expect(toDb(samplePeakLinear(x))).toBeCloseTo(-3.01, 1);
  expect(Math.abs(toDb(truePeakLinear(x)))).toBeLessThan(0.2);
});

test('true peak: sinusoide 997 Hz a −6 dBFS → −6 dBTP', () => {
  expect(Math.abs(toDb(truePeakLinear(sine(R, 1, -6, 997))) + 6)).toBeLessThan(0.1);
});

test('normalizzazione: obiettivo raggiunto oppure compromesso dichiarato', () => {
  const ok = normalizationGain({ lufs: -24, truePeakDb: -10 }, -18, -1);
  expect(ok.gainDb).toBeCloseTo(6, 6); expect(ok.limitedByPeak).toBe(false);
  const limited = normalizationGain({ lufs: -24, truePeakDb: -4 }, -18, -1);
  expect(limited.gainDb).toBeCloseTo(3, 6); expect(limited.limitedByPeak).toBe(true);
  expect(limited.reached).toBeCloseTo(-21, 6); expect(limited.shortfall).toBeCloseTo(3, 6);
  const m = measure(stereo(sine(R, 5, -23)), R);
  expect(m.lufs).toBeCloseTo(-23, 1); expect(m.truePeakDb).toBeCloseTo(-23, 1);
});

test('normalizzazione: la correzione non supera +12 dB e lo dichiara', () => {
  // Un mix quasi silenzioso (−60 LUFS) non viene alzato di 42 dB fino all'obiettivo.
  const quiet = normalizationGain({ lufs: -60, truePeakDb: -50 }, -18, -1);
  expect(quiet.gainDb).toBeCloseTo(12, 6); expect(quiet.limitedByMax).toBe(true); expect(quiet.limitedByPeak).toBe(false);
  expect(quiet.reached).toBeCloseTo(-48, 6); expect(quiet.shortfall).toBeCloseTo(30, 6);
  // Se il picco limita prima del tetto, resta un compromesso di picco.
  const peak = normalizationGain({ lufs: -40, truePeakDb: -6 }, -18, -1);
  expect(peak.gainDb).toBeCloseTo(5, 6); expect(peak.limitedByPeak).toBe(true); expect(peak.limitedByMax).toBe(false);
  const ok = normalizationGain({ lufs: -24, truePeakDb: -10 }, -18, -1);
  expect(ok.limitedByMax).toBe(false);
});
