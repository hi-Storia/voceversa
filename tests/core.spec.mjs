// Suite funzionale COMUNE: eseguita sia sull'originale (progetto "upstream")
// sia sulla build Hi-Storia (progetto "dist"). Usa solo gli id del markup
// originale, quindi non dipende dalla lingua dell'interfaccia.
//
// I difetti dell'originale sono marcati con test.fail(isUpstream(...)):
// sull'originale il test DEVE fallire (difetto preesistente documentato),
// sulla build DEVE passare (difetto corretto). Se un giorno l'upstream li
// correggesse, Playwright lo segnalerebbe ("expected to fail").
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import {
  isUpstream, track, openApp, editor, newDoc, setContent, storedDocs, currentStored,
  download, exportAs, openSettings, selectDoc, RICH_HTML
} from './helpers.mjs';

test.describe('Avvio', () => {
  test('si avvia senza errori e con un documento pronto', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    await expect(editor(page)).toHaveAttribute('contenteditable', 'true');
    const d = await storedDocs(page);
    expect(d.docs.length).toBe(1);
    await page.waitForTimeout(500);
    expect(t.errors).toEqual([]);
  });
});

test.describe('Scrittura e formattazione', () => {
  test('nessun errore JavaScript durante la scrittura', async ({ page }, testInfo) => {
    test.fail(isUpstream(testInfo), 'Difetto preesistente: 800 ms dopo ogni digitazione updateSaveStatus chiama ui.updateDocTabs()/updateDocList(), che non esistono (TypeError)');
    const t = track(page);
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Qualche parola');
    await page.waitForTimeout(1200);
    expect(t.errors).toEqual([]);
  });

  test('creazione e modifica di un documento, salvataggio automatico', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Prima riga del tema');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Seconda riga');
    await expect.poll(async () => (await currentStored(page)).content).toContain('Seconda riga');
    expect((await currentStored(page)).content).toContain('Prima riga del tema');
  });

  test('grassetto, corsivo, sottolineato, titolo, elenco', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Parola');
    await page.keyboard.press('Control+A');
    await page.locator('#fmtBold').click();
    await page.locator('#fmtItalic').click();
    await page.locator('#fmtUnderline').click();
    let html = await editor(page).innerHTML();
    expect(html).toMatch(/<b>|<strong>/);
    expect(html).toMatch(/<i>|<em>/);
    expect(html).toContain('<u>');
    await page.locator('#fmtH1').click();
    expect(await editor(page).innerHTML()).toContain('<h1>');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.locator('#fmtBullet').click();
    await page.keyboard.type('voce di elenco');
    html = await editor(page).innerHTML();
    expect(html).toMatch(/<ul><li>.*voce di elenco/);
    await expect.poll(async () => (await currentStored(page)).content).toContain('voce di elenco');
  });

  test('annulla e ripeti', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('abc');
    await page.locator('#undoBtn').click();
    await expect(editor(page)).toHaveText('ab');
    await page.locator('#undoBtn').click();
    await expect(editor(page)).toHaveText('a');
    await page.locator('#redoBtn').click();
    await expect(editor(page)).toHaveText('ab');
    await page.keyboard.press('Control+y');
    await expect(editor(page)).toHaveText('abc');
  });

  test('riapertura dei documenti dopo il ricaricamento', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Testo che deve sopravvivere al reload');
    await page.waitForTimeout(300);
    await page.reload();
    await expect(page.locator('.app-container.visible')).toBeVisible();
    await expect(editor(page)).toContainText('Testo che deve sopravvivere al reload');
  });

  test('più documenti: creazione e passaggio dall\'uno all\'altro', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Contenuto A');
    await newDoc(page);
    await page.keyboard.type('Contenuto B');
    await page.waitForTimeout(200);
    const d = await storedDocs(page);
    expect(d.docs.length).toBe(3);
    const a = d.docs.find(x => x.content.includes('Contenuto A'));
    await selectDoc(page, a.id);
    await expect(editor(page)).toHaveText('Contenuto A');
    const b = d.docs.find(x => x.content.includes('Contenuto B'));
    await selectDoc(page, b.id);
    await expect(editor(page)).toHaveText('Contenuto B');
  });
});

