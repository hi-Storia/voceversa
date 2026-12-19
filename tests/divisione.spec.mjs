// Divisione di un brano: scelta esplicita del punto sul foglio (anteprima,
// cambio del punto, conferma, annullamento), inizi di frase come semplici
// suggerimenti, a capo facoltativo, conservazione di indicazioni e
// registrazioni, Annulla/Ripeti e riapertura. Solo interazioni reali (clic e
// tasti nel foglio, pulsanti); il modello si legge solo per verificare.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, setContent, editor, track } from './helpers.mjs';
import { openScore, studioState, view, importVoice } from './studio-helpers.mjs';
import { annota, clickAfter, clickBefore, B } from './cupolotta.mjs';

test.describe.configure({ timeout: 90_000 });

// Il testo del collaudo e due paragrafi per i casi senza punteggiatura e con la virgola.
const P1 = 'Ciao! Mi chiamo Cupolotta, sono qui da oltre 500 anni... Per dirti, sono più anziana persino della famosa cupola di San Pietro...';
const P2 = 'Una lunga frase senza punteggiatura che continua tranquilla fino alla fine del paragrafo';
const P3 = 'Il vento soffia, la pioggia batte sulle tegole. Io aspetto il sole.';

async function doc(page) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, [P1, P2, P3].map(p => `<p>${p}</p>`).join(''));
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(3);
}
const state = page => page.evaluate(() => {
  const api = window.HSW.studioApi, S = api.state; api.resolve();
  const text = S.resolved.text;
  return {
    text,
    brani: S.resolved.brani.map(b => ({ id: b.id, text: b.text })),
    cues: S.project.cues.map(c => { const a = S.project.anchors[c.id]; return { id: c.id, note: c.note || '', type: c.type, brano: c.brano, span: c.span, at: a ? text.slice(a.s, a.e) : null, s: a ? a.s : null, e: a ? a.e : null }; }),
    takes: S.project.takes.map(t => t.brano),
    anchors: Object.fromEntries(Object.entries(S.project.anchors).map(([k, a]) => [k, [a.s, a.e]]))
  };
});
async function menuSplit(page, n) {
  await page.locator('.hs-brano').nth(n).locator('.hs-brano-menu-btn').click();
  await expect(page.locator('#hsBranoMenu [data-brano-op=split]')).toContainText('Dividi il brano…');
  await page.locator('#hsBranoMenu [data-brano-op=split]').click();
  await expect(page.locator('#hsSplit')).toBeVisible();
}
const now = page => page.locator('#hsSplitNow');
const ok = page => page.locator('#hsSplitOk');

