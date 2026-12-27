// Eliminare il documento aperto con il microfono acceso (sorgente finta di Chromium): la registrazione se ne va
// con il suo documento, il microfono si chiude e nel browser non resta nessuna voce che non si può più vedere.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, deleteDoc, deleteAll, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, withoutDoc, studioState } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto';
const recorder = page => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !r ? 'ferma' : r.counting ? 'conto alla rovescia' : r.elapsed() >= 1.05 && !r.switching ? 'registra' : 'comincia'; });
const microphones = page => page.evaluate(() => window.HSW.studioApi.activeStreams());
const recBtn = page => page.locator('#hsRecBtn');

async function start(page) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page);
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await view(page, 'registrazione');
}
/** Microfono chiuso, niente voci senza documento, nessun messaggio (neanche per un attimo) che parli di salvarle. */
async function goneWithIt(page) {
  await projectLoaded(page);
  await expect.poll(() => microphones(page)).toBe(0);
  expect(await recorder(page)).toBe('ferma');
  await page.waitForTimeout(900); // lettura, misura del volume e scrittura, se ci fossero
  expect(await withoutDoc(page)).toEqual([]);
  expect((await notices(page)).filter(n => /^(warning|error)|registrazione|sessione/i.test(n))).toEqual([]);
  if (await page.locator('#hsRecStatus').count()) expect(await page.locator('#hsRecStatus').innerText()).toBe('');
  await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
}
/** Nel documento comparso si registra come sempre. */
async function recordHere(page) {
  await expect(page.locator('.hs-rec-item')).toHaveCount(4);
  await recBtn(page).click();
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText(/salvata|conclusa/);
  const { project, brani } = await studioState(page);
  expect(project.takes.map(t => t.brano)).toEqual([brani[0].id]);
}

test('una take alla volta: si elimina registrando, poi si registra nel documento comparso', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { // il file della take arriva quando si vede già l'altro documento
    const { stop } = MediaRecorder.prototype;
    MediaRecorder.prototype.stop = function () { setTimeout(() => { if (this.state !== 'inactive') stop.call(this); }, 400); };
  });
  await recBtn(page).click();
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
  await deleteDoc(page, PIAZZA);
  await goneWithIt(page);
  await recordHere(page);
  expect(await withoutDoc(page)).toEqual([]);
});

test('conto alla rovescia: la registrazione non parte', async ({ page }) => {
  await start(page);
  await page.locator('#hsCountdown').evaluate(e => { if (!e.checked) e.click(); });
  await recBtn(page).click();
  await expect.poll(() => recorder(page)).toBe('conto alla rovescia');
  await deleteDoc(page, PIAZZA);
  await goneWithIt(page);
  await page.waitForTimeout(3000); // il conto sarebbe finito
  expect([await recorder(page), await microphones(page)]).toEqual(['ferma', 0]);
});

for (const stopped of [false, true]) {
  test(`registrazione consecutiva ${stopped ? 'appena fermata, con l’ultima take da salvare: se ne va senza riepilogo' : 'in corso: se ne vanno la take aperta e quella in coda'}`, async ({ page }) => {
    await start(page);
    await page.locator('#hsConsecutive').evaluate(e => { if (!e.checked) e.click(); });
    await hold(page, 'decode'); // la prima take si sta ancora leggendo quando si elimina
    await recBtn(page).click();
    await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
    await page.keyboard.press(stopped ? 'Shift+Space' : 'ArrowRight');
    await expect.poll(() => held(page, 'decode')).toBe(1);
    await deleteDoc(page, PIAZZA);
    await projectLoaded(page);
    await release(page, 'decode');
    await goneWithIt(page);
    await expect(page.locator('#hsRecSaved')).toHaveCount(0);
    await recordHere(page);
  });
}

test('la take si sta scrivendo, si elimina il documento e la scrittura non riesce: non la si offre da scaricare', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { // la scrittura della voce dura finché il test non la fa fallire
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const r = put.apply(this, args);
      const wait = () => { window.__writing = true; if (window.__fail) this.transaction.abort(); else this.count().onsuccess = wait; };
      if (this.name === 'audio') wait();
      return r;
    };
  });
  await recBtn(page).click();
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
  await page.keyboard.press('Shift+Space');
  await page.waitForFunction(() => window.__writing);
  await deleteDoc(page, PIAZZA);
  await page.evaluate(() => { window.__fail = true; });
  await projectLoaded(page);
  await page.waitForTimeout(900);
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  expect([await withoutDoc(page), await microphones(page)]).toEqual([[], 0]);
});

