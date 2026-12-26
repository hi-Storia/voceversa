// Progetto .vove e raccolta di progetti: esportazione con scelta dei documenti,
// apertura con scelta dei progetti, verifica delle impronte, compatibilità
// con gli archivi .hsproject.zip precedenti.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { createHash } from 'node:crypto';
import { toneWav } from './audio-fixtures.mjs';
import { openApp, track, download, storedDocs, newDoc } from './helpers.mjs';
import { openDemo, view, importVoice, exportMenu, studioState } from './studio-helpers.mjs';

/** Due esempi con una voce ciascuno, più il benvenuto e un documento vuoto: quattro documenti. */
async function twoProjects(page) {
  await openApp(page);
  await openDemo(page, 'semplice');
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 1.5);
  await view(page, 'scrittura');
  await newDoc(page); // i pulsanti degli esempi sono nei documenti senza brani
  await openDemo(page, 'articolato');
  await view(page, 'registrazione');
  await importVoice(page, 1, 550, 1.2);
  await view(page, 'scrittura');
}

async function exportCollection(page, { title, skip = [] } = {}) {
  await exportMenu(page, 'collection');
  const dlg = page.locator('#hsAsk');
  await expect(dlg).toContainText('Esporta una raccolta');
  for (const t of skip) await dlg.locator('.hs-pick-row', { hasText: t }).locator('input').uncheck();
  if (title) await dlg.locator('#hsCollTitle').fill(title);
  return download(page, () => dlg.locator('#hsAskOk').click());
}

test('raccolta: si scelgono i documenti, si riapre scegliendo i progetti, nulla si perde', async ({ page, browser }) => {
  const t = track(page);
  await twoProjects(page);
  const file = await exportCollection(page, { title: 'Laboratorio di prova', skip: ['Benvenuto', 'Senza titolo'] });
  expect(file.name).toBe('laboratorio-di-prova.vove');
  // Dentro: manifest della raccolta e due progetti interi, apribili anche da soli.
  const zip = await JSZip.loadAsync(file.buffer);
  const m = JSON.parse(await zip.file('manifest.json').async('string'));
  expect(m.format).toBe('voceversa-raccolta');
  expect(m.title).toBe('Laboratorio di prova');
  // Nell'ordine dell'elenco dei documenti (il più recente per primo), come nella finestra di scelta.
  expect(m.projects.map(p => p.title)).toEqual(['Temporale sul porto (esempio)', 'Una mattina in piazza (esempio)']);
  for (const p of m.projects) {
    const inner = await JSZip.loadAsync(await zip.file(p.file).async('nodebuffer'));
    expect(JSON.parse(await inner.file('manifest.json').async('string')).format).toBe('hi-storia-studio-project');
  }
  expect(t.errors).toEqual([]);

  // Browser pulito: si apre la raccolta e si aggiunge solo il secondo progetto.
  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
  const dlg = fresh.locator('#hsAsk');
  await expect(dlg).toContainText('Apri la raccolta «Laboratorio di prova»');
  await expect(dlg.locator('.hs-pick-row')).toHaveCount(2);
  await dlg.locator('.hs-pick-row', { hasText: 'Una mattina' }).locator('input').uncheck();
  await dlg.locator('#hsAskOk').click();
  await expect(fresh.locator('#hswTitle')).toHaveValue('Temporale sul porto (esempio)');
  let s = await studioState(fresh);
  expect(s.project.cues.length).toBe(14);
  expect(s.project.takes.length).toBe(1);
  expect((await storedDocs(fresh)).docs.map(d => d.title).sort()).toEqual(['Benvenuto in VoceVersa', 'Temporale sul porto (esempio)']);

  // Di nuovo, tutti: due documenti nuovi in più, nessuno sostituito.
  await fresh.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
  await fresh.locator('#hsAsk #hsAskOk').click();
  await expect.poll(async () => (await storedDocs(fresh)).docs.length).toBe(4);
  await expect(fresh.locator('.toast, .notification, [role=status], [role=alert]').filter({ hasText: '2 progetti aperti' }).first()).toBeAttached();
  s = await studioState(fresh);
  expect(s.project.takes.length).toBe(1);
  await ctx.close();
});

test('progetto .vove singolo e archivio .hsproject.zip precedente si aprono allo stesso modo', async ({ page }) => {
  await twoProjects(page);
  const one = await download(page, () => exportMenu(page, 'project'));
  expect(one.name).toBe('temporale-sul-porto-esempio.vove');
  const before = (await storedDocs(page)).docs.length;
  // Lo stesso contenuto con il nome di una volta.
  await page.locator('#hswOpenFile').setInputFiles({ name: 'vecchio.hsproject.zip', mimeType: 'application/zip', buffer: one.buffer });
  await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(before + 1);
  await page.locator('#hswOpenFile').setInputFiles({ name: one.name, mimeType: 'application/octet-stream', buffer: one.buffer });
  await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(before + 2);
  await expect(page.locator('#hsAsk')).toHaveCount(0); // un progetto singolo non chiede nulla
  expect((await studioState(page)).project.takes.length).toBe(1);
});

