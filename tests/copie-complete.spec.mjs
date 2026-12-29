// «I tuoi dati» e le copie da portare via (28/12/2026). Il pannello proponeva la copia .html e il backup .json, che contengono
// solo il testo: chi seguiva le istruzioni e poi eliminava i documenti perdeva brani, indicazioni, registrazioni e diario.
// E se la prima traccia del Diario era ancora una bozza, il progetto si esportava senza dirlo; lo stesso con un'indicazione o
// un appunto non ancora salvati. Gesti reali; ciò che c'è nei file si verifica riaprendoli in un browser vuoto.
// La finestra della raccolta contava le tracce, e nominava le bozze, anche dei documenti tolti dall'elenco. E una voce appena
// importata, finché la si legge e la si scrive, restava fuori dal file senza che lo si dicesse (chi registra: copie-complete-mic).
// Lo stesso un suono scelto nel Montaggio, per un'indicazione o al posto di un materiale perduto. E lo stesso l'audio, MP3 o WAV.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { openApp, newDoc, editor, selectDocByTitle, download, storedDocs, projectLoaded, recordNotices, notices, openSettings } from './helpers.mjs';
import { demoWithVoices, view, exportMenu, studioState, openBrano, openDemo, timeline, menuItem, importVoice } from './studio-helpers.mjs';
import { addCue, form, save, clickBefore } from './cupolotta.mjs';
import { openNotes, noteForm } from './appunti-doc.mjs';
import { gates, hold, release, held, reading } from './gates.mjs';
import { toneWav, readWav, toneLevel } from './audio-fixtures.mjs';
import { faint } from './contrasto.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza';
const ask = page => page.locator('#hsAsk');
const unsaved = page => page.locator('#hsDraftDlg');
const panel = page => page.locator('#hswPrivacyModal');
async function openPanel(page) {
  await page.locator('#hswPrivacyBtn').click();
  await expect(panel(page)).toHaveClass(/open/);
}
async function draft(page, text) {
  if (!await page.locator('#hsDiary').isVisible()) await page.locator('#hsDiaryBtn').click();
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill(text);
}
async function write(page, text) {
  await draft(page, text);
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry').filter({ hasText: text })).toHaveCount(1);
}
const count = async page => {
  const { project: p, brani } = await studioState(page);
  return { brani: brani.length, indicazioni: p.cues.length, registrazioni: p.takes.length, tracce: (p.diary || []).length };
};
/** Che cosa si ritrova aprendo il file in un browser vuoto. */
async function reopened(browser, file, { title = PIAZZA } = {}) {
  const ctx = await browser.newContext({ acceptDownloads: true }), fresh = await ctx.newPage();
  await recordNotices(fresh);
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
  await expect(fresh.locator('#hswTitle, #hsAsk').first()).toBeVisible();
  if (/^raccolta/.test(file.name)) {
    await ask(fresh).locator('#hsAskOk').click();
    await expect.poll(() => notices(fresh)).toContainEqual(expect.stringContaining('progetti aperti')); // uno alla volta: resta in vista l'ultimo
  }
  await expect.poll(async () => (await storedDocs(fresh)).docs.some(d => d.title.startsWith(title))).toBe(true);
  await projectLoaded(fresh);
  if (!(await fresh.locator('#hswTitle').inputValue()).startsWith(title)) await selectDocByTitle(fresh, title);
  await expect(editor(fresh)).toContainText('piazza');
  const found = await count(fresh);
  await ctx.close();
  return found;
}
const inside = async buffer => JSON.parse(await (await JSZip.loadAsync(buffer)).file('manifest.json').async('string')).project;
const diaryIn = async buffer => (await inside(buffer)).diary.map(e => e.text);
/** I progetti di una raccolta, nell'ordine: titolo → progetto, o ciò che read ne legge. */
async function collected(buffer, read = inside) {
  const zip = await JSZip.loadAsync(buffer), { projects } = JSON.parse(await zip.file('manifest.json').async('string'));
  return Object.fromEntries(await Promise.all(projects.map(async p => [p.title, await read(await zip.file(p.file).async('nodebuffer'))])));
}
const BELL = 'Campana da trovare';
/** Un'indicazione della Partitura che aspetta ancora il suo suono. */
async function bellCue(page) {
  await openBrano(page, 1);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill(BELL);
  await save(page);
}
/** La stessa, davanti al Montaggio. */
async function bellToFind(page) {
  await bellCue(page);
  await view(page, 'montaggio');
}
/** Il suono di quell'indicazione nel file di un progetto: titolo e grandezza del suo audio; null se manca. */
async function bellIn(buffer) {
  const zip = await JSZip.loadAsync(buffer), { project, samples } = JSON.parse(await zip.file('manifest.json').async('string'));
  const { sample } = project.cues.find(c => c.note === BELL) || {}, found = samples.find(s => s.id === sample);
  return found ? [found.title, (await zip.file(found.file).async('nodebuffer')).length] : null;
}
/** Sceglie un file con il comando indicato. */
async function choose(page, command, name, buffer) {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator(command).click()]);
  await chooser.setFiles({ name, mimeType: 'audio/wav', buffer });
}
/** La finestra dell'audio, ciò che dice che manca, e il pulsante Esporta che aspetta. */
const audio = page => page.locator('#hsExport');
const lacking = page => page.locator('#hsExpMaterials');
const waiting = page => page.locator('#hswExportBtn[aria-busy=true]');
/** Il WAV che esce dalla finestra dell'audio, già aperta. */
async function master(page) {
  await audio(page).locator('input[value=master]').check();
  await audio(page).locator('#hsExpCredits').uncheck();
  const { buffer } = await download(page, () => page.locator('#hsExpGo').click());
  await expect(audio(page)).toHaveCount(0);
  return readWav(buffer);
}
/** Quanto si sente una frequenza dove suona una clip. */
const level = (wav, { start, duration }, freq) => toneLevel(wav.left, wav.rate, freq, start + 0.1, start + Math.min(duration, 1) - 0.1);
/** Una nuova indicazione per la voce nel brano A, scritta e non salvata. */
async function openCue(page, note) {
  await openBrano(page, 0);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=note]').fill(note);
}
/** Il modulo di un appunto nuovo sulla parola indicata, ancora vuoto. */
async function openNote(page, word) {
  await openNotes(page);
  await clickBefore(page, word);
  await page.locator('#hsNoteMargin').click();
  await expect(noteForm(page)).toBeVisible();
}

