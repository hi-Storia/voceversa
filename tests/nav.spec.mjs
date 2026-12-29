// Navigazione e interfaccia generale: barra in tre gruppi, logo ed elenco dei
// documenti, selettore, Apri/Esporta, menu generale, pannello Partitura,
// strumenti e barra di stato per ambiente (solo progetto "dist").
import { test, expect } from '@playwright/test';
import { openApp, editor, newDoc, storedDocs, selectDoc } from './helpers.mjs';
import { openDemo, openScore, demoWithVoices, view, studioState, exportMenu } from './studio-helpers.mjs';

const brand = page => page.locator('#hswBrand');

test('logo: apre e chiude l\'elenco dei documenti, con stato, suggerimento e tastiera', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#docListBtn')).toBeHidden(); // il vecchio pulsante «Documenti» non è più nella barra
  await expect(brand(page)).toHaveAttribute('aria-expanded', 'false');
  await expect(brand(page)).toHaveAttribute('title', 'Apri documenti');
  await expect(brand(page)).toHaveAttribute('aria-label', /VoceVersa: apri l'elenco dei documenti/);
  await brand(page).click();
  await expect(page.locator('#panelLeftCollapse')).not.toHaveClass(/collapsed/);
  await expect(brand(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(brand(page)).toHaveAttribute('title', 'Chiudi documenti');
  await expect(brand(page)).toHaveClass(/hsw-brand-open/);
  // Nella barra laterale restano nuovo, apri, elenco, informazioni sulla persistenza.
  for (const s of ['#newDocSidebarBtn', '#hswOpenSideBtn', '#docList', '.hsw-side-note']) await expect(page.locator(s)).toBeVisible();
  // Da tastiera.
  await brand(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#panelLeftCollapse')).toHaveClass(/collapsed/);
  await page.keyboard.press('Space');
  await expect(page.locator('#panelLeftCollapse')).not.toHaveClass(/collapsed/);
  // Anche negli altri ambienti.
  await view(page, 'montaggio');
  await expect(page.locator('#panelLeftCollapse')).toBeVisible();
  await brand(page).click();
  await expect(page.locator('#panelLeftCollapse')).toHaveClass(/collapsed/);
});

test('elenco e selettore condividono lo stesso stato: nuovo, cambio, rinomina, eliminazione', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await page.locator('#hswTitle').fill('Primo compito');
  await expect(page.locator('#hswDocSelLabel')).toHaveText('Primo compito');
  await newDoc(page);
  await page.locator('#hswTitle').fill('Secondo compito');
  await page.locator('#hswTitle').blur();
  const docs = (await storedDocs(page)).docs;
  const first = docs.find(d => d.title === 'Primo compito');
  // Cambio dal selettore: l'elenco laterale segue.
  await selectDoc(page, first.id);
  await expect(page.locator('#hswTitle')).toHaveValue('Primo compito');
  await brand(page).click();
  await expect(page.locator('#docList .doc-item.active .doc-item-title')).toHaveText('Primo compito');
  // Cambio dall'elenco: il selettore segue.
  await page.locator('#docList .doc-item', { hasText: 'Secondo compito' }).click();
  await expect(page.locator('#hswDocSelLabel')).toHaveText('Secondo compito');
  // Eliminazione: il selettore mostra il nuovo documento corrente e non elenca più quello eliminato.
  await page.locator('#docList .doc-item.active [data-hsw-upstream-title="Delete"]').click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('#hswDocSelLabel')).not.toHaveText('Secondo compito');
  await page.locator('#hswDocSel').click();
  await expect(page.locator('#hswDocMenu [data-doc]', { hasText: 'Secondo compito' })).toHaveCount(0);
  await expect(page.locator('#hswDocMenu [aria-checked=true]')).toHaveText(new RegExp(await page.locator('#hswDocSelLabel').textContent()));
});

test('con il cursore nel titolo il primo clic nell\'elenco dei documenti non va perso, nemmeno appena scritta una lettera', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  await page.locator('#hswTitle').fill('Primo compito');
  await newDoc(page);
  await brand(page).click();
  const title = page.locator('#hswTitle'), item = text => page.locator('#docList .doc-item', { hasText: text });
  const write = async text => { await title.click(); await page.keyboard.press('End'); await page.keyboard.type(text); };
  // Con il mouse, tenuto giù più dei 250 ms dopo i quali il titolo appena scritto compare nell'elenco.
  const press = async at => { await at.hover(); await page.mouse.down(); await page.waitForTimeout(400); await page.mouse.up(); };

  await write('Secondo compito');
  await press(item('Primo compito'));
  await expect(title).toHaveValue('Primo compito');
  await title.click(); // solo il cursore nel campo
  await press(item('Secondo compito'));
  await expect(title).toHaveValue('Secondo compito');

  await write(' bis');
  page.once('dialog', d => d.accept('Compito di storia'));
  await press(item('Primo compito').locator('[data-hsw-upstream-title="Rename"]'));
  await expect(item('Compito di storia')).toBeVisible();
  await write('!');
  await press(item('Compito di storia').locator('[data-hsw-upstream-title="Delete"]'));
  await page.locator('#confirmOk').click();
  await expect(item('Compito di storia')).toHaveCount(0);

  // Il titolo scritto compare nell'elenco anche premendo una voce e lasciandola altrove, o uscendo dal campo con Tab.
  await write(' ter');
  await item('Secondo compito').hover();
  await page.mouse.down();
  await page.waitForTimeout(400);
  await page.mouse.move(700, 450);
  await page.mouse.up();
  await expect(item('Secondo compito bis! ter')).toHaveClass(/active/);
  await write('.');
  await page.keyboard.press('Tab');
  await expect(item('Secondo compito bis! ter.')).toHaveClass(/active/);
});

