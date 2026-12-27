// Due voci registrate una dopo l'altra, e si cambia documento prima che siano salvate (27/12/2026; sorgente finta di
// Chromium): nel progetto ne restava una sola, senza avvisi. Le altre sovrapposizioni: salvataggi-insieme.spec.mjs.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, projectLoaded, selectDocByTitle, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, exportMenu, studioState, idbCount } from './studio-helpers.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const recorder = page => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !r ? 'ferma' : r.elapsed() >= 1.05 && !r.counting && !r.switching ? 'registra' : 'comincia'; });

for (const [mode, onward] of [['una take alla volta', false], ['di seguito, in due sessioni', true]]) {
  test(`${mode}: due voci, e si cambia documento prima che siano salvate: ci sono tutte e due, anche nel file .vove`, async ({ page }) => {
    await gates(page);
    await recordNotices(page);
    await openApp(page);
    await openDemo(page);
    await view(page, 'registrazione');
    await page.locator('#hsConsecutive').setChecked(onward);
    const brani = (await studioState(page)).brani.map(b => b.id).slice(0, 2);
    await hold(page, 'audio');
    for (const n of [0, 1]) {
      await page.locator('.hs-rec-item').nth(n).click();
      await page.locator('#hsRecBtn').click();
      await expect.poll(() => recorder(page), { timeout: 10_000 }).toBe('registra');
      await page.locator('#hsRecBtn').click();
      await expect.poll(() => held(page, 'audio')).toBe(n + 1);
    }
    await selectDocByTitle(page, 'Benvenuto');
    await release(page, 'audio');
    await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
    await selectDocByTitle(page, 'Una mattina in piazza');
    await page.reload();
    await projectLoaded(page);
    const { project: p } = await studioState(page);
    expect(p.takes.map(t => t.brano)).toEqual(brani);
    expect(Object.keys(p.selectedTakes)).toEqual(brani);
    expect(await idbCount(page)).toEqual({ audio: 2, projects: 1 });
    const { buffer } = await download(page, () => exportMenu(page, 'project'));
    expect(JSON.parse(await (await JSZip.loadAsync(buffer)).file('manifest.json').async('string')).audio).toHaveLength(2);
    expect((await notices(page)).filter(n => /^(error|warning)/.test(n))).toEqual([]);
  });
}
