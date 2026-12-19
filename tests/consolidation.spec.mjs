// Consolidamento: persistenza sotto modifiche rapide, cambio di documento,
// archivi danneggiati, errori di quota, compatibilità con la prima
// iterazione, biblioteca personale, partitura stampabile.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import JSZip from 'jszip';
import { openApp, editor, download, storedDocs, newDoc, selectDoc, exportAs } from './helpers.mjs';
import { openDemo, openScore, openBrano, demoWithVoices, view, timeline, studioState, idbCount, exportMenu } from './studio-helpers.mjs';
import { toneWav } from './audio-fixtures.mjs';

const V1 = fs.readFileSync(new URL('./fixtures/progetto-iterazione1.hsproject.zip', import.meta.url));

test('cambio rapido di documento: ogni progetto resta al suo posto', async ({ page }) => {
  await openApp(page);
  await openDemo(page, 'semplice');
  await openSecondDemo(page);
  const docs = (await storedDocs(page)).docs;
  const semplice = docs.find(d => d.title.startsWith('Una mattina')), porto = docs.find(d => d.title.startsWith('Temporale'));
  for (let i = 0; i < 12; i++) {
    await selectDoc(page, i % 2 ? semplice.id : porto.id);
    if (i % 3 === 0) await page.waitForTimeout(30);
  }
  await selectDoc(page, semplice.id);
  await page.waitForTimeout(500);
  const s = await studioState(page);
  expect(s.project.docId).toBe(semplice.id);
  expect(s.project.cues.length).toBe(13);
  await selectDoc(page, porto.id);
  await expect.poll(async () => (await studioState(page)).project && (await studioState(page)).project.docId).toBe(porto.id);
  expect((await studioState(page)).project.cues.length).toBe(14);
});
async function openSecondDemo(page) {
  // Nuovo documento: nessun dato di Studio e Partitura chiusa; poi il secondo esempio.
  await newDoc(page);
  await expect(page.locator('#hsAside')).toBeHidden();
  expect((await studioState(page)).project.cues).toEqual([]);
  await openScore(page);
  await page.locator('#hsDemo2Btn').click();
  await expect(page.locator('#hswTitle')).toHaveValue('Temporale sul porto (esempio)');
}

test('modifica e ricarica immediata: la partitura è già salvata', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.locator('.hs-brano').nth(2).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill('Ultima frase, piano');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect(await openBrano(page, 2)).toContainText('Ultima frase, piano');
});

test('errore di quota sulla partitura: segnalato, nessuna falsa conferma', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function () {
      if (this.name === 'projects') throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
      return put.apply(this, arguments);
    };
  });
  await (await openBrano(page, 0)).locator('.hs-cue .hs-danger').first().click();
  await expect(page.locator('.notification.error').last()).toContainText('Partitura NON salvata');
});

test('archivio danneggiato o troncato: rifiutato senza lasciare dati', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  const zip = await download(page, () => exportMenu(page, 'project'));
  const before = { docs: (await storedDocs(page)).docs.length, idb: await idbCount(page) };
  // 1. Un file audio modificato dentro l'archivio.
  const z = await JSZip.loadAsync(zip.buffer);
  const audioName = Object.keys(z.files).find(n => n.startsWith('audio/') && !z.files[n].dir);
  const bytes = await z.file(audioName).async('uint8array');
  bytes[bytes.length - 10] ^= 0xff;
  z.file(audioName, bytes);
  const tampered = await z.generateAsync({ type: 'nodebuffer' });
  await page.locator('#hswOpenFile').setInputFiles({ name: 'manomesso.hsproject.zip', mimeType: 'application/zip', buffer: tampered });
  await expect(page.locator('.notification.error').last()).toContainText('danneggiato');
  // 2. Archivio troncato.
  await page.locator('#hswOpenFile').setInputFiles({ name: 'troncato.hsproject.zip', mimeType: 'application/zip', buffer: zip.buffer.subarray(0, zip.buffer.length - 400) });
  await expect(page.locator('.notification.error').last()).toContainText('Impossibile aprire il progetto');
  expect((await storedDocs(page)).docs.length).toBe(before.docs);
  expect(await idbCount(page)).toEqual(before.idb);
});

