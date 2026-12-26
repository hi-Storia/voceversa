// Diario con il microfono (sorgente finta di Chromium): nota a voce, e nessuna
// interferenza con la registrazione dei brani.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, track, download } from './helpers.mjs';
import { openDemo, view, exportMenu, idbCount } from './studio-helpers.mjs';

const recording = page => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !!r && !r.counting; });
const streams = page => page.evaluate(async () => (await import(new URL('custom/studio/audio.js', document.baseURI).href)).activeStreams());
async function voice(page, seconds = 1.2) {
  await page.locator('#hsDyVoice').click();
  await expect(page.locator('#hsDyVoiceStop')).toBeVisible();
  await expect(page.locator('#hsDyTimer')).toHaveText(`0:0${Math.floor(seconds)}`, { timeout: 10_000 });
}

test('nota a voce: si registra, si riascolta, si salva e viaggia nel .vove; il microfono si chiude', async ({ page, browser }) => {
  const t = track(page);
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await voice(page);
  await expect(page.locator('#hsDySave')).toBeDisabled();
  await page.locator('#hsDyVoiceStop').click();
  await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
  expect(await streams(page)).toBe(0);
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry audio')).toBeVisible();
  const [e] = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.state.project.diary)));
  expect(e.audio.duration).toBeGreaterThan(0.8);
  // Non è una take: la Registrazione e la composizione non la vedono.
  expect(await page.evaluate(() => window.HSW.studioApi.state.project.takes.length)).toBe(0);
  await exportMenu(page, 'project');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  expect(t.errors).toEqual([]);
  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: 'p.vove', mimeType: 'application/octet-stream', buffer: file.buffer });
  await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  await fresh.locator('#hsDiaryBtn').click();
  const au = fresh.locator('.hs-dy-entry audio');
  await au.evaluate(a => { a.preload = 'auto'; a.load(); });
  await expect.poll(() => au.evaluate(a => a.readyState)).toBeGreaterThan(0);
  await ctx.close();
});

for (const locks of [true, false]) {
  test(`Annulla nel Diario dopo l'apertura di una seconda scheda: foto e voce nel .vove (${locks ? 'con' : 'senza'} Web Locks)`, async ({ page, context }) => {
    if (!locks) await context.addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
    await openApp(page);
    await openDemo(page);
    await page.locator('#hsDiaryBtn').click();
    const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
    await page.locator('#hsDyFile').setInputFiles({ name: 'prova.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
    await voice(page);
    await page.locator('#hsDyVoiceStop').click();
    await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
    await page.locator('#hsDySave').click();
    await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
    const media = async page => {
      await exportMenu(page, 'project');
      const file = await download(page, () => page.locator('#hsAskOk').click());
      const zip = await JSZip.loadAsync(file.buffer);
      const m = JSON.parse(await zip.file('manifest.json').async('string'));
      expect(m.diary).toHaveLength(2);
      const entry = m.project.diary[0];
      return Promise.all([entry.image, entry.audio].map(ref => zip.file(m.diary.find(x => x.id === ref.id).file).async('nodebuffer')));
    };
    const before = await media(page);
    await page.locator('.hs-dy-entry .hs-danger').click();
    await expect(page.locator('#hsDyUndo')).toBeVisible();
    const other = await context.newPage();
    // Oltre il minuto di grazia della pulizia, senza attendere nel test.
    await other.addInitScript(() => { const now = Date.now; Date.now = () => now() + 90000; });
    await other.goto('./');
    await expect(other.locator('#hswTabWait')).toBeVisible();
    // L'editor della seconda scheda è bloccato. Esercitiamo anche la difesa
    // del singolo documento contro una pulizia da una versione precedente.
    const docId = await page.evaluate(() => window.HSW.studioApi.state.docId);
    await other.evaluate(async id => {
      const store = await import(new URL('custom/studio/store.js', document.baseURI).href);
      await store.pruneDiary(id);
    }, docId);
    if (locks) expect((await idbCount(other)).audio).toBe(2);
    else {
      await expect.poll(async () => (await idbCount(other)).audio).toBe(0);
      // I due file sono già stati messi in coda quando fallisce la scrittura
      // del progetto. Entrambi devono tornare indietro e si deve poter riprovare.
      await page.evaluate(() => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (...args) {
          if (this.name === 'projects') {
            IDBObjectStore.prototype.put = put;
            throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
          }
          return put.apply(this, args);
        };
      });
      await page.locator('#hsDyUndo').click();
      await expect(page.locator('#hsDyMsg')).toContainText('Ripristino non riuscito');
      expect((await idbCount(page)).audio).toBe(0);
      await expect(page.locator('.hs-dy-entry')).toHaveCount(0);
    }
    await page.locator('#hsDyUndo').click();
    await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
    await page.close();
    await expect(other.locator('html.hs-studio-ready')).toBeAttached();
    expect(await media(other)).toEqual(before);
  });
}

test('mentre si registra un brano il diario si fa da parte, poi torna con la bozza', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('Prima di leggere');
  await page.locator('#hsRecBtn').click();
  await expect.poll(() => recording(page)).toBe(true);
  await expect(page.locator('#hsDiary')).toBeHidden();
  await expect(page.locator('#hsDiaryBtn')).toBeDisabled();
  await expect(page.locator('[data-diary]')).toHaveCount(0);
  await page.waitForTimeout(700);
  await page.locator('#hsStopBtn, #hsRecBtn').first().click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  await expect(page.locator('#hsDiary')).toBeVisible();
  await expect(page.locator('#hsDyText')).toHaveValue('Prima di leggere');
});

test('nota a voce e registrazione del brano si escludono; cambiare ambiente la ferma e la conserva', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('#hsDiaryBtn').click();
  await voice(page);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecNote')).toContainText('nota a voce nel diario');
  expect(await recording(page)).toBe(false);
  await expect(page.locator('#hsDyVoiceStop')).toBeVisible(); // la nota continua
  await view(page, 'montaggio');
  await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
  expect(await streams(page)).toBe(0);
});
