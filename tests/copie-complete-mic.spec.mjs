// Esportare mentre si registra (28/12/2026; sorgente finta di Chromium). La voce in corso non è ancora nel progetto, e il file ne
// faceva a meno senza dirlo: adesso la finestra lo dice, e dice come includerla. E chi aveva appena fermato la registrazione, o
// l'aveva lasciata cambiando documento, aveva un file senza quella voce finché non la si era letta e scritta: adesso
// l'esportazione la aspetta. Ciò che esce si conta nel file. Le voci importate: copie-complete.spec.mjs. Vale anche per l'audio.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, download, selectDocByTitle, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, exportMenu, studioState, importVoice, timeline } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';
import { readWav, rms } from './audio-fixtures.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza';
const RULE = 'non entra nel file. Per includerla scegli «Annulla», poi «Ferma e salva».';
const ask = page => page.locator('#hsAsk');
const warning = page => ask(page).locator('.hs-exp-draft');
const busy = page => page.locator('#hswExportBtn[aria-busy=true]');
const recorder = page => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !r ? 'ferma' : r.elapsed() >= 1.05 && !r.counting && !r.switching ? 'registra' : 'comincia'; });
const goesOn = page => expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
async function start(page, onward) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('#hsConsecutive').setChecked(onward);
}
async function record(page) {
  await page.locator('#hsRecBtn').click();
  await goesOn(page);
}
/** Le voci in un file .vove: i brani a cui appartengono, e quanti file audio porta con sé. */
async function voices(buffer) {
  const m = JSON.parse(await (await JSZip.loadAsync(buffer)).file('manifest.json').async('string'));
  return { brani: m.project.takes.map(t => t.brano), audio: m.audio.length };
}

test('una registrazione in corso non entra nel progetto, e lo si dice; intanto continua, e fermata come dice l’avviso c’è', async ({ page }) => {
  await start(page, false);
  const [a] = (await studioState(page)).brani.map(b => b.id);
  let files = 0;
  page.on('download', () => files++);
  await record(page);
  await exportMenu(page, 'project');
  await expect(ask(page)).toContainText('Esporta il progetto');
  await expect(warning(page)).toHaveText(`C’è una registrazione in corso: ${RULE}`);
  const bare = await download(page, () => page.locator('#hsAskOk').click());
  expect(await voices(bare.buffer)).toEqual({ brani: [], audio: 0 });
  await goesOn(page);
  await page.locator('#hsPauseBtn').click(); // in pausa la voce è ancora aperta
  await exportMenu(page, 'project');
  await expect(warning(page)).toBeVisible();
  await page.locator('#hsAskCancel').click();
  expect(files).toBe(1);

  // Fermata, si esporta subito: la voce si sta ancora leggendo, e il file la aspetta.
  await hold(page, 'decode');
  await page.locator('#hsRecBtn').click();
  await exportMenu(page, 'project');
  await expect(busy(page)).toBeVisible();
  await expect.poll(() => held(page, 'decode')).toBe(1);
  expect(files).toBe(1);
  const full = await download(page, () => release(page, 'decode')); // nessuna finestra: non c'è più nulla da dire
  expect(await voices(full.buffer)).toEqual({ brani: [a], audio: 1 });
  await expect(busy(page)).toHaveCount(0);
  expect((await notices(page)).filter(n => /^(error|warning)/.test(n))).toEqual([]);
});

test('registrazione consecutiva: la voce del brano già letto si aspetta, quella in corso resta fuori e lo si dice', async ({ page }) => {
  await start(page, true);
  const [a, b] = (await studioState(page)).brani.map(x => x.id);
  await record(page);
  await hold(page, 'decode');
  await page.locator('#hsRecNext').click();
  await expect.poll(() => held(page, 'decode')).toBe(1);
  await exportMenu(page, 'project');
  await expect(busy(page)).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await release(page, 'decode');
  await expect(warning(page)).toContainText(RULE);
  const partial = await download(page, () => page.locator('#hsAskOk').click());
  expect(await voices(partial.buffer)).toEqual({ brani: [a], audio: 1 });
  await goesOn(page);
  await page.locator('#hsRecBtn').click();
  const full = await download(page, () => exportMenu(page, 'project'));
  expect(await voices(full.buffer)).toEqual({ brani: [a, b], audio: 2 });
});

test('raccolta: l’avviso dice in quale documento si registra, e c’è solo se lo si è scelto; lasciato il documento, la voce si aspetta', async ({ page }) => {
  await start(page, false);
  await record(page);
  await exportMenu(page, 'collection');
  const row = ask(page).locator('.hs-pick-row', { hasText: PIAZZA });
  await expect(row).toContainText('3 brani · 0 take');
  await expect(warning(page)).toHaveText(`In «${PIAZZA} (esempio)» c’è una registrazione in corso: ${RULE}`);
  await row.locator('input').uncheck();
  await expect(warning(page)).toHaveCount(0);
  await row.locator('input').check();
  await expect(warning(page)).toHaveCount(1);
  await page.locator('#hsAskCancel').click();
  await goesOn(page);

  await hold(page, 'decode');
  await selectDocByTitle(page, 'Benvenuto');
  await exportMenu(page, 'collection');
  await expect(busy(page)).toBeVisible();
  await expect(ask(page)).toHaveCount(0);
  await release(page, 'decode');
  await expect(row).toContainText('3 brani · 1 take');
  await expect(warning(page)).toHaveCount(0);
  const zip = await JSZip.loadAsync((await download(page, () => page.locator('#hsAskOk').click())).buffer);
  const [name] = Object.keys(zip.files).filter(n => /una-mattina/.test(n));
  expect((await voices(await zip.file(name).async('nodebuffer'))).audio).toBe(1);
});

test('l’audio di un documento in cui si registra: la finestra lo dice, e dice come includere la voce, anche se il brano ne ha già una', async ({ page }) => {
  await start(page, false);
  await importVoice(page, 0, 440, 1);
  const dialog = page.locator('#hsExport'), live = page.locator('#hsExpLive');
  await page.locator('.hs-rec-item').nth(1).click();
  await record(page);
  await exportMenu(page, 'audio-master');
  await expect(live).toHaveText(`C’è una registrazione in corso: ${RULE}`);
  await dialog.getByRole('button', { name: 'Annulla' }).click();
  await goesOn(page);

  // Fermata, si esporta subito: la finestra si apre quando la voce c'è, e nel file si sente.
  await hold(page, 'decode');
  await page.locator('#hsRecBtn').click();
  await exportMenu(page, 'audio-master');
  await expect(busy(page)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await release(page, 'decode');
  await expect(dialog).toBeVisible();
  await expect(live).toHaveCount(0);
  await page.locator('#hsExpCredits').uncheck();
  const wav = readWav((await download(page, () => page.locator('#hsExpGo').click())).buffer);
  const voice = (await timeline(page)).clips.filter(c => c.kind === 'voce')[1];
  expect(rms(wav.left, wav.rate, voice.start, voice.start + voice.duration)).toBeGreaterThan(0.01);

  // Il brano adesso ha la sua voce: la nuova, una volta salvata, va anche scelta.
  await record(page);
  await exportMenu(page, 'audio-master');
  await expect(live).toHaveText('C’è una registrazione in corso: non entra nel file, che usa la voce già scelta per quel brano. Per includerla scegli «Annulla», poi «Ferma e salva» e «Usa l’ultima».');
  await page.keyboard.press('Escape');
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsUseLast')).toHaveText('Usa l\'ultima');
});
