// Biblioteca e materiali sonori (06/12/2026): materiale e uso distinti,
// funzione scelta da chi monta (effetto o ambiente), duplicati per impronta
// SHA-256, gestione dei suoni propri, provenienza e licenze, crediti sonori,
// rimozione sicura, archivi. Materiali realistici: una lunga pioggia, un
// effetto breve, un ambiente ripetibile, un omonimo con contenuto diverso,
// due file identici con nomi diversi.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, track, download, newDoc } from './helpers.mjs';
import { demoWithVoices, view, timeline, studioState, exportMenu, exportAudio, importVoice, applyForm, menuItem } from './studio-helpers.mjs';
import { toneWav, readWav } from './audio-fixtures.mjs';
import { cupolotta, addCue, form, save, B } from './cupolotta.mjs';

/** Rumore filtrato deterministico (pioggia), WAV PCM 16 bit mono. */
function noiseWav(seconds, seed = 1, rate = 22050) {
  const n = Math.round(seconds * rate);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let x = seed, y = 0;
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) % 2147483648; y = 0.7 * y + 0.3 * (x / 1073741824 - 1); b.writeInt16LE(Math.round(y * 0.4 * 32767), 44 + i * 2); }
  return b;
}
const PIOGGIA = noiseWav(20, 7);               // registrazione lunga di pioggia
const PIOGGIA_ALTRA = noiseWav(6, 99);         // stesso nome, contenuto diverso
const COLPO = toneWav(880, 0.6);               // effetto breve
const VENTO = toneWav(180, 4);                 // ambiente ripetibile
const file = (name, buffer) => ({ name, mimeType: 'audio/wav', buffer });

const lib = page => page.locator('#hsLibrary');
const exact = t => new RegExp('^' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
/** Elemento della biblioteca con quel titolo esatto (il catalogo ha altri suoni con parole simili). */
const item = (page, title) => lib(page).locator('.hs-lib-item:not(.hs-lib-hidden .hs-lib-item)', { has: page.locator('strong', { hasText: exact(title) }) });
const userRecords = page => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const q = r.result.transaction('audio').objectStore('audio').getAll(); q.onsuccess = () => { res(q.result.filter(a => a.kind === 'user-sample').map(a => ({ id: a.id, title: a.title || a.name, fileName: a.fileName, hidden: !!a.hidden, sha256: a.sha256, size: a.blob.size, category: a.category, author: a.author, license: a.license }))); r.result.close(); }; };
}));
/** Importa un file dalla biblioteca già aperta e aspetta l'esito. */
async function importInLibrary(page, f) {
  await lib(page).locator('input[type=file]').setInputFiles(f);
}
async function openAdd(page) {
  await page.locator('#hsAddSound').click();
  await expect(lib(page)).toBeVisible();
}
async function montage(page) {
  await openApp(page);
  await demoWithVoices(page);
  await view(page, 'montaggio');
}

test.describe('Biblioteca: importazione e duplicati', () => {
  test('importare nella Biblioteca non crea clip; duplicati per contenuto; omonimi distinti; annullare non crea nulla', async ({ page }) => {
    const t = track(page);
    await montage(page);
    await openAdd(page);
    // Importare aggiunge il materiale alla Biblioteca, non alla composizione; nessuna categoria imposta.
    await importInLibrary(page, file('pioggia.wav', PIOGGIA));
    await expect(page.locator('#hsLibStatus')).toContainText('aggiunto ai tuoi suoni');
    await expect(lib(page).locator('.hs-lib-tabs button.active')).toHaveText('Suoni tuoi');
    await expect(item(page, 'pioggia')).toContainText('categoria non indicata');
    expect((await studioState(page)).project.freeClips).toEqual([]);
    await expect(lib(page).locator('.hs-lib-dyn')).not.toContainText('null');
    let recs = await userRecords(page);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ title: 'pioggia', fileName: 'pioggia.wav', category: '', hidden: false });
    expect(recs[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    // Stesso nome e stesso contenuto: si riusa il materiale esistente, nessuna copia.
    await importInLibrary(page, file('pioggia.wav', PIOGGIA));
    await expect(page.locator('#hsLibStatus')).toContainText('già nella tua Biblioteca');
    expect(await userRecords(page)).toHaveLength(1);
    // Nome diverso, contenuto identico: si chiede; «Annulla» non aggiunge nulla.
    await importInLibrary(page, file('colpo.wav', COLPO));
    await importInLibrary(page, file('colpo-copia.wav', COLPO));
    await expect(page.locator('#hsAsk')).toContainText('Questo suono è già nella tua Biblioteca');
    await expect(page.locator('#hsAskText')).toContainText('«colpo-copia.wav» ha lo stesso contenuto di «colpo»');
    await page.locator('#hsAskCancel').click();
    await expect(page.locator('#hsLibStatus')).toContainText('Importazione annullata');
    expect(await userRecords(page)).toHaveLength(2);
    await importInLibrary(page, file('colpo-copia.wav', COLPO));
    await page.locator('#hsAskOk').click();
    await expect(page.locator('#hsLibStatus')).toContainText('Nessuna copia creata');
    expect(await userRecords(page)).toHaveLength(2);
    // Stesso nome, contenuto diverso: si importa, con un titolo distinto.
    await importInLibrary(page, file('pioggia.wav', PIOGGIA_ALTRA));
    await expect(page.locator('#hsLibStatus')).toContainText('stesso nome ma un contenuto diverso');
    recs = await userRecords(page);
    expect(recs.map(r => r.title).sort()).toEqual(['colpo', 'pioggia', 'pioggia (2)']);
    expect(new Set(recs.map(r => r.sha256)).size).toBe(3);
    // File non audio: nessun materiale incompleto.
    await importInLibrary(page, { name: 'appunti.wav', mimeType: 'audio/wav', buffer: Buffer.from('non sono un suono') });
    await expect(page.locator('#hsLibStatus')).toContainText('Nulla è stato aggiunto');
    expect(await userRecords(page)).toHaveLength(3);
    expect((await studioState(page)).project.freeClips).toEqual([]);
    expect(t.errors.filter(e => !/decod|Unable to decode|EncodingError/i.test(e))).toEqual([]);
  });

  test('duplicati già presenti dai progetti precedenti: segnalati, mai uniti o cancellati da soli', async ({ page }) => {
    await montage(page);
    // Due suoni identici importati con una versione precedente (senza impronta né nome del file).
    await page.evaluate(async bytes => {
      const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
      await new Promise(res => {
        const r = indexedDB.open('hi-storia-studio');
        r.onsuccess = () => { const tx = r.result.transaction('audio', 'readwrite'); const s = tx.objectStore('audio');
          for (const id of ['uold1', 'uold2']) s.put({ id: 'smp-' + id, docId: null, blob, mime: 'audio/wav', duration: 0.6, name: 'Colpo vecchio ' + id.slice(-1), kind: 'user-sample', category: 'effetto', created: 1 });
          tx.oncomplete = () => { r.result.close(); res(); }; };
      });
    }, [...COLPO]);
    await page.reload();
    await view(page, 'montaggio');
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await expect(item(page, 'Colpo vecchio 1').locator('.hs-lib-twin')).toContainText('Stesso file di «Colpo vecchio 2»');
    // Nessuna informazione inventata per i suoni dei progetti precedenti.
    await expect(item(page, 'Colpo vecchio 1')).toContainText('Licenza non specificata');
    const recs = await userRecords(page);
    expect(recs).toHaveLength(2);
    expect(recs[0].sha256).toBe(recs[1].sha256);
  });
});

