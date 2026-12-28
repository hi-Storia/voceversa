// Il Diario e i file esportati sono del documento che si vede (27/12/2026). Titolo e testo cambiano subito, il
// progetto arriva dopo; in Registrazione, passando a un documento senza brani, il Diario di prima non se ne andava
// più. Una traccia poteva passare nel documento sbagliato, e un file .vove portarsi via le riflessioni senza la
// domanda. Si guarda che cosa si vede, dove finisce ciò che si scrive e che cosa c'è nel file. Il ritardo lo mette
// il test (gates.mjs). Gesti reali; il modello e l'archivio si leggono solo per verificare.
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, editor, projectLoaded, selectDoc, selectDocByTitle, deleteDoc, deleteAll, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openPanel, openScore, view, importVoice, exportMenu, withoutDoc, studioState } from './studio-helpers.mjs';
import { clickAfter, dragSelect, addCue, form } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', BENVENUTO = 'Benvenuto in VoceVersa';
const drawer = page => page.locator('#hsDiary');
const entries = page => page.locator('.hs-dy-entry');
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');

/** Aperta la piazza (3 brani); nell'elenco anche il porto, se serve, e il benvenuto, che non ha brani. */
async function start(page, { porto = false } = {}) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  if (porto) { await openDemo(page, 'articolato'); await newDoc(page); await openDemo(page); await deleteDoc(page, 'Senza titolo'); } // gli esempi si aprono da un documento vuoto
  else await openDemo(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  await saved(page);
}
async function openDiary(page) { await page.locator('#hsDiaryBtn').click(); await expect(page.locator('#hsDyText, #hsDyNew').first()).toBeVisible(); }
async function write(page, text) {
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill(text);
  await page.locator('#hsDySave').click();
  await expect(entries(page).filter({ hasText: text })).toHaveCount(1);
}
/** Una traccia che si sta salvando: il diario legge la voce della take per disegnarne l'onda, e il salvataggio l'aspetta. */
async function saving(page, text) {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await hold(page, 'decode');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsRecord [data-diary=take]').click();
  await page.locator('#hsDyText').fill(text);
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDySave')).toContainText('Salvo');
}
/** Il prossimo salvataggio di un progetto non riesce: spazio esaurito. */
const fullOnce = page => page.evaluate(() => {
  const { put } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.put = function (...a) {
    if (this.name !== 'projects') return put.apply(this, a);
    IDBObjectStore.prototype.put = put;
    throw new DOMException('spazio esaurito', 'QuotaExceededError');
  };
});
/** Sceglie un documento dal selettore, senza aspettare il suo progetto. */
async function choose(page, title, words) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
  await expect(editor(page)).toContainText(words);
}
/** Il progetto del documento che si vede è stato chiesto, ma non è arrivato. */
async function late(page) {
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  expect(await page.evaluate(() => { const { core, studioApi: { state: S } } = window.HSW; return !!S.project && S.project.docId === core.docs.currentId && S.track.docId === S.project.docId; })).toBe(false);
}
async function arrive(page) { await release(page, 'project'); await projectLoaded(page); }
/** Le tracce come sono scritte nell'archivio del browser: { titolo: [testi] }, solo dei documenti che ne hanno. */
const stored = page => page.evaluate(() => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const q = r.result.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => {
    r.result.close();
    const docs = JSON.parse(localStorage.getItem('tw-docs')).docs, title = id => (docs.find(d => d.id === id) || { title: 'nessun documento' }).title.replace(' (esempio)', '');
    ok(Object.fromEntries(q.result.filter(p => (p.diary || []).length).map(p => [title(p.docId), p.diary.map(e => e.text)])));
  }; };
}));
/** Le citazioni con cui un brano si ritrova sono già salvate con il testo di adesso: di quello di prima non resta nulla. */
const quoted = (page, words, there = true) => expect.poll(() => page.evaluate(w => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const q = r.result.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => {
    r.result.close();
    ok(q.result.some(p => Object.values(p.anchors).some(a => a.q && a.q.x.includes(w))));
  }; };
}), words)).toBe(there);
const picture = async page => Buffer.from(await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 640; c.height = 480;
  const x = c.getContext('2d'); x.fillStyle = '#9C1F57'; x.fillRect(0, 0, 640, 480);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}), 'base64');
/** Nel cassetto non c'è nulla del documento di prima, e nulla da cui scrivere finché non arriva il suo. */
async function empty(page, ...texts) {
  await expect(drawer(page)).toBeVisible();
  for (const t of texts) await expect(drawer(page)).not.toContainText(t);
  await expect(drawer(page).locator('.hs-dy-entry, textarea, input, img, audio, #hsDySave, #hsDyNew')).toHaveCount(0);
}
/**
 * Un file .vove si apre: il suo documento è già comparso, le sue voci si stanno ancora salvando (release 'audio').
 * Restituisce il suo identificativo.
 */
async function opening(page, buffer, words) {
  const ids = () => page.evaluate(() => window.HSW.core.docs.docs.map(d => d.id)), before = await ids();
  await hold(page, 'audio');
  await page.locator('#hswOpenFile').setInputFiles({ name: 'file.vove', mimeType: 'application/zip', buffer });
  await expect.poll(() => held(page, 'audio')).toBeGreaterThan(0);
  await expect(editor(page)).toContainText(words);
  return (await ids()).find(id => !before.includes(id));
}
/** Si torna a un documento il cui progetto è in memoria, mentre un altro si sta ancora aprendo. */
async function back(page, title, words) {
  await choose(page, title, words);
  await expect.poll(() => page.evaluate(() => { const { core, studioApi: { state: S } } = window.HSW; return S.adopting && S.project.docId === core.docs.currentId && S.track.docId === S.project.docId; })).toBe(true);
}
const opened = (page, title) => expect.poll(async () => (await notices(page)).filter(n => n.includes(`«${title}`) && /aperto$/.test(n))).toHaveLength(1);
/** Il manifest di un file .vove. */
const manifest = async buffer => JSON.parse(await (await JSZip.loadAsync(buffer)).file('manifest.json').async('string'));
const texts = m => (m.project.diary || []).map(e => e.text);
/** I file dell'archivio in cui compaiono queste parole: il diario non deve restare da nessuna parte. */
async function where(buffer, words) {
  const zip = await JSZip.loadAsync(buffer), found = [];
  for (const f of Object.values(zip.files)) if ((await f.async('string')).includes(words)) found.push(f.name);
  return found;
}

