// Le finestre di Studio (28/12/2026). Nel tema scuro il loro fondo è scuro, ma molti testi tenevano i colori dei pannelli, che
// restano chiari: nei Crediti sonori sparivano i nomi dei suoni, nella lettura del Diario i ripensamenti, e si leggeva appena
// l'avviso che le registrazioni saranno eliminate. E chiusi i Crediti, o la Biblioteca da cui si aprono, chi usa la tastiera
// ripartiva dall'inizio della pagina. (La finestra dell'audio: copie-complete.)
// Con qualcosa aperto davanti al Montaggio, i tasti agivano su ciò che sta dietro: bastava un clic su un punto vuoto della finestra,
// e Canc toglieva dalla composizione il suono scelto, senza dirlo; con un menu o le Impostazioni, anche senza quel clic.
// E con le Impostazioni aperte, Esc chiudeva prima loro, che stanno dietro, invece della finestra davanti.
import { test, expect } from '@playwright/test';
import { openApp, openSettings, editor } from './helpers.mjs';
import { demoWithVoices, view, exportMenu, openBrano } from './studio-helpers.mjs';
import { addCue, form, save } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { faint, theme } from './contrasto.mjs';

test.describe.configure({ timeout: 90_000 });

const library = page => page.locator('#hsLibrary');
const credits = page => page.locator('#hsCredits');
const ask = page => page.locator('#hsAsk');
const said = page => page.locator('#hsLibStatus');
const mine = page => library(page).locator('.hs-lib-own');
const tab = (page, name) => library(page).locator('.hs-lib-tabs button', { hasText: name });
/** La natura di un suono («Sintetico», «Importato da te»), nell'elenco, ha un colore suo: lo stesso in ogni tema. */
const NATURE = '.hs-origin';

/** Si legge tutto, nel tema chiaro e in quello scuro. */
async function readable(page, box, except) {
  for (const name of ['hi-storia', 'hi-storia-notte']) {
    await theme(page, name);
    expect(await faint(box, except), name).toEqual([]);
  }
}
async function open(page, where) {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, where);
}
/** Un suono proprio, nella Biblioteca già aperta. */
async function bring(page, name, buffer = toneWav(180, 2)) {
  await library(page).locator('input[type=file]').setInputFiles({ name, mimeType: 'audio/wav', buffer });
  await expect(said(page)).toContainText(name);
}
/** Una voce del menu ⋯ di un suono. */
async function action(item, name) {
  await item.locator('.hs-lib-more').click();
  await item.locator(`[data-action=${name}]`).click();
}
async function trace(page, text, author) {
  await page.locator('#hsDyText').fill(text);
  await page.locator('#hsDyAuthor').fill(author);
  await page.keyboard.press('Enter');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
}

test('Biblioteca: elenco, esiti, schede dei suoni e suoni tolti si leggono anche nel tema scuro', async ({ page }) => {
  await open(page, 'scrittura');
  await openBrano(page, 1);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana da trovare');
  await save(page);
  await view(page, 'montaggio');
  await page.locator('.hs-missing', { hasText: 'Campana da trovare' }).click();
  await page.locator('#hsMissLibrary').click();
  await expect(library(page).locator('.hs-lib-for')).toContainText('Campana da trovare');
  await readable(page, library(page), NATURE);
  await page.keyboard.press('Escape');

  await page.locator('#hsAddSound').click();
  await readable(page, library(page), NATURE);
  await library(page).locator('.hs-lib-search').fill('nessuno si chiama così');
  await expect(library(page)).toContainText('Nessun suono trovato');
  await readable(page, library(page), NATURE);
  await library(page).locator('.hs-lib-search').fill('');
  await bring(page, 'rotto.wav', Buffer.from('non è audio'));
  await expect(said(page)).toContainText('Impossibile importare');
  await readable(page, library(page), NATURE);
  await bring(page, 'vento.wav');
  await expect(said(page)).toContainText('aggiunto ai tuoi suoni');
  await readable(page, library(page), NATURE);

  // La scheda di un suono del catalogo sta sul fondo della finestra; quella di un suono tuo in riquadri che restano chiari.
  await action(mine(page), 'info');
  await expect(library(page)).toContainText('Ripetibile in ciclo senza stacchi');
  await readable(page, library(page));
  await page.keyboard.press('Escape');
  await tab(page, 'Tutti').click();
  await action(library(page).locator('.hs-lib-item').first(), 'info');
  await expect(library(page)).toContainText('Licenza');
  await readable(page, library(page));
  await page.keyboard.press('Escape');

  // Tolto dall'elenco, ma un progetto lo usa: si può rimettere.
  await tab(page, 'Suoni tuoi').click();
  await mine(page).locator('.btn-primary').click();
  await page.locator('#hsAddSound').click();
  await tab(page, 'Suoni tuoi').click();
  await action(mine(page), 'delete');
  await page.locator('#hsAskOk').click();
  await library(page).locator('.hs-lib-hidden summary').click();
  const again = library(page).getByRole('button', { name: 'Rimetti nella Biblioteca' });
  await readable(page, library(page));
  await again.hover();
  await readable(page, library(page));
});

