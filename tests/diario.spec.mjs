// Diario di lavoro: versione aperta (testo libero, autori facoltativi, immagine,
// ciò che si ha davanti), archivio, stampa, esportazione, compatibilità.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, track, download, newDoc, selectDocByTitle } from './helpers.mjs';
import { openDemo, view, openScore, studioReady, importVoice, demoWithVoices, exportMenu, exportAudio, studioState, idbCount, timeline } from './studio-helpers.mjs';
import { torre, addNote } from './appunti-doc.mjs';
import { dragSelect } from './cupolotta.mjs';

const diary = page => page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.state.project.diary)));
/** Il diario com'è scritto nell'archivio locale (non in memoria). */
const storedDiary = page => page.evaluate(() => new Promise((ok, no) => {
  const id = window.HSW.studioApi.state.docId, r = indexedDB.open('hi-storia-studio');
  r.onerror = () => no(r.error);
  r.onsuccess = () => { const q = r.result.transaction('projects').objectStore('projects').get(id); q.onsuccess = () => { r.result.close(); ok(q.result ? q.result.diary : null); }; };
}));
const openDiary = async page => { await page.locator('#hsDiaryBtn').click(); await expect(page.locator('#hsDiary')).toBeVisible(); };
async function write(page, text, authors = []) {
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill(text);
  for (const a of authors) { await page.locator('#hsDyAuthor').fill(a); await page.keyboard.press('Enter'); }
  const n = await page.locator('.hs-dy-entry').count();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(n + 1);
}
/** Immagine vera (gradiente con rumore), prodotta nella pagina. */
const picture = async (page, w, h) => Buffer.from(await page.evaluate(([w, h]) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#9C1F57'); g.addColorStop(1, '#1E6078'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 400; i++) { x.fillStyle = `hsl(${i * 7},60%,60%)`; x.fillRect((i * 137) % w, (i * 91) % h, 40, 40); }
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}, [w, h]), 'base64');

test('testo libero: si scrive, si ricarica, e un documento con il solo diario si conserva', async ({ page }) => {
  const t = track(page);
  await openApp(page);
  await newDoc(page);
  expect((await idbCount(page)).projects).toBe(0);
  await openDiary(page);
  await expect(page.locator('#hsDyText')).toBeFocused();
  // Nessuna domanda, nessun campo obbligatorio oltre a qualcosa da ricordare.
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDyMsg')).toContainText('Scrivi qualcosa');
  expect(await diary(page)).toEqual([]);
  await write(page, 'Non sappiamo ancora di che cosa parlare.\nForse della fontana.', ['Leo', 'Amina', 'leo']);
  const [e] = await storedDiary(page);
  expect(e.text).toBe('Non sappiamo ancora di che cosa parlare.\nForse della fontana.');
  expect(e.authors).toEqual(['Leo', 'Amina']); // lo stesso nome non si ripete
  expect(e.attachments).toBeUndefined();
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect(page.locator('#hsDiary')).toBeHidden();
  await openDiary(page);
  await expect(page.locator('.hs-dy-entry')).toContainText('Forse della fontana.');
  // I nomi dell'ultima volta sono già pronti; il foglio non è stato toccato.
  await page.locator('#hsDyNew').click();
  await expect(page.locator('.hs-dy-composer .hs-dy-chip')).toHaveText([/Leo/, /Amina/]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('tw-docs')).docs.some(d => /fontana/.test(d.content)))).toBe(false);
  expect(t.errors).toEqual([]);
});

