// Effetto «in un punto del testo»: sincronizzazione, taglio iniziale e spostamento (09/12/2026).
// Tre posizioni distinte:
//   - ancoraggio al testo: il punto nel brano (dà solo la stima, finché non si sincronizza);
//   - sincronizzazione: edits[c-id].sync = { take, t }, t = secondi nella take in cui cade
//     l'ORIGINE DEL MATERIALE (lo 0 del suono, prima dei tagli), come per gli altri effetti
//     un taglio non sposta il materiale nel tempo;
//   - clip nella composizione: start = voiceBase + t + taglio iniziale, offset = taglio.
// Ogni gesto che colloca la clip (trascinamento, campo «Inizio», frecce, «Sincronizza alla
// testina») dice dove deve COMINCIARE la clip: il taglio va tolto una volta sola.
// Caso a tempi noti (fixture della Cupolotta): voce del brano B da 4,5 s (take senza tagli,
// voiceBase 4,5); «Mattoni posati» dura 2,6 s e ha un colpo netto a circa 1,55 s del materiale.
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { cupolaMontaggio } from './cupolotta.mjs';
import { view } from './studio-helpers.mjs';

test.describe.configure({ timeout: 150_000 });

const VB = 4.5, D = 2.6, TOL = 0.011; // 1 px a 100 px/s
const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const mo = (page, fn, arg) => page.evaluate(async ([fn, arg]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  if (fn === 'seek') { S.seek = arg; Mo.renderMix(); }
  if (fn === 'pps') { S.montage.pps = arg; Mo.renderMix(); }
  return null;
}, [fn, arg]);
/** La clip come la compone il modello, l'override salvato e il nodo nella timeline. */
const now = (page, id) => page.evaluate(id => {
  const api = window.HSW.studioApi;
  const c = api.compose().clips.find(x => x.id === id);
  const n = document.querySelector(`.hs-clip[data-clip="${id}"]`);
  const lanes = document.querySelector('#hsScroller .hs-lanes');
  return { start: c.start, duration: c.duration, offset: c.offset || 0, origin: c.start - (c.offset || 0), sync: c.sync,
    edit: JSON.parse(JSON.stringify(api.state.project.edits[id] || null)),
    x: n && (n.getBoundingClientRect().left - lanes.getBoundingClientRect().left) / api.state.montage.pps };
}, id);
async function expectAt(page, id, { start, offset, t }) {
  const c = await now(page, id);
  expect(c.start).toBeCloseTo(start, 3);
  expect(c.offset).toBeCloseTo(offset, 3);
  expect(c.duration).toBeCloseTo(D - offset, 3);
  expect(c.sync).toBe('sincronizzato');
  expect(c.edit.sync.t).toBeCloseTo(t, 3); // origine del materiale nella take
  expect(c.origin).toBeCloseTo(VB + t, 3);
  expect(Math.abs(c.x - start)).toBeLessThan(TOL); // la timeline disegna la stessa posizione
  return c;
}
async function field(page, id, v) {
  await page.locator(id).fill(String(v));
  await page.locator(id).press('Enter');
}
async function setup(page) {
  await openApp(page);
  const ids = await cupolaMontaggio(page);
  await mo(page, 'pps', 100);
  return ids;
}
/** Sincronizza alla testina (dentro la voce: nessuna domanda). */
async function syncHere(page, id, at) {
  await clip(page, id).scrollIntoViewIfNeeded();
  await clip(page, id).click();
  await mo(page, 'seek', at);
  await page.locator('#hsSyncHere').click();
}
/** Trascina il corpo della clip di dx pixel, senza aggancio (Alt); restituisce la guida a metà gesto. */
async function drag(page, id, dx) {
  await clip(page, id).scrollIntoViewIfNeeded();
  const b = await clip(page, id).boundingBox();
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 3 });
  await page.mouse.move(x + dx, y, { steps: 3 });
  const during = {
    guide: +(await page.locator('#hsGuide').getAttribute('data-t')),
    node: await page.evaluate(([id, pps]) => (document.querySelector(`.hs-clip[data-clip="${id}"]`).getBoundingClientRect().left - document.querySelector('#hsScroller .hs-lanes').getBoundingClientRect().left) / pps, [id, 100])
  };
  await page.mouse.up();
  await page.keyboard.up('Alt');
  return during;
}

