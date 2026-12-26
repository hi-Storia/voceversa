// Partitura: operazioni sulla segmentazione (inserire, dividere, unire,
// spostare l'inizio, rimuovere, svuotare), schede e moduli. Solo interazioni
// reali; il modello si legge solo per verificare.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openApp, newDoc, editor, setContent } from './helpers.mjs';
import { openScore, openBrano, studioState, view, timeline, importVoice } from './studio-helpers.mjs';

test.describe.configure({ timeout: 60_000 });

async function clickIn(page, text, dx = 24) {
  const box = await editor(page).getByText(text, { exact: false }).first().boundingBox();
  await page.mouse.click(box.x + dx, box.y + Math.min(box.height / 2, 12));
  await page.waitForTimeout(250);
}
async function caretEnd(page, text) {
  await clickIn(page, text);
  await page.evaluate(t => { // fine del paragrafo (non della riga visiva)
    const ed = document.querySelector('.paper-editor-input');
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) if (w.currentNode.data.includes(t)) { const n = w.currentNode.parentElement.closest('p,li,h1,h2,h3,blockquote') || w.currentNode.parentElement; const r = document.createRange(); r.selectNodeContents(n); r.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(r); return; }
  }, text);
}
async function state(page) {
  return page.evaluate(() => {
    const S = window.HSW.studioApi.state; window.HSW.studioApi.resolve();
    return { brani: S.resolved.brani.map(b => ({ id: b.id, letter: b.letter, head: b.head, empty: b.empty })), orphans: S.resolved.orphans, cues: S.project.cues.map(c => ({ note: c.note, brano: c.brano })), takes: S.project.takes.map(t => t.brano), text: document.querySelector('.paper-editor-input').innerText };
  });
}
async function branoOp(page, n, op) {
  await page.locator('.hs-brano').nth(n).locator('.hs-brano-menu-btn').click();
  await expect(page.locator('#hsBranoMenu')).toBeVisible();
  await page.locator(`#hsBranoMenu [data-brano-op="${op}"]`).click();
}
async function addNote(page, n, note) {
  await page.locator('.hs-brano').nth(n).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill(note);
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-brano').nth(n)).toContainText(note);
}
const PARAGRAFI = ['Alba sul porto, le barche rientrano.', 'Il mercato apre le sue bancarelle.', 'Un temporale arriva dal mare aperto.', 'La piazza si svuota in pochi minuti.', 'La sera, il silenzio torna sulle strade.'];
async function doc(page, paras = PARAGRAFI) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, paras.map(t => `<p>${t}</p>`).join(''));
  await openScore(page);
}
async function oneEach(page) {
  await page.locator('#hsMarkAllBtn').click();
  return (await state(page)).brani.map(b => b.id);
}

test('«La cupola»: Invio all\'inizio di un brano non lo sposta sulla riga vuota', async ({ page }) => {
  await doc(page, ['La cupola della cattedrale si vedeva da tutta la valle.', 'Gli operai salivano ogni mattina.']);
  const ids = await oneEach(page);
  await addNote(page, 0, 'Vento in quota');
  await clickIn(page, 'La cupola');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter'); // spazio sopra il racconto: il browser copia il marcatore sul paragrafo vuoto
  await page.waitForTimeout(400);
  const s = await state(page);
  expect(s.brani.map(b => b.id)).toEqual(ids);
  expect(s.brani[0].head).toContain('La cupola'); // l'estratto resta quello del racconto
  await expect(page.locator('.hs-brano').first()).toContainText('La cupola della cattedrale');
  await expect(page.locator('.hs-brano.hs-empty-brano')).toHaveCount(0);
});

