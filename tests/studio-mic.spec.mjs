// Registrazione dal microfono con un dispositivo SIMULATO da Chromium
// (--use-fake-device-for-media-stream): permessi, codec, MediaRecorder,
// livelli, rilascio del microfono, interruzioni. Non sostituisce la prova
// con un microfono fisico (vedi docs/studio/SVILUPPO.md).
import { test, expect } from '@playwright/test';
import { openApp, selectDocByTitle } from './helpers.mjs';
import { openDemo, view, studioState, takeItem, renameTake } from './studio-helpers.mjs';

const streams = page => page.evaluate(() => window.HSW.studioApi.activeStreams());

test('registrazione dal microfono simulato, stop, riascolto e nuova take', async ({ page }) => {
  await openApp(page);
  const mime = await page.evaluate(() => ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].filter(t => MediaRecorder.isTypeSupported(t)));
  test.info().annotations.push({ type: 'codec', description: mime.join(', ') });
  await openDemo(page);
  await view(page, 'registrazione');
  for (const n of [1, 2]) {
    await page.locator('#hsRecBtn').click();
    await expect(page.locator('#hsRecBtn')).toContainText('Ferma');
    await expect(page.locator('#hsRecStatus')).toContainText('in corso');
    await page.waitForTimeout(1600);
    await expect(page.locator('#hsTimer')).not.toHaveText('0:00.0');
    await page.locator('#hsRecBtn').click();
    await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
    await expect(page.locator('.hs-take')).toHaveCount(n);
    expect(await streams(page)).toBe(0); // microfono rilasciato a fine registrazione
  }
  const takes = (await studioState(page)).project.takes;
  for (const t of takes) {
    expect(t.source).toBe('microfono'); expect(t.duration).toBeGreaterThan(1.0); expect(t.duration).toBeLessThan(3.0);
    expect(t.level.peak).toBeGreaterThan(0); // livello analizzato sulla registrazione
  }
  await page.locator('.hs-take-play').first().click();
  await expect.poll(() => page.evaluate(() => { const { el } = window.HSW.studioApi.state.takeAudio || {}; return !!el && !el.paused && el.currentTime > 0 && el.src.startsWith('blob:'); })).toBe(true);
});

test('elenco dei microfoni: aprendolo si vede se quello scelto sente, e cambiando ambiente il microfono si rilascia', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  expect(await streams(page)).toBe(0); // da sola la pagina non apre il microfono
  await page.locator('#hsMicMenu > summary').click();
  for (const meter of ['#hsHearMeter', '#hsMeter']) await expect.poll(() => page.locator(meter).evaluate(n => parseFloat(n.style.width) || 0)).toBeGreaterThan(0);
  await expect(page.locator('#hsHearText')).toHaveText('Ti sento');
  await expect(page.locator('#hsLevelMsg')).not.toHaveText('');
  expect(await streams(page)).toBe(1);
  await view(page, 'montaggio');
  expect(await streams(page)).toBe(0);
  await view(page, 'registrazione'); // e tornando non si riapre da sé
  await expect(page.locator('#hsMicMenu')).not.toHaveAttribute('open');
  expect(await streams(page)).toBe(0);
});

test('rinomina ed eliminazione esplicita delle take', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  for (let i = 0; i < 2; i++) {
    await page.locator('#hsRecBtn').click();
    await page.waitForTimeout(900);
    await page.locator('#hsRecBtn').click();
    await expect(page.locator('.hs-take')).toHaveCount(i + 1);
  }
  await renameTake(page.locator('.hs-take').first(), 'Prima lettura', 'Tab');
  await expect.poll(async () => (await studioState(page)).project.takes[0].name).toBe('Prima lettura');
  const chosen = (await studioState(page)).project.selectedTakes.bdemoa;
  await (await takeItem(page.locator('.hs-take').first(), 'Delete')).click();
  await expect(page.locator('#confirmMessage')).toContainText('Prima lettura');
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(1);
  const s = await studioState(page);
  expect(s.project.takes.length).toBe(1);
  expect(s.project.selectedTakes.bdemoa).not.toBe(chosen); // la scelta passa alla take rimasta
  expect(s.project.selectedTakes.bdemoa).toBe(s.project.takes[0].id);
});

test('ascolto della take nel contesto della composizione', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(1).click();
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(900);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('.hs-take')).toHaveCount(1);
  await (await takeItem(page.locator('.hs-take'), 'Context')).click();
  await expect(page.locator('#hsRecStatus')).toContainText('Ascolto nel contesto');
  expect(await page.evaluate(() => !!window.HSW.studioApi.state.player)).toBe(true);
});