test('la bozza resta: chiudendo il cassetto, cambiando ambiente e documento; la pagina avvisa', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await openDiary(page);
  await page.locator('#hsDyText').fill('Una frase a metà');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsDiary')).toBeHidden();
  await expect(page.locator('#hsDiaryBtn')).toBeFocused();
  await expect(page.locator('#hsDiaryBtn')).toHaveClass(/hs-dy-has-draft/);
  await view(page, 'montaggio');
  await openDiary(page);
  await expect(page.locator('#hsDyText')).toHaveValue('Una frase a metà');
  // Spazio nel diario scrive uno spazio, non avvia il Montaggio.
  await page.locator('#hsDyText').press('End');
  await page.keyboard.type(' e poi');
  await expect(page.locator('#hsDyText')).toHaveValue('Una frase a metà e poi');
  await view(page, 'scrittura');
  await newDoc(page);
  await expect(page.locator('#hsDyText')).toHaveValue('');
  await selectDocByTitle(page, 'Una mattina in piazza (esempio)');
  await expect(page.locator('#hsDyText')).toHaveValue('Una frase a metà e poi');
  expect(await diary(page)).toEqual([]);
  const asked = page.waitForEvent('dialog');
  const leaving = page.reload().catch(() => {});
  const d = await asked;
  expect(d.type()).toBe('beforeunload');
  await d.accept();
  await leaving;
});

test('Partitura svuotata: la pulizia dell’audio eliminato non tocca il diario', async ({ page }) => {
  const t = track(page);
  // Immagini del diario e registrazioni stanno nello stesso archivio.
  const files = () => page.evaluate(() => new Promise(ok => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => { const q = r.result.transaction('audio').objectStore('audio').getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.map(x => /^diario-/.test(x.kind || '') ? x.kind : 'registrazione').sort()); }; };
  }));
  const saved = () => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
  const clear = async () => {
    await page.locator('#hsClearScore').click();
    await page.locator('#hsClearTakes').check();
    await page.locator('#hsClearGo').click();
    await expect(page.locator('.hs-brano')).toHaveCount(0);
    await saved();
  };
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await openScore(page);
  await openDiary(page);
  await page.locator('#hsDyText').fill('Tre voci, prima di ricominciare');
  await page.locator('#hsDyFile').setInputFiles({ name: 'q.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 800, 600) });
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry .hs-dy-img')).toBeVisible();
  await page.locator('#hsDyClose').click();
  const all = ['diario-immagine', 'registrazione', 'registrazione', 'registrazione'];
  expect(await files()).toEqual(all);
  await clear();
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  await saved();
  expect(await files()).toEqual(all);
  await clear();
  await page.reload();
  await studioReady(page);
  // Se ne vanno le registrazioni eliminate; resta la traccia, con la sua immagine.
  await expect.poll(files).toEqual(['diario-immagine']);
  expect((await storedDiary(page)).map(e => e.text)).toEqual(['Tre voci, prima di ricominciare']);
  await openDiary(page);
  await expect.poll(() => page.locator('.hs-dy-entry .hs-dy-img').evaluate(i => i.naturalWidth)).toBe(800);
  expect(t.errors).toEqual([]);
});

