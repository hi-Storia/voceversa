// Registrazione consecutiva e scorciatoie di Registrazione, con una sorgente
// audio CONTROLLATA al posto del microfono: un glissando lineare (la
// frequenza cresce di K Hz al secondo). La frequenza all'inizio e alla fine
// di ogni take dice a quale istante della sorgente corrisponde: così si
// verifica che ai confini fra le take non manchi né si ripeta nessun
// campione, e che l'ordine sia giusto. Non sostituisce la prova con un
// microfono fisico né l'ascolto (vedi docs/studio/SVILUPPO.md).
import { test, expect } from '@playwright/test';
import { openApp, download, selectDocByTitle } from './helpers.mjs';
import { view, studioState, importVoice, exportMenu } from './studio-helpers.mjs';
import { cupolotta } from './cupolotta.mjs';

test.describe.configure({ timeout: 120_000 });

/**
 * Prima di «→» registrando: la take deve avere almeno 1 s di audio già arrivato (MIN_SEGMENT in
 * record.js) e nessun taglio in corso. Il tempo reale non basta: elapsed() conta i campioni arrivati
 * dal thread audio, che con il computer carico arrivano in ritardo; allora l'app ignora «→» (giusto)
 * e un'attesa fissa di 1,2 s rendeva il test intermittente.
 */
const readyForNext = page => expect.poll(() => page.evaluate(() => { const r = window.HSW.studioApi.state.recorder; return !!r && !r.counting && !r.switching && r.elapsed() >= 1.05; }), { timeout: 10_000 }).toBe(true);
const F0 = 220, K = 120; // Hz, Hz al secondo

/**
 * Il glissando passa dal MediaStream sintetico. Anche nello stesso contesto
 * Chromium può inserire 10 ms di zeri all'avvio del ponte. __deny simula il permesso negato.
 */
async function controlledMic(page) {
  await page.addInitScript(({ F0, K }) => {
    window.__chirp = { F0, K };
    const md = navigator.mediaDevices;
    md.getUserMedia = async () => {
      if (window.__deny) throw new DOMException('Permesso negato (simulato)', 'NotAllowedError');
      const A = await import(new URL('custom/studio/audio.js', document.baseURI).href);
      const ctx = A.audioContext();
      await ctx.resume();
      const osc = ctx.createOscillator(), g = ctx.createGain();
      g.gain.value = 0.5;
      // Lasciamo avviare il ponte prima del segnale di misura. A 20 ms il primo
      // vuoto può interrompere il tono (441 zeri a 44,1 kHz, 446 dopo decodifica).
      const t0 = ctx.currentTime + 0.08;
      osc.frequency.setValueAtTime(F0, t0);
      osc.frequency.linearRampToValueAtTime(F0 + K * 120, t0 + 120);
      const dest = ctx.createMediaStreamDestination();
      if (window.__ramp) {
        // Rampa che si ripete ogni 1000 campioni: ogni campione dice la sua posizione.
        const P = 1000, buf = ctx.createBuffer(1, P, ctx.sampleRate), d = buf.getChannelData(0);
        for (let k = 0; k < P; k++) d[k] = 0.9 * ((k + 0.5) / P - 0.5);
        // A 44,1 kHz il ponte sintetico Destination → MediaStreamSource può
        // intercalare 441 zeri già prima del registratore. Per la sola rampa
        // alimentiamo direttamente i nodi di presa e misura. Il glissando
        // continua a coprire il flusso MediaStream completo.
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const original = ctx.createMediaStreamSource.bind(ctx);
        ctx.createMediaStreamSource = stream => {
          if (stream !== dest.stream) return original(stream);
          return src.connect(ctx.createGain());
        };
        src.start();
      } else {
        osc.connect(g).connect(dest);
        osc.start(t0);
      }
      window.__src = { ctx, dest };
      return dest.stream;
    };
    // Salvataggio non riuscito, una volta: la prossima scrittura di un audio fallisce.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'audio' && window.__failAudioPut) { window.__failAudioPut = false; throw new DOMException('Spazio esaurito (simulato)', 'QuotaExceededError'); }
      return put.apply(this, args);
    };
  }, { F0, K });
}

