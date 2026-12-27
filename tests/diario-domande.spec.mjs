// Diario, schede con domande. Spente: nel cassetto e negli ambienti non ce n'è traccia. Accese
// (Impostazioni → Diario): ogni soggetto ha la sua scheda a passi, sempre diversa dal foglio
// libero; gli inviti compaiono nel loro momento e si possono ignorare per sempre.
import { test, expect } from '@playwright/test';
import { openApp, track, openSettings, press, projectLoaded } from './helpers.mjs';
import { openDemo, view, importVoice, studioState, timeline } from './studio-helpers.mjs';
import { torre, addNote, openNotes } from './appunti-doc.mjs';
import { dragSelect } from './cupolotta.mjs';

const diary = page => page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.state.project.diary)));
/** Accende o spegne le schede dove lo farebbe una persona. */
async function sheets(page, on) {
  await openSettings(page);
  await expect(page.locator('#hsDiaryAsk')).toBeChecked({ checked: !on });
  await page.locator('#hsDiaryAsk + .switch-slider').click();
  await expect(page.locator('#hsDiaryAsk')).toBeChecked({ checked: on });
  await page.locator('#closeSettingsBtn').click();
}
const sheet = page => page.locator('.hs-dy-composer .hs-dy-sheet');
const step = (page, key) => page.locator(`.hs-dy-composer .hs-dy-step[data-step="${key}"]`);
const mode = (page, m) => page.locator(`.hs-dy-mode [data-mode=${m}]`);
/** La scheda aperta è quella giusta, e passando a «Libero» diventa un altro modulo: un foglio, senza domande. */
async function expectSheet(page, title, questions) {
  await expect(sheet(page).locator('h3')).toHaveText(title);
  await expect(page.locator('.hs-dy-step-q')).toHaveText(questions);
  await expect(page.locator('#hsDyText')).toHaveCount(0);
  await expect(mode(page, 'domande')).toHaveAttribute('aria-pressed', 'true');
  await mode(page, 'libero').click();
  await expect(page.locator('#hsDyText')).toBeVisible();
  await expect(page.locator('.hs-dy-composer :is(.hs-dy-sheet, .hs-dy-step)')).toHaveCount(0);
  await mode(page, 'domande').click();
  await expect(sheet(page).locator('h3')).toHaveText(title);
}
/** Nel cassetto non c'è nulla delle domande. */
async function expectNoQuestions(page) {
  await expect(page.locator('#hsDyText')).toBeVisible();
  await expect(page.locator(':is(.hs-dy-mode, .hs-dy-sheet, .hs-dy-step, .hs-dy-from, .hs-dy-invite)')).toHaveCount(0);
  await expect(page.locator('#hsDiary')).not.toContainText(/con domande|scheda/i);
}
const close = async page => { const c = page.locator('#hsDyCancel'); if (await c.count()) await c.click(); await page.locator('#hsDyClose').click(); };

test('schede spente: nessuna traccia, né nel cassetto né accanto ad appunti, take e voci', async ({ page }) => {
  await torre(page);
  await page.locator('#hsDiaryBtn').click();
  await expectNoQuestions(page);
  await page.locator('#hsDyClose').click();
  await openNotes(page);
  await addNote(page, { word: 'embrici', question: 'Che cosa sono?', status: 'verificato', answer: 'Tegole piatte.' });
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
  await expect(page.locator('[data-diary=appunto]')).toHaveText('Annota nel diario');
  await page.locator('[data-diary=appunto]').click();
  await expect(page.locator('.hs-dy-composer .hs-dy-att')).toContainText('Tegole piatte.');
  await expectNoQuestions(page);
  await close(page);
});

test('schede spente in Registrazione: due take e tutte le voci non chiedono nulla', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await importVoice(page, 0, 480, 1);
  await expect(page.locator('[data-diary=take]')).toHaveText('Annota nel diario');
  await page.locator('[data-diary=take]').click();
  await expect(page.locator('.hs-dy-composer .hs-dy-take')).toHaveCount(2);
  await expectNoQuestions(page);
  await close(page);
  await importVoice(page, 1, 520, 1);
  await importVoice(page, 2, 600, 1);
  await expect(page.locator('[data-diary=racconto]')).toHaveText('Annota nel diario');
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
});

