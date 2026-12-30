// Utilità comuni ai test di Hi-Storia Studio.
import { expect } from '@playwright/test';
import { toneWav, reading, wavFile } from './audio-fixtures.mjs';
import { projectLoaded } from './helpers.mjs';

/** Studio è sempre disponibile: si aspetta solo che sia pronto. */
export async function studioReady(page) {
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
  await expect(page.locator('#hsNav')).toBeVisible();
}
/** Apre il pannello Partitura di Scrittura (se è chiuso). */
export async function openScore(page) {
  await studioReady(page);
  if (await page.locator('#hsScoreBtn').getAttribute('aria-pressed') !== 'true') await page.locator('#hsScoreBtn').click();
  await expect(page.locator('#hsAside')).toBeVisible();
}
// Nome storico, usato da molti test: oggi apre la Partitura.
export const enableStudio = openScore;

export async function openDemo(page, kind = 'semplice') {
  await openScore(page);
  await page.locator(kind === 'semplice' ? '#hsDemoBtn' : '#hsDemo2Btn').click();
  await expect(page.locator('#hswTitle')).toHaveValue(kind === 'semplice' ? 'Una mattina in piazza (esempio)' : 'Temporale sul porto (esempio)');
  await projectLoaded(page);
}

export async function studioState(page) {
  await projectLoaded(page);
  return page.evaluate(() => {
    const S = window.HSW.studioApi.state;
    return JSON.parse(JSON.stringify({ project: S.project, brani: S.resolved.brani.map(b => ({ id: b.id, letter: b.letter, text: b.text, hash: b.hash })), orphans: S.resolved.orphans }));
  });
}

export async function timeline(page) {
  await projectLoaded(page);
  return page.evaluate(() => JSON.parse(JSON.stringify(window.HSW.studioApi.compose())));
}

export async function view(page, v) {
  await projectLoaded(page);
  await page.locator(`#hsNav [data-view=${v}]`).click();
  await expect(page.locator(`#hsNav [data-view=${v}]`)).toHaveClass(/active/);
}

/** Importa una voce simulata (tono puro) come take del brano n (0 = A). */
export async function importVoice(page, n, freq, seconds, name = `voce-${n}.wav`) {
  await page.locator('.hs-rec-item').nth(n).click();
  await page.locator('#hsImportAudio').setInputFiles({ name, mimeType: 'audio/wav', buffer: toneWav(freq, seconds) });
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
}

/** Nel foglio (Scrittura) seleziona da «from» alla fine di «to», e ci scrive sopra, un tasto per volta. */
export async function retype(page, from, to, words) {
  await page.evaluate(([a, b]) => {
    const ed = document.querySelector('.paper-editor-input'), w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT), at = [];
    while (w.nextNode() && at.length < 2) { const n = w.currentNode, i = at.length ? -1 : n.data.indexOf(a); if (i >= 0) at.push([n, i]); const j = at.length ? n.data.indexOf(b) : -1; if (j >= 0) at.push([n, j + b.length]); }
    ed.focus();
    getSelection().setBaseAndExtent(...at[0], ...at[1]);
  }, [from, to]);
  if (words) await page.keyboard.type(words); else await page.keyboard.press('Delete');
}

/** Il brano A dell'esempio semplice «letto»: quattro frasi, una nota per ognuna, con le proporzioni che hanno nel testo. */
export const READING = [0.3, [300, 0.6], 0.5, [400, 3], 0.5, [500, 1.2], 0.5, [600, 1.1], 0.4];
/** Importa una lettura finta (vedi reading) come take del brano n. */
export async function importReading(page, parts = READING, { n = 0, name = 'lettura.wav', ...how } = {}) {
  await page.locator('.hs-rec-item').nth(n).click();
  const had = await page.locator('.hs-take').count();
  await page.locator('#hsImportAudio').setInputFiles({ name, mimeType: 'audio/wav', buffer: wavFile(reading(parts, how)) });
  await expect(page.locator('.hs-take')).toHaveCount(had + 1);
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
}