/**
 * Per ogni take: istante della sorgente all'inizio e alla fine (dalla
 * frequenza misurata con i passaggi per lo zero su 20 ms), durata, formato.
 */
const analyze = page => page.evaluate(async () => {
  const st = await import(new URL('custom/studio/store.js', document.baseURI).href);
  const { F0, K } = window.__chirp;
  const S = window.HSW.studioApi.state;
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const out = [];
  for (const t of S.project.takes) {
    const r = await st.getAudio(t.audio);
    const buf = await ctx.decodeAudioData(await r.blob.arrayBuffer());
    const d = buf.getChannelData(0), sr = buf.sampleRate, w = Math.round(0.02 * sr);
    // Frequenza media fra il primo e l'ultimo passaggio per lo zero della finestra: nel glissando
    // lineare è la frequenza al loro punto medio c (in campioni), non al centro della finestra
    // (lo scarto arriverebbe a mezzo periodo, oltre 1 ms sotto i 500 Hz).
    const freq = from => {
      let first = null, last = null, n = 0;
      for (let i = from + 1; i < from + w && i < d.length; i++) if (d[i - 1] < 0 && d[i] >= 0) { const x = i - 1 + (-d[i - 1]) / (d[i] - d[i - 1]); if (first == null) first = x; last = x; n++; }
      return n > 2 ? { f: (n - 1) / ((last - first) / sr), c: (first + last) / 2 } : { f: NaN, c: from };
    };
    let a = 0; while (a < d.length && Math.abs(d[a]) < 0.05) a++;
    // Tratti di silenzio dopo l'inizio del segnale (vuoti di trasmissione della sorgente).
    const holes = [];
    for (let i = a, z = 0; i <= d.length; i++) { if (i < d.length && d[i] === 0) z++; else { if (z >= 16) holes.push([+((i - z) / sr).toFixed(4), z]); z = 0; } }
    const raw = new DataView(await r.blob.arrayBuffer());
    out.push({
      rate: raw.getUint32(24, true),
      brano: t.brano, take: t.id, mime: r.mime, source: t.source, duration: buf.duration, stored: t.duration, lead: a / sr, holes,
      // Istante della sorgente al primo campione con segnale e all'ultimo campione.
      ...(() => {
        const s = freq(a), e = freq(d.length - w);
        return { tStart: (s.f - F0) / K - (s.c - a) / sr, tEnd: (e.f - F0) / K + (d.length - e.c) / sr };
      })()
    });
  }
  return out;
});
const brani = page => page.evaluate(() => window.HSW.studioApi.state.resolved.brani.map(b => ({ id: b.id, letter: b.letter })));
const streams = page => page.evaluate(() => window.HSW.studioApi.activeStreams());
const unfocus = page => page.evaluate(() => document.activeElement && document.activeElement.blur());
const kicker = page => page.locator('.hs-reading .hsw-kicker');

