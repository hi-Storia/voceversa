// Verifiche di impaginazione alle risoluzioni dei notebook scolastici e su
// smartphone (solo progetto "dist"). Gli screenshot comparativi per la
// documentazione si generano con: npm run screenshots
import { test, expect, devices } from '@playwright/test';
import { openApp, editor, newDoc } from './helpers.mjs';

const SIZES = [
  { name: '1920x1080', viewport: { width: 1920, height: 1080 } },
  { name: '1366x768', viewport: { width: 1366, height: 768 } },
  { name: '1024x600', viewport: { width: 1024, height: 600 } },
  { name: '768x1024', viewport: { width: 768, height: 1024 } }
];

async function inViewport(page, sel) {
  const box = await page.locator(sel).boundingBox();
  const vp = page.viewportSize();
  return !!box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width + 1 && box.y + box.height <= vp.height + 1;
}

async function checkLayout(page, { mobile = false } = {}) {
  // Nessuno scorrimento orizzontale della pagina.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Il foglio e il titolo non escono dallo schermo (anche se il contenitore li ritaglia).
  for (const sel of ['.paper-wrapper', '.paper-page', '.hsw-docbar']) {
    const r = await page.locator(sel).boundingBox();
    expect(r.x, sel).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width, sel).toBeLessThanOrEqual(page.viewportSize().width + 1);
  }
  // Pulsanti della barra superiore senza sovrapposizioni.
  // (su schermi stretti la barra ha due righe: si confrontano i pulsanti che si sovrappongono in verticale)
  const boxes = await page.locator('.top-bar button:visible').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return [b.id || b.dataset.view, r.left, r.right, r.top, r.bottom]; }).filter(x => x[2] - x[1] > 0));
  for (const a of boxes) for (const b of boxes) if (a !== b && a[3] < b[4] - 1 && b[3] < a[4] - 1) expect(a[2] <= b[1] + 1 || b[2] <= a[1] + 1, `${a[0]} / ${b[0]}`).toBe(true);
  // Le azioni principali sono visibili e cliccabili.
  for (const sel of ['#hswBrand', '#hswDocSel', '#hswOpenBtn', '#hswExportBtn', '#hswMenuBtn', '#hswPrivacyBtn', '#saveStatus', '#hsNav']) {
    expect(await inViewport(page, sel), sel).toBe(true);
  }
  // Ambienti con le etichette, entro la barra; il titolo del documento non vi scorre dietro.
  const vw = page.viewportSize().width;
  for (const v of ['scrittura', 'registrazione', 'montaggio']) await expect(page.locator(`#hsNav [data-view=${v}] span`)).toBeVisible();
  const sel = await page.locator('#hswDocSel').boundingBox(), nav = await page.locator('#hsNav').boundingBox();
  if (vw > 760) expect(sel.x + sel.width).toBeLessThanOrEqual(nav.x + 1);
  else expect(nav.y).toBeGreaterThanOrEqual(sel.y + sel.height - 1); // su due righe
  expect(await page.locator('#hswDocSelLabel').evaluate(e => e.scrollWidth >= e.clientWidth)).toBe(true);
  for (const id of ['#hswOpenBtn', '#hswExportBtn', '#hswMenuBtn']) expect(await page.locator(id).getAttribute('aria-label'), id).toBeTruthy();
  await expect(page.locator('#formatToolbar')).toBeVisible();
  for (const sel of ['#fmtBold', '#fmtItalic', '#fmtH2']) expect(await inViewport(page, sel), sel).toBe(true);
  // Foglio leggibile: abbastanza largo e visibile sotto le barre.
  const paper = await page.locator('.paper-page').boundingBox();
  const vp = page.viewportSize();
  expect(paper.width).toBeGreaterThanOrEqual(mobile ? vp.width - 40 : Math.min(700, vp.width - 120));
  const top = await page.locator('.paper-page-content').boundingBox();
  expect(top.y).toBeLessThan(vp.height * (mobile ? 0.5 : 0.45));
  // Le barre non si sovrappongono.
  const bar = await page.locator('.top-bar').boundingBox();
  const tb = await page.locator('#formatToolbar').boundingBox();
  expect(tb.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  // Si scrive davvero.
  await newDoc(page);
  await page.keyboard.type('Prova di scrittura');
  await expect(editor(page)).toHaveText('Prova di scrittura');
}

for (const s of SIZES) {
  test.describe(`Schermo ${s.name}`, () => {
    test.use({ viewport: s.viewport });
    test('impaginazione', async ({ page }) => {
      await openApp(page);
      await checkLayout(page);
    });
    test('pannelli e finestre entrano nello schermo', async ({ page }) => {
      await openApp(page);
      for (const [btn, pop] of [['#hswExportBtn', '#hswExportMenu'], ['#hswMenuBtn', '#hswMenu'], ['#hswDocSel', '#hswDocMenu']]) {
        await page.locator(btn).click();
        const box = await page.locator(pop).boundingBox();
        expect(box.y, pop).toBeGreaterThanOrEqual(0);
        expect(box.x, pop).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, pop).toBeLessThanOrEqual(s.viewport.width + 1);
        expect(box.y + box.height, pop).toBeLessThanOrEqual(s.viewport.height + 1); // eventualmente scorre al suo interno
        await page.keyboard.press('Escape');
      }
      await page.locator('#hswPrivacyBtn').click();
      const priv = await page.locator('#hswPrivacyModal .modal-content').boundingBox();
      expect(priv.y + Math.min(priv.height, s.viewport.height)).toBeLessThanOrEqual(s.viewport.height + 1);
      await expect(page.locator('#hswClearBtn')).toBeInViewport();
    });
  });
}

test.describe('Smartphone', () => {
  const { defaultBrowserType, ...pixel } = devices['Pixel 7'];
  test.use(pixel);
  test('impaginazione e formattazione disponibili', async ({ page }) => {
    await openApp(page);
    await checkLayout(page, { mobile: true });
    // L'elenco dei documenti è raggiungibile.
    await page.locator('#hswBrand').click();
    await expect(page.locator('#panelLeftCollapse')).not.toHaveClass(/collapsed/);
    await expect(page.locator('#newDocSidebarBtn')).toBeInViewport();
  });
});
