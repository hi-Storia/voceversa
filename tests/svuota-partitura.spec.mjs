// «Svuota la Partitura», poi si continua a lavorare, poi Annulla (26/12/2026): torna ciò che lo
// svuotamento aveva tolto e resta ciò che è venuto dopo. Registrazioni, take scelte, modifiche di
// montaggio e suoni aggiunti a mano non passano dalla cronologia della Partitura: quando si annulla
// sono ancora lì. Gesti reali; si guardano il progetto e l'archivio del browser (IndexedDB).
// Il nome finisce in «partitura» perché il progetto dist della configurazione lo raccolga.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, download } from './helpers.mjs';
import { openDemo, demoWithVoices, importVoice, view, studioState, timeline, exportMenu } from './studio-helpers.mjs';
import { clickBefore, addCue, form, save } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';

const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
async function press(page, button, times) {
  for (let i = 0; i < times; i++) { await page.locator(button).click(); await saved(page); }
}
const undo = (page, times = 1) => press(page, '#hsPanelUndoBtn', times);
const redo = (page, times = 1) => press(page, '#hsPanelRedoBtn', times);
/** Svuota la Partitura; oltre ai brani toglie ciò che si indica: 'Cues', 'Takes', 'Edits'. */
async function clear(page, ...what) {
  await page.locator('#hsClearScore').click();
  for (const w of what) await page.locator('#hsClear' + w).check();
  await page.locator('#hsClearGo').click();
  await saved(page);
  await expect(page.locator('.hs-brano')).toHaveCount(0);
}
/** Dopo lo svuotamento: il brano A torna al suo testo, con i materiali conservati. */
async function relinkA(page) {
  await clickBefore(page, 'Era una mattina');
  await page.locator('.hs-orphan[data-brano="bdemoa"] [data-orphan=relink]').click();
  await expect(page.locator('.hs-brano')).toHaveCount(1);
}
async function addSound(page, id) {
  await page.locator('#hsAddSound').click();
  await page.locator(`#hsLibrary [data-sample="${id}"] button`, { hasText: 'Aggiungi' }).click();
  await saved(page);
}
async function setGain(page, clip, db) {
  await page.locator(`.hs-clip[data-clip="${clip}"]`).click();
  await page.locator('#hsInspGainDb').fill(String(db));
  await page.locator('#hsInspGainDb').press('Enter');
  await saved(page);
}

/** Ciò che si può perdere o ritrovare, senza i campi che cambiano da soli (versioni, date, misure). */
async function state(page) {
  const { project: p, brani } = await studioState(page);
  return {
    brani: brani.map(b => [b.id, b.text]), cues: p.cues, edits: p.edits, selectedTakes: p.selectedTakes,
    takes: Object.fromEntries(p.takes.map(t => [t.id, [t.brano, t.name]])),
    freeClips: Object.fromEntries(p.freeClips.map(f => [f.id, f])),
    points: Object.fromEntries(p.cues.map(c => [c.id, p.anchors[c.id]]).filter(([, a]) => a).map(([id, a]) => [id, [a.s, a.e, a.kind]]))
  };
}
const names = s => Object.values(s.takes).map(t => t[1]).sort();
/** Ogni registrazione del progetto ha il suo file; ogni altro file aspetta di essere cancellato. */
async function checkFiles(page) {
  const files = await page.evaluate(() => new Promise(res => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => { const q = r.result.transaction('audio').objectStore('audio').getAllKeys(); q.onsuccess = () => { res(q.result); r.result.close(); }; };
  }));
  const { takes, pendingAudioDelete = [] } = (await studioState(page)).project;
  expect(files.filter(a => !pendingAudioDelete.includes(a)).sort()).toEqual(takes.map(t => t.audio).sort());
}

test('brano, indicazione e voce aggiunti dopo: Annulla riporta la Partitura e tiene la voce, Ripeti svuota ciò che c’è', async ({ page }) => {
  const composed = async () => (await timeline(page)).clips.map(c => [c.id, c.source, c.start, c.duration]);
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  const before = await state(page), clips = await composed();
  await clear(page, 'Cues', 'Takes');
  await clickBefore(page, 'Era una mattina');
  await page.locator('#hsMarkBtn').click();
  await addCue(page, 0);
  await form(page).locator('[name=note]').fill('Piano, come un segreto');
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 330, 1, 'dopo.wav');
  await view(page, 'scrittura');
  const after = await state(page);
  expect([after.brani.length, after.cues.length, names(after)]).toEqual([1, 1, ['dopo']]);

  // Indicazione, brano, svuotamento: la voce non è una di queste operazioni.
  await undo(page, 3);
  const both = { ...before, takes: { ...before.takes, ...after.takes }, selectedTakes: { ...before.selectedTakes, ...after.selectedTakes } };
  expect(await state(page)).toEqual(both);
  await checkFiles(page);
  expect(await composed()).toEqual(clips); // la voce nuova aspetta fra i materiali senza brano
  await expect(page.locator(`.hs-orphan[data-brano="${after.brani[0][0]}"]`)).toContainText('1 registrazione');

  // Ripeti toglie anche la voce nuova; brano e indicazione fatti dopo tornano, senza di lei.
  await redo(page, 3);
  expect(await state(page)).toEqual({ ...after, takes: {}, selectedTakes: {} });
  await checkFiles(page);
  await undo(page, 3);
  expect(await state(page)).toEqual(both);
  await checkFiles(page);
  await page.reload();
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  expect(await state(page)).toEqual(both);
  await checkFiles(page);
});

