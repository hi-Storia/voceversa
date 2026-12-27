// Hi-Storia Studio: ancoraggi, partitura, take, composizione, WAV, progetto.
// La voce è simulata con file WAV deterministici (toni a 440/660/880 Hz):
// la prova con un microfono fisico è descritta in docs/studio/SVILUPPO.md.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { openApp, editor, newDoc, setContent, storedDocs, download, track } from './helpers.mjs';
import { exportAudio, openScore, openBrano, exportMenu, idbCount, view, externalEdit } from './studio-helpers.mjs';
import { toneFile, readWav, rms, toneLevel } from './audio-fixtures.mjs';

const VOICE = { A: toneFile('voce-a.wav', 440, 2.0), A2: toneFile('voce-a-2.wav', 440, 2.5), B: toneFile('voce-b.wav', 660, 1.5), C: toneFile('voce-c.wav', 880, 1.0) };

// Studio è sempre disponibile: qui si apre il pannello Partitura.
const enableStudio = openScore;
const state = page => page.evaluate(() => {
  const S = window.HSW.studioApi.state;
  return JSON.parse(JSON.stringify({ project: S.project, brani: S.resolved.brani.map(b => ({ id: b.id, letter: b.letter, text: b.text, hash: b.hash })), orphans: S.resolved.orphans }));
});
async function waitResolved(page) { await page.waitForTimeout(400); return state(page); }
async function caretIn(page, text, where = 'start') {
  await page.evaluate(([text, where]) => {
    const ed = document.querySelector('.paper-editor-input');
    ed.focus();
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const i = w.currentNode.data.indexOf(text);
      if (i >= 0) {
        const r = document.createRange();
        r.setStart(w.currentNode, where === 'end' ? i + text.length : i);
        r.collapse(true);
        getSelection().removeAllRanges(); getSelection().addRange(r);
        return;
      }
    }
    throw new Error('testo non trovato: ' + text);
  }, [text, where]);
}
async function exportAsMd(page) { return download(page, () => exportMenu(page, 'exportMdBtn')); }
async function demo(page) {
  await enableStudio(page);
  await page.locator('#hsDemoBtn').click();
  await expect(page.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  await expect(page.locator('.hs-brano')).toHaveCount(3);
}
async function importTake(page, letter, file) {
  await page.locator('.hs-rec-item', { hasText: '' }).nth('ABC'.indexOf(letter)).click();
  await page.locator('#hsImportAudio').setInputFiles(file);
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
}
async function recordDemoVoices(page) {
  await page.locator('#hsNav [data-view=registrazione]').click();
  await importTake(page, 'A', VOICE.A);
  await importTake(page, 'B', VOICE.B);
  await importTake(page, 'C', VOICE.C);
}

test.describe('Studio', () => {
  test('solo scrittura: ambienti sempre disponibili, nessun dato di Studio finché non serve', async ({ page }) => {
    await openApp(page);
    await expect(page.locator('#hsStudioBtn')).toHaveCount(0);
    await expect(page.locator('#hsNav')).toBeVisible();
    await expect(page.locator('#hsNav [data-view=scrittura]')).toHaveClass(/active/);
    await expect(page.locator('#hsAside')).toBeHidden();
    await expect(page.locator('#hsScoreBtn')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.hs-margin')).toHaveCount(0);
    expect(await page.evaluate(() => window.HSW.problems)).toEqual([]);
    // Scrivere e visitare gli altri ambienti non crea progetti né audio.
    await newDoc(page);
    await page.keyboard.type('Solo un testo da scrivere.');
    await view(page, 'registrazione');
    await expect(page.locator('#hsRecord')).toContainText('Ancora nessun brano');
    await view(page, 'montaggio');
    await view(page, 'scrittura');
    await page.waitForTimeout(600);
    expect(await idbCount(page)).toEqual({ audio: 0, projects: 0 });
    // Le esportazioni audio spiegano che cosa manca.
    await page.locator('#hswExportBtn').click();
    await expect(page.locator('#hswExportMenu [data-export=audio-narrazione]')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#hswExportMenu [data-export=audio-narrazione]')).toContainText('Serve almeno un brano');
    await page.keyboard.press('Escape');
    // Le esportazioni del testo non contengono marcatori né indicazioni.
    await demo(page);
    const md = await exportAsMd(page);
    expect(md.buffer.toString('utf8')).not.toMatch(/hs-brano|Passi|Ambiente/);
  });

  test('ancoraggi: modifica, divisione, titolo, unione, annulla, ricarica', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await enableStudio(page);
    await setContent(page, '<p>Primo brano di prova.</p><p>Secondo brano di prova.</p><p>Terzo brano di prova.</p>');
    await page.locator('#hsMarkAllBtn').click();
    let s = await waitResolved(page);
    expect(s.brani.map(b => b.letter)).toEqual(['A', 'B', 'C']);
    const ids = s.brani.map(b => b.id);
    await expect(page.locator('.hs-mbar')).toHaveCount(3);

    // Modifica del testo alla fine del brano A e paragrafo diviso al suo interno: stessi brani, A comprende tutto.
    await caretIn(page, 'Primo brano', 'end');
    await page.keyboard.type(' modificato');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Aggiunta al brano A,');
    s = await waitResolved(page);
    expect(s.brani.map(b => b.id)).toEqual(ids);
    expect(s.brani[0].text).toBe('Primo brano modificato\nAggiunta al brano A, di prova.');
    expect(s.orphans).toEqual([]);
    // Un a capo alla fine di A apre un paragrafo libero, che non entra in A.
    await caretIn(page, 'di prova.', 'end'); // il primo: fine del brano A
    await page.keyboard.press('Enter');
    await page.keyboard.type('Testo libero fra A e B.');
    s = await waitResolved(page);
    expect(s.brani[0].text).toBe('Primo brano modificato\nAggiunta al brano A, di prova.');
    expect(s.brani[1].text).toBe('Secondo brano di prova.');

    // Indicazione sul brano B, poi B diventa un titolo (l'editor ricrea il blocco).
    await page.locator(`.hs-brano[data-brano="${ids[1]}"] [data-add-cue]`).click();
    await page.locator('.hs-cue-form input[name=note]').fill('Passi lontani');
    await page.locator('.hs-cue-form button[type=submit]').click();
    await caretIn(page, 'Secondo brano');
    await page.locator('#fmtH2').click();
    s = await waitResolved(page);
    expect(s.brani.map(b => b.id)).toEqual(ids);
    expect(s.brani[1].text).toBe('Secondo brano di prova.');
    await expect(editor(page).locator('h2')).toHaveText('Secondo brano di prova.');
    expect(await editor(page).innerHTML()).not.toContain('data-hs-brano'); // nessun marcatore nel documento

    // Unione dei paragrafi di B e C (Backspace a inizio paragrafo): i due brani restano distinti, a metà riga.
    await page.locator(`.hs-brano[data-brano="${ids[2]}"] [data-add-cue]`).click();
    await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
    await page.locator('.hs-cue-form input[name=note]').fill('Chiusa');
    await page.locator('.hs-cue-form button[type=submit]').click();
    await caretIn(page, 'Terzo brano');
    await page.keyboard.press('Backspace');
    s = await waitResolved(page);
    expect(s.brani.map(b => b.id)).toEqual(ids);
    expect(s.brani[2].text).toBe('Terzo brano di prova.');
    expect(s.orphans).toEqual([]);
    await expect(page.locator(`.hs-mtick-start[data-brano="${ids[2]}"]`)).toHaveCount(1); // confine a metà riga

    // Annulla: i paragrafi tornano separati, i brani restano gli stessi.
    await page.locator('#undoBtn').click();
    s = await waitResolved(page);
    expect(s.brani.map(b => b.id)).toEqual(ids);
    expect(s.orphans).toEqual([]);
    await expect(page.locator(`.hs-mtick-start[data-brano="${ids[2]}"]`)).toHaveCount(0);

    // Ricarica: brani e indicazioni ritrovati.
    await page.reload();
    await expect(page.locator('html.hs-studio-ready')).toBeAttached();
    s = await waitResolved(page);
    expect(s.brani.map(b => b.id)).toEqual(ids);
    expect(s.brani.map(b => b.text)).toEqual(['Primo brano modificato\nAggiunta al brano A, di prova.', 'Secondo brano di prova.', 'Terzo brano di prova.']);
    expect(s.project.cues.map(c => c.note)).toEqual(['Passi lontani', 'Chiusa']);
  });

  test('brano scollegato: ricollegamento esplicito senza perdere indicazioni', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await enableStudio(page);
    await setContent(page, '<p>Uno.</p><p>Due due due.</p>');
    await page.locator('#hsMarkAllBtn').click();
    let s = await waitResolved(page);
    const b = s.brani[1].id;
    await page.locator(`.hs-brano[data-brano="${b}"] [data-add-cue]`).click();
    await page.locator('.hs-cue-form select[name=type]').selectOption('interpretazione');
    await page.locator('.hs-cue-form input[name=note]').fill('Lento');
    await page.locator('.hs-cue-form button[type=submit]').click();
    // Riscritto altrove (fuori da Studio): nessun riaggancio automatico possibile.
    await externalEdit(page, [['<p>Due due due.</p>', '<p>Un testo completamente nuovo.</p>']]);
    await enableStudio(page);
    s = await waitResolved(page);
    expect(s.orphans).toEqual([b]);
    expect(s.project.cues.find(c => c.brano === b).note).toBe('Lento');
    await caretIn(page, 'completamente');
    await page.locator(`.hs-orphan[data-brano="${b}"] button`, { hasText: 'Collega' }).click();
    s = await waitResolved(page);
    expect(s.orphans).toEqual([]);
    expect(s.brani[1].id).toBe(b);
    expect(s.brani[1].text).toBe('Un testo completamente nuovo.');
    expect(s.project.cues.find(c => c.brano === b).note).toBe('Lento');
  });

  test('partitura: indicazioni con e senza campione, anteprima, modifica e rimozione', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    await demo(page);
    const cards = page.locator('.hs-brano');
    // Vista compatta: ogni brano dice quante indicazioni ha; le indicazioni complete sono del brano scelto.
    await expect(cards.nth(0)).toContainText('4 indicazioni');
    await expect(await openBrano(page, 0)).toContainText('Ambiente');
    await expect(await openBrano(page, 1)).toContainText('Passi sul selciato');
    await expect(cards.nth(0)).not.toHaveClass(/expanded/);
    await expect(await openBrano(page, 2)).toContainText('Pausa');
    // Intenzione senza campione.
    await cards.nth(2).locator('[data-add-cue]').click();
    await page.locator('.hs-cue-form input[name=note]').fill('Una porta si chiude');
    await page.locator('.hs-cue-form input[name=hs-position][value=fine]').check();
    await page.locator('.hs-cue-form button[type=submit]').click();
    await expect(cards.nth(2)).toContainText('suono da scegliere');
    // Anteprima di un campione della biblioteca.
    await (await openBrano(page, 1)).locator('.hs-cue button[title="Ascolta il suono"]').first().click();
    await page.waitForTimeout(300);
    // Modifica: si sceglie il campione.
    await (await openBrano(page, 2)).locator('.hs-cue', { hasText: 'Una porta si chiude' }).locator('button[title=Modifica]').click();
    await page.locator('.hs-cue-form select[name=sample]').selectOption('porta-legno');
    await page.locator('.hs-cue-form button[type=submit]').click();
    await expect(cards.nth(2)).toContainText('Porta di legno');
    await page.reload();
    await expect(await openBrano(page, 2)).toContainText('Porta di legno');
    await page.locator('.hs-brano').nth(2).locator('.hs-cue', { hasText: 'Una porta si chiude' }).locator('.hs-danger').click();
    await expect(page.locator('.hs-brano').nth(2)).not.toContainText('Una porta');
    expect(t.errors).toEqual([]);
    expect(t.external).toEqual([]);
  });

  test('registrazione: take multiple conservate, scelta, testo cambiato', async ({ page }) => {
    await openApp(page);
    await demo(page);
    await page.locator('#hsNav [data-view=registrazione]').click();
    await expect(page.locator('.hs-reading')).toContainText('Era una mattina');
    await expect(page.locator('.hs-direction')).toContainText('Tono calmo');
    await importTake(page, 'A', VOICE.A);
    await importTake(page, 'A', VOICE.A2);
    await expect(page.locator('.hs-take')).toHaveCount(2);
    let s = await state(page);
    const takesA = s.project.takes.filter(t => t.brano === 'bdemoa');
    expect(takesA.map(t => +t.duration.toFixed(2))).toEqual([2, 2.5]);
    expect(s.project.selectedTakes.bdemoa).toBe(takesA[0].id); // la prima resta scelta
    await page.locator('.hs-take').nth(1).locator('input[type=radio]').check();
    s = await state(page);
    expect(s.project.selectedTakes.bdemoa).toBe(takesA[1].id);
    // Il testo cambia dopo la registrazione: la take resta e viene segnalata.
    await page.locator('#hsNav [data-view=scrittura]').click();
    await caretIn(page, 'come tante altre', 'end');
    await page.keyboard.type(' di primavera');
    await page.waitForTimeout(400);
    await expect(page.locator('.hs-brano').first().locator('.hs-take-state')).toHaveAttribute('title', /versione precedente del testo/);
    await page.locator('#hsNav [data-view=registrazione]').click();
    await expect(page.locator('.hs-take .hs-warn')).toHaveCount(2);
    s = await state(page);
    expect(s.project.takes.length).toBe(2);
    await page.reload();
    await view(page, 'registrazione');
    await page.locator('.hs-rec-item').first().click();
    await expect(page.locator('.hs-take')).toHaveCount(2);
  });

  test('composizione: posizioni, pause, attese, ambienti e durata', async ({ page }) => {
    await openApp(page);
    await demo(page);
    await recordDemoVoices(page);
    await page.locator('#hsNav [data-view=montaggio]').click();
    const tl = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));
    const clip = (kind, brano) => tl.clips.find(c => c.kind === kind && c.brano === brano);
    const near = (a, b) => expect(a).toBeCloseTo(b, 2);
    near(clip('voce', 'bdemoa').start, 0.5);
    near(clip('voce', 'bdemoa').duration, 2.0);
    // Progetto nuovo: intervallo fra le registrazioni di 1 s (era 0,6 s fino al formato 3).
    near(clip('effetto', 'bdemob').start, 3.5);      // passi all'inizio di B
    near(clip('voce', 'bdemob').start, 6.5);         // la voce attende la fine dei passi (3 s)
    near(clip('voce', 'bdemoc').start, 10.0);        // pausa di 2 s prima di C (sostituisce l'intervallo)
    near(clip('effetto', 'bdemoc').start, 11.3);     // campana alla fine di C + 0,3 s
    const amb = clip('ambiente', 'bdemoa');
    near(amb.start, 0); near(amb.start + amb.duration, 9.5); expect(amb.loop).toBe(true);
    near(tl.duration, 19.8);
    expect(tl.warnings).toEqual([]);
    await expect(page.locator('.hs-clip-voce')).toHaveCount(3);
    await expect(page.locator('.hs-clip-effetto')).toHaveCount(2);
    await expect(page.locator('.hs-clip-ambiente')).toHaveCount(1);
    await expect(page.locator('.hs-sec-pausa')).toHaveCount(1);
    // Ascolto: parte e si ferma.
    await page.locator('#hsPlayBtn').click();
    await expect(page.locator('#hsPlayBtn')).toContainText('Ferma');
    await page.waitForTimeout(600);
    await page.locator('#hsPlayBtn').click();
    await expect(page.locator('#hsPlayBtn')).toContainText('Ascolta');
  });

  test('esportazione WAV: file valido e suoni nei punti previsti', async ({ page }) => {
    await openApp(page);
    await demo(page);
    await recordDemoVoices(page);
    await page.locator('#hsNav [data-view=montaggio]').click();
    const f = await exportAudio(page, 'master');
    expect(f.name).toBe('una-mattina-in-piazza-esempio-master.wav');
    const w = readWav(f.buffer);
    expect(w.format).toBe(1); expect(w.channels).toBe(2); expect(w.rate).toBe(44100); expect(w.bits).toBe(16);
    expect(w.riffSize).toBe(w.fileSize - 8);
    expect(Math.abs(w.duration - 19.8)).toBeLessThan(0.001); // intervallo di 1 s (progetto nuovo)
    const L = w.left, R = w.rate;
    expect(toneLevel(L, R, 440, 1.0, 2.0)).toBeGreaterThan(0.25);   // voce A
    expect(toneLevel(L, R, 660, 1.0, 2.0)).toBeLessThan(0.01);
    expect(toneLevel(L, R, 660, 6.8, 7.8)).toBeGreaterThan(0.25);   // voce B dopo i passi
    expect(toneLevel(L, R, 660, 4.4, 5.9)).toBeLessThan(0.01);      // durante i passi la voce tace
    expect(rms(L, R, 3.55, 5.9)).toBeGreaterThan(0.005);             // i passi ci sono
    expect(toneLevel(L, R, 880, 10.2, 10.8)).toBeGreaterThan(0.25); // voce C
    expect(rms(L, R, 9.55, 9.95)).toBeLessThan(0.003);               // pausa: silenzio
    expect(rms(L, R, 11.4, 12.9)).toBeGreaterThan(0.02);             // campana
    expect(rms(L, R, 0.1, 0.45)).toBeGreaterThan(0.002);             // ambiente prima della voce
    let peak = 0; for (const v of L) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(1);
  });

  test('progetto .vove: riapertura in un browser pulito', async ({ page, browser }) => {
    await openApp(page);
    await demo(page);
    await recordDemoVoices(page);
    await page.locator('#hsNav [data-view=scrittura]').click();
    const zip = await download(page, () => exportMenu(page, 'project'));
    expect(zip.name).toBe('una-mattina-in-piazza-esempio.vove');
    const orig = await state(page);
    const origTl = await page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));

    const ctx = await browser.newContext({ acceptDownloads: true });
    const fresh = await ctx.newPage();
    const t = track(fresh);
    await openApp(fresh);
    expect((await storedDocs(fresh)).docs.length).toBe(1);
    await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    await expect(fresh.locator('#hsAside')).toBeVisible(); // progetto con brani: la Partitura si apre
    const s = await waitResolved(fresh);
    expect(s.brani.map(b => b.text)).toEqual(orig.brani.map(b => b.text));
    expect(s.project.cues.length).toBe(orig.project.cues.length);
    expect(s.project.takes.map(t => +t.duration.toFixed(3))).toEqual(orig.project.takes.map(t => +t.duration.toFixed(3)));
    await fresh.locator('#hsNav [data-view=montaggio]').click();
    const tl = await fresh.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));
    expect(tl.clips.map(c => [c.kind, +c.start.toFixed(3), +c.duration.toFixed(3)])).toEqual(origTl.clips.map(c => [c.kind, +c.start.toFixed(3), +c.duration.toFixed(3)]));
    const wav = await exportAudio(fresh, 'master');
    expect(readWav(wav.buffer).duration).toBeCloseTo(origTl.duration, 2);
    // Dopo la riapertura si continua a lavorare: nuova take su un brano già registrato.
    await fresh.locator('#hsNav [data-view=registrazione]').click();
    await importTake(fresh, 'B', VOICE.A2);
    await expect(fresh.locator('.hs-take')).toHaveCount(2);
    expect(t.external).toEqual([]);
    await ctx.close();
  });

  test('errore di salvataggio: nessuna falsa conferma, registrazione recuperabile', async ({ page }) => {
    await openApp(page);
    await demo(page);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v) {
        if (this.name === 'audio') throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
        return put.apply(this, arguments);
      };
    });
    await page.locator('#hsNav [data-view=registrazione]').click();
    await page.locator('#hsImportAudio').setInputFiles(VOICE.A);
    await expect(page.locator('#hsRecStatus')).toHaveText('La take NON è stata salvata (Spazio esaurito (simulato)).');
    await expect(page.locator('#hsAskOk')).toHaveText('Scarica la registrazione');
    expect((await download(page, () => page.locator('#hsAskOk').click())).buffer.equals(fs.readFileSync(VOICE.A))).toBe(true);
    expect((await state(page)).project.takes).toEqual([]);
    await expect(page.locator('.hs-take')).toHaveCount(0);
  });

  test('"Elimina i documenti da questo browser" rimuove anche le registrazioni', async ({ page }) => {
    await openApp(page);
    await demo(page);
    await page.locator('#hsNav [data-view=registrazione]').click();
    await importTake(page, 'A', VOICE.A);
    const count = () => page.evaluate(() => new Promise(res => {
      const r = indexedDB.open('hi-storia-studio');
      r.onsuccess = () => { const t = r.result.transaction(['audio', 'projects']); const a = t.objectStore('audio').count(), p = t.objectStore('projects').count(); t.oncomplete = () => { res([a.result, p.result]); r.result.close(); }; };
    }));
    expect((await count())[0]).toBe(1);
    await page.locator('#hsNav [data-view=scrittura]').click();
    await page.locator('#hswPrivacyBtn').click();
    await page.locator('#hswClearBtn').click();
    await page.locator('#confirmOk').click();
    await expect.poll(count).toEqual([0, 0]);
  });
});

