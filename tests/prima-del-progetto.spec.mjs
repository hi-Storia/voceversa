// Agire prima che il progetto del documento sia caricato (26/12/2026). Il testo compare subito, il suo
// progetto (brani, indicazioni, registrazioni) arriva da IndexedDB poco dopo: su un computer lento anche
// un secondo più tardi. Ciò che la persona fa in quell'intervallo deve valere come se il progetto ci
// fosse già. Il ritardo lo mette il test, senza attese a tempo (gates.mjs). Gesti reali; il modello si
// legge solo per verificare.
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, projectLoaded } from './helpers.mjs';
import { openDemo, openScore, openBrano, studioReady, exportMenu, importVoice, view } from './studio-helpers.mjs';
import { clickAfter, clickBefore, dragSelect } from './cupolotta.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto';

const arrived = page => page.evaluate(() => {
  const { core, studioApi } = window.HSW, S = studioApi && studioApi.state, id = core.docs.currentId;
  return !!(S && S.project) && !S.adopting && S.project.docId === id && S.track.docId === id;
});
/** La pagina si vede e il progetto è stato chiesto, ma non è arrivato. */
async function waiting(page) {
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__gate.project.queue.length)).toBeGreaterThan(0);
  expect(await arrived(page)).toBe(false);
}
async function reloadHeld(page, ...what) {
  await hold(page, ...what);
  await page.reload();
  if (what.includes('project')) await waiting(page);
  else { await expect(page.locator('.app-container.visible')).toBeVisible(); await projectLoaded(page); }
}
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
/** Sceglie un documento dal selettore, senza aspettare il suo progetto. */
async function choose(page, title, words) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
  await expect(editor(page)).toContainText(words);
}

/** Intervalli di brani, indicazioni e appunti: posizioni, testo che coprono, testo che li precede. */
async function intervals(page) {
  await projectLoaded(page);
  return page.evaluate(() => {
    const { state: S, resolve } = window.HSW.studioApi;
    resolve();
    const text = S.resolved.text, at = {};
    for (const [id, a] of Object.entries(S.project.anchors)) at[id] = { kind: a.kind || 'brano', s: a.s, e: a.e, text: text.slice(a.s, a.e), before: text.slice(Math.max(0, a.s - 12), a.s) };
    return { text, at, orphans: S.resolved.orphans, lost: S.project.cues.filter(c => c.anchorLost).map(c => c.id) };
  });
}
const brani = r => Object.values(r.at).filter(a => a.kind === 'brano').sort((x, y) => x.s - y.s).map(a => a.text);
const positions = r => Object.fromEntries(Object.entries(r.at).map(([id, a]) => [id, [a.s, a.e]]));
/** Come prima, a parte il testo aggiunto: stessi brani e stesse indicazioni, sulle stesse parole. */
function sameExcept(now, before, edits) {
  const written = t => edits.reduce((x, [after, added]) => x.replace(after, after + added), t);
  expect(now.text).toBe(written(before.text));
  expect(now.orphans).toEqual([]);
  expect(now.lost).toEqual([]);
  expect(Object.keys(now.at).sort()).toEqual(Object.keys(before.at).sort());
  for (const [id, a] of Object.entries(before.at)) expect([id, now.at[id].kind, now.at[id].before, now.at[id].text]).toEqual([id, a.kind, a.before, a.kind === 'brano' ? written(a.text) : a.text]);
}
/** Esempio semplice aperto (e quello articolato, se serve un secondo documento), progetto salvato. */
async function start(page, { porto = false } = {}) {
  await gates(page);
  await openApp(page);
  if (porto) { await openDemo(page, 'articolato'); await newDoc(page); } // gli esempi si aprono da un documento vuoto
  await openDemo(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  await saved(page);
}

// ------------------------------------------------------------------ 1. scrivere
test('scrivere in due brani prima che arrivi il progetto: il testo resta nei brani e le indicazioni sulle loro parole', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  await reloadHeld(page, 'project');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await clickAfter(page, 'la storia della città');
  await page.keyboard.type(' inter');
  expect(await arrived(page)).toBe(false);
  await release(page, 'project');
  await projectLoaded(page);
  await page.keyboard.type('a'); // l'arrivo del progetto non sposta il cursore
  const edits = [['come tante altre', ' in paese'], ['la storia della città', ' intera']];
  sameExcept(await intervals(page), before, edits);
  await expect(page.locator('.notification.warning')).toHaveCount(0); // nessun «brano non ritrovato»
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  // Tutto salvato: alla riapertura è uguale.
  await saved(page);
  await page.reload();
  await studioReady(page);
  sameExcept(await intervals(page), before, edits);
});

