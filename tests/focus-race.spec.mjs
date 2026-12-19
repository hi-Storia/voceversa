// Condizione di concorrenza individuata nell'iterazione 2: il core porta il
// fuoco sul foglio con dei timer (700 ms dopo l'avvio, 100 ms dopo un cambio
// di documento). Se in quel momento si sta scrivendo nel titolo, le lettere
// finivano nel documento. Causa del test intermittente sull'aggiornamento.
import { test, expect } from '@playwright/test';

test('scrivere nel titolo subito dopo l\'avvio non sposta il testo nel foglio', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await page.locator('#hswTitle').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Titolo scritto in fretta', { delay: 45 }); // ~1,1 s: attraversa il timer dei 700 ms
  await expect(page.locator('#hswTitle')).toHaveValue('Titolo scritto in fretta');
  await expect(page.locator('.paper-editor-input')).not.toContainText('fretta');
});

test('dopo «Nuovo» il fuoco va comunque al foglio', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.app-container.visible')).toBeVisible();
  await page.waitForTimeout(800);
  await page.locator('#hswBrand').click();
  await page.locator('#newDocSidebarBtn').click();
  await expect(page.locator('.paper-editor-input')).toBeFocused();
});
