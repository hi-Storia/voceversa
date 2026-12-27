// Un progetto che il browser non riesce a leggere (27/12/2026). Non è un progetto che non c'è: si apriva il documento
// senza brani e senza avvisi, e il primo gesto salvava quel vuoto al posto del progetto vero. Qui le letture non
// riescono davvero (la transazione si interrompe), tante volte quante ne chiede il test; oppure il collegamento con
// l'archivio è chiuso. Si guarda che cosa si vede, che cosa resta nell'archivio del browser e come si torna a lavorare.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, deleteDoc, download, openExport, recordNotices, notices } from './helpers.mjs';
import { openDemo, openScore, view, importVoice, exportMenu, withoutDoc, studioState, idbCount } from './studio-helpers.mjs';
import { clickAfter, clickBefore } from './cupolotta.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', BENVENUTO = 'Benvenuto in VoceVersa';
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const brani = page => page.locator('.hs-brano');
const nav = (page, v) => page.locator(`#hsNav [data-view=${v}]`);
const viewIs = (page, v) => expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', v);
const drawer = page => page.locator('#hsDiary');
/** L'avviso nel pannello di Scrittura, e il suo pulsante. */
const box = page => page.locator('#hsAside .hs-unread');
const retry = page => box(page).getByRole('button', { name: 'Riprova' });
const errors = async page => (await notices(page)).filter(n => n.startsWith('error'));

/**
 * Da qui le letture di un progetto possono non riuscire: la transazione si interrompe, come quando il disco o
 * l'archivio hanno un guasto. Le scritture funzionano: è così che un vuoto può finire al posto del progetto.
 */
async function fragile(page) {
  await page.addInitScript(() => {
    const { get, getAll } = IDBObjectStore.prototype;
    const broken = () => JSON.parse(sessionStorage.getItem('hs-test-rotti') || '{}');
    const fails = (s, key) => {
      if (s.name !== 'projects' || s.transaction.mode !== 'readonly') return false;
      const b = broken(), id = key === undefined ? Object.keys(b).find(k => b[k] > 0) : key;
      if (!(b[id] > 0)) return false;
      if (key !== undefined) { b[id]--; sessionStorage.setItem('hs-test-rotti', JSON.stringify(b)); }
      window.__failed = (window.__failed || 0) + 1;
      return true;
    };
    IDBObjectStore.prototype.get = function (key) { const r = get.call(this, key); if (fails(this, key)) this.transaction.abort(); return r; };
    IDBObjectStore.prototype.getAll = function (...a) { const r = getAll.apply(this, a); if (fails(this)) this.transaction.abort(); return r; };
    // Il collegamento con l'archivio, per chiuderlo come fa il browser.
    const { open } = indexedDB, all = window.__links = [];
    IDBFactory.prototype.open = function (...a) { const r = open.apply(this, a); r.addEventListener('success', () => all.push(r.result)); return r; };
  });
}
/** Le prossime `times` letture del progetto di un documento non riescono, anche dopo aver ricaricato la pagina. */
const spoil = (page, title, times = 1e6) => page.evaluate(([t, n]) => {
  const { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
  sessionStorage.setItem('hs-test-rotti', JSON.stringify({ ...JSON.parse(sessionStorage.getItem('hs-test-rotti') || '{}'), [id]: n }));
  window.__failed = 0;
}, [title, times]);
const heal = page => page.evaluate(() => sessionStorage.removeItem('hs-test-rotti'));
/** Quante letture non sono riuscite nella pagina che si vede. */
const failed = page => page.evaluate(() => window.__failed || 0);

/** I progetti come sono scritti nell'archivio del browser, { titolo: progetto }: si leggono da un'altra strada, che il guasto non tocca. */
const stored = page => page.evaluate(() => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const db = r.result, out = {}, docs = JSON.parse(localStorage.getItem('tw-docs')).docs, q = db.transaction('projects').objectStore('projects').openCursor();
    q.onsuccess = () => {
      const c = q.result;
      if (!c) { db.close(); ok(out); return; }
      out[(docs.find(d => d.id === c.key) || { title: 'nessun documento' }).title.replace(' (esempio)', '')] = c.value;
      c.continue();
    };
  };
}));
/** Sceglie un documento dal selettore, senza aspettare il suo progetto. */
async function choose(page, title, words) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
  await expect(editor(page)).toContainText(words);
}
/** Scrive nel foglio dopo una parola, da tastiera. */
async function type(page, after, text) { await clickAfter(page, after); await page.keyboard.type(text); }

