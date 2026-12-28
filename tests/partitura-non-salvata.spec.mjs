// Una modifica alla Partitura, al Montaggio o agli Appunti che non si riesce a salvare, e poi si cambia documento (28/12/2026).
// Un avviso lo diceva; ma la modifica era solo in memoria, e se ne andava con il documento: tornando si rileggeva il progetto
// dell'archivio e non c'era più, senza che nulla lo segnalasse. Mancava anche nella raccolta esportata, e il suono che usava si
// poteva eliminare per sempre. Adesso resta finché non è salva: la si ritrova tornando, quando si riprova a salvarla, e intanto
// la barra in basso dice di quale documento è. Il disco si riempie, e ciò che tarda tarda, quando lo dice il test. Gesti reali;
// si guarda il progetto in memoria, l'archivio del browser, il file esportato e la pagina ricaricata.
// Che cosa dice la barra restando nel documento, o eliminandolo: persistence.spec.mjs.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, setContent, projectLoaded, selectDocByTitle, deleteDoc, deleteAll, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openScore, openBrano, view, importVoice, exportMenu, studioState, withoutDoc } from './studio-helpers.mjs';
import { clickAfter, dragSelect } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', FULL = 'nel browser non c\'è più spazio';
const NOTICE = `error ✕Partitura NON salvata: ${FULL}`;
/** La barra in basso: 'saved', 'saving', 'failed'. Se non è 'saved', chiudendo la pagina il browser chiede conferma. */
const bar = (page, state) => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', state);
/** La barra dice che la Partitura non è salvata, e di quale documento, se non è quello che si vede. */
async function unsaved(page, title) {
  await bar(page, 'failed');
  await expect(page.locator('#saveStatus')).toHaveAttribute('title', `Partitura e montaggio: ${FULL}.${title ? ` Documento «${title} (esempio)».` : ''} Esporta il lavoro per non perderlo.`);
}
const errors = async page => (await notices(page)).filter(n => /^(error|warning)/.test(n));

/** Due documenti con i loro brani; si vede la piazza. */
async function start(page) {
  await gates(page);
  await recordNotices(page);
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === 'projects' && window.__full) { // come Chromium: accetta la scrittura, poi la annulla con un errore senza parole
        Object.defineProperty(this.transaction, 'error', { value: new DOMException('', 'QuotaExceededError') });
        this.transaction.abort();
      }
      return request;
    };
  });
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page);
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  // Aperto un documento, Studio annota dove stanno i brani e lo salva da sé dopo 400 ms: la prova comincia dopo.
  await expect.poll(async () => !!(await read(page, PIAZZA)).project?.anchorText).toBe(true);
  await bar(page, 'saved');
}
/** Da adesso i progetti non si riescono a scrivere; con false c'è di nuovo spazio. */
const full = (page, on = true) => page.evaluate(v => { window.__full = v; }, on);

/** Il progetto di un documento com'è nell'archivio del browser, e quanti file ci sono: voci e foto (files), suoni della Biblioteca (sounds). */
const read = (page, title) => page.evaluate(t => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const x = r.result.transaction(['projects', 'audio']), { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
    const q = x.objectStore('projects').get(id), a = x.objectStore('audio').getAll();
    x.oncomplete = () => { r.result.close(); ok({ project: q.result, files: a.result.filter(f => f.kind !== 'user-sample').length, sounds: a.result.filter(f => f.kind === 'user-sample').length }); };
  };
}), title);
/** Ciò che chi lavora ha messo in un progetto. */
const work = p => p && { brani: Object.keys(p.brani).sort(), cues: p.cues.map(c => c.note), notes: p.notes.map(n => [n.ref, n.text]), takes: p.takes.map(t => t.name), chosen: Object.keys(p.selectedTakes), diary: p.diary.map(e => e.text), mix: p.mix, clips: p.freeClips.map(f => f.source) };
const shown = async page => work((await studioState(page)).project);
const stored = async (page, title) => work((await read(page, title)).project);

