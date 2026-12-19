// Registrazione consecutiva con gli appunti: passando da un brano all'altro
// nessun avviso, domanda o finestra relativa agli appunti; «Prima di
// leggere» resta chiusa durante la registrazione (il copione non si sposta),
// i promemoria restano a margine; tutte le take salvate. Microfono simulato
// (un tono nello stesso contesto audio dell'app): nessun audio reale.
import { test, expect } from '@playwright/test';
import { track } from './helpers.mjs';
import { view, studioState } from './studio-helpers.mjs';
import { torre, appuntiTorre } from './appunti-doc.mjs';

test.describe.configure({ timeout: 120_000 });

const kicker = page => page.locator('.hs-reading .hsw-kicker');

test('consecutiva fra brani con appunti e promemoria: nessuna interruzione', async ({ page }) => {
  const t = track(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const A = await import(new URL('custom/studio/audio.js', document.baseURI).href);
      const ctx = A.audioContext();
      await ctx.resume();
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = 220; g.gain.value = 0.4;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(g).connect(dest); osc.start();
      return dest.stream;
    };
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await torre(page);
  await appuntiTorre(page);
  await page.locator('#hsTabPartitura').click();
  await page.locator('#hsMarkAllBtn').click();
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(1).click(); // B
  await page.locator('#hsConsecutive').check();
  await expect(page.locator('#hsPrep')).toHaveAttribute('open', '');
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const notices = page.locator('.notification');
  const before = await notices.count();
  await page.keyboard.press('r');
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await expect(page.locator('#hsPrep')).not.toHaveAttribute('open', '');
  await expect(page.locator('.hs-sc-mnote-prep')).toContainText('èmbrici');
  await page.waitForTimeout(1300);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano C');
  await expect(page.locator('#hsPrep')).not.toHaveAttribute('open', '');
  await expect(page.locator('#hsPrep summary')).toContainText('2 appunti');
  await expect(page.locator('.hs-sc-mnote-prep')).toContainText('pax intràntibus');
  await page.waitForTimeout(1300);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano D');
  await page.waitForTimeout(1300);
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await expect(page.locator('.modal.open')).toHaveCount(0);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('Sessione conclusa');
  // Nessun avviso nuovo durante la sessione (gli appunti da verificare non interrompono).
  expect(await notices.filter({ hasText: /appunt|verific/i }).count()).toBe(0);
  expect(await notices.count()).toBeLessThanOrEqual(before + 1);
  const s = await studioState(page);
  expect(s.project.takes.length).toBe(3);
  // A sessione conclusa «Prima di leggere» torna come l'avevi lasciata (aperta).
  await expect(page.locator('#hsPrep')).toHaveAttribute('open', '');
  expect(t.errors).toEqual([]);
});