for (const [what, title] of [['eliminare', PIAZZA], ['cambiare documento', '']]) {
  test(`il microfono si apre dopo (il browser chiede il permesso), ${what} intanto: non si registra un brano che non c'è più`, async ({ page }) => {
    await start(page);
    await page.evaluate(() => {
      const md = navigator.mediaDevices, open = md.getUserMedia.bind(md);
      md.getUserMedia = async c => { await new Promise(go => { window.__allow = go; }); md.getUserMedia = open; return open(c); };
    });
    await recBtn(page).click();
    await expect.poll(() => page.evaluate(() => typeof window.__allow)).toBe('function');
    if (title) await deleteDoc(page, title); else await selectDocByTitle(page, PORTO);
    await projectLoaded(page);
    await page.evaluate(() => window.__allow());
    await page.waitForTimeout(600);
    await goneWithIt(page);
    await recordHere(page);
  });
}

test('il microfono si apre dopo, e intanto si è andati in un altro documento e tornati: il progetto si sta rileggendo, e non si registra su quello di prima', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const md = navigator.mediaDevices, open = md.getUserMedia.bind(md);
    md.getUserMedia = async c => { await new Promise(go => { window.__allow = go; }); md.getUserMedia = open; return open(c); };
  });
  await recBtn(page).click();
  await expect.poll(() => page.evaluate(() => typeof window.__allow)).toBe('function');
  await hold(page, 'project');
  for (const [title, words] of [[PORTO, 'La sera scendeva'], [PIAZZA, 'Era una mattina']]) {
    await page.locator('#hswDocSel').click();
    await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
    await expect(editor(page)).toContainText(words);
  }
  await page.evaluate(() => window.__allow());
  await page.waitForTimeout(600);
  expect([await recorder(page), await microphones(page)]).toEqual(['ferma', 0]);
  await release(page, 'project');
  await projectLoaded(page);
  // Ora si registra come sempre.
  await recBtn(page).click();
  await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText(/salvata|conclusa/);
  expect((await studioState(page)).project.takes).toHaveLength(1);
});

test('R premuto prima che arrivi il progetto del documento comparso: non si registra per quello eliminato', async ({ page }) => {
  await start(page);
  await hold(page, 'project');
  await deleteDoc(page, PIAZZA);
  await expect(editor(page)).toContainText('La sera scendeva');
  await page.locator('body').press('r');
  await page.waitForTimeout(500);
  expect([await recorder(page), await microphones(page)]).toEqual(['ferma', 0]);
  await release(page, 'project');
  await projectLoaded(page);
  await recordHere(page);
  expect(await withoutDoc(page)).toEqual([]);
});

for (const all of [false, true]) {
  test(`registrando, ${all ? '«Elimina i documenti da questo browser»' : 'si elimina l’ultimo documento'}: la voce non resta nel browser`, async ({ page }) => {
    await start(page);
    if (!all) for (const t of [PORTO, 'Benvenuto']) await deleteDoc(page, t);
    await recBtn(page).click();
    await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
    if (all) await deleteAll(page); else await deleteDoc(page, PIAZZA);
    await goneWithIt(page);
    await expect(editor(page)).toHaveText('');
  });
}

test('nota a voce del diario in corso: il microfono si chiude e nel diario del documento comparso non c’è nulla', async ({ page }) => {
  await start(page);
  await view(page, 'scrittura');
  await page.locator('#hsDiaryBtn').click();
  await page.locator('#hsDyVoice').click();
  await expect(page.locator('#hsDyVoiceStop')).toBeVisible();
  await expect.poll(() => microphones(page)).toBe(1);
  await deleteDoc(page, PIAZZA);
  await goneWithIt(page);
  await expect(page.locator('#hsDyVoiceStop, .hs-dy-composer audio, .hs-dy-entry')).toHaveCount(0);
});