test('immagine: ridotta nel browser, salvata come file, compare nella traccia', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await openDiary(page);
  await page.locator('#hsDyFile').setInputFiles({ name: 'piazza.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 3200, 2400) });
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry .hs-dy-img')).toBeVisible();
  const [e] = await storedDiary(page);
  expect([e.image.width, e.image.height]).toEqual([1600, 1200]);
  expect(e.image.size).toBeLessThanOrEqual(768 * 1024);
  expect(JSON.stringify(e)).not.toContain('data:');
  expect((await idbCount(page)).audio).toBe(1);
  await expect.poll(() => page.locator('.hs-dy-entry .hs-dy-img').evaluate(i => i.naturalWidth)).toBe(1600);
  // Un file che non è un'immagine si rifiuta senza perdere la bozza.
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill('resto qui');
  await page.locator('#hsDyFile').setInputFiles({ name: 'finta.png', mimeType: 'image/png', buffer: Buffer.from('non sono un’immagine') });
  await expect(page.locator('#hsDyMsg')).toContainText('Immagine non aggiunta');
  await expect(page.locator('#hsDyText')).toHaveValue('resto qui');
});

test('take allegate: una copia con le onde, che resta quando la take viene eliminata', async ({ page }) => {
  const t = track(page);
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 2.4, 'prima.wav');
  await importVoice(page, 1, 520, 3.1, 'seconda.wav');
  await importVoice(page, 1, 600, 1.6, 'terza.wav');
  await page.locator('[data-diary=take]').click();
  // In uso e più recente; si può scegliere altro.
  await expect(page.locator('.hs-dy-composer .hs-dy-take')).toHaveCount(2);
  await page.locator('.hs-dy-picker button', { hasText: 'seconda' }).click();
  await page.locator('.hs-dy-picker button', { hasText: 'terza' }).click();
  await expect(page.locator('.hs-dy-composer .hs-dy-take-name')).toHaveText([/prima/, /seconda/]);
  await page.locator('#hsDyText').fill('La seconda è più lenta.');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const [e] = await storedDiary(page);
  const [a] = e.attachments;
  expect(a.facts.letter).toBe('B');
  expect(a.facts.intent).toEqual(['Rallentare, abbassare la voce']);
  expect(a.facts.takes.map(x => [x.name, x.duration, x.chosen, x.wave.length])).toEqual([['prima', 2.4, true, 220], ['seconda', 3.1, false, 220]]);
  expect(Math.max(...a.facts.takes[0].wave)).toBeGreaterThan(20);
  // Stessa scala dei tempi: la più lunga occupa tutta la larghezza.
  const w = await page.locator('.hs-dy-entry .hs-dy-wave').evaluateAll(els => els.map(x => x.getBoundingClientRect().width));
  expect(w[0] / w[1]).toBeCloseTo(2.4 / 3.1, 1);
  // Si riascolta dal diario; i tasti della Registrazione non agiscono da qui.
  await page.locator('.hs-dy-entry .hs-dy-play').first().click();
  await expect(page.locator('.hs-dy-entry .hs-dy-play').first()).toHaveClass(/playing/);
  await page.keyboard.press('r');
  expect(await page.evaluate(() => !!window.HSW.studioApi.state.recorder)).toBe(false);
  // Eliminare la take: la conferma dice che è citata, la traccia resta intera.
  await page.locator(`.hs-take[data-take="${a.facts.takes[1].id}"] button[title="Elimina la take"]`).click();
  await expect(page.locator('#confirmMessage')).toContainText('È citata nel diario');
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await expect(page.locator('.hs-dy-entry .hs-dy-gone')).toHaveText('eliminata dopo');
  await expect(page.locator('.hs-dy-entry .hs-dy-wave')).toHaveCount(2);
  expect((await storedDiary(page))[0].attachments[0].facts.takes).toHaveLength(2);
  expect(t.errors).toEqual([]);
});

test('take eliminata mentre la sua copia è nella bozza: scegliendone un’altra non se ne va', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (const [i, name] of ['prima', 'seconda', 'terza'].entries()) await importVoice(page, 1, 440 + 80 * i, 1, name + '.wav');
  await page.locator('[data-diary=take]').click();
  const kept = page.locator('.hs-dy-composer .hs-dy-take-name');
  await expect(kept).toHaveText([/prima/, /terza/]);
  await page.locator('#hsDyClose').click();
  await page.locator('.hs-take').first().getByRole('button', { name: 'Elimina la take' }).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('.hs-dy-picker button', { hasText: 'seconda' }).click();
  await expect(kept).toHaveText([/prima.*eliminata dopo/, /seconda/, /terza/]);
  await page.locator('.hs-dy-picker button', { hasText: 'terza' }).click();
  await expect(kept).toHaveText([/prima.*eliminata dopo/, /seconda/]);
  // Neanche allegando di nuovo la lettura dalla Registrazione: si aggiornano solo le take che ci sono.
  await page.locator('[data-diary=take]').click();
  await expect(kept).toHaveText([/prima.*eliminata dopo/, /seconda/, /terza/]);
  await page.locator('.hs-dy-picker button', { hasText: 'terza' }).click();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry .hs-dy-wave')).toHaveCount(2);
  const [{ attachments: [a] }] = await storedDiary(page);
  expect(a.facts.takes.map(t => [t.name, t.wave.length])).toEqual([['prima', 220], ['seconda', 220]]);
});

