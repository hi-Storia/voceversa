// Montaggio: revisione dell'interfaccia (06/12/2026). Quattro aree: barra dei
// controlli, timeline, pannello della clip selezionata, pannelli secondari
// richiudibili. La disposizione non deve cambiare tempi, zoom né il suono.
import { test, expect } from '@playwright/test';
import { openApp, track } from './helpers.mjs';
import { demoWithVoices, view, timeline } from './studio-helpers.mjs';

const pps = page => page.evaluate(() => window.HSW.studioApi.state.montage.pps);

test.describe('Montaggio: barra dei controlli e timeline', () => {
  for (const [w, hgt] of [[1024, 600], [1366, 768], [1920, 1080]]) {
    test(`a ${w}×${hgt}: controlli principali in una barra che resta in vista, tracce senza scorrere`, async ({ page }) => {
      const t = track(page);
      await page.setViewportSize({ width: w, height: hgt });
      await openApp(page);
      await demoWithVoices(page);
      await view(page, 'montaggio');
      const bar = page.locator('#hsMixBar');
      for (const id of ['hsUndoMix', 'hsRedoMix', 'hsPlayBtn', 'hsClock', 'hsZoomOut', 'hsZoomFit', 'hsZoomIn', 'hsAddSound', 'hsMasterGain', 'hsExportAudio']) {
        await expect(bar.locator('#' + id), id).toBeVisible();
      }
      // Pulsanti con la sola icona: hanno comunque un nome accessibile.
      for (const id of ['hsUndoMix', 'hsRedoMix', 'hsZoomOut', 'hsZoomIn', 'hsAddSound', 'hsExportAudio']) {
        expect(await bar.locator('#' + id).evaluate(e => e.getAttribute('aria-label') || e.textContent.trim()), id).toBeTruthy();
      }
      // Una sola riga di controlli (niente a capo) e nessuno sbordo orizzontale.
      const tools = await page.locator('.hs-mix-tools').boundingBox();
      expect(tools.height).toBeLessThan(56);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      // La timeline e il pannello inferiore stanno nella vista; la pagina non scorre.
      const tl = await page.locator('.hs-timeline').boundingBox();
      expect(tl.y + tl.height).toBeLessThanOrEqual(hgt - 30);
      const dk = await page.locator('#hsDock').boundingBox();
      expect(dk.y).toBeGreaterThanOrEqual(tl.y + tl.height);
      expect(dk.y + dk.height).toBeLessThanOrEqual(hgt);
      expect(await page.locator('#hsMix').evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
      // Volume generale: dichiarato come valido anche per l'esportazione.
      const help = await page.locator('#hsMasterGain').evaluate(e => document.getElementById(e.getAttribute('aria-describedby')).textContent);
      expect(help).toContain('esportato');
      // Scorrendo la timeline (o provando a scorrere il Montaggio) la barra resta in alto.
      await page.locator('#hsMix').evaluate(e => { e.scrollTop = e.scrollHeight; });
      await page.locator('#hsScroller').evaluate(e => { e.scrollTop = e.scrollHeight; });
      await page.waitForTimeout(100);
      const mixTop = (await page.locator('#hsMix').boundingBox()).y;
      const barBox = await bar.boundingBox();
      expect(Math.abs(barBox.y - mixTop)).toBeLessThan(2);
      await expect(page.locator('#hsPlayBtn')).toBeInViewport();
      expect(t.errors).toEqual([]);
    });
  }

  test('altezza delle righe adattata allo spazio: posizioni e zoom invariati', async ({ page }) => {
    // Dal 07/12/2026 il pannello senza selezione è basso: a 600 px le righe sono già alle dimensioni massime.
    await page.setViewportSize({ width: 1366, height: 500 });
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    const geometry = () => page.evaluate(() => [...document.querySelectorAll('.hs-clip')].map(e => ({ id: e.dataset.clip, left: parseFloat(e.style.left), width: parseFloat(e.style.width), h: e.getBoundingClientRect().height })));
    const p0 = await pps(page);
    const before = await geometry();
    const tl0 = await timeline(page);
    await page.setViewportSize({ width: 1366, height: 1050 });
    await page.waitForTimeout(500);
    const after = await geometry();
    expect(await pps(page)).toBe(p0);
    expect(after.map(c => [c.id, c.left, c.width])).toEqual(before.map(c => [c.id, c.left, c.width]));
    expect(after[0].h).toBeGreaterThan(before[0].h); // righe più alte con più spazio
    expect(await timeline(page)).toEqual(tl0);
    // Le posizioni in pixel corrispondono ai tempi della composizione.
    for (const c of tl0.clips.filter(c => c.source)) {
      const g = after.find(x => x.id === c.id);
      expect(g.left).toBeCloseTo(c.start * p0, 3);
    }
  });
});

// ------------------------------------------------------------------ pannello della clip e pannelli secondari
import { importVoice, studioState, openPanel, menuItem } from './studio-helpers.mjs';
import { cupolotta, effetto, addCue, form, save, clickAfter, B } from './cupolotta.mjs';

/** Cupolotta con voce in A e B, un effetto in un punto con il suono (da sincronizzare), uno da reperire e un suono aggiunto a mano. */
async function cupola(page) {
  await cupolotta(page);
  await addCue(page, 0);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana del mattino');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await save(page);
  await effetto(page, { position: 'punto', note: 'Mattoni posati', at: () => clickAfter(page, 'mattone dopo mattone,') });
  await effetto(page, { position: 'fine', note: 'Un colpo di cazzuola' });
  await addCue(page, B);
  await form(page).locator('select[name=type]').selectOption('ambiente');
  await form(page).locator('input[name=note]').fill('Cantiere medievale');
  await form(page).locator('input[name=span]').fill('2');
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 3.0, 'cupola-a.wav');
  await importVoice(page, B, 550, 4.0, 'cupola-b.wav');
  await view(page, 'montaggio');
  const s = await studioState(page);
  const cue = note => s.project.cues.find(c => c.note === note).id;
  // Il punto riceve un suono: diventa «da sincronizzare».
  await page.locator(`.hs-missing[data-missing="${cue('Mattoni posati')}"]`).click();
  await page.locator('#hsMissLibrary').click();
  await page.locator('#hsLibrary [data-sample="porta-legno"] button', { hasText: 'Usa questo suono' }).click();
  return { voceA: 'v-' + s.brani[0].id, voceB: 'v-' + s.brani[B].id, punto: 'c-' + cue('Mattoni posati'), reperire: cue('Un colpo di cazzuola'), campana: 'c-' + cue('Campana del mattino'), branoC: 'v-' + s.brani[2].id };
}
const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const insp = page => page.locator('#hsInspector');

