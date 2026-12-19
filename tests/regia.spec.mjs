// Indicazioni di regia e interpretazione (seconda linea della Partitura):
// effetti in un punto del testo, respiri e pause di chi legge, enfasi, note su
// una parte, copione annotato, sincronizzazione manuale nel Montaggio.
// Solo interazioni reali (clic, trascinamento, tastiera, file); il modello si
// legge solo per verificare.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, setContent, exportAs, download, track, storedDocs } from './helpers.mjs';
import { openScore, studioState, view, timeline, importVoice, exportMenu, externalEdit, openDemo, demoWithVoices } from './studio-helpers.mjs';
import { compositionKey } from '../custom/studio/model.js';

test.describe.configure({ timeout: 90_000 });

const AUDIOGUIDA = 'Da quassù, ormai da tantissimo tempo, ogni mattina mi diverto a salutare il mare Adriatico e le montagne del Gran Sasso. Ma oggi sono molto felice, perché ci sei anche tu ad ascoltarmi!';
const DOC = `<h2>La cupolotta</h2><p>${AUDIOGUIDA}</p><p>Seconda tappa: la piazza del mercato.</p>`;
const NOISE = /\bnull\b|\bundefined\b|\bNaN\b/;

async function charRect(page, text, n) {
  return page.evaluate(([text, n]) => {
    const ed = document.querySelector('.paper-editor-input');
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    const nodes = []; let all = '';
    while (w.nextNode()) { nodes.push([w.currentNode, all.length]); all += w.currentNode.data; }
    const at = all.indexOf(text);
    if (at < 0) throw new Error('testo non trovato: ' + text);
    const abs = at + (n < 0 ? text.length + n : n);
    const [node, base] = nodes.filter(([, b]) => b <= abs).pop();
    const r = document.createRange(); r.setStart(node, abs - base); r.setEnd(node, abs - base + 1);
    const b = r.getBoundingClientRect();
    return { left: b.left, right: b.right, y: b.top + b.height / 2 };
  }, [text, n]);
}
async function settle(page) {
  let prev = null;
  for (let k = 0; k < 40; k++) {
    const now = await page.evaluate(() => { const r = document.querySelector('.paper-editor-input').getBoundingClientRect(); return Math.round(r.top) + ':' + Math.round(r.left); });
    if (now === prev) return;
    prev = now;
    await page.waitForTimeout(60);
  }
}
/** Clic reale prima del primo carattere di «text». */
async function clickBefore(page, text) { await settle(page); const r = await charRect(page, text, 0); await page.mouse.click(r.left + 1, r.y); await page.waitForTimeout(250); }
/** Clic reale dopo l'ultimo carattere di «text». */
async function clickAfter(page, text) { await settle(page); const r = await charRect(page, text, -1); await page.mouse.click(r.right - 1, r.y); await page.waitForTimeout(250); }
async function dragSelect(page, from, to) {
  await settle(page);
  // Il clic chiude la selezione precedente e può far scorrere il foglio.
  const before = await charRect(page, from, 0);
  await page.mouse.click(before.left + 1, before.y);
  await settle(page);
  const a = await charRect(page, from, 0), b = await charRect(page, to, -1);
  await page.mouse.move(a.left + 1, a.y);
  await page.mouse.down();
  await page.mouse.move(b.right - 1, b.y, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
const form = page => page.locator('.hs-cue-form');
async function addCue(page, n = 0) {
  const card = page.locator('.hs-brano').nth(n);
  await card.locator('[data-add-cue]').click();
  await expect(form(page)).toBeVisible();
}
/** Sceglie sul foglio con un'azione reale (pick) e conferma. */
async function pick(page, action) {
  await page.locator('#hsPickBtn').click();
  await expect(page.locator('.hs-pick.active')).toBeVisible();
  await action();
  await expect(page.locator('#hsPickOk'), await page.locator('#hsPickNow').textContent()).toBeEnabled();
  await page.locator('#hsPickOk').click();
  await expect(page.locator('.hs-pick.active')).toHaveCount(0);
}
const save = page => form(page).locator('button[type=submit]').click();
/** Testo lineare e intervalli delle indicazioni ancorate, per verificare dove stanno. */
const anchored = page => page.evaluate(() => {
  const S = window.HSW.studioApi.state;
  const text = S.resolved.text;
  return S.project.cues.filter(c => S.project.anchors[c.id]).map(c => { const a = S.project.anchors[c.id]; return { type: c.type, kind: a.kind, before: text.slice(Math.max(0, a.s - 12), a.s), inside: text.slice(a.s, a.e), after: text.slice(a.e, a.e + 12) }; });
});
async function cupolotta(page) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, DOC);
  await openScore(page);
  await clickBefore(page, 'ogni mattina');
  await page.locator('#hsMarkMargin').click();
  await expect(page.locator('.hs-brano')).toHaveCount(1);
}
/** Le cinque indicazioni del caso dell'audioguida. */
async function annotate(page, sample = 'campana') {
  // Nota su tutto il brano.
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=note]').fill('Voce allegra, come chi saluta un amico');
  await save(page);
  // Effetto in un punto: «mare Adriatico».
  await addCue(page);
  await form(page).locator('input[name=note]').fill('Onde e gabbiani');
  await form(page).locator('input[name=hs-position][value=punto]').check();
  await pick(page, () => clickBefore(page, 'mare Adriatico'));
  await expect(page.locator('#hsPickNow')).toContainText('salutare il ‸ mare Adriatico');
  if (sample) await form(page).locator('select[name=sample]').selectOption(sample);
  await save(page);
  // Respiro dopo «tantissimo tempo».
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await pick(page, () => clickAfter(page, 'tantissimo tempo,'));
  await save(page);
  // Pausa espressiva prima di «perché».
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await form(page).locator('input[name=hs-level][value=espressiva]').check();
  await pick(page, () => clickBefore(page, 'perché'));
  await save(page);
  // Enfasi su «tu»: un clic nella parola basta.
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=hs-scope][value=enfasi]').check();
  await pick(page, async () => { const r = await charRect(page, ' tu ', 2); await page.mouse.click(r.left + 1, r.y); });
  await save(page);
}

