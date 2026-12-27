// Durante un cambio di documento il progetto di prima non si tocca (27/12/2026). Titolo e testo cambiano subito, il
// progetto arriva dopo: un istante, un secondo e più se la lettura va ritentata o se si sta aprendo un file. Fino ad
// allora Partitura, Appunti, Registrazione e Montaggio sono ancora quelli del documento lasciato, e ciò che vi si faceva
// lo cambiava; una domanda aperta, un numero scritto a metà o un trascinamento finivano perfino nel documento nuovo.
// Il ritardo lo mette il test (gates.mjs). Gesti reali, poi gli stessi comandi azionati dal test, come da un gesto già
// cominciato; si guarda che cosa c'è in memoria e nell'archivio del browser. Con letture che non riescono:
// progetto-illeggibile.spec.mjs; con il microfono: elimina-documento-mic.spec.mjs.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import JSZip from 'jszip';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, deleteDoc, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openBrano, openPanel, view, importVoice, exportMenu, idbCount } from './studio-helpers.mjs';
import { addCue, clickAfter, form, pick, save } from './cupolotta.mjs';
import { toneWav } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const PIAZZA = 'Una mattina in piazza', PORTO = 'Temporale sul porto', BENVENUTO = 'Benvenuto in VoceVersa', COPIA = 'La copia';
const WORDS = { [PIAZZA]: 'Era una mattina', [PORTO]: 'La sera scendeva', [BENVENUTO]: 'scrivi un testo' };
const PANELS = ['#hsScore', '#hsNotes', '#hsRecord', '#hsMix'];
const saved = page => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
const brani = page => page.locator('.hs-brano');
const problems = async page => (await notices(page)).filter(n => /^(error|warning)/.test(n));

/** La piazza (3 brani, 13 indicazioni e, se servono, 3 voci); nell'elenco anche il porto (4 brani) e il benvenuto (nessuno). */
async function start(page, { voices = false } = {}) {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await openDemo(page, 'articolato');
  await newDoc(page); // gli esempi si aprono da un documento vuoto
  await openDemo(page);
  await deleteDoc(page, 'Senza titolo');
  await expect(brani(page)).toHaveCount(3);
  if (voices) {
    await view(page, 'registrazione');
    for (const n of [0, 1, 2]) await importVoice(page, n, 440 + 110 * n, 1);
  }
  await saved(page);
}
/** Sceglie un documento dal selettore, senza aspettare il suo progetto. */
async function choose(page, title) {
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]', { hasText: title }).first().click();
  await expect(editor(page)).toContainText(WORDS[title]);
}
/** L'attesa dura, e le parti di Studio lo dicono (o è finita); nel foglio nuovo non c'è nessun segno di quello di prima. */
async function still(page, yes = true) {
  await expect(page.locator(PANELS.map(p => p + '[aria-busy=true]').join())).toHaveCount(yes ? PANELS.length : 0);
  if (yes) await expect(page.locator('.hs-margin > *, #hsMarkMargin, #hsNoteMargin')).toHaveCount(0);
}
/** Nessun comando ha aperto qualcosa. */
const nothingOpen = page => expect(page.locator('#hsBranoMenu, #hsRemoveDlg, #hsClearDlg, #hsDraftDlg, #hsAsk, #hsLibrary, #confirmModal.open')).toHaveCount(0);
/** Si passa a un altro documento, e il suo progetto non arriva finché il test non lo lascia andare. */
async function leave(page, title) {
  await hold(page, 'project');
  await choose(page, title);
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
}
async function arrive(page) {
  await release(page, 'project');
  await projectLoaded(page);
  await still(page, false);
}
/** I progetti come sono scritti nell'archivio del browser, { titolo: progetto }; files dice di ogni take se il suo file c'è. */
const stored = page => page.evaluate(() => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const t = r.result.transaction(['projects', 'audio']), p = t.objectStore('projects').getAll(), a = t.objectStore('audio').getAllKeys(), out = {};
    t.oncomplete = () => {
      r.result.close();
      for (const d of JSON.parse(localStorage.getItem('tw-docs')).docs) {
        const x = p.result.find(q => q.docId === d.id);
        if (!x) continue;
        const { modified, anchorText, ...rest } = x;
        out[d.title.replace(' (esempio)', '')] = { ...rest, files: x.takes.map(k => a.result.includes(k.audio)) };
      }
      ok(out);
    };
  };
}));
/** Brani, indicazioni, take e file delle take di un progetto. */
const counts = p => [Object.values(p.anchors).filter(a => !a.kind).length, p.cues.length, p.takes.length, p.files.filter(Boolean).length];
/** Il progetto in memoria, per intero: chi lo cambia senza salvarlo lo salverà dopo. */
const memory = page => page.evaluate(() => JSON.stringify(window.HSW.studioApi.state.project));
async function removeBrano(page, n) {
  await brani(page).nth(n).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=remove]').click();
  await page.locator('#hsRemoveDlg input[value=delete]').check();
}
/** Lo stesso mentre la Partitura è ferma: con il mouse, poi azionando uno dopo l'altro gli stessi comandi. */
async function tryRemove(page) {
  await brani(page).nth(1).locator('.hs-brano-menu-btn').click();
  for (const s of ['#hsBranoMenu [data-brano-op=remove]', '#hsRemoveDlg input[value=delete]', '#hsRemoveGo']) await page.locator(s).evaluateAll(all => all.forEach(e => e.click()));
  await nothingOpen(page);
}