async function setup(page) {
  await controlledMic(page);
  await cupolotta(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await page.locator('#hsConsecutive').check();
  await expect(page.locator('#hsRecBtn')).toContainText('Registra di seguito');
}

test('consecutiva su 4 brani: nessun campione perso o ripetuto ai confini, ordine, pausa, take normali fino al montaggio e all\'archivio', async ({ page, browser }) => {
  await setup(page);
  const B = await brani(page);
  await unfocus(page); // il fuoco esce dal pulsante: i tasti vanno al registratore
  await page.keyboard.press('r');
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await expect(page.locator('#hsRecStatus')).toContainText('del brano A');
  await page.waitForTimeout(1600);
  // → due volte di seguito: un solo passaggio (la take appena cominciata non si chiude).
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano B');
  await expect(page.locator('#hsRecNote')).toContainText('Un attimo');
  await expect(page.locator('#hsRecStatus')).toContainText('del brano B');
  await expect(page.locator('#hsRecSaved')).toContainText('✓ A salvato');
  // Pausa e ripresa della stessa take (Spazio): il tempo in pausa non entra nella take.
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await expect(page.locator('#hsPauseBtn')).toContainText('Riprendi');
  await page.waitForTimeout(250); // arriva l'ultimo blocco registrato prima della pausa
  const frozen = await page.locator('#hsTimer').textContent();
  await page.waitForTimeout(1000);
  await expect(page.locator('#hsTimer')).toHaveText(frozen);
  // Esc durante la registrazione non ferma nulla.
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await page.keyboard.press('Space');
  await expect(page.locator('#hsPauseBtn')).toContainText('Pausa');
  await page.waitForTimeout(900);
  await page.locator('#hsRecNext').click(); // anche con il mouse
  await expect(kicker(page)).toContainText('Brano C');
  await page.waitForTimeout(1400);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano D');
  await page.waitForTimeout(1200);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('Sessione conclusa: 4 take salvate (A, B, C, D)');
  expect(await streams(page)).toBe(0);

  const takes = await analyze(page);
  expect(takes.map(t => t.brano)).toEqual(B.slice(0, 4).map(b => b.id));
  for (const t of takes) { expect(t.mime).toBe('audio/wav'); expect(t.source).toBe('microfono'); expect(Math.abs(t.duration - t.stored)).toBeLessThan(0.001); }
  const report = takes.map((t, i) => ({ brano: B[i].letter, durata: +t.duration.toFixed(4), da: +t.tStart.toFixed(4), a: +t.tEnd.toFixed(4), confine_ms: i ? +((t.tStart - takes[i - 1].tEnd) * 1000).toFixed(2) : null }));
  test.info().annotations.push({ type: 'confini', description: JSON.stringify(report) });
  // Ai confini: lo stesso istante della sorgente (meno di 1 ms; un blocco perso varrebbe 2,7 ms).
  for (let i = 1; i < takes.length; i++) expect(Math.abs(takes[i].tStart - takes[i - 1].tEnd)).toBeLessThan(0.001);
  // Dentro le take senza pausa: nessun buco (la sorgente avanza quanto la durata). Nella
  // prima take si misura dal primo campione con segnale: prima la sorgente non trasmette ancora.
  for (const i of [1, 2, 3]) expect(takes[i].lead).toBeLessThan(0.001);
  for (const t of takes) expect(t.holes).toEqual([]); // nessun silenzio inserito
  for (const i of [0, 2, 3]) expect(Math.abs((takes[i].tEnd - takes[i].tStart) - (takes[i].duration - takes[i].lead))).toBeLessThan(0.002);
  // Nella take con la pausa: la sorgente è andata avanti di più (il tempo in pausa è escluso).
  const gap = (takes[1].tEnd - takes[1].tStart) - takes[1].duration;
  expect(gap).toBeGreaterThan(0.8); expect(gap).toBeLessThan(2.5);

  // Take normali: scelte, nel montaggio come voci, dopo il ricaricamento e nell'archivio.
  let st = await studioState(page);
  for (const t of takes) expect(st.project.selectedTakes[t.brano]).toBe(t.take);
  await view(page, 'montaggio');
  const voices = await page.evaluate(() => window.HSW.studioApi.compose().clips.filter(c => c.kind === 'voce').map(c => c.take || c.source));
  expect(voices.length).toBe(4);
  await page.reload();
  await expect.poll(async () => ((await studioState(page)).project || { takes: [] }).takes.length).toBe(4);
  await view(page, 'scrittura');
  const zip = await download(page, () => exportMenu(page, 'project'));
  const ctx = await browser.newContext({ acceptDownloads: true });
  const fresh = await ctx.newPage();
  await openApp(fresh);
  await fresh.locator('#hswOpenFile').setInputFiles({ name: zip.name, mimeType: 'application/zip', buffer: zip.buffer });
  await expect.poll(async () => ((await studioState(fresh)).project || { takes: [] }).takes.length).toBe(4);
  await view(fresh, 'montaggio');
  expect(await fresh.evaluate(() => window.HSW.studioApi.compose().clips.filter(c => c.kind === 'voce').length)).toBe(4);
  await ctx.close();
});

test('consecutiva: le take esistenti restano, ultimo brano, fine anticipata', async ({ page }) => {
  await controlledMic(page);
  await cupolotta(page);
  await view(page, 'registrazione');
  await importVoice(page, 1, 330, 1.5, 'b-precedente.wav');
  const B = await brani(page);
  const before = (await studioState(page)).project.selectedTakes[B[1].id];
  await page.locator('#hsConsecutive').check();
  // Dal brano F: → porta al G, ultimo; un altro → non salta nulla e lo dice.
  await page.locator('.hs-rec-item').nth(5).click();
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  await unfocus(page);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano G');
  await expect(page.locator('#hsRecNext')).toHaveCount(0);
  await expect(page.locator('#hsUpNext')).toContainText('conclude la sessione');
  await page.waitForTimeout(1200);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecNote')).toContainText('ultimo brano');
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('2 take salvate (F, G)');
  // Brano B con una take già scelta: la nuova si aggiunge, la scelta non cambia. Fine anticipata.
  await page.locator('.hs-rec-item').nth(1).click();
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('una take salvata (B)');
  const st = await studioState(page);
  expect(st.project.takes.filter(t => t.brano === B[1].id).length).toBe(2);
  expect(st.project.selectedTakes[B[1].id]).toBe(before);
  expect(st.project.takes.map(t => t.brano)).toEqual([B[1].id, B[5].id, B[6].id, B[1].id]);
  await expect(page.locator('.hs-take')).toHaveCount(2);
  expect(await streams(page)).toBe(0);
});

test('consecutiva: permesso negato, salvataggio non riuscito, microfono interrotto', async ({ page }) => {
  await setup(page);
  const B = await brani(page);
  // Permesso negato: nessuna registrazione, nessun flusso aperto.
  await page.evaluate(() => { window.__deny = true; });
  await page.locator('#hsRecBtn').click();
  await expect(page.locator('#hsRecStatus')).toContainText('non ha concesso il microfono');
  await expect(page.locator('#hsRecBtn')).toContainText('Registra di seguito');
  expect(await streams(page)).toBe(0);
  await page.evaluate(() => { window.__deny = false; });
  // La take del brano A non si salva: lo si dice, si offre il file, le altre si salvano.
  await page.evaluate(() => { window.__failAudioPut = true; });
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  await unfocus(page);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecSaved')).toContainText('⚠ A non salvato');
  await expect(page.locator('#hsRecSaved a[download]')).toHaveAttribute('href', /^blob:/);
  await page.waitForTimeout(1200);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#hsRecSaved')).toContainText('✓ B salvato');
  await page.waitForTimeout(1200);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('2 take salvate (B, C); non salvate: A');
  expect((await studioState(page)).project.takes.map(t => t.brano)).toEqual([B[1].id, B[2].id]);
  // Microfono interrotto a metà della sessione: ciò che è registrato resta.
  await page.locator('.hs-rec-item').nth(3).click();
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  await unfocus(page);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano E');
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.__src.dest.stream.getAudioTracks()[0].dispatchEvent(new Event('ended')));
  await expect(page.locator('#hsRecStatus')).toContainText('Il microfono si è interrotto');
  await expect(page.locator('#hsRecBtn')).toContainText('Registra di seguito');
  expect((await studioState(page)).project.takes.map(t => t.brano)).toEqual([B[1].id, B[2].id, B[3].id, B[4].id]);
  expect(await streams(page)).toBe(0);
});

