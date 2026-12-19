// Segni della Partitura sul foglio: nessun marcatore, pulsante o segno del
// margine copre le parole (punti, pause, note, enfasi, forbici, divisione),
// con caratteri, dimensioni del testo, zoom e larghezze diverse. Le parole si
// misurano nel browser (rettangoli di ogni parola); il testo non cambia.
import { test, expect } from '@playwright/test';
import { editor } from './helpers.mjs';
import { annota, clickAfter, B } from './cupolotta.mjs';

test.describe.configure({ timeout: 120_000 });

/** Elementi del margine che si sovrappongono a una parola del foglio. */
const overlaps = page => page.evaluate(() => {
  const ed = document.querySelector('.paper-editor-input');
  const words = [];
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode, re = /\S+/g;
    let m;
    while ((m = re.exec(n.data))) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      for (const b of r.getClientRects()) if (b.width > 0) words.push({ t: m[0], l: b.left, r: b.right, top: b.top, b: b.bottom });
    }
  }
  // Ciò che sta sopra o accanto al testo (le sottolineature e le velature sono fatte per stare sotto le parole).
  const sel = '.hs-mpoint-icon, .hs-mbreath, .hs-mspan-icon, .hs-mmark, .hs-mgroup, .hs-mstart, .hs-msplit-icon, .hs-msugg, .hs-mcard, .hs-mtip';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    for (const x of words) {
      const ix = Math.min(b.right, x.r) - Math.max(b.left, x.l), iy = Math.min(b.bottom, x.b) - Math.max(b.top, x.top);
      if (ix > 0.5 && iy > 0.5) { out.push(`${el.className} su «${x.t}» (${ix.toFixed(1)}×${iy.toFixed(1)})`); break; }
    }
  }
  return out;
});

async function setFont(page, { size, family }) {
  await page.evaluate(({ size, family }) => {
    if (size) { const s = document.querySelector('#fontSizeSlider'); s.value = String(size); s.dispatchEvent(new Event('input', { bubbles: true })); }
    if (family) { const f = document.querySelector('#fontSelectS'); f.value = family; f.dispatchEvent(new Event('change', { bubbles: true })); }
  }, { size, family });
  await page.waitForTimeout(500);
}

for (const vp of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }]) {
  test(`segni sul foglio a ${vp.width}×${vp.height}: nessuno copre le parole (caratteri, dimensioni, forbici, divisione)`, async ({ page }) => {
    await page.setViewportSize(vp);
    await annota(page);
    const html = await editor(page).innerHTML();
    const fonts = await page.locator('#fontSelectS option').evaluateAll(os => os.map(o => o.value));
    for (const conf of [{}, { size: 12 }, { size: 32 }, { size: 18, family: fonts.find(f => /Courier/i.test(f)) }, { family: fonts.find(f => /Inter|sans/i.test(f)) }]) {
      if (Object.keys(conf).length) await setFont(page, conf);
      // Cursore in un punto del brano B: compaiono anche le forbici.
      await clickAfter(page, 'Mi hanno costruita');
      await expect(page.locator('#hsCutMargin')).toBeVisible();
      expect(await overlaps(page), JSON.stringify(conf)).toEqual([]);
      // Durante la divisione: segno, forbici e suggerimenti.
      await page.locator('#hsCutMargin').click();
      await expect(page.locator('#hsSplitMark')).toBeVisible();
      expect(await overlaps(page), 'divisione ' + JSON.stringify(conf)).toEqual([]);
      await page.keyboard.press('Escape');
      // Passando su un segno: il dettaglio compare fuori dal testo.
      const mark = page.locator('.hs-mmark[data-cue]').first();
      await mark.hover();
      await expect(page.locator('.hs-mtip')).toBeVisible();
      expect(await overlaps(page), 'dettaglio ' + JSON.stringify(conf)).toEqual([]);
      await page.mouse.move(5, 5);
    }
    // Zoom del browser al 125% e al 150%: la finestra misura meno pixel CSS (come con Ctrl +).
    for (const z of [1.25, 1.5]) {
      await page.setViewportSize({ width: Math.round(vp.width / z), height: Math.round(vp.height / z) });
      await page.waitForTimeout(400);
      await clickAfter(page, 'Mi hanno costruita');
      expect(await overlaps(page), 'zoom ' + z).toEqual([]);
    }
    await page.setViewportSize(vp);
    // Il contenuto del documento non è cambiato.
    expect(await editor(page).innerHTML()).toBe(html);
  });
}

test('i segni restano selezionabili e collegati alla Partitura; il clic sul testo arriva al testo', async ({ page }) => {
  await annota(page);
  // Clic su un segno: si apre l'indicazione nel pannello.
  const mark = page.locator('.hs-mmark[data-cue]').first();
  const id = await mark.getAttribute('data-cue');
  await mark.click();
  await expect(page.locator(`.hs-cue-form`)).toBeVisible();
  await page.keyboard.press('Escape');
  // Da tastiera: il segno ha un nome accessibile e il dettaglio compare al focus.
  await expect(page.locator(`.hs-mmark[data-cue="${id}"]`)).toHaveAttribute('aria-label', /.+/);
  await page.locator(`.hs-mmark[data-cue="${id}"]`).focus();
  await expect(page.locator('.hs-mtip')).toBeVisible();
  // Forbici: nome accessibile, e un clic nella parola accanto arriva al testo.
  await clickAfter(page, 'Mi hanno costruita');
  const cut = page.locator('#hsCutMargin');
  await expect(cut).toHaveAttribute('aria-label', 'Dividi il brano');
  await expect(cut).toHaveAttribute('title', /Dividi il brano/);
  const box = await cut.boundingBox();
  expect(box.width).toBeLessThanOrEqual(24);
  expect(box.width).toBeGreaterThanOrEqual(18); // area cliccabile adeguata
  await clickAfter(page, 'Io sono');
  const sel = await page.evaluate(() => getSelection().anchorNode && getSelection().anchorNode.parentElement.closest('.paper-editor-input') !== null);
  expect(sel).toBe(true);
  void B;
});
