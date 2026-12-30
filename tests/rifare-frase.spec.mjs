// Scegliere dal copione una frase da rifare (30/12/2026): con il mouse, con i tasti, mentre si ascolta; l'inizio e la fine che si spostano;
// quando non si può. Le take sono letture finte, una nota per ogni frase. Rileggerla e tenerla, con il microfono: rifare-frase-mic.spec.mjs.
import { test, expect } from '@playwright/test';
import { reading, wavFile } from './audio-fixtures.mjs';
import { openApp, projectLoaded } from './helpers.mjs';
import { openDemo, view, studioState, importReading, importVoice, takeRow, renameTake, retype, READING } from './studio-helpers.mjs';

const REC = '#hsRecBtn', HEARD = '#hsSentHeard', HINT = '#hsSentHint', INFO = '.hs-sent-what';
const status = page => page.locator('#hsRecStatus');
const phrase = (page, n) => page.locator(`.hs-sc-s[data-s="${n - 1}"]`);
/** Le frasi accese nel copione, contando da 1: quelle scelte (picked), o quelle che si stanno ascoltando (heard). */
const lit = (page, how) => page.evaluate(c => [...new Set([...document.querySelectorAll('.hs-sc-' + c)].map(e => +e.dataset.s + 1))], how);
const picked = (page, ...list) => expect.poll(() => lit(page, 'picked')).toEqual(list);
const range = page => page.evaluate(() => { const { range: r, sound } = window.HSW.studioApi.state.retake; return [r.from, r.to, sound.map.pauses.length]; });
const located = page => expect.poll(() => page.evaluate(() => !!(window.HSW.studioApi.state.retake || {}).range)).toBe(true);
const sound = page => page.evaluate(() => { const c = window.HSW.studioApi.state.takeAudio; return c && c.el.src && !c.el.ended ? { take: c.take, on: !c.el.paused, at: c.el.currentTime, long: c.el.duration } : null; });
const seek = (page, t) => page.evaluate(x => { window.HSW.studioApi.state.takeAudio.el.currentTime = x; }, t);
const height = page => page.locator('#hsRecConsole').evaluate(e => Math.round(e.getBoundingClientRect().height));

async function start(page, parts = READING, how) {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  if (!parts) return;
  await importReading(page, parts, how);
  await renameTake(takeRow(page, 'lettura'), '');
}

test('un clic sceglie la frase; Maiusc allarga la scelta; Esc torna a tutto il brano, e la barra non cresce', async ({ page }) => {
  await start(page);
  const still = await height(page), words = () => page.locator('.hs-script').evaluate(e => { const r = document.createRange(), w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), out = []; while (w.nextNode()) { r.selectNodeContents(w.currentNode); out.push(...[...r.getClientRects()].map(b => Math.round(b.left) + ' ' + Math.round(b.top))); } return out.join(); });
  await expect(page.locator(HINT)).toHaveText('Fai clic su una frase per rifare solo quella.');
  await status(page).evaluate(e => { e.textContent = ''; }); // l'esito dell'importazione viene prima
  await expect(page.locator(HINT)).toBeVisible();
  const at = await words();
  await phrase(page, 3).click();
  await picked(page, 3);
  await expect(page.locator(REC)).toContainText('Rifai la frase');
  await expect(page.locator(INFO)).toHaveText('Frase 3 di 4 · Take 1 · 1 s');
  await expect(status(page)).toHaveText('Rileggi solo questa: il resto della Take 1 resta com’è.');
  await expect(page.locator('#hsPlayLast')).toContainText('Ascolta la frase');
  expect(await words()).toBe(at); // accendendosi non sposta una riga
  expect(await height(page)).toBe(still);
  const fill = () => phrase(page, 3).evaluate(e => getComputedStyle(e).backgroundColor), under = await fill();
  await page.mouse.move(0, 0);
  expect(await fill()).toBe(under); // anche con il mouse ancora sopra si vede che è scelta
  await phrase(page, 2).click({ modifiers: ['Shift'] });
  await picked(page, 2, 3);
  await expect(page.locator(REC)).toContainText('Rifai le frasi');
  await expect(page.locator(INFO)).toHaveText('Frasi 2–3 di 4 · Take 1 · 5 s');
  await phrase(page, 4).click({ modifiers: ['Shift'] }); // dalla prima scelta, dall'altra parte
  await picked(page, 3, 4);
  await phrase(page, 1).click();
  await picked(page, 1);
  expect(await height(page)).toBe(still);
  await page.keyboard.press('Escape');
  await picked(page);
  await expect(page.locator(REC)).toContainText('Registra');
  await expect(status(page)).toHaveText('');
  // Sceglierla di nuovo e lasciarla dal pulsante.
  await phrase(page, 3).click();
  await page.locator('#hsSentBack').click();
  await picked(page);
  expect((await studioState(page)).project.takes).toHaveLength(1);
});

