// Volume nel tempo: curva nella metà superiore della forma d'onda (09/12/2026).
// Una sola curva; 0% sull'asse centrale (ampiezza 0 della forma d'onda), 100% a ENV_TOP = 8 px dal
// bordo superiore della forma d'onda. Conversione: y = mid − v × unit, v = (mid − y) / unit, con
// mid = metà dell'altezza della forma d'onda e unit = mid − 8. La forma d'onda in modifica usa la
// stessa unità: un segnale a fondo scala con guadagno v arriva a v × unit sopra e sotto l'asse.
// Segnale sintetico: seno a 1000 Hz di ampiezza 0,8 da 0 a 4 s, silenzio da 4 a 5 s, di nuovo da 5 a 6 s.
// Le ampiezze si leggono dai pixel della tela (somma dell'opacità per colonna, sopra e sotto l'asse).
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { openDemo, view } from './studio-helpers.mjs';
import { cupolaRiferimento } from './cupolotta.mjs';

test.describe.configure({ timeout: 150_000 });

const RATE = 22050, AMP = 0.8, TOP = 8;
function sineWav() {
  const n = 6 * RATE, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const v = t >= 4 && t < 5 ? 0 : AMP * Math.sin(2 * Math.PI * 1000 * t);
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return b;
}
const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const mo = (page, fn, arg) => page.evaluate(async ([fn, arg]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  if (fn === 'pps') { S.montage.pps = arg; Mo.renderMix(); }
  if (fn === 'scroll') { document.querySelector('#hsScroller').scrollLeft = arg; }
  if (fn === 'clip') { const c = Mo.clipById(arg); return c && { start: c.start, duration: c.duration, offset: c.offset || 0, gain: c.gain, loop: !!c.loop, env: c.env || null }; }
  if (fn === 'select') { Mo.select(arg); Mo.renderMix(); }
  return null;
}, [fn, arg]);
const envOf = (page, id) => page.evaluate(id => { const e = window.HSW.studioApi.state.project.edits[id]; return e && e.env ? JSON.parse(JSON.stringify(e.env)) : null; }, id);

/** Geometria letta dal documento: livello della curva, tela, asse, linea del 100%, maniglie (centri). */
const geo = (page, id) => page.evaluate(id => {
  const n = document.querySelector(`.hs-clip[data-clip="${id}"]`);
  const ov = n.querySelector('.hs-env'), cv = n.querySelector('canvas.hs-wave');
  const o = ov.getBoundingClientRect(), k = cv.getBoundingClientRect();
  const yOf = sel => { const l = ov.querySelector(sel); return l ? o.top + +l.getAttribute('points').split(' ')[0].split(',')[1] : null; };
  const lanes = document.querySelector('#hsScroller .hs-lanes').getBoundingClientRect();
  const pts = [...ov.querySelectorAll('.hs-env-pt')].map(p => { const r = p.getBoundingClientRect(); return { i: p.dataset.i == null ? null : +p.dataset.i, edge: p.dataset.edge || null, x: r.left + r.width / 2, y: r.top + r.height / 2, v: +p.getAttribute('aria-valuenow'), sel: p.classList.contains('selected') }; });
  const line = ov.querySelector('.hs-env-line');
  const lineYs = line ? line.getAttribute('points').split(' ').map(s => { const [x, y] = s.split(',').map(Number); return { x: o.left + x, y: o.top + y }; }) : [];
  return { ov: { top: o.top, h: o.height, left: o.left }, cv: { top: k.top, h: k.height, left: k.left, w: k.width }, axis: yOf('.hs-env-axis'), ref: yOf('.hs-env-ref'), pts, lineYs, lanesLeft: lanes.left, pps: window.HSW.studioApi.state.montage.pps };
}, id);
/** Ampiezza disegnata (px CSS sopra e sotto l'asse) nelle colonne alle frazioni f della clip. */
const wave = (page, id, fs) => page.evaluate(([id, fs]) => {
  const cv = document.querySelector(`.hs-clip[data-clip="${id}"] canvas.hs-wave`);
  const W = cv.width, H = cv.height, sy = H / cv.getBoundingClientRect().height;
  const d = cv.getContext('2d').getImageData(0, 0, W, H).data;
  // Il colore della forma d'onda è semitrasparente (--wave): l'opacità piena è la più alta presente.
  let full = 0; for (let i = 3; i < d.length; i += 4) full = Math.max(full, d[i]);
  return fs.map(f => {
    const x = Math.min(W - 1, Math.round(f * W));
    let up = 0, down = 0;
    for (let y = 0; y < H; y++) { const a = d[(y * W + x) * 4 + 3] / (full || 255); if (y < H / 2) up += a; else down += a; }
    return { f, up: up / sy, down: down / sy };
  });
}, [id, fs]);
const scaleOf = g => ({ mid: g.ov.top + g.ov.h / 2, unit: g.ov.h / 2 - TOP });