/** La piazza (3 brani, 13 indicazioni, una traccia di diario), il porto e il benvenuto, che non ha brani. */
async function start(page) {
  await fragile(page);
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page);
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await expect(brani(page)).toHaveCount(3);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyText').fill('Riflessione della piazza');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(1);
  await page.locator('#hsDyClose').click();
  await saved(page);
}
/** Il documento che si vede c'è, il suo progetto non si legge: lo si dice, e di brani e viste non c'è nulla. */
async function unreadable(page) {
  await expect(box(page)).toBeVisible();
  await expect(box(page)).toContainText('non riesce a leggere il progetto di questo documento');
  await expect(retry(page)).toBeEnabled();
  await viewIs(page, 'scrittura');
  await expect(brani(page)).toHaveCount(0);
  await expect(page.locator('.hs-margin, #hsMarkBtn, #hsDemoBtn, #hsNoteNewBtn')).toHaveCount(0);
  await expect(page.locator('#hsNav [aria-busy=true]')).toHaveCount(0);
}

// ------------------------------------------------------------------ 1. aprire
test('progetto illeggibile: si dice, nulla lo sostituisce, e «Riprova» lo riporta con ciò che si è scritto intanto', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  expect([Object.keys(before[PIAZZA].brani).length, before[PIAZZA].cues.length, before[PIAZZA].diary.length]).toEqual([3, 13, 1]);
  await page.evaluate(() => document.querySelector('#hsScoreBtn').click()); // il pannello era chiuso: il messaggio si vede lo stesso
  await expect(page.locator('#hsAside')).toBeHidden();
  await spoil(page, PIAZZA);
  await page.reload();
  await expect(editor(page)).toContainText('Era una mattina');
  await unreadable(page);
  expect((await errors(page)).join()).toContain('non riesce a leggere il progetto');

  // Si lavora come sempre: si scrive, si annulla, si prova ad aprire un brano. L'archivio non cambia.
  await type(page, 'come tante altre', ' in paese');
  await clickBefore(page, 'Nessuno poteva');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(editor(page)).toContainText('come tante altre in paese');
  await expect(page.locator('#hsMarkMargin')).toHaveCount(0);
  await page.locator('#hsTabAppunti').click();
  await unreadable(page);
  await page.locator('#hsTabPartitura').click();
  await saved(page);
  expect(await stored(page)).toEqual(before);

  // Riprova, e non riesce ancora: lo ridice. Poi riesce.
  await retry(page).click();
  await expect.poll(async () => (await errors(page)).length).toBe(2);
  await unreadable(page);
  await expect(retry(page)).toBeFocused(); // da tastiera si può premere ancora
  await heal(page);
  await retry(page).click();
  await projectLoaded(page);
  await expect(box(page)).toBeHidden();
  await expect(page.locator('#hsAside')).toBeHidden(); // com'era stato lasciato
  await openScore(page);
  await expect(brani(page)).toHaveCount(3);
  await expect(brani(page).first()).toContainText('come tante altre in paese');
  const { project } = await studioState(page);
  expect([project.cues, project.diary]).toEqual([before[PIAZZA].cues, before[PIAZZA].diary]);
  await page.reload();
  await projectLoaded(page);
  await openScore(page);
  await expect(brani(page).first()).toContainText('come tante altre in paese');
  await expect(brani(page)).toHaveCount(3);
});

