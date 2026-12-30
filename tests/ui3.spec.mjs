// Iterazione 3: decisioni sui problemi aperti e comprensibilità dell'interfaccia.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, setContent, storedDocs } from './helpers.mjs';
import { enableStudio, openDemo, demoWithVoices, view, timeline, studioState, openBrano, externalEdit, applyForm } from './studio-helpers.mjs';

async function oneLineBrani(page, counts) {
  await newDoc(page);
  await enableStudio(page);
  await setContent(page, counts.map((_, i) => `<p>Riga ${i + 1}.</p>`).join(''));
  await page.locator('#hsMarkAllBtn').click();
  await page.evaluate(counts => {
    const S = window.HSW.studioApi.state, types = ['effetto', 'ambiente', 'pausa', 'interpretazione'];
    S.resolved.brani.forEach((b, i) => { for (let k = 0; k < counts[i]; k++) S.project.cues.push({ id: `cq${i}x${k}`, brano: b.id, type: types[k % 4], note: `Indicazione ${k + 1}`, position: k % 4 === 2 ? 'dopo' : 'inizio', duration: 1, span: 1, gain: 1 }); });
    window.HSW.studioApi.persist(); window.HSW.studioApi.refresh();
  }, counts);
}

test('margine: un elemento per brano, mai sovrapposti (1, 4, 8, 12 indicazioni su una riga)', async ({ page }) => {
  await openApp(page);
  await oneLineBrani(page, [1, 4, 8, 12]);
  const groups = page.locator('.hs-mgroup');
  await expect(groups).toHaveCount(4);
  const boxes = await groups.evaluateAll(ns => ns.map(n => n.getBoundingClientRect()).map(r => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right })));
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].top).toBeGreaterThanOrEqual(boxes[i - 1].bottom);
  const textLeft = await page.locator('.paper-page-content p').first().evaluate(p => p.getBoundingClientRect().left);
  for (const b of boxes) expect(b.right).toBeLessThanOrEqual(textLeft + 1); // non coprono il testo
  await expect(groups.nth(3)).toHaveAttribute('aria-label', /3 effetto, 3 ambiente, 3 interpretazione, 3 pausa nel montaggio/);
  await expect(groups.nth(3).locator('.hs-mg-count')).toHaveText('12');
  // Clic: il brano è scelto anche nel pannello, che ne mostra le indicazioni.
  await groups.nth(2).click();
  await expect(groups.nth(2)).toHaveClass(/selected/);
  await expect(page.locator('.hs-brano.selected .hs-cue')).toHaveCount(8);
  await page.locator('.hs-brano.selected [data-add-cue]').click();
  await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
  await page.locator('.hs-cue-form input[name=note]').fill('Nuova dal margine');
  await page.locator('.hs-cue-form button[type=submit]').click();
  await expect(groups.nth(2).locator('.hs-mg-count')).toHaveText('9');
  // Il margine resta fuori dal testo.
  expect(await page.locator('.paper-editor-input').innerHTML()).not.toMatch(/hs-mgroup|Nuova dal margine/);
});

test('elenco a 1024 px: le indicazioni usano la larghezza del pannello', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await openApp(page);
  await oneLineBrani(page, [3]);
  await openBrano(page, 0);
  const body = page.locator('.hs-cue .hs-cue-body').first();
  const row = page.locator('.hs-cue').first();
  const [bw, rw] = [await body.evaluate(n => n.getBoundingClientRect().width), await row.evaluate(n => n.getBoundingClientRect().width)];
  expect(bw / rw).toBeGreaterThan(0.8);
  // Modifica ed elimina sono sempre visibili e raggiungibili con la tastiera.
  const mini = row.locator('.hs-mini').first();
  await mini.focus();
  await expect(mini).toBeFocused();
  await expect(mini).toHaveCSS('opacity', '1');
});

