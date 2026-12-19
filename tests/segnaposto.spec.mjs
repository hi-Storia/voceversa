// Montaggio: suoni da reperire. Ogni effetto o ambiente senza campione ha un
// segnaposto visibile nella sua traccia, che non cambia durata, silenzi, clip,
// livelli né l'audio; si completa importando un file o dalla biblioteca e
// l'indicazione originale resta la stessa (id, brano, punto, descrizione).
import { test, expect } from '@playwright/test';
import { track } from './helpers.mjs';
import { view, timeline, importVoice, studioState, exportAudio, menuItem } from './studio-helpers.mjs';
import { cupolotta, effetto, addCue, form, save, clickAfter, B } from './cupolotta.mjs';
import { compositionKey } from '../custom/studio/model.js';
import { toneWav } from './audio-fixtures.mjs';

const strip = tl => ({ key: compositionKey(tl), duration: +tl.duration.toFixed(4), clips: tl.clips.map(c => [c.id, c.kind, +c.start.toFixed(4), +c.duration.toFixed(4), c.gain]), sections: tl.sections.map(s => [s.kind, +s.start.toFixed(3), +s.end.toFixed(3)]) });

/** Cupolotta con voce in A e B e un effetto pronto in A (campana). */
async function base(page) {
  await cupolotta(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana del mattino');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 3.0, 'cupolotta-a.wav');
  await importVoice(page, B, 550, 4.0, 'cupolotta-b.wav');
  await view(page, 'scrittura');
}
/** Suoni da reperire in B (inizio con «lascia spazio», punto, fine con «lascia spazio»), ambiente su B–C ed effetto in C (non registrato). */
async function daReperire(page) {
  await effetto(page, { position: 'inizio', relation: 'spazio', note: 'Vento che sale sulla cupola' });
  await effetto(page, { position: 'punto', note: 'Mattoni posati', at: () => clickAfter(page, 'mattone dopo mattone,') });
  await effetto(page, { position: 'fine', relation: 'spazio', note: 'Un colpo di cazzuola' });
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Cantiere medievale');
  await form(page).locator('input[name=span]').fill('2');
  await save(page);
  await effetto(page, { n: 2, position: 'inizio', note: 'Luce che entra dall\'oculo' });
}

test('segnaposto: visibili nelle tracce, senza forma d\'onda, durata e audio invariati, avviso prima di esportare', async ({ page }) => {
  const t = track(page);
  await base(page);
  await view(page, 'montaggio');
  const before = strip(await timeline(page));
  const wavBefore = (await exportAudio(page, 'master', { credits: false })).buffer;
  await view(page, 'scrittura');
  await daReperire(page);
  await view(page, 'montaggio');
  const tl = await timeline(page);
  // Nessun effetto su durata, silenzi, clip, livelli, programmazione audio.
  expect(strip(tl)).toEqual(before);
  expect(tl.missing.map(m => [m.kind, m.track, m.where, m.letter])).toEqual([
    ['effetto', 'effetti', 'inizio', 'B'], ['effetto', 'effetti', 'punto', 'B'], ['effetto', 'effetti', 'fine', 'B'], ['effetto', 'effetti', 'inizio', 'C'], ['ambiente', 'ambienti', 'scena', 'B']]);
  // Nella sua traccia, riconoscibile, senza forma d'onda.
  await expect(page.locator('.hs-lane-effetti .hs-missing')).toHaveCount(4);
  await expect(page.locator('.hs-lane-ambienti .hs-missing')).toHaveCount(1);
  await expect(page.locator('.hs-missing canvas')).toHaveCount(0);
  const ph = page.locator('.hs-missing', { hasText: 'Vento che sale sulla cupola' });
  await expect(ph).toContainText('Da reperire');
  await expect(ph).toHaveAttribute('data-category', 'punto'); // un effetto è un istante: marcatore, non banda
  await expect(page.locator('.hs-lane-ambienti .hs-missing')).toHaveAttribute('data-category', 'intervallo');
  const style = await ph.locator('.hs-missing-chip').evaluate(e => { const s = getComputedStyle(e); return { bg: s.backgroundImage, border: s.borderStyle }; });
  expect(style.bg).toContain('repeating-linear-gradient');
  expect(style.border).toBe('dashed');
  // Ambiente: la scena dei brani B e C, senza una durata inventata.
  const amb = await page.locator('.hs-lane-ambienti .hs-missing').boundingBox();
  const sec = await page.locator('.hs-sec-brano').evaluateAll(n => n.map(e => e.getBoundingClientRect()).map(r => [r.left, r.right]));
  expect(Math.abs(amb.x - sec[1][0])).toBeLessThan(3);
  expect(Math.abs(amb.x + amb.width - sec[2][1])).toBeLessThan(3);
  // Nessuna sovrapposizione con le clip reali della stessa traccia.
  const boxes = await page.locator('.hs-lane-effetti').evaluate(l => [...l.querySelectorAll('.hs-clip, .hs-missing')].map(e => e.getBoundingClientRect()).map(r => [r.left, r.right, r.top, r.bottom]));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    expect(a[0] < b[1] - 1 && b[0] < a[1] - 1 && a[2] < b[3] - 1 && b[2] < a[3] - 1).toBe(false);
  }
  await page.locator('#hsHelpBtn').click(); // legenda nell'Aiuto
  await expect(page.locator('#hsHelp .lg-missing')).toHaveCount(2); // istante e tratto
  await expect(page.locator('#hsHelp .lg-missing-span')).toBeVisible();
  await page.keyboard.press('Escape');
  // Esportazione: avviso non bloccante, la bozza si esporta e l'audio è identico.
  await page.locator('#hsExportAudio').click();
  await expect(page.locator('#hsExpMaterials')).toContainText('5 suoni da reperire');
  await expect(page.locator('#hsExpMaterials')).not.toContainText('sincronizzare'); // l'unico effetto in un punto non ha ancora il suono
  await expect(page.locator('#hsExpGo')).toBeEnabled();
  await page.locator('#hsExport .modal-footer button', { hasText: 'Annulla' }).click();
  const wavAfter = (await exportAudio(page, 'master', { credits: false })).buffer;
  expect(Buffer.compare(wavAfter, wavBefore)).toBe(0);
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});

