// Lo stesso suono importato in due documenti (27/12/2026). Aprendo un archivio .vove, un suono che c'è già nel browser si
// riusa: il file resta registrato con il documento con cui è arrivato la prima volta, e se ne andava con lui anche quando
// un altro documento lo usava. In quello non si ascoltava e non si esportava più nulla, neanche la voce. Qui si aprono gli
// archivi, si eliminano i documenti e si guarda che cosa si sente, che cosa si esporta e che cosa resta nel browser.
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';
import { openApp, newDoc, editor, projectLoaded, selectDocByTitle, deleteDoc, deleteAll, storedDocs, download, recordNotices, notices } from './helpers.mjs';
import { openDemo, openScore, view, importVoice, exportMenu, exportAudio, withoutDoc, idbCount } from './studio-helpers.mjs';
import { addCue, form } from './cupolotta.mjs';
import { toneWav, readWav, toneLevel } from './audio-fixtures.mjs';
import { gates, hold, release, held } from './gates.mjs';

test.describe.configure({ timeout: 90_000 });

const FISCHIO = toneWav(1200, 1.5);
const PRIMA = 'Prima copia', SECONDA = 'Seconda copia', STAZIONE = 'La stazione', MERCATO = 'Il mercato';

/** Un documento con un brano, la sua voce e il fischio importato nella Biblioteca, che suona con lei. */
async function work(page, title, words, freq) {
  await newDoc(page);
  await rename(page, title);
  await editor(page).click();
  await page.keyboard.type(words);
  await openScore(page);
  await page.locator('#hsMarkAllBtn').click();
  await addCue(page, 0);
  await form(page).locator('.hs-browse').click();
  const mine = page.locator('#hsLibrary .hs-lib-item', { hasText: 'fischio' });
  if (!await mine.count()) {
    await page.locator('#hsLibrary input[type=file]').setInputFiles({ name: 'fischio.wav', mimeType: 'audio/wav', buffer: FISCHIO });
    await expect(page.locator('#hsLibStatus')).toContainText('aggiunto ai tuoi suoni');
  }
  await mine.locator('.btn-primary').click();
  await form(page).locator('button[type=submit]').click();
  await view(page, 'registrazione');
  await importVoice(page, 0, freq, 2);
  await view(page, 'scrittura');
}
async function rename(page, title) {
  await page.locator('#hswTitle').fill(title);
  await page.locator('#hswTitle').press('Enter');
}
/** I file si preparano in un altro browser: due lavori con lo stesso suono, e la raccolta che li contiene. */
const files = {};
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ acceptDownloads: true }), page = await ctx.newPage();
  await openApp(page);
  await work(page, STAZIONE, 'Il treno arrivò in ritardo, come ogni mattina.', 440);
  files.stazione = await download(page, () => exportMenu(page, 'project'));
  await work(page, MERCATO, 'Sui banchi c’erano già le arance.', 660);
  files.mercato = await download(page, () => exportMenu(page, 'project'));
  await exportMenu(page, 'collection');
  await page.locator('#hsAsk .hs-pick-row', { hasText: 'Benvenuto' }).locator('input').uncheck();
  files.raccolta = await download(page, () => page.locator('#hsAskOk').click());
  await ctx.close();
});

