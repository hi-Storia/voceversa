// Partitura: regressioni dei problemi osservati nell'uso reale e matrice delle
// operazioni fondamentali. Solo interazioni dall'interfaccia (clic, tastiera,
// appunti, annulla/ripeti, ricarica); il modello si legge solo per verificare.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, setContent, exportAs } from './helpers.mjs';
import { openScore, openBrano, studioState, view, timeline, externalEdit } from './studio-helpers.mjs';

test.describe.configure({ timeout: 60_000 });

/** Clic reale all'interno di un testo del foglio. */
async function clickIn(page, text, dx = 24) {
  const target = editor(page).getByText(text, { exact: false }).first();
  await target.scrollIntoViewIfNeeded(); // il benvenuto è più lungo della finestra
  const box = await target.boundingBox();
  await page.mouse.click(box.x + dx, box.y + Math.min(box.height / 2, 12));
  await page.waitForTimeout(200);
}
/** Invarianti della segmentazione, verificate dopo ogni passo. */
async function invariants(page) {
  const r = await page.evaluate(() => {
    const S = window.HSW.studioApi.state;
    window.HSW.studioApi.resolve();
    const starts = S.resolved.brani.map(b => b.id);
    const over = S.resolved.brani.some((b, i) => i && b.s < S.resolved.brani[i - 1].e);
    return { starts, orphans: S.resolved.orphans, cueBrani: S.project.cues.map(c => c.brano), known: Object.keys(S.project.brani), empty: S.resolved.brani.filter(b => !b.text.trim()).length, over };
  });
  expect(new Set(r.starts).size, 'un identificativo, un brano').toBe(r.starts.length);
  expect(r.over, 'nessuna sovrapposizione fra brani').toBe(false);
  for (const b of r.cueBrani) expect(r.known, 'ogni indicazione appartiene a un brano noto').toContain(b);
  return r;
}
async function addInterpretation(page, n, note) {
  await openBrano(page, n);
  await page.locator('.hs-brano').nth(n).locator('[data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill(note);
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-brano').nth(n)).toContainText(note);
}
/** Operazione dal menu del brano (⋯): 'move-start', 'merge-prev', 'merge-next', 'remove'. */
async function branoOp(page, n, op) {
  await page.locator('.hs-brano').nth(n).locator('.hs-brano-menu-btn').click();
  await page.locator(`#hsBranoMenu [data-brano-op="${op}"]`).click();
}
const QUATTRO = '<p>Primo paragrafo del racconto, la mattina presto.</p><p>Secondo paragrafo, il mercato si anima.</p><p>Terzo paragrafo, arriva la tempesta dal mare.</p><p>Quarto paragrafo, la sera torna la quiete.</p>';
async function fourBrani(page) {
  await openApp(page);
  await newDoc(page);
  await setContent(page, QUATTRO);
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(4);
  return (await studioState(page)).brani.map(b => b.id);
}

test('documento di benvenuto: un brano da un punto di elenco non tocca il brano esistente (problema osservato)', async ({ page }) => {
  await openApp(page);
  await openScore(page);
  await clickIn(page, 'Salvataggio automatico');
  // Il testo che diventerà brano è dichiarato prima di confermare: solo il punto dell'elenco.
  await expect(page.locator('#hsStartTarget')).toContainText('Dal paragrafo');
  await expect(page.locator('#hsStartTarget')).toContainText('Salvataggio automatico');
  await page.locator('#hsMarkMargin').hover();
  await expect(page.locator('.hs-mhl').first()).toHaveClass(/visible/);
  await page.locator('#hsMarkMargin').click();
  await expect(page.locator('.hs-brano')).toHaveCount(1);
  const [id] = (await studioState(page)).brani.map(b => b.id);
  expect((await studioState(page)).brani[0].text).toMatch(/^Salvataggio automatico/);
  await addInterpretation(page, 0, 'Leggere piano');
  await addInterpretation(page, 0, 'Sottolineare');
  // Di nuovo nello stesso punto: nessun secondo brano, il motivo è dichiarato.
  await clickIn(page, 'Salvataggio automatico');
  await expect(page.locator('#hsMarkBtn')).toBeDisabled();
  await expect(page.locator('#hsStartTarget')).toContainText('nel brano A');
  await expect(page.locator('#hsMarkMargin')).toHaveCount(0);
  await page.locator('#hsMarkBtn').click({ force: true }); // anche forzando, nulla cambia
  expect((await invariants(page)).starts).toEqual([id]);
  // Un altro punto dello stesso elenco diventa un brano nuovo: il primo resta con le sue indicazioni.
  await clickIn(page, 'Esporta.');
  await expect(page.locator('#hsMarkBtn')).toBeEnabled();
  await page.locator('#hsMarkBtn').click();
  const r = await invariants(page);
  expect(r.starts.length).toBe(2);
  expect(r.starts).toContain(id);
  expect(r.orphans).toEqual([]);
  expect((await studioState(page)).project.cues.every(c => c.brano === id)).toBe(true);
  await expect(page.locator('.hs-orphans')).toHaveCount(0);
});

test('eliminare indicazioni: con il mouse e da tastiera, l\'ultima del brano, ripetutamente, dopo il ricaricamento', async ({ page }) => {
  const ids = await fourBrani(page);
  for (let k = 0; k < 3; k++) {
    await addInterpretation(page, 1, `Prova ${k}`);
    await page.locator('.hs-brano').nth(1).locator('.hs-cue', { hasText: `Prova ${k}` }).locator('.hs-danger').click();
    await expect(page.locator('.hs-brano').nth(1)).not.toContainText(`Prova ${k}`);
  }
  // Da tastiera, con il fuoco nel pannello (il foglio non ha il fuoco).
  await addInterpretation(page, 2, 'Da tastiera');
  const del = page.locator('.hs-brano').nth(2).locator('.hs-cue .hs-danger');
  await del.focus();
  await expect(editor(page)).not.toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.hs-brano').nth(2)).not.toContainText('Da tastiera');
  // L'eliminazione si annulla dal pannello.
  await page.locator('#hsPanelUndoBtn').click();
  await expect(page.locator('.hs-brano').nth(2)).toContainText('Da tastiera');
  // Dopo il ricaricamento si elimina ancora; l'ultima indicazione non toglie il brano.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await (await openBrano(page, 2)).locator('.hs-cue .hs-danger').click();
  await expect(page.locator('.hs-brano').nth(2)).toContainText('nessuna indicazione');
  const r = await invariants(page);
  expect(r.starts).toEqual(ids); // mai uno scollegamento per un'operazione sulle indicazioni
  expect(r.orphans).toEqual([]);
  expect(await editor(page).innerHTML()).not.toMatch(/Da tastiera|Prova/);
});

test('modifica e cambio di tipo e di suono di un\'indicazione: solo l\'indicazione cambia', async ({ page }) => {
  const ids = await fourBrani(page);
  const before = await editor(page).innerHTML();
  await addInterpretation(page, 0, 'Calmo');
  await page.locator('.hs-brano').nth(0).locator('.hs-cue button[title=Modifica]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('effetto');
  await page.locator('.hs-cue-form select[name=sample]').selectOption('campana');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-brano').nth(0)).toContainText('Campana');
  await page.locator('.hs-brano').nth(0).locator('.hs-cue button[title=Modifica]').click();
  await page.locator('.hs-cue-form select[name=sample]').selectOption('reg-campana-chorzow');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(page.locator('.hs-brano').nth(0)).toContainText('Chorzów');
  // Esc nel modulo annulla la modifica senza toccare altro.
  await page.locator('.hs-brano').nth(0).locator('.hs-cue button[title=Modifica]').click();
  await page.locator('.hs-cue-form input[name=note]').fill('Non salvare');
  await page.keyboard.press('Escape');
  await expect(page.locator('.hs-cue-form')).toHaveCount(0);
  await expect(page.locator('.hs-brano').nth(0)).not.toContainText('Non salvare');
  expect(await editor(page).innerHTML()).toBe(before);
  expect((await invariants(page)).starts).toEqual(ids);
});

test('brani scollegati con materiali: sposta, ricollega, elimina, annulla, più di uno', async ({ page }) => {
  const ids = await fourBrani(page);
  await addInterpretation(page, 2, 'Tempesta');
  await addInterpretation(page, 3, 'Quiete');
  // Il testo di C e D sparisce altrove (non da Studio): alla riapertura non si ritrovano, i materiali restano.
  await externalEdit(page, [['<p>Terzo paragrafo, arriva la tempesta dal mare.</p>', ''], ['<p>Quarto paragrafo, la sera torna la quiete.</p>', '']]);
  await expect(page.locator('.notification', { hasText: 'non sono stati ritrovati' })).toBeVisible();
  await openScore(page);
  let r = await invariants(page);
  expect(r.starts).toEqual([ids[0], ids[1]]);
  expect(r.orphans.sort()).toEqual([ids[2], ids[3]].sort());
  const box = page.locator('.hs-orphans');
  await expect(box.locator('.hs-orphan')).toHaveCount(2);
  await expect(box.locator(`.hs-orphan[data-brano="${ids[2]}"]`)).toContainText('1 indicazione');
  // Ricollega: rifiutato con il cursore in un brano esistente (niente sovrapposizioni).
  await clickIn(page, 'Secondo paragrafo');
  await box.locator(`.hs-orphan[data-brano="${ids[2]}"] [data-orphan=relink]`).click();
  expect((await invariants(page)).orphans.length).toBe(2);
  // Sposta i materiali di C nel brano B; poi annulla.
  await box.locator(`.hs-orphan[data-brano="${ids[2]}"] .hs-orphan-to`).selectOption(ids[1]);
  await box.locator(`.hs-orphan[data-brano="${ids[2]}"] [data-orphan=move]`).click();
  await expect(page.locator('.hs-brano.selected')).toContainText('Tempesta');
  r = await invariants(page);
  expect(r.orphans).toEqual([ids[3]]);
  await page.locator('#hsPanelUndoBtn').click();
  expect((await invariants(page)).orphans.length).toBe(2);
  // Elimina i materiali di D: la conferma dice cosa si perde; poi si annulla e si rielimina.
  await box.locator(`.hs-orphan[data-brano="${ids[3]}"] [data-orphan=delete]`).click();
  await expect(page.locator('#confirmMessage')).toContainText('1 indicazione');
  await expect(page.locator('#confirmMessage')).toContainText('Il testo del documento non cambia');
  await page.locator('#confirmOk').click();
  await expect(box.locator('.hs-orphan')).toHaveCount(1); // subito, senza dover scrivere nel foglio
  await page.locator('#hsPanelUndoBtn').click();
  await expect(box.locator('.hs-orphan')).toHaveCount(2);
  await box.locator(`.hs-orphan[data-brano="${ids[3]}"] [data-orphan=delete]`).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.modal.open')).toHaveCount(0);
  await page.waitForTimeout(400); // la dissolvenza della conferma intercetta ancora i clic
  // Ricollega C a un paragrafo nuovo, scritto ora (un a capo alla fine di B non estende B).
  await clickIn(page, 'Secondo paragrafo');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Un paragrafo scritto adesso per la tempesta.');
  await page.waitForTimeout(400);
  await page.locator(`.hs-orphan[data-brano="${ids[2]}"] [data-orphan=relink]`).click();
  r = await invariants(page);
  expect(r.orphans).toEqual([]);
  expect(r.starts).toEqual([ids[0], ids[1], ids[2]]);
  await expect(page.locator('.hs-orphans')).toHaveCount(0);
  const s = await studioState(page);
  expect(s.brani[2].text).toBe('Un paragrafo scritto adesso per la tempesta.');
  expect(s.project.cues.map(c => c.note).sort()).toEqual(['Tempesta']);
  // Dopo il ricaricamento tutto resta com'è.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect((await invariants(page)).starts).toEqual([ids[0], ids[1], ids[2]]);
});

test('un brano svuotato resta senza testo, si riempie scrivendo e si recupera con Ctrl+Z', async ({ page }) => {
  const ids = await fourBrani(page);
  await clickIn(page, 'Quarto paragrafo');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(400);
  let r = await invariants(page);
  expect(r.starts).toEqual(ids); // il brano non sparisce
  expect(r.empty).toBe(1);
  expect(r.orphans).toEqual([]);
  await expect(page.locator('.hs-brano').nth(3)).toContainText('senza testo');
  await expect(page.locator('.notification', { hasText: 'non è più collegato' })).toHaveCount(0);
  // Ctrl+Z restituisce il testo al brano.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await studioState(page)).brani[3].text).toBe('Quarto paragrafo, la sera torna la quiete.');
  // Svuotato di nuovo, ciò che si scrive lì diventa il suo testo.
  await clickIn(page, 'Quarto paragrafo');
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('Nuova chiusa.');
  await page.waitForTimeout(400);
  expect((await studioState(page)).brani[3].text).toBe('Nuova chiusa.');
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const s = await studioState(page);
  expect(s.brani.map(b => b.id)).toEqual(ids);
  expect(s.brani[3].text).toBe('Nuova chiusa.');
});

test('unisci al brano precedente, poi Ctrl+Z e Ctrl+Y nel foglio: i materiali seguono la suddivisione', async ({ page }) => {
  const ids = await fourBrani(page);
  await addInterpretation(page, 1, 'Mercato');
  await branoOp(page, 1, 'merge-prev');
  let r = await invariants(page);
  expect(r.starts).toEqual([ids[0], ids[2], ids[3]]);
  expect((await studioState(page)).project.cues.find(c => c.note === 'Mercato').brano).toBe(ids[0]);
  await editor(page).click();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await invariants(page)).starts).toEqual(ids);
  expect((await studioState(page)).project.cues.find(c => c.note === 'Mercato').brano).toBe(ids[1]);
  expect((await invariants(page)).orphans).toEqual([]);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await invariants(page)).starts).toEqual([ids[0], ids[2], ids[3]]);
  expect((await studioState(page)).project.cues.find(c => c.note === 'Mercato').brano).toBe(ids[0]);
  expect((await invariants(page)).orphans).toEqual([]);
});

