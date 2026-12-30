// Postproduzione ed esportazione: effetti verificati numericamente sui file
// prodotti, con registrazioni di parlato reale (sintesi vocale locale) e
// varianti: livelli diversi, ronzio, rumore, picchi.
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { openDemo, openBrano, view, timeline, studioState, exportAudio, openPanel, menuItem, takeItem } from './studio-helpers.mjs';
import { variant, toWav } from './voice-fixtures.mjs';
import { readWav, toneLevel, rms } from './audio-fixtures.mjs';
import { integratedLoudness, truePeakLinear, toDb } from '../custom/studio/loudness.js';

test.describe.configure({ timeout: 90_000 });

async function importSpeech(page, n, name, opts) {
  await page.locator('.hs-rec-item').nth(n).click();
  await page.locator('#hsImportAudio').setInputFiles({ name: `${name}.wav`, mimeType: 'audio/wav', buffer: toWav(variant(name, opts)) });
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
}
async function project(page, voices) {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (const [i, name, opts] of voices) await importSpeech(page, i, name, opts);
  await view(page, 'montaggio');
  await openPanel(page, 'hsPost'); // «Trattamenti audio», chiuso all'inizio
}
const STANDARD = [[0, 'mattina-a', {}], [1, 'mattina-b', {}], [2, 'mattina-c', {}]];
const segLufs = (w, c) => { const a = Math.floor((c.start + 0.2) * w.rate), z = Math.floor((c.start + c.duration - 0.2) * w.rate); return integratedLoudness([w.left.subarray(a, z)], w.rate).integrated; };
const toggle = async (page, id, on = true) => { const t = page.locator('#' + id); if ((await t.isChecked()) !== on) await t.click(); };
async function wav(page) { return readWav((await exportAudio(page, 'master', { credits: false })).buffer); }

test('uniforma il volume delle voci: take a livelli diversi portate allo stesso volume percepito', async ({ page }) => {
  await project(page, [[0, 'mattina-a', { gainDb: -10 }], [1, 'mattina-b', { gainDb: 3 }], [2, 'mattina-c', {}]]);
  await page.locator('[data-mute=ambienti]').click(); // si misura solo la voce
  await page.locator('[data-mute=effetti]').click();
  let tl = await timeline(page);
  const voices = tl.clips.filter(c => c.kind === 'voce');
  let w = await wav(page);
  const before = voices.map(c => segLufs(w, c));
  expect(before[1] - before[0]).toBeGreaterThan(7);
  await toggle(page, 'hsPostLevel');
  tl = await timeline(page);
  expect(tl.clips.find(c => c.id === 'v-bdemoa').levelDb).toBeGreaterThan(8);
  w = await wav(page);
  const after = voices.map(c => segLufs(w, c));
  expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1.0);
  // Esclusione di una take (es. un sussurro voluto): torna al suo livello.
  await page.locator('.hs-clip[data-clip="v-bdemoa"]').click();
  // La selezione non cambia scheda mentre si lavora sui trattamenti: la scheda Clip la segnala.
  await expect(page.locator('#hsTabClip')).toHaveClass(/hs-dock-pending/);
  await page.locator('#hsTabClip').click();
  await (await menuItem(page, 'hsInspKeepLevel')).check();
  w = await wav(page);
  expect(segLufs(w, voices[0])).toBeCloseTo(before[0], 0);
  // Annullabile.
  await page.keyboard.press('Control+z');
  expect((await studioState(page)).project.takes.find(t => t.brano === 'bdemoa').keepLevel).toBeFalsy();
});

test('uniforma il volume: la correzione è limitata a +12 dB', async ({ page }) => {
  await project(page, [[0, 'mattina-a', { gainDb: -20 }], [1, 'mattina-b', {}], [2, 'mattina-c', {}]]);
  await toggle(page, 'hsPostLevel');
  const a = (await timeline(page)).clips.find(c => c.id === 'v-bdemoa');
  expect(a.levelDb).toBe(12); // un sussurro o una presa lontana non diventa un grido amplificando il rumore
});

