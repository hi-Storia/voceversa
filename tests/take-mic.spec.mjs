// Registrazione, «Tutto in vista» (30/12/2026), con il microfono simulato da Chromium: i comandi lasciano il posto al livello
// quando il microfono si apre, il copione non si sposta, e una registrazione vera (webm, senza una durata scritta nel file) si
// scorre come le altre. Che cosa fa la pagina da ferma: take.spec.mjs. Con un microfono vero serve una persona.
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { openDemo, view, studioState, importVoice, takeRow, takeItem } from './studio-helpers.mjs';

const REC = '#hsRecBtn', TOOLS = '.hs-rec-tools', LEVEL = '.hs-meter-wrap', MIC = '#hsMicMenu';
const takes = page => page.locator('.hs-take');
const status = page => page.locator('#hsRecStatus');
const names = async page => (await studioState(page)).project.takes.map(t => t.name);
const top = locator => locator.evaluate(e => Math.round(e.getBoundingClientRect().top));
const height = locator => locator.evaluate(e => Math.round(e.getBoundingClientRect().height));
const runs = page => expect.poll(() => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !!r && !r.counting && r.elapsed() > 1.1; }), { timeout: 10_000 }).toBe(true);
/** Al posto del livello ci sono i comandi, o viceversa: mai tutti e due, mai nessuno. */
const shows = async (page, what) => { for (const sel of [TOOLS, LEVEL]) await expect(page.locator(sel)).toBeVisible({ visible: sel === what }); };

async function start(page) {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
}

