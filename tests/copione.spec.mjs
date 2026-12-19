// Copione di Registrazione: grammatica unica degli effetti (marcatore nel
// testo, descrizione nella regia sonora), note interpretative a margine,
// pause e respiri, enfasi, legenda pertinente. Interazioni reali sul foglio.
import { test, expect } from '@playwright/test';
import { exportAs, track } from './helpers.mjs';
import { view, studioState } from './studio-helpers.mjs';
import { cupolotta, addCue, form, save, pick, clickAfter, annota, B } from './cupolotta.mjs';

test('copione: effetti numerati inizio/punto/fine, regia sonora, note a margine, legenda pertinente, esportazioni intatte', async ({ page }) => {
  const t = track(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  const exports = {};
  await cupolotta(page);
  for (const k of ['exportMdBtn', 'exportTxtBtn', 'exportHtmlBtn']) exports[k] = (await exportAs(page, k)).buffer.toString('utf8');
  await annota(page, false);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(B).click();
  const reading = page.locator('.hs-reading');
  // Posizione reale del brano.
  await expect(reading.locator('.hsw-kicker')).toHaveText('Brano B (2 di 7)');
  // Indicazione generale sopra il testo.
  await expect(reading.locator('.hs-direction')).toContainText('Lento e tranquillo, con orgoglio');
  // Effetti: nel testo solo marcatori numerati nell'ordine di lettura (inizio, punti, fine).
  const text = reading.locator('.hs-reading-text');
  await expect(text.locator('.hs-sc-fx')).toHaveText(['1', '2//', '3', '4']);
  const script = (await text.innerText()).replace(/\s+/g, ' ');
  expect(script).not.toContain('Campane lontane');
  expect(script).not.toContain('Un colpo di vento');
  // Il marcatore 2 (lascia spazio) dopo «chiesa.», il 3 prima di «mattone dopo mattone».
  expect(script).toMatch(/chiesa\.\s*2\s*\/\//);
  expect(script).toMatch(/3\s*2mattone dopo mattone/) // effetto 3, poi la nota 2 che comincia lì;
  // Regia sonora: stesso numero, descrizione completa e rapporto con la voce.
  const regia = reading.locator('.hs-regia');
  await expect(regia.locator('li.hs-regia-fx')).toHaveCount(4);
  await expect(regia.locator('li[data-fx="1"]')).toContainText('all\'inizio');
  await expect(regia.locator('li[data-fx="1"]')).toContainText('Campane lontane');
  await expect(regia.locator('li[data-fx="2"]')).toContainText('Un colpo di vento sulla cupola');
  await expect(regia.locator('li[data-fx="2"]')).toContainText(/fermati/i);
  await expect(regia.locator('li[data-fx="3"]')).toContainText(/accompagna/i);
  await expect(regia.locator('li[data-fx="4"]')).toContainText('alla fine');
  await expect(regia.locator('li.hs-regia-amb')).toContainText('Vento in cima alla torre');
  await expect(regia).not.toContainText('suono da scegliere'); // i materiali mancanti non pesano su chi legge
  // Note locali: numero nel testo, nota sul margine destro, allineata e senza sovrapposizioni.
  await expect(text.locator('.hs-sc-mnote')).toHaveCount(3);
  await expect(text.locator('.hs-sc-mnote[data-note="1"]')).toContainText('Più piano, come un ricordo');
  await expect(text.locator('.hs-sc-mnote[data-note="2"]')).toContainText('Scandito');
  await expect(text.locator('.hs-sc-mnote[data-note="3"]')).toContainText('calda');
  await expect(text).toHaveClass(/hs-margin-on/);
  const geo = await text.evaluate(el => {
    const r = el.getBoundingClientRect();
    const ps = [...el.querySelectorAll('p')].map(p => p.getBoundingClientRect());
    const notes = [...el.querySelectorAll('.hs-sc-mnote')].map(n => {
      const b = n.getBoundingClientRect();
      const ref = el.querySelector(`p .hs-sc-ref[data-note="${n.dataset.note}"]`).getBoundingClientRect();
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, refTop: ref.top };
    });
    return { right: r.right, textRight: Math.max(...ps.map(p => p.right)), notes, scroll: el.scrollWidth - el.clientWidth };
  });
  for (const n of geo.notes) expect(n.left).toBeGreaterThanOrEqual(geo.textRight - 1); // a destra del testo
  expect(Math.abs(geo.notes[0].top - geo.notes[0].refTop)).toBeLessThan(12); // allineata al passaggio
  for (let i = 1; i < geo.notes.length; i++) expect(geo.notes[i].top).toBeGreaterThanOrEqual(geo.notes[i - 1].bottom); // nessuna sovrapposizione
  expect(geo.scroll).toBeLessThanOrEqual(0);
  // Enfasi: sottolineatura spessa, diversa da quella tipografica anche senza colore.
  const emph = await text.locator('.hs-sc-emph').evaluate(e => { const s = getComputedStyle(e); return { line: s.textDecorationLine, style: s.textDecorationStyle, thick: parseFloat(s.textDecorationThickness), font: parseFloat(s.fontSize) }; });
  expect(emph.line).toContain('underline');
  expect(emph.thick / emph.font).toBeGreaterThan(0.12);
  // Respiro: segno «/» nel testo.
  await expect(text.locator('.hs-sc-breath')).toHaveText(['/']);
  // Legenda: solo i segni presenti, separata dalla regia.
  const legend = reading.locator('.hs-script-legend');
  await expect(legend).toContainText('respiro');
  await expect(legend).toContainText('enfasi');
  await expect(legend).toContainText('nota per la lettura');
  await expect(legend).toContainText('fermati');
  await expect(legend).not.toContainText('pausa espressiva');
  // Passando sulla nota si evidenzia il passaggio.
  await text.locator('.hs-sc-mnote[data-note="2"]').hover();
  await expect(text.locator('.hs-sc-note.hs-sc-hi')).toContainText('mattone');
  // I segni interpretativi non entrano nel testo autoriale.
  await view(page, 'scrittura');
  for (const k of Object.keys(exports)) expect((await exportAs(page, k)).buffer.toString('utf8'), k).toBe(exports[k]);
  expect(t.errors).toEqual([]);
  expect(t.external).toEqual([]);
});

for (const vp of [{ width: 1366, height: 768, margin: true }, { width: 1024, height: 600, margin: false }]) {
  test(`copione a ${vp.width}×${vp.height}: note ${vp.margin ? 'a margine' : 'sotto il paragrafo'}, nessuno scorrimento orizzontale, ridimensionamento`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await annota(page);
    await view(page, 'registrazione');
    await page.locator('.hs-rec-item').nth(B).click();
    const text = page.locator('.hs-reading-text');
    await expect(text.locator('.hs-sc-mnote')).toHaveCount(3);
    if (vp.margin) await expect(text).toHaveClass(/hs-margin-on/);
    else await expect(text).not.toHaveClass(/hs-margin-on/);
    const g = await text.evaluate(el => ({ over: el.scrollWidth - el.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      boxes: [...el.querySelectorAll('.hs-sc-mnote, p')].map(n => n.getBoundingClientRect()).map(b => [b.top, b.bottom, b.left, b.right]) }));
    expect(g.over).toBeLessThanOrEqual(0);
    expect(g.page).toBeLessThanOrEqual(0);
    // Le note non coprono il testo.
    const notes = await text.locator('.hs-sc-mnote').evaluateAll(ns => ns.map(n => n.getBoundingClientRect()).map(b => ({ t: b.top, b: b.bottom, l: b.left, r: b.right })));
    const ps = await text.locator('p').evaluateAll(ns => ns.map(n => n.getBoundingClientRect()).map(b => ({ t: b.top, b: b.bottom, l: b.left, r: b.right })));
    for (const n of notes) for (const p of ps) {
      const overlap = n.l < p.r - 1 && p.l < n.r - 1 && n.t < p.b - 1 && p.t < n.b - 1;
      expect(overlap).toBe(false);
    }
    // Ridimensionamento: le note passano da un modo all'altro senza ricaricare.
    await page.setViewportSize({ width: vp.margin ? 1024 : 1600, height: vp.height });
    await page.waitForTimeout(300);
    if (vp.margin) await expect(text).not.toHaveClass(/hs-margin-on/);
    else await expect(text).toHaveClass(/hs-margin-on/);
  });
}

