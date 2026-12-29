// Le scorciatoie che cambiano il testo sono del foglio solo quando ci si lavora (29/12/2026). La base le eseguiva da ovunque: con la Guida
// aperta, che le elenca, Ctrl+B metteva in grassetto il testo che stava dietro e vi portava il cursore, senza che si vedesse; lo stesso
// dal Diario, o scrivendo un titolo, e ciò che si scriveva dopo finiva nel foglio. Alt+2 cambiava ambiente, con la finestra ancora aperta.
// (Annulla e Ripeti: annulla-nei-campi. I tasti del Montaggio dietro una finestra: finestre. Ctrl+N con una domanda: cambio-documento.)
import { test, expect } from '@playwright/test';
import { openApp, openSettings, editor } from './helpers.mjs';
import { demoWithVoices, view, exportMenu } from './studio-helpers.mjs';
import { addCue, form } from './cupolotta.mjs';
import { openNotes, noteForm } from './appunti-doc.mjs';

test.describe.configure({ timeout: 90_000 });

const LINK = 'https://www.hi-storia.it/';
/** Cambiano il testo. La I maiuscola è quella del blocco maiuscole, Meta è ⌘ sul Mac. */
const FORMAT = ['Control+b', 'Control+I', 'Meta+u', 'Control+k', 'Control+Alt+1', 'Control+Alt+0'];
/** Il testo, e l'ambiente. */
const ALL = [...FORMAT, 'Alt+1', 'Alt+2', 'Alt+3'];
/** Sono del browser: scegliere tutto, copiare, cercare nella pagina, tornare alla grandezza normale. */
const BROWSER = ['Control+a', 'Control+c', 'Control+f', 'Control+0'];

async function open(page) {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await page.evaluate(link => {
    window.__asked = 0;
    window.prompt = () => { window.__asked++; return link; }; // l'indirizzo di un collegamento: la base lo chiede così
    window.addEventListener('keydown', e => { window.__key = e; }, true);
  }, LINK);
}
/** Una parola scelta nel foglio: è lì che la formattazione si vedrebbe. */
async function pick(page, n = 0) {
  await editor(page).locator('p').nth(n).dblclick({ position: { x: 12, y: 10 } });
  await expect.poll(() => page.evaluate(() => String(getSelection()))).toMatch(/^\p{L}+/u);
}
/** Ciò che una scorciatoia potrebbe cambiare. */
const state = page => page.evaluate(() => {
  const { core, studioApi: { state: S } } = window.HSW;
  return {
    testo: core.editorEl.innerHTML, 'cursore nel foglio': core.editorEl.contains(document.activeElement), 'indirizzi chiesti': window.__asked,
    ambiente: S.view, davanti: [...document.querySelectorAll('.modal.open, .hsw-pop')].map(n => n.id).join()
  };
});
/** Le scorciatoie che hanno cambiato qualcosa, e che cosa; o che sono arrivate al browser, che ne farebbe cose sue. */
async function reach(page, keys) {
  const out = [];
  for (const key of keys) {
    const was = await state(page);
    await page.keyboard.press(key);
    const is = await state(page);
    out.push(...Object.keys(was).filter(k => was[k] !== is[k]).map(k => `${key}: ${k}`));
    if (!await page.evaluate(() => window.__key.defaultPrevented)) out.push(`${key}: al browser`);
  }
  return out;
}

const general = id => async page => { await page.locator('#hswMenuBtn').click(); await page.locator(id).click(); };
/** La Biblioteca si apre da un'indicazione non ancora salvata: la prima volta la si comincia. */
const browse = async page => {
  if (!await form(page).count()) { await addCue(page, 0); await form(page).locator('select[name=type]').selectOption('effetto'); }
  await form(page).locator('.hs-browse').click();
};
const WINDOWS = {
  Guida: [general('#hswMenuHelp'), '#helpModal'],
  'I tuoi dati': [general('#hswMenuData'), '#hswPrivacyModal'],
  obiettivo: [async page => { await page.locator('.hsw-words').click(); await page.locator('#statGoalCard').click(); }, '#goalModal'],
  tabella: [page => page.locator('#fmtTable').click(), '#tableModal'],
  raccolta: [page => exportMenu(page, 'collection'), '#hsAsk'],
  audio: [page => exportMenu(page, 'audio-voce'), '#hsExport'],
  Biblioteca: [browse, '#hsLibrary'],
  Crediti: [async page => { await browse(page); await page.locator('#hsLibCredits').click(); }, '#hsCredits']
};