for (const consecutive of [true, false]) {
  test(`${consecutive ? 'consecutiva' : 'take singola'}: si cambia documento registrando e la take non si salva: lo si vede, e la si può scaricare`, async ({ page }) => {
    await setup(page);
    if (!consecutive) await page.locator('#hsConsecutive').uncheck();
    await view(page, 'scrittura');
    await page.locator('#hswTitle').fill('La Cupolotta');
    await view(page, 'registrazione');
    await page.locator('#hsRecBtn').click();
    await page.waitForTimeout(1200);
    await readyForNext(page);
    await page.evaluate(() => { window.__failAudioPut = true; });
    await selectDocByTitle(page, 'Benvenuto');
    // La Registrazione di quel documento non si vede più: l'avviso non può restare lì.
    const ask = page.locator('#hsAsk');
    await expect(ask).toContainText('Registrazione non salvata');
    await expect(ask).toContainText('Cupolotta');
    await expect(ask).toContainText('Spazio esaurito (simulato)');
    await page.mouse.click(8, 300); // un clic fuori non la chiude: la voce si perderebbe
    await expect(ask).toBeVisible();
    const { name, buffer } = await download(page, () => page.locator('#hsAskOk').click());
    expect(name).toMatch(consecutive ? /^take-A-\d+\.wav$/ : /^take-\d+\.(webm|ogg|m4a|wav)$/);
    expect(buffer.length).toBeGreaterThan(2000);
    await expect(ask).toHaveCount(0);
    expect(await streams(page)).toBe(0);
    await selectDocByTitle(page, 'Cupolotta');
    expect((await studioState(page)).project.takes).toEqual([]);
  });
}