test('la cupolotta: brano, effetto in un punto, respiri, pause, enfasi, copione, sincronizzazione, nuova take, archivio', async ({ page, browser }) => {
  const t = track(page);
  await cupolotta(page);
  const html = await editor(page).innerHTML();
  const before = {};
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) before[k] = (await exportAs(page, k)).buffer.toString('utf8');
  await annotate(page);

  // Pannello: cinque indicazioni, ognuna descritta, mai «null», «undefined» o «NaN».
  const card = page.locator('.hs-brano').first();
  await expect(card.locator('.hs-cue')).toHaveCount(5);
  const panel = await page.locator('#hsScore').innerText();
  expect(panel).not.toMatch(NOISE);
  await expect(card.locator('.hs-cue-respiro').first()).toContainText('tantissimo tempo, ‸ ogni');
  await expect(card.locator('.hs-cue-interpretazione', { hasText: 'Enfasi' })).toContainText('«tu»');
  // Ancoraggi: nello stesso sistema dei brani, dove sono stati scelti.
  const a = await anchored(page);
  expect(a).toEqual([
    { type: 'effetto', kind: 'point', before: 'salutare il ', inside: '', after: 'mare Adriati' },
    { type: 'respiro', kind: 'point', before: 'ssimo tempo,', inside: '', after: ' ogni mattin' },
    { type: 'respiro', kind: 'point', before: 'lto felice, ', inside: '', after: 'perché ci se' },
    { type: 'interpretazione', kind: 'span', before: 'i sei anche ', inside: 'tu', after: ' ad ascoltar' }
  ]);
  // Sul foglio: segni nello strato sovrapposto; il documento non cambia.
  await expect(page.locator('.hs-mmark-effetto')).toHaveCount(1);
  await expect(page.locator('.hs-mmark-respiro')).toHaveCount(2);
  expect(await page.locator('.hs-mmark-respiro .hs-mmark-glyph').evaluateAll(ns => ns.map(n => n.dataset.mark))).toEqual(['/', '//']);
  await expect(page.locator('.hs-memph')).toHaveCount(1);
  expect(await editor(page).innerHTML()).toBe(html);
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) expect((await exportAs(page, k)).buffer.toString('utf8'), k).toBe(before[k]);

  // Registrazione: copione annotato.
  await view(page, 'registrazione');
  const reading = page.locator('.hs-reading');
  await expect(reading.locator('.hs-direction')).toContainText('Voce allegra');
  await expect(reading.locator('.hs-reading-text .hs-sc-breath')).toHaveText(['/', '//']);
  await expect(reading.locator('.hs-reading-text .hs-sc-emph')).toHaveText('tu');
  // Effetto: nel testo solo il marcatore numerato; la descrizione completa nella regia sonora.
  await expect(reading.locator('.hs-reading-text .hs-sc-fx')).toHaveText('1');
  await expect(reading.locator('.hs-regia li[data-fx="1"]')).toContainText('Onde e gabbiani');
  const script = await reading.locator('.hs-reading-text').innerText();
  expect(script.replace(/\s+/g, ' ')).toContain('tantissimo tempo,/ ogni mattina'); // il segno ha un margine proprio
  expect(script).toContain('felice, //perché');
  expect(await reading.innerText()).not.toMatch(NOISE);
  await expect(reading.locator('.hs-script-legend')).toContainText('pausa espressiva');
  // Voce simulata: 6 s.
  await importVoice(page, 0, 440, 6.0, 'cupolotta-1.wav');

  // Montaggio: l'effetto è stimato (provvisorio) finché non lo si sincronizza.
  await view(page, 'montaggio');
  let tl = await timeline(page);
  const voice = tl.clips.find(c => c.kind === 'voce');
  let fx = tl.clips.find(c => c.kind === 'effetto');
  expect(fx.sync).toBe('stimato');
  expect(fx.start).toBeGreaterThan(voice.start);
  expect(fx.start).toBeLessThan(voice.start + voice.duration);
  expect(tl.warnings.map(w => w.type)).toContain('da-sincronizzare');
  // Respiri, pause ed enfasi: nessun silenzio aggiunto (una sola voce, durata = voce + attese).
  expect(tl.sections.filter(s => s.kind === 'pausa')).toEqual([]);
  expect(tl.clips.filter(c => c.kind === 'voce').map(c => [+c.start.toFixed(3), +c.duration.toFixed(3)])).toEqual([[tl.mix.leadIn, 6]]);
  const fxNode = page.locator(`.hs-clip[data-clip="${fx.id}"]`);
  await expect(fxNode).toHaveClass(/hs-provisional/);
  await fxNode.click();
  await expect(page.locator('#hsSync')).toContainText('salutare il');
  await expect(page.locator('#hsSyncState')).toContainText('stimata');
  // Sincronizzazione assistita: la testina sulla parola (clic sul righello), poi «Sincronizza».
  const pps = await page.evaluate(() => window.HSW.studioApi.state.montage.pps);
  const ruler = await page.locator('.hs-ruler').boundingBox();
  const target = voice.start + 3.2;
  await page.mouse.click(ruler.x + target * pps, ruler.y + ruler.height / 2);
  await page.locator('#hsSyncHere').click();
  tl = await timeline(page);
  fx = tl.clips.find(c => c.kind === 'effetto');
  expect(fx.sync).toBe('sincronizzato');
  expect(Math.abs(fx.start - target)).toBeLessThan(1.5 / pps + 0.01);
  expect(tl.warnings.map(w => w.type)).not.toContain('da-sincronizzare');
  await expect(page.locator(`.hs-clip[data-clip="${fx.id}"]`)).not.toHaveClass(/hs-provisional/);
  const synced = fx.start;
  // Spostare la clip con la tastiera aggiorna la sincronizzazione (non uno scostamento).
  await page.locator(`.hs-clip[data-clip="${fx.id}"]`).focus();
  await page.keyboard.press('ArrowRight');
  tl = await timeline(page);
  expect(tl.clips.find(c => c.kind === 'effetto').start).toBeCloseTo(synced + 0.1, 2);
  const st = await studioState(page);
  expect(st.project.edits['c-' + fx.cue].sync.t).toBeCloseTo(synced + 0.1 - voice.start, 2);
  expect(st.project.edits['c-' + fx.cue].dStart).toBeUndefined();
  // Intervallo fra le registrazioni: 1 s nei progetti nuovi, modificabile qui.
  await page.locator('#hsTabComp').click(); // scheda Composizione del pannello inferiore
  await expect(page.locator('#hsCompPanel')).toContainText('Intervallo fra le registrazioni');
  expect(st.project.mix.gap).toBe(1);
  await page.locator('#hsTabClip').click();

  // Testo modificato: il punto lo segue; la sincronizzazione resta (stessa take).
  await view(page, 'scrittura');
  await clickBefore(page, 'Da quassù');
  await page.keyboard.type('Ciao! ');
  await page.waitForTimeout(400);
  expect((await anchored(page))[0]).toEqual({ type: 'effetto', kind: 'point', before: 'salutare il ', inside: '', after: 'mare Adriati' });
  // Nuova take scelta: la sincronizzazione di prima non vale più, l'effetto torna stimato e segnalato.
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 7.0, 'cupolotta-2.wav');
  await page.locator('.hs-take').nth(1).locator('input[type=radio]').check();
  await view(page, 'montaggio');
  tl = await timeline(page);
  fx = tl.clips.find(c => c.kind === 'effetto');
  expect(fx.sync).toBe('nuova-take');
  expect(tl.warnings.find(w => w.type === 'da-sincronizzare').text).toContain('la take è cambiata');
  await page.locator(`.hs-clip[data-clip="${fx.id}"]`).click();
  await expect(page.locator('#hsSyncState')).toContainText('take della voce è cambiata');
  await page.locator('#hsInspStart').fill('2.5');
  await page.locator('#hsInspStart').press('Enter');
  await page.locator('#hsInspStart').blur();
  tl = await timeline(page);
  expect(tl.clips.find(c => c.kind === 'effetto').sync).toBe('sincronizzato');
  const finalTl = tl;

  // Archivio del progetto riaperto in un browser pulito: tutto come prima.
  await view(page, 'scrittura');
  const zip = await download(page, () => exportMenu(page, 'project'));
  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
  await expect(fresh.locator('#hsAside')).toBeVisible();
  await expect(fresh.locator('.hs-brano .hs-brano-count')).toContainText('5 indicazioni');
  expect(await anchored(fresh)).toEqual(await anchored(page));
  await expect(fresh.locator('.hs-mmark-respiro')).toHaveCount(2);
  expect(await fresh.locator('.hs-mmark-respiro .hs-mmark-glyph').evaluateAll(ns => ns.map(n => n.dataset.mark))).toEqual(['/', '//']);
  await view(fresh, 'montaggio');
  const again = await timeline(fresh);
  expect(again.clips.map(c => [c.kind, +c.start.toFixed(3), +c.duration.toFixed(3), c.sync || null])).toEqual(finalTl.clips.map(c => [c.kind, +c.start.toFixed(3), +c.duration.toFixed(3), c.sync || null]));
  await ctx.close();
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});