test('copia e incolla: il testo incollato fuori dai brani resta libero, i vecchi marcatori non contano', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ids = await fourBrani(page);
  const before = (await studioState(page)).brani.map(b => b.text);
  // Copia reale del paragrafo di B, incollato in un paragrafo nuovo dopo D.
  await clickIn(page, 'Secondo paragrafo');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await page.keyboard.press('Control+c');
  await clickIn(page, 'Quarto paragrafo');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(500);
  let r = await invariants(page);
  expect(r.starts).toEqual(ids);
  expect((await studioState(page)).brani.map(b => b.text)).toEqual(before);
  expect(await editor(page).innerText()).toMatch(/quiete\.\s+Secondo paragrafo, il mercato si anima\.\s*$/);
  // HTML di una versione precedente con il marcatore d'inizio di B, incollato prima di A: ignorato.
  const old = `<p data-hs-brano="${ids[1]}">Un paragrafo di un documento precedente.</p>`;
  await page.evaluate(async h => {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([h], { type: 'text/html' }), 'text/plain': new Blob(['x'], { type: 'text/plain' }) })]);
  }, old);
  await clickIn(page, 'Terzo paragrafo');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+v');
  await page.waitForTimeout(500);
  r = await invariants(page);
  expect(r.starts).toEqual(ids);
  expect(r.orphans).toEqual([]);
  expect((await studioState(page)).brani.map(b => b.text)).toEqual(before);
});

