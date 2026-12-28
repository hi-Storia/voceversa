// Due salvataggi insieme sullo stesso documento (27/12/2026). Chi salvava qualcosa di un documento già lasciato leggeva una
// copia del progetto, vi aggiungeva il suo e la riscriveva intera: di due take, o di una take e una traccia del Diario, restava
// solo l'ultima, senza avvisi. Sul documento aperto, una scrittura non riuscita restava nel progetto con quella dopo, o ne
// portava via una riuscita; e la Partitura, salvata in quel momento, la teneva: il progetto citava un file che non c'è. L'errore
// di una traccia non salvata spariva appena riusciva altro. E «Annulla», premuto due volte, rimetteva due volte la traccia
// eliminata. Il ritardo lo mette il test (gates.mjs). Gesti reali; si guarda che cosa c'è nell'archivio del browser, nel file
// .vove e dopo una ricarica.
// La barra in basso (28/12/2026) ricordava l'ultimo salvataggio di ogni parte, non che cosa era rimasto da salvare: diceva «non
// riuscito» anche quando ciò che non si era salvato era stato scaricato o buttato via, e «Salvato» appena riusciva altro.
// Con il microfono: salvataggi-insieme-mic.spec.mjs.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, projectLoaded, selectDocByTitle, deleteDoc, deleteAll, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openBrano, openPanel, view, importVoice, exportMenu, studioState, withoutDoc } from './studio-helpers.mjs';
import { clickAfter } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', BENVENUTO = 'Benvenuto';
const FULL = 'nel browser non c\'è più spazio';
/** La barra in basso: 'saved', 'saving', 'dirty' (da salvare), 'failed'. Se non è 'saved', chiudendo la pagina il browser chiede conferma. */
const bar = (page, state) => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', state);
const saved = page => bar(page, 'saved');
const problems = async page => (await notices(page)).filter(n => /^(error|warning)/.test(n));
const entry = (page, words) => page.locator('.hs-dy-entry').filter({ hasText: words });
const undo = page => page.locator('#hsDyUndo');
const waits = (page, what, n) => expect.poll(() => held(page, what)).toBe(n);

/** Aperta la piazza (3 brani), in Registrazione; nell'elenco anche il benvenuto, che non ha un progetto. */
async function start(page) {
  await gates(page);
  await recordNotices(page);
  await page.addInitScript(() => { // quante misure del mix sono pronte
    const { startRendering } = OfflineAudioContext.prototype;
    window.__rendered = 0;
    OfflineAudioContext.prototype.startRendering = async function () { const b = await startRendering.call(this); window.__rendered++; return b; };
  });
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  // Aperto il documento, Studio annota dove stanno i brani e lo salva da sé dopo 400 ms (persistSoon); «salvato» si legge già
  // prima. Se capitasse mentre la prova trattiene le scritture, ce ne sarebbe una in più.
  await expect.poll(async () => !!(await read(page)).p?.anchorText).toBe(true);
  await saved(page);
}
/** Importa una voce per il brano n: è scritta, ma chi la salva non lo sa ancora (release 'audio'). */
async function bring(page, n, name) {
  const before = await held(page, 'audio');
  await page.locator('.hs-rec-item').nth(n).click();
  await page.locator('#hsImportAudio').setInputFiles({ name: name + '.wav', mimeType: 'audio/wav', buffer: toneWav(330 + 110 * n, 1) });
  await waits(page, 'audio', before + 1);
}
/** In Registrazione il brano A mostra tante take. */
async function shows(page, n) {
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await expect(page.locator('.hs-take')).toHaveCount(n);
}
const picture = async page => ({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 640; c.height = 480;
  const x = c.getContext('2d'); x.fillStyle = '#9C1F57'; x.fillRect(0, 0, 640, 480);
  return c.toDataURL('image/jpeg', 0.9).split(',')[1];
}), 'base64') });
async function openDiary(page) { if (!await page.locator('#hsDiary').isVisible()) await page.locator('#hsDiaryBtn').click(); await expect(page.locator('#hsDyText, #hsDyNew').first()).toBeVisible(); }
/** Scrive una traccia e preme «Salva». */
async function trace(page, words, photo = false) {
  await openDiary(page);
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click();
  await page.locator('#hsDyText').fill(words);
  if (photo) await page.locator('#hsDyFile').setInputFiles(await picture(page));
  await page.locator('#hsDySave').click();
}
/** Scrive un ripensamento sotto una traccia e preme «Aggiungi». */
async function rethink(page, words, later) {
  await entry(page, words).getByRole('button', { name: 'Aggiungi un ripensamento' }).click();
  await page.locator('.hs-dy-later-form textarea').fill(later);
  await page.locator('.hs-dy-later-form [type=submit]').click();
}
/** Il progetto della piazza com'è scritto nell'archivio del browser, e i file che ci sono. */
const read = page => page.evaluate(t => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const x = r.result.transaction(['projects', 'audio']), { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
    const q = x.objectStore('projects').get(id), a = x.objectStore('audio').getAllKeys();
    x.oncomplete = () => { r.result.close(); ok({ p: q.result, files: a.result }); };
  };
}), PIAZZA);
/** Take, take scelte, tracce e misura di quel progetto. Ogni file citato c'è, e nessuno di troppo. */
async function stored(page) {
  const { p, files } = await read(page);
  const cited = [...p.takes.map(t => t.audio), ...(p.diary || []).flatMap(e => [e.image, e.audio]).filter(Boolean).map(m => m.id)];
  return { takes: p.takes.map(t => t.name), chosen: Object.values(p.selectedTakes).map(id => (p.takes.find(t => t.id === id) || { name: 'nessuna' }).name),
    diary: (p.diary || []).map(e => [e.text, ...(e.later || []).map(l => l.text)].join(' + ')), measured: !!p.post.normCache, files: cited.sort().join() === files.sort().join() ? 'giusti' : { cited, files } };
}
const holds = (page, what) => expect.poll(() => stored(page)).toEqual({ takes: [], chosen: [], diary: [], measured: false, files: 'giusti', ...what });
/**
 * La prossima scrittura del progetto con questa take, o con questa traccia, non riesce: come Chromium, il browser la accetta e
 * poi la annulla con un errore senza parole. Con wait dura finché il test non la fa fallire (fail).
 */