test('scegliere sul foglio: Esc e «Annulla la scelta», fuori dal brano, nessuna indicazione vuota, cambiare, eliminare, annullare', async ({ page }) => {
  await cupolotta(page);
  // Esc durante la scelta: torna il modulo, nessun punto scelto.
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await page.locator('#hsPickBtn').click();
  await clickBefore(page, 'perché');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hs-pick.active')).toHaveCount(0);
  await expect(page.locator('#hsPickNow')).toContainText('Ancora da scegliere');
  // Salvare senza punto: rifiutato, con il motivo.
  await save(page);
  await expect(page.locator('.notification').last()).toContainText('Scegli prima il punto');
  // Fuori dal brano: «Conferma» non disponibile, il motivo è scritto.
  await page.locator('#hsPickBtn').click();
  await clickBefore(page, 'Seconda tappa');
  await expect(page.locator('#hsPickOk')).toBeDisabled();
  await expect(page.locator('#hsPickNow')).toContainText('fuori dal brano A');
  await page.locator('#hsPickCancel').click();
  // Annulla il modulo: nessuna indicazione creata, nessun ancoraggio.
  await form(page).getByRole('button', { name: 'Annulla', exact: true }).click();
  let s = await studioState(page);
  expect(s.project.cues).toEqual([]);
  expect(Object.values(s.project.anchors).filter(a => a.kind)).toEqual([]);
  // Un respiro, poi spostato con «Cambia il punto».
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await pick(page, () => clickBefore(page, 'perché'));
  await save(page);
  await page.locator('.hs-cue-respiro button[title=Modifica]').click();
  await expect(page.locator('#hsPickBtn')).toHaveText('Cambia il punto');
  await pick(page, () => clickAfter(page, 'Gran Sasso.'));
  // Prima di salvare, il punto salvato non cambia; Esc chiude senza salvare.
  expect((await anchored(page))[0].after).toBe('perché ci se');
  await form(page).locator('select[name=type]').press('Escape');
  expect((await anchored(page))[0].after).toBe('perché ci se');
  await page.locator('.hs-cue-respiro button[title=Modifica]').click();
  await pick(page, () => clickAfter(page, 'Gran Sasso.'));
  await save(page);
  expect((await anchored(page))[0].before).toBe(' Gran Sasso.');
  // Annulla dal pannello: il punto torna dov'era; Ripeti.
  await page.locator('#hsPanelUndoBtn').click();
  expect((await anchored(page))[0].after).toBe('perché ci se');
  await page.locator('#hsPanelRedoBtn').click();
  expect((await anchored(page))[0].before).toBe(' Gran Sasso.');
  // Eliminare: il punto va con l'indicazione e torna se si annulla.
  await page.locator('.hs-cue-respiro .hs-danger').click();
  s = await studioState(page);
  expect(s.project.cues).toEqual([]);
  expect(Object.values(s.project.anchors).filter(a => a.kind)).toEqual([]);
  await page.locator('#hsPanelUndoBtn').click();
  expect((await anchored(page))[0].before).toBe(' Gran Sasso.');
  // Cambiare tipo: un riferimento di un altro genere non resta attaccato.
  await page.locator('.hs-cue-respiro button[title=Modifica]').click();
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=hs-scope][value=enfasi]').check();
  await expect(page.locator('#hsPickNow')).toContainText('Ancora da scegliere');
  await form(page).getByRole('button', { name: 'Annulla', exact: true }).click();
  expect((await anchored(page))[0]).toMatchObject({ type: 'respiro', kind: 'point' });
  // Nota su una parte selezionata.
  await addCue(page);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await form(page).locator('input[name=hs-scope][value=testo]').check();
  await form(page).locator('input[name=note]').fill('Più lento, scandito');
  await pick(page, () => dragSelect(page, 'il mare', 'Gran Sasso'));
  await save(page);
  await expect(page.locator('.hs-mspan').first()).toBeVisible();
  expect((await anchored(page)).find(x => x.kind === 'span').inside).toBe('il mare Adriatico e le montagne del Gran Sasso');
  await view(page, 'registrazione');
  // Nota a margine numerata, la parte punteggiata nel testo.
  await expect(page.locator('.hs-sc-mnote[data-note="1"]')).toContainText('Più lento, scandito');
  await expect(page.locator('.hs-reading-text .hs-sc-note')).toContainText('il mare Adriatico');
});