// ------------------------------------------------------------------ 1. il Diario di un altro documento
for (const [gesture, go] of [['cambiando documento', page => selectDocByTitle(page, BENVENUTO)], ['eliminando il documento', async page => { await deleteDoc(page, PIAZZA); await projectLoaded(page); }]]) {
  test(`Registrazione, ${gesture} verso uno senza brani: il Diario è quello del documento che si vede`, async ({ page }) => {
    await start(page);
    await openDiary(page);
    await page.locator('#hsDyText').fill('Piazza, primo giorno');
    await page.locator('#hsDyFile').setInputFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: await picture(page) });
    await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
    await page.locator('#hsDySave').click();
    await expect(page.locator('.hs-dy-entry .hs-dy-img')).toBeVisible();
    await view(page, 'registrazione');
    await go(page);
    await expect(page.locator('#hsRecordBlank')).toBeVisible();
    // Nessuna traccia, nessuna foto, nessun «Correggi»: il foglio vuoto è del documento nuovo.
    await expect(entries(page)).toHaveCount(0);
    await expect(drawer(page).locator('img')).toHaveCount(0);
    await expect(drawer(page)).not.toContainText('Piazza, primo giorno');
    await expect(drawer(page)).toContainText('Il diario è ancora vuoto');
    await write(page, 'Benvenuto, prima traccia');
    const kept = gesture.startsWith('cambiando') ? { [PIAZZA]: ['Piazza, primo giorno'] } : {};
    expect(await stored(page)).toEqual({ ...kept, [BENVENUTO]: ['Benvenuto, prima traccia'] });
    await expect.poll(() => withoutDoc(page)).toEqual([]);
    if (!kept[PIAZZA]) { // e con «Elimina tutti», che ne apre uno vuoto
      await deleteAll(page);
      await projectLoaded(page);
      await expect(drawer(page)).toContainText('Il diario è ancora vuoto');
      await expect(entries(page)).toHaveCount(0);
      expect(await stored(page)).toEqual({});
      return;
    }
    // La traccia di prima è rimasta dov'era, con la sua foto, e là si corregge.
    await selectDocByTitle(page, PIAZZA);
    await expect(entries(page)).toHaveText(/Piazza, primo giorno/);
    await expect.poll(() => page.locator('.hs-dy-entry .hs-dy-img').evaluate(i => i.naturalWidth)).toBe(640);
    await page.getByRole('button', { name: 'Correggi', exact: true }).click();
    await page.locator('#hsDyText').fill('Piazza, corretta');
    await page.locator('#hsDySave').click();
    await expect(entries(page)).toHaveText(/Piazza, corretta/);
    expect(await stored(page)).toEqual({ [PIAZZA]: ['Piazza, corretta'], [BENVENUTO]: ['Benvenuto, prima traccia'] });
  });
}

// ------------------------------------------------------------------ 2. prima che arrivi il progetto
for (const v of ['scrittura', 'registrazione', 'montaggio']) {
  test(`cambio di documento lento, da ${v}: il Diario di prima se ne va subito e la traccia nuova va nel documento scelto`, async ({ page }) => {
    await start(page);
    await openDiary(page);
    await write(page, 'Riflessione della piazza');
    await selectDocByTitle(page, BENVENUTO);
    await write(page, 'Riflessione del benvenuto');
    await view(page, v);
    await hold(page, 'project');
    await choose(page, PIAZZA, 'Era una mattina');
    await late(page);
    await empty(page, 'Riflessione');
    await expect(drawer(page)).toHaveAttribute('aria-busy', 'true');
    await arrive(page);
    await expect(drawer(page)).toHaveAttribute('aria-busy', 'false');
    await expect(entries(page)).toHaveText(/Riflessione della piazza/);
    await write(page, 'Seconda della piazza');
    expect(await stored(page)).toEqual({ [PIAZZA]: ['Riflessione della piazza', 'Seconda della piazza'], [BENVENUTO]: ['Riflessione del benvenuto'] });
  });
}

test('Diario aperto prima che arrivi il progetto, anche ricaricando: si apre subito e il cursore è già nel foglio', async ({ page }) => {
  await start(page);
  await openDiary(page);
  await write(page, 'Riflessione della piazza');
  await page.locator('#hsDyClose').click();
  await hold(page, 'project');
  await page.reload();
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await late(page);
  await page.waitForTimeout(800); // il core ha già messo il suo cursore in fondo al testo (0,7 s dopo l'avvio)
  await page.locator('#hsDiaryBtn').click();
  await empty(page, 'Riflessione');
  await expect(page.locator('#hsDiaryBtn')).toHaveAttribute('aria-expanded', 'true');
  await arrive(page);
  await expect(entries(page)).toHaveText(/Riflessione della piazza/);
  await expect(page.locator('#hsDyNew')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Scritta subito');
  await page.locator('#hsDySave').click();
  await expect(entries(page)).toHaveCount(2);
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Riflessione della piazza', 'Scritta subito'] });
  // Chi intanto si è messo a scrivere nel testo ci resta; chi l'ha richiuso non se lo ritrova aperto.
  await page.locator('#hsDyClose').click();
  await hold(page, 'project');
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await late(page);
  await page.locator('#hsDiaryBtn').click();
  await clickAfter(page, 'Con VoceVersa');
  await page.keyboard.type(' ora');
  await arrive(page);
  await expect(page.locator('#hsDyText')).toBeVisible();
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(' qui');
  await expect(editor(page)).toContainText('Con VoceVersa ora qui');
  await expect(page.locator('#hsDyText')).toHaveValue('');
  await hold(page, 'project');
  await choose(page, PIAZZA, 'Era una mattina');
  await late(page);
  await page.locator('#hsDyClose').click();
  await expect(drawer(page)).toBeHidden();
  await arrive(page);
  await expect(drawer(page)).toBeHidden();
});

test('bozza non salvata e «Annota nel diario» durante un cambio lento: restano del loro documento', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await openDiary(page);
  await page.locator('#hsDyText').fill('A metà, della piazza');
  await hold(page, 'project');
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await late(page);
  await empty(page, 'A metà');
  await expect(page.locator('#hsDiaryBtn')).not.toHaveClass(/hs-dy-has-draft/); // il segno della bozza è della piazza
  // La Registrazione mostra ancora la piazza: la sua take non entra nel diario del benvenuto.
  await page.locator('#hsRecord [data-diary=take]').click();
  await empty(page, 'A metà');
  await arrive(page);
  await expect(page.locator('#hsDyText')).toHaveValue('');
  await expect(drawer(page).locator('.hs-dy-att')).toHaveCount(0);
  await write(page, 'Del benvenuto');
  expect(await stored(page)).toEqual({ [BENVENUTO]: ['Del benvenuto'] });
  await selectDocByTitle(page, PIAZZA);
  await expect(page.locator('#hsDyText')).toHaveValue('A metà, della piazza');
  await expect(page.locator('#hsDiaryBtn')).toHaveClass(/hs-dy-has-draft/);
});