test('illeggibile anche dopo aver chiuso la pagina: gli intervalli hanno seguito ciò che si è scritto', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  await spoil(page, PIAZZA);
  await page.reload();
  await unreadable(page);
  await type(page, 'come tante altre', ' in paese');
  await saved(page);
  await page.reload();
  await unreadable(page);
  await page.locator('#hsScoreBtn').click(); // chiude l’avviso, non la Partitura: i brani, tornando, si vedono
  await expect(box(page)).toBeHidden();
  expect(await stored(page)).toEqual(before);
  await heal(page);
  await page.reload();
  await projectLoaded(page);
  await expect(page.locator('#hsAside')).toBeVisible();
  await expect(brani(page).first()).toContainText('come tante altre in paese');
  expect((await studioState(page)).brani.map(b => b.letter)).toEqual(['A', 'B', 'C']);
});

for (const times of [1, 2]) {
  test(`una lettura che non riesce ${times === 1 ? 'una volta' : 'due volte'} si ripete da sola: non se ne accorge nessuno`, async ({ page }) => {
    await start(page);
    const before = await stored(page);
    await spoil(page, PIAZZA, times);
    await page.reload();
    await projectLoaded(page);
    expect(await failed(page)).toBeGreaterThanOrEqual(times);
    await openScore(page);
    await expect(brani(page)).toHaveCount(3);
    expect((await studioState(page)).project.cues).toEqual(before[PIAZZA].cues);
    expect(await errors(page)).toEqual([]);
  });
}

// ------------------------------------------------------------------ 2. cambiare documento e vista
test('da Registrazione a un documento illeggibile: niente di quello lasciato; Registrazione si apre appena si legge', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1);
  await selectDocByTitle(page, PORTO);
  await viewIs(page, 'registrazione');
  await expect(page.locator('#hsStatusInfo')).toContainText('brani registrati su 4');
  const before = await stored(page);
  await spoil(page, PIAZZA);
  await choose(page, PIAZZA, 'Era una mattina');
  await unreadable(page);
  expect(await page.evaluate(() => { const { state: S } = window.HSW.studioApi; return [S.project, S.resolved.brani.length]; })).toEqual([null, 0]);
  await expect(page.locator('#hsStatusInfo')).toHaveText('');
  await expect(page.locator('#hsRecord')).toBeHidden();
  // «I tuoi dati», da cui si può eliminare tutto, dice ancora che con i documenti se ne vanno le registrazioni.
  await page.locator('#hswPrivacyBtn').click();
  await expect(page.locator('#hswPrivacySummary')).toContainText('Le registrazioni e i suoni di Studio sono 1 ');
  await page.keyboard.press('Escape');

  // Chiedere una vista vale come «Riprova»: non riesce, e non si resta ad aspettare.
  await nav(page, 'registrazione').click();
  await expect(nav(page, 'registrazione')).toHaveAttribute('aria-busy', 'true');
  await unreadable(page);
  await page.keyboard.press('Alt+3');
  await expect.poll(async () => (await errors(page)).length).toBe(3);
  await unreadable(page);
  const asked = await failed(page);
  await page.keyboard.press('Alt+1'); // Scrittura c'è già: nessuna lettura
  await page.waitForTimeout(300);
  expect(await failed(page)).toBe(asked);
  expect(await stored(page)).toEqual(before);

  // Gli altri documenti funzionano; tornando, si legge.
  await selectDocByTitle(page, PORTO);
  await expect(brani(page)).toHaveCount(4);
  await choose(page, PIAZZA, 'Era una mattina');
  await unreadable(page);
  await heal(page);
  await nav(page, 'registrazione').click();
  await viewIs(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(3);
  await expect(page.locator('#hsStatusInfo')).toContainText('1 brani registrati su 3');
  expect((await studioState(page)).project.takes).toEqual(before[PIAZZA].takes);
});

/** Partitura, Appunti, Registrazione e Montaggio dicono che si sta aspettando, o no (cambio-documento.spec.mjs). */
const still = (page, yes) => expect(page.locator('#hsScore[aria-busy=true], #hsNotes[aria-busy=true], #hsRecord[aria-busy=true], #hsMix[aria-busy=true]')).toHaveCount(yes ? 4 : 0);
/** Si prova a togliere un brano mentre la Partitura è ferma: con il mouse, poi azionando uno dopo l'altro gli stessi comandi. */
async function tryRemove(page) {
  await brani(page).nth(1).locator('.hs-brano-menu-btn').click();
  for (const s of ['#hsBranoMenu [data-brano-op=remove]', '#hsRemoveDlg input[value=delete]', '#hsRemoveGo']) await page.locator(s).evaluateAll(all => all.forEach(e => e.click()));
  await expect(page.locator('#hsBranoMenu, #hsRemoveDlg')).toHaveCount(0);
}