test('pause e respiri: nessuna descrizione per i nuovi, quella dei progetti precedenti resta come nota senza doppioni', async ({ page }) => {
  await cupolotta(page);
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('respiro');
  await expect(form(page).locator('input[name=note]')).toHaveCount(0);
  await form(page).locator('input[name=hs-level][value=espressiva]').check();
  await pick(page, () => clickAfter(page, 'in cima alla chiesa.'));
  await save(page);
  let s = await studioState(page);
  const r = s.project.cues.find(c => c.type === 'respiro');
  expect(r.note || '').toBe('');
  // Progetto precedente: un respiro con descrizione.
  await page.evaluate(id => { const api = window.HSW.studioApi; api.state.project.cues.find(c => c.id === id).note = 'Respira e sorridi'; api.persist(); api.refresh(); }, r.id);
  await page.locator('.hs-cue-respiro button[title=Modifica]').click();
  await expect(form(page).locator('input[name=note]')).toHaveValue('Respira e sorridi');
  await expect(form(page).getByText('Nota interpretativa')).toBeVisible();
  await form(page).getByRole('button', { name: 'Annulla', exact: true }).click();
  s = await studioState(page);
  expect(s.project.cues.find(c => c.id === r.id)).toMatchObject({ type: 'respiro', level: 'espressiva', note: 'Respira e sorridi' });
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').nth(B).click();
  const text = page.locator('.hs-reading-text');
  await expect(text.locator('.hs-sc-breath')).toHaveText(['//']);
  // La descrizione è una nota numerata accanto al segno, una sola volta.
  await expect(text.locator('.hs-sc-mnote')).toHaveCount(1);
  await expect(text.locator('.hs-sc-mnote')).toContainText('Respira e sorridi');
  expect(((await page.locator('.hs-reading').innerText()).match(/Respira e sorridi/g) || []).length).toBe(1);
});