test('cambiare documento durante una registrazione: la take finisce nel suo progetto', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  const demoDoc = (await studioState(page)).project.docId;
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  // Cambio di documento dal selettore in alto.
  await selectDocByTitle(page, 'Benvenuto');
  // Il documento di benvenuto ha un proprio progetto (Studio è stato attivato lì): cambia il progetto attivo.
  await expect.poll(async () => (await studioState(page)).project.docId).not.toBe(demoDoc);
  await expect.poll(() => streams(page)).toBe(0);
  expect(await page.evaluate(() => !!window.HSW.studioApi.state.recorder)).toBe(false);
  await selectDocByTitle(page, 'Una mattina');
  await expect.poll(async () => { const s = await studioState(page); return s.project && s.project.docId === demoDoc && s.project.takes.length; }).toBe(1);
});

for (const how of ['una take alla volta', 'consecutiva']) test(`registrazione, ${how}: un clic nell’elenco sul documento già aperto la chiude, e la take resta`, async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  if (how === 'consecutiva') await page.locator('#hsConsecutive').check();
  await page.locator('#hsRecBtn').click();
  await expect.poll(() => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !!r && !r.counting && r.elapsed() > 1; }), { timeout: 10_000 }).toBe(true);
  await page.locator('#hswBrand').click();
  await page.locator('#docList .doc-item', { hasText: 'Una mattina' }).click(); // il progetto si rilegge prima che la take sia salvata
  await expect(page.locator('.hs-rec-item').first()).toContainText('✓');
  await page.locator('#hsNav [data-view=scrittura]').click();
  await page.locator('.paper-editor-input').click();
  await page.keyboard.type('Ancora. '); // un salvataggio dopo: il progetto in memoria deve averla
  await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.track.base.includes('Ancora.'))).toBe(true);
  await page.waitForTimeout(800);
  await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
  await page.reload();
  expect((await studioState(page)).project.takes).toHaveLength(1);
});

test('conto alla rovescia: la ripresa parte allo zero e si può annullare', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await page.locator('#hsCountdown').check();
  // Annullato durante il conto: nessuna take, microfono rilasciato.
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsTimer')).toHaveText(/^[123]$/);
  await expect(page.locator('#hsRecBtn')).toContainText('Annulla');
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('annullata');
  expect(await streams(page)).toBe(0);
  await expect(page.locator('.hs-take')).toHaveCount(0);
  // Completo: la durata non comprende i 3 secondi del conto.
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('in corso', { timeout: 6000 });
  await page.waitForTimeout(1200);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  const [t] = (await studioState(page)).project.takes;
  expect(t.duration).toBeGreaterThan(0.9);
  expect(t.duration).toBeLessThan(2.2);
  // La preferenza resta nel browser.
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await view(page, 'registrazione');
  await expect(page.locator('#hsCountdown')).toBeChecked();
});

test('microfono: scelta del dispositivo, elaborazioni del browser e impostazioni effettive salvate con la take', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await expect(page.locator('#hsMicMenu > summary')).toContainText('Fake Default Audio Input');
  await page.locator('#hsMicMenu > summary').click();
  await page.getByRole('radio', { name: 'Fake Audio Input 2' }).check();
  await expect(page.locator('#hsMicMenu > summary')).toContainText('Fake Audio Input 2');
  await page.locator('#hsMicMore').click();
  await page.locator('#hsMic-noiseSuppression').uncheck();
  await page.locator('#hsMic-autoGainControl').uncheck();
  await page.keyboard.press('Escape');
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsMicMenu')).toHaveText(/Fake Audio Input 2/); // anche registrando si legge con che cosa
  await page.waitForTimeout(1000);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  const [t] = (await studioState(page)).project.takes;
  test.info().annotations.push({ type: 'getSettings', description: JSON.stringify(t.input) });
  expect(t.input.fallback).toBe(false);
  expect(t.input.noiseSuppression).toBe(false);
  expect(t.input.autoGainControl).toBe(false);
  expect(t.input.echoCancellation).toBe(false);
  expect(t.input.sampleRate).toBeGreaterThan(0);
  expect(t.input).not.toHaveProperty('label'); // nessun nome del dispositivo nel progetto
  await page.locator('#hsMicMenu > summary').click();
  await expect(page.locator('#hsMicEffective')).toContainText('riduzione del rumore no');
  await page.keyboard.press('Escape');
  // Un dispositivo che non c'è più: si usa il predefinito e lo si dice.
  await page.evaluate(() => localStorage.setItem('hs-studio-rec', JSON.stringify({ mic: { deviceId: 'scollegato' } })));
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('microfono predefinito');
  await expect(page.locator('#hsMicMenu')).toContainText('Fake Default Audio Input'); // e si legge quale
  await page.waitForTimeout(800);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  expect((await studioState(page)).project.takes[1].input.fallback).toBe(true);
});