test('«I tuoi dati»: progetto e raccolta riportano tutto in un browser vuoto; le copie del solo testo lo dicono', async ({ page, browser }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await write(page, 'Primo giorno in piazza');
  const all = await count(page);
  expect(all).toMatchObject({ brani: 3, registrazioni: 3, tracce: 1 });
  expect(all.indicazioni).toBeGreaterThan(0);

  await openPanel(page);
  await panel(page).locator('#hswProjectBtn').click();
  await expect(panel(page)).not.toHaveClass(/open/);
  await expect(ask(page)).toContainText('Esporta il progetto');
  const project = await download(page, () => ask(page).locator('#hsAskOk').click());
  expect(project.name).toMatch(/\.vove$/);
  expect(await reopened(browser, project)).toEqual(all);

  await openPanel(page);
  await panel(page).locator('#hswCollectionBtn').click();
  await expect(ask(page)).toContainText('Esporta una raccolta');
  await expect(ask(page).locator('.hs-pick-row')).toHaveCount((await storedDocs(page)).docs.length);
  const collection = await download(page, () => ask(page).locator('#hsAskOk').click());
  expect(collection.name).toMatch(/^raccolta.*\.vove$/);
  expect(await reopened(browser, collection)).toEqual(all);

  // Le altre due copie restano, dopo, e dicono che cosa non contengono: è proprio ciò che manca riaprendole.
  await openPanel(page);
  const text = panel(page).locator('#hswTextCopies');
  await expect(text).toContainText('Solo il testo');
  await expect(text).toContainText('Non contengono brani, indicazioni, appunti, registrazioni, montaggio e diario');
  for (const id of ['#hswSaveCopyBtn', '#hswBackupBtn']) {
    const file = await download(page, () => text.locator(id).click());
    expect(await reopened(browser, file), id).toEqual({ brani: 0, indicazioni: 0, registrazioni: 0, tracce: 0 });
  }
  await expect(panel(page)).toHaveClass(/open/);
  // Le opzioni principali vengono prima, anche da tastiera.
  expect(await panel(page).locator('button[id]').evaluateAll(all => all.map(b => b.id))).toEqual(['hswProjectBtn', 'hswCollectionBtn', 'hswSaveCopyBtn', 'hswBackupBtn', 'hswClearBtn']);
  await expect(panel(page).locator('section', { hasText: 'Su un altro computer' })).toContainText('.vove');
  await expect(panel(page).locator('section', { hasText: 'Su un altro computer' })).not.toContainText(/html|backup/i);
});

test('prima di eliminare si dice che cosa va perso e quale copia lo conserva; nessun’altra copia si dice completa', async ({ page }) => {
  await openApp(page);
  await openPanel(page);
  await page.locator('#hswClearBtn').click();
  await expect(page.locator('#confirmMessage')).toContainText('registrazioni');
  await expect(page.locator('#confirmMessage')).toContainText('.vove');
  await page.locator('#confirmCancel').click();
  await page.locator('#hswBrand').click(); // un documento solo, dall'elenco
  await page.locator('#docList .doc-item').first().hover();
  await page.locator('#docList .doc-item').first().locator('[data-hsw-upstream-title="Delete"]').click();
  await expect(page.locator('#confirmMessage')).toContainText('registrazioni');
  await expect(page.locator('#confirmMessage')).toContainText('.vove');
  await page.locator('#confirmCancel').click();
  await page.locator('#hswBrand').click();
  await page.locator('#hswExportBtn').click();
  const html = page.locator('#hswExportMenu [data-export=exportHtmlBtn]');
  await expect(html).toContainText('Solo il testo');
  await expect(html).not.toContainText('completa');
  await page.keyboard.press('Escape');
  await page.locator('#hswMenuBtn').click();
  await page.locator('#hswMenuSettings').click();
  await expect(page.locator('#exportAllBtn')).toContainText('soli testi');
});