test('registrazione eliminata per sempre prima di annullare: non torna senza il suo file, il progetto si esporta', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'prima.wav');
  await importVoice(page, 0, 550, 1, 'seconda.wav');
  await importVoice(page, 1, 660, 1, 'terza.wav');
  await view(page, 'scrittura');
  await clear(page); // le registrazioni restano, fra i materiali senza brano
  await relinkA(page);
  await view(page, 'registrazione');
  await page.locator('.hs-take button[aria-label^="Elimina la take"]').first().click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take eliminata');
  await view(page, 'scrittura');
  for (const step of [() => undo(page, 2), () => redo(page), () => undo(page)]) {
    await step();
    expect(names(await state(page))).toEqual(['seconda', 'terza']);
    await checkFiles(page);
  }
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  const file = await download(page, () => exportMenu(page, 'project'));
  expect((await JSZip.loadAsync(file.buffer)).file(/^audio\//)).toHaveLength(2);
});

test('take scelta, nome, silenzi, suoni e volumi cambiati dopo restano; torna il montaggio tolto', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('[name=note]').fill('Una porta');
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'prima.wav'); // resta la take scelta
  // La seconda comincia con un silenzio, che si potrà togliere.
  await page.locator('#hsImportAudio').setInputFiles({ name: 'seconda.wav', mimeType: 'audio/wav', buffer: toneWav(550, 3).fill(0, 44, 44 + 22050 * 2 * 1.2) });
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await view(page, 'montaggio');
  await addSound(page, 'campana');
  const [bell] = Object.keys((await state(page)).freeClips);
  await setGain(page, bell, -4);
  await setGain(page, 'v-bdemoa', -6);
  await view(page, 'scrittura');
  const before = await state(page);
  expect(Object.keys(before.edits).sort()).toEqual([bell, 'v-bdemoa'].sort());
  await clear(page, 'Edits');
  await relinkA(page);
  await view(page, 'registrazione');
  const second = page.locator('.hs-take').nth(1);
  await second.locator('input[type=radio]').check();
  await second.locator('.hs-take-name').fill('Quella buona');
  await second.locator('.hs-take-name').press('Enter');
  await page.locator('[data-trim=apply]').click();
  await view(page, 'montaggio');
  await addSound(page, 'vento');
  await page.locator('.hs-missing').click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="porta-legno"] button', { hasText: 'Usa questo suono' }).click();
  await expect(page.locator('.hs-missing')).toHaveCount(0);
  await view(page, 'scrittura');
  const after = await state(page);
  expect(after.selectedTakes).not.toEqual(before.selectedTakes);
  expect(names(after)).toEqual(['Quella buona', 'prima']);
  expect(after.edits['v-bdemoa'].trimIn).toBeGreaterThan(0.5);
  expect(Object.values(after.freeClips).map(f => f.label)).toEqual(['Vento']);
  expect(after.cues.find(c => c.note === 'Una porta').sample).toBe('porta-legno');

  // Della voce di A c'erano modifiche tolte e modifiche nuove: una clip ne ha una sola serie, restano le nuove.
  const both = { ...after, brani: before.brani, freeClips: { ...before.freeClips, ...after.freeClips }, edits: { ...before.edits, ...after.edits } };
  await undo(page, 2);
  expect(await state(page)).toEqual(both);
  await redo(page);
  expect(await state(page)).toEqual({ ...both, brani: [], freeClips: {}, edits: {} });
  await undo(page);
  expect(await state(page)).toEqual(both);
});

test('brano diviso prima: dopo uno svuotamento annullato la divisione si annulla e si ripete come prima', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  const whole = await state(page);
  await page.locator('.hs-brano').first().locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op="split"]').click();
  await clickBefore(page, 'Anche lei, quella mattina');
  await page.locator('#hsSplitParaBox').uncheck();
  await page.locator('#hsSplitOk').click();
  await saved(page);
  const split = await state(page);
  expect([whole.brani.length, split.brani.length]).toEqual([3, 4]);
  for (const what of [[], ['Cues']]) { // indicazioni conservate, poi tolte
    await clear(page, ...what);
    await undo(page);
    expect(await state(page)).toEqual(split);
    await undo(page);
    expect(await state(page)).toEqual(whole);
    await redo(page);
    expect(await state(page)).toEqual(split); // ogni indicazione nel brano del suo testo
  }
});
