// Annulla e Ripeti (Ctrl+Z, Ctrl+Y) fuori dal foglio (28/12/2026). La base li dava al testo del foglio da ovunque: chi si correggeva
// nel Diario, nella nota di un'indicazione o nel titolo toglieva l'ultima cosa scritta nel foglio, anche quando non si vede, e il
// campo restava com'era. Ora nel campo annulla il browser, e finito ciò che vi si è scritto non passa ad altro: né al foglio né,
// cambiato documento, dal titolo di prima a quello nuovo.
import { test, expect } from '@playwright/test';
import { openApp, openSettings, editor } from './helpers.mjs';
import { demoWithVoices, view, exportMenu, takeItem } from './studio-helpers.mjs';
import { addCue, form, save } from './cupolotta.mjs';
import { openNotes, noteForm } from './appunti-doc.mjs';

test.describe.configure({ timeout: 90_000 });

/** Nel foglio qualcosa da annullare e da ripetere, e un'indicazione appena aggiunta. */
async function open(page) {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Ancora una riga.');
  await page.keyboard.press('Control+z');
  await expect(editor(page)).toContainText(/Ancora una riga$/);
  await addCue(page, 0);
  await save(page);
  await expect(form(page)).toHaveCount(0);
  // L'Annulla del browser arrivato dove non c'è il cursore. Chromium lo dice anche del foglio nascosto; Firefox e WebKit lo cambiano.
  await page.evaluate(() => {
    window.__elsewhere = [];
    window.addEventListener('input', e => { if (/^history/.test(e.inputType) && e.target !== document.activeElement) window.__elsewhere.push(e.target.id || e.target.className); }, true);
  });
}
/** Ciò che Annulla e Ripeti potrebbero cambiare senza dirlo. */
const behind = page => page.evaluate(() => {
  const { core, studioApi: { state: { ops, montage } } } = window.HSW;
  return { testo: core.editorEl.textContent, passo: core.docs.historyIndex, partitura: [ops.undo.length, ops.redo.length], montaggio: [montage.undo.length, montage.redo.length], altrove: window.__elsewhere };
});
/** Più volte di quante ne servano: è quando nel campo non c'è più nulla da annullare che il browser passerebbe ad altro. */
async function press(page, name, key, before) {
  for (let i = 0; i < 5; i++) await page.keyboard.press(key);
  expect(await behind(page), `${name}, ${key}`).toMatchObject(before);
}

/** Nel campo Annulla e Ripeti correggono ciò che vi si è scritto; il cursore resta lì, e nient'altro cambia. */
async function corrects(page, name, field) {
  const before = await behind(page), value = await field.inputValue();
  await field.click();
  for (const key of ['Control+z', 'Control+y']) await press(page, name, key, before); // ancora com'era
  await expect(field, name).toHaveValue(value);
  await page.keyboard.press('End');
  await page.keyboard.type('77');
  const written = await field.inputValue();
  expect(written, name).not.toBe(value);
  for (const [key, now] of [['Control+z', value], ['Control+y', written], ['Control+z', value]]) {
    await press(page, name, key, before);
    await expect(field, `${name}, ${key}`).toHaveValue(now);
  }
  await expect(field, name).toBeFocused();
}
/** Dove non si scrive, Annulla e Ripeti non cambiano nulla. */
async function nothing(page, name, at, before) {
  before ||= await behind(page);
  if (at) await at.focus();
  for (const key of ['Control+z', 'Control+Shift+Z', 'Control+y']) await press(page, name, key, before);
}
const diary = async page => { await page.locator('#hsDiaryBtn').click(); return page.locator('#hsDyText'); };

test('in Scrittura, in un campo Annulla e Ripeti correggono il campo e non toccano il foglio; negli elenchi e nelle caselle non fanno nulla', async ({ page }) => {
  await open(page);
  await corrects(page, 'titolo del documento', page.locator('#hswTitle'));
  await corrects(page, 'numero di pagina', page.locator('#pageJumpInput'));

  await addCue(page, 1);
  await corrects(page, 'nota di un’indicazione', form(page).locator('input[name=note]'));
  await nothing(page, 'tipo di un’indicazione', form(page).locator('select[name=type]'));
  await nothing(page, 'posizione di un’indicazione', form(page).locator('input[type=radio]:checked').first());
  await page.keyboard.press('Escape');
  await expect(form(page)).toHaveCount(0);

  await openNotes(page);
  await page.locator('#hsNoteNewBtn').click();
  await corrects(page, 'domanda di un appunto', noteForm(page).locator('textarea[name=question]'));
  await page.keyboard.press('Escape');
  await expect(noteForm(page)).toHaveCount(0);

  await corrects(page, 'Diario', await diary(page));
  await page.locator('#hsDyTitle').click();
  await nothing(page, 'Diario, fuori dai campi');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsDiary')).toBeHidden();
});

test('con una finestra, un menu o le Impostazioni aperte in Scrittura Annulla e Ripeti non cambiano ciò che sta dietro', async ({ page }) => {
  await open(page);
  await exportMenu(page, 'audio-voce');
  await expect(page.locator('#hsExport :focus')).toHaveCount(1); // si apre, poi porta il fuoco sul suo primo controllo
  await corrects(page, 'titolo dell’audio', page.locator('#hsExpTitle'));
  await nothing(page, 'casella della finestra', page.locator('#hsExport input[type=checkbox]').first());
  await page.locator('#hsExport .modal-header h3').click();
  await nothing(page, 'finestra, dopo un clic su un punto vuoto');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsExport')).toHaveCount(0);

  await page.locator('#hswMenuBtn').click();
  await expect(page.locator('#hswMenu :focus')).toHaveCount(1);
  await nothing(page, 'menu');
  await page.keyboard.press('Escape');

  await openSettings(page);
  await corrects(page, 'obiettivo di parole', page.locator('#goalInput'));
  await page.locator('#settingsPanel .panel-header h3').click();
  await nothing(page, 'Impostazioni, dopo un clic su un punto vuoto');
});