test('prima traccia ancora in bozza: esportando il progetto lo si dice; si torna a salvarla, o si esporta senza', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await draft(page, 'La mia prima traccia');
  await exportMenu(page, 'project');
  await expect(ask(page)).toContainText('Esporta il progetto');
  await expect(ask(page).locator('.hs-exp-draft')).toContainText('non ancora salvata: non entra nel file');
  await expect(ask(page).locator('#hsExpDiary')).toHaveCount(0); // non c'è ancora un diario da includere
  const bare = await download(page, () => ask(page).locator('#hsAskOk').click());
  expect(await diaryIn(bare.buffer)).toEqual([]);

  // «Annulla» non esporta, e la bozza è ancora lì: salvata, entra nel file senza altri avvisi.
  let files = 0;
  page.on('download', () => files++);
  await exportMenu(page, 'project');
  await ask(page).locator('#hsAskCancel').click();
  await expect(ask(page)).toHaveCount(0);
  await expect(page.locator('#hsDyText')).toHaveValue('La mia prima traccia');
  expect(files).toBe(0);
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  await exportMenu(page, 'project');
  await expect(ask(page).locator('#hsExpDiary')).toBeChecked();
  await expect(ask(page).locator('.hs-exp-draft')).toHaveCount(0);
  const full = await download(page, () => ask(page).locator('#hsAskOk').click());
  expect(await diaryIn(full.buffer)).toEqual(['La mia prima traccia']);

  // Anche un ripensamento non salvato è una parte che non entra nel file.
  await page.locator('.hs-dy-entry').getByRole('button', { name: /ripensamento/i }).click();
  await page.locator('.hs-dy-entry textarea').fill('Oggi la penso diversamente');
  await exportMenu(page, 'project');
  await expect(ask(page).locator('.hs-exp-draft')).toBeVisible();
  await ask(page).locator('#hsAskCancel').click();
});

test('bozza in un altro documento: il progetto di questo non ne parla, la raccolta dice di quale è', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await draft(page, 'Bozza della piazza');
  await newDoc(page);
  await page.keyboard.type('Un altro testo');
  const file = await download(page, () => exportMenu(page, 'project')); // nessuna finestra
  expect(file.name).toMatch(/\.vove$/);
  await write(page, 'Traccia salvata qui');
  await exportMenu(page, 'project');
  await expect(ask(page).locator('#hsExpDiary')).toBeChecked();
  await expect(ask(page).locator('.hs-exp-draft')).toHaveCount(0);
  await ask(page).locator('#hsAskCancel').click();

  await exportMenu(page, 'collection');
  await expect(ask(page).locator('.hs-exp-draft')).toContainText(PIAZZA);
  await expect(ask(page).locator('.hs-exp-draft')).not.toContainText('Senza titolo');
  await ask(page).locator('#hsAskCancel').click();
});

test('raccolta: il conto delle tracce e l’avviso sulle bozze seguono i documenti scelti, e l’elenco non si sposta', async ({ page }) => {
  await openApp(page);
  for (const [title, entries, left] of [['Gruppo Uno', ['Prima', 'Seconda']], ['Gruppo Due', ['Terza'], 'Da finire'], ['Gruppo Tre', []]]) {
    await newDoc(page);
    await page.locator('#hswTitle').fill(title);
    await page.locator('#hswTitle').press('Enter');
    for (const text of entries) await write(page, text);
    if (left) await draft(page, left);
  }
  const row = title => ask(page).locator('.hs-pick-row', { hasText: title }).locator('input');
  const all = name => ask(page).locator('.hs-pick-tools').getByRole('button', { name }).click();
  /** Dov'è l'elenco, quando la finestra ha finito di comparire (si ingrandisce un poco). */
  const place = () => ask(page).locator('.hs-pick-list').evaluate(async list => {
    await Promise.all(list.closest('#hsAsk').getAnimations({ subtree: true }).map(a => a.finished));
    const { x, y, width, height } = list.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  });
  const box = ask(page).locator('#hsExpDiary');
  /** Che cosa dice la finestra: le tracce contate (null: del diario non parla) e il documento della bozza. */
  const says = async (entries, unsavedIn) => {
    if (entries) await expect(ask(page).locator('.hs-exp-diary')).toContainText(`Includi il diario (${entries})`);
    else await expect(box).toHaveCount(0);
    if (unsavedIn) await expect(ask(page).locator('.hs-exp-draft')).toContainText(`che non entrano nel file: «${unsavedIn}».`);
    else await expect(ask(page).locator('.hs-exp-draft')).toHaveCount(0);
  };
  await exportMenu(page, 'collection');
  await says('3 tracce', 'Gruppo Due');
  const at = await place();
  await row('Gruppo Due').uncheck();
  await says('2 tracce');
  await row('Gruppo Uno').uncheck();
  await says(null);
  await row('Gruppo Due').check();
  await says('1 traccia', 'Gruppo Due');
  await all('nessuno');
  await says(null);
  expect(await place()).toEqual(at); // chi toglie più documenti di seguito ritrova le righe dov'erano
  await all('Tutti');
  await says('3 tracce', 'Gruppo Due');
  expect(await place()).toEqual(at);

  // La casella del diario resta come la si è lasciata, anche se intanto non serviva; e da tastiera non perde il fuoco.
  await expect(box).toBeChecked();
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).not.toBeChecked();
  await expect(box).toBeFocused();
  await all('nessuno');
  await all('Tutti');
  await expect(box).not.toBeChecked();
  const bare = await collected((await download(page, () => ask(page).locator('#hsAskOk').click())).buffer);
  expect(Object.values(bare).flatMap(p => p.diary)).toEqual([]);

  // Nel file c'è ciò che la finestra ha detto.
  await exportMenu(page, 'collection');
  await row('Gruppo Due').uncheck();
  await says('2 tracce');
  const some = await collected((await download(page, () => ask(page).locator('#hsAskOk').click())).buffer);
  expect(Object.keys(some)).not.toContain('Gruppo Due');
  expect(Object.fromEntries(Object.entries(some).map(([t, p]) => [t, p.diary.length]))).toMatchObject({ 'Gruppo Uno': 2, 'Gruppo Tre': 0 });
});