test('«Rispondi nel diario» durante un cambio lento: la domanda è dell’altro documento, e là resta', async ({ page }) => {
  await start(page);
  await page.evaluate(() => localStorage.setItem('hs-diary-prefs', JSON.stringify({ mode: 'domande' })));
  await view(page, 'registrazione');
  for (const n of [0, 1, 2]) await importVoice(page, n, 440 + n * 80, 1);
  const invite = page.locator('.hs-dy-invite');
  await expect(invite).toContainText('Quale brano è cambiato di più');
  await hold(page, 'project');
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await late(page);
  await invite.locator('button', { hasText: 'Rispondi nel diario' }).click();
  await empty(page);
  await arrive(page);
  await expect(page.locator('.hs-dy-sheet-head')).not.toContainText('racconto'); // la scheda del benvenuto parla del benvenuto
  await selectDocByTitle(page, PIAZZA);
  await expect(invite).toContainText('Quale brano è cambiato di più');
});

test('traccia che si sta salvando quando si cambia documento: resta nel suo, e l’altro diario non ne sa nulla', async ({ page }) => {
  await saving(page, 'Prima, della piazza');
  await selectDocByTitle(page, BENVENUTO);
  await expect(page.locator('#hsDySave')).toHaveText('Salva nel diario');
  await write(page, 'Del benvenuto'); // non deve aspettare la piazza
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill('Ancora da finire');
  await release(page, 'decode');
  await expect.poll(async () => (await stored(page))[PIAZZA]).toEqual(['Prima, della piazza']);
  await expect(page.locator('#hsDyMsg')).toHaveText('');
  await expect(page.locator('#hsDyText')).toBeFocused();
  await expect(page.locator('#hsDyText')).toHaveValue('Ancora da finire');
  await expect(entries(page)).toHaveText(/Del benvenuto/);
  await selectDocByTitle(page, PIAZZA);
  await expect(entries(page)).toHaveText(/Prima, della piazza/);
});

test('traccia che si sta salvando, si lascia il documento e ci si torna: non si perde con il salvataggio dopo', async ({ page }) => {
  await saving(page, 'Della piazza');
  await selectDocByTitle(page, BENVENUTO);
  await hold(page, 'project');
  await choose(page, PIAZZA, 'Era una mattina');
  await late(page);
  await release(page, 'decode'); // la traccia è pronta mentre il progetto si sta rileggendo
  await page.waitForTimeout(400);
  await arrive(page);
  await expect(entries(page)).toHaveText(/Della piazza/);
  // Una modifica qualsiasi salva il progetto in memoria: la traccia deve esserci.
  const time = () => page.evaluate(() => new Promise(ok => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => { r.result.transaction('projects').objectStore('projects').get(window.HSW.core.docs.currentId).onsuccess = e => { r.result.close(); ok(e.target.result.modified); }; }; }));
  const before = await time();
  await view(page, 'scrittura');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await expect.poll(time).toBeGreaterThan(before);
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Della piazza'] });
  await saved(page);
  await page.reload();
  await projectLoaded(page);
  await openDiary(page);
  await expect(entries(page)).toHaveText(/Della piazza/);
});

test('traccia che si sta salvando e un’altra modifica ancora in coda quando si lascia il documento: la seconda non cancella la prima', async ({ page }) => {
  await saving(page, 'Della piazza');
  await hold(page, 'save');
  await page.evaluate(() => { window.HSW.studioApi.persist(); }); // la modifica è nel progetto di allora, senza la traccia
  await selectDocByTitle(page, BENVENUTO);
  await release(page, 'decode');
  await page.waitForTimeout(400);
  await release(page, 'save');
  await expect.poll(() => stored(page)).toEqual({ [PIAZZA]: ['Della piazza'] });
  await page.waitForTimeout(400);
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Della piazza'] });
});

test('traccia che non si riesce a salvare quando il documento è già cambiato: un avviso dice di quale diario è, e la bozza resta là', async ({ page }) => {
  await saving(page, 'Non entra');
  await selectDocByTitle(page, BENVENUTO);
  await fullOnce(page);
  await release(page, 'decode');
  const failed = async () => (await notices(page)).filter(n => /NON è stata salvata/.test(n));
  await expect.poll(failed).toHaveLength(1);
  expect((await failed())[0]).toContain(`Diario di «${PIAZZA}`);
  await expect(page.locator('#hsDyMsg')).toHaveText('');
  await expect(entries(page)).toHaveCount(0);
  expect(await stored(page)).toEqual({});
  await selectDocByTitle(page, PIAZZA);
  await expect(page.locator('#hsDyText')).toHaveValue('Non entra');
  await page.locator('#hsDySave').click();
  await expect(entries(page)).toHaveText(/Non entra/);
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Non entra'] });
});

test('ripensamento che si sta salvando quando si cambia documento: va nel suo, e nell’altro se ne scrive uno nuovo', async ({ page }) => {
  await withDiaries(page, { porto: true });
  await openDiary(page);
  const box = page.locator('.hs-dy-later-form'), later = page.locator('.hs-dy-entry .hs-dy-later');
  const think = async text => { await entries(page).first().getByRole('button', { name: 'Aggiungi un ripensamento' }).click({ timeout: 7000 }); await box.locator('textarea').fill(text); };
  await think('Della piazza');
  await hold(page, 'write');
  await box.locator('[type=submit]').click();
  await expect.poll(() => held(page, 'write')).toBeGreaterThan(0);
  await selectDocByTitle(page, PORTO);
  await expect(later).toHaveCount(0);
  await release(page, 'write');
  await think('Del porto'); // finché l'altro si salvava il pulsante era spento
  await box.locator('[type=submit]').click();
  await expect(later).toContainText('Del porto');
  await selectDocByTitle(page, PIAZZA);
  await expect(later).toContainText('Della piazza');
});