test('appunto e testo selezionato si allegano come copia; l’appunto poi può cambiare', async ({ page }) => {
  await torre(page);
  await addNote(page, { word: 'embrici', question: 'Che cosa sono gli embrici?', status: 'verificato', answer: 'Tegole piatte.', source: 'Vocabolario' });
  await page.locator('[data-diary=appunto]').click();
  await expect(page.locator('.hs-dy-composer .hs-dy-att')).toContainText('Tegole piatte.');
  // Un allegato da solo non è una bozza da difendere, ma basta per salvare.
  await expect(page.locator('#hsDiaryBtn')).not.toHaveClass(/hs-dy-has-draft/);
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const before = await storedDiary(page);
  expect(before[0].attachments[0].facts).toEqual({ ref: 'embrici', question: 'Che cosa sono gli embrici?', answer: 'Tegole piatte.', source: 'Vocabolario', status: 'verificato' });
  await page.evaluate(() => { const S = window.HSW.studioApi.state; S.project.notes[0].answer = 'Cambiata'; });
  expect(await diary(page)).toEqual(before);
  // Testo scelto nel foglio con il cassetto aperto: compare lo strumento, senza ridisegnare la bozza.
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill('Questa frase');
  await dragSelect(page, 'Nel 1703', 'campanile');
  await page.locator('#hsDyTools button', { hasText: 'testo selezionato' }).click();
  await expect(page.locator('.hs-dy-composer blockquote')).toHaveText('Nel 1703 un terremoto fece crollare il campanile');
  await expect(page.locator('#hsDyText')).toHaveValue('Questa frase');
});

test('correzione dell’ultima, ripensamento con data, eliminazione che si annulla', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await openDiary(page);
  await write(page, 'Prima traccia', ['Leo']);
  await write(page, 'Seconda traccia');
  // Si corregge solo l'ultima; tutte accettano un ripensamento.
  await expect(page.locator('.hs-dy-entry button', { hasText: 'Correggi' })).toHaveCount(1);
  await page.locator('.hs-dy-entry button', { hasText: 'Correggi' }).click();
  await page.locator('#hsDyText').fill('Seconda traccia, corretta');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry').first()).toContainText('Seconda traccia, corretta');
  await page.locator('.hs-dy-entry').nth(1).locator('button', { hasText: 'ripensamento' }).click();
  await page.locator('.hs-dy-later-form textarea').fill('Adesso la penso diversamente');
  await page.locator('.hs-dy-later-form button[type=submit]').click();
  await expect(page.locator('.hs-dy-entry').nth(1).locator('.hs-dy-later')).toContainText('Adesso la penso diversamente');
  const saved = await storedDiary(page);
  expect(saved.map(e => e.text)).toEqual(['Prima traccia', 'Seconda traccia, corretta']);
  expect(saved[1].modifiedAt).toBeTruthy();
  expect(saved[0].later).toHaveLength(1);
  await page.locator('.hs-dy-entry').nth(1).locator('.hs-danger').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  await page.locator('#hsDyUndo').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  expect(await storedDiary(page)).toEqual(saved);
  // Anche con Ctrl+Z, che nel diario non tocca il testo del foglio.
  const sheet = await page.evaluate(() => window.HSW.core.editorEl.innerHTML);
  await page.locator('.hs-dy-entry').nth(1).locator('.hs-danger').click();
  await expect(page.locator('#hsDyUndo')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  expect(await page.evaluate(() => window.HSW.core.editorEl.innerHTML)).toBe(sheet);
  // Scrivere nel foglio con il diario aperto non ridisegna l'elenco (interromperebbe un ascolto).
  await page.locator('.hs-dy-entry').first().evaluate(el => { el.dataset.same = '1'; });
  await page.evaluate(() => window.HSW.core.editorEl.focus());
  await page.keyboard.type('Aggiungo parole. ');
  await page.waitForTimeout(600);
  await expect(page.locator('.hs-dy-entry[data-same]')).toHaveCount(1);
});