test('punti nel testo: scrittura prima, sul punto e dopo, cancellazione, Invio, Ctrl+Z, ricaricamento, ricerca dopo modifiche altrove', async ({ page }) => {
  await cupolotta(page);
  await annotate(page, null);
  const fx = async () => (await anchored(page)).find(x => x.type === 'effetto');
  // Scrivere prima del punto lo sposta con il testo.
  await clickAfter(page, 'diverto');
  await page.keyboard.type(' molto');
  await page.waitForTimeout(300);
  expect(await fx()).toMatchObject({ before: 'salutare il ', after: 'mare Adriati' });
  // Scrivere esattamente sul punto: il punto resta prima del testo nuovo (regola documentata).
  await clickBefore(page, 'mare Adriatico');
  await page.keyboard.type('X');
  await page.waitForTimeout(300);
  expect(await fx()).toMatchObject({ before: 'salutare il ', after: 'Xmare Adriat' });
  // Ctrl+Z: il punto torna dov'era.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect(await fx()).toMatchObject({ before: 'salutare il ', after: 'mare Adriati' });
  // Scrivere dopo il punto non lo sposta.
  await clickAfter(page, 'Adriatico');
  await page.keyboard.type(' azzurro');
  await page.waitForTimeout(300);
  expect(await fx()).toMatchObject({ before: 'salutare il ', after: 'mare Adriati' });
  // Enfasi: scrivere dentro la parola la estende con il testo.
  await clickAfter(page, ' tu');
  await page.keyboard.type('o');
  await page.waitForTimeout(300);
  expect((await anchored(page)).find(x => x.kind === 'span').inside).toBe('tuo');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect((await anchored(page)).find(x => x.kind === 'span').inside).toBe('tu');
  // Invio prima del punto: il punto resta sulla stessa parola, nel paragrafo nuovo.
  await clickBefore(page, 'Ma oggi');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect((await anchored(page)).find(x => x.type === 'respiro' && x.after.startsWith('perché'))).toBeTruthy();
  // Cancellare la parola che segue il punto: il punto resta, sul testo che segue.
  await openScore(page);
  await dragSelect(page, 'mare', 'mare');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  // Il browser trasforma lo spazio prima della parola in uno spazio indivisibile (doppio spazio):
  // il punto può finire prima di quello spazio. Resta fra «il» e «Adriatico».
  const del = await fx();
  expect(del.before.trimEnd().endsWith('salutare il')).toBe(true);
  expect(del.after.replace(/^[\s ]+/, '').startsWith('Adriatico')).toBe(true);
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(300);
  expect(await fx()).toMatchObject({ before: 'salutare il ', after: 'mare Adriati' });
  // Ricaricamento: tutto al suo posto.
  const snap = await anchored(page);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect.poll(() => anchored(page)).toEqual(snap);
  // Modifica fatta altrove, contesto unico: ritrovato. Contesto cambiato attorno al punto: non riagganciato.
  await externalEdit(page, [['ormai da', 'ormai, da']]);
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await openScore(page);
  await expect.poll(async () => (await fx()) && (await fx()).after).toBe('mare Adriati');
  await externalEdit(page, [['salutare il mare', 'salutare il nostro mare']]);
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await openScore(page);
  // Il core porta il cursore in fondo al foglio 700 ms dopo l'avvio: si aspetta prima di fare clic.
  await page.waitForTimeout(900);
  await expect(page.locator('.notification').filter({ hasText: 'non è stata ritrovata' })).toBeVisible();
  const s = await studioState(page);
  const cue = s.project.cues.find(c => c.type === 'effetto');
  expect(cue).toBeTruthy(); // l'indicazione resta nel suo brano
  expect(s.project.anchors[cue.id]).toBeUndefined();
  expect(cue.anchorLost).toBeTruthy();
  await page.locator('.hs-brano').first().locator('.hs-brano-sel').click();
  await expect(page.locator('.hs-cue-effetto')).toContainText('punto da scegliere di nuovo');
  await expect(page.locator('.hs-cue-effetto')).toHaveClass(/hs-cue-lost/);
  // Si riposiziona dal modulo.
  await page.locator('.hs-cue-effetto button[title=Modifica]').click();
  await expect(page.locator('#hsPickNow')).toContainText('Non ritrovato');
  await pick(page, () => clickBefore(page, 'nostro mare'));
  await save(page);
  expect(await fx()).toMatchObject({ after: 'nostro mare ' });
  expect((await studioState(page)).project.cues.find(c => c.type === 'effetto').anchorLost).toBeUndefined();
});