const full = (page, name, wait = false) => page.evaluate(([what, slow]) => {
  const { put } = IDBObjectStore.prototype;
  window.__fail = !slow; window.__writing = false;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args), [p] = args;
    if (this.name !== 'projects' || ![...p.takes.map(t => t.name), ...(p.diary || []).map(e => e.text)].includes(what)) return request;
    IDBObjectStore.prototype.put = put;
    const go = () => {
      window.__writing = true;
      if (!window.__fail) { this.count().onsuccess = go; return; }
      Object.defineProperty(this.transaction, 'error', { value: new DOMException('', 'QuotaExceededError') });
      this.transaction.abort();
    };
    go();
    return request;
  };
}, [name, wait]);
const fail = page => page.evaluate(() => { window.__fail = true; });

// ------------------------------------------------------------------ 1. il documento si è già lasciato
test('tre file importati uno dopo l’altro, e si cambia documento prima che siano salvati: ci sono tutti, anche nel file .vove', async ({ page }) => {
  await start(page);
  await hold(page, 'audio');
  await bring(page, 0, 'prima di A');
  await bring(page, 0, 'seconda di A');
  await bring(page, 1, 'prima di B');
  await selectDocByTitle(page, BENVENUTO);
  await release(page, 'audio');
  const all = { takes: ['prima di A', 'seconda di A', 'prima di B'], chosen: ['prima di A', 'prima di B'] };
  await holds(page, all);
  await saved(page);
  expect((await notices(page)).filter(n => n.includes('La registrazione in corso è stata salvata nel suo progetto'))).toHaveLength(3);
  expect(await problems(page)).toEqual([]);
  await selectDocByTitle(page, PIAZZA);
  await page.reload();
  expect((await studioState(page)).project.takes.map(t => t.name)).toEqual(all.takes);
  await shows(page, 2);
  const { buffer } = await download(page, () => exportMenu(page, 'project'));
  const zip = await JSZip.loadAsync(buffer), m = JSON.parse(await zip.file('manifest.json').async('string'));
  expect(m.project.takes.map(t => t.name)).toEqual(all.takes);
  expect(m.audio.filter(a => zip.file(a.file))).toHaveLength(3);
});

// Che cosa finisce da sé dopo il cambio di documento: come si comincia, che cosa lo trattiene, quando è pronto da scrivere.
const JOBS = {
  traccia: { gate: 'image', name: 'una traccia con la foto', begin: page => trace(page, 'Oggi in piazza', true), leaves: { diary: ['Oggi in piazza'] } },
  take: { gate: 'audio', name: 'una take', begin: async page => { await view(page, 'registrazione'); await bring(page, 1, 'la B'); }, leaves: { takes: ['la A', 'la B'], chosen: ['la A', 'la B'] } },
  misura: { gate: 'decode', name: 'la misura del volume', begin: async page => { await view(page, 'montaggio'); await page.locator('#hsPlayBtn').click(); }, leaves: { measured: true } }
};
for (const [first, second] of [['traccia', 'take'], ['take', 'misura'], ['traccia', 'misura']]) {
  test(`${JOBS[first].name} e ${JOBS[second].name} finiscono insieme, a documento già cambiato: restano tutte e due`, async ({ page }) => {
    const [a, b] = [JOBS[first], JOBS[second]];
    await start(page);
    await importVoice(page, 0, 440, 1, 'la A.wav');
    await view(page, 'montaggio');
    await openPanel(page, 'hsPost');
    await page.locator('#hsPostNorm').check();
    await saved(page);
    await page.reload(); // le voci si leggono da capo: Riproduci aspetta di averle misurate
    await projectLoaded(page);
    for (const j of [a, b]) {
      await hold(page, j.gate);
      await j.begin(page);
      await expect.poll(() => held(page, j.gate)).toBeGreaterThan(0);
    }
    await selectDocByTitle(page, BENVENUTO);
    // Il primo sta leggendo il progetto in cui scrivere quando è pronto anche il secondo.
    await hold(page, 'project');
    await release(page, a.gate);
    await waits(page, 'project', 1);
    const rendered = await page.evaluate(() => window.__rendered);
    await release(page, b.gate);
    if (second === 'misura') await expect.poll(() => page.evaluate(() => window.__rendered)).toBeGreaterThan(rendered);
    await release(page, 'project');
    const all = { takes: ['la A'], chosen: ['la A'], ...a.leaves, ...b.leaves };
    await holds(page, all);
    await saved(page);
    expect(await problems(page)).toEqual([]);
    await selectDocByTitle(page, PIAZZA);
    await page.reload();
    await projectLoaded(page);
    await holds(page, all);
    if (first !== 'traccia') return;
    await openDiary(page);
    await expect(entry(page, 'Oggi in piazza').locator('.hs-dy-img')).toBeVisible();
  });
}