const pick = (page, file) => page.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/zip', buffer: file.buffer });
const docs = async page => (await storedDocs(page)).docs.map(d => d.title);
/** Apre un archivio; il documento nuovo prende il titolo dato. */
async function open(page, file, title) {
  const n = (await docs(page)).length;
  await pick(page, file);
  await expect.poll(async () => (await docs(page)).length).toBe(n + 1);
  await projectLoaded(page);
  if (title) await rename(page, title);
}
/** I file nell'archivio del browser, nell'ordine: «voce» o «suono», e il documento con cui sono arrivati. */
const kept = page => page.evaluate(() => new Promise(ok => {
  const r = indexedDB.open('hi-storia-studio');
  r.onsuccess = () => {
    const { docs } = JSON.parse(localStorage.getItem('tw-docs')), q = r.result.transaction('audio').objectStore('audio').getAll();
    q.onsuccess = () => { r.result.close(); ok(q.result.map(a => `${{ take: 'voce', sample: 'suono' }[a.kind] || a.kind} · ${(docs.find(d => d.id === a.docId) || { title: 'documento eliminato' }).title}`).sort()); };
  };
}));
/** Elimina un documento e aspetta che si sia deciso dei suoi file: prima se ne vanno le voci, subito dopo tocca ai suoni. */
async function remove(page, title) {
  await deleteDoc(page, title);
  await projectLoaded(page);
  await expect.poll(async () => (await kept(page)).filter(f => f.startsWith('voce') && /eliminato/.test(f))).toEqual([]);
  await kept(page); // una lettura chiesta adesso aspetta che anche i suoni siano a posto
}
const empty = page => expect.poll(() => idbCount(page)).toEqual({ audio: 0, projects: 0 });

/** Montaggio, «Ascolta»: parte. Poi si torna in Scrittura. */
async function plays(page) {
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => page.evaluate(() => {
    const { player } = window.HSW.studioApi.state, status = document.querySelector('#hsMixStatus');
    return player && !player.ended ? 'si ascolta' : status && status.textContent;
  })).toBe('si ascolta');
  await page.locator('#hsPlayBtn').click();
  await view(page, 'scrittura');
}
/** La composizione esportata, campione per campione, e quanto si sente il fischio. */
async function exported(page) {
  await view(page, 'montaggio');
  const { left, rate } = readWav((await exportAudio(page, 'master', { credits: false })).buffer);
  await view(page, 'scrittura');
  return { left, whistle: toneLevel(left, rate, 1200, 0.7, 1.8) };
}
/** Uguali, a meno dell'ultimo bit: può cambiare anche fra due esportazioni identiche (STATO-ATTUALE). */
const same = (a, b) => a.left.length === b.left.length && a.left.every((x, i) => Math.abs(x - b.left[i]) < 1.5 / 32767);
/** I suoni dentro il file .vove esportato. */
async function sounds(page) {
  const { files: all } = await JSZip.loadAsync((await download(page, () => exportMenu(page, 'project'))).buffer);
  return Promise.all(Object.values(all).filter(f => !f.dir && f.name.startsWith('samples/')).map(f => f.async('nodebuffer')));
}

for (const visible of [true, false]) {
  test(`lo stesso archivio aperto due volte, eliminata la prima copia mentre ${visible ? 'è aperta' : 'si lavora nell’altra'}: il suono si sente e si esporta; eliminata anche la seconda, non resta nulla`, async ({ page }) => {
    await openApp(page);
    await open(page, files.stazione, PRIMA);
    await open(page, files.stazione, SECONDA);
    expect(await kept(page)).toEqual([`suono · ${PRIMA}`, `voce · ${PRIMA}`, `voce · ${SECONDA}`]); // un file solo
    const before = await exported(page);
    expect(before.whistle).toBeGreaterThan(0.1);

    if (visible) await selectDocByTitle(page, PRIMA);
    await remove(page, PRIMA);
    await expect(page.locator('#hswTitle')).toHaveValue(SECONDA);
    await page.reload(); // ciò che era già in memoria suonerebbe comunque
    await projectLoaded(page);
    await plays(page);
    expect(same(await exported(page), before)).toBe(true);
    const inside = await sounds(page);
    expect(inside.map(b => b.equals(FISCHIO))).toEqual([true]);
    expect(await withoutDoc(page)).toEqual([]);

    await remove(page, SECONDA);
    await empty(page);
  });
}

