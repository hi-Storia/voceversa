// Diario: ciò che si sta scrivendo o aggiungendo non si perde (27/12/2026). «Correggi» e «Aggiungi un ripensamento»
// mettevano altro al posto della bozza o del ripensamento a metà senza dirlo; una foto grande, che si riduce in un
// secondo o due, restava fuori dalla traccia salvata intanto. Gesti reali, tasto per tasto: è scrivendo, senza che il
// cassetto si ridisegni, che i pulsanti restavano accesi. La foto la trattiene il test (gates.mjs).
import { test, expect } from '@playwright/test';
import { openApp, newDoc, deleteDoc, deleteAll, download, editor, press, projectLoaded, selectDocByTitle, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, importVoice, withoutDoc } from './studio-helpers.mjs';
import { clickAfter } from './cupolotta.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto';
const entries = page => page.locator('.hs-dy-entry');
const text = page => page.locator('#hsDyText');
const msg = page => page.locator('#hsDyMsg');
const fix = page => page.getByRole('button', { name: 'Correggi', exact: true });
const status = (page, state) => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', state);
const FIRST = 'Prima salva o annulla la bozza in corso';

async function start(page, { porto = false } = {}) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  if (porto) { await openDemo(page, 'articolato'); await newDoc(page); }
  await openDemo(page);
  if (porto) await deleteDoc(page, 'Senza titolo');
  await status(page, 'saved');
  await page.locator('#hsDiaryBtn').click();
  await expect(text(page)).toBeVisible();
}
/** Una traccia nuova, scritta dalla tastiera e salvata. */
async function write(page, words) {
  await begin(page, words);
  await page.locator('#hsDySave').click();
  await expect(entries(page).filter({ hasText: words })).toHaveCount(1);
}
/** Una traccia nuova che resta a metà. */
async function begin(page, words) {
  if (await page.locator('#hsDyNew').count()) await page.locator('#hsDyNew').click(); else await text(page).click();
  await expect(text(page)).toBeFocused();
  await page.keyboard.type(words);
}
/** Le tracce della piazza com'è scritta nell'archivio del browser. */
const stored = (page, title = PIAZZA) => page.evaluate(t => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const q = r.result.transaction('projects').objectStore('projects').getAll(); q.onsuccess = () => {
    r.result.close();
    const { id } = JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t));
    ok((q.result.find(p => p.docId === id) || {}).diary || []);
  }; };
}), title);
const picture = async (page, color, w = 640, h = 480) => ({ name: 'foto.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await page.evaluate(([c, w, h]) => {
  const v = document.createElement('canvas'); v.width = w; v.height = h;
  const x = v.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h);
  return v.toDataURL('image/jpeg', 0.9).split(',')[1];
}, [color, w, h]), 'base64') });
const RED = '#c00000', GREEN = '#00a000', BLUE = '#0000c0';
const image = page => page.locator('.hs-dy-composer .hs-dy-img');
/** Il colore di una foto che si vede: dice quale delle foto scelte è. */
const color = img => expect.poll(() => img.evaluate(async i => {
  await i.decode().catch(() => {});
  if (!i.naturalWidth) return null;
  const v = document.createElement('canvas'); v.width = v.height = 1;
  const x = v.getContext('2d'); x.drawImage(i, 0, 0, 1, 1);
  const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
  return ['#c00000', '#00a000', '#0000c0'][[r, g, b].indexOf(Math.max(r, g, b))];
}));
/** Sceglie una foto: si sta preparando (release 'image'). */
async function preparing(page, ...files) {
  await hold(page, 'image');
  for (const f of files) {
    const n = await held(page, 'image');
    await page.locator('#hsDyFile').setInputFiles(f);
    await expect.poll(() => held(page, 'image')).toBe(n + 1);
  }
  await expect(msg(page)).toHaveText('Preparo l’immagine…');
}