test('diario da Studio: foto e voce sopravvivono al riavvio e alla riesportazione, anche in raccolta', async ({ page }) => {
  await openApp(page);
  const file = await download(page, () => exportMenu(page, 'project'));
  const zip = await JSZip.loadAsync(file.buffer);
  const manifest = async z => JSON.parse(await z.file('manifest.json').async('string'));
  const m = await manifest(zip);
  const png = Buffer.from(await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]), 'base64');
  const wav = toneWav(330, 1);
  const hash = data => createHash('sha256').update(data).digest('hex');
  m.document.title = 'Diario di prova';
  m.project.diary = [{ id: 'traccia', text: 'Prima lettura', authors: ['Ada'], image: { id: 'foto' }, audio: { id: 'voce' } }];
  m.diary = [
    { id: 'foto', kind: 'diario-immagine', file: 'diario/foto.png', mime: 'image/png', sha256: hash(png) },
    { id: 'voce', kind: 'diario-audio', file: 'diario/voce.wav', mime: 'audio/wav', duration: 1, sha256: hash(wav) }
  ];
  zip.file('manifest.json', JSON.stringify(m)).file('diario/foto.png', png).file('diario/voce.wav', wav);
  const open = async () => page.locator('#hswOpenFile').setInputFiles({
    name: 'prova.vove', mimeType: 'application/octet-stream', buffer: await zip.generateAsync({ type: 'nodebuffer' })
  });
  await open();
  await expect.poll(async () => (await studioState(page)).project?.diary?.length).toBe(1);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  const check = async z => {
    const saved = await manifest(z);
    expect(saved.audio).toEqual([]);
    expect(saved.diary).toHaveLength(2);
    const [entry] = saved.project.diary;
    expect(entry).toMatchObject({ text: 'Prima lettura', authors: ['Ada'] });
    for (const [ref, bytes] of [[entry.image, png], [entry.audio, wav]]) {
      expect(['foto', 'voce']).not.toContain(ref.id);
      const rec = saved.diary.find(x => x.id === ref.id);
      expect(rec.sha256).toBe(hash(bytes));
      expect(await z.file(rec.file).async('nodebuffer')).toEqual(bytes);
    }
  };
  const save = async include => {
    await exportMenu(page, 'project');
    await expect(page.locator('#hsExpDiary')).toBeChecked();
    if (!include) await page.locator('#hsExpDiary').uncheck();
    const out = await download(page, () => page.locator('#hsAskOk').click());
    return JSZip.loadAsync(out.buffer);
  };
  const bare = await save(false);
  expect((await manifest(bare)).project.diary).toEqual([]);
  expect(bare.file(/^diario\//)).toHaveLength(0);
  await check(await save(true));
  const collection = await exportCollection(page, { title: 'Prova' });
  const outer = await JSZip.loadAsync(collection.buffer);
  const project = (await manifest(outer)).projects.find(p => p.title === m.document.title);
  await check(await JSZip.loadAsync(await outer.file(project.file).async('nodebuffer')));
  const before = (await storedDocs(page)).docs.length;
  zip.file('diario/voce.wav', 'danneggiata');
  await open();
  await expect(page.locator('.toast, .notification, [role=alert]').filter({ hasText: 'diario/voce.wav' }).first()).toBeVisible();
  expect((await storedDocs(page)).docs).toHaveLength(before);
});

test('raccolta danneggiata: i progetti integri si aprono, quello danneggiato no e lo si dice', async ({ page }) => {
  await twoProjects(page);
  const file = await exportCollection(page, { title: 'Prova', skip: ['Benvenuto', 'Senza titolo'] });
  const zip = await JSZip.loadAsync(file.buffer);
  const m = JSON.parse(await zip.file('manifest.json').async('string'));
  m.projects.find(p => p.title.startsWith('Una mattina')).sha256 = '0'.repeat(64); // non corrisponde più
  zip.file('manifest.json', JSON.stringify(m));
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  const before = (await storedDocs(page)).docs.length;
  await page.locator('#hswOpenFile').setInputFiles({ name: 'prova.vove', mimeType: 'application/octet-stream', buffer });
  await page.locator('#hsAsk #hsAskOk').click();
  await expect.poll(async () => (await storedDocs(page)).docs.length).toBe(before + 1);
  await expect(page.getByText(/NON aperti: «Una mattina in piazza \(esempio\)» \(il file .* è danneggiato/).first()).toBeAttached();
});

test('raccolta: un documento con una registrazione mancante blocca l\'esportazione e lo nomina', async ({ page }) => {
  await twoProjects(page);
  // La registrazione del primo esempio sparisce dal browser (caso anomalo).
  await page.evaluate(async () => {
    const S = window.HSW.studioApi.state;
    const docs = window.HSW.core.docs.docs;
    const first = docs.find(d => d.title.startsWith('Una mattina'));
    await new Promise(res => {
      const r = indexedDB.open('hi-storia-studio');
      r.onsuccess = () => {
        const tx = r.result.transaction(['projects', 'audio'], 'readwrite');
        const q = tx.objectStore('projects').get(first.id);
        q.onsuccess = () => { for (const t of q.result.takes) tx.objectStore('audio').delete(t.audio); };
        tx.oncomplete = () => { r.result.close(); res(); };
      };
    });
    return S.docId;
  });
  await exportMenu(page, 'collection');
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  await page.locator('#hsAsk #hsAskOk').click();
  await expect(page.getByText(/Raccolta NON esportata: il progetto «Una mattina in piazza \(esempio\)»/).first()).toBeAttached();
  await page.waitForTimeout(500);
  expect(downloaded).toBe(false);
});