test('microfono negato quando il documento è già cambiato: il Diario dell’altro non ne parla', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => new Promise((_, no) => { window.__deny = () => no(new DOMException('negato', 'NotAllowedError')); }); });
  await openDiary(page);
  await page.locator('#hsDyVoice').click();
  await expect.poll(() => page.evaluate(() => typeof window.__deny)).toBe('function');
  await selectDocByTitle(page, BENVENUTO);
  await page.evaluate(() => window.__deny());
  await page.waitForTimeout(200);
  await expect(page.locator('#hsDyMsg')).toHaveText('');
  await expect(page.locator('#hsDyVoice')).toBeEnabled();
});

test('backup che sostituisce i documenti: Diario, Annulla e file .vove sono del documento ripristinato', async ({ page }) => {
  await start(page);
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await newDoc(page);
  await page.keyboard.type('Un testo nuovo.');
  await openDiary(page);
  await write(page, 'Riflessione del documento nuovo');
  const again = page.getByRole('button', { name: 'Aggiungi un ripensamento' });
  await again.click();
  await page.locator('.hs-dy-later-form textarea').fill('Un ripensamento a metà');
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill('Una bozza');
  await page.locator('#importFile').setInputFiles(backup.path);
  await page.locator('#confirmOk').click();
  await expect(editor(page)).toContainText('Era una mattina');
  await projectLoaded(page);
  await expect(entries(page)).toHaveCount(0);
  await expect(page.locator('#hswTitle')).toHaveValue(/Una mattina in piazza/);
  await expect(page.locator('#hswDocSel')).toContainText(PIAZZA);
  await saved(page); // niente «da salvare» che non si possa più raggiungere
  await write(page, 'Riflessione della piazza');
  await expect(again).toBeEnabled();
  expect((await stored(page))[PIAZZA]).toEqual(['Riflessione della piazza']);
  await page.locator('#hsDyClose').click(); // aperto, copre il pannello della Partitura
  await openScore(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.press('Control+z');
  await expect(editor(page)).toContainText('Era una mattina');
  await exportMenu(page, 'project');
  await expect(page.locator('#hsAsk')).toContainText('1 traccia');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  const m = await manifest(file.buffer);
  expect([m.document.title, texts(m), Object.keys(m.project.brani).length]).toEqual([PIAZZA + ' (esempio)', ['Riflessione della piazza'], 3]);
});

test('backup con un’indicazione non ancora salvata: prima si decide, e lo stesso file si può scegliere di nuovo', async ({ page }) => {
  await start(page);
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=note]').fill('Con calma');
  await page.locator('#importFile').setInputFiles(backup.path);
  await expect(page.locator('#hsDraftDlg')).toContainText('Con calma');
  await page.locator('#hsDraftCancel').click();
  await page.waitForTimeout(300);
  await expect(page.locator('#confirmModal')).not.toHaveClass(/open/);
  await expect(form(page).locator('input[name=note]')).toHaveValue('Con calma');
  await page.locator('#importFile').setInputFiles(backup.path);
  await page.locator('#hsDraftSave').click();
  await page.locator('#confirmOk').click();
  await expect(editor(page)).not.toContainText('in paese');
  await projectLoaded(page);
  expect((await studioState(page)).project.cues.filter(c => c.note === 'Con calma')).toHaveLength(1);
});

// Con lo stesso documento il testo torna indietro sotto un progetto che resta: i brani lo seguono.
for (const [title, places, found] of [
  ['anche se il testo è lo stesso', {}, [0, 1, 2]],
  ['i brani seguono il testo che torna', { 'come tante altre': ' in paese' }, [0, 1, 2]],
  // Cambiato in più punti: di chi ha un confine in mezzo non si è certi. Meglio un avviso che il testo di un altro brano.
  ['con più differenze nessun brano prende il testo di un altro', { 'come tante altre': ' in paese', 'era diventata silenziosa': ' davvero' }, [1]]
]) test(`backup in cui c’è il documento aperto: il Diario resta il suo, ${title}`, async ({ page }) => {
  await start(page);
  await openDiary(page);
  await write(page, 'Riflessione della piazza');
  const before = (await studioState(page)).brani, all = Object.entries(places);
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  for (const [words, more] of all) { await clickAfter(page, words); await page.keyboard.type(more); await quoted(page, more); }
  await hold(page, 'project');
  await page.locator('#importFile').setInputFiles(backup.path);
  await page.locator('#confirmOk').click();
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  for (const [words, more] of all) await expect(editor(page)).not.toContainText(words + more);
  await empty(page, 'Riflessione'); // il progetto in memoria è ancora il suo, ma si sta rileggendo: una traccia andrebbe persa
  await arrive(page);
  await expect(entries(page)).toHaveText(/Riflessione della piazza/);
  const after = await studioState(page), lost = before.length - found.length;
  expect(after.brani.map(b => [b.id, b.text])).toEqual(found.map(i => [before[i].id, before[i].text]));
  expect(after.orphans).toHaveLength(lost);
  expect((await notices(page)).filter(n => /ritrovat/.test(n))).toEqual(lost ? [expect.stringContaining(`${lost} brani non sono stati ritrovati`)] : []);
  await write(page, 'Dopo il ripristino');
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Riflessione della piazza', 'Dopo il ripristino'] });
});

test('backup che riporta un paragrafo cancellato, uguale nelle prime lettere al seguente: nessun brano prende il suo testo', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato'); // è il primo documento del backup: resta aperto
  await saved(page);
  const before = (await studioState(page)).brani;
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await dragSelect(page, 'Qualcuno corse', 'la pioggia e il mare.');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Backspace');
  await expect.poll(() => page.locator('.paper-editor-input > p').count()).toBe(3);
  await quoted(page, 'Qualcuno corse', false);
  await page.locator('#importFile').setInputFiles(backup.path);
  await page.locator('#confirmOk').click();
  await expect(editor(page)).toContainText('Qualcuno corse');
  // Di «Qua|lcuno…» e «Qua|ndo…» non si può dire dove comincia ciò che è tornato: D si ritrova dal suo testo, e C, che
  // non ne aveva più, si ricollega a mano, con le sue indicazioni.
  const after = await studioState(page);
  expect(after.brani.map(b => [b.id, b.text])).toEqual([0, 1, 3].map(i => [before[i].id, before[i].text]));
  expect(after.orphans).toEqual([before[2].id]);
  expect((await notices(page)).filter(n => /ritrovat/.test(n))).toEqual([expect.stringContaining('Un’indicazione non è stata ritrovata'), expect.stringContaining('Un brano non è stato ritrovato')]);
});