test('cursore, scheda aperta e modifica sono stati distinti; il clic nel pannello non sposta il cursore', async ({ page }) => {
  const ids = await fourBrani(page);
  // La Partitura SEGUE il brano del cursore: la sua scheda si apre (una sola).
  await clickIn(page, 'Terzo paragrafo');
  await expect(page.locator(`.hs-brano[data-brano="${ids[2]}"]`)).toHaveClass(/current/);
  await expect(page.locator(`.hs-brano[data-brano="${ids[2]}"] .hs-caret-tag`)).toBeVisible();
  await expect(page.locator(`.hs-mgroup[data-brano="${ids[2]}"]`)).toHaveClass(/current/);
  await expect(page.locator(`.hs-brano[data-brano="${ids[2]}"]`)).toHaveClass(/expanded/);
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(1);
  // Chiusa a mano, la scheda non si riapre mentre si scrive nello stesso brano.
  await page.locator(`.hs-brano[data-brano="${ids[2]}"] .hs-brano-sel`).click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0);
  await page.keyboard.type(' ancora');
  await page.waitForTimeout(400);
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0);
  // Cambiando brano la scheda precedente resta chiusa e si apre quella nuova.
  await clickIn(page, 'Quarto paragrafo');
  await expect(page.locator(`.hs-brano[data-brano="${ids[3]}"]`)).toHaveClass(/expanded/);
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(1);
  // La freccia apre e chiude la scheda; il cursore resta nel brano D.
  const headA = page.locator(`.hs-brano[data-brano="${ids[0]}"] .hs-brano-sel`);
  await headA.click();
  await expect(page.locator(`.hs-brano[data-brano="${ids[0]}"]`)).toHaveClass(/expanded/);
  await expect(headA).toHaveAttribute('aria-expanded', 'true');
  const caret = await page.evaluate(() => getSelection().anchorNode && getSelection().anchorNode.textContent);
  expect(caret).toContain('Quarto paragrafo');
  await headA.click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(0); // tutte ridotte
  // Una sola scheda aperta: dal margine si apre B, A resta chiusa.
  await page.locator(`.hs-mgroup[data-brano="${ids[1]}"]`).click();
  await expect(page.locator('.hs-brano.expanded')).toHaveCount(1);
  await expect(page.locator(`.hs-brano[data-brano="${ids[1]}"]`)).toHaveClass(/expanded/);
  // Da tastiera.
  await page.locator(`.hs-brano[data-brano="${ids[3]}"] .hs-brano-sel`).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator(`.hs-brano[data-brano="${ids[3]}"]`)).toHaveClass(/expanded/);
  await page.keyboard.press('Enter');
  await expect(page.locator(`.hs-brano[data-brano="${ids[3]}"]`)).not.toHaveClass(/expanded/);
  // Il nuovo brano dichiara il suo punto d'inizio e lo evidenzia.
  await clickIn(page, 'Secondo paragrafo');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Un nuovo paragrafo nel brano B.');
  await page.waitForTimeout(300);
  await expect(page.locator('#hsStartTarget')).toContainText('Un nuovo paragrafo nel brano B');
  await page.locator('#hsMarkBtn').hover();
  await expect(page.locator('.hs-mhl').first()).toHaveClass(/visible/);
  await page.locator('#hsMarkBtn').click();
  const r = await invariants(page);
  expect(r.starts.length).toBe(5);
  expect(r.starts.slice(0, 2)).toEqual(ids.slice(0, 2));
});