test('selettore del documento: in ogni ambiente, da tastiera, con molti documenti e titoli lunghi', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await openApp(page);
  await openDemo(page);
  await view(page, 'montaggio');
  await expect(page.locator('.doc-tabs-container')).toBeHidden();
  await expect(page.locator('#hswDocSelLabel')).toHaveText('Una mattina in piazza (esempio)');
  await page.locator('#hswDocSel').click();
  const items = page.locator('#hswDocMenu [data-doc]');
  await expect(items).toHaveCount(2);
  await expect(page.locator('#hswDocMenu [aria-checked=true]')).toContainText('Una mattina');
  await expect(page.locator('#hswDocMenu [aria-checked=true]')).toBeFocused();
  await page.keyboard.press('ArrowDown'); // i documenti più recenti sono in alto
  await expect(page.locator('#hswDocMenu [data-doc]:focus')).toContainText('Benvenuto');
  await page.keyboard.press('Enter');
  await expect(page.locator('#hswDocMenu')).toHaveCount(0);
  await expect(page.locator('#hswTitle')).toHaveValue('Benvenuto in VoceVersa');
  await expect(page.locator('#hswDocSelLabel')).toHaveText('Benvenuto in VoceVersa');
  await expect(page.locator('#hsNav [data-view=montaggio]')).toHaveClass(/active/); // si resta nell'ambiente
  // Molti documenti, uno con un titolo molto lungo: elenco filtrabile, etichetta troncata senza spostare la barra.
  const navBefore = await page.locator('#hsNav').boundingBox();
  const long = 'Relazione sulla visita al museo archeologico della città, con le osservazioni di tutta la classe e le fotografie';
  await page.evaluate(t => { const c = window.HSW.core; for (let i = 1; i <= 10; i++) c.addDocument('Esercizio ' + i, '<p>x</p>'); c.addDocument(t, '<p>y</p>'); }, long);
  await expect(page.locator('#hswDocSelLabel')).toHaveText(long);
  const navAfter = await page.locator('#hsNav').boundingBox();
  expect(Math.abs(navAfter.x - navBefore.x)).toBeLessThan(1);
  expect(await page.locator('#hswDocSelLabel').evaluate(e => e.scrollWidth > e.clientWidth)).toBe(true);
  await page.locator('#hswDocSel').click();
  await expect(page.locator('#hswDocMenu .hsw-pop-filter')).toBeFocused();
  await page.keyboard.type('esercizio 1');
  await expect(items).toHaveCount(2); // Esercizio 1 e Esercizio 10
  await page.keyboard.press('Escape');
  await expect(page.locator('#hswDocMenu')).toHaveCount(0);
  await expect(page.locator('#hswDocSel')).toBeFocused();
  // «Gestisci i documenti…» apre l'elenco laterale, che resta lo strumento di gestione.
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocManage').click();
  await expect(page.locator('#panelLeftCollapse')).not.toHaveClass(/collapsed/);
  await expect(page.locator('#hswBrand')).toHaveAttribute('aria-expanded', 'true');
});

test('barra di stato adatta all\'ambiente', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await expect(page.locator('#hsStatusInfo')).toHaveText('3 brani registrati su 3 · 3 take');
  await expect(page.locator('#wordCount')).toBeHidden();
  await expect(page.locator('#pageNavTop')).toBeHidden();
  await view(page, 'montaggio');
  await expect(page.locator('#hsStatusInfo')).toContainText('Durata');
  await view(page, 'scrittura');
  await expect(page.locator('#wordCount')).toBeVisible();
  await expect(page.locator('#hsStatusInfo')).toBeHidden();
});

test('voci sovrapposte: consentite, segnalate, aggancio alla fine della voce precedente', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  const tl = await timeline(page);
  const a = tl.clips.find(c => c.id === 'v-bdemoa'), b = tl.clips.find(c => c.id === 'v-bdemob');
  const pps = await page.evaluate(() => window.HSW.studioApi.state.montage.pps);
  const clipB = page.locator('.hs-clip[data-clip="v-bdemob"]');
  const box = await clipB.boundingBox();
  // Trascina B fin quasi alla fine di A: l'aggancio la porta esattamente lì.
  const target = (a.start + a.duration + 0.08 - b.start) * pps;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + target, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  let t2 = await timeline(page);
  expect(t2.clips.find(c => c.id === 'v-bdemob').start).toBeCloseTo(a.start + a.duration, 3);
  // Sovrapposizione intenzionale (campo numerico): consentita e segnalata.
  await page.locator('.hs-clip[data-clip="v-bdemob"]').click();
  await page.locator('#hsInspStart').fill(String((a.start + a.duration - 0.5).toFixed(2)));
  await page.locator('#hsInspStart').press('Enter');
  t2 = await timeline(page);
  expect(t2.clips.find(c => c.id === 'v-bdemob').overlap).toBeCloseTo(0.5, 2);
  await expect(page.locator('.hs-clip[data-clip="v-bdemob"] .hs-ov')).toBeVisible();
  await page.locator('#hsChecksBtn').click();
  await expect(page.locator('#hsChecks')).toContainText('si sovrappone');
});