test('ascoltando una take si accende la frase che si sente, e la si può rifare; a clic, o con F', async ({ page }) => {
  await start(page);
  await page.keyboard.press('Space');
  await expect(page.locator(HEARD)).toBeVisible();
  for (const [t, n] of [[0.4, 1], [2, 2], [5.2, 3], [7, 4]]) {
    await seek(page, t);
    await expect.poll(() => lit(page, 'heard')).toEqual([n]);
    await expect(page.locator(HINT)).toHaveText(`Stai ascoltando la frase ${n} di 4.`);
  }
  await seek(page, 5);
  await expect.poll(() => lit(page, 'heard')).toEqual([3]);
  await page.locator(HEARD).click();
  await picked(page, 3);
  expect(await sound(page)).toBeNull();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await seek(page, 2);
  await expect.poll(() => lit(page, 'heard')).toEqual([2]);
  await page.keyboard.press('f');
  await picked(page, 2);
  await page.keyboard.press('Escape');
  // Finita la take si spegne tutto.
  await page.keyboard.press('Space');
  await seek(page, 8);
  await expect.poll(() => lit(page, 'heard')).toEqual([]);
  await expect(page.locator(HEARD)).toBeHidden();
  await expect(page.locator(HINT)).toHaveText('Fai clic su una frase per rifare solo quella.');
});

test('Spazio fa sentire solo la frase scelta; l’inizio e la fine si spostano da una pausa all’altra, e se ne sente il capo', async ({ page }) => {
  await start(page, [0.3, [300, 0.6], 0.5, [400, 1.2], 0.25, [400, 1.7], 0.5, [500, 1.2], 0.5, [600, 1.1], 0.4]);
  await phrase(page, 3).click();
  await located(page);
  expect(await range(page)).toEqual([2, 3, 4]);
  await page.keyboard.press('Space');
  await expect.poll(async () => (await sound(page) || {}).on).toBe(true);
  expect((await sound(page)).long).toBeCloseTo(1.2 + 0.25, 1); // con un po' delle pause che la chiudono
  await expect(status(page)).toHaveText('Se non comincia o non finisce dove serve, sposta l’inizio o la fine.');
  await expect(page.locator('#hsPlayLast')).toContainText('Ferma');
  await page.keyboard.press('Space');
  expect(await sound(page)).toBeNull();
  await page.locator('#hsSentStartBack').click();
  expect(await range(page)).toEqual([1, 3, 4]); // dalla virgola: un pezzo della frase prima
  await expect(page.locator(INFO)).toHaveText('Frase 3 di 4 · Take 1 · 3 s');
  await expect.poll(async () => (await sound(page) || {}).on).toBe(true);
  expect((await sound(page)).long).toBeCloseTo(2.5, 1);
  await picked(page, 3);
  for (const k of [0, -1]) { await page.locator('#hsSentStartBack').click(); expect((await range(page))[0]).toBe(k); }
  await expect(page.locator('#hsSentStartBack')).toBeDisabled();
  for (const k of [0, 1, 2]) { await page.locator('#hsSentStartOn').click(); expect((await range(page))[0]).toBe(k); }
  await expect(page.locator('#hsSentStartOn')).toBeDisabled(); // almeno un tratto di voce resta
  await expect(page.locator('#hsSentEndBack')).toBeDisabled();
  await page.locator('#hsSentEndOn').click();
  expect(await range(page)).toEqual([2, 4, 4]);
  await expect(page.locator('#hsSentEndOn')).toBeDisabled();
  await expect(page.locator('#hsSentEndBack')).toBeEnabled();
});