test('il punto è quello scelto: prima frase, punto, puntini, nessuna punteggiatura, virgola, punto libero; i confini di frase sono solo suggerimenti', async ({ page }) => {
  const t = track(page);
  await doc(page);
  const s0 = await state(page);

  // Dal menu, con il cursore in un altro brano: la modalità si apre e chiede il punto.
  await clickAfter(page, 'tranquilla');
  await menuSplit(page, 0);
  await expect(page.locator('#hsSplit')).toContainText('Dividi il brano A');
  await expect(now(page)).toContainText('fuori dal brano A');
  await expect(ok(page)).toBeDisabled();
  // I suggerimenti di frase sono offerti (nel pannello e, discreti, sul foglio).
  await expect(page.locator('.hs-msugg')).toHaveCount(2); // «Mi chiamo», «Per dirti»
  // Clic dopo «cupola» (il caso del collaudo): il punto è esattamente lì, non ai puntini precedenti.
  await clickAfter(page, 'famosa cupola');
  await expect(now(page)).toContainText('cupola ‸ di San');
  await expect(ok(page)).toBeEnabled();
  await expect(page.locator('#hsSplitMark')).toBeVisible();
  await expect(page.locator('.hs-msplit-b').first()).toBeVisible();
  // Riquadro essenziale: le due parti con il numero di parole; il nuovo brano non anticipa una lettera.
  await expect(page.locator('.hs-split-a')).toHaveText(/Brano A\s*19 parole/);
  await expect(page.locator('.hs-split-b')).toHaveText(/^Nuovo brano\s*3 parole$/);
  // Il confine di frase più vicino resta proposto, discreto, sul foglio (non imposto).
  await expect(page.locator('.hs-msugg[aria-label*="Per dirti"]')).toBeVisible();
  // Nulla è cambiato prima della conferma.
  expect(await state(page)).toEqual(s0);
  // Senza a capo: il testo resta identico.
  await page.locator('#hsSplitParaBox').uncheck();
  await ok(page).click();
  await expect(page.locator('#hsSplit')).toHaveCount(0);
  let s = await state(page);
  expect(s.text).toBe(s0.text);
  expect(s.brani.map(b => b.text)).toEqual([P1.slice(0, P1.indexOf(' di San')), P1.slice(P1.indexOf('di San')), P2, P3]);
  // Annulla (Ctrl+Z nel foglio): un brano solo, come prima.
  await clickAfter(page, 'tranquilla');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).brani.length).toBe(3);
  expect((await state(page)).brani).toEqual(s0.brani);

  // Dopo i puntini: si sceglie il suggerimento (clic sul segno nel foglio); a capo (impostazione iniziale).
  await clickAfter(page, 'famosa cupola');
  await page.locator('#hsCutMargin').click(); // forbici accanto al testo: stessa modalità
  await expect(now(page)).toContainText('cupola ‸ di San');
  await page.locator('.hs-msugg[data-at]').nth(1).click(); // «Per dirti»
  await expect(now(page)).toContainText('anni... ‸ Per dirti');
  await expect(page.locator('#hsSplitParaBox')).toBeChecked();
  await expect(page.locator('#hsSplitPara')).toContainText('Inizia il nuovo brano a capo');
  await ok(page).click();
  s = await state(page);
  expect(s.text).toBe(s0.text.replace('anni... Per dirti', 'anni...\nPer dirti'));
  expect(s.brani.map(b => b.text)).toEqual(['Ciao! Mi chiamo Cupolotta, sono qui da oltre 500 anni...', P1.slice(P1.indexOf('Per dirti')), P2, P3]);
  await expect(editor(page).locator('p')).toHaveCount(4);
  // Un solo Annulla toglie divisione e paragrafo; Ripeti li rimette.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).text).toBe(s0.text);
  expect((await state(page)).brani).toEqual(s0.brani);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await state(page)).brani.length).toBe(4);
  expect((await state(page)).text).toBe(s.text);
  expect((await state(page)).brani.map(b => b.text)).toEqual(s.brani.map(b => b.text));
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).text).toBe(s0.text);

  // Prima frase in un testo senza punteggiatura: disponibile, nessun suggerimento, punto esatto.
  await clickAfter(page, 'frase senza');
  await menuSplit(page, 1);
  await expect(now(page)).toContainText('senza ‸ punteggiatura');
  await expect(page.locator('.hs-msugg')).toHaveCount(0);
  await ok(page).click();
  s = await state(page);
  expect(s.brani.map(b => b.text).slice(1, 3)).toEqual(['Una lunga frase senza', 'punteggiatura che continua tranquilla fino alla fine del paragrafo']);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).text).toBe(s0.text);

  // Alla virgola, nella prima frase del brano.
  await clickAfter(page, 'Il vento soffia,');
  await page.locator('#hsCutMargin').click();
  await expect(now(page)).toContainText('soffia, ‸ la pioggia');
  await page.locator('#hsSplitParaBox').uncheck();
  await ok(page).click();
  s = await state(page);
  expect(s.brani.map(b => b.text).slice(2)).toEqual(['Il vento soffia,', 'la pioggia batte sulle tegole. Io aspetto il sole.']);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).brani.length).toBe(3);

  // Dopo un punto (cursore all'inizio della frase).
  await clickBefore(page, 'Io aspetto');
  await page.locator('#hsCutMargin').click();
  await expect(now(page)).toContainText('tegole. ‸ Io aspetto');
  // Cambio del punto con le frecce, poi di nuovo con un clic.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(now(page)).toContainText('Io ‸ aspetto');
  await clickBefore(page, 'Io aspetto');
  await expect(now(page)).toContainText('tegole. ‸ Io aspetto');
  await ok(page).click();
  s = await state(page);
  expect(s.brani.map(b => b.text).slice(2)).toEqual(['Il vento soffia, la pioggia batte sulle tegole.', 'Io aspetto il sole.']);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await state(page)).text).toBe(s0.text);
  expect((await state(page)).brani).toEqual(s0.brani);

  // Punti non validi (all'inizio o alla fine del brano): spiegati, conferma disattivata.
  await clickAfter(page, 'tranquilla');
  await menuSplit(page, 0);
  await clickBefore(page, 'Ciao!');
  await expect(now(page)).toContainText('resterebbe senza testo');
  await expect(ok(page)).toBeDisabled();
  await clickAfter(page, 'San Pietro...');
  await expect(now(page)).toContainText('resterebbe senza testo');
  // Esc annulla: nessuna modifica.
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsSplit')).toHaveCount(0);
  await expect(page.locator('.hs-msplit-layer')).toHaveCount(0);
  // «Annulla» nel riquadro, dopo aver scelto un punto valido.
  await menuSplit(page, 0);
  await clickAfter(page, 'famosa cupola');
  await page.locator('#hsSplitCancel').click();
  await expect(page.locator('#hsSplit')).toHaveCount(0);
  expect(await state(page)).toEqual(s0);
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});

