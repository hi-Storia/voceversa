// Brani delimitati: un brano è un intervallo di testo (anche parte di un
// paragrafo o più paragrafi), il testo fuori dai brani è libero. Solo
// interazioni reali (clic, trascinamento, tastiera, appunti, annulla/ripeti,
// cambio di documento, ricarica, apertura di archivi); il modello si legge
// solo per verificare.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { openApp, newDoc, editor, setContent, exportAs, selectDoc, storedDocs } from './helpers.mjs';
import { openScore, studioState, view, timeline, externalEdit } from './studio-helpers.mjs';
import { hashText } from '../custom/studio/model.js';

test.describe.configure({ timeout: 60_000 });

const AUDIOGUIDA = 'Da quassù, ormai da tantissimo tempo, ogni mattina mi diverto a salutare il mare Adriatico e le montagne del Gran Sasso. Ma oggi sono molto felice, perché ci sei anche tu ad ascoltarmi!';
const FRASE1 = 'Da quassù, ormai da tantissimo tempo, ogni mattina mi diverto a salutare il mare Adriatico e le montagne del Gran Sasso.';
const FRASE2 = 'Ma oggi sono molto felice, perché ci sei anche tu ad ascoltarmi!';

/** Posizione (sullo schermo) di un carattere: n-esimo carattere del testo cercato. */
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
/** Attende che il foglio sia fermo (lo scorrimento morbido verso un brano scelto). */
async function settle(page) {
  let prev = null;
  for (let k = 0; k < 40; k++) {
    const now = await page.evaluate(() => { const r = document.querySelector('.paper-editor-input').getBoundingClientRect(); return Math.round(r.top) + ':' + Math.round(r.left); });
    if (now === prev) return;
    prev = now;
    await page.waitForTimeout(60);
  }
}
/** Selezione con il mouse, dal primo carattere di «from» all'ultimo di «to». */
async function dragSelect(page, from, to) {
  await settle(page);
  // Il clic chiude la selezione precedente e può far scorrere il foglio.
  const before = await charRect(page, from, 0);
  await page.mouse.click(before.left + 1, before.y);
  await settle(page);
  const a = await charRect(page, from, 0), b = await charRect(page, to, -1);
  await page.mouse.move(a.left + 1, a.y);
  await page.mouse.down();
  await page.mouse.move((a.left + b.right) / 2, (a.y + b.y) / 2, { steps: 4 });
  await page.mouse.move(b.right - 1, b.y, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}
/** Clic reale nel testo, prima del carattere n del testo cercato. */
async function clickAt(page, text, n = 0) {
  await settle(page);
  const r = await charRect(page, text, n);
  await page.mouse.click(r.left + 1, r.y);
  await page.waitForTimeout(250);
}
const brani = async page => (await studioState(page)).brani;
const texts = async page => (await brani(page)).map(b => b.text);
async function branoOp(page, n, op) {
  await page.locator('.hs-brano').nth(n).locator('.hs-brano-menu-btn').click();
  await page.locator(`#hsBranoMenu [data-brano-op="${op}"]`).click();
}
/** Area occupata da un insieme di rettangoli del margine (per confrontare evidenziazione e risultato). */
const areaOf = (page, sel) => page.locator(sel).evaluateAll(ns => {
  const rs = ns.map(n => n.getBoundingClientRect()).filter(r => r.width && r.height);
  if (!rs.length) return null;
  return { n: rs.length, top: Math.round(Math.min(...rs.map(r => r.top))), bottom: Math.round(Math.max(...rs.map(r => r.bottom))), left: Math.round(Math.min(...rs.map(r => r.left))), right: Math.round(Math.max(...rs.map(r => r.right))), lines: [...new Set(rs.map(r => Math.round(r.top)))].length };
});
function sameArea(a, b) {
  expect(a && b, 'entrambe le aree esistono').toBeTruthy();
  for (const k of ['top', 'bottom', 'left', 'right']) expect(Math.abs(a[k] - b[k]), k).toBeLessThanOrEqual(3);
  expect(a.lines).toBe(b.lines);
}
/** Crea il brano proposto, verificando che l'evidenziazione mostrata prima corrisponda al brano creato. */
async function markAndCompare(page) {
  await page.locator('#hsMarkMargin').hover();
  await expect(page.locator('.hs-mhl').first()).toHaveClass(/visible/);
  const shown = await areaOf(page, '.hs-mhl');
  await page.locator('#hsMarkMargin').click();
  await page.waitForTimeout(250);
  sameArea(shown, await areaOf(page, '.hs-mrange')); // il brano creato è evidenziato (scelto)
}

test('audioguida: paragrafo intero, una frase, la parte libera, una porzione; ciò che si evidenzia è ciò che si crea', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, `<p>${AUDIOGUIDA}</p><p>Seconda tappa: la piazza.</p>`);
  const html = await editor(page).innerHTML();
  await openScore(page);
  // Senza selezione: solo il paragrafo del cursore.
  await clickAt(page, 'ogni mattina');
  await expect(page.locator('#hsStartTarget')).toContainText('Dal paragrafo');
  await markAndCompare(page);
  expect(await texts(page)).toEqual([AUDIOGUIDA]);
  expect(await editor(page).innerHTML()).toBe(html); // il documento non cambia
  await branoOp(page, 0, 'remove'); // senza materiali: subito
  expect(await texts(page)).toEqual([]);
  // Una frase, selezionata con il mouse.
  await dragSelect(page, 'Da quassù', 'Gran Sasso.');
  await expect(page.locator('#hsStartTarget')).toContainText('Dalla selezione');
  await markAndCompare(page);
  expect(await texts(page)).toEqual([FRASE1]);
  await expect(page.locator('#hsFreeNote')).toContainText('Testo libero, fuori dai brani: 1 parte');
  await expect(page.locator('.hs-mtick-end')).toHaveCount(1); // fine a metà riga, visibile sul foglio
  await expect(page.locator('.hs-mfree')).toHaveCount(1);
  // Il resto del paragrafo: con il cursore lì, si propone solo la parte libera.
  await clickAt(page, 'molto felice');
  await expect(page.locator('#hsStartTarget')).toContainText('Dalla parte libera del paragrafo');
  await markAndCompare(page);
  expect(await texts(page)).toEqual([FRASE1, FRASE2]);
  await expect(page.locator('.hs-mtick-start')).toHaveCount(1);
  // Annulla e ripeti dal pannello.
  await page.locator('#hsPanelUndoBtn').click();
  expect(await texts(page)).toEqual([FRASE1]);
  await page.locator('#hsPanelRedoBtn').click();
  expect(await texts(page)).toEqual([FRASE1, FRASE2]);
  // Una porzione dentro un brano: rifiutata, il motivo è dichiarato; fuori dai brani: esatta.
  await dragSelect(page, 'ci sei', 'anche tu');
  await expect(page.locator('#hsMarkBtn')).toBeDisabled();
  await expect(page.locator('#hsStartTarget')).toContainText('del brano B');
  await expect(page.locator('#hsMarkMargin')).toHaveCount(0);
  await branoOp(page, 1, 'remove');
  await dragSelect(page, 'ci sei', 'anche tu');
  await markAndCompare(page);
  expect(await texts(page)).toEqual([FRASE1, 'ci sei anche tu']);
  expect(await editor(page).innerHTML()).toBe(html);
  // Dopo il ricaricamento, le stesse estensioni.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect(await texts(page)).toEqual([FRASE1, 'ci sei anche tu']);
});