for (const vp of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1024, height: 600 }, { width: 412, height: 915 }]) {
  test.describe(`Studio a ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });
    test('barre senza sovrapposizioni, ambienti raggiungibili', async ({ page }) => {
      await openApp(page);
      await enableStudio(page);
      await page.locator('#hsDemoBtn').click();
      await expect(page.locator('.hs-brano')).toHaveCount(3);
      for (const view of ['scrittura', 'registrazione', 'montaggio']) {
        await page.locator(`#hsNav [data-view=${view}]`).click();
        const boxes = await page.locator('.top-bar button:visible').evaluateAll(bs => bs.map(b => { const r = b.getBoundingClientRect(); return [b.id || b.dataset.view, r.left, r.right, r.top, r.bottom]; }).filter(x => x[2] - x[1] > 0));
        for (const a of boxes) for (const b of boxes) if (a !== b && a[3] < b[4] - 1 && b[3] < a[4] - 1) expect(a[2] <= b[1] + 1 || b[2] <= a[1] + 1, `${view}: ${a[0]} / ${b[0]}`).toBe(true);
        for (const a of boxes) expect(a[2], a[0]).toBeLessThanOrEqual(vp.width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
      await page.locator('#hsNav [data-view=registrazione]').click();
      await expect(page.locator('#hsRecBtn')).toBeInViewport();
      await page.locator('#hsNav [data-view=montaggio]').click();
      await expect(page.locator('#hsPlayBtn')).toBeInViewport();
      await expect(page.locator('#hsExportAudio')).toBeInViewport();
    });
  });
}
