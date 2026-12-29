// Montaggio: revisione dell'interfaccia (06/12/2026). Quattro aree: barra dei
// controlli, timeline, pannello della clip selezionata, pannelli secondari
// richiudibili. La disposizione non deve cambiare tempi, zoom né il suono.
import { test, expect } from '@playwright/test';
import { openApp, track } from './helpers.mjs';
import { demoWithVoices, view, timeline } from './studio-helpers.mjs';
import { gates, hold, held, release } from './gates.mjs';
import { toneWav } from './audio-fixtures.mjs';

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

/** Scrive nel campo, senza uscirne. */
const write = async (page, field, value) => { await page.locator(field).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(String(value)); };
/** Un solo gesto. at: dove si preme (px da sinistra, da destra se negativo; se manca, al centro); by, down: di quanto si trascina; halfway: che cosa succede a metà. */
const press = async (page, target, { at, y = 0.5, by = 0, down = 0, halfway } = {}) => {
  const r = await page.locator(target).first().boundingBox(), px = r.x + (at == null ? r.width / 2 : at < 0 ? r.width + at : at), py = r.y + r.height * y;
  await page.mouse.move(px, py);
  await page.mouse.down();
  await page.waitForTimeout(60);
  if (by || down) await page.mouse.move(px + by / 2, py + down / 2, { steps: 3 });
  if (halfway) await halfway();
  if (by || down) await page.mouse.move(px + by, py + down, { steps: 3 });
  await page.mouse.up();
};
const clipOf = async (page, id) => (await timeline(page)).clips.find(c => c.id === id);
const at = id => `.hs-clip[data-clip="${id}"]`;