test('selezioni su più paragrafi con titolo, citazione, elenco e formattazione; nessuna sovrapposizione', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, '<h2>La torre</h2><p>Prima riga con <b>grassetto</b> e <i>corsivo</i>.</p><blockquote>Una citazione breve.</blockquote><ul><li>Primo punto</li><li>Secondo punto</li></ul><p>Chiusa finale.</p>');
  const html = await editor(page).innerHTML();
  await openScore(page);
  await dragSelect(page, 'grassetto', 'Primo punto');
  await markAndCompare(page);
  expect(await texts(page)).toEqual(['grassetto e corsivo.\nUna citazione breve.\nPrimo punto']);
  expect(await editor(page).innerHTML()).toBe(html);
  // Selezione che interseca il brano: rifiutata.
  await dragSelect(page, 'citazione', 'Secondo');
  await expect(page.locator('#hsMarkBtn')).toBeDisabled();
  await expect(page.locator('#hsStartTarget')).toContainText('del brano A');
  // Il titolo e la parte libera prima del brano, sulla stessa riga.
  await clickAt(page, 'La torre', 2);
  await expect(page.locator('#hsStartTarget')).toContainText('Dal paragrafo');
  await markAndCompare(page);
  await clickAt(page, 'Prima riga', 3);
  await expect(page.locator('#hsStartTarget')).toContainText('Dalla parte libera del paragrafo');
  await markAndCompare(page);
  expect(await texts(page)).toEqual(['La torre', 'Prima riga con', 'grassetto e corsivo.\nUna citazione breve.\nPrimo punto']);
  // Il punto d'elenco successivo e la chiusa insieme.
  await dragSelect(page, 'Secondo punto', 'finale.');
  await markAndCompare(page);
  expect((await texts(page))[3]).toBe('Secondo punto\nChiusa finale.');
  // Formattare dentro un brano non cambia l'estensione.
  const ids = (await brani(page)).map(b => b.id);
  await dragSelect(page, 'citazione', 'breve');
  await page.keyboard.press('Control+b');
  await page.waitForTimeout(400);
  expect((await brani(page)).map(b => b.id)).toEqual(ids);
  expect((await texts(page))[2]).toBe('grassetto e corsivo.\nUna citazione breve.\nPrimo punto');
  await expect(editor(page).locator('blockquote b, blockquote strong')).toHaveCount(1);
  expect(await editor(page).innerHTML()).not.toContain('data-hs-brano');
});