test('solo scrittura: Partitura chiusa, foglio intero; aprirla e chiuderla conserva tutto', async ({ page }) => {
  await openApp(page);
  await newDoc(page);
  const narrow = (await page.locator('.paper-wrapper').boundingBox()).width;
  await expect(page.locator('#hsAside')).toBeHidden();
  // Un esempio con indicazioni e voci; poi la Partitura si chiude.
  await demoWithVoices(page);
  await view(page, 'scrittura');
  await expect(page.locator('#hsAside')).toBeVisible();
  await expect(page.locator('.hs-mgroup').first()).toBeVisible();
  const withPanel = (await page.locator('.paper-wrapper').boundingBox()).width;
  const before = await studioState(page);
  await page.locator('#hsScoreBtn').click();
  await expect(page.locator('#hsAside')).toBeHidden();
  await expect(page.locator('#hsScoreBtn')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.hs-mgroup')).toHaveCount(0); // il foglio resta pulito
  expect((await page.locator('.paper-wrapper').boundingBox()).width).toBeGreaterThan(withPanel + 200);
  expect(narrow).toBeGreaterThan(withPanel + 200);
  // Indicazioni, take e montaggio restano; registrazione e montaggio funzionano anche a pannello chiuso.
  const after = await studioState(page);
  expect(after.project.cues).toEqual(before.project.cues);
  expect(after.project.takes.length).toBe(3);
  await view(page, 'montaggio');
  await expect(page.locator('.hs-clip')).not.toHaveCount(0);
  // La scelta resta per questo documento dopo un ricaricamento.
  await view(page, 'scrittura');
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect(page.locator('#hsAside')).toBeHidden();
  await openScore(page);
  await expect(page.locator('.hs-brano')).toHaveCount(3);
  // Chiusura anche dal pannello stesso.
  await page.locator('#hsScoreClose').click();
  await expect(page.locator('#hsAside')).toBeHidden();
});

test('progetti chiusi con le versioni precedenti tornano con tutti i dati', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  const s = await studioState(page);
  // Simula «Chiudi Studio per questo documento» della versione precedente.
  await page.evaluate(id => new Promise(res => {
    const r = indexedDB.open('hi-storia-studio');
    r.onsuccess = () => { const st = r.result.transaction('projects', 'readwrite').objectStore('projects'); const q = st.get(id); q.onsuccess = () => { st.put({ ...q.result, enabled: false }).onsuccess = () => res(); }; };
  }), s.project.docId);
  await page.evaluate(() => localStorage.removeItem('hs-score-panel'));
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect(page.locator('#hsAside')).toBeVisible(); // ha brani e indicazioni: Partitura aperta
  expect((await studioState(page)).project.cues.length).toBe(13);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-rec-item')).toHaveCount(3);
});

