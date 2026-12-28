// Stati di salvataggio: da salvare / in corso / salvato / non riuscito.
// L'indicatore "Salvato nel browser" deve riflettere sia il documento
// (localStorage) sia il progetto Studio (IndexedDB). window.__hsSaveDelay
// rallenta le scritture di Studio per osservare lo stato intermedio.
// Le voci, il Diario: voce-non-salvata-mic.spec.mjs e salvataggi-insieme.spec.mjs.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, editor, newDoc, download, storedDocs, selectDocByTitle, deleteDoc, deleteAll, recordNotices, notices } from './helpers.mjs';
import { openDemo, openBrano, studioState, exportMenu, studioReady } from './studio-helpers.mjs';

const status = page => page.locator('#saveStatus');

async function waitingTab(page, path = './') {
  const other = await page.context().newPage();
  await other.goto(path);
  await expect(other.locator('#hswTabWait')).toBeVisible({ timeout: 3500 });
  expect(await other.evaluate(() => !!HSW.core.docs)).toBe(false);
  return other;
}

test('schede: due avvii simultanei inizializzano un solo archivio', async ({ page }) => {
  const tabs = [page, await page.context().newPage()];
  await Promise.all(tabs.map(tab => tab.goto('./')));
  const active = await Promise.race(tabs.map(async tab => {
    await tab.locator('.app-container.visible').waitFor();
    return tab;
  }));
  const waiting = tabs.find(tab => tab !== active);
  await expect(waiting.locator('#hswTabWait')).toBeVisible();
  const first = await storedDocs(active);
  expect(first.docs).toHaveLength(1);
  await active.close();
  await studioReady(waiting);
  expect((await storedDocs(waiting)).docs[0].id).toBe(first.docs[0].id);
});

test('schede: tornando indietro si attende senza risalvare la vecchia copia', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  const other = await waitingTab(page);
  await page.goto('about:blank');
  await studioReady(other);
  await editor(other).fill('Testo dopo il passaggio');
  await expect.poll(async () => JSON.stringify(await storedDocs(other))).toContain('Testo dopo il passaggio');
  await page.goBack();
  await expect(page.locator('#hswTabWait')).toBeVisible();
  await other.close();
  await studioReady(page);
  await expect(editor(page)).toHaveText('Testo dopo il passaggio');
});

test('schede: senza Web Locks solo una scheda alla volta può aprire l’archivio', async ({ page }) => {
  await page.context().addInitScript(() => Object.defineProperty(navigator, 'locks', { value: undefined }));
  await openApp(page);
  const second = await waitingTab(page);
  const third = await waitingTab(page);
  await page.close();
  await studioReady(second);
  await expect(third.locator('#hswTabWait')).toBeVisible();
  await second.close();
  await studioReady(third);
  await expect(third.locator('#hswTabWait')).toHaveCount(0);
});

test('schede: il passaggio di controllo carica le ultime modifiche a testo e partitura', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const other = await waitingTab(page);
  await addInterpretation(page, 0, 'Voce nella prima scheda');
  await page.locator('#hswTitle').fill('Titolo aggiornato');
  await page.locator('#hswTitle').blur();
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await page.close();
  await studioReady(other);
  await expect(other.locator('#hswTitle')).toHaveValue('Titolo aggiornato');
  expect(JSON.stringify(await studioState(other))).toContain('Voce nella prima scheda');
  await expect(other.locator('#hswTabWait')).toHaveCount(0);
});

test('schede: Nuovo attende, la chiusura di una scheda in coda non riscrive l’elenco', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  const next = await waitingTab(page, './?new=1');
  const cancelled = await waitingTab(page);
  await editor(page).fill('Testo originale');
  await expect.poll(async () => JSON.stringify(await storedDocs(page))).toContain('Testo originale');
  const before = await storedDocs(page);
  await cancelled.close({ runBeforeUnload: true });
  await page.close();
  await studioReady(next);
  await expect(editor(next)).toHaveText('');
  await editor(next).fill('Secondo documento');
  await expect.poll(async () => JSON.stringify(await storedDocs(next))).toContain('Secondo documento');
  await next.reload();
  await studioReady(next);
  const after = await storedDocs(next);
  expect(after.docs).toHaveLength(before.docs.length + 1);
  expect(JSON.stringify(after.docs)).toContain('Testo originale');
  expect(JSON.stringify(after.docs)).toContain('Secondo documento');
});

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

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto';
for (const [how, wipe] of [
  ['si elimina il documento', page => deleteDoc(page, PIAZZA)],
  ['si elimina il documento dopo averlo lasciato', async page => { await selectDocByTitle(page, PORTO); await expect(status(page)).toHaveAttribute('data-state', 'failed'); await deleteDoc(page, PIAZZA); }],
  ['si eliminano tutti i documenti', deleteAll],
  ['un backup senza quel documento prende il posto di tutto', async page => {
    const all = JSON.parse((await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()))).buffer);
    all.docs = all.docs.filter(d => !d.title.startsWith(PIAZZA));
    await page.locator('#importFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(all)) });
    await page.locator('#confirmOk').click();
    await expect(page.locator('#hswTitle')).toHaveValue(new RegExp(PORTO));
  }]
]) {
  test(`partitura non salvata, e ${how}: non c’è più nulla da salvare, e l’avviso finisce`, async ({ page }) => {
    await openApp(page);
    await openDemo(page, 'articolato'); // si aprirà questo, che ha già il suo progetto: nessun altro salvataggio farebbe finire l'avviso
    await newDoc(page);
    await openDemo(page);
    await page.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function () { if (this.name === 'projects') throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError'); return put.apply(this, arguments); };
    });
    await addInterpretation(page, 0, 'Più lento');
    await expect(status(page)).toHaveAttribute('data-state', 'failed');
    await deleteDoc(page, 'Senza titolo'); // un altro: la modifica è ancora da salvare
    await expect(status(page)).toHaveAttribute('data-state', 'failed');
    await wipe(page);
    await studioReady(page);
    await expect(status(page)).toHaveAttribute('data-state', 'saved');
  });
}

test('si elimina il documento mentre la sua partitura si scrive, e non riesce: non è un errore', async ({ page }) => {
  await recordNotices(page);
  await openApp(page);
  await openDemo(page);
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  await page.evaluate(() => { // come Chromium: accetta la scrittura, e la annulla dopo un po'; qui quando lo dice il test
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name !== 'projects') return request;
      const go = () => {
        window.__writing = true;
        if (!window.__fail) { this.count().onsuccess = go; return; }
        Object.defineProperty(this.transaction, 'error', { value: new DOMException('', 'QuotaExceededError') });
        this.transaction.abort();
      };
      go();
      return request;
    };
  });
  await addInterpretation(page, 0, 'Più lento');
  await page.waitForFunction(() => window.__writing);
  await deleteDoc(page, PIAZZA);
  await page.evaluate(() => { window.__fail = true; });
  await expect(status(page)).toHaveAttribute('data-state', 'saved');
  expect((await notices(page)).filter(n => /^error/.test(n))).toEqual([]);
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