// ---- chi sta scrivendo nel Diario quando un file .vove, chiesto prima, si apre
for (const v of ['scrittura', 'registrazione']) test(`si scrive nel Diario quando si apre un file .vove, da ${v}: le lettere seguenti non vanno nel testo né alle scorciatoie`, async ({ page }) => {
  await start(page, { porto: true });
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  const file = await download(page, () => exportMenu(page, 'project'));
  await selectDocByTitle(page, PORTO);
  await view(page, v);
  await page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => { window.__mic = true; return new Promise(() => {}); }; });
  await openDiary(page);
  await page.locator('#hsDyText').click();
  await page.keyboard.type('Del porto, a me');
  await opening(page, file.buffer, 'Era una mattina');
  await page.waitForTimeout(300); // il core porta il cursore nel foglio 0,1 s dopo
  await page.keyboard.type('trr');
  await release(page, 'audio');
  await projectLoaded(page);
  await expect(page.locator('#hsDyText')).toBeVisible();
  await page.keyboard.type('trr');
  await expect(page.locator('#hsDyText')).toHaveValue('');
  expect((await studioState(page)).brani.at(-1).text).toMatch(/[^r]$/);
  expect(await page.evaluate(() => [document.querySelector('.paper-editor-input').textContent.includes('trr'), !!window.__mic])).toEqual([false, false]);
  await selectDocByTitle(page, PORTO);
  await expect(page.locator('#hsDyText')).toHaveValue('Del porto, a me');
});

test('file .vove che si apre quando si è già tornati al documento di prima: chi vi scrive non se ne accorge', async ({ page }) => {
  await start(page, { porto: true });
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  const file = await download(page, () => exportMenu(page, 'project'));
  await selectDocByTitle(page, PORTO);
  await openDiary(page);
  const id = await opening(page, file.buffer, 'Era una mattina');
  await back(page, PORTO, 'La sera scendeva');
  await page.locator('#hsDyText').click();
  await page.keyboard.type('Inizio fine');
  for (let i = 0; i < 'fine'.length; i++) await page.keyboard.press('ArrowLeft');
  await release(page, 'audio');
  await opened(page, PIAZZA);
  await page.waitForTimeout(300);
  await expect(page.locator('#hsDyText')).toBeFocused();
  await page.keyboard.type('e ');
  await expect(page.locator('#hsDyText')).toHaveValue('Inizio e fine');
  await selectDoc(page, id); // e il file si è aperto per intero
  const { brani, project } = await studioState(page);
  expect([brani.length, project.takes.length]).toEqual([3, 1]);
});

test('immagine scelta quando si è già aperto un altro documento: va nella bozza che la chiedeva', async ({ page }) => {
  await start(page);
  const file = await download(page, () => exportMenu(page, 'project'));
  await selectDocByTitle(page, BENVENUTO);
  await openDiary(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hsDyImage').click()]);
  await page.locator('#hswOpenFile').setInputFiles({ name: 'piazza.vove', mimeType: 'application/zip', buffer: file.buffer });
  await expect(editor(page)).toContainText('Era una mattina');
  await projectLoaded(page);
  await chooser.setFiles({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: await picture(page) });
  await page.waitForTimeout(500);
  await expect(page.locator('#hsDyMsg')).toHaveText('');
  await expect(drawer(page).locator('.hs-dy-img')).toHaveCount(0);
  await selectDocByTitle(page, BENVENUTO);
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
});

test('voce lunga che si sta leggendo, si lascia il documento e ci si torna: restano la voce e la traccia salvata intanto', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await hold(page, 'decode');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsImportAudio').setInputFiles({ name: 'lunga.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await openDiary(page);
  await write(page, 'Scritta intanto');
  await release(page, 'decode');
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  await write(page, 'Scritta dopo');
  await saved(page);
  await page.reload();
  expect((await studioState(page)).project.takes).toHaveLength(1);
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Scritta intanto', 'Scritta dopo'] });
});

// ------------------------------------------------------------------ 3. il file esportato e la scelta sul Diario
/** Una traccia nella piazza; nel porto due, se c'è. Il benvenuto non ha diario. */
async function withDiaries(page, options) {
  await start(page, options);
  await openDiary(page);
  await write(page, 'Personale della piazza');
  if (options && options.porto) {
    await selectDocByTitle(page, PORTO);
    await write(page, 'Personale del porto');
    await write(page, 'Altra del porto');
    await selectDocByTitle(page, PIAZZA);
  }
  await page.locator('#hsDyClose').click();
}
/** Un salvataggio è in coda: il file che si chiede adesso aspetta quello. */
const busy = async page => { await hold(page, 'save'); await page.evaluate(() => { window.HSW.studioApi.persist(); }); };
async function reloadLate(page) {
  await hold(page, 'project');
  await page.reload();
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await late(page);
}
/** Quanti file partono da qui in poi. */
function downloads(page) { const all = []; page.on('download', d => all.push(d)); return all; }

for (const include of [false, true]) {
  test(`esportare il progetto appena aperta la pagina: la domanda c’è, e il diario ${include ? 'entra solo perché lo si è scelto' : 'resta fuori se lo si toglie'}`, async ({ page }) => {
    await withDiaries(page);
    await reloadLate(page);
    const files = downloads(page);
    await exportMenu(page, 'project');
    await exportMenu(page, 'project'); // chi non vede succedere nulla ripete: la richiesta è una
    await expect(page.locator('#hswExportBtn')).toHaveAttribute('aria-busy', 'true');
    await page.waitForTimeout(300);
    expect(files).toHaveLength(0);
    await expect(page.locator('#hsAsk')).toHaveCount(0);
    await arrive(page);
    await expect(page.locator('#hsAsk')).toHaveCount(1);
    await expect(page.locator('#hswExportBtn')).not.toHaveAttribute('aria-busy', 'true');
    await expect(page.locator('#hsAsk')).toContainText('1 traccia');
    if (!include) await page.locator('#hsExpDiary').uncheck();
    const file = await download(page, () => page.locator('#hsAskOk').click());
    const m = await manifest(file.buffer);
    expect(texts(m)).toEqual(include ? ['Personale della piazza'] : []);
    expect(await where(file.buffer, 'Personale')).toEqual(include ? ['manifest.json'] : []);
    expect(Object.keys(m.project.brani)).toHaveLength(3);
    await page.waitForTimeout(300);
    expect(files).toHaveLength(1);
    expect(await stored(page)).toEqual({ [PIAZZA]: ['Personale della piazza'] }); // nel browser resta
  });
}

