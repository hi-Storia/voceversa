// Volume nel tempo (inviluppo) — verifiche numeriche del motore audio (06/12/2026).
// Si usa lo STESSO programmatore dell'ascolto e dell'esportazione (scheduleTimeline)
// con un OfflineAudioContext e sorgenti controllate: un segnale costante (DC) di
// ampiezza 0,5, così il valore atteso di ogni campione è noto esattamente.
// Tolleranza: 1e-4 in ampiezza (−80 dBFS) per i valori costanti, salvo dove indicato;
// le rampe di Web Audio sono calcolate per campione, quindi a 44,1 kHz l'errore
// temporale è al più un campione (≈ 23 µs).
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { demoWithVoices, openDemo, view, exportMenu, exportAudio, menuItem } from './studio-helpers.mjs';
import { download } from './helpers.mjs';
import { readWav, rms } from './audio-fixtures.mjs';
import { signalIntervals, capPoints, minCurve, sameShape } from '../custom/studio/adatta.js';

const RATE = 44100;
/**
 * Esegue nella pagina: costruisce una timeline sintetica e la rende.
 * spec: { duration, clips: [{ id, track, start, duration, offset, gain, fadeIn, fadeOut, loop, env, src }],
 *         sources: { key: { seconds, value } }, mix, post, from, live }
 * Restituisce i valori ai tempi richiesti (secondi della composizione) e qualche statistica.
 */
async function renderIn(page, spec) {
  return page.evaluate(async ({ spec, RATE }) => {
    const A = await import(new URL('custom/studio/audio.js', location.href).href);
    const buffers = new Map();
    for (const [key, s] of Object.entries(spec.sources)) {
      const b = new AudioBuffer({ length: Math.round(s.seconds * RATE), numberOfChannels: 1, sampleRate: RATE });
      b.getChannelData(0).fill(s.value);
      buffers.set(key, b);
    }
    const tl = {
      duration: spec.duration,
      clips: spec.clips.map(c => ({ kind: c.track === 'voce' ? 'voce' : 'effetto', offset: 0, gain: 1, fadeIn: 0, fadeOut: 0, loop: false, ...c, source: c.src })),
      mix: { master: 1, voce: 1, effetti: 1, ambienti: 1, mute: {}, solo: {}, ...(spec.mix || {}) },
      post: spec.post || null
    };
    const from = spec.from || 0;
    const len = Math.round((spec.duration - from) * RATE);
    const off = new OfflineAudioContext(1, len, RATE);
    const g = A.scheduleTimeline(off, tl, buffers, { from, at: 0, liveEnvelopes: !!spec.live });
    // Aggiornamento «durante l'ascolto»: stessi eventi che l'ascolto programma con setEnvelope.
    if (spec.live) {
      const e = g.envs.get(spec.live.id);
      A.envAutomation(e.param, { ...e.clip, env: spec.live.env }, from, 0, { now: spec.live.now, prev: e.clip.env });
    }
    const out = (await off.startRendering()).getChannelData(0);
    const at = s => out[Math.min(out.length - 1, Math.round((s - from) * RATE))];
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
    return { values: (spec.probe || []).map(at), maxStep, length: out.length, head: Array.from(out.slice(0, 8)), all: spec.keep ? Array.from(out) : null };
  }, { spec, RATE });
}
const DC = { s: { seconds: 6, value: 0.5 } };
const PRESET_KEYS = ['costante', 'entrata', 'uscita', 'entrata-uscita', 'voce', 'crescendo'];
const clip = (o = {}) => ({ id: 'x', track: 'effetti', src: 's', start: 0, duration: 4, ...o });

test.beforeEach(async ({ page }) => { await openApp(page); });

test('motore: 100% invariato, 50% metà ampiezza, 0% silenzio; senza curva identico a prima', async ({ page }) => {
  const probe = [0.5, 1.5, 3.5];
  const none = await renderIn(page, { duration: 5, sources: DC, clips: [clip()], probe, keep: true });
  const full = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env: [{ t: 0, v: 1 }] })], probe, keep: true });
  const half = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env: [{ t: 0, v: 0.5 }] })], probe });
  const zero = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env: [{ t: 0, v: 0 }] })], probe });
  for (const v of none.values) expect(v).toBeCloseTo(0.5, 6);
  // Una curva al 100% non cambia neppure un campione (moltiplicazione per 1).
  expect(full.all).toEqual(none.all);
  for (const v of half.values) expect(v).toBeCloseTo(0.25, 6);
  for (const v of zero.values) expect(Math.abs(v)).toBeLessThan(1e-7);
});

test('motore: interpolazione lineare fra i punti, valori costanti prima del primo e dopo l\'ultimo, corrispondenza temporale', async ({ page }) => {
  const env = [{ t: 1, v: 1 }, { t: 3, v: 0 }];
  const r = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env })], probe: [0.5, 1, 1.5, 2, 2.5, 3, 3.5] });
  const expected = [1, 1, 0.75, 0.5, 0.25, 0, 0].map(v => 0.5 * v);
  r.values.forEach((v, i) => expect(v, `t=${[0.5, 1, 1.5, 2, 2.5, 3, 3.5][i]}`).toBeCloseTo(expected[i], 4));
  // Rampa lineare: il passo massimo fra due campioni è quello della pendenza (0,5 in 2 s).
  expect(r.maxStep).toBeLessThanOrEqual(0.5 / (2 * RATE) * 1.01 + 1e-7);
});

test('motore: asse del materiale — la curva segue spostamenti e tagli senza riscalarsi', async ({ page }) => {
  const env = [{ t: 0, v: 1 }, { t: 2, v: 0 }, { t: 4, v: 1 }]; // minimo a 2 s del materiale
  // Clip spostata a 3 s e tagliata all'inizio di 1 s: il minimo (u = 2) cade a 3 + (2 − 1) = 4 s.
  const r = await renderIn(page, { duration: 7, sources: DC, clips: [clip({ start: 3, duration: 3, offset: 1, env })], probe: [3, 3.5, 4, 4.5, 5.5] });
  // u = 1 → 0,5; u = 1,5 → 0,25; u = 2 → 0; u = 2,5 → 0,25; u = 3,5 → 0,75
  [0.5, 0.25, 0, 0.25, 0.75].forEach((v, i) => expect(r.values[i]).toBeCloseTo(0.5 * v, 4));
});

test('motore: partenza da un punto interno uguale al rendering completo; ambiente ripetuto senza ripetere la curva', async ({ page }) => {
  const env = [{ t: 0, v: 0.2 }, { t: 1.5, v: 1 }, { t: 3, v: 0.1 }];
  const full = await renderIn(page, { duration: 4, sources: DC, clips: [clip({ start: 0.5, duration: 3, env })], keep: true });
  const from = 1.7; // 74970 campioni: allineato
  const part = await renderIn(page, { duration: 4, from, sources: DC, clips: [clip({ start: 0.5, duration: 3, env })], keep: true });
  const shift = Math.round(from * RATE);
  let maxd = 0;
  for (let i = 0; i < part.all.length; i++) maxd = Math.max(maxd, Math.abs(part.all[i] - full.all[i + shift]));
  expect(maxd).toBeLessThan(1e-4);
  // Ambiente: campione di 1 s ripetuto per 4 s, curva da 0 a 1 su tutto l'intervallo.
  const amb = await renderIn(page, { duration: 4, sources: { s: { seconds: 1, value: 0.5 } }, clips: [clip({ track: 'ambienti', loop: true, env: [{ t: 0, v: 0 }, { t: 4, v: 1 }] })], probe: [0.5, 1.5, 2.5, 3.5] });
  [0.125, 0.375, 0.625, 0.875].forEach((v, i) => expect(amb.values[i]).toBeCloseTo(0.5 * v, 3));
});

test('motore: combinazione con volume della clip, dissolvenze, mute/solo e abbassamento degli ambienti', async ({ page }) => {
  // Volume della clip −6 dB (0,5), curva al 50%, entrata di 1 s: a 0,5 s 0,5 × 0,5 × 0,5 × 0,5.
  const c = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ gain: 0.5, fadeIn: 1, env: [{ t: 0, v: 0.5 }] })], probe: [0.5, 2] });
  expect(c.values[0]).toBeCloseTo(0.0625, 4);
  expect(c.values[1]).toBeCloseTo(0.125, 4);
  // Mute della traccia e solo di un'altra: silenzio, curva o no.
  const muted = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env: [{ t: 0, v: 1 }] })], mix: { mute: { effetti: true } }, probe: [1] });
  expect(Math.abs(muted.values[0])).toBeLessThan(1e-7);
  const solo = await renderIn(page, { duration: 5, sources: DC, clips: [clip({ env: [{ t: 0, v: 1 }] })], mix: { solo: { voce: true } }, probe: [1] });
  expect(Math.abs(solo.values[0])).toBeLessThan(1e-7);
  // Ambiente con curva al 50% e voce (silenziosa) da 2 a 4 s, abbassamento di 8 dB: i due fattori si moltiplicano.
  const sources = { s: { seconds: 6, value: 0.5 }, v: { seconds: 6, value: 0 } };
  const duck = await renderIn(page, {
    duration: 6, sources, post: { duck: true, duckDb: 8 },
    clips: [clip({ track: 'ambienti', duration: 6, env: [{ t: 0, v: 0.5 }] }), { id: 'v', track: 'voce', src: 'v', start: 2, duration: 2 }],
    probe: [1, 3]
  });
  expect(duck.values[0]).toBeCloseTo(0.25, 4); // prima della voce: solo la curva
  expect(duck.values[1]).toBeCloseTo(0.25 * Math.pow(10, -8 / 20), 4); // durante la voce: curva × abbassamento
});

test('motore: aggiornamento durante l\'ascolto senza salti — 30 ms dal valore vecchio al nuovo', async ({ page }) => {
  const r = await renderIn(page, { duration: 4, sources: DC, clips: [clip({ env: [{ t: 0, v: 1 }] })], live: { id: 'x', now: 2, env: [{ t: 0, v: 0.2 }] }, probe: [1.9, 2.0, 2.015, 2.03, 3], keep: true });
  expect(r.values[0]).toBeCloseTo(0.5, 4);       // prima: curva vecchia
  expect(r.values[1]).toBeCloseTo(0.5, 3);       // all'istante dell'aggiornamento
  expect(r.values[2]).toBeCloseTo(0.3, 2);       // a metà della transizione
  expect(r.values[3]).toBeCloseTo(0.1, 3);       // dopo 30 ms: curva nuova
  expect(r.values[4]).toBeCloseTo(0.1, 4);
  // Passo massimo: la transizione di 0,4 in 30 ms (nessun salto).
  expect(r.maxStep).toBeLessThanOrEqual(0.4 / (0.03 * RATE) * 1.05);
});

test('modello: valori, bordi, punti ordinati e non duplicati', async ({ page }) => {
  const r = await page.evaluate(async () => {
    const M = await import(new URL('custom/studio/model.js', location.href).href);
    const env = [{ t: 1, v: 1 }, { t: 3, v: 0 }];
    return {
      values: [0, 1, 2, 3, 9].map(u => M.envValue(env, u)),
      ramps: M.envRamps(env, 2, 5),
      clean: M.cleanEnvelope([{ t: 2, v: 1.4 }, { t: -1, v: 0.5 }, { t: 2.004, v: 0.3 }, { t: 'x', v: 1 }, { t: 1.00049, v: -2 }]),
      empty: M.envValue([], 3)
    };
  });
  expect(r.values).toEqual([1, 1, 0.5, 0, 0]);
  expect(r.ramps).toEqual([[2, 0.5], [3, 0], [5, 0]]);
  // Ordinati, fra 0 e 1, al millisecondo; due punti a meno di 10 ms: resta l'ultimo inserito in ordine.
  expect(r.clean).toEqual([{ t: 0, v: 0.5 }, { t: 1, v: 0 }, { t: 2.004, v: 0.3 }]);
  expect(r.empty).toBe(1);
});

