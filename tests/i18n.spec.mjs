import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, editor, download } from './helpers.mjs';
import { studioReady, openDemo, openScore, view, exportMenu, studioState } from './studio-helpers.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { openNotes, noteForm } from './appunti-doc.mjs';

async function settings(page) {
  await page.locator('#hswMenuBtn').click();
  await page.locator('#hswMenuSettings').click();
  await expect(page.locator('#hswLanguage')).toBeVisible();
  await expect(page.locator('#hswApplyLanguage')).toBeHidden();
}

async function switchTo(page, lang) {
  await settings(page);
  await page.locator('#hswLanguage').selectOption(lang);
  await expect.poll(() => page.evaluate(() => window.HSW.saveStatus().state)).toBe('saved');
  await Promise.all([page.waitForEvent('load'), page.locator('#hswApplyLanguage').click()]);
  await studioReady(page);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}

async function englishDemo(page, advanced = false) {
  await openScore(page);
  await page.locator(advanced ? '#hsDemo2Btn' : '#hsDemoBtn').click();
  await expect(page.locator('#hswTitle')).toHaveValue(advanced ? 'A Storm over the Harbour (example)' : 'A Morning in the Square (example)');
  const state = await studioState(page);
  expect(state.orphans).toEqual([]);
  expect(state.brani).toHaveLength(advanced ? 4 : 3);
  const anchors = Object.values(state.project.anchors).filter(a => a.kind);
  expect(anchors.length).toBe(advanced ? 4 : 6);
  return state;
}

test('interfaccia inglese, correttore separato e contenuto italiano invariato al riavvio', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const before = await studioState(page);
  await switchTo(page, 'en');
  await expect(page.locator('#hsNav button')).toHaveText(['Writing', 'Recording', 'Editing']);
  await expect(editor(page)).toHaveAttribute('lang', 'it');
  await expect(page.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
  expect((await studioState(page)).brani).toEqual(before.brani);
  expect((await studioState(page)).project.cues).toEqual(before.project.cues);
  await settings(page);
  await page.locator('#hswSpelling').selectOption('en');
  await expect(editor(page)).toHaveAttribute('lang', 'en');
  await page.locator('#closeSettingsBtn').click();
  await switchTo(page, 'it');
  await expect(editor(page)).toHaveAttribute('lang', 'en');
  await expect(page.locator('#hsNav button')).toHaveText(['Scrittura', 'Registrazione', 'Montaggio']);
});

test.describe('Browser in inglese', () => {
  test.use({ locale: 'en-GB' });

  test('Typewriter, guida, entrambe le demo e ricerca nella Biblioteca', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await openApp(page);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#fmtBold')).toHaveText('B');
    await expect(editor(page)).toContainText('Three workspaces');
    await page.locator('#hswMenuBtn').click();
    await page.locator('#hswMenuHelp').click();
    await expect(page.locator('#helpModal')).toContainText('Getting started');
    await page.keyboard.press('Escape');
    await englishDemo(page);
    await newDoc(page);
    await englishDemo(page, true);
    await view(page, 'montaggio');
    await page.locator('#hsAddSound').click();
    const library = page.locator('#hsLibrary');
    await library.getByRole('searchbox').fill('bell');
    await expect(library.locator('.hs-lib-list')).toContainText('Adrian Tync');
    await expect(library.locator('.hs-lib-list')).toContainText('Add as effect');
    await expect(library.locator('.hs-lib-list')).not.toContainText('Rain');
    await library.locator('.hs-lib-item', { hasText: 'Adrian Tync' }).getByRole('button', { name: 'Add as effect' }).click();
    await page.locator('#hsTabComp').click();
    await page.locator('#hsCreditsBtn').click();
    const credits = await download(page, () => page.locator('#hsCreditsDownload').click());
    const lines = credits.buffer.toString('utf8');
    for (const part of ['Adrian Tync', 'CC BY-SA 4.0', 'commons.wikimedia.org', 'Adapted by Hi-Storia', 'ShareAlike']) {
      expect(lines).toContain(part);
    }
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('bozza di appunto blocca il riavvio e protegge le parole di chi scrive', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Scrittura {0} $& Partitura');
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('ArrowRight');
    await openNotes(page);
    await page.locator('#hsNoteNewBtn').click();
    const field = noteForm(page).locator('textarea[name=question]');
    await field.fill('Scrittura e Montaggio {0}');
    await settings(page);
    await page.locator('#hswLanguage').selectOption('it');
    await page.locator('#hswApplyLanguage').click();
    await expect(page.locator('.hsw-lang-notice')).toContainText('Finish editing');
    await page.locator('#closeSettingsBtn').click();
    await expect(field).toHaveValue('Scrittura e Montaggio {0}');
    await expect(editor(page)).toHaveText('Scrittura {0} $& Partitura');
  });

  test('registrazione, crediti e progetto .vove dall’inglese all’italiano', async ({ page, browser, baseURL }) => {
    await openApp(page);
    const before = await englishDemo(page);
    await view(page, 'registrazione');
    await page.locator('.hs-rec-item').first().click();
    await page.locator('#hsImportAudio').setInputFiles({ name: 'Brano.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
    await expect(page.locator('#hsRecStatus')).toContainText('Take saved');
    await view(page, 'montaggio');
    await expect(page.locator('#hsExportAudio')).toContainText('Export audio');
    const file = await download(page, () => exportMenu(page, 'project'));
    const zip = await JSZip.loadAsync(file.buffer);
    const credits = await zip.file('LICENZE.txt').async('string');
    expect(credits).toContain('CC0-1.0');
    expect(credits).toContain('Check rights and credits');
    const fresh = await browser.newPage({ locale: 'it-IT', baseURL });
    try {
      await openApp(fresh);
      await fresh.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
      await expect(fresh.locator('#hswTitle')).toHaveValue('A Morning in the Square (example)');
      const after = await studioState(fresh);
      expect(after.brani.map(b => b.text)).toEqual(before.brani.map(b => b.text));
      expect(after.project.cues).toEqual(before.project.cues);
      expect(after.project.takes).toHaveLength(1);
      expect(after.orphans).toEqual([]);
    } finally { await fresh.close(); }
  });
});