test.describe('Montaggio: pannello della clip selezionata', () => {
  test('voce, effetto, segnaposto, da sincronizzare, suono aggiunto: solo i controlli pertinenti', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const ids = await cupola(page);
    // Nessuna selezione: un breve suggerimento.
    await page.keyboard.press('Escape');
    await expect(page.locator('.hs-inspector-empty')).toBeVisible();
    expect((await page.locator('.hs-inspector-empty').textContent()).length).toBeLessThan(140);
    // Voce: identificazione, ascolto e gruppi funzionali (posizione e durata, tagli, volume, volume nel tempo, materiale, altre proprietà).
    // Dal 07/12/2026 nessun campo di dissolvenza: entrate e uscite graduali sono forme della curva.
    await clip(page, ids.voceA).click();
    await expect(insp(page).locator('h3')).toContainText('Brano A');
    for (const id of ['hsInspPlay', 'hsInspStart', 'hsInspDur', 'hsInspTrimIn', 'hsInspTrimOut', 'hsEnvEdit', 'hsInspGain', 'hsInspGainDb']) await expect(insp(page).locator('#' + id), id).toBeVisible();
    for (const id of ['hsInspFadeIn', 'hsInspFadeOut', 'hsEnvFades', 'hsFadeQuickIn']) await expect(page.locator('#' + id), id).toHaveCount(0);
    await expect(insp(page).locator('#hsSoundState')).toHaveCount(0);
    // Dal 07/12/2026 (riprogettazione, righe compatte): identità con la funzione, una riga di proprietà, una di materiale; nessun riquadro.
    await expect(insp(page).locator('.hs-insp-head')).toContainText('Voce · brano A');
    for (const cls of ['hs-insp-props', 'hs-insp-material']) await expect(insp(page).locator('.' + cls), cls).toBeVisible();
    await expect(insp(page).locator('.hs-insp-group')).toHaveCount(0);
    await expect(page.locator('#hsInspMute')).toBeVisible();
    // Operazioni occasionali nel menu ⋯; Esc lo chiude senza togliere la selezione.
    await expect(page.locator('#hsInspDetach')).toBeHidden();
    await expect(await menuItem(page, 'hsInspDetach')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsInspDetach')).toBeHidden();
    await expect(clip(page, ids.voceA)).toHaveClass(/selected/);
    // Valori numerici: taglio finale e volume in dB, con annulla; la selezione resta.
    const before = (await timeline(page)).clips.find(c => c.id === ids.voceA);
    await page.locator('#hsInspTrimOut').fill('0.5'); await page.locator('#hsInspTrimOut').press('Enter');
    let c = (await timeline(page)).clips.find(c => c.id === ids.voceA);
    expect(c.duration).toBeCloseTo(before.duration - 0.5, 3);
    expect(c.start).toBeCloseTo(before.start, 4);
    await expect(clip(page, ids.voceA)).toHaveClass(/selected/);
    await page.locator('#hsInspGainDb').fill('-6'); await page.locator('#hsInspGainDb').press('Enter');
    expect((await studioState(page)).project.edits[ids.voceA].gain).toBeCloseTo(Math.pow(10, -6 / 20), 3);
    await expect(page.locator('#hsInspGain')).toHaveValue(/^-6(.0)?$/);
    await page.locator('#hsUndoMix').click();
    await page.locator('#hsUndoMix').click();
    c = (await timeline(page)).clips.find(c => c.id === ids.voceA);
    expect(c.duration).toBeCloseTo(before.duration, 3);
    // Effetto pronto: stato, suono e collegamento con la Partitura.
    await clip(page, ids.campana).click();
    // «Pronto» è il caso normale: non si mostra, resta per i lettori di schermo.
    await expect(page.locator('#hsSoundState')).toHaveText('Pronto');
    await expect(page.locator('#hsSoundState')).toHaveClass(/hs-sr/);
    for (const id of ['hsSoundLibrary', 'hsSoundImport', 'hsSoundRemove']) { await expect(await menuItem(page, id)).toBeVisible(); await page.keyboard.press('Escape'); }
    await expect(insp(page).locator('#hsSoundInfo')).toBeVisible();
    // Effetto in un punto da sincronizzare: stato riconoscibile e comando in vista.
    await clip(page, ids.punto).click();
    await expect(page.locator('#hsSoundState')).toHaveText('Da sincronizzare');
    await expect(page.locator('#hsSync')).toBeVisible();
    await expect(page.locator('#hsSyncHere')).toBeEnabled();
    await expect(page.locator('#hsSyncHere')).toBeInViewport();
    // Segnaposto: descrizione, brano, importazione e biblioteca; nessun parametro audio.
    await page.locator(`.hs-missing[data-missing="${ids.reperire}"]`).click();
    await expect(page.locator('#hsSoundState')).toHaveText('Da reperire');
    await expect(insp(page)).toContainText('Un colpo di cazzuola');
    await expect(insp(page)).toContainText('brano B');
    await expect(insp(page).locator('#hsMissImport')).toBeVisible();
    await expect(insp(page).locator('#hsMissLibrary')).toBeVisible();
    await expect(insp(page).locator('input')).toHaveCount(0);
    await expect(insp(page).locator('.hs-insp-cue')).toContainText('Indicazione');
    await expect(insp(page).locator('.hs-insp-group')).toHaveCount(0);
    // Voce non registrata: nessun parametro audio.
    await clip(page, ids.branoC).click();
    await expect(insp(page).locator('input')).toHaveCount(0);
    await expect(insp(page)).toContainText('non è ancora registrato');
    // Suono aggiunto a mano: posizione autonoma, «Elimina» in vista.
    await page.locator('#hsAddSound').click();
    await page.locator('#hsLibrary [data-sample="passi-selciato"] button', { hasText: 'Aggiungi' }).click();
    await expect(insp(page)).toContainText('Suono aggiunto a mano');
    await expect(page.locator('#hsInspDelete')).toBeVisible();
    await expect(page.locator('#hsInspDetach')).toHaveCount(0);
    // Chiudere il pannello toglie la selezione.
    await page.locator('#hsInspClose').click();
    await expect(page.locator('.hs-clip.selected')).toHaveCount(0);
    expect(t.errors).toEqual([]);
  });
});