async function setupVoice(page) {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(0).click();
  await page.locator('#hsImportAudio').setInputFiles({ name: 'seno-08.wav', mimeType: 'audio/wav', buffer: sineWav() });
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  await view(page, 'montaggio');
  const id = await page.evaluate(() => window.HSW.studioApi.compose().clips.find(c => c.kind === 'voce' && c.source).id);
  await mo(page, 'pps', 100);
  await mo(page, 'select', id);
  await page.locator('#hsEnvEdit').click();
  await expect(clip(page, id)).toHaveClass(/hs-env-editing/);
  await page.waitForFunction(id => { const c = document.querySelector(`.hs-clip[data-clip="${id}"] canvas.hs-wave`); return c && c.width > 10; }, id);
  await page.waitForTimeout(300);
  return id;
}
/** Volume costante v: i due controlli di bordo, ciascuno con il campo Volume. */
async function setConstant(page, id, v) {
  for (const edge of ['start', 'end']) {
    await clip(page, id).locator(`.hs-env-edge-${edge}`).click();
    await page.locator('#hsEnvVal').fill(String(Math.round(v * 100)));
    await page.locator('#hsEnvVal').press('Enter');
  }
  await page.waitForTimeout(150);
}
async function center(page, loc) { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }

test.describe('Volume nel tempo: geometria della curva e forma d’onda', () => {
  test('asse e conversione: 100%, 75%, 50%, 25%, 0%; forma d’onda simmetrica, proporzionale al guadagno; silenzio', async ({ page }) => {
    const id = await setupVoice(page);
    const c = await mo(page, 'clip', id);
    const F = [0.1, 0.3, 0.55, 0.9]; // colonne con il seno (0,6 · 1,8 · 3,3 · 5,4 s); 0,75 = 4,5 s nel silenzio
    // La riga in modifica usa lo spazio libero: l'altezza può cambiare di qualche pixel quando il pannello
    // inferiore cambia (campi del punto selezionato). La scala si rilegge a ogni misura.
    let g = await geo(page, id);
    let { mid, unit } = scaleOf(g);
    // Livello della curva e tela coincidono; asse al centro; linea del 100% a 8 px dal bordo superiore.
    expect(Math.abs(g.ov.top - g.cv.top)).toBeLessThan(0.51);
    expect(Math.abs(g.ov.h - g.cv.h)).toBeLessThan(0.51);
    expect(Math.abs(g.axis - mid)).toBeLessThan(0.51);
    expect(Math.abs(g.ref - (mid - unit))).toBeLessThan(0.51);
    expect(unit).toBeGreaterThanOrEqual(52); // 0–100%: almeno 52 px (clip in modifica di 136 px)
    expect(await page.locator('.hs-env-axis').evaluate(n => getComputedStyle(n.closest('svg')).pointerEvents)).toBe('none');
    // Curva vuota: 100% costante. Forma d'onda: AMP × unit sopra e sotto l'asse; nulla nel silenzio.
    const cols = await wave(page, id, [...F, 0.75]);
    for (const w of cols.slice(0, 4)) {
      expect(Math.abs(w.up - AMP * c.gain * unit)).toBeLessThan(1.01);
      expect(Math.abs(w.up - w.down)).toBeLessThan(0.51);
    }
    expect(cols[4].up + cols[4].down).toBeLessThan(1.01);
    for (const p of g.pts) { expect(p.v).toBe(100); expect(Math.abs(p.y - (mid - unit))).toBeLessThan(0.51); }
    // Valori noti: maniglie, linea e forma d'onda nella stessa scala.
    for (const v of [0.75, 0.5, 0.25, 0]) {
      await setConstant(page, id, v);
      const env = await envOf(page, id);
      expect(env.points.map(p => p.v)).toEqual([v, v]);
      g = await geo(page, id);
      ({ mid, unit } = scaleOf(g));
      for (const p of g.pts) { expect(p.v).toBe(Math.round(v * 100)); expect(Math.abs(p.y - (mid - v * unit))).toBeLessThan(0.51); }
      for (const q of g.lineYs) expect(Math.abs(q.y - (mid - v * unit))).toBeLessThan(0.51);
      const ws = await wave(page, id, F);
      for (const w of ws) {
        // segnale risultante = riferimento × guadagno, simmetrico (allo 0%: una riga di 1 px sull'asse)
        expect(Math.abs(w.up - AMP * c.gain * v * unit)).toBeLessThan(1.01);
        // Allo 0% la riga minima di 1 px sta subito sotto l'asse: asimmetria di 1 px al più.
        expect(Math.abs(w.up - w.down)).toBeLessThan(v === 0 ? 1.01 : 0.51);
      }
      if (v === 0.5) {
        // Nella geometria precedente il 50% stava sull'asse (metà dell'altezza): ora sta a metà della metà superiore.
        for (const p of g.pts) expect(g.axis - p.y).toBeGreaterThan(unit / 2 - 1);
      }
      if (v === 0) {
        for (const p of g.pts) expect(Math.abs(p.y - g.axis)).toBeLessThan(0.51);
        for (const w of ws) expect(w.up + w.down).toBeLessThan(1.01);
      }
    }
    // Allo 0% i controlli dei bordi sono afferrabili sull'asse (non l'asse né la forma d'onda).
    ({ mid, unit } = scaleOf(await geo(page, id)));
    const e0 = await center(page, clip(page, id).locator('.hs-env-edge-start'));
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).className, [e0.x, e0.y])).toContain('hs-env-edge');
    // Trascinamento in su di 0,5 × unit: 50% (risoluzione 1/unit).
    await page.mouse.move(e0.x, e0.y); await page.mouse.down();
    await page.mouse.move(e0.x, e0.y - Math.round(unit / 2), { steps: 5 }); await page.mouse.up();
    let env = await envOf(page, id);
    expect(Math.abs(env.points[0].v - 0.5)).toBeLessThanOrEqual(1 / unit + 0.001);
    await expect(page.locator('#hsEnvVal')).toHaveValue(String(Math.round(env.points[0].v * 100)));
    // In su oltre il 100% e in giù sotto l'asse: 1 e 0, mai valori negativi.
    const e1 = await center(page, clip(page, id).locator('.hs-env-edge-start'));
    await page.mouse.move(e1.x, e1.y); await page.mouse.down();
    await page.mouse.move(e1.x, e1.y - 300, { steps: 4 }); await page.mouse.up();
    expect((await envOf(page, id)).points[0].v).toBe(1);
    const e2 = await center(page, clip(page, id).locator('.hs-env-edge-start'));
    expect(e2.y).toBeGreaterThan(g.ov.top + 2); // il 100% non sale sul titolo della clip
    await page.mouse.move(e2.x, e2.y); await page.mouse.down();
    await page.mouse.move(e2.x, e2.y + 400, { steps: 4 }); await page.mouse.up();
    env = await envOf(page, id);
    expect(env.points[0].v).toBe(0);
    await expect(page.locator('#hsEnvVal')).toHaveValue('0');
    // Nel tratto silenzioso il guadagno si modifica come altrove: la curva non segue il contorno del suono.
    g = await geo(page, id);
    ({ mid, unit } = scaleOf(g));
    const xs = g.ov.left + (4.5 - 0) * g.pps;
    await page.mouse.click(xs, mid - 0.6 * unit);
    env = await envOf(page, id);
    const p = env.points.find(q => Math.abs(q.t - 4.5) < 0.02);
    expect(p).toBeTruthy();
    expect(Math.abs(p.v - 0.6)).toBeLessThanOrEqual(1 / unit + 0.005);
    expect((await wave(page, id, [0.75]))[0].up).toBeLessThan(1.01);
    // Il campo numerico sposta il punto nella stessa scala.
    await page.locator('#hsEnvVal').fill('35');
    await page.locator('#hsEnvVal').press('Enter');
    const sel = await center(page, clip(page, id).locator('.hs-env-pt.selected'));
    ({ mid, unit } = scaleOf(await geo(page, id)));
    expect(Math.abs(sel.y - (mid - 0.35 * unit))).toBeLessThan(0.51);
  });

  test('forme: entrata e uscita converge sull’asse; la forma d’onda segue la rampa; uscita dal volume nel tempo', async ({ page }) => {
    const id = await setupVoice(page);
    const c = await mo(page, 'clip', id);
    await page.getByRole('button', { name: 'Entrata e uscita' }).click();
    await page.waitForTimeout(200);
    const env = await envOf(page, id);
    expect(env.points.map(p => p.v)).toEqual([0, 1, 1, 0]);
    const g = await geo(page, id);
    const { mid, unit } = scaleOf(g);
    // Estremi sull'asse, punti al 100% sulla linea del 100%.
    for (const p of g.pts) expect(Math.abs(p.y - (mid - (p.v / 100) * unit))).toBeLessThan(0.51);
    expect(g.pts.filter(p => p.v === 0).every(p => Math.abs(p.y - g.axis) < 0.51)).toBe(true);
    // Forma d'onda lungo la rampa di entrata: proporzionale al valore della curva (colonne nel seno).
    const rIn = env.points[1].t;
    const fs = [0.25, 0.5, 0.75].map(k => (k * rIn) / c.duration);
    const ws = await wave(page, id, fs);
    ws.forEach((w, k) => {
      const v = (k + 1) * 0.25;
      expect(Math.abs(w.up - AMP * c.gain * v * unit)).toBeLessThan(1.5);
      expect(Math.abs(w.up - w.down)).toBeLessThan(0.51);
    });
    // La linea passa per gli stessi valori (y = mid − v × unit) negli stessi istanti.
    for (const k of [0.25, 0.5, 0.75]) {
      const x = g.ov.left + k * rIn * g.pps;
      const seg = g.lineYs.find((q, i) => i > 0 && g.lineYs[i - 1].x <= x && q.x >= x);
      const prev = g.lineYs[g.lineYs.indexOf(seg) - 1];
      const y = prev.y + (seg.y - prev.y) * (x - prev.x) / (seg.x - prev.x);
      expect(Math.abs(y - (mid - k * unit))).toBeLessThan(0.6);
    }
    // Fuori dal volume nel tempo: nessun punto, nessun asse; resta il segno passivo della curva.
    await page.keyboard.press('Escape');
    await expect(clip(page, id)).not.toHaveClass(/hs-env-editing/);
    await expect(clip(page, id).locator('.hs-env-pt')).toHaveCount(0);
    await expect(page.locator('.hs-env-axis')).toHaveCount(0);
    await expect(clip(page, id).locator('.hs-env-mark')).toHaveCount(1);
  });

  test('tempo e persistenza: zoom, scorrimento, tagli, riestensione, spostamento, ambiente ripetuto, Annulla/Ripeti, riapertura; fascia della voce invariata', async ({ page }) => {
    await openApp(page);
    const ids = await cupolaRiferimento(page);
    const id = ids.ambiente;
    expect((await mo(page, 'clip', id)).loop).toBe(true); // ambiente ripetuto, curva di 6 punti
    const enter = async () => { await mo(page, 'select', id); await page.locator('#hsEnvEdit').click(); await expect(clip(page, id)).toHaveClass(/hs-env-editing/); await page.waitForTimeout(250); };
    /** Ogni maniglia: y = mid − v × unit; x = origine + istante nella composizione × pps. */
    const check = async () => {
      const c = await mo(page, 'clip', id), g = await geo(page, id), { mid, unit } = scaleOf(g);
      const vis = c.env.filter(p => p.t >= c.offset - 1e-6 && p.t <= c.offset + c.duration + 1e-6);
      for (const p of g.pts.filter(q => !q.edge)) {
        const q = c.env[p.i];
        expect(Math.abs(p.y - (mid - q.v * unit))).toBeLessThan(0.51);
        expect(Math.abs(p.x - (g.lanesLeft + (c.start + q.t - c.offset) * g.pps))).toBeLessThan(1.01);
      }
      for (const p of g.pts.filter(q => q.edge)) {
        const u = p.edge === 'start' ? c.offset : c.offset + c.duration;
        const { envValue } = await import('../custom/studio/model.js');
        expect(Math.abs(p.y - (mid - envValue(c.env, u) * unit))).toBeLessThan(0.61);
      }
      return { c, vis, g };
    };
    await mo(page, 'pps', 40);
    await enter();
    const s0 = await check();
    const band0 = await page.locator('.hs-voice-ref canvas').evaluate(cv => cv.toDataURL());
    // Zoom e scorrimento: cambiano solo le x.
    await mo(page, 'pps', 90); await check();
    await mo(page, 'scroll', 300); await check();
    await mo(page, 'pps', 40); await mo(page, 'scroll', 0);
    // Trascinamento di un punto: la fascia della voce non cambia; la guida è all'istante del punto.
    const pt = clip(page, id).locator('.hs-env-pt:not(.hs-env-edge)').nth(1);
    const a = await center(page, pt);
    await page.mouse.move(a.x, a.y); await page.mouse.down();
    await page.mouse.move(a.x, a.y + 20, { steps: 4 }); await page.mouse.up();
    const s1 = await check();
    expect(await page.locator('.hs-voice-ref canvas').evaluate(cv => cv.toDataURL())).toBe(band0);
    const selT = await page.evaluate(() => window.HSW.studioApi.state.montage.envSel);
    expect(Math.abs(+(await page.locator('#hsGuide').getAttribute('data-t')) - (s1.c.start + selT - s1.c.offset))).toBeLessThan(1e-3);
    // Annulla / Ripeti: stessa curva, stesse coordinate.
    await page.keyboard.press('Control+z');
    expect((await check()).c.env).toEqual(s0.c.env);
    await page.keyboard.press('Control+y');
    expect((await check()).c.env).toEqual(s1.c.env);
    // Tagli (dalla scheda Clip): i punti restano, il bordo mostra il valore della curva lì; poi riestensione.
    await page.keyboard.press('Escape');
    await mo(page, 'select', id);
    await page.locator('#hsInspTrimIn').fill('3'); await page.locator('#hsInspTrimIn').press('Enter');
    await page.locator('#hsInspTrimOut').fill('2'); await page.locator('#hsInspTrimOut').press('Enter');
    await enter();
    const s2 = await check();
    expect(s2.c.env).toEqual(s1.c.env); // nessun punto tolto né riscalato
    await page.keyboard.press('Escape');
    await mo(page, 'select', id);
    await page.locator('#hsInspTrimIn').fill('0'); await page.locator('#hsInspTrimIn').press('Enter');
    await page.locator('#hsInspTrimOut').fill('0'); await page.locator('#hsInspTrimOut').press('Enter');
    // Spostamento della clip: la curva la segue.
    const st = (await mo(page, 'clip', id)).start;
    await page.locator('#hsInspStart').fill(String(+(st + 1.5).toFixed(2))); await page.locator('#hsInspStart').press('Enter');
    await enter();
    const s3 = await check();
    expect(s3.c.start).toBeCloseTo(st + 1.5, 2);
    expect(s3.c.env).toEqual(s1.c.env);
    // Riapertura: stessa curva, stessa geometria.
    await page.evaluate(() => window.HSW.studioApi.flushSaves && window.HSW.studioApi.flushSaves());
    await page.reload();
    await view(page, 'montaggio');
    await mo(page, 'pps', 40);
    await enter();
    expect((await check()).c.env).toEqual(s1.c.env);
  });
});
