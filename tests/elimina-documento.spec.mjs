// Eliminare il documento aperto quando ne restano altri (26/12/2026). Il core ne mostra subito un altro, ma
// senza annunciarlo: Studio restava sul progetto di quello eliminato, e «Annulla» ne riscriveva il testo
// dentro quello comparso. Si guarda che cosa si vede, dove finisce ciò che si scrive e si registra, e che cosa
// resta nell'archivio del browser: le voci sono spesso di studenti, su computer condivisi. Gesti reali; il
// modello si legge solo per verificare. Con il microfono: elimina-documento-mic.spec.mjs.
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, deleteDoc, deleteAll, currentStored, storedDocs, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openScore, view, importVoice, exportMenu, withoutDoc, studioState } from './studio-helpers.mjs';
import { clickAfter, addCue, form } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', BENVENUTO = 'Benvenuto in VoceVersa';
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const nothingLeft = page => expect.poll(() => withoutDoc(page)).toEqual([]);
const cards = page => page.locator('.hs-brano');
/** Avvisi di qualcosa che non va, o di una registrazione salvata: non se ne deve vedere nessuno, neanche per un attimo. */
const alarms = async page => (await notices(page)).filter(n => /^(warning|error)|registrazione/.test(n));

/** Aperta la piazza (3 brani); eliminandola compare il porto (4 brani); in fondo all'elenco il benvenuto. */
async function start(page) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page); // gli esempi si aprono da un documento vuoto
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await expect(cards(page)).toHaveCount(3);
  await saved(page);
}
/** Il foglio e la Partitura sono quelli del porto. */
async function portoOpen(page) {
  await expect(editor(page)).toContainText('La sera scendeva');
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).first()).toContainText('La sera scendeva');
}
/** Il testo coperto da ogni brano e da ogni indicazione, con le lettere che lo precedono. */
async function covered(page) {
  await projectLoaded(page);
  return page.evaluate(() => {
    const { state: S, resolve } = window.HSW.studioApi;
    resolve();
    const t = S.resolved.text;
    return { orphans: S.resolved.orphans, at: Object.fromEntries(Object.entries(S.project.anchors).map(([id, a]) => [id, `${a.kind ? t.slice(Math.max(0, a.s - 6), a.s) : ''}|${t.slice(a.s, a.e)}`])) };
  });
}

test('compare un altro documento: Partitura, Registrazione e Montaggio sono i suoi', async ({ page }) => {
  await start(page);
  await deleteDoc(page, PIAZZA);
  await portoOpen(page);
  await expect(page.locator('#hswTitle')).toHaveValue(/Temporale sul porto/);
  await expect(page.locator('#hswDocSel')).toContainText(PORTO);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(4);
  await expect(page.locator('#hsRecord')).toContainText('La sera scendeva');
  await view(page, 'montaggio');
  expect(await page.evaluate(() => window.HSW.studioApi.state.timeline.clips.filter(c => c.track === 'voce').length)).toBe(4);
  await expect(page.locator('#hsMix')).not.toContainText('Era una mattina');
  await nothingLeft(page);
});

test('chi scrive in un brano del documento comparso lo ritrova quando torna', async ({ page }) => {
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  const before = await covered(page);
  await newDoc(page);
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await deleteDoc(page, PIAZZA);
  await clickAfter(page, 'La sera scendeva');
  await page.keyboard.type(' piano');
  await saved(page);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PORTO);
  await expect(editor(page)).toContainText('La sera scendeva piano sul porto');
  const written = Object.fromEntries(Object.entries(before.at).map(([id, t]) => [id, t.replace('La sera scendeva', 'La sera scendeva piano')]));
  expect(await covered(page)).toEqual({ orphans: [], at: written });
  await expect(cards(page)).toHaveCount(4);
  expect(await alarms(page)).toEqual([]); // nessun «brano non ritrovato»
});

