// Appunti: scheda alternativa alla Partitura nello stesso pannello, per
// capire il testo e prepararne la lettura (dubbi, verifiche, termini,
// pronuncia). Creazione senza Partitura su una parola e su più paragrafi,
// stato scelto dall'autore, domanda conservata, navigazione fra testo e
// appunto, modifiche non salvate conservate, segni senza sovrapposizioni,
// ancoraggio (scrittura, formattazione, paragrafi, taglia e incolla, annulla
// e ripeti, riapertura), brani divisi e uniti, archivio, compatibilità ed
// esportazioni del testo intatte. Interazioni reali sul foglio e nel pannello.
import { test, expect } from '@playwright/test';
import { editor, track, exportAs, download } from './helpers.mjs';
import { view, studioState, exportMenu, externalEdit, openDemo } from './studio-helpers.mjs';
import { clickBefore, clickAfter, dragSelect } from './cupolotta.mjs';
import { torre, openNotes, addNote, noteForm, notesState, appuntiTorre, PARAGRAFI } from './appunti-doc.mjs';

test.describe.configure({ timeout: 120_000 });

/**
 * Sovrapposizioni sul foglio: segni degli appunti (e «+ Appunto») su parole
 * del testo o fra loro.
 */
const overlaps = page => page.evaluate(() => {
  const ed = document.querySelector('.paper-editor-input');
  const words = [];
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode, re = /\S+/g; let m;
    while ((m = re.exec(n.data))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); for (const b of r.getClientRects()) if (b.width > 0) words.push({ t: m[0], b }); }
  }
  const marks = [...document.querySelectorAll('.hs-nmark, #hsNoteMargin, .hs-mgroup, .hs-mstart, .hs-mmark')].map(e => ({ e, b: e.getBoundingClientRect() })).filter(x => x.b.width > 0);
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
  const out = [];
  marks.forEach((m, i) => {
    for (const x of words) if (hit(m.b, x.b)) { out.push(`${m.e.className} su «${x.t}»`); break; }
    marks.forEach((o, j) => { if (j > i && hit(m.b, o.b)) out.push(`${m.e.className} su ${o.e.className}`); });
  });
  return { out, marks: marks.length };
});