test('annulla e ripeti dopo aver scritto prima che arrivi il progetto: gli stessi intervalli di chi lo aveva già', async ({ page }) => {
  await start(page, { porto: true });
  const before = await intervals(page);
  /** Gli stessi gesti, aspettando il progetto oppure no; restituisce le posizioni dopo ogni passo. */
  const gestures = async slow => {
    await choose(page, PORTO, 'La sera scendeva');
    await projectLoaded(page);
    if (slow) await hold(page, 'project');
    await choose(page, PIAZZA, 'Era una mattina');
    if (slow) await waiting(page); else await projectLoaded(page);
    // Si cancella un tratto con un respiro e un'enfasi, si scrive, si annulla un poco, si riscrive.
    await dragSelect(page, 'senza fretta', 'dodici anni');
    await page.keyboard.press('Delete');
    await clickAfter(page, 'come tante altre');
    await page.keyboard.type(' in paese');
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
    await expect(editor(page)).toContainText('come tante altre in p.');
    await page.keyboard.press('Control+y');
    await expect(editor(page)).toContainText('come tante altre in pa.');
    if (slow) { expect(await arrived(page)).toBe(false); await release(page, 'project'); }
    const steps = [await intervals(page)];
    for (const key of ['z', 'y']) {
      for (let i = 0; i < 7; i++) { await page.keyboard.press('Control+' + key); steps.push(await intervals(page)); }
    }
    for (let i = 0; i < 7; i++) await page.keyboard.press('Control+z');
    await saved(page);
    return steps;
  };
  const usual = await gestures(false);
  expect(usual[7].text, 'sette annulla riportano al testo dell’apertura').toBe(before.text);
  expect(positions(usual[7])).toEqual(positions(before));
  expect(usual[14].text).toBe(usual[0].text);
  const early = await gestures(true);
  expect(early.map(r => r.text)).toEqual(usual.map(r => r.text));
  expect(early.map(positions)).toEqual(usual.map(positions));
  expect(early.every(r => !r.orphans.length && !r.lost.length)).toBe(true);
});

test('due cambi rapidi di documento, scrivendo in tutti e due: ogni progetto segue solo il suo testo', async ({ page }) => {
  await start(page, { porto: true });
  await choose(page, PORTO, 'La sera scendeva');
  const porto = await intervals(page);
  await choose(page, PIAZZA, 'Era una mattina');
  const piazza = await intervals(page);
  await hold(page, 'project');
  await choose(page, PORTO, 'La sera scendeva');
  await waiting(page);
  await clickAfter(page, 'La sera scendeva');
  await page.keyboard.type(' piano');
  // Il progetto in memoria è ancora quello di prima: non deve seguire il testo di questo documento.
  expect(await page.evaluate(() => Object.fromEntries(Object.entries(window.HSW.studioApi.state.project.anchors).map(([id, a]) => [id, [a.s, a.e]])))).toEqual(positions(piazza));
  await choose(page, PIAZZA, 'Era una mattina');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  expect(await arrived(page)).toBe(false);
  await release(page, 'project');
  sameExcept(await intervals(page), piazza, [['come tante altre', ' in paese']]);
  await saved(page);
  await choose(page, PORTO, 'La sera scendeva piano');
  sameExcept(await intervals(page), porto, [['La sera scendeva', ' piano']]);
  await expect(page.locator('.notification.warning')).toHaveCount(0);
});

