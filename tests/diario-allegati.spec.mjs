// Diario: la foto di una traccia resta finché qualcuno la usa (27/12/2026). «Correggi» apriva una bozza che della foto
// conosceva solo il nome: eliminando intanto la traccia e cambiando documento il file si cancellava, e la bozza, salvata,
// citava una foto che non c'era più; da lì l'esportazione con il diario non riusciva. Gesti reali; si guarda che cosa si
// vede, che cosa resta nell'archivio del browser e che cosa c'è nel file .vove. Per la nota a voce: diario-mic.spec.mjs.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, editor, projectLoaded, selectDocByTitle, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, exportMenu } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', BENVENUTO = 'Benvenuto in VoceVersa';
const RED = '#c00000', BLUE = '#0000c0';
const entries = page => page.locator('.hs-dy-entry');
const entry = (page, words) => entries(page).filter({ hasText: words });
const text = page => page.locator('#hsDyText');
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const problems = async page => (await notices(page)).filter(n => /^(error|warning)/.test(n));

const picture = async (page, color) => ({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await page.evaluate(c => {
  const v = document.createElement('canvas'); v.width = 640; v.height = 480;
  const x = v.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 640, 480);
  return v.toDataURL('image/jpeg', 0.9).split(',')[1];
}, color), 'base64') });
/** La foto si vede davvero, ed è quella: 'red' o 'blue'. */
const shows = (img, color) => expect.poll(() => img.evaluate(i => {
  if (!i.naturalWidth) return 'non si vede';
  const c = document.createElement('canvas'); c.width = c.height = 1;
  const x = c.getContext('2d'); x.drawImage(i, 0, 0, 1, 1);
  const [r, , b] = x.getImageData(0, 0, 1, 1).data;
  return r > b ? 'red' : 'blue';
})).toBe(color);

/** Una traccia nuova con una foto. */
async function write(page, words, color) {
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
  await page.locator('#hsDyFile').setInputFiles(await picture(page, color));
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  await text(page).fill(words);
  await page.locator('#hsDySave').click();
  await expect(entry(page, words).locator('.hs-dy-img')).toBeVisible();
}
/** La piazza, il Diario aperto e due tracce con la foto: blu e rossa. */
async function start(page) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page);
  await page.locator('#hsDiaryBtn').click();
  await write(page, 'La foto del mercato', BLUE);
  await write(page, 'La foto della piazza', RED); // «Correggi» è sull'ultima
  await saved(page);
}
const correct = async (page, words, now) => {
  await entry(page, words).getByRole('button', { name: 'Correggi', exact: true }).click();
  if (now) await text(page).fill(now); else await expect(text(page)).toHaveValue(words);
};
async function remove(page, words) {
  await entry(page, words).locator('.hs-danger').click();
  await expect(entry(page, words)).toHaveCount(0);
}
async function save(page, words) {
  await page.locator('#hsDySave').click();
  await expect(entry(page, words)).toHaveCount(1);
}