async function interpret(page, n, words) {
  await page.locator('.hs-brano').nth(n).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill(words);
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-cue-form')).toHaveCount(0);
}
/** Elimina un brano con ciò che contiene. */
async function remove(page, n) {
  const cards = page.locator('.hs-brano'), count = await cards.count();
  await cards.nth(n).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op="remove"]').click();
  await page.locator('#hsRemoveDlg input[value=delete]').check();
  await page.locator('#hsRemoveGo').click();
  await expect(cards).toHaveCount(count - 1);
}
/** Importa una voce per il brano A senza aspettarla. */
async function bring(page, name) {
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsImportAudio').setInputFiles({ name: name + '.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
}
const picture = async page => ({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 640; c.height = 480; c.getContext('2d').fillRect(0, 0, 640, 480);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}), 'base64') });
/** Scrive una traccia nel Diario e preme «Salva». */
async function trace(page, words, photo) {
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill(words);
  if (photo) await page.locator('#hsDyFile').setInputFiles(await picture(page));
  await page.locator('#hsDySave').click();
}
/** Come selectDocByTitle, senza aspettare il progetto. */
async function choose(page, title) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
}

test('si cambia documento e si torna: la modifica c’è ancora, e si salva da sé; intanto la barra dice di quale documento è', async ({ page }) => {
  await start(page);
  await full(page);
  await interpret(page, 0, 'Più lento');
  await unsaved(page);
  const before = await shown(page);
  expect(before.cues).toContain('Più lento');
  await selectDocByTitle(page, PORTO);
  await unsaved(page, PIAZZA);
  // C'è di nuovo spazio, e in questo documento si salva altro: la modifica dell'altro è ancora solo qui.
  await full(page, false);
  await interpret(page, 0, 'Sottovoce');
  await expect.poll(async () => (await stored(page, PORTO)).cues).toContain('Sottovoce');
  await unsaved(page, PIAZZA);
  expect((await stored(page, PIAZZA)).cues).not.toContain('Più lento');
  await selectDocByTitle(page, PIAZZA);
  await bar(page, 'saved');
  await expect(await openBrano(page, 0)).toContainText('Più lento');
  expect(await shown(page)).toEqual(before);
  expect(await stored(page, PIAZZA)).toEqual(before);
  expect(await errors(page)).toEqual([NOTICE]);
  await page.reload();
  await projectLoaded(page);
  expect(await shown(page)).toEqual(before);
});

test('tornando non c’è ancora spazio: la modifica resta, lo si dice di nuovo, e si salva con quella seguente', async ({ page }) => {
  await start(page);
  await full(page);
  await interpret(page, 0, 'Più lento');
  await unsaved(page);
  const before = await shown(page);
  await selectDocByTitle(page, PORTO);
  await selectDocByTitle(page, PIAZZA);
  await expect.poll(() => errors(page)).toEqual([NOTICE, NOTICE]);
  await unsaved(page);
  expect(await shown(page)).toEqual(before);
  // Un backup rimette i testi, non la Partitura: con gli stessi documenti la modifica resta.
  const all = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await page.locator('#importFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: all.buffer });
  await page.locator('#confirmOk').click();
  await expect.poll(() => errors(page)).toHaveLength(3);
  await projectLoaded(page);
  expect(await shown(page)).toEqual(before);
  await full(page, false);
  await interpret(page, 1, 'Sottovoce');
  await bar(page, 'saved');
  expect((await stored(page, PIAZZA)).cues).toEqual([...before.cues, 'Sottovoce']);
});

test('restano tutte: un brano eliminato, un appunto, il nome di una take, un volume, e i brani seguono le parole scritte dopo', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'scrittura');
  await bar(page, 'saved');
  await full(page);
  await remove(page, 2);
  await page.locator('#hsAside [role=tab]', { hasText: 'Appunti' }).click();
  await dragSelect(page, 'Era una', 'tante altre');
  await page.locator('#hsNoteNewBtn').click();
  await page.locator('#hsNotes textarea').first().fill('Che giorno era?');
  await page.locator('#hsNotes button', { hasText: 'Salva' }).first().click();
  await expect(page.locator('.hs-note[data-note]')).toHaveCount(1);
  await view(page, 'registrazione');
  await page.locator('.hs-take-name').fill('Quella buona');
  await page.locator('.hs-take-name').press('Tab');
  await view(page, 'montaggio');
  const volume = page.locator('.hs-track-label[data-track=ambienti] input[type=range]');
  await volume.fill('0.5');
  await volume.dispatchEvent('change');
  await view(page, 'scrittura');
  await clickAfter(page, 'Era una mattina');
  await page.keyboard.type(' limpida');
  const texts = async () => (await studioState(page)).brani.map(b => b.text);
  await expect.poll(texts).toEqual([expect.stringContaining('Era una mattina limpida come'), expect.any(String)]);
  await unsaved(page);
  const before = await shown(page), words = await texts();
  expect(before).toMatchObject({ takes: ['Quella buona'], mix: { ambienti: 0.5 } });
  expect(before.brani).toHaveLength(2);
  expect(before.notes).toHaveLength(1);
  await selectDocByTitle(page, PORTO);
  await full(page, false);
  await selectDocByTitle(page, PIAZZA);
  await bar(page, 'saved');
  expect(await shown(page)).toEqual(before);
  expect(await texts()).toEqual(words);
  expect(await stored(page, PIAZZA)).toEqual(before);
});