test('confini: due brani che si toccano, estensione cambiata, punto fuori dal suo brano', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, `<p>${AUDIOGUIDA}</p>`);
  await openScore(page);
  // Mostra il margine superiore: sul bordo Chromium Linux scorre durante il trascinamento.
  await editor(page).hover();
  await page.mouse.wheel(0, -page.viewportSize().height);
  await expect.poll(() => page.locator('#paperScroll').evaluate(el => el.scrollTop)).toBe(0);
  // A = «Da quassù», B = «, ormai da tantissimo tempo» (si toccano: nessuno spazio fra i due).
  await dragSelect(page, 'Da quassù', 'Da quassù');
  await expect(page.locator('#hsStartTarget')).toContainText('«Da quassù»');
  await page.locator('#hsMarkMargin').click();
  await dragSelect(page, ', ormai', 'tantissimo tempo');
  await expect(page.locator('#hsStartTarget')).toContainText('«, ormai da tantissimo tempo»');
  await page.locator('#hsMarkMargin').click();
  let s = await studioState(page);
  expect(s.brani.map(b => b.text)).toEqual(['Da quassù', ', ormai da tantissimo tempo']);
  // Scrivere esattamente nel punto comune: il testo va al primo brano, mai a entrambi.
  await clickAfter(page, 'Da quassù');
  await page.keyboard.type(' lassù');
  await page.waitForTimeout(300);
  s = await studioState(page);
  expect(s.brani.map(b => b.text)).toEqual(['Da quassù lassù', ', ormai da tantissimo tempo']);
  const a = Object.values(s.project.anchors).filter(x => !x.kind).sort((x, y) => x.s - y.s);
  expect(a[0].e).toBeLessThanOrEqual(a[1].s);
  // Un respiro nel brano B, poi B ristretto: il punto resta, segnalato fuori dal brano.
  await page.locator('.hs-brano').nth(1).locator('[data-add-cue]').click();
  await form(page).locator('select[name=type]').selectOption('respiro');
  await pick(page, () => clickAfter(page, 'ormai da'));
  await save(page);
  await dragSelect(page, 'tantissimo', 'tempo');
  await page.locator('.hs-brano').nth(1).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=extend]').click();
  await expect(page.locator('.hs-mmark-respiro.hs-m-warn')).toHaveCount(1);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(1).click();
  // Nel copione il segno non è nel testo (è fuori), ma resta elencato.
  await expect(page.locator('.hs-reading-text .hs-sc-breath')).toHaveCount(0);
  await expect(page.locator('.hs-script-lost')).toContainText('Da riposizionare');
  await view(page, 'scrittura');
  // Ctrl+Z dell'estensione: il punto torna dentro.
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-mmark-respiro.hs-m-warn')).toHaveCount(0);
  await expect(page.locator('.hs-mmark-respiro')).toHaveCount(1);
});