test('scorciatoie a take singola: brani, R, pausa, Esc, campi di testo, ascolto, disattivazione', async ({ page }) => {
  await controlledMic(page);
  await cupolotta(page);
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click();
  await unfocus(page);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano B');
  await page.keyboard.press('ArrowLeft');
  await expect(kicker(page)).toContainText('Brano A');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#hsRecNote')).toContainText('primo brano');
  // R due volte: una sola registrazione.
  await page.keyboard.press('r');
  await page.keyboard.press('r');
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await page.waitForTimeout(900);
  await page.keyboard.press('Space');
  await expect(page.locator('#hsPauseBtn')).toContainText('Riprendi');
  const frozen = await page.locator('#hsTimer').textContent();
  await page.waitForTimeout(800);
  await expect(page.locator('#hsTimer')).toHaveText(frozen);
  await page.keyboard.press('Escape');
  await expect(page.locator('#hsRecNote')).toContainText('La registrazione continua');
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight'); // a take singola → non cambia brano registrando
  await expect(page.locator('#hsRecNote')).toContainText('registrazione consecutiva');
  await expect(kicker(page)).toContainText('Brano A');
  await page.waitForTimeout(700);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('Take salvata');
  let st = await studioState(page);
  expect(st.project.takes.length).toBe(1);
  expect(st.project.takes[0].duration).toBeGreaterThan(1.2);
  expect(st.project.takes[0].duration).toBeLessThan(2.4); // la pausa (0,8 s) è esclusa
  // Nel nome della take i tasti sono del campo.
  await page.locator('.hs-take-name').click();
  await page.keyboard.type('Ripresa r 1');
  await expect(page.locator('.hs-take-name')).toHaveValue('Ripresa r 1');
  await expect(page.locator('#hsRecBtn')).toContainText('Registra');
  await expect(page.locator('#hsRecBtn')).not.toContainText('Ferma');
  // Spazio: ascolto dell'ultima take e pausa.
  await unfocus(page);
  await page.keyboard.press('Space');
  await expect(page.locator('#hsPlayLast')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');
  await expect(page.locator('#hsPlayLast')).toHaveAttribute('aria-pressed', 'false');
  // R di nuovo: nuova take, la precedente resta.
  await page.keyboard.press('r');
  await page.waitForTimeout(800);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('.hs-take')).toHaveCount(2);
  await expect(page.locator('#hsUseLast')).toBeVisible();
  await page.locator('#hsUseLast').click();
  st = await studioState(page);
  expect(st.project.selectedTakes[st.project.takes[0].brano]).toBe(st.project.takes[1].id);
  // Scorciatoie disattivate: R non registra, i tasti non compaiono accanto ai controlli.
  await page.locator('#hsKeysHelp summary').click();
  await page.locator('#hsKeysOn').uncheck();
  await expect(page.locator('#hsRecBtn .hs-kbd')).toHaveCount(0);
  await unfocus(page);
  await page.keyboard.press('r');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  await expect(page.locator('#hsRecBtn')).not.toContainText('Ferma');
  await expect(kicker(page)).toContainText('Brano A');
  await page.locator('#hsKeysOn').check();
  await expect(page.locator('#hsRecBtn .hs-kbd')).toHaveText('R');
  expect(await streams(page)).toBe(0);
});