test('accese, in Scrittura: ogni soggetto ha la sua scheda, mai uguale al foglio libero', async ({ page }) => {
  const t = track(page);
  await torre(page);
  await sheets(page, true);
  await page.locator('#hsDiaryBtn').click();
  const work = ['Che cosa hai provato o deciso?', 'Perché così, e non in un altro modo?', 'Qual è il prossimo passo?'];
  await expectSheet(page, 'A che punto è il lavoro', work);
  // Si può partire da ciò che si ha davanti: la scheda generica, mai toccata, lascia il posto.
  await expect(page.locator('#hsDyFrom')).toBeHidden();
  await dragSelect(page, 'Nel 1703', 'campanile');
  await page.locator('#hsDyFrom button', { hasText: 'testo selezionato' }).click();
  await expect(sheet(page)).toHaveCount(1);
  await expect(step(page, 'senso').locator('textarea')).toBeFocused();
  await expect(sheet(page).locator('blockquote')).toHaveText('Nel 1703 un terremoto fece crollare il campanile');
  await expectSheet(page, 'Un punto del testo', ['Che cosa vuoi far capire con queste parole?', 'Che cosa non ti convince ancora?']);
  await sheet(page).locator('.hs-dy-sheet-head .hs-mini').click();
  await expect(sheet(page).locator('h3')).toHaveText('A che punto è il lavoro');
  await page.locator('#hsDyClose').click();
  await openNotes(page);
  await addNote(page, { word: 'stadera', question: 'Che cos’è?', status: 'verificare' });
  await expect(page.locator('.hs-note.expanded .hs-dy-invite')).toHaveCount(0); // ancora un dubbio: nessun invito, ma la scheda c'è
  await expect(page.locator('.hs-note.expanded [data-diary=appunto]')).toHaveText('Domande per il diario');
  await page.locator('.hs-note.expanded [data-diary=appunto]').click();
  await expectSheet(page, 'Appunto da verificare', ['Perché hai segnato proprio queste parole?', 'Che cosa devi ancora capire, e dove cercherai?']);
  await close(page);
  expect(await diary(page)).toEqual([]); // guardare le schede non scrive nulla
  expect(t.errors).toEqual([]);
});

test('accese, in Registrazione e Montaggio: una lettura, due a confronto, il racconto, la composizione', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await expect(page.locator('[data-diary=take]')).toHaveText('Domande per il diario');
  await page.locator('[data-diary=take]').click();
  await expectSheet(page, 'Una lettura', ['Che cosa volevi far sentire?', 'Riascoltando, che cosa si sente davvero?', 'Che cosa proveresti a cambiare?']);
  await close(page);
  await importVoice(page, 0, 480, 1);
  await page.locator('[data-diary=take]', { hasText: 'Confronta due letture' }).click();
  await expectSheet(page, 'Due letture a confronto', ['Quale ti sembra riuscita meglio, prima di riascoltare?', 'Dove senti la differenza? Ascolta e lascia un segno sull’onda.', 'Quale usi, e che cosa fa capire?']);
  await close(page);
  await importVoice(page, 1, 520, 1);
  await importVoice(page, 2, 600, 1);
  await page.locator('.hs-dy-invite button', { hasText: 'Rispondi nel diario' }).click();
  await expectSheet(page, 'Il racconto a voce', ['Quale brano è cambiato di più, letto ad alta voce?', 'Quale lettura rifaresti, e come?']);
  await close(page);
  await view(page, 'montaggio');
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyFrom button', { hasText: 'racconto intero' }).click();
  await expectSheet(page, 'La composizione', ['Che cosa capisce chi non ha letto il testo?', 'Che cosa aggiungono suoni e pause?', 'Che cosa toglieresti?']);
});

test('appunto verificato: la domanda dell’invito è il primo passo della scheda, le risposte restano risposte', async ({ page }) => {
  await torre(page);
  await sheets(page, true);
  await openNotes(page);
  await addNote(page, { word: 'stadera', question: 'Che cos’è?', status: 'verificare' });
  await page.locator('.hs-note.expanded [data-note-op=edit]').click();
  await page.locator('.hs-note-form input[name=hs-note-status][value=verificato]').check();
  await page.locator('.hs-note-form textarea[name=answer]').fill('Una bilancia a un braccio.');
  await page.locator('#hsNoteSave').click();
  const invite = page.locator('.hs-note.expanded .hs-dy-invite');
  await expect(invite).toContainText('Che cosa pensavi prima di controllare?');
  await invite.locator('button', { hasText: 'Rispondi nel diario' }).click();
  await expect(step(page, 'prima').locator('textarea')).toBeFocused();
  await expect(sheet(page).locator('h3')).toBeInViewport(); // si legge dall'inizio
  await expect(sheet(page).locator('.hs-dy-sheet-facts')).toContainText('Una bilancia a un braccio.');
  await expectSheet(page, 'Appunto verificato', ['Che cosa pensavi prima di controllare?', 'Che cosa ti ha convinto?', 'Adesso come leggeresti queste parole?']);
  // Si risponde a ciò che si vuole, nell'ordine che si vuole: la traccia segue la scheda.
  await step(page, 'lettura').locator('textarea').fill('Più piano.');
  await step(page, 'prima').locator('textarea').fill('Pensavo a uno stadio.');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toContainText('Pensavo a uno stadio.');
  const [e] = await diary(page);
  expect(e.text).toBe('');
  expect(e.attachments).toHaveLength(1);
  expect(e.attachments[0].answers).toEqual([
    { key: 'prima', q: 'Che cosa pensavi prima di controllare?', a: 'Pensavo a uno stadio.' },
    { key: 'lettura', q: 'Adesso come leggeresti queste parole?', a: 'Più piano.' }]);
});