test('modifiche di montaggio senza clip: visibili e eliminabili solo su richiesta', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  await page.locator('.hs-clip[data-clip="v-bdemoc"]').click();
  await applyForm(page, 'uscita');
  // Il testo del brano C sparisce altrove (fuori da Studio): la sua voce (e la modifica) non ha più una clip.
  await view(page, 'scrittura');
  const third = await page.evaluate(() => document.querySelectorAll('.paper-editor-input p')[2].outerHTML);
  await externalEdit(page, [[third, '']]);
  expect((await studioState(page)).orphans).toEqual(['bdemoc']);
  await view(page, 'montaggio');
  // Segnalate nel riepilogo della scheda Composizione, elencate nella scheda.
  await expect(page.locator('#hsCompSum')).toContainText('1 modifica senza clip');
  await page.locator('#hsTabComp').click();
  const box = page.locator('#hsOrphanEdits');
  await expect(box).toBeVisible();
  await expect(box).toContainText('1 modifica di montaggio senza clip');
  expect((await studioState(page)).project.edits['v-bdemoc']).toBeTruthy(); // nessuna cancellazione automatica
  await box.locator('li[data-edit="v-bdemoc"] button').click();
  expect((await studioState(page)).project.edits['v-bdemoc']).toBeUndefined();
  await page.keyboard.press('Control+z'); // anche questa eliminazione si annulla
  expect((await studioState(page)).project.edits['v-bdemoc']).toBeTruthy();
});

test('precisione da tastiera: Alt+frecce accorciano la fine della clip', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  const c0 = (await timeline(page)).clips.find(c => c.kind === 'effetto' && c.brano === 'bdemoc');
  await page.locator(`.hs-clip[data-clip="${c0.id}"]`).click();
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await page.keyboard.press('Alt+ArrowLeft');
  const c1 = (await timeline(page)).clips.find(c => c.id === c0.id);
  expect(c1.duration).toBeCloseTo(c0.duration - 1.1, 3);
  expect(c1.start).toBeCloseTo(c0.start, 3);
});

for (const [w, hgt] of [[1366, 768], [1024, 600]]) {
  test(`spazi a ${w}×${hgt}: montaggio, postproduzione, esportazione e registratore senza sbordare`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: hgt });
    await openApp(page);
    await demoWithVoices(page);
    await page.locator('#hsMicMenu > summary').click();
    await page.locator('.hs-mic-adv summary').click();
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    expect(await overflow()).toBe(false);
    for (const s of ['.hs-recorder', '#hsDevRow', '#hsMicMenu .hs-menu-pop']) expect(await page.locator(s).evaluate(e => e.scrollWidth <= e.clientWidth + 1), s).toBe(true);
    const pop = await page.locator('#hsMicMenu .hs-menu-pop').boundingBox();
    expect(pop.y).toBeGreaterThanOrEqual(0); expect(pop.y + pop.height).toBeLessThanOrEqual(hgt); // se non ci sta tutto scorre
    await view(page, 'montaggio');
    expect(await overflow()).toBe(false);
    const tl = await page.locator('.hs-timeline').boundingBox();
    expect(tl.y + tl.height).toBeLessThanOrEqual(hgt); // tutte le tracce visibili senza scorrere
    await page.locator('#hsTabMix').click();
    expect(await page.locator('#hsPost').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.locator('#hsExportAudio').click();
    const go = await page.locator('#hsExpGo').boundingBox();
    expect(go.y + go.height).toBeLessThanOrEqual(hgt); // il pulsante Esporta è raggiungibile senza scorrere
  });
}

test('Esc nel montaggio: il primo toglie la selezione, il secondo torna alla scrittura', async ({ page }) => {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
  await page.locator('.hs-clip[data-clip="v-bdemoa"]').click();
  await expect(page.locator('.hs-clip.selected')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.hs-clip.selected')).toHaveCount(0);
  await expect(page.locator('#hsNav [data-view=montaggio]')).toHaveClass(/active/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsNav [data-view=scrittura]')).toHaveClass(/active/);
});