test('lettura in ordine di tempo con le frecce, e stampa', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await openDiary(page);
  await write(page, 'La prima', ['Leo']);
  await write(page, 'La <b>seconda</b>');
  // Il fuoco entra nella lettura appena si apre: una freccia premuta subito non si perde.
  expect(await page.evaluate(() => { document.querySelector('#hsDyRead').click(); return !!document.activeElement.closest('#hsDiaryReader'); })).toBe(true);
  const r = page.locator('#hsDiaryReader');
  await expect(r).toContainText('La prima');
  await expect(r).toContainText('1 di 2');
  await page.keyboard.press('ArrowRight');
  await expect(r.locator('.hs-dy-text')).toHaveText('La <b>seconda</b>');
  await page.keyboard.press('Home');
  await expect(r).toContainText('La prima');
  await page.keyboard.press('Escape');
  await expect(r).toHaveCount(0);
  await expect(page.locator('#hsDiary')).toBeVisible(); // Esc chiude solo la lettura
  await page.evaluate(() => { window.__stampe = 0; new MutationObserver(() => { const f = document.querySelector('#hsDiaryPrint'); if (f && f.contentWindow) f.contentWindow.print = () => { window.__stampe++; }; }).observe(document.body, { childList: true }); });
  await page.locator('#hsDyPrint').click();
  const paper = page.frameLocator('#hsDiaryPrint');
  await expect(paper.locator('article')).toHaveCount(2);
  await expect(paper.locator('h1')).toContainText('Una mattina in piazza (esempio)');
  await expect(paper.locator('article').nth(1).locator('.hs-dy-text')).toHaveText('La <b>seconda</b>');
});

test('archivio .vove: il diario viaggia con immagini e citazioni, oppure resta fuori', async ({ page, browser }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 1.2);
  await page.locator('[data-diary=take]').click();
  await page.locator('#hsDyFile').setInputFiles({ name: 'q.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 800, 600) });
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  await page.locator('#hsDyText').fill('Con immagine e take');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const before = await storedDiary(page);
  const get = async include => {
    await exportMenu(page, 'project');
    await expect(page.locator('#hsAsk #hsExpDiary')).toBeChecked();
    if (!include) await page.locator('#hsExpDiary').uncheck();
    return download(page, () => page.locator('#hsAskOk').click());
  };
  const full = await get(true), bare = await get(false);
  const zip = await JSZip.loadAsync(full.buffer), m = JSON.parse(await zip.file('manifest.json').async('string'));
  expect(m.formatVersion).toBe(4);
  expect(m.diary).toHaveLength(1);
  expect(m.audio).toHaveLength(1); // chi non conosce il diario legge solo le registrazioni
  const without = JSON.parse(await (await JSZip.loadAsync(bare.buffer)).file('manifest.json').async('string'));
  expect(without.project.diary).toEqual([]);
  expect(without.diary).toBeUndefined();
  expect(await storedDiary(page)).toEqual(before); // escluderlo dal file non lo toglie dal browser

  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage(), t = track(fresh);
  await openApp(fresh);
  const open = async buffer => { await fresh.locator('#hswOpenFile').setInputFiles({ name: 'p.vove', mimeType: 'application/octet-stream', buffer }); await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)'); };
  await open(full.buffer);
  await openDiary(fresh);
  await expect(fresh.locator('.hs-dy-entry')).toContainText('Con immagine e take');
  await expect.poll(() => fresh.locator('.hs-dy-entry .hs-dy-img').evaluate(i => i.naturalWidth)).toBe(800);
  await expect(fresh.locator('.hs-dy-entry .hs-dy-play')).toHaveCount(1); // la take citata è ancora riconosciuta
  const [e] = await storedDiary(fresh);
  expect(e.image.id).not.toBe(before[0].image.id);
  expect({ ...e, image: 0 }).toEqual({ ...before[0], image: 0 });

  // Un'immagine alterata si dice; una che manca dall'elenco (versione precedente) non blocca.
  const broken = await JSZip.loadAsync(full.buffer);
  broken.file(m.diary[0].file, 'alterata');
  await fresh.locator('#hswOpenFile').setInputFiles({ name: 'rotto.vove', mimeType: 'application/octet-stream', buffer: await broken.generateAsync({ type: 'nodebuffer' }) });
  await expect(fresh.locator('.toast, .notification, [role=alert]').filter({ hasText: m.diary[0].file }).first()).toBeVisible();
  const { diary: _, ...older } = m;
  const old = await JSZip.loadAsync(full.buffer);
  old.remove(m.diary[0].file); old.file('manifest.json', JSON.stringify(older));
  await open(await old.generateAsync({ type: 'nodebuffer' }));
  await expect(fresh.locator('#hsDiary')).toContainText('L’immagine non è in questo browser.');
  await expect(fresh.locator('.hs-dy-entry')).toContainText('Con immagine e take');
  expect(t.errors).toEqual([]);
  await ctx.close();
});

test('senza diario nulla cambia: esportazione diretta, stessa composizione e stesso audio', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  const file = await download(page, () => exportMenu(page, 'project')); // nessuna finestra in più
  expect(file.name).toMatch(/\.vove$/);
  await view(page, 'montaggio');
  const before = await timeline(page), wav = (await exportAudio(page)).buffer;
  await openDiary(page);
  await write(page, 'Una traccia');
  await page.locator('#hsDyClose').click();
  expect(await timeline(page)).toEqual(before);
  expect(Buffer.compare((await exportAudio(page)).buffer, wav)).toBe(0);
});