test('confronto fra due letture: scelta a memoria, punto segnato, take da usare', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 3, 'prima.wav');
  await importVoice(page, 1, 520, 4, 'seconda.wav');
  await page.locator('[data-diary=take]').click();
  await step(page, 'scelta').locator('button', { hasText: 'seconda' }).click();
  // Segnare un punto si può solo ascoltando quella take.
  const second = step(page, 'ascolto').locator('.hs-dy-take').nth(1);
  await expect(second.locator('.hs-dy-mark')).toBeDisabled();
  await second.locator('.hs-dy-play').click();
  await expect(second.locator('.hs-dy-mark')).toBeEnabled();
  await page.waitForTimeout(500);
  await second.locator('.hs-dy-mark').click();
  await expect(second.locator('.hs-dy-tick')).toHaveCount(1);
  // «Quale usi» cambia davvero la take del montaggio.
  await expect(step(page, 'perche').locator('button', { hasText: 'prima' })).toHaveAttribute('aria-pressed', 'true');
  await step(page, 'perche').locator('button', { hasText: 'seconda' }).click();
  await expect(step(page, 'perche').locator('button', { hasText: 'seconda' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hs-dy-composer .hs-dy-take').nth(1)).toHaveClass(/chosen/);
  await step(page, 'perche').locator('textarea').fill('Si sente la paura.');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const s = await studioState(page), [a] = s.project.diary[0].attachments, two = a.facts.takes[1];
  expect(s.project.selectedTakes[a.refs.brano]).toBe(two.id);
  expect(two.chosen).toBe(true);
  expect(two.marks).toHaveLength(1);
  expect(two.marks[0]).toBeGreaterThan(0);
  expect(a.answers).toEqual([
    { key: 'scelta', q: 'Quale ti sembra riuscita meglio, prima di riascoltare?', a: 'seconda', ref: two.id },
    { key: 'perche', q: 'Quale usi, e che cosa fa capire?', a: 'Si sente la paura.' }]);
});

test('confronto con una take eliminata dopo: resta come ricordo, ma non si può mettere nel montaggio', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'prima.wav');
  await importVoice(page, 0, 520, 2, 'seconda.wav');
  await page.locator('[data-diary=take]').click();
  await step(page, 'scelta').locator('button', { hasText: 'prima' }).click();
  await page.locator('#hsDyClose').click();
  await page.locator('.hs-take').first().getByRole('button', { name: 'Elimina la take' }).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(1);
  await page.locator('#hsDiaryBtn').click();

  const use = step(page, 'perche').locator('.use button'), chosen = async () => { const { project } = await studioState(page); return [project.takes.length, project.takes[0].id === project.selectedTakes[project.takes[0].brano]]; };
  await expect(use).toHaveText(['prima · eliminata dopo', 'seconda']);
  await expect(use.first()).toBeDisabled();
  await expect(use.last()).toHaveAttribute('aria-pressed', 'true');
  await press(page, use.first());
  expect(await chosen()).toEqual([1, true]);
  // Neanche se la scelta arriva da altrove: del brano si usa solo una sua take.
  await page.evaluate(async () => { const { state: S } = window.HSW.studioApi; (await import(new URL('custom/studio/record.js', document.baseURI).href)).chooseTake(S.project.takes[0].brano, 'eliminata'); });
  expect(await chosen()).toEqual([1, true]);
  // Il ricordo resta com'era: la scelta fatta a memoria, che si può ancora cambiare, e tutte e due le onde.
  await expect(step(page, 'scelta').locator('button', { hasText: 'prima' })).toHaveAttribute('aria-pressed', 'true');
  await step(page, 'scelta').locator('button', { hasText: 'seconda' }).click();
  await step(page, 'scelta').locator('button', { hasText: 'prima' }).click();
  await expect(step(page, 'ascolto').locator('.hs-dy-take')).toHaveCount(2);
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry .hs-dy-take')).toHaveCount(2);
  const [{ attachments: [a] }] = await diary(page), { takes } = a.facts;
  expect(takes.map(t => [t.name, t.wave.length > 0])).toEqual([['prima', true], ['seconda', true]]);
  expect(a.answers).toEqual([{ key: 'scelta', q: 'Quale ti sembra riuscita meglio, prima di riascoltare?', a: 'prima', ref: takes[0].id }]);
  await page.reload();
  await projectLoaded(page);
  expect(await chosen()).toEqual([1, true]);
  const voice = (await timeline(page)).clips.find(c => c.kind === 'voce');
  expect([!!voice.source, voice.duration]).toEqual([true, 2]);
});

