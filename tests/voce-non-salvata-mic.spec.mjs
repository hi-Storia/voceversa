// Una voce registrata che non si riesce a salvare (27/12/2026): il browser non ha più spazio, o non sa rileggere ciò che
// ha registrato. Il file c'era ancora, ma il modo di scaricarlo stava accanto al copione: spariva cambiando brano, vista o
// documento, e se il progetto del documento nuovo arrivava dopo non lo si vedeva mai. Adesso lo chiede una finestra,
// dovunque si sia. E il microfono che si stacca (qui la sorgente finta di Chromium): il registratore si ferma da sé, e
// «Ferma e salva» lo aspettava per sempre.
// La barra in basso (28/12/2026) restava su «Salvataggio non riuscito» anche dopo aver scaricato la voce, finché non se ne
// salvava un'altra; e se intanto se ne salvava un'altra diceva «Salvato» con la prima ancora da scaricare. Adesso dice di
// ogni voce, finché non si è deciso.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, projectLoaded, selectDocByTitle, deleteDoc, download, press, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, studioState, idbCount, withoutDoc } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', FULL = 'nel browser non c\'è più spazio';
const MODES = [['una take alla volta', false], ['di seguito', true]];

/** Due documenti con i loro brani, aperti in Registrazione. Il disco si riempie, e il microfono si stacca, quando lo dice il test. */
async function start(page, onward) {
  await gates(page);
  await recordNotices(page);
  await page.addInitScript(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === window.__full) { // come Chromium: accetta la scrittura, poi la annulla con un errore senza parole
        if (window.__meanwhile) window.__meanwhile();
        Object.defineProperty(this.transaction, 'error', { value: new DOMException('', 'QuotaExceededError') });
        this.transaction.abort();
      }
      return request;
    };
    const md = navigator.mediaDevices, open = md.getUserMedia.bind(md);
    md.getUserMedia = async c => (window.__mic = await open(c));
  });
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page);
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await view(page, 'registrazione');
  await page.locator('#hsConsecutive').setChecked(onward);
}
/** Da adesso le scritture in quell'archivio non riescono ('' = c'è di nuovo spazio). */
const full = (page, store = 'audio') => page.evaluate(s => { window.__full = s; }, store);
const unplug = page => page.evaluate(() => window.__mic.getTracks().forEach(t => { t.stop(); t.dispatchEvent(new Event('ended')); }));
const recorder = page => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !r ? 'ferma' : r.elapsed() >= 1.05 && !r.counting && !r.switching ? 'registra' : 'comincia'; });
const microphones = page => page.evaluate(() => window.HSW.studioApi.activeStreams());
const status = page => page.locator('#hsRecStatus');
const ask = page => page.locator('#hsAsk');
/** La barra in basso: 'saved', 'saving', 'dirty' (da salvare), 'failed'. Se non è 'saved', chiudendo la pagina il browser chiede conferma. */
const bar = (page, state) => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', state);
async function record(page) {
  await page.locator('#hsRecBtn').click();
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
}
const stop = page => page.locator('#hsRecBtn').click();
/** Come selectDocByTitle, senza aspettare il progetto. */
async function choose(page, text) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: text }).first().click();
  await expect(page.locator('#hswTitle')).toHaveValue(new RegExp(text));
}
/** La finestra dice quale voce, si chiude solo con i suoi pulsanti, e la voce si scarica. Nel browser non resta niente a metà. */
async function offered(page, onward, why = FULL) {
  await expect(ask(page)).toContainText('Registrazione non salvata');
  await expect(ask(page)).toContainText(PIAZZA);
  await expect(ask(page)).toContainText(why);
  await expect(page.locator('#hsAskOk')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.mouse.click(8, 300);
  await expect(ask(page)).toBeVisible();
  await bar(page, 'failed');
  const { name, buffer } = await download(page, () => page.locator('#hsAskOk').click());
  expect(name).toMatch(onward ? /^take-A-\d+\.wav$/ : /^take-\d+\.(webm|ogg|m4a|wav)$/);
  expect(buffer.length).toBeGreaterThan(2000);
  await expect(ask(page)).toHaveCount(0);
  await bar(page, 'saved'); // scaricata: non c'è più nulla da salvare
  expect([(await idbCount(page)).audio, await microphones(page)]).toEqual([0, 0]);
}

for (const [mode, onward] of MODES) {
  for (const late of [false, true]) {
    test(`${mode}: si cambia documento registrando, e il progetto dell’altro arriva ${late ? 'dopo' : 'prima'}: la voce si può scaricare`, async ({ page }) => {
      await start(page, onward);
      await record(page);
      await full(page);
      await hold(page, late ? 'project' : 'decode');
      await choose(page, PORTO);
      if (late) {
        await expect(ask(page)).toBeVisible();
        expect(await held(page, 'project')).toBeGreaterThan(0);
        await release(page, 'project');
      }
      await projectLoaded(page);
      if (!late) { await page.locator('#hsTextLarger').focus(); await release(page, 'decode'); }
      await expect(page.locator('.hs-rec-item')).toHaveCount(4);
      await offered(page, onward);
      await expect(status(page)).toHaveText(''); // non è di questo copione
      if (!late) await expect(page.locator('#hsTextLarger')).toBeFocused(); // che non si ridisegna: chi usa la tastiera resta dov'era
      expect((await notices(page)).filter(n => /non salvat/.test(n))).toEqual([]); // l'ha già detto la finestra
      await selectDocByTitle(page, PIAZZA);
      expect((await studioState(page)).project.takes).toEqual([]);
    });
  }

  test(`${mode}: si passa al Montaggio mentre si salva: la voce si può scaricare, e tornando si legge che cos’è successo`, async ({ page }) => {
    await start(page, onward);
    await record(page);
    await full(page);
    await hold(page, 'decode');
    await stop(page);
    await expect.poll(() => held(page, 'decode')).toBe(1);
    await view(page, 'montaggio');
    await release(page, 'decode');
    await offered(page, onward);
    await view(page, 'registrazione');
    await expect(status(page)).toHaveText(onward ? `Sessione conclusa: nessuna take salvata; non salvate: A (scrittura non riuscita (${FULL})).` : `La take NON è stata salvata (${FULL}).`);
  });

  test(`${mode}: si riprende subito a registrare mentre la voce di prima si salva: riuscita o no, quella nuova continua`, async ({ page }) => {
    await start(page, onward);
    /** Si ferma e si riprende prima che la voce sia stata letta; poi la si lascia salvare. */
    const again = async () => {
      await hold(page, 'decode');
      await stop(page);
      await expect.poll(() => held(page, 'decode')).toBe(1);
      await record(page);
      await release(page, 'decode');
    };
    const takes = async () => (await studioState(page)).project.takes.length;
    const goesOn = async () => {
      expect(await recorder(page)).toBe('registra');
      if (onward) await expect(status(page)).toHaveText('Registrazione in corso del brano A…');
    };
    await record(page);
    await again();
    await expect.poll(takes).toBe(1);
    await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'dirty'); // chiudendo la pagina si avvisa: si sta registrando
    if (onward) await expect.poll(async () => (await notices(page)).at(-1)).toContain('Sessione conclusa: una take salvata (A).');
    await goesOn();
    await full(page);
    await again();
    await expect(ask(page)).toContainText('Registrazione non salvata');
    await goesOn();
    await bar(page, 'failed');
    await page.locator('#hsAskCancel').click();
    await bar(page, 'dirty'); // di quella si è deciso, questa si sta registrando
    await full(page, '');
    await stop(page);
    await expect(status(page)).toContainText(onward ? 'Sessione conclusa: una take salvata (A).' : 'Take salvata');
    expect([await takes(), await microphones(page)]).toEqual([2, 0]);
  });

  test(`${mode}: la voce si salva prima che arrivi il progetto dell’altro documento: lo si dice`, async ({ page }) => {
    await start(page, onward);
    await record(page);
    await hold(page, 'project');
    await choose(page, PORTO);
    await expect.poll(async () => (await notices(page)).at(-1)).toContain(onward ? 'Sessione conclusa: una take salvata (A).' : 'La registrazione in corso è stata salvata nel suo progetto.');
    await release(page, 'project');
    await projectLoaded(page);
    await expect(status(page)).toHaveText('');
    await selectDocByTitle(page, PIAZZA);
    expect((await studioState(page)).project.takes).toHaveLength(1);
  });
}