test('confini: scrivere all\'inizio, alla fine e nelle parti libere, andare a capo, cancellare, unire paragrafi', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, '<p>Alfa beta gamma. Delta epsilon.</p><p>Zeta eta.</p>');
  await openScore(page);
  // Mostra il margine superiore: sul bordo Chromium Linux scorre durante il trascinamento.
  await editor(page).hover();
  await page.mouse.wheel(0, -page.viewportSize().height);
  await expect.poll(() => page.locator('#paperScroll').evaluate(el => el.scrollTop)).toBe(0);
  await dragSelect(page, 'Delta', 'epsilon.');
  await expect(page.locator('#hsStartTarget')).toContainText('«Delta epsilon.»');
  await page.locator('#hsMarkBtn').click();
  expect(await texts(page)).toEqual(['Delta epsilon.']);
  const [id] = (await brani(page)).map(b => b.id);
  // All'inizio e alla fine: il testo scritto entra nel brano.
  await clickAt(page, 'Delta', 0);
  await page.keyboard.type('Ecco: ');
  await page.keyboard.press('End');
  await page.keyboard.type(' Fine');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Ecco: Delta epsilon. Fine']);
  // Nelle parti libere: non entra.
  await clickAt(page, 'beta', 0);
  await page.keyboard.type('quasi ');
  await clickAt(page, 'Zeta', 0);
  await page.keyboard.type('Dopo: ');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Ecco: Delta epsilon. Fine']);
  // A capo alla fine del brano: il paragrafo nuovo è libero.
  await clickAt(page, 'Fine', -1);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Riga nuova.');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Ecco: Delta epsilon. Fine']);
  // A capo dentro il brano: il brano comprende i due paragrafi.
  await clickAt(page, 'epsilon.', 0);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Ecco: Delta\nepsilon. Fine']);
  // Unire di nuovo i paragrafi (Backspace a inizio riga): il brano resta uno.
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Ecco: Delta epsilon. Fine']);
  // Cancellare a cavallo del confine: il brano si accorcia, il resto non cambia.
  await dragSelect(page, 'gamma.', 'Ecco:');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual(['Delta epsilon. Fine']);
  expect(await editor(page).innerText()).toMatch(/^Alfa quasi beta\s+Delta epsilon\. Fine\s+Riga nuova\.\s+Dopo: Zeta eta\.\s*$/);
  // Svuotato del tutto: resta senza testo (con i suoi materiali), non sparisce.
  await dragSelect(page, 'Delta', 'Fine');
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  const b = await brani(page);
  expect(b.map(x => x.id)).toEqual([id]);
  expect(b[0].text).toBe('');
  await expect(page.locator('.hs-brano').first()).toContainText('senza testo');
  // Annulla del testo: tutto torna, passo dopo passo, con lo stesso brano.
  for (let k = 0; k < 2; k++) await page.keyboard.press('Control+z');
  await expect.poll(() => texts(page)).toEqual(['Ecco: Delta epsilon. Fine']);
  expect((await brani(page))[0].id).toBe(id);
});