test('confronto con una delle due take eliminata: se ne può aggiungere un’altra, e ciò che si era segnato resta', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  for (const [i, name] of ['prima', 'seconda', 'terza'].entries()) await importVoice(page, 0, 440 + 80 * i, 1, name + '.wav');
  await page.locator('[data-diary=take]').click();
  const names = step(page, 'ascolto').locator('.hs-dy-take-name');
  await expect(names).toHaveText([/prima/, /terza/]); // quella in uso e la più recente
  await step(page, 'scelta').locator('button', { hasText: 'prima' }).click();
  await page.locator('#hsDyClose').click();
  await page.locator('.hs-take').first().getByRole('button', { name: 'Elimina la take' }).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('.hs-dy-composer').getByRole('group', { name: 'Take da tenere nella traccia' }).getByRole('button', { name: 'seconda' }).click();
  await expect(names).toHaveText([/prima.*eliminata dopo/, /seconda/, /terza/]);
  await expect(step(page, 'scelta').locator('button', { hasText: 'prima · eliminata dopo' })).toHaveAttribute('aria-pressed', 'true');
});

test('confronto con le take passate a un altro brano: lo dice, e non le mette nel montaggio di uno che non c’è più', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 1, 'prima.wav');
  await importVoice(page, 1, 520, 2, 'seconda.wav');
  await page.locator('[data-diary=take]').click();
  await step(page, 'perche').locator('textarea').fill('Si sente la paura.');
  await page.locator('#hsDyClose').click();
  await view(page, 'scrittura');
  await page.locator('.hs-brano').nth(1).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=merge-prev]').click();
  await expect(page.locator('.hs-brano')).toHaveCount(2);
  await page.locator('#hsDiaryBtn').click();
  const use = step(page, 'perche').locator('.use button');
  await expect(use).toHaveText(['prima · ora in un altro brano', 'seconda · ora in un altro brano']);
  await expect(use.first()).toBeDisabled();
  await expect(step(page, 'ascolto').locator('.hs-dy-play')).toHaveCount(2); // si riascoltano ancora
  await expect(step(page, 'perche').locator('textarea')).toHaveValue('Si sente la paura.');
});

test('dalla scheda al foglio e ritorno: le risposte diventano testo, poi tornano al loro posto', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await page.locator('#hsDiaryBtn').click();
  await step(page, 'poi').locator('textarea').fill('Registrare B.');
  await step(page, 'fatto').locator('textarea').fill('Tre prove.');
  await mode(page, 'libero').click();
  await expect(page.locator('#hsDyText')).toHaveValue(/Che cosa hai provato o deciso\?\nTre prove\./);
  await expect(page.locator('#hsDyText')).toHaveValue(/Qual è il prossimo passo\?\nRegistrare B\./);
  await mode(page, 'domande').click();
  await expect(step(page, 'fatto').locator('textarea')).toHaveValue('Tre prove.');
  await expect(step(page, 'poi').locator('textarea')).toHaveValue('Registrare B.');
  await expect(page.locator('#hsDyText')).toHaveCount(0);
  // Se il testo è stato cambiato resta testo: nulla si riscrive da sé.
  await mode(page, 'libero').click();
  await page.locator('#hsDyText').fill('Tre prove, e basta.');
  await mode(page, 'domande').click();
  await expect(page.locator('#hsDyText')).toHaveValue('Tre prove, e basta.');
  await expect(step(page, 'fatto').locator('textarea')).toHaveValue('');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  const [e] = await diary(page);
  expect(e.text).toBe('Tre prove, e basta.');
  expect(e.attachments).toBeUndefined(); // la scheda del lavoro senza risposte non lascia nulla
});