test('la lettura dell’altro documento non riesce e si ripete: intanto il progetto di prima è fermo, che poi si legga o no', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  // Due letture vanno a vuoto, la terza riesce (e aspetta il test).
  await hold(page, 'project');
  await spoil(page, PORTO, 2);
  await choose(page, PORTO, 'La sera scendeva');
  for (const n of [1, 2]) {
    await expect.poll(() => failed(page)).toBeGreaterThanOrEqual(n);
    await tryRemove(page);
  }
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  await still(page, true);
  await tryRemove(page);
  await release(page, 'project');
  await projectLoaded(page);
  await still(page, false);
  await expect(brani(page)).toHaveCount(4);
  await saved(page);
  expect(await stored(page)).toEqual(before);

  // Non riesce nessuna: alla fine c'è solo l'avviso, e «Riprova» si può premere.
  await spoil(page, PIAZZA);
  await choose(page, PIAZZA, 'Era una mattina');
  await unreadable(page);
  await still(page, false);
  await heal(page);
  await retry(page).click();
  await projectLoaded(page);
  await expect(brani(page)).toHaveCount(3);

  // Mentre si riprova si va altrove: l'avviso di quello che non si leggeva non compare più.
  const said = (await errors(page)).length;
  await spoil(page, PORTO);
  await choose(page, PORTO, 'La sera scendeva');
  await expect.poll(() => failed(page)).toBeGreaterThan(0);
  await choose(page, BENVENUTO, 'scrivi un testo');
  await projectLoaded(page);
  await still(page, false);
  await expect.poll(() => failed(page)).toBeGreaterThanOrEqual(3); // le prove dell'altro sono finite
  await page.waitForTimeout(300);
  await expect(box(page)).toHaveCount(0);
  expect((await errors(page)).length).toBe(said);
  await saved(page);
  expect(await stored(page)).toEqual(before);
});

test('progetto salvato da una versione più recente: non se ne vede un altro al suo posto, e resta com’è', async ({ page }) => {
  await start(page);
  await page.evaluate(t => new Promise(ok => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => {
      const x = r.result.transaction('projects', 'readwrite'), s = x.objectStore('projects'), { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
      s.get(id).onsuccess = e => s.put({ ...e.target.result, format: 99 });
      x.oncomplete = () => { r.result.close(); ok(); };
    };
  }), PORTO);
  const before = await stored(page);
  await choose(page, PORTO, 'La sera scendeva');
  await unreadable(page);
  await type(page, 'La sera scendeva', ' piano');
  await saved(page);
  await selectDocByTitle(page, PIAZZA);
  await expect(brani(page)).toHaveCount(3);
  await still(page, false);
  await saved(page);
  expect(await stored(page)).toEqual(before);
});

test('documento illeggibile eliminato: se ne va con il suo progetto, e l’altro si apre', async ({ page }) => {
  await start(page);
  await spoil(page, PIAZZA);
  await page.reload();
  await unreadable(page);
  await deleteDoc(page, PIAZZA);
  await projectLoaded(page);
  await expect(box(page)).toBeHidden();
  await expect.poll(() => withoutDoc(page)).toEqual([]);
  await selectDocByTitle(page, PORTO);
  await openScore(page);
  await expect(brani(page)).toHaveCount(4);
});

