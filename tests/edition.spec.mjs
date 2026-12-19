// Test specifici di Hi-Storia Writer (solo progetto "dist").
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  track, openApp, editor, newDoc, setContent, storedDocs, currentStored, download, exportAs, openSettings, RICH_HTML
} from './helpers.mjs';

const i18n = JSON.parse(fs.readFileSync(new URL('../custom/i18n/it.json', import.meta.url), 'utf8'));
const keep = new Set(i18n.keep);
// Testi inglesi dell'interfaccia originale che non devono più comparire.
const ENGLISH = [...Object.entries(i18n.html), ...Object.entries(i18n.runtime)]
  .filter(([en, it]) => en !== it && !keep.has(en) && /[a-z]{3}/.test(en) && en.length > 3)
  .map(([en]) => en)
  .filter(en => !['Typewriter Web', 'Markdown (.md)', 'Volume', 'Cyberpunk', 'Vintage', 'Royal', 'Courier Prime', 'Special Elite', 'IBM Plex Mono', 'JetBrains Mono'].includes(en));

function tmpFile(name, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsw-'));
  const p = path.join(dir, name);
  fs.writeFileSync(p, content);
  return p;
}

test.describe('Edizione Hi-Storia', () => {
  test('nessun problema di aggancio, nessuna violazione CSP, nessun errore', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    expect(await page.evaluate(() => window.HSW.problems)).toEqual([]);
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
    expect(t.errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.lang)).toBe('it');
  });

  test('impostazioni iniziali per la scuola', async ({ page }) => {
    await openApp(page);
    const s = await page.evaluate(() => JSON.parse(localStorage.getItem('tw-settings') || '{}'));
    expect(s.theme).toBe('hi-storia');
    expect(s.soundType).toBe('off');
    expect(s.fontFamily).toContain('Source Serif 4');
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'hi-storia');
    await expect(editor(page)).toHaveAttribute('lang', 'it');
    await expect(editor(page)).toHaveAttribute('spellcheck', 'true');
    expect(await page.evaluate(async () => { await document.fonts.ready; return document.fonts.check('19px "Source Serif 4"') && document.fonts.check('700 14px Inter'); })).toBe(true);
    // Documento di benvenuto in italiano, accesso immediato all'editor.
    await expect(page.locator('#hswTitle')).toHaveValue('Benvenuto in VoceVersa');
    await expect(page.locator('.modal.open')).toHaveCount(0);
  });

  test('interfaccia interamente in italiano', async ({ page }) => {
    await openApp(page);
    const chromeTexts = async () => page.evaluate(() => {
      const sel = '.top-bar, .format-toolbar, .status-bar, #settingsPanel, .modal, .side-panel, .splash, .install-prompt, .notifications';
      const texts = [];
      document.querySelectorAll(sel).forEach(root => {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) { const s = w.currentNode.data.replace(/\s+/g, ' ').trim(); if (s) texts.push(s); }
        root.querySelectorAll('[title],[aria-label],[placeholder],[alt]').forEach(e => {
          for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (e.getAttribute(a)) texts.push(e.getAttribute(a));
        });
      });
      document.querySelectorAll('select option').forEach(o => texts.push(o.textContent.trim()));
      return texts;
    });
    await openSettings(page);
    await page.locator('#hswBrand').click();
    const texts = await chromeTexts();
    const leftovers = texts.filter(s => ENGLISH.includes(s));
    expect(leftovers).toEqual([]);
    await expect(page.locator('#settingsPanel')).toContainText('Superficie di scrittura');
  });

  test('notifiche, conferme e finestre tradotte', async ({ page }) => {
    await openApp(page);
    await page.locator('#hswBrand').click();
    await page.locator('#newDocSidebarBtn').click();
    await expect(page.locator('.notification').last()).toContainText('Nuovo documento creato');
    await page.locator('#hswExportBtn').click();
    await expect(page.locator('#hswExportMenu')).toContainText('Documento');
    await expect(page.locator('#hswExportMenu')).toContainText('Progetto modificabile');
    await page.keyboard.press('Escape');
    await expect(page.locator('#hswExportMenu')).toHaveCount(0);
    await page.locator('#docList .doc-item').first().locator('[data-hsw-upstream-title="Delete"]').click();
    await expect(page.locator('#confirmTitle')).toHaveText('Eliminare il documento?');
    await expect(page.locator('#confirmMessage')).toContainText('andrà perso');
    await page.locator('#confirmCancel').click();
    await expect(page.locator('#statusPageInfo')).toHaveText('1 di 1');
    await expect(page.locator('#saveStatus')).toContainText('Salvato');
  });

  test('i testi degli studenti non vengono mai tradotti', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    const text = 'Settings Cancel Untitled Saved Delete Typewriter Web';
    await page.keyboard.type(text);
    await page.waitForTimeout(1200);
    await expect(editor(page)).toHaveText(text);
    expect((await currentStored(page)).content).toBe(text);
    await page.locator('#hswTitle').fill('Untitled Settings');
    await page.locator('#hswTitle').blur();
    await expect(page.locator('#hswDocSelLabel')).toHaveText('Untitled Settings');
  });

  test('titolo del documento: selettore, elenco e nome dei file esportati', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Testo del compito');
    await page.locator('#hswTitle').fill('La mia città è là');
    await page.locator('#hswTitle').press('Enter');
    await expect(editor(page)).toBeFocused();
    await expect(page.locator('#hswDocSelLabel')).toHaveText('La mia città è là');
    expect((await currentStored(page)).title).toBe('La mia città è là');
    const f = await exportAs(page, 'exportMdBtn');
    expect(f.name).toBe('la-mia-citta-e-la.md');
    await page.reload();
    await expect(page.locator('#hswTitle')).toHaveValue('La mia città è là');
  });

  test('rinomina ed elimina dall\'elenco dei documenti', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Da rinominare');
    await page.locator('#hswBrand').click();
    page.once('dialog', d => { expect(d.message()).toBe('Titolo del documento:'); d.accept('Relazione di storia'); });
    await page.locator('#docList .doc-item.active [data-hsw-upstream-title="Rename"]').click();
    await expect(page.locator('#docList .doc-item.active .doc-item-title')).toHaveText('Relazione di storia');
    await expect(page.locator('#hswTitle')).toHaveValue('Relazione di storia');
    await expect(page.locator('#hswDocSelLabel')).toHaveText('Relazione di storia'); // stesso stato di elenco e selettore
    await page.locator('#docList .doc-item.active [data-hsw-upstream-title="Delete"]').click();
    await page.locator('#confirmOk').click();
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(1);
  });

  test('Apri: una copia .html esportata torna modificabile senza perdite', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await setContent(page, RICH_HTML);
    await page.locator('#hswTitle').fill('Ricerca sul castello');
    const f = await exportAs(page, 'exportHtmlBtn');
    const before = (await storedDocs(page)).docs.length;
    await page.locator('#hswOpenFile').setInputFiles({ name: f.name, mimeType: 'application/octet-stream', buffer: f.buffer });
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(before + 1);
    const doc = await currentStored(page);
    expect(doc.title).toBe('Ricerca sul castello');
    for (const s of ['<h1>Titolo prova</h1>', '<b>grassetto</b>', '<u>sottolineato</u>', '<ol><li>Passo uno</li>', '<blockquote>', '<table', 'text-align:center', 'data:image/png;base64', 'href="https://www.hi-storia.it/"']) {
      expect(doc.content).toContain(s);
    }
    expect(doc.content.match(/<h1>/g).length).toBe(1);
    await expect(page.locator('#hswTitle')).toHaveValue('Ricerca sul castello');
  });

  test('Apri: Markdown esportato e riaperto (andata e ritorno)', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await setContent(page, RICH_HTML);
    const f = await exportAs(page, 'exportMdBtn');
    await page.locator('#hswOpenFile').setInputFiles({ name: f.name, mimeType: 'application/octet-stream', buffer: f.buffer });
    await expect(page.locator('.notification').last()).toContainText('Documento aperto');
    const html = (await currentStored(page)).content;
    for (const s of ['<h1>Titolo prova</h1>', '<strong>grassetto</strong>', '<em>corsivo</em>', '<u>sottolineato</u>', '<s>barrato</s>',
      '<ul><li>Primo punto</li>', '<ol><li>Passo uno</li>', '<blockquote>', '>B2</td>', '<a href="https://www.hi-storia.it/">collegamento</a>', 'Perché la città è là.']) {
      expect(html).toContain(s);
    }
  });

  test('Apri: file di testo, backup aggiunto senza cancellare, formato non valido', async ({ page }) => {
    await openApp(page);
    await page.locator('#hswOpenFile').setInputFiles(tmpFile('appunti di storia.txt', 'Prima riga\nseconda riga\n\nNuovo paragrafo <b>non html</b>'));
    await expect.poll(async () => (await currentStored(page)).title).toBe('appunti di storia');
    const doc = await currentStored(page);
    expect(doc.title).toBe('appunti di storia');
    expect(doc.content).toBe('<p>Prima riga<br>seconda riga</p><p>Nuovo paragrafo &lt;b&gt;non html&lt;/b&gt;</p>');
    const backup = { app: 'Typewriter Web', docs: [{ id: 'x1', title: 'Dal backup 1', content: '<p>uno</p>' }, { id: 'x2', title: 'Dal backup 2', content: '<p>due</p>' }] };
    await page.locator('#hswOpenFile').setInputFiles(tmpFile('backup.json', JSON.stringify(backup)));
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(4);
    const titles = (await storedDocs(page)).docs.map(d => d.title);
    expect(titles).toEqual(expect.arrayContaining(['Dal backup 1', 'Dal backup 2', 'appunti di storia', 'Benvenuto in VoceVersa']));
    await page.locator('#hswOpenFile').setInputFiles(tmpFile('tema.docx', 'PK'));
    await expect(page.locator('.notification.error').last()).toContainText('formato non supportato');
  });

  test('Apri: il contenuto importato viene ripulito da script e attributi pericolosi', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    const evil = '<!DOCTYPE html><html><head><title>Trappola</title><script>window.__pwned=1</script></head><body>' +
      '<p onclick="window.__pwned=2">Testo <a href="javascript:alert(1)">link</a></p>' +
      '<img src="x" onerror="window.__pwned=3" alt="rotta"><img src="https://tracker.example/pixel.png" alt="esterna">' +
      '<iframe src="https://example.com"></iframe><style>body{display:none}</style><p style="position:fixed;text-align:right">ok</p></body></html>';
    await page.locator('#hswOpenFile').setInputFiles(tmpFile('trappola.html', evil));
    await expect.poll(async () => (await currentStored(page)).title).toBe('Trappola');
    const doc = await currentStored(page);
    expect(doc.title).toBe('Trappola');
    expect(doc.content).not.toMatch(/script|onclick|onerror|javascript:|iframe|position:fixed|tracker\.example/);
    expect(doc.content).toContain('text-align:right');
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    expect(t.external).toEqual([]);
  });

  test('pannello "I tuoi dati": spiegazioni ed eliminazione dei documenti', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    const secret = 'Compito riservato ' + Date.now();
    await page.keyboard.type(secret);
    await page.locator('#hswPrivacyBtn').click();
    const modal = page.locator('#hswPrivacyModal');
    await expect(modal).toHaveClass(/open/);
    await expect(modal).toContainText('2 documenti');
    await expect(modal).toContainText('Salvataggio automatico ≠ esportazione');
    await expect(modal).toContainText('Su un altro computer');
    await expect(modal).toContainText('Computer condiviso?');
    const copy = await download(page, () => modal.locator('#hswSaveCopyBtn').click());
    expect(copy.name).toMatch(/\.html$/);
    await expect(modal).toHaveClass(/open/);
    await modal.locator('#hswClearBtn').click();
    await expect(page.locator('#confirmTitle')).toHaveText('Eliminare tutti i documenti?');
    await page.locator('#confirmOk').click();
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(1);
    expect(await page.evaluate(() => localStorage.getItem('tw-docs'))).not.toContain(secret);
    await editor(page).click();
    await page.keyboard.press('Control+z');
    await expect(editor(page)).not.toContainText(secret);
  });

  test('tastiera: pulsanti raggiungibili, pannelli chiusi non focalizzabili', async ({ page }) => {
    await openApp(page);
    expect(await page.locator('#settingsPanel').evaluate(e => e.inert)).toBe(true);
    expect(await page.locator('#panelLeftCollapse').evaluate(e => e.inert)).toBe(true);
    await page.locator('#hswTitle').focus();
    await page.keyboard.press('Shift+Tab');
    let guard = 0;
    while (guard++ < 40 && !(await page.locator('#hswExportBtn').evaluate(e => e === document.activeElement))) await page.keyboard.press('Shift+Tab');
    await expect(page.locator('#hswExportBtn')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#hswExportMenu')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement && document.activeElement.closest('#hswExportMenu') !== null)).toBe(true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect(page.locator('#hswExportMenu')).toHaveCount(0);
    await expect(page.locator('#hswExportBtn')).toBeFocused();
    await openSettings(page);
    expect(await page.locator('#settingsPanel').evaluate(e => e.inert)).toBe(false);
    const swatch = page.locator('.theme-swatch.sw-hi-storia-notte');
    await swatch.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'hi-storia-notte');
    await expect(swatch).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('body')).toHaveAttribute('data-hsw-chrome', 'dark');
  });

  test('scorciatoia del manifest "Nuovo documento" (?new=1)', async ({ page }) => {
    await openApp(page);
    await openApp(page, './?new=1');
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(2);
    expect(new URL(page.url()).search).toBe('');
  });
});
