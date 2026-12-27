// Annulla quando lo stesso lavoro passa da più viste (26/12/2026). Partitura e Montaggio hanno ognuno la
// propria cronologia; registrazioni, take scelte e file della Biblioteca non ne hanno. Un Annulla deve
// togliere o rimettere solo ciò che gli appartiene: niente che sparisce, niente che torna a metà.
// Gesti reali; si guardano il progetto, la composizione e l'archivio del browser (IndexedDB).
// Il nome finisce in «partitura» perché il progetto dist della configurazione lo raccolga.
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { openDemo, importVoice, view, studioState, studioReady, timeline, openPanel, openBrano, menuItem } from './studio-helpers.mjs';
import { clickBefore, addCue, form, save } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';

const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const project = async page => (await studioState(page)).project;
/** Apre la demo e aspetta il suo progetto: il titolo compare prima che sia caricato. */
async function demo(page) {
  await openApp(page);
  await openDemo(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
}
const undo = async page => { await page.locator('#hsPanelUndoBtn').click(); await saved(page); };
const redo = async page => { await page.locator('#hsPanelRedoBtn').click(); await saved(page); };
/** Ctrl+Z o Ctrl+Y nel Montaggio. */
async function mixKey(page, key, times = 1) {
  for (let i = 0; i < times; i++) { await page.keyboard.press('Control+' + key); await saved(page); }
}
/** Svuota la Partitura; oltre ai brani toglie ciò che si indica: 'Cues', 'Takes', 'Edits'. */
async function clear(page, ...what) {
  await page.locator('#hsClearScore').click();
  for (const w of what) await page.locator('#hsClear' + w).check();
  await page.locator('#hsClearGo').click();
  await saved(page);
  await expect(page.locator('.hs-brano')).toHaveCount(0);
}
async function branoOp(page, n, op) {
  await page.locator('.hs-brano').nth(n).locator('.hs-brano-menu-btn').click();
  await page.locator(`#hsBranoMenu [data-brano-op="${op}"]`).click();
}
async function removeBrano(page, n, dest) {
  await branoOp(page, n, 'remove');
  await page.locator(`#hsRemoveDlg input[value=${dest}]`).check();
  await page.locator('#hsRemoveGo').click();
  await saved(page);
}
async function fill(page, id, value) {
  await page.locator(id).fill(String(value));
  await page.locator(id).press('Enter');
  await saved(page);
}
const pickClip = (page, clip) => page.locator(`.hs-clip[data-clip="${clip}"]`).click();
/** «Ripristina la composizione», con la conferma. */
async function resetAll(page) {
  await openPanel(page, 'hsCompPanel');
  await page.locator('#hsResetAll').click();
  await page.locator('#confirmOk').click();
  await saved(page);
}

// ------------------------------------------------------------------ Montaggio e Partitura
/** Aggiunge un suono a mano nel Montaggio; restituisce l'id della sua clip. */
async function addSound(page, id) {
  await page.locator('#hsAddSound').click();
  await page.locator(`#hsLibrary [data-sample="${id}"] button`, { hasText: 'Aggiungi' }).click();
  await saved(page);
  return (await project(page)).freeClips.find(f => f.source === 'sample:' + id).id;
}
/** Suoni aggiunti a mano e modifiche delle clip. */
const mix = async page => { const p = await project(page); return { sounds: p.freeClips.map(f => f.label).sort(), edits: p.edits }; };
const skipped = page => expect(page.locator('.hs-mix-status-text')).toContainText('Saltate alcune modifiche');

test('Montaggio: Ctrl+Z toglie il suono aggiunto dopo, non quelli che la Partitura ha appena riportato', async ({ page }) => {
  await demo(page);
  await view(page, 'montaggio');
  const bell = await addSound(page, 'campana');
  await pickClip(page, bell);
  await fill(page, '#hsInspGainDb', -4);
  const before = await mix(page);
  expect(before).toEqual({ sounds: ['Campana'], edits: { [bell]: { gain: expect.closeTo(0.631, 3) } } });
  await view(page, 'scrittura');
  await clear(page, 'Edits');
  await view(page, 'montaggio');
  await addSound(page, 'vento');
  await view(page, 'scrittura');
  await undo(page);
  const both = { ...before, sounds: ['Campana', 'Vento'] };
  expect(await mix(page)).toEqual(both);

  await view(page, 'montaggio');
  await mixKey(page, 'z');
  expect(await mix(page)).toEqual(before);
  await mixKey(page, 'y');
  expect(await mix(page)).toEqual(both);
  // Anche le modifiche di prima dello svuotamento si annullano e si ripetono, una alla volta.
  await mixKey(page, 'z', 3);
  expect(await mix(page)).toEqual({ sounds: [], edits: {} });
  await mixKey(page, 'y', 3);
  expect(await mix(page)).toEqual(both);
});

test('Montaggio: dopo lo svuotamento Ctrl+Z non riporta a metà ciò che la Partitura ha tolto', async ({ page }) => {
  const muted = async () => (await project(page)).mix.mute;
  await demo(page);
  await view(page, 'montaggio');
  const open = await muted();
  await page.locator('[data-mute=effetti]').click();
  await saved(page);
  expect(await muted()).not.toEqual(open);
  const bell = await addSound(page, 'campana');
  await pickClip(page, bell);
  for (const on of [true, false]) { await page.locator('#hsInspMute').setChecked(on); await saved(page); }
  await view(page, 'scrittura');
  await clear(page, 'Edits');
  await view(page, 'montaggio');
  // Né il suono né la sua modifica da sola: si passa alla modifica precedente, e lo si dice.
  await mixKey(page, 'z');
  expect(await mix(page)).toEqual({ sounds: [], edits: {} });
  expect(await muted()).toEqual(open);
  await skipped(page);
  // Quando la Partitura riporta il suono, i passi saltati valgono di nuovo.
  await view(page, 'scrittura');
  await undo(page);
  expect(await mix(page)).toEqual({ sounds: ['Campana'], edits: {} });
  await view(page, 'montaggio');
  await mixKey(page, 'z');
  expect(await mix(page)).toEqual({ sounds: ['Campana'], edits: { [bell]: { muted: true } } });
});

test('Montaggio: Ctrl+Z tiene i silenzi tolti in Registrazione e il suono scelto nella Partitura', async ({ page }) => {
  await demo(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  // La voce comincia con un silenzio, che si potrà togliere.
  await page.locator('#hsImportAudio').setInputFiles({ name: 'voce.wav', mimeType: 'audio/wav', buffer: toneWav(550, 3).fill(0, 44, 44 + 22050 * 2 * 1.2) });
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  const cue = (await project(page)).cues.find(c => c.sample === 'passi-selciato').id;
  const [voice, steps] = ['v-bdemoa', 'c-' + cue];
  const state = async () => { const p = await project(page); return { edits: p.edits, sound: p.cues.find(c => c.id === cue).sample }; };
  await view(page, 'montaggio');
  await pickClip(page, voice);
  await fill(page, '#hsInspTrimIn', 0.3);
  await fill(page, '#hsInspGainDb', -6);
  await pickClip(page, steps);
  await fill(page, '#hsInspGainDb', -6);
  const { gain } = (await state()).edits[voice];
  await resetAll(page);
  expect((await state()).edits).toEqual({});

  await view(page, 'registrazione');
  await page.locator('[data-trim=apply]').click();
  await saved(page);
  const cut = (await state()).edits[voice];
  expect(cut).toEqual({ take: expect.any(String), trimIn: expect.closeTo(0.95, 1), trimOut: expect.any(Number) });
  await view(page, 'scrittura');
  await page.locator('.hs-brano').nth(1).locator('.hs-brano-sel').click();
  await page.locator('.hs-cue', { hasText: 'Passi lontani' }).locator('button[title=Modifica]').click();
  await form(page).locator('.hs-browse').click();
  await page.locator('#hsLibrary [data-sample="porta-legno"] .hs-lib-actions .btn-primary').click();
  await save(page);
  await saved(page);

  await view(page, 'montaggio');
  // «Ripristina la composizione»: torna il volume della voce, con i tagli nuovi; non quello dell'altro suono.
  await mixKey(page, 'z');
  expect(await state()).toEqual({ edits: { [voice]: { ...cut, gain } }, sound: 'porta-legno' });
  // Il volume dei passi non c'è più: si passa a quello della voce.
  await mixKey(page, 'z');
  expect(await state()).toEqual({ edits: { [voice]: cut }, sound: 'porta-legno' });
  // Il taglio fatto nel Montaggio è stato rifatto in Registrazione: resta quello, con la sua take.
  await mixKey(page, 'z');
  expect(await state()).toEqual({ edits: { [voice]: cut }, sound: 'porta-legno' });
  await skipped(page);
  await mixKey(page, 'y');
  expect(await state()).toEqual({ edits: { [voice]: { ...cut, gain } }, sound: 'porta-legno' });
});

test('Montaggio: annullata «Ripristina la composizione», il volume di un’indicazione eliminata torna quando torna lei', async ({ page }) => {
  await demo(page);
  const { cues } = await project(page);
  const [steps, square] = ['passi-selciato', 'piazza'].map(s => 'c-' + cues.find(c => c.sample === s).id);
  const edits = async () => (await mix(page)).edits;
  await view(page, 'montaggio');
  for (const clip of [steps, square]) { await pickClip(page, clip); await fill(page, '#hsInspGainDb', -6); }
  const both = await edits();
  expect(Object.keys(both).sort()).toEqual([steps, square].sort());
  await resetAll(page);
  await view(page, 'scrittura');
  await page.locator('.hs-brano').nth(1).locator('.hs-brano-sel').click();
  await page.locator('.hs-cue', { hasText: 'Passi lontani' }).locator('button[title^="Elimina"]').click();
  await saved(page);

  // I passi non ci sono: torna solo il volume della piazza, e lo si dice.
  await view(page, 'montaggio');
  await mixKey(page, 'z');
  expect(await edits()).toEqual({ [square]: both[square] });
  await skipped(page);
  // Riportata l'indicazione, si può ancora annullare il resto.
  await view(page, 'scrittura');
  await undo(page);
  await view(page, 'montaggio');
  await mixKey(page, 'z');
  expect(await edits()).toEqual(both);
  await mixKey(page, 'y', 2);
  expect(await edits()).toEqual({});
  await mixKey(page, 'z', 2);
  expect(await edits()).toEqual(both);
});

test('Montaggio: una modifica rimasta senza clip, poi tolta, torna anche quando la clip è tornata prima di lei', async ({ page }) => {
  await demo(page);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('[name=note]').fill('Un rintocco');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await saved(page);
  const bell = 'c-' + (await project(page)).cues.find(c => c.note === 'Un rintocco').id;
  const edits = async () => (await mix(page)).edits;
  await view(page, 'montaggio');
  await pickClip(page, bell);
  await fill(page, '#hsInspGainDb', -6);
  const volume = await edits();
  expect(Object.keys(volume)).toEqual([bell]);
  // Annullata l'indicazione il volume resta, senza clip. Si toglie in tre modi; Ripeti riporta la clip.
  const fromList = async () => {
    await openPanel(page, 'hsCompPanel');
    await page.locator(`#hsOrphanEdits [data-edit="${bell}"] button`).click();
    await saved(page);
  };
  for (const [remove, key] of [[fromList, 'z'], [() => resetAll(page), 'z'], [() => mixKey(page, 'z'), 'y']]) {
    await view(page, 'scrittura');
    await undo(page);
    expect(await edits()).toEqual(volume);
    await view(page, 'montaggio');
    await remove();
    expect(await edits()).toEqual({});
    await view(page, 'scrittura');
    await redo(page);
    await view(page, 'montaggio');
    await mixKey(page, key);
    expect(await edits()).toEqual(volume);
  }
});

test('Montaggio: con Ctrl+Z e Ctrl+Y torna anche la misura del volume finale, senza rifarla', async ({ page }) => {
  const norm = async () => { const tl = await timeline(page); return { gain: tl.mix.normGainDb, stale: !!tl.normStale }; };
  const measure = async () => {
    await openPanel(page, 'hsPost');
    await page.locator('#hsMeasureBtn').click();
    await expect.poll(async () => (await norm()).stale).toBe(false);
    return norm();
  };
  await demo(page);
  await view(page, 'montaggio');
  await openPanel(page, 'hsPost');
  await page.locator('#hsPostNorm').check();
  const first = await measure();
  await pickClip(page, (await timeline(page)).clips.find(c => c.track === 'ambienti').id);
  await page.locator('#hsTabClip').click();
  await fill(page, '#hsInspGainDb', -12);
  expect((await norm()).stale).toBe(true);
  const second = await measure();
  expect(second.gain).not.toBe(first.gain);
  await mixKey(page, 'z');
  expect(await norm()).toEqual(first);
  await mixKey(page, 'y');
  expect(await norm()).toEqual(second);
  // La misura non è una modifica: se l'ambiente non c'è, il passo del suo volume non si consuma.
  await view(page, 'scrittura');
  await page.locator('.hs-brano-sel').first().click();
  await page.locator('.hs-cue', { hasText: 'Piazza' }).locator('button[title^="Elimina"]').click();
  await saved(page);
  await view(page, 'montaggio');
  await mixKey(page, 'z');
  await view(page, 'scrittura');
  await undo(page);
  expect(Object.keys((await mix(page)).edits)).toHaveLength(1);
  await view(page, 'montaggio');
  await mixKey(page, 'z');
  expect((await mix(page)).edits).toEqual({});
});

// ------------------------------------------------------------------ Biblioteca
/** Suoni propri nell'archivio del browser: titolo, e se sono tolti dall'elenco. */
const ownSounds = page => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const q = r.result.transaction('audio').objectStore('audio').getAll(); q.onsuccess = () => { res(q.result.filter(a => a.kind === 'user-sample').map(a => [a.title, !!a.hidden])); r.result.close(); }; };
}));
/** Con la Biblioteca aperta: importa un suono proprio di 1,3 s e lo sceglie. */
async function importOwn(page) {
  await page.locator('#hsLibrary input[type=file]').setInputFiles({ name: 'cigolio.wav', mimeType: 'audio/wav', buffer: toneWav(300, 1.3) });
  await expect(page.locator('#hsLibStatus')).toContainText('aggiunto ai tuoi suoni');
  await page.locator('#hsLibrary .hs-lib-own .hs-lib-actions .btn-primary').click();
}
/** Modulo di un'indicazione nuova nel brano A con un suono proprio, ancora da salvare. */
async function ownDraft(page) {
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('[name=note]').fill('Una porta');
  await form(page).locator('.hs-browse').click();
  await importOwn(page);
}
/** Indicazione nuova nel brano A con un suono proprio. */
async function ownCue(page) {
  await ownDraft(page);
  await save(page);
  await saved(page);
}
/** Con la Biblioteca aperta: «Elimina dalla Biblioteca…» sull'unico suono proprio; restituisce la domanda di conferma. */
async function deleteHere(page) {
  await page.locator('#hsLibrary .hs-lib-own .hs-lib-more').click();
  await page.locator('#hsLibrary [data-action=delete]:visible').click();
  const question = await page.locator('#hsAsk').innerText();
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsLibStatus')).toContainText('«cigolio»');
  await page.keyboard.press('Escape');
  return question;
}
/** Lo stesso, aprendo la Biblioteca dal Montaggio. */
async function deleteOwn(page) {
  await view(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  const question = await deleteHere(page);
  await view(page, 'scrittura');
  return question;
}
/** Le durate delle clip che suonano il file importato (0 se il file non c'è più). */
const ownClips = async page => {
  const p = await project(page), id = [...p.cues.filter(c => c.note === 'Una porta').map(c => c.sample), ...p.freeClips.map(f => f.source.slice(7))];
  return (await timeline(page)).clips.filter(c => id.includes((c.source || '').slice(7))).map(c => +c.duration.toFixed(2));
};

for (const [how, use, remove] of [
  ['svuotando la Partitura', ownCue, page => clear(page, 'Cues')],
  ['svuotando anche il montaggio', async page => {
    await view(page, 'montaggio');
    await page.locator('#hsAddSound').click();
    await importOwn(page);
    await saved(page);
    await view(page, 'scrittura');
  }, page => clear(page, 'Edits')],
  ['eliminando l’indicazione', ownCue, async page => {
    await page.locator('.hs-brano').first().locator('.hs-brano-sel').click();
    await page.locator('.hs-cue', { hasText: 'Una porta' }).locator('button[title^="Elimina"]').click();
    await saved(page);
  }],
  ['rimuovendo il brano', ownCue, page => removeBrano(page, 0, 'delete')]
]) {
  test(`Biblioteca: un suono tolto ${how} si toglie dall’elenco ma il file resta, e Annulla lo riporta`, async ({ page }) => {
    await demo(page);
    await use(page);
    expect(await ownClips(page)).toEqual([1.3]);
    await page.reload(); // le cronologie ricominciano: resta solo ciò che si fa da qui
    await studioReady(page);
    await expect(page.locator('.hs-brano')).toHaveCount(3);
    await remove(page);
    expect(await ownClips(page)).toEqual([]);
    expect(await deleteOwn(page)).toContain('compare nella cronologia di annulla/ripeti della Partitura');
    expect(await ownSounds(page)).toEqual([['cigolio', true]]);
    await undo(page);
    expect(await ownClips(page)).toEqual([1.3]);
  });
}

test('Biblioteca: anche Ripeti può riportare un suono; quando nessuno può più farlo, il file si elimina', async ({ page }) => {
  await demo(page);
  await ownCue(page);
  await undo(page);
  expect(await ownClips(page)).toEqual([]);
  expect(await deleteOwn(page)).toContain('compare nella cronologia di annulla/ripeti della Partitura');
  await redo(page);
  expect(await ownClips(page)).toEqual([1.3]);
  await undo(page);
  // Scrivendo, le operazioni annullate non si ripetono più.
  await clickBefore(page, 'Era una mattina');
  await page.keyboard.type('Ecco. ');
  await expect(page.locator('#hsPanelRedoBtn')).toHaveCount(0);
  await view(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  await page.locator('#hsLibrary [role=tab]', { hasText: 'Suoni tuoi' }).click();
  await page.locator('.hs-lib-hidden summary').click();
  await page.locator('.hs-lib-hidden button', { hasText: 'Rimetti nella Biblioteca' }).click();
  await page.keyboard.press('Escape');
  expect(await deleteOwn(page)).toContain('Non è usato in nessun progetto');
  expect(await ownSounds(page)).toEqual([]);
});

test('Biblioteca: un suono scelto nel modulo e non ancora salvato si toglie dall’elenco ma il file resta', async ({ page }) => {
  await demo(page);
  await ownDraft(page);
  await form(page).locator('.hs-browse').click();
  expect(await deleteHere(page)).toContain('è scelto nell\'indicazione che stai scrivendo');
  expect(await ownSounds(page)).toEqual([['cigolio', true]]);
  await save(page);
  await saved(page);
  expect(await ownClips(page)).toEqual([1.3]);
});

// ------------------------------------------------------------------ suono e montaggio di un'indicazione
// Il suono si sceglie dal modulo e dal Montaggio; volume e tagli della sua clip solo dal Montaggio.
const STEPS = 'Passi lontani'; // indicazione della demo, nel brano B, con «passi-selciato»
const cueId = async (page, note) => (await project(page)).cues.find(c => (c.note || '').startsWith(note)).id;
/** Nota, suono e volume in dB di un'indicazione, come sono nella composizione; null: quella parte non c'è. */
async function cueState(page, id) {
  const cue = (await project(page)).cues.find(c => c.id === id), clip = (await timeline(page)).clips.find(c => c.cue === id);
  return [cue ? cue.note : null, clip ? clip.source.slice(7) : null, clip ? Math.round(20 * Math.log10(clip.gain)) : null];
}
/** Un comando sull'indicazione del brano n (0 = A) con questa nota. */
const cueAction = async (page, n, note, title) => (await openBrano(page, n)).locator('.hs-cue', { hasText: note }).locator(`button[title^="${title}"]`).click();
async function editCue(page, n, note, change) {
  await cueAction(page, n, note, 'Modifica');
  await change(form(page));
  await save(page);
  await saved(page);
}
/** Seleziona la clip di un'indicazione, se non lo è già: due clic ravvicinati aprirebbero il volume nel tempo. */
async function pickCue(page, id) {
  const clip = page.locator(`.hs-clip[data-clip="c-${id}"]`);
  if (await clip.getAttribute('aria-pressed') !== 'true') await clip.click();
}
/** Nel Montaggio sceglie, sostituisce o toglie (null) il suono di un'indicazione; poi torna in Scrittura. */
async function mixSound(page, id, sound) {
  await view(page, 'montaggio');
  const missing = page.locator(`.hs-missing[data-missing="${id}"]`);
  if (await missing.count()) {
    await missing.click();
    await page.locator('#hsMissLibrary').click();
  } else {
    await pickCue(page, id);
    await (await menuItem(page, sound ? 'hsSoundLibrary' : 'hsSoundRemove')).click();
  }
  if (sound) await page.locator(`#hsLibrary [data-sample="${sound}"] button`, { hasText: 'Usa questo suono' }).click();
  await saved(page);
  await view(page, 'scrittura');
}
async function mixGain(page, id, db) {
  await view(page, 'montaggio');
  await pickCue(page, id);
  await fill(page, '#hsInspGainDb', db);
  await view(page, 'scrittura');
}

test('indicazione: con Annulla e Ripeti di un’altra modifica resta il suono scelto, sostituito o tolto dopo nel Montaggio', async ({ page }) => {
  await demo(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('[name=note]').fill('Una porta');
  await save(page);
  await saved(page);
  const id = await cueId(page, 'Una porta');
  const state = async () => (await cueState(page, id)).slice(0, 2);
  await editCue(page, 0, 'Una porta', f => f.locator('[name=note]').fill('Una porta che cigola'));
  await mixSound(page, id, 'porta-legno');
  await undo(page);
  expect(await state()).toEqual(['Una porta', 'porta-legno']);
  await mixSound(page, id, 'campana');
  await redo(page);
  expect(await state()).toEqual(['Una porta che cigola', 'campana']);
  await mixSound(page, id, null);
  await undo(page);
  expect(await state()).toEqual(['Una porta', null]);
  // Le scelte del suono si annullano dove sono state fatte.
  await view(page, 'montaggio');
  await mixKey(page, 'z', 2);
  expect(await state()).toEqual(['Una porta', 'porta-legno']);
});

test('indicazione: se la modifica annullata cambiava il suono, Annulla rimette quello di prima e Ripeti l’ultimo scelto', async ({ page }) => {
  await demo(page);
  const id = await cueId(page, STEPS);
  const sound = async () => (await cueState(page, id))[1];
  await editCue(page, 1, STEPS, f => f.locator('select[name=sample]').selectOption('porta-legno'));
  await mixSound(page, id, 'campana');
  await undo(page);
  expect(await sound()).toBe('passi-selciato');
  await redo(page);
  expect(await sound()).toBe('campana');
  // Anche cambiando il tipo: un'indicazione per la voce non ha suono, e non ne riceve uno.
  await editCue(page, 1, STEPS, f => f.locator('select[name=type]').selectOption('interpretazione'));
  await editCue(page, 1, STEPS, f => f.locator('select[name=type]').selectOption('effetto'));
  await mixSound(page, id, 'porta-legno');
  await undo(page);
  const voice = (await project(page)).cues.find(c => c.id === id);
  expect([voice.type, voice.sample]).toEqual(['interpretazione', undefined]);
  await redo(page);
  expect(await sound()).toBe('porta-legno');
  await undo(page);
  await undo(page);
  expect(await sound()).toBe('campana');
});

for (const [how, change, gone] of [
  ['eliminata', async page => { await cueAction(page, 1, STEPS, 'Elimina'); await saved(page); }, true],
  ['con un altro suono', page => editCue(page, 1, STEPS, f => f.locator('select[name=sample]').selectOption('porta-legno'))],
  ['in un’altra posizione', page => editCue(page, 1, STEPS, f => f.locator('input[name=hs-position][value=fine]').check())]
]) {
  // Anche se la prima versione non aveva ancora regolazioni: quelle date alla seconda sono solo sue.
  for (const first of [-6, 0]) {
    test(`indicazione ${how}${first ? '' : ', mai regolata prima'}: Annulla e Ripeti rimettono il montaggio com’era quando l’hanno tolto, non quello di allora`, async ({ page }) => {
      await demo(page);
      const id = await cueId(page, STEPS);
      const volume = async () => (await cueState(page, id))[2];
      if (first) await mixGain(page, id, first);
      await change(page);
      expect(await volume()).toBe(gone ? null : 0);
      if (!gone) await mixGain(page, id, -12);
      await undo(page);
      expect(await volume()).toBe(first);
      await mixGain(page, id, -9);
      await redo(page);
      expect(await volume()).toBe(gone ? null : -12);
      await undo(page);
      expect(await volume()).toBe(-9);
    });
  }
}

test('indicazione rimasta senza suono: cambiando solo la nota, il suo montaggio aspetta il suono nuovo', async ({ page }) => {
  await demo(page);
  const id = await cueId(page, STEPS);
  await mixGain(page, id, -6);
  await mixSound(page, id, null);
  await editCue(page, 1, STEPS, f => f.locator('[name=note]').fill('Passi vicini'));
  await mixSound(page, id, 'campana');
  expect(await cueState(page, id)).toEqual(['Passi vicini', 'campana', -6]);
});

// ------------------------------------------------------------------ take scelte
/** La take scelta di ogni brano, per nome; «?» se quel brano non ha la take indicata. */
async function chosen(page) {
  const { takes, selectedTakes } = await project(page);
  return Object.fromEntries(Object.entries(selectedTakes).map(([b, id]) => [b, (takes.find(t => t.id === id && t.brano === b) || { name: '?' }).name]));
}
const takeStates = page => page.locator('.hs-take-state').allInnerTexts();
async function deleteTake(page, name) {
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await page.locator(`.hs-take button[aria-label="Elimina la take ${name}"]`).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take eliminata');
  await view(page, 'scrittura');
}

test('brani uniti, take scelta eliminata per sempre: Annulla sceglie l’ultima rimasta, o nessuna', async ({ page }) => {
  await demo(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 1, 'prima.wav'); // resta la take scelta
  await importVoice(page, 1, 550, 1, 'seconda.wav');
  await view(page, 'scrittura');
  await branoOp(page, 1, 'merge-prev');
  await saved(page);
  expect(await chosen(page)).toEqual({ bdemoa: 'prima' });
  await deleteTake(page, 'prima');
  await undo(page);
  expect(await chosen(page)).toEqual({ bdemob: 'seconda' });
  expect(await takeStates(page)).toEqual(['voce da registrare', 'voce 1,0 s', 'voce da registrare']);
  await redo(page);
  expect(await chosen(page)).toEqual({ bdemoa: 'seconda' });
  await deleteTake(page, 'seconda');
  await undo(page);
  expect(await chosen(page)).toEqual({});
  expect(await takeStates(page)).toEqual(['voce da registrare', 'voce da registrare', 'voce da registrare']);
});

test('materiali spostati in un altro brano, take scelta dopo: Annulla dà a ogni brano una sua take', async ({ page }) => {
  await demo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 330, 1, 'sua.wav');
  await importVoice(page, 1, 440, 1, 'prima.wav');
  await importVoice(page, 1, 550, 1, 'seconda.wav');
  await view(page, 'scrittura');
  await removeBrano(page, 1, 'prev');
  expect(await chosen(page)).toEqual({ bdemoa: 'sua' });
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('.hs-take', { has: page.locator('[aria-label="Elimina la take seconda"]') }).locator('input[type=radio]').check();
  await saved(page);
  await view(page, 'scrittura');
  for (const again of [false, true]) {
    if (again) { await redo(page); expect(await chosen(page)).toEqual({ bdemoa: 'sua' }); }
    await undo(page);
    expect(await chosen(page)).toEqual({ bdemoa: 'sua', bdemob: 'seconda' });
    expect(await takeStates(page)).toEqual(['voce 1,0 s', 'voce 1,0 s', 'voce da registrare']);
  }
  // Eliminata la scelta del brano spostato mentre l'altro ha la sua: vale l'ultima rimasta.
  await redo(page);
  await deleteTake(page, 'seconda');
  await undo(page);
  expect(await chosen(page)).toEqual({ bdemoa: 'sua', bdemob: 'prima' });
});

// ------------------------------------------------------------------ voci di un brano annullato
const orphanTexts = page => page.locator('.hs-orphan .hs-excerpt').allInnerTexts();
/** Il riquadro dei materiali senza brano e l'avviso dicono su quale testo sono state registrate le voci. */
async function readable(page, ...texts) {
  expect((await orphanTexts(page)).sort()).toEqual(texts.map(t => expect.stringContaining('«' + t)));
  for (const t of texts) await expect(page.locator('#notifications')).toContainText(`1 registrazione non è più collegato al testo («${t}`);
}

test('voce registrata su un brano poi annullato: si legge il suo testo, e Ripeti la rimette nel brano', async ({ page }) => {
  await demo(page);
  await clear(page, 'Cues');
  await clickBefore(page, 'Nessuno poteva');
  await page.locator('#hsMarkBtn').click();
  await saved(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'nuova.wav');
  await view(page, 'scrittura');
  const id = await page.locator('.hs-brano').getAttribute('data-brano');
  await undo(page);
  await readable(page, 'Nessuno poteva');
  await redo(page);
  expect(await orphanTexts(page)).toEqual([]);
  await expect(page.locator('.hs-brano .hs-take-state')).toHaveText('voce 1,0 s');
  await undo(page);
  // Nei progetti salvati prima di questa correzione manca la scheda del brano: il testo lo ricorda la registrazione.
  await page.evaluate(id => { const { state, persist, flushSaves } = window.HSW.studioApi; delete state.project.brani[id]; persist(); return flushSaves(); }, id);
  await page.reload();
  await studioReady(page);
  await expect(page.locator(`.hs-orphan[data-brano="${id}"]`)).toBeVisible();
  expect((await project(page)).brani[id]).toBeUndefined();
  expect(await orphanTexts(page)).toEqual([expect.stringContaining('«Nessuno poteva')]);
});

test('lo stesso con un brano per paragrafo, con una divisione e con una rimozione ripetuta', async ({ page }) => {
  await demo(page);
  await clear(page, 'Cues');
  await page.locator('#hsMarkAllBtn').click();
  await saved(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await importVoice(page, 2, 550, 1);
  await view(page, 'scrittura');
  await undo(page);
  await readable(page, 'Era una mattina', 'Quel giorno avrebbe');
  await redo(page);
  await expect(page.locator('.hs-orphan')).toHaveCount(0);

  await branoOp(page, 1, 'split');
  await clickBefore(page, 'Verso mezzogiorno');
  await page.locator('#hsSplitParaBox').uncheck();
  await page.locator('#hsSplitOk').click();
  await saved(page);
  await view(page, 'registrazione');
  await importVoice(page, 2, 660, 1);
  await view(page, 'scrittura');
  await undo(page);
  await readable(page, 'Verso mezzogiorno');

  await branoOp(page, 1, 'remove'); // il brano centrale non ha materiali: se ne va senza domande
  await saved(page);
  await undo(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 770, 1);
  await view(page, 'scrittura');
  await redo(page);
  await readable(page, 'Nessuno poteva', 'Verso mezzogiorno');
});