test('si torna al documento mentre due take si stanno salvando: si vedono, e ci sono, tutte e due', async ({ page }) => {
  await start(page);
  for (const [i, gate] of ['project', 'write'].entries()) await test.step(gate === 'project' ? 'mentre si legge il suo progetto' : 'mentre la prima si scrive', async () => {
    const all = Array.from({ length: 2 * i + 2 }, (_, k) => 'take ' + (k + 1));
    await hold(page, 'audio');
    for (const name of all.slice(-2)) await bring(page, 0, name);
    await selectDocByTitle(page, BENVENUTO);
    await hold(page, gate);
    await release(page, 'audio');
    await expect.poll(() => held(page, gate)).toBeGreaterThan(0);
    if (gate === 'write') await selectDocByTitle(page, PIAZZA); // tornare non aspetta che la scrittura sia finita
    else { await page.locator('#hswDocSel').click(); await page.locator('#hswDocMenu [data-doc]', { hasText: PIAZZA }).first().click(); }
    await release(page, gate);
    await projectLoaded(page);
    await shows(page, all.length);
    await holds(page, { takes: all, chosen: ['take 1'] });
    await saved(page);
    expect((await studioState(page)).project.takes.map(t => t.name)).toEqual(all);
  });
  expect(await problems(page)).toEqual([]);
});

test('una take si sta scrivendo, e intanto si lascia un ripensamento e si cambia documento: il cambio non aspetta, e ognuno è al suo posto', async ({ page }) => {
  await start(page);
  await trace(page, 'Una traccia');
  await expect(entry(page, 'Una traccia')).toHaveCount(1);
  await hold(page, 'write');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsImportAudio').setInputFiles({ name: 'la A.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await waits(page, 'write', 1);
  await rethink(page, 'Una traccia', 'E adesso?');
  await selectDocByTitle(page, BENVENUTO); // con la scrittura ancora trattenuta
  await openDiary(page);
  await expect(page.locator('.hs-dy-entry')).toHaveCount(0);
  expect(await held(page, 'write')).toBeGreaterThan(0);
  await release(page, 'write');
  await holds(page, { takes: ['la A'], chosen: ['la A'], diary: ['Una traccia + E adesso?'] });
  await saved(page);
  await expect(page.locator('.hs-dy-entry')).toHaveCount(0);
  expect(await problems(page)).toEqual([]);
});

test('una take si sta scrivendo, una traccia aspetta, e si elimina il documento: se ne vanno con lui, e non è un errore', async ({ page }) => {
  await start(page);
  await hold(page, 'write');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsImportAudio').setInputFiles({ name: 'la A.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await waits(page, 'write', 1);
  await trace(page, 'Una traccia', true);
  await expect(page.locator('#hsDySave')).toContainText('Salvo');
  await deleteDoc(page, PIAZZA);
  await release(page, 'write');
  await projectLoaded(page);
  await saved(page);
  await expect.poll(() => withoutDoc(page)).toEqual([]);
  await page.waitForTimeout(500); // una scrittura in ritardo, se ci fosse
  expect(await withoutDoc(page)).toEqual([]);
  expect(await problems(page)).toEqual([]);
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await saved(page);
});

// ------------------------------------------------------------------ 2. il documento è aperto, e uno dei due non riesce
test('due take insieme, e la prima non si riesce a salvare: si può scaricare, non resta nel progetto, e si usa la seconda', async ({ page }) => {
  await start(page);
  await hold(page, 'audio');
  await bring(page, 0, 'la prima');
  await bring(page, 0, 'la seconda');
  await full(page, 'la prima');
  await release(page, 'audio');
  await expect(page.locator('#hsAsk')).toContainText(FULL);
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata'); // la seconda; la prima è ancora da scaricare
  await bar(page, 'failed');
  await expect(page.locator('#saveStatus')).toHaveAttribute('title', `Registrazioni: ${FULL}. Esporta il lavoro per non perderlo.`);
  const { buffer } = await download(page, () => page.locator('#hsAskOk').click());
  expect(buffer.length).toBe(toneWav(330, 1).length);
  await saved(page);
  const left = { takes: ['la seconda'], chosen: ['la seconda'] };
  await holds(page, left);
  await shows(page, 1);
  await page.reload();
  await projectLoaded(page);
  await holds(page, left);
  await shows(page, 1);
});

