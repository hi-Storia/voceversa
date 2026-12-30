// Audio eliminato dalla persona (26/12/2026): finché si resta nel documento si può annullare, poi
// deve sparire davvero dal browser, al più tardi alla riapertura. Le voci sono spesso di studenti,
// su computer condivisi: si guarda che cosa c'è nell'archivio (IndexedDB), non lo stato mostrato.
// Il nome finisce in «persistence» perché il progetto dist della configurazione lo raccolga.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, download } from './helpers.mjs';
import { openDemo, demoWithVoices, importVoice, view, timeline, exportAudio, exportMenu, studioState, takeItem } from './studio-helpers.mjs';
import { toneWav, readWav, toneLevel } from './audio-fixtures.mjs';

/** Tutto ciò che c'è in un archivio del browser ('audio' o 'projects'), senza i contenuti dei file. */
const all = (page, store) => page.evaluate(name => new Promise(res => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const q = r.result.transaction(name).objectStore(name).getAll();
    q.onsuccess = () => { res(q.result.map(({ blob, ...a }) => (blob ? { ...a, size: blob.size } : a))); r.result.close(); };
  };
}), store);
const files = async (page, kind) => (await all(page, 'audio')).filter(a => !kind || a.kind === kind).map(a => a.id).sort();
const voices = page => files(page, 'take');
const takes = async page => (await studioState(page)).project.takes;
const voiceOf = async (page, brano) => (await takes(page)).find(t => t.brano === brano).audio;

const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
/** Chiudere e riaprire la pagina senza lasciare il documento. */
async function reopen(page) {
  await saved(page);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
}
/** Esempio semplice con una voce per ognuna delle frequenze date, dal brano A in poi. */
async function demoVoices(page, ...freqs) {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (const [i, f] of freqs.entries()) await importVoice(page, i, f, 1);
}
async function importSound(page) {
  await view(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  await page.locator('#hsLibrary input[type=file]').setInputFiles({ name: 'vento.wav', mimeType: 'audio/wav', buffer: toneWav(180, 2) });
  await expect(page.locator('#hsLibStatus')).toContainText('aggiunto ai tuoi suoni');
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsLibrary')).toHaveCount(0);
}
async function clearScore(page, { takes }) {
  await page.locator('#hsClearScore').click();
  if (takes) await page.locator('#hsClearTakes').check();
  await page.locator('#hsClearGo').click();
  await saved(page);
}
const undo = async page => { await page.locator('#hsPanelUndoBtn').click(); await saved(page); };
const redo = async page => { await page.locator('#hsPanelRedoBtn').click(); await saved(page); };

/**
 * Riapre l'applicazione in un browser lasciato così da una versione precedente: eliminazioni in nessun
 * elenco, progetti e file toccati l'ultima volta tante ore fa. `left` aggiunge registrazioni che nessuno
 * cita (id → documento). Si scrive ad applicazione chiusa: chiudendosi può risalvare il suo progetto.
 */
async function reopenFromOld(page, hours, left = {}) {
  await saved(page);
  await page.goto('./LICENSE.txt'); // stessa origine, senza applicazione
  await page.evaluate(([when, left]) => new Promise(res => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => {
      const t = r.result.transaction(['projects', 'audio'], 'readwrite'), projects = t.objectStore('projects'), audio = t.objectStore('audio');
      projects.getAll().onsuccess = e => { for (const { pendingAudioDelete, ...p } of e.target.result) projects.put({ ...p, modified: when }); };
      audio.getAll().onsuccess = e => {
        const take = e.target.result.find(a => a.kind === 'take');
        for (const a of e.target.result) audio.put({ ...a, created: when });
        for (const [id, docId] of Object.entries(left)) audio.put({ ...take, id, docId, created: when });
      };
      t.oncomplete = () => { r.result.close(); res(); };
    };
  }), [Date.now() - hours * 3600e3, left]);
  await page.goto('./');
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
}
/** Come se questa versione non fosse mai stata aperta in questo browser. */
const neverOpened = page => page.evaluate(() => localStorage.removeItem('hs-old-audio'));