test('con i tasti: F, le frecce, Maiusc con le frecce; Esc', async ({ page }) => {
  await start(page);
  await page.keyboard.press('f');
  await picked(page, 1);
  await page.keyboard.press('ArrowUp'); // la prima resta la prima
  await picked(page, 1);
  await page.keyboard.press('ArrowDown');
  await picked(page, 2);
  await page.keyboard.press('Shift+ArrowDown');
  await picked(page, 2, 3);
  await page.keyboard.press('Shift+ArrowDown');
  await picked(page, 2, 3, 4);
  await page.keyboard.press('Shift+ArrowUp');
  await picked(page, 2, 3);
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await picked(page, 1, 2);
  await page.keyboard.press('ArrowDown'); // da più d'una, quella dopo l'ultima
  await picked(page, 3);
  // In una finestra bassa la frase scelta non resta dietro la barra, né sopra l'intestazione.
  await page.setViewportSize({ width: 1024, height: 520 });
  const inView = n => expect.poll(() => phrase(page, n).evaluate(e => { const top = document.querySelector('.hs-rec-head').getBoundingClientRect().bottom, end = document.querySelector('#hsRecConsole').getBoundingClientRect().top, r = [...e.getClientRects()]; return r[0].top >= top && r.at(-1).bottom <= end; })).toBe(true);
  await page.locator('#hsRecord').evaluate(e => { e.scrollTop = 0; });
  await page.keyboard.press('ArrowDown');
  await picked(page, 4);
  await inView(4);
  for (const n of [3, 2, 1]) { await page.keyboard.press('ArrowUp'); await picked(page, n); }
  await inView(1);
  await page.keyboard.press('ArrowRight'); // il brano dopo: la scelta si lascia
  await expect(page.locator('.hs-reading .hsw-kicker')).toContainText('Brano B');
  await picked(page);
  await page.keyboard.press('f');
  await expect(page.locator('#hsRecNote')).toHaveText('Prima registra il brano: poi potrai rifarne una frase.');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.hs-reading .hsw-kicker')).toContainText('Brano A');
  await picked(page);
  await page.keyboard.press('ArrowDown'); // senza una scelta le frecce sono della pagina
  await picked(page);
});

test('la take: quella che si ascolta, altrimenti quella in uso; cambiandola la frase resta scelta', async ({ page }) => {
  await start(page);
  await importReading(page, [0.5, [300, 0.8], 0.6, [400, 3.6], 0.6, [500, 1.6], 0.6, [600, 1.4], 0.4]);
  await renameTake(takeRow(page, 'lettura'), 'più lenta');
  await phrase(page, 3).click();
  await expect(page.locator(INFO)).toHaveText('Frase 3 di 4 · Take 1 · 1 s'); // in uso è la prima
  await takeRow(page, 'più lenta').locator('input[type=radio]').check();
  await picked(page, 3);
  await expect(page.locator(INFO)).toHaveText('Frase 3 di 4 · take «più lenta» · 2 s');
  await takeRow(page, 'Take 1').locator('.hs-take-play').click(); // la take intera: la frase si lascia
  await picked(page);
  await expect.poll(() => lit(page, 'heard')).toEqual([1]);
  await phrase(page, 4).click();
  await expect(page.locator(INFO)).toContainText('Frase 4 di 4 · Take 1');
  await page.locator('.hs-rec-item').nth(1).click();
  await page.locator('.hs-rec-item').nth(0).click();
  await picked(page);
});

test('le frasi lette attaccate si rifanno insieme, e lo si dice', async ({ page }) => {
  await start(page, [0.3, [300, 0.6], 0.5, [400, 3], 0.5, [500, 2.3], 0.4]);
  await phrase(page, 4).click();
  await picked(page, 3, 4);
  await expect(page.locator(REC)).toContainText('Rifai le frasi');
  await expect(status(page)).toHaveText('Nella take queste frasi stanno insieme, senza pausa: si rifanno in una volta sola.');
  await page.keyboard.press('ArrowUp');
  await picked(page, 2);
});

test('quando non si può: nessuna take, una take senza pause, muta, un brano di una frase sola', async ({ page }) => {
  await start(page, null);
  await expect(page.locator('.hs-sc-s')).toHaveCount(0); // senza take il testo è solo da leggere
  await expect(page.locator(HINT)).toHaveText('');
  await importVoice(page, 0, 440, 2, 'filata.wav');
  await phrase(page, 2).click();
  await expect(status(page)).toHaveText('Nella take «filata» non ci sono pause fra una frase e l’altra: per cambiarne una registra di nuovo il brano.');
  await picked(page);
  await expect(page.locator(REC)).toContainText('Registra');
  await importReading(page, [2], { name: 'muta.wav' });
  await takeRow(page, 'muta').locator('input[type=radio]').check();
  await phrase(page, 2).click();
  await expect(status(page)).toHaveText('Nella take «muta» non si sente la voce.');
  await picked(page);
  // Un brano di una frase sola: basta registrarlo di nuovo.
  await view(page, 'scrittura');
  await retype(page, ' Le botteghe stavano', 'un cesto da riempire.', '');
  await view(page, 'registrazione');
  await expect(page.locator('.hs-script p').first()).toHaveText(/^Era una mattina come tante altre\.\/?$/);
  await expect(page.locator('.hs-sc-s')).toHaveCount(0);
  await page.keyboard.press('f');
  await expect(page.locator('#hsRecNote')).toHaveText('Questo brano ha una frase sola: per rifarla registralo di nuovo.');
});