test('una voce importata che si sta ancora leggendo entra nel progetto e nella raccolta: l’esportazione la aspetta', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await openDemo(page);
  let files = 0;
  page.on('download', () => files++);
  const busy = page.locator('#hswExportBtn[aria-busy=true]');
  /** Comincia a importare una voce per il brano n; la lettura del file non finisce finché non lo dice il test. */
  const bring = async (n, buffer = toneWav(440, 1)) => {
    await view(page, 'registrazione');
    await hold(page, 'decode');
    await page.locator('.hs-rec-item').nth(n).click();
    await page.locator('#hsImportAudio').setInputFiles({ name: `voce-${n}.wav`, mimeType: 'audio/wav', buffer });
    await expect.poll(() => held(page, 'decode')).toBe(1);
  };
  const takes = async buffer => (await inside(buffer)).takes.length;
  await bring(0);
  await exportMenu(page, 'project');
  await expect(busy).toBeVisible();
  expect(files).toBe(0);
  const one = await download(page, () => release(page, 'decode'));
  await expect(busy).toHaveCount(0);
  expect(await takes(one.buffer)).toBe(1);

  // La raccolta si chiede da un altro documento: l'elenco conta già la voce che si stava salvando.
  await bring(1);
  await selectDocByTitle(page, 'Benvenuto');
  await exportMenu(page, 'collection');
  await expect(busy).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await release(page, 'decode');
  await expect(ask(page).locator('.hs-pick-row', { hasText: PIAZZA })).toContainText('3 brani · 2 take');
  const both = await collected((await download(page, () => ask(page).locator('#hsAskOk').click())).buffer);
  expect(both[Object.keys(both).find(t => t.startsWith(PIAZZA))].takes).toHaveLength(2);

  // Il progetto di un documento non aspetta la voce di un altro; e se la voce non si può leggere, l'attesa finisce lo stesso.
  await selectDocByTitle(page, PIAZZA);
  await bring(2, Buffer.alloc(400, 'non è un file audio '));
  await selectDocByTitle(page, 'Benvenuto');
  await download(page, () => exportMenu(page, 'project'));
  expect(await held(page, 'decode')).toBe(1);
  await selectDocByTitle(page, PIAZZA);
  await exportMenu(page, 'project');
  await expect(busy).toBeVisible();
  const again = await download(page, () => release(page, 'decode'));
  expect(await takes(again.buffer)).toBe(2);
  await expect(busy).toHaveCount(0);
});