test('esportare durante un cambio di documento: la domanda conta le tracce di quello che si vede', async ({ page }) => {
  await withDiaries(page, { porto: true });
  // Dal benvenuto, senza diario, al porto, che ne ha due.
  await selectDocByTitle(page, BENVENUTO);
  await hold(page, 'project');
  await choose(page, PORTO, 'La sera scendeva');
  await late(page);
  await exportMenu(page, 'project');
  await arrive(page);
  await expect(page.locator('#hsAsk')).toContainText('2 tracce');
  await page.locator('#hsExpDiary').uncheck();
  let m = await manifest((await download(page, () => page.locator('#hsAskOk').click())).buffer);
  expect([m.document.title, texts(m), Object.keys(m.project.brani).length]).toEqual([PORTO + ' (esempio)', [], 4]);
  // Dal porto al benvenuto: nessuna domanda, perché il benvenuto non ha un diario.
  await hold(page, 'project');
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await late(page);
  await exportMenu(page, 'project');
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  m = await manifest((await download(page, () => arrive(page))).buffer);
  expect([m.document.title, texts(m)]).toEqual([BENVENUTO, []]);
  await expect(page.locator('#hsAsk')).toHaveCount(0);
});

test('esportare e cambiare documento prima che il progetto arrivi: nessun file, e un avviso lo dice', async ({ page }) => {
  await withDiaries(page, { porto: true });
  await selectDocByTitle(page, BENVENUTO);
  const files = downloads(page);
  await hold(page, 'project');
  await choose(page, PORTO, 'La sera scendeva');
  await late(page);
  await exportMenu(page, 'project');
  await choose(page, PIAZZA, 'Era una mattina');
  await page.locator('#hsDiaryBtn').click();
  await empty(page, 'Personale');
  await arrive(page);
  await expect(entries(page)).toHaveText(/Personale della piazza/); // l'ultimo scelto, non quello lasciato a metà
  await expect.poll(async () => (await notices(page)).filter(n => /NON esportato/.test(n))).toHaveLength(1);
  expect((await notices(page)).find(n => /NON esportato/.test(n))).toContain(PORTO);
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(files).toHaveLength(0);
});

test('raccolta chiesta prima che arrivi il progetto: la domanda sul diario c’è e vale per tutti i progetti', async ({ page }) => {
  await withDiaries(page, { porto: true });
  await reloadLate(page);
  await exportMenu(page, 'project'); // cambia idea: vale l'ultima richiesta
  await exportMenu(page, 'collection');
  await arrive(page);
  await expect(page.locator('#hsAsk')).toHaveCount(1);
  await expect(page.locator('#hsAsk')).toContainText('3 tracce');
  await expect(page.locator('#hsAsk .hs-pick-row').filter({ hasText: PIAZZA })).toContainText('3 brani');
  await page.locator('#hsExpDiary').uncheck();
  const file = await download(page, () => page.locator('#hsAskOk').click());
  const zip = await JSZip.loadAsync(file.buffer), inside = Object.keys(zip.files).filter(n => n.endsWith('.vove'));
  expect(inside).toHaveLength(3);
  for (const n of inside) expect(texts(await manifest(await zip.file(n).async('nodebuffer')))).toEqual([]);
});

test('file .vove che si sta aprendo, esportato subito: il file è completo e la domanda è sul suo diario', async ({ page }) => {
  await withDiaries(page, { porto: true });
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await exportMenu(page, 'project');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  await view(page, 'scrittura');
  await selectDocByTitle(page, PORTO);
  await openDiary(page);
  await expect(entries(page)).toHaveCount(2); // il Diario è aperto, e anche il menu, quando il documento cambia: erano del porto
  await hold(page, 'audio');
  await page.locator('#hswExportBtn').click();
  await page.locator('#hswOpenFile').setInputFiles({ name: 'piazza.vove', mimeType: 'application/zip', buffer: fs.readFileSync(file.path) });
  await expect.poll(() => held(page, 'audio')).toBeGreaterThan(0);
  await expect(editor(page)).toContainText('Era una mattina');
  await expect(page.locator('#hswExportMenu')).toHaveCount(0);
  await empty(page, 'Personale');
  await exportMenu(page, 'project');
  await release(page, 'audio');
  await projectLoaded(page);
  await expect(page.locator('#hsAsk')).toContainText('1 traccia');
  await expect(entries(page)).toHaveText(/Personale della piazza/);
  const m = await manifest((await download(page, () => page.locator('#hsAskOk').click())).buffer);
  expect([m.document.title, texts(m), Object.keys(m.project.brani).length, m.project.takes.length, m.audio.length]).toEqual([PIAZZA + ' (esempio)', ['Personale della piazza'], 3, 1, 1]);
});

test('si continua a lavorare mentre il file si prepara: riaperto, testo, brani e voci sono dello stesso momento', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'scrittura');
  const texts = async () => (await studioState(page)).brani.map(b => b.text);
  await hold(page, 'samples');
  await busy(page);
  await exportMenu(page, 'project'); // nessun diario: nessuna domanda
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await release(page, 'save');
  await expect.poll(() => held(page, 'samples')).toBeGreaterThan(0); // il file ha già il suo testo, mancano i suoni
  await quoted(page, 'in paese');
  const before = await texts();
  await clickAfter(page, 'come tante altre in paese');
  await page.keyboard.type(', e poi il mare');
  await quoted(page, 'e poi il mare');
  await view(page, 'registrazione');
  await importVoice(page, 1, 660, 1);
  const file = await download(page, () => release(page, 'samples'));
  await view(page, 'scrittura');
  await newDoc(page);
  await page.locator('#hswOpenFile').setInputFiles({ name: 'piazza.vove', mimeType: 'application/zip', buffer: file.buffer });
  await expect(editor(page)).toContainText('come tante altre in paese.');
  await projectLoaded(page);
  expect(await texts()).toEqual(before);
  const { orphans, project } = await studioState(page);
  expect([orphans, project.takes.length]).toEqual([[], 1]);
  expect((await notices(page)).filter(n => /ritrovat|Impossibile/.test(n))).toEqual([]);
});