test('un paragrafo libero scritto fra due brani: nessun brano segnato come «cursore», «+ Brano» propone quel paragrafo', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, '<p>Primo brano del percorso.</p><p>Secondo brano del percorso.</p>');
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  await clickAt(page, 'Secondo', 0);
  await expect(page.locator('.hs-brano.current')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft'); // fine del primo paragrafo
  await page.keyboard.press('Enter');
  await page.keyboard.type('In mezzo, testo libero.');
  await page.waitForTimeout(400);
  expect(await texts(page)).toEqual(['Primo brano del percorso.', 'Secondo brano del percorso.']);
  await expect(page.locator('.hs-brano.current')).toHaveCount(0);
  await expect(page.locator('.hs-mgroup.current')).toHaveCount(0);
  await expect(page.locator('#hsStartTarget')).toContainText('Dal paragrafo «In mezzo, testo libero.»');
});

test('Ctrl+Z e Ctrl+Y nel foglio: creazione del brano e scrittura in ordine cronologico', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, `<p>${AUDIOGUIDA}</p>`);
  await openScore(page);
  await dragSelect(page, 'Ma oggi', 'ascoltarmi!');
  await page.locator('#hsMarkBtn').click();
  expect(await texts(page)).toEqual([FRASE2]);
  const created = await editor(page).innerHTML();
  await clickAt(page, 'ascoltarmi!', -1);
  await page.keyboard.press('End');
  await page.keyboard.type(' Benvenuti');
  await page.waitForTimeout(300);
  expect(await texts(page)).toEqual([FRASE2 + ' Benvenuti']);
  // La scrittura si annulla a passi (quelli del core), fino al testo di quando il brano è nato.
  for (let k = 0; k < 15 && (await editor(page).innerHTML()) !== created; k++) { await page.keyboard.press('Control+z'); await page.waitForTimeout(150); }
  expect(await editor(page).innerHTML()).toBe(created);
  expect(await texts(page)).toEqual([FRASE2]);
  await page.keyboard.press('Control+z'); // la creazione del brano
  await expect.poll(() => texts(page)).toEqual([]);
  expect(await editor(page).innerText()).toContain(AUDIOGUIDA);
  await page.keyboard.press('Control+y'); // di nuovo il brano
  await expect.poll(() => texts(page)).toEqual([FRASE2]);
  for (let k = 0; k < 15 && JSON.stringify(await texts(page)) !== JSON.stringify([FRASE2 + ' Benvenuti']); k++) { await page.keyboard.press('Control+y'); await page.waitForTimeout(150); }
  expect(await texts(page)).toEqual([FRASE2 + ' Benvenuti']);
});