test('un suono scelto per un’indicazione che si sta ancora importando entra nel progetto: l’esportazione lo aspetta', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await openDemo(page);
  await bellToFind(page);
  let files = 0;
  page.on('download', () => files++);
  const busy = page.locator('#hswExportBtn[aria-busy=true]'), status = page.locator('#hsMixStatus');
  /** Comincia a importare il suono dell'indicazione; la lettura del file non finisce finché non lo dice il test. */
  const bring = async (name, buffer) => {
    await hold(page, 'decode');
    await page.locator('.hs-missing', { hasText: BELL }).click();
    await choose(page, '#hsMissImport', name, buffer);
    await expect(status).toContainText(`Importazione di «${name}»`);
    await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  };
  // Se il file non si può leggere l'attesa finisce lo stesso, e lo si dice.
  await bring('appunti.wav', Buffer.alloc(400, 'non è un file audio '));
  await exportMenu(page, 'project');
  await expect(busy).toBeVisible();
  expect(files).toBe(0);
  const without = await download(page, () => release(page, 'decode'));
  await expect(status).toContainText('Il suono resta da reperire');
  expect(await bellIn(without.buffer)).toBeNull();

  const bell = toneWav(330, 1);
  await bring('campana.wav', bell);
  await exportMenu(page, 'project');
  await expect(busy).toBeVisible();
  expect(files).toBe(1);
  const complete = await download(page, () => release(page, 'decode'));
  await expect(busy).toHaveCount(0);
  expect(await bellIn(complete.buffer)).toEqual(['campana', bell.length]);

  // Il progetto di un documento non aspetta il suono di un altro.
  await page.locator('#hsUndoMix').click();
  await bring('rintocco.wav', toneWav(440, 1));
  await selectDocByTitle(page, 'Benvenuto');
  await download(page, () => exportMenu(page, 'project'));
  expect(await held(page, 'decode')).toBeGreaterThan(0);
  await release(page, 'decode');
});

test('un materiale perduto che si sta recuperando entra nella raccolta: l’esportazione aspetta il confronto, la risposta e la lettura', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await bellToFind(page);
  // Il suono dell'indicazione mancava già da un archivio di allora: si ritrova con il file originale.
  const bell = toneWav(330, 1), OLD = 'Da un archivio';
  const zip = await JSZip.loadAsync((await download(page, () => exportMenu(page, 'project'))).buffer), m = JSON.parse(await zip.file('manifest.json').async('string'));
  m.document.title = OLD;
  m.project.missingMaterials = [{ id: 'u1', title: 'campana di ieri', category: 'effetto', duration: 1, sha256: createHash('sha256').update(bell).digest('hex'), cues: [m.project.cues.find(c => c.note === BELL).id] }];
  zip.file('manifest.json', JSON.stringify(m));
  await page.locator('#hswOpenFile').setInputFiles({ name: 'archivio.vove', mimeType: 'application/zip', buffer: await zip.generateAsync({ type: 'nodebuffer' }) });
  await expect(page.locator('#hswTitle')).toHaveValue(OLD);
  await projectLoaded(page);
  await view(page, 'montaggio');
  await page.locator('#hsTabComp').click();
  const busy = page.locator('#hswExportBtn[aria-busy=true]');
  const compare = await reading(page, () => choose(page, '#hsMissingMaterials [data-material=u1] button', 'ritrovata.wav', bell));
  await exportMenu(page, 'collection');
  await expect(busy).toBeVisible();
  await compare();
  await expect(ask(page)).toContainText('È il file di «campana di ieri»');
  await expect(busy).toBeVisible();
  await ask(page).locator('#hsAskOk').click();
  await expect(ask(page)).toContainText('Esporta una raccolta');
  await expect(busy).toHaveCount(0);
  const found = await collected((await download(page, () => ask(page).locator('#hsAskOk').click())).buffer, bellIn);
  expect(found[OLD]).toEqual(['campana di ieri', bell.length]);
});

test('l’audio aspetta il suono che si sta importando: la finestra elenca ciò che manca davvero, e nel file c’è quello nuovo', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await bellToFind(page);
  const cue = (await studioState(page)).project.cues.find(c => c.note === BELL).id;
  const bell = async () => (await timeline(page)).clips.find(c => c.cue === cue);
  /** Sceglie il file e chiede subito l'audio: la finestra si apre quando la lettura, che si era fermata, finisce. */
  const bring = async (command, name, buffer) => {
    await hold(page, 'decode');
    await choose(page, command, name, buffer);
    await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
    await page.locator('#hsExportAudio').click();
    await expect(waiting(page)).toBeVisible();
    await expect(audio(page)).toHaveCount(0);
    await release(page, 'decode');
    await expect(audio(page)).toBeVisible();
    await expect(waiting(page)).toHaveCount(0);
  };
  // Un file che non si può leggere: l'attesa finisce lo stesso, e il suono manca davvero.
  await page.locator('.hs-missing', { hasText: BELL }).click();
  await bring('#hsMissImport', 'appunti.wav', Buffer.alloc(400, 'non è un file audio '));
  await expect(lacking(page)).toContainText(`1 suono da reperire (non si sentiranno): «${BELL}»`);
  await page.keyboard.press('Escape');
  await expect(audio(page)).toHaveCount(0);

  await bring('#hsMissImport', 'campana.wav', toneWav(330, 1));
  await expect(lacking(page)).toHaveCount(0);
  const first = await master(page);
  expect(level(first, await bell(), 330)).toBeGreaterThan(0.05);

  // Un altro al suo posto: nel file restava quello di prima, e la finestra non diceva nulla.
  await menuItem(page, 'hsSoundImport');
  await bring('#hsSoundImport', 'rintocco.wav', toneWav(550, 1));
  const second = await master(page);
  expect(level(second, await bell(), 550)).toBeGreaterThan(0.05);
  expect(level(second, await bell(), 330)).toBeLessThan(0.02);
});

