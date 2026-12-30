// Ambiente Registrazione: zona di controllo sempre raggiungibile, elenco dei
// brani richiudibile, modalità Concentrazione, dimensione del copione (note a
// margine, pause, enfasi, marcatori), anteprima del brano successivo e
// «Da registrare». Sull'audioguida della Cupolotta (7 brani, annotata).
import { test, expect } from '@playwright/test';
import { editor } from './helpers.mjs';
import { view, importVoice } from './studio-helpers.mjs';
import { annota, B } from './cupolotta.mjs';

test.describe.configure({ timeout: 120_000 });

const kicker = page => page.locator('.hs-reading .hsw-kicker');
/** L'elemento è interamente nella finestra (senza scorrere) e nulla lo copre. */
const inView = (page, sel) => page.locator(sel).evaluate(el => {
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth)) return false;
  return [[0.5, 0.5], [0.15, 0.2], [0.85, 0.8]].every(([x, y]) => { const t = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y); return t === el || el.contains(t); });
});
const scrollRec = (page, where) => page.evaluate(w => { const v = document.querySelector('#hsRecord'); v.scrollTop = w === 'end' ? v.scrollHeight : w; }, where);

async function openB(page) {
  await annota(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(B).click();
  await expect(kicker(page)).toContainText('Brano B');
}

for (const vp of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }, { width: 1920, height: 1080 }]) {
  test(`a ${vp.width}×${vp.height}: controlli raggiungibili, elenco richiudibile, concentrazione reversibile`, async ({ page }) => {
    await page.setViewportSize(vp);
    await openB(page);
    // Registra, brano precedente e successivo: visibili senza scorrere, e anche in fondo.
    for (const pos of [0, 'end', 0]) {
      await scrollRec(page, pos);
      for (const sel of ['#hsRecBtn', '#hsPrevBrano', '#hsNextBrano', '#hsCountdown', '#hsConsecutive', '#hsImportBtn']) expect(await inView(page, sel), `${sel} (${pos})`).toBe(true);
    }
    // Elenco richiuso: resta una colonna di lettere; il brano non cambia; la scelta resta.
    await page.locator('#hsSideToggle').click();
    await expect(page.locator('.hs-rec-layout')).toHaveClass(/hs-side-closed/);
    await expect(page.locator('#hsSideToggle')).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.hs-rec-item')).toHaveCount(7);
    await expect(page.locator('.hs-rec-item-text').first()).toBeHidden();
    await expect(kicker(page)).toContainText('Brano B');
    await page.locator('.hs-rec-item').nth(3).click();
    await expect(kicker(page)).toContainText('Brano D');
    await page.locator('.hs-rec-item').nth(B).click();
    await page.reload();
    await view(page, 'registrazione');
    await expect(page.locator('.hs-rec-layout')).toHaveClass(/hs-side-closed/);
    await page.locator('.hs-rec-item').nth(B).click();
    await page.locator('#hsSideToggle').click();
    await expect(page.locator('.hs-rec-layout')).not.toHaveClass(/hs-side-closed/);
    // Concentrazione: copione al centro, elenco nascosto, niente impostazioni né take; posizione mantenuta.
    await scrollRec(page, 120);
    await page.locator('#hsFocusBtn').click();
    await expect(page.locator('.hs-rec-layout')).toHaveClass(/hs-focus/);
    await expect(page.locator('.hs-rec-side')).toBeHidden();
    for (const sel of ['#hsCountdown', '.hs-takes', '#hsImportBtn']) await expect(page.locator(sel)).toHaveCount(0);
    for (const sel of ['#hsMicMenu', '#hsOutMenu', '#hsTryVoice']) expect(await inView(page, sel), sel).toBe(true); // microfono e ascolto servono anche qui
    await expect(kicker(page)).toContainText('Brano B');
    // La posizione di lettura resta (fin dove la nuova impaginazione lo consente).
    const [top, max] = await page.evaluate(() => { const v = document.querySelector('#hsRecord'); return [v.scrollTop, v.scrollHeight - v.clientHeight]; });
    expect(top).toBe(Math.min(120, max));
    for (const sel of ['#hsRecBtn', '#hsPrevBrano', '#hsNextBrano', '.hs-meter', '#hsRecWhere']) expect(await inView(page, sel), sel).toBe(true);
    await expect(page.locator('#hsRecWhere')).toContainText('2/7');
    // Nella concentrazione si cambia brano; l'elenco si può aprire.
    await page.locator('#hsNextBrano').click();
    await expect(kicker(page)).toContainText('Brano C');
    await page.locator('#hsSideToggle').click();
    await expect(page.locator('.hs-rec-side')).toBeVisible();
    await page.locator('#hsSideToggle').click();
    await page.locator('#hsPrevBrano').click();
    // Esc: torna la vista di prima, con lo stesso brano e l'elenco come prima.
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Escape');
    await expect(page.locator('.hs-rec-layout')).not.toHaveClass(/hs-focus/);
    await expect(page.locator('.hs-rec-side')).toBeVisible();
    await expect(page.locator('#hsCountdown')).toHaveCount(1);
    await expect(kicker(page)).toContainText('Brano B');
    await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'registrazione');
  });
}