test("consecutiva: cambiando documento la sessione si chiude e le take restano nel loro progetto; l'ambiente non cambia registrando", async ({ page }) => {
  await setup(page);
  const B = await brani(page);
  const docId = await page.evaluate(() => window.HSW.studioApi.state.project.docId);
  await page.locator('#hsRecBtn').click();
  await page.waitForTimeout(1200);
  await unfocus(page);
  await readyForNext(page);
  await page.keyboard.press('ArrowRight');
  await expect(kicker(page)).toContainText('Brano B');
  // Cambio di ambiente durante la registrazione: non avviene, la registrazione continua.
  await page.keyboard.press('Alt+3');
  await expect(page.locator('body')).toHaveAttribute('data-hs-studio-view', 'registrazione');
  await expect(page.locator('#hsRecBtn')).toContainText('Ferma e salva');
  await page.waitForTimeout(1000);
  // Nuovo documento: la registrazione si chiude e si salva nel progetto di prima.
  await page.locator('#hswBrand').click();
  await page.locator('#newDocSidebarBtn').click();
  await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.project && window.HSW.studioApi.state.project.docId)).not.toBe(docId);
  await expect.poll(() => page.evaluate(async id => {
    const st = await import(new URL('custom/studio/store.js', document.baseURI).href);
    const p = await st.getProject(id);
    return p ? p.takes.map(t => t.brano) : [];
  }, docId)).toEqual([B[0].id, B[1].id]);
  expect(await streams(page)).toBe(0);
  expect(await page.evaluate(() => window.HSW.saveStatus().state)).toBe('saved');
});

test('consecutiva al campione: una rampa numerata attraversa quattro take senza campioni persi, ripetuti o fuori ordine', async ({ page }) => {
  await page.addInitScript(() => { window.__ramp = true; });
  await setup(page);
  await unfocus(page);
  await page.keyboard.press('r');
  for (const letter of ['B', 'C', 'D']) {
    await page.waitForTimeout(1200);
    await readyForNext(page);
    await page.keyboard.press('ArrowRight');
    await expect(kicker(page)).toContainText('Brano ' + letter);
  }
  await page.waitForTimeout(1200);
  await page.keyboard.press('Shift+Space');
  await expect(page.locator('#hsRecStatus')).toContainText('4 take salvate');
  // Posizione di ogni campione nella rampa, letta dal WAV a 16 bit.
  const r = await page.evaluate(async () => {
    const st = await import(new URL('custom/studio/store.js', document.baseURI).href);
    const P = 1000, seqs = [];
    for (const t of window.HSW.studioApi.state.project.takes) {
      const raw = new DataView(await (await st.getAudio(t.audio)).blob.arrayBuffer());
      const n = (raw.byteLength - 44) / 2, k = new Int32Array(n);
      for (let i = 0; i < n; i++) { const v = raw.getInt16(44 + i * 2, true); k[i] = v === 0 ? -1 : Math.round((v / 32767 / 0.9 + 0.5) * P - 0.5); }
      seqs.push(k);
    }
    // Dentro le take e attraverso i confini: ogni campione segue il precedente di uno.
    const bad = { dentro: 0, confini: [], silenzio: 0 }, joins = [];
    let prev = null;
    seqs.forEach((k, ti) => {
      for (let i = 0; i < k.length; i++) {
        if (k[i] < 0) { bad.silenzio++; continue; }
        if (prev != null) {
          const step = (k[i] - prev + P) % P;
          if (i === 0) { joins.push(step); if (step !== 1) bad.confini.push([ti, step]); } else if (step !== 1) bad.dentro++;
        }
        prev = k[i];
      }
    });
    return { bad, joins, lengths: seqs.map(k => k.length) };
  });
  console.log('rampa: passi ai confini', r.joins.join(', '), '· campioni per take', r.lengths.join(', '));
  test.info().annotations.push({ type: 'rampa', description: JSON.stringify(r) });
  expect(r.joins).toEqual([1, 1, 1]);
  expect(r.bad).toEqual({ dentro: 0, confini: [], silenzio: 0 });
  expect(await streams(page)).toBe(0);
});
