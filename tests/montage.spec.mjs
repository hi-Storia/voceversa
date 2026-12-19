// Montaggio interattivo: gesti sulle clip, override, ascolto/esportazione
// coerenti, saturazione, MP3, undo/redo, progetti con modifiche manuali.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openApp, editor, download, track, storedDocs } from './helpers.mjs';
import { openDemo, demoWithVoices, view, timeline, studioState, importVoice, idbCount, exportAudio, exportMenu, openPanel, applyForm, menuItem } from './studio-helpers.mjs';
import { readWav, rms, toneLevel } from './audio-fixtures.mjs';

const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const pps = page => page.evaluate(() => window.HSW.studioApi.state.montage.pps);
const clipIdOf = async (page, kind, brano) => (await timeline(page)).clips.find(c => c.kind === kind && c.brano === brano).id;

async function drag(page, locator, dx, { at = 'center', alt = true } = {}) {
  const box = await locator.boundingBox();
  const x = at === 'left' ? box.x + 2 : at === 'right' ? box.x + box.width - 2 : box.x + box.width / 2;
  const y = box.y + box.height / 2;
  if (alt) await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 3 });
  await page.mouse.move(x + dx, y, { steps: 3 });
  await page.mouse.up();
  if (alt) await page.keyboard.up('Alt');
  await page.waitForTimeout(150);
}

async function exportWav(page) {
  const f = await exportAudio(page, 'master', { credits: false });
  return readWav(f.buffer);
}