test('l’audio aspetta una voce che si sta importando, non quella di un altro documento; lasciato il documento, la finestra non si apre', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'scrittura');
  await newDoc(page);
  await openDemo(page);
  await view(page, 'registrazione');
  /** Comincia a importare la voce del brano n: la lettura del file si ferma. */
  const bring = async (n, buffer) => {
    await hold(page, 'decode');
    await page.locator('.hs-rec-item').nth(n).click();
    await page.locator('#hsImportAudio').setInputFiles({ name: `voce-${n}.wav`, mimeType: 'audio/wav', buffer });
    await expect.poll(() => held(page, 'decode')).toBe(1);
  };
  // La prima del documento: se non si può leggere non c'è nulla da esportare, altrimenti è nel file.
  await bring(0, Buffer.alloc(400, 'non è un file audio '));
  await exportMenu(page, 'audio-master');
  await expect(waiting(page)).toBeVisible();
  await release(page, 'decode');
  await expect.poll(() => notices(page)).toContainEqual(expect.stringContaining('Serve almeno una voce'));
  await expect(audio(page)).toHaveCount(0);
  await bring(0, toneWav(990, 1));
  await exportMenu(page, 'audio-master');
  await expect(waiting(page)).toBeVisible();
  await expect(audio(page)).toHaveCount(0);
  await release(page, 'decode');
  await expect(audio(page)).toBeVisible();
  await expect(waiting(page)).toHaveCount(0);
  const wav = await master(page), voice = (await timeline(page)).clips.find(c => c.kind === 'voce');
  expect(level(wav, voice, 990)).toBeGreaterThan(0.05);

  await bring(1, toneWav(770, 1));
  await exportMenu(page, 'audio-voce');
  await expect(waiting(page)).toBeVisible();
  await selectDocByTitle(page, 'Temporale sul porto');
  await release(page, 'decode');
  await expect(waiting(page)).toHaveCount(0);
  await expect.poll(() => notices(page)).toContainEqual(expect.stringContaining('hai lasciato il documento prima che fosse pronta'));
  await expect(audio(page)).toHaveCount(0);

  await bring(1, toneWav(550, 1));
  await selectDocByTitle(page, PIAZZA);
  await exportMenu(page, 'audio-master');
  await expect(audio(page)).toBeVisible();
  expect(await held(page, 'decode')).toBe(1);
});

test('una voce che non si riesce a salvare: prima si decide che cosa farne, poi si apre la finestra dell’audio o della raccolta', async ({ page }) => {
  await gates(page);
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      if (window.__full && this.name === 'audio') throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await page.evaluate(() => { window.__full = true; });
  for (const [key, title] of [['audio-master', 'Esporta la composizione'], ['collection', 'Esporta una raccolta']]) {
    await hold(page, 'decode');
    await page.locator('.hs-rec-item').nth(1).click();
    await page.locator('#hsImportAudio').setInputFiles({ name: 'voce.wav', mimeType: 'audio/wav', buffer: toneWav(770, 1) });
    await expect.poll(() => held(page, 'decode')).toBe(1);
    await exportMenu(page, key);
    await release(page, 'decode');
    await expect(ask(page)).toContainText('Registrazione non salvata');
    await expect(waiting(page)).toBeVisible();
    await expect(page.locator('.modal.open')).toHaveCount(1);
    await page.locator('#hsAskCancel').click();
    await expect(page.locator('.modal.open')).toContainText(title);
    await expect(waiting(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.modal.open')).toHaveCount(0);
  }
});

test('la finestra dell’audio elenca ciò che manca adesso, non all’ultima visita del Montaggio', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  await view(page, 'scrittura');
  await bellCue(page);
  await exportMenu(page, 'audio-voce');
  await expect(lacking(page)).toContainText(`1 suono da reperire (non si sentiranno): «${BELL}»`);
});

test('gli avvisi della finestra dell’audio non si coprono dove la finestra scorre', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await bellToFind(page);
  for (const track of ['voce', 'effetti', 'ambienti']) await page.locator(`[data-mute=${track}]`).click();
  await exportMenu(page, 'audio-master');
  await expect(audio(page)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 700 });
  const written = await audio(page).locator('.hs-status.warn').evaluateAll(all => all.map(notice => {
    const text = document.createRange();
    text.selectNodeContents(notice);
    const { top, bottom } = text.getBoundingClientRect();
    return { top, bottom };
  }));
  expect(written).toHaveLength(2);
  expect(written[1].top).toBeGreaterThanOrEqual(written[0].bottom);
});

test('la finestra dell’audio si legge anche nel tema scuro: formati, titolo, avvisi, errori', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await bellToFind(page);
  await page.locator('[data-mute=ambienti]').click();
  await openSettings(page);
  await page.locator('.theme-swatch.sw-hi-storia-notte').click();
  await page.keyboard.press('Escape');
  await exportMenu(page, 'audio-master');
  await expect(audio(page).locator('.hs-status.warn')).toHaveCount(2);
  expect(await faint(audio(page))).toEqual([]);
  await page.evaluate(() => { OfflineAudioContext.prototype.startRendering = () => Promise.reject(new Error('memoria esaurita (simulata)')); });
  await page.locator('#hsExpGo').click();
  await expect(page.locator('#hsExpStatus')).toHaveText('Esportazione non riuscita: memoria esaurita (simulata)');
  expect(await faint(audio(page))).toEqual([]);
});