// Un numero vale quando si lascia il campo, cioè quando si sta già premendo un altro comando: quel primo gesto deve avere effetto, sul
// valore nuovo, e il numero non deve perdersi. Gesti veri: il mouse giù, un momento, su.
test.describe('Montaggio: appena scritto un numero', () => {
  test('il primo clic su un altro comando vale, e il comando conosce il valore nuovo', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const { voceB, reperire } = await cupola(page), start = async () => (await clipOf(page, voceB)).start, zoom = await pps(page);
    await clip(page, voceB).click();
    await write(page, '#hsInspStart', 8);
    await press(page, '#hsZoomIn');
    expect(await pps(page)).toBeGreaterThan(zoom);
    expect(await start()).toBeCloseTo(8, 2);
    await write(page, '#hsInspStart', 8.5);
    await press(page, '[data-mute=effetti]');
    await expect(page.locator('[data-mute=effetti]')).toHaveAttribute('aria-pressed', 'true');
    await write(page, '#hsInspStart', 9);
    await press(page, 'label:has(#hsInspMute) span');
    await expect(page.locator('#hsInspMute')).toBeChecked();
    await write(page, '#hsInspStart', 9.5);
    await press(page, '#hsClipMenu > summary');
    await expect(page.locator('#hsInspDetach')).toBeVisible();
    await page.keyboard.press('Escape');
    // «Ascolta da qui» parte dal nuovo inizio, non da quello di prima.
    await write(page, '#hsInspStart', 10);
    await press(page, '#hsInspPlay');
    await expect(page.locator('#hsPlayBtn')).toContainText('Ferma');
    expect(await page.evaluate(() => window.HSW.studioApi.state.player.position())).toBeGreaterThanOrEqual(9.99);
    await page.locator('#hsPlayBtn').click();
    // «Annulla» toglie proprio il numero appena scritto.
    await write(page, '#hsInspStart', 12);
    await press(page, '#hsUndoMix');
    expect(await start()).toBeCloseTo(10, 2);
    // Il pulsante del mouse lasciato altrove non preme nulla, ma il numero vale e si vede.
    await write(page, '#hsInspStart', 11);
    await press(page, '#hsTabComp', { down: -60 });
    await expect(page.locator('#hsTabClip')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#hsInspStart')).toHaveValue('11.00');
    await write(page, '#hsInspStart', 11.5);
    await press(page, `.hs-missing[data-missing="${reperire}"]`);
    await expect(page.locator('#hsMissLibrary')).toBeVisible();
    expect(await start()).toBeCloseTo(11.5, 2);
    expect(t.errors).toEqual([]);
  });

  test('si passa subito a un altro campo: con un clic, dall\'etichetta, con le freccette, con Tab, con un cursore', async ({ page }) => {
    // Su un computer occupato i timer brevi scattano tardi, anche dentro il gesto dopo: non devono interromperlo.
    await page.addInitScript(() => { const later = window.setTimeout; window.setTimeout = (f, ms = 0, ...a) => later(f, ms < 5 ? 110 : ms, ...a); });
    const t = track(page);
    await openApp(page);
    const { voceB } = await cupola(page), now = () => clipOf(page, voceB);
    await clip(page, voceB).click();
    const { duration } = await now();
    await write(page, '#hsInspStart', 8);
    await press(page, '#hsInspDur', { at: 14 });
    await expect(page.locator('#hsInspDur')).toBeFocused();
    await page.keyboard.type('3'); // il valore è già selezionato: si riscrive
    // La freccetta parte dal valore di adesso: accorciata la clip, il taglio finale non è più 0. E vale anche se si preme subito altro.
    await press(page, '#hsInspTrimOut', { at: -14, y: 0.28 });
    await press(page, '[data-mute=effetti]');
    await expect(page.locator('[data-mute=effetti]')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#hsInspTrimOut')).toHaveValue((duration - 3 + 0.01).toFixed(2));
    expect((await now()).start).toBeCloseTo(8, 2);
    expect((await now()).duration).toBeCloseTo(2.99, 2);
    await write(page, '#hsInspTrimIn', 0.5);
    await press(page, 'label:has(#hsInspStart) > span');
    await expect(page.locator('#hsInspStart')).toBeFocused();
    await expect(page.locator('#hsInspTrimIn')).toHaveValue('0.50');
    await page.keyboard.type('9');
    await page.keyboard.press('Tab');
    await expect(page.locator('#hsInspDur')).toBeFocused();
    expect((await now()).start).toBeCloseTo(9, 2);
    await page.keyboard.type('2');
    await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#hsInspStart')).toBeFocused();
    expect((await now()).duration).toBeCloseTo(2, 2);
    // Il volume in dB non ha un'etichetta attorno. Si scrive subito, senza guardare se il campo è pronto.
    await page.keyboard.type('9.2');
    await press(page, '#hsInspGainDb', { at: 14 });
    await page.keyboard.type('-12');
    await page.keyboard.press('Tab');
    await expect(page.locator('#hsInspGainDb')).toHaveValue('-12.0');
    expect((await now()).start).toBeCloseTo(9.2, 2);
    expect((await now()).gain).toBeCloseTo(0.251, 2);
    await write(page, '#hsInspStart', 9.5);
    await press(page, '#hsInspGain', { at: 20 });
    expect((await now()).start).toBeCloseTo(9.5, 2);
    expect((await now()).gain).toBeLessThan(0.2);
    // Prima un punto vuoto, e subito dopo un comando.
    const zoom = await pps(page);
    await write(page, '#hsInspStart', 9.8);
    await press(page, '#hsInspector h3', { at: 4 });
    await press(page, '#hsZoomIn');
    expect(await pps(page)).toBeGreaterThan(zoom);
    expect((await now()).start).toBeCloseTo(9.8, 2);
    expect(t.errors).toEqual([]);
  });

  test('trascinare una clip, spostare la testina, allargare il pannello: il gesto continua e il numero vale', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const { voceB, campana } = await cupola(page), start = async id => (await clipOf(page, id)).start, state = () => page.evaluate(() => { const { seek, montage } = window.HSW.studioApi.state; return { seek, dockH: montage.dockH, pps: montage.pps }; });
    await clip(page, voceB).click();
    const from = await start(campana);
    await write(page, '#hsInspStart', 9);
    await press(page, at(campana), { at: 10, by: 90 });
    await expect(clip(page, campana)).toHaveClass(/selected/);
    expect(await start(campana)).toBeGreaterThan(from + 0.5);
    expect(await start(voceB)).toBeCloseTo(9, 2);
    // La stessa clip: parte da dove l'ha messa il numero.
    await clip(page, voceB).click();
    await write(page, '#hsInspStart', 14);
    await press(page, at(voceB), { at: 12, by: 60 });
    expect(await start(voceB)).toBeCloseTo(14 + 60 / (await state()).pps, 0);
    await write(page, '#hsInspStart', 15);
    await press(page, '#hsRuler', { at: 250 });
    expect((await state()).seek).toBeCloseTo(250 / (await state()).pps, 1);
    expect(await start(voceB)).toBeCloseTo(15, 2);
    await write(page, '#hsInspStart', 16);
    await press(page, '#hsDockResize', { down: -70 });
    expect((await state()).dockH).toBeGreaterThan(0);
    expect(await start(voceB)).toBeCloseTo(16, 2);
    expect(t.errors).toEqual([]);
  });

  test('anche dagli altri campi: composizione, trattamenti, punto della curva', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const { voceB } = await cupola(page), project = async () => (await studioState(page)).project;
    await openPanel(page, 'hsCompPanel');
    await write(page, '#hsCompGap', 2);
    await press(page, '#hsCompLeadIn', { at: 14 });
    await expect(page.locator('#hsCompLeadIn')).toBeFocused();
    await page.keyboard.type('1.5');
    await press(page, '#hsTabMix');
    await expect(page.locator('#hsPost')).toBeVisible();
    expect((await project()).mix).toMatchObject({ gap: 2, leadIn: 1.5 });
    // I parametri avanzati stanno in un menu: da un campo all'altro resta aperto, premendo fuori si chiude.
    const field = name => `#hsPostAdv label:has-text("${name}") input`;
    await page.locator('#hsPostAdv > summary').click();
    await write(page, field('Passa-alto'), 100);
    await press(page, field('Volume finale'), { at: 14 });
    await expect(page.locator(field('Volume finale'))).toBeFocused();
    await page.keyboard.type('-20');
    await press(page, '#hsPostHp');
    await expect(page.locator('#hsPostHp')).toBeChecked();
    await expect(page.locator(field('Volume finale'))).toBeHidden();
    expect((await project()).post).toMatchObject({ highpassHz: 100, target: -20, highpass: true });
    // Un elenco a discesa si apre e si sceglie, senza che un ridisegno lo richiuda.
    await page.locator('#hsPostAdv > summary').click();
    await write(page, field('Passa-alto'), 120);
    await press(page, '#hsPostComp');
    await page.waitForTimeout(200); // aperto si apre comunque: deve esserlo ancora, passato il momento del ridisegno
    expect(await page.locator('#hsPostComp').evaluate(n => n.matches(':open'))).toBe(true);
    await page.locator('#hsPostComp').evaluate(n => { n.dataset.before = ''; });
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await project()).post).toMatchObject({ highpassHz: 120, compress: 1 });
    await expect(page.locator('#hsPostComp[data-before]')).toHaveCount(0); // fatta la scelta, il ridisegno che aspettava arriva
    // Un punto della curva: si sposta con il numero e si elimina al primo clic.
    await page.locator('#hsTabClip').click();
    await clip(page, voceB).dblclick({ position: { x: 30, y: 12 } });
    await page.locator('#hsEnvForms [data-preset=entrata]').click();
    await page.locator(`${at(voceB)} .hs-env-pt:not(.hs-env-edge)`).first().click();
    const { points } = (await project()).edits[voceB].env;
    await write(page, '#hsEnvVal', 40);
    await press(page, '#hsEnvDel');
    expect((await project()).edits[voceB].env.points).toHaveLength(points.length - 1);
    await page.locator('#hsUndoMix').click();
    expect((await project()).edits[voceB].env.points.map(q => q.v)).toContain(0.4);
    expect(t.errors).toEqual([]);
  });

  test.describe(() => {
    test.use({ hasTouch: true });
    test('con il dito', async ({ page }) => {
      const t = track(page);
      await openApp(page);
      const { voceA, voceB } = await cupola(page), zoom = await pps(page);
      await clip(page, voceB).click();
      await write(page, '#hsInspStart', 8);
      // Scorrere non è toccare: il numero resta nel campo, che resta attivo.
      const cdp = await page.context().newCDPSession(page), r = await insp(page).locator('h3').boundingBox();
      const finger = (type, up) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: up == null ? [] : [{ x: r.x + 10, y: r.y + 10 - up }] });
      await finger('touchStart', 0); await finger('touchMove', 30); await finger('touchMove', 60);
      await page.waitForTimeout(120); await finger('touchMove', 60); await finger('touchEnd'); // il dito si ferma: altrimenti il tocco dopo ferma solo l'inerzia
      await expect(page.locator('#hsInspStart')).toBeFocused();
      await expect(page.locator('#hsInspStart')).toHaveValue('8');
      await page.locator('#hsZoomIn').tap();
      expect(await pps(page)).toBeGreaterThan(zoom);
      await write(page, '#hsInspStart', 9);
      await page.locator('#hsInspDur').tap();
      await expect(page.locator('#hsInspDur')).toBeFocused();
      await page.keyboard.type('3');
      await clip(page, voceA).tap({ position: { x: 20, y: 10 } });
      await expect(clip(page, voceA)).toHaveClass(/selected/);
      expect(await clipOf(page, voceB)).toMatchObject({ start: 9, duration: 3 });
      // Confermato con Invio, il numero lascia il fuoco: la tastiera sullo schermo si chiude.
      await page.locator('#hsInspStart').tap();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('10');
      await expect(page.locator('#hsInspStart')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#hsInspStart')).not.toBeFocused();
      expect((await clipOf(page, voceA)).start).toBeCloseTo(10, 2);
      // Un elenco a discesa si apre anche toccandone il nome, e resta aperto.
      await page.locator('#hsTabMix').tap();
      await page.locator('#hsPostAdv > summary').tap();
      await write(page, '#hsPostAdv label:has-text("Passa-alto") input', 120);
      await page.locator('label[for=hsPostComp] strong').tap();
      await page.waitForTimeout(200);
      expect(await page.locator('#hsPostComp').evaluate(n => n.matches(':open'))).toBe(true);
      await page.keyboard.press('Escape');
      expect(t.errors).toEqual([]);
    });
  });
});