test('il testo del copione si può ancora selezionare, e i numeri delle note non scelgono la frase', async ({ page }) => {
  await start(page);
  await phrase(page, 2).dblclick(); // una parola: scelta dal primo clic, il secondo la seleziona
  expect(await page.evaluate(() => getSelection().toString().trim().length)).toBeGreaterThan(0);
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.keyboard.press('Escape');
  await picked(page);
  const box = await phrase(page, 3).evaluate(e => { const [r] = e.getClientRects(); return [r.left + 5, r.top + r.height / 2, r.left + 200]; });
  await page.mouse.move(box[0], box[1]);
  await page.mouse.down();
  await page.mouse.move(box[2], box[1], { steps: 5 });
  await page.mouse.up();
  expect(await page.evaluate(() => getSelection().toString().length)).toBeGreaterThan(5);
  await picked(page);
  await page.evaluate(() => getSelection().removeAllRanges());
  await page.locator('.hs-script .hs-sc-ref').first().click();
  await picked(page);
});

test('se il testo è cambiato dopo la take, la frase nuova si rifà al posto di quella di allora', async ({ page }) => {
  await start(page);
  await view(page, 'scrittura');
  await retype(page, 'Mia nonna diceva', 'a quell\'ora', 'Mio nonno rideva, e');
  await view(page, 'registrazione');
  await expect(phrase(page, 3)).toHaveText('Mio nonno rideva, e la città sembrava svegliarsi piano, senza fretta.');
  await expect(takeRow(page, 'Take 1')).toContainText('Testo cambiato dopo');
  await phrase(page, 3).click();
  await expect(page.locator(INFO)).toHaveText('Frase 3 di 4 · Take 1 · 1 s');
  await located(page);
  expect(await range(page)).toEqual([1, 2, 3]);
});

test('una take in due canali, anche con la voce da una parte sola', async ({ page }) => {
  await start(page, READING, { gain: [0.4, 0] });
  await phrase(page, 2).click();
  await expect(page.locator(INFO)).toHaveText('Frase 2 di 4 · Take 1 · 3 s');
  await page.keyboard.press('Space');
  await expect.poll(async () => (await sound(page) || {}).on).toBe(true);
});

test('in concentrazione c’è tutto; Esc lascia prima la frase, poi la concentrazione', async ({ page }) => {
  await start(page);
  await page.locator('#hsFocusBtn').click();
  await phrase(page, 3).click();
  await picked(page, 3);
  await expect(page.locator(INFO)).toContainText('Frase 3 di 4');
  await expect(page.locator('#hsSentStartBack')).toBeVisible();
  await page.keyboard.press('Escape');
  await picked(page);
  await expect(page.locator('.hs-rec-layout')).toHaveClass(/hs-focus/);
  await page.keyboard.press('Escape');
  await expect(page.locator('.hs-rec-layout')).not.toHaveClass(/hs-focus/);
});

test.describe('in inglese', () => {
  test.use({ locale: 'en-US' });
  test('i comandi della frase scelta', async ({ page }) => {
    await openApp(page);
    await page.locator('#hsScoreBtn').click();
    await page.locator('#hsDemoBtn').click();
    await projectLoaded(page);
    await view(page, 'registrazione');
    await page.locator('#hsImportAudio').setInputFiles({ name: 'reading.wav', mimeType: 'audio/wav', buffer: wavFile(reading(READING)) });
    await expect(page.locator('.hs-take')).toHaveCount(1);
    await phrase(page, 1).click();
    await expect(page.locator(REC)).toContainText('Redo sentence');
    await expect(page.locator(INFO)).toHaveText('Sentence 1 of 5 · take “reading” · 1 s');
    await expect(status(page)).toHaveText('Read only this one again. The rest of take “reading” stays as it is.');
    await expect(page.getByRole('button', { name: 'End at the next pause' })).toBeEnabled();
  });
});