/**
 * Aziona ogni comando di un pannello, e conferma ciò che chiede: pulsanti, caselle, elenchi, cursori, campi e i menu dei brani.
 * Restano fuori quelli che ascoltano, registrano, aprono un file o un'altra vista: non cambiano il progetto. Restituisce
 * quanti ne ha azionati.
 */
const touch = (page, panel) => page.evaluate(async sel => {
  const skip = '#hsRecBtn, #hsMonitorBtn, #hsImportBtn, #hsMissImport, #hsExportAudio, #hsDemoBtn, #hsDemo2Btn, [id*=Play], [id*=Listen], .hs-in-context, [data-diary]';
  const tick = () => new Promise(go => setTimeout(go, 0));
  const confirm = async () => {
    await tick();
    for (const s of ['#hsRemoveDlg input[value=delete]', '#hsRemoveGo', '#hsClearGo', '#hsDraftSave', '#hsAskOk', '#confirmModal.open #confirmOk', '.hs-cue-form [type=submit]', '#hsNoteSave', '#hsSplitOk', '#hsLibrary .modal-backdrop']) {
      const b = document.querySelector(s);
      if (b) { b.click(); await tick(); }
    }
  };
  const all = [...document.querySelectorAll(sel)].flatMap(p => [...p.querySelectorAll('button, input, select, textarea')]).filter(e => !e.disabled && !e.matches(skip));
  let n = 0;
  for (const e of all) {
    n++;
    if (e.matches('button, [type=checkbox], [type=radio]')) e.click();
    else {
      if (e.tagName === 'SELECT') e.selectedIndex = (e.selectedIndex + 1) % e.options.length; else if (/range|number/.test(e.type)) e.value = +e.value + (+e.step || 1); else e.value += ' cambiato';
      for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true }));
    }
    await confirm();
  }
  // I comandi del menu di ogni brano.
  for (const b of document.querySelectorAll(sel + ' .hs-brano-menu-btn')) for (let i = 0; ; i++) {
    b.click();
    const op = document.querySelectorAll('#hsBranoMenu [data-brano-op]:not([disabled])')[i];
    if (!op) break;
    n++; op.click();
    await confirm();
  }
  window.HSW.closePopover(false);
  return n;
}, panel);

// ------------------------------------------------------------------ 1. finché il progetto non arriva
test('Partitura di prima mentre arriva il progetto: né mouse né tastiera la cambiano, il foglio nuovo si scrive', async ({ page }) => {
  await start(page);
  // Una modifica da annullare: Ctrl+Z, durante il cambio, non deve riportarla.
  await (await openBrano(page, 1)).locator('.hs-cue .hs-danger').first().click();
  await saved(page);
  const before = await stored(page);
  expect(counts(before[PIAZZA])).toEqual([3, 12, 0, 0]);
  await expect(page.locator('.hs-margin > *')).not.toHaveCount(0);

  await leave(page, PORTO);
  await expect(brani(page)).toHaveCount(3); // si vedono ancora, e basta
  const kept = await memory(page), trash = page.locator('.hs-cue .hs-danger').first();
  await trash.click();
  expect(await memory(page)).toBe(kept);
  await trash.focus();
  for (const k of ['Enter', ' ']) await page.keyboard.press(k);
  await page.locator('#hsClearScore').click();
  await page.locator('#hsClearGo').evaluateAll(all => all.forEach(b => b.click()));
  await page.locator('#hsPanelUndoBtn').click();
  await tryRemove(page);
  expect(await memory(page)).toBe(kept);
  await still(page); // l'attesa dura, e si vede
  // Dal foglio: Ctrl+Z riguarda il testo che si vede.
  await clickAfter(page, 'La sera scendeva');
  await page.keyboard.press('Control+z');
  await page.keyboard.type(' piano');
  await expect(editor(page)).toContainText('La sera scendeva piano');
  await page.waitForTimeout(250);
  await expect(brani(page).nth(1)).toHaveClass(/expanded/); // la scheda aperta non segue il cursore del testo nuovo
  // Le schede e il pannello si aprono e si chiudono come sempre: non toccano il progetto.
  await page.locator('#hsTabAppunti').click();
  await expect(page.locator('#hsNotes')).toBeVisible();
  await page.locator('#hsTabPartitura').click();

  await arrive(page);
  await expect(brani(page)).toHaveCount(4);
  await expect(page.locator('.hs-margin > *')).not.toHaveCount(0);
  await saved(page);
  const now = await stored(page);
  expect(now[PIAZZA]).toEqual(before[PIAZZA]);
  expect(counts(now[PORTO])).toEqual(counts(before[PORTO]));
  // Tornando, la piazza è com'era stata lasciata, e si lavora.
  await selectDocByTitle(page, PIAZZA);
  await expect(brani(page)).toHaveCount(3);
  await (await openBrano(page, 1)).locator('.hs-cue .hs-danger').first().click();
  await saved(page);
  expect(counts((await stored(page))[PIAZZA])).toEqual([3, 11, 0, 0]);
  expect(await problems(page)).toEqual([]);
  await page.waitForTimeout(400);
  await still(page, false); // e un cambio veloce non lascia segni dopo
});