test('scrittura fallita durante l\'apertura di un progetto: nessun documento a metà', async ({ page }) => {
  await openApp(page);
  const before = (await storedDocs(page)).docs.length;
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function () {
      if (this.name === 'audio' && ++n === 2) throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
      return put.apply(this, arguments);
    };
  });
  await page.locator('#hswOpenFile').setInputFiles({ name: 'progetto-iterazione1.hsproject.zip', mimeType: 'application/zip', buffer: V1 });
  await expect(page.locator('.notification.error').last()).toContainText('nessun dato è stato aggiunto');
  expect((await storedDocs(page)).docs.length).toBe(before);
  expect((await idbCount(page)).audio).toBe(0);
});

test('un progetto della prima iterazione si apre e si compone', async ({ page }) => {
  await openApp(page);
  await page.locator('#hswOpenFile').setInputFiles({ name: 'progetto-iterazione1.hsproject.zip', mimeType: 'application/zip', buffer: V1 });
  await expect(page.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  const s = await studioState(page);
  // Convertito (intervalli di testo, formato attuale: 4) senza perdere brani né registrazioni.
  expect(s.project.format).toBe(4);
  expect(s.project.migrated.from).toBe(1);
  expect(s.project.mix.gap).toBe(0.6); // l'intervallo di allora resta (i progetti nuovi partono da 1 s)
  expect(Object.keys(s.project.anchors).sort()).toEqual(['bdemoa', 'bdemob', 'bdemoc']);
  expect(s.project.takes.length).toBe(3);
  expect(s.project.edits).toEqual({});
  await view(page, 'montaggio');
  const tl = await timeline(page);
  expect(tl.clips.filter(c => c.kind === 'voce').map(c => +c.duration.toFixed(2))).toEqual([2, 1.5, 1]);
  expect(tl.warnings).toEqual([]);
});

test('biblioteca: ricerca, categorie, suono importato usato e portato nel progetto', async ({ page, browser }) => {
  await openApp(page);
  await openDemo(page);
  await page.locator('.hs-brano').nth(1).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form .hs-browse').click();
  const lib = page.locator('#hsLibrary');
  await lib.locator('.hs-lib-tabs button', { hasText: 'Effetti' }).click();
  await expect(lib.locator('.hs-lib-item')).toHaveCount(5); // 3 sintetici + 2 registrazioni reali
  await lib.locator('.hs-lib-search').fill('campana');
  await expect(lib.locator('.hs-lib-item')).toHaveCount(2);
  await expect(lib.locator('.hs-origin-registrazione')).toHaveCount(1);
  await expect(lib.locator('.hs-origin-sintetico')).toHaveCount(1);
  // Natura, luogo e condizioni di licenza visibili; ricerca per luogo e filtro per tipo.
  const real = lib.locator('.hs-lib-item[data-sample=reg-campana-chorzow]');
  await expect(real.locator('.hs-nature-documentaria')).toHaveText('Registrazione documentaria');
  await expect(real.locator('.hs-lib-place')).toHaveText('Chiesa di Lutero, Chorzów (Slesia, Polonia), 2021');
  await expect(real).toContainText('condividi allo stesso modo');
  // Dal 06/12/2026 la categoria è un consiglio (la funzione la sceglie chi monta): niente più «puntuale» nell'elenco.
  await expect(real).toContainText('consigliato come effetto');
  await expect(real).not.toContainText('ripetibile in ciclo');
  await lib.locator('.hs-lib-search').fill('polonia');
  await expect(lib.locator('.hs-lib-item')).toHaveCount(1);
  await lib.locator('.hs-lib-search').fill('');
  await lib.locator('.hs-lib-tabs button', { hasText: 'Tutti' }).click();
  await lib.locator('.hs-lib-type').selectOption('ricostruzione');
  await expect(lib.locator('.hs-lib-item')).toHaveCount(1);
  await expect(lib.locator('.hs-lib-item')).toContainText('Anta che sbatte');
  await lib.locator('.hs-lib-type').selectOption('');
  await lib.locator('.hs-lib-tabs button', { hasText: 'Effetti' }).click();
  await lib.locator('input[type=file]').setInputFiles({ name: 'fischio-del-treno.wav', mimeType: 'audio/wav', buffer: toneWav(1200, 1.2) });
  await expect(lib.locator('.hs-status')).toContainText('aggiunto ai tuoi suoni');
  await expect(lib.locator('.hs-lib-item')).toHaveCount(1);
  await expect(lib.locator('.hs-lib-item')).toContainText('fischio del treno');
  await lib.locator('.hs-lib-item .btn-primary').click();
  await page.locator('.hs-cue-form input[name=note]').fill('Un treno in lontananza');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-brano').nth(1)).toContainText('fischio del treno');
  await view(page, 'montaggio');
  expect((await timeline(page)).clips.some(c => c.label === 'Un treno in lontananza' && c.duration > 1.1)).toBe(true);
  const zip = await download(page, () => exportMenu(page, 'project'));
  const z = await JSZip.loadAsync(zip.buffer);
  expect(Object.keys(z.files).some(n => n.startsWith('samples/') && !/\.wav$/.test(n) === false)).toBe(true);
  const ctx = await browser.newContext();
  const fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
  await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  await view(fresh, 'montaggio');
  const tl = await timeline(fresh);
  expect(tl.clips.find(c => c.label === 'Un treno in lontananza').duration).toBeCloseTo(1.2, 2);
  expect(tl.warnings.filter(w => w.type === 'senza-campione')).toEqual([]);
  await ctx.close();
});

test('partitura stampabile con testo e indicazioni', async ({ page }) => {
  await openApp(page);
  await openDemo(page, 'articolato');
  await exportMenu(page, 'score');
  const frame = page.frameLocator('#hsPrintFrame');
  await expect(frame.locator('h1')).toHaveText('Temporale sul porto (esempio)');
  await expect(frame.locator('section')).toHaveCount(4);
  // Stessa grammatica del copione: indicazione generale sopra, regia sonora sotto.
  await expect(frame.locator('section').nth(1).locator('.hs-direction')).toContainText('Più veloce, cresce la tensione');
  await expect(frame.locator('section').nth(1).locator('.hs-regia li')).toHaveCount(2);
  await expect(frame.locator('section').nth(2).locator('.hs-reading-text .hs-sc-fx')).toHaveText(['1', '2']);
  await expect(frame.locator('section').nth(2).locator('.hs-regia')).toContainText('Pausa nel montaggio');
  await expect(frame.locator('section').nth(2)).toContainText('Una porta sbatte');
  await expect(frame.locator('section').nth(2)).toContainText('Qualcuno corse a chiudere le imposte');
});

test('scrittura libera intatta: nessun elemento di Studio nel testo e nelle esportazioni', async ({ page }) => {
  await openApp(page);
  await openDemo(page, 'articolato');
  await expect(page.locator('.hs-mgroup').first()).toBeVisible();
  const html = await editor(page).innerHTML();
  expect(html).not.toMatch(/hs-mgroup|hs-margin|Una porta sbatte/);
  const md = (await exportAs(page, 'exportMdBtn')).buffer.toString('utf8');
  expect(md).not.toMatch(/porta sbatte|Ambiente|data-hs/);
  // Il margine è fuori dall'area modificabile: cliccarlo non porta il fuoco nel testo.
  await page.locator('.hs-mgroup').nth(2).click();
  await expect(page.locator('.hs-brano.selected')).toContainText('Una porta sbatte');
  await expect(editor(page)).not.toBeFocused();
});