// Matrice: per ogni testo del corpus, operazioni comuni di scrittura; dopo
// ognuna le invarianti, e nessun brano scollegato se il suo inizio è ancora nel testo.
const CORPUS = {
  'paragrafi brevi': '<p>Uno.</p><p>Due.</p><p>Tre.</p><p>Quattro.</p><p>Cinque.</p>',
  'titoli e sottotitoli': '<h1>Il porto</h1><p>Le barche rientravano lente al tramonto.</p><h2>La tempesta</h2><p>Il vento cambiò all\'improvviso sul mare.</p><h3>La notte</h3><p>Poi tutto tacque, fino al mattino seguente.</p>',
  'elenchi': '<p>Le cose da portare al mercato del sabato:</p><ul><li>pane fresco</li><li>olio nuovo</li></ul><ol><li>prima la piazza</li><li>poi il porto</li></ol><p>E alla fine il ritorno verso casa, lentamente.</p>',
  'paragrafi identici': '<p>La campana suonò ancora una volta.</p><p>La campana suonò ancora una volta.</p><p>La campana suonò ancora una volta.</p>'
};
for (const [name, html] of Object.entries(CORPUS)) {
  test(`matrice delle operazioni: ${name}`, async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await setContent(page, html);
    await openScore(page);
    await page.locator('#hsMarkAllBtn').click();
    const ids = (await invariants(page)).starts;
    expect(ids.length).toBeGreaterThan(2);
    await addInterpretation(page, 1, 'Indicazione di prova');
    const firstText = await editor(page).evaluate(e => e.querySelector('[data-hs-brano]:nth-of-type(2)') ? '' : '');
    // Scrittura in mezzo al secondo brano, nuovo paragrafo, Backspace.
    const second = await page.locator('.hs-brano').nth(1).locator('.hs-excerpt').textContent();
    await clickIn(page, second.replace('…', '').trim().slice(0, 8));
    await page.keyboard.press('End');
    await page.keyboard.type(' aggiunta');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Paragrafo inserito.');
    await page.keyboard.press('Backspace');
    let r = await invariants(page);
    expect(r.starts).toEqual(ids);
    expect(r.orphans).toEqual([]);
    // Titolo, citazione e di nuovo testo sul secondo brano.
    for (const b of ['#fmtH2', '#fmtQuote', '#fmtP']) {
      await clickIn(page, second.replace('…', '').trim().slice(0, 8));
      await page.locator(b).click();
      await page.waitForTimeout(250);
      r = await invariants(page);
      expect(r.starts, b).toEqual(ids);
    }
    // Annulla e ripeti.
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+y');
    await page.waitForTimeout(400);
    r = await invariants(page);
    expect(new Set(r.starts)).toEqual(new Set(ids));
    // Le indicazioni restano sempre.
    expect((await studioState(page)).project.cues.map(c => c.note)).toEqual(['Indicazione di prova']);
    // Ricaricamento.
    await page.reload();
    await expect(page.locator('html.hs-studio-ready')).toBeAttached();
    r = await invariants(page);
    expect(new Set(r.starts)).toEqual(new Set(ids));
    void firstText;
  });
}