for (const [name, v, panel, prepare] of [
  ['Partitura', 'scrittura', '#hsScore', page => openBrano(page, 1)],
  ['Appunti', 'scrittura', '#hsNotes', async page => {
    await page.locator('#hsTabAppunti').click();
    await clickAfter(page, 'come tante altre');
    await page.locator('#hsNoteMargin').click();
    await page.locator('.hs-note-form textarea[name=question]').fill('Quale piazza?');
    await page.locator('#hsNoteSave').click();
    await expect(page.locator('.hs-note-form')).toHaveCount(0);
  }],
  ['Registrazione', 'registrazione', '#hsRecord', async page => {
    // Nel primo brano altre due take, con un secondo di silenzio prima e dopo; a una lo si toglie.
    const quiet = toneWav(550, 3);
    quiet.fill(0, 44, 44 + 44100).fill(0, 44 + 2 * 44100);
    await page.locator('.hs-rec-item').first().click();
    for (const n of [2, 3]) {
      await page.locator('#hsImportAudio').setInputFiles({ name: `calma-${n}.wav`, mimeType: 'audio/wav', buffer: quiet });
      await expect(page.locator('.hs-take')).toHaveCount(n);
    }
    await page.locator('[data-trim=apply]').first().click();
    await expect(page.locator('[data-trim=restore]')).toBeVisible();
    await expect(page.locator('[data-trim=apply]')).toBeVisible();
  }],
  ['Montaggio', 'montaggio', '#hsMix', async page => { await openPanel(page, 'hsPost'); }],
  ['Montaggio, con una clip scelta', 'montaggio', '#hsMix', async page => {
    await page.locator('.hs-clip[data-clip^="v-"]').first().click({ position: { x: 20, y: 30 } });
    await page.locator('#hsInspGainDb').fill('-6');
    await page.locator('#hsInspGainDb').press('Enter');
    await expect(page.locator('#hsUndoMix')).toBeEnabled();
  }]
]) {
  test(`${name}: nessun comando, comunque azionato, cambia il progetto di prima; quando il suo è arrivato sì`, async ({ page }) => {
    await start(page, { voices: true });
    await view(page, v);
    await prepare(page);
    await saved(page);
    const before = await stored(page), kept = await memory(page);
    await leave(page, BENVENUTO);
    expect(await touch(page, panel)).toBeGreaterThan(name === 'Appunti' ? 3 : 10);
    expect(await memory(page)).toBe(kept);
    await nothingOpen(page);
    await arrive(page);
    await saved(page);
    expect(await stored(page)).toEqual(before);
    expect(await problems(page)).toEqual([]);
    // La controprova: gli stessi comandi, sul progetto che c'è, lo cambiano.
    await selectDocByTitle(page, PIAZZA);
    if (name.startsWith('Montaggio,')) await page.locator('.hs-clip[data-clip^="v-"]').first().click({ position: { x: 40, y: 30 } });
    await touch(page, panel);
    expect(await memory(page)).not.toBe(kept);
  });
}

test('tasti premuti mentre arriva il progetto: Registrazione e Montaggio di prima non rispondono', async ({ page }) => {
  await start(page, { voices: true });
  const shown = () => page.evaluate(() => { const { state: S } = window.HSW.studioApi; return [S.selected, S.montage.selected, !!S.player, !!S.recorder]; });
  for (const [v, panel, prepare, keys] of [
    ['registrazione', '#hsRecord', () => page.locator('.hs-rec-item').first().click(), ['r', ' ', 'ArrowRight']],
    ['montaggio', '#hsMix', async () => {
      await page.locator('.hs-clip[data-clip^="v-"]').first().click();
      await page.locator('#hsInspGainDb').fill('-6');
      await page.locator('#hsInspGainDb').press('Enter');
    }, ['Control+z', 'Alt+ArrowRight', 'ArrowRight', ' ']]
  ]) await test.step(v, async () => {
    await view(page, v);
    await prepare();
    await saved(page);
    const before = await stored(page), kept = await memory(page), was = await shown();
    await leave(page, BENVENUTO);
    // Un clic e un trascinamento sul pannello fermo, e i tasti di quella vista.
    const r = await page.locator(panel).boundingBox(), clip = page.locator('.hs-clip[data-clip^="c-"]').last(), c = v === 'montaggio' ? await clip.boundingBox() : r;
    await page.mouse.click(r.x + r.width / 2, r.y + 200);
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2 + 40, c.y + c.height / 2, { steps: 3 });
    await page.mouse.up();
    for (const k of keys) await page.keyboard.press(k);
    await page.waitForTimeout(400); // un ascolto comincia dopo aver letto le voci
    expect(await memory(page)).toBe(kept);
    expect(await shown()).toEqual(was);
    await nothingOpen(page);
    await arrive(page);
    await saved(page);
    expect(await stored(page)).toEqual(before);
    await selectDocByTitle(page, PIAZZA);
  });
  expect(await problems(page)).toEqual([]);
});

