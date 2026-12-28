// «I tuoi dati» e le copie da portare via (28/12/2026). Il pannello proponeva la copia .html e il backup .json, che contengono
// solo il testo: chi seguiva le istruzioni e poi eliminava i documenti perdeva brani, indicazioni, registrazioni e diario.
// E se la prima traccia del Diario era ancora una bozza, il progetto si esportava senza dirlo; lo stesso con un'indicazione o
// un appunto non ancora salvati. Gesti reali; ciò che c'è nei file si verifica riaprendoli in un browser vuoto.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, editor, selectDocByTitle, download, storedDocs, projectLoaded } from './helpers.mjs';
import { demoWithVoices, view, exportMenu, studioState, openBrano, openDemo } from './studio-helpers.mjs';
import { addCue, form, save, clickBefore } from './cupolotta.mjs';
import { openNotes, noteForm } from './appunti-doc.mjs';
import { gates, hold, release } from './gates.mjs';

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
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
  await expect(fresh.locator('#hswTitle, #hsAsk').first()).toBeVisible();
  if (/^raccolta/.test(file.name)) await ask(fresh).locator('#hsAskOk').click();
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