test('paragrafi identici: un riferimento ambiguo non viene ricollegato in silenzio', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, CORPUS['paragrafi identici'] + '<p>La campana suonò ancora una volta.</p>');
  await openScore(page);
  await clickIn(page, 'La campana');
  await page.locator('#hsMarkBtn').click();
  await addInterpretation(page, 0, 'Rintocchi');
  const [id] = (await invariants(page)).starts;
  // Altrove si aggiunge un titolo in cima: quattro candidati identici, la posizione non basta più.
  await externalEdit(page, [['<p>La campana', '<p>Un titolo aggiunto altrove.</p><p>La campana']]);
  await expect(page.locator('.notification', { hasText: 'non è stato ritrovato' })).toBeVisible();
  await openScore(page);
  const r = await invariants(page);
  expect(r.starts).toEqual([]);
  expect(r.orphans).toEqual([id]);
  await expect(page.locator('.hs-orphans')).toContainText('1 indicazione');
});

for (const [w, hgt] of [[1366, 768], [1024, 600]]) {
  test(`Partitura a ${w}×${hgt}, con l'elenco dei documenti chiuso e aperto`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hgt });
    await fourBrani(page);
    await addInterpretation(page, 1, 'Una indicazione con un testo abbastanza lungo da andare a capo nel pannello');
    for (const docs of [false, true]) {
      if (docs) { await page.locator('#hswBrand').click(); await page.waitForTimeout(450); } // fine dell'animazione del pannello
      await expect(page.locator('#panelLeftCollapse')).toHaveClass(docs ? /^(?!.*collapsed)/ : /collapsed/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nessuno scorrimento orizzontale').toBe(true);
      const aside = await page.locator('#hsAside').boundingBox();
      const paper = await page.locator('.paper-page').boundingBox();
      expect(aside.x + aside.width).toBeLessThanOrEqual(w + 1);
      if (docs) { const side = await page.locator('#panelLeftCollapse').boundingBox(); expect(side.x + side.width).toBeLessThanOrEqual(paper.x + 1); }
      expect(paper.width).toBeGreaterThan(w <= 1024 && docs ? 300 : 420);
      // Comandi del brano scelto raggiungibili.
      const del = page.locator('.hs-brano.selected .hs-cue .hs-danger');
      await del.scrollIntoViewIfNeeded();
      await expect(del).toBeInViewport();
      await expect(page.locator('.hs-mgroup').first()).toBeVisible();
      await page.screenshot({ path: test.info().outputPath(`partitura-${w}-${docs ? 'documenti' : 'solo'}.png`) });
    }
  });
}