test('togli i rumori bassi: il ronzio di rete cala, la voce resta', async ({ page }) => {
  await project(page, [[0, 'mattina-a', {}], [1, 'mattina-b', { humDb: -30 }], [2, 'mattina-c', {}]]);
  const b = (await timeline(page)).clips.find(c => c.id === 'v-bdemob');
  let w = await wav(page);
  const hum0 = toneLevel(w.left, w.rate, 50, b.start + 0.2, b.start + b.duration - 0.2), voice0 = segLufs(w, b);
  await toggle(page, 'hsPostHp');
  w = await wav(page);
  const hum1 = toneLevel(w.left, w.rate, 50, b.start + 0.2, b.start + b.duration - 0.2), voice1 = segLufs(w, b);
  expect(20 * Math.log10(hum1 / hum0)).toBeLessThan(-12);
  expect(Math.abs(voice1 - voice0)).toBeLessThan(1.5);
});

test('ammorbidisci i picchi: la dinamica della voce si riduce', async ({ page }) => {
  await project(page, STANDARD);
  const a = (await timeline(page)).clips.find(c => c.id === 'v-bdemoa');
  // Il compressore riduce lo scarto fra picchi e volume percepito (crest factor).
  const crest = w => { const a0 = Math.floor((a.start + 0.2) * w.rate), a1 = Math.floor((a.start + a.duration - 0.2) * w.rate); let p = 0; for (let i = a0; i < a1; i++) p = Math.max(p, Math.abs(w.left[i])); return 20 * Math.log10(p) - segLufs(w, a); };
  const peakOf = w => { let p = 0; for (const v of w.left) p = Math.max(p, Math.abs(v)); return p; };
  let w = await wav(page);
  const c0 = crest(w), p0 = peakOf(w);
  await page.locator('#hsPostComp').selectOption('2');
  w = await wav(page);
  expect(crest(w)).toBeLessThan(c0 - 2);
  expect(peakOf(w)).toBeLessThan(p0);
});

test('abbassa gli ambienti mentre si parla: −8 dB durante la voce', async ({ page }) => {
  await project(page, STANDARD);
  await page.locator('[data-mute=voce]').click(); // si misura solo l'ambiente; l'abbassamento dipende dalla timeline
  await page.locator('[data-mute=effetti]').click();
  const tl = await timeline(page);
  const a = tl.clips.find(c => c.id === 'v-bdemoa');
  let w = await wav(page);
  const during0 = rms(w.left, w.rate, a.start + 1.5, a.start + a.duration - 1);
  await toggle(page, 'hsPostDuck');
  w = await wav(page);
  const during1 = rms(w.left, w.rate, a.start + 1.5, a.start + a.duration - 1);
  expect(20 * Math.log10(during1 / during0)).toBeCloseTo(-8, 0);
});

test('volume finale: −18 LUFS con picco reale ≤ −1 dBTP, anche ascoltando in confronto', async ({ page }) => {
  await project(page, STANDARD);
  await toggle(page, 'hsPostNorm');
  await page.locator('#hsMeasureBtn').click();
  await expect(page.locator('#hsPostResult')).toContainText('Misurato');
  const cache = (await studioState(page)).project.post.normCache;
  // Il confronto senza trattamenti riguarda solo l'ascolto, non il file.
  await page.locator('#hsBypass').check();
  const w = await wav(page);
  const ch = [w.left];
  const lufs = integratedLoudness([w.left, w.left], w.rate).integrated; // il master è stereo con canali uguali
  const tp = toDb(truePeakLinear(w.left));
  if (cache.limitedByPeak) {
    expect(tp).toBeCloseTo(-1, 0);
    await expect(page.locator('#hsPostResult')).toContainText('invece di');
  } else {
    expect(Math.abs(lufs + 18)).toBeLessThan(0.3);
    expect(tp).toBeLessThanOrEqual(-0.9);
  }
  expect(ch.length).toBe(1);
  // Una modifica successiva rende la misura da ripetere: niente valori vecchi applicati in silenzio.
  await page.locator('#hsPostHp').click();
  expect((await timeline(page)).normStale).toBe(true);
  await expect(page.locator('#hsPostResult')).toContainText('Da misurare');
});