test('Annulla e Ripeti non riportano il testo del documento eliminato in quello comparso', async ({ page }) => {
  await start(page);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await page.keyboard.press('Control+z'); // anche Ripeti avrebbe qualcosa da riportare
  await deleteDoc(page, PIAZZA);
  const text = await editor(page).innerText();
  expect(text).toMatch(/^La sera scendeva sul porto\./);
  await clickAfter(page, 'La sera scendeva');
  for (const key of ['z', 'y']) { await page.keyboard.press('Control+' + key); expect(await editor(page).innerText()).toBe(text); }
  // Annulla vale per ciò che si scrive qui, e si ferma al testo dell'eliminazione.
  await page.keyboard.type(' già');
  await expect(editor(page)).toContainText('La sera scendeva già sul porto');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Control+z');
  await page.locator('#undoBtn').click();
  expect(await editor(page).innerText()).toBe(text);
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+y');
  await expect(editor(page)).toContainText('La sera scendeva già sul porto');
  expect((await currentStored(page)).content).toContain('La sera scendeva già sul porto');
  expect((await covered(page)).orphans).toEqual([]);
});

test('una voce importata dopo l’eliminazione resta nel documento comparso, anche ricaricando', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1); // la voce del documento che si elimina deve sparire con lui
  await deleteDoc(page, PIAZZA);
  await nothingLeft(page);
  await expect(page.locator('.hs-rec-item')).toHaveCount(4);
  await importVoice(page, 1, 660, 1);
  await saved(page);
  await page.reload();
  const { project, brani } = await studioState(page);
  expect(project.takes.map(t => t.brano)).toEqual([brani[1].id]);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-rec-item').nth(1)).toContainText('✓');
  await nothingLeft(page);
});

for (const last of [false, true]) {
  test(`salvataggi ancora in coda: il progetto eliminato non torna nel browser${last ? ' (ultimo documento)' : ''}`, async ({ page }) => {
    await start(page);
    if (last) for (const t of [PORTO, BENVENUTO]) await deleteDoc(page, t);
    await hold(page, 'save');
    await clickAfter(page, 'come tante altre');
    await page.keyboard.type(' in paese');
    await expect.poll(() => held(page, 'save')).toBe(1);
    await deleteDoc(page, PIAZZA);
    await nothingLeft(page);
    await release(page, 'save');
    await saved(page);
    expect(await withoutDoc(page)).toEqual([]);
    expect(await alarms(page)).toEqual([]); // «Partitura NON salvata»
    await projectLoaded(page);
    if (last) await openScore(page); // il documento vuoto appena creato ha il pannello chiuso
    await expect(cards(page)).toHaveCount(last ? 0 : 4);
    if (last) await expect(editor(page)).toHaveText('');
    await page.reload();
    await projectLoaded(page);
    await nothingLeft(page);
  });
}

test('primo salvataggio di un progetto ancora in coda: eliminando tutti i documenti non arriva più nel browser', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await newDoc(page);
  await editor(page).click();
  await page.keyboard.type('Un testo nuovo.');
  await openScore(page);
  await hold(page, 'save');
  await page.locator('#hsMarkAllBtn').click();
  await expect(cards(page)).toHaveCount(1);
  await expect.poll(() => held(page, 'save')).toBe(1);
  await deleteAll(page);
  await projectLoaded(page);
  await release(page, 'save');
  await saved(page);
  expect(await withoutDoc(page)).toEqual([]);
  expect(await alarms(page)).toEqual([]);
});

