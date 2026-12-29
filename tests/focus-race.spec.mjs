// Condizione di concorrenza individuata nell'iterazione 2: il core porta il
// fuoco sul foglio con dei timer (700 ms dopo l'avvio, 100 ms dopo un cambio
// di documento). Se in quel momento si sta scrivendo nel titolo, le lettere
// finivano nel documento. Causa del test intermittente sull'aggiornamento.
import { test, expect } from '@playwright/test';
import { gates, hold, release, held } from './gates.mjs';

test('scrivere nel titolo subito dopo l\'avvio non sposta il testo nel foglio', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await page.locator('#hswTitle').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Titolo scritto in fretta', { delay: 45 }); // ~1,1 s: attraversa il timer dei 700 ms
  await expect(page.locator('#hswTitle')).toHaveValue('Titolo scritto in fretta');
  await expect(page.locator('.paper-editor-input')).not.toContainText('fretta');
});

// Lo stesso con una finestra, un menu o le Impostazioni aperti intanto (29/12/2026): il fuoco vi era appena entrato, e tornava al foglio.
// Il cursore lo trattiene il test (gates.mjs), e lo lascia andare quando il fuoco è già lì.
for (const [name, sel, item] of [['la Guida', '#helpModal', '#hswMenuHelp'], ['le Impostazioni', '#settingsPanel', '#hswMenuSettings'], ['il menu', '#hswMenu']]) {
  test(`aprendo ${name} subito dopo l'avvio, o dopo aver cambiato documento, il fuoco resta lì`, async ({ page }) => {
    const inside = () => expect(page.locator(`${sel} :focus`)).toHaveCount(1);
    const open = async () => {
      await page.locator('#hswMenuBtn').focus();
      await page.keyboard.press('Enter');
      if (item) { await page.locator(item).focus(); await page.keyboard.press('Enter'); }
      await inside();
      expect(await held(page, 'focus')).toBeGreaterThan(0);
      await release(page, 'focus');
      await inside();
    };
    await gates(page);
    await page.goto('./LICENSE.txt'); // stessa origine: si trattiene già dall'avvio
    await hold(page, 'focus');
    await page.goto('./');
    await expect(page.locator('.app-container.visible')).toBeVisible();
    await open();
    await page.keyboard.press('Escape');

    await page.locator('#hswBrand').click();
    await hold(page, 'focus');
    await page.locator('#newDocSidebarBtn').click();
    await open();
    if (sel !== '#settingsPanel') return;
    // Le Impostazioni restano accanto al foglio: un documento nuovo, creato da lì, si comincia a scrivere.
    await page.keyboard.press('Control+n');
    await expect(page.locator('.paper-editor-input')).toBeFocused();
  });
}

test('dopo «Nuovo» il fuoco va comunque al foglio', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await page.waitForTimeout(800);
  await page.locator('#hswBrand').click();
  await page.locator('#newDocSidebarBtn').click();
  await expect(page.locator('.paper-editor-input')).toBeFocused();
});
