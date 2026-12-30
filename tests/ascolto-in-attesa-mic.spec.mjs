// Un ascolto parte quando i suoni sono pronti (27/12/2026): un istante, oppure secondi, se una voce è lunga o il volume è da
// misurare. Se intanto si cambiava documento o vista partiva lo stesso, sopra ciò che si faceva dopo, perfino mentre si
// registrava; «Ascolta» premuto due volte ne faceva partire due, e «Ferma» ne fermava uno. Il ritardo lo mette il test
// (gates.mjs). Gesti reali; si contano i suoni che si sentono davvero.
import { test, expect } from '@playwright/test';
import { openApp, projectLoaded, selectDocByTitle } from './helpers.mjs';
import { openDemo, view, importVoice, takeItem } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', BENVENUTO = 'Benvenuto';
/** La piazza con tre voci di sei secondi, appena riaperta: i suoni sono ancora da leggere. */
async function start(page) {
  await gates(page);
  await page.addInitScript(() => {
    // Che cosa suona adesso, e quanti ascolti sono cominciati: le sorgenti di uno stesso ascolto partono insieme.
    const now = window.__sounding = new Set(), { start, stop } = AudioBufferSourceNode.prototype, { play, pause } = HTMLMediaElement.prototype;
    window.__starts = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (!(this.context instanceof OfflineAudioContext)) { now.add(this); window.__starts.push(this); this.addEventListener('ended', () => now.delete(this)); }
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (when = 0) { if (when <= this.context.currentTime) now.delete(this); return stop.call(this, when); };
    HTMLMediaElement.prototype.play = function () { now.add(this); window.__starts.push(this); return play.call(this); };
    HTMLMediaElement.prototype.pause = function () { now.delete(this); return pause.call(this); };
    // La lettura di una registrazione da questo browser dura finché il test non la lascia finire (__slowRead).
    const { get } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (this.name === 'audio' && window.__slowRead) { window.__reading = true; const again = () => { if (window.__slowRead) this.count().onsuccess = again; }; again(); }
      return request;
    };
  });
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (const n of [0, 1, 2]) await importVoice(page, n, 440 + 110 * n, 6);
  await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
  await page.reload();
  await projectLoaded(page);
}
const sounding = page => page.evaluate(() => window.__sounding.size);
const starts = page => page.evaluate(() => window.__starts.length);
const slowRead = page => page.evaluate(() => { window.__slowRead = true; window.__reading = false; });
const record = page => page.locator('.hs-rec-item').first().click();
const inContext = async page => (await takeItem(page.locator('.hs-take').first(), 'Context')).click();

// Che cosa fa aspettare un ascolto (slow, da adesso; waits, quando sta aspettando; go, può finire) e come lo si chiede.
const BUFFERS = { slow: page => hold(page, 'decode'), waits: page => expect.poll(() => held(page, 'decode')).toBeGreaterThan(0), go: page => release(page, 'decode') };
const FILE = { slow: slowRead, waits: page => page.waitForFunction(() => window.__reading), go: page => page.evaluate(() => { window.__slowRead = false; }) };
const LISTENS = {
  'del Montaggio': { ...BUFFERS, open: page => view(page, 'montaggio'), press: page => page.locator('#hsPlayBtn').click() },
  'di una take nel suo contesto': { ...BUFFERS, open: async page => { await view(page, 'registrazione'); await record(page); }, press: inContext },
  'dell’ultima take': { ...FILE, open: async page => { await view(page, 'registrazione'); await record(page); }, press: page => page.locator('#hsPlayLast').click() },
  'di una take del Diario': {
    ...FILE,
    open: async page => { // la prima volta la si annota
      if (!await page.locator('#hsDiary .hs-dy-play').count()) { await view(page, 'registrazione'); await record(page); await page.locator('[data-diary=take]').click(); }
      await expect(page.locator('#hsDiary .hs-dy-play').first()).toBeVisible();
    },
    press: page => page.locator('#hsDiary .hs-dy-play').first().click()
  }
};
for (const [name, listen] of Object.entries(LISTENS)) {
  test(`si prepara l’ascolto ${name}, e intanto si cambia documento: non parte; tornando, si ascolta`, async ({ page }) => {
    await start(page);
    if (listen.slow === FILE.slow) { await listen.open(page); await listen.slow(page); } else { await listen.slow(page); await listen.open(page); }
    await listen.press(page);
    await listen.waits(page);
    await page.locator('#hswDocSel').click();
    await page.locator('#hswDocMenu [data-doc]', { hasText: BENVENUTO }).first().click();
    await listen.go(page);
    await projectLoaded(page);
    await page.waitForTimeout(700); // il tempo di partire, se dovesse
    expect(await starts(page)).toBe(0);
    await selectDocByTitle(page, PIAZZA);
    await listen.open(page);
    await listen.press(page);
    await expect.poll(() => sounding(page)).toBeGreaterThan(0);
  });
}

