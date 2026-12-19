// Aggiornamento dell'applicazione senza perdita dei documenti.
// Simula una nuova pubblicazione su Aruba: si serve una copia di dist/,
// la si "ripubblica" con una versione diversa e si verifica che il service
// worker si aggiorni, che l'utente venga avvisato e che documenti e
// impostazioni restino intatti.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../scripts/serve.mjs';
import { editor, newDoc, storedDocs, openSettings } from './helpers.mjs';

const DIST = path.resolve(process.env.HSW_DIST || 'dist');

test('una nuova versione pubblicata si installa senza perdere i documenti', async ({ page }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hsw-update-'));
  fs.cpSync(DIST, dir, { recursive: true });
  const server = createServer({ dir, base: '/scrittura/' });
  await new Promise(r => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/scrittura/`;
  try {
    const swVersion = () => page.evaluate(() => new Promise(res => {
      const ch = new MessageChannel();
      ch.port1.onmessage = e => res(e.data);
      navigator.serviceWorker.controller.postMessage({ type: 'HSW_VERSION' }, [ch.port2]);
    }));

    await page.goto(url);
    await expect(page.locator('.app-container.visible')).toBeVisible();
    await newDoc(page);
    await page.keyboard.type('Bozza scritta con la versione precedente');
    await page.locator('#hswTitle').fill('Compito di italiano');
    await openSettings(page);
    await page.locator('.theme-swatch.sw-sepia').click();
    await page.keyboard.press('Escape');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const oldVersion = await swVersion();

    // Nuova pubblicazione: cambia un file e la versione del service worker.
    const sw = fs.readFileSync(path.join(dir, 'sw.js'), 'utf8');
    fs.writeFileSync(path.join(dir, 'sw.js'), sw.replace(`const VERSION = '${oldVersion}'`, `const VERSION = '${oldVersion}-nuova'`));
    fs.appendFileSync(path.join(dir, 'custom', 'hi-storia.css'), '\n.hsw-test-nuova-versione{}\n');

    await page.reload();
    await expect(page.locator('#hswUpdateToast')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('#hswUpdateToast')).toContainText('I tuoi documenti restano salvati');
    await page.locator('#hswUpdateToast .btn-primary').click();
    await page.waitForLoadState('load');
    await expect(page.locator('.app-container.visible')).toBeVisible();

    expect(await swVersion()).toBe(`${oldVersion}-nuova`);
    await expect(editor(page)).toContainText('Bozza scritta con la versione precedente');
    await expect(page.locator('#hswTitle')).toHaveValue('Compito di italiano');
    await expect(page.locator('body')).toHaveAttribute('data-theme', 'sepia');
    expect((await storedDocs(page)).docs.length).toBe(2);
    // Solo la cache della versione attiva resta in uso.
    const keys = await page.evaluate(() => caches.keys());
    expect(keys.filter(k => k.startsWith('hi-storia-writer:'))).toEqual([`hi-storia-writer:/scrittura/:${oldVersion}-nuova`]);
    const css = await page.evaluate(async () => (await (await fetch(document.querySelector('link[href*="hi-storia.css"]').href)).text()));
    expect(css).toContain('hsw-test-nuova-versione');
  } finally {
    server.close();
  }
});

test('le cache di altre applicazioni sulla stessa origine non vengono toccate', async ({ page }) => {
  await page.goto('./');
  await page.evaluate(async () => {
    await (await caches.open('altra-app-v1')).put('/altra/dato', new Response('ok'));
    await (await caches.open('typewriter-web-v1.4.0')).put('/x', new Response('ok'));
  });
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForTimeout(500);
  const keys = await page.evaluate(() => caches.keys());
  expect(keys).toEqual(expect.arrayContaining(['altra-app-v1', 'typewriter-web-v1.4.0']));
});
