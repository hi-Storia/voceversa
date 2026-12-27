// Diario con il microfono (sorgente finta di Chromium): nota a voce, e nessuna
// interferenza con la registrazione dei brani.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, projectLoaded, selectDocByTitle, track, download, press, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, exportMenu, idbCount } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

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
  await expect(page.locator('#hsDyMsg')).toHaveText(''); // l'ha fermata la persona: del microfono non c'è niente da dire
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

test('il microfono si stacca durante una nota a voce: lo si dice, ciò che è registrato resta nella bozza e si salva', async ({ page }) => {
  await page.addInitScript(() => { const md = navigator.mediaDevices, open = md.getUserMedia.bind(md); md.getUserMedia = async c => (window.__mic = await open(c)); });
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('Prima prova');
  await voice(page);
  await page.evaluate(() => window.__mic.getTracks().forEach(t => t.stop()));
  await expect(page.locator('#hsDyMsg')).toHaveText('Il microfono si è interrotto (scollegato o permesso revocato). Ciò che era già registrato è nella bozza.');
  await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry audio')).toBeVisible();
  const [e] = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.state.project.diary)));
  expect([e.text, e.audio.duration > 0.8, await streams(page)]).toEqual(['Prima prova', true, 0]);
});

test('nota a voce di una traccia eliminata mentre la si corregge, cambiando documento: si riascolta, si salva e si esporta; se manca, lo si dice', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await voice(page);
  await page.locator('#hsDyVoiceStop').click();
  await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
  await page.locator('#hsDyText').fill('Con la mia voce');
  await page.locator('#hsDySave').click();
  const entry = page.locator('.hs-dy-entry'), correct = page.getByRole('button', { name: 'Correggi', exact: true });
  await expect(entry.locator('audio')).toBeVisible();
  await correct.click();
  await page.locator('#hsDyText').fill('Con la mia voce, corretta');
  await entry.locator('.hs-danger').click();
  await expect(entry).toHaveCount(0);
  await selectDocByTitle(page, 'Benvenuto');
  await page.waitForTimeout(400); // la pulizia dei file delle tracce eliminate
  await selectDocByTitle(page, 'Una mattina');
  const au = page.locator('.hs-dy-composer audio');
  await au.evaluate(a => { a.preload = 'auto'; a.load(); });
  await expect.poll(() => au.evaluate(a => a.readyState)).toBeGreaterThan(0);
  await page.locator('#hsDySave').click();
  await expect(entry).toHaveText(/Con la mia voce, corretta/);
  await expect(entry.locator('audio')).toBeVisible();
  const voices = async () => {
    await exportMenu(page, 'project');
    const zip = await JSZip.loadAsync((await download(page, () => page.locator('#hsAskOk').click())).buffer);
    const m = JSON.parse(await zip.file('manifest.json').async('string'));
    return Promise.all(m.project.diary.map(async e => [e.text, e.audio ? (await zip.file(m.diary.find(x => x.id === e.audio.id).file).async('nodebuffer')).length > 1000 : null]));
  };
  expect(await voices()).toEqual([['Con la mia voce, corretta', true]]);

  // Il file non c'è più da nessuna parte: la traccia non si salva come se ci fosse.
  await page.evaluate(async () => {
    const [e] = window.HSW.studioApi.state.project.diary;
    await (await import(new URL('custom/studio/store.js', document.baseURI).href)).deleteAudio(e.audio.id);
  });
  await correct.click();
  await page.locator('#hsDyText').fill('Senza voce');
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDyMsg')).toHaveText('La traccia NON è stata salvata: la nota a voce non è più in questo browser. Toglila, poi salva di nuovo.');
  await expect(entry).toHaveText(/Con la mia voce, corretta/);
  await page.getByRole('button', { name: 'Togli la nota a voce' }).click();
  await page.locator('#hsDySave').click();
  await expect(entry).toHaveText(/Senza voce/);
  expect(await voices()).toEqual([['Senza voce', null]]);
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

test('nota a voce in una bozza ancora vuota: «Correggi» non la cancella, né mentre si registra né mentre si chiude', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('Prima traccia');
  await page.locator('#hsDySave').click();
  const fix = page.getByRole('button', { name: 'Correggi', exact: true }), msg = page.locator('#hsDyMsg');
  await expect(fix).toHaveAttribute('aria-disabled', 'false');
  await page.locator('#hsDyNew').click();
  await voice(page);
  await expect(fix).toHaveAttribute('aria-disabled', 'true');
  await press(page, fix);
  await expect(msg).toHaveText('Prima salva o annulla la bozza in corso.');
  await expect(page.locator('#hsDyVoiceStop')).toBeFocused();
  expect(await streams(page)).toBe(1); // si registra ancora
  // Fermata: finché il browser non la chiude non si vede, ma c'è già.
  await hold(page, 'decode');
  await page.locator('#hsDyVoiceStop').click();
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await expect(fix).toHaveAttribute('aria-disabled', 'true');
  await press(page, fix);
  await expect(page.locator('.hs-dy-kicker')).toHaveCount(0);
  await release(page, 'decode');
  await expect(page.locator('.hs-dy-composer audio')).toBeVisible();
  await expect(page.locator('#hsDyText')).toHaveValue('');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  await expect(page.locator('.hs-dy-entry').first().locator('audio')).toBeVisible();
  expect(await streams(page)).toBe(0);
});

test('nota a voce fermata cambiando ambiente e «Salva» premuto subito: la traccia aspetta la sua nota', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('Con la voce');
  await voice(page);
  await hold(page, 'decode');
  await view(page, 'registrazione');
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDySave')).toHaveText('Salvo…');
  await release(page, 'decode');
  await expect(page.locator('.hs-dy-entry')).toHaveText([/Con la voce/]);
  await expect(page.locator('.hs-dy-entry audio')).toBeVisible();
  const [e] = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.state.project.diary)));
  expect(e.audio.duration).toBeGreaterThan(0.8);
  expect((await idbCount(page)).audio).toBe(1);
});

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

test('nota a voce che non riesce mentre la traccia si salva, e intanto si è cambiato documento: un avviso solo', async ({ page }) => {
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('La frase resta');
  await page.evaluate(() => { // dal microfono non arriva niente, e il registratore si chiude quando lo dice il test
    Object.defineProperty(BlobEvent.prototype, 'data', { get: () => new Blob([]) });
    const { stop } = MediaRecorder.prototype;
    MediaRecorder.prototype.stop = function () { window.__break = () => stop.call(this); };
  });
  await voice(page);
  await view(page, 'registrazione');
  await page.waitForFunction(() => window.__break);
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDySave')).toHaveText('Salvo…');
  await selectDocByTitle(page, 'Temporale sul porto');
  await projectLoaded(page);
  await page.evaluate(() => window.__break());
  const said = async () => (await notices(page)).filter(n => n.includes('Nota a voce non riuscita'));
  await expect.poll(said).not.toEqual([]);
  await page.waitForTimeout(300);
  expect(await said()).toEqual([expect.stringMatching(/Diario di «Una mattina in piazza.*nessun audio\. La traccia non è ancora salvata/)]);
  expect(await streams(page)).toBe(0);
  await selectDocByTitle(page, 'Una mattina in piazza');
  await expect(page.locator('#hsDyText')).toHaveValue('La frase resta');
  await expect(page.locator('.hs-dy-entry')).toHaveCount(0);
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