test('la scheda del lavoro si salva solo con una risposta; togliere una scheda porta le risposte nel testo', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDyMsg')).toContainText('Rispondi ad almeno una domanda');
  expect(await diary(page)).toEqual([]);
  await step(page, 'poi').locator('textarea').fill('Registrare B.');
  await step(page, 'fatto').locator('textarea').fill('Tre prove.');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toContainText('A che punto è il lavoro');
  const [e] = await diary(page);
  expect(e.attachments).toEqual([{ kind: 'lavoro', refs: {}, facts: {}, answers: [
    { key: 'fatto', q: 'Che cosa hai provato o deciso?', a: 'Tre prove.' }, { key: 'poi', q: 'Qual è il prossimo passo?', a: 'Registrare B.' }] }]);
  await page.locator('#hsDyClose').click();
  await view(page, 'registrazione');
  for (let i = 0; i < 3; i++) await importVoice(page, i, 440 + i * 80, 1);
  await page.locator('.hs-dy-invite button', { hasText: 'Rispondi nel diario' }).click();
  await step(page, 'cambiato').locator('textarea').fill('Il secondo.');
  await sheet(page).locator('.hs-dy-sheet-head .hs-mini').click();
  await expect(page.locator('#hsDyText')).toHaveValue('Quale brano è cambiato di più, letto ad alta voce?\nIl secondo.');
});

test('l’interruttore: resta dopo aver ricaricato, spento a metà non perde nulla, il ripristino lo spegne', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await openSettings(page);
  await page.locator('#hsDiaryAsk').focus();
  await page.keyboard.press('Space'); // anche da tastiera
  await expect(page.locator('#hsDiaryAsk')).toBeChecked();
  await page.locator('#closeSettingsBtn').click();
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await page.locator('#hsDiaryBtn').click();
  await step(page, 'fatto').locator('textarea').fill('Tre prove.');
  await page.locator('#hsDySave').click();
  await page.locator('#hsDyNew').click();
  await step(page, 'fatto').locator('textarea').fill('A metà.');
  await sheets(page, false);
  await expect(page.locator(':is(.hs-dy-mode, .hs-dy-sheet)')).toHaveCount(0);
  await expect(page.locator('#hsDyText')).toHaveValue('Che cosa hai provato o deciso?\nA metà.');
  await expect(page.locator('.hs-dy-entry')).toContainText('Tre prove.'); // le tracce salvate restano intere
  await page.locator('#hsDyText').fill('');
  await page.locator('#hsDyCancel').click();
  // Correggere a schede spente una traccia che ne aveva una: solo la domanda a cui si era risposto.
  await page.locator('.hs-dy-entry button', { hasText: 'Correggi' }).click();
  await expect(page.locator('.hs-dy-step-q')).toHaveText(['Che cosa hai provato o deciso?']);
  await step(page, 'fatto').locator('textarea').fill('Quattro prove.');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toContainText('Quattro prove.');
  expect((await diary(page))[0].attachments[0].answers).toEqual([{ key: 'fatto', q: 'Che cosa hai provato o deciso?', a: 'Quattro prove.' }]);
  await sheets(page, true);
  await openSettings(page);
  await page.locator('#resetSettingsBtn').click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hsDiaryAsk')).not.toBeChecked();
  await page.locator('#closeSettingsBtn').click();
  await page.locator('#hsDyNew').click();
  await expectNoQuestions(page);
});

test('tutte le voci: l’invito arriva con l’ultima, «Non ora» vale per sempre', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await sheets(page, true);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await importVoice(page, 1, 520, 1);
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
  await importVoice(page, 2, 600, 1);
  await expect(page.locator('.hs-dy-invite')).toContainText('Quale brano è cambiato di più');
  await page.locator('#hsFocusBtn').click();
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0); // in concentrazione niente inviti
  await page.locator('#hsFocusBtn').click();
  await page.locator('.hs-dy-invite button', { hasText: 'Non ora' }).click();
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
  await page.locator('.hs-rec-item').nth(0).click();
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
  await expect(page.locator('[data-diary=racconto]')).toBeVisible(); // la scheda resta a disposizione
  // Anche dopo aver ricaricato, tolta e rimessa una voce.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(2).click();
  await page.locator('.hs-take button[title="Elimina la take"]').click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(0);
  await importVoice(page, 2, 600, 1);
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
  expect(await diary(page)).toEqual([]); // nessun invito scrive da sé
});

test('un documento già completo non invita quando lo si riapre', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (let i = 0; i < 3; i++) await importVoice(page, i, 440 + i * 80, 1);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await sheets(page, true);
  await view(page, 'registrazione');
  await expect(page.locator('[data-diary=racconto]')).toHaveText('Domande per il diario');
  await expect(page.locator('.hs-dy-invite')).toHaveCount(0);
});