test('eliminato un documento con un modulo aperto, al suo posto ne compare uno illeggibile: se ne può scegliere un altro', async ({ page }) => {
  await start(page);
  await selectDocByTitle(page, PORTO);
  await openScore(page);
  await expect(brani(page)).toHaveCount(4);
  await page.locator('.hs-cue button[title=Modifica]').first().click();
  await expect(page.locator('.hs-cue-form')).toBeVisible();
  await spoil(page, PIAZZA);
  await spoil(page, BENVENUTO);
  await deleteDoc(page, PORTO);
  await expect(box(page)).toBeVisible();
  await heal(page);
  const other = (await editor(page).innerText()).includes('Era una mattina') ? BENVENUTO : PIAZZA;
  await selectDocByTitle(page, other);
  await projectLoaded(page);
  await expect(box(page)).toBeHidden();
});
test('il testo copiato in un documento nuovo si può lavorare, e quello illeggibile resta com’è', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  await spoil(page, PIAZZA);
  await page.reload();
  await unreadable(page);
  await newDoc(page);
  await expect(box(page)).toBeHidden();
  await page.keyboard.type('Era una mattina come tante altre.');
  await openScore(page);
  await page.locator('#hsMarkBtn').click();
  await expect(brani(page)).toHaveCount(1);
  await saved(page);
  const after = await stored(page);
  expect(after[PIAZZA]).toEqual(before[PIAZZA]);
  expect(Object.keys(after).length).toBe(Object.keys(before).length + 1);
});

// ------------------------------------------------------------------ 3. esportare
test('esportare un documento illeggibile: nessun file a metà, e lo si dice; il testo si esporta', async ({ page }) => {
  await start(page);
  await spoil(page, PIAZZA);
  await page.reload();
  await unreadable(page);
  const files = [];
  page.on('download', d => files.push(d.suggestedFilename()));
  await openExport(page);
  await expect(page.locator('#hswExportMenu [data-export=audio-master]')).toBeDisabled();
  await expect(page.locator('#hswExportMenu')).toContainText('non riesce a leggere il progetto di questo documento');
  await expect(page.locator('#hswExportMenu')).not.toContainText('sta arrivando');
  await page.keyboard.press('Escape');
  await exportMenu(page, 'project');
  await expect(page.locator('#hswExportBtn')).toHaveAttribute('aria-busy', 'true'); // si riprova a leggerlo
  await expect.poll(async () => (await errors(page)).join()).toContain('Progetto NON esportato');
  await expect(page.locator('#hswExportBtn')).not.toHaveAttribute('aria-busy');
  await unreadable(page);
  expect(files).toEqual([]);
  await download(page, () => exportMenu(page, 'exportTxtBtn'));
  // E appena si legge, il file c'è: chiederlo vale come «Riprova».
  await heal(page);
  await exportMenu(page, 'project');
  await expect(page.locator('#hsAsk')).toContainText('Includi il diario');
  const { buffer } = await download(page, () => page.locator('#hsAskOk').click());
  const m = JSON.parse(await (await JSZip.loadAsync(buffer)).file('manifest.json').async('string'));
  expect([Object.keys(m.project.brani).length, m.project.cues.length, m.project.diary.length]).toEqual([3, 13, 1]);
});

for (const [where, there] of [['da un altro documento', false], ['dal documento illeggibile', true]]) {
  test(`raccolta con un progetto illeggibile, ${where}: si vede quale manca e gli altri si esportano`, async ({ page }) => {
    await start(page);
    if (!there) await selectDocByTitle(page, PORTO);
    await spoil(page, PIAZZA);
    if (there) { await page.reload(); await unreadable(page); }
    await exportMenu(page, 'collection');
    const row = title => page.locator('#hsAsk .hs-pick-row', { hasText: title });
    await expect(row(PIAZZA)).toContainText('il browser non riesce a leggere il suo progetto');
    await expect(row(PIAZZA).locator('input')).toBeDisabled();
    await expect(row(PORTO)).toContainText('4 brani');
    await expect(row(BENVENUTO)).toContainText('solo testo');
    await page.locator('#hsAsk').getByRole('button', { name: 'nessuno' }).click();
    await page.locator('#hsAsk').getByRole('button', { name: 'Tutti' }).click();
    const { buffer } = await download(page, () => page.locator('#hsAskOk').click());
    const zip = await JSZip.loadAsync(buffer), all = Object.keys(zip.files).filter(f => /^progetti\/./.test(f));
    expect(all).toHaveLength(2);
    expect(all.join()).toContain('temporale-sul-porto');
    expect(all.join()).not.toContain('piazza');
  });
}

