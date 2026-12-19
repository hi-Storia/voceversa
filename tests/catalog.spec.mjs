// Biblioteca sonora: metadati completi, licenze ammesse, file coerenti con il
// catalogo (procedura in docs/studio/BIBLIOTECA.md).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { readWav } from './audio-fixtures.mjs';
import { integratedLoudness, truePeakLinear, toDb } from '../custom/studio/loudness.js';

const DIR = new URL('../custom/studio/samples/', import.meta.url);
const catalog = JSON.parse(fs.readFileSync(new URL('catalog.json', DIR), 'utf8'));
const sources = JSON.parse(fs.readFileSync(new URL('sources.json', DIR), 'utf8')).sources;
const ALLOWED = /^(CC0-1\.0|CC0|Pubblico dominio|CC BY [34]\.0|CC BY-SA [34]\.0)$/;

test('ogni suono ha natura, uso, contesto e licenza ammessa', () => {
  expect(catalog.format).toBe(2);
  for (const s of catalog.samples) {
    expect(['sintetico', 'documentaria', 'ricostruzione'], s.id).toContain(s.nature);
    expect(typeof s.loopable, s.id).toBe('boolean');
    expect(s.category === 'ambiente' ? s.loopable : true, s.id).toBe(true); // gli ambienti sono ripetibili
    expect(s.context, s.id).toBeTruthy();
    expect(s.license, s.id).toMatch(ALLOWED);
    expect(s.licenseUrl, s.id).toMatch(/^https:\/\/creativecommons\.org\//);
    expect(s.license, s.id).not.toMatch(/NC|ND/);
    if (s.origin === 'sintetico') expect(s.nature).toBe('sintetico');
    else {
      expect(s.origin).toBe('registrazione');
      expect(s.nature).not.toBe('sintetico');
      for (const k of ['author', 'source', 'modifications', 'licenseChecked']) expect(s[k], `${s.id}.${k}`).toBeTruthy();
    }
  }
});

test('il catalogo corrisponde alle fonti dichiarate', () => {
  const real = catalog.samples.filter(s => s.origin === 'registrazione');
  expect(real.map(s => s.id).sort()).toEqual(sources.map(s => s.id).sort());
  for (const src of sources) {
    const s = catalog.samples.find(x => x.id === src.id);
    for (const k of ['author', 'license', 'licenseUrl', 'nature', 'context', 'licenseChecked']) expect(s[k], `${s.id}.${k}`).toEqual(src[k]);
    expect(s.source).toBe(src.page);
    expect(s.place ?? null).toEqual(src.place ?? null);
  }
});

test('i file corrispondono al catalogo e sono normalizzati senza saturare', () => {
  for (const s of catalog.samples) {
    const w = readWav(fs.readFileSync(new URL(s.file, DIR)));
    expect(Math.abs(w.left.length / w.rate - s.duration), s.id).toBeLessThan(0.01);
    const tp = toDb(truePeakLinear(w.left));
    expect(tp, s.id).toBeLessThan(0.5); // nessun suono oltre il fondo scala anche fra i campioni
    const l = integratedLoudness([w.left], w.rate).integrated;
    expect(l, s.id).toBeGreaterThan(-40); // udibile
    expect(l, s.id).toBeLessThan(-8);
  }
});