test('indicazioni e registrazione seguono i riferimenti; parte che attraversa il punto; Annulla/Ripeti; riapertura', async ({ page }) => {
  await annota(page);
  await view(page, 'registrazione');
  await importVoice(page, B, 440, 2.0, 'cupolotta-b.wav');
  await view(page, 'scrittura');
  const s0 = await state(page);
  const bId = s0.brani[B].id;
  const cueOf = (s, note) => s.cues.find(c => c.note === note) || s.cues.find(c => c.type === note);

  // Punto libero a metà della nota «Più piano…» (che va da «Mi hanno costruita» a «secoli fa»).
  await clickAfter(page, 'Mi hanno costruita');
  await page.locator('#hsCutMargin').click();
  await expect(page.locator('#hsSplit')).toContainText('Dividi il brano B');
  await expect(now(page)).toContainText('costruita ‸ tanti');
  // Prima di confermare: effetti dichiarati.
  // Avvisi importanti visibili anche con i dettagli chiusi.
  const warns = page.locator('.hs-split-warns');
  await expect(warns).toBeVisible();
  await expect(warns).toContainText('attraversa il punto');
  await expect(warns).toContainText('«Mi hanno costruita»');
  await expect(warns).toContainText('voce registrata resta al brano B');
  // Distribuzione delle indicazioni: chiusa, si apre a richiesta e resta aperta mentre si sceglie.
  const mat = page.locator('.hs-split-mat');
  await expect(mat).toBeHidden();
  await page.locator('.hs-split-details summary').click();
  await expect(mat).toBeVisible();
  await expect(mat).toContainText('Passano al nuovo brano: ');
  await expect(mat).toContainText('Mattoni posati');
  await expect(mat).toContainText('Un tocco di campana');
  await expect(mat).toContainText('vale per tutto il brano');
  await expect(mat).toContainText('continua anche nel nuovo brano');
  await clickAfter(page, 'Mi hanno costruita');
  await expect(mat).toBeVisible();
  expect(await state(page)).toEqual(s0);
  await ok(page).click();
  const s1 = await state(page);
  expect(s1.brani).toHaveLength(8);
  const cId = s1.brani[B + 1].id;
  expect(s1.brani[B].text).toBe('Io sono la Cupolotta, la piccola cupola che sta in cima alla chiesa. Mi hanno costruita');
  expect(s1.brani[B + 1].text).toBe('tanti secoli fa, mattone dopo mattone, con la calce e con tanta pazienza.');
  expect(s1.text).toContain('Mi hanno costruita\ntanti secoli fa');
  // Restano al brano B.
  for (const n of ['Campane lontane', 'Un colpo di vento sulla cupola', 'Lento e tranquillo, con orgoglio', 'Vento in cima alla torre']) expect(cueOf(s1, n).brano, n).toBe(bId);
  expect(cueOf(s1, 'Vento in cima alla torre').span).toBe(2);
  expect(cueOf(s1, 'Più piano, come un ricordo')).toMatchObject({ brano: bId, at: 'Mi hanno costruita' });
  expect(cueOf(s1, 'Un colpo di vento sulla cupola').at).toBe('');
  // Passano al nuovo brano, con i loro riferimenti intatti.
  for (const n of ['Mattoni posati uno sull\'altro', 'Un tocco di campana', 'Scandito, quasi a contare', 'calda', 'respiro']) expect(cueOf(s1, n).brano, n).toBe(cId);
  expect(cueOf(s1, 'Scandito, quasi a contare').at).toBe(cueOf(s0, 'Scandito, quasi a contare').at);
  expect(cueOf(s1, 'calda').at).toBe('pazienza');
  // La registrazione resta intera al brano B (da riascoltare).
  expect(s1.takes).toEqual([bId]);
  await expect(page.locator('.hs-brano').nth(B)).toContainText('voce da rifare');
  // Annulla (pannello): testo, segmentazione e materiali come prima.
  await page.locator('#hsPanelUndoBtn').click();
  const s2 = await state(page);
  expect(s2.text).toBe(s0.text);
  expect(s2.brani).toEqual(s0.brani);
  expect(s2.cues).toEqual(s0.cues);
  expect(s2.takes).toEqual(s0.takes);
  // Ripeti (pannello): di nuovo come dopo la divisione.
  await page.locator('#hsPanelRedoBtn').click();
  const s3 = await state(page);
  expect(s3.text).toBe(s1.text);
  expect(s3.brani).toEqual(s1.brani);
  expect(s3.cues).toEqual(s1.cues);
  // Riapertura del progetto.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await openScore(page);
  const s4 = await state(page);
  expect(s4.text).toBe(s1.text);
  expect(s4.brani).toEqual(s1.brani);
  expect(s4.cues).toEqual(s1.cues);
  expect(s4.takes).toEqual(s1.takes);
  // Il copione di Registrazione mostra i due brani con le loro indicazioni.
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(B + 1).click();
  await expect(page.locator('.hs-reading .hsw-kicker')).toHaveText('Brano C (3 di 8)');
  await expect(page.locator('.hs-regia')).toContainText('Mattoni posati');
  await expect(page.locator('.hs-regia')).toContainText('Un tocco di campana');
});

test('una modifica non salvata nel modulo viene chiesta prima di dividere; Esc dal foglio e cambio di ambiente escono senza cambiare nulla', async ({ page }) => {
  await doc(page);
  const s0 = await state(page);
  await page.locator('.hs-brano').nth(0).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form input[name=note]').fill('Campane');
  await page.locator('.hs-brano').nth(0).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=split]').click();
  await expect(page.locator('#hsDraftDlg')).toBeVisible();
  await page.locator('#hsDraftDiscard').click();
  await expect(page.locator('#hsSplit')).toBeVisible();
  await clickAfter(page, 'famosa cupola');
  await expect(ok(page)).toBeEnabled();
  await editor(page).press('Escape');
  await expect(page.locator('#hsSplit')).toHaveCount(0);
  await menuSplit(page, 0);
  await view(page, 'registrazione');
  await view(page, 'scrittura');
  await expect(page.locator('#hsSplit')).toHaveCount(0);
  const s = await state(page);
  expect(s.text).toBe(s0.text);
  expect(s.brani).toEqual(s0.brani);
});
