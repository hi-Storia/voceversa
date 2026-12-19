#!/usr/bin/env node
// Screenshot comparativi: originale (upstream/) e Hi-Storia Writer (dist/),
// alle risoluzioni di riferimento e su smartphone.
//   npm run screenshots   →   docs/screenshots/{prima,dopo}/*.png
import { chromium, devices } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from './serve.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const only = process.argv[2]; // "prima" | "dopo" (facoltativo)

const SAMPLE = '<h2>Il castello e il borgo</h2><p>Il castello domina la valle da quasi mille anni. Le prime fonti che lo citano risalgono al <strong>XII secolo</strong>, quando la famiglia dei signori locali ottenne il diritto di fortificare la collina.</p><p>Nel corso della ricerca abbiamo consultato <em>documenti d\'archivio</em>, mappe catastali e testimonianze raccolte fra gli abitanti del borgo.</p><blockquote>«Da bambino salivo sulle mura ogni domenica: da lassù si vedeva il mare.»</blockquote><ul><li>Le mura e le torri</li><li>La cappella e gli affreschi</li><li>Il borgo e le botteghe</li></ul><p>Nelle prossime pagine ricostruiamo la storia del luogo attraverso tre momenti chiave.</p>';

const targets = [
  { key: 'prima', dir: path.join(ROOT, 'upstream'), base: '/' },
  { key: 'dopo', dir: path.join(ROOT, 'dist'), base: '/scrittura/' }
].filter(t => !only || t.key === only);

const VIEWS = [
  { name: '1920x1080', opts: { viewport: { width: 1920, height: 1080 } } },
  { name: '1366x768', opts: { viewport: { width: 1366, height: 768 } } },
  { name: '1024x600', opts: { viewport: { width: 1024, height: 600 } } },
  { name: 'smartphone', opts: (() => { const { defaultBrowserType, ...d } = devices['Pixel 7']; return d; })() }
];

const browser = await chromium.launch();
for (const t of targets) {
  const server = createServer({ dir: t.dir, base: t.base });
  await new Promise(r => server.listen(0, r));
  const url = `http://localhost:${server.address().port}${t.base}`;
  fs.mkdirSync(path.join(OUT, t.key), { recursive: true });
  for (const v of VIEWS) {
    const ctx = await browser.newContext({ ...v.opts, locale: 'it-IT' });
    const page = await ctx.newPage();
    // Blocca le risorse esterne dell'originale per avere screenshot stabili
    // (i font remoti vengono comunque caricati se raggiungibili).
    await page.route(/gc\.zgo\.at/, r => r.abort());
    await page.goto(url);
    await page.locator('.app-container.visible').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(900);
    const shot = name => page.screenshot({ path: path.join(OUT, t.key, `${v.name}-${name}.png`) });
    await shot('benvenuto');
    // Originale e edizione hanno barre diverse (nell'edizione: logo = elenco dei documenti).
    const ed = await page.locator('#hswBrand').count() > 0;
    const docList = () => page.locator(ed ? '#hswBrand' : '#docListBtn').click();
    // Documento di esempio con titolo.
    if (ed) { await docList(); await page.locator('#newDocSidebarBtn').click(); await docList(); }
    else await page.locator('#newDocBtn').click();
    await page.evaluate(html => {
      const el = document.querySelector('.paper-editor-input');
      el.innerHTML = html; el.dispatchEvent(new Event('input', { bubbles: true }));
    }, SAMPLE);
    const title = page.locator('#hswTitle');
    if (await title.count()) await title.fill('Ricerca sul castello di Casa Giacobbe');
    await page.locator('.paper-editor-input h2').click();
    await page.waitForTimeout(1000);
    await shot('documento');
    if (v.name !== 'smartphone') {
      await page.locator(ed ? '#hswExportBtn' : '#exportBtn').click();
      await page.waitForTimeout(500);
      await shot('esporta');
      await page.keyboard.press('Escape');
      if (ed) { await page.locator('#hswMenuBtn').click(); await page.locator('#hswMenuSettings').click(); }
      else await page.locator('#settingsBtn').click();
      await page.waitForTimeout(500);
      await shot('impostazioni');
      await page.keyboard.press('Escape');
      await docList();
      await page.waitForTimeout(500);
      await shot('documenti');
      await docList();
      if (await page.locator('#hswPrivacyBtn').count()) {
        await page.locator('#hswPrivacyBtn').click();
        await page.waitForTimeout(500);
        await shot('i-tuoi-dati');
        await page.keyboard.press('Escape');
      }
      await page.keyboard.press('Control+.');
      await page.waitForTimeout(2400);
      await shot('concentrazione');
    }
    await ctx.close();
  }
  server.close();
  console.log(`✓ ${t.key}: ${path.join(OUT, t.key)}`);
}
await browser.close();