test('due take insieme, e non si riesce a salvare nessuna delle due: finché una finestra è aperta c’è una voce da scaricare', async ({ page }) => {
  await start(page);
  await hold(page, 'audio');
  await bring(page, 0, 'la prima');
  await bring(page, 0, 'la seconda');
  await full(page, 'la seconda');
  await full(page, 'la prima'); // è quella che si scrive prima
  await release(page, 'audio');
  await expect(page.locator('#hsAsk')).toHaveCount(2);
  for (const left of [1, 0]) {
    await bar(page, 'failed');
    await page.locator('#hsAskCancel').last().click();
    await expect(page.locator('#hsAsk')).toHaveCount(left);
  }
  await saved(page);
  await holds(page, {});
});

test('due voci si leggono insieme: salvata la prima, la barra non dice «Salvato» finché non lo è anche l’altra', async ({ page }) => {
  await start(page);
  await hold(page, 'decode');
  for (const [n, name] of [[0, 'la A'], [1, 'la B']]) {
    await page.locator('.hs-rec-item').nth(n).click();
    await page.locator('#hsImportAudio').setInputFiles({ name: name + '.wav', mimeType: 'audio/wav', buffer: toneWav(330, 1) });
    await waits(page, 'decode', n + 1);
  }
  await page.evaluate(() => window.__gate.decode.queue.shift()()); // la prima è letta, l'altra non ancora
  await holds(page, { takes: ['la A'], chosen: ['la A'] });
  await expect(page.locator('.hs-rec-item').first().locator('.hs-rec-state')).toHaveText('✓');
  await bar(page, 'saving');
  await release(page, 'decode');
  await saved(page);
  await holds(page, { takes: ['la A', 'la B'], chosen: ['la A', 'la B'] });
});

test('una traccia non si riesce a salvare, e intanto se ne ripensa un’altra: il ripensamento resta, e la traccia si salva riprovando', async ({ page }) => {
  await start(page);
  await trace(page, 'La prima');
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await full(page, 'La seconda', true);
  await trace(page, 'La seconda', true);
  await page.waitForFunction(() => window.__writing);
  await rethink(page, 'La prima', 'Ripensandoci');
  await fail(page);
  await expect(entry(page, 'La prima').locator('.hs-dy-later')).toContainText('Ripensandoci');
  await holds(page, { diary: ['La prima + Ripensandoci'] });
  await expect(page.locator('#hsDySave')).not.toContainText('Salvo');
  await expect(page.locator('#hsDyText')).toHaveValue('La seconda'); // la bozza è ancora lì
  await page.locator('#hsDySave').click();
  await expect(entry(page, 'La seconda').locator('.hs-dy-img')).toBeVisible();
  await holds(page, { diary: ['La prima + Ripensandoci', 'La seconda'] });
  await page.reload();
  await projectLoaded(page);
  await openDiary(page);
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  await expect(entry(page, 'La prima').locator('.hs-dy-later')).toContainText('Ripensandoci');
});

/** Le indicazioni della piazza, com'è scritta nell'archivio. */
const cues = async page => (await read(page)).p.cues.length;
/** Toglie dalla Partitura la prima indicazione del brano B: si salva da sé. */
async function dropCue(page) {
  await view(page, 'scrittura');
  await (await openBrano(page, 1)).locator('.hs-cue .hs-danger').first().click();
}
async function dropTake(page, name) {
  await page.locator(`.hs-take button[aria-label^="Elimina la take ${name}"]`).click();
  await page.locator('#confirmOk').click();
}
const bringSlow = async (page, name) => { // una voce per il brano A, che non si riuscirà a scrivere (fail)
  await full(page, name, true);
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsImportAudio').setInputFiles({ name: name + '.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await page.waitForFunction(() => window.__writing);
};
// Che cosa si sta scrivendo e non riesce, e che cosa intanto salva il progetto: che cosa resta nell'archivio.
const MEANWHILE = {
  'una take non si riesce a scrivere, e intanto si toglie un’indicazione': {
    begin: page => bringSlow(page, 'la B'), meanwhile: dropCue, unsaved: page => expect(page.locator('#hsAsk')).toContainText(FULL), cues: 12
  },
  'una traccia con la foto non si riesce a scrivere, e intanto si scrive nel foglio': {
    begin: async page => { await full(page, 'Oggi in piazza', true); await trace(page, 'Oggi in piazza', true); await page.waitForFunction(() => window.__writing); },
    meanwhile: async page => { await view(page, 'scrittura'); await clickAfter(page, 'come tante altre'); await page.keyboard.type(' davvero'); await page.waitForTimeout(600); }, // si salva dopo 400 ms
    unsaved: page => expect(page.locator('#hsDyMsg')).toContainText('NON è stata salvata')
  },
  'una take non si riesce a scrivere, e intanto se ne elimina un’altra': {
    begin: page => bringSlow(page, 'la B'), left: { takes: [], chosen: [] }, unsaved: page => expect(page.locator('#hsAsk')).toContainText(FULL),
    meanwhile: async page => { await dropTake(page, 'la A'); await page.waitForTimeout(200); }
  }
};
for (const [name, { begin, meanwhile, unsaved, left = { takes: ['la A'], chosen: ['la A'] }, cues: kept = 13 }] of Object.entries(MEANWHILE)) {
  test(`${name}: nel progetto non resta un file che non c’è`, async ({ page }) => {
    await start(page);
    await importVoice(page, 0, 330, 1, 'la A.wav');
    await saved(page);
    await begin(page);
    await meanwhile(page);
    await fail(page);
    await unsaved(page);
    await holds(page, left);
    expect(await cues(page)).toBe(kept);
    page.on('dialog', d => d.accept()); // la bozza, o la voce da scaricare, sono ancora qui: ricaricando si chiede
    await page.reload();
    await projectLoaded(page);
    await holds(page, left);
    await shows(page, left.takes.length);
    expect(await cues(page)).toBe(kept);
  });
}