test('Esporta: sezioni distinte, stato contestuale, Ctrl+E e profili audio', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  // Senza voci: l'audio non si può esportare e lo dice; partitura e progetto sì.
  await page.keyboard.press('Control+e');
  const menu = page.locator('#hswExportMenu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-section]')).toHaveCount(3);
  await expect(menu.locator('h3')).toHaveText(['Documento', 'Produzione sonora', 'Progetto modificabile']);
  await expect(menu.locator('[data-export=audio-voce]')).toHaveAttribute('aria-disabled', 'true');
  await expect(menu.locator('[data-export=audio-voce]')).toContainText('Serve almeno una voce');
  await expect(menu.locator('[data-export=score]')).not.toHaveAttribute('aria-disabled', 'true');
  await menu.locator('[data-export=audio-voce]').click({ force: true }); // non fa niente
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#exportModal')).not.toHaveClass(/open/); // la finestra originale non si apre
  // Con le voci: il profilo scelto nel menu è quello della finestra.
  await view(page, 'registrazione');
  for (const [i, f] of [[0, 440], [1, 660], [2, 880]]) {
    await page.locator('.hs-rec-item').nth(i).click();
    const { toneWav } = await import('./audio-fixtures.mjs');
    await page.locator('#hsImportAudio').setInputFiles({ name: `v${i}.wav`, mimeType: 'audio/wav', buffer: toneWav(f, 1) });
    await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  }
  await exportMenu(page, 'audio-voce');
  await expect(page.locator('#hsExport input[value=voce]')).toBeChecked();
  await page.keyboard.press('Escape');
  // Apri è disponibile in tutti gli ambienti.
  for (const v of ['scrittura', 'registrazione', 'montaggio']) {
    await view(page, v);
    await expect(page.locator('#hswOpenBtn')).toBeVisible();
    await expect(page.locator('#hswExportBtn')).toBeVisible();
  }
  // Nessun «upload» nell'interfaccia: i file restano sul computer.
  expect(await page.evaluate(() => /upload|carica sul server/i.test(document.querySelector('.top-bar').innerText + ' ' + [...document.querySelectorAll('.top-bar [title]')].map(e => e.title).join(' ')))).toBe(false);
});

test('menu generale: tutte le azioni esistenti raggiungibili, anche da tastiera', async ({ page }) => {
  await openApp(page);
  const open = async () => { await page.locator('#hswMenuBtn').click(); await expect(page.locator('#hswMenu')).toBeVisible(); };
  await open();
  await expect(page.locator('#hswMenu [role=menuitem]')).toHaveText([/Impostazioni/, /Aspetto e visualizzazione/, /Statistiche di scrittura/, /Nascondi le barre/, /Schermo intero/, /Installa l'applicazione/, /I tuoi dati/, /Aiuto e guida/, /Informazioni e licenze/]);
  // Tastiera: il primo elemento ha il fuoco, Fine/Inizio, frecce, Esc restituisce il fuoco.
  await expect(page.locator('#hswMenuSettings')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.locator('#hswMenuAbout')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#hswMenuSettings')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#hswMenuBtn')).toBeFocused();
  // Installazione: senza proposta del browser, la voce spiega perché non è disponibile.
  await open();
  await expect(page.locator('#hswMenuInstall')).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  for (const [id, check] of [
    ['#hswMenuSettings', () => expect(page.locator('#settingsPanel')).toHaveClass(/open/)],
    ['#hswMenuAbout', () => expect(page.locator('#settingsPanel .about-name')).toBeInViewport()],
    ['#hswMenuData', () => expect(page.locator('#hswPrivacyModal')).toHaveClass(/open/)],
    ['#hswMenuHelp', () => expect(page.locator('#helpModal')).toHaveClass(/open/)],
    ['#hswMenuStats', () => expect(page.locator('#panelRightCollapse')).not.toHaveClass(/collapsed/)]
  ]) {
    await open();
    await page.locator(id).click();
    await check();
    await page.keyboard.press('Escape');
    if (await page.locator('#settingsPanel.open').count()) await page.locator('#closeSettingsBtn').click();
  }
  // Le statistiche si aprono anche dal conteggio delle parole.
  await page.locator('.hsw-words').click();
  await expect(page.locator('#panelRightCollapse')).toHaveClass(/collapsed/);
  await page.locator('.hsw-words').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#panelRightCollapse')).not.toHaveClass(/collapsed/);
});

test('strumenti e barra di stato secondo l\'ambiente', async ({ page }) => {
  await openApp(page);
  await openDemo(page);
  await expect(page.locator('#formatToolbar')).toBeVisible();
  await expect(page.locator('#hswFocusBtn')).toBeVisible();
  await expect(page.locator('#hsScoreBtn')).toBeVisible();
  await expect(page.locator('#wordCount')).toBeVisible();
  for (const v of ['registrazione', 'montaggio']) {
    await view(page, v);
    await expect(page.locator('#formatToolbar')).toBeHidden();
    await expect(page.locator('#hsScoreBtn')).toBeHidden();
    await expect(page.locator('#wordCount')).toBeHidden();
    await expect(page.locator('#lineNum')).toBeHidden();
    await expect(page.locator('#hsStatusInfo')).toBeVisible();
    await expect(page.locator('#saveStatus')).toBeVisible(); // il salvataggio resta sempre leggibile
    await expect(page.locator('#hswDocSelLabel')).toHaveText('Una mattina in piazza (esempio)');
  }
  // Il nome dell'applicazione.
  await expect(page).toHaveTitle('VoceVersa');
  await expect(page.locator('#hswBrand .brand-name')).toHaveText('VoceVersa');
  await expect(page.locator('#hswBrand .hsw-wordmark-top')).toHaveCount(0);
  await view(page, 'scrittura');
  await editor(page).click();
  await expect(page.locator('#hsPost')).toBeHidden(); // la postproduzione resta nel Montaggio
});