/** Esempio semplice con le voci A=440 Hz 2 s, B=660 Hz 1,5 s, C=880 Hz 1 s. */
export async function demoWithVoices(page) {
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 2.0);
  await importVoice(page, 1, 660, 1.5);
  await importVoice(page, 2, 880, 1.0);
}

export const idbCount = page => page.evaluate(() => new Promise(res => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => { const t = r.result.transaction(['audio', 'projects']); const a = t.objectStore('audio').count(), p = t.objectStore('projects').count(); t.oncomplete = () => { res({ audio: a.result, projects: p.result }); r.result.close(); }; };
}));

/**
 * Ciò che resta nel browser senza un documento: progetti e file (registrazioni, allegati del diario, suoni) che nessuno può
 * più vedere. Un suono arrivato con un documento eliminato non è fra questi se il progetto di un altro lo cita.
 */
export const withoutDoc = page => page.evaluate(() => new Promise(res => {
  const docs = new Set(JSON.parse(localStorage.getItem('tw-docs')).docs.map(d => d.id)), r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const t = r.result.transaction(['projects', 'audio']), p = t.objectStore('projects').getAllKeys(), a = t.objectStore('audio').getAll();
    let texts = '';
    t.objectStore('projects').openCursor().onsuccess = ({ target: { result: c } }) => { if (!c) return; if (docs.has(c.key)) texts += JSON.stringify(c.value); c.continue(); };
    const cited = x => x.kind === 'sample' && texts.includes(x.id.slice(4));
    t.oncomplete = () => { r.result.close(); res([...p.result.filter(id => !docs.has(id)).map(id => 'progetto ' + id), ...a.result.filter(x => x.docId && !docs.has(x.docId) && !cited(x)).map(x => x.kind + ' ' + x.id)]); };
  };
}));

/** Esporta la composizione con un profilo (finestra «Esporta…»); restituisce il file audio. */
export async function exportAudio(page, profile = 'master', { credits = true } = {}) {
  await page.locator('#hsExportAudio').click();
  await page.locator(`#hsExport input[value=${profile}]`).check();
  if (!credits) await page.locator('#hsExpCredits').uncheck();
  const [dl] = await Promise.all([page.waitForEvent('download', { predicate: d => !d.suggestedFilename().endsWith('.txt') }), page.locator('#hsExpGo').click()]);
  const fs = await import('node:fs');
  const p = await dl.path();
  return { name: dl.suggestedFilename(), path: p, buffer: fs.readFileSync(p) };
}

/** Sceglie una voce del menu «Esporta» (data-export): 'project', 'score', 'audio-…', 'exportMdBtn'… */
export async function exportMenu(page, key) {
  await page.locator('#hswExportBtn').click();
  await page.locator(`#hswExportMenu [data-export="${key}"]`).click();
}

/** Sceglie un brano nel pannello (n = 0 per A): la sua scheda si apre con le indicazioni. */
export async function openBrano(page, n) {
  const card = page.locator('.hs-brano').nth(n);
  // La Partitura può aprire da sé la scheda del brano del cursore (dopo un
  // caricamento): si riprova finché la scheda non è aperta.
  await expect(async () => {
    if (!(await card.evaluate(e => e.classList.contains('expanded')))) await card.locator('.hs-brano-sel').click();
    await expect(card).toHaveClass(/expanded/, { timeout: 800 });
  }).toPass({ timeout: 7000 });
  return card;
}

/**
 * Modifica del documento «altrove» (un'altra scheda, una versione precedente,
 * un file sostituito): il testo salvato cambia senza passare da Studio e si
 * riapre la pagina. replacements = [[testo, sostituto], ...].
 */