test('«La cupola» già danneggiata: il brano senza testo si riconosce e si rimuove spostando l\'indicazione', async ({ page }) => {
  await openApp(page);
  // Documento e progetto di una versione precedente. Si scrivono ad applicazione chiusa: aperta,
  // converte il documento e salva il proprio progetto sopra questo.
  await page.goto('./LICENSE.txt');
  await page.evaluate(async () => {
    const data = JSON.parse(localStorage.getItem('tw-docs')), docId = data.currentId;
    Object.assign(data.docs.find(d => d.id === docId), { title: 'La cupola', content: '<p data-hs-brano="bcupolaaaa"><br></p><p data-hs-brano="bcupolabbb">La cupola della cattedrale si vedeva da tutta la valle.</p><p data-hs-brano="bcupolaccc">Un giorno il vento portò la neve.</p>' });
    localStorage.setItem('tw-docs', JSON.stringify(data));
    const p = { format: 2, docId, created: 1, modified: 1, brani: { bcupolaaaa: { head: '' }, bcupolabbb: { head: 'La cupola della cattedrale si vedeva da tutta la valle.' }, bcupolaccc: { head: 'Un giorno il vento portò la neve.' } }, cues: [{ id: 'cq1', brano: 'bcupolaaaa', type: 'interpretazione', note: 'Vento in quota' }], takes: [], selectedTakes: {}, edits: {}, freeClips: [], mix: { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 0.6, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} } };
    await new Promise(res => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => { const t = r.result.transaction('projects', 'readwrite'); t.objectStore('projects').put(p); t.oncomplete = () => { r.result.close(); res(); }; }; });
  });
  await page.goto('./');
  await openScore(page);
  const a = page.locator('.hs-brano').first();
  await expect(a).toHaveClass(/hs-empty-brano/);
  await expect(a).toContainText('senza testo');
  await expect(page.locator('.hs-mgroup').first()).toHaveClass(/hs-empty/);
  // Poco dopo l'apertura il core rimette il cursore nel testo e la Partitura passa alla sua scheda (brano C):
  // se accade dopo aver aperto questa, si riapre.
  const dlg = page.locator('#hsRemoveDlg');
  await expect(async () => {
    if (!await dlg.isVisible()) { await openBrano(page, 0); await a.locator('[data-brano-op=remove-empty]').click({ timeout: 2000 }); }
    await expect(dlg).toContainText('Il brano non ha testo', { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.locator('#hsRemoveDlg input[value=next]')).toBeChecked(); // primo brano: si propone il successivo
  await page.locator('#hsRemoveGo').click();
  let s = await state(page);
  expect(s.brani.map(b => b.id)).toEqual(['bcupolabbb', 'bcupolaccc']);
  expect(s.cues).toEqual([{ note: 'Vento in quota', brano: 'bcupolabbb' }]);
  expect(s.text).toContain('La cupola della cattedrale');
  // Annulla dal pannello: tutto come prima.
  await page.locator('#hsPanelUndoBtn').click();
  s = await state(page);
  expect(s.brani.map(b => b.id)).toEqual(['bcupolaaaa', 'bcupolabbb', 'bcupolaccc']);
  expect(s.cues[0].brano).toBe('bcupolaaaa');
});

test('inserire brani prima del primo, fra due brani e dopo l\'ultimo; dividere un brano', async ({ page }) => {
  await doc(page, ['Introduzione fuori dai brani.', ...PARAGRAFI.slice(0, 3)]);
  // Brani su tre paragrafi (l'introduzione resta fuori).
  for (const t of ['Alba sul porto', 'Il mercato', 'Un temporale']) { await clickIn(page, t); await page.locator('#hsMarkMargin').click(); }
  let s = await state(page);
  const ids = s.brani.map(b => b.id);
  expect(ids).toHaveLength(3);
  await addNote(page, 1, 'Mercato vivace');
  // Fra A e B: nuovo paragrafo alla fine di A, testo, «+ Brano» accanto.
  await caretEnd(page, 'Alba sul porto');
  await page.keyboard.press('Enter');
  await expect(page.locator('#hsMarkMargin')).toHaveCount(0); // paragrafo vuoto: ancora niente
  await expect(page.locator('#hsStartTarget')).toContainText('Paragrafo vuoto');
  await page.keyboard.type('Le reti stese al sole.');
  await page.waitForTimeout(300);
  await expect(page.locator('#hsMarkMargin')).toBeVisible();
  await page.locator('#hsMarkMargin').click();
  s = await state(page);
  expect(s.brani).toHaveLength(4);
  expect(s.brani[1].head).toContain('Le reti stese');
  expect([s.brani[0].id, s.brani[2].id, s.brani[3].id]).toEqual(ids); // identificativi invariati, lettere aggiornate
  expect(s.cues).toEqual([{ note: 'Mercato vivace', brano: ids[1] }]);
  await expect(page.locator('.hs-brano').nth(2)).toContainText('Brano C');
  // Prima del primo: dall'introduzione.
  await clickIn(page, 'Introduzione');
  await page.locator('#hsMarkMargin').click();
  // Dopo l'ultimo: un paragrafo nuovo in fondo.
  await caretEnd(page, 'Un temporale');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Epilogo scritto adesso.');
  await page.waitForTimeout(300);
  await page.locator('#hsMarkBtn').click();
  // Divisione di un brano con più paragrafi (B ora ha «Il mercato…» e, dopo un Invio, un secondo paragrafo).
  await caretEnd(page, 'Il mercato');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Le voci dei venditori.');
  await page.waitForTimeout(300);
  await page.locator('#hsMarkMargin').click();
  s = await state(page);
  expect(s.brani.map(b => b.head.slice(0, 12))).toEqual(['Introduzione', 'Alba sul por', 'Le reti stes', 'Il mercato a', 'Le voci dei ', 'Un temporale', 'Epilogo scri']);
  expect(new Set(s.brani.map(b => b.id)).size).toBe(7);
  expect(s.orphans).toEqual([]);
  expect(s.cues[0].brano).toBe(ids[1]);
  // Ricaricamento.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect((await state(page)).brani).toHaveLength(7);
});

test('rimuovere il primo, l\'ultimo e l\'unico brano: il testo resta, i materiali vanno dove si sceglie', async ({ page }) => {
  await doc(page);
  const ids = await oneEach(page);
  const text0 = (await state(page)).text;
  await addNote(page, 0, 'Apertura');
  // Primo, con materiali: dialogo; si eliminano.
  await branoOp(page, 0, 'remove');
  await expect(page.locator('#hsRemoveDlg')).toContainText('resta nel documento, libero');
  await page.locator('#hsRemoveDlg input[value=delete]').check();
  await expect(page.locator('#hsRemoveDlg .hs-status')).toBeVisible();
  await page.locator('#hsRemoveGo').click();
  let s = await state(page);
  expect(s.brani.map(b => b.id)).toEqual(ids.slice(1));
  expect(s.cues).toEqual([]);
  expect(s.text).toBe(text0);
  await expect(page.locator('.hs-outside')).toContainText('Testo libero, fuori dai brani: 1 parte');
  // Ctrl+Z nel foglio: torna il brano e anche la sua indicazione.
  await editor(page).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).brani.length).toBe(5);
  expect((await state(page)).cues).toEqual([{ note: 'Apertura', brano: ids[0] }]);
  // Ultimo, senza materiali: subito, con «Annulla».
  await branoOp(page, 4, 'remove');
  await expect(page.locator('#hsRemoveDlg')).toHaveCount(0);
  expect((await state(page)).brani.map(b => b.id)).toEqual(ids.slice(0, 4));
  await page.locator('#hsPanelUndoBtn').click();
  expect((await state(page)).brani.map(b => b.id)).toEqual(ids);
  // L'unico: si tolgono gli altri, poi l'ultimo rimasto.
  for (let k = 0; k < 4; k++) await branoOp(page, 1, 'remove');
  expect((await state(page)).brani).toHaveLength(1);
  await branoOp(page, 0, 'remove');
  await page.locator('#hsRemoveDlg input[value=delete]').check();
  await page.locator('#hsRemoveGo').click();
  s = await state(page);
  expect(s.brani).toEqual([]);
  expect(s.text).toBe(text0);
  await expect(page.locator('#hsMarkAllBtn')).toBeVisible();
});