test('progetti precedenti: indicazioni con scostamento, volume, attesa e pause restano e la composizione non cambia', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  const key0 = compositionKey(await timeline(page));
  const sections0 = (await timeline(page)).sections;
  await view(page, 'scrittura');
  // Ogni indicazione dell'esempio (passi «la voce attende», campana +0,3 s, pausa di 2 s, ambiente)
  // si apre e si salva senza cambiamenti: nulla cambia nella composizione.
  for (let n = 0; n < 3; n++) {
    const card = page.locator('.hs-brano').nth(n);
    if (!(await card.evaluate(e => e.classList.contains('expanded')))) await card.locator('.hs-brano-sel').click();
    const k = await card.locator('.hs-cue').count();
    for (let i = 0; i < k; i++) {
      await card.locator('.hs-cue').nth(i).locator('button[title=Modifica]').click();
      expect(await form(page).innerText()).not.toMatch(NOISE);
      await save(page);
    }
  }
  const s = await studioState(page);
  const campana = s.project.cues.find(c => c.sample === 'campana');
  expect(campana.offset).toBe(0.3);
  const passi = s.project.cues.find(c => c.sample === 'passi-selciato');
  expect(passi.wait).toBe(true);
  expect(s.project.cues.find(c => c.type === 'pausa').duration).toBe(2);
  // La pausa di allora è dichiarata per quello che è: un intervallo del montaggio.
  await expect(page.locator('.hs-cue-pausa').first()).toContainText('nel montaggio');
  await view(page, 'montaggio');
  const tl = await timeline(page);
  expect(compositionKey(tl)).toBe(key0);
  expect(tl.sections).toEqual(sections0);
  // Scostamento e volume dichiarati nel modulo, regolabili nel Montaggio.
  await view(page, 'scrittura');
  const c = page.locator('.hs-brano').nth(2);
  if (!(await c.evaluate(e => e.classList.contains('expanded')))) await c.locator('.hs-brano-sel').click();
  await c.locator('.hs-cue-effetto button[title=Modifica]').click();
  await expect(page.locator('#hsLegacyMix')).toContainText('+0,3 s');
  await expect(form(page).locator('input[name=offset], input[name=gain]')).toHaveCount(0);
});