test.describe('Effetto in un punto del testo: taglio iniziale e spostamento', () => {
  test('generato, sincronizzato, tagliato, spostato (trascinamento, campo, frecce, testina), riesteso; Annulla/Ripeti; riapertura', async ({ page }) => {
    const ids = await setup(page);
    const id = ids.punto;
    // 1. Generato dalla Partitura: posizione stimata dall'ancoraggio, nessun override.
    let c = await now(page, id);
    expect(c.sync).toBe('stimato');
    expect(c.edit).toBeNull();
    expect([c.offset, c.duration]).toEqual([0, D]);
    expect(c.start).toBeGreaterThan(VB);
    expect(c.start).toBeLessThan(VB + 4);
    // 2. Sincronizzazione alla testina a 5,5 s: la clip (non tagliata) comincia lì; t = 1 s nella take.
    await syncHere(page, id, 5.5);
    await expectAt(page, id, { start: 5.5, offset: 0, t: 1 });
    await expect(page.locator('#hsSyncState')).toContainText('1,00 s');
    // 3. Taglio iniziale di 0,3 s: il materiale resta dov'è (origine 5,5), la clip comincia a 5,8.
    await field(page, '#hsInspTrimIn', 0.3);
    await expectAt(page, id, { start: 5.8, offset: 0.3, t: 1 });
    // Lo stato dice dove comincia la clip nella take (1,30 s), non l'origine del materiale.
    await expect(page.locator('#hsSyncState')).toContainText('1,30 s');
    // 4. Spostamento dopo il taglio: +50 px = +0,5 s. Anteprima, guida e risultato a 6,3 s
    //    (prima della correzione la clip finiva a 6,6: il taglio contato due volte).
    const during = await drag(page, id, 50);
    expect(Math.abs(during.guide - 6.3)).toBeLessThan(TOL);
    expect(Math.abs(during.node - 6.3)).toBeLessThan(TOL);
    await expectAt(page, id, { start: 6.3, offset: 0.3, t: 1.5 });
    // 5. Campo «Inizio»: 7 s → la clip comincia a 7 s.
    await clip(page, id).click();
    await field(page, '#hsInspStart', 7);
    await expectAt(page, id, { start: 7, offset: 0.3, t: 2.2 });
    await expect(page.locator('#hsInspStart')).toHaveValue(/^7(\.0+)?$/);
    // 6. Frecce: +0,1 s.
    await clip(page, id).focus();
    await page.keyboard.press('ArrowRight');
    await expectAt(page, id, { start: 7.1, offset: 0.3, t: 2.3 });
    // 7. Sincronizzazione alla testina con la clip tagliata: comincia alla testina (5,3 s).
    await syncHere(page, id, 5.3);
    await expectAt(page, id, { start: 5.3, offset: 0.3, t: 0.5 });
    await expect(page.locator('#hsSyncState')).toContainText('0,80 s');
    // 8. Riestensione (taglio tolto): il materiale resta fermo, la clip si allunga a sinistra.
    await clip(page, id).click();
    await field(page, '#hsInspTrimIn', 0);
    await expectAt(page, id, { start: 5, offset: 0, t: 0.5 });
    // 9. Annulla/Ripeti ripercorrono gli stati esatti.
    await page.locator('#hsUndoMix').click();
    await expectAt(page, id, { start: 5.3, offset: 0.3, t: 0.5 });
    await page.locator('#hsUndoMix').click();
    await expectAt(page, id, { start: 7.1, offset: 0.3, t: 2.3 });
    await page.locator('#hsUndoMix').click();
    await expectAt(page, id, { start: 7, offset: 0.3, t: 2.2 });
    await page.locator('#hsRedoMix').click();
    await page.locator('#hsRedoMix').click();
    await expectAt(page, id, { start: 5.3, offset: 0.3, t: 0.5 });
    // 10. Salvataggio e riapertura: stessa posizione, stesso taglio, ancora sincronizzato.
    const before = await now(page, id);
    await page.evaluate(() => window.HSW.studioApi.flushSaves && window.HSW.studioApi.flushSaves());
    await page.reload();
    await view(page, 'montaggio');
    await mo(page, 'pps', 100);
    const after = await expectAt(page, id, { start: 5.3, offset: 0.3, t: 0.5 });
    expect(after.edit).toEqual(before.edit);
  });

  test('spostare prima o dopo il taglio porta allo stesso risultato', async ({ page }) => {
    const ids = await setup(page);
    const id = ids.punto;
    // Spostamento, poi taglio.
    await syncHere(page, id, 5.5);
    await drag(page, id, 50);
    await expectAt(page, id, { start: 6, offset: 0, t: 1.5 });
    await clip(page, id).click();
    await field(page, '#hsInspTrimIn', 0.3);
    const a = await expectAt(page, id, { start: 6.3, offset: 0.3, t: 1.5 });
    // Taglio, poi spostamento (dallo stesso punto di partenza).
    await page.locator('#hsSyncClear').click();
    await field(page, '#hsInspTrimIn', 0);
    await syncHere(page, id, 5.5);
    await field(page, '#hsInspTrimIn', 0.3);
    await expectAt(page, id, { start: 5.8, offset: 0.3, t: 1 });
    await drag(page, id, 50);
    const b = await expectAt(page, id, { start: 6.3, offset: 0.3, t: 1.5 });
    expect(b.edit).toEqual(a.edit);
  });

  test('timeline, guida, ascolto ed esportazione: il materiale suona dove la clip è disegnata', async ({ page }) => {
    const ids = await setup(page);
    const id = ids.punto;
    await syncHere(page, id, 5.5);
    await field(page, '#hsInspTrimIn', 0.3);
    const during = await drag(page, id, 50);
    const c = await expectAt(page, id, { start: 6.3, offset: 0.3, t: 1.5 });
    expect(Math.abs(during.guide - c.start)).toBeLessThan(TOL);
    // Solo la traccia degli effetti, e la campana (0,5–7,5 s, sovrapposta) silenziata.
    await page.locator('[data-solo="effetti"]').click();
    await clip(page, ids.campana).scrollIntoViewIfNeeded();
    await clip(page, ids.campana).click();
    await page.locator('#hsInspMute').check();
    // Il colpo netto del materiale (a circa 1,55 s del file) deve cadere a origine + 1,55 = 7,55 s.
    const probe = await page.evaluate(async id => {
      const A = await import(new URL('custom/studio/audio.js', location.href).href);
      const shared = await import(new URL('custom/studio/shared.js', location.href).href);
      const tl = window.HSW.studioApi.compose();
      const bufs = await shared.loadBuffers(tl);
      const c = tl.clips.find(x => x.id === id);
      const src = bufs.get(c.source);
      const x = src.getChannelData(0);
      let peak = 0, at = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > peak) { peak = Math.abs(x[i]); at = i; }
      const rate = A.EXPORT_RATE;
      const off = new OfflineAudioContext(2, Math.ceil(tl.duration * rate), rate);
      // Ascolto della sola clip (lo stesso scheduleTimeline del lettore, sulle sole sue clip).
      A.scheduleTimeline(off, { ...tl, clips: [c] }, bufs, { from: 0, at: 0, liveEnvelopes: true });
      const out = (await off.startRendering()).getChannelData(0);
      let p2 = 0, at2 = 0; for (let i = Math.floor(c.start * rate); i < Math.ceil((c.start + c.duration) * rate); i++) if (Math.abs(out[i]) > p2) { p2 = Math.abs(out[i]); at2 = i; }
      // Primo campione udibile della clip (dopo il micro-attacco) nell'ascolto.
      let first = -1; for (let i = Math.floor((c.start - 0.5) * rate); i < out.length; i++) if (Math.abs(out[i]) > 1e-4) { first = i; break; }
      return { srcPeakT: at / src.sampleRate, listenPeakT: at2 / rate, listenFirstT: first / rate, rate };
    }, id);
    expect(probe.srcPeakT).toBeGreaterThan(1.4);
    expect(probe.srcPeakT).toBeLessThan(1.7);
    const expected = c.origin + probe.srcPeakT;
    expect(Math.abs(probe.listenPeakT - expected)).toBeLessThan(0.003);
    expect(Math.abs(probe.listenFirstT - c.start)).toBeLessThan(0.006);
    // Esportazione: stessa posizione del colpo e dell'inizio.
    const { exportAudio } = await import('./studio-helpers.mjs');
    const { readWav } = await import('./audio-fixtures.mjs');
    const w = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
    const rate = w.rate || w.sampleRate || probe.rate;
    let p = 0, at = 0;
    for (let i = Math.floor(c.start * rate); i < Math.ceil((c.start + c.duration) * rate); i++) if (Math.abs(w.left[i]) > p) { p = Math.abs(w.left[i]); at = i; }
    expect(Math.abs(at / rate - expected)).toBeLessThan(0.003);
    let first = -1; for (let i = Math.floor((c.start - 0.5) * rate); i < w.left.length; i++) if (Math.abs(w.left[i]) > 1e-4) { first = i; break; }
    expect(Math.abs(first / rate - c.start)).toBeLessThan(0.006);
  });
});