test('il primo lavoro su un testo non si salva: i brani si ritrovano, anche se nell’archivio quel progetto non c’è mai stato', async ({ page }) => {
  await start(page);
  await newDoc(page);
  await setContent(page, '<p>Il primo paragrafo.</p><p>E il secondo.</p>');
  await openScore(page);
  await full(page);
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(2);
  await bar(page, 'failed');
  await selectDocByTitle(page, PORTO);
  await expect(page.locator('#saveStatus')).toHaveAttribute('title', /Documento «Senza titolo»\. Esporta/);
  await full(page, false);
  expect((await read(page, 'Senza titolo')).project).toBeUndefined();
  await selectDocByTitle(page, 'Senza titolo');
  await bar(page, 'saved');
  expect((await studioState(page)).brani.map(b => b.text)).toEqual(['Il primo paragrafo.', 'E il secondo.']);
  await expect(page.locator('.hs-brano')).toHaveCount(2);
  expect((await stored(page, 'Senza titolo')).brani).toHaveLength(2);
});

test('il salvataggio non riesce quando si è già in un altro documento: l’avviso dice di quale era, e tornando la modifica c’è', async ({ page }) => {
  await start(page);
  await hold(page, 'save');
  await full(page);
  await interpret(page, 0, 'Più lento');
  const before = await shown(page);
  await selectDocByTitle(page, PORTO);
  await release(page, 'save');
  await unsaved(page, PIAZZA);
  expect(await errors(page)).toEqual([`${NOTICE}. Documento «${PIAZZA} (esempio)».`]);
  await full(page, false);
  await selectDocByTitle(page, PIAZZA);
  await bar(page, 'saved');
  expect(await shown(page)).toEqual(before);
});

test('due documenti con una modifica da salvare: la barra li dice uno alla volta, finché non sono salvi tutti e due', async ({ page }) => {
  await start(page);
  await full(page);
  await interpret(page, 0, 'Più lento');
  await unsaved(page);
  await selectDocByTitle(page, PORTO);
  await interpret(page, 0, 'Sottovoce');
  await expect.poll(() => errors(page)).toHaveLength(2);
  await full(page, false);
  await selectDocByTitle(page, PIAZZA);
  await expect.poll(async () => (await stored(page, PIAZZA)).cues).toContain('Più lento');
  await unsaved(page, PORTO);
  await selectDocByTitle(page, PORTO);
  await bar(page, 'saved');
  expect((await shown(page)).cues).toContain('Sottovoce');
  expect((await stored(page, PORTO)).cues).toContain('Sottovoce');
});

test('una take finisce quando si è già in un altro documento: con lei si salva anche la modifica', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await hold(page, 'decode');
  await bring(page, 'Voce lunga');
  await expect.poll(() => held(page, 'decode')).toBe(1);
  await view(page, 'scrittura');
  await full(page);
  await interpret(page, 0, 'Più lento');
  await unsaved(page);
  const { cues } = await shown(page);
  await selectDocByTitle(page, PORTO);
  await full(page, false);
  await release(page, 'decode');
  await bar(page, 'saved');
  expect(await stored(page, PIAZZA)).toMatchObject({ cues, takes: ['Voce lunga'] });
  await selectDocByTitle(page, PIAZZA);
  expect(await shown(page)).toMatchObject({ cues, takes: ['Voce lunga'] });
});

