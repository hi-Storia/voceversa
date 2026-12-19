// Riferimenti temporali e visivi fra le tracce (09/12/2026).
// Fase A: griglia verticale (stesse graduazioni della scala dei tempi) e guida temporale
// (istante esatto di ciò che si modifica: punto della curva, bordo trascinato o tagliato).
// Verifiche numeriche: le posizioni sono confrontate con t × pps sulla stessa origine.
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { cupolaMontaggio } from './cupolotta.mjs';

test.describe.configure({ timeout: 150_000 });

const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const mo = (page, fn, arg) => page.evaluate(async ([fn, arg]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  if (fn === 'seek') { S.seek = arg; Mo.renderMix(); }
  if (fn === 'pps') { S.montage.pps = arg; Mo.renderMix(); }
  if (fn === 'fit') Mo.zoomFit();
  if (fn === 'scroll') { document.querySelector('#hsScroller').scrollLeft = arg; }
  if (fn === 'ticks') return Mo.rulerTicks(arg.duration, arg.pps);
  if (fn === 'clip') { const c = Mo.clipById(arg); return c && { start: c.start, duration: c.duration, offset: c.offset || 0, env: c.env || null }; }
  if (fn === 'state') return { seek: S.seek, playing: !!(S.player && !S.player.ended), pps: S.montage.pps, envSel: S.montage.envSel, envEdit: S.montage.envEdit, selected: S.montage.selected };
  return null;
}, [fn, arg]);
/** Origine delle clip (x dello 0 della composizione) e scala. */
const origin = page => page.evaluate(() => ({ x: document.querySelector('#hsScroller .hs-lanes').getBoundingClientRect().left, pps: window.HSW.studioApi.state.montage.pps }));
const cx = r => r.x + r.width / 2;
const guide = page => page.locator('#hsGuide');
const guideX = async page => { const b = await guide(page).boundingBox(); return b.x + b.width / 2; };
const guideT = async page => +(await guide(page).getAttribute('data-t'));

async function setup(page) {
  await openApp(page);
  return cupolaMontaggio(page);
}

/** Griglia e scala: ogni linea coincide con la sua graduazione e con t × pps. */
async function gridAligned(page) {
  const o = await origin(page);
  const out = await page.evaluate(() => {
    const ticks = new Map([...document.querySelectorAll('.hs-ruler .hs-tick')].map(n => { const r = n.getBoundingClientRect(); return [n.dataset.t, r.left + r.width / 2]; }));
    return [...document.querySelectorAll('.hs-grid-line')].map(n => { const r = n.getBoundingClientRect(); return { t: +n.dataset.t, x: r.left + r.width / 2, tick: ticks.get(n.dataset.t), minor: n.classList.contains('hs-grid-minor') }; });
  });
  expect(out.length).toBeGreaterThan(3);
  for (const l of out) {
    expect(Math.abs(l.x - l.tick)).toBeLessThan(0.51);
    expect(Math.abs(l.x - (o.x + l.t * o.pps))).toBeLessThan(0.51);
  }
  // Le etichette principali della scala sono centrate sulle stesse linee (la prima è allineata a sinistra).
  const labels = await page.evaluate(() => [...document.querySelectorAll('.hs-ruler .hs-tick-label')].slice(1, 6).map(n => { const r = n.getBoundingClientRect(); return r.left + r.width / 2; }));
  const major = out.filter(l => !l.minor);
  labels.forEach((x, i) => expect(Math.abs(x - major[i + 1].x)).toBeLessThan(1));
  return out;
}