test('composizione dopo una nuova segmentazione: indicazioni e voci seguono i loro brani', async ({ page }) => {
  const ids = await fourBrani(page);
  await addInterpretation(page, 2, 'Tempesta');
  let tl = await timeline(page);
  expect(tl.spans.map(s => s.brano)).toEqual(ids);
  // Unione di C con B dal pannello: un brano in meno nella composizione, nessuna indicazione persa.
  await branoOp(page, 2, 'merge-prev');
  tl = await timeline(page);
  expect(tl.spans.map(s => s.brano)).toEqual([ids[0], ids[1], ids[3]]);
  expect(tl.warnings.filter(w => /scollegat/.test(w.text || ''))).toEqual([]);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(3);
  await view(page, 'scrittura');
  const md = (await exportAs(page, 'exportMdBtn')).buffer.toString('utf8');
  expect(md).not.toMatch(/Tempesta|data-hs/);
});

test('progetto già danneggiato dalla versione precedente (benvenuto, due scollegati uguali): si recupera', async ({ page }) => {
  await openApp(page);
  await openScore(page);
  // Stato lasciato dal difetto: l'elenco porta l'identificativo Z, il progetto ricorda X (2 indicazioni) e Y (vuoto), entrambi scollegati.
  const docId = await page.evaluate(() => window.HSW.core.docs.currentId);
  const head = 'Salvataggio automatico. Testo, partitura e registrazioni vengon';
  await page.evaluate(async ({ docId, head }) => {
    // L'elenco del benvenuto che comincia con «Salvataggio automatico» (non quello annidato nei tre ambienti).
    const ul = [...document.querySelectorAll('.paper-editor-input ul')].find(u => u.textContent.trim().startsWith('Salvataggio automatico'));
    ul.setAttribute('data-hs-brano', 'bzzzzzzzz1');
    window.HSW.core.saveSilently();
    const p = { format: 2, docId, created: 1, modified: 1, brani: { bxxxxxxxx1: { head, lastText: head + 'o salvati mentre' }, byyyyyyyy1: { head, lastText: head + 'o salvati mentre' }, bzzzzzzzz1: { head: 'Altro inizio, diverso da quello noto', lastText: 'x' } },
      cues: [{ id: 'c1', brano: 'bxxxxxxxx1', type: 'interpretazione', note: 'Leggere piano' }, { id: 'c2', brano: 'bxxxxxxxx1', type: 'interpretazione', note: 'Sottolineare' }],
      takes: [], selectedTakes: {}, edits: {}, freeClips: [], mix: { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 0.6, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} } };
    await new Promise(res => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => { const t = r.result.transaction('projects', 'readwrite'); t.objectStore('projects').put(p); t.oncomplete = () => res(); }; });
  }, { docId, head });
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const s = await studioState(page);
  // Il vuoto sparisce all'apertura; quello con le indicazioni è mostrato, con il brano dallo stesso inizio come destinazione proposta.
  expect(s.orphans).toEqual(['bxxxxxxxx1']);
  expect(Object.keys(s.project.brani)).not.toContain('byyyyyyyy1');
  const o = page.locator('.hs-orphan[data-brano=bxxxxxxxx1]');
  await expect(o).toContainText('2 indicazioni');
  await expect(o).toContainText('stesso inizio del brano A');
  await o.locator('[data-orphan=move]').click();
  const after = await invariants(page);
  expect(after.orphans).toEqual([]);
  expect(after.starts).toEqual(['bzzzzzzzz1']);
  await expect(page.locator('.hs-brano.selected')).toContainText('Leggere piano');
  await expect(page.locator('.hs-brano.selected')).toContainText('Sottolineare');
});

test('ambienti senza brani: Registrazione e Montaggio spiegano che cosa faranno e aprono la Partitura', async ({ page }) => {
  await openApp(page);
  await view(page, 'registrazione');
  const rec = page.locator('#hsRecordBlank');
  await expect(rec).toContainText('Ancora nessun brano da registrare');
  await expect(rec.locator('.hs-blank-steps li')).toHaveCount(3);
  await view(page, 'montaggio');
  const mix = page.locator('#hsMixBlank');
  await expect(mix).toBeVisible();
  // La linea del tempo resta utilizzabile sotto la guida.
  await expect(page.locator('#hsAddSound')).toBeEnabled();
  await mix.locator('#hsMixBlankScore').click();
  await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'scrittura');
  await expect(page.locator('body')).toHaveClass(/hs-score-panel/);
  await expect(page.locator('#hsTabPartitura')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#hsMarkBtn')).toBeVisible();
  // Con un brano la guida sparisce.
  await page.locator('#hsMarkAllBtn').click();
  await view(page, 'montaggio');
  await expect(page.locator('#hsMixBlank')).toHaveCount(0);
  await view(page, 'registrazione');
  await expect(page.locator('#hsRecordBlank')).toHaveCount(0);
});