test('chiusa la finestra dell’audio, la tastiera riparte dal pulsante che l’ha aperta; con il mouse Spazio fa ancora partire l’ascolto', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await bellToFind(page);
  const button = page.locator('#hsExportAudio'), chosen = audio(page).locator('input[type=radio]:checked');
  const tabToButton = async () => {
    await page.locator('#hsHelpBtn').focus();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
  };
  await tabToButton();
  await page.keyboard.press('Enter');
  await expect(chosen).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  // Anche a esportazione finita.
  await page.keyboard.press('Enter');
  await expect(chosen).toBeFocused();
  await page.locator('#hsExpCredits').uncheck();
  await page.locator('#hsExpGo').focus();
  await download(page, () => page.keyboard.press('Enter'));
  await expect(audio(page)).toHaveCount(0);
  await expect(button).toBeFocused();
  // Ma chi ne è uscito con Tab è già altrove, e ci resta.
  await page.keyboard.press('Enter');
  await expect(chosen).toBeFocused();
  await page.locator('#hswDocSel').focus();
  await page.keyboard.press('Escape');
  await expect(audio(page)).toHaveCount(0);
  await expect(page.locator('#hswDocSel')).toBeFocused();

  // Arrivato il suono che si aspettava, il Montaggio si ridisegna: il pulsante è un altro.
  await page.locator('.hs-missing', { hasText: BELL }).click();
  await hold(page, 'decode');
  await choose(page, '#hsMissImport', 'campana.wav', toneWav(330, 1));
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await tabToButton();
  await page.keyboard.press('Enter');
  await expect(waiting(page)).toBeVisible();
  await release(page, 'decode');
  await expect(chosen).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();

  // Dal menu.
  await page.locator('#hswExportBtn').focus();
  await page.keyboard.press('Enter');
  await page.locator('#hswExportMenu [data-export=audio-voce]').focus();
  await page.keyboard.press('Enter');
  await expect(chosen).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#hswExportBtn')).toBeFocused();

  await button.click();
  await expect(chosen).toBeFocused();
  await audio(page).getByRole('button', { name: 'Annulla' }).click();
  await page.keyboard.press(' ');
  await expect.poll(() => page.evaluate(() => !!window.HSW.studioApi.state.player)).toBe(true);
  await expect(audio(page)).toHaveCount(0);
});

test('i crediti sonori aperti da Scrittura comprendono il suono scelto dopo l’ultima visita del Montaggio', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'montaggio');
  await view(page, 'scrittura');
  await openBrano(page, 1);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('select[name=sample]').selectOption('porta-legno');
  await save(page);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('.hs-browse').click();
  await page.locator('#hsLibCredits').click();
  await expect(page.locator('#hsCredits [data-sample=porta-legno]')).toBeVisible();
});

test('indicazione non salvata: esportando il progetto si chiede; «Annulla» la lascia com’è, «Salva e continua» la porta nel file', async ({ page, browser }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  const before = await count(page);
  let files = 0;
  page.on('download', () => files++);
  await openCue(page, 'Come un segreto');
  // Dal menu Esporta e dal pannello «I tuoi dati».
  for (const run of [() => exportMenu(page, 'project'), async () => { await openPanel(page); await panel(page).locator('#hswProjectBtn').click(); }]) {
    await run();
    await expect(unsaved(page)).toContainText('«Come un segreto». Prima di esportare il progetto, vuoi salvarla o scartarla?');
    await unsaved(page).locator('#hsDraftCancel').click();
    await expect(unsaved(page)).toHaveCount(0);
    await expect(form(page).locator('input[name=note]')).toHaveValue('Come un segreto');
  }
  expect(files).toBe(0);
  expect(await count(page)).toEqual(before); // nulla si è salvato da sé
  await exportMenu(page, 'project');
  const file = await download(page, () => unsaved(page).locator('#hsDraftSave').click());
  expect((await inside(file.buffer)).cues.map(c => c.note)).toContain('Come un segreto');
  expect(await reopened(browser, file)).toEqual({ ...before, indicazioni: before.indicazioni + 1 });
  expect(await count(page)).toEqual({ ...before, indicazioni: before.indicazioni + 1 });
});