test.describe('Materiale e funzione', () => {
  test('lo stesso materiale come effetto e come ambiente, più volte, senza copiare il file; cambio di funzione che conserva le modifiche', async ({ page }) => {
    const t = track(page);
    await montage(page);
    await openAdd(page);
    await importInLibrary(page, file('pioggia.wav', PIOGGIA));
    await expect(page.locator('#hsLibStatus')).toContainText('aggiunto');
    // Scelta della funzione: una volta, in alto; il pulsante dice che cosa succede.
    await expect(lib(page).locator('.hs-lib-as')).toContainText('Effetto: un evento sonoro');
    await expect(item(page, 'pioggia').locator('.btn-primary')).toHaveText('Aggiungi come effetto');
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
    await expect(item(page, 'pioggia').locator('.btn-primary')).toHaveText('Aggiungi come ambiente');
    await item(page, 'pioggia').locator('.btn-primary').click();
    await page.evaluate(() => { window.HSW.studioApi.state.seek = 2; });
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Effetto' }).click();
    await item(page, 'pioggia').locator('.btn-primary').click();
    let st = await studioState(page);
    expect(st.project.freeClips.map(f => f.track)).toEqual(['ambienti', 'effetti']);
    expect(new Set(st.project.freeClips.map(f => f.source)).size).toBe(1);
    expect(await userRecords(page)).toHaveLength(1);
    // Un suono consigliato come effetto può fare da ambiente (e il catalogo da effetto).
    await openAdd(page);
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
    await lib(page).locator('.hs-lib-item[data-sample="campana"] .btn-primary').click();
    st = await studioState(page);
    expect(st.project.freeClips[2]).toMatchObject({ track: 'ambienti', source: 'sample:campana', loop: false });
    // Cambio di funzione: posizione, durata, tagli, volume, dissolvenze restano.
    const fx = st.project.freeClips[1].id;
    await page.locator(`.hs-clip[data-clip="${fx}"]`).click();
    await expect(page.locator('#hsFnEffetto')).toHaveAttribute('aria-checked', 'true');
    await page.locator('#hsInspTrimIn').fill('1'); await page.locator('#hsInspTrimIn').press('Enter');
    await applyForm(page, 'uscita');
    await page.locator('#hsInspGainDb').fill('-4'); await page.locator('#hsInspGainDb').press('Enter');
    const before = (await timeline(page)).clips.find(c => c.id === fx);
    await page.locator('#hsFnAmbiente').click();
    await expect(page.locator(`.hs-lane-ambienti .hs-clip[data-clip="${fx}"]`)).toBeVisible();
    await expect(page.locator('#hsMixStatus')).toContainText('ora è usato come ambiente');
    const after = (await timeline(page)).clips.find(c => c.id === fx);
    for (const k of ['start', 'duration', 'offset', 'gain', 'fadeIn', 'fadeOut', 'loop', 'source', 'env', 'envOwnsFades']) expect(after[k], k).toEqual(before[k]);
    expect(after.env.at(-1).v).toBe(0);
    expect(after.track).toBe('ambienti');
    await expect(page.locator(`.hs-clip[data-clip="${fx}"]`)).toHaveClass(/selected/);
    await expect(page.locator('#hsFnAmbiente')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#hsInspector .hs-insp-swatch')).toHaveClass(/hs-swatch-ambiente/);
    // Annulla / ripeti; resta dopo il ricaricamento.
    await page.keyboard.press('Control+z');
    expect((await studioState(page)).project.freeClips.find(f => f.id === fx).track).toBe('effetti');
    await page.keyboard.press('Control+y');
    await page.reload();
    await view(page, 'montaggio');
    const again = (await timeline(page)).clips.find(c => c.id === fx);
    expect([again.track, again.start, again.duration, again.fadeOut]).toEqual([after.track, after.start, after.duration, after.fadeOut]);
    expect(t.errors).toEqual([]);
  });

  test('segnaposto della Partitura completato con un suono di altra categoria: indicazione, testo e funzione conservati', async ({ page }) => {
    await openApp(page);
    await cupolotta(page);
    await addCue(page, B);
    await form(page).locator('select[name=type]').selectOption('ambiente');
    await form(page).locator('input[name=note]').fill('Scroscio sulla piazza');
    await save(page);
    await view(page, 'registrazione');
    await importVoice(page, B, 550, 3.0, 'cupola-b.wav');
    await view(page, 'montaggio');
    const cue0 = (await studioState(page)).project.cues.find(c => c.note === 'Scroscio sulla piazza');
    await page.locator(`.hs-missing[data-missing="${cue0.id}"]`).click();
    await page.locator('#hsMissLibrary').click();
    await expect(page.locator('.hs-lib-for')).toContainText('la funzione è quella dell');
    await expect(lib(page).locator('.hs-lib-as')).toHaveCount(0); // nessuna nuova scelta della funzione
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Tutti' }).click();
    await lib(page).locator('.hs-lib-item[data-sample="campana"] .btn-primary').click(); // consigliato come effetto
    const cue1 = (await studioState(page)).project.cues.find(c => c.id === cue0.id);
    expect(cue1).toMatchObject({ ...cue0, sample: 'campana' });
    const c = (await timeline(page)).clips.find(x => x.id === 'c-' + cue0.id);
    expect([c.track, c.kind]).toEqual(['ambienti', 'ambiente']);
    // Funzione decisa dall'indicazione: spiegata, con il collegamento alla Partitura; niente cambio qui.
    // Dal 07/12/2026 la funzione è nell'identità della clip: il suo menu lo spiega e porta alla Partitura.
    await expect(page.locator('#hsFnMenu > summary')).toContainText('Ambiente');
    await expect(page.locator('#hsFnAmbiente')).toHaveCount(0);
    const toScore = await menuItem(page, 'hsFnScore');
    await expect(page.locator('#hsFnMenu')).toContainText('decisa dall’indicazione della Partitura');
    await toScore.click();
    await expect(page.locator('#hsNav [data-view=scrittura]')).toHaveClass(/active/);
    await expect(page.locator('#hsAside')).toBeVisible();
    // Nella Partitura il suono scelto compare nel menu del suono (altri suoni in un gruppo a parte).
    expect((await studioState(page)).project.cues.find(x => x.id === cue0.id).type).toBe('ambiente');
  });
});

test.describe('Suoni propri: informazioni, crediti, rimozione, archivi', () => {
  test('rinomina, provenienza e licenza: il file non cambia, i riferimenti restano, il suono esportato è identico', async ({ page }) => {
    const t = track(page);
    await montage(page);
    await openAdd(page);
    await importInLibrary(page, file('pioggia-sul-tetto.wav', PIOGGIA));
    await item(page, 'pioggia sul tetto').locator('.btn-primary').click();
    await openAdd(page);
    await importInLibrary(page, file('colpo.wav', COLPO));
    await item(page, 'colpo').locator('.btn-primary').click();
    const plain = await exportAudio(page, 'master', { credits: false });
    // Menu del materiale: Rinomina apre la scheda con il titolo pronto da modificare.
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await item(page, 'pioggia sul tetto').locator('.hs-lib-more').click();
    await expect(item(page, 'pioggia sul tetto').locator('[role=menuitem]')).toHaveText(['Rinomina', 'Informazioni e provenienza', 'Scarica il file originale', 'Elimina dalla Biblioteca…']);
    await item(page, 'pioggia sul tetto').locator('[data-action=rename]').click();
    await expect(page.locator('#hsInfoTitle')).toBeFocused();
    await expect(page.locator('#hsInfo')).toContainText('pioggia-sul-tetto.wav');
    await expect(page.locator('#hsInfo')).toContainText('20,0 s');
    await expect(page.locator('#hsInfo')).toContainText('WAV');
    await expect(page.locator('#hsInfoUses')).toContainText('1 progetto');
    // Nessuna licenza aperta assegnata da sola.
    await expect(page.locator('#hsInfoLicense')).toHaveValue('');
    await page.locator('#hsInfoTitle').fill('Pioggia sul tetto <b>di notte</b>');
    await page.locator('#hsInfoAuthor').fill('Classe 3B');
    await page.locator('#hsInfoProvenance').selectOption('registrazione-propria');
    await page.locator('#hsInfoLicense').selectOption('CC BY');
    await page.locator('#hsInfoLicenseVersion').fill('4.0');
    await page.locator('#hsInfoSourceUrl').fill('https://example.org/pioggia');
    await page.locator('#hsInfoAttribution').fill('Pioggia sul tetto — Classe 3B, CC BY 4.0');
    await page.locator('#hsInfoSave').click();
    await expect(page.locator('#hsLibStatus')).toContainText('salvate');
    // Il titolo è testo, non HTML; il file originale e i riferimenti non cambiano.
    await expect(item(page, 'Pioggia sul tetto <b>di notte</b>')).toBeVisible();
    await expect(lib(page).locator('.hs-lib-item strong b')).toHaveCount(0);
    const recs = await userRecords(page);
    expect(recs.find(r => r.fileName === 'pioggia-sul-tetto.wav')).toMatchObject({ title: 'Pioggia sul tetto <b>di notte</b>', author: 'Classe 3B', license: 'CC BY' });
    const dl = await download(page, async () => { await item(page, 'Pioggia sul tetto <b>di notte</b>').locator('.hs-lib-more').click(); await item(page, 'Pioggia sul tetto <b>di notte</b>').locator('[data-action=download]').click(); });
    expect(dl.name).toBe('pioggia-sul-tetto.wav');
    expect(Buffer.compare(dl.buffer, PIOGGIA)).toBe(0);
    // Esc chiude la Biblioteca anche con una clip selezionata (la selezione resta).
    const selBefore = await page.evaluate(() => window.HSW.studioApi.state.montage.selected);
    expect(selBefore).toBeTruthy();
    await page.keyboard.press('Escape');
    await expect(lib(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.HSW.studioApi.state.montage.selected)).toBe(selBefore);
    // Nel Montaggio le informazioni sono raggiungibili dalla clip.
    const st = await studioState(page);
    await page.locator(`.hs-clip[data-clip="${st.project.freeClips[0].id}"]`).click();
    await expect(page.locator('.hs-insp-material')).toContainText('Pioggia sul tetto <b>di notte</b>');
    await expect(page.locator('.hs-insp-material')).toContainText('licenza dichiarata: CC BY 4.0');
    await page.locator('#hsSoundInfo').click();
    await expect(page.locator('#hsInfoAuthor')).toHaveValue('Classe 3B');
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // Crediti sonori: una voce per materiale, informazioni mancanti segnalate, testo scaricabile.
    await page.locator('#hsTabComp').click();
    await page.locator('#hsCreditsBtn').click();
    const cr = page.locator('#hsCredits');
    // Una riga per materiale usato (i suoni del catalogo dell'esempio più i due importati), mai ripetuta.
    const usedMaterials = new Set([...st.project.cues.map(c => c.sample), ...st.project.freeClips.map(f => f.source.slice(7))].filter(Boolean));
    await expect(cr.locator('tbody tr')).toHaveCount(usedMaterials.size);
    await expect(cr.locator('tbody tr', { hasText: 'Pioggia sul tetto' })).toHaveCount(1);
    await expect(cr.locator('tr', { hasText: 'Pioggia sul tetto' })).toContainText('CC BY 4.0 (dichiarata)');
    await expect(cr.locator('tr', { hasText: 'colpo' }).locator('.hs-cr-missing')).toHaveCount(3);
    await expect(page.locator('#hsCreditsMissing')).toContainText('1 suono ha informazioni da completare');
    const txt = await download(page, () => page.locator('#hsCreditsDownload').click());
    const text = txt.buffer.toString('utf8');
    expect(text).toContain('Pioggia sul tetto <b>di notte</b>» — Classe 3B');
    expect(text).toContain('licenza (dichiarata da chi ha importato il suono): CC BY 4.0');
    expect(text).toContain('attribuzione: Pioggia sul tetto — Classe 3B, CC BY 4.0');
    expect(text).toContain('[informazioni da completare: autore, licenza, fonte]');
    expect(text.match(/Pioggia sul tetto <b>/g)).toHaveLength(1);
    await page.keyboard.press('Escape');
    // Le informazioni non cambiano il suono; l'esportazione resta possibile anche con informazioni incomplete.
    const again = await exportAudio(page, 'master', { credits: false });
    const a = readWav(plain.buffer).left, b = readWav(again.buffer).left;
    expect(b.length).toBe(a.length);
    // Scarto in unità del PCM a 16 bit: al massimo 1 (tolleranza documentata del motore audio).
    let maxd = 0; for (let i = 0; i < a.length; i++) maxd = Math.max(maxd, Math.round(Math.abs(a[i] - b[i]) * 32767));
    expect(maxd).toBeLessThanOrEqual(1);
    // Nessuna connessione esterna (l'indirizzo della fonte è solo testo).
    expect(t.external).toEqual([]);
  });

  test('eliminare: materiale non usato cancellato; usato rimosso dall\'elenco ma conservato; altri progetti; nessun segnaposto; archivio', async ({ page, browser }) => {
    await montage(page);
    await openAdd(page);
    await importInLibrary(page, file('vento.wav', VENTO));
    await importInLibrary(page, file('colpo.wav', COLPO));
    // Il vento entra nella composizione; il colpo resta solo in biblioteca.
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
    await item(page, 'vento').locator('.btn-primary').click();
    const free = (await studioState(page)).project.freeClips[0];
    // Non usato: eliminazione definitiva, con conferma.
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await item(page, 'colpo').locator('.hs-lib-more').click();
    await item(page, 'colpo').locator('[data-action=delete]').click();
    await expect(page.locator('#hsAskText')).toContainText('Non è usato in nessun progetto');
    await page.locator('#hsAskOk').click();
    await expect(page.locator('#hsLibStatus')).toContainText('eliminato');
    expect((await userRecords(page)).map(r => r.title)).toEqual(['vento']);
    // Usato: si toglie dall'elenco, i dati restano; la clip continua a suonare (nessun segnaposto).
    await item(page, 'vento').locator('.hs-lib-more').click();
    await item(page, 'vento').locator('[data-action=delete]').click();
    await expect(page.locator('#hsAskText')).toContainText('Questo suono è utilizzato in 1 progetto');
    await expect(page.locator('#hsAskText')).toContainText('verrà conservato nei progetti che lo utilizzano');
    await page.locator('#hsAskOk').click();
    await expect(item(page, 'vento')).toHaveCount(0);
    expect(await userRecords(page)).toMatchObject([{ title: 'vento', hidden: true }]);
    await page.keyboard.press('Escape');
    const c = (await timeline(page)).clips.find(x => x.id === free.id);
    expect(c).toMatchObject({ source: free.source, track: 'ambienti' });
    expect(c.duration).toBeCloseTo(4, 1);
    await expect(page.locator(`.hs-clip[data-clip="${free.id}"]`)).toBeVisible();
    await expect(page.locator('.hs-missing')).toHaveCount(0);
    const wav = await exportAudio(page, 'master', { credits: false });
    expect(readWav(wav.buffer).left.length).toBeGreaterThan(0);
    // Il progetto si esporta e si riapre in un browser pulito anche con il suono tolto dall'elenco.
    const zip = await download(page, () => exportMenu(page, 'project'));
    const ctx = await browser.newContext();
    const fresh = await ctx.newPage();
    await openApp(fresh);
    await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    await expect(fresh.locator('#hsAsk')).toHaveCount(0);
    await view(fresh, 'montaggio');
    const c2 = (await timeline(fresh)).clips.find(x => x.id === free.id);
    expect(c2).toMatchObject({ source: free.source, track: 'ambienti' });
    expect(c2.duration).toBeCloseTo(4, 1);
    expect(readWav((await exportAudio(fresh, 'master', { credits: false })).buffer).left.length).toBeGreaterThan(0);
    await ctx.close();
    // Si può rimettere nella Biblioteca.
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await lib(page).locator('.hs-lib-hidden summary').click();
    await lib(page).locator('.hs-lib-hidden button', { hasText: 'Rimetti nella Biblioteca' }).click();
    await expect(item(page, 'vento')).toBeVisible();
    // Usato da un ALTRO progetto locale: da un documento nuovo il suono risulta ancora usato e non si può cancellare.
    await page.keyboard.press('Escape');
    await view(page, 'scrittura');
    await newDoc(page);
    await view(page, 'montaggio');
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await item(page, 'vento').locator('.hs-lib-more').click();
    await item(page, 'vento').locator('[data-action=info]').click();
    await expect(page.locator('#hsInfoUses')).toContainText('1 progetto di questo browser');
    await page.locator('#hsInfoBack').click();
    await item(page, 'vento').locator('.hs-lib-more').click();
    await item(page, 'vento').locator('[data-action=delete]').click();
    await expect(page.locator('#hsAskText')).toContainText('utilizzato in 1 progetto');
    await page.locator('#hsAskCancel').click();
    expect(await userRecords(page)).toMatchObject([{ title: 'vento', hidden: false }]);
  });

  test('archivio: tre suoni propri con provenienze diverse, un file ciascuno, completi, riaperti in un browser pulito; crediti consultabili', async ({ page, browser }) => {
    await montage(page);
    await openAdd(page);
    await importInLibrary(page, file('pioggia.wav', PIOGGIA));
    await importInLibrary(page, file('colpo.wav', COLPO));
    await item(page, 'pioggia').locator('.hs-lib-more').click();
    await item(page, 'pioggia').locator('[data-action=info]').click();
    await page.locator('#hsInfoAuthor').fill('Archivio della scuola');
    await page.locator('#hsInfoLicense').selectOption('CC0');
    await page.locator('#hsInfoSave').click();
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
    await item(page, 'pioggia').locator('.btn-primary').click();
    await openAdd(page);
    await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
    await item(page, 'colpo').locator('.btn-primary').click();
    // Terzo suono, con tutte le informazioni di provenienza.
    await openAdd(page);
    await importInLibrary(page, file('vento.wav', VENTO));
    await item(page, 'vento').locator('.hs-lib-more').click();
    await item(page, 'vento').locator('[data-action=info]').click();
    await page.locator('#hsInfoTitle').fill('Vento sul colle');
    await page.locator('#hsInfoAuthor').fill('Mario Rossi');
    await page.locator('#hsInfoProvenance').selectOption('archivio');
    await page.locator('#hsInfoSourceName').fill('Archivio sonoro regionale');
    await page.locator('#hsInfoSourceUrl').fill('https://example.org/vento');
    await page.locator('#hsInfoLicense').selectOption('CC BY-SA');
    await page.locator('#hsInfoLicenseVersion').fill('4.0');
    await page.locator('#hsInfoLicenseUrl').fill('https://creativecommons.org/licenses/by-sa/4.0/');
    await page.locator('#hsInfoAttribution').fill('Vento sul colle — Mario Rossi, CC BY-SA 4.0');
    await page.locator('#hsInfoNotes').fill('Registrato nel 2019');
    await page.locator('#hsInfoSave').click();
    await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
    await item(page, 'Vento sul colle').locator('.btn-primary').click();
    const tl = await timeline(page);
    const zip = await download(page, () => exportMenu(page, 'project'));
    const z = await JSZip.loadAsync(zip.buffer);
    const manifest = JSON.parse(await z.file('manifest.json').async('string'));
    const own = manifest.samples.filter(s => s.origin === 'tuo');
    expect(own).toHaveLength(3);
    expect(new Set(own.map(s => s.file)).size).toBe(3); // un file per materiale
    // Ogni file è completo: stessi byte dell'originale.
    for (const [title, buf] of [['pioggia', PIOGGIA], ['colpo', COLPO], ['Vento sul colle', VENTO]])
      expect(Buffer.compare(await z.file(own.find(s => s.title === title).file).async('nodebuffer'), buf), title).toBe(0);
    expect(own.find(s => s.title === 'pioggia')).toMatchObject({ author: 'Archivio della scuola', license: 'CC0', fileName: 'pioggia.wav' });
    expect(own.find(s => s.title === 'Vento sul colle')).toMatchObject({ author: 'Mario Rossi', provenance: 'archivio', sourceName: 'Archivio sonoro regionale', source: 'https://example.org/vento', license: 'CC BY-SA', licenseVersion: '4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', attribution: 'Vento sul colle — Mario Rossi, CC BY-SA 4.0', notes: 'Registrato nel 2019', fileName: 'vento.wav' });
    expect(own.find(s => s.title === 'colpo').license || '').toBe('');
    const lic = await z.file('LICENZE.txt').async('string');
    expect(lic).toContain('autore: Archivio della scuola');
    expect(lic).toContain('licenza dichiarata: CC0');
    expect(lic).toContain('licenza dichiarata: non specificata');
    // Browser pulito: il progetto si apre, suona uguale, i crediti si consultano.
    const ctx = await browser.newContext({ acceptDownloads: true });
    const fresh = await ctx.newPage();
    await openApp(fresh);
    await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    await view(fresh, 'montaggio');
    const tl2 = await timeline(fresh);
    expect(tl2.clips.map(c => [c.id, c.track, +c.start.toFixed(3), +c.duration.toFixed(3)])).toEqual(tl.clips.map(c => [c.id, c.track, +c.start.toFixed(3), +c.duration.toFixed(3)]));
    await fresh.locator('#hsTabComp').click();
    await fresh.locator('#hsCreditsBtn').click();
    await expect(fresh.locator('#hsCredits tr', { hasText: 'pioggia' })).toContainText('Archivio della scuola');
    await expect(fresh.locator('#hsCredits tr', { hasText: 'pioggia' })).toContainText('CC0');
    const vento = fresh.locator('#hsCredits tr', { hasText: 'Vento sul colle' });
    await expect(vento).toContainText('Mario Rossi');
    await expect(vento).toContainText('Archivio sonoro regionale');
    await expect(vento).toContainText('CC BY-SA 4.0');
    await expect(vento).toContainText('Vento sul colle — Mario Rossi, CC BY-SA 4.0');
    await expect(fresh.locator('#hsCredits tr', { hasText: 'colpo' }).locator('.hs-cr-missing')).toHaveCount(3);
    const extra = (await studioState(fresh)).project.extraSamples;
    expect(Object.values(extra).find(s => s.title === 'Vento sul colle')).toMatchObject({ notes: 'Registrato nel 2019', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' });
    await fresh.keyboard.press('Escape');
    const w = await exportAudio(fresh, 'master', { credits: false });
    expect(readWav(w.buffer).left.length).toBeGreaterThan(0);
    // Riaperto nello STESSO browser (dove i suoni ci sono già): nessuna copia, nessuna sovrascrittura.
    const before = await userRecords(page);
    await page.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
    await page.waitForTimeout(800);
    expect(await userRecords(page)).toEqual(before);
    await ctx.close();
  });
});

/**
 * Archivio come lo scriveva la versione precedente al 06/12/2026, ricavato da un'esportazione
 * reale: ogni suono importato in samples/undefined, dove resta solo l'ultimo scritto. Il suono
 * perduto («pioggia») è usato da due suoni aggiunti a mano con modifiche diverse e da
 * un'indicazione della Partitura; «colpo» è rimasto nel file.
 */
async function legacyArchive(page) {
  await montage(page);
  await openAdd(page);
  await importInLibrary(page, file('pioggia.wav', PIOGGIA));
  await importInLibrary(page, file('colpo.wav', COLPO));
  await lib(page).locator('.hs-lib-as-opt', { hasText: 'Ambiente' }).click();
  await item(page, 'pioggia').locator('.btn-primary').click();
  await page.locator('#hsInspGainDb').fill('-6'); await page.locator('#hsInspGainDb').press('Enter');
  await applyForm(page, 'uscita');
  await page.evaluate(() => { window.HSW.studioApi.state.seek = 3; });
  await openAdd(page);
  await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
  await item(page, 'colpo').locator('.btn-primary').click();
  await page.evaluate(() => { window.HSW.studioApi.state.seek = 8; });
  await openAdd(page);
  await lib(page).locator('.hs-lib-tabs button', { hasText: 'Suoni tuoi' }).click();
  await lib(page).locator('.hs-lib-as-opt', { hasText: 'Effetto' }).click();
  await item(page, 'pioggia').locator('.btn-primary').click();
  await page.locator('#hsInspTrimIn').fill('2'); await page.locator('#hsInspTrimIn').press('Enter');
  const before = await timeline(page);
  const zip = await download(page, () => exportMenu(page, 'project'));
  const z = await JSZip.loadAsync(zip.buffer);
  const manifest = JSON.parse(await z.file('manifest.json').async('string'));
  const own = manifest.samples.filter(s => s.origin === 'tuo');
  expect(own.map(s => s.title)).toEqual(['pioggia', 'colpo']); // nell'ordine d'uso: resta «colpo»
  const [lostOne, last] = own;
  const originalFile = lostOne.file;
  const lastBytes = await z.file(last.file).async('nodebuffer');
  for (const s of own) { z.remove(s.file); s.file = 'samples/undefined'; }
  z.file('samples/undefined', lastBytes);
  const cue = manifest.project.cues.find(c => c.sample);
  cue.sample = lostOne.id;
  z.file('manifest.json', JSON.stringify(manifest));
  const legacy = await z.generateAsync({ type: 'nodebuffer' });
  const lostClips = manifest.project.freeClips.filter(f => f.source === 'sample:' + lostOne.id);
  const keptClip = manifest.project.freeClips.find(f => f.source === 'sample:' + last.id);
  expect(lostClips).toHaveLength(2);
  return { zip, legacy, manifest, lostOne, last, cue, lostClips, keptClip, originalFile, before };
}
/** Apre un archivio in una pagina; se compare l'avviso dei suoni mancanti lo chiude. */
async function openArchive(p, name, buffer, { expectGaps = false } = {}) {
  await p.locator('#hswOpenFile').setInputFiles({ name, mimeType: 'application/zip', buffer });
  if (expectGaps) { await expect(p.locator('#hsAsk')).toContainText('aperto con suoni mancanti'); await p.locator('#hsAskOk').click(); }
  await expect(p.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
}
/** Sceglie un file con «Recupera il materiale» del materiale indicato. */
async function recover(p, id, f) {
  const chooser = p.waitForEvent('filechooser');
  await p.locator(`#hsMissingMaterials [data-material="${id}"] button`).click();
  await (await chooser).setFiles(f);
}
const clipKeys = c => ({ id: c.id, track: c.track, start: +c.start.toFixed(3), duration: +c.duration.toFixed(3), offset: +(c.offset || 0).toFixed(3), gain: +(c.gain ?? 1).toFixed(4), fadeIn: c.fadeIn, fadeOut: c.fadeOut });

test.describe('Archivi di allora', () => {
  test('archivio esportato con il difetto «samples/undefined»: si apre, ciò che manca è elencato, nulla sparisce in silenzio', async ({ page, browser }) => {
    const L = await legacyArchive(page);
    const ctx = await browser.newContext();
    const fresh = await ctx.newPage();
    const t = track(fresh);
    await openApp(fresh);
    await fresh.locator('#hswOpenFile').setInputFiles({ name: 'vecchio.hsproject.zip', mimeType: 'application/zip', buffer: L.legacy });
    const dlg = fresh.locator('#hsAsk');
    await expect(dlg).toContainText('aperto con suoni mancanti');
    await expect(dlg).toContainText(`«${L.lostOne.title}»`);
    await expect(dlg).toContainText(`«${L.cue.note}»`);
    await expect(dlg).toContainText('Recupera il materiale');
    await expect(fresh.locator('#hsAskCancel')).toHaveCount(0);
    // Compare da sola, mentre la base sta per riportare il cursore nel documento appena aperto (100 ms): le lettere vi finivano in fondo, e
    // Invio andava a capo invece di rispondere.
    await fresh.waitForTimeout(300);
    const text = await fresh.locator('.paper-editor-input').textContent();
    await fresh.keyboard.type('abc');
    await fresh.keyboard.press('Enter');
    await expect(dlg).toHaveCount(0);
    expect(await fresh.locator('.paper-editor-input').textContent()).toBe(text);
    await expect(fresh.locator('#hswTitle')).toHaveValue('Una mattina in piazza (esempio)');
    const st = await studioState(fresh);
    expect(st.project.cues.find(c => c.id === L.cue.id)).toMatchObject({ note: L.cue.note, position: L.cue.position, sample: null });
    expect(st.project.freeClips.map(f => f.id)).toEqual([L.keptClip.id]);
    expect(st.project.lostClips.map(f => f.id).sort()).toEqual(L.lostClips.map(f => f.id).sort());
    expect(st.project.lostClips.find(f => f.edit && f.edit.gain != null).edit.gain).toBeCloseTo(0.5, 2);
    for (const f of L.lostClips) expect(st.project.edits[f.id]).toBeUndefined();
    // Descrizione del materiale perduto: impronta del file originale, titolo, indicazioni; nessuna licenza ripresa.
    expect(st.project.missingMaterials).toEqual([expect.objectContaining({ id: L.lostOne.id, title: 'pioggia', sha256: L.lostOne.sha256, cues: [L.cue.id] })]);
    expect(st.project.missingMaterials[0].license).toBeUndefined();
    await view(fresh, 'montaggio');
    const tl = await timeline(fresh);
    expect(tl.clips.find(c => c.id === L.keptClip.id).duration).toBeCloseTo(0.6, 2);
    expect(tl.warnings.some(w => w.type === 'senza-campione' && w.cue === L.cue.id)).toBe(true);
    await expect(fresh.locator(`.hs-missing[data-missing="${L.cue.id}"]`)).toBeVisible();
    expect(t.errors).toEqual([]);
    // Un archivio con un file alterato (non il caso di allora) resta rifiutato.
    const bad = await JSZip.loadAsync(L.zip.buffer);
    bad.file(L.originalFile, Buffer.from('alterato'));
    await fresh.locator('#hswOpenFile').setInputFiles({ name: 'alterato.hsproject.zip', mimeType: 'application/zip', buffer: await bad.generateAsync({ type: 'nodebuffer' }) });
    await expect(fresh.locator('.notification.error').last()).toContainText('danneggiato');
    await ctx.close();
  });

  test('recupero: consultabile dopo l\'avviso, il reload e un nuovo archivio; solo il file con la stessa impronta; clip, modifiche e indicazione come prima', async ({ page, browser }) => {
    const L = await legacyArchive(page);
    // Primo browser: apre l'archivio di allora e lo riesporta (archivio della versione attuale).
    const ctx1 = await browser.newContext({ acceptDownloads: true });
    const p1 = await ctx1.newPage();
    await openApp(p1);
    await openArchive(p1, 'vecchio.hsproject.zip', L.legacy, { expectGaps: true });
    await p1.reload();
    await view(p1, 'montaggio');
    // Dopo l'avviso e il reload: in «da controllare» e nella scheda Composizione.
    await expect(p1.locator('#hsCompSum')).toContainText('1 materiale mancante');
    await p1.locator('#hsChecksBtn').click();
    await expect(p1.locator('#hsChecks .hs-check-mancanti')).toContainText('Materiale mancante «pioggia» (2 suoni aggiunti a mano e 1 indicazione)');
    await p1.locator(`#hsChecks [data-material="${L.lostOne.id}"]`).click();
    await expect(p1.locator('#hsTabComp')).toHaveAttribute('aria-selected', 'true');
    const row = p1.locator(`#hsMissingMaterials [data-material="${L.lostOne.id}"]`);
    await expect(row).toContainText('2 suoni aggiunti a mano');
    await expect(row).toContainText(`«${L.cue.note}»`);
    await expect(row.locator('button')).toBeFocused();
    const again = await download(p1, () => exportMenu(p1, 'project'));
    const z2 = await JSZip.loadAsync(again.buffer);
    expect(Object.keys(z2.files).filter(n => n.startsWith('samples/undefined'))).toEqual([]);
    await ctx1.close();

    // Secondo browser pulito: l'archivio nuovo si apre senza avvisi e il recupero resta possibile.
    const ctx = await browser.newContext({ acceptDownloads: true });
    const p = await ctx.newPage();
    const t = track(p);
    await openApp(p);
    await openArchive(p, again.name, again.buffer);
    await expect(p.locator('#hsAsk')).toHaveCount(0);
    await view(p, 'montaggio');
    await p.locator('#hsTabComp').click();
    // Stesso nome, contenuto diverso: rifiutato, nessuna associazione.
    await recover(p, L.lostOne.id, file('pioggia.wav', PIOGGIA_ALTRA));
    await expect(p.locator('#hsMixStatus')).toContainText('non è il file originale di «pioggia»');
    expect((await studioState(p)).project.lostClips).toHaveLength(2);
    expect(await userRecords(p)).toEqual([]);
    // Stesso contenuto con un altro nome: proposto il ripristino; «Annulla» non cambia nulla.
    await recover(p, L.lostOne.id, file('registrazione-temporale.wav', PIOGGIA));
    await expect(p.locator('#hsAsk')).toContainText('È il file di «pioggia»');
    await expect(p.locator('#hsAskText')).toContainText('i 2 suoni aggiunti a mano');
    await expect(p.locator('#hsAskText')).toContainText("l'indicazione della Partitura");
    await p.locator('#hsAskCancel').click();
    await expect(p.locator('#hsMixStatus')).toContainText('Recupero annullato');
    expect(await userRecords(p)).toEqual([]);
    await recover(p, L.lostOne.id, file('registrazione-temporale.wav', PIOGGIA));
    await p.locator('#hsAskOk').click();
    await expect(p.locator('#hsMixStatus')).toContainText('«pioggia» recuperato: 2 suoni di nuovo nella composizione, 1 indicazione completata');
    // Identificativi, posizioni, durate, tagli, volumi e dissolvenze come prima della perdita.
    const st = await studioState(p);
    expect(st.project.lostClips).toBeUndefined();
    expect(st.project.missingMaterials).toBeUndefined();
    expect(st.project.cues.find(c => c.id === L.cue.id)).toMatchObject({ sample: L.lostOne.id, note: L.cue.note, position: L.cue.position });
    const tl = await timeline(p);
    for (const f of [...L.lostClips, L.keptClip]) {
      expect(clipKeys(tl.clips.find(c => c.id === f.id))).toEqual(clipKeys(L.before.clips.find(c => c.id === f.id)));
      expect(tl.clips.find(c => c.id === f.id).source).toBe(f.source);
    }
    const cueClip = tl.clips.find(c => c.id === 'c-' + L.cue.id);
    expect(cueClip).toMatchObject({ source: 'sample:' + L.lostOne.id });
    await expect(p.locator('#hsMissingMaterials')).toHaveCount(0);
    expect(tl.warnings.filter(w => w.type === 'materiale-mancante')).toEqual([]);
    // Il materiale è nella Biblioteca con l'identificativo di allora, il titolo dell'archivio e il nome reimportato; nessuna licenza.
    expect(await userRecords(p)).toEqual([expect.objectContaining({ id: 'smp-' + L.lostOne.id, title: 'pioggia', fileName: 'registrazione-temporale.wav', sha256: L.lostOne.sha256 })]);
    expect((await userRecords(p))[0].license).toBeUndefined();
    // Annulla e ripeti; reload.
    await p.locator('#hsUndo, [aria-label="Annulla la modifica di montaggio"]').first().click();
    expect((await studioState(p)).project.lostClips).toHaveLength(2);
    await p.locator('[aria-label="Ripeti la modifica di montaggio"]').click();
    expect((await studioState(p)).project.lostClips).toBeUndefined();
    await p.reload();
    await view(p, 'montaggio');
    expect((await timeline(p)).clips.filter(c => c.source === 'sample:' + L.lostOne.id).length).toBe(3);
    const wav = await exportAudio(p, 'master', { credits: false });
    expect(readWav(wav.buffer).left.length).toBeGreaterThan(0);
    // L'archivio successivo contiene il materiale recuperato: browser pulito, nessun avviso.
    const third = await download(p, () => exportMenu(p, 'project'));
    const ctx3 = await browser.newContext();
    const p3 = await ctx3.newPage();
    await openApp(p3);
    await openArchive(p3, third.name, third.buffer);
    await expect(p3.locator('#hsAsk')).toHaveCount(0);
    await view(p3, 'montaggio');
    expect((await timeline(p3)).clips.filter(c => c.source === 'sample:' + L.lostOne.id).length).toBe(3);
    expect(t.errors).toEqual([]);
    expect(t.external).toEqual([]);
    await ctx3.close();
    await ctx.close();
  });

  test('recupero con il suono già nella Biblioteca: riusato senza copie, riferimenti aggiornati', async ({ page, browser }) => {
    const L = await legacyArchive(page);
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await openApp(p);
    await openArchive(p, 'vecchio.hsproject.zip', L.legacy, { expectGaps: true });
    await view(p, 'montaggio');
    // Il file era già stato reimportato a mano nella Biblioteca.
    await openAdd(p);
    await importInLibrary(p, file('pioggia-ritrovata.wav', PIOGGIA));
    await expect(p.locator('#hsLibStatus')).toContainText('aggiunto');
    await p.keyboard.press('Escape');
    const [existing] = await userRecords(p);
    await p.locator('#hsTabComp').click();
    await recover(p, L.lostOne.id, file('pioggia.wav', PIOGGIA));
    await expect(p.locator('#hsAskText')).toContainText('è già nella tua Biblioteca come «pioggia ritrovata»: verrà usato quello, senza copie');
    await p.locator('#hsAskOk').click();
    await expect(p.locator('#hsMixStatus')).toContainText('recuperato');
    expect(await userRecords(p)).toHaveLength(1);
    const st = await studioState(p);
    const src = 'sample:' + existing.id.slice(4);
    expect(st.project.freeClips.filter(f => f.source === src).map(f => f.id).sort()).toEqual(L.lostClips.map(f => f.id).sort());
    expect(st.project.cues.find(c => c.id === L.cue.id).sample).toBe(existing.id.slice(4));
    const tl = await timeline(p);
    for (const f of L.lostClips) expect(clipKeys(tl.clips.find(c => c.id === f.id))).toEqual(clipKeys(L.before.clips.find(c => c.id === f.id)));
    await ctx.close();
  });

  test('recupero con volume nel tempo: la curva di allora ritrova il suo materiale (stessa impronta), non va rivista', async ({ page, browser }) => {
    const L = await legacyArchive(page);
    // Curve disegnate allora sui due suoni aggiunti a mano e sulla clip dell'indicazione che usavano «pioggia».
    const z = await JSZip.loadAsync(L.legacy);
    const manifest = JSON.parse(await z.file('manifest.json').async('string'));
    const cueClip = L.before.clips.find(c => c.cue === L.cue.id);
    const ids = [...L.lostClips.map(f => f.id), ...(cueClip ? [cueClip.id] : [])];
    const curve = [{ t: 0, v: 0.2 }, { t: 1.5, v: 1 }, { t: 3, v: 0.4 }];
    for (const id of ids) manifest.project.edits[id] = { ...(manifest.project.edits[id] || {}), env: { points: curve, src: 'sample:' + L.lostOne.id } };
    z.file('manifest.json', JSON.stringify(manifest));
    const legacy = await z.generateAsync({ type: 'nodebuffer' });
    const ctx = await browser.newContext({ acceptDownloads: true });
    const p = await ctx.newPage();
    await openApp(p);
    await openArchive(p, 'vecchio.hsproject.zip', legacy, { expectGaps: true });
    await view(p, 'montaggio');
    // Finché manca il materiale le curve sono conservate (con le clip perdute o nelle modifiche dell'indicazione).
    const st = await studioState(p);
    for (const f of st.project.lostClips) expect(f.edit.env.points).toEqual(curve);
    await p.locator('#hsTabComp').click();
    await recover(p, L.lostOne.id, file('pioggia.wav', PIOGGIA));
    await p.locator('#hsAskOk').click();
    await expect(p.locator('#hsMixStatus')).toContainText('«pioggia» recuperato');
    const tl = await timeline(p);
    for (const id of ids) {
      const c = tl.clips.find(x => x.id === id);
      expect(c.env, id).toEqual(curve);
      expect(c.envStale, id).toBe(false);
    }
    expect(tl.warnings.filter(w => w.type === 'volume-da-rivedere')).toEqual([]);
    // Riesportato e riaperto in un browser pulito: le curve restano, nessuna da rivedere.
    const again = await download(p, () => exportMenu(p, 'project'));
    const ctx2 = await browser.newContext();
    const q = await ctx2.newPage();
    await openApp(q);
    await openArchive(q, again.name, again.buffer);
    await view(q, 'montaggio');
    const tl2 = await timeline(q);
    for (const id of ids) expect(tl2.clips.find(x => x.id === id).env, id).toEqual(curve);
    expect(tl2.warnings.filter(w => w.type === 'volume-da-rivedere')).toEqual([]);
    await ctx2.close();
    await ctx.close();
  });
});
