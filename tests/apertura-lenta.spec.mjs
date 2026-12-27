// Un file si apre quando lo si è letto, e intanto si lavora (27/12/2026). La domanda su una modifica non salvata arrivava solo
// scegliendolo: un'indicazione o un appunto cominciati mentre si leggeva un .vove sparivano senza dirlo. Di più testi aperti
// insieme, il primo riceveva ciò che si scriveva nel documento che si vedeva. Di due .vove scelti uno dopo l'altro, il secondo
// si apriva vuoto, e il primo brano creato lì prendeva il posto del suo progetto. Il ritardo lo mette il test. Gesti reali; si
// guarda che cosa c'è nell'archivio del browser.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, download, storedDocs, recordNotices, notices } from './helpers.mjs';
import { openDemo, openScore, view, importVoice, exportMenu, studioState } from './studio-helpers.mjs';
import { addCue, clickAfter, form } from './cupolotta.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza (esempio)', PORTO = 'Temporale sul porto (esempio)', BENVENUTO = 'Benvenuto in VoceVersa', WORDS = 'Parole scritte a metà';
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const question = page => page.locator('#hsDraftDlg');
const cue = page => form(page).locator('input[name=note]');
const note = page => page.locator('.hs-note-form textarea[name=question]');
/** Comincia un'indicazione per il brano B, o un appunto dove sono queste parole; non li salva. */
async function beginCue(page) {
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('interpretazione');
  await cue(page).fill(WORDS);
}
async function beginNote(page, at = 'come tante altre') {
  await openScore(page);
  await page.locator('#hsTabAppunti').click();
  await clickAfter(page, at);
  await page.locator('#hsNoteMargin').click();
  await note(page).fill(WORDS);
}
/** La piazza (3 brani, 13 indicazioni) e il benvenuto, che non ha un progetto. */
async function start(page) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page);
  await saved(page);
}
/** Il documento aperto, in un file .vove. */
const copy = async page => (await download(page, () => exportMenu(page, 'project'))).buffer;
const vove = (buffer, name = 'copia.vove') => ({ name, mimeType: 'application/zip', buffer });
const txt = (name, words) => ({ name: name + '.txt', mimeType: 'text/plain', buffer: Buffer.from(words) });
const LINES = Array.from({ length: 12 }, (_, i) => `Riga ${i + 1}${i === 5 ? ', da annotare' : ''}.`).join('\n\n');
const open = (page, ...files) => page.locator('#hswOpenFile').setInputFiles(files);
/** Fra le letture di file che cominciano da adesso, questa dura finché il test non la lascia finire (go). */
const slow = (page, nth = 1) => page.evaluate(n => {
  const wait = read => async function () { if (--n === 0) await new Promise(go => { window.__go = go; }); return read.call(this); };
  const { arrayBuffer, text } = Blob.prototype;
  window.__go = null;
  Object.assign(Blob.prototype, { arrayBuffer: wait(arrayBuffer), text: wait(text) });
}, nth);
const reading = page => page.waitForFunction(() => window.__go);
const go = page => page.evaluate(() => { window.__go(); });
/** I documenti, nell'ordine dell'elenco, e di ognuno il progetto com'è nell'archivio: brani, indicazioni, appunti, take con il loro file. */
const stored = page => page.evaluate(() => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const x = r.result.transaction(['projects', 'audio']), all = x.objectStore('projects').getAll(), files = x.objectStore('audio').getAllKeys();
    x.oncomplete = () => {
      r.result.close();
      ok(JSON.parse(localStorage.getItem('tw-docs')).docs.map(d => {
        const p = all.result.find(q => q.docId === d.id);
        return [d.title, ...(p ? [Object.values(p.anchors).filter(a => !a.kind).length, p.cues.length, (p.notes || []).length, p.takes.filter(t => files.result.includes(t.audio)).length] : [])];
      }));
    };
  };
}));
const opened = async (page, n) => { await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(n); await projectLoaded(page); await saved(page); };
/** Gli avvisi comparsi da un certo punto in poi. */
const since = async (page, n) => (await notices(page)).slice(n).map(s => s.replace(/^(\w+) \S(?=[«\p{L}])/u, '$1 '));
const STAYED = 'resti in questo documento.';