test('lasciare il documento e tornarci mentre l\'ultima modifica si sta ancora salvando: è lì, e non torna indietro', async ({ page }) => {
  await start(page, { porto: true });
  const cues = page.locator('.hs-brano').first().locator('.hs-cue');
  await openBrano(page, 0);
  const all = await cues.count();
  await hold(page, 'save');
  await cues.first().locator('.hs-danger').click();
  await expect(cues).toHaveCount(all - 1);
  await expect.poll(() => held(page, 'save')).toBe(1);
  // L'altro documento non aspetta quel salvataggio.
  await choose(page, PORTO, 'La sera scendeva');
  await projectLoaded(page);
  await expect(page.locator('.hs-brano')).toHaveCount(4);
  await choose(page, PIAZZA, 'Era una mattina');
  await clickAfter(page, 'come tante altre'); // intanto si può scrivere
  await page.keyboard.type(' in paese');
  await release(page, 'save');
  await projectLoaded(page);
  await openBrano(page, 0);
  await expect(cues).toHaveCount(all - 1);
  expect(brani(await intervals(page))[0]).toContain('come tante altre in paese');
  // Il salvataggio seguente non riporta quella eliminata.
  await saved(page);
  await page.reload();
  await projectLoaded(page);
  await openBrano(page, 0);
  await expect(cues).toHaveCount(all - 1);
});

test('scrivere e ricaricare la pagina prima che il progetto arrivi: il brano si ritrova', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  await reloadHeld(page, 'project');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await saved(page);
  await page.reload();
  await waiting(page);
  await clickAfter(page, 'come tante altre in paese');
  await page.keyboard.type(' nostro');
  await release(page, 'project');
  sameExcept(await intervals(page), before, [['come tante altre', ' in paese nostro']]);
});

test('riaperta la pagina, tutto il testo cancellato prima che arrivi il progetto torna con Ctrl+Z, e brani e indicazioni con lui', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  for (const wait of [false, true]) { // si annulla ancora senza il progetto, oppure appena c'è
    await reloadHeld(page, 'project');
    await clickAfter(page, 'come tante altre');
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Delete');
    await expect(editor(page)).toHaveText('');
    if (wait) { await release(page, 'project'); await projectLoaded(page); }
    await page.keyboard.press('Control+z');
    expect(await arrived(page)).toBe(wait);
    if (!wait) await release(page, 'project');
    expect(await intervals(page)).toEqual(before);
    await saved(page);
  }
});

test('aprire un esempio e scriverci subito: i brani seguono il testo', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  await page.evaluate(() => { const S = window.HSW.studioApi.state; window.HSW.core.deleteDocument(S.docId); });
  await newDoc(page);
  await openScore(page);
  await hold(page, 'project');
  await page.locator('#hsDemoBtn').click();
  await expect(editor(page)).toContainText('come tante altre');
  await waiting(page);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await release(page, 'project');
  const now = await intervals(page);
  expect(brani(now)).toEqual(brani(before).map(t => t.replace('come tante altre', 'come tante altre in paese')));
  const words = r => Object.values(r.at).filter(a => a.kind !== 'brano').map(a => [a.kind, a.before, a.text]);
  expect(words(now)).toEqual(words(before));
});

