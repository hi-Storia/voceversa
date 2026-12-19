// Stati di salvataggio: da salvare / in corso / salvato / non riuscito.
// L'indicatore "Salvato nel browser" deve riflettere sia il documento
// (localStorage) sia il progetto Studio (IndexedDB). window.__hsSaveDelay
// rallenta le scritture di Studio per osservare lo stato intermedio.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, editor, newDoc, download, storedDocs, selectDocByTitle } from './helpers.mjs';
import { openDemo, openBrano, studioState, exportMenu } from './studio-helpers.mjs';

const status = page => page.locator('#saveStatus');

async function addInterpretation(page, n, text) {
  await page.locator('.hs-brano').nth(n).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill(text);
  await page.locator('.hs-cue-form button[type=submit]').click();
}

test('scrittura di Studio in corso: stato intermedio, poi conferma', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await page.evaluate(() => { window.__hsSaveDelay = 1200; });
  await addInterpretation(page, 0, 'Più lento');
  await expect(status(page)).toHaveAttribute('data-state', 'saving');
  await expect(status(page)).toContainText('Salvataggio');
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 5000 });
  await expect(status(page)).toContainText('Salvato nel browser');
});

test('uscita con una scrittura non confermata: il browser chiede conferma', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.evaluate(() => { window.__hsSaveDelay = 5000; });
  await addInterpretation(page, 1, 'Sottovoce');
  await expect(status(page)).toHaveAttribute('data-state', 'saving');
  const dialog = new Promise(res => page.once('dialog', d => { res(d.type()); d.dismiss(); }));
  await page.close({ runBeforeUnload: true });
  expect(await dialog).toBe('beforeunload');
});

test('nessun avviso di uscita quando tutto è salvato', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  let asked = false;
  page.on('dialog', d => { asked = true; d.dismiss(); });
  await page.close({ runBeforeUnload: true });
  expect(asked).toBe(false);
});

test('scrittura di Studio fallita: stato persistente finché un salvataggio non riesce', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.__failProjects = true;
    IDBObjectStore.prototype.put = function () {
      if (this.name === 'projects' && window.__failProjects) throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
      return put.apply(this, arguments);
    };
  });
  await addInterpretation(page, 0, 'Primo tentativo');
  await expect(status(page)).toHaveAttribute('data-state', 'failed');
  await expect(status(page)).toHaveAttribute('title', /Partitura e montaggio/);
  await page.waitForTimeout(500);
  await expect(status(page)).toHaveAttribute('data-state', 'failed'); // non torna "salvato" da solo
  await page.evaluate(() => { window.__failProjects = false; });
  await addInterpretation(page, 1, 'Secondo tentativo');
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
});

test('documento non salvabile (spazio esaurito): stato fallito, non "Salvato"', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k) { if (k === 'tw-docs') throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError'); return set.apply(this, arguments); };
  });
  await page.keyboard.type('Testo che non si può salvare');
  await expect(status(page)).toHaveAttribute('data-state', 'failed');
  await expect(status(page)).toContainText('non riuscito');
});

test('esportare il progetto mentre si salva: l\'archivio contiene l\'ultima modifica', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.evaluate(() => { window.__hsSaveDelay = 1500; });
  await addInterpretation(page, 2, 'Chiusura solenne');
  const zip = await download(page, () => exportMenu(page, 'project'));
  const manifest = JSON.parse(await (await JSZip.loadAsync(zip.buffer)).file('manifest.json').async('string'));
  expect(manifest.project.cues.some(c => c.note === 'Chiusura solenne')).toBe(true);
});

test('cambio di documento durante un salvataggio: la modifica resta nel suo progetto', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const demoDoc = (await studioState(page)).project.docId;
  await page.evaluate(() => { window.__hsSaveDelay = 1200; });
  await addInterpretation(page, 0, 'Prima del cambio');
  await newDoc(page);
  await expect(status(page)).toHaveAttribute('data-state', 'saved', { timeout: 5000 });
  const saved = await page.evaluate(id => new Promise(res => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => { const q = r.result.transaction('projects').objectStore('projects').get(id); q.onsuccess = () => res(q.result); };
  }), demoDoc);
  expect(saved.cues.some(c => c.note === 'Prima del cambio')).toBe(true);
  // E dopo un ricaricamento.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await selectDocByTitle(page, 'Una mattina');
  await expect(await openBrano(page, 0)).toContainText('Prima del cambio');
});