/** La piazza com'è scritta nell'archivio del browser: le sue tracce, con la foto che citano, e le foto che ci sono. */
const stored = page => page.evaluate(t => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const x = r.result.transaction(['projects', 'audio']), { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
    const p = x.objectStore('projects').get(id), a = x.objectStore('audio').getAll();
    x.oncomplete = () => { r.result.close(); ok({ diary: p.result.diary.map(e => [e.text, e.image ? e.image.id : null]), files: a.result.filter(f => /^diario-/.test(f.kind)).map(f => f.id).sort() }); };
  };
}), PIAZZA);
/** Le foto diventano di ieri, e ce n'è una che nessuna traccia cita più: la pulizia che si fa aprendo il documento toglie lei. */
const yesterday = page => page.evaluate(t => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const x = r.result.transaction('audio', 'readwrite'), s = x.objectStore('audio'), { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
    const old = f => s.put({ ...f, created: Date.now() - 864e5 });
    s.getAll().onsuccess = e => e.target.result.filter(f => /^diario-/.test(f.kind)).forEach(old);
    old({ id: 'dorfana', docId: id, kind: 'diario-immagine', mime: 'image/jpeg', blob: new Blob(['x']) });
    x.oncomplete = () => { r.result.close(); ok(); };
  };
}), PIAZZA);
/** La foto di una traccia, per identificativo. */
const photo = async (page, words) => (await stored(page)).diary.find(([t]) => t === words)[1];
/** Le foto che restano nel browser, quando la pulizia ha finito. */
const files = (page, ...ids) => expect.poll(async () => (await stored(page)).files).toEqual(ids.sort());
/** Ogni foto citata c'è, e nessuna di troppo. */
async function coherent(page) {
  const { diary, files } = await stored(page);
  expect([...new Set(diary.map(([, id]) => id).filter(Boolean))].sort()).toEqual(files);
}
/** Esporta il progetto con il diario e restituisce il file e le sue foto, { testo della traccia: colore }. */
async function exported(page) {
  await exportMenu(page, 'project');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  const zip = await JSZip.loadAsync(file.buffer), m = JSON.parse(await zip.file('manifest.json').async('string'));
  const photos = {};
  for (const e of m.project.diary) photos[e.text] = e.image ? (await zip.file(m.diary.find(x => x.id === e.image.id).file).async('nodebuffer')).length > 1000 : false;
  return { file, photos };
}
/** Sceglie un documento dal selettore, senza aspettare il suo progetto. */
async function choose(page, title, words) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
  await expect(editor(page)).toContainText(words);
}

test('«Correggi», si elimina la traccia, si cambia documento e si torna: la foto resta nella bozza, si salva e si esporta', async ({ page, browser }) => {
  await start(page);
  await yesterday(page);
  const red = await photo(page, 'La foto della piazza');
  await correct(page, 'La foto della piazza', 'La foto della piazza, corretta');
  await remove(page, 'La foto della piazza');
  // Anche l'altra, che nessuno sta correggendo: quando la sua foto non c'è più, la pulizia è passata.
  await remove(page, 'La foto del mercato');
  await selectDocByTitle(page, BENVENUTO);
  await files(page, 'dorfana', red);
  await selectDocByTitle(page, PIAZZA);
  await files(page, red);

  await expect(text(page)).toHaveValue('La foto della piazza, corretta');
  await shows(page.locator('.hs-dy-composer .hs-dy-img'), 'red');
  await save(page, 'La foto della piazza, corretta');
  await shows(entries(page).locator('.hs-dy-img'), 'red');
  await saved(page);
  await coherent(page);

  // Dopo un altro giro e riaprendo la pagina è sempre lì, e il progetto si esporta intero.
  await selectDocByTitle(page, BENVENUTO);
  await page.reload();
  await selectDocByTitle(page, PIAZZA);
  await page.locator('#hsDiaryBtn').click();
  await shows(entries(page).locator('.hs-dy-img'), 'red');
  expect(await problems(page)).toEqual([]);
  const { file, photos } = await exported(page);
  expect(photos).toEqual({ 'La foto della piazza, corretta': true });
  const ctx = await browser.newContext(), fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: 'copia.vove', mimeType: 'application/zip', buffer: file.buffer });
  await expect(fresh.locator('#hswTitle')).toHaveValue(`${PIAZZA} (esempio)`);
  await projectLoaded(fresh);
  await fresh.locator('#hsDiaryBtn').click();
  await shows(entries(fresh).locator('.hs-dy-img'), 'red');
  await ctx.close();
});