// ------------------------------------------------------------------ 1. una modifica cominciata mentre si legge
for (const [name, begin, field, kept] of [['un’indicazione', beginCue, cue, [3, 14, 0, 0]], ['un appunto', beginNote, note, [3, 13, 1, 0]]]) {
  test(`si comincia ${name} mentre si legge un file .vove: prima di aprirlo lo chiede, e si può restare`, async ({ page }) => {
    await start(page);
    const file = vove(await copy(page)), before = await stored(page), said = (await notices(page)).length;
    await slow(page);
    await open(page, file);
    await reading(page);
    await begin(page);
    await go(page);
    await expect(question(page)).toContainText(/Prima di aprire «copia\.vove», vuoi salvarl[ao] o scartarl[ao]\?/);
    expect(await stored(page)).toEqual(before); // nulla è stato aggiunto
    await page.locator('#hsDraftCancel').click();
    await expect(question(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('End');
    await page.keyboard.type(' e oltre');
    await expect(field(page)).toHaveValue(WORDS + ' e oltre');
    expect(await since(page, said)).toEqual([`info «copia.vove» non è stato aperto: ${STAYED}`]);
    expect(await stored(page)).toEqual(before);
    // Si sceglie di nuovo lo stesso file: ora la domanda arriva subito.
    await open(page, file);
    await expect(question(page)).toContainText('Prima di cambiare documento');
    await page.locator('#hsDraftSave').click();
    await opened(page, 3);
    expect(await stored(page)).toEqual([[PIAZZA, 3, 13, 0, 0], [PIAZZA, ...kept], [BENVENUTO]]);
  });
}

test('un’indicazione e un appunto cominciati mentre si legge: una domanda alla volta, e il file si apre dopo l’ultima', async ({ page }) => {
  await start(page);
  const file = vove(await copy(page));
  await slow(page);
  await open(page, file);
  await reading(page);
  await beginCue(page);
  await beginNote(page);
  await go(page);
  await expect(question(page)).toContainText('nel brano B');
  await page.locator('#hsDraftSave').click();
  await expect(question(page)).toContainText('un appunto non salvato');
  expect((await storedDocs(page)).docs).toHaveLength(2);
  await page.locator('#hsDraftDiscard').click();
  await opened(page, 3);
  expect(await stored(page)).toEqual([[PIAZZA, 3, 13, 0, 0], [PIAZZA, 3, 14, 0, 0], [BENVENUTO]]);
});

test('la domanda compare mentre si batte: Spazio, Invio, Esc e un clic fuori non decidono per chi scrive', async ({ page }) => {
  await start(page);
  const file = vove(await copy(page)), before = await stored(page);
  await slow(page);
  await open(page, file);
  await reading(page);
  await beginCue(page);
  await cue(page).focus();
  await go(page);
  for (let i = 0; i < 200 && !await question(page).count(); i++) await page.keyboard.type('a ');
  await expect(question(page)).toBeVisible();
  await page.waitForTimeout(100); // il cursore è passato alla domanda
  await expect.poll(() => question(page).evaluate(d => d.contains(document.activeElement) && document.activeElement.tagName)).toBe('DIV');
  for (const k of [' ', 'Enter', 'a', 'Escape']) await page.keyboard.press(k);
  await page.mouse.click(8, 400);
  await expect(question(page)).toBeVisible();
  expect(await stored(page)).toEqual(before);
  await page.keyboard.press('Tab'); // da tastiera si sceglie: Chiudi, Annulla, Scarta, Salva
  await expect(question(page).getByRole('button', { name: 'Chiudi' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(question(page)).toHaveCount(0);
  await expect(cue(page)).toBeFocused();
  await expect(cue(page)).toHaveValue(new RegExp('^' + WORDS));
  expect(await stored(page)).toEqual(before);
});

test('manca qualcosa per salvare: il file non si apre, e si completa ciò che si stava scrivendo', async ({ page }) => {
  await start(page);
  const file = vove(await copy(page)), before = await stored(page), said = (await notices(page)).length;
  await slow(page);
  await open(page, file);
  await reading(page);
  await beginCue(page);
  await cue(page).fill(''); // il tipo è scelto, le parole non ancora
  await go(page);
  await expect(question(page)).toBeVisible();
  await page.locator('#hsDraftSave').click();
  await expect(question(page)).toHaveCount(0);
  await expect(cue(page)).toBeFocused();
  await expect.poll(() => since(page, said)).toEqual(['warning Scrivi l\'indicazione per la voce', `info «copia.vove» non è stato aperto: ${STAYED}`]);
  expect(await stored(page)).toEqual(before);
});

// ------------------------------------------------------------------ 2. testi, e più file insieme
test('un file di testo si legge piano, e intanto si comincia un’indicazione: lo chiede, e «Scarta» apre il testo', async ({ page }) => {
  await start(page);
  await slow(page);
  await open(page, txt('uno', 'Testo uno'));
  await reading(page);
  await beginCue(page);
  await go(page);
  await expect(question(page)).toContainText('Prima di aprire «uno.txt»');
  await page.locator('#hsDraftDiscard').click();
  await opened(page, 3);
  await expect(editor(page)).toHaveText('Testo uno');
  expect(await stored(page)).toEqual([['uno'], [PIAZZA, 3, 13, 0, 0], [BENVENUTO]]);
});

test('tre testi insieme, e uno si legge piano: ciò che si scrive intanto resta nel documento che si vede', async ({ page }) => {
  await start(page);
  const said = (await notices(page)).length;
  await slow(page, 3);
  await open(page, txt('uno', 'Testo uno'), { ...txt('rotto', '{'), name: 'rotto.json' }, txt('due', 'Testo due'));
  await reading(page);
  await expect(page.locator('#hswTitle')).toHaveValue(PIAZZA);
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' davvero');
  await saved(page);
  await go(page);
  await opened(page, 4);
  await expect(editor(page)).toHaveText('Testo due');
  const docs = Object.fromEntries((await storedDocs(page)).docs.map(d => [d.title, d.content]));
  expect([docs.uno, docs.due].map(t => t.replace(/<[^>]+>/g, ''))).toEqual(['Testo uno', 'Testo due']);
  expect(docs[PIAZZA]).toContain('come tante altre davvero');
  expect(await since(page, said)).toEqual(['error Impossibile aprire «rotto.json»: il file .json non è valido', 'success Aperti 2 documenti']);
});

test('più file, e a metà si preferisce restare: quelli già aperti ci sono, gli altri no, e un avviso li nomina', async ({ page }) => {
  await start(page);
  const file = vove(await copy(page)), said = (await notices(page)).length;
  await slow(page, 2);
  await open(page, txt('uno', LINES), file, txt('due', 'Testo due'));
  await reading(page);
  await expect(editor(page)).toContainText('da annotare'); // il primo si è aperto; il secondo si sta leggendo
  await beginNote(page, 'da annotare');
  await go(page);
  await expect(question(page)).toContainText('Prima di aprire «copia.vove»');
  await page.locator('#hsDraftCancel').click();
  await expect(note(page)).toHaveValue(WORDS);
  await expect.poll(() => since(page, said)).toEqual(['success Documento aperto', `info «copia.vove», «due.txt» non sono stati aperti: ${STAYED}`]);
  const titles = async () => (await storedDocs(page)).docs.map(d => d.title);
  expect(await titles()).toEqual(['uno', PIAZZA, BENVENUTO]);
  // Gli stessi tre, e questa volta si va avanti: uno per uno, nell'ordine in cui sono stati scelti.
  await open(page, txt('uno', LINES), file, txt('due', 'Testo due'));
  await page.locator('#hsDraftDiscard').click();
  await opened(page, 6);
  await expect(editor(page)).toHaveText('Testo due');
  expect(await titles()).toEqual(['due', PIAZZA, 'uno', 'uno', PIAZZA, BENVENUTO]);
});

test('raccolta: si comincia un’indicazione mentre si legge il secondo progetto; si può restare nel primo', async ({ page }) => {
  await start(page);
  await newDoc(page);
  await openDemo(page, 'articolato');
  await saved(page);
  await exportMenu(page, 'collection');
  for (const t of ['Benvenuto', 'Senza titolo']) await page.locator('#hsAsk .hs-pick-row', { hasText: t }).locator('input').uncheck();
  await page.locator('#hsCollTitle').fill('Prova');
  const { buffer } = await download(page, () => page.locator('#hsAskOk').click());
  const said = (await notices(page)).length;
  await slow(page, 3); // la raccolta, il primo progetto, il secondo
  await open(page, vove(buffer, 'prova.vove'));
  await page.locator('#hsAskOk').click();
  await reading(page);
  await opened(page, 5);
  await expect(page.locator('#hswTitle')).toHaveValue(PORTO);
  await beginCue(page);
  await go(page);
  await expect(question(page)).toContainText(`Prima di aprire «${PIAZZA}»`);
  await page.locator('#hsDraftCancel').click();
  await expect(cue(page)).toHaveValue(WORDS);
  await expect.poll(async () => (await since(page, said)).filter(n => !n.includes('Apro la raccolta'))).toEqual(['success Raccolta «Prova»: 1 progetto aperto', `info «${PIAZZA}» non è stato aperto: ${STAYED}`]);
  expect((await storedDocs(page)).docs).toHaveLength(5);
});

// ------------------------------------------------------------------ 3. due aperture insieme
for (const [name, demo] of [['due file .vove scelti uno dopo l’altro', false], ['un esempio, e un file .vove mentre lo si prepara', true]]) {
  test(`${name}: si aprono tutti e due interi, e una modifica cambia solo quello che si vede`, async ({ page }) => {
    await start(page);
    await view(page, 'registrazione');
    await importVoice(page, 0, 440, 1);
    await view(page, 'scrittura');
    const file = await copy(page), whole = [PIAZZA, 3, 13, 0, 1], first = demo ? [PIAZZA, 3, 13, 0, 0] : whole;
    // Il primo finisce quando il secondo, se non lo aspettasse, avrebbe ancora da scrivere la sua registrazione.
    if (demo) {
      await selectDocByTitle(page, BENVENUTO);
      await hold(page, 'write', 'audio');
      await page.locator('#hsDemoBtn').click();
      await expect.poll(() => held(page, 'write')).toBe(1);
    } else {
      await hold(page, 'audio');
      await open(page, vove(file, 'uno.vove'));
      await expect.poll(() => held(page, 'audio')).toBe(1);
    }
    await open(page, vove(file, 'due.vove'));
    await page.waitForTimeout(500);
    await page.evaluate(what => { window.__gate[what].queue.shift()(); }, demo ? 'write' : 'audio');
    if (demo) await release(page, 'write');
    await page.waitForTimeout(500);
    await release(page, 'audio');
    await opened(page, 4);
    const rest = [first, whole, [BENVENUTO]];
    await expect.poll(() => stored(page)).toEqual([whole, ...rest]);
    expect((await studioState(page)).brani).toHaveLength(3); // e si vede
    await page.locator('.hs-brano').nth(1).locator('.hs-brano-sel').click();
    await page.locator('.hs-brano').nth(1).locator('.hs-cue .hs-danger').first().click();
    await saved(page);
    await expect.poll(() => stored(page)).toEqual([[PIAZZA, 3, 12, 0, 1], ...rest]);
  });
}

test('un testo e un .vove finiscono di leggersi insieme mentre si scrive: una domanda per volta, e ognuno ha la sua risposta', async ({ page }) => {
  await start(page);
  const file = vove(await copy(page)), said = (await notices(page)).length;
  await page.evaluate(() => { // tutte e due le letture restano ferme
    const { arrayBuffer, text } = Blob.prototype, wait = read => async function () { await window.__all; return read.call(this); };
    window.__all = new Promise(go => { window.__go = go; });
    Object.assign(Blob.prototype, { arrayBuffer: wait(arrayBuffer), text: wait(text) });
  });
  await open(page, txt('uno', 'Testo uno'));
  await open(page, file);
  await beginCue(page);
  await go(page);
  const first = page.locator('#hsDraftText');
  await expect(first).toContainText('Prima di aprire «uno.txt»');
  await page.waitForTimeout(300);
  await expect(first).toContainText('Prima di aprire «uno.txt»'); // l'altra aspetta
  await page.locator('#hsDraftCancel').click();
  await expect(first).toContainText('Prima di aprire «copia.vove»');
  await page.locator('#hsDraftSave').click();
  await opened(page, 3);
  expect(await stored(page)).toEqual([[PIAZZA, 3, 13, 0, 0], [PIAZZA, 3, 14, 0, 0], [BENVENUTO]]);
  expect(await since(page, said)).toEqual([`info «uno.txt» non è stato aperto: ${STAYED}`, `success Progetto «${PIAZZA}» aperto`]);
});

test('«Apri un esempio» con un appunto a metà: lo chiede, e l’appunto resta nel suo documento', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await open(page, txt('mio', LINES)); // un documento senza brani: l'esempio si apre da lì
  await expect(editor(page)).toContainText('da annotare');
  await beginNote(page, 'da annotare');
  await page.locator('#hsTabPartitura').click();
  await page.locator('#hsDemoBtn').click();
  await expect(question(page)).toContainText('un appunto non salvato');
  await page.locator('#hsDraftCancel').click();
  await expect(page.locator('#hswTitle')).toHaveValue('mio');
  await page.locator('#hsTabAppunti').click();
  await page.locator('#hsNotePendingResume').click();
  await expect(note(page)).toHaveValue(WORDS);
  await page.locator('#hsTabPartitura').click();
  await page.locator('#hsDemoBtn').click();
  await page.locator('#hsDraftSave').click();
  await opened(page, 3);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  expect(await stored(page)).toEqual([[PIAZZA, 3, 13, 0, 0], ['mio', 0, 0, 1, 0], [BENVENUTO]]);
});