test('cambi rapidi, A→B→C e A→B→A: fermo fino all’ultimo, e ciò che si fa dopo vale per il documento che si vede', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  await leave(page, PORTO);
  await tryRemove(page);
  await choose(page, BENVENUTO);
  await tryRemove(page);
  // Tornati alla piazza, il suo progetto si sta rileggendo: quello che si vede è già vecchio.
  await choose(page, PIAZZA);
  await tryRemove(page);
  await still(page);
  await tryRemove(page);
  await page.setViewportSize({ width: 1300, height: 760 }); // cambiando la finestra i segni accanto al testo si ridisegnano
  await page.waitForTimeout(250);
  await still(page);
  await arrive(page);
  await expect(page.locator('#hsRemoveDlg')).toHaveCount(0);
  await expect(brani(page)).toHaveCount(3);
  await saved(page);
  expect(await stored(page)).toEqual(before);
  // Ora si può.
  await removeBrano(page, 1);
  await page.locator('#hsRemoveGo').click();
  await expect(brani(page)).toHaveCount(2);
  await selectDocByTitle(page, PORTO);
  await expect(brani(page)).toHaveCount(4);
  const now = await stored(page);
  expect(counts(now[PIAZZA])[0]).toBe(2);
  expect(now[PORTO]).toEqual(before[PORTO]);
});

test('un backup con lo stesso documento: mentre il suo progetto si rilegge non si tocca', async ({ page }) => {
  await start(page);
  const before = await stored(page);
  const backup = await download(page, () => page.evaluate(() => document.querySelector('#exportAllBtn').click()));
  await hold(page, 'project');
  await page.locator('#importFile').setInputFiles(backup.path);
  await page.locator('#confirmOk').click();
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  await tryRemove(page);
  await still(page);
  await tryRemove(page);
  await arrive(page);
  await expect(brani(page)).toHaveCount(3);
  await saved(page);
  expect(await stored(page)).toEqual(before);
});

// ------------------------------------------------------------------ 2. ciò che era a metà quando il documento cambia
/** Il file .vove del documento che si vede, con un altro titolo: aprendolo se ne ha una copia, con gli stessi brani e le stesse take. */
async function vove(page, title = COPIA, patch = () => {}) {
  const zip = await JSZip.loadAsync((await download(page, () => exportMenu(page, 'project'))).buffer);
  const m = JSON.parse(await zip.file('manifest.json').async('string'));
  m.document.title = title;
  patch(m.project);
  zip.file('manifest.json', JSON.stringify(m));
  return zip.generateAsync({ type: 'nodebuffer' });
}
/** Il file era stato scelto prima: la copia compare mentre si fa altro. */
async function openCopy(page, buffer, title = COPIA) {
  await page.locator('#hswOpenFile').setInputFiles({ name: 'copia.vove', mimeType: 'application/zip', buffer });
  await expect(page.locator('#hswTitle')).toHaveValue(title);
}
/** Un file grande: sceglierlo (choose) ne comincia la lettura, che si ferma. Restituisce la funzione che la fa finire. */
async function reading(page, choose) {
  await page.evaluate(() => {
    const { arrayBuffer } = Blob.prototype;
    delete window.__read;
    Blob.prototype.arrayBuffer = async function () { Blob.prototype.arrayBuffer = arrayBuffer; await new Promise(go => { window.__read = go; }); return arrayBuffer.call(this); };
  });
  await choose();
  await expect.poll(() => page.evaluate(() => typeof window.__read)).toBe('function');
  return () => page.evaluate(() => window.__read());
}
/** Si apre una copia, e mentre la si legge si lavora ancora nel documento che si vede: la funzione restituita la fa comparire,
 *  rispondendo (answer) alla domanda su ciò che intanto non si è salvato. */
async function slowCopy(page, buffer) {
  const read = await reading(page, () => page.locator('#hswOpenFile').setInputFiles({ name: 'copia.vove', mimeType: 'application/zip', buffer }));
  return async answer => { await read(); if (answer) await page.locator(answer).click(); await expect(page.locator('#hswTitle')).toHaveValue(COPIA); };
}
/** C'è una domanda aperta? La finestra di conferma del Writer, chiusa, resta nella pagina. */
const asked = (page, box) => expect.poll(() => page.locator(box).evaluateAll(all => all.some(e => e.id !== 'confirmModal' || e.classList.contains('open'))));