for (const [how, go] of [
  ['senza cambiare nulla nella bozza', async page => { await correct(page, 'La foto della piazza'); await remove(page, 'La foto della piazza'); await selectDocByTitle(page, BENVENUTO); await selectDocByTitle(page, PIAZZA); }],
  ['cambiando documento tre volte di seguito, prima che arrivi il progetto', async page => {
    await correct(page, 'La foto della piazza', 'Di corsa');
    await remove(page, 'La foto della piazza');
    await hold(page, 'project');
    await choose(page, BENVENUTO, 'scrivi un testo');
    await choose(page, PIAZZA, 'Era una mattina');
    await choose(page, BENVENUTO, 'scrivi un testo');
    await choose(page, PIAZZA, 'Era una mattina');
    await expect.poll(() => held(page, 'project')).toBeGreaterThanOrEqual(4);
    await release(page, 'project');
    await projectLoaded(page);
  }],
  ['quando il primo salvataggio non riesce', async page => {
    await correct(page, 'La foto della piazza', 'Al secondo tentativo');
    await remove(page, 'La foto della piazza');
    await selectDocByTitle(page, BENVENUTO);
    await selectDocByTitle(page, PIAZZA);
    await page.evaluate(() => {
      const { put } = IDBObjectStore.prototype;
      IDBObjectStore.prototype.put = function (...a) { if (this.name !== 'projects') return put.apply(this, a); IDBObjectStore.prototype.put = put; throw new DOMException('spazio esaurito', 'QuotaExceededError'); };
    });
    await page.locator('#hsDySave').click();
    await expect(page.locator('#hsDyMsg')).toContainText('NON è stata salvata (spazio esaurito)');
    await shows(page.locator('.hs-dy-composer .hs-dy-img'), 'red');
  }],
  ['salvando la bozza prima di cambiare documento', async page => { await correct(page, 'La foto della piazza', 'Subito'); await remove(page, 'La foto della piazza'); }]
]) test(`foto di una traccia eliminata mentre la si corregge, ${how}: c’è`, async ({ page }) => {
  await start(page);
  await go(page);
  const words = await text(page).inputValue();
  await save(page, words);
  await saved(page);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await shows(entry(page, words).locator('.hs-dy-img'), 'red');
  await coherent(page);
  expect((await exported(page)).photos).toEqual({ 'La foto del mercato': true, [words]: true });
});

test('eliminata la traccia, salvata la bozza e poi «Annulla»: due tracce con la stessa foto; eliminandone una, l’altra la conserva', async ({ page }) => {
  await start(page);
  await correct(page, 'La foto della piazza', 'La copia corretta');
  await remove(page, 'La foto della piazza');
  await save(page, 'La copia corretta');
  await page.locator('#hsDyUndo').click();
  await expect(entries(page)).toHaveCount(3);
  await remove(page, 'La copia corretta');
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await shows(entry(page, 'La foto della piazza').locator('.hs-dy-img'), 'red');
  await coherent(page);
  // Quando non la usa più nessuno se ne va.
  const blue = await photo(page, 'La foto del mercato');
  await remove(page, 'La foto della piazza');
  await selectDocByTitle(page, BENVENUTO);
  await files(page, blue);
});

test('bozza buttata via: la foto che teneva se ne va, e «Annulla» la riporta con la sua traccia', async ({ page }) => {
  await start(page);
  const blue = await photo(page, 'La foto del mercato');
  await correct(page, 'La foto della piazza', 'Ci ripenso');
  await remove(page, 'La foto della piazza');
  await page.locator('#hsDyCancel').click();
  await page.locator('#hsAskOk').click();
  await page.locator('#hsDyUndo').click();
  await shows(entry(page, 'La foto della piazza').locator('.hs-dy-img'), 'red');
  // Un'altra volta, con un giro in mezzo: la bozza tiene la foto finché c'è, poi non resta nulla.
  await correct(page, 'La foto della piazza', 'Ci ripenso');
  await remove(page, 'La foto della piazza');
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await shows(page.locator('.hs-dy-composer .hs-dy-img'), 'red');
  await page.locator('#hsDyCancel').click();
  await page.locator('#hsAskOk').click();
  await selectDocByTitle(page, BENVENUTO);
  await files(page, blue);
  expect(await problems(page)).toEqual([]);
});