test('una traccia salvata mentre il progetto si prepara non vi entra senza che lo si sia scelto', async ({ page }) => {
  await saving(page, 'Arriva dopo');
  await busy(page);
  await exportMenu(page, 'project');
  // Nessun diario salvato: nessuna domanda, ma si dice che quella traccia resta fuori (28/12/2026; prima il file partiva e basta).
  await expect(page.locator('#hsAsk .hs-exp-draft')).toContainText('non entra nel file');
  await expect(page.locator('#hsExpDiary')).toHaveCount(0);
  await page.locator('#hsAskOk').click();
  await release(page, 'decode');
  await expect.poll(() => stored(page)).toEqual({ [PIAZZA]: ['Arriva dopo'] });
  const m = await manifest((await download(page, () => release(page, 'save'))).buffer);
  expect([m.document.title, texts(m), m.project.takes.length]).toEqual([PIAZZA + ' (esempio)', [], 1]);
});

test('documento eliminato mentre il suo file si prepara: nessun file, e un avviso lo dice', async ({ page }) => {
  await start(page);
  const files = downloads(page);
  await busy(page);
  await exportMenu(page, 'project');
  await deleteDoc(page, PIAZZA);
  await release(page, 'save');
  await expect.poll(async () => (await notices(page)).filter(n => /NON esportato/.test(n))).toHaveLength(1);
  await page.waitForTimeout(300);
  expect(files).toHaveLength(0);
});

/**
 * Si passerà a un altro documento con la prossima lettera; oppure appena le citazioni dei brani hanno queste parole, e il
 * salvataggio aspetta ancora il suo timer. Sono momenti che si colgono solo dalla pagina.
 */
const leaving = (page, title, words) => page.evaluate(([title, words]) => {
  const go = () => {
    document.querySelector('#hswDocSel').click();
    [...document.querySelectorAll('#hswDocMenu [data-doc]')].find(b => b.textContent.includes(title)).click();
  };
  if (!words) { document.querySelector('.paper-editor-input').addEventListener('input', () => setTimeout(go), { once: true }); return; }
  const { state: S } = window.HSW.studioApi, timer = setInterval(() => {
    if (Object.values(S.project.anchors).some(a => a.q && a.q.x.includes(words))) { clearInterval(timer); go(); }
  }, 5);
}, [title, words]);
test('raccolta chiesta appena lasciati due documenti in cui si scriveva: i brani sono quelli dell’ultima lettera', async ({ page }) => {
  await start(page, { porto: true });
  await quoted(page, 'Era una mattina');
  await page.waitForTimeout(500); // nessun salvataggio in sospeso, che porterebbe con sé anche ciò che si scrive adesso
  await hold(page, 'save');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paes');
  await leaving(page, PORTO); // le citazioni non si sono ancora aggiornate
  await page.keyboard.type('e');
  await expect(editor(page)).toContainText('La sera scendeva');
  await projectLoaded(page);
  await clickAfter(page, 'La sera scendeva');
  await leaving(page, BENVENUTO, 'scendeva lenta'); // si sono aggiornate, ma non sono salvate
  await page.keyboard.type(' lenta');
  await expect(editor(page)).toContainText('Con VoceVersa');
  await projectLoaded(page);
  await exportMenu(page, 'collection');
  await page.locator('#hsAskOk').click();
  const zip = await JSZip.loadAsync((await download(page, () => release(page, 'save'))).buffer);
  const all = await Promise.all(Object.keys(zip.files).filter(n => n.endsWith('.vove')).map(async n => manifest(await zip.file(n).async('nodebuffer'))));
  const quotes = title => Object.values(all.find(m => m.document.title.startsWith(title)).project.anchors).map(a => a.q.x);
  expect(quotes(PIAZZA)).toContainEqual(expect.stringContaining('come tante altre in paese'));
  expect(quotes(PORTO)).toContainEqual(expect.stringContaining('La sera scendeva lenta'));
});

test('raccolta chiesta mentre un file .vove si sta ancora salvando: lo aspetta, e la domanda conta anche il suo diario', async ({ page }) => {
  await withDiaries(page, { porto: true });
  await selectDocByTitle(page, PORTO);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await exportMenu(page, 'project');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  await selectDocByTitle(page, PIAZZA);
  await opening(page, file.buffer, 'La sera scendeva');
  await back(page, PIAZZA, 'Era una mattina');
  await exportMenu(page, 'collection');
  await expect(page.locator('#hswExportBtn')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await release(page, 'audio');
  await expect(page.locator('#hsAsk')).toContainText('5 tracce');
  await expect(page.locator('#hsAsk .hs-pick-row').filter({ hasText: PORTO })).toHaveText([/4 brani · 1 take/, /4 brani · 1 take/]);
  await page.locator('#hsExpDiary').uncheck();
  const zip = await JSZip.loadAsync((await download(page, () => page.locator('#hsAskOk').click())).buffer);
  const all = await Promise.all(Object.keys(zip.files).filter(n => n.endsWith('.vove')).map(async n => manifest(await zip.file(n).async('nodebuffer'))));
  expect(all.map(m => [Object.keys(m.project.brani).length, m.audio.length, texts(m).length]).sort()).toEqual([[0, 0, 0], [3, 0, 0], [4, 1, 0], [4, 1, 0]]);
});

test('una traccia salvata mentre la raccolta si prepara non vi entra senza che lo si sia scelto', async ({ page }) => {
  await saving(page, 'Arriva dopo');
  await exportMenu(page, 'collection'); // nessun diario salvato: nessuna domanda
  await expect(page.locator('#hsAsk')).toBeVisible();
  await expect(page.locator('#hsExpDiary')).toHaveCount(0);
  await release(page, 'decode');
  await expect.poll(() => stored(page)).toEqual({ [PIAZZA]: ['Arriva dopo'] });
  const file = await download(page, () => page.locator('#hsAskOk').click());
  const zip = await JSZip.loadAsync(file.buffer);
  for (const n of Object.keys(zip.files).filter(x => x.endsWith('.vove'))) expect(texts(await manifest(await zip.file(n).async('nodebuffer')))).toEqual([]);
});

test('esportare l’audio prima che arrivi il progetto: niente voci né Partitura del documento di prima', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'montaggio');
  const item = key => page.locator(`#hswExportMenu [data-export="${key}"]`);
  await hold(page, 'project');
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await late(page);
  await page.locator('#hswExportBtn').click();
  for (const key of ['audio-narrazione', 'audio-voce', 'audio-master', 'score']) {
    await expect(item(key)).toHaveAttribute('aria-disabled', 'true');
    await expect(item(key)).toContainText('sta arrivando');
  }
  await expect(page.locator('#hswExportMenu')).not.toContainText('su 3');
  await page.keyboard.press('Escape');
  // Il Montaggio mostra ancora la piazza: il suo audio uscirebbe con il titolo del benvenuto.
  await page.locator('#hsExportAudio').click();
  await expect.poll(async () => (await notices(page)).filter(n => /sta arrivando/.test(n))).toHaveLength(1);
  await expect(page.locator('#hsExport')).toHaveCount(0);
  await arrive(page);
  await page.locator('#hswExportBtn').click();
  await expect(item('audio-master')).toContainText('Serve almeno un brano');
  await page.keyboard.press('Escape');
  await selectDocByTitle(page, PIAZZA);
  await page.locator('#hswExportBtn').click();
  await item('audio-master').click();
  await expect(page.locator('#hsExpTitle')).toHaveValue(PIAZZA + ' (esempio)');
});