test('divisioni e unioni ripetute, unione con il successivo, spostamento dell\'inizio', async ({ page }) => {
  await doc(page);
  const ids = await oneEach(page);
  await addNote(page, 2, 'Tuoni lontani');
  for (let k = 0; k < 3; k++) {
    await branoOp(page, 2, 'merge-prev');       // C nel B
    expect((await state(page)).brani).toHaveLength(4);
    await clickIn(page, 'Un temporale');
    await page.keyboard.press('Home');
    await branoOp(page, 1, 'split'); // di nuovo diviso (nuovo identificativo): il punto è il cursore, già all'inizio del paragrafo
    await expect(page.locator('#hsSplitNow')).toContainText('‸ Un temporale');
    await expect(page.locator('#hsSplitPara')).toHaveCount(0); // già all'inizio di un paragrafo: l'opzione non serve
    await page.locator('#hsSplitOk').click();
    expect((await state(page)).brani).toHaveLength(5);
  }
  let s = await state(page);
  expect(s.cues.map(c => c.note)).toEqual(['Tuoni lontani']); // mai perse
  expect(s.cues[0].brano).toBe(ids[1]); // rimasta al brano in cui è stata unita
  // Unisci il successivo: D entra in C.
  await branoOp(page, 2, 'merge-next');
  s = await state(page);
  expect(s.brani).toHaveLength(4);
  expect(s.brani[2].head).toContain('Un temporale');
  // Il primo e l'ultimo dichiarano ciò che non si può fare.
  await page.locator('.hs-brano').first().locator('.hs-brano-menu-btn').click();
  await expect(page.locator('#hsBranoMenu [data-brano-op=merge-prev]')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#hsBranoMenu [data-brano-op=merge-prev]')).toContainText('È il primo brano');
  await page.keyboard.press('Escape');
  await page.locator('.hs-brano').last().locator('.hs-brano-menu-btn').click();
  await expect(page.locator('#hsBranoMenu [data-brano-op=merge-next]')).toContainText('È l\'ultimo brano');
  await page.keyboard.press('Escape');
  // Estensione dalla selezione: C comprende solo «La piazza…» (non più «Un temporale…»).
  await clickIn(page, 'La piazza si svuota');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await branoOp(page, 2, 'extend');
  s = await state(page);
  expect(s.brani[2].head).toContain('La piazza');
  expect(s.brani).toHaveLength(4);
  expect(s.text).toContain('Un temporale arriva dal mare aperto.'); // il testo resta, libero
  await page.locator('#hsPanelUndoBtn').click();
  expect((await state(page)).brani[2].head).toContain('Un temporale');
  // Una selezione che invade un altro brano: non disponibile, e spiega perché.
  await clickIn(page, 'Alba sul porto');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.locator('.hs-brano').nth(3).locator('.hs-brano-menu-btn').click();
  await expect(page.locator('#hsBranoMenu [data-brano-op=extend]')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#hsBranoMenu [data-brano-op=extend]')).toContainText('del brano A');
  await page.keyboard.press('Escape');
});

test('cambio di brano durante una modifica: chiusura senza modifiche, salva o scarta con modifiche', async ({ page }) => {
  await doc(page);
  const ids = await oneEach(page);
  const project = async () => JSON.stringify((await studioState(page)).project.cues);
  // Modulo nuovo, nessuna modifica: cambiando scheda si chiude e non crea nulla.
  await page.locator('.hs-brano').nth(1).locator('[data-add-cue]').click();
  await expect(page.locator('.hs-cue-form')).toHaveCount(1);
  await page.locator(`.hs-mgroup[data-brano="${ids[2]}"]`).click();
  await expect(page.locator('.hs-cue-form')).toHaveCount(0);
  await expect(page.locator(`.hs-brano[data-brano="${ids[2]}"]`)).toHaveClass(/expanded/);
  expect(await project()).toBe('[]');
  // Con modifiche, passare a un altro brano è navigazione: il modulo si SOSPENDE (nessuna domanda).
  await page.locator('.hs-brano').nth(1).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form input[name=note]').fill('Bozza');
  await page.locator(`.hs-brano[data-brano="${ids[3]}"] .hs-brano-sel`).click();
  await expect(page.locator('#hsFormGuard')).toHaveCount(0);
  await expect(page.locator('#hsPending')).toContainText('Modifica in sospeso · Brano B');
  await expect(page.locator('#hsPending')).toContainText('Effetto: Bozza');
  await expect(page.locator(`.hs-brano[data-brano="${ids[3]}"]`)).toHaveClass(/expanded/);
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(1); // mai due moduli o due schede
  await expect(page.locator('.hs-cue-form')).toHaveCount(0);
  await expect(page.locator(`.hs-brano[data-brano="${ids[1]}"] .hs-pending-tag`)).toBeVisible();
  expect(await project()).toBe('[]');
  // «Riprendi»: la scheda del brano B si riapre con la bozza com'era.
  await page.locator('#hsPendingResume').click();
  await expect(page.locator(`.hs-brano[data-brano="${ids[1]}"]`)).toHaveClass(/expanded/);
  await expect(page.locator('.hs-cue-form input[name=note]')).toHaveValue('Bozza');
  await expect(page.locator('#hsPending')).toHaveCount(0);
  // Un'altra indicazione (operazione incompatibile): si chiede; «Scarta» non crea nulla.
  await page.locator(`.hs-brano[data-brano="${ids[3]}"] [data-add-cue]`).click();
  await expect(page.locator('#hsFormGuard')).toBeVisible();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(1);
  await page.locator('#hsFormGuard button', { hasText: 'Scarta' }).click();
  await expect(page.locator(`.hs-brano[data-brano="${ids[3]}"]`)).toHaveClass(/expanded/);
  await expect(page.locator('.hs-cue-form input[name=note]')).toHaveValue('');
  await page.locator('.hs-cue-form button', { hasText: 'Annulla' }).click();
  await expect(page.locator('.hs-cue-form')).toHaveCount(0);
  expect(await project()).toBe('[]');
  // Sospesa e poi «Salva» dal riquadro, quando un'operazione incompatibile lo chiede.
  await page.locator('.hs-brano').nth(1).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill('Da salvare');
  await page.locator(`.hs-mgroup[data-brano="${ids[0]}"]`).click();
  await expect(page.locator('#hsPending')).toContainText('Interpretazione: Da salvare');
  await page.locator(`.hs-brano[data-brano="${ids[0]}"] [data-add-cue]`).click();
  await expect(page.locator('#hsPending')).toContainText('Non è salvata');
  await page.locator('#hsPendingSave').click();
  await expect(page.locator('#hsPending')).toHaveCount(0);
  await expect(page.locator(`.hs-brano[data-brano="${ids[0]}"]`)).toHaveClass(/expanded/);
  expect((await studioState(page)).project.cues.map(c => [c.note, c.brano])).toEqual([['Da salvare', ids[1]]]);
  await page.locator('.hs-cue-form button', { hasText: 'Annulla' }).click();
  // Modifica di un'indicazione esistente: «Annulla» non cambia il progetto.
  const before = await project();
  await openBrano(page, 1);
  await page.locator('.hs-brano').nth(1).locator('.hs-cue button[title=Modifica]').click();
  await page.locator('.hs-cue-form input[name=note]').fill('Cambiata ma annullata');
  await page.locator('.hs-cue-form button', { hasText: 'Annulla' }).click();
  expect(await project()).toBe(before);
  // Chiudere la scheda con la freccia: tutte ridotte.
  await page.locator('.hs-brano').nth(1).locator('.hs-brano-sel').click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0);
});

test('svuotare la Partitura: il testo resta; indicazioni, registrazioni e montaggio solo se scelti', async ({ page }) => {
  await doc(page, PARAGRAFI.slice(0, 3));
  const ids = await oneEach(page);
  await addNote(page, 0, 'Calma');
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1.0);
  await view(page, 'scrittura');
  const text0 = (await state(page)).text;
  // Solo le suddivisioni: i materiali restano (fra i materiali senza brano) e «Annulla» rimette tutto.
  await page.locator('#hsClearScore').click();
  await expect(page.locator('#hsClearSplit')).toBeChecked();
  await expect(page.locator('#hsClearSplit')).toBeDisabled();
  await page.locator('#hsClearGo').click();
  let s = await state(page);
  expect(s.brani).toEqual([]);
  expect(s.text).toBe(text0);
  expect(s.cues).toHaveLength(1);
  expect(s.takes).toHaveLength(1);
  await expect(page.locator('.hs-orphans')).toBeVisible();
  // La scelta resta anche dopo un ricaricamento (nessun riaggancio automatico delle suddivisioni tolte).
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect((await state(page)).brani).toEqual([]);
  await page.waitForTimeout(800); // il core porta il cursore in fondo al documento 700 ms dopo l'avvio
  // Ricollegare è sempre possibile in modo esplicito.
  await clickIn(page, 'Alba sul porto');
  await page.locator(`.hs-orphan[data-brano="${ids[0]}"] [data-orphan=relink]`).click();
  expect((await state(page)).brani.map(b => b.id)).toEqual([ids[0]]);
  // Di nuovo con tutte le suddivisioni (per il passo successivo).
  for (const t of ['Il mercato', 'Un temporale']) { await clickIn(page, t); await page.locator('#hsMarkMargin').click(); }
  expect((await state(page)).brani).toHaveLength(3);
  // Tutto: suddivisioni, indicazioni, registrazioni (con avviso), montaggio.
  await page.locator('#hsClearScore').click();
  await page.locator('#hsClearCues').check();
  await page.locator('#hsClearTakes').check();
  await expect(page.locator('#hsClearDlg .hs-status.warn')).toBeVisible();
  await page.locator('#hsClearGo').click();
  s = await state(page);
  expect([s.brani, s.cues, s.takes, s.orphans]).toEqual([[], [], [], []]);
  expect(s.text).toBe(text0);
  await expect(page.locator('.hs-orphans')).toHaveCount(0);
  await view(page, 'registrazione');
  await expect(page.locator('#hsRecord')).toContainText('Ancora nessun brano');
  // Riapertura: resta vuota.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect((await state(page)).brani).toEqual([]);
});