test('con una finestra o un menu aperto grassetto, collegamenti, titoli e Alt+1, 2, 3 non cambiano il testo e l’ambiente che stanno dietro', async ({ page }) => {
  await open(page);
  for (const [name, [show, sel]] of Object.entries(WINDOWS)) {
    await pick(page);
    await show(page);
    const box = page.locator(`${sel}.open`);
    await box.locator('button:visible').first().focus();
    const before = await state(page);
    expect(await reach(page, ALL), `${name}, fuoco dentro`).toEqual([]);
    await box.locator('.modal-header h3').click();
    await expect(page.locator('body')).toBeFocused();
    expect(await reach(page, ALL), `${name}, dopo un clic su un punto vuoto`).toEqual([]);
    expect(await reach(page, BROWSER), name).toEqual(BROWSER.map(key => `${key}: al browser`));
    expect(await state(page), name).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(box, name).toHaveCount(0);
  }
  for (const [button, sel] of [['#hswExportBtn', '#hswExportMenu'], ['#hswDocSel', '#hswDocMenu'], ['#hswMenuBtn', '#hswMenu']]) {
    await pick(page);
    await page.locator(button).click();
    await expect(page.locator(`${sel} :focus`)).toHaveCount(1);
    expect(await reach(page, ALL), sel).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator(sel)).toHaveCount(0);
  }
});

test('in un campo, nel Diario, nelle Impostazioni e negli altri ambienti grassetto, collegamenti e titoli non toccano il foglio, e il cursore resta dov’è', async ({ page }) => {
  await open(page);
  /** Ciò che si scrive dopo la scorciatoia resta nel campo. */
  const writes = async (name, field) => {
    await field.click();
    expect(await reach(page, FORMAT), name).toEqual([]);
    const { testo } = await state(page);
    await page.keyboard.press('End');
    await page.keyboard.type('7');
    await expect(field, name).toHaveValue(/7$/);
    await expect(field, name).toBeFocused();
    expect((await state(page)).testo, name).toBe(testo);
  };
  await writes('titolo', page.locator('#hswTitle'));
  await addCue(page, 0);
  await writes('nota di un’indicazione', form(page).locator('input[name=note]'));
  await form(page).locator('select[name=type]').focus();
  expect(await reach(page, FORMAT), 'tipo di un’indicazione').toEqual([]);
  await page.keyboard.press('Escape');
  await openNotes(page);
  await pick(page);
  await page.locator('#hsNoteNewBtn').click();
  await writes('domanda di un appunto', noteForm(page).locator('textarea[name=question]'));
  await page.keyboard.press('Escape');

  await page.locator('#hsDiaryBtn').click();
  await writes('Diario', page.locator('#hsDyText'));
  await page.locator('#hsDyTitle').click();
  expect(await reach(page, FORMAT), 'Diario, fuori dai campi').toEqual([]);
  await page.locator('#hsDyText').fill('');
  await page.keyboard.press('Escape');

  await openSettings(page);
  await writes('obiettivo di parole', page.locator('#goalInput'));
  await page.locator('#settingsPanel .panel-header h3').click();
  expect(await reach(page, FORMAT), 'Impostazioni, dopo un clic su un punto vuoto').toEqual([]);
  await page.keyboard.press('Escape');

  for (const where of ['registrazione', 'montaggio']) {
    await pick(page);
    await view(page, where);
    expect(await reach(page, FORMAT), where).toEqual([]);
    await view(page, 'scrittura');
  }
});

test('dal foglio, dalla pagina, dai pulsanti e accanto alle Impostazioni le scorciatoie valgono come sempre', async ({ page }) => {
  await open(page);
  const title = await editor(page).locator('h1').count();
  for (const [n, at] of [
    () => {}, () => page.evaluate(() => document.activeElement.blur()), () => page.locator('#hsScoreBtn').focus()
  ].entries()) {
    await pick(page, n);
    await at();
    for (const key of FORMAT.slice(0, 4)) await page.keyboard.press(key);
    for (const tag of ['b, strong', 'i, em', 'u', `a[href="${LINK}"]`]) await expect(editor(page).locator('p').nth(n).locator(tag), tag).toHaveCount(1);
    await expect(editor(page)).toBeFocused();
    await at();
    await page.keyboard.press('Control+Alt+1');
    await expect(editor(page).locator('h1')).toHaveCount(title + 1);
    await page.keyboard.press('Control+Alt+0');
    await expect(editor(page).locator('h1')).toHaveCount(title);
  }

  await openSettings(page); // stanno accanto, non davanti
  await pick(page, 1);
  await page.keyboard.press('Control+b');
  await expect(editor(page).locator('p').nth(1).locator('b, strong')).toHaveCount(0);
  await page.locator('#hswTitle').click(); // si cambia ambiente anche da un campo
  for (const [key, where] of [['Alt+3', 'montaggio'], ['Alt+2', 'registrazione'], ['Alt+1', 'scrittura']]) {
    await page.keyboard.press(key);
    await expect.poll(async () => (await state(page)).ambiente).toBe(where);
  }
});