/** Registrando di seguito, la voce del brano A non si salva, e si legge già il B. */
async function lose(page) {
  await start(page, true);
  await full(page);
  await record(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecSaved')).toContainText('A non salvato');
  await bar(page, 'failed');
  await full(page, '');
}
test('di seguito, la prima voce non si salva e la seconda sì: finché la finestra è aperta la barra non dice «Salvato», e chiudendo la pagina si avvisa', async ({ page }) => {
  await lose(page);
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
  await stop(page);
  await expect(ask(page)).toContainText('non salvate: A');
  await expect(status(page)).toContainText('una take salvata (B)');
  await bar(page, 'failed');
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const leaving = await asked;
  expect(leaving.type()).toBe('beforeunload');
  await leaving.dismiss(); // si resta: la voce è ancora lì
  await page.locator('#hsAskCancel').click();
  await expect(ask(page)).toHaveCount(0);
  await bar(page, 'saved');
  page.on('dialog', d => d.dismiss()); // se il browser chiedesse, la pagina non si chiuderebbe
  const closed = page.waitForEvent('close', { timeout: 10_000 });
  await page.close({ runBeforeUnload: true });
  await closed;
});

test('di seguito, una voce non si salva, e registrando si elimina il documento: se ne va con lui, e non resta niente da salvare', async ({ page }) => {
  await lose(page);
  await deleteDoc(page, PIAZZA);
  await projectLoaded(page);
  await expect.poll(() => microphones(page)).toBe(0);
  await bar(page, 'saved');
  await expect(ask(page)).toHaveCount(0);
  expect(await withoutDoc(page)).toEqual([]);
});

test('un registratore lento a chiudersi, e intanto si registra di nuovo: la voce nuova continua', async ({ page }) => {
  await start(page, false);
  await page.evaluate(() => { // il primo si chiude quando lo dice il test
    const { stop } = MediaRecorder.prototype;
    MediaRecorder.prototype.stop = function () { MediaRecorder.prototype.stop = stop; window.__close = () => stop.call(this); };
  });
  const takes = async () => (await studioState(page)).project.takes.length;
  await record(page);
  await stop(page);
  await record(page);
  await page.evaluate(() => window.__close());
  await expect.poll(takes).toBe(1);
  expect(await recorder(page)).toBe('registra');
  await stop(page);
  await expect.poll(takes).toBe(2);
  expect(await microphones(page)).toBe(0);
});

test('davanti al copione: la finestra, poi un avviso che resta vero; la take seguente si sceglie da sé', async ({ page }) => {
  await start(page, false);
  await record(page);
  await page.evaluate(() => { window.__meanwhile = () => document.querySelector('#hsTextLarger').click(); }); // mentre si scrive il copione si ridisegna
  await full(page, 'projects'); // la voce si scrive, il progetto che la cita no
  await stop(page);
  await expect(ask(page)).toContainText('Scaricala per non perderla');
  await expect(status(page)).toHaveText(`La take NON è stata salvata (${FULL}).`);
  await expect(page.locator('.hs-take')).toHaveCount(0); // l'elenco non mostra una take che non c'è
  await page.locator('#hsAskCancel').click();
  await expect(ask(page)).toHaveCount(0);
  await page.locator('#hsTextLarger').click();
  await expect(status(page)).toHaveText(`La take NON è stata salvata (${FULL}).`);
  await expect.poll(async () => (await idbCount(page)).audio).toBe(0);
  await full(page, '');
  await record(page);
  await stop(page);
  await expect(status(page)).toContainText('Take salvata');
  const { project, brani } = await studioState(page);
  expect(project.takes.map(t => [t.brano, project.selectedTakes[t.brano] === t.id])).toEqual([[brani[0].id, true]]);
  await expect(page.locator('.hs-rec-item').first().locator('.hs-rec-state')).toHaveText('✓');
});

for (const gone of [false, true]) {
  test(`una voce che il browser non sa rileggere ${gone ? 'se ne va con il documento, se intanto lo si elimina' : 'si può scaricare'}`, async ({ page }) => {
    await start(page, false);
    await page.evaluate(() => {
      const { decodeAudioData } = BaseAudioContext.prototype;
      BaseAudioContext.prototype.decodeAudioData = async function (...args) { await decodeAudioData.apply(this, args); throw new DOMException('Unable to decode audio data', 'EncodingError'); };
    });
    await record(page);
    await hold(page, 'decode');
    await stop(page);
    await expect.poll(() => held(page, 'decode')).toBe(1);
    if (gone) await deleteDoc(page, PIAZZA);
    await projectLoaded(page);
    await release(page, 'decode');
    if (!gone) { await offered(page, false, 'audio non leggibile'); await expect(status(page)).toHaveText('La take NON è stata salvata (audio non leggibile).'); return; }
    await page.waitForTimeout(500);
    await expect(ask(page)).toHaveCount(0);
    expect((await notices(page)).filter(n => /^(warning|error)/.test(n))).toEqual([]);
    expect([await withoutDoc(page), await microphones(page)]).toEqual([[], 0]);
  });
}

const LOST = 'Il microfono si è interrotto (scollegato o permesso revocato).';
for (const [mode, onward] of MODES) {
  test(`${mode}: il microfono si stacca: la voce si ferma e si salva da sola, e lo si dice; se non si salva la si può scaricare`, async ({ page }) => {
    await start(page, onward);
    await record(page);
    await full(page);
    await unplug(page);
    await offered(page, onward);
    await expect(status(page)).toContainText(onward ? 'non salvate: A (scrittura non riuscita' : 'La take NON è stata salvata'); // e non: «è stata salvata»
    await full(page, '');
    await record(page);
    await unplug(page);
    await expect(status(page)).toHaveText(`${LOST} La parte registrata ${onward ? 'del brano A ' : ''}è stata salvata se abbastanza lunga; le take precedenti restano.`);
    await expect(page.locator('#hsRecBtn')).toContainText('Registra');
    const { project } = await studioState(page);
    expect(project.takes).toHaveLength(1);
    expect(project.takes[0].duration).toBeGreaterThan(0.8);
    expect([await recorder(page), await microphones(page)]).toEqual(['ferma', 0]);
  });
}

test('il microfono si stacca durante il conto alla rovescia: non si resta fermi sul conto, e si può ricominciare', async ({ page }) => {
  await start(page, false);
  await page.locator('#hsCountdown').check();
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecBtn')).toContainText('Annulla');
  await unplug(page);
  await expect(status(page)).toContainText('Impossibile usare il microfono');
  await expect(page.locator('#hsRecBtn')).toContainText('Registra');
  await page.locator('#hsCountdown').uncheck();
  await record(page);
  await stop(page);
  await expect(status(page)).toContainText('Take salvata');
});

test('dal microfono non arriva niente: lo si dice, senza offrire un file vuoto', async ({ page }) => {
  await start(page, false);
  await page.evaluate(() => Object.defineProperty(BlobEvent.prototype, 'data', { get: () => new Blob([]) }));
  const said = 'Registrazione non riuscita: nessun audio';
  await record(page);
  await stop(page);
  await expect(status(page)).toHaveText(said);
  await record(page);
  await selectDocByTitle(page, PORTO);
  await expect.poll(async () => (await notices(page)).at(-1)).toContain(said);
  await expect(status(page)).toHaveText('');
  await expect(ask(page)).toHaveCount(0);
});

test('la voce del documento lasciato non scrive accanto al copione di quello che si vede', async ({ page }) => {
  await start(page, false);
  await page.evaluate(() => { // il file della take arriva quando si vede già l'altro documento
    const { stop } = MediaRecorder.prototype;
    MediaRecorder.prototype.stop = function () { setTimeout(() => { if (this.state !== 'inactive') stop.call(this); }, 400); };
  });
  const saved = async n => expect.poll(async () => (await notices(page)).filter(t => /La registrazione in corso è stata salvata nel suo progetto/.test(t))).toHaveLength(n);
  await record(page);
  await hold(page, 'decode');
  await selectDocByTitle(page, PORTO);
  await expect.poll(() => held(page, 'decode')).toBe(1);
  await expect(status(page)).toHaveText('');
  await release(page, 'decode');
  await saved(1);
  await expect(status(page)).toHaveText('');
  // Lo stesso se il microfono si stacca, e la voce si sta ancora salvando.
  await record(page);
  await hold(page, 'decode');
  await unplug(page);
  await expect.poll(() => held(page, 'decode')).toBe(1);
  await selectDocByTitle(page, PIAZZA);
  await release(page, 'decode');
  await saved(2);
  await expect(status(page)).toHaveText('');
});

for (const gone of [false, true]) {
  test(`un file importato che non è audio, e intanto ${gone ? 'si elimina il documento: non se ne parla più' : 'si cambia documento: lo dice un avviso'}`, async ({ page }) => {
    await start(page, false);
    await hold(page, 'decode');
    await page.locator('#hsImportAudio').setInputFiles({ name: 'appunti.wav', mimeType: 'audio/wav', buffer: Buffer.from('Questo non è un suono. '.repeat(20)) });
    await expect.poll(() => held(page, 'decode')).toBe(1);
    if (gone) { await deleteDoc(page, PIAZZA); await projectLoaded(page); } else await selectDocByTitle(page, PORTO);
    await release(page, 'decode');
    const errors = async () => (await notices(page)).filter(n => /^error/.test(n));
    if (gone) await page.waitForTimeout(500); else await expect.poll(errors).toHaveLength(1);
    expect((await errors()).filter(n => /non è un audio leggibile/.test(n))).toHaveLength(gone ? 0 : 1);
    await expect(status(page)).toHaveText('');
    await expect(ask(page)).toHaveCount(0);
  });
}