/** Note a margine sovrapposte a parole o fra loro; righe più lunghe; dimensione del testo. */
const measure = page => page.evaluate(() => {
  const body = document.querySelector('.hs-reading .hs-script');
  const words = [];
  const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode;
    if (n.parentElement.closest('.hs-sc-mnote')) continue;
    const re = /\S+/g; let m;
    while ((m = re.exec(n.data))) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      for (const b of r.getClientRects()) if (b.width > 0) words.push({ t: m[0], l: b.left, r: b.right, top: b.top, b: b.bottom });
    }
  }
  const notes = [...body.querySelectorAll('.hs-sc-mnote')].map(n => n.getBoundingClientRect());
  const hit = (a, x) => Math.min(a.right, x.r ?? x.right) - Math.max(a.left, x.l ?? x.left) > 0.5 && Math.min(a.bottom, x.b ?? x.bottom) - Math.max(a.top, x.top) > 0.5;
  const over = [];
  notes.forEach((n, i) => { for (const x of words) if (hit(n, x)) { over.push(`nota ${i + 1} su «${x.t}»`); break; } notes.forEach((o, j) => { if (j > i && hit(n, o)) over.push(`nota ${i + 1} su nota ${j + 1}`); }); });
  // Caratteri per riga del testo da leggere.
  let longest = 0;
  for (const p of body.querySelectorAll('p')) {
    const lines = new Map();
    const tw = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
      const n = tw.currentNode;
      for (let i = 0; i < n.data.length; i++) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const b = r.getClientRects()[0]; if (!b) continue;
        const k = Math.round(b.top / 4); lines.set(k, (lines.get(k) || 0) + 1);
      }
    }
    for (const c of lines.values()) longest = Math.max(longest, c);
  }
  const vis = sel => [...body.querySelectorAll(sel)].filter(e => e.getBoundingClientRect().width > 0).length;
  return { over, longest, size: parseFloat(getComputedStyle(body.querySelector('p')).fontSize), margin: body.classList.contains('hs-margin-on'), notes: notes.length, breath: vis('.hs-sc-breath'), emph: vis('.hs-sc-emph'), fx: vis('.hs-sc-fx'), ref: vis('.hs-sc-ref') };
});

for (const vp of [{ width: 1366, height: 768 }, { width: 1024, height: 600 }]) {
  test(`a ${vp.width}×${vp.height}: dimensione del copione, segni e note a margine leggibili a ogni misura`, async ({ page }) => {
    await page.setViewportSize(vp);
    await openB(page);
    const html = await editor(page).innerHTML();
    while (await page.locator('#hsTextSmaller').isEnabled()) await page.locator('#hsTextSmaller').click();
    const sizes = [];
    for (const focus of [false, true]) {
      if (focus) { await page.locator('#hsFocusBtn').click(); while (await page.locator('#hsTextSmaller').isEnabled()) await page.locator('#hsTextSmaller').click(); }
      for (;;) {
        await page.waitForTimeout(150);
        const m = await measure(page);
        const label = `${focus ? 'concentrazione ' : ''}${await page.locator('#hsTextSize').textContent()}`;
        sizes.push([label, m.size, m.longest, m.margin]);
        expect(m.over, label).toEqual([]);
        expect(m.longest, label).toBeLessThanOrEqual(82);
        expect(m.notes, label).toBe(3);
        expect(m.breath * m.emph * m.fx * m.ref, label).toBeGreaterThan(0);
        if (!(await page.locator('#hsTextLarger').isEnabled())) break;
        await page.locator('#hsTextLarger').click();
      }
    }
    test.info().annotations.push({ type: 'misure', description: JSON.stringify(sizes) });
    // Le misure crescono davvero, e la preferenza resta dopo il ricaricamento.
    const normal = sizes.filter(s => !s[0].startsWith('concentrazione')).map(s => s[1]);
    for (let i = 1; i < normal.length; i++) expect(normal[i]).toBeGreaterThan(normal[i - 1]);
    expect(normal.length).toBe(7);
    await page.reload();
    await view(page, 'registrazione');
    await expect(page.locator('#hsTextSize')).toHaveText('160%');
    await expect(page.locator('#hsTextLarger')).toBeDisabled();
    // Il documento non è cambiato.
    await view(page, 'scrittura');
    expect(await editor(page).innerHTML()).toBe(html);
  });
}

test('anteprima del brano successivo, «Da registrare», navigazione dal mouse', async ({ page }) => {
  await annota(page);
  await view(page, 'registrazione');
  await importVoice(page, 2, 440, 1.0, 'c.wav'); // brano C registrato
  await page.locator('.hs-rec-item').nth(B).click();
  await expect(page.locator('#hsUpNext')).toContainText('Poi · Brano C');
  await expect(page.locator('#hsUpNext')).toContainText('Vedi quella finestrella');
  // Il successivo (C) ha già una take: «Da registrare» porta al primo senza take dopo B.
  await expect(page.locator('#hsNextTodo')).toHaveText('Da registrare: D');
  await page.locator('#hsNextTodo').click();
  await expect(kicker(page)).toContainText('Brano D');
  await page.locator('#hsPrevBrano').click();
  await expect(kicker(page)).toContainText('Brano C');
  // Brano con una take: ascolto rapido; all'ultimo brano si va al montaggio.
  await expect(page.locator('#hsPlayLast')).toBeVisible();
  await page.locator('.hs-rec-item').nth(6).click();
  await expect(page.locator('#hsUpNext')).toContainText('Ultimo brano');
  await expect(page.locator('#hsNextBrano')).toHaveText('Vai al montaggio →');
  // Scorciatoie consultabili accanto ai controlli e nell'elenco.
  await expect(page.locator('#hsRecBtn .hs-kbd')).toHaveText('R');
  await page.locator('#hsKeysHelp summary').click();
  await expect(page.locator('.hs-keys-list')).toContainText('ferma e salva');
});