// ------------------------------------------------------------------ progetti di formati precedenti
/** Riscrive ad applicazione chiusa il documento aperto e il suo progetto (stessa origine, senza applicazione). */
async function rewrite(page, change) {
  await page.goto('./LICENSE.txt');
  await page.evaluate(async change => {
    const data = JSON.parse(localStorage.getItem('tw-docs')), doc = data.docs.find(d => d.id === data.currentId);
    const db = await new Promise(res => { const r = indexedDB.open('hi-storia-studio'); r.onsuccess = () => res(r.result); });
    const run = (mode, fn) => new Promise(res => { const t = db.transaction('projects', mode), r = fn(t.objectStore('projects')); t.addEventListener('complete', () => res(r.result)); });
    const project = await run('readonly', s => s.get(doc.id));
    const next = new Function('doc', 'project', change)(doc, project);
    localStorage.setItem('tw-docs', JSON.stringify(data));
    await run('readwrite', s => s.put(next));
    db.close();
  }, change);
}

test('progetto del formato 3: chi scrive prima che arrivi ritrova brani e impostazioni', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  await rewrite(page, `
    // Com'era allora: niente indicazioni ancorate né appunti, intervallo di 0,6 s; la copia degli intervalli senza il loro tipo.
    for (const id of Object.keys(project.anchors)) if (project.anchors[id].kind) delete project.anchors[id];
    project.cues = project.cues.filter(c => !['respiro'].includes(c.type) && (c.scope || 'brano') === 'brano');
    const { notes, diary, pendingAudioDelete, ...p } = project;
    p.format = 3; p.mix = { ...p.mix, gap: 0.6 };
    const k = 'hs-anchors:' + doc.id, mirror = JSON.parse(localStorage.getItem(k));
    mirror.a = Object.fromEntries(Object.entries(p.anchors).map(([id, a]) => [id, [a.s, a.e, a.v]]));
    localStorage.setItem(k, JSON.stringify(mirror));
    return p;`);
  await hold(page, 'project');
  await page.goto('./');
  await waiting(page);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in paese');
  await clickBefore(page, 'Quel giorno avrebbe');
  await page.keyboard.type('Ma ');
  await release(page, 'project');
  const now = await intervals(page);
  expect(brani(now)).toEqual(brani(before).map(t => t.replace('come tante altre', 'come tante altre in paese').replace('Quel giorno avrebbe', 'Ma Quel giorno avrebbe')));
  expect(now.orphans).toEqual([]);
  expect(await page.evaluate(() => { const p = window.HSW.studioApi.state.project; return [p.format, p.mix.gap]; })).toEqual([4, 0.6]);
});

test('documento del formato 2 (marcatori nel testo): chi scrive prima che arrivi il progetto ritrova i brani', async ({ page }) => {
  await gates(page);
  await openApp(page);
  await newDoc(page);
  await rewrite(page, `
    doc.title = 'Il porto'; doc.content = '<p data-hs-brano="balba00001">Alba sul porto: le reti asciugano al sole.</p><p>I gabbiani aspettano.</p><p data-hs-brano="bmercato01">Il mercato apre presto.</p>';
    return { format: 2, docId: doc.id, created: 1, modified: 1, brani: { balba00001: { head: 'Alba sul porto: le reti asciugano al sole.' }, bmercato01: { head: 'Il mercato apre presto.' } },
      cues: [{ id: 'cvoci', brano: 'bmercato01', type: 'interpretazione', note: 'Vivace' }], takes: [], selectedTakes: {}, edits: {}, freeClips: [], mix: { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 0.6, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} } };`);
  await hold(page, 'project');
  await page.goto('./');
  await waiting(page);
  const opened = await editor(page).innerHTML();
  await clickAfter(page, 'le reti');
  await page.keyboard.type(' bagnate');
  await clickAfter(page, 'Il mercato apre');
  await page.keyboard.type(' molto');
  await release(page, 'project');
  const now = await intervals(page);
  expect(brani(now)).toEqual(['Alba sul porto: le reti bagnate asciugano al sole.\nI gabbiani aspettano.', 'Il mercato apre molto presto.']);
  expect(now.orphans).toEqual([]);
  expect(await page.evaluate(() => { const p = window.HSW.studioApi.state.project; return [p.format, p.mix.gap, p.cues.map(c => c.brano)]; })).toEqual([4, 0.6, ['bmercato01']]);
  // Annullando tutto si torna al testo dell'apertura, con i marcatori di allora: la conversione non lo cambia.
  for (let i = 0; i < ' bagnate molto'.length; i++) await page.keyboard.press('Control+z');
  expect(await editor(page).innerHTML()).toBe(opened);
  expect(brani(await intervals(page))).toEqual(['Alba sul porto: le reti asciugano al sole.\nI gabbiani aspettano.', 'Il mercato apre presto.']);
});