test('una take si sta scrivendo, si toglie un’indicazione, e la take che aspetta non riesce: restano la prima e la modifica', async ({ page }) => {
  await start(page);
  await hold(page, 'write');
  await page.locator('.hs-rec-item').first().click();
  for (const [i, name] of ['la A', 'la B'].entries()) {
    if (i) await full(page, name);
    await page.locator('#hsImportAudio').setInputFiles({ name: name + '.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
    if (!i) await waits(page, 'write', 1);
  }
  await expect.poll(async () => (await read(page)).files.length).toBe(2); // il file della seconda c'è già; la take aspetta la prima
  await dropCue(page);
  await release(page, 'write');
  await expect(page.locator('#hsAsk')).toContainText(FULL);
  await holds(page, { takes: ['la A'], chosen: ['la A'] });
  await expect.poll(() => cues(page)).toBe(12);
});

test('una take non si riesce a eliminare: resta com’era, e il salvataggio seguente non la porta via; riprovando se ne va, una volta sola', async ({ page }) => {
  await start(page);
  for (const [i, name] of ['la A', 'la B'].entries()) await importVoice(page, 0, 330 + 110 * i, 1, name + '.wav');
  await saved(page);
  await full(page, 'la B', true); // la scrittura che toglie l'altra
  await dropTake(page, 'la A');
  await page.waitForFunction(() => window.__writing);
  for (const n of [1, 0]) await page.locator('.hs-rec-item').nth(n).click(); // l'elenco si ridisegna senza di lei
  await expect(page.locator('.hs-take')).toHaveCount(1);
  await fail(page);
  const said = page.locator('#hsRecStatus');
  await expect(said).toContainText(`Eliminazione non riuscita: ${FULL}`);
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await dropCue(page);
  await saved(page);
  await holds(page, { takes: ['la A', 'la B'], chosen: ['la A'] });
  expect((await read(page)).p.pendingAudioDelete).toEqual([]);
  // Due volte, prima che la si veda sparire: la seconda non trova più nulla, e non ha niente da rimettere se non riuscisse.
  await shows(page, 2);
  await hold(page, 'write');
  await dropTake(page, 'la A');
  await waits(page, 'write', 1);
  await dropTake(page, 'la A');
  await full(page, 'la B');
  await release(page, 'write');
  await expect(page.locator('.hs-take')).toHaveCount(1);
  await expect(said).toHaveText('Take eliminata.');
  await holds(page, { takes: ['la B'], chosen: ['la B'] });
});

test('si elimina una take mentre un’altra si sta scrivendo, e si cambia documento: se ne va dal suo, e non lo si dice qui', async ({ page }) => {
  await start(page);
  await importVoice(page, 0, 330, 1, 'la A.wav');
  await saved(page);
  await hold(page, 'write');
  await page.locator('#hsImportAudio').setInputFiles({ name: 'la B.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await waits(page, 'write', 1);
  await dropTake(page, 'la A');
  await selectDocByTitle(page, BENVENUTO);
  await release(page, 'write');
  await holds(page, { takes: ['la B'], chosen: ['la B'] });
  await saved(page);
  expect(await page.evaluate(() => (window.HSW.studioApi.state.lastStatus || {}).msg || '')).not.toContain('eliminata');
  expect(await problems(page)).toEqual([]);
  await selectDocByTitle(page, PIAZZA);
  await shows(page, 1);
});

/** Tutti i messaggi che si leggono nel Diario. */
const messages = page => page.locator('#hsDiary .hs-dy-msg').evaluateAll(all => all.map(m => m.textContent).filter(Boolean));
const UNSAVED = `La traccia NON è stata salvata (${FULL}). È ancora qui: riprova.`, RETHOUGHT = `Il ripensamento NON è stato salvato (${FULL}). È ancora qui: riprova.`, KEPT = 'Traccia salvata nel diario.';

test('una traccia non si salva, poi riesce altro: che non è salvata si legge ancora, anche tornando, finché non si salva', async ({ page }) => {
  await start(page);
  await trace(page, 'La prima');
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await full(page, 'La seconda');
  await trace(page, 'La seconda');
  await expect.poll(() => messages(page)).toEqual([UNSAVED]);
  await expect(page.locator('#hsDyMsg')).toHaveAttribute('role', 'alert');
  await rethink(page, 'La prima', 'Ripensandoci');
  await expect(entry(page, 'La prima').locator('.hs-dy-later')).toContainText('Ripensandoci');
  expect(await messages(page)).toEqual([UNSAVED]);
  // Si elimina e si rimette un'altra traccia: l'esito si legge accanto, non al suo posto.
  await entry(page, 'La prima').locator('.hs-danger').first().click();
  await expect(undo(page)).toBeVisible();
  expect(await messages(page)).toContain(UNSAVED);
  await undo(page).click();
  await expect(entry(page, 'La prima')).toHaveCount(1);
  expect(await messages(page)).toContain(UNSAVED);
  // Nell'altro documento non c'è; tornando sì. Cambiata la foto, il motivo può non valere più.
  await selectDocByTitle(page, BENVENUTO);
  await expect.poll(() => messages(page)).toEqual([]);
  await selectDocByTitle(page, PIAZZA);
  await expect(page.locator('#hsDyText')).toHaveValue('La seconda');
  expect(await messages(page)).toEqual([UNSAVED]);
  for (const [words, said] of [['', []], ['La seconda', [UNSAVED]]]) { // svuotata, non c'è niente da salvare
    await page.locator('#hsDyText').fill(words);
    await page.locator('#hsDyClose').click();
    await openDiary(page);
    expect(await messages(page)).toEqual(said);
  }
  await page.locator('#hsDyFile').setInputFiles(await picture(page));
  await expect(page.locator('.hs-dy-composer .hs-dy-img')).toBeVisible();
  expect(await messages(page)).toEqual(['La traccia non è ancora salvata.']);
  await page.locator('#hsDySave').click();
  await expect(entry(page, 'La seconda').locator('.hs-dy-img')).toBeVisible();
  expect(await messages(page)).toEqual([KEPT]);
  await holds(page, { diary: ['La prima + Ripensandoci', 'La seconda'] });
});

test('una traccia non si salva, si riprova e non riesce ancora, e la si butta via: con lei se ne va il messaggio', async ({ page }) => {
  await start(page);
  await full(page, 'La prima');
  await trace(page, 'La prima');
  await expect.poll(() => messages(page)).toEqual([UNSAVED]);
  await full(page, 'La prima', true); // si riprova: finché non si sa, non c'è scritto né sì né no
  await page.locator('#hsDySave').click();
  await page.waitForFunction(() => window.__writing);
  expect(await messages(page)).toEqual([]);
  await fail(page);
  await expect.poll(() => messages(page)).toEqual([UNSAVED]);
  await bar(page, 'failed');
  await page.locator('#hsDyCancel').click();
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsDyText')).toHaveValue('');
  expect(await messages(page)).toEqual([]);
  await saved(page);
  await trace(page, 'Un’altra');
  await expect.poll(() => messages(page)).toEqual([KEPT]);
});

test('un ripensamento non si salva, poi si salva una traccia: che non è salvato si legge nel suo modulo, finché non riesce', async ({ page }) => {
  await start(page);
  await trace(page, 'La prima');
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await full(page, 'La prima');
  await rethink(page, 'La prima', 'Ripensandoci');
  await expect.poll(() => messages(page)).toEqual([RETHOUGHT]);
  await trace(page, 'La seconda');
  await expect(entry(page, 'La seconda')).toHaveCount(1);
  expect(await messages(page)).toEqual([KEPT, RETHOUGHT]);
  await expect(page.locator('.hs-dy-later-form')).toContainText(RETHOUGHT);
  await full(page, 'La prima', true); // si riprova, e finché non si sa non c'è scritto né sì né no
  await page.locator('.hs-dy-later-form [type=submit]').click();
  await page.waitForFunction(() => window.__writing);
  expect(await messages(page)).toEqual([]);
  await fail(page);
  await expect.poll(() => messages(page)).toEqual([RETHOUGHT]);
  await page.locator('.hs-dy-later-form [type=submit]').click();
  await expect(entry(page, 'La prima').locator('.hs-dy-later')).toContainText('Ripensandoci');
  expect(await messages(page)).not.toContain(RETHOUGHT);
  await holds(page, { diary: ['La prima + Ripensandoci', 'La seconda'] });
});

test('un ripensamento non si salva e lo si annulla, una traccia non si riesce a eliminare: non resta nulla da salvare, e la barra lo dice', async ({ page }) => {
  await start(page);
  for (const t of ['La prima', 'La seconda']) { await trace(page, t); await expect(entry(page, t)).toHaveCount(1); }
  await full(page, 'La prima');
  await rethink(page, 'La prima', 'Ripensandoci');
  await expect.poll(() => messages(page)).toEqual([RETHOUGHT]);
  await bar(page, 'failed');
  await page.locator('.hs-dy-later-form').getByRole('button', { name: 'Annulla' }).click();
  await saved(page);
  await full(page, 'La seconda');
  await entry(page, 'La prima').locator('.hs-danger').click();
  await expect(page.locator('#hsDyMsg')).toHaveText(`Eliminazione non riuscita: ${FULL}`);
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await saved(page);
  await holds(page, { diary: ['La prima', 'La seconda'] });
});

// ------------------------------------------------------------------ 3. «Annulla» di una traccia eliminata
const TRACES = ['La prima', 'La seconda', 'La terza'];
/** Tre tracce, la prima con la foto. */
async function three(page) {
  await start(page);
  for (const t of TRACES) { await trace(page, t, t === 'La prima'); await expect(entry(page, t)).toHaveCount(1); }
  await saved(page);
}
/** Tre tracce, e la prima eliminata: si può ancora annullare. Restituisce la traccia com'era. */
async function removed(page) {
  await three(page);
  const [first] = (await studioState(page)).project.diary;
  await entry(page, 'La prima').locator('.hs-danger').click();
  await expect(undo(page)).toBeFocused();
  await expect(entry(page, 'La prima')).toHaveCount(0);
  await saved(page);
  return first;
}
/** Le tre tracce sono tornate com'erano: una volta sola, al loro posto, con la foto; anche dopo una ricarica. */
async function back(page) {
  await expect(undo(page)).toHaveCount(0);
  for (const again of [false, true]) {
    if (again) { await page.reload(); await projectLoaded(page); await openDiary(page); }
    await expect(page.locator('.hs-dy-entry')).toHaveCount(3);
    await expect(entry(page, 'La prima').locator('.hs-dy-img')).toBeVisible();
    await saved(page);
    expect((await stored(page)).diary).toEqual(TRACES);
    expect((await studioState(page)).project.diary.map(e => e.text)).toEqual(TRACES);
  }
  await holds(page, { diary: TRACES });
}
for (const [name, go] of [
  ['con il mouse', async (page, at) => { await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2); }],
  ['con Ctrl+Z', async page => { await page.keyboard.press('Control+z'); }]
]) {
  test(`«Annulla» premuto tre volte ${name} mentre la traccia si sta riscrivendo: torna una volta sola`, async ({ page }) => {
    await removed(page);
    const sheet = await page.evaluate(() => window.HSW.core.editorEl.innerHTML), at = await undo(page).boundingBox();
    await page.evaluate(() => { // quante volte si riscrive il progetto
      const { put } = IDBObjectStore.prototype;
      window.__puts = 0;
      IDBObjectStore.prototype.put = function (...args) { if (this.name === 'projects') window.__puts++; return put.apply(this, args); };
    });
    await hold(page, 'write'); // un computer lento
    await go(page, at);
    await waits(page, 'write', 1);
    await go(page, at);
    await go(page, at);
    await release(page, 'write');
    await expect(entry(page, 'La prima')).toHaveCount(1);
    await saved(page);
    expect(await page.evaluate(() => window.__puts)).toBe(1);
    await back(page);
    expect(await page.evaluate(() => window.HSW.core.editorEl.innerHTML)).toBe(sheet); // Ctrl+Z nel Diario non tocca il testo
    expect(await problems(page)).toEqual([]);
  });
}

test('la traccia non si riesce a riscrivere: «Annulla» resta, con il cursore, e si riprova anche da tastiera', async ({ page }) => {
  await removed(page);
  const sheet = await page.evaluate(() => window.HSW.core.editorEl.innerHTML);
  for (const go of [() => undo(page).click(), () => page.keyboard.press('Control+z')]) {
    await full(page, 'La prima', true);
    await go();
    await page.waitForFunction(() => window.__writing);
    await go(); // anche premuto due volte
    await fail(page);
    await expect(page.locator('#hsDyMsg')).toHaveText(`Ripristino non riuscito: ${FULL}`);
    await expect(undo(page)).toBeFocused();
    await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
    expect((await stored(page)).diary).toEqual(['La seconda', 'La terza']);
  }
  await page.keyboard.press('Control+z');
  await back(page);
  expect(await page.evaluate(() => window.HSW.core.editorEl.innerHTML)).toBe(sheet);
});

test('«Annulla» non riesce, poi si salva un’altra traccia: quella eliminata è ancora solo in memoria, e la barra non dice «Salvato»', async ({ page }) => {
  await removed(page);
  await full(page, 'La prima');
  await undo(page).click();
  await expect(page.locator('#hsDyMsg')).toContainText(FULL);
  await bar(page, 'failed');
  await trace(page, 'La quarta');
  await expect(entry(page, 'La quarta')).toHaveCount(1);
  await bar(page, 'dirty');
  await selectDocByTitle(page, BENVENUTO);
  await bar(page, 'dirty'); // chiudendo la pagina da qui la si perderebbe
  await selectDocByTitle(page, PIAZZA);
  await undo(page).click();
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await saved(page);
  await holds(page, { diary: [...TRACES, 'La quarta'] });
});

test('«Annulla» non riesce perché manca spazio: si può uscire dal documento a liberarne, e tornando si riprova', async ({ page }) => {
  await removed(page);
  for (const leaving of [true, false]) { // l'errore arriva quando si è già usciti, oppure prima
    await full(page, 'La prima', true);
    await undo(page).click();
    await page.waitForFunction(() => window.__writing);
    if (!leaving) { await fail(page); await expect(page.locator('#hsDyMsg')).toContainText(FULL); }
    await page.locator('#hswDocSel').click(); // il progetto si legge a scrittura finita: non lo si aspetta ancora
    await page.locator('#hswDocMenu [data-doc]', { hasText: BENVENUTO }).first().click();
    if (leaving) await fail(page);
    await projectLoaded(page);
    await expect(undo(page)).toHaveCount(0); // non è di questo documento
    if (leaving) await expect.poll(async () => (await problems(page)).join()).toMatch(new RegExp(`Diario di «${PIAZZA}[^»]*»: Ripristino non riuscito: ${FULL}`));
    await selectDocByTitle(page, PIAZZA);
    await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
    await expect(undo(page)).toBeVisible();
  }
  await undo(page).click();
  await back(page);
  await entry(page, 'La prima').locator('.hs-danger').click();
  await expect(undo(page)).toBeVisible();
  await saved(page);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await expect(page.locator('.hs-dy-entry')).toHaveCount(2);
  await expect(undo(page)).toHaveCount(0); // non lo si è premuto: uscendo l'eliminazione è definitiva, come prima
});

for (const [name, wipe] of [['il documento', page => deleteDoc(page, PIAZZA)], ['tutti i documenti', deleteAll]]) {
  test(`«Annulla» non riesce, e si elimina ${name}: con lui se ne va anche la traccia, e un backup non la riporta`, async ({ page }) => {
    await removed(page);
    const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
    await full(page, 'La prima');
    await undo(page).click();
    await expect(page.locator('#hsDyMsg')).toContainText(FULL);
    await wipe(page);
    await saved(page);
    await page.locator('#importFile').setInputFiles(backup.path); // stesso identificativo
    await page.locator('#confirmOk').click();
    await selectDocByTitle(page, BENVENUTO);
    await selectDocByTitle(page, PIAZZA);
    await openDiary(page);
    await expect(page.locator('#hsDiary')).toContainText('Il diario è ancora vuoto');
    await expect(undo(page)).toHaveCount(0);
  });
}

test('«Annulla» non riesce, e un backup senza quel documento prende il posto di tutto: la traccia non si raggiunge più, e non è da salvare', async ({ page }) => {
  await removed(page);
  const all = JSON.parse((await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()))).buffer);
  all.docs = all.docs.filter(d => !d.title.startsWith(PIAZZA));
  await full(page, 'La prima');
  await undo(page).click();
  await expect(page.locator('#hsDyMsg')).toContainText(FULL);
  await bar(page, 'failed');
  await page.locator('#importFile').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(all)) });
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hswTitle')).toHaveValue(new RegExp(BENVENUTO));
  await saved(page);
});