test('un progetto senza il campo diario si apre e resta com’era', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await page.evaluate(() => new Promise(ok => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => { const tx = r.result.transaction('projects', 'readwrite'), st = tx.objectStore('projects'), q = st.getAll(); q.onsuccess = () => { for (const p of q.result) { delete p.diary; st.put(p); } }; tx.oncomplete = () => { r.result.close(); ok(); }; }; }));
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const s = await studioState(page);
  expect(s.project.format).toBe(4);
  expect(s.project.diary).toEqual([]);
  expect(s.brani).toHaveLength(3);
  await openDiary(page);
  await write(page, 'Prima traccia di un progetto vecchio');
});

test('riepilogo dei dati: il diario si conta a parte dalle registrazioni', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await openDiary(page);
  await page.locator('#hsDyFile').setInputFiles({ name: 'q.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 300, 200) });
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const text = await page.evaluate(() => window.HSW.privacyExtra());
  expect(text).toContain('1 traccia');
  expect(text).not.toContain('registrazion');
});

test('traccia eliminata e pagina chiusa subito: l’immagine non resta nel browser, le altre sì', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await openDiary(page);
  for (const text of ['resta', 'via']) {
    if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
    await page.locator('#hsDyFile').setInputFiles({ name: 'q.jpg', mimeType: 'image/jpeg', buffer: await picture(page, 300, 200) });
    await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
    await write(page, text);
  }
  expect((await idbCount(page)).audio).toBe(3);
  await page.locator('.hs-dy-entry').first().locator('.hs-danger').click();
  await expect(page.locator('#hsDyUndo')).toBeVisible();
  expect((await idbCount(page)).audio).toBe(3); // finché si può annullare il file c'è
  // Un minuto dopo (i file appena scritti si lasciano, per non disturbare un'altra scheda).
  const age = () => page.evaluate(() => new Promise(ok => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => { const t = r.result.transaction('audio', 'readwrite'), s = t.objectStore('audio'), q = s.getAll(); q.onsuccess = () => { for (const a of q.result) s.put({ ...a, created: a.created - 120000 }); }; t.oncomplete = () => { r.result.close(); ok(); }; }; }));
  await age();
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect.poll(async () => (await idbCount(page)).audio).toBe(2); // la voce e l'immagine rimasta
  await openDiary(page);
  await expect.poll(() => page.locator('.hs-dy-entry .hs-dy-img').evaluate(i => i.naturalWidth)).toBe(300);
});
