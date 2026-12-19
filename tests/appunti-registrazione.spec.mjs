// Appunti in Registrazione: «Prima di leggere» (appunti sul testo del brano,
// con risposta e fonte; quelli da verificare segnati, senza bloccare nulla),
// promemoria per la lettura a margine del copione (anche in Concentrazione,
// mai fra le parole), appunto a cavallo di due brani, partitura stampabile.
// A 1366×768, 1024×600 e 1920×1080.
import { test, expect } from '@playwright/test';
import { track } from './helpers.mjs';
import { view, exportMenu } from './studio-helpers.mjs';
import { torre, appuntiTorre } from './appunti-doc.mjs';

test.describe.configure({ timeout: 120_000 });

const kicker = page => page.locator('.hs-reading .hsw-kicker');
const goLetter = (page, l) => page.locator('.hs-rec-item').filter({ has: page.locator('.hs-letter', { hasText: new RegExp(`^${l}$`) }) }).click();

/** Torre con quattro appunti e un brano per paragrafo (A è il titolo). */
async function setup(page) {
  await torre(page);
  await appuntiTorre(page);
  await page.locator('#hsTabPartitura').click();
  await page.locator('#hsMarkAllBtn').click();
  await expect(page.locator('.hs-brano')).toHaveCount(5);
  await view(page, 'registrazione');
}
/** Note a margine sulle parole del copione o fra loro; parole dei promemoria fra quelle da leggere. */
const scriptCheck = page => page.evaluate(() => {
  const body = document.querySelector('.hs-reading .hs-script');
  const words = [];
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode;
    if (n.parentElement.closest('.hs-sc-mnote')) continue;
    const re = /\S+/g; let m;
    while ((m = re.exec(n.data))) { const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); for (const b of r.getClientRects()) if (b.width > 0) words.push({ t: m[0], b }); }
  }
  const notes = [...body.querySelectorAll('.hs-sc-mnote')].map(n => n.getBoundingClientRect());
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
  const over = [];
  notes.forEach((n, i) => { for (const x of words) if (hit(n, x.b)) { over.push(`nota ${i + 1} su «${x.t}»`); break; } notes.forEach((o, j) => { if (j > i && hit(n, o)) over.push(`nota ${i + 1} su nota ${j + 1}`); }); });
  return { over, read: words.map(x => x.t).join(' '), margin: body.classList.contains('hs-margin-on') };
});