test('20 brani con molte indicazioni: una scheda alla volta, scrivere non fa saltare il pannello', async ({ page }) => {
  await doc(page, Array.from({ length: 20 }, (_, i) => `Paragrafo numero ${i + 1} di una storia lunga, con qualche dettaglio.`));
  await oneEach(page);
  for (const n of [3, 3, 3, 12, 12, 19]) await addNote(page, n, `Nota ${n}-${Math.random().toString(36).slice(2, 5)}`);
  await page.locator('.hs-brano.expanded .hs-brano-sel').click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0);
  const tall = await page.locator('.hs-brano').first().evaluate(e => e.getBoundingClientRect().height);
  expect(tall).toBeLessThan(90); // compatte
  // Le schede in vista restano ferme sullo schermo (il testo in cima al pannello può
  // cambiare altezza: lo scorrimento si adegua senza spostare ciò che si guarda).
  const visibleTops = () => page.locator('#hsAside').evaluate(a => {
    const box = a.getBoundingClientRect();
    return [...a.querySelectorAll('.hs-brano')].map(c => c.getBoundingClientRect()).filter(r => r.top >= box.top && r.bottom <= box.bottom).map(r => Math.round(r.top));
  });
  // Il cursore in un brano: la sua scheda si apre e il pannello resta fermo mentre si scrive lì.
  await clickIn(page, 'Paragrafo numero 2 ');
  await expect(page.locator('.hs-brano').nth(1)).toHaveClass(/expanded/);
  await page.waitForTimeout(300);
  const before = await visibleTops();
  expect(before.length).toBeGreaterThan(2);
  for (let k = 0; k < 3; k++) { await page.keyboard.type(' x'); await page.waitForTimeout(150); }
  await page.waitForTimeout(400);
  const after = await visibleTops();
  expect(after.length).toBe(before.length);
  after.forEach((y, i) => expect(Math.abs(y - before[i])).toBeLessThanOrEqual(2));
  // Brani lontani: la scheda viene portata in vista, la precedente si chiude.
  for (const [t, n] of [['Paragrafo numero 15', 14], ['Paragrafo numero 7 ', 6], ['Paragrafo numero 19', 18]]) {
    await editor(page).getByText(t, { exact: false }).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    await clickIn(page, t);
    await expect(page.locator('.hs-brano').nth(n)).toHaveClass(/expanded/);
    await expect(page.locator('.hs-brano.expanded')).toHaveCount(1);
    await expect(page.locator('.hs-brano').nth(n).locator('.hs-brano-head')).toBeInViewport({ ratio: 1 });
  }
  await page.locator('.hs-brano.expanded .hs-brano-sel').click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0);
  // Margine: nessuna sovrapposizione, anche fra le pagine.
  const g = await page.locator('.hs-mgroup').evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return [r.top, r.bottom]; }));
  expect(g).toHaveLength(20);
  for (let i = 1; i < g.length; i++) expect(g[i][0]).toBeGreaterThanOrEqual(g[i - 1][1] - 0.5);
  // Dal margine, la scheda giusta viene portata in vista.
  await page.locator('.hs-mgroup').nth(18).click();
  await expect(page.locator('.hs-brano').nth(18)).toBeInViewport();
});