// Ogni modifica ridisegna il Montaggio, e «Ripeti» lo ridisegnava a ogni giro: il comando che si sta usando resta quello, con i suoi tasti.
test.describe('Montaggio: il comando in uso', () => {
  /** Il Montaggio con un suono aggiunto a mano (Canc lo elimina) da 2 a 3 s: anche i giri di «Ripeti» sono brevi. Ne restituisce l'id. */
  const withSound = async page => {
    await openApp(page);
    await demoWithVoices(page);
    await view(page, 'montaggio');
    await page.locator('#hsAddSound').click();
    await page.locator('#hsLibrary [data-sample="passi-selciato"] button', { hasText: 'Aggiungi' }).click();
    await write(page, '#hsInspStart', 2);
    await write(page, '#hsInspDur', 1);
    await page.keyboard.press('Enter');
    return (await studioState(page)).project.freeClips[0].id;
  };
  const value = async (page, field) => +await page.locator(field).inputValue();
  const playing = page => page.evaluate(() => !!window.HSW.studioApi.state.player);
  /** Spazio fa partire l'ascolto; poi lo ferma. */
  const listens = async (page, after) => {
    for (const on of [true, false]) {
      await page.keyboard.press(' ');
      await expect.poll(() => playing(page), after).toBe(on);
    }
  };
  const isOpen = (page, list) => page.locator(list).evaluate(n => n.matches(':open'));
  /** Aspetta che Studio ne abbia un altro: 'player', l'ascolto (comincia un giro); 'timeline', la composizione (una misura è finita). */
  const another = (page, what) => page.evaluate(w => new Promise(done => {
    const S = window.HSW.studioApi.state, was = S[w], look = () => (S[w] && S[w] !== was ? setTimeout(done) : requestAnimationFrame(look));
    look();
  }), what);

  test('dopo un volume o un numero i tasti sono ancora suoi: la clip non si sposta e Canc non la elimina', async ({ page }) => {
    const t = track(page), id = await withSound(page), { start, duration } = await clipOf(page, id), effects = '.hs-track-label[data-track=effetti] input[type=range]';
    const still = async (name, more = {}) => expect(await clipOf(page, id), name).toMatchObject({ start, duration, ...more });
    for (const [name, field, use, step] of [
      ['volume della clip, col mouse', '#hsInspGain', () => press(page, '#hsInspGain', { at: 40 }), 0.5],
      ['volume generale, col mouse', '#hsMasterGain', () => press(page, '#hsMasterGain', { at: 60 }), 0.01],
      ['volume della traccia, col mouse', effects, () => press(page, effects, { at: 40 }), 0.05],
      ['volume della clip, con la tastiera', '#hsInspGain', () => page.locator('#hsInspGain').focus(), 0.5]
    ]) {
      await use();
      const from = await value(page, field);
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
      expect(await value(page, field), name).toBeCloseTo(from - 3 * step, 2);
      await page.keyboard.press('Delete');
      await still(name);
    }
    // Un numero: con le frecce, e confermato con Invio.
    const dB = await value(page, '#hsInspGainDb');
    await page.locator('#hsInspGainDb').click();
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowUp');
    expect(await value(page, '#hsInspGainDb')).toBeCloseTo(dB + 1.5, 1);
    await write(page, '#hsInspStart', 4);
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await still('inizio', { start: 4.02 });
    // Canc svuota il campo. Vuoto non è zero: lasciandolo torna il numero di prima.
    await page.keyboard.press('Delete');
    await expect(page.locator('#hsInspStart')).toHaveValue('');
    await page.keyboard.press('Tab');
    await expect(page.locator('#hsInspDur')).toBeFocused();
    await expect(page.locator('#hsInspStart')).toHaveValue('4.02');
    await page.keyboard.press('Delete');
    await press(page, '#hsInspector h3', { at: 4 });
    await expect(page.locator('#hsInspDur')).toHaveValue('1.00');
    await still('campi svuotati', { start: 4.02 });
    // Nel volume nel tempo le frecce spostavano il punto scelto.
    await clip(page, id).dblclick({ position: { x: 30, y: 12 } });
    await page.locator('#hsEnvForms [data-preset=entrata]').click();
    const points = async () => (await studioState(page)).project.edits[id].env.points, curve = await points(), master = await value(page, '#hsMasterGain');
    await press(page, '#hsMasterGain', { at: 60 });
    await page.keyboard.press('ArrowRight');
    expect(await value(page, '#hsMasterGain')).not.toBe(master);
    expect(await points()).toEqual(curve);
    // E da un pulsante del pannello Alt+frecce non accorcia la clip: qui i tasti sono della curva.
    await page.locator('#hsInspZoom').focus();
    await page.keyboard.press('Alt+ArrowLeft');
    await still('volume nel tempo', { start: 4.02 });
    expect(t.errors).toEqual([]);
  });

  test('i tasti che il comando non usa restano del Montaggio: Spazio, Annulla, Esc, Alt e frecce', async ({ page }) => {
    const t = track(page), id = await withSound(page), selected = page.locator('.hs-clip.selected');
    await press(page, '#hsInspGain', { at: 40 });
    const { gain } = await clipOf(page, id);
    expect(gain).toBeLessThan(1);
    await listens(page, 'volume');
    await page.keyboard.press('Control+z');
    expect((await clipOf(page, id)).gain).toBe(1);
    await page.keyboard.press('Control+y');
    expect((await clipOf(page, id)).gain).toBe(gain);
    await page.keyboard.press('Alt+ArrowLeft');
    expect((await clipOf(page, id)).duration).toBeCloseTo(0.9, 3);
    expect((await clipOf(page, id)).gain).toBe(gain);
    await press(page, '#hsMasterGain', { at: 60 });
    await page.keyboard.press('Escape');
    await expect(selected).toHaveCount(0);
    // Un numero confermato; finché si scrive, invece, i tasti sono del campo.
    await clip(page, id).click();
    for (const s of [3, 5]) {
      await write(page, '#hsInspStart', s);
      await page.keyboard.press('Enter');
    }
    await listens(page, 'numero');
    for (const [key, s] of [['Control+z', 3], ['Control+z', 2], ['Control+y', 3]]) {
      await page.keyboard.press(key);
      expect((await clipOf(page, id)).start, key).toBeCloseTo(s, 2);
    }
    await page.keyboard.type('7');
    await page.keyboard.press('Escape');
    await expect(selected).toHaveCount(1);
    await expect(page.locator('#hsInspStart')).toHaveValue('7');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(selected).toHaveCount(0);
    expect((await clipOf(page, id)).start).toBeCloseTo(7, 2);
    // La rotella, sul numero appena confermato, non lo cambia: si vuole solo scorrere.
    await clip(page, id).click();
    await write(page, '#hsInspStart', 2);
    await page.keyboard.press('Enter');
    await page.locator('#hsInspStart').hover();
    for (let i = 0; i < 2; i++) await page.mouse.wheel(0, 100);
    await page.waitForTimeout(150);
    await expect(page.locator('#hsInspStart')).toHaveValue('2.00');
    expect(t.errors).toEqual([]);
  });

  test('caselle, pulsanti ed elenchi: usati con il mouse, Spazio fa ascoltare; con la tastiera restano in uso', async ({ page }) => {
    const t = track(page);
    await gates(page);
    await withSound(page);
    const mute = page.locator('#hsInspMute'), M = page.locator('[data-mute=effetti]'), list = page.locator('#hsPostComp');
    await press(page, 'label:has(#hsInspMute) span');
    await listens(page, 'Silenzia');
    await expect(mute).toBeChecked();
    await M.click();
    await listens(page, 'M');
    await expect(M).toHaveAttribute('aria-pressed', 'true');
    await M.focus();
    await page.keyboard.press(' ');
    await expect(M).toHaveAttribute('aria-pressed', 'false');
    await expect(M).toBeFocused();
    await mute.focus();
    await page.keyboard.press(' ');
    await expect(mute).not.toBeChecked();
    await page.keyboard.press('Tab');
    await expect(page.locator('#hsEnvEdit')).toBeFocused();
    // Un elenco: scelta una voce con il mouse, le frecce passano alla successiva. Finito l'evento della scelta, l'elenco è ancora al suo posto:
    // in WebKit toglierlo prima, alla seconda freccia, faceva chiudere la pagina.
    await page.evaluate(() => { window.__kept = []; window.addEventListener('change', e => window.__kept.push(e.target.isConnected)); });
    await page.locator('#hsTabMix').click();
    await press(page, '#hsPostComp');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(list).toHaveValue('1');
    await list.evaluate(n => { n.dataset.before = '1'; });
    await page.keyboard.down('ArrowDown');
    await expect(page.locator('#hsPostComp[data-before]')).toHaveCount(0); // si ridisegna da sé: il tasto è ancora premuto, il mouse è fermo
    await page.keyboard.up('ArrowDown');
    await expect(list).toHaveValue('2');
    expect(await page.evaluate(() => window.__kept)).toEqual([true, true]);
    await listens(page, 'elenco');
    // Con la tastiera Spazio lo apre, ed Esc chiude l'elenco e basta.
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(list).toBeFocused();
    await page.keyboard.press(' ');
    await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(false);
    await expect(page.locator('.hs-clip.selected')).toHaveCount(1);
    expect(await playing(page)).toBe(false);
    // Fatta un'altra scelta, lo si riapre prima del ridisegno (un computer lento): l'elenco resta aperto, e si ridisegna appena lo si chiude, con
    // Esc o con il mouse (qui il tasto non si lascia: di una scelta nell'elenco la pagina sa solo che il mouse è tornato).
    for (const [left, back] of [['1', () => page.keyboard.up('Escape')], ['0', () => page.mouse.move(500, 200)]]) {
      await hold(page, 'choice');
      await list.evaluate(n => { n.dataset.before = '1'; });
      await page.keyboard.press('ArrowUp');
      await expect.poll(() => held(page, 'choice')).toBe(1);
      await page.keyboard.press(' ');
      await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(true);
      await release(page, 'choice');
      expect(await isOpen(page, '#hsPostComp')).toBe(true);
      await page.keyboard.down('Escape');
      await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(false);
      await expect(page.locator('#hsPostComp[data-before]')).toHaveCount(1);
      await back();
      await expect(page.locator('#hsPostComp[data-before]')).toHaveCount(0);
      await expect(list).toBeFocused();
      await expect(list).toHaveValue(left);
    }
    await page.keyboard.up('Escape');
    // Un browser che dà la scelta con l'elenco ancora aperto (WebKit per Windows): non è stato riaperto, e si ridisegna.
    await page.keyboard.press(' ');
    await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(true);
    await list.evaluate(n => { n.dataset.before = '1'; n.value = '1'; n.dispatchEvent(new Event('change', { bubbles: true })); });
    await expect(page.locator('#hsPostComp[data-before]')).toHaveCount(0);
    await expect(list).toHaveValue('1');
    // Fatta la scelta, si preme già altro prima del ridisegno (un computer lento): il disegno aspetta, e il pulsante non sparisce da sotto.
    const pressed = await page.evaluateHandle(() => {
      const list = document.querySelector('#hsPostComp'), button = document.querySelector('#hsTabClip');
      list.value = '2';
      list.dispatchEvent(new Event('change', { bubbles: true }));
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
      return button;
    });
    await page.waitForTimeout(100);
    expect(await pressed.evaluate(n => n.isConnected)).toBe(true);
    await pressed.evaluate(n => n.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse' })));
    await expect.poll(() => pressed.evaluate(n => n.isConnected)).toBe(false);
    expect(t.errors).toEqual([]);
  });

  test('un giro di «Ripeti», o la fine dell\'ascolto, non interrompe un numero, un trascinamento o un elenco aperto', async ({ page }) => {
    const t = track(page), id = await withSound(page), start = async () => (await clipOf(page, id)).start;
    const lap = () => another(page, 'player');
    /** Trascina il volume della clip: a metà succede qualcosa, e il gesto continua. */
    const drag = async meanwhile => {
      let half;
      await press(page, '#hsInspGain', { at: 80, by: -50, halfway: async () => { await meanwhile(); half = await value(page, '#hsInspGain'); } });
      const end = await value(page, '#hsInspGain');
      expect(half).toBeLessThan(0);
      expect(end).toBeLessThan(half);
      expect(20 * Math.log10((await clipOf(page, id)).gain)).toBeCloseTo(end, 1);
    };
    await page.locator('#hsInspLoop').click();
    await expect.poll(() => playing(page)).toBe(true);
    await write(page, '#hsInspStart', 3);
    await lap();
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    expect(await start()).toBeCloseTo(31, 2);
    await page.keyboard.type('2.5');
    await lap();
    await page.keyboard.press('Home');
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    expect(await start()).toBeCloseTo(12.5, 2);
    await write(page, '#hsInspStart', 4);
    await page.keyboard.press('Enter');
    // Un volume, poi la clip.
    await drag(lap);
    await press(page, at(id), { at: 12, by: 100, halfway: lap });
    expect(await start()).toBeCloseTo(4 + 100 / (await pps(page)), 0);
    expect(await start()).toBeGreaterThan(4.5);
    // Un elenco e una spiegazione restano aperti.
    await page.locator('#hsTabMix').click();
    await press(page, '#hsPostComp');
    await lap();
    expect(await isOpen(page, '#hsPostComp')).toBe(true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('#hsPostComp')).toHaveValue('1');
    await page.locator('#hsPostHpTech > summary').click();
    await lap();
    await expect(page.locator('#hsPostHpTech')).toHaveAttribute('open');
    await page.locator('#hsTabClip').click();
    await page.locator('#hsInspLoop').click();
    const over = () => expect.poll(() => playing(page)).toBe(false);
    await over();
    // «Solo clip» finisce mentre si scrive: i comandi dell'ascolto lo dicono, il numero resta.
    const solo = async () => { await page.locator('#hsInspSolo').click(); await expect.poll(() => playing(page)).toBe(true); };
    await solo();
    await write(page, '#hsInspStart', 1);
    await expect(page.locator('#hsPlayBtn')).toContainText('Ferma');
    await over();
    await expect(page.locator('#hsPlayBtn')).toContainText('Ascolta');
    await expect(page.locator('#hsInspSolo')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#hsListenFlag')).toHaveCount(0);
    await page.keyboard.type('5');
    await page.keyboard.press('Enter');
    expect(await start()).toBeCloseTo(15, 2);
    await solo();
    await drag(over);
    await solo();
    await page.locator('#hsTabMix').click();
    await press(page, '#hsPostComp');
    await over();
    expect(await isOpen(page, '#hsPostComp')).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => isOpen(page, '#hsPostComp')).toBe(false);
    expect(t.errors).toEqual([]);
  });

  test('ciò che ridisegna mentre si lavora: un suono importato o una misura aspettano, Esc e Ctrl+rotella applicano il numero', async ({ page }) => {
    const t = track(page);
    await gates(page);
    await openApp(page);
    const { voceB, reperire } = await cupola(page), sound = 'c-' + reperire, field = page.locator('#hsInspStart');
    const pick = x => clip(page, voceB).click({ position: { x, y: 12 } }); // ogni volta in un altro punto: due clic vicini sono un doppio clic
    /** Comincia a importare il suono da reperire e torna sulla clip; il file arriva quando lo dice il test. */
    const bring = async x => {
      await hold(page, 'decode');
      await page.locator(`.hs-missing[data-missing="${reperire}"]`).click();
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hsMissImport').click()]);
      await chooser.setFiles({ name: 'cazzuola.wav', mimeType: 'audio/wav', buffer: toneWav(330, 1) });
      await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
      await pick(x);
    };
    const arrives = async () => { await release(page, 'decode'); await expect.poll(async () => !!await clipOf(page, sound)).toBe(true); };
    await bring(12);
    await write(page, '#hsInspStart', 1);
    await arrives();
    await page.keyboard.type('2');
    await expect(field).toHaveValue('12');
    await page.keyboard.press('Enter');
    expect((await clipOf(page, voceB)).start).toBeCloseTo(12, 2);
    // Arrivato il suono, la clip scelta è quella nuova: il volume che si regolava era dell'altra.
    await expect(clip(page, sound)).toHaveClass(/selected/);
    await page.locator('#hsUndoMix').click();
    await page.locator('#hsUndoMix').click();
    await bring(36);
    await press(page, '#hsInspGain', { at: 40 });
    await expect(page.locator('#hsInspGain')).toBeFocused();
    await arrives();
    await expect(clip(page, sound)).toHaveClass(/selected/);
    await expect(page.locator('#hsInspGain')).not.toBeFocused();
    // Ctrl+rotella: il numero vale, la clip si vede già lì e il campo resta in uso.
    await pick(60);
    const zoom = await pps(page), box = await page.locator('#hsScroller').boundingBox();
    await write(page, '#hsInspStart', 5);
    await page.mouse.move(box.x + 400, box.y + 60);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect.poll(() => pps(page)).toBeGreaterThan(zoom);
    expect((await clipOf(page, voceB)).start).toBeCloseTo(5, 2);
    expect(await clip(page, voceB).evaluate(n => parseFloat(n.style.left))).toBeCloseTo(5 * await pps(page), 0);
    await expect(field).toBeFocused();
    // La finestra si abbassa: le tracce la seguono quando si è finito, anche se il numero è rimasto quello.
    const height = () => clip(page, voceB).evaluate(n => n.offsetHeight), before = await height();
    await write(page, '#hsInspStart', 5);
    await page.setViewportSize({ width: 1366, height: 560 });
    await page.waitForTimeout(400); // il ridisegno arriva 0,2 s dopo l'ultimo cambio di misura
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('5');
    await page.keyboard.press('Tab');
    await expect(page.locator('#hsInspDur')).toBeFocused();
    await expect.poll(height).toBeLessThan(before);
    await page.setViewportSize({ width: 1366, height: 768 });
    await expect.poll(height).toBe(before);
    // Esc nel volume nel tempo: il numero vale, e la tastiera riparte dalla clip.
    await clip(page, voceB).dblclick({ position: { x: 30, y: 12 } });
    await page.locator('#hsEnvForms [data-preset=entrata]').click();
    await page.locator(`${at(voceB)} .hs-env-pt:not(.hs-env-edge)`).first().click();
    await write(page, '#hsEnvVal', 40);
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsEnvVal')).toHaveCount(0);
    expect((await studioState(page)).project.edits[voceB].env.points.map(p => p.v)).toContain(0.4);
    await expect(clip(page, voceB)).toBeFocused();
    // Esc nei parametri avanzati: si chiudono, e la tastiera riparte dal loro pulsante.
    await page.locator('#hsTabMix').click();
    await page.locator('#hsPostAdv > summary').click();
    await write(page, '#hsPostAdv label:has-text("Passa-alto") input', 110);
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsPostAdv')).not.toHaveAttribute('open');
    await expect(page.locator('#hsPostAdv > summary')).toBeFocused();
    await expect(page.locator('#hsPostHpTech')).toContainText('110 Hz');
    // Una misura finisce mentre si regola il volume generale: quella delle voci, che un progetto precedente non ha, poi quella del mix.
    await page.evaluate(async () => {
      const A = await import(new URL('custom/studio/audio.js', document.baseURI).href);
      for (const k of window.HSW.studioApi.state.project.takes) { delete k.lufs; A.forgetBuffer('audio:' + k.audio); }
    });
    for (const [what, start] of [['decode', '#hsPostLevel'], ['render', '#hsMeasureBtn']]) {
      await hold(page, what);
      await page.locator(start).click();
      await expect.poll(() => held(page, what)).toBeGreaterThan(0);
      let half;
      await press(page, '#hsMasterGain', { at: 70, by: -50, halfway: async () => {
        await Promise.all([another(page, 'timeline'), release(page, what)]);
        half = await value(page, '#hsMasterGain');
      } });
      expect(await value(page, '#hsMasterGain')).toBeLessThan(half);
    }
    await expect(page.locator('#hsPostResult')).toContainText('LUFS');
    expect(t.errors).toEqual([]);
  });
});