test('si prepara l’ascolto del Montaggio, e intanto si va in Scrittura: non parte, e tornando non c’è scritto che si prepara', async ({ page }) => {
  await start(page);
  await hold(page, 'decode');
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await BUFFERS.waits(page);
  await expect(page.locator('#hsMixStatus')).toContainText('Preparo');
  await view(page, 'scrittura');
  await release(page, 'decode');
  await page.waitForTimeout(700);
  expect(await starts(page)).toBe(0);
  await view(page, 'montaggio');
  await expect(page.locator('#hsMixStatus')).toHaveText('');
  await expect(page.locator('#hsPlayBtn')).toContainText('Ascolta');
  // Lo stesso con «Solo clip»: lasciato mentre si preparava, o mentre suonava, il primo clic dopo lo fa partire.
  await page.reload();
  await projectLoaded(page);
  await hold(page, 'decode');
  const solo = async () => { await view(page, 'montaggio'); await page.locator('.hs-clip').first().click(); await page.locator('#hsInspSolo').click(); };
  await solo();
  await BUFFERS.waits(page);
  await view(page, 'scrittura');
  await release(page, 'decode');
  await page.waitForTimeout(400);
  for (let i = 0; i < 2; i++) {
    await solo();
    await expect.poll(() => sounding(page)).toBe(1);
    await view(page, 'scrittura');
    await expect.poll(() => sounding(page)).toBe(0);
  }
});

test('«Ascolta» premuto due volte mentre si prepara: ne parte uno, e «Ferma» lo ferma', async ({ page }) => {
  await start(page);
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => sounding(page)).toBeGreaterThan(0);
  const one = await starts(page); // le sorgenti di un ascolto solo
  await page.reload();
  await projectLoaded(page);
  await hold(page, 'decode');
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await BUFFERS.waits(page);
  await page.locator('#hsPlayBtn').click();
  await release(page, 'decode');
  await expect(page.locator('#hsPlayBtn')).toContainText('Ferma');
  await page.waitForTimeout(400);
  expect(await starts(page)).toBe(one);
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => sounding(page)).toBe(0);

  await view(page, 'registrazione');
  await record(page);
  await slowRead(page);
  await page.locator('#hsPlayLast').click();
  await FILE.waits(page);
  await page.locator('#hsPlayLast').click();
  await FILE.go(page);
  await expect.poll(() => sounding(page)).toBe(1);
  await page.waitForTimeout(400);
  expect(await starts(page)).toBe(one + 1);
  await page.locator('#hsPlayLast').click();
  await expect.poll(() => sounding(page)).toBe(0);
});

test('un campione della Biblioteca si sta leggendo, e se ne ascolta un altro, o si chiude: non si sovrappone, e non parte dopo', async ({ page }) => {
  await start(page);
  await hold(page, 'samples');
  await view(page, 'montaggio');
  await page.locator('#hsAddSound').click();
  const listen = page.locator('#hsLibrary .hs-lib-play');
  await listen.nth(3).click();
  await expect.poll(() => held(page, 'samples')).toBeGreaterThan(0);
  await listen.nth(4).click();
  await release(page, 'samples');
  await expect.poll(() => sounding(page)).toBe(1);
  await page.waitForTimeout(400);
  expect(await starts(page)).toBe(1);
  await hold(page, 'samples');
  const n = await held(page, 'samples');
  await listen.nth(5).click();
  await expect.poll(() => held(page, 'samples')).toBeGreaterThan(n);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsLibrary')).toHaveCount(0);
  await release(page, 'samples');
  await page.waitForTimeout(700);
  expect(await starts(page)).toBe(1);
  expect(await sounding(page)).toBe(0);
});

test('si prepara un ascolto, e intanto si comincia a registrare: non parte sopra la voce', async ({ page }) => {
  await start(page);
  await hold(page, 'decode');
  await view(page, 'registrazione');
  await record(page);
  await inContext(page);
  await BUFFERS.waits(page);
  await page.locator('#hsRecBtn').click();
  await page.waitForFunction(() => window.HSW.studioApi.state.recorder);
  await release(page, 'decode');
  await page.waitForTimeout(700);
  expect(await starts(page)).toBe(0);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
});