test('cambio di documento, ricaricamento e testo modificato altrove: estensioni conservate', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, `<p>${AUDIOGUIDA}</p><p>Seconda tappa: la piazza.</p>`);
  const first = (await storedDocs(page)).currentId;
  await openScore(page);
  await dragSelect(page, 'Ma oggi', 'ascoltarmi!');
  await page.locator('#hsMarkBtn').click();
  const [id] = (await brani(page)).map(b => b.id);
  // Un altro documento con un suo brano.
  await newDoc(page);
  await setContent(page, '<p>Un altro racconto.</p>');
  await openScore(page);
  await clickAt(page, 'altro');
  await page.locator('#hsMarkBtn').click();
  expect(await texts(page)).toEqual(['Un altro racconto.']);
  await selectDoc(page, first);
  await expect.poll(() => texts(page)).toEqual([FRASE2]);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  expect(await texts(page)).toEqual([FRASE2]);
  // Altrove si aggiunge un paragrafo in cima: il brano si ritrova sul suo testo (unico).
  await externalEdit(page, [['<p>Da quassù', '<p>Introduzione aggiunta altrove.</p><p>Da quassù']]);
  await expect(page.locator('.notification', { hasText: 'non è stato ritrovato' })).toHaveCount(0);
  const b = await brani(page);
  expect(b.map(x => [x.id, x.text])).toEqual([[id, FRASE2]]);
});

test('progetto del formato 2 con un brano su più paragrafi: estensione, voci e composizione conservate', async ({ page }) => {
  // Archivio di una versione precedente: il brano A comincia con il suo marcatore e
  // prosegue (regole di allora) su un titolo e una citazione senza marcatore.
  const zip = await JSZip.loadAsync(fs.readFileSync(new URL('./fixtures/progetto-iterazione1.hsproject.zip', import.meta.url)));
  const m = JSON.parse(await zip.file('manifest.json').async('string'));
  const a = 'Era una mattina come tante altre. Le botteghe stavano aprendo e la piazza cominciava ad animarsi.';
  let html = await zip.file(m.document.file).async('string');
  html = html.replace('</p><p data-hs-brano="bdemob">', '</p><h2>Il mercato</h2><blockquote>Una voce dalla folla.</blockquote><p data-hs-brano="bdemob">');
  const aText = `${a}\nIl mercato\nUna voce dalla folla.`;
  m.formatVersion = 2;
  m.project.format = 2;
  m.project.takes.find(t => t.brano === 'bdemoa').textHash = hashText(aText); // registrata sul brano intero
  m.document.sha256 = createHash('sha256').update(html).digest('hex');
  zip.file(m.document.file, html);
  zip.file('manifest.json', JSON.stringify(m));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  await openApp(page);
  await page.locator('#hswOpenFile').setInputFiles({ name: 'formato2.hsproject.zip', mimeType: 'application/zip', buffer });
  await expect(page.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  await expect.poll(async () => (await studioState(page)).project.format).toBe(4);
  const s = await studioState(page);
  expect(s.project.migrated.from).toBe(2);
  expect(s.brani.map(b => [b.id, b.text])).toEqual([
    ['bdemoa', aText], // non ristretto al primo paragrafo
    ['bdemob', 'Nessuno poteva immaginare quello che sarebbe successo di lì a poche ore.'],
    ['bdemoc', 'Quel giorno avrebbe cambiato la storia della città.']
  ]);
  expect(s.orphans).toEqual([]);
  for (const t of s.project.takes) expect(t.textHash, `voce del brano ${t.brano} ancora valida`).toBe(s.brani.find(b => b.id === t.brano).hash);
  expect(s.project.cues.length).toBe(m.project.cues.length);
  await view(page, 'montaggio');
  const tl = await timeline(page);
  expect(tl.clips.filter(c => c.kind === 'voce').map(c => [c.brano, +c.duration.toFixed(2)])).toEqual([['bdemoa', 2], ['bdemob', 1.5], ['bdemoc', 1]]);
  expect(tl.warnings).toEqual([]);
  // Il documento non è stato riscritto; i vecchi marcatori restano e sono ignorati.
  expect(await editor(page).innerHTML()).toBe(html);
  // Dopo il ricaricamento la conversione non si ripete e le estensioni restano.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const s2 = await studioState(page);
  expect(s2.project.migrated.at).toBe(s.project.migrated.at);
  expect(s2.brani.map(b => b.text)).toEqual(s.brani.map(b => b.text));
});

test('esportazioni del testo identiche prima e dopo la creazione dei brani', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await setContent(page, `<h2>Tappa uno</h2><p>${AUDIOGUIDA}</p><ul><li>Un punto</li></ul>`);
  const before = {};
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) before[k] = (await exportAs(page, k)).buffer.toString('utf8');
  await openScore(page);
  await dragSelect(page, 'Da quassù', 'Gran Sasso.');
  await page.locator('#hsMarkBtn').click();
  await clickAt(page, 'Un punto');
  await page.locator('#hsMarkBtn').click();
  expect((await texts(page)).length).toBe(2);
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) {
    const now = (await exportAs(page, k)).buffer.toString('utf8');
    const strip = s => s.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z|\d{1,2}\/\d{1,2}\/\d{4}[^<\n]*/g, ''); // date di esportazione
    expect(strip(now), k).toBe(strip(before[k]));
    expect(now).not.toContain('data-hs-brano');
  }
});