for (const [moment, what] of [['in lettura', 'decode'], ['appena scritta', 'audio']]) {
  test(`voce importata ancora ${moment} quando si elimina: se ne va con il documento, senza avvisi`, async ({ page }) => {
    await start(page);
    await view(page, 'registrazione');
    await hold(page, what);
    await page.locator('.hs-rec-item').first().click();
    await page.locator('#hsImportAudio').setInputFiles({ name: 'voce.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
    await expect.poll(() => held(page, what)).toBe(1);
    await deleteDoc(page, PIAZZA);
    await projectLoaded(page);
    await release(page, what);
    await page.waitForTimeout(600); // misura del volume e scrittura, se ci fossero
    await saved(page);
    expect(await withoutDoc(page)).toEqual([]);
    expect((await studioState(page)).project.takes).toEqual([]);
    expect(await page.locator('#hsRecord').innerText()).not.toMatch(/salvata|salvataggio|eliminato/i);
    expect(await alarms(page)).toEqual([]);
  });
}

for (const all of [false, true]) {
  test(`voce di un documento già lasciato, ancora in lettura: ${all ? 'eliminando tutti i documenti' : 'eliminandolo dall’elenco'} non resta nel browser`, async ({ page }) => {
    await start(page);
    await view(page, 'registrazione');
    await hold(page, 'decode');
    await page.locator('.hs-rec-item').first().click();
    await page.locator('#hsImportAudio').setInputFiles({ name: 'voce.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
    await expect.poll(() => held(page, 'decode')).toBe(1);
    await selectDocByTitle(page, PORTO);
    if (all) await deleteAll(page); else await deleteDoc(page, PIAZZA);
    await projectLoaded(page);
    await nothingLeft(page);
    await release(page, 'decode');
    await page.waitForTimeout(600); // misura del volume e scrittura, se ci fossero
    await saved(page);
    expect(await withoutDoc(page)).toEqual([]);
    expect(await alarms(page)).toEqual([]);
    if (!all) await expect(page.locator('.hs-rec-item')).toHaveCount(4);
  });
}

test('traccia del diario ancora da salvare quando si elimina: nulla nel browser, nulla nel diario che compare', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await hold(page, 'decode'); // il diario legge la voce per disegnarne l'onda, e il salvataggio l'aspetta
  await page.locator('[data-diary=take]').click();
  await expect(page.locator('.hs-dy-composer .hs-dy-take')).toHaveCount(1);
  await page.locator('#hsDyText').fill('Più lenta della prima');
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDySave')).toContainText('Salvo');
  await deleteDoc(page, PIAZZA);
  await projectLoaded(page);
  await release(page, 'decode');
  await page.waitForTimeout(300);
  await saved(page);
  expect(await withoutDoc(page)).toEqual([]);
  expect(await alarms(page)).toEqual([]);
  expect(await page.locator('#hsDyMsg').innerText()).toBe('');
  await expect(page.locator('.hs-dy-entry')).toHaveCount(0);
  await expect(page.locator('#hsDiary')).not.toContainText('Più lenta della prima');
});

test('modulo della Partitura non salvato: se ne va con il documento e non fa più domande', async ({ page }) => {
  await start(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campane lontane');
  await form(page).locator('input[name=hs-position][value=punto]').check();
  await page.locator('#hsPickBtn').click(); // si sta anche scegliendo il punto sul foglio
  await expect(page.locator('.hs-pick.active')).toBeVisible();
  // Il progetto del documento comparso tarda, e intanto se ne sceglie un altro.
  await hold(page, 'project');
  await deleteDoc(page, PIAZZA);
  await expect(editor(page)).toContainText('La sera scendeva');
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: BENVENUTO }).click();
  await expect(page.locator('#hsAsk, #hsFormGuard, #hsPending')).toHaveCount(0);
  await expect(editor(page)).toContainText('Con VoceVersa');
  await release(page, 'project');
  await projectLoaded(page);
  await expect(form(page)).toHaveCount(0);
  await selectDocByTitle(page, PORTO);
  await portoOpen(page);
  await expect(page.locator('.hs-pick.active')).toHaveCount(0);
  await clickAfter(page, 'La sera scendeva');
  await page.keyboard.type(' piano');
  await expect(cards(page).first()).toContainText('La sera scendeva piano');
  await saved(page);
  await nothingLeft(page);
});

for (const [where, play] of [['registrazione', '#hsPlayLast'], ['montaggio', '#hsPlayBtn']]) {
  test(`durante l’ascolto, da ${where}: il suono si ferma e la vista passa al documento comparso`, async ({ page }) => {
    await start(page);
    await view(page, 'registrazione');
    await importVoice(page, 0, 440, 20);
    if (where === 'montaggio') await view(page, where);
    const sounds = () => page.evaluate(() => { const S = window.HSW.studioApi.state; return !!S.player || !!(S.takeAudio && !S.takeAudio.el.paused); });
    await page.locator(play).click();
    await expect.poll(sounds).toBe(true);
    await deleteDoc(page, PIAZZA);
    await projectLoaded(page);
    expect(await sounds()).toBe(false);
    await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', where);
    if (where === 'registrazione') await expect(page.locator('.hs-rec-item')).toHaveCount(4);
    else await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.timeline.clips.filter(c => c.track === 'voce').length)).toBe(4);
    await view(page, 'scrittura');
    await portoOpen(page);
    await nothingLeft(page);
  });
}

