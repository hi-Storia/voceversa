// Rifinitura della UI del Montaggio (08/12/2026): messaggi, accesso al volume nel tempo,
// un solo comando d'uscita, riepiloghi brevi, sincronizzazione fuori dalla voce,
// ripristini che dicono che cosa tolgono, leggibilità a tre misure, ascolto in corso.
// Progetto: la Cupolotta del Montaggio (tests/cupolotta.mjs, cupolaMontaggio).
import { test, expect } from '@playwright/test';
import { openApp } from './helpers.mjs';
import { studioState, menuItem } from './studio-helpers.mjs';
import { cupolaMontaggio } from './cupolotta.mjs';

test.describe.configure({ timeout: 150_000 });

const clip = (page, id) => page.locator(`.hs-clip[data-clip="${id}"]`);
const pick = async (page, id) => { await clip(page, id).scrollIntoViewIfNeeded(); await clip(page, id).click({ position: { x: 12, y: 10 } }); };
const box = async (page, sel) => (await page.locator(sel).boundingBox());
const mo = (page, fn, arg) => page.evaluate(async ([fn, arg]) => {
  const Mo = await import(new URL('custom/studio/montage.js', location.href).href);
  const S = window.HSW.studioApi.state;
  if (fn === 'seek') { S.seek = arg; Mo.renderMix(); }
  if (fn === 'status') Mo.setMixStatus(arg.msg, arg.kind, arg.opts || {});
  return null;
}, [fn, arg]);
async function setup(page) {
  await openApp(page);
  return cupolaMontaggio(page);
}