test('«Annulla» di una traccia che nel progetto c’è già: non se ne aggiunge un’altra', async ({ page }) => {
  const first = await removed(page);
  // La rimette il test: nessun gesto la riporta da un'altra strada, ma due tracce con lo stesso identificativo non si distinguono più.
  await page.evaluate(e => { window.HSW.studioApi.state.project.diary.unshift(e); }, first);
  await undo(page).click();
  await back(page);
});

test('cestino premuto due volte, e «Annulla» appena compare: la traccia torna una volta sola, e non c’è altro da annullare', async ({ page }) => {
  await three(page);
  const bin = entry(page, 'La prima').locator('.hs-danger');
  await bin.scrollIntoViewIfNeeded();
  const at = await bin.boundingBox();
  await hold(page, 'write');
  for (let i = 0; i < 2; i++) await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(() => held(page, 'write')).toBeGreaterThan(0);
  await page.evaluate(() => window.__gate.write.queue.shift()()); // la prima eliminazione è scritta, il resto non ancora
  await undo(page).click();
  await release(page, 'write');
  await saved(page);
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await back(page);
});

test('un’eliminazione e un «Annulla» che aspettano il loro turno: l’elenco li mostra appena sono fatti, anche dopo essere usciti e tornati', async ({ page }) => {
  await removed(page);
  await hold(page, 'write');
  await entry(page, 'La seconda').locator('.hs-danger').click();
  await waits(page, 'write', 1);
  await undo(page).click(); // è ancora quello della prima
  await release(page, 'write');
  await expect(entry(page, 'La prima')).toHaveCount(1);
  await expect(entry(page, 'La seconda')).toHaveCount(0);
  await saved(page);
  await undo(page).click(); // e questo è della seconda
  await expect(page.locator('.hs-dy-entry .hs-dy-text')).toHaveText(['La terza', 'La seconda', 'La prima']);
  await expect(undo(page)).toHaveCount(0);
  await saved(page);
  // Due eliminazioni, e intanto si esce e si torna: la seconda aspetta la prima, e vale per il progetto riletto.
  await hold(page, 'write');
  await entry(page, 'La terza').locator('.hs-danger').click();
  await waits(page, 'write', 1);
  await entry(page, 'La seconda').locator('.hs-danger').click();
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await release(page, 'write');
  await expect(page.locator('.hs-dy-entry .hs-dy-text')).toHaveText(['La prima']);
  await expect(undo(page)).toHaveCount(0); // lasciato il documento, non si annulla più
  await holds(page, { diary: ['La prima'] });
  expect(await problems(page)).toEqual([]);
});