test('una traccia finisce quando si è già in un altro documento: con lei si salva anche la modifica', async ({ page }) => {
  await start(page);
  await full(page);
  await interpret(page, 0, 'Più lento');
  await unsaved(page);
  const { cues } = await shown(page);
  await hold(page, 'image');
  await trace(page, 'La piazza vuota.', true);
  await expect.poll(() => held(page, 'image')).toBe(1);
  await selectDocByTitle(page, PORTO);
  await full(page, false);
  await release(page, 'image');
  await expect.poll(async () => (await stored(page, PIAZZA)).diary).toEqual(['La piazza vuota.']);
  await bar(page, 'saved');
  expect((await stored(page, PIAZZA)).cues).toEqual(cues);
  expect((await read(page, PIAZZA)).files).toBe(1); // la foto
  await selectDocByTitle(page, PIAZZA);
  expect(await shown(page)).toMatchObject({ cues, diary: ['La piazza vuota.'] });
});

for (const [how, ok] of [['e riesce: ci sono la take e la modifica', true], ['e non riesce: la modifica c’è, la take si può scaricare', false]]) {
  test(`si torna nel documento mentre una sua take si sta scrivendo, ${how}`, async ({ page }) => {
    await start(page);
    await view(page, 'registrazione');
    await hold(page, 'decode');
    await bring(page, 'Voce lunga');
    await expect.poll(() => held(page, 'decode')).toBe(1);
    await view(page, 'scrittura');
    await full(page);
    await interpret(page, 0, 'Più lento');
    await unsaved(page);
    const { cues } = await shown(page);
    await selectDocByTitle(page, PORTO);
    if (ok) { // scritta, ma chi la salva non lo sa ancora
      await full(page, false);
      await hold(page, 'write');
      await release(page, 'decode');
      await expect.poll(() => held(page, 'write')).toBe(1);
      await choose(page, PIAZZA);
      await expect(page.locator('#hswTitle')).toHaveValue(new RegExp(PIAZZA));
      await release(page, 'write');
    } else {
      await release(page, 'decode');
      await expect(page.locator('#hsAsk')).toContainText('La take NON è stata salvata');
      await download(page, () => page.locator('#hsAskOk').click());
      await unsaved(page, PIAZZA);
      await full(page, false);
      await choose(page, PIAZZA);
    }
    await projectLoaded(page);
    await bar(page, 'saved');
    const takes = ok ? ['Voce lunga'] : [];
    expect(await shown(page)).toMatchObject({ cues, takes });
    expect(await stored(page, PIAZZA)).toMatchObject({ cues, takes });
    expect((await read(page, PIAZZA)).files).toBe(takes.length);
    await interpret(page, 1, 'Sottovoce'); // il salvataggio seguente non toglie nulla
    await bar(page, 'saved');
    expect(await stored(page, PIAZZA)).toMatchObject({ cues: [...cues, 'Sottovoce'], takes });
  });
}

test('nello stesso documento si salva altro, che porta con sé la modifica: non c’è più nulla da salvare, e la barra lo dice', async ({ page }) => {
  await start(page);
  const ways = [
    ['una take', async () => { await view(page, 'registrazione'); await bring(page, 'Voce'); }, { takes: ['Voce'], diary: [] }],
    ['l’eliminazione di una take', async () => {
      await view(page, 'registrazione');
      await page.locator('.hs-take button[aria-label^="Elimina la take"]').click();
      await page.locator('#confirmOk').click();
    }, { takes: [], diary: [] }],
    ['una traccia del Diario', () => trace(page, 'La piazza vuota.'), { takes: [], diary: ['La piazza vuota.'] }]
  ];
  for (const [what, save, now] of ways) await test.step(what, async () => {
    await view(page, 'scrittura');
    await full(page);
    await interpret(page, 0, `Prima di ${what}`);
    await unsaved(page);
    const { cues } = await shown(page);
    expect((await stored(page, PIAZZA)).cues).not.toEqual(cues);
    await full(page, false);
    await save();
    await expect.poll(() => stored(page, PIAZZA)).toMatchObject({ cues, ...now });
    await bar(page, 'saved');
  });
});