test.describe('Montaggio: pannelli secondari, aiuto, materiali da controllare', () => {
  test('schede Composizione e Mix e trattamenti: riepiloghi nelle schede, stessi valori e operazioni', async ({ page }) => {
    await openApp(page);
    const ids = await cupola(page);
    // All'inizio è aperta la scheda Clip; le altre mostrano un riepilogo.
    await expect(page.locator('#hsTabClip')).toHaveAttribute('aria-selected', 'true');
    for (const id of ['hsCompPanel', 'hsPost']) await expect(page.locator('#' + id)).toHaveCount(0);
    await expect(page.locator('#hsCompSum')).toContainText('intervallo 1 s');
    await expect(page.locator('#hsPostCount')).toHaveText('nessuno attivo');
    // Composizione: l'intervallo cambia la composizione come prima; la clip modificata a mano conserva la modifica.
    await clip(page, ids.voceB).click();
    await page.keyboard.press('ArrowRight'); // +0,1 s
    const tl0 = await timeline(page);
    await openPanel(page, 'hsCompPanel');
    await page.locator('#hsCompGap').fill('2'); await page.locator('#hsCompGap').press('Enter');
    const tl1 = await timeline(page);
    expect((await studioState(page)).project.mix.gap).toBe(2);
    const b0 = tl0.clips.find(c => c.id === ids.voceB), b1 = tl1.clips.find(c => c.id === ids.voceB);
    expect(b1.start - b0.start).toBeCloseTo(1, 3);
    expect((await studioState(page)).project.edits[ids.voceB].dStart).toBeCloseTo(0.1, 3);
    await expect(page.locator('#hsCompSum')).toContainText('intervallo 2 s');
    // «Ripristina la composizione»: qui, con la conferma che ne spiega le conseguenze.
    await expect(page.locator('#hsMixBar #hsResetAll')).toHaveCount(0);
    await expect(page.locator('#hsResetAll')).toHaveAttribute('title', /Toglie spostamenti, tagli/);
    await expect(page.locator('#hsResetAll')).toHaveText('Ripristina la composizione…');
    await page.locator('#hsResetAll').click();
    const dlg = page.getByRole('dialog', { name: 'Ripristinare la composizione generata?' });
    await expect(dlg).toContainText('spostamenti, tagli');
    await dlg.getByRole('button', { name: 'Annulla' }).click();
    expect((await studioState(page)).project.edits[ids.voceB]).toBeTruthy();
    // Trattamenti: contatore, tre livelli (azione, risultato, approfondimento tecnico).
    await openPanel(page, 'hsPost');
    await expect(page.locator('label[for=hsPostHp]')).toContainText('Attenua i rumori bassi');
    await expect(page.locator('#hsPostHpTech')).toContainText('passa-alto');
    await expect(page.locator('#hsPostHpTech p')).toBeHidden();
    await page.locator('#hsPostHpTech > summary').click();
    await expect(page.locator('#hsPostHpTech p')).toBeVisible();
    await expect(page.locator('#hsPostLevelTech')).toContainText('LUFS');
    await expect(page.locator('#hsPostCompTech')).toContainText('Compressione dinamica');
    await expect(page.locator('#hsPostDuckTech')).toContainText('Ducking');
    await expect(page.locator('#hsPostNormTech')).toContainText('dBTP');
    expect(await page.locator('#hsPostComp option').allTextContents()).toEqual(['No', 'Leggera', 'Media']);
    await page.locator('#hsPostHp').check();
    await page.locator('#hsPostComp').selectOption('1');
    await expect(page.locator('#hsPostCount')).toHaveText('2 attivi');
    await page.locator('#hsBypass').check();
    await expect(page.locator('#hsPost .hs-panel-flag')).toBeVisible();
    expect((await studioState(page)).project.post).toMatchObject({ highpass: true, compress: 1 });
    // Riaprendo la pagina i valori restano, il pannello riparte dalla scheda Clip.
    await page.reload();
    await view(page, 'montaggio');
    await expect(page.locator('#hsPostCount')).toHaveText('2 attivi');
    await expect(page.locator('#hsPost')).toHaveCount(0);
  });

  test('«da controllare» e aiuto: finestre dalla barra, voci che portano alla clip, Esc', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const ids = await cupola(page);
    const tl = await timeline(page);
    const btn = page.locator('#hsChecksBtn');
    await expect(btn).toHaveText(`${tl.warnings.length} da controllare`);
    await btn.click();
    const box = page.locator('#hsChecks');
    await expect(box).toBeVisible();
    await expect(btn).toHaveAttribute('aria-expanded', 'true');
    await expect(box.locator('.hs-check-reperire')).toContainText('Un colpo di cazzuola');
    await expect(box.locator('.hs-check-sincronizzare')).toContainText('Mattoni posati');
    await expect(box.locator('.hs-check-altro')).toContainText('nessuna registrazione');
    expect(await box.locator('li').count()).toBe(tl.warnings.length);
    // Una voce porta al segnaposto, selezionato nella timeline.
    await box.locator('.hs-check-reperire button').first().click();
    await expect(box).toHaveCount(0);
    await expect(page.locator(`.hs-missing[data-missing="${ids.reperire}"]`)).toHaveClass(/selected/);
    await expect(page.locator('#hsSoundState')).toHaveText('Da reperire');
    // L'altra porta alla clip da sincronizzare.
    await btn.click();
    await page.locator('#hsChecks .hs-check-sincronizzare button').click();
    await expect(clip(page, ids.punto)).toHaveClass(/selected/);
    await expect(page.locator('#hsSyncHere')).toBeVisible();
    // Esc chiude prima la finestra, poi toglie la selezione, poi torna alla Scrittura.
    await btn.click();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsChecks')).toHaveCount(0);
    await expect(btn).toBeFocused();
    await expect(clip(page, ids.punto)).toHaveClass(/selected/);
    // Aiuto: istruzioni e legenda, non solo colori.
    await page.locator('#hsHelpBtn').click();
    const help = page.locator('#hsHelp');
    await expect(help).toBeVisible();
    for (const w of ['Trascina una clip', 'tagliare', 'dissolvenze', 'Esc toglie la selezione', 'Spazio', 'modificata a mano', 'posizione autonoma', 'suono da reperire', 'Sincronizza alla testina']) await expect(help).toContainText(w);
    await expect(help.locator(".hs-lg")).toHaveCount(10); // con i segni di volume nel tempo (curva e dissolvenze) e abbassamento (07/12/2026)
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await expect(page.locator('#hsHelpBtn')).toBeFocused();
    // Clic fuori: la finestra si chiude.
    await page.locator('#hsHelpBtn').click();
    await page.locator('.hs-timeline').click({ position: { x: 60, y: 10 } });
    await expect(page.locator('#hsHelp')).toHaveCount(0);
    expect(t.errors).toEqual([]);
  });
});