test('senza Partitura: appunto su una parola e su più paragrafi, stato scelto dall’autore, domanda conservata, testo intatto', async ({ page }) => {
  const t = track(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await torre(page);
  const html0 = await editor(page).innerHTML();
  await expect(page.locator('#hsNotes .hs-empty')).toContainText('Nessun appunto');
  await expect(page.locator('#hsScore')).toBeHidden();
  await expect(page.locator('#hsScoreBtn')).toContainText('Appunti');
  // Clic nella parola: «+ Appunto» accanto al testo, il pannello dice su che cosa.
  await clickBefore(page, 'embrici');
  await expect(page.locator('#hsNoteTarget')).toHaveText('Dalla parola del cursore «embrici»');
  await expect(page.locator('#hsNoteMargin')).toBeVisible();
  await page.locator('#hsNoteMargin').click();
  const f = noteForm(page);
  await expect(f.locator('#hsNoteRef')).toHaveText('«embrici»');
  // Nessun campo obbligatorio: la domanda, lo stato «da verificare».
  await f.locator('textarea[name=question]').fill('Che cosa sono gli embrici? Si dice èmbrici o embrìci?');
  await f.locator('input[name=hs-note-status][value=verificare]').check();
  await f.locator('#hsNoteSave').click();
  let s = await notesState(page);
  expect(s.notes).toEqual([expect.objectContaining({ status: 'verificare', kind: 'note', at: 'embrici', question: 'Che cosa sono gli embrici? Si dice èmbrici o embrìci?' })]);
  expect(s.brani).toEqual([]);
  expect(s.cues).toBe(0);
  const card = page.locator('.hs-note').first();
  await expect(card).toContainText('«embrici»');
  await expect(card).toContainText('Da verificare');
  await expect(page.locator('.hs-nmark')).toHaveCount(1);
  await expect(page.locator('.hs-nmark')).toHaveText('1?');
  // Risposta e fonte non cambiano lo stato; la domanda resta.
  await card.locator('[data-note-op=edit]').click();
  await f.locator('textarea[name=answer]').fill('Tegole piane con i bordi rialzati. L’accento è sulla prima sillaba: èmbrici.');
  await f.locator('input[name=source]').fill('Vocabolario della lingua italiana, voce «embrice»');
  await f.locator('#hsNoteSave').click();
  s = await notesState(page);
  expect(s.notes[0]).toMatchObject({ status: 'verificare', question: 'Che cosa sono gli embrici? Si dice èmbrici o embrìci?', source: 'Vocabolario della lingua italiana, voce «embrice»' });
  // Verificato per scelta: la domanda iniziale resta accanto alla risposta.
  await page.locator('.hs-note').first().locator('[data-note-op=edit]').click();
  await f.locator('input[name=hs-note-status][value=verificato]').check();
  await f.locator('#hsNoteSave').click();
  s = await notesState(page);
  expect(s.notes[0]).toMatchObject({ status: 'verificato', question: 'Che cosa sono gli embrici? Si dice èmbrici o embrìci?' });
  await expect(page.locator('.hs-note.expanded dl')).toContainText('Che cosa sono gli embrici?');
  await expect(page.locator('.hs-note.expanded dl')).toContainText('Tegole piane');
  await expect(page.locator('.hs-nmark')).toHaveText('1✓');
  // Su più paragrafi: dalla selezione.
  await dragSelect(page, 'Gli anziani raccontano', 'fece crollare il campanile');
  await expect(page.locator('#hsNoteTarget')).toContainText('Dalla selezione «Gli anziani raccontano');
  await page.locator('#hsNoteMargin').click();
  await f.locator('textarea[name=question]').fill('Chiedere in parrocchia se la storia è documentata.');
  await f.locator('#hsNoteSave').click();
  s = await notesState(page);
  expect(s.notes[1].at).toBe('Gli anziani raccontano che l’abbiano voluta i monaci di San Clemente.\nNel 1703 un terremoto fece crollare il campanile');
  expect(s.notes[1].status).toBe('nota');
  // Ordine del testo: l'appunto sulla parola è il numero 1, il secondo il 2.
  await expect(page.locator('.hs-nmark')).toHaveText(['1✓', '2•']);
  // Nulla sopra le parole o sugli altri segni.
  const o = await overlaps(page);
  expect(o.out).toEqual([]);
  // Il testo dell'autore non è cambiato.
  expect(await editor(page).innerHTML()).toBe(html0);
  expect(t.errors).toEqual([]);
});

test('fra Appunti e Partitura, fra testo e appunto: le modifiche non salvate non si perdono', async ({ page }) => {
  const t = track(page);
  await page.setViewportSize({ width: 1366, height: 768 });
  await torre(page);
  await appuntiTorre(page);
  await expect(page.locator('.hs-note')).toHaveCount(4);
  await expect(page.locator('#hsNoteCounts')).toHaveText('4 appunti · 1 da verificare');
  // Dal segno sul foglio all'appunto (la scheda si apre), dall'appunto al testo.
  await page.locator('.hs-nmark').nth(2).click();
  await expect(page.locator('.hs-note.expanded')).toContainText('«Pax intrantibus»');
  await expect(page.locator('.hs-nhl.hs-nhl-on')).toHaveCount(1);
  // Il cursore nel testo di un appunto: la sua scheda si apre.
  await clickBefore(page, 'embrici');
  await expect(page.locator('.hs-note.expanded')).toContainText('«embrici»');
  await expect(page.locator('.hs-note.current')).toHaveCount(1);
  // Modifica non salvata: passando alla Partitura si sospende, tornando si riprende com'era.
  await page.locator('.hs-note.expanded [data-note-op=edit]').click();
  const f = noteForm(page);
  await f.locator('textarea[name=answer]').fill('Bozza: chiedere anche al restauratore.');
  await page.locator('#hsTabPartitura').click();
  await expect(page.locator('#hsScore')).toBeVisible();
  await expect(page.locator('#hsScoreBtn')).toContainText('Partitura');
  await page.locator('#hsTabAppunti').click();
  await expect(page.locator('#hsNotePending')).toContainText('Modifica in sospeso');
  await expect(page.locator('#hsNotePending')).toContainText('«embrici»');
  await expect(f).toHaveCount(0);
  await page.locator('#hsNotePendingResume').click();
  await expect(f.locator('textarea[name=answer]')).toHaveValue('Bozza: chiedere anche al restauratore.');
  // Con il modulo aperto il cursore si sposta liberamente (per scegliere il testo): il modulo resta.
  await clickBefore(page, 'Pax intrantibus');
  await page.waitForTimeout(300);
  await expect(f).toHaveCount(1);
  // Un altro appunto scelto dal foglio (il segno «?» di «nel 1287»): il modulo si sospende, nulla è perso.
  await page.locator('button.hs-nmark', { hasText: '?' }).click();
  await expect(page.locator('#hsNotePending')).toBeVisible();
  await expect(page.locator('.hs-note.expanded')).toContainText('«nel 1287»');
  // Un nuovo appunto mentre l'altro ha modifiche: si chiede (Salva, Scarta, Riprendi).
  await page.locator('#hsNotePendingResume').click();
  await clickBefore(page, 'stadera');
  await page.locator('#hsNoteNewBtn').click();
  await expect(page.locator('#hsNoteGuard')).toContainText('modifiche non salvate');
  await page.locator('#hsNoteGuard').getByRole('button', { name: 'Continua a modificare' }).click();
  await expect(f.locator('textarea[name=answer]')).toHaveValue('Bozza: chiedere anche al restauratore.');
  // Cambio di ambiente con la bozza: la stessa finestra della Partitura.
  await page.locator('#hsNav [data-view=registrazione]').click();
  await expect(page.locator('#hsDraftDlg')).toContainText('appunto non salvato su «embrici»');
  await page.locator('#hsDraftCancel').click();
  await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'scrittura');
  await page.locator('#hsNav [data-view=registrazione]').click();
  await page.locator('#hsDraftSave').click();
  await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'registrazione');
  const s = await notesState(page);
  expect(s.notes.find(n => n.at === 'embrici')).toMatchObject({ answer: 'Bozza: chiedere anche al restauratore.', question: 'Che cosa sono gli embrici? Si dice èmbrici o embrìci?', status: 'verificato' });
  // Una bozza nella Partitura e una negli Appunti: due decisioni, nell'ordine.
  await view(page, 'scrittura');
  await expect(page.locator('#hsNotes')).toBeVisible();
  await page.locator('.hs-note').nth(1).locator('[data-note-op=edit]').click();
  await f.locator('input[name=source]').fill('Guida del 1980, p. 12');
  await page.locator('#hsNav [data-view=montaggio]').click();
  await page.locator('#hsDraftDiscard').click();
  await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'montaggio');
  expect((await notesState(page)).notes[1].source).toBe('Archivio comunale (da consultare)');
  expect(t.errors).toEqual([]);
});