for (const vp of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }, { width: 1920, height: 1080 }]) {
  test(`a ${vp.width}×${vp.height}: «Prima di leggere», promemoria a margine, concentrazione`, async ({ page }) => {
    const t = track(page);
    await page.setViewportSize(vp);
    await setup(page);
    // Brano B (primo paragrafo): la data da verificare e «embrici».
    await goLetter(page, 'B');
    await expect(kicker(page)).toContainText('Brano B');
    const prep = page.locator('#hsPrep');
    await expect(prep).toHaveAttribute('open', '');
    await expect(prep.locator('summary')).toContainText('Prima di leggere');
    await expect(prep.locator('summary')).toContainText('2 appunti');
    await expect(prep.locator('summary')).toContainText('1 da verificare');
    await expect(prep.locator('.hs-prep-item')).toHaveCount(2);
    await expect(prep.locator('.hs-prep-verificare')).toContainText('«nel 1287»');
    await expect(prep.locator('.hs-prep-verificare')).toContainText('Da verificare');
    await expect(prep.locator('.hs-prep-verificare')).toContainText('Una guida del 1980 dice 1290');
    const emb = prep.locator('.hs-prep-verificato');
    await expect(emb).toContainText('«embrici»');
    await expect(emb.locator('.hs-prep-a')).toContainText('Tegole piane');
    await expect(emb.locator('.hs-prep-src')).toContainText('Vocabolario della lingua italiana');
    // Il registratore resta pronto: gli appunti da verificare non bloccano nulla.
    await expect(page.locator('#hsRecBtn')).toBeEnabled();
    // Nel copione solo il promemoria, a margine, con una lettera (le note interpretative hanno un numero).
    await expect(page.locator('.hs-sc-mnote-prep')).toHaveCount(1);
    await expect(page.locator('.hs-sc-mnote-prep')).toContainText('èmbrici: accento sulla prima');
    await expect(page.locator('.hs-reading-text .hs-sc-prep')).toHaveText(['embrici']);
    await expect(page.locator('.hs-reading-text .hs-sc-anchor:has(.hs-sc-prep) > .hs-sc-pref')).toHaveText('a');
    await expect(page.locator('.hs-script-legend')).toContainText('promemoria dagli Appunti');
    let c = await scriptCheck(page);
    expect(c.over).toEqual([]);
    expect(c.read).not.toContain('accento');
    expect(c.read).not.toContain('Tegole');
    // Concentrazione: niente «Prima di leggere», il promemoria resta.
    await page.locator('#hsFocusBtn').click();
    await expect(page.locator('.hs-rec-layout')).toHaveClass(/hs-focus/);
    await expect(prep).toHaveCount(0);
    await expect(page.locator('.hs-sc-mnote-prep')).toContainText('èmbrici');
    c = await scriptCheck(page);
    expect(c.over).toEqual([]);
    await page.locator('#hsFocusBtn').click();
    // Brano C: il latino e l'inizio dell'appunto che prosegue nel brano D.
    await goLetter(page, 'C');
    await expect(prep.locator('.hs-prep-item')).toHaveCount(2);
    await expect(prep).toContainText('«Pax intrantibus»');
    await expect(prep).toContainText('prosegue in un altro brano');
    await expect(page.locator('.hs-sc-mnote-prep')).toContainText('pax intràntibus');
    await goLetter(page, 'D');
    await expect(prep.locator('.hs-prep-item')).toHaveCount(1);
    await expect(prep).toContainText('Chiedere in parrocchia');
    await expect(page.locator('.hs-sc-mnote-prep')).toHaveCount(0); // quell'appunto non ha promemoria
    // Brano E: nessun appunto, nessuna sezione.
    await goLetter(page, 'E');
    await expect(prep).toHaveCount(0);
    // La sezione si richiude e resta richiusa.
    await goLetter(page, 'B');
    await prep.locator('summary').click();
    await expect(prep).not.toHaveAttribute('open', '');
    await page.waitForTimeout(300);
    await page.reload();
    await view(page, 'registrazione');
    await goLetter(page, 'B');
    await expect(page.locator('#hsPrep')).not.toHaveAttribute('open', '');
    await page.locator('#hsPrep summary').click();
    await expect(page.locator('#hsPrep')).toHaveAttribute('open', '');
    expect(t.errors).toEqual([]);
  });
}

test('partitura stampabile: promemoria distinguibili dal testo dell’autore', async ({ page }) => {
  await setup(page);
  await view(page, 'scrittura');
  await exportMenu(page, 'score');
  const frame = page.frameLocator('#hsPrintFrame');
  await expect(frame.locator('.legenda')).toContainText('promemoria per la lettura, dagli Appunti');
  await expect(frame.locator('.meta')).toContainText('i promemoria in verde vengono dagli Appunti');
  const b = frame.locator('section').nth(1);
  await expect(b.locator('.hs-sc-mnote-prep')).toContainText('èmbrici: accento sulla prima');
  await expect(b.locator('.hs-sc-prep')).toContainText('embrici');
  // Domande, risposte e fonti restano negli Appunti: la partitura porta solo i promemoria.
  await expect(frame.locator('body')).not.toContainText('Tegole piane');
  await expect(frame.locator('body')).not.toContainText('Archivio comunale');
  const style = await frame.locator('.hs-sc-mnote-prep').first().evaluate(e => getComputedStyle(e).borderLeftStyle);
  expect(style).toBe('dashed');
});