test('un documento non aperto: nulla si ricarica, restano il modulo, l’ascolto delle modifiche e Annulla', async ({ page }) => {
  await start(page);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' ora');
  await addCue(page, 0);
  await form(page).locator('input[name=note]').fill('Da finire');
  await page.evaluate(() => { window.__opened = 0; window.__project = window.HSW.studioApi.state.project; document.addEventListener('hsw:doc', () => { window.__opened++; }); });
  await deleteDoc(page, PORTO);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => [window.__opened, window.__project === window.HSW.studioApi.state.project])).toEqual([0, true]);
  await expect(form(page).locator('input[name=note]')).toHaveValue('Da finire');
  await nothingLeft(page);
  await clickAfter(page, 'come tante altre ora');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
  await expect(editor(page)).toContainText('come tante altre. Le botteghe');
  expect((await covered(page)).orphans).toEqual([]);
});

test('eliminare mentre Studio si carica: progetto e voci non restano nel browser', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await view(page, 'scrittura');
  await saved(page);
  await hold(page, 'catalog');
  await page.reload();
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await expect.poll(() => held(page, 'catalog')).toBeGreaterThan(0);
  await deleteDoc(page, PIAZZA);
  await release(page, 'catalog');
  await projectLoaded(page);
  await openScore(page);
  await portoOpen(page);
  await nothingLeft(page);
});

test('file .vove eliminato mentre si apre: non ne resta nulla e il documento comparso ha il suo progetto', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  const file = await download(page, () => exportMenu(page, 'project'));
  await view(page, 'scrittura');
  await deleteDoc(page, PIAZZA);
  await portoOpen(page);
  await hold(page, 'audio');
  await page.locator('#hswOpenFile').setInputFiles({ name: 'piazza.vove', mimeType: 'application/zip', buffer: fs.readFileSync(file.path) });
  await expect.poll(() => held(page, 'audio')).toBeGreaterThan(0);
  await expect(editor(page)).toContainText('Era una mattina');
  await deleteDoc(page, PIAZZA);
  await release(page, 'audio');
  await expect(page.locator('.notification.error')).toContainText('il documento è stato eliminato');
  await portoOpen(page);
  await nothingLeft(page);
  expect((await storedDocs(page)).docs.map(d => d.title)).toEqual([PORTO + ' (esempio)', BENVENUTO]);
});

test('un documento eliminato e riportato da un backup si salva di nuovo', async ({ page }) => {
  await start(page);
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await deleteDoc(page, PIAZZA);
  await portoOpen(page);
  await page.locator('#importFile').setInputFiles(backup.path); // stesso identificativo di quello eliminato
  await page.locator('#confirmOk').click();
  await selectDocByTitle(page, PORTO);
  await selectDocByTitle(page, PIAZZA);
  await openScore(page);
  await expect(cards(page)).toHaveCount(0); // un backup riporta i testi, non i progetti
  await page.locator('#hsMarkAllBtn').click();
  await expect(cards(page)).toHaveCount(3);
  await saved(page);
  await page.reload();
  await projectLoaded(page);
  await expect(cards(page)).toHaveCount(3);
});