test('registrando, al posto dei comandi c’è il livello e il copione resta fermo; poi la take è sotto il suo brano, e si vede', async ({ page }) => {
  await start(page);
  for (let i = 1; i <= 9; i++) await importVoice(page, 0, 300 + 20 * i, 1, `voce ${i}.wav`);
  await page.locator('#hsRecord').evaluate(e => { e.scrollTop = 0; });
  await shows(page, TOOLS);
  const text = page.locator('.hs-reading .hs-script p').first(), row = page.locator('.hs-console-row');
  const still = [await top(text), await height(row)];
  await page.locator(REC).click();
  await runs(page);
  await shows(page, LEVEL);
  await expect(page.locator('#hsTimer')).toHaveText(/^0:0\d\.\d$/);
  await expect(page.locator('#hsLevelMsg')).not.toHaveText('');
  expect(await top(text)).toBe(still[0]);
  // Le take si vedono ma non si ascoltano: finirebbero nella registrazione.
  await expect(takes(page).first().locator('.hs-take-play')).toBeDisabled();
  await expect(await takeItem(takeRow(page, 'voce 1'), 'Context')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(status(page)).toContainText('in corso'); // Esc ha chiuso il menu, e basta
  await page.locator(REC).click();
  await expect(status(page)).toContainText('Take salvata');
  await expect(takes(page)).toHaveCount(10);
  await shows(page, TOOLS);
  expect([await top(text), await height(row)]).toEqual(still);
  const mine = takeRow(page, 'Take 10');
  expect(await mine.evaluate(e => { const r = e.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e.contains(t); })).toBe(true);
  // Si scorre fin dove si vuole, e arriva in fondo.
  const { duration } = (await studioState(page)).project.takes.at(-1);
  await mine.locator('.hs-take-play').click();
  const now = () => page.evaluate(() => { const { el } = window.HSW.studioApi.state.takeAudio; return el.ended ? -1 : el.currentTime; });
  await expect.poll(now).toBeGreaterThan(0);
  await mine.locator('.hs-take-play').click();
  const r = await mine.locator('.hs-take-seek').boundingBox();
  await page.mouse.click(r.x + 8 + (r.width - 16) * 0.6, r.y + r.height / 2);
  expect(Math.abs(await now() - 0.6 * duration)).toBeLessThan(0.15);
  await page.mouse.click(r.x + 8 + (r.width - 16) * 0.2, r.y + r.height / 2);
  expect(Math.abs(await now() - 0.2 * duration)).toBeLessThan(0.15);
  await mine.locator('.hs-take-play').click();
  await expect.poll(now).toBe(-1);
});

test('con l’elenco dei microfoni aperto, e mentre si prova la voce, c’è il livello; poi tornano i comandi', async ({ page }) => {
  await start(page);
  const row = page.locator('.hs-console-row'), still = await height(row);
  await page.locator(MIC + ' > summary').click();
  await shows(page, LEVEL);
  await expect(page.locator('#hsLevelMsg')).not.toHaveText('');
  expect(await height(row)).toBe(still);
  await page.keyboard.press('Escape');
  await shows(page, TOOLS);
  await page.locator('#hsTryVoice').click();
  await expect(page.locator('#hsRecConsole')).toHaveClass(/testing/);
  await shows(page, LEVEL);
  await page.locator('#hsTryVoice').click();
  await expect(page.locator('#hsRecConsole')).not.toHaveClass(/testing/);
  await shows(page, TOOLS);
  // La prova ferma la take che si ascoltava, e la sua riga lo dice.
  await importVoice(page, 0, 440, 5);
  await takes(page).locator('.hs-take-play').click();
  await expect(page.locator('#hsPlayLast')).toContainText('Pausa');
  await page.locator('#hsTryVoice').click();
  await expect(takes(page).locator('.hs-take-play')).toHaveAttribute('title', 'Ascolta');
  await expect(takes(page).locator('.hs-take-seek')).toBeHidden();
  await page.locator('#hsTryVoice').click();
  await expect(page.locator('#hsPlayLast')).toContainText("Ascolta l'ultima");
});

test('il nome di una take scritto mentre si registra non va perso: né fermando, né se il microfono si stacca', async ({ page }) => {
  await start(page);
  await importVoice(page, 0, 440, 1, 'prima.wav');
  await page.locator(REC).click();
  await runs(page);
  await (await takeItem(takeRow(page, 'prima'), 'Rename')).click();
  await page.keyboard.type('Di prova r');
  await page.locator(REC).click(); // il clic che lascia il campo ferma davvero
  await expect(status(page)).toContainText('Take salvata');
  await expect(takes(page)).toHaveCount(2);
  expect(await names(page)).toEqual(['Di prova r', '']);
  await page.evaluate(() => { const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async c => (window.__mic = await get(c)); });
  await page.locator(REC).click();
  await runs(page);
  await (await takeItem(takeRow(page, 'Di prova r'), 'Rename')).click();
  await page.keyboard.type('a metà');
  await page.evaluate(() => { const [t] = window.__mic.getAudioTracks(); t.stop(); t.dispatchEvent(new Event('ended')); });
  await expect(status(page)).toContainText('Il microfono si è interrotto');
  await expect(takes(page)).toHaveCount(3);
  await expect(page.locator('#hsTakeField')).toBeFocused();
  expect(await names(page)).toEqual(['Di prova r', '', '']); // non si è ancora finito di scriverlo
  await page.keyboard.type(' ancora');
  await page.keyboard.press('Enter');
  expect(await names(page)).toEqual(['a metà ancora', '', '']);
});

test('brani di seguito: ogni take va sotto il suo brano, l’elenco segue la lettura', async ({ page }) => {
  await start(page);
  await page.locator('.hs-rec-opt:has(#hsConsecutive)').click();
  await expect(page.locator(REC)).toContainText('Registra di seguito');
  await page.keyboard.press('r');
  await runs(page);
  for (const n of [2, 3]) {
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#hsRecWhere')).toContainText(`${n}/3`);
    await expect(page.locator('.hs-rec-item').nth(n - 1)).toHaveClass(/active/);
    await expect(page.locator('#hsRecSaved')).toContainText(`✓ ${'ABC'[n - 2]} salvato`);
    await runs(page);
  }
  await page.keyboard.press('Shift+Space');
  await expect(status(page)).toContainText('3 take salvate (A, B, C)');
  await expect(page.locator('#hsConsecutive')).toBeChecked();
  await shows(page, TOOLS);
  for (const n of [0, 1, 2]) {
    await page.locator('.hs-rec-item').nth(n).click();
    await expect(page.locator('#hsRecList > li').nth(n).locator('.hs-take')).toHaveCount(1);
    await expect(takes(page)).toHaveCount(1);
  }
});