test('domande sui brani e sulle take rimaste aperte: si chiudono con il loro documento, e la copia che si apre resta intera', async ({ page }) => {
  await start(page, { voices: true });
  const file = await vove(page), whole = [3, 13, 3, 3];
  for (const [question, box, ask] of [
    ['Rimuovi il brano', '#hsRemoveDlg', async () => { await view(page, 'scrittura'); await removeBrano(page, 1); }],
    ['Svuota la Partitura', '#hsClearDlg', async () => { await view(page, 'scrittura'); await page.locator('#hsClearScore').click(); }],
    ['Elimina la take', '#confirmModal', async () => {
      await view(page, 'registrazione');
      await page.locator('.hs-rec-item').first().click();
      await page.locator('.hs-take [title="Elimina la take"]').click();
    }],
    ['Ripristina la composizione', '#confirmModal', async () => {
      await view(page, 'montaggio');
      await page.locator('.hs-clip[data-clip^="v-"]').first().click();
      await page.locator('#hsInspGainDb').fill('-6');
      await page.locator('#hsInspGainDb').press('Enter');
      await openPanel(page, 'hsCompPanel');
      await page.locator('#hsResetAll').click();
    }]
  ]) await test.step(question, async () => {
    await ask();
    await asked(page, box).toBe(true);
    await saved(page);
    const before = await stored(page);
    await openCopy(page, file);
    await projectLoaded(page);
    await asked(page, box).toBe(false);
    await saved(page);
    const now = await stored(page);
    expect(now[PIAZZA]).toEqual(before[PIAZZA]);
    expect(counts(now[COPIA])).toEqual(whole);
    // Via la copia: la prossima domanda è di nuovo sulla piazza.
    await deleteDoc(page, COPIA);
    await selectDocByTitle(page, PIAZZA);
  });
});

test('Ctrl+N con una domanda aperta: né durante né dopo cambia il documento lasciato', async ({ page }) => {
  await start(page);
  await removeBrano(page, 1);
  await hold(page, 'project');
  await page.keyboard.press('Control+n');
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  await expect(page.locator('#hsRemoveDlg')).toHaveCount(0);
  await still(page);
  await arrive(page);
  await saved(page);
  expect(counts((await stored(page))[PIAZZA])).toEqual([3, 13, 0, 0]);
  // Nemmeno se la risposta, già data, arriva a documento cambiato.
  await selectDocByTitle(page, PIAZZA);
  await removeBrano(page, 1);
  await page.evaluate(() => {
    const yes = document.querySelector('#hsRemoveGo'), c = window.HSW.core;
    c.selectDocument(c.docs.docs.find(d => d.id !== c.docs.currentId).id);
    yes.click();
  });
  await projectLoaded(page);
  await saved(page);
  expect(counts((await stored(page))[PIAZZA])).toEqual([3, 13, 0, 0]);
});

test('domanda del Montaggio mentre si apre una copia: si chiude, e nessuna delle due cambia', async ({ page }) => {
  await start(page);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana lontana');
  await form(page).locator('select[name=sample]').selectOption('campana');
  await form(page).locator('input[name=hs-position][value=punto]').check();
  await pick(page, () => clickAfter(page, 'Verso mezzogiorno'));
  await save(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 440, 2);
  const file = await vove(page);
  await view(page, 'montaggio');
  const id = await page.evaluate(() => window.HSW.studioApi.state.project.cues.find(c => c.note === 'Campana lontana').id);
  await page.locator(`.hs-clip[data-clip="c-${id}"]`).click({ position: { x: 8, y: 8 } });
  await page.locator('#hsSyncHere').click(); // la testina è all'inizio, prima della voce del brano
  await expect(page.locator('#hsAsk')).toContainText('Resterebbe legato al brano');
  await saved(page);
  const before = await stored(page);
  await openCopy(page, file);
  await projectLoaded(page);
  await expect(page.locator('#hsAsk')).toHaveCount(0);
  await saved(page);
  const now = await stored(page);
  expect(now[PIAZZA]).toEqual(before[PIAZZA]);
  expect(now[COPIA].edits).toEqual(before[PIAZZA].edits);
});