test('Crediti sonori: nomi, informazioni da completare ed esiti della copia si leggono anche nel tema scuro', async ({ page }) => {
  await open(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  await bring(page, 'vento.wav');
  await mine(page).locator('.btn-primary').click();
  await page.locator('#hsTabComp').click();
  await page.locator('#hsCreditsBtn').click();
  await expect(credits(page).locator('.hs-cr-missing')).toHaveCount(3);
  await expect(page.locator('#hsCreditsMissing')).toBeVisible();
  await readable(page, credits(page));
  for (const [works, outcome] of [[true, 'Crediti copiati'], [false, 'Copia non riuscita']]) {
    await page.evaluate(works => { navigator.clipboard.writeText = async () => { if (!works) throw new Error('negato'); }; }, works);
    await page.locator('#hsCreditsCopy').click();
    await expect(page.locator('#hsCreditsStatus')).toContainText(outcome);
    await readable(page, credits(page));
  }
});

test('rimuovendo un brano o svuotando la Partitura, l’avviso che le registrazioni saranno eliminate si legge anche nel tema scuro', async ({ page }) => {
  await open(page, 'scrittura');
  await page.locator('.hs-brano-menu-btn').nth(1).click();
  await page.locator('#hsBranoMenu [data-brano-op=remove]').click();
  const remove = page.locator('#hsRemoveDlg'), clear = page.locator('#hsClearDlg');
  await remove.locator('input[value=delete]').check();
  await expect(page.locator('#hsRemoveWarn')).toContainText('verrà eliminata da questo browser');
  await readable(page, remove);
  await remove.getByRole('button', { name: 'Annulla' }).click();
  await page.locator('#hsClearScore').click();
  await page.locator('#hsClearTakes').check();
  await expect(clear).toContainText('verranno eliminate da questo browser');
  await readable(page, clear);
});

test('esportando un progetto o una raccolta con il Diario, nelle Impostazioni e nell’obiettivo si legge tutto anche nel tema scuro', async ({ page }) => {
  await open(page, 'scrittura');
  await page.locator('#hsDiaryBtn').click();
  await trace(page, 'La prima traccia', 'Leo');
  for (const [copy, text] of [['project', 'Chi apre il file potrà leggerlo'], ['collection', 'Titolo']]) {
    await exportMenu(page, copy);
    await expect(ask(page)).toContainText(text);
    await readable(page, ask(page));
    await page.locator('#hsAskCancel').click();
  }
  await openSettings(page);
  await expect(page.locator('#hsDiaryAskHint')).toBeVisible();
  await readable(page, page.locator('#settingsPanel'));
  await page.keyboard.press('Escape');
  await page.locator('.hsw-words').click();
  await page.locator('#statGoalCard').click();
  await page.locator('#goalCustomInput').fill('');
  expect(await faint(page.locator('#goalModal'))).toEqual([]); // il tema è rimasto quello scuro
});

test('lettura del Diario: autori, allegati, note a voce e ripensamenti si leggono anche nel tema scuro', async ({ page }) => {
  await open(page, 'registrazione');
  await page.locator('#hsRecord [data-diary=take]').click();
  await trace(page, 'La seconda lettura è più lenta', 'Leo');
  await page.getByRole('button', { name: 'Aggiungi un ripensamento' }).click();
  await page.locator('.hs-dy-later-form textarea').fill('Adesso preferisco la prima');
  await page.locator('.hs-dy-later-form [type=submit]').click();
  await expect(page.locator('.hs-dy-later')).toHaveCount(1);
  // Una nota a voce (registrarla davvero: diario-mic) il cui file non è in questo browser: si legge quanto dura, e che manca.
  await page.evaluate(() => { window.HSW.studioApi.state.project.diary[0].audio = { id: 'altrove', duration: 65 }; });
  await page.locator('#hsDyRead').click();
  const reader = page.locator('#hsDiaryReader');
  for (const text of ['Leo', 'La seconda lettura è più lenta', '1:05', 'La nota a voce non è in questo browser', 'Ripensamento', 'Adesso preferisco la prima']) await expect(reader).toContainText(text);
  await expect(reader.locator('.hs-dy-take')).toHaveCount(1);
  await readable(page, reader);
});

test('chiusi i Crediti sonori o la Biblioteca, la tastiera riparte da dove li si era aperti; con il mouse, o scelto un suono, Spazio fa partire l’ascolto', async ({ page }) => {
  await open(page, 'montaggio');
  const add = page.locator('#hsAddSound'), button = page.locator('#hsCreditsBtn'), copy = page.locator('#hsCreditsCopy');
  /** Su un comando con Tab, poi Invio: con la tastiera vera, non con un fuoco dato dalla pagina. */
  const press = async target => {
    await target.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    await page.keyboard.press('Enter');
  };
  /** Spazio fa partire l'ascolto; poi lo ferma. */
  const listens = async () => {
    for (const on of [true, false]) {
      await page.keyboard.press(' ');
      await expect.poll(() => page.evaluate(() => !!window.HSW.studioApi.state.player)).toBe(on);
    }
  };
  // Con il mouse.
  await page.locator('#hsTabComp').click();
  await button.click();
  await expect(copy).toBeFocused();
  await credits(page).locator('.modal-footer .btn-primary').click();
  await listens();
  await expect(credits(page)).toHaveCount(0);
  await add.click();
  await library(page).getByRole('button', { name: 'Chiudi' }).click();
  await listens();
  await expect(library(page)).toHaveCount(0);

  // Con la tastiera.
  await press(add);
  await expect(library(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library(page)).toHaveCount(0);
  await expect(add).toBeFocused();

  // Dalla Biblioteca ai Crediti: la Biblioteca intanto si è chiusa.
  await press(add);
  await press(page.locator('#hsLibCredits'));
  await expect(copy).toBeFocused();
  await expect(library(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(credits(page)).toHaveCount(0);
  await expect(add).toBeFocused();

  // Scelto un suono da aggiungere si torna a montare: Spazio non riapre la Biblioteca.
  await press(add);
  await bring(page, 'vento.wav');
  await press(mine(page).locator('.btn-primary'));
  await expect(library(page)).toHaveCount(0);
  await listens();
  await expect(library(page)).toHaveCount(0);

  // Dai Crediti alla scheda di un suono, nella Biblioteca: chiusa anche quella, si torna al pulsante dei Crediti.
  await press(button);
  await expect(copy).toBeFocused();
  await press(credits(page).getByRole('button', { name: 'Completa' }));
  await expect(page.locator('#hsInfoTitle')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(tab(page, 'Tutti')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(library(page)).toHaveCount(0);
  await expect(button).toBeFocused();

  // Dalla scheda di un'indicazione.
  await view(page, 'scrittura');
  await openBrano(page, 1);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  const browse = form(page).locator('.hs-browse');
  await press(browse);
  await expect(library(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(browse).toBeFocused();
});

// ------------------------------------------------------------------ tasti

const KEYS = ['Delete', 'Backspace', 'ArrowRight', 'Shift+ArrowLeft', 'Alt+ArrowLeft', 'Control+z', 'Control+y', ' '];
const general = id => async page => { await page.locator('#hswMenuBtn').click(); await page.locator(id).click(); };
/** Ciò che si può aprire davanti al Montaggio: come, e che cos'è. */
const WINDOWS = {
  audio: [page => page.locator('#hsExportAudio').click(), '#hsExport'],
  Biblioteca: [page => page.locator('#hsAddSound').click(), '#hsLibrary'],
  Crediti: [async page => { await page.locator('#hsTabComp').click(); await page.locator('#hsCreditsBtn').click(); }, '#hsCredits'],
  raccolta: [page => exportMenu(page, 'collection'), '#hsAsk'],
  Guida: [general('#hswMenuHelp'), '#helpModal'],
  'I tuoi dati': [general('#hswMenuData'), '#hswPrivacyModal']
};
const SETTINGS = [general('#hswMenuSettings'), '#settingsPanel'];
/** Aperta, con il fuoco dentro, come la si trova. */
async function put(page, [show, sel]) {
  await show(page);
  await expect(page.locator(`${sel}.open :focus`)).toHaveCount(1);
  return page.locator(`${sel}.open`);
}
/** Una composizione con un suono aggiunto a mano, scelto; qualcosa da annullare e da ripetere, e un testo appena scritto. */
async function composed(page) {
  await open(page, 'scrittura');
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Ancora una riga.');
  await view(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  await bring(page, 'vento.wav');
  await mine(page).locator('.btn-primary').click();
  await expect(library(page)).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await page.locator('#hsUndoMix').click();
  await expect(page.locator('#hsRedoMix')).toBeEnabled();
  // L'Annulla del browser arrivato al foglio: Chromium lo dice anche quando è nascosto, Firefox e WebKit lo cambiano.
  await page.evaluate(() => window.addEventListener('input', e => { if (/^history/.test(e.inputType)) window.__undone = true; }, true));
}
/** Ciò che sta dietro, e che un tasto potrebbe cambiare. */
const behind = page => page.evaluate(() => {
  const { view: vista, starting, project: { freeClips, edits }, montage: { selected: scelta, undo, redo, envEdit: curva } } = window.HSW.studioApi.state;
  return { vista, scelta, curva, ascolto: !!starting, suoni: JSON.stringify([freeClips, edits]), annulla: undo.length, ripeti: redo.length, testo: document.querySelector('.paper-editor-input').textContent, browser: !!window.__undone };
});
/** I tasti che hanno cambiato qualcosa là dietro, e che cosa. */
async function reach(page, keys = KEYS) {
  const out = [];
  for (const key of keys) {
    const was = await behind(page);
    await page.keyboard.press(key);
    const is = await behind(page);
    out.push(...Object.keys(was).filter(k => was[k] !== is[k]).map(k => `${key}: ${k}`));
  }
  return out;
}

test('con una finestra aperta sul Montaggio nessun tasto cambia la composizione o il testo; Esc chiude la finestra, e il suono resta scelto', async ({ page }) => {
  await composed(page);
  const before = await behind(page);
  expect(before).toMatchObject({ vista: 'montaggio', scelta: expect.any(String), annulla: 1, ripeti: 1 });
  for (const [name, what] of Object.entries(WINDOWS)) {
    const box = await put(page, what);
    expect(await reach(page, ['Control+z', 'Control+y']), `${name}, fuoco dentro`).toEqual([]);
    await box.locator('.modal-header h3').click();
    await expect(page.locator('body')).toBeFocused();
    expect(await reach(page), `${name}, dopo un clic su un punto vuoto`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(box, name).toHaveCount(0);
    expect(await behind(page), name).toEqual(before);
  }

  // Una domanda sopra la Biblioteca: Esc chiude solo quella.
  await put(page, WINDOWS.Biblioteca);
  await library(page).locator('input[type=file]').setInputFiles({ name: 'copia.wav', mimeType: 'audio/wav', buffer: toneWav(180, 2) });
  await ask(page).locator('.modal-header h3').click();
  expect(await reach(page)).toEqual([]);
  for (const box of [ask(page), library(page)]) {
    await expect(box).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
  }
  expect(await behind(page)).toEqual(before);

  // Mentre si disegna il volume nel tempo: Canc toglierebbe il punto scelto, Esc uscirebbe dalla curva.
  await page.locator('#hsTabClip').click();
  await page.locator('#hsEnvEdit').click();
  await page.locator('#hsEnvForms .hs-env-form[data-preset="entrata"]').click();
  await page.locator('.hs-clip.selected .hs-env-pt[data-i="1"]').click();
  const drawing = await behind(page);
  expect(drawing.curva).toBe(before.scelta);
  const box = await put(page, WINDOWS.audio);
  await box.locator('.modal-header h3').click();
  expect(await reach(page, ['Delete', 'ArrowDown', 'ArrowRight', 'End'])).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  expect(await behind(page)).toEqual(drawing);

  // Chiuse le finestre, i tasti sono di nuovo del Montaggio.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Delete');
  expect(await behind(page)).toMatchObject({ curva: null, suoni: '[[],{}]' });
});

test('con un menu aperto o con il fuoco nelle Impostazioni i tasti non arrivano al Montaggio; accanto alle Impostazioni si continua a montare', async ({ page }) => {
  await composed(page);
  const before = await behind(page), inside = KEYS.filter(key => key !== ' '); // Spazio sceglie la voce, o preme il pulsante
  for (const [button, sel] of [['#hswExportBtn', '#hswExportMenu'], ['#hswDocSel', '#hswDocMenu'], ['#hswMenuBtn', '#hswMenu']]) {
    await page.locator(button).click();
    await expect(page.locator(`${sel} :focus`)).toHaveCount(1);
    expect(await reach(page, inside), sel).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator(sel)).toHaveCount(0);
    expect(await behind(page), sel).toEqual(before);
  }
  // Un clic fra due voci: il menu resta aperto, il fuoco no.
  await page.locator('#hswMenuBtn').click();
  await page.locator('#hswMenu .hsw-pop-sep').first().click();
  await expect(page.locator('body')).toBeFocused();
  expect(await reach(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hswMenu')).toHaveCount(0);

  const panel = await put(page, SETTINGS);
  expect(await reach(page, inside), 'Impostazioni, fuoco dentro').toEqual([]);
  await panel.locator('.panel-header h3').click();
  expect(await reach(page), 'Impostazioni, dopo un clic su un punto vuoto').toEqual([]);
  // Le Impostazioni stanno accanto, non davanti: scelta una clip, i tasti sono suoi.
  await page.locator('.hs-clip[data-clip="v-bdemoa"]').click();
  await page.locator(`.hs-clip[data-clip="${before.scelta}"]`).click();
  expect(await reach(page, ['ArrowRight'])).toContain('ArrowRight: suoni');
  await expect(panel).toHaveCount(1);
  await panel.locator('.panel-header h3').click();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect((await behind(page)).scelta).toBe(before.scelta);
});

test('Esc chiude la Guida, le Impostazioni o «I tuoi dati» e non riporta anche in Scrittura, dal Montaggio come dalla Registrazione', async ({ page }) => {
  await open(page, 'montaggio');
  const at = () => page.evaluate(() => window.HSW.studioApi.state.view);
  for (const where of ['montaggio', 'registrazione']) {
    await view(page, where);
    for (const what of [WINDOWS.Guida, SETTINGS, WINDOWS['I tuoi dati']]) for (const out of [false, true]) {
      const box = await put(page, what);
      if (out) await box.locator('h3').first().click();
      await page.keyboard.press('Escape');
      await expect(box).toHaveCount(0);
      expect(await at()).toBe(where);
    }
    // Con niente da chiudere, sì.
    await page.keyboard.press('Escape');
    await expect.poll(at).toBe('scrittura');
  }
});

/** Ciò che si può aprire con le Impostazioni aperte: da un loro comando, o da ciò che resta visibile accanto. */
const OVER_SETTINGS = [
  ['#resetSettingsBtn', '#confirmModal'],
  ['#clearAllBtn', '#confirmModal'],
  ['#importBtn', '#confirmModal'], // la domanda compare da sola, letto il file
  ['#helpBtn', '#helpModal'],
  ['.doc-item [data-hsw-upstream-title="Delete"]', '#confirmModal'],
  ['.hsw-side-note button', '#hswPrivacyModal']
];

test('con le Impostazioni aperte, Esc chiude prima la finestra che sta davanti, e il fuoco torna al comando che l’ha aperta; poi le Impostazioni', async ({ page }) => {
  page.on('filechooser', chooser => chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from('{"docs":[]}') }));
  await openApp(page);
  await page.locator('#hswBrand').click(); // l'elenco dei documenti
  for (const [button, sel] of OVER_SETTINGS) for (const out of [false, true]) {
    const opener = page.locator(button).first(), panel = await put(page, SETTINGS), box = await put(page, [() => opener.press('Enter'), sel]);
    if (out) await box.locator('h3').first().click();
    await page.keyboard.press('Escape');
    await expect(box, button).toHaveCount(0);
    await expect(panel, button).toHaveCount(1);
    await expect(opener).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
  }

  // Una finestra sull'altra: dalla Guida, con Tab, si arriva ancora ai comandi delle Impostazioni.
  const boxes = [await put(page, SETTINGS)];
  for (const [button, sel] of [OVER_SETTINGS[3], OVER_SETTINGS[0]]) boxes.unshift(await put(page, [() => page.locator(button).press('Enter'), sel]));
  while (boxes.length) {
    for (const box of boxes) await expect(box).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(boxes.shift()).toHaveCount(0);
  }
});

test('Esc chiude una cosa per volta anche se Studio non c’è: «I tuoi dati», e non le Impostazioni che stanno accanto', async ({ page }) => {
  await page.route('**/studio/studio.js*', route => route.abort());
  await page.goto('./');
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await page.locator('#hswBrand').click();
  const panel = await put(page, SETTINGS), box = await put(page, [() => page.locator('.hsw-side-note button').click(), '#hswPrivacyModal']);
  await box.locator('h3').first().click();
  await page.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(panel).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});