for (const [where, title] of [['aperto', PIAZZA], ['già lasciato', BENVENUTO]]) {
  test(`pagina chiusa con la bozza a metà, il documento ${where}: la foto della traccia eliminata non resta nel browser`, async ({ page }) => {
    await start(page);
    const blue = await photo(page, 'La foto del mercato');
    await correct(page, 'La foto della piazza', 'Mai salvata');
    await remove(page, 'La foto della piazza');
    await selectDocByTitle(page, BENVENUTO);
    if (title === PIAZZA) await selectDocByTitle(page, PIAZZA);
    await page.reload();
    await projectLoaded(page);
    await expect(page.locator('#hswTitle')).toHaveValue(new RegExp(title));
    await files(page, blue);
  });
}

test('eliminazione che non riesce: la traccia resta con la sua foto, anche cambiando documento', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...a) { if (this.name !== 'projects') return put.apply(this, a); IDBObjectStore.prototype.put = put; throw new DOMException('spazio esaurito', 'QuotaExceededError'); };
  });
  await entry(page, 'La foto della piazza').locator('.hs-danger').click();
  await expect(page.locator('#hsDyMsg')).toContainText('Eliminazione non riuscita');
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await shows(entry(page, 'La foto della piazza').locator('.hs-dy-img'), 'red');
  await coherent(page);
});

test('foto cancellata da un’altra parte mentre si corregge: torna con la bozza', async ({ page }) => {
  await start(page);
  const red = await photo(page, 'La foto della piazza');
  await correct(page, 'La foto della piazza', 'La foto è ancora qui');
  // Come farebbe la pulizia di un'altra scheda, senza il blocco che le tiene separate.
  await page.evaluate(async id => { await (await import(new URL('custom/studio/store.js', document.baseURI).href)).deleteAudio(id); }, red);
  expect((await stored(page)).files).not.toContain(red);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await shows(page.locator('.hs-dy-composer .hs-dy-img'), 'red');
  await save(page, 'La foto è ancora qui');
  await saved(page);
  await coherent(page);
  expect((await exported(page)).photos).toEqual({ 'La foto è ancora qui': true, 'La foto del mercato': true });
});

test('foto che nel browser non c’è più: la traccia non si salva senza dirlo; tolta o cambiata, si salva e si esporta', async ({ page }) => {
  await start(page);
  const before = await stored(page), all = before.diary.map(([, id]) => id);
  // I diari rimasti senza foto con le versioni precedenti.
  await page.evaluate(async ids => { const s = await import(new URL('custom/studio/store.js', document.baseURI).href); for (const id of ids) await s.deleteAudio(id); }, all);
  await selectDocByTitle(page, BENVENUTO);
  await page.reload();
  await selectDocByTitle(page, PIAZZA);
  await page.locator('#hsDiaryBtn').click();
  await expect(entry(page, 'La foto della piazza')).toContainText('L’immagine non è in questo browser');

  await correct(page, 'La foto della piazza', 'Senza foto');
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDyMsg')).toHaveText('La traccia NON è stata salvata: l’immagine non è più in questo browser. Toglila o cambiala, poi salva di nuovo.');
  await expect(text(page)).toHaveValue('Senza foto');
  expect((await stored(page)).diary).toEqual(before.diary);
  await page.getByRole('button', { name: 'Togli l’immagine' }).click();
  await save(page, 'Senza foto');
  await remove(page, 'La foto del mercato');

  await correct(page, 'Senza foto', 'Foto nuova');
  await page.locator('#hsDyFile').setInputFiles(await picture(page, BLUE));
  await shows(page.locator('.hs-dy-composer .hs-dy-img'), 'blue');
  await save(page, 'Foto nuova');
  await saved(page);
  await coherent(page);
  expect((await exported(page)).photos).toEqual({ 'Foto nuova': true });
});