test('la raccolta esportata da un altro documento contiene la modifica non salvata', async ({ page }) => {
  await start(page);
  await full(page);
  await interpret(page, 0, 'Più lento');
  await remove(page, 2);
  await unsaved(page);
  const { cues, brani } = await shown(page);
  await selectDocByTitle(page, PORTO);
  await exportMenu(page, 'collection');
  await expect(page.locator('#hsAsk label', { hasText: PIAZZA })).toContainText('2 brani · 0 take');
  const { buffer } = await download(page, () => page.locator('#hsAskOk').click());
  const zip = await JSZip.loadAsync(buffer), manifest = async z => JSON.parse(await z.file('manifest.json').async('string'));
  const { file } = (await manifest(zip)).projects.find(p => p.title.startsWith(PIAZZA));
  const { project } = await manifest(await JSZip.loadAsync(await zip.file(file).async('nodebuffer')));
  expect(work(project)).toMatchObject({ cues, brani });
  await unsaved(page, PIAZZA); // nel browser è ancora da salvare
});

test('un suono tuo che usa solo la modifica non salvata: dall’altro documento non lo si elimina per sempre, e tornando c’è ancora', async ({ page }) => {
  await start(page);
  await view(page, 'montaggio');
  const item = page.locator('#hsLibrary .hs-lib-own', { hasText: 'vento' });
  await page.locator('#hsAddSound').click();
  await page.locator('#hsLibrary input[type=file]').setInputFiles({ name: 'vento.wav', mimeType: 'audio/wav', buffer: toneWav(180, 2) });
  await expect(page.locator('#hsLibStatus')).toContainText('aggiunto ai tuoi suoni');
  await full(page);
  await item.getByRole('button', { name: 'Aggiungi come effetto' }).click();
  await unsaved(page);
  const { clips } = await shown(page);
  expect(clips).toHaveLength(1);
  await selectDocByTitle(page, PORTO);
  await full(page, false);
  await page.locator('#hsAddSound').click();
  await page.locator('#hsLibrary .hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
  await item.locator('[aria-haspopup=menu]').click();
  await item.getByRole('menuitem', { name: 'Elimina dalla Biblioteca…' }).click();
  await expect(page.locator('#hsAsk')).toContainText('Questo suono è utilizzato in 1 progetto');
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await selectDocByTitle(page, PIAZZA);
  await bar(page, 'saved');
  expect((await shown(page)).clips).toEqual(clips);
  expect((await read(page, PIAZZA)).sounds).toBe(1);
});

test('un brano eliminato con la sua voce, e non lo si riesce a salvare: la voce resta finché l’eliminazione non è salva, poi se ne va', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'scrittura');
  await bar(page, 'saved');
  await full(page);
  await remove(page, 0);
  await unsaved(page);
  const before = await shown(page);
  expect(before).toMatchObject({ takes: [], chosen: [] });
  await selectDocByTitle(page, PORTO);
  await unsaved(page, PIAZZA);
  expect(await read(page, PIAZZA)).toMatchObject({ files: 1, project: { takes: [{}] } }); // nell'archivio il brano c'è ancora, con la sua voce
  await full(page, false);
  await selectDocByTitle(page, PIAZZA);
  await bar(page, 'saved');
  expect(await shown(page)).toEqual(before);
  await expect.poll(async () => (await read(page, PIAZZA)).files).toBe(0);
  expect((await studioState(page)).project.pendingAudioDelete).toEqual([]);
});

test('si eliminano tutti i documenti mentre si legge una take di uno che non si è mai salvato: nel browser non resta niente', async ({ page }) => {
  await start(page);
  await newDoc(page);
  await setContent(page, '<p>Il primo paragrafo.</p><p>E il secondo.</p>');
  await openScore(page);
  await full(page);
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(2);
  await bar(page, 'failed');
  await view(page, 'registrazione');
  await hold(page, 'decode');
  await bring(page, 'Voce lunga');
  await expect.poll(() => held(page, 'decode')).toBe(1);
  await selectDocByTitle(page, PORTO);
  await full(page, false);
  await deleteAll(page);
  await projectLoaded(page);
  await bar(page, 'saving'); // la voce si sta ancora leggendo
  await release(page, 'decode');
  await bar(page, 'saved');
  expect(await withoutDoc(page)).toEqual([]);
});