test('Partitura svuotata con le registrazioni: alla riapertura i file non ci sono più, il suono della Biblioteca sì', async ({ page }) => {
  await demoVoices(page, 440, 660);
  await importSound(page);
  await view(page, 'scrittura');
  const before = await files(page), sound = await files(page, 'user-sample');
  expect(before).toHaveLength(3);
  expect(sound).toHaveLength(1);
  await clearScore(page, { takes: true });
  expect(await files(page)).toEqual(before); // si può ancora annullare
  await reopen(page);
  await expect.poll(() => files(page)).toEqual(sound);
  expect(await takes(page)).toEqual([]);
});

test('brano o materiali senza brano eliminati con la loro voce: sparisce solo quella', async ({ page }) => {
  await demoVoices(page, 440, 660, 880);
  const b = await voiceOf(page, 'bdemob'), c = await voiceOf(page, 'bdemoc');
  await view(page, 'scrittura');
  await page.locator('.hs-brano').first().locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op="remove"]').click();
  await page.locator('#hsRemoveDlg input[value=delete]').check();
  await page.locator('#hsRemoveGo').click();
  await reopen(page);
  await expect.poll(() => voices(page)).toEqual([b, c].sort());
  // Svuotare senza le registrazioni le conserva: qui se ne elimina una dai materiali senza brano.
  await clearScore(page, { takes: false });
  await page.locator('.hs-orphan[data-brano="bdemob"] [data-orphan=delete]').click();
  await page.locator('#confirmOk').click();
  await reopen(page);
  await expect.poll(() => voices(page)).toEqual([c]);
});

test('Annulla prima di ricaricare: le registrazioni restano e suonano', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'scrittura');
  const before = await voices(page);
  await clearScore(page, { takes: true });
  await undo(page);
  await reopen(page);
  expect(await voices(page)).toEqual(before);
  // Ogni brano ha un tono diverso: si riconosce nella composizione esportata.
  await view(page, 'montaggio');
  const clips = (await timeline(page)).clips.filter(c => c.track === 'voce');
  const w = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
  const heard = clips.map(c => [440, 660, 880].find(f => toneLevel(w.left, w.rate, f, c.start + 0.1, c.start + c.duration - 0.1) > 0.25));
  expect(heard).toEqual([440, 660, 880]);
});

test('Annulla e Ripeti con una voce aggiunta nel frattempo: segue le altre; il file .vove non ne parla', async ({ page }) => {
  await demoVoices(page, 440);
  await view(page, 'scrittura');
  await clearScore(page, { takes: true });
  await undo(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 660, 1);
  await view(page, 'scrittura');
  const both = await voices(page);
  expect(both).toHaveLength(2);
  await redo(page);
  await undo(page);
  expect((await takes(page)).map(t => t.audio).sort()).toEqual(both);
  await redo(page);
  expect(await voices(page)).toEqual(both);
  const file = await download(page, () => exportMenu(page, 'project'));
  const manifest = await (await JSZip.loadAsync(file.buffer)).file('manifest.json').async('string');
  for (const id of both) expect(manifest).not.toContain(id);
  // Lasciare il documento chiude la questione, senza aspettare la riapertura.
  await newDoc(page);
  await expect.poll(() => voices(page)).toEqual([]);
});

test('stesso documento in due schede: chi ha eliminato può ancora annullare; chiusa la sua scheda, si cancella', async ({ page, context }) => {
  await demoVoices(page, 440);
  await view(page, 'scrittura');
  await clearScore(page, { takes: true });
  const other = await context.newPage();
  await other.goto('./');
  await expect(other.locator('#hswTabWait')).toBeVisible();
  expect(await voices(other)).toHaveLength(1);
  await undo(page);
  expect((await takes(page)).map(t => t.audio)).toEqual(await voices(page));
  await redo(page);
  expect(await voices(other)).toHaveLength(1);
  await page.close();
  await expect(other.locator('html.hs-studio-ready')).toBeAttached();
  await expect.poll(() => voices(other)).toEqual([]);
});

test('elenco superato: non si cancella un file che una take cita ancora, né un suono della Biblioteca', async ({ page }) => {
  await demoVoices(page, 440);
  await importSound(page);
  const before = await files(page);
  expect(before).toHaveLength(2);
  await page.evaluate(ids => { const { state, persist } = window.HSW.studioApi; state.project.pendingAudioDelete = ids; return persist(); }, before);
  await reopen(page);
  await expect.poll(async () => (await all(page, 'projects'))[0].pendingAudioDelete).toEqual([]);
  expect(await files(page)).toEqual(before);
});