test('profili di esportazione: WAV master, MP3 narrazione stereo 192, MP3 voce mono 96', async ({ page }) => {
  await project(page, [[0, 'mattina-a', {}], [1, 'mattina-b', {}], [2, 'mattina-c', {}]]);
  // Campana reale CC BY-SA al posto di quella sintetica: deve comparire l'avvertenza.
  await view(page, 'scrittura');
  const card = await openBrano(page, 2);
  await card.locator('.hs-cue', { hasText: 'Rintocco finale' }).locator('button[title=Modifica]').click();
  await page.locator('.hs-cue-form select[name=sample]').selectOption('reg-campana-chorzow');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await view(page, 'montaggio');
  const tl = await timeline(page);
  const master = readWav((await exportAudio(page, 'master')).buffer);
  expect([master.format, master.channels, master.rate, master.bits]).toEqual([1, 2, 44100, 16]);
  const parseMp3 = b => {
    let o = 0;
    let title = null;
    if (b.subarray(0, 3).toString() === 'ID3') {
      const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
      const tag = b.subarray(10, 10 + size);
      const i = tag.indexOf('TIT2');
      if (i >= 0) { const n = tag.readUInt32BE(i + 4); title = Buffer.from(tag.subarray(i + 13, i + 10 + n)).toString('utf16le'); }
      o = 10 + size;
    }
    while (!(b[o] === 0xff && (b[o + 1] & 0xe0) === 0xe0)) o++;
    const br = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][b[o + 2] >> 4];
    const rate = [44100, 48000, 32000][(b[o + 2] >> 2) & 3];
    return { version: (b[o + 1] >> 3) & 3, layer: (b[o + 1] >> 1) & 3, bitrate: br, rate, mono: (b[o + 3] >> 6) === 3, title };
  };
  const decode = buf => page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const d = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.buffer);
    let peak = 0; for (let c = 0; c < d.numberOfChannels; c++) for (const v of d.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
    return { duration: d.duration, channels: d.numberOfChannels, peak };
  }, buf.toString('base64'));
  for (const [profile, kbps, mono] of [['narrazione', 192, false], ['voce', 96, true]]) {
    const f = await exportAudio(page, profile);
    expect(f.name).toBe(`una-mattina-in-piazza-esempio-${profile}.mp3`);
    const h = parseMp3(f.buffer);
    expect([h.version, h.layer, h.bitrate, h.rate, h.mono]).toEqual([3, 1, kbps, 44100, mono]);
    expect(h.title).toBe('Una mattina in piazza (esempio)');
    expect(Math.abs(f.buffer.length * 8 / tl.duration / 1000 - kbps)).toBeLessThan(kbps * 0.06); // CBR
    const d = await decode(f.buffer);
    expect(d.channels).toBe(mono ? 1 : 2);
    expect(Math.abs(d.duration - tl.duration)).toBeLessThan(0.1);
    expect(d.peak).toBeLessThanOrEqual(1);
  }
  // I crediti accompagnano il file audio.
  await page.locator('#hsExportAudio').click();
  await page.locator('#hsExport input[value=voce]').check();
  await expect(page.locator('#hsExport')).toContainText('CC BY-SA');
  const downloads = [];
  page.on('download', d => downloads.push(d));
  await page.locator('#hsExpGo').click();
  await expect.poll(() => downloads.length).toBe(2);
  const cr = downloads.find(d => d.suggestedFilename().endsWith('.txt'));
  expect(cr.suggestedFilename()).toBe('una-mattina-in-piazza-esempio-voce-crediti.txt');
  const txt = (await import('node:fs')).readFileSync(await cr.path(), 'utf8');
  expect(txt).toContain('Adrian Tync, licenza CC BY-SA 4.0');
  expect(txt).toContain('condizioni CC BY-SA');
  expect(txt).toContain('tipo: Registrazione documentaria — Chiesa di Lutero, Chorzów (Slesia, Polonia), 2021');
  expect(txt).toContain('Piazza animata');
  expect(txt).not.toMatch(/@|autore:/i); // nessun dato personale aggiunto automaticamente
});