// ------------------------------------------------------------------ editor (fase B)
const S_ = page => page.evaluate(() => { const S = window.HSW.studioApi.state; return JSON.parse(JSON.stringify({ edits: S.project.edits, undo: S.montage.undo.length, seek: S.seek, selected: S.montage.selected, envEdit: S.montage.envEdit || null, noDuck: !!S.montage.noDuck, post: S.project.post })); });
const clipNow = (page, id) => page.evaluate(id => JSON.parse(JSON.stringify(window.HSW.studioApi.compose().clips.find(c => c.id === id))), id);
const envOf = async (page, id) => ((await S_(page)).edits[id] || {}).env || null;
/** L'ambiente dell'esempio (dissolvenze generate di entrata e uscita), selezionato. */
async function ambient(page) {
  await demoWithVoices(page);
  await view(page, 'montaggio');
  const id = await page.evaluate(() => window.HSW.studioApi.compose().clips.find(c => c.track === 'ambienti' && c.source).id);
  await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 30, y: 8 } });
  return id;
}
/** La voce del brano A (solo i micro-attacchi tecnici, nessuna dissolvenza espressiva), selezionata. */
async function voiceClip(page) {
  await demoWithVoices(page);
  await view(page, 'montaggio');
  const id = await page.evaluate(() => window.HSW.studioApi.compose().clips.find(c => c.track === 'voce' && c.source).id);
  await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 30, y: 8 } });
  return id;
}
const form = (page, k) => page.locator(`#hsEnvForms .hs-env-form[data-preset="${k}"]`);
const openMore = async page => { if (!(await page.locator('#hsEnvMore').evaluate(d => d.open))) await page.locator('#hsEnvMore summary').click(); };
/** Operazioni di montaggio nella pagina, con lo stesso modulo dell'interfaccia (niente eval: la CSP lo vieta). */
const montage = (page, op, arg) => page.evaluate(async ([op, arg]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  if (op === 'free') {
    const src = S.timeline.clips.find(c => c.track === 'effetti' && c.source).source;
    Mo.change(() => { S.project.freeClips.push({ id: 'uenv', track: 'effetti', source: src, start: 12, label: 'Libero', loop: false }); });
    return 'uenv';
  }
  if (op === 'duck') Mo.change(() => { S.project.post.duck = true; S.project.post.duckDb = 8; });
  if (op === 'other-src') Mo.change(() => { S.project.edits[arg].env.src = 'sample:un-altro-suono'; });
  // Modifiche salvate da una versione precedente (dissolvenze parametriche, curva senza marcatore).
  if (op === 'legacy') Mo.change(() => { S.project.edits[arg.id] = { ...(S.project.edits[arg.id] || {}), ...arg.patch }; });
  return null;
}, [op, arg]);