test.describe('Esportazione', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await setContent(page, RICH_HTML);
  });

  test('Markdown: titoli, grassetto, corsivo, elenchi puntati, accenti', async ({ page }) => {
    const f = await exportAs(page, 'exportMdBtn');
    expect(f.name).toMatch(/\.md$/);
    const md = f.buffer.toString('utf8');
    expect(md).toMatch(/^# Titolo prova$/m);
    expect(md).toMatch(/^## Sezione due$/m);
    expect(md).toContain('**grassetto**');
    expect(md).toContain('*corsivo*');
    expect(md).toMatch(/^- Primo punto$/m);
    expect(md).toContain('Perché la città è là.');
    expect(md).toContain('[collegamento](https://www.hi-storia.it/)');
  });

  test('Markdown: sottolineato, elenchi numerati, citazioni, barrato, tabelle', async ({ page }, testInfo) => {
    test.fail(isUpstream(testInfo), 'Difetto preesistente: htmlToMarkdown esporta il sottolineato come __x__ (= grassetto), numera gli elenchi come puntati, ignora citazioni, barrato e tabelle');
    const md = (await exportAs(page, 'exportMdBtn')).buffer.toString('utf8');
    expect(md).not.toContain('__sottolineato__');
    expect(md).toContain('<u>sottolineato</u>');
    expect(md).toContain('~~barrato~~');
    expect(md).toMatch(/^1\. Passo uno$/m);
    expect(md).toMatch(/^2\. Passo due$/m);
    expect(md).toMatch(/^> Una citazione importante$/m);
    expect(md).toMatch(/^\| A1 \| B1 \|$/m);
    expect(md).toMatch(/^\| A2 \| B2 \|$/m);
  });

  test('Testo semplice: contenuto completo e UTF-8', async ({ page }) => {
    const f = await exportAs(page, 'exportTxtBtn');
    expect(f.name).toMatch(/\.txt$/);
    const txt = f.buffer.toString('utf8');
    for (const s of ['Titolo prova', 'grassetto', 'Primo punto', 'Passo due', 'Una citazione importante', 'Perché la città è là.']) {
      expect(txt).toContain(s);
    }
    expect(txt).not.toMatch(/<[a-z]/i);
  });

  test('Testo semplice: celle di tabella separate ed elenchi riconoscibili', async ({ page }, testInfo) => {
    test.fail(isUpstream(testInfo), 'Difetto preesistente: htmlToText unisce le celle ("A1B1") e perde i marcatori degli elenchi');
    const txt = (await exportAs(page, 'exportTxtBtn')).buffer.toString('utf8');
    expect(txt).toMatch(/A1\tB1/);
    expect(txt).toMatch(/^- Primo punto$/m);
    expect(txt).toMatch(/^1\. Passo uno$/m);
  });

  test('Word (.docx): pacchetto OOXML valido con testo, stili, tabella e immagine', async ({ page }) => {
    const f = await exportAs(page, 'exportDocxBtn');
    expect(f.name).toMatch(/\.docx$/);
    expect(f.buffer.subarray(0, 2).toString()).toBe('PK');
    const zip = await JSZip.loadAsync(f.buffer);
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/_rels/document.xml.rels']) {
      expect(zip.file(part), part).not.toBeNull();
    }
    const media = Object.keys(zip.files).filter(n => n.startsWith('word/media/'));
    expect(media.length).toBe(1);
    const xml = await zip.file('word/document.xml').async('string');
    const errors = [];
    const doc = new DOMParser({ onError: (lvl, msg) => { if (lvl !== 'warning') errors.push(msg); } }).parseFromString(xml, 'text/xml');
    expect(errors).toEqual([]);
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const runs = [...Array.from(doc.getElementsByTagNameNS(W, 'r'))];
    const runWith = text => runs.find(r => Array.from(r.getElementsByTagNameNS(W, 't')).some(t => t.textContent.includes(text)));
    const props = r => (r && r.getElementsByTagNameNS(W, 'rPr')[0]) ? Array.from(r.getElementsByTagNameNS(W, 'rPr')[0].childNodes).map(n => n.localName) : [];
    expect(props(runWith('grassetto'))).toContain('b');
    expect(props(runWith('corsivo'))).toContain('i');
    expect(props(runWith('sottolineato'))).toContain('u');
    expect(props(runWith('barrato'))).toContain('strike');
    const allText = Array.from(doc.getElementsByTagNameNS(W, 't')).map(t => t.textContent).join(' ');
    for (const s of ['Titolo prova', 'Primo punto', 'Passo due', 'Una citazione importante', 'Perché la città è là.', 'A1', 'B2']) {
      expect(allText).toContain(s);
    }
    expect(doc.getElementsByTagNameNS(W, 'tbl').length).toBe(1);
    expect(doc.getElementsByTagNameNS(W, 'drawing').length).toBe(1);
    expect(Array.from(doc.getElementsByTagNameNS(W, 'jc')).some(j => j.getAttributeNS(W, 'val') === 'center')).toBe(true);
  });

  test('HTML: pagina autonoma con il contenuto', async ({ page }) => {
    const f = await exportAs(page, 'exportHtmlBtn');
    expect(f.name).toMatch(/\.html$/);
    const html = f.buffer.toString('utf8');
    expect(html).toMatch(/^<!DOCTYPE html>/);
    for (const s of ['<h1>Titolo prova</h1>', '<b>grassetto</b>', '<table', 'data:image/png;base64']) expect(html).toContain(s);
  });

  test('PDF (stampa): contenuto presente, interfaccia esclusa', async ({ page }) => {
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'A4' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), disableFontFace: true, useSystemFonts: false }).promise;
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const c = await (await doc.getPage(i)).getTextContent();
      text += c.items.map(it => it.str).join(' ') + '\n';
    }
    for (const s of ['Titolo prova', 'grassetto', 'Primo punto', 'Una citazione importante', 'A1']) expect(text).toContain(s);
    for (const s of ['Export', 'Esporta', 'Settings', 'Impostazioni']) expect(text).not.toContain(s);
  });
});

