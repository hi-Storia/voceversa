#!/usr/bin/env node
// Converte le registrazioni reali elencate in custom/studio/samples/sources.json
// in campioni WAV della biblioteca e aggiorna catalog.json.
//
//   node scripts/import-real-samples.mjs
//
// 1. scarica l'originale (se non è già in .tmp/real/) e ne verifica la dimensione;
// 2. lo decodifica con Chromium (Web Audio), lo porta a mono 22,05 kHz;
// 3. ne estrae un tratto (fisso o individuato dal primo attacco), normalizza,
//    applica brevi dissolvenze o una dissolvenza incrociata per la ripetizione;
// 4. scrive <id>.wav e la voce di catalogo con autore, licenza, pagina e modifiche.
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.resolve('custom/studio/samples');
const CACHE = path.resolve('.tmp/real');
const RATE = 22050;
fs.mkdirSync(CACHE, { recursive: true });
const { sources } = JSON.parse(fs.readFileSync(path.join(DIR, 'sources.json'), 'utf8'));
const catalogPath = path.join(DIR, 'catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));

// Criteri di ammissione (docs/studio/BIBLIOTECA.md): solo licenze che
// permettono l'uso nelle composizioni esportate; CC BY-SA ammessa ma
// segnalata (obbligo di condividere allo stesso modo). Niente NC/ND.
const LICENSES = /^(CC0|Pubblico dominio|CC BY 4\.0|CC BY 3\.0|CC BY-SA 4\.0|CC BY-SA 3\.0)$/;
for (const s of sources) {
  if (!LICENSES.test(s.license)) throw new Error(`${s.id}: licenza «${s.license}» non ammessa`);
  if (!['documentaria', 'ricostruzione'].includes(s.nature)) throw new Error(`${s.id}: indicare nature (documentaria | ricostruzione)`);
  if (!s.context || !s.licenseChecked || !s.page || !s.author) throw new Error(`${s.id}: mancano context, licenseChecked, page o author`);
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<p>conversione</p>');

for (const s of sources) {
  const file = path.join(CACHE, s.id + path.extname(new URL(s.url).pathname));
  if (!fs.existsSync(file)) {
    const res = await fetch(s.url, { headers: { 'User-Agent': 'HiStoriaStudio-dev/0.2 (sviluppo locale)' } });
    if (!res.ok) throw new Error(`${s.id}: download non riuscito (${res.status})`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const bytes = fs.readFileSync(file);
  if (bytes.length !== s.bytes) throw new Error(`${s.id}: dimensione inattesa (${bytes.length} invece di ${s.bytes})`);

  const out = await page.evaluate(async ([b64, s, RATE]) => {
    const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0)).buffer;
    const ctx = new OfflineAudioContext(1, 1, RATE);
    const src = await ctx.decodeAudioData(raw);
    // Mono + ricampionamento con un rendering offline.
    const off = new OfflineAudioContext(1, Math.ceil(src.duration * RATE), RATE);
    const n = off.createBufferSource(); n.buffer = src; n.connect(off.destination); n.start();
    const mono = (await off.startRendering()).getChannelData(0);
    let a, len;
    if (s.auto) {
      let peak = 0; for (const v of mono) peak = Math.max(peak, Math.abs(v));
      const onset = mono.findIndex(v => Math.abs(v) > peak * 0.08);
      a = Math.max(0, onset - Math.round(0.02 * RATE));
      len = Math.min(mono.length - a, Math.round(s.maxLength * RATE));
      // Fine: ultimo punto sopra la soglia di silenzio nel tratto.
      let end = a + len - 1; while (end > a && Math.abs(mono[end]) < peak * 0.01) end--;
      len = Math.min(len, end - a + Math.round(0.25 * RATE));
    } else { a = Math.round(s.start * RATE); len = Math.round(s.length * RATE); }
    const fade = s.loop ? Math.round(1.5 * RATE) : 0;
    let x = mono.slice(a, a + len + fade);
    if (s.loop) { // dissolvenza incrociata coda → testa: ripetibile senza scatti
      const y = x.slice(0, len);
      for (let i = 0; i < fade; i++) { const g = i / fade; y[i] = y[i] * g + x[len + i] * (1 - g); }
      x = y;
    } else {
      const fi = Math.round(0.004 * RATE), fo = Math.round(0.2 * RATE);
      for (let i = 0; i < fi; i++) x[i] *= i / fi;
      for (let i = 0; i < fo && i < x.length; i++) x[x.length - 1 - i] *= i / fo;
    }
    let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
    const k = s.peak / peak;
    const pcm = new Int16Array(x.length);
    for (let i = 0; i < x.length; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, x[i] * k)) * 32767);
    let bin = ''; const u8 = new Uint8Array(pcm.buffer);
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return { pcm: btoa(bin), frames: x.length, from: a / RATE, srcDuration: src.duration, gainDb: 20 * Math.log10(k) };
  }, [bytes.toString('base64'), s, RATE]);

  const pcm = Buffer.from(out.pcm, 'base64');
  const wav = Buffer.alloc(44 + pcm.length);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + pcm.length, 4); wav.write('WAVE', 8);
  wav.write('fmt ', 12); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
  wav.write('data', 36); wav.writeUInt32LE(pcm.length, 40); pcm.copy(wav, 44);
  fs.writeFileSync(path.join(DIR, s.id + '.wav'), wav);
  const duration = +(out.frames / RATE).toFixed(3);
  const entry = {
    id: s.id, title: s.title, category: s.category, tags: s.tags, file: s.id + '.wav', duration, loopable: !!s.loop,
    origin: 'registrazione', nature: s.nature, place: s.place ?? null, year: s.year ?? null, context: s.context,
    author: s.author, license: s.license, licenseUrl: s.licenseUrl, licenseChecked: s.licenseChecked, source: s.page,
    modifications: `Adattato da Hi-Storia: convertito in WAV mono ${RATE} Hz, estratto il tratto da ${out.from.toFixed(2)} s (${duration} s su ${out.srcDuration.toFixed(1)} s), volume normalizzato (${out.gainDb >= 0 ? '+' : ''}${out.gainDb.toFixed(1)} dB)${s.loop ? ', dissolvenza incrociata di 1,5 s per la ripetizione' : ', brevi dissolvenze agli estremi'}.`
  };
  catalog.samples = catalog.samples.filter(x => x.id !== s.id);
  catalog.samples.push(entry);
  console.log(`✓ ${entry.file} ${duration} s — ${s.license}`);
}
await browser.close();
catalog.description = 'Biblioteca iniziale di Hi-Storia Studio: suoni sintetici originali (scripts/make-samples.mjs, CC0) e alcune registrazioni reali con licenza verificata (sources.json, scripts/import-real-samples.mjs).';
fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + '\n');