test('due archivi diversi con lo stesso suono: si elimina il secondo, poi si apre la raccolta e se ne va anche il primo', async ({ page }) => {
  await openApp(page);
  await open(page, files.stazione);
  await open(page, files.mercato);
  await remove(page, MERCATO);
  await page.reload();
  await projectLoaded(page);
  await plays(page);
  expect(await kept(page)).toEqual([`suono · ${STAZIONE}`, `voce · ${STAZIONE}`]);

  await rename(page, PRIMA);
  await pick(page, files.raccolta);
  await page.locator('#hsAskOk').click();
  await expect.poll(async () => (await docs(page)).length).toBe(4);
  await projectLoaded(page);
  await remove(page, PRIMA);
  await page.reload();
  for (const title of [STAZIONE, MERCATO]) {
    await selectDocByTitle(page, title);
    await plays(page);
  }
  await remove(page, STAZIONE);
  await plays(page);
  await remove(page, MERCATO);
  await empty(page);
});

test('la prima copia si elimina proprio mentre l’altra si apre: il suono c’è, in qualunque momento succeda', async ({ page }) => {
  await gates(page);
  await openApp(page);
  // Il suono è già stato trovato, e l'altra copia sta per riusarlo.
  await open(page, files.stazione, PRIMA);
  await hold(page, 'sound');
  await pick(page, files.stazione);
  await expect.poll(() => held(page, 'sound')).toBe(1);
  await deleteDoc(page, PRIMA);
  await expect.poll(async () => (await kept(page)).filter(f => f.startsWith('suono'))).toEqual([]);
  await release(page, 'sound');
  await projectLoaded(page);
  await plays(page);
  expect(await kept(page)).toEqual([`suono · ${STAZIONE}`, `voce · ${STAZIONE}`]);

  // La prima copia se n'è andata, e del suono non si è ancora deciso.
  await rename(page, PRIMA);
  await hold(page, 'write');
  await deleteDoc(page, PRIMA);
  await expect.poll(() => held(page, 'write')).toBe(1);
  await pick(page, files.stazione);
  await expect.poll(() => held(page, 'write')).toBe(2);
  await release(page, 'write');
  await projectLoaded(page);
  await page.reload();
  await projectLoaded(page);
  await plays(page);
  await remove(page, STAZIONE);
  await empty(page);
});

/** Il prossimo documento che si apre non trova spazio per il suo progetto. */
const full = page => page.evaluate(() => {
  const { put } = IDBObjectStore.prototype, known = JSON.parse(localStorage.getItem('tw-docs')).docs.map(d => d.id);
  IDBObjectStore.prototype.put = function (...a) {
    if (this.name !== 'projects' || known.includes(a[0].docId)) return put.apply(this, a);
    IDBObjectStore.prototype.put = put;
    throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError');
  };
});

test('un archivio che non si riesce ad aprire, insieme a un altro o dopo: l’altro conserva il suono, di quello non resta nulla', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  const failed = 'error ✕Progetto NON aperto (Spazio esaurito (simulato)): nessun dato è stato aggiunto.';
  const errors = async () => (await notices(page)).filter(n => n.startsWith('error'));
  await full(page);
  await hold(page, 'audio');
  await pick(page, files.stazione);
  await expect.poll(() => held(page, 'audio')).toBe(1);
  await pick(page, files.mercato); // aspetta che il primo abbia finito, comunque vada (apertura-lenta.spec.mjs)
  await page.waitForTimeout(300);
  expect(await held(page, 'audio')).toBe(1);
  await release(page, 'audio');
  await expect.poll(async () => (await notices(page)).filter(n => /aperto/i.test(n))).toHaveLength(2);
  expect(await errors()).toEqual([failed]);
  await selectDocByTitle(page, MERCATO);
  await plays(page);

  await full(page);
  await pick(page, files.stazione);
  await expect.poll(errors).toEqual([failed, failed]);
  await page.reload();
  await projectLoaded(page);
  expect(await docs(page)).toEqual([MERCATO, 'Benvenuto in VoceVersa']);
  expect(await kept(page)).toEqual([`suono · ${MERCATO}`, `voce · ${MERCATO}`]);
  await plays(page);
});