test.describe('Montaggio', () => {
  test('spostare un effetto: resta legato al brano e segue una take più lunga; ripristino', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await clipIdOf(page, 'effetto', 'bdemoc'); // campana alla fine di C
    const before = (await timeline(page)).clips.find(c => c.id === id).start;
    const p = await pps(page);
    await drag(page, clip(page, id), p * 1.0);
    let tl = await timeline(page);
    const moved = tl.clips.find(c => c.id === id);
    expect(moved.start).toBeCloseTo(before + 1.0, 1);
    expect(moved.edited).toBe(true);
    await expect(clip(page, id)).toHaveClass(/edited/);
    // Nuova take per C, più lunga di 1,5 s: la campana la segue.
    await view(page, 'registrazione');
    await importVoice(page, 2, 880, 2.5, 'voce-c-lunga.wav');
    await page.locator('.hs-take').nth(1).locator('input[type=radio]').check();
    await view(page, 'montaggio');
    tl = await timeline(page);
    expect(tl.clips.find(c => c.id === id).start).toBeCloseTo(moved.start + 1.5, 1);
    // Ripristino dall'ispettore.
    await clip(page, id).click();
    await (await menuItem(page, 'hsInspReset')).click();
    tl = await timeline(page);
    expect(tl.clips.find(c => c.id === id).edited).toBe(false);
    expect(tl.clips.find(c => c.id === id).start).toBeCloseTo(before + 1.5, 1);
  });

  test('scollegare una clip dal brano: posizione autonoma che non segue più il testo', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await clipIdOf(page, 'effetto', 'bdemoc');
    await clip(page, id).click();
    await openPanel(page, 'hsInspMore');
    await (await menuItem(page, 'hsInspDetach')).click();
    const abs = (await timeline(page)).clips.find(c => c.id === id);
    expect(abs.detached).toBe(true);
    await view(page, 'registrazione');
    await importVoice(page, 2, 880, 2.5, 'voce-c-lunga.wav');
    await page.locator('.hs-take').nth(1).locator('input[type=radio]').check();
    await view(page, 'montaggio');
    expect((await timeline(page)).clips.find(c => c.id === id).start).toBeCloseTo(abs.start, 3);
  });

  test('tagli e dissolvenze con le maniglie: il WAV corrisponde', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await clipIdOf(page, 'effetto', 'bdemoc');
    const c0 = (await timeline(page)).clips.find(c => c.id === id);
    const p = await pps(page);
    await drag(page, clip(page, id), -p * 4, { at: 'right' }); // taglia 4 s dalla fine
    let c = (await timeline(page)).clips.find(x => x.id === id);
    expect(c.duration).toBeCloseTo(c0.duration - 4, 1);
    expect(c.start).toBeCloseTo(c0.start, 3);
    // Entrata graduale di 1 s (forma della curva: punti 0% → 100%; nessuna dissolvenza parametrica).
    await clip(page, id).click();
    await page.locator('#hsEnvEdit').click();
    await page.locator('#hsEnvForms .hs-env-form[data-preset="entrata"]').click();
    await clip(page, id).locator('.hs-env-pt[data-i="1"]').click();
    await page.locator('#hsEnvPos').fill(String(c.start + 1));
    await page.locator('#hsEnvPos').press('Enter');
    await page.keyboard.press('Escape');
    c = (await timeline(page)).clips.find(x => x.id === id);
    expect(c.fadeIn).toBeLessThanOrEqual(0.01); // solo il micro-attacco tecnico dell'effetto
    expect(c.env[1].t - c.offset).toBeCloseTo(1, 2);
    expect(c.env[0]).toEqual({ t: c.offset, v: 0 });
    const w = await exportWav(page);
    const end = c.start + c.duration;
    expect(rms(w.left, w.rate, end + 0.1, end + 1.0)).toBeLessThan(0.002); // dopo il taglio: silenzio
    expect(rms(w.left, w.rate, c.start + 1.2, c.start + 1.8)).toBeGreaterThan(0.02);
    expect(rms(w.left, w.rate, c.start + 0.02, c.start + 0.2)).toBeLessThan(rms(w.left, w.rate, c.start + 1.0, c.start + 1.2)); // entrata graduale
  });

  test('forme d\'onda e posizioni coincidono con l\'audio esportato', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const p = await pps(page);
    const tl = await timeline(page);
    const w = await exportWav(page);
    for (const [brano, freq] of [['bdemoa', 440], ['bdemob', 660], ['bdemoc', 880]]) {
      const c = tl.clips.find(x => x.kind === 'voce' && x.brano === brano);
      const el = clip(page, c.id);
      const left = await el.evaluate(n => parseFloat(n.style.left));
      const width = await el.evaluate(n => parseFloat(n.style.width));
      expect(left).toBeCloseTo(c.start * p, 0);
      expect(width).toBeCloseTo(c.duration * p, 0);
      const inked = await el.locator('canvas').evaluate(cv => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
      expect(inked).toBeGreaterThan(100);
      expect(toneLevel(w.left, w.rate, freq, c.start + 0.1, c.start + c.duration - 0.1)).toBeGreaterThan(0.25);
      expect(toneLevel(w.left, w.rate, freq, Math.max(0, c.start - 0.5), c.start - 0.05)).toBeLessThan(0.01);
    }
  });

  test('volume della clip, mute e solo delle tracce', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const idA = await clipIdOf(page, 'voce', 'bdemoa');
    const a = (await timeline(page)).clips.find(c => c.id === idA);
    const base = toneLevel((await exportWav(page)).left, 44100, 440, a.start + 0.2, a.start + 1.8);
    await clip(page, idA).click();
    await page.locator('#hsInspGain').fill('-12');
    await page.locator('#hsInspGain').dispatchEvent('change');
    let w = await exportWav(page);
    expect(toneLevel(w.left, w.rate, 440, a.start + 0.2, a.start + 1.8) / base).toBeCloseTo(Math.pow(10, -12 / 20), 1);
    await page.locator('[data-mute=voce]').click();
    w = await exportWav(page);
    expect(toneLevel(w.left, w.rate, 440, a.start + 0.2, a.start + 1.8)).toBeLessThan(0.002);
    await page.locator('#hsExportAudio').click();
    await expect(page.locator('#hsExport')).toContainText('tracce escluse');
    await page.locator('#hsExport .modal-footer .btn-secondary').click();
    await page.locator('[data-mute=voce]').click();
    await page.locator('[data-solo=effetti]').click();
    w = await exportWav(page);
    expect(toneLevel(w.left, w.rate, 440, a.start + 0.2, a.start + 1.8)).toBeLessThan(0.002);
    expect(rms(w.left, w.rate, 0.1, 0.45)).toBeLessThan(0.002); // ambiente escluso
    expect(rms(w.left, w.rate, 3.2, 5.5)).toBeGreaterThan(0.005); // passi presenti
  });

  test('annulla e ripeti del montaggio, separati dal testo', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await clipIdOf(page, 'effetto', 'bdemob');
    const p = await pps(page);
    await drag(page, clip(page, id), p * 0.8);
    await clip(page, id).click();
    await applyForm(page, 'uscita');
    let s = await studioState(page);
    expect(s.project.edits[id].env.points.at(-1).v).toBe(0);
    expect(s.project.edits[id].fadeOut).toBeUndefined(); // nessuna dissolvenza parametrica
    await page.locator('#hsMix').focus();
    await page.keyboard.press('Control+z');
    s = await studioState(page);
    expect(s.project.edits[id].env).toBeUndefined();
    expect(s.project.edits[id].dStart).toBeCloseTo(0.8, 1);
    await page.keyboard.press('Control+z');
    expect((await studioState(page)).project.edits[id]).toBeUndefined();
    await page.keyboard.press('Control+y');
    expect((await studioState(page)).project.edits[id].dStart).toBeCloseTo(0.8, 1);
    // Il testo non è stato toccato dagli annulla del montaggio.
    await view(page, 'scrittura');
    await expect(editor(page)).toContainText('Era una mattina come tante altre.');
    await expect(editor(page)).toContainText('Quel giorno avrebbe cambiato la storia della città.');
  });

  test('frecce, spazio e Canc sulle clip; suono aggiunto dalla biblioteca', async ({ page }) => {
    await openApp(page);
    await openDemo(page);
    await view(page, 'montaggio');
    await page.locator('#hsAddSound').click();
    await page.locator('.hs-lib-search').fill('anta');
    await expect(page.locator('.hs-lib-item')).toHaveCount(1);
    await expect(page.locator('.hs-lib-item')).toContainText('Ricostruzione sonora');
    await expect(page.locator('.hs-lib-item')).toContainText('CC BY 4.0');
    await page.locator('.hs-lib-item .btn-primary').click();
    let tl = await timeline(page);
    const free = tl.clips.find(c => c.kind === 'libero');
    expect(free.start).toBeCloseTo(0, 3);
    await clip(page, free.id).focus();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('ArrowRight');
    tl = await timeline(page);
    expect(tl.clips.find(c => c.id === free.id).start).toBeCloseTo(1.1, 3);
    await clip(page, free.id).focus();
    await page.keyboard.press('Delete');
    tl = await timeline(page);
    expect(tl.clips.find(c => c.id === free.id)).toBeUndefined();
  });

  test('saturazione: segnalata prima di esportare e corretta senza toccare le registrazioni', async ({ page }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    for (const tr of ['voce', 'effetti', 'ambienti']) {
      await page.locator(`.hs-track-label[data-track=${tr}] input[type=range]`).fill('1.5');
      await page.locator(`.hs-track-label[data-track=${tr}] input[type=range]`).dispatchEvent('change');
    }
    await page.locator('#hsMasterGain').fill('1.5');
    await page.locator('#hsMasterGain').dispatchEvent('change');
    await page.locator('#hsExportAudio').click();
    await page.locator('#hsExport input[value=master]').check();
    await page.locator('#hsExpCredits').uncheck();
    await page.locator('#hsExpGo').click();
    await expect(page.locator('#hsExpStatus')).toContainText('supera 0 dBTP');
    const f = await download(page, () => page.locator('#hsFixPeaks').click());
    const w = readWav(f.buffer);
    let peak = 0; for (const v of w.left) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThan(0.95);
    expect(peak).toBeGreaterThan(0.7);
    await expect(page.locator('#hsMixStatus')).toContainText('picco');
    const s = await studioState(page);
    expect(s.project.mix.master).toBeLessThan(1.5);
    expect(s.project.takes.every(t => t.gain === 1)).toBe(true); // registrazioni intatte
  });

  test('esportazione MP3: file valido, durata corretta, decodificabile', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const tl = await timeline(page);
    const f = await exportAudio(page, 'narrazione', { credits: false });
    expect(f.name).toMatch(/\.mp3$/);
    const b = f.buffer;
    const sync = b[0] === 0xff && (b[1] & 0xe0) === 0xe0;
    expect(sync || b.subarray(0, 3).toString() === 'ID3').toBe(true);
    expect(b.length).toBeGreaterThan(tl.duration * 192000 / 8 * 0.9);
    const d = await page.evaluate(async b64 => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const buf = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes.buffer);
      const ch = buf.getChannelData(0); let e = 0; for (let i = Math.floor(1.0 * buf.sampleRate); i < 2.0 * buf.sampleRate; i++) e += ch[i] * ch[i];
      return { duration: buf.duration, rate: buf.sampleRate, channels: buf.numberOfChannels, rmsVoiceA: Math.sqrt(e / buf.sampleRate) };
    }, b.toString('base64'));
    expect(d.channels).toBe(2);
    expect(Math.abs(d.duration - tl.duration)).toBeLessThan(0.1);
    expect(d.rmsVoiceA).toBeGreaterThan(0.1);
    expect(t.external).toEqual([]);
  });

  test('modifiche manuali nel progetto .zip, riaperto in un browser pulito', async ({ page, browser }) => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const id = await clipIdOf(page, 'effetto', 'bdemob');
    const p = await pps(page);
    await drag(page, clip(page, id), p * 0.6);
    await clip(page, id).click();
    await applyForm(page, 'uscita');
    await page.locator('[data-solo=voce]').click();
    await page.locator('[data-solo=voce]').click();
    const tl = await timeline(page);
    const zip = await download(page, () => exportMenu(page, 'project'));
    const ctx = await browser.newContext({ acceptDownloads: true });
    const fresh = await ctx.newPage();
    await openApp(fresh);
    await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    await view(fresh, 'montaggio');
    const tl2 = await timeline(fresh);
    expect(tl2.clips.map(c => [c.id, +c.start.toFixed(3), +c.duration.toFixed(3), +c.fadeOut.toFixed(3), !!c.edited, c.env || null, !!c.envOwnsFades]))
      .toEqual(tl.clips.map(c => [c.id, +c.start.toFixed(3), +c.duration.toFixed(3), +c.fadeOut.toFixed(3), !!c.edited, c.env || null, !!c.envOwnsFades]));
    expect(tl.clips.filter(c => c.envOwnsFades)).toHaveLength(1);
    await ctx.close();
  });

  test('esempio articolato: ambienti e effetti sovrapposti, modifiche già presenti', async ({ page }) => {
    await openApp(page);
    await openDemo(page, 'articolato');
    await view(page, 'registrazione');
    await importVoice(page, 0, 440, 3.0);
    await importVoice(page, 1, 550, 2.5);
    await importVoice(page, 2, 660, 2.0);
    await importVoice(page, 3, 770, 1.5);
    await importVoice(page, 3, 770, 2.2, 'voce-d-2.wav'); // seconda take di D
    await view(page, 'montaggio');
    const tl = await timeline(page);
    expect(tl.clips.filter(c => c.track === 'ambienti').length).toBe(3);
    expect(tl.clips.filter(c => c.edited).map(c => c.id).sort()).toEqual(['c-cportopiazza', 'c-cportoporta']);
    // Righe separate per le clip sovrapposte.
    const tops = await page.locator('.hs-lane-ambienti .hs-clip').evaluateAll(ns => ns.map(n => n.style.top));
    expect(new Set(tops).size).toBe(3);
    const w = await exportWav(page);
    let peak = 0; for (const v of w.left) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.abs(w.duration - tl.duration)).toBeLessThan(0.001);
  });

  test('molte clip: disegno e zoom restano rapidi', async ({ page }) => {
    await openApp(page);
    await openDemo(page);
    await page.evaluate(async () => {
      const S = window.HSW.studioApi.state;
      for (let i = 0; i < 60; i++) S.project.freeClips.push({ id: 'ubench' + i, track: i % 2 ? 'effetti' : 'ambienti', source: 'sample:' + ['passi-selciato', 'campana', 'reg-porta-armadio'][i % 3], start: i * 0.7, label: 'Clip ' + i });
    });
    await view(page, 'montaggio');
    await expect(page.locator('.hs-clip')).toHaveCount(3 + 2 + 1 + 60);
    const ms = await page.evaluate(async () => {
      const t0 = performance.now();
      for (let i = 0; i < 4; i++) { document.querySelector('#hsZoomIn').click(); document.querySelector('#hsZoomOut').click(); }
      return (performance.now() - t0) / 8;
    });
    test.info().annotations.push({ type: 'prestazioni', description: `ridisegno con 66 clip: ${ms.toFixed(0)} ms` });
    expect(ms).toBeLessThan(400);
  });
});