test.describe('Volume nel tempo: editor', () => {
  test('valore del punto selezionato accanto al punto: clic, tastiera, campo; durante il trascinamento resta l\'indicazione mobile', async ({ page }) => {
    const id = await voiceClip(page);
    await page.locator('#hsEnvEdit').click();
    const clipEl = page.locator(`.hs-clip[data-clip="${id}"]`), label = page.locator('#hsEnvValue'), dock = page.locator('#hsDock');
    const dock0 = (await dock.boundingBox()).height;
    await expect(label).toHaveCount(0); // nessun punto selezionato
    const ov = await clipEl.locator('.hs-env').boundingBox();
    await page.mouse.click(ov.x + ov.width * 0.4, ov.y + ov.height * 0.3);
    const v1 = Math.round((await envOf(page, id)).points[1].v * 100);
    await expect(label).toBeVisible();
    await expect(label).toHaveText(new RegExp(`· ${v1}%$`));
    // L'etichetta sta accanto al punto (stessa ascissa, poco sopra o sotto).
    const pb = await clipEl.locator('.hs-env-pt.selected').boundingBox(), lb = await label.boundingBox();
    expect(Math.abs((lb.x + lb.width / 2) - (pb.x + pb.width / 2))).toBeLessThan(2);
    expect(Math.min(Math.abs(lb.y + lb.height - pb.y), Math.abs(lb.y - (pb.y + pb.height)))).toBeLessThan(12);
    // La selezione non cambia l'altezza del pannello (riga del punto ad altezza fissa).
    expect((await dock.boundingBox()).height).toBe(dock0);
    // Tastiera: il valore segue.
    await clipEl.locator('.hs-env-pt.selected').focus();
    for (let k = 0; k < 5; k++) await page.keyboard.press('ArrowDown');
    await expect(label).toHaveText(new RegExp(`· ${v1 - 5}%$`));
    // Campo della scheda Clip: il valore segue.
    await page.locator('#hsEnvVal').fill('35'); await page.locator('#hsEnvVal').press('Enter');
    await expect(label).toHaveText(/· 35%$/);
    // Trascinamento: solo l'indicazione mobile; al rilascio torna l'etichetta col valore nuovo.
    const pb2 = await clipEl.locator('.hs-env-pt.selected').boundingBox();
    await page.mouse.move(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2); await page.mouse.down();
    await page.mouse.move(pb2.x + pb2.width / 2, pb2.y + pb2.height / 2 - 15, { steps: 5 });
    await expect(page.locator('.hs-drag-info')).toBeVisible();
    await expect(label).toBeHidden();
    await page.mouse.up();
    const v2 = Math.round((await envOf(page, id)).points[1].v * 100);
    expect(v2).toBeGreaterThan(35);
    await expect(label).toHaveText(new RegExp(`· ${v2}%$`));
    // Uscendo dalla modifica l'etichetta sparisce.
    await page.keyboard.press('Escape');
    await expect(label).toHaveCount(0);
  });

  test('clic aggiunge un punto, trascinamento lo sposta in una sola voce di annulla; clip, testina, tagli e micro-attacchi restano', async ({ page }) => {
    const id = await voiceClip(page);
    const before = await clipNow(page, id);
    const h0 = (await page.locator(`.hs-clip[data-clip="${id}"]`).boundingBox()).height;
    await page.locator('#hsEnvEdit').click();
    await expect(page.locator('#hsEnvEdit')).toHaveAttribute('aria-pressed', 'true');
    const clipEl = page.locator(`.hs-clip[data-clip="${id}"]`);
    await expect(clipEl).toHaveClass(/hs-env-editing/);
    // Riga allargata temporaneamente; bordi sempre regolabili (nessuna curva: due maniglie).
    expect((await clipEl.boundingBox()).height).toBeGreaterThan(h0 + 30);
    await expect(clipEl.locator('.hs-env-edge')).toHaveCount(2);
    await expect(page.locator('#hsEnvState')).toContainText('Volume costante');
    const s0 = await S_(page);
    const ov = await clipEl.locator('.hs-env').boundingBox();
    // Clic sulla linea: un punto (la curva vuota parte dal 100% ai due bordi). Dal 09/12/2026 la curva sta
    // nella metà superiore (0% sull'asse centrale): il clic è al 30% dell'altezza, circa metà volume.
    await page.mouse.click(ov.x + ov.width * 0.4, ov.y + ov.height * 0.3);
    const e1 = await envOf(page, id);
    expect(e1.points).toHaveLength(3);
    expect(e1.points[0]).toEqual({ t: 0, v: 1 });
    expect(e1.points[2]).toEqual({ t: before.duration, v: 1 });
    expect(e1.points[1].t).toBeCloseTo(before.duration * 0.4, 1);
    expect(e1.points[1].v).toBeGreaterThan(0.3);
    expect(e1.points[1].v).toBeLessThan(0.6);
    expect(e1.src).toBe(before.source);
    expect(e1.fades).toBe('curva'); // la curva possiede le dissolvenze (nuove operazioni)
    const s1 = await S_(page);
    expect(s1.undo).toBe(s0.undo + 1);
    // Posizione e percentuale del punto selezionato nella scheda Clip.
    await expect(page.locator('#hsEnvVal')).toHaveValue(String(Math.round(e1.points[1].v * 100)));
    // Trascinamento: verticale e orizzontale, una sola voce di annulla.
    const pb = await clipEl.locator('.hs-env-pt.selected').boundingBox();
    await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
    await page.mouse.down();
    await page.mouse.move(pb.x + pb.width / 2 + 20, pb.y + pb.height / 2 + 12, { steps: 6 });
    await expect(page.locator('.hs-drag-info')).toContainText('%');
    await page.mouse.move(pb.x + pb.width / 2 + 30, pb.y + pb.height / 2 + 20, { steps: 4 });
    await page.mouse.up();
    const e2 = await envOf(page, id);
    expect(e2.points).toHaveLength(3);
    expect(e2.points[1].t).toBeGreaterThan(e1.points[1].t + 0.05);
    expect(e2.points[1].v).toBeLessThan(e1.points[1].v);
    expect((await S_(page)).undo).toBe(s1.undo + 1);
    // Nessuno spostamento, taglio, micro-attacco o testina cambiati per sbaglio.
    const after = await clipNow(page, id);
    for (const k of ['start', 'duration', 'offset', 'fadeIn', 'fadeOut', 'gain']) expect(after[k], k).toBe(before[k]);
    expect((await S_(page)).seek).toBe(s0.seek);
    // Un punto non va oltre il vicino: trascinato molto a destra resta prima del bordo finale.
    const pb2 = await clipEl.locator('.hs-env-pt.selected').boundingBox();
    await page.mouse.move(pb2.x + 6, pb2.y + 6); await page.mouse.down();
    await page.mouse.move(pb2.x + 2000, pb2.y - 400, { steps: 5 }); await page.mouse.up();
    const e3 = await envOf(page, id);
    expect(e3.points).toHaveLength(3);
    expect(e3.points[1].t).toBeLessThanOrEqual(before.duration - 0.01 + 1e-9);
    expect(e3.points[1].v).toBe(1);
    // Annulla: un passo per gesto.
    await page.keyboard.press('Control+z');
    expect((await envOf(page, id)).points).toEqual(e2.points);
    await page.keyboard.press('Control+z');
    expect((await envOf(page, id)).points).toEqual(e1.points);
    await page.keyboard.press('Control+z');
    expect(await envOf(page, id)).toBeNull();
    await page.keyboard.press('Control+y');
    expect((await envOf(page, id)).points).toEqual(e1.points);
  });

  for (const [w, hgt] of [[1024, 600], [1366, 768], [1920, 1080]]) {
    test(`a ${w}×${hgt}: la clip in modifica è tutta in vista, i comandi della curva raggiungibili, nessuno sbordo`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: hgt });
      const id = await ambient(page);
      await page.locator('#hsEnvEdit').click();
      const box = await page.locator(`.hs-clip[data-clip="${id}"]`).boundingBox();
      const sc = await page.locator('#hsScroller').boundingBox();
      expect(box.y).toBeGreaterThanOrEqual(sc.y - 1);
      expect(box.y + box.height).toBeLessThanOrEqual(sc.y + sc.height + 1);
      await page.locator('#hsEnvMore summary').scrollIntoViewIfNeeded();
      await openMore(page);
      const forms = PRESET_KEYS.map(k => `#hsEnvForms .hs-env-form[data-preset="${k}"]`);
      for (const sel of ['#hsEnvEdit', ...forms, '#hsEnvMore summary', '#hsEnvAdd', '#hsEnvReset', '#hsInspLoop', '#hsInspSolo', '#hsInspZoom']) {
        await page.locator(sel).scrollIntoViewIfNeeded();
        await expect(page.locator(sel), sel).toBeInViewport();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    });
  }

  test('tastiera: frecce sul punto, campi numerici, Canc elimina il punto e mai la clip, Esc esce', async ({ page }) => {
    const id = await voiceClip(page);
    await page.locator('#hsEnvEdit').click();
    // Fuoco sulla maniglia dell'inizio: frecce giù → crea il punto sul bordo e lo abbassa.
    const edge = page.locator(`.hs-clip[data-clip="${id}"] .hs-env-edge[data-edge=start]`);
    await edge.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    let env = await envOf(page, id);
    expect(env.points[0]).toEqual({ t: 0, v: 0.95 });
    // Maiusc+freccia su: +10% (fino al 100%); Fine: 0%.
    await page.keyboard.press('Shift+ArrowUp');
    expect((await envOf(page, id)).points[0].v).toBe(1);
    await page.keyboard.press('End');
    expect((await envOf(page, id)).points[0].v).toBe(0);
    // Il controllo del bordo resta sul bordo: sinistra/destra non lo spostano (né spostano la clip).
    const start = (await clipNow(page, id)).start;
    await page.keyboard.press('ArrowRight');
    expect((await envOf(page, id)).points[0].t).toBe(0);
    expect((await clipNow(page, id)).start).toBe(start);
    await expect(page.locator('#hsEnvPos')).toBeDisabled();
    // Campo del volume sul punto del bordo.
    await page.locator('#hsEnvVal').fill('25');
    await page.locator('#hsEnvVal').press('Enter');
    expect((await envOf(page, id)).points[0].v).toBe(0.25);
    // Un punto interno: frecce sinistra/destra e campo «Posizione» (tempo della composizione).
    const ov = await page.locator(`.hs-clip[data-clip="${id}"] .hs-env`).boundingBox();
    await page.mouse.click(ov.x + ov.width * 0.3, ov.y + ov.height * 0.5);
    // Bordi (inizio e fine, creati insieme alla curva) + il punto interno.
    expect((await envOf(page, id)).points).toHaveLength(3);
    const t0 = (await envOf(page, id)).points[1].t;
    await page.locator(`.hs-clip[data-clip="${id}"] .hs-env-pt.selected`).focus();
    await page.keyboard.press('ArrowRight');
    expect((await envOf(page, id)).points[1].t).toBeCloseTo(t0 + 0.1, 6);
    expect((await clipNow(page, id)).start).toBe(start);
    const c = await clipNow(page, id);
    await page.locator('#hsEnvPos').fill(String(c.start + 1.2));
    await page.locator('#hsEnvPos').press('Enter');
    env = await envOf(page, id);
    expect(env.points[1].t).toBeCloseTo(1.2, 6);
    // Canc sul punto: eliminato il punto, la clip c'è ancora.
    await page.locator(`.hs-clip[data-clip="${id}"] .hs-env-pt.selected`).focus();
    const n = env.points.length;
    await page.keyboard.press('Delete');
    expect((await envOf(page, id)).points).toHaveLength(n - 1);
    expect(await clipNow(page, id)).toBeTruthy();
    // Esc: fine della modifica, la clip resta selezionata e la curva resta.
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsEnvEdit')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hs-env')).toHaveCount(0);
    expect((await S_(page)).selected).toBe(id);
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-mark`)).toBeVisible();
  });

  test('suono aggiunto a mano: in modifica della curva Canc non elimina la clip', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await montage(page, 'free');
    await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 10, y: 8 } });
    await page.locator('#hsEnvEdit').click();
    await page.locator(`.hs-clip[data-clip="${id}"] .hs-env-edge[data-edge=end]`).focus();
    await page.keyboard.press('Delete');
    await expect(page.locator('#hsMixStatus')).toContainText('nessun punto selezionato');
    expect((await S_(page)).edits).not.toHaveProperty(id + '.deleted');
    expect(await page.evaluate(() => window.HSW.studioApi.state.project.freeClips.some(f => f.id === 'uenv'))).toBe(true);
    // Le frecce non spostano la clip, Alt+frecce non la tagliano.
    const c0 = await clipNow(page, id);
    await page.keyboard.press('Alt+ArrowLeft');
    const c1 = await clipNow(page, id);
    expect([c1.start, c1.duration]).toEqual([c0.start, c0.duration]);
    // Fuori dalla modalità Canc torna a eliminare il suono aggiunto.
    await page.keyboard.press('Escape');
    await page.locator(`.hs-clip[data-clip="${id}"]`).focus();
    await page.keyboard.press('Delete');
    await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.project.freeClips.some(f => f.id === 'uenv'))).toBe(false);
  });

  test('ambiente con abbassamento automatico: tratti riconoscibili, «Adatta alla voce» lo dichiara, confronto senza abbassamento solo in ascolto', async ({ page }) => {
    const id = await ambient(page);
    await montage(page, 'duck'); // la clip resta selezionata (un secondo clic subito dopo sarebbe un doppio clic)
    await page.locator('#hsEnvEdit').click();
    await expect(page.locator('#hsEnvContext')).toContainText('8 dB');
    // L'abbassamento non compete con la curva: nessun segno sulla clip finché non si chiede l'anteprima.
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-duck`)).toHaveCount(0);
    // Anteprima e confronto: in «Altre operazioni», non in primo piano.
    await expect(page.locator('#hsEnvPreview')).not.toBeVisible();
    await openMore(page);
    await page.locator('#hsEnvPreview').check();
    expect(await page.locator(`.hs-clip[data-clip="${id}"] .hs-env-duck`).count()).toBeGreaterThan(0);
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-comb`)).toHaveCount(1);
    await page.locator('#hsEnvPreview').uncheck();
    await form(page, 'voce').click();
    await expect(page.locator('#hsAdaptInfo')).toContainText('abbassamento automatico (8 dB)');
    await page.locator('#hsAdaptApply').click();
    const env = (await clipNow(page, id)).env;
    expect(env.some(p => Math.abs(p.v - 0.398) < 0.002)).toBe(true); // −8 dB
    expect(env.some(p => p.v > 0.9)).toBe(true);
    // I tratti bassi coincidono con le voci (le stesse dell'abbassamento automatico).
    const iv = await page.evaluate(async () => { const A = await import(new URL('custom/studio/audio.js', location.href).href); return A.duckIntervals(window.HSW.studioApi.compose()); });
    const val = (t) => { if (t <= env[0].t) return env[0].v; for (let i = 1; i < env.length; i++) if (t <= env[i].t) return env[i - 1].v + (env[i].v - env[i - 1].v) * (t - env[i - 1].t) / (env[i].t - env[i - 1].t); return env[env.length - 1].v; };
    for (const [s, e] of iv) if (e < 9.5) expect(val((s + e) / 2)).toBeLessThan(0.41);
    // Confronto senza abbassamento: segnalato, solo per l'ascolto, finisce uscendo dalla modalità.
    await openMore(page); // il menu «Altre» si è chiuso applicando la forma
    await page.locator('#hsEnvNoDuck').check();
    await expect(page.locator('#hsNoDuckFlag')).toBeVisible();
    expect((await S_(page)).post.duck).toBe(true); // nessun trattamento disattivato
    await page.keyboard.press('Escape'); // il primo Esc chiude il menu aperto…
    await expect(page.locator('#hsEnvMore')).not.toHaveAttribute('open', '');
    await page.keyboard.press('Escape'); // …il secondo esce dalla modalità
    await expect(page.locator('#hsNoDuckFlag')).toHaveCount(0);
    expect((await S_(page)).noDuck).toBe(false);
  });

  test('la curva segue la clip spostata e tagliata, resta dopo «Ripristina» e dopo il reload; materiale cambiato: da rivedere', async ({ page }) => {
    const id = await ambient(page);
    await page.locator('#hsEnvEdit').click();
    await form(page, 'crescendo').click();
    const pts = (await clipNow(page, id)).env;
    await page.keyboard.press('Escape');
    // Spostamento con la tastiera (fuori dalla modalità): i punti sull'asse del materiale non cambiano.
    await page.locator(`.hs-clip[data-clip="${id}"]`).focus();
    await page.keyboard.press('Shift+ArrowRight');
    let c = await clipNow(page, id);
    expect(c.start).toBeCloseTo(1, 6);
    expect(c.env).toEqual(pts);
    // Taglio iniziale di 2 s: nessun riscalamento, la parte tagliata conserva i suoi punti.
    await page.locator('#hsInspTrimIn').fill('2');
    await page.locator('#hsInspTrimIn').press('Enter');
    c = await clipNow(page, id);
    expect(c.offset).toBe(2);
    expect(c.env).toEqual(pts);
    // Una clip con la sola curva non è «modificata a mano»; Ripristina toglie tagli e spostamenti, non la curva.
    await (await menuItem(page, 'hsInspReset')).click();
    c = await clipNow(page, id);
    expect(c.env).toEqual(pts);
    expect(c.envOwnsFades).toBe(true);
    expect(c.edited).toBe(false);
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-mark`)).toBeVisible();
    // Reload: la curva (e il marcatore) sono nel progetto salvato.
    await page.evaluate(() => window.HSW.studioApi.flushSaves && window.HSW.studioApi.flushSaves());
    await page.reload();
    await view(page, 'montaggio');
    c = await clipNow(page, id);
    expect([c.env, c.envOwnsFades]).toEqual([pts, true]);
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-mark`)).toBeVisible();
    // Materiale cambiato (la curva era stata disegnata su un altro suono): si conserva e si segnala.
    await montage(page, 'other-src', id);
    const w = await page.evaluate(() => window.HSW.studioApi.compose().warnings.filter(w => w.type === 'volume-da-rivedere').length);
    expect(w).toBe(1);
    await expect(page.locator(`.hs-clip[data-clip="${id}"] .hs-env-mark-stale`)).toBeVisible();
    await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 30, y: 8 } });
    await expect(page.locator('#hsEnvStale')).toContainText('rivedi la curva');
    await page.locator('#hsEnvReviewed').click();
    expect(await page.evaluate(() => window.HSW.studioApi.compose().warnings.filter(w => w.type === 'volume-da-rivedere').length)).toBe(0);
    c = await clipNow(page, id);
    expect([c.env, c.envOwnsFades]).toEqual([pts, true]);
  });

  test('durante l\'ascolto la curva modificata vale subito (stesso motore, nessun riavvio)', async ({ page }) => {
    const id = await voiceClip(page);
    await page.locator('#hsEnvEdit').click();
    await page.locator('#hsPlayBtn').click();
    await expect.poll(() => page.evaluate(() => !!window.HSW.studioApi.state.player)).toBe(true);
    const calls = await page.evaluate(() => {
      const p = window.HSW.studioApi.state.player;
      window.__envCalls = []; const orig = p.setEnvelope.bind(p);
      p.setEnvelope = c => { const r = orig(c); window.__envCalls.push(r); return r; };
      window.__player = p;
      return true;
    });
    expect(calls).toBe(true);
    // L'ascolto può cambiare la disposizione (barra su due righe): la clip si riporta in vista, come farebbe chi monta.
    await page.locator(`.hs-clip[data-clip="${id}"] .hs-env`).scrollIntoViewIfNeeded();
    const ov = await page.locator(`.hs-clip[data-clip="${id}"] .hs-env`).boundingBox();
    await page.mouse.click(ov.x + ov.width * 0.8, ov.y + ov.height * 0.7);
    const r = await page.evaluate(() => window.__envCalls);
    expect(r.length).toBeGreaterThan(0);
    expect(r.every(Boolean)).toBe(true);
    // L'ascolto non è stato riavviato (stesso oggetto) e la curva è salvata.
    expect(await page.evaluate(() => window.HSW.studioApi.state.player === window.__player)).toBe(true);
    expect((await clipNow(page, id)).env).toHaveLength(3);
    await page.locator('#hsPlayBtn').click();
  });
});

// ------------------------------------------------------------------ ascolto (fase C)
test.describe('Volume nel tempo: ascolto e zoom sulla clip', () => {
  const listen = page => page.evaluate(() => { const S = window.HSW.studioApi.state; return { playing: !!(S.player && !S.player.ended), listen: S.montage.listen ? JSON.parse(JSON.stringify(S.montage.listen)) : null, pos: S.player ? S.player.position() : null }; });
  async function voiceA(page) {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const c = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose().clips.find(c => c.track === 'voce' && c.source))));
    await page.locator(`.hs-clip[data-clip="${c.id}"]`).click({ position: { x: 10, y: 8 } });
    return c;
  }

  test('ripetizione dell\'intervallo con tutte le tracce: segnalata, continua oltre la fine, si ferma; progetto invariato', async ({ page }) => {
    const c = await voiceA(page);
    const edits = JSON.stringify((await S_(page)).edits);
    // Altezza della barra durante un ascolto normale (riferimento per il segno della ripetizione).
    await page.locator('#hsPlayBtn').click();
    await expect.poll(async () => (await listen(page)).playing).toBe(true);
    const barPlaying = (await page.locator('.hs-mix-tools').boundingBox()).height;
    await page.locator('#hsPlayBtn').click();
    await page.locator(`.hs-clip[data-clip="${c.id}"]`).click({ position: { x: 10, y: 8 } });
    await page.locator('#hsInspLoop').click();
    await expect.poll(async () => (await listen(page)).playing).toBe(true);
    const l = await listen(page);
    expect(l.listen).toMatchObject({ kind: 'loop', id: c.id });
    expect(l.listen.from).toBeCloseTo(c.start, 6);
    expect(l.listen.until).toBeCloseTo(c.start + c.duration, 6);
    await expect(page.locator('#hsListenFlag')).toHaveAttribute('aria-label', /Ascolto ripetuto/);
    await expect(page.locator('#hsLoopBand')).toBeAttached();
    await expect(page.locator('#hsInspLoop')).toHaveAttribute('aria-pressed', 'true');
    // Il segno dell'ascolto ripetuto non aggiunge righe alla barra rispetto a un ascolto normale
    // (che a 1366 px già va su due righe: limite precedente, documentato).
    const rows = h => Math.round(h / 38);
    expect(rows((await page.locator('.hs-mix-tools').boundingBox()).height)).toBeLessThanOrEqual(Math.max(1, rows(barPlaying)));
    // Oltre la fine dell'intervallo l'ascolto riparte dall'inizio (posizione di nuovo dentro l'intervallo).
    await page.waitForTimeout((c.duration + 0.6) * 1000);
    const again = await listen(page);
    expect(again.listen && again.listen.kind).toBe('loop');
    if (again.playing) { expect(again.pos).toBeGreaterThanOrEqual(c.start - 1e-6); expect(again.pos).toBeLessThanOrEqual(c.start + c.duration + 1e-6); }
    // Di nuovo: si ferma; nessun segno resta.
    await page.locator('#hsInspLoop').click();
    await expect.poll(async () => (await listen(page)).playing).toBe(false);
    await expect(page.locator('#hsListenFlag')).toHaveCount(0);
    await expect(page.locator('#hsLoopBand')).toHaveCount(0);
    expect((await listen(page)).listen).toBeNull();
    expect(JSON.stringify((await S_(page)).edits)).toBe(edits);
  });

  test('solo la clip: una volta, poi si ferma; «Ascolta da qui» prosegue oltre la clip', async ({ page }) => {
    const c = await voiceA(page);
    await page.locator('#hsInspSolo').click();
    await expect.poll(async () => (await listen(page)).playing).toBe(true);
    expect((await listen(page)).listen).toMatchObject({ kind: 'solo', id: c.id, track: 'voce' });
    await expect(page.locator('#hsListenFlag')).toHaveAttribute('aria-label', /sola clip/);
    await expect.poll(async () => (await listen(page)).playing, { timeout: (c.duration + 3) * 1000 }).toBe(false);
    expect((await listen(page)).listen).toBeNull();
    await page.locator('#hsInspPlay').click();
    await expect.poll(async () => (await listen(page)).playing).toBe(true);
    await page.waitForTimeout((c.duration + 0.8) * 1000);
    const l = await listen(page);
    expect(l.playing).toBe(true);
    expect(l.pos).toBeGreaterThan(c.start + c.duration);
    expect(l.listen).toBeNull();
    await page.locator('#hsPlayBtn').click();
  });

  test('zoom sulla clip e ritorno con «Adatta»', async ({ page }) => {
    const c = await voiceA(page);
    const fit = await page.evaluate(() => window.HSW.studioApi.state.montage.pps);
    await page.locator('#hsInspZoom').click();
    const pps = await page.evaluate(() => window.HSW.studioApi.state.montage.pps);
    expect(pps).toBeGreaterThan(fit * 2);
    const box = await page.locator(`.hs-clip[data-clip="${c.id}"]`).boundingBox();
    const view_ = await page.locator('#hsScroller').boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(view_.x);
    expect(box.x + box.width).toBeLessThanOrEqual(view_.x + view_.width + 1);
    expect(box.width).toBeGreaterThan(view_.width * 0.5);
    await page.locator('#hsZoomFit').click();
    expect(await page.evaluate(() => window.HSW.studioApi.state.montage.pps)).toBeCloseTo(fit, 6);
  });
});

// ------------------------------------------------------------------ persistenza ed esportazione (fase D)
test.describe('Volume nel tempo: persistenza, archivi, esportazione', () => {
  async function withCurve(page, track, preset) {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await page.evaluate(t => window.HSW.studioApi.compose().clips.find(c => c.track === t && c.source).id, track);
    await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 10, y: 8 } });
    await page.locator('#hsEnvEdit').click();
    await form(page, preset).click();
    if (await page.locator('#hsAsk').count()) await page.locator('#hsAskOk').click();
    await page.keyboard.press('Escape');
    return id;
  }

  test('archivio riaperto in un browser pulito: curve di voce e ambiente identiche, nessuna da rivedere (registrazioni con nuovi identificativi)', async ({ page, browser }) => {
    const voice = await withCurve(page, 'voce', 'crescendo');
    const amb = await page.evaluate(() => window.HSW.studioApi.compose().clips.find(c => c.track === 'ambienti' && c.source).id);
    await page.locator(`.hs-clip[data-clip="${amb}"]`).click({ position: { x: 30, y: 8 } });
    await page.locator('#hsEnvEdit').click();
    // Entrata e uscita graduali: forma della curva al posto delle dissolvenze generate.
    await form(page, 'entrata-uscita').click();
    await page.keyboard.press('Escape');
    const before = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose().clips.filter(c => c.env).map(c => ({ id: c.id, env: c.env, fadeIn: c.fadeIn, fadeOut: c.fadeOut, owns: !!c.envOwnsFades })))));
    expect(before.map(c => c.owns)).toEqual([true, true]);
    expect(before).toHaveLength(2);
    const zip = await download(page, () => exportMenu(page, 'project'));
    const ctx = await browser.newContext();
    const q = await ctx.newPage();
    await openApp(q);
    await q.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await expect(q.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    await view(q, 'montaggio');
    const after = await q.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));
    expect(after.clips.filter(c => c.env).map(c => ({ id: c.id, env: c.env, fadeIn: c.fadeIn, fadeOut: c.fadeOut, owns: !!c.envOwnsFades }))).toEqual(before);
    expect(after.clips.filter(c => c.envStale)).toEqual([]);
    expect(after.warnings.filter(w => w.type === 'volume-da-rivedere')).toEqual([]);
    await expect(q.locator(`.hs-clip[data-clip="${voice}"] .hs-env-mark`)).toBeVisible();
    await ctx.close();
  });

  test('cambi della composizione: le clip si spostano con la loro curva; «Ripristina la composizione» la toglie solo su conferma ed è annullabile', async ({ page }) => {
    const id = await withCurve(page, 'ambienti', 'crescendo');
    const c0 = await clipNow(page, id);
    const v0 = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose().clips.find(c => c.track === 'voce' && c.source && c.brano))));
    await page.locator('#hsTabComp').click();
    await page.locator('#hsCompGap').fill('3');
    await page.locator('#hsCompGap').press('Enter');
    const v1 = await page.evaluate(id => JSON.parse(JSON.stringify(window.HSW.studioApi.compose().clips.find(c => c.id === id))), v0.id);
    const c1 = await clipNow(page, id);
    expect(c1.env).toEqual(c0.env); // stessa curva sull'asse del materiale, qualunque sia la nuova posizione
    expect(v1 || v0).toBeTruthy();
    await page.locator('#hsResetAll').click();
    await page.locator('#confirmOk').click();
    expect((await clipNow(page, id)).env).toBeUndefined();
    await page.keyboard.press('Control+z');
    expect((await clipNow(page, id)).env).toEqual(c0.env);
  });

  test('esportazione WAV e MP3: la curva c\'è, uguale al rendering di ascolto (±1 LSB), proporzionale in un tratto con il solo ambiente', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const tl = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));
    const amb = tl.clips.find(c => c.track === 'ambienti' && c.source);
    // Il tratto più lungo in cui suona solo l'ambiente (margine di 0,3 s dalle altre clip e dalle dissolvenze).
    const busy = tl.clips.filter(c => c.id !== amb.id && c.source).map(c => [c.start - 0.3, c.start + c.duration + 0.3]).sort((a, b) => a[0] - b[0]);
    let best = null, at = amb.start + amb.fadeIn + 0.3;
    const end = amb.start + amb.duration - amb.fadeOut - 0.3;
    for (const [s, e] of [...busy, [end, end]]) { const z = Math.min(s, end); if (z - at > (best ? best[1] - best[0] : 0)) best = [at, z]; at = Math.max(at, e); }
    expect(best[1] - best[0]).toBeGreaterThan(0.4);
    const plain = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
    // Curva al 50% costante sull'ambiente.
    await page.locator(`.hs-clip[data-clip="${amb.id}"]`).click({ position: { x: 30, y: 8 } });
    await page.locator('#hsEnvEdit').click();
    await form(page, 'costante').click();
    await page.locator(`.hs-clip[data-clip="${amb.id}"] .hs-env-pt[data-i="0"]`).focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('PageDown');
    await page.locator(`.hs-clip[data-clip="${amb.id}"] .hs-env-pt[data-i="1"]`).focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('PageDown');
    expect((await clipNow(page, amb.id)).env).toEqual([{ t: amb.offset, v: 0.5 }, { t: amb.offset + amb.duration, v: 0.5 }]);
    await page.keyboard.press('Escape');
    const wav = await exportAudio(page, 'master', { credits: false });
    const half = readWav(wav.buffer);
    const r0 = rms(plain.left, plain.rate, best[0], best[1]), r1 = rms(half.left, half.rate, best[0], best[1]);
    expect(r0).toBeGreaterThan(0.005);
    expect(r1 / r0).toBeCloseTo(0.5, 2);
    // Fuori dalla clip con la curva nulla cambia: voce A identica entro 1 LSB.
    const va = tl.clips.find(c => c.track === 'voce' && c.source && (c.start > amb.start + amb.duration || c.start + c.duration < amb.start));
    if (va) expect(rms(half.left, half.rate, va.start, va.start + va.duration)).toBeCloseTo(rms(plain.left, plain.rate, va.start, va.start + va.duration), 4);
    // Ascolto ed esportazione: stesso programmatore. Il rendering nella pagina coincide col WAV (±1 LSB).
    const pageRender = await page.evaluate(async ([a, b]) => {
      const A = await import(new URL('custom/studio/audio.js', location.href).href);
      const shared = await import(new URL('custom/studio/shared.js', location.href).href);
      const tl = window.HSW.studioApi.compose();
      const bufs = await shared.loadBuffers(tl);
      const r = await A.render(tl, bufs, A.EXPORT_RATE);
      const ch = r.getChannelData(0);
      return Array.from(ch.subarray(Math.round(a * r.sampleRate), Math.round(b * r.sampleRate)), v => Math.round(Math.max(-1, Math.min(1, v)) * 32767));
    }, best);
    const i0 = Math.round(best[0] * half.rate);
    let maxd = 0;
    for (let i = 0; i < pageRender.length; i++) maxd = Math.max(maxd, Math.abs(pageRender[i] - Math.round(half.left[i0 + i] * 32767)));
    expect(maxd).toBeLessThanOrEqual(1);
    // MP3 (narrazione): stesso rapporto, con la tolleranza della compressione.
    const mp3 = await exportAudio(page, 'narrazione', { credits: false });
    expect(mp3.name).toMatch(/\.mp3$/);
    const dec = await page.evaluate(async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const ctx = new OfflineAudioContext(1, 1, 44100);
      const buf = await ctx.decodeAudioData(bytes.buffer);
      return { rate: buf.sampleRate, data: Array.from(buf.getChannelData(0)) };
    }, mp3.buffer.toString('base64'));
    const r2 = rms(Float32Array.from(dec.data), dec.rate, best[0] + 0.05, best[1] - 0.05);
    expect(r2 / rms(plain.left, plain.rate, best[0] + 0.05, best[1] - 0.05)).toBeGreaterThan(0.4);
    expect(r2 / rms(plain.left, plain.rate, best[0] + 0.05, best[1] - 0.05)).toBeLessThan(0.62);
    test.info().annotations.push({ type: 'misure', description: `tratto ${best.map(x => x.toFixed(2)).join('–')} s; WAV curva/senza ${(r1 / r0).toFixed(4)}; pagina vs WAV max ${maxd} LSB; MP3/WAV senza ${(r2 / rms(plain.left, plain.rate, best[0] + 0.05, best[1] - 0.05)).toFixed(3)}` });
  });
});

// ------------------------------------------------------------------ dissolvenze come forme della curva (07/12/2026)
// Doppio clic = Volume nel tempo; entrate e uscite graduali sono forme della curva (punti
// ordinari); le dissolvenze del sistema precedente restano solo come compatibilità;
// abbassamento automatico distinto. Nessuna seconda modalità.
const inClip = (page, id, sel) => page.locator(`.hs-clip[data-clip="${id}"] ${sel}`);
const overlap = (p, q) => !(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y);
const viewState = page => page.evaluate(() => { const S = window.HSW.studioApi.state; return { seek: S.seek, pps: S.montage.pps, playing: !!(S.player && !S.player.ended), envEdit: S.montage.envEdit || null, selected: S.montage.selected || null, scrollLeft: document.querySelector('#hsScroller').scrollLeft }; });
const firstId = (page, pred) => page.evaluate(p => {
  const clips = window.HSW.studioApi.compose().clips;
  const c = p === 'ambiente' ? clips.find(c => c.track === 'ambienti' && c.source) : p === 'voce' ? clips.find(c => c.track === 'voce' && c.source) : p === 'effetto' ? clips.find(c => c.track === 'effetti' && c.source) : clips.find(c => !c.source);
  return c ? c.id : null;
}, pred);
/** Testina in un istante (come la scala dei tempi), poi ridisegno. */
const setSeek = (page, t) => page.evaluate(async t => {
  window.HSW.studioApi.state.seek = t;
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  Mo.renderMix();
}, t);

/**
 * Ambiente con curva (un punto interno aggiunto alle sue entrate e uscite generate, che
 * diventano punti alla prima modifica) e abbassamento automatico.
 */
async function allThree(page) {
  const id = await ambient(page);
  const c0 = await clipNow(page, id);
  expect(c0.fadeIn).toBeGreaterThan(0.05);
  expect(c0.fadeOut).toBeGreaterThan(0.05);
  await montage(page, 'duck'); // la clip resta selezionata (un secondo clic subito dopo sarebbe un doppio clic)
  await page.locator('#hsEnvEdit').click();
  const ov = await inClip(page, id, '.hs-env').boundingBox();
  await page.mouse.click(ov.x + ov.width * 0.5, ov.y + ov.height * 0.6);
  await page.keyboard.press('Escape');
  const c = await clipNow(page, id);
  expect(c.env).toHaveLength(5); // 0% → 100% (entrata), il punto nuovo, 100% → 0% (uscita)
  expect([c.fadeIn, c.fadeOut, c.envOwnsFades]).toEqual([0, 0, true]);
  return id;
}

test.describe('Doppio clic sulla clip: Volume nel tempo', () => {
  test('clip non selezionata e clip selezionata: entra; nessun punto salvato, testina, ascolto, zoom e scorrimento invariati; Esc esce e la clip resta selezionata', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const amb = await firstId(page, 'ambiente');
    const edits0 = (await S_(page)).edits;
    const v0 = await viewState(page);
    expect(v0.selected).not.toBe(amb);
    await page.locator(`.hs-clip[data-clip="${amb}"]`).dblclick({ position: { x: 120, y: 30 } });
    await expect(page.locator('#hsEnvEdit')).toHaveAttribute('aria-pressed', 'true');
    let v = await viewState(page);
    expect([v.envEdit, v.selected]).toEqual([amb, amb]);
    expect([v.seek, v.pps, v.playing, v.scrollLeft]).toEqual([v0.seek, v0.pps, false, v0.scrollLeft]);
    expect((await S_(page)).edits).toEqual(edits0); // nessun punto salvato, nessuno spostamento
    // Le entrate e uscite generate dell'ambiente si vedono come punti ordinari (non ancora salvati).
    await expect(inClip(page, amb, '.hs-env-pt[data-i]:not(.hs-env-edge)')).toHaveCount(2);
    await expect(inClip(page, amb, '.hs-env-fade')).toHaveCount(0);
    await page.keyboard.press('Escape');
    v = await viewState(page);
    expect([v.envEdit, v.selected]).toEqual([null, amb]);
    await expect(inClip(page, amb, '.hs-h')).toHaveCount(2); // di nuovo il montaggio: bordi di taglio
    // Clip già selezionata (la voce): stesso comportamento.
    const voice = await firstId(page, 'voce');
    await page.locator(`.hs-clip[data-clip="${voice}"]`).click({ position: { x: 40, y: 30 } });
    await page.waitForTimeout(600); // due clic separati non sono un doppio clic
    expect((await viewState(page)).envEdit).toBeNull();
    await page.locator(`.hs-clip[data-clip="${voice}"]`).dblclick({ position: { x: 40, y: 30 } });
    expect((await viewState(page)).envEdit).toBe(voice);
    expect((await S_(page)).edits).toEqual(edits0);
    await expect(inClip(page, voice, '.hs-env-pt[data-i]')).toHaveCount(0);
    // Il pulsante della scheda Clip resta (scopribile, accessibile).
    await expect(page.locator('#hsEnvEdit')).toHaveAccessibleName(/Fine/);
  });

  test('clip con curva esistente: la curva resta; nell\'editor il doppio clic su un punto o sulla linea non fa uscire né crea punti in più', async ({ page }) => {
    const id = await allThree(page);
    const env0 = (await clipNow(page, id)).env;
    const voice = await firstId(page, 'voce');
    await page.locator(`.hs-clip[data-clip="${voice}"]`).click({ position: { x: 40, y: 30 } });
    await page.waitForTimeout(600);
    await page.locator(`.hs-clip[data-clip="${id}"]`).dblclick({ position: { x: 200, y: 30 } });
    expect((await viewState(page)).envEdit).toBe(id);
    expect((await clipNow(page, id)).env).toEqual(env0);
    await page.waitForTimeout(600);
    await inClip(page, id, '.hs-env-pt:not(.hs-env-edge)').nth(1).dblclick();
    expect((await viewState(page)).envEdit).toBe(id);
    expect((await clipNow(page, id)).env).toEqual(env0);
    // Sulla linea, lontano dai punti: il primo clic aggiunge un punto (è il clic), il secondo lo prende.
    await page.waitForTimeout(600);
    const ov = await inClip(page, id, '.hs-env').boundingBox();
    await page.mouse.dblclick(ov.x + ov.width * 0.3, ov.y + ov.height * 0.3);
    expect((await viewState(page)).envEdit).toBe(id);
    expect((await clipNow(page, id)).env).toHaveLength(env0.length + 1);
  });

  test('segnaposto senza audio: nessun editor del volume', async ({ page }) => {
    await openDemo(page);
    await view(page, 'montaggio');
    const ph = await firstId(page, 'segnaposto');
    expect(ph).toBeTruthy();
    await page.locator(`.hs-clip[data-clip="${ph}"]`).dblclick({ position: { x: 20, y: 20 } });
    expect((await viewState(page)).envEdit).toBeNull();
    await expect(page.locator('#hsEnvEdit')).toHaveCount(0);
  });

  test('non agisce sui bordi di taglio; trascinare sposta ancora la clip', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await firstId(page, 'ambiente');
    await page.locator(`.hs-clip[data-clip="${id}"]`).click({ position: { x: 30, y: 8 } });
    const edits0 = (await S_(page)).edits;
    await page.waitForTimeout(600);
    await inClip(page, id, '.hs-h-r').dblclick();
    expect((await viewState(page)).envEdit).toBeNull();
    expect((await S_(page)).edits).toEqual(edits0);
    await page.waitForTimeout(600);
    const c0 = await clipNow(page, id);
    const box = await page.locator(`.hs-clip[data-clip="${id}"]`).boundingBox();
    await page.mouse.move(box.x + 150, box.y + 30);
    await page.mouse.down(); await page.mouse.move(box.x + 230, box.y + 30, { steps: 5 }); await page.mouse.up();
    expect((await clipNow(page, id)).start).toBeGreaterThan(c0.start);
    expect((await viewState(page)).envEdit).toBeNull();
  });
});

test.describe('Volume nel tempo: dissolvenze come forme della curva', () => {
  test('montaggio (stato neutro): nessun controllo della curva o delle dissolvenze; un solo segno per il volume, uno distinto per l\'abbassamento', async ({ page }) => {
    const id = await allThree(page);
    for (const sel of ['.hs-env-pt', '.hs-env', '.hs-env-fade', '.hs-env-fade-tag', '.hs-env-duck', '.hs-f']) await expect(inClip(page, id, sel), sel).toHaveCount(0);
    await expect(inClip(page, id, '.hs-h')).toHaveCount(2);
    await expect(inClip(page, id, '.hs-badge')).toHaveCount(2);
    const vol = inClip(page, id, '.hs-badge[data-badge=volume]');
    await expect(vol).toBeVisible();
    const label = await vol.getAttribute('aria-label');
    expect(label).toContain('curva di 5 punti');
    expect(label).not.toContain('dissolvenza'); // le dissolvenze sono punti della curva
    expect(await vol.getAttribute('data-op')).toBeNull();
    await expect(inClip(page, id, '.hs-badge[data-badge=abbassamento]')).toBeVisible();
    // Scheda Clip fuori dall'editor: nessun campo di dissolvenza, nessun avviso (non pertinente).
    for (const sel of ['#hsInspFadeIn', '#hsInspFadeOut', '#hsEnvFades', '#hsEnvLegacy']) await expect(page.locator(sel), sel).toHaveCount(0);
    // Micro-attacchi tecnici (non regolati a mano) e nessuna curva: nessun segno.
    const fx = await firstId(page, 'effetto');
    await expect(page.locator(`.hs-clip[data-clip="${fx}"] .hs-badge`)).toHaveCount(0);
    // Una dissolvenza del sistema precedente (progetto di una versione passata): segno del volume.
    await montage(page, 'legacy', { id: fx, patch: { fadeOut: 0.7 } });
    const fxNow = await clipNow(page, fx);
    await expect(page.locator(`.hs-clip[data-clip="${fx}"] .hs-badge[data-badge=volume]`)).toHaveAttribute('aria-label', new RegExp(`uscita ${fxNow.fadeOut.toFixed(2).replace('.', ',')} s \\(sistema precedente\\)`));
  });

  test('editor: solo curva e punti, nessuna zona di dissolvenza; controlli dei bordi esatti e afferrabili; punti senza sovrapposizioni', async ({ page }) => {
    const id = await allThree(page);
    await page.locator('#hsEnvEdit').click();
    for (const sel of ['.hs-h', '.hs-badge', '.hs-env-duck', '.hs-env-comb', '.hs-f', '.hs-env-fade', '.hs-env-fade-tag']) await expect(inClip(page, id, sel), sel).toHaveCount(0);
    for (const sel of ['#hsInspFadeIn', '#hsInspFadeOut', '#hsEnvFades', '#hsFadeQuickIn', '#hsFadeInToPts', '#hsEnvPreset', '#hsEnvApply', '#hsEnvLegacy']) await expect(page.locator(sel), sel).toHaveCount(0);
    const clip = await page.locator(`.hs-clip[data-clip="${id}"]`).boundingBox();
    const start = await inClip(page, id, '.hs-env-edge[data-edge=start]').boundingBox();
    const end = await inClip(page, id, '.hs-env-edge[data-edge=end]').boundingBox();
    expect(Math.abs(start.x + start.width / 2 - clip.x)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(end.x + end.width / 2 - (clip.x + clip.width))).toBeLessThanOrEqual(1.5);
    const inner = await inClip(page, id, '.hs-env-pt:not(.hs-env-edge)').nth(1).boundingBox();
    expect(start.height).toBeGreaterThan(inner.height);
    // Area cliccabile più ampia del segno: 9 px dentro la clip e 6 px sopra il segno colpiscono ancora il controllo.
    for (const [b, edge] of [[start, 'start'], [end, 'end']]) {
      const cx = b.x + b.width / 2 + (edge === 'start' ? 9 : -9), cy = b.y + b.height / 2;
      for (const y of [cy, b.y - 6]) {
        const hit = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); const p = e && e.closest('.hs-env-pt'); return p ? p.dataset.edge || 'interno' : e && e.className; }, [cx, y]);
        expect(hit, `${edge} a ${y}`).toBe(edge);
      }
    }
    // Nessuna sovrapposizione fra i punti interni e i controlli dei bordi.
    const inners = await inClip(page, id, '.hs-env-pt:not(.hs-env-edge)').evaluateAll(n => n.map(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }));
    expect(inners).toHaveLength(3);
    for (const p of inners) expect(overlap(p, start) || overlap(p, end)).toBe(false);
    // Nel tratto dell'entrata un clic aggiunge un punto della curva, come ovunque.
    const n0 = (await clipNow(page, id)).env.length;
    const rampW = (inners[0].x + inners[0].width / 2) - clip.x;
    await page.mouse.click(clip.x + rampW * 0.5, (await inClip(page, id, '.hs-env').boundingBox()).y + 20);
    expect((await clipNow(page, id)).env).toHaveLength(n0 + 1);
    // Controllo di fine: solo verticale, resta sul bordo.
    const endNow = await inClip(page, id, '.hs-env-edge[data-edge=end]').boundingBox();
    await page.mouse.move(endNow.x + endNow.width / 2, endNow.y + endNow.height / 2);
    await page.mouse.down();
    await page.mouse.move(endNow.x - 60, endNow.y + endNow.height / 2 - 30, { steps: 5 });
    await page.mouse.up();
    const c = await clipNow(page, id);
    expect(c.env[c.env.length - 1].t).toBeCloseTo(c.offset + c.duration, 3);
    expect(c.env[c.env.length - 1].v).toBeGreaterThan(0);
    // Valore al bordo non nullo: resta solo il micro-attacco tecnico contro i clic (50 ms).
    expect(c.fadeOut).toBe(0.05);
    // Valore mantenuto fino al bordo: tratto tratteggiato e controllo vuoto.
    await inClip(page, id, '.hs-env-edge[data-edge=end]').focus();
    await page.keyboard.press('Delete');
    await expect(inClip(page, id, '.hs-env-edge[data-edge=end]')).not.toHaveClass(/hs-env-edge-set/);
    await expect(inClip(page, id, '.hs-env-held')).toHaveCount(1);
  });

  test('sei forme con anteprima: punti ordinari, nessuna dissolvenza parametrica; sostituire una curva chiede conferma; annulla/ripeti; ripristino', async ({ page }) => {
    const id = await ambient(page);
    const c = await clipNow(page, id);
    expect(c.fadeIn).toBeGreaterThan(0.05);
    await page.locator('#hsEnvEdit').click();
    expect(await page.locator('#hsEnvForms .hs-env-form').evaluateAll(b => b.map(x => x.dataset.preset))).toEqual(PRESET_KEYS);
    await expect(page.locator('#hsEnvForms .hs-env-form svg polyline')).toHaveCount(6);
    // Dal 07/12/2026 i pulsanti mostrano un nome breve (e solo il disegno sotto i 1366 px): il nome intero è quello accessibile.
    expect(await page.locator('#hsEnvForms .hs-env-form').evaluateAll(b => b.map(x => x.getAttribute('aria-label')))).toEqual(['Volume costante', 'Entrata graduale', 'Uscita graduale', 'Entrata e uscita graduali', 'Adatta alla voce', 'Crescendo']);
    // Crescendo: le dissolvenze generate dell'ambiente si sostituiscono senza domande (con un messaggio).
    await form(page, 'crescendo').click();
    await expect(page.locator('#hsAsk')).toHaveCount(0);
    await expect(page.locator('#hsMixStatus')).toContainText('dissolvenze generate');
    let now = await clipNow(page, id);
    expect(now.env).toEqual([{ t: 0, v: 0.3 }, { t: c.duration, v: 1 }]);
    expect([now.fadeIn, now.fadeOut, now.envOwnsFades]).toEqual([0.01, 0.05, true]); // solo i micro-attacchi
    const e = (await S_(page)).edits[id];
    expect([e.fadeIn, e.fadeOut, e.env.fades]).toEqual([undefined, undefined, 'curva']); // nessuna dissolvenza parametrica creata
    // Ora c'è una curva personalizzata: un'altra forma chiede prima di sostituirla.
    await form(page, 'costante').click();
    await expect(page.locator('#hsAsk')).toContainText('curva personalizzata');
    await page.locator('#hsAskCancel').click();
    expect((await clipNow(page, id)).env).toEqual(now.env);
    await form(page, 'costante').click();
    await page.locator('#hsAskOk').click();
    now = await clipNow(page, id);
    expect(now.env).toEqual([{ t: 0, v: 1 }, { t: c.duration, v: 1 }]);
    await expect(inClip(page, id, '.hs-env-pt[data-i]')).toHaveCount(2);
    // Entrata graduale: tre punti, durata della rampa ripresa dall'entrata generata.
    await form(page, 'entrata').click();
    await page.locator('#hsAskOk').click();
    now = await clipNow(page, id);
    expect(now.env).toEqual([{ t: 0, v: 0 }, { t: +c.fadeIn.toFixed(3), v: 1 }, { t: c.duration, v: 1 }]);
    expect([now.fadeIn, now.fadeOut]).toEqual([0, 0.05]);
    // Entrata e uscita graduali: quattro punti, valore 0 ai due bordi → nessun micro-attacco.
    await form(page, 'entrata-uscita').click();
    await page.locator('#hsAskOk').click();
    now = await clipNow(page, id);
    expect(now.env.map(p => p.v)).toEqual([0, 1, 1, 0]);
    expect([now.fadeIn, now.fadeOut]).toEqual([0, 0]);
    // I punti delle forme si modificano direttamente: l'uscita più lunga spostando il suo punto.
    await inClip(page, id, '.hs-env-pt[data-i="2"]').focus();
    await page.keyboard.press('Shift+ArrowLeft');
    const moved = await clipNow(page, id);
    expect(moved.env[2].t).toBeCloseTo(now.env[2].t - 1, 3);
    // Annulla/ripeti: un passo per operazione.
    await page.locator('#hsEnvState').click();
    await page.keyboard.press('Control+z');
    expect((await clipNow(page, id)).env).toEqual(now.env);
    await page.keyboard.press('Control+z');
    expect((await clipNow(page, id)).env.map(p => p.v)).toEqual([0, 1, 1]);
    await page.keyboard.press('Control+y');
    expect((await clipNow(page, id)).env).toEqual(now.env);
    // «Ripristina il volume» (Altre operazioni): niente curva, di nuovo le dissolvenze generate.
    await openMore(page);
    await page.locator('#hsEnvReset').click();
    const reset = await clipNow(page, id);
    expect([reset.env, reset.envOwnsFades, reset.fadeIn, reset.fadeOut]).toEqual([undefined, undefined, c.fadeIn, c.fadeOut]);
    expect((await S_(page)).edits[id]).toBeUndefined();
    await expect(page.locator('#hsEnvReset')).toBeDisabled();
    await page.keyboard.press('Control+z');
    const back = await clipNow(page, id);
    expect([back.env, back.envOwnsFades]).toEqual([now.env, true]);
  });

  test('forme su clip brevissime: rampe proporzionate, almeno 10 ms fra i punti, mai oltre metà clip', async ({ page }) => {
    const out = await page.evaluate(async keys => {
      const E = await import(new URL('custom/studio/envelope.js', location.href).href);
      const M = await import(new URL('custom/studio/model.js', location.href).href);
      const r = {};
      for (const D of [0.05, 0.1, 0.5, 3, 30]) for (const k of keys.filter(k => k !== 'voce')) {
        const c = { id: 'x', start: 1, offset: 0.2, duration: D };
        r[`${k}@${D}`] = M.cleanEnvelope(E.presetPoints(k, c));
      }
      return r;
    }, PRESET_KEYS);
    for (const [key, pts] of Object.entries(out)) {
      const D = +key.split('@')[1];
      expect(pts[0].t, key).toBeCloseTo(0.2, 6);
      expect(pts.at(-1).t, key).toBeCloseTo(0.2 + D, 6);
      for (let i = 1; i < pts.length; i++) expect(Math.round((pts[i].t - pts[i - 1].t) * 1000), key).toBeGreaterThanOrEqual(10);
    }
    // Rampe: 25% della clip (una) o 20% (entrambe), al più 2 s; mai più di metà clip.
    expect(out['entrata@3'].map(p => p.t)).toEqual([0.2, 0.95, 3.2]);
    expect(out['entrata@30'].map(p => p.t)).toEqual([0.2, 2.2, 30.2]);
    expect(out['entrata-uscita@0.05'].map(p => p.v)).toEqual([0, 1, 1, 0]);
    expect(out['entrata-uscita@0.1'].map(p => p.t)).toEqual([0.2, 0.22, 0.28, 0.3]);
    expect(out['uscita@0.5'].map(p => p.t)).toEqual([0.2, 0.575, 0.7]);
    expect(out['crescendo@0.05']).toEqual([{ t: 0.2, v: 0.3 }, { t: 0.25, v: 1 }]);
  });

  test('«Aggiungi punto alla testina» (Altre operazioni): all\'istante esatto, sul valore della curva, nessun doppione; testina fuori dalla clip: spiegato; tastiera', async ({ page }) => {
    const id = await voiceClip(page);
    const c = await clipNow(page, id);
    await page.locator('#hsEnvEdit').click();
    await form(page, 'crescendo').click();
    // Testina fuori dalla clip: disabilitato e spiegato.
    await setSeek(page, c.start + c.duration + 2);
    await openMore(page);
    await expect(page.locator('#hsEnvAdd')).toBeDisabled();
    await expect(page.locator('#hsEnvAddWhy')).toContainText('fuori dalla clip');
    // Dentro la clip, da tastiera.
    const t = +(c.start + c.duration * 0.37).toFixed(3);
    await setSeek(page, t);
    await expect(page.locator('#hsEnvAdd')).toBeEnabled();
    await page.locator('#hsEnvAdd').focus();
    await page.keyboard.press('Enter');
    const env = (await clipNow(page, id)).env;
    expect(env).toHaveLength(3);
    const u = t - c.start + c.offset;
    expect(env[1].t).toBeCloseTo(u, 3);
    expect(env[1].v).toBeCloseTo(0.3 + 0.7 * (env[1].t - c.offset) / c.duration, 3); // il valore della curva lì: il suono non cambia
    await expect(page.locator('#hsEnvVal')).toBeVisible(); // il punto nuovo è selezionato
    // Di nuovo nello stesso istante: nessun doppione, il punto esistente si seleziona.
    const undo = (await S_(page)).undo;
    await page.locator('#hsEnvAdd').click();
    expect((await clipNow(page, id)).env).toHaveLength(3);
    expect((await S_(page)).undo).toBe(undo);
    await expect(page.locator('#hsMixStatus')).toContainText('già un punto');
    // A meno di 10 ms da un punto: lo stesso (rispetta la distanza minima).
    await setSeek(page, t + 0.006);
    await page.locator('#hsEnvAdd').click();
    expect((await clipNow(page, id)).env).toHaveLength(3);
    expect((await S_(page)).undo).toBe(undo);
  });

  test('sistema precedente, caso esatto: nessuna conversione all\'apertura; punti mostrati, convertiti a suono identico solo alla prima modifica; la forma non raddoppia l\'attenuazione', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const fx = await firstId(page, 'effetto');
    const g = await clipNow(page, fx);
    await montage(page, 'legacy', { id: fx, patch: { fadeOut: 0.7 } });
    const e0 = (await S_(page)).edits[fx];
    const c0 = await clipNow(page, fx);
    expect(c0.fadeOut).toBeCloseTo(Math.min(0.7, c0.duration / 2), 6);
    await page.locator(`.hs-clip[data-clip="${fx}"]`).click({ position: { x: 10, y: 8 } });
    await expect(page.locator('#hsEnvLegacy')).toHaveCount(0); // riproducibile con i punti: nessun avviso
    await page.locator('#hsEnvEdit').click();
    // Uscita mostrata come due punti ordinari; il progetto non cambia aprendo l'editor.
    await expect(inClip(page, fx, '.hs-env-fade')).toHaveCount(0);
    await expect(inClip(page, fx, '.hs-env-pt[data-i]')).toHaveCount(2);
    await expect(page.locator('#hsEnvState')).toContainText(/^Uscita \d/);
    await page.keyboard.press('Escape');
    expect((await S_(page)).edits[fx]).toEqual(e0);
    expect((await clipNow(page, fx)).fadeOut).toBe(c0.fadeOut);
    // «Uscita graduale» su questa clip: chiede, la sostituisce; la durata precedente resta nei dati ma non agisce più.
    await page.locator('#hsEnvEdit').click();
    await form(page, 'uscita').click();
    await expect(page.locator('#hsAsk')).toContainText('sistema precedente');
    await page.locator('#hsAskOk').click();
    const e1 = (await S_(page)).edits[fx];
    expect(e1.fadeOut).toBe(0.7); // nessun dato cancellato
    expect(e1.env.fades).toBe('curva');
    const c1 = await clipNow(page, fx);
    expect([c1.fadeIn, c1.fadeOut]).toEqual([g.fadeIn, 0]); // l'uscita è solo nei punti: nessuna doppia attenuazione
    expect(c1.env.at(-1).v).toBe(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    expect((await S_(page)).edits[fx]).toEqual(e0);
    expect((await clipNow(page, fx)).fadeOut).toBe(c0.fadeOut);
  });

  test('sistema precedente, caso non esatto: avviso, la dissolvenza resta (anche modificando i punti); «Passa alla curva» solo per scelta, con conferma, annullabile', async ({ page }) => {
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const fx = await firstId(page, 'effetto');
    const g = await clipNow(page, fx);
    const D = g.duration;
    // Progetto di una versione precedente: curva in salita e dissolvenza in entrata nello stesso tratto.
    await montage(page, 'legacy', { id: fx, patch: { fadeIn: 0.4, env: { points: [{ t: 0, v: 0.3 }, { t: D, v: 1 }], src: g.source } } });
    const e0 = (await S_(page)).edits[fx];
    const c0 = await clipNow(page, fx);
    expect(c0.fadeIn).toBeCloseTo(Math.min(0.4, D / 2), 6);
    await page.locator(`.hs-clip[data-clip="${fx}"]`).click({ position: { x: 10, y: 8 } });
    await expect(page.locator('#hsEnvLegacy')).toContainText('Questa clip utilizza una dissolvenza del sistema precedente.');
    await page.locator('#hsEnvEdit').click();
    await expect(page.locator('#hsEnvLegacy')).toBeVisible();
    await expect(inClip(page, fx, '.hs-env-fade')).toHaveCount(1); // la sua zona, non trascinabile
    // Un punto in più: la dissolvenza precedente resta com'è (nessun marcatore, nessuna conversione).
    const ov = await inClip(page, fx, '.hs-env').boundingBox();
    await page.mouse.click(ov.x + ov.width * 0.75, ov.y + ov.height * 0.5);
    const e = (await S_(page)).edits[fx];
    expect(e.env.points).toHaveLength(3);
    expect([e.env.fades, e.fadeIn]).toEqual([undefined, 0.4]);
    expect((await clipNow(page, fx)).fadeIn).toBe(c0.fadeIn);
    // «Passa alla curva»: conferma che dichiara il cambiamento; Annulla non cambia nulla.
    await page.locator('#hsEnvSwitch').click();
    await expect(page.locator('#hsAsk')).toContainText('non si può riprodurre');
    await page.locator('#hsAskCancel').click();
    expect((await S_(page)).edits[fx]).toEqual(e);
    await page.locator('#hsEnvSwitch').click();
    await page.locator('#hsAskOk').click();
    const e2 = (await S_(page)).edits[fx];
    expect([e2.env.fades, e2.fadeIn, e2.env.points]).toEqual(['curva', 0.4, e.env.points]); // dato conservato, neutralizzato
    const c2 = await clipNow(page, fx);
    expect(c2.fadeIn).toBe(0.01); // valore al bordo 30%: solo il micro-attacco
    await expect(page.locator('#hsEnvLegacy')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+z');
    expect((await S_(page)).edits[fx]).toEqual(e);
    await page.keyboard.press('Control+z');
    expect((await S_(page)).edits[fx]).toEqual(e0);
  });

  test('abbassamento automatico: resta un trattamento a parte; solo descritto, anteprima facoltativa, ascolto senza abbassamento', async ({ page }) => {
    const id = await allThree(page);
    await page.locator(`.hs-clip[data-clip="${id}"]`).dblclick({ position: { x: 200, y: 30 } });
    await expect(page.locator('#hsEnvContext')).toContainText('8 dB');
    await expect(inClip(page, id, '.hs-env-duck')).toHaveCount(0);
    await openMore(page);
    await page.locator('#hsEnvPreview').check();
    expect(await inClip(page, id, '.hs-env-duck').count()).toBeGreaterThan(0);
    await expect(inClip(page, id, '.hs-env-comb')).toHaveCount(1);
    await page.locator('#hsEnvPreview').uncheck();
    await expect(page.locator('#hsEnvNoDuck')).toBeVisible();
    // La curva non spegne l'abbassamento.
    expect((await S_(page)).post.duck).toBe(true);
  });
});

test('semantica temporale (modello e motore, materiale di 20 s): punti sul materiale; dissolvenze precedenti ai bordi; conversione esatta', async ({ page }) => {
  test.setTimeout(150000); // molti rendering di 23 s confrontati campione per campione
  const SRC = { s: { seconds: 20, value: 0.5 } };
  const base = { id: 'x', track: 'effetti', kind: 'effetto', start: 1, duration: 20, sourceDuration: 20, offset: 0, gain: 1, fadeIn: 0.01, fadeOut: 0.05, loop: false, source: 's' };
  const ramp = { points: [{ t: 0, v: 0 }, { t: 4, v: 1 }], src: 's' }; // l'entrata di 4 s come punti
  const owned = { ...ramp, fades: 'curva' };
  const cases = {
    // Sistema precedente (nessun marcatore): dissolvenza riferita al bordo.
    fade: { fadeIn: 4 }, fadeCut6: { fadeIn: 4, trimIn: 6 }, fadeCut2: { fadeIn: 4, trimIn: 2 }, fadeEnd: { fadeOut: 4, trimOut: 5 },
    fadeShort: { fadeIn: 4, fadeOut: 4, trimIn: 6, trimOut: 13 }, fadeBack: { fadeIn: 4 }, fadeMoved: { fadeIn: 4, dStart: 3 },
    pts: { fadeIn: 0, env: ramp }, ptsCut6: { fadeIn: 0, env: ramp, trimIn: 6 }, ptsCut2: { fadeIn: 0, env: ramp, trimIn: 2 },
    // Nuovo: la curva possiede le dissolvenze; la durata precedente (4 s) resta nei dati, neutralizzata.
    own: { fadeIn: 4, env: owned }, ownCut6: { fadeIn: 4, env: owned, trimIn: 6 }, ownCut2: { fadeIn: 4, env: owned, trimIn: 2 }, ownBack: { fadeIn: 4, env: owned, trimIn: 0 },
    ownMoved: { fadeIn: 4, env: owned, dStart: 3 }, ownNone: { env: { points: [], src: 's', fades: 'curva' } },
    // Due rampe che si toccano a metà di una clip di 1 s (dissolvenze sovrapposte), convertite.
    ownShort: { fadeIn: 4, fadeOut: 4, trimIn: 6, trimOut: 13, env: { points: [{ t: 6, v: 0 }, { t: 6.5, v: 1 }, { t: 7, v: 0 }], src: 's', fades: 'curva' } }
  };
  const C = await page.evaluate(async ([base, cases]) => {
    const M = await import(new URL('custom/studio/model.js', location.href).href);
    const out = {};
    for (const [k, e] of Object.entries(cases)) { const c = M.applyEdit(base, e); out[k] = { start: c.start, duration: c.duration, offset: c.offset, fadeIn: c.fadeIn, fadeOut: c.fadeOut, ...(c.env ? { env: c.env } : {}) }; }
    return out;
  }, [base, cases]);
  // Modello, sistema precedente: la dissolvenza è una durata dal bordo; su una clip corta vale al più metà clip, il valore salvato resta.
  expect([C.fadeCut6.start, C.fadeCut6.duration, C.fadeCut6.offset, C.fadeCut6.fadeIn]).toEqual([7, 14, 6, 4]);
  expect([C.fadeShort.duration, C.fadeShort.fadeIn, C.fadeShort.fadeOut]).toEqual([1, 0.5, 0.5]);
  expect(C.fadeBack.fadeIn).toBe(4);
  expect(C.ptsCut6.env).toEqual(ramp.points); // punti conservati anche nella parte tagliata
  // Modello, nuovo: bordo a 0 → nessuna dissolvenza; bordo non nullo → micro-attacco (10 ms / 50 ms); brevi invariate.
  expect([C.own.fadeIn, C.own.fadeOut]).toEqual([0, 0.05]);
  expect([C.ownCut6.fadeIn, C.ownCut2.fadeIn, C.ownBack.fadeIn, C.ownNone.fadeIn]).toEqual([0.01, 0.01, 0, 0.01]);
  expect([C.ownShort.fadeIn, C.ownShort.fadeOut]).toEqual([0, 0]);
  const at = async (c, probe, keep = false) => renderIn(page, { duration: 23, sources: SRC, clips: [{ id: 'x', track: 'effetti', src: 's', ...c }], probe, keep });
  const v = async (c, probe) => (await at(c, probe)).values;
  const same = async (p, q) => { const a = await at(p, [], true), b = await at(q, [], true); let m = 0; for (let i = 0; i < a.all.length; i++) m = Math.max(m, Math.abs(a.all[i] - b.all[i])); return m; };
  // Sistema precedente: entrata di 4 s sempre dal bordo iniziale, anche dopo un taglio (dentro o oltre la rampa).
  expect(await v(C.fade, [2, 3, 5])).toEqual([expect.closeTo(0.125, 4), expect.closeTo(0.25, 4), expect.closeTo(0.5, 4)]);
  expect(await v(C.fadeCut6, [7 + 1, 7 + 2, 7 + 4])).toEqual([expect.closeTo(0.125, 4), expect.closeTo(0.25, 4), expect.closeTo(0.5, 4)]);
  expect(await v(C.fadeCut2, [3 + 2])).toEqual([expect.closeTo(0.25, 4)]);
  expect(await v(C.fadeMoved, [4 + 2])).toEqual([expect.closeTo(0.25, 4)]);
  expect(await v(C.fadeEnd, [14, 15])).toEqual([expect.closeTo(0.25, 4), expect.closeTo(0.125, 4)]);
  expect(await v(C.fadeShort, [7.25, 7.5, 7.75])).toEqual([expect.closeTo(0.25, 3), expect.closeTo(0.5, 3), expect.closeTo(0.25, 3)]);
  // Conversione esatta nel motore: punti con marcatore = dissolvenza precedente, campione per campione
  // (anche con la durata precedente ancora nei dati, e con due rampe che si toccano).
  expect(await same(C.fade, C.pts)).toBeLessThan(1e-4);
  expect(await same(C.fade, C.own)).toBeLessThan(1e-4);
  expect(await same(C.fadeShort, C.ownShort)).toBeLessThan(1e-4);
  // Nuovo, dopo un taglio: la rampa resta sul materiale. Tagliati 6 s: l'entrata è persa (voluto),
  // resta solo il micro-attacco di 10 ms; tagliati 2 s: si parte dal valore della curva (50%).
  expect(await v(C.ownCut6, [7.005, 7.02, 8])).toEqual([expect.closeTo(0.25, 2), expect.closeTo(0.5, 4), expect.closeTo(0.5, 4)]);
  expect(await v(C.ownCut2, [3.02, 5])).toEqual([expect.closeTo(0.2525, 3), expect.closeTo(0.5, 4)]);
  expect(await v(C.ptsCut6, [7.02, 8])).toEqual([expect.closeTo(0.5, 4), expect.closeTo(0.5, 4)]);
  // Clip spostata: la curva la segue. Ri-estesa: l'entrata ritorna, identica.
  expect(await v(C.ownMoved, [4 + 2])).toEqual([expect.closeTo(0.25, 4)]);
  expect(await same(C.own, C.ownBack)).toBe(0);
  // Ambiente ripetuto (materiale di 1 s, clip di 4 s): dissolvenze precedenti sui bordi della clip,
  // curva sull'asse continuo del materiale: nessuna delle due si ripete a ogni ciclo.
  const loop = await renderIn(page, { duration: 4, sources: { s: { seconds: 1, value: 0.5 } }, clips: [clip({ track: 'ambienti', loop: true, fadeIn: 1, fadeOut: 1 })], probe: [0.5, 1.5, 2.5, 3.5] });
  [0.25, 0.5, 0.5, 0.25].forEach((x, i) => expect(loop.values[i]).toBeCloseTo(x, 3));
  const L = await page.evaluate(async () => {
    const M = await import(new URL('custom/studio/model.js', location.href).href);
    const c = M.applyEdit({ id: 'x', track: 'ambienti', kind: 'ambiente', start: 0, duration: 4, sourceDuration: 1, offset: 0, gain: 1, fadeIn: 1, fadeOut: 1, loop: true, source: 's' },
      { env: { points: [{ t: 0, v: 0 }, { t: 1, v: 1 }, { t: 3, v: 1 }, { t: 4, v: 0 }], src: 's', fades: 'curva' } });
    return { fadeIn: c.fadeIn, fadeOut: c.fadeOut, env: c.env, loop: c.loop };
  });
  expect([L.fadeIn, L.fadeOut]).toEqual([0, 0]);
  const loopPts = await renderIn(page, { duration: 4, sources: { s: { seconds: 1, value: 0.5 } }, clips: [clip({ track: 'ambienti', ...L })], probe: [0.5, 1.5, 2.5, 3.5] });
  [0.25, 0.5, 0.5, 0.25].forEach((x, i) => expect(loopPts.values[i]).toBeCloseTo(x, 3));
});

test('esportazione WAV: le dissolvenze generate diventano punti alla prima modifica, stesso audio (±1 LSB); senza modifiche il progetto non cambia', async ({ page }) => {
  const id = await ambient(page);
  const edits0 = (await S_(page)).edits;
  const before = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
  // Aprire e chiudere l'editor, col doppio clic e con il pulsante, non cambia nulla.
  await page.locator(`.hs-clip[data-clip="${id}"]`).dblclick({ position: { x: 200, y: 30 } });
  await page.keyboard.press('Escape');
  await page.locator('#hsEnvEdit').click();
  await page.keyboard.press('Escape');
  expect((await S_(page)).edits).toEqual(edits0);
  // Prima modifica: un punto alla testina, in un tratto al 100% (il suono non cambia).
  const c0 = await clipNow(page, id);
  await setSeek(page, +(c0.start + c0.duration / 2).toFixed(3));
  await page.locator('#hsEnvEdit').click();
  await openMore(page);
  await page.locator('#hsEnvAdd').click();
  await expect(page.locator('#hsMixStatus')).toContainText('ora sono punti della curva');
  await page.keyboard.press('Escape');
  const c = await clipNow(page, id);
  expect([c.fadeIn, c.fadeOut, c.env.length, c.envOwnsFades]).toEqual([0, 0, 5, true]);
  const after = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
  expect(after.left.length).toBe(before.left.length);
  let maxd = 0;
  for (let i = 0; i < before.left.length; i++) maxd = Math.max(maxd, Math.abs(before.left[i] - after.left[i]));
  expect(maxd).toBeLessThanOrEqual(1.5 / 32768);
  test.info().annotations.push({ type: 'misure', description: `differenza massima ${(maxd * 32768).toFixed(2)} LSB` });
});

test.describe('«Adatta alla voce»: proposta di curva', () => {
  test('calcolo: tratti attivi, tetto, minimo con la curva attuale (zeri e dissolvenze restano, idempotente)', async () => {
    // Segnale: 1 s di silenzio, 2 s di «voce» (rumore), 3 s di silenzio, 1 s di voce.
    const rate = 16000, x = new Float32Array(rate * 7);
    for (let i = 0; i < x.length; i++) { const t = i / rate; if ((t >= 1 && t < 3) || (t >= 6 && t < 7)) x[i] = (Math.random() * 2 - 1) * 0.3; else x[i] = (Math.random() * 2 - 1) * 0.0005; }
    const { iv } = signalIntervals(x, rate);
    expect(iv.length).toBe(2);
    expect(iv[0][0]).toBeCloseTo(1, 1); expect(iv[0][1]).toBeCloseTo(3, 1);
    // Tetto a −8 dB fra 0 e 10 s; curva attuale con un'entrata da 0 e un silenzio voluto (5–5,5 s).
    const low = Math.pow(10, -8 / 20);
    const E = [{ t: 0, v: 0 }, { t: 0.5, v: 1 }, { t: 4.9, v: 1 }, { t: 5, v: 0 }, { t: 5.5, v: 0 }, { t: 5.6, v: 1 }];
    const P = minCurve(E, capPoints(iv, 0, 10, 8), 0, 10);
    const at = (pts, t) => { if (t <= pts[0].t) return pts[0].v; for (let i = 1; i < pts.length; i++) if (t <= pts[i].t) return pts[i - 1].v + (pts[i].v - pts[i - 1].v) * (t - pts[i - 1].t) / (pts[i].t - pts[i - 1].t); return pts[pts.length - 1].v; };
    expect(at(P, 0)).toBe(0); // l'entrata resta
    expect(at(P, 5.2)).toBe(0); // il silenzio voluto resta
    expect(at(P, 2)).toBeCloseTo(low, 2); // sotto la voce
    expect(at(P, 4.2)).toBe(1); // nella pausa lunga torna pieno
    for (let t = 0; t <= 10; t += 0.05) expect(at(P, t)).toBeLessThanOrEqual(at(E, t) + 0.003); // mai più alto della curva attuale
    // Riapplicata alla curva proposta: la stessa curva.
    expect(sameShape(P, minCurve(P, capPoints(iv, 0, 10, 8), 0, 10), 0, 10)).toBe(true);
    // Una pausa più breve di 1,2 s non fa risalire.
    const y = new Float32Array(rate * 4);
    for (let i = 0; i < y.length; i++) { const t = i / rate; y[i] = (t < 1.5 || t >= 2.3) ? (Math.random() * 2 - 1) * 0.3 : (Math.random() * 2 - 1) * 0.0005; }
    expect(signalIntervals(y, rate).iv.length).toBe(1);
  });

  test('anteprima: niente cambia prima di Applica; viste, attenuazione, Annulla, Esc; Applica = un passo di annulla; riproposta «Già adattata»', async ({ page }) => {
    const id = await ambient(page);
    await page.locator('#hsEnvEdit').click();
    const before = await S_(page);
    await form(page, 'voce').click();
    await expect(page.locator('#hsAdaptBar')).toBeVisible();
    const clipEl = page.locator(`.hs-clip[data-clip="${id}"]`);
    await expect(clipEl.locator('.hs-env-prop')).toHaveCount(1);
    await expect(clipEl.locator('.hs-env-pt')).toHaveCount(0); // nessuna maniglia durante l'anteprima
    await page.locator('#hsAdaptDb').selectOption('12');
    await page.locator('[data-view="proposta"]').click();
    await expect(page.locator('[data-view="proposta"]')).toHaveAttribute('aria-pressed', 'true');
    // I tasti dei punti non modificano nulla.
    await clipEl.focus();
    await page.keyboard.press('ArrowUp');
    let now = await S_(page);
    expect([now.edits, now.undo]).toEqual([before.edits, before.undo]);
    // Annulla: la curva resta com'era, si resta nella modalità.
    await page.locator('#hsAdaptCancel').click();
    await expect(page.locator('#hsAdaptBar')).toHaveCount(0);
    now = await S_(page);
    expect([now.edits, now.undo, now.envEdit]).toEqual([before.edits, before.undo, id]);
    // Esc chiude prima la proposta, poi la modalità.
    await form(page, 'voce').click();
    await expect(page.locator('#hsAdaptBar')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsAdaptBar')).toHaveCount(0);
    expect((await S_(page)).envEdit).toBe(id);
    // Applica: un passo di annulla, la curva possiede le dissolvenze, −12 dB (ricordato) sotto la voce.
    await form(page, 'voce').click();
    await expect(page.locator('#hsAdaptDb')).toHaveValue('12');
    await page.locator('#hsAdaptApply').click();
    await expect(page.locator('#hsAdaptBar')).toHaveCount(0);
    now = await S_(page);
    expect(now.undo).toBe(before.undo + 1);
    const c = await clipNow(page, id);
    expect(c.envOwnsFades).toBe(true);
    expect(c.env.some(p => Math.abs(p.v - 0.251) < 0.002)).toBe(true);
    expect(c.env[0].v).toBe(0); // l'entrata graduale dell'ambiente resta
    // Di nuovo: niente da cambiare.
    await form(page, 'voce').click();
    await expect(page.locator('#hsAdaptApply')).toBeDisabled();
    await expect(page.locator('#hsAdaptApply')).toHaveText('Già adattata');
    await page.locator('#hsAdaptCancel').click();
    // Ctrl+Z: la curva di prima.
    await page.locator('#hsUndoMix').click();
    expect((await S_(page)).edits).toEqual(before.edits);
  });

  test('traccia Voce silenziata: nessuna proposta, lo si dice', async ({ page }) => {
    await ambient(page);
    await page.evaluate(async () => { const Mo = await import(new URL('custom/studio/montage.js', location.href).href); const S = window.HSW.studioApi.state; Mo.change(() => { S.project.mix = { ...(S.project.mix || {}), mute: { ...((S.project.mix || {}).mute || {}), voce: true } }; }); });
    await page.locator('#hsEnvEdit').click();
    const before = await S_(page);
    await form(page, 'voce').click();
    await expect(page.locator('#hsMixStatus')).toContainText('Nessuna proposta');
    await expect(page.locator('#hsAdaptBar')).toHaveCount(0);
    expect((await S_(page)).edits).toEqual(before.edits);
  });
});