test('tutti i documenti eliminati mentre un archivio si apre: non arriva più nel browser, e si dice che non è aperto', async ({ page }) => {
  await gates(page);
  await recordNotices(page);
  await openApp(page);
  await open(page, files.stazione, PRIMA);
  await hold(page, 'audio');
  await pick(page, files.stazione);
  await expect.poll(() => held(page, 'audio')).toBe(1);
  await deleteAll(page);
  await editor(page).click();
  await page.keyboard.type('Ricomincio');
  await release(page, 'audio');
  await projectLoaded(page);
  await expect.poll(async () => (await notices(page)).filter(n => /La stazione|NON aperto/.test(n))).toEqual(['success ✓Progetto «La stazione» aperto', 'error ✕Progetto NON aperto (il documento è stato eliminato): nessun dato è stato aggiunto.']);
  await page.keyboard.type(' da capo');
  await expect(editor(page)).toHaveText('Ricomincio da capo');
  await empty(page);
});

/**
 * Il browser non riesce a leggere il progetto di un documento: la transazione che lo legge si annulla, qualunque cosa
 * stesse facendo, come succede in Chromium quando del progetto manca il file.
 */
async function fragile(page) {
  await page.addInitScript(() => {
    for (const name of ['get', 'getAll']) {
      const read = IDBObjectStore.prototype[name];
      IDBObjectStore.prototype[name] = function (...a) {
        const r = read.apply(this, a), broken = sessionStorage.getItem('hs-test-rotto');
        if (this.name === 'projects') r.addEventListener('success', e => { if ([].concat(r.result || []).some(p => p.docId === broken)) { e.stopImmediatePropagation(); this.transaction.abort(); } });
        return r;
      };
    }
  });
}
const spoil = (page, title) => page.evaluate(t => sessionStorage.setItem('hs-test-rotto', JSON.parse(localStorage.getItem('tw-docs')).docs.find(d => d.title.startsWith(t)).id), title);
const heal = page => page.evaluate(() => sessionStorage.removeItem('hs-test-rotto'));

test('un progetto che non si legge: nel dubbio il suono resta, e se ne va quando non serve più', async ({ page }) => {
  await fragile(page);
  await openApp(page);
  await open(page, files.stazione, PRIMA);
  await open(page, files.stazione, SECONDA);
  // Non si legge proprio quello che usa il suono: appena si legge di nuovo, suona.
  await selectDocByTitle(page, PRIMA);
  await spoil(page, SECONDA);
  await deleteDoc(page, PRIMA);
  await expect(page.locator('#hsAside .hs-unread')).toBeVisible();
  await expect.poll(() => kept(page)).toEqual(['suono · documento eliminato', `voce · ${SECONDA}`]);
  expect(await kept(page)).toEqual(['suono · documento eliminato', `voce · ${SECONDA}`]);
  await heal(page);
  await page.reload();
  await projectLoaded(page);
  await plays(page);

  // Non si legge un documento che non c'entra: se ne vanno le voci, il suono resta finché non si può sapere.
  await newDoc(page);
  await openDemo(page);
  await selectDocByTitle(page, SECONDA);
  await spoil(page, 'Una mattina in piazza');
  await deleteDoc(page, SECONDA);
  await expect.poll(() => kept(page)).toEqual(['suono · documento eliminato']);
  expect(await kept(page)).toEqual(['suono · documento eliminato']);
  await deleteDoc(page, 'Una mattina in piazza');
  await empty(page);
});