test('scrivere mentre un file .vove si apre, e intanto tornare al documento di prima, che non deve aspettare', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  const [file] = await Promise.all([page.waitForEvent('download'), exportMenu(page, 'project')]);
  const buffer = fs.readFileSync(await file.path());
  await view(page, 'scrittura');
  await saved(page);
  const before = await intervals(page), first = await page.evaluate(() => window.HSW.core.docs.currentId);
  const writing = async words => { await clickAfter(page, 'come tante altre'); await page.keyboard.type(words); };
  await hold(page, 'audio');
  await page.locator('#hswOpenFile').setInputFiles({ name: 'piazza.vove', mimeType: 'application/zip', buffer });
  await expect.poll(() => page.evaluate(() => window.__gate.audio.queue.length)).toBeGreaterThan(0);
  const second = await page.evaluate(() => window.HSW.core.docs.currentId);
  expect(second).not.toBe(first);
  await writing(' al mare'); // il testo del file c'è già, il suo progetto no
  await nav(page, 'montaggio').click();
  await expect(nav(page, 'montaggio')).toHaveAttribute('aria-busy', 'true');
  await nav(page, 'scrittura').click();
  // Il documento di prima ha ancora il suo progetto: la Partitura lo segue e le viste si aprono subito.
  await page.evaluate(id => window.HSW.core.selectDocument(id), first);
  await writing(' in paese');
  await expect(page.locator('.hs-brano').first()).toContainText('come tante altre in paese');
  await nav(page, 'registrazione').click();
  await viewIs(page, 'registrazione');
  await expect(page.locator('.hs-rec-item').first()).toContainText('in paese');
  await nav(page, 'scrittura').click();
  await viewIs(page, 'scrittura');
  expect(await page.evaluate(() => window.HSW.studioApi.state.adopting)).toBe(true);
  await release(page, 'audio');
  await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.adopting)).toBe(false);
  sameExcept(await intervals(page), before, [['come tante altre', ' in paese']]);
  await page.evaluate(id => window.HSW.core.selectDocument(id), second);
  sameExcept(await intervals(page), before, [['come tante altre', ' al mare']]);
  expect(await page.evaluate(() => window.HSW.studioApi.state.project.takes.length)).toBe(1);
});

// ------------------------------------------------------------------ 2. cambiare vista
const viewIs = (page, v) => expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', v);
const nav = (page, v) => page.locator(`#hsNav [data-view=${v}]`);

test('Registrazione e Montaggio premuti prima che arrivi il progetto si aprono appena c\'è; vale l\'ultima scelta', async ({ page }) => {
  await start(page);
  await reloadHeld(page, 'project', 'focus');
  await nav(page, 'registrazione').click();
  await expect(nav(page, 'registrazione')).toHaveAttribute('aria-busy', 'true'); // il clic è stato preso
  await viewIs(page, 'scrittura');
  await release(page, 'project');
  await viewIs(page, 'registrazione');
  await expect(nav(page, 'registrazione')).toHaveClass(/active/);
  await expect(page.locator('#hsNav [aria-busy]')).toHaveCount(0);
  await expect(page.locator('.hs-rec-item')).toHaveCount(3);
  await expect(page.locator('#hsRecord')).toBeFocused();
  await release(page, 'focus');
  await expect(page.locator('#hsRecord')).toBeFocused(); // il core non lo riporta sul foglio
  // Dalla tastiera.
  await reloadHeld(page, 'project');
  await page.keyboard.press('Alt+3');
  await release(page, 'project');
  await viewIs(page, 'montaggio');
  await expect(page.locator('#hsMix')).toBeVisible();
  // Due scelte: conta la seconda, anche se è restare in Scrittura.
  await reloadHeld(page, 'project');
  await nav(page, 'montaggio').click();
  await page.keyboard.press('Alt+2');
  await expect(page.locator('#hsNav [aria-busy]')).toHaveCount(1);
  await release(page, 'project');
  await viewIs(page, 'registrazione');
  await reloadHeld(page, 'project');
  await nav(page, 'registrazione').click();
  await nav(page, 'scrittura').click();
  await release(page, 'project');
  await projectLoaded(page);
  await expect(nav(page, 'scrittura')).toHaveClass(/active/);
  await expect(page.locator('#hsNav [aria-busy]')).toHaveCount(0);
  await viewIs(page, 'scrittura');
});