test('un numero del Montaggio o il nome di una take scritti a metà, e il documento cambia: valgono per quello in cui si scrivevano', async ({ page }) => {
  await start(page, { voices: true });
  const file = await vove(page);
  await view(page, 'montaggio');
  const clip = page.locator('.hs-clip[data-clip^="v-"]').first(), id = await clip.getAttribute('data-clip');
  const type = async (words, x) => {
    await clip.click({ position: { x, y: 30 } }); // ogni volta più in là: nello stesso punto sarebbe un doppio clic
    await page.locator('#hsInspGainDb').click();
    await page.keyboard.press('Control+a');
    await page.keyboard.type(words);
  };
  await type('-9', 15);
  await hold(page, 'project');
  await page.keyboard.press('Control+n');
  await expect.poll(() => held(page, 'project')).toBeGreaterThan(0);
  await arrive(page);
  expect(await page.evaluate(() => window.HSW.studioApi.state.project.edits)).toEqual({});
  await selectDocByTitle(page, PIAZZA);
  await saved(page);
  expect((await stored(page))[PIAZZA].edits).toEqual({ [id]: expect.objectContaining({ gain: expect.closeTo(0.355, 3) }) });

  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('.hs-take-name').click();
  await page.keyboard.press('Control+a');
  await page.keyboard.type('Prova lenta');
  await page.keyboard.press('Control+n');
  await projectLoaded(page);
  await saved(page);
  expect((await stored(page))[PIAZZA].takes[0].name).toBe('Prova lenta');

  // Cambia da solo: mentre si scrive un file finisce di aprirsi.
  await selectDocByTitle(page, PIAZZA);
  await view(page, 'montaggio');
  const appear = await slowCopy(page, file);
  await type('-12', 30);
  await appear();
  await projectLoaded(page);
  await saved(page);
  const now = await stored(page);
  expect([now[PIAZZA].edits[id].gain, now[COPIA].edits]).toEqual([expect.closeTo(0.251, 3), {}]);
  // Eliminato da un'altra parte: il numero se ne va con lui, e non finisce in quello che compare. Il campo si lascia nello
  // stesso istante: l'altro progetto può arrivare prima che il browser se ne accorga.
  await view(page, 'montaggio');
  await type('-3', 45);
  expect(await page.evaluate(() => new Promise(ok => {
    document.addEventListener('hsw:doc', () => ok(!document.activeElement.closest('#hsMix')), { once: true });
    const c = window.HSW.core;
    c.deleteDocument(c.docs.currentId);
  }))).toBe(true);
  await projectLoaded(page);
  expect(await page.evaluate(() => window.HSW.studioApi.state.project.edits)).toEqual({});
  await saved(page);
  expect(await stored(page)).toEqual({ ...now, [COPIA]: undefined });
});

const copied = page => expect.poll(async () => (await notices(page)).filter(n => /«La copia.*aperto/.test(n)).length).toBe(1);
test('la divisione di un brano a metà quando si apre una copia: non finisce in nessuna delle due; tornando si riprende da lì', async ({ page }) => {
  await start(page);
  const appear = await slowCopy(page, await vove(page));
  await brani(page).nth(1).locator('.hs-brano-menu-btn').click();
  await page.locator('#hsBranoMenu [data-brano-op=split]').click();
  await clickAfter(page, 'Verso mezzogiorno');
  const kept = await memory(page), ok = page.locator('#hsSplitOk');
  await expect(ok).toBeEnabled();
  await hold(page, 'write');
  await appear();
  await still(page);
  const words = await editor(page).innerText();
  await ok.click();
  expect(await memory(page)).toBe(kept);
  expect(await editor(page).innerText()).toBe(words);
  // Si passa altrove; tornando, ciò che era a metà è ancora lì.
  await choose(page, PORTO);
  await still(page);
  await choose(page, PIAZZA);
  await still(page, false);
  await clickAfter(page, 'Verso mezzogiorno');
  await ok.click();
  await release(page, 'write');
  await copied(page);
  await saved(page);
  const now = await stored(page);
  expect([counts(now[PIAZZA]).slice(0, 2), counts(now[COPIA]).slice(0, 2)]).toEqual([[4, 13], [3, 13]]);
});

// Un modulo a metà si perderebbe: prima di aprire la copia lo si chiede (apertura-lenta.spec.mjs).
for (const [name, words, prepare, done] of [
  ['un’indicazione', 'Con calma', async (page, words) => {
    await addCue(page, 1);
    await form(page).locator('select[name=type]').selectOption('interpretazione');
    await form(page).locator('input[name=note]').fill(words);
  }, [3, 14, 0]],
  ['un appunto', 'Quale piazza?', async (page, words) => {
    await page.locator('#hsTabAppunti').click();
    await clickAfter(page, 'come tante altre');
    await page.locator('#hsNoteMargin').click();
    await page.locator('.hs-note-form textarea[name=question]').fill(words);
  }, [3, 13, 1]]
]) {
  test(`${name} a metà quando si apre una copia: salvandolo resta nella prima, anche se la copia è ancora da scrivere, e non finisce nell’altra`, async ({ page }) => {
    await start(page);
    const appear = await slowCopy(page, await vove(page));
    await prepare(page, words);
    await hold(page, 'write');
    await appear('#hsDraftSave');
    await still(page);
    await nothingOpen(page);
    const kept = await memory(page);
    expect(kept).toContain(words);
    // Si passa altrove senza altre domande; tornando è ancora lì.
    await choose(page, PORTO);
    await still(page);
    await nothingOpen(page);
    await choose(page, PIAZZA);
    await still(page, false);
    expect(await memory(page)).toBe(kept);
    await release(page, 'write');
    await copied(page);
    await saved(page);
    const now = await stored(page), all = p => [...counts(p).slice(0, 2), p.notes.length];
    expect([all(now[PIAZZA]), all(now[COPIA])]).toEqual([done, [3, 13, 0]]);
  });
}