test.describe('Griglia e guida temporale', () => {
  test('graduazioni: una sola fonte per scala e griglia, mai più fitte di 70 px, secondarie solo con spazio', async ({ page }) => {
    await setup(page);
    for (const pps of [6, 9, 14, 20, 35, 60, 72, 100, 140, 150, 220, 280, 400]) {
      const t = await mo(page, 'ticks', { duration: 120, pps });
      const all = [...t.major, ...t.minor].sort((a, b) => a - b);
      for (let i = 1; i < all.length; i++) expect((all[i] - all[i - 1]) * pps).toBeGreaterThanOrEqual(69.99);
      expect(t.minor.length === 0 || t.step * pps >= 140).toBe(true);
      expect(t.major[t.major.length - 1]).toBeGreaterThanOrEqual(120);
    }
  });

  test('griglia: allineata alla scala a diversi zoom e scorrendo, dietro le clip, senza ricevere il puntatore', async ({ page }) => {
    const ids = await setup(page);
    await mo(page, 'fit');
    await gridAligned(page);
    for (const pps of [25, 140, 320]) {
      await mo(page, 'pps', pps);
      const lines = await gridAligned(page);
      expect(lines.some(l => l.minor)).toBe((await mo(page, 'ticks', { duration: 10, pps })).minor.length > 0);
      await mo(page, 'scroll', 400);
      await gridAligned(page);
      await mo(page, 'scroll', 0);
    }
    // Dietro le clip: nel punto di una linea, sopra una clip, il puntatore trova la clip.
    await mo(page, 'pps', 60);
    const c = await mo(page, 'clip', ids.voceA);
    const o = await origin(page);
    const box = await clip(page, ids.voceA).boundingBox();
    const t = Math.ceil(c.start) + 1;
    const hit = await page.evaluate(([x, y]) => { const n = document.elementFromPoint(x, y); return n && (n.closest('.hs-clip') || n).className; }, [o.x + t * o.pps, box.y + box.height / 2]);
    expect(String(hit)).toContain('hs-clip');
    expect(await page.locator('.hs-grid').evaluate(n => getComputedStyle(n).pointerEvents)).toBe('none');
    // La griglia è una sola nel Montaggio ordinario: nessuna guida senza un'operazione.
    await expect(guide(page)).toHaveCount(0);
  });

  test('guida: punto selezionato, trascinato e modificato nei campi; scompare a fine operazione; testina e ascolto invariati', async ({ page }) => {
    const ids = await setup(page);
    await mo(page, 'seek', 1.25);
    const s0 = await mo(page, 'state');
    await clip(page, ids.ambiente).scrollIntoViewIfNeeded();
    await clip(page, ids.ambiente).dblclick({ position: { x: 20, y: 12 } });
    await expect(page.locator('.hs-clip.hs-env-editing')).toHaveCount(1);
    await expect(guide(page)).toHaveCount(0); // nessun punto selezionato
    // Clic sulla linea: nuovo punto, selezionato; la guida è al suo istante nella composizione.
    const ov = clip(page, ids.ambiente).locator('.hs-env');
    let b = await ov.boundingBox();
    await page.mouse.click(b.x + b.width * 0.4, b.y + b.height * 0.5);
    await expect(guide(page)).toHaveCount(1);
    let c = await mo(page, 'clip', ids.ambiente), st = await mo(page, 'state');
    const tSel = c.start + (st.envSel - c.offset);
    expect(Math.abs(await guideT(page) - tSel)).toBeLessThan(1e-3);
    let pt = await ov.locator('.hs-env-pt.selected').boundingBox();
    expect(Math.abs(await guideX(page) - cx(pt))).toBeLessThan(1.01);
    const o = await origin(page);
    expect(Math.abs(await guideX(page) - (o.x + tSel * o.pps))).toBeLessThan(1.01);
    // Etichetta al centesimo, sotto la scala e dentro la parte visibile.
    const m = Math.floor(tSel / 60);
    await expect(page.locator('#hsGuideTag')).toHaveText(`${m}:${(tSel - m * 60).toFixed(2).padStart(5, '0')}`);
    // Trascinamento: la guida segue il punto a ogni passo.
    b = await ov.boundingBox();
    await page.mouse.move(cx(pt), pt.y + pt.height / 2);
    await page.mouse.down();
    for (const dx of [12, 30, 55]) {
      await page.mouse.move(cx(pt) + dx, pt.y + pt.height / 2 - 6, { steps: 3 });
      const now = await ov.locator('.hs-env-pt.selected').boundingBox();
      expect(Math.abs(await guideX(page) - cx(now))).toBeLessThan(1.01);
      const info = await page.locator('.hs-drag-info').textContent();
      expect(info.startsWith((await page.locator('#hsGuideTag').textContent()).slice(0, 5))).toBe(true);
    }
    await page.mouse.up();
    c = await mo(page, 'clip', ids.ambiente); st = await mo(page, 'state');
    expect(Math.abs(await guideT(page) - (c.start + st.envSel - c.offset))).toBeLessThan(1e-3);
    // Campo numerico della posizione: la guida va dove va il punto.
    const want = +(c.start + c.duration * 0.25).toFixed(2);
    await page.locator('#hsEnvPos').fill(String(want));
    await page.locator('#hsEnvPos').press('Enter');
    await expect.poll(() => guideT(page)).toBeCloseTo(want, 3);
    pt = await ov.locator('.hs-env-pt.selected').boundingBox();
    expect(Math.abs(await guideX(page) - cx(pt))).toBeLessThan(1.01);
    // La guida e la sua linea nella clip non ricevono il puntatore: sul punto si prende il punto.
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [cx(pt), pt.y + pt.height / 2]);
    expect(String(hit)).toContain('hs-env-pt');
    expect(await guide(page).evaluate(n => getComputedStyle(n).pointerEvents)).toBe('none');
    // Zoom e scorrimento: la guida resta sul punto.
    await mo(page, 'pps', 240);
    const sc = await page.locator('#hsScroller');
    await sc.evaluate((n, x) => { n.scrollLeft = x; }, Math.max(0, want * 240 - 300));
    pt = await clip(page, ids.ambiente).locator('.hs-env-pt.selected').boundingBox();
    expect(Math.abs(await guideX(page) - cx(pt))).toBeLessThan(1.01);
    const tag = await page.locator('#hsGuideTag').boundingBox(), view = await sc.boundingBox();
    expect(tag.x).toBeGreaterThanOrEqual(view.x);
    expect(tag.x + tag.width).toBeLessThanOrEqual(view.x + view.width);
    // Eliminato il punto (nessuna selezione): la guida scompare. Uscendo dalla modalità anche.
    await page.locator('#hsEnvDel').click();
    await expect(guide(page)).toHaveCount(0);
    await page.mouse.click(cx(pt) + 24, pt.y + pt.height / 2);
    await expect(guide(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(guide(page)).toHaveCount(0);
    await expect(page.locator('#hsGuideTag')).toHaveCount(0);
    // Testina e ascolto non sono cambiati.
    const s1 = await mo(page, 'state');
    expect(s1.seek).toBe(s0.seek);
    expect(s1.playing).toBe(false);
    await expect(page.locator('#hsPlayhead')).toHaveCount(1);
  });

  test('guida: bordo iniziale nel trascinamento (con l\'aggancio), bordo tagliato nei tagli; scompare al rilascio', async ({ page }) => {
    const ids = await setup(page);
    await mo(page, 'pps', 60);
    const c0 = await mo(page, 'clip', ids.campana);
    // Testina in un punto noto: aggancio del bordo iniziale.
    const target = +(c0.start + 1.37).toFixed(3);
    await mo(page, 'seek', target);
    const el = clip(page, ids.campana);
    await el.scrollIntoViewIfNeeded();
    let b = await el.boundingBox();
    const o = await origin(page);
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 8);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 1.37 * o.pps + 3, b.y + b.height - 8, { steps: 8 }); // 3 px oltre: l'aggancio la riporta sulla testina
    await expect(guide(page)).toHaveCount(1);
    expect(Math.abs(await guideT(page) - target)).toBeLessThan(1e-3);
    const nb = await el.boundingBox();
    expect(Math.abs(await guideX(page) - nb.x)).toBeLessThan(1.01);
    await page.mouse.up();
    await expect(guide(page)).toHaveCount(0);
    expect(Math.abs((await mo(page, 'clip', ids.campana)).start - target)).toBeLessThan(1e-3);
    // Senza aggancio (Alt): la guida segue il bordo esattamente dove lo lascia il puntatore.
    b = await el.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 8);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    await page.mouse.move(b.x + b.width / 2 + 47, b.y + b.height - 8, { steps: 6 });
    const tMove = await guideT(page);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    expect(Math.abs((await mo(page, 'clip', ids.campana)).start - tMove)).toBeLessThan(1e-3);
    // Taglio finale dell'ambiente: la guida è sul bordo destro, quello che si taglia.
    await mo(page, 'pps', 30);
    const a = clip(page, ids.ambiente);
    await a.click({ position: { x: 20, y: 12 } });
    b = await a.boundingBox();
    await page.mouse.move(b.x + b.width - 3, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width - 3 - 80, b.y + b.height / 2, { steps: 6 });
    const tr = await a.boundingBox();
    expect(Math.abs(await guideX(page) - (tr.x + tr.width))).toBeLessThan(1.01);
    const tCut = await guideT(page);
    await page.mouse.up();
    await expect(guide(page)).toHaveCount(0);
    let c = await mo(page, 'clip', ids.ambiente);
    expect(Math.abs(c.start + c.duration - tCut)).toBeLessThan(1e-3);
    // Taglio iniziale: la guida segue il bordo sinistro.
    b = await a.boundingBox();
    await page.mouse.move(b.x + 3, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 3 + 50, b.y + b.height / 2, { steps: 6 });
    const tl = await a.boundingBox();
    expect(Math.abs(await guideX(page) - tl.x)).toBeLessThan(1.01);
    const tIn = await guideT(page);
    await page.mouse.up();
    c = await mo(page, 'clip', ids.ambiente);
    expect(Math.abs(c.start - tIn)).toBeLessThan(1e-3);
    // L'effetto in un punto del testo (sincronizzazione con la voce): la guida dice dove finisce davvero.
    const p = clip(page, ids.punto);
    await p.scrollIntoViewIfNeeded();
    b = await p.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 8);
    await page.mouse.down();
    await page.keyboard.down('Alt');
    await page.mouse.move(b.x + b.width / 2 - 40, b.y + b.height - 8, { steps: 6 });
    const tP = await guideT(page);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    expect(Math.abs((await mo(page, 'clip', ids.punto)).start - tP)).toBeLessThan(2e-3);
    // Testina invariata.
    expect((await mo(page, 'state')).seek).toBe(target);
  });
});