test('nella Registrazione e nel Montaggio Annulla e Ripeti non cambiano il testo che non si vede; nei campi correggono il campo', async ({ page }) => {
  await open(page);
  await view(page, 'registrazione');
  await nothing(page, 'Registrazione');
  await nothing(page, 'casella della Registrazione', page.locator('#hsCountdown'));
  await (await takeItem(page.locator('.hs-take').first(), 'Rename')).click();
  await corrects(page, 'nome di una voce', page.locator('#hsTakeField'));

  await view(page, 'montaggio');
  await page.locator('.hs-clip[data-clip^="c-"]').first().click({ position: { x: 12, y: 10 } });
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsUndoMix')).toBeEnabled();
  await corrects(page, 'inizio di una clip', page.locator('#hsInspStart'));
  const { montaggio, ...sheet } = await behind(page);
  for (const at of ['#hsInspGain', '#hsInspMute']) await nothing(page, at, page.locator(at), sheet);
  await page.locator('#hsAddSound').click();
  await corrects(page, 'ricerca nella Biblioteca', page.locator('.hs-lib-search'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsLibrary')).toHaveCount(0);
  await corrects(page, 'Diario, dal Montaggio', await diary(page));
  await page.keyboard.press('Escape');

  // Fuori dai campi è ancora del montaggio.
  await page.locator('#hsUndoMix').focus();
  await page.keyboard.press('Control+z');
  expect(await behind(page)).toEqual({ ...sheet, montaggio: [montaggio[0] - 1, montaggio[1] + 1] });
});

test('cambiato documento con il cursore nel titolo, il campo è del documento nuovo: Annulla e ciò che si scrive non gli danno il titolo di prima', async ({ page }) => {
  await open(page);
  const title = page.locator('#hswTitle');
  /** Il titolo nel campo e nel documento, con il cursore ancora lì. */
  const shows = async (value, name = value || 'Senza titolo') => {
    await expect(title).toHaveValue(value);
    await expect(title).toBeFocused();
    expect(await page.evaluate(() => window.HSW.core.docs.current.title)).toBe(name);
  };
  await title.click();
  await page.keyboard.press('End');
  const before = await title.inputValue();
  await page.keyboard.type(' 77');
  const first = `${before} 77`;
  // Uscire dal campo e tornarci non gli fa dimenticare ciò che si è scritto.
  await page.locator('#hsScoreBtn').focus();
  await title.focus();
  for (const [key, now] of [['Control+z', before], ['Control+y', first]]) {
    for (let i = 0; i < 5; i++) await page.keyboard.press(key);
    await shows(now);
  }

  for (const [change, given] of [
    [() => page.keyboard.press('Control+n'), ''],
    [() => page.locator('#hswOpenFile').setInputFiles({ name: 'Appunti di storia.txt', mimeType: 'text/plain', buffer: Buffer.from('Prima riga') }), 'Appunti di storia']
  ]) {
    await change();
    await shows(given);
    for (const key of ['Control+z', 'Control+y']) for (let i = 0; i < 5; i++) { await page.keyboard.press(key); await shows(given); }
    await page.keyboard.press('End');
    await page.keyboard.type('Bis');
    await shows(given + 'Bis');
  }
  expect(await page.evaluate(() => window.HSW.core.docs.docs.map(d => d.title))).toEqual(expect.arrayContaining([first, 'Bis', 'Appunti di storiaBis']));
});

test('in Scrittura, dal foglio, dalla pagina e dai pulsanti, Annulla e Ripeti sono ancora della Partitura e del testo', async ({ page }) => {
  await open(page);
  const { passo } = await behind(page);
  for (const at of [() => editor(page).click(), () => page.evaluate(() => document.activeElement.blur()), () => page.locator('#hsScoreBtn').focus()]) {
    await at();
    for (const [key, now] of [
      ['Control+z', { partitura: [0, 1], passo }],
      ['Control+z', { partitura: [0, 1], passo: passo - 1 }],
      ['Control+y', { partitura: [0, 1], passo }],
      ['Control+y', { partitura: [1, 0], passo }]
    ]) {
      await page.keyboard.press(key);
      expect(await behind(page), key).toMatchObject(now);
    }
  }
  // E così l'Annulla del menu del browser, che non passa dai tasti: nel foglio toglie ciò che vi si è appena scritto, altrove no.
  const cdp = await page.context().newCDPSession(page), menu = () => cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'F20', commands: ['undo'] });
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('.');
  await expect(editor(page)).toContainText(/riga\.$/);
  await page.evaluate(() => new Promise(done => setTimeout(done))); // dopo un clic il foglio riprende il fuoco con un timer: sul computer carico, tardi
  await page.locator('#hswTitle').focus();
  await menu();
  await expect(page.locator('#hswTitle')).toBeFocused();
  await expect(editor(page)).toContainText(/riga\.$/);
  await editor(page).click();
  await menu();
  await expect(editor(page)).toContainText(/riga$/);
});