export async function externalEdit(page, replacements) {
  await page.addInitScript(() => {
    const raw = localStorage.getItem('hs-test-external-edit');
    if (!raw) return;
    localStorage.removeItem('hs-test-external-edit');
    const data = JSON.parse(localStorage.getItem('tw-docs'));
    const doc = data.docs.find(d => d.id === data.currentId);
    for (const [a, b] of JSON.parse(raw)) doc.content = doc.content.replace(a, () => b); // prima occorrenza
    localStorage.setItem('tw-docs', JSON.stringify(data));
    localStorage.removeItem('hs-anchors:' + doc.id);
  });
  await page.evaluate(r => localStorage.setItem('hs-test-external-edit', JSON.stringify(r)), replacements);
  await page.reload();
  await expect(page.locator('html.hs-studio-ready')).toBeAttached();
}

/**
 * Apre una scheda del pannello inferiore del Montaggio: «hsPost» (Mix e
 * trattamenti), «hsCompPanel» (Composizione). «hsInspMore» (Altre proprietà)
 * è sempre visibile nella scheda Clip. Altri id: pannelli <details>.
 */
export async function openPanel(page, id) {
  const tab = { hsPost: '#hsTabMix', hsCompPanel: '#hsTabComp' }[id];
  if (tab) {
    if (await page.locator('#' + id).count() === 0) await page.locator(tab).click();
    await expect(page.locator('#' + id)).toBeVisible();
    return;
  }
  if (id === 'hsInspMore') return; // dal 07/12/2026: menu ⋯ «hsClipMenu» (vedi menuItem)
  const d = page.locator('#' + id);
  if (!(await d.evaluate(e => e.open))) await d.locator(':scope > summary').click();
  await expect(d).toHaveAttribute('open', '');
}

/**
 * Comando dentro un menu a discesa del Montaggio (riprogettazione del 07/12/2026: le
 * operazioni occasionali stanno nei menu ⋯, Sostituisci, Altre, funzione): apre il menu
 * che lo contiene, se è chiuso, e restituisce il comando.
 */
export async function menuItem(page, id) {
  const el = page.locator('#' + id);
  if (!(await el.isVisible())) {
    const menu = await el.evaluate(n => n.closest('details.hs-menu').id);
    await page.locator(`#${menu} > summary`).click();
    await expect(el).toBeVisible();
  }
  return el;
}

/** La riga di una take in Registrazione, per nome. */
export const takeRow = (page, name) => page.locator('.hs-take').filter({ has: page.getByText(name, { exact: true }) });
/** Un comando del menu «⋯» di una take (Context, Trim, Rename, Save, Delete): apre il menu, se è chiuso, e restituisce il comando. */
export async function takeItem(take, part) {
  const item = take.locator(`.hs-take-menu [id^=hsTake${part}-]`);
  if (!(await item.isVisible())) await take.locator('.hs-take-menu > summary').click();
  await expect(item).toBeVisible();
  return item;
}
/** Cambia il nome di una take; key conferma (Enter, Tab) o annulla (Escape). */
export async function renameTake(take, name, key = 'Enter') {
  await (await takeItem(take, 'Rename')).click();
  const field = take.page().locator('#hsTakeField');
  await field.fill(name);
  await field.press(key);
  await expect(field).toHaveCount(0);
}

/**
 * Applica una forma del volume nel tempo alla clip selezionata (dal 07/12/2026 le entrate e
 * uscite graduali sono forme della curva: punti ordinari, non dissolvenze parametriche).
 * Conferma l'eventuale domanda ed esce dall'editor.
 */
export async function applyForm(page, preset) {
  if (await page.locator('#hsEnvEdit').getAttribute('aria-pressed') !== 'true') await page.locator('#hsEnvEdit').click();
  await page.locator(`#hsEnvForms .hs-env-form[data-preset="${preset}"]`).click();
  if (await page.locator('#hsAsk').count()) await page.locator('#hsAskOk').click();
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsEnvEdit')).toHaveAttribute('aria-pressed', 'false');
}