for (const [w, hgt] of [[1366, 768], [1024, 600]]) {
  test(`margine dei brani delimitati a ${w}×${hgt}: confini visibili, nessuna sovrapposizione, nessuno scorrimento orizzontale`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hgt });
    await openApp(page);
    await newDoc(page);
    await setContent(page, `<h2>Il faro</h2><p>${AUDIOGUIDA}</p><p>Seconda tappa: la piazza, con il mercato e la fontana.</p><p>Terza tappa: il porto.</p>`);
    await openScore(page);
    await dragSelect(page, 'Da quassù', 'Gran Sasso.');
    await page.locator('#hsMarkBtn').click();
    await dragSelect(page, 'Ma oggi', 'la fontana.');
    await page.locator('#hsMarkBtn').click();
    expect((await texts(page)).length).toBe(2);
    await clickAt(page, 'Terza tappa');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nessuno scorrimento orizzontale').toBe(true);
    const g = await page.locator('.hs-mgroup, #hsMarkMargin').evaluateAll(ns => ns.map(n => { const r = n.getBoundingClientRect(); return [r.top, r.bottom, r.left, r.right]; }).sort((a, b) => a[0] - b[0]));
    expect(g.length).toBe(3);
    for (let i = 1; i < g.length; i++) expect(g[i][0]).toBeGreaterThanOrEqual(g[i - 1][1] - 0.5);
    const paper = await page.locator('.paper-page').boundingBox();
    for (const r of g) expect(r[2]).toBeGreaterThanOrEqual(paper.x - 1);
    await expect(page.locator('.hs-mtick-start')).toHaveCount(1); // B comincia a metà riga
    await expect(page.locator('.hs-mtick-end')).toHaveCount(1);   // A finisce a metà riga
    const aside = await page.locator('#hsAside').boundingBox();
    expect(aside.x + aside.width).toBeLessThanOrEqual(w + 1);
    await expect(page.locator('#hsMarkBtn')).toBeInViewport();
    await page.screenshot({ path: test.info().outputPath(`delimitati-${w}.png`) });
    // A pannello chiuso il foglio torna quello della scrittura normale.
    await page.locator('#hsScoreBtn').click();
    await expect(page.locator('.hs-margin')).toHaveCount(0);
  });
}