test('completare un segnaposto: biblioteca e file importato, stati, Partitura, annulla, togli il suono, ricarica', async ({ page }) => {
  const t = track(page);
  await base(page);
  await daReperire(page);
  let s = await studioState(page);
  const cueOf = note => s.project.cues.find(c => c.note === note);
  const inizio = cueOf('Vento che sale sulla cupola'), punto = cueOf('Mattoni posati');
  const anchorBefore = s.project.anchors[punto.id];
  await view(page, 'montaggio');
  // Dettaglio: descrizione completa, rapporto con la voce, azioni.
  await page.locator('.hs-missing', { hasText: 'Vento che sale sulla cupola' }).click();
  const insp = page.locator('#hsInspector');
  await expect(insp.locator('#hsSoundState')).toHaveText('Da reperire');
  await expect(insp).toContainText('Vento che sale sulla cupola');
  await expect(insp).toContainText('lascia spazio al suono');
  await expect(insp.locator('#hsMissImport')).toHaveText('Importa un file audio');
  await expect(insp.locator('#hsMissLibrary')).toHaveText('Scegli dalla biblioteca');
  // Biblioteca chiusa senza scegliere: il segnaposto resta.
  await insp.locator('#hsMissLibrary').click();
  await expect(page.locator('#hsLibrary')).toBeVisible();
  await page.locator('#hsLibrary .modal-header button').click();
  await expect(page.locator('.hs-missing')).toHaveCount(5);
  // Scelta dalla biblioteca: diventa una clip; l'indicazione è la stessa.
  const voiceB0 = (await timeline(page)).clips.find(c => c.id === 'v-' + s.brani[B].id).start;
  await insp.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="reg-porta-armadio"] button', { hasText: 'Usa questo suono' }).click();
  await expect(page.locator('.hs-missing')).toHaveCount(4);
  await expect(page.locator(`.hs-clip[data-clip="c-${inizio.id}"]`)).toBeVisible();
  await expect(page.locator('#hsSoundState')).toHaveText('Pronto');
  s = await studioState(page);
  expect(s.project.cues.find(c => c.id === inizio.id)).toMatchObject({ id: inizio.id, brano: inizio.brano, note: 'Vento che sale sulla cupola', position: 'inizio', relation: 'spazio', sample: 'reg-porta-armadio' });
  // «Lascia spazio al suono» all'inizio: ora che il suono c'è, la voce comincia dopo.
  let tl = await timeline(page);
  expect(tl.clips.find(c => c.id === 'v-' + s.brani[B].id).start).toBeGreaterThan(voiceB0 + 0.1);
  // Annulla del montaggio: torna da reperire; Ripeti.
  await page.locator('#hsUndoMix').click();
  await expect(page.locator('.hs-missing')).toHaveCount(5);
  expect((await studioState(page)).project.cues.find(c => c.id === inizio.id).sample).toBeUndefined();
  await page.locator('#hsRedoMix').click();
  await expect(page.locator('.hs-missing')).toHaveCount(4);
  // File importato per l'effetto in un punto: resta da sincronizzare, il punto nel testo non cambia.
  await page.locator('.hs-missing', { hasText: 'Mattoni posati' }).click();
  // Un file non audio: il segnaposto resta, con il motivo.
  let chooser = page.waitForEvent('filechooser');
  await page.locator('#hsMissImport').click();
  await (await chooser).setFiles({ name: 'appunti.txt', mimeType: 'text/plain', buffer: Buffer.from('non è audio') });
  await expect(page.locator('#hsMixStatus')).toContainText('resta da reperire');
  await expect(page.locator('.hs-missing', { hasText: 'Mattoni posati' })).toBeVisible();
  chooser = page.waitForEvent('filechooser');
  await page.locator('#hsMissImport').click();
  await (await chooser).setFiles({ name: 'mattoni-posati.wav', mimeType: 'audio/wav', buffer: toneWav(1200, 0.6) });
  await expect(page.locator(`.hs-clip[data-clip="c-${punto.id}"]`)).toBeVisible();
  await expect(page.locator('#hsSoundState')).toHaveText('Da sincronizzare');
  await expect(page.locator('#hsSync')).toBeVisible();
  s = await studioState(page);
  expect(s.project.anchors[punto.id]).toEqual(anchorBefore);
  expect(s.project.cues.find(c => c.id === punto.id).sample).toMatch(/^u/);
  await page.locator('#hsExportAudio').click();
  await expect(page.locator('#hsExpMaterials')).toContainText('3 suoni da reperire');
  await expect(page.locator('#hsExpMaterials')).toContainText('1 effetto da sincronizzare');
  await page.locator('#hsExport .modal-footer button', { hasText: 'Annulla' }).click();
  await page.locator(`.hs-clip[data-clip="c-${punto.id}"]`).click();
  // Sincronizzazione: la testina è a 0:00, fuori dalla voce del brano: si chiede conferma,
  // dicendo dove andrebbe l'effetto; confermando, la posizione scelta resta quella. Lo stato diventa «Pronto».
  await page.locator('#hsSyncHere').click();
  await expect(page.locator('#hsAsk')).toContainText('prima dell’inizio della voce del brano');
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsSoundState')).toHaveText('Pronto');
  // Togli il suono: torna da reperire; la sincronizzazione resta per quando torna.
  await (await menuItem(page, 'hsSoundRemove')).click();
  await expect(page.locator('.hs-missing', { hasText: 'Mattoni posati' })).toBeVisible();
  await expect(page.locator('#hsSoundState')).toHaveText('Da reperire');
  s = await studioState(page);
  expect(s.project.edits['c-' + punto.id].sync).toBeTruthy();
  tl = await timeline(page);
  expect(tl.unusedEdits).toEqual([]);
  await page.locator('#hsUndoMix').click();
  await expect(page.locator(`.hs-clip[data-clip="c-${punto.id}"]`)).toBeVisible();
  // Brano non ancora registrato: detto nel dettaglio.
  await page.locator('.hs-missing', { hasText: 'Luce che entra' }).click();
  await expect(page.locator('#hsMissNotRecorded')).toContainText('non è ancora registrato');
  // Nella Partitura il suono scelto appare nell'indicazione.
  await view(page, 'scrittura');
  const card = page.locator('.hs-brano').nth(B);
  await card.locator('.hs-brano-sel').click();
  await expect(card.locator('.hs-cue', { hasText: 'Vento che sale sulla cupola' })).not.toContainText('suono da scegliere');
  await expect(card.locator('.hs-cue', { hasText: 'Cantiere medievale' })).toContainText('suono da scegliere');
  // Ricarica: tutto resta.
  await page.reload();
  await view(page, 'montaggio');
  await expect(page.locator('.hs-missing')).toHaveCount(3);
  await expect(page.locator(`.hs-clip[data-clip="c-${punto.id}"]`)).toBeVisible();
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});