test('cancellazione non riuscita sul momento: si completa alla riapertura, anche se si apre un altro documento', async ({ page }) => {
  await demoVoices(page, 440, 660);
  const b = await voiceOf(page, 'bdemob');
  await page.evaluate(() => {
    const del = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function () {
      if (this.name === 'audio') throw new DOMException('archivio occupato (simulato)', 'UnknownError');
      return del.apply(this, arguments);
    };
  });
  await page.locator('.hs-rec-item').first().click();
  await (await takeItem(page.locator('.hs-take'), 'Delete')).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Eliminazione non riuscita');
  await view(page, 'scrittura');
  await newDoc(page);
  expect(await voices(page)).toHaveLength(2);
  await reopen(page); // si riapre il documento nuovo, non quello della voce
  await expect(page.locator('#hswTitle')).not.toHaveValue(/Una mattina/);
  await expect.poll(() => voices(page)).toEqual([b]);
});

test('«Elimina i documenti da questo browser» dopo aver riaperto la pagina: con i testi spariscono voci, progetti e suoni propri', async ({ page }) => {
  await demoVoices(page, 440);
  await importSound(page);
  await view(page, 'scrittura');
  await reopen(page); // i documenti c'erano già: in questa pagina non se ne crea nessuno
  expect(await files(page)).toHaveLength(2);
  await page.locator('#hswPrivacyBtn').click();
  await page.locator('#hswClearBtn').click();
  await page.locator('#confirmOk').click();
  await expect.poll(async () => [await files(page), await all(page, 'projects')]).toEqual([[], []]);
});

test('eliminare anche l’ultimo documento toglie le sue voci, non i suoni propri della Biblioteca', async ({ page }) => {
  await demoVoices(page, 440);
  await importSound(page);
  const sound = await files(page, 'user-sample');
  await view(page, 'scrittura');
  await page.locator('#hswBrand').click();
  for (const left of ['Benvenuto in VoceVersa', 'Senza titolo']) { // tolto l'ultimo, se ne crea uno vuoto
    await page.locator('#docList .doc-item.active [data-hsw-upstream-title="Delete"]').click();
    await page.locator('#confirmOk').click();
    await expect(page.locator('#docList .doc-item-title')).toHaveText(left);
  }
  await page.waitForTimeout(500);
  expect(await files(page)).toEqual(sound);
  expect((await all(page, 'projects')).filter(p => p.takes.length)).toEqual([]);
});

test('registrazioni eliminate con una versione precedente: alla prima apertura spariscono, in tutti i documenti e solo loro', async ({ page }) => {
  await demoVoices(page, 440);
  await importSound(page);
  await view(page, 'scrittura');
  await newDoc(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 660, 1);
  const kept = await files(page), [a, b] = (await all(page, 'projects')).map(p => p.docId);
  expect(kept).toHaveLength(3);
  // «in-arrivo»: un progetto che un'altra scheda sta aprendo; i file si scrivono prima del progetto.
  await neverOpened(page);
  await reopenFromOld(page, 13, { resto1: a, resto2: a, resto3: b, 'in-arrivo': 'documento-in-arrivo' });
  await expect.poll(() => files(page)).toEqual([...kept, 'in-arrivo'].sort());
  // Una volta sola: un file che perde il riferimento in seguito non è per forza una registrazione eliminata.
  await reopenFromOld(page, 13, { dopo: a });
  await page.waitForTimeout(500);
  expect(await files(page)).toEqual([...kept, 'dopo', 'in-arrivo'].sort());
});

test('eliminate da poche ore: una scheda con la versione precedente può ancora annullare, si aspetta un’altra apertura', async ({ page }) => {
  await demoVoices(page, 440);
  await view(page, 'scrittura');
  await clearScore(page, { takes: true });
  await neverOpened(page);
  await reopenFromOld(page, 11);
  await page.waitForTimeout(500);
  expect(await voices(page)).toHaveLength(1);
  await reopenFromOld(page, 13);
  await expect.poll(() => voices(page)).toEqual([]);
});