test('un’indicazione lasciata a metà e un appunto aperto: si decide di una alla volta, e nel file c’è solo ciò che si è salvato', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const before = await count(page);
  await openCue(page, 'Da ripensare');
  await openNote(page, 'botteghe'); // l'indicazione resta sospesa
  await noteForm(page).locator('textarea[name=question]').fill('Quali botteghe?');
  await exportMenu(page, 'project');
  await expect(unsaved(page)).toContainText('Da ripensare');
  await unsaved(page).locator('#hsDraftDiscard').click();
  await expect(unsaved(page)).toContainText('appunto non salvato su «botteghe». Prima di esportare il progetto');
  const file = await download(page, () => unsaved(page).locator('#hsDraftSave').click());
  const project = await inside(file.buffer);
  expect(project.notes.map(n => n.question)).toEqual(['Quali botteghe?']);
  expect(project.cues.map(c => c.note)).not.toContain('Da ripensare');
  expect(project.cues.length).toBe(before.indicazioni);
  await expect(page.locator('.hs-note')).toContainText('Quali botteghe?');
});

test('modulo aperto e ancora vuoto: si esporta senza domande, e ciò che poi ci si scrive si salva', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const before = await count(page);
  // La raccolta chiudeva il modulo in memoria e lo lasciava sullo schermo: ciò che vi si scriveva dopo andava perso.
  const run = {
    project: () => download(page, () => exportMenu(page, 'project')),
    collection: async () => { await exportMenu(page, 'collection'); await ask(page).locator('#hsAskCancel').click(); }
  };
  for (const [i, kind] of ['project', 'collection'].entries()) {
    await page.locator('#hsTabPartitura').click();
    await openBrano(page, 0);
    await addCue(page, 0);
    await run[kind]();
    await form(page).locator('select[name=type]').selectOption('interpretazione');
    await form(page).locator('input[name=note]').fill(`Indicazione dopo: ${kind}`);
    await save(page);
    await expect(form(page)).toHaveCount(0);
    expect((await studioState(page)).project.cues.map(c => c.note)).toContain(`Indicazione dopo: ${kind}`);
    await openNote(page, ['fontana', 'campanile'][i]);
    await run[kind]();
    await noteForm(page).locator('textarea[name=question]').fill(`Appunto dopo: ${kind}`);
    await noteForm(page).locator('#hsNoteSave').click();
    await expect(noteForm(page)).toHaveCount(0);
    expect((await studioState(page)).project.notes.map(n => n.question)).toContain(`Appunto dopo: ${kind}`);
  }
  expect((await count(page)).indicazioni).toBe(before.indicazioni + 2);
});

test('domanda già aperta nel modulo: salvata l’indicazione dall’esportazione, il modulo nuovo non la ripete', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await openCue(page, 'La prima');
  await page.locator('.hs-brano').nth(0).locator('[data-add-cue]').click();
  await expect(page.locator('#hsFormGuard')).toContainText('modifiche non salvate');
  await exportMenu(page, 'project');
  const file = await download(page, () => unsaved(page).locator('#hsDraftSave').click());
  expect((await inside(file.buffer)).cues.map(c => c.note)).toContain('La prima');
  await openBrano(page, 1);
  await addCue(page, 1);
  await expect(page.locator('#hsFormGuard')).toHaveCount(0);
});

test('pannello aperto prima che Studio sia pronto: nessun file incompleto, lo si dice, e poco dopo si esporta', async ({ page }) => {
  let files = 0;
  page.on('download', () => files++);
  await gates(page);
  await openApp(page);
  await hold(page, 'catalog');
  await page.reload();
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await openPanel(page);
  for (const id of ['#hswProjectBtn', '#hswCollectionBtn']) {
    await panel(page).locator(id).click();
    await expect(page.locator('.notification').last()).toContainText('non sono ancora pronte');
    await expect(panel(page)).toHaveClass(/open/);
  }
  expect(files).toBe(0);
  await release(page, 'catalog');
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const file = await download(page, () => panel(page).locator('#hswProjectBtn').click());
  expect(file.name).toMatch(/\.vove$/);
});

test.describe('Browser in inglese', () => {
  test.use({ locale: 'en-GB' });
  test('le stesse opzioni e gli stessi avvisi', async ({ page }) => {
    await openApp(page);
    await openPanel(page);
    await expect(panel(page).locator('#hswProjectBtn')).toContainText('.vove');
    await expect(panel(page).locator('#hswTextCopies')).toContainText('Text only');
    await expect(panel(page)).not.toContainText(/Solo il testo|Scarica|raccolta/);
    await panel(page).locator('#hswClearBtn').click(); // un messaggio del core, che in inglese resta il suo: qui no
    await expect(page.locator('#confirmMessage')).toContainText('recordings');
    await expect(page.locator('#confirmMessage')).toContainText('.vove');
    await page.locator('#confirmCancel').click();
    await newDoc(page);
    await page.keyboard.type('A quiet square');
    await openNote(page, 'quiet');
    await noteForm(page).locator('textarea[name=question]').fill('How quiet?');
    await exportMenu(page, 'project');
    await expect(unsaved(page)).toContainText('Save or discard it before exporting the project?');
    await unsaved(page).locator('#hsDraftSave').click();
    await draft(page, 'My first entry');
    await exportMenu(page, 'project');
    await expect(ask(page).locator('.hs-exp-draft')).toContainText('not saved yet');
  });
});