// ------------------------------------------------------------------ segnaposto e zoom
test.describe('Montaggio: segnaposto senza audio a ogni zoom', () => {
  test('punto e intervallo: stesso istante, stessa estensione, stessa categoria e stesso stato a tre livelli di zoom', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    await cupola(page);
    await page.keyboard.press('Escape');
    /** Geometria semantica dei segnaposto e delle clip della partitura, in secondi. */
    const read = () => page.evaluate(() => {
      const pps = window.HSW.studioApi.state.montage.pps;
      const out = {};
      for (const e of document.querySelectorAll('.hs-missing')) {
        const lane = e.closest('.hs-lanes').getBoundingClientRect();
        const box = e.getBoundingClientRect();
        const cat = e.dataset.category;
        const anchor = cat === 'punto' ? e.querySelector('.hs-missing-anchor').getBoundingClientRect() : null;
        const chip = cat === 'punto' ? e.querySelector('.hs-missing-chip').getBoundingClientRect() : null;
        out['m-' + e.dataset.missing] = {
          cat, state: e.dataset.state, start: +e.dataset.start, end: +e.dataset.end,
          // istante disegnato: il centro della linea (punto) o il bordo sinistro della banda (intervallo)
          at: ((anchor ? anchor.left + anchor.width / 2 : box.left) - lane.left) / pps,
          span: cat === 'intervallo' ? box.width / pps : null,
          chipW: chip ? chip.width : null, text: e.textContent
        };
      }
      for (const e of document.querySelectorAll('.hs-clip[data-category]')) out[e.dataset.clip] = { cat: e.dataset.category, state: e.dataset.state, at: parseFloat(e.style.left) / pps, start: +e.dataset.start };
      return { pps, out };
    });
    // Tre livelli: adattato alla finestra, ingrandito, rimpicciolito al minimo.
    await page.locator('#hsZoomFit').click();
    const levels = [await read()];
    for (let i = 0; i < 3; i++) await page.locator('#hsZoomIn').click();
    levels.push(await read());
    for (let i = 0; i < 10; i++) await page.locator('#hsZoomOut').click();
    levels.push(await read());
    const ppsList = levels.map(l => l.pps);
    expect(new Set(ppsList).size).toBe(3);
    const [base] = levels;
    const ids = Object.keys(base.out);
    const missing = ids.filter(id => id.startsWith('m-'));
    expect(missing.map(id => base.out[id].cat).sort()).toEqual(['intervallo', 'punto']);
    for (const { pps, out } of levels) {
      expect(Object.keys(out).sort()).toEqual([...ids].sort());
      for (const id of ids) {
        const a = out[id], b = base.out[id];
        expect(a.cat, `${id} a ${pps} px/s`).toBe(b.cat);          // nessun cambio di categoria
        expect(a.state, `${id} a ${pps} px/s`).toBe(b.state);      // stesso stato
        expect(a.start).toBe(b.start);                              // stesso istante nel modello
        expect(Math.abs(a.at - a.start) * pps, `${id} a ${pps} px/s`).toBeLessThan(1.5); // disegnato sull'istante (±1,5 px)
      }
      for (const id of missing) {
        const a = out[id];
        expect(a.text).toContain('Da reperire');
        if (a.cat === 'intervallo') expect(Math.abs(a.span - (a.end - a.start)) * pps).toBeLessThan(1.5); // estensione proporzionale
        else expect(a.chipW).toBeLessThanOrEqual(150);                                                    // etichetta di larghezza fissa
      }
    }
    // L'estensione relativa degli intervalli rispetto alla durata non cambia.
    const amb = missing.find(id => base.out[id].cat === 'intervallo');
    const rel = levels.map(l => l.out[amb].span / (l.out[amb].end - l.out[amb].start));
    for (const r of rel) expect(r).toBeCloseTo(1, 1);
    // Al minimo zoom la banda è più stretta dell'etichetta di un punto: resta una banda.
    expect(levels[2].out[amb].span * levels[2].pps).toBeLessThan(150);
    expect(levels[2].out[amb].cat).toBe('intervallo');
    // Gli stati delle clip della partitura sono quelli attesi.
    expect(Object.values(base.out).map(o => o.state).sort()).toEqual(['da-reperire', 'da-reperire', 'da-sincronizzare', 'pronto']);
    expect(t.errors).toEqual([]);
  });
});