test('mono: la somma dei canali non satura e conserva il livello', async ({ page }) => {
  await project(page, STANDARD);
  const st = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
  const f = await exportAudio(page, 'voce', { credits: false });
  const d = await page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.buffer);
    return Array.from(buf.getChannelData(0));
  }, f.buffer.toString('base64'));
  let pS = 0; for (const v of st.left) pS = Math.max(pS, Math.abs(v));
  let pM = 0; for (const v of d) pM = Math.max(pM, Math.abs(v));
  expect(pM).toBeLessThanOrEqual(pS * 1.12); // tolleranza per il codificatore
  const lS = integratedLoudness([st.left, st.left], 44100).integrated, lM = integratedLoudness([Float32Array.from(d)], 44100).integrated;
  expect(Math.abs((lS - 3.01) - lM)).toBeLessThan(0.8); // stesso segnale: mono = stereo − 3 dB
});

test('togli i silenzi ai bordi: proposta dopo la ripresa, non distruttiva, ripristinabile', async ({ page }) => {
  await project(page, [[0, 'mattina-a', { padStart: 1.6, padEnd: 2.2, noiseDb: -62 }]]);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(0).click();
  const take = (await studioState(page)).project.takes[0];
  expect(take.analysis.lead).toBeGreaterThan(1.5);
  const trim = () => takeItem(page.locator('.hs-take'), 'Trim');
  await expect(await trim()).toContainText("all'inizio");
  const before = (await timeline(page)).clips.find(c => c.id === 'v-bdemoa');
  await (await trim()).click();
  await expect(page.locator('.hs-take-trim')).toHaveText('Silenzi tolti nel montaggio');
  const e = (await studioState(page)).project.edits['v-bdemoa'];
  expect(e.take).toBe(take.id);
  expect(e.trimIn).toBeCloseTo(take.analysis.lead - 0.25, 2);
  const after = (await timeline(page)).clips.find(c => c.id === 'v-bdemoa');
  expect(after.start).toBeCloseTo(before.start, 3); // la lettura parte all'inizio del brano
  expect(before.duration - after.duration).toBeCloseTo(e.trimIn + e.trimOut, 2);
  expect(after.offset).toBeCloseTo(e.trimIn, 3); // la sorgente è intatta: si salta solo l'inizio
  await expect(await trim()).toHaveAttribute('data-trim', 'restore');
  await (await trim()).click();
  expect((await studioState(page)).project.edits['v-bdemoa']).toBeUndefined();
  expect((await timeline(page)).clips.find(c => c.id === 'v-bdemoa').duration).toBeCloseTo(before.duration, 3);
});