test.describe('Rifinitura del Montaggio', () => {
  test('messaggi: conferme che spariscono senza cambiare la timeline; problemi che restano finché non si chiudono', async ({ page }) => {
    await setup(page);
    // La conferma dell'ultimo suono assegnato: nella barra di stato, annunciata, non sotto la timeline.
    const st = page.locator('#hsMixStatus');
    await expect(st).toBeVisible();
    await expect(st).toHaveAttribute('role', 'status');
    await expect(st).toContainText('assegnato');
    expect(await st.evaluate(n => !!n.closest('.status-left'))).toBe(true);
    await expect(page.locator('#hsMix #hsMixStatus')).toHaveCount(0);
    await expect(page.locator('#hsStatusInfo')).toBeHidden(); // il riepilogo torna quando il messaggio sparisce
    const tl0 = (await box(page, '#hsScroller')).height;
    await expect(st).toBeHidden({ timeout: 9000 });
    await expect(page.locator('#hsStatusInfo')).toBeVisible();
    expect((await box(page, '#hsScroller')).height).toBe(tl0); // nessun cambio d'altezza della timeline
    // Un problema: resta oltre il tempo delle conferme, con il comando per chiuderlo.
    await mo(page, 'status', { msg: 'Impossibile importare «x.wav»: file danneggiato. Il suono resta da reperire.', kind: 'error' });
    await expect(st).toBeVisible();
    await page.waitForTimeout(6000);
    await expect(st).toContainText('Impossibile importare');
    await page.locator('#hsMixStatusClose').click();
    await expect(st).toBeHidden();
    // Gli avvisi da tenere (per esempio un picco all'esportazione) restano allo stesso modo.
    await mo(page, 'status', { msg: 'Il mix supera 0 dBTP', kind: 'warn', opts: { keep: true } });
    await page.waitForTimeout(7500);
    await expect(st).toContainText('0 dBTP');
    // Un'operazione in corso resta finché non viene sostituita.
    await mo(page, 'status', { msg: 'Importazione…', kind: 'busy' });
    await page.waitForTimeout(5000);
    await expect(st).toContainText('Importazione');
    // I materiali da reperire e da sincronizzare restano nel loro posto, non nei messaggi.
    await expect(page.locator('#hsChecksBtn')).toContainText('da controllare');
  });

  test('volume nel tempo: accesso esplicito, un solo «Fine», istruzione unica, riepilogo breve, punto con la sua riga', async ({ page }) => {
    const ids = await setup(page);
    await pick(page, ids.ambiente);
    // Accesso: «Modifica», con la miniatura e lo stato; il nome accessibile dice che apre l'editor.
    const open = page.locator('#hsEnvEdit');
    await expect(open).toContainText('Modifica');
    await expect(open).toHaveAttribute('aria-label', /^Modifica il volume nel tempo \(ora: /);
    await expect(open.locator('svg.hs-env-mini')).toHaveCount(1);
    await expect(page.locator('#hsInspector .hs-pgroup', { hasText: 'Volume nel tempo' })).toBeVisible();
    // Posizione dei comandi d'ascolto rispetto al pannello (il pannello può cambiare altezza).
    const rel = async () => { const p = await box(page, '#hsInspPlay'), d = await box(page, '#hsDock'); return { x: p.x - d.x, y: p.y - d.y }; };
    const play0 = await rel();
    await open.click();
    // Un solo comando d'uscita, nell'intestazione, al posto di «Deseleziona»; l'ascolto resta lì.
    await expect(page.locator('#hsInspClose')).toHaveCount(0);
    await expect(page.locator('#hsEnvEdit')).toHaveCount(1);
    await expect(page.locator('.hs-insp-head #hsEnvEdit')).toHaveText(/Fine/);
    await expect(page.locator('#hsEnvMode')).toBeVisible();
    expect(await page.locator('#hsEnvMode').evaluate(n => n.tagName)).toBe('SPAN'); // un'indicazione, non un pulsante
    const play1 = await rel();
    expect(Math.abs(play1.y - play0.y)).toBeLessThan(2);
    expect(Math.abs(play1.x - play0.x)).toBeLessThan(60);
    // Una sola istruzione (nel pannello), nessuna sotto la timeline o nella barra di stato.
    await expect(page.getByText('Clic sulla linea', { exact: false })).toHaveCount(1);
    await expect(page.locator('#hsMixStatus')).not.toContainText('Clic sulla linea');
    // Le forme: nessuna sembra applicata, né al passaggio né al fuoco.
    await page.locator('.hs-env-form[data-preset="crescendo"]').hover();
    await page.locator('.hs-env-form[data-preset="entrata"]').focus();
    expect(await page.locator('.hs-env-form[aria-pressed], .hs-env-form.on, .hs-env-form.selected').count()).toBe(0);
    // Riepilogo breve dopo una forma e una modifica a mano: «Curva personalizzata · n punti», non il nome della forma.
    await page.locator('.hs-env-form[data-preset="entrata-uscita"]').click();
    const pts = page.locator(`.hs-clip[data-clip="${ids.ambiente}"] .hs-env-pt[data-i]:not(.hs-env-edge)`);
    const hDock0 = (await box(page, '#hsDock')).height;
    await pts.first().click();
    await expect(page.locator('#hsEnvPos')).toBeVisible();
    // La riga del punto prende il posto dell'istruzione: l'altezza del pannello non cambia.
    expect(Math.abs((await box(page, '#hsDock')).height - hDock0)).toBeLessThanOrEqual(2);
    await expect(page.locator('#hsEnvHint')).toHaveCount(0);
    await expect(page.locator('label', { has: page.locator('#hsEnvPos') })).toContainText('Posizione nella composizione');
    await expect(page.locator('#hsEnvPos')).toHaveAttribute('aria-describedby', 'hsEnvPosWhy');
    await page.locator('#hsEnvVal').fill('40');
    await page.locator('#hsEnvVal').press('Enter');
    await expect(page.locator('#hsEnvState')).toHaveText(/^Curva personalizzata · \d+ punti(, \d+ nelle parti tagliate)?$/);
    await expect(page.locator('#hsEnvState')).not.toContainText('Entrata e uscita');
    // Menu «Altre»: Esc lo chiude e la modalità resta; un secondo Esc esce; torna «Deseleziona».
    await page.locator('#hsEnvMore summary').click();
    await expect(page.locator('#hsEnvReset')).toBeVisible();
    await expect(page.locator('#hsEnvReset')).toContainText('Restano posizione, tagli e volume');
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsEnvReset')).toBeHidden();
    await expect(page.locator('#hsEnvMode')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hsEnvMode')).toHaveCount(0);
    await expect(page.locator('#hsInspClose')).toBeVisible();
    // Passaggio a un'altra clip dalla modalità: la modalità finisce, il pannello mostra l'altra clip.
    await page.locator('#hsEnvEdit').click();
    await pick(page, ids.campana);
    await expect(page.locator('#hsEnvMode')).toHaveCount(0);
    await expect(page.locator('#hsInspector h3')).toHaveText('Campana del mattino');
    expect((await studioState(page)).project.edits[ids.ambiente].env.points.length).toBeGreaterThan(2); // la curva resta
  });

  test('sincronizzazione alla testina: fuori dalla voce chiede conferma e dice la conseguenza; dentro la voce no', async ({ page }) => {
    const ids = await setup(page);
    // La voce del brano dell'effetto, dalla composizione.
    const vb = await page.evaluate(() => { const c = window.HSW.studioApi.compose().clips; const p = c.find(x => x.track === 'effetti' && x.sync); const v = c.find(x => x.kind === 'voce' && x.brano === p.brano); return { start: v.start, end: v.start + v.duration }; });
    await pick(page, ids.punto);
    // Inizio della composizione (0:00): prima della voce del brano B.
    await mo(page, 'seek', 0);
    await page.locator('#hsSyncHere').click();
    await expect(page.locator('#hsAsk')).toContainText('prima dell’inizio della voce del brano B');
    await expect(page.locator('#hsAsk')).toContainText('Resterebbe legato al brano B');
    await page.locator('#hsAskCancel').click();
    expect(((await studioState(page)).project.edits[ids.punto] || {}).sync).toBeUndefined();
    await expect(page.locator('#hsMixStatus')).toContainText('Sincronizzazione annullata');
    // Dopo la voce: lo stesso, con «dopo la fine».
    await mo(page, 'seek', vb.end + 2);
    await page.locator('#hsSyncHere').click();
    await expect(page.locator('#hsAsk')).toContainText('dopo la fine della voce del brano B');
    // Confermando, la posizione scelta resta quella (non viene corretta).
    await page.locator('#hsAskOk').click();
    const after = await page.evaluate(id => window.HSW.studioApi.compose().clips.find(c => c.id === id), ids.punto);
    expect(after.start).toBeCloseTo(vb.end + 2, 2);
    expect(after.sync).toBe('sincronizzato');
    // Dentro la voce: nessuna domanda.
    await mo(page, 'seek', vb.start + 1);
    await page.locator('#hsSyncHere').click();
    await expect(page.locator('#hsAsk')).toHaveCount(0);
    const inside = await page.evaluate(id => window.HSW.studioApi.compose().clips.find(c => c.id === id), ids.punto);
    expect(inside.start).toBeCloseTo(vb.start + 1, 2);
    // «Ripristina la clip» dice che toglie anche la sincronizzazione.
    await pick(page, ids.punto);
    const reset = await menuItem(page, 'hsInspReset');
    await expect(reset).toContainText('sincronizzazione');
  });

  test('ripristini: la composizione elenca che cosa toglie e che cosa resta; il riepilogo conta anche le curve', async ({ page }) => {
    const ids = await setup(page);
    await pick(page, ids.ambiente);
    await page.locator('#hsEnvEdit').click();
    await page.locator('.hs-env-form[data-preset="crescendo"]').click();
    await page.keyboard.press('Escape');
    await page.locator('#hsTabComp').click();
    await expect(page.locator('#hsCompPanel')).toContainText('1 curva del volume');
    await expect(page.locator('#hsCompPanel')).not.toContainText('non più presenti');
    await expect(page.locator('#hsResetAll')).toHaveText('Ripristina la composizione…');
    await page.locator('#hsResetAll').click();
    const dlg = page.getByRole('dialog', { name: 'Ripristinare la composizione generata?' });
    await expect(dlg).toContainText('1 curva del volume nel tempo');
    await expect(dlg).toContainText('Restano: testo e indicazioni, take registrate, suoni assegnati alle indicazioni');
    await page.locator('#confirmOk').click();
    expect((await studioState(page)).project.edits).toEqual({});
    await expect(page.locator('#hsMixStatus')).toContainText('Composizione ripristinata');
    await page.keyboard.press('Control+z');
    expect((await studioState(page)).project.edits[ids.ambiente].env).toBeTruthy();
  });

  for (const [w, hgt] of [[1024, 600], [1366, 768], [1920, 1080]]) {
    test(`leggibilità a ${w}×${hgt}: nomi delle tracce e delle forme interi, comandi con nome, clip selezionata in vista`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: hgt });
      const ids = await setup(page);
      // Nomi delle tracce interi (nessuna ellissi), corpo non ridotto.
      for (const n of await page.locator('.hs-track-name > span').all()) {
        expect(await n.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        expect(await n.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
      }
      // La clip dell'ultima traccia selezionata resta in vista sopra il pannello.
      await pick(page, ids.ambiente);
      const c = await box(page, `.hs-clip[data-clip="${ids.ambiente}"]`), sc = await box(page, '#hsScroller');
      expect(c.y + c.height).toBeLessThanOrEqual(sc.y + sc.height + 1);
      expect(c.y).toBeGreaterThanOrEqual(sc.y);
      // Comandi d'ascolto: nome accessibile anche quando sono solo icone.
      for (const id of ['hsInspPlay', 'hsInspLoop', 'hsInspSolo', 'hsInspZoom']) {
        const b = page.locator('#' + id);
        await expect(b).toHaveAttribute('aria-label', /\S/);
        await expect(b).toHaveAttribute('title', /\S/);
      }
      // Campi numerici: abbastanza larghi per il valore.
      // Campi numerici: un valore lungo realistico entra accanto alle frecce del campo.
      const narrow = await page.evaluate(() => [['hsInspStart', '123.45'], ['hsInspDur', '123.45'], ['hsInspTrimIn', '12.50'], ['hsInspTrimOut', '12.50'], ['hsInspGainDb', '-12.5']].filter(([id, v]) => {
        const e = document.getElementById(id), cs = getComputedStyle(e);
        const ctx = document.createElement('canvas').getContext('2d'); ctx.font = cs.font;
        // clientWidth dei campi numerici esclude già lo spazio delle frecce.
        return ctx.measureText(v).width > e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      }).map(([id]) => id));
      expect(narrow).toEqual([]);
      // Volume nel tempo: le forme hanno il nome visibile, a corpo non ridotto; il pannello non scorre.
      await page.locator('#hsEnvEdit').click();
      for (const f of await page.locator('.hs-env-form > span').all()) {
        await expect(f).toBeVisible();
        expect(await f.evaluate(e => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(12);
      }
      await expect(page.locator('.hs-insp-head #hsEnvEdit')).toContainText('Fine');
      expect(await page.locator('#hsDockBody').evaluate(b => b.scrollHeight <= b.clientHeight + 2)).toBe(true);
      // Il fuoco si vede sui comandi del pannello.
      await page.locator('.hs-env-form').first().focus();
      expect(await page.locator('.hs-env-form').first().evaluate(e => { const s = getComputedStyle(e); return s.borderColor; })).not.toBe('');
    });
  }

  test('durante l\'ascolto la barra e i comandi del pannello restano utilizzabili', async ({ page }) => {
    const ids = await setup(page);
    await pick(page, ids.ambiente);
    await page.locator('#hsPlayBtn').click();
    await expect(page.locator('#hsPlayBtn')).toContainText('Ferma');
    // Barra: zoom e «Adatta» rispondono; il pannello: i campi e i menu restano attivi.
    const pps0 = await page.evaluate(() => window.HSW.studioApi.state.montage.pps);
    await page.locator('#hsZoomIn').click();
    expect(await page.evaluate(() => window.HSW.studioApi.state.montage.pps)).toBeGreaterThan(pps0);
    await page.locator('#hsZoomFit').click();
    await expect(page.locator('#hsInspGainDb')).toBeEnabled();
    await page.locator('#hsInspGainDb').fill('-3');
    await page.locator('#hsInspGainDb').press('Enter');
    expect((await studioState(page)).project.edits[ids.ambiente].gain).toBeCloseTo(Math.pow(10, -3 / 20), 3);
    await page.locator('#hsEnvEdit').click();
    await expect(page.locator('#hsEnvMode')).toBeVisible();
    await page.locator('#hsEnvMore summary').click();
    await expect(page.locator('#hsEnvReset')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.locator('.hs-insp-head #hsEnvEdit').click();
    await expect(page.locator('#hsPlayBtn')).toBeEnabled();
    await page.locator('#hsPlayBtn').click();
    await expect(page.locator('#hsPlayBtn')).toContainText('Ascolta');
  });
});