// ------------------------------------------------------------------ 4. il diario
test('diario di un documento illeggibile: lo dice e non lascia scrivere altrove; la bozza che c’era torna con lui', async ({ page }) => {
  await start(page);
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill('Una bozza a metà');
  await selectDocByTitle(page, PORTO);
  const before = await stored(page);
  await spoil(page, PIAZZA);
  await choose(page, PIAZZA, 'Era una mattina');
  await expect(drawer(page)).toContainText('non riesce a leggere il progetto di questo documento');
  await expect(drawer(page)).toHaveAttribute('aria-busy', 'false');
  await expect(drawer(page).locator('.hs-dy-entry, textarea, input, #hsDySave, #hsDyNew')).toHaveCount(0);
  await page.locator('#hsDyClose').click();
  await page.locator('#hsDiaryBtn').click();
  await expect(drawer(page)).toContainText('non riesce a leggere il progetto di questo documento');
  expect(await stored(page)).toEqual(before);
  await heal(page);
  await drawer(page).getByRole('button', { name: 'Riprova' }).click();
  await expect(page.locator('.hs-dy-entry')).toHaveText(/Riflessione della piazza/);
  await expect(page.locator('#hsDyText')).toHaveValue('Una bozza a metà');
  await page.locator('#hsDySave').click();
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  expect((await stored(page))[PIAZZA].diary.map(e => e.text)).toEqual(['Riflessione della piazza', 'Una bozza a metà']);
});

// ------------------------------------------------------------------ 5. una voce che si sta salvando
test('voce ancora da salvare quando il suo progetto non si legge più: non lo sostituisce, e la si può scaricare', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await hold(page, 'decode');
  await page.locator('.hs-rec-item').first().click();
  const { toneWav } = await import('./audio-fixtures.mjs');
  const voice = toneWav(440, 1);
  await page.locator('#hsImportAudio').setInputFiles({ name: 'mattina.wav', mimeType: 'audio/wav', buffer: voice });
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await selectDocByTitle(page, PORTO);
  const before = await stored(page);
  await spoil(page, PIAZZA);
  await choose(page, PIAZZA, 'Era una mattina');
  await unreadable(page);
  await release(page, 'decode');
  const ask = page.locator('#hsAsk');
  await expect(ask).toContainText('La take NON è stata salvata');
  await expect(ask).toContainText('non riesce a leggere il progetto di questo documento');
  await page.mouse.click(8, 300); // un clic fuori non la chiude: la voce si perderebbe
  await expect(ask).toBeVisible();
  const { name, buffer } = await download(page, () => page.locator('#hsAskOk').click());
  expect(name).toMatch(/^take-\d+\.wav$/);
  expect(buffer.equals(voice)).toBe(true);
  expect(await stored(page)).toEqual(before);
  await heal(page);
  await retry(page).click();
  await projectLoaded(page);
  expect((await studioState(page)).project.cues).toHaveLength(13);
  await expect.poll(async () => (await idbCount(page)).audio).toBe(0); // nel browser non resta un file che nessuno cita
});

// ------------------------------------------------------------------ 6. il collegamento con l'archivio chiuso dal browser
test('collegamento con l’archivio chiuso dal browser: si riapre da solo, e si legge e si salva come prima', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  // Senza che nessuno lo dica: la lettura seguente non riesce, e si ripete con un collegamento nuovo.
  const close = said => page.evaluate(s => { for (const db of window.__links.splice(0)) { db.close(); if (s) db.dispatchEvent(new Event('close')); } }, said);
  await close(false);
  await selectDocByTitle(page, PORTO);
  await expect(brani(page)).toHaveCount(4);
  await selectDocByTitle(page, PIAZZA);
  await expect(brani(page)).toHaveCount(3);
  // Avvisando, come fa di solito: anche il primo salvataggio riesce.
  await close(true);
  await type(page, 'come tante altre', ' in paese');
  await clickBefore(page, 'Nessuno poteva');
  await saved(page);
  await expect.poll(async () => (await stored(page))[PIAZZA].modified).toBeGreaterThan(before[PIAZZA].modified);
  expect(await errors(page)).toEqual([]);
  await page.reload();
  await projectLoaded(page);
  await expect(brani(page).first()).toContainText('come tante altre in paese');
});