for (const [w, hgt] of [[1366, 768], [1024, 600]]) {
  test(`a ${w}×${hgt}: segni leggibili sul foglio, modulo nel pannello, copione senza scorrimento orizzontale`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hgt });
    await cupolotta(page);
    await annotate(page, null);
    // Nessuno scorrimento orizzontale della pagina né del pannello.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await page.locator('#hsAside').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    // I segni stanno sopra il testo del foglio, non nel margine dei brani.
    const textBox = await editor(page).boundingBox();
    for (const sel of ['.hs-mmark-respiro', '.hs-mmark-effetto', '.hs-memph']) {
      for (const b of await page.locator(sel).evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, w: r.width }; }))) {
        expect(b.w).toBeGreaterThan(0);
        expect(b.left).toBeGreaterThanOrEqual(textBox.x - 10);
        expect(b.right).toBeLessThanOrEqual(textBox.x + textBox.width + 10);
      }
    }
    // Un clic su un segno del foglio apre la sua indicazione.
    await page.locator('button.hs-mmark-respiro').nth(1).click();
    await expect(form(page).locator('input[name=hs-level][value=espressiva]')).toBeChecked();
    await form(page).getByRole('button', { name: 'Annulla', exact: true }).click();
    // Il modulo con la scelta sul foglio resta nel pannello.
    await addCue(page);
    await form(page).locator('select[name=type]').selectOption('respiro');
    await page.locator('#hsPickBtn').click();
    const f = await form(page).boundingBox(), aside = await page.locator('#hsAside').boundingBox();
    expect(f.x).toBeGreaterThanOrEqual(aside.x - 1);
    expect(f.x + f.width).toBeLessThanOrEqual(aside.x + aside.width + 1);
    await page.keyboard.press('Escape');
    await form(page).getByRole('button', { name: 'Annulla', exact: true }).click();
    await view(page, 'registrazione');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(await page.locator('.hs-reading').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await expect(page.locator('.hs-reading-text .hs-sc-breath')).toHaveCount(2);
  });
}