test('pulsante tenuto premuto mentre si apre una copia: il clic non vale né per l’una né per l’altra', async ({ page }) => {
  await start(page);
  const file = await vove(page);
  for (const gate of ['write', '']) await test.step(gate ? 'lasciato mentre si aspetta' : 'lasciato quando la copia c’è già', async () => {
    const r = await (await openBrano(page, 1)).locator('.hs-cue .hs-danger').first().boundingBox();
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await page.mouse.down();
    if (gate) await hold(page, gate);
    await openCopy(page, file);
    if (!gate) await projectLoaded(page);
    await page.mouse.up();
    if (gate) await release(page, gate);
    await projectLoaded(page);
    await saved(page);
    const now = await stored(page);
    expect([now[PIAZZA].cues.length, now[COPIA].cues.length]).toEqual([13, 13]);
    await deleteDoc(page, COPIA);
    await selectDocByTitle(page, PIAZZA);
  });
});

test('clip trascinata mentre si apre una copia: non si sposta in nessuna delle due, e niente resta sullo schermo', async ({ page }) => {
  await start(page, { voices: true });
  const file = await vove(page);
  await view(page, 'montaggio');
  const before = await stored(page), labels = page.locator('.hs-drag-info, #hsGuide:visible');
  for (const gate of ['audio', '']) await test.step(gate ? 'lasciata mentre si aspetta' : 'lasciata quando la copia c’è già', async () => {
    const clip = page.locator('.hs-clip[data-clip^="c-"]').last(), r = await clip.boundingBox(), left = await clip.evaluate(e => e.style.left);
    const x = r.x + r.width / 2, y = r.y + r.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 5 });
    await expect(page.locator('.hs-drag-info')).toBeVisible();
    if (gate) await hold(page, gate);
    await openCopy(page, file);
    if (gate) await still(page); else await projectLoaded(page);
    await page.mouse.move(x + 60, y, { steps: 3 });
    await page.mouse.up();
    if (gate) {
      // Si torna alla piazza prima che la copia sia pronta: la clip è di nuovo dov'era.
      await choose(page, PIAZZA);
      await still(page, false);
      await expect.poll(() => page.locator('.hs-clip[data-clip^="c-"]').last().evaluate(e => e.style.left)).toBe(left);
      await release(page, gate);
    }
    await projectLoaded(page);
    await saved(page);
    await expect(labels).toHaveCount(0);
    const now = await stored(page);
    expect([now[PIAZZA].edits, now[COPIA].edits]).toEqual([before[PIAZZA].edits, before[PIAZZA].edits]);
    await deleteDoc(page, COPIA);
    await selectDocByTitle(page, PIAZZA);
    await view(page, 'montaggio');
  });
});

// ------------------------------------------------------------------ 3. tornare indietro, e ciò che finisce dopo
test('si torna al documento di prima mentre un file si apre: Partitura e Annulla ripartono da dove si era, e il file si apre lo stesso', async ({ page }) => {
  await start(page);
  const file = await vove(page);
  for (const n of [2, 1]) {
    await removeBrano(page, 1);
    await page.locator('#hsRemoveGo').click();
    await expect(brani(page)).toHaveCount(n);
  }
  await page.locator('#hsPanelUndoBtn').click();
  await expect(brani(page)).toHaveCount(2);
  await saved(page);
  const kept = await memory(page);
  await hold(page, 'write');
  await openCopy(page, file);
  await still(page);
  // Annulla e Ripeti ci sono ancora tutti e due, ma sono della piazza; e la copia ha lo stesso testo.
  await page.locator('#hsPanelUndoBtn').click();
  await page.locator('#hsPanelRedoBtn').click();
  await editor(page).click();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  expect(await memory(page)).toBe(kept);
  await choose(page, PIAZZA);
  await still(page, false);
  await expect(page.locator('.hs-margin > *')).not.toHaveCount(0);
  await editor(page).click();
  await page.keyboard.press('Control+z');
  await expect(brani(page)).toHaveCount(3);
  await release(page, 'write');
  await expect.poll(async () => (await notices(page)).filter(n => /«La copia.*aperto/.test(n)).length).toBe(1);
  await saved(page);
  const now = await stored(page);
  expect([counts(now[PIAZZA]), counts(now[COPIA])]).toEqual([[3, 13, 0, 0], [3, 13, 0, 0]]);
});