test('Registrazione e Montaggio dopo cambi di segmentazione: le voci seguono i loro brani', async ({ page }) => {
  await doc(page, PARAGRAFI.slice(0, 3));
  const ids = await oneEach(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1.0);
  await importVoice(page, 2, 880, 1.0);
  await view(page, 'scrittura');
  // Un brano inserito fra A e B, poi B rimosso (senza materiali).
  await caretEnd(page, 'Alba sul porto');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Gabbiani sul molo.');
  await page.waitForTimeout(300);
  await page.locator('#hsMarkMargin').click();
  await branoOp(page, 2, 'remove'); // «Il mercato…» (nessun materiale): il testo passa al brano precedente
  const s = await state(page);
  expect(s.takes.sort()).toEqual([ids[0], ids[2]].sort());
  const tl = await timeline(page);
  const voices = tl.clips.filter(c => c.kind === 'voce').map(c => c.brano);
  expect(voices).toEqual([ids[0], ids[2]]);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(3);
  await expect(page.locator('.hs-rec-item').nth(2)).toContainText('✓');
});

test('archivio della prima iterazione: si modifica la segmentazione senza perdere materiali', async ({ page }) => {
  await openApp(page);
  const zip = fs.readFileSync(new URL('./fixtures/progetto-iterazione1.hsproject.zip', import.meta.url));
  await page.locator('#hswOpenFile').setInputFiles({ name: 'vecchio.hsproject.zip', mimeType: 'application/zip', buffer: zip });
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect.poll(async () => (await state(page)).brani.length).toBeGreaterThan(1);
  const s0 = await state(page);
  await openScore(page);
  const n = s0.brani.length;
  const last = s0.brani[n - 1];
  await branoOp(page, n - 1, 'merge-prev');
  const s1 = await state(page);
  expect(s1.brani).toHaveLength(n - 1);
  expect(s1.cues.length).toBe(s0.cues.length);
  expect(s1.takes.length).toBe(s0.takes.length);
  expect(s1.cues.some(c => c.brano === last.id)).toBe(false);
  await editor(page).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).brani.length).toBe(n);
  expect((await state(page)).cues).toEqual(s0.cues);
});