test.describe('Backup e ripristino', () => {
  test('backup JSON di tutti i documenti e ripristino (sostituzione)', async ({ page }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Documento da salvare nel backup');
    await page.waitForTimeout(200);
    await openSettings(page);
    const f = await download(page, () => page.locator('#exportAllBtn').click());
    const data = JSON.parse(f.buffer.toString('utf8'));
    expect(data.docs.length).toBe(2);
    // Svuota e ripristina.
    await page.locator('#clearAllBtn').click();
    await page.locator('#confirmOk').click();
    expect((await storedDocs(page)).docs.length).toBe(1);
    await page.locator('#importFile').setInputFiles(f.path);
    await page.locator('#confirmOk').click();
    await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(2);
    expect(JSON.stringify(await storedDocs(page))).toContain('Documento da salvare nel backup');
  });
});

test.describe('Temi e impostazioni', () => {
  test('cambio tema, persistente dopo il ricaricamento', async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await page.locator('.theme-swatch.sw-dark').click();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(page.locator('.app-container.visible')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'dark');
  });

  test('dimensione del testo e sfondo del foglio', async ({ page }) => {
    await openApp(page);
    await openSettings(page);
    await page.locator('#fontSizeSlider').evaluate(el => { el.value = '24'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-size').trim())).toBe('24px');
    expect(await editor(page).evaluate(el => getComputedStyle(el).fontSize)).toBe('24px');
    await page.locator('#pageBgSelect').selectOption('lines');
    await expect(page.locator('.paper-page')).toHaveAttribute('data-bg', 'lines');
  });

  test('modalità focus: Ctrl+. ed Esc', async ({ page }) => {
    await openApp(page);
    await editor(page).click();
    await page.keyboard.press('Control+.');
    await expect(page.locator('body')).toHaveClass(/focus-mode/);
    await page.waitForTimeout(2300);
    await expect(page.locator('.top-bar')).toHaveCSS('opacity', '0');
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/focus-mode/);
  });
});

test.describe('Offline e privacy', () => {
  test('funziona offline dopo la prima visita', async ({ page, context }) => {
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Scritto prima di andare offline');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.waitForTimeout(500);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('.app-container.visible')).toBeVisible();
    await expect(editor(page)).toContainText('Scritto prima di andare offline');
    await context.setOffline(false);
  });

  test('nessuna richiesta verso servizi esterni', async ({ page }, testInfo) => {
    test.fail(isUpstream(testInfo), 'Originale: carica Google Fonts e lo script di statistiche GoatCounter (gc.zgo.at)');
    const t = track(page);
    await openApp(page);
    await newDoc(page);
    await page.keyboard.type('Contenuto riservato dello studente');
    await exportAs(page, 'exportMdBtn');
    await page.waitForTimeout(800);
    expect(t.external).toEqual([]);
  });

  test('il testo dei documenti non compare in nessuna richiesta di rete', async ({ page }) => {
    const t = track(page);
    await openApp(page);
    await newDoc(page);
    const secret = 'Segreto-' + Date.now();
    await page.keyboard.type(secret);
    await exportAs(page, 'exportDocxBtn');
    await page.waitForTimeout(800);
    for (const r of t.requests) {
      expect(r.url()).not.toContain(secret);
      expect(r.postData() || '').not.toContain(secret);
    }
  });
});