test('la misura del volume finisce quando si è usciti dal documento e tornati: non riporta il progetto di allora', async ({ page }) => {
  await start(page, { voices: true });
  await view(page, 'montaggio');
  await openPanel(page, 'hsPost');
  await page.locator('#hsPostNorm').check();
  await saved(page);
  await page.reload();
  await projectLoaded(page);
  await hold(page, 'decode'); // le voci si leggono da capo: Riproduci aspetta di averle misurate
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
  await selectDocByTitle(page, BENVENUTO);
  await selectDocByTitle(page, PIAZZA);
  await view(page, 'scrittura');
  await removeBrano(page, 1);
  await page.locator('#hsRemoveGo').click();
  await expect(brani(page)).toHaveCount(2);
  await saved(page);
  const before = counts((await stored(page))[PIAZZA]);
  await release(page, 'decode');
  await expect.poll(async () => !!(await stored(page))[PIAZZA].post.normCache).toBe(true); // la misura c'è, ed è finita qui
  expect(counts((await stored(page))[PIAZZA])).toEqual(before);
  await page.reload();
  await projectLoaded(page);
  await expect(brani(page)).toHaveCount(2);
});

test('file audio scelto quando si è già passati a un altro documento: non entra in nessuno dei due, e lo si dice', async ({ page }) => {
  await start(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  const before = await stored(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#hsImportBtn').click()]);
  await page.keyboard.press('Control+n');
  await projectLoaded(page);
  await selectDocByTitle(page, PORTO);
  await chooser.setFiles({ name: 'lettura.wav', mimeType: 'audio/wav', buffer: toneWav(440, 1) });
  await expect.poll(async () => problems(page)).toEqual([expect.stringContaining('«lettura.wav» non è stato importato: hai lasciato il documento per cui lo sceglievi.')]);
  await saved(page);
  expect(await stored(page)).toEqual(before);
  // Scelto per il brano che si vede, entra.
  await importVoice(page, 0, 440, 1);
  expect((await stored(page))[PORTO].takes).toHaveLength(1);
});

test('file scelto dal Montaggio, e intanto si apre una copia: non entra in nessuna delle due; se lo si sceglie tardi, lo si dice', async ({ page }) => {
  await start(page);
  await addCue(page, 1);
  await form(page).locator('select[name=type]').selectOption('effetto');
  await form(page).locator('input[name=note]').fill('Campana da trovare');
  await save(page);
  const cue = await page.evaluate(() => window.HSW.studioApi.state.project.cues.find(c => c.note === 'Campana da trovare').id);
  // Il suo suono mancava già da un archivio di allora: se ne può importare un altro, o ritrovare il file originale.
  const bell = toneWav(330, 1), sha256 = createHash('sha256').update(bell).digest('hex'), OTHER = 'Un’altra copia';
  const lost = p => { p.missingMaterials = [{ id: 'u1', title: 'campana di ieri', category: 'effetto', duration: 1, sha256, cues: [cue] }]; };
  const file = await vove(page, COPIA, lost), other = await vove(page, OTHER, lost);
  await openCopy(page, file);
  await projectLoaded(page);
  for (const [what, buffer, whiles, command] of [
    ['Importa un file audio', toneWav(220, 1), ['si sceglie', 'si legge'], async () => { await page.locator(`.hs-missing[data-missing="${cue}"]`).click(); return page.locator('#hsMissImport'); }],
    ['Recupera il materiale', bell, ['si sceglie', 'si confronta', 'si legge'], async () => { await openPanel(page, 'hsCompPanel'); return page.locator('#hsMissingMaterials [data-material=u1] button'); }]
  ]) for (const during of whiles) await test.step(`${what}: la copia si apre mentre il file ${during}`, async () => {
    await view(page, 'montaggio');
    const button = await command();
    await saved(page);
    const before = await stored(page), said = (await problems(page)).length, { audio } = await idbCount(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
    const choose = () => chooser.setFiles({ name: 'campana.wav', mimeType: 'audio/wav', buffer });
    let compared;
    if (during === 'si confronta') compared = await reading(page, choose);
    if (during === 'si legge') {
      await hold(page, 'decode');
      await choose();
      if (what.startsWith('Recupera')) await page.locator('#hsAskOk').click();
      await expect.poll(() => held(page, 'decode')).toBeGreaterThan(0);
    }
    await openCopy(page, other, OTHER);
    await projectLoaded(page);
    if (during === 'si sceglie') {
      await choose();
      await expect.poll(async () => (await problems(page)).slice(said)).toEqual([expect.stringContaining('«campana.wav» non è stato importato: hai lasciato il documento per cui lo sceglievi.')]);
    } else {
      if (compared) await compared(); else await release(page, 'decode');
      await expect.poll(async () => (await idbCount(page)).audio).toBe(audio + (compared ? 0 : 1)); // letto, il suono resta nella Biblioteca, e basta
      expect((await problems(page)).slice(said)).toEqual([]);
    }
    await saved(page);
    const now = await stored(page);
    await expect(page.locator('#hsAsk')).toHaveCount(0);
    expect(now[COPIA]).toEqual(before[COPIA]);
    expect([now[OTHER].cues, now[OTHER].missingMaterials]).toEqual([before[COPIA].cues, before[COPIA].missingMaterials]);
    await deleteDoc(page, OTHER);
    await selectDocByTitle(page, COPIA);
  });
});