// ------------------------------------------------------------------ spazio di lavoro (fase A, 06/12/2026)
// Un solo pannello inferiore con tre schede; timeline con scorrimento proprio,
// scala dei tempi e intestazioni delle tracce sempre in vista.
const seekOf = page => page.evaluate(() => window.HSW.studioApi.state.seek);
/** Molti suoni sovrapposti: la traccia Effetti ha più righe della vista. */
async function crowded(page, n = 7) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(t => { window.HSW.studioApi.state.seek = t; }, 1 + i * 0.4);
    await page.locator('#hsAddSound').click();
    await page.locator('#hsLibrary [data-sample="passi-selciato"] button', { hasText: 'Aggiungi' }).click();
    await expect(page.locator('#hsLibrary')).toHaveCount(0);
  }
}

test.describe('Montaggio: spazio di lavoro', () => {
  test('pannello a schede: Clip, Mix e trattamenti, Composizione; chiusura, tastiera, nessun cambio di scheda imprevisto', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const ids = await cupola(page);
    const tabs = page.locator('#hsDock [role=tab]');
    expect(await tabs.locator('.hs-dock-tab-name').allTextContents()).toEqual(['Clip', 'Mix e trattamenti', 'Composizione']);
    await expect(page.locator('#hsTabClip')).toHaveAttribute('aria-selected', 'true');
    // Selezionare una clip mostra subito le sue proprietà nella scheda Clip.
    await clip(page, ids.voceA).click();
    await expect(page.locator('#hsClipSum')).toContainText('Brano A');
    await expect(insp(page).locator('#hsInspStart')).toBeVisible();
    // Sulla scheda Mix, una nuova selezione non cambia scheda: la scheda Clip la segnala.
    await page.locator('#hsTabMix').click();
    await expect(page.locator('#hsPost')).toBeVisible();
    await clip(page, ids.campana).click();
    await expect(page.locator('#hsPost')).toBeVisible();
    await expect(page.locator('#hsTabClip')).toHaveClass(/hs-dock-pending/);
    await expect(page.locator('#hsClipSum')).toContainText('Campana del mattino');
    await page.locator('#hsTabClip').click();
    await expect(insp(page).locator('h3')).toContainText('Campana del mattino');
    // Frecce sulle schede (come un tablist).
    await page.locator('#hsTabClip').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#hsTabMix')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#hsTabMix')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#hsCompPanel')).toBeVisible();
    await page.keyboard.press('Home');
    await expect(page.locator('#hsTabClip')).toHaveAttribute('aria-selected', 'true');
    // Chiudere il pannello dà spazio alla timeline; una scheda lo riapre.
    const h0 = (await page.locator('.hs-timeline').boundingBox()).height;
    await page.locator('#hsDockToggle').click();
    await expect(page.locator('#hsDockBody')).toHaveCount(0);
    await expect(page.locator('#hsDockToggle')).toHaveAttribute('aria-expanded', 'false');
    expect((await page.locator('#hsDock').boundingBox()).height).toBeLessThan(50);
    await clip(page, ids.voceB).click(); // la selezione non riapre il pannello
    await expect(page.locator('#hsDockBody')).toHaveCount(0);
    await expect(page.locator('#hsClipSum')).toContainText('Brano B');
    await page.locator('#hsTabComp').click();
    await expect(page.locator('#hsCompPanel')).toBeVisible();
    await page.locator('#hsTabClip').click();
    await expect(insp(page).locator('h3')).toContainText('Brano B');
    expect((await page.locator('.hs-timeline').boundingBox()).height).toBeLessThanOrEqual(h0 + 1);
    expect(t.errors).toEqual([]);
  });

  test('maniglia del pannello: altezza regolabile con il mouse e la tastiera, righe adattate, tempi invariati', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    await crowded(page, 6);
    const geometry = () => page.evaluate(() => [...document.querySelectorAll('.hs-clip')].map(e => [e.dataset.clip, parseFloat(e.style.left), parseFloat(e.style.width)]));
    const g0 = await geometry();
    const dock0 = (await page.locator('#hsDock').boundingBox()).height;
    const handle = await page.locator('#hsDockResize').boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2, handle.y - 80, { steps: 5 });
    await page.mouse.up();
    const dock1 = (await page.locator('#hsDock').boundingBox()).height;
    expect(dock1).toBeGreaterThan(dock0 + 60);
    expect(await page.evaluate(() => window.HSW.studioApi.state.montage.dockH)).toBeGreaterThan(dock0 + 60);
    await page.locator('#hsDockResize').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    expect((await page.locator('#hsDock').boundingBox()).height).toBeLessThan(dock1 - 40);
    // La timeline resta utilizzabile e la pagina non scorre; tempi e zoom invariati.
    expect((await page.locator('.hs-timeline').boundingBox()).height).toBeGreaterThan(150);
    expect(await page.locator('#hsMix').evaluate(e => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
    expect(await geometry()).toEqual(g0);
  });

  test('scala dei tempi persistente: resta in vista scorrendo, allineata alle clip, sposta la testina con precisione', async ({ page }) => {
    const t = track(page);
    await page.setViewportSize({ width: 1024, height: 600 });
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    await crowded(page, 7);
    const sc = page.locator('#hsScroller');
    // Molte clip sovrapposte: la timeline scorre al suo interno, non la vista.
    expect(await sc.evaluate(e => e.scrollHeight > e.clientHeight + 20)).toBe(true);
    await sc.evaluate(e => { e.scrollTop = e.scrollHeight; });
    await page.waitForTimeout(100);
    const scBox = await sc.boundingBox(), ruler = await page.locator('#hsRuler').boundingBox();
    expect(Math.abs(ruler.y - scBox.y)).toBeLessThan(2); // la scala è in cima all'area che scorre
    await expect(page.locator('#hsRuler')).toBeInViewport();
    await expect(page.locator('#hsMixBar')).toBeInViewport();
    expect(await page.locator('#hsMix').evaluate(e => e.scrollTop)).toBe(0);
    // Le intestazioni delle tracce restano a sinistra; la scala scorre con le clip.
    await page.locator('#hsZoomIn').click(); await page.locator('#hsZoomIn').click(); await page.locator('#hsZoomIn').click();
    const label0 = (await page.locator('.hs-track-label[data-track=effetti]').boundingBox()).x;
    await sc.evaluate(e => { e.scrollLeft = 300; });
    await page.waitForTimeout(100);
    expect(Math.abs((await page.locator('.hs-track-label[data-track=effetti]').boundingBox()).x - label0)).toBeLessThan(1);
    const p = await pps(page);
    const lanesX = (await page.locator('.hs-lanes').boundingBox()).x;
    expect((await page.locator('#hsRuler').boundingBox()).x).toBeCloseTo(lanesX, 0);
    const free = (await studioState(page)).project.freeClips[3];
    const cb = await page.locator(`.hs-clip[data-clip="${free.id}"]`).boundingBox();
    expect(cb.x - lanesX).toBeCloseTo(free.start * p, 0);
    // Clic sulla scala, con la timeline scorsa in verticale e in orizzontale: testina all'istante indicato.
    const want = (300 + 120) / p;
    await page.mouse.click(lanesX + want * p, ruler.y + 10);
    expect(await seekOf(page)).toBeCloseTo(want, 1);
    expect(Math.abs((await seekOf(page)) - want)).toBeLessThan(1.5 / p);
    await expect(page.locator('#hsClock')).toContainText(String(Math.floor(want)));
    // Trascinando sulla scala la testina segue il puntatore.
    await page.mouse.move(lanesX + want * p, ruler.y + 10);
    await page.mouse.down();
    await page.mouse.move(lanesX + (want + 2) * p, ruler.y + 10, { steps: 4 });
    await page.mouse.up();
    expect(await seekOf(page)).toBeCloseTo(want + 2, 1);
    const ph = await page.locator('#hsPlayhead').boundingBox();
    expect(ph.x - lanesX).toBeCloseTo((want + 2) * p, 0);
    // La scala bloccata non copre le clip: il punto al centro di una clip è la clip.
    await sc.evaluate(e => { e.scrollTop = 0; });
    const vis = await page.evaluate(() => {
      const sc = document.querySelector('#hsScroller'), head = sc.querySelector('.hs-tl-head').getBoundingClientRect(), r = sc.getBoundingClientRect();
      return [...document.querySelectorAll('.hs-clip')].map(c => c.getBoundingClientRect()).filter(b => b.top > head.bottom && b.bottom < r.bottom && b.left > r.left + 130 && b.right < r.right)
        .map(b => document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)).every(e => e && e.closest('.hs-clip, .hs-missing'));
    });
    expect(vis).toBe(true);
    expect(t.errors).toEqual([]);
  });

  test('selezionare una clip non fa scorrere la vista né nasconde la clip', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 600 });
    await openApp(page);
    const ids = await cupola(page);
    const sc = page.locator('#hsScroller');
    await page.locator('#hsZoomIn').click(); await page.locator('#hsZoomIn').click();
    await sc.evaluate(e => { e.scrollLeft = 40; });
    const pos = () => sc.evaluate(e => [e.scrollLeft, e.scrollTop]);
    const p0 = await pos();
    await clip(page, ids.voceA).click();
    expect(await pos()).toEqual(p0);
    await expect(clip(page, ids.voceA)).toBeInViewport();
    await expect(insp(page).locator('#hsInspStart')).toBeInViewport();
    expect(await page.locator('#hsMix').evaluate(e => e.scrollTop)).toBe(0);
    // Il segnaposto selezionato resta in vista anche lui, con le azioni per reperire il suono.
    await page.locator(`.hs-missing[data-missing="${ids.reperire}"] .hs-missing-chip`).click();
    await expect(page.locator(`.hs-missing[data-missing="${ids.reperire}"]`)).toBeInViewport();
    await expect(page.locator('#hsMissLibrary')).toBeInViewport();
  });
});