test('audio chiesto quando un file .vove si apre: nessun file con il titolo di un documento e l’audio dell’altro', async ({ page }) => {
  await start(page, { porto: true });
  await selectDocByTitle(page, PORTO);
  await view(page, 'registrazione');
  await importVoice(page, 0, 660, 1);
  const porto = await download(page, () => exportMenu(page, 'project')), files = downloads(page);
  const open = () => page.locator('#hswOpenFile').setInputFiles({ name: 'porto.vove', mimeType: 'application/zip', buffer: porto.buffer });
  await selectDocByTitle(page, PIAZZA);
  await importVoice(page, 0, 440, 1);
  // La finestra è aperta, ma non si è ancora premuto Esporta: si chiude.
  await exportMenu(page, 'audio-voce');
  await expect(page.locator('#hsExpTitle')).toHaveValue(PIAZZA + ' (esempio)');
  await open();
  await opened(page, PORTO);
  await expect(page.locator('#hsExport')).toHaveCount(0);
  // Si sta già preparando: si ferma, e un avviso lo dice. La misura del volume finale è del documento lasciato.
  await selectDocByTitle(page, PIAZZA);
  await hold(page, 'decode');
  await view(page, 'montaggio');
  await openPanel(page, 'hsPost');
  await page.locator('#hsPostNorm').check();
  await exportMenu(page, 'audio-voce');
  await page.locator('#hsExpGo').click();
  await expect(page.locator('#hsExport')).toContainText('Misuro il volume');
  await open();
  await expect(editor(page)).toContainText('La sera scendeva');
  await projectLoaded(page);
  await release(page, 'decode');
  await expect.poll(async () => (await notices(page)).filter(n => /Esportazione non riuscita: hai lasciato/.test(n))).toHaveLength(1);
  const measured = async () => !!(await studioState(page)).project.post.normCache;
  expect(await measured()).toBe(false);
  await page.waitForTimeout(300);
  expect(files).toHaveLength(0);
  await selectDocByTitle(page, PIAZZA);
  expect(await measured()).toBe(true);
});

test('esempio che non si riesce a salvare: il documento c’è, e Diario ed esportazione non restano ad aspettare', async ({ page }) => {
  await start(page);
  await openDiary(page);
  await write(page, 'Riflessione della piazza');
  await page.locator('#hsDyClose').click();
  await newDoc(page);
  await openScore(page);
  await fullOnce(page);
  await page.locator('#hsDemo2Btn').click();
  await expect(editor(page)).toContainText('La sera scendeva');
  await page.locator('#hsDiaryBtn').click();
  await expect(page.locator('#hsDyText')).toBeVisible();
  await expect(entries(page)).toHaveCount(0);
  await write(page, 'Del porto');
  expect(await stored(page)).toEqual({ [PIAZZA]: ['Riflessione della piazza'], [PORTO]: ['Del porto'] });
});

test('file .vove che non si riesce ad aprire, quando si è già passati a un altro documento: quello non resta ad aspettare', async ({ page }) => {
  await start(page, { porto: true });
  await selectDocByTitle(page, PORTO);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  const file = await download(page, () => exportMenu(page, 'project'));
  await selectDocByTitle(page, PIAZZA);
  await hold(page, 'audio');
  await page.locator('#hswOpenFile').setInputFiles({ name: 'porto.vove', mimeType: 'application/zip', buffer: fs.readFileSync(file.path) });
  await expect(editor(page)).toContainText('La sera scendeva');
  await expect.poll(() => held(page, 'audio')).toBeGreaterThan(0);
  // Chiesto il suo file, si torna al documento che è ancora in memoria: l'attesa finisce lì, non quando il file è aperto.
  await exportMenu(page, 'project');
  await expect(page.locator('#hswExportBtn')).toHaveAttribute('aria-busy', 'true');
  await choose(page, PIAZZA, 'Era una mattina');
  await expect(page.locator('#hswExportBtn')).not.toHaveAttribute('aria-busy');
  expect((await notices(page)).filter(n => /NON esportato/.test(n))).toHaveLength(1);
  await choose(page, BENVENUTO, 'Con VoceVersa');
  await page.locator('#hsDiaryBtn').click();
  await empty(page);
  await fullOnce(page);
  await release(page, 'audio');
  await expect.poll(async () => (await notices(page)).filter(n => /NON aperto/.test(n))).toHaveLength(1);
  await expect(page.locator('#hsDyText')).toBeVisible();
  await expect(editor(page)).toContainText('Con VoceVersa');
  await write(page, 'Del benvenuto');
  expect(await stored(page)).toEqual({ [BENVENUTO]: ['Del benvenuto'] });
  await expect.poll(() => withoutDoc(page)).toEqual([]);
});