// Motore dei trattamenti senza interfaccia: segnali di prova costruiti nella pagina e resi
// con render() (lo stesso scheduleTimeline di ascolto ed esportazione).
test.describe('motore dei trattamenti', () => {
  const RATE = 48000;
  const MIX = { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 1, leadIn: 0.5, tail: 1.5, mute: {}, solo: {}, normGainDb: 0 };
  const POST = { levelVoices: false, voiceTarget: -20, highpass: false, highpassHz: 80, compress: 0, duck: false, duckDb: 8, normalize: false, target: -18, ceiling: -1, normCache: null };
  const clip = o => ({ offset: 0, gain: 1, levelGain: 1, loop: false, fadeIn: 0.01, fadeOut: 0.02, muted: false, kind: o.track === 'ambienti' ? 'ambiente' : 'voce', ...o });
  /** Rende la timeline con sorgenti generate nella pagina: { chiave: [frequenza Hz | 0 per silenzio, durata s] }. */
  const renderIn = (page, tl, sources) => page.evaluate(async ([tl, sources, rate]) => {
    const A = await import(new URL('custom/studio/audio.js', location.href).href);
    const buffers = new Map();
    for (const [k, [f, d]] of Object.entries(sources)) {
      const b = new AudioBuffer({ length: Math.round(d * rate), numberOfChannels: 1, sampleRate: rate }), x = b.getChannelData(0);
      if (f) for (let i = 0; i < x.length; i++) x[i] = 0.25 * Math.sin(2 * Math.PI * f * i / rate);
      buffers.set(k, b);
    }
    const out = await A.render(tl, buffers, rate);
    return Array.from(out.getChannelData(0));
  }, [tl, sources, RATE]);
  const rmsDb = (x, a, z) => { let s = 0; for (let i = Math.floor(a * RATE); i < Math.floor(z * RATE); i++) s += x[i] * x[i]; return 10 * Math.log10(s / (Math.floor(z * RATE) - Math.floor(a * RATE))); };

  test.beforeEach(async ({ page }) => { await page.goto('LICENSE.txt'); });

  test('passa-alto 80 Hz: Butterworth del 4° ordine, nessuna risonanza sopra il taglio', async ({ page }) => {
    // Con il Q lineare passato a un parametro in dB la risposta era +3,8 dB a 100 Hz.
    const resp = {};
    for (const f of [50, 100, 150, 300, 1000]) {
      const tl = on => ({ duration: 2, clips: [clip({ id: 'v', track: 'voce', source: 's', start: 0, duration: 2 })], mix: MIX, post: { ...POST, highpass: on } });
      const [off, on] = [await renderIn(page, tl(false), { s: [f, 2] }), await renderIn(page, tl(true), { s: [f, 2] })];
      resp[f] = rmsDb(on, 0.5, 1.5) - rmsDb(off, 0.5, 1.5);
    }
    // Teoria (Butterworth, 80 Hz, 4° ordine): 50 Hz −16,4 · 100 Hz −0,7 · 150 Hz −0,04 dB.
    expect(resp[50]).toBeLessThan(-15);
    expect(resp[100]).toBeGreaterThan(-1.2); expect(resp[100]).toBeLessThan(-0.3);
    for (const f of [150, 300, 1000]) expect(Math.abs(resp[f])).toBeLessThan(0.2);
  });

  test('abbassa gli ambienti: nessun salto con pause vicine all\'intervallo predefinito', async ({ page }) => {
    // Pause fra 0,85 e 1,05 s: prima l'ambiente restava a −8 dB e risaliva di colpo di 8 dB.
    for (const gap of [0.85, 0.9, 1, 1.05, 1.5]) {
      const v2 = 3 + gap;
      const tl = { duration: 8, mix: MIX, post: { ...POST, duck: true },
        clips: [clip({ id: 'v1', track: 'voce', source: 'muto', start: 1, duration: 2 }), clip({ id: 'v2', track: 'voce', source: 'muto', start: v2, duration: 2 }),
          clip({ id: 'amb', track: 'ambienti', source: 'tono', start: 0, duration: 8 })] };
      const x = await renderIn(page, tl, { muto: [0, 2], tono: [1000, 8] });
      const ref = rmsDb(x, 0.1, 0.6); // ambiente non abbassato
      const steps = [], dev = [];
      const iv = [[1, 3], [v2, v2 + 2]];
      const expected = await page.evaluate(async ([iv, ts]) => { const A = await import(new URL('custom/studio/audio.js', location.href).href); return ts.map(t => 20 * Math.log10(A.duckFactor(t, iv, 8))); }, [iv, Array.from({ length: 70 }, (_, i) => 2.5 + i * 0.05 + 0.025)]);
      let prev = null;
      for (let i = 0; i < 70; i++) {
        const a = 2.5 + i * 0.05, lvl = rmsDb(x, a, a + 0.05) - ref;
        if (prev != null) steps.push(Math.abs(lvl - prev));
        dev.push(Math.abs(lvl - expected[i]));
        prev = lvl;
      }
      expect(Math.max(...steps), `pausa ${gap} s`).toBeLessThan(2); // la rampa più ripida fa ~1,9 dB in 50 ms vicino al minimo
      expect(Math.max(...dev), `pausa ${gap} s`).toBeLessThan(0.6); // il motore segue la curva disegnata
    }
  });
});