// ------------------------------------------------------------------ 1. «Correggi»
test('«Correggi» con una bozza a metà: la bozza resta, e si dice che cosa fare; senza bozza corregge', async ({ page }) => {
  await start(page);
  await write(page, 'Prima traccia');
  await begin(page, 'Una frase a metà');
  await expect(fix(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(fix(page)).toHaveAttribute('title', FIRST);
  await press(page, fix(page));
  await expect(msg(page)).toHaveText(FIRST + '.');
  await expect(text(page)).toHaveValue('Una frase a metà');
  await status(page, 'dirty');
  await page.keyboard.type(', poi finita'); // il cursore è tornato nella bozza
  await expect(text(page)).toHaveValue('Una frase a metà, poi finita');

  // Cancellato tutto non c'è più nulla da perdere, e il pulsante torna subito.
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(fix(page)).toHaveAttribute('aria-disabled', 'false');
  await press(page, fix(page));
  await expect(page.locator('.hs-dy-kicker')).toHaveText('Correggi l’ultima traccia');
  await expect(text(page)).toHaveValue('Prima traccia');

  // Anche una correzione a metà è una bozza: premerlo di nuovo non la riporta com'era.
  await page.keyboard.press('End');
  await page.keyboard.type(', corretta');
  await press(page, fix(page));
  await expect(text(page)).toHaveValue('Prima traccia, corretta');
  await page.locator('#hsDySave').click();
  await expect(entries(page)).toHaveText([/Prima traccia, corretta/]);
  expect((await stored(page)).map(e => e.text)).toEqual(['Prima traccia, corretta']);
});

test('«Correggi» con una risposta a metà nella scheda, o con una sola foto: restano', async ({ page }) => {
  await start(page);
  await write(page, 'Prima traccia');
  await page.locator('#hsDyNew').click();
  await page.locator('#hsDyFile').setInputFiles(await picture(page, RED));
  await expect(image(page)).toBeVisible();
  await press(page, fix(page));
  await expect(msg(page)).toHaveText(FIRST + '.');
  await color(image(page)).toBe(RED);
  await page.locator('#hsDyCancel').click();
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsDyNew')).toBeVisible();

  await page.evaluate(() => document.querySelector('#hsDiaryAsk').click()); // Impostazioni: «Schede con domande»
  await page.locator('#hsDyNew').click();
  const step = page.locator('.hs-dy-step textarea').first();
  await step.click();
  await page.keyboard.type('Abbiamo provato');
  await press(page, fix(page));
  await expect(msg(page)).toHaveText(FIRST + '.');
  await expect(step).toHaveValue('Abbiamo provato');
});

// ------------------------------------------------------------------ 2. ripensamenti
test('due ripensamenti insieme, su due tracce: nessuno cancella l’altro, neanche cambiando documento', async ({ page }) => {
  await start(page, { porto: true });
  await write(page, 'Vecchia');
  await write(page, 'Recente');
  const entry = t => entries(page).filter({ hasText: t }), again = t => entry(t).getByRole('button', { name: 'Aggiungi un ripensamento' }), field = t => entry(t).locator('.hs-dy-later-form textarea');
  const send = t => entry(t).locator('.hs-dy-later-form [type=submit]').click();
  await again('Recente').click();
  await expect(field('Recente')).toBeFocused();
  await page.keyboard.type('Sulla recente, a metà');
  await press(page, again('Vecchia'));
  await expect(field('Vecchia')).toBeFocused();
  await page.keyboard.type('Sulla vecchia');
  await expect(field('Recente')).toHaveValue('Sulla recente, a metà');
  await status(page, 'dirty');
  await send('Vecchia');
  await expect(entry('Vecchia').locator('.hs-dy-later')).toContainText('Sulla vecchia');
  await expect(field('Recente')).toHaveValue('Sulla recente, a metà');
  await status(page, 'dirty');

  // In un altro documento se ne può scrivere uno: quello della piazza la aspetta là.
  await selectDocByTitle(page, PORTO);
  await write(page, 'Traccia del porto');
  await press(page, again('Traccia del porto'));
  await page.keyboard.type('Del porto');
  await send('Traccia del porto');
  await expect(entry('Traccia del porto').locator('.hs-dy-later')).toContainText('Del porto');
  await selectDocByTitle(page, PIAZZA);
  await expect(field('Recente')).toHaveValue('Sulla recente, a metà');
  await field('Recente').press('End');
  await page.keyboard.type(', finito');
  await send('Recente');
  await status(page, 'saved');
  expect((await stored(page)).map(e => (e.later || []).map(l => l.text))).toEqual([['Sulla vecchia'], ['Sulla recente, a metà, finito']]);
  expect((await stored(page, PORTO)).map(e => (e.later || []).map(l => l.text))).toEqual([['Del porto']]);
});

test('ripensamento aperto e lasciato vuoto: si chiude da solo quando se ne apre un altro', async ({ page }) => {
  await start(page);
  await write(page, 'Vecchia');
  await write(page, 'Recente');
  const again = page.getByRole('button', { name: 'Aggiungi un ripensamento' });
  await again.first().click();
  await again.click(); // resta quello dell'altra traccia
  await expect(page.locator('.hs-dy-later-form')).toHaveCount(1);
  await expect(entries(page).filter({ hasText: 'Vecchia' }).locator('.hs-dy-later-form textarea')).toBeFocused();
  await status(page, 'saved');
});

test('«Aggiungi» premuto due volte mentre il ripensamento si sta salvando: ne resta uno', async ({ page }) => {
  await start(page);
  await write(page, 'Una traccia');
  await page.getByRole('button', { name: 'Aggiungi un ripensamento' }).click();
  await page.keyboard.type('Adesso la penso diversamente');
  const send = page.locator('.hs-dy-later-form [type=submit]'), r = await send.boundingBox();
  await hold(page, 'write'); // un computer lento
  await press(page, send);
  await expect.poll(() => held(page, 'write')).toBe(1);
  await expect(page.locator('.hs-dy-later-form')).toHaveAttribute('inert', ''); // ciò che si scrivesse adesso resterebbe fuori
  await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2);
  await send.evaluate(b => b.click()); // com'è in un browser che non conosce inert
  await page.waitForTimeout(300);
  await release(page, 'write');
  await status(page, 'saved');
  await expect(page.locator('.hs-dy-later-form')).toHaveCount(0);
  await expect(entries(page).locator('.hs-dy-later')).toHaveCount(1);
  expect((await stored(page)).map(e => e.later.map(l => l.text))).toEqual([['Adesso la penso diversamente']]);
});

for (const all of [false, true]) {
  test(`ripensamento a metà, e si ${all ? 'eliminano tutti i documenti' : 'elimina il documento'}: se ne va con la sua traccia, anche se un backup riporta il testo`, async ({ page }) => {
    await start(page);
    await write(page, 'Una traccia');
    const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
    await page.getByRole('button', { name: 'Aggiungi un ripensamento' }).click();
    await page.keyboard.type('Che non si potrà più salvare');
    await status(page, 'dirty');
    if (all) await deleteAll(page); else await deleteDoc(page, PIAZZA);
    await status(page, 'saved');
    await page.locator('#importFile').setInputFiles(backup.path); // stesso identificativo, ma le tracce non ci sono più
    await page.locator('#confirmOk').click();
    await selectDocByTitle(page, PIAZZA);
    await projectLoaded(page);
    await expect(entries(page)).toHaveCount(0);
    await status(page, 'saved'); // niente «da salvare» che non si possa raggiungere
  });
}

// ------------------------------------------------------------------ 3. una foto che si prepara
for (const [what, words] of [['frase e foto', 'Con la foto'], ['solo una foto', '']]) {
  test(`${what}, e «Salva» mentre la foto si prepara: la traccia si salva con la sua foto`, async ({ page }) => {
    await start(page, { porto: true });
    if (words) await begin(page, words);
    await preparing(page, await picture(page, RED));
    await status(page, 'dirty');
    await page.locator('#hsDySave').click();
    await expect(page.locator('#hsDySave')).toHaveText('Salvo…');
    await expect(page.locator('#hsDyComposer')).toHaveAttribute('inert', ''); // ciò che si scrivesse adesso resterebbe fuori
    await expect(entries(page)).toHaveCount(0);
    if (words) await selectDocByTitle(page, PORTO); // e anche se intanto si passa a un altro documento
    await release(page, 'image');
    if (words) {
      await status(page, 'saved');
      await expect(entries(page)).toHaveCount(0);
      await expect(msg(page)).toHaveText('');
      await selectDocByTitle(page, PIAZZA);
    } else await expect(msg(page)).toHaveText('Traccia salvata nel diario.');
    await expect(entries(page)).toHaveCount(1);
    await color(entries(page).locator('.hs-dy-img')).toBe(RED);
    const [e] = await stored(page);
    expect([e.text, !!(e.image && e.image.id)]).toEqual([words, true]);
    expect(await stored(page, PORTO)).toEqual([]);
    await page.reload();
    await projectLoaded(page);
    await page.locator('#hsDiaryBtn').click();
    await color(entries(page).locator('.hs-dy-img')).toBe(RED);
    expect(await withoutDoc(page)).toEqual([]);
  });
}

test('foto sostituita: vale l’ultima scelta, anche se una di prima è pronta dopo; tolta, non ricompare', async ({ page }) => {
  await start(page);
  await page.locator('#hsDyFile').setInputFiles(await picture(page, RED));
  await color(image(page)).toBe(RED);
  await preparing(page, await picture(page, GREEN), await picture(page, BLUE));
  await page.evaluate(() => { window.__gate.image.queue.reverse(); });
  await release(page, 'image');
  await color(image(page)).toBe(BLUE);
  await expect(msg(page)).toHaveText('');
  await page.waitForTimeout(400); // quella verde si è finita di preparare
  await color(image(page)).toBe(BLUE);

  await preparing(page, await picture(page, GREEN));
  await page.getByRole('button', { name: 'Togli l’immagine' }).click();
  await expect(msg(page)).toHaveText('');
  await release(page, 'image');
  await page.waitForTimeout(400);
  await expect(image(page)).toHaveCount(0);
  await expect(page.locator('#hsDyImage')).toBeVisible();
  await status(page, 'saved'); // il foglio è di nuovo vuoto

  // Tolta mentre se ne prepara un’altra, e «Salva» subito: non c’è nulla da salvare, e non resta una traccia vuota.
  await page.locator('#hsDyFile').setInputFiles(await picture(page, RED));
  await color(image(page)).toBe(RED);
  await preparing(page, await picture(page, GREEN));
  await page.getByRole('button', { name: 'Togli l’immagine' }).click();
  await page.locator('#hsDySave').click();
  await release(page, 'image');
  await expect(msg(page)).toContainText('Scrivi qualcosa');
  await expect(entries(page)).toHaveCount(0);
  expect(await stored(page)).toEqual([]);

  await preparing(page, await picture(page, GREEN));
  await page.locator('#hsDySave').click();
  await release(page, 'image');
  await color(entries(page).locator('.hs-dy-img')).toBe(GREEN);
});

test('foto che non si riesce a preparare mentre si salva: la bozza resta, e decide chi scrive se salvarla senza', async ({ page }) => {
  await start(page);
  await begin(page, 'La frase resta');
  const broken = { name: 'rotta.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('non è una foto') };
  await preparing(page, broken);
  await page.locator('#hsDySave').click();
  await release(page, 'image');
  await expect(msg(page)).toHaveText('Immagine non aggiunta: il file non contiene un’immagine leggibile. La traccia non è ancora salvata: salvala così com’è, oppure riprova.');
  await expect(msg(page)).toHaveAttribute('role', 'alert');
  await expect(text(page)).toHaveValue('La frase resta');
  await expect(text(page)).toBeFocused();
  await status(page, 'dirty');
  expect(await stored(page)).toEqual([]);
  await page.locator('#hsDySave').click();
  await expect(entries(page)).toHaveText([/La frase resta/]);
  expect((await stored(page)).map(e => [e.text, !!e.image])).toEqual([['La frase resta', false]]);

  // Detto prima di salvare, non serve ripeterlo. E una traccia con la sola foto, senza, non è una traccia.
  await begin(page, 'La seconda');
  await page.locator('#hsDyFile').setInputFiles(broken);
  await expect(msg(page)).toHaveText('Immagine non aggiunta: il file non contiene un’immagine leggibile.');
  await page.locator('#hsDySave').click();
  await expect(entries(page)).toHaveCount(2);
  await page.locator('#hsDyNew').click();
  await preparing(page, broken);
  await page.locator('#hsDySave').click();
  await release(page, 'image');
  await expect(msg(page)).toHaveText('Immagine non aggiunta: il file non contiene un’immagine leggibile.');
  await expect(entries(page)).toHaveCount(2);
});

test('foto che non si legge mentre si salva, e intanto si è cambiato documento: un avviso solo, e la bozza resta nel suo', async ({ page }) => {
  await start(page, { porto: true });
  await begin(page, 'La frase resta');
  await preparing(page, { name: 'rotta.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('non è una foto') });
  await page.locator('#hsDySave').click();
  await selectDocByTitle(page, PORTO);
  await projectLoaded(page);
  await release(page, 'image');
  const said = async () => (await notices(page)).filter(n => n.includes('Immagine non aggiunta'));
  await expect.poll(said).not.toEqual([]);
  await page.waitForTimeout(300);
  expect(await said()).toEqual([expect.stringMatching(/Diario di «Una mattina in piazza.*La traccia non è ancora salvata/)]);
  await expect(text(page)).toHaveValue(''); // qui c’è il diario del porto
  await selectDocByTitle(page, PIAZZA);
  await expect(text(page)).toHaveValue('La frase resta');
  expect(await stored(page)).toEqual([]);
});

test('mentre la traccia si salva: ciò che si annota intanto va in quella dopo; se non si salva, resta lei', async ({ page }) => {
  await start(page);
  await page.locator('#hsDyClose').click();
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'prima.wav');
  const note = page.locator('[data-diary=take]'), takes = page.locator('.hs-dy-composer .hs-dy-take');
  await page.locator('#hsDiaryBtn').click();
  await begin(page, 'Con la foto');
  // La foto non si legge: la bozza resta aperta, con la sua spiegazione.
  await preparing(page, { name: 'rotta.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('non è una foto') });
  await page.locator('#hsDySave').click();
  await note.click();
  await release(page, 'image');
  await expect(msg(page)).toContainText('La traccia non è ancora salvata');
  await page.waitForTimeout(300);
  await expect(msg(page)).toContainText('La traccia non è ancora salvata');
  await expect(text(page)).toHaveValue('Con la foto');
  await expect(takes).toHaveCount(0);
  // Si legge: la traccia è quella che si era chiesto di salvare, la lettura ne apre un’altra.
  await preparing(page, await picture(page, GREEN));
  await page.locator('#hsDySave').click();
  await expect(page.locator('#hsDySave')).toHaveText('Salvo…');
  await note.click();
  await release(page, 'image');
  await expect(entries(page)).toHaveText([/Con la foto/]);
  await color(entries(page).locator('.hs-dy-img')).toBe(GREEN);
  await expect(takes).toHaveCount(1);
  await expect(text(page)).toHaveValue('');
  await expect(image(page)).toHaveCount(0);
  expect((await stored(page)).map(e => [e.text, !!e.image, (e.attachments || []).length])).toEqual([['Con la foto', true, 0]]);
});

test('traccia con il solo allegato, che si sta salvando: «Correggi» aspetta che ci sia', async ({ page }) => {
  await start(page);
  await write(page, 'La prima');
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1, 'prima.wav');
  await page.locator('[data-diary=take]').click();
  await expect(fix(page)).toHaveAttribute('aria-disabled', 'false'); // un allegato si rimette con un clic
  await hold(page, 'write'); // un computer lento
  await page.locator('#hsDySave').click();
  await expect.poll(() => held(page, 'write')).toBe(1);
  await expect(fix(page)).toHaveAttribute('aria-disabled', 'true');
  await press(page, fix(page));
  await release(page, 'write');
  await expect(entries(page)).toHaveCount(2);
  await expect(page.locator('#hsDyNew')).toBeVisible(); // nessuna correzione si è aperta nel frattempo
  await expect(msg(page)).toHaveText('Traccia salvata nel diario.');
  await expect(fix(page)).toHaveAttribute('aria-disabled', 'false');
});

test('si continua a scrivere mentre la foto si prepara: nel foglio del diario o nel testo, nessuna lettera si perde', async ({ page }) => {
  await start(page);
  await begin(page, 'Prima');
  await preparing(page, await picture(page, RED));
  await page.keyboard.type(' durante');
  await release(page, 'image');
  await expect(image(page)).toBeVisible();
  await page.keyboard.type(' e dopo');
  await expect(text(page)).toHaveValue('Prima durante e dopo');
  // Nel testo del documento, con una foto che non va bene: il cursore resta lì.
  await preparing(page, { name: 'rotta.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('non è una foto') });
  await clickAfter(page, 'come tante altre');
  await page.keyboard.type(' in');
  await release(page, 'image');
  await expect(msg(page)).toContainText('Immagine non aggiunta');
  await page.keyboard.type(' paese');
  await expect(editor(page)).toContainText('come tante altre in paese');
  await color(image(page)).toBe(RED); // quella di prima resta
  // E premuto «Salva»: la traccia si salva mentre si è già tornati al testo.
  await preparing(page, await picture(page, BLUE));
  await page.locator('#hsDySave').click();
  await clickAfter(page, 'come tante altre in paese');
  await page.keyboard.type(' e in');
  await release(page, 'image');
  await expect(entries(page)).toHaveCount(1);
  await page.keyboard.type(' campagna');
  await expect(editor(page)).toContainText('come tante altre in paese e in campagna');
});

test('foto che si sta preparando in una bozza vuota: «Correggi» la lascia, «Annulla» chiede, e buttata via non ricompare', async ({ page }) => {
  await start(page);
  await write(page, 'Prima traccia');
  await page.locator('#hsDyNew').click();
  await preparing(page, await picture(page, RED));
  await press(page, fix(page));
  await expect(msg(page)).toHaveText(FIRST + '.');
  await page.locator('#hsDyCancel').click();
  await expect(page.locator('#hsAsk')).toContainText('Buttare via la bozza?');
  await page.locator('#hsAskCancel').click();
  await expect(page.locator('#hsDyComposer')).toBeVisible();
  await page.locator('#hsDyCancel').click();
  await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsDyNew')).toBeFocused();
  await release(page, 'image');
  await page.waitForTimeout(400);
  await expect(page.locator('#hsDyComposer')).toHaveCount(0);
  await expect(msg(page)).toHaveText('');
  await expect(page.locator('#hsDyNew')).toBeFocused();
  await status(page, 'saved');
  await press(page, fix(page));
  await expect(text(page)).toHaveValue('Prima traccia');
  await expect(image(page)).toHaveCount(0);
  expect((await notices(page)).filter(n => n.startsWith('error'))).toEqual([]);
});