test('ancoraggio: scrittura, grassetto, paragrafi, taglia e incolla, annulla e ripeti, riapertura, modifica fatta altrove', async ({ page, context }) => {
  const t = track(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await torre(page);
  await addNote(page, { word: 'embrici', question: 'Significato?' });
  await addNote(page, { from: 'nel 1287', to: 'nel 1287', question: 'Data da verificare', status: 'verificare' });
  const at = async () => (await notesState(page)).notes.map(n => n.at);
  expect(await at()).toEqual(['embrici', 'nel 1287']);
  // Testo scritto prima, e subito dopo la parola.
  await clickBefore(page, 'La torre fu');
  await page.keyboard.type('Ieri e oggi. ');
  await clickAfter(page, 'il borgo era');
  await page.keyboard.type(' già');
  expect(await at()).toEqual(['embrici', 'nel 1287']);
  // Grassetto sulla parola: il riferimento non cambia (la formattazione non conta).
  await dragSelect(page, 'embrici', 'embrici');
  await page.keyboard.press('Control+b');
  await expect(editor(page).locator('b, strong').filter({ hasText: 'embrici' })).toHaveCount(1);
  expect(await at()).toEqual(['embrici', 'nel 1287']);
  // Un paragrafo nuovo prima e poi tolto.
  await clickAfter(page, 'La torre del borgo');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Introduzione.');
  expect(await at()).toEqual(['embrici', 'nel 1287']);
  for (let i = 0; i < 'Introduzione.'.length + 1; i++) await page.keyboard.press('Backspace');
  expect(await at()).toEqual(['embrici', 'nel 1287']);
  // Annulla e ripeti del foglio: il riferimento segue ogni stato.
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Control+z'); await page.waitForTimeout(80); expect(await at()).toEqual(['embrici', 'nel 1287']); }
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Control+y'); await page.waitForTimeout(80); expect(await at()).toEqual(['embrici', 'nel 1287']); }
  // Taglia: il testo non c'è più, l'appunto resta (da riposizionare); Annulla lo rimette al suo posto.
  await dragSelect(page, 'embrici', 'embrici');
  await page.keyboard.press('Control+x');
  // (Il browser può lasciare uno spazio al posto della parola: il riferimento non ha più parole.)
  await expect.poll(async () => (await notesState(page)).notes[0].at.trim()).toBe('');
  await expect(page.locator('#hsNoteCounts')).toContainText('1 da riposizionare');
  // La scheda mostra l'ultimo testo conosciuto e lo stato «da riposizionare».
  await expect(page.locator('.hs-note.hs-note-lost')).toContainText('«embrici»');
  await expect(page.locator('.hs-note.hs-note-lost')).toContainText('da riposizionare');
  await expect(page.locator('.hs-nmark')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect.poll(at).toEqual(['embrici', 'nel 1287']);
  // Taglia e incolla altrove: l'appunto non si sposta da sé; si riposiziona sulla selezione.
  await dragSelect(page, 'embrici', 'embrici');
  await page.keyboard.press('Control+x');
  await clickAfter(page, 'bilancia a stadera');
  await page.keyboard.type(' ');
  await page.keyboard.press('Control+v');
  await expect.poll(async () => (await notesState(page)).text).toMatch(/stadera\s+embrici/);
  expect((await notesState(page)).notes[0].at.trim()).toBe('');
  // (La scheda può essere già aperta: il cursore era nel suo testo.)
  const lostCard = page.locator('.hs-note.hs-note-lost');
  if (!(await lostCard.evaluate(e => e.classList.contains('expanded')))) await lostCard.locator('.hs-note-sel').click();
  await expect(page.locator('.hs-note-lostmsg')).toBeVisible();
  await dragSelect(page, 'embrici', 'embrici');
  await page.locator('.hs-note.hs-note-lost [data-note-op=repos]').click();
  let s = await notesState(page);
  expect(s.notes.map(n => n.at).sort()).toEqual(['embrici', 'nel 1287']);
  expect(s.notes.every(n => !n.lost)).toBe(true);
  await expect(page.locator('.hs-nmark')).toHaveCount(2);
  // Riapertura: tutto come prima.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await openNotes(page);
  s = await notesState(page);
  expect(s.notes.map(n => n.at).sort()).toEqual(['embrici', 'nel 1287']);
  await expect(page.locator('.hs-nmark')).toHaveCount(2);
  // Modifica fatta altrove (la parola sostituita): l'appunto resta, senza riferimento, con un avviso; l'altro è ritrovato.
  await externalEdit(page, [['<b>embrici</b>', 'di ferro']]);
  await expect(page.locator('.notification')).toContainText('Il testo di un appunto non è stato ritrovato');
  await openNotes(page);
  s = await notesState(page);
  expect(s.notes.find(n => n.question === 'Significato?')).toMatchObject({ at: null, lost: true });
  expect(s.notes.find(n => n.question === 'Data da verificare').at).toBe('nel 1287');
  await expect(page.locator('.hs-note.hs-note-lost')).toContainText('«embrici»');
  // Eliminazione esplicita, annullabile.
  await page.locator('.hs-note.hs-note-lost [data-note-op=delete]').click();
  await expect(page.locator('.hs-note')).toHaveCount(1);
  await expect(page.locator('#hsPanelUndo')).toContainText('eliminato');
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-note')).toHaveCount(2);
  expect(t.errors).toEqual([]);
});

test('brani divisi e uniti con un appunto a cavallo: un solo appunto, mai troncato né duplicato', async ({ page }) => {
  const t = track(page);
  await torre(page);
  // Prima gli appunti, poi la Partitura.
  await addNote(page, { from: 'Gli anziani raccontano', to: 'fece crollare il campanile', question: 'Storia documentata?', reminder: 'leggere piano: è una leggenda' });
  await addNote(page, { from: 'Pax intrantibus', to: 'Pax intrantibus', question: 'Pronuncia', reminder: 'pax intràntibus' });
  const before = await notesState(page);
  await page.locator('#hsTabPartitura').click();
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(5);
  // In Partitura i segni degli appunti non ci sono (il foglio mostra i brani).
  await expect(page.locator('.hs-nmark')).toHaveCount(0);
  // Divisione del brano C (secondo paragrafo) prima di «Gli anziani»: con a capo.
  await clickBefore(page, 'Gli anziani raccontano');
  await page.locator('#hsCutMargin').click();
  await page.locator('#hsSplitOk').click();
  await expect(page.locator('.hs-brano')).toHaveCount(6);
  let s = await notesState(page);
  expect(s.notes.map(n => [n.id, n.at])).toEqual(before.notes.map(n => [n.id, n.at]));
  // Unione con il precedente, annullata e ripetuta.
  await page.locator('.hs-brano').nth(3).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=merge-prev]').click();
  await expect(page.locator('.hs-brano')).toHaveCount(5);
  s = await notesState(page);
  expect(s.notes.map(n => [n.id, n.at])).toEqual(before.notes.map(n => [n.id, n.at]));
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(6);
  s = await notesState(page);
  expect(s.notes.map(n => [n.id, n.at])).toEqual(before.notes.map(n => [n.id, n.at]));
  // Svuotare la Partitura non tocca gli appunti.
  await page.locator('#hsClearScore').click();
  await expect(page.locator('#hsClearNotes')).toContainText('Gli appunti (2)');
  await page.locator('#hsClearCues').check({ force: true }).catch(() => {});
  await page.locator('#hsClearGo').click();
  await expect(page.locator('.hs-brano')).toHaveCount(0);
  s = await notesState(page);
  expect(s.notes.map(n => [n.id, n.at])).toEqual(before.notes.map(n => [n.id, n.at]));
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(6);
  // In Registrazione l'appunto a cavallo compare nei due brani, come uno solo.
  await view(page, 'registrazione');
  const id = before.notes[0].id;
  for (const letter of ['D', 'E']) {
    await page.locator('.hs-rec-item').filter({ has: page.locator('.hs-letter', { hasText: new RegExp(`^${letter}$`) }) }).click();
    await expect(page.locator('.hs-reading .hsw-kicker')).toContainText(`Brano ${letter}`);
    await expect(page.locator(`#hsPrep [data-note="${id}"]`)).toContainText('prosegue in un altro brano');
    await expect(page.locator('.hs-sc-mnote-prep')).toContainText('leggere piano');
  }
  expect((await notesState(page)).notes).toHaveLength(2);
  expect(t.errors).toEqual([]);
});

test('archivio del progetto, progetti precedenti, esportazioni del testo intatte', async ({ page, browser }) => {
  const t = track(page);
  await torre(page);
  const exports = {};
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) exports[k] = (await exportAs(page, k)).buffer.toString('utf8');
  await appuntiTorre(page);
  // Le esportazioni del testo non contengono nulla degli appunti.
  for (const k of Object.keys(exports)) expect((await exportAs(page, k)).buffer.toString('utf8'), k).toBe(exports[k]);
  const before = await notesState(page);
  // Archivio riaperto in un browser pulito: appunti, stati e riferimenti come prima.
  const zip = await download(page, () => exportMenu(page, 'project'));
  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage();
  const t2 = track(fresh);
  await (await import('./helpers.mjs')).openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
  await expect(fresh.locator('#hsAside')).toBeVisible();
  await openNotes(fresh);
  await expect(fresh.locator('.hs-note')).toHaveCount(4);
  const after = await notesState(fresh);
  expect(after.notes.map(({ id, ...n }) => n)).toEqual(before.notes.map(({ id, ...n }) => n));
  await expect(fresh.locator('.hs-nmark')).toHaveText(['1?', '2✓', '3✓', '4•']);
  await ctx.close();
  expect(t2.errors).toEqual([]);
  // Progetto precedente (senza il campo degli appunti) e progetto d'esempio: si aprono, Appunti vuoto.
  const up = await page.evaluate(async () => { const M = await import(new URL('custom/studio/model.js', document.baseURI).href); return M.upgradeProject({ format: 4, docId: 'x', anchors: { b1: { s: 0, e: 4, v: 1 } }, cues: [] }).notes; });
  expect(up).toEqual([]);
  await page.locator('#hsTabPartitura').click();
  await openDemo(page);
  await openNotes(page);
  await expect(page.locator('#hsNotes .hs-empty')).toBeVisible();
  await page.locator('#hsTabPartitura').click();
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});