test('un documento che ha già perso il suono lo ritrova riaprendo il file, e lo conserva', async ({ page }) => {
  await openApp(page);
  await open(page, files.stazione, PRIMA);
  await page.evaluate(async () => { // com'era finita con le versioni precedenti
    const store = await import(new URL('custom/studio/store.js', document.baseURI).href);
    for (const { id, kind } of await store.listAudio()) if (kind === 'sample') await store.deleteAudio(id);
  });
  await page.reload();
  await projectLoaded(page);
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await expect(page.locator('#hsMixStatus')).toContainText('non disponibile');
  await view(page, 'scrittura');
  await open(page, files.stazione, SECONDA);
  await remove(page, SECONDA);
  await expect(page.locator('#hswTitle')).toHaveValue(PRIMA);
  await plays(page);
  expect((await exported(page)).whistle).toBeGreaterThan(0.1);
});

test('nei browser di prima il suono può essere citato in un punto solo: basta quello, e i file degli altri non si toccano', async ({ page }) => {
  await openApp(page);
  expect(await page.evaluate(async () => {
    const store = await import(new URL('custom/studio/store.js', document.baseURI).href), out = {};
    const file = (id, docId, kind) => ({ id, docId, kind, blob: new Blob([id]), created: 1 });
    const left = async () => (await store.listAudio()).map(a => a.id).sort().join(' ');
    // Un suono della Biblioteca, uno che il suo documento non cita, una voce: qui non c'entrano, e restano sempre.
    await store.putProject({ docId: 'altro' }, [file('smp-uBiblioteca', null, 'user-sample'), file('smp-uAltro', 'altro', 'sample'), file('aVoce', 'altro', 'take')]);
    const cites = {
      'suoni del progetto': id => ({ extraSamples: { [id]: { title: 'fischio' } } }),
      indicazione: id => ({ cues: [{ id: 'c1', type: 'effetto', sample: id }] }),
      'suono aggiunto a mano': id => ({ freeClips: [{ id: 'f1', source: 'sample:' + id }] }),
      'curva del volume': id => ({ edits: { f1: { env: { src: 'sample:' + id } } } }),
      nessuna: id => ({ cues: [{ id: 'c1', type: 'effetto', sample: id + '2', note: 'il fischio ' + id }] }) // un altro suono, dal nome quasi uguale
    };
    let n = 0;
    for (const [where, project] of Object.entries(cites)) {
      const id = 'uFischio' + ++n, [a, b] = ['primo' + n, 'secondo' + n];
      await store.putProject({ docId: a, extraSamples: { [id]: {} } }, [file('smp-' + id, a, 'sample')]);
      await store.putProject({ docId: b, ...project(id) });
      await store.deleteProject(a);
      const first = await left();
      await store.deleteProject(b);
      out[where] = [first.includes('smp-' + id), await left()];
    }
    return out;
  })).toEqual(Object.fromEntries(['suoni del progetto', 'indicazione', 'suono aggiunto a mano', 'curva del volume', 'nessuna'].map(w => [w, [w !== 'nessuna', 'aVoce smp-uAltro smp-uBiblioteca']])));
});

test('mentre un documento si elimina se ne salva un altro con lo stesso suono: in qualunque ordine arrivino, il suono resta', async ({ page }) => {
  await openApp(page);
  expect(await page.evaluate(async () => {
    const store = await import(new URL('custom/studio/store.js', document.baseURI).href), kept = [];
    for (let late = 0; late < 8; late++) { // ogni volta l'altro arriva una lettura più tardi: prima, durante e dopo
      const id = 'uFischio' + late, [a, b] = ['primo' + late, 'secondo' + late];
      const save = docId => store.putProject({ docId, extraSamples: { [id]: {} } }, [{ id: 'smp-' + id, docId, kind: 'sample', blob: new Blob([id]), created: 1 }]);
      await save(a);
      const going = store.deleteProject(a);
      for (let i = 0; i < late; i++) await store.getProject('nessuno');
      await save(b);
      await going;
      kept.push(!!await store.getAudio('smp-' + id));
    }
    return kept;
  })).toEqual(Array(8).fill(true));
});