// ------------------------------------------------------------------ Fase B: riferimento della voce
// Segnali sintetici: silenzio esatto con brevi impulsi (40 ms, 1 kHz) in istanti noti della take; un
// tratto con un segnale debolissimo (registrato ma quasi muto). Il riferimento si legge dai pixel della
// fascia: ogni colonna corrisponde a un intervallo di tempo della composizione (t = inizio + x / pps).
import { cupolotta, addCue, form, save } from './cupolotta.mjs';
import { view } from './studio-helpers.mjs';

const RATE = 22050;
function burstWav(seconds, bursts, weak = null) {
  const n = Math.round(seconds * RATE), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = bursts.some(c => t >= c - 0.02 && t < c + 0.02) ? 0.8 * Math.sin(2 * Math.PI * 1000 * t) : 0;
    if (weak && t >= weak[0] && t < weak[1]) v = 0.003 * Math.sin(2 * Math.PI * 300 * t);
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return b;
}
const A_BURSTS = [0.5, 1.3, 2.2], B_BURSTS = [0.4, 1.9, 3.1];
async function takeFor(page, n, wav, name) {
  await page.locator('.hs-rec-item').nth(n).click();
  await page.locator('#hsImportAudio').setInputFiles({ name, mimeType: 'audio/wav', buffer: wav });
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  if (await page.locator('#hsUseLast').count()) await page.locator('#hsUseLast').click();
}
/** Cupolotta con voce in A e B (impulsi noti, un tratto quasi muto in B), C non registrato; un ambiente da A a C; la campana all'inizio di A. */
async function setupRef(page) {
  await openApp(page);
  await cupolotta(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Piazza');
  await form(page).locator('select[name=sample]').selectOption('piazza');
  await form(page).locator('input[name=span]').fill('3');
  await save(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await view(page, 'registrazione');
  await takeFor(page, 0, burstWav(2.6, A_BURSTS), 'impulsi-a.wav');
  await takeFor(page, 1, burstWav(3.6, B_BURSTS, [2.4, 2.9]), 'impulsi-b.wav');
  await view(page, 'montaggio');
  return page.evaluate(() => {
    const tl = window.HSW.studioApi.compose();
    const v = tl.clips.filter(c => c.kind === 'voce');
    return { voceA: v[0].id, voceB: v[1].id, ambiente: tl.clips.find(c => c.kind === 'ambiente').id, campana: tl.clips.find(c => c.kind === 'effetto').id };
  });
}
const band = page => page.locator('.hs-voice-ref');
const voiceClips = page => page.evaluate(() => window.HSW.studioApi.compose().clips.filter(c => c.kind === 'voce' && c.source).map(c => ({ id: c.id, start: c.start, duration: c.duration, offset: c.offset || 0, take: c.take })));
const edit = (page, id, patch) => page.evaluate(async ([id, patch]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  Mo.change(() => { const e = { ...(S.project.edits[id] || {}), ...patch }; for (const k of Object.keys(e)) if (e[k] == null) delete e[k]; S.project.edits[id] = e; });
}, [id, patch]);
async function enterEnv(page, id) {
  // Selezione senza clic sulla clip (due clic ravvicinati sarebbero un doppio clic), poi il comando della scheda Clip.
  await page.evaluate(async id => { const Mo = await import(new URL('custom/studio/montage.js', location.href).href); Mo.select(id); }, id);
  await page.locator('#hsEnvEdit').click();
  await expect(page.locator(`.hs-clip.hs-env-editing[data-clip="${id}"]`)).toHaveCount(1);
}
/** Colonne della fascia: altezza della forma (px del canvas) e presenza del fondo «registrato». */
const bandColumns = page => band(page).evaluate(async b => {
  for (let i = 0; i < 50 && b.dataset.drawn !== '1'; i++) await new Promise(r => setTimeout(r, 50));
  const cv = b.querySelector('canvas'), ctx = cv.getContext('2d');
  const { data } = ctx.getImageData(0, 0, cv.width, cv.height);
  const cols = [];
  for (let x = 0; x < cv.width; x++) {
    let tall = 0, any = 0;
    for (let y = 0; y < cv.height; y++) { const a = data[(y * cv.width + x) * 4 + 3]; if (a > 120) tall++; if (a > 0) any++; }
    cols.push({ tall, any });
  }
  return { W: cv.width, H: cv.height, cols, start: +b.dataset.start, duration: +b.dataset.duration, voices: JSON.parse(b.dataset.voices), overlap: b.dataset.overlap, missing: b.dataset.missing };
});
/** Istanti (composizione) delle colonne con un picco: gruppi di colonne contigue alte almeno metà fascia. */
function peaksOf(r) {
  const out = [];
  let run = null;
  r.cols.forEach((c, x) => {
    if (c.tall > r.H * 0.5) { if (!run) run = [x, x]; else run[1] = x; }
    else if (run) { out.push(run); run = null; }
  });
  if (run) out.push(run);
  return out.map(([a, b]) => r.start + ((a + b + 1) / 2 / r.W) * r.duration);
}
const expectPeaks = (got, want, tol) => {
  expect(got.length, `picchi ${got.map(t => t.toFixed(3))} attesi ${want.map(t => t.toFixed(3))}`).toBe(want.length);
  want.forEach((t, i) => expect(Math.abs(got[i] - t), `picco ${i}: ${got[i]} invece di ${t}`).toBeLessThan(tol));
};
/** Istanti attesi: ogni impulso della take, portato nella composizione (start + t − offset), se è nella parte usata e nella clip. */
function expected(v, bursts, c) {
  return bursts.map(t => v.start + (t - v.offset)).filter(t => t >= v.start && t <= v.start + v.duration && t >= c.start && t <= c.start + c.duration);
}

test.describe('Riferimento della voce', () => {
  test('compare nel volume nel tempo di effetti e ambienti, mai nel montaggio ordinario né per la voce; si nasconde e torna', async ({ page }) => {
    const ids = await setupRef(page);
    await expect(band(page)).toHaveCount(0); // stato neutro
    await clip(page, ids.ambiente).click({ position: { x: 14, y: 10 } });
    await expect(band(page)).toHaveCount(0); // clip selezionata, non in modifica
    await page.waitForTimeout(600);
    await enterEnv(page, ids.ambiente);
    await expect(band(page)).toHaveCount(1);
    await expect(band(page)).toHaveAttribute('role', 'img');
    await expect(band(page)).toHaveAttribute('aria-label', /Riferimento della voce, solo da guardare/);
    // Nome nella colonna delle tracce, alla stessa altezza della fascia (non copre la forma d'onda).
    const label = page.locator('.hs-track-label[data-track="ambienti"] .hs-voice-ref-label');
    await expect(label).toContainText('Voce · riferimento');
    const lb = await label.boundingBox(), bb0 = await band(page).boundingBox();
    expect(Math.abs(lb.y - bb0.y)).toBeLessThan(1.01);
    expect(Math.abs(lb.height - bb0.height)).toBeLessThan(1.01);
    expect(await band(page).evaluate(n => getComputedStyle(n).pointerEvents)).toBe('none');
    // Comando: interruttore con nome accessibile, da tastiera; non entra nel progetto né nell'annulla.
    const sw = page.locator('#hsVoiceRef');
    await expect(sw).toHaveAttribute('role', 'switch');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(sw).toHaveAccessibleName('Riferimento voce');
    const before = await page.evaluate(() => JSON.stringify({ p: window.HSW.studioApi.state.project, u: window.HSW.studioApi.state.montage.undo.length }));
    await sw.focus();
    await page.keyboard.press('Space');
    await expect(band(page)).toHaveCount(0);
    await expect(page.locator('#hsVoiceRef')).toHaveAttribute('aria-checked', 'false');
    await expect(page.locator('#hsVoiceRef')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(band(page)).toHaveCount(1);
    expect(await page.evaluate(() => JSON.stringify({ p: window.HSW.studioApi.state.project, u: window.HSW.studioApi.state.montage.undo.length }))).toBe(before);
    // Nascosto resta nascosto per la sessione, anche su un'altra clip; poi torna.
    await sw.click();
    await page.keyboard.press('Escape');
    await enterEnv(page, ids.campana);
    await expect(band(page)).toHaveCount(0);
    await page.locator('#hsVoiceRef').click();
    await expect(band(page)).toHaveCount(1);
    await expect(band(page)).toHaveAttribute('data-for', ids.campana);
    await page.keyboard.press('Escape');
    await expect(band(page)).toHaveCount(0);
    // Volume nel tempo di una clip della voce: nessun riferimento, nessun interruttore.
    await enterEnv(page, ids.voceA);
    await expect(band(page)).toHaveCount(0);
    await expect(page.locator('#hsVoiceRef')).toHaveCount(0);
  });

  test('allineamento numerico: impulsi della take negli istanti giusti della composizione, a diversi zoom e scorrendo', async ({ page }) => {
    const ids = await setupRef(page);
    await enterEnv(page, ids.ambiente);
    const [vA, vB] = await voiceClips(page);
    for (const pps of [40, 120, 300]) {
      await mo(page, 'pps', pps);
      await mo(page, 'scroll', pps > 100 ? Math.round(vB.start * pps - 200) : 0);
      const c = await mo(page, 'clip', ids.ambiente);
      // La fascia ha la stessa estensione della clip (stessa scala, stessa origine).
      const bb = await band(page).boundingBox(), cb = await clip(page, ids.ambiente).boundingBox(), o = await origin(page);
      expect(Math.abs(bb.x - cb.x)).toBeLessThan(1.01);
      expect(Math.abs(bb.width - cb.width)).toBeLessThan(1.01);
      expect(Math.abs(bb.x - (o.x + c.start * o.pps))).toBeLessThan(1.01);
      expect(bb.y + bb.height).toBeLessThanOrEqual(cb.y); // sopra la clip, senza sovrapporsi
      const r = await bandColumns(page);
      const want = [...expected(vA, A_BURSTS, c), ...expected(vB, B_BURSTS, c)];
      expectPeaks(peaksOf(r), want, Math.max(1.5 / pps, 0.012));
      // Tratti registrati: quelli delle due voci. Fuori, nessun pixel (nessuna forma inventata).
      expect(r.voices.map(s => [s.id, s.from, s.to])).toEqual([[vA.id, +vA.start.toFixed(3), +(vA.start + vA.duration).toFixed(3)], [vB.id, +vB.start.toFixed(3), +(vB.start + vB.duration).toFixed(3)]]);
      const xAt = t => Math.floor(((t - r.start) / r.duration) * r.W);
      for (let x = xAt(vA.start + vA.duration) + 2; x < xAt(vB.start) - 2; x++) expect(r.cols[x].any).toBe(0);
      for (let x = xAt(vB.start + vB.duration) + 2; x < r.W; x++) expect(r.cols[x].any).toBe(0); // brano C non registrato
      // Tratto registrato ma quasi muto (2,4–2,9 s di B): fondo presente, nessun picco.
      const weak = r.cols.slice(xAt(vB.start + 2.45), xAt(vB.start + 2.85));
      expect(weak.every(k => k.any > 0 && k.tall < r.H * 0.5)).toBe(true);
    }
    // La guida del punto selezionato attraversa anche la fascia, all'istante del punto.
    await mo(page, 'pps', 120);
    const ov = clip(page, ids.ambiente).locator('.hs-env');
    const xs = vB.start + B_BURSTS[1];
    await mo(page, 'scroll', Math.round(xs * 120 - 300));
    const o = await origin(page), ob = await ov.boundingBox();
    await page.mouse.click(o.x + xs * 120, ob.y + ob.height * 0.5);
    const g = await guide(page).boundingBox(), bb = await band(page).boundingBox();
    expect(g.y).toBeLessThanOrEqual(bb.y);
    expect(g.y + g.height).toBeGreaterThanOrEqual(bb.y + bb.height);
    expect(Math.abs(await guideT(page) - xs)).toBeLessThan(1.5 / 120);
  });

  test('tagli, spostamenti, sostituzione della take, sovrapposizioni e durata della clip: il riferimento segue la composizione', async ({ page }) => {
    const ids = await setupRef(page);
    // Voce A tagliata all'inizio (1 s) e alla fine; voce B spostata in avanti di 2 s.
    await edit(page, ids.voceA, { trimIn: 1.0, trimOut: 0.2 });
    await edit(page, ids.voceB, { dStart: 2.0 });
    await enterEnv(page, ids.ambiente);
    await mo(page, 'pps', 80);
    let [vA, vB] = await voiceClips(page);
    let c = await mo(page, 'clip', ids.ambiente);
    expect(vA.offset).toBeCloseTo(1.0, 3);
    let r = await bandColumns(page);
    expectPeaks(peaksOf(r), [...expected(vA, A_BURSTS, c), ...expected(vB, B_BURSTS, c)], 0.02);
    expect(peaksOf(r).length).toBe(2 + 3); // l'impulso a 0,5 s di A è nella parte tagliata
    // Sovrapposizione: B anticipata dentro A. Le due forme restano, il tratto comune è segnato.
    await page.keyboard.press('Escape');
    await edit(page, ids.voceB, { dStart: -1.4 });
    await enterEnv(page, ids.ambiente);
    [vA, vB] = await voiceClips(page);
    c = await mo(page, 'clip', ids.ambiente);
    expect(vB.start).toBeLessThan(vA.start + vA.duration);
    r = await bandColumns(page);
    expect(r.overlap).toBe('true');
    expectPeaks(peaksOf(r), [...expected(vA, A_BURSTS, c), ...expected(vB, B_BURSTS, c)].sort((p, q) => p - q), 0.02);
    // Segno ambra in basso sul tratto in comune (e solo lì).
    const ov = await band(page).evaluate(b => { const cv = b.querySelector('canvas'), d = cv.getContext('2d').getImageData(0, cv.height - 2, cv.width, 1).data; const xs = []; for (let x = 0; x < cv.width; x++) if (d[x * 4] > 180 && d[x * 4 + 1] > 120 && d[x * 4 + 2] < 120 && d[x * 4 + 3] > 200) xs.push(x); return xs; });
    const xAt = t => ((t - r.start) / r.duration) * r.W;
    expect(Math.abs(ov[0] - xAt(vB.start))).toBeLessThan(2);
    expect(Math.abs(ov[ov.length - 1] - xAt(vA.start + vA.duration))).toBeLessThan(2);
    // Nuova take per A: il riferimento mostra quella in uso.
    await page.keyboard.press('Escape');
    await edit(page, ids.voceB, { dStart: null });
    await view(page, 'registrazione');
    await takeFor(page, 0, burstWav(2.6, [0.9, 1.7]), 'impulsi-a2.wav');
    await view(page, 'montaggio');
    await enterEnv(page, ids.ambiente);
    await mo(page, 'pps', 80);
    [vA, vB] = await voiceClips(page);
    c = await mo(page, 'clip', ids.ambiente);
    r = await bandColumns(page);
    expectPeaks(peaksOf(r), [...expected(vA, [0.9, 1.7], c), ...expected(vB, B_BURSTS, c)], 0.02);
    // Ambiente accorciato (fine prima di B): solo la voce A, fascia larga quanto la clip.
    await page.keyboard.press('Escape');
    const cut = c.start + c.duration - (vB.start + 0.5);
    await edit(page, ids.ambiente, { trimOut: +cut.toFixed(3) });
    await enterEnv(page, ids.ambiente);
    c = await mo(page, 'clip', ids.ambiente);
    r = await bandColumns(page);
    expect(Math.abs(r.duration - c.duration)).toBeLessThan(1e-3);
    expect(r.voices.length).toBe(2);
    expect(r.voices[1].to).toBeCloseTo(c.start + c.duration, 3);
    expectPeaks(peaksOf(r), [...expected(vA, [0.9, 1.7], c), ...expected(vB, B_BURSTS, c)], 0.02);
    // Ambiente spostato tutto oltre le voci: nessuna voce in questo tratto, nessuna forma.
    await page.keyboard.press('Escape');
    await edit(page, ids.ambiente, { trimOut: null, trimIn: +(vB.start + vB.duration + 0.5 - c.start).toFixed(3) });
    await enterEnv(page, ids.ambiente);
    await expect(band(page)).toHaveClass(/hs-voice-ref-empty/);
    await expect(band(page)).toContainText('Nessuna voce registrata in questo tratto');
    r = await bandColumns(page);
    expect(r.cols.every(k => k.any === 0)).toBe(true);
  });

  test('layout: la fascia non copre altre clip, i punti e i bordi restano afferrabili, la clip in vista a 1024×600', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    const ids = await setupRef(page);
    await enterEnv(page, ids.ambiente);
    const bb = await band(page).boundingBox();
    // Nessuna sovrapposizione con le altre clip o con i segnaposto.
    const others = await page.evaluate(id => [...document.querySelectorAll('.hs-clip, .hs-missing')].filter(n => n.dataset.clip !== id).map(n => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }), ids.ambiente);
    for (const o of others) expect(o.x + o.w <= bb.x || o.x >= bb.x + bb.width || o.y + o.h <= bb.y || o.y >= bb.y + bb.height).toBe(true);
    // Fascia e clip visibili nella timeline; la curva conserva almeno l'altezza minima.
    const sc = await page.locator('#hsScroller').boundingBox(), cb = await clip(page, ids.ambiente).boundingBox();
    expect(bb.y).toBeGreaterThanOrEqual(sc.y);
    expect(cb.y + cb.height).toBeLessThanOrEqual(sc.y + sc.height + 1);
    expect((await clip(page, ids.ambiente).locator('.hs-env').boundingBox()).height).toBeGreaterThanOrEqual(50);
    // I controlli dei bordi e i punti si prendono (la fascia non intercetta nulla).
    for (const sel of ['.hs-env-edge-start', '.hs-env-edge-end']) {
      const e = clip(page, ids.ambiente).locator(sel);
      if (!(await e.isVisible())) continue;
      const r = await e.boundingBox();
      const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [r.x + r.width / 2, r.y + r.height / 2]);
      expect(String(hit)).toContain('hs-env-edge');
    }
    // Nella barra della curva l'interruttore resta un'icona con il nome.
    await expect(page.locator('#hsVoiceRef')).toBeVisible();
    await expect(page.locator('#hsVoiceRef .hs-env-vref-text')).toBeHidden();
    // Il pannello non scorre.
    expect(await page.locator('#hsDockBody').evaluate(b => b.scrollHeight <= b.clientHeight + 1)).toBe(true);
  });

  test('solo visivo: il riferimento acceso o spento non cambia composizione né audio esportato', async ({ page }) => {
    const ids = await setupRef(page);
    await enterEnv(page, ids.ambiente);
    const tl1 = await page.evaluate(() => JSON.stringify(window.HSW.studioApi.compose()));
    const { exportAudio } = await import('./studio-helpers.mjs');
    const wav1 = (await exportAudio(page, 'master', { credits: false })).buffer;
    await page.locator('#hsVoiceRef').click();
    await expect(band(page)).toHaveCount(0);
    const tl2 = await page.evaluate(() => JSON.stringify(window.HSW.studioApi.compose()));
    const wav2 = (await exportAudio(page, 'master', { credits: false })).buffer;
    expect(tl2).toBe(tl1);
    // Stessa lunghezza e stessi campioni. Il rendering dell'esportazione non è deterministico al bit
    // (verificato anche sulla build di ad29788: fra due esportazioni identiche può cambiare un campione
    // di 1 LSB): si ammette al più 1 LSB su pochissimi campioni, come fra due esportazioni senza modifiche.
    const { readWav } = await import('./audio-fixtures.mjs');
    const a = readWav(wav1), b = readWav(wav2);
    expect(wav2.length).toBe(wav1.length);
    let n = 0, mx = 0;
    for (let i = 0; i < a.left.length; i++) { const d = Math.abs(a.left[i] - b.left[i]); if (d) { n++; mx = Math.max(mx, d); } }
    expect(Math.round(mx * 32768)).toBeLessThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(4);
  });
});