test('Registrazione premuta subito dopo un cambio di documento mostra il documento nuovo', async ({ page }) => {
  await start(page, { porto: true });
  await hold(page, 'project');
  await choose(page, PORTO, 'La sera scendeva');
  await waiting(page);
  await nav(page, 'registrazione').click();
  await viewIs(page, 'scrittura'); // mai i brani del documento di prima sotto il titolo di questo
  await release(page, 'project');
  await viewIs(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(4);
  await expect(page.locator('#hsRecord')).toContainText('La sera scendeva');
});

test('il pannello aperto o chiuso prima che arrivi il progetto resta così, e non cambia negli altri documenti', async ({ page }) => {
  const button = page.locator('#hsScoreBtn');
  const panel = open => expect(button).toHaveAttribute('aria-pressed', String(open));
  await start(page, { porto: true });
  await panel(true);
  // Cambio di documento: si chiude quello del porto.
  await hold(page, 'project');
  await choose(page, PORTO, 'La sera scendeva');
  await waiting(page);
  await button.click();
  await panel(false);
  await release(page, 'project');
  await projectLoaded(page);
  await panel(false);
  // All'apertura della pagina si riapre.
  await reloadHeld(page, 'project');
  await button.click();
  await panel(true);
  await release(page, 'project');
  await projectLoaded(page);
  await panel(true);
  await expect(page.locator('.hs-brano')).toHaveCount(4);
  // Nell'altro è rimasto com'era.
  await button.click();
  await panel(false);
  await choose(page, PIAZZA, 'Era una mattina');
  await projectLoaded(page);
  await panel(true);
});

// ------------------------------------------------------------------ 3. il cursore rimesso nel testo dal core
const expanded = page => page.locator('.hs-brano').evaluateAll(all => all.map(e => e.classList.contains('expanded')));
/** Il pannello segue il cursore con un breve ritardo (120 ms): si guarda dopo. */
const settled = page => page.waitForTimeout(400);

test('la scheda aperta dalla persona resta aperta quando il core rimette il cursore nel testo', async ({ page }) => {
  await start(page);
  await reloadHeld(page, 'focus');
  await openBrano(page, 0);
  await release(page, 'focus');
  await expect(editor(page)).toBeFocused(); // il cursore arriva lo stesso: si può scrivere
  await settled(page);
  expect(await expanded(page)).toEqual([true, false, false]);
  // Il pannello segue ancora il cursore, se lo sposta la persona.
  await clickAfter(page, 'Verso mezzogiorno');
  await expect.poll(() => expanded(page)).toEqual([false, true, false]);
});

test('scheda aperta con il cursore già nel testo da prima che arrivasse il progetto: resta aperta', async ({ page }) => {
  await start(page);
  await reloadHeld(page, 'project', 'focus');
  // Il primo dei due timer del core scatta mentre si aspetta il progetto, il secondo dopo che la scheda è aperta.
  await page.evaluate(() => window.__gate.focus.queue.shift()());
  await expect(editor(page)).toBeFocused();
  await release(page, 'project');
  await projectLoaded(page);
  await openBrano(page, 0);
  await release(page, 'focus');
  await settled(page);
  expect(await expanded(page)).toEqual([true, false, false]);
});

test('scheda aperta nell\'istante in cui il core rimette il cursore: resta aperta', async ({ page }) => {
  await start(page);
  await reloadHeld(page, 'focus');
  // Il browser avvisa che il cursore si è spostato solo più tardi: il clic arriva prima dell'avviso.
  await page.evaluate(() => { for (const go of window.__gate.focus.queue.splice(0)) go(); document.querySelector('.hs-brano .hs-brano-sel').click(); });
  await settled(page);
  expect(await expanded(page)).toEqual([true, false, false]);
});

test('anche un appunto aperto a mano resta aperto quando il core rimette il cursore nel testo', async ({ page }) => {
  await start(page);
  await page.locator('#hsAside [role=tab]', { hasText: 'Appunti' }).click();
  for (const [from, to, words] of [['Era una', 'tante altre', 'Sul primo rigo'], ['arrivò il', 'primo rintocco.', 'Sulla fine']]) {
    await dragSelect(page, from, to);
    await page.locator('#hsNoteNewBtn').click();
    await page.locator('#hsNotes textarea').first().fill(words);
    await page.locator('#hsNotes button', { hasText: 'Salva' }).first().click();
    await expect(page.locator('.hs-note[data-note]', { hasText: words })).toBeVisible();
  }
  await saved(page);
  await reloadHeld(page, 'focus');
  const note = page.locator('.hs-note[data-note]');
  await note.first().locator('button').first().click();
  await expect(note.first()).toHaveClass(/expanded/);
  await release(page, 'focus');
  await expect(editor(page)).toBeFocused();
  await settled(page);
  await expect(note.first()).toHaveClass(/expanded/);
  await expect(note.last()).not.toHaveClass(/expanded/);
});

test('chi ha cliccato nel testo mentre aspettava trova aperta la scheda di quel brano, appena c\'è', async ({ page }) => {
  await start(page);
  await reloadHeld(page, 'project');
  await clickAfter(page, 'Verso mezzogiorno');
  await release(page, 'project');
  await expect.poll(() => expanded(page)).toEqual([false, true, false]);
});

test('chi scrive appena il foglio compare non si ritrova le lettere in fondo al documento', async ({ page }) => {
  await start(page);
  const before = await intervals(page);
  await reloadHeld(page, 'focus');
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in');
  await release(page, 'focus');
  await page.keyboard.type(' paese');
  sameExcept(await intervals(page), before, [['come tante altre', ' in paese']]);
  // Lo stesso dopo un cambio di documento.
  await newDoc(page);
  await hold(page, 'focus');
  await choose(page, PIAZZA, 'Era una mattina');
  await projectLoaded(page);
  await clickAfter(page, 'come tante altre in paese');
  await page.keyboard.type(' nos');
  await release(page, 'focus');
  await page.keyboard.type('tro');
  sameExcept(await intervals(page), before, [['come tante altre', ' in paese nostro']]);
});

test('chi non ha ancora messo il cursore lo trova in fondo al testo, pronto per scrivere', async ({ page }) => {
  await start(page, { porto: true });
  await reloadHeld(page, 'focus');
  await page.locator('#paperScroll').click({ position: { x: 12, y: 200 } }); // un clic nel vuoto, accanto al foglio, non cambia nulla
  await expect(editor(page)).not.toBeFocused();
  await release(page, 'focus');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(' Fine.');
  await expect(editor(page)).toHaveText(/il primo rintocco\. Fine\.$/);
  // Vale per ogni documento aperto, anche se in quello di prima si è scritto.
  await saved(page);
  await choose(page, PORTO, 'La sera scendeva');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type(' Ecco.');
  await expect(editor(page)).toHaveText(/ancora al suo posto\. Ecco\.$/);
});
