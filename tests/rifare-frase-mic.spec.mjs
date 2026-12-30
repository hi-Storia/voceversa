// Rifare una frase di una take (30/12/2026), con un microfono finto in cui si «parla» quando lo dice il test. Ogni frase è una nota
// diversa: 300, 400, 500 e 600 Hz quelle della take di partenza, dai 900 Hz in su quelle rilette. Così si sente che cosa c'è nella
// take nuova, e dove. La scelta della frase, senza registrare: rifare-frase.spec.mjs; dove cadono le frasi in una voce vera:
// frasi.spec.mjs. Con un microfono vero, e con la voce di una persona, serve una persona.
import { test, expect } from '@playwright/test';
import { openApp, newDoc, download, selectDocByTitle, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, studioState, importReading, takeRow, takeItem, renameTake, exportMenu, retype } from './studio-helpers.mjs';
import { toneLevel, readWav } from './audio-fixtures.mjs';

test.describe.configure({ timeout: 60_000 });

const REC = '#hsRecBtn', KEEP = '#hsSentKeep', RETRY = '#hsSentRetry', PIAZZA = 'Una mattina in piazza';
const status = page => page.locator('#hsRecStatus');
const phrase = (page, n) => page.locator(`.hs-sc-s[data-s="${n - 1}"]`);
const takes = async page => (await studioState(page)).project.takes;
const inUse = async page => { const { project } = await studioState(page); return project.takes.findIndex(t => t.id === project.selectedTakes[project.takes[0].brano]) + 1; };
const recording = page => page.evaluate(() => { const S = window.HSW.studioApi.state; return !!(S.recorder || S.recStarting); });
const playing = page => page.evaluate(() => { const c = window.HSW.studioApi.state.takeAudio; return !!c && !!c.el.src && !c.el.paused && !c.el.ended; });

async function start(page, { another = false } = {}) {
  await page.addInitScript({ content: `window.__level = ${toneLevel}` });
  await page.addInitScript(() => {
    let ctx, out;
    navigator.mediaDevices.getUserMedia = async () => {
      await window.__hold; // finché c'è, il browser sta ancora chiedendo il permesso
      if (window.__deny) throw new DOMException('Permesso negato (simulato)', 'NotAllowedError');
      ctx = (await import(new URL('custom/studio/audio.js', document.baseURI).href)).audioContext();
      await ctx.resume();
      out = ctx.createMediaStreamDestination();
      return (window.__mic = out.stream);
    };
    window.__say = (hz, seconds, loud = 0.4) => new Promise(done => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.05;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(loud, t + 0.01); g.gain.setValueAtTime(loud, t + seconds - 0.01); g.gain.linearRampToValueAtTime(0, t + seconds);
      o.connect(g).connect(out);
      o.onended = () => done();
      o.start(t); o.stop(t + seconds);
    });
  });
  await openApp(page);
  await openDemo(page);
  if (another) { await newDoc(page); await selectDocByTitle(page, PIAZZA); }
  await view(page, 'registrazione');
  await importReading(page);
  await renameTake(takeRow(page, 'lettura'), ''); // il nome del file si toglie: è «Take 1», come una registrata qui
}
/** Tocca a chi legge: ciò che precede si è sentito, e il microfono registra. */
const myTurn = page => page.waitForFunction(() => { const r = window.HSW.studioApi.state.recorder; return !!r && !r.counting && r.elapsed() > 0.1; });
const tries = (page, n) => expect.poll(() => page.evaluate(() => (window.HSW.studioApi.state.retake || { tries: [] }).tries.length)).toBe(n);
/** Rilegge la frase scelta: aspetta il suo turno, «dice» una nota, ferma. */
async function read(page, hz, seconds = 1, { go = REC, loud } = {}) {
  const before = await page.evaluate(() => window.HSW.studioApi.state.retake.tries.length);
  await page.locator(go).click();
  await myTurn(page);
  await page.evaluate(a => window.__say(...a), [hz, seconds, loud]);
  await page.locator(REC).click();
  await tries(page, before + 1);
}
/** Le note di una take, in fila: [Hz, da, a, quanto forte], dalla registrazione salvata nel browser. */
const notes = (page, take) => page.evaluate(async id => {
  const [{ store }, A] = await Promise.all(['shared', 'audio'].map(m => import(new URL(`custom/studio/${m}.js`, document.baseURI).href)));
  const buffer = await A.audioContext().decodeAudioData(await (await store.getAudio(id)).blob.arrayBuffer()), x = buffer.getChannelData(0), rate = buffer.sampleRate;
  const out = [], step = 0.05;
  for (let t = 0; t + step <= buffer.duration; t += step) {
    const last = out[out.length - 1], [hz, loud] = [300, 400, 500, 600, 900, 1000, 1100].map(f => [f, window.__level(x, rate, f, t, t + step)]).find(f => f[1] > 0.05) || [];
    if (hz && last && last[0] === hz && t - last[2] < 0.02) { last[2] = t + step; last[3] = Math.max(last[3], loud); } else if (hz) out.push([hz, t, t + step, loud]);
  }
  return out;
}, take.audio);
const pitches = list => list.map(n => n[0]);
const dialog = page => page.locator('#hsDraftDlg');

test('si sente la fine della frase prima, si rilegge solo quella accesa, e la si risente al suo posto; tenendola nasce una take nuova', async ({ page }) => {
  await start(page);
  const [old] = await takes(page), was = await notes(page, old);
  expect(pitches(was)).toEqual([300, 400, 500, 600]);
  await phrase(page, 3).click();
  await page.locator(REC).click();
  // Prima si ascolta: la frase è rossa, il resto arretra, e al posto del tempo c'è quanto manca.
  await expect(page.locator('.hs-redoing')).toBeVisible();
  await expect(status(page)).toHaveText('Prima senti la fine della frase precedente, poi leggi la parte accesa.');
  await expect(page.locator('#hsTimer')).toHaveText(/^[1-3]$/);
  expect(await playing(page)).toBe(true);
  await myTurn(page);
  expect(await playing(page)).toBe(false); // finirebbe nella registrazione
  await expect(status(page)).toHaveText('Leggi la parte accesa, poi ferma.');
  await expect(page.locator(REC)).toContainText('Ferma e riascolta');
  await expect(phrase(page, 3)).toHaveClass(/hs-sc-picked/);
  await page.evaluate(() => window.__say(900, 1.6));
  await page.locator(REC).click();
  // Il risultato si sente da sé, con ciò che lo precede e ciò che lo segue.
  await expect(page.locator(KEEP)).toContainText('Tieni');
  await expect(page.locator('#hsTry1')).toBeChecked();
  await expect.poll(() => playing(page)).toBe(true);
  await expect(status(page)).toHaveText('Tenendola nasce la Take 2. La Take 1 resta com’è.');
  expect(await takes(page)).toHaveLength(1);
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText('La Take 2 è in uso. La Take 1 resta com’è.');
  const [base, made] = await takes(page), now = await notes(page, made);
  expect(await inUse(page)).toBe(2);
  expect(base).toEqual(old);
  expect(await notes(page, base)).toEqual(was);
  expect(pitches(now)).toEqual([300, 400, 900, 600]);
  // Le frasi prima sono dov'erano; la nuova comincia dove cominciava quella di prima; ciò che segue si sposta di quanto è più lunga.
  const [step] = made.redone, longer = step.now - step.was;
  expect(step).toEqual({ from: old.id, at: expect.closeTo(4.9, 1), was: expect.closeTo(6.1, 1), now: expect.closeTo(6.5, 1), sentences: [3, 3] });
  for (const k of [0, 1]) expect(Math.abs(now[k][1] - was[k][1]) + Math.abs(now[k][2] - was[k][2])).toBeLessThan(0.11);
  expect(Math.abs(now[2][1] - was[2][1])).toBeLessThan(0.11);
  expect(Math.abs(now[3][1] - was[3][1] - longer)).toBeLessThan(0.11);
  expect(made.duration).toBeCloseTo(old.duration + longer, 2);
  expect(made).toMatchObject({ source: 'file', name: '', textHash: old.textHash, brano: old.brano });
  // La pagina è tornata a tutto il brano, e la take dice da dove viene.
  await expect(page.locator('.hs-sc-picked')).toHaveCount(0);
  await expect(page.locator(REC)).toContainText('Registra');
  await takeItem(takeRow(page, 'Take 2'), 'Context');
  await expect(takeRow(page, 'Take 2').locator('.hs-menu-note')).toContainText('Da Take 1: frase 3 rifatta');
});

test('più prove si confrontano fra loro e con com’era; si tiene quella scelta, o si lascia tutto com’era', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await read(page, 900);
  await read(page, 1000, 1, { go: RETRY });
  await expect(page.locator('.hs-sent .hs-rec-opt')).toHaveText(['Com’era', 'Prova 1', '2']);
  await expect(page.locator('#hsTry2')).toBeChecked();
  // Scegliendone una la si sente subito, al suo posto.
  const hears = () => page.evaluate(() => { const c = window.HSW.studioApi.state.takeAudio; return c.el.src; });
  const second = await hears();
  await page.locator('#hsTry0').check();
  await expect(page.locator(KEEP)).toHaveText(/^Lascia com’era/);
  await expect(status(page)).toHaveText('La Take 1 resta com’era.');
  await expect.poll(() => playing(page)).toBe(true);
  expect(await hears()).not.toBe(second);
  await page.locator('#hsTry1').check();
  await expect(page.locator(KEEP)).toHaveText(/^Tieni/);
  await page.locator(KEEP).click();
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  expect(pitches(await notes(page, (await takes(page))[1]))).toEqual([300, 400, 900, 600]);
  // Rifare una frase di una take già rifatta: il passo si aggiunge a quello di prima.
  await phrase(page, 1).click();
  await read(page, 1100);
  await page.locator(KEEP).click();
  await expect(status(page)).toHaveText('La Take 3 è in uso. La Take 2 resta com’è.');
  const list = await takes(page);
  expect(pitches(await notes(page, list[2]))).toEqual([1100, 400, 900, 600]);
  expect(list[2].redone.map(r => [r.from, r.sentences])).toEqual([[list[1].id, [1, 1]], [list[0].id, [3, 3]]]);
  // Com'era: nessuna take in più.
  await phrase(page, 4).click();
  await read(page, 900);
  await page.locator('#hsTry0').check();
  await page.locator(KEEP).click();
  await expect(status(page)).toHaveText('La Take 3 resta com’era.');
  expect(await takes(page)).toHaveLength(3);
  expect(await inUse(page)).toBe(3);
  // Eliminando quella in uso torna quella da cui viene, non l'ultima.
  await takeRow(page, 'Take 2').locator('input[type=radio]').check();
  await expect.poll(() => inUse(page)).toBe(2);
  await (await takeItem(takeRow(page, 'Take 2'), 'Delete')).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(2);
  expect(await inUse(page)).toBe(1);
});

test('la prima frase e l’ultima: prima della prima non c’è nulla da sentire, e se c’è il conto alla rovescia è quello di sempre', async ({ page }) => {
  await start(page);
  await page.locator('#hsCountdown').check();
  await phrase(page, 1).click();
  await page.locator(REC).click();
  await expect(status(page)).toHaveText('Pronti…');
  expect(await playing(page)).toBe(false);
  await myTurn(page);
  await page.evaluate(() => window.__say(900, 0.9));
  await page.keyboard.press('Shift+Space');
  await tries(page, 1);
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  await page.locator('#hsCountdown').uncheck();
  await phrase(page, 4).click();
  await read(page, 1000, 0.8);
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 3 è in uso.');
  const list = await takes(page);
  expect(pitches(await notes(page, list[2]))).toEqual([900, 400, 500, 1000]);
  expect(list[2].analysis.lead).toBeCloseTo(list[0].analysis.lead, 1); // il silenzio prima e dopo resta quello
});

test('due frasi vicine si rileggono insieme, e una voce più piano prende il volume del resto', async ({ page }) => {
  await start(page);
  await page.locator('#hsConsecutive').check(); // riguarda i brani: una parte sola si rilegge da sé, e non si passa al brano dopo
  await phrase(page, 2).click();
  await phrase(page, 3).click({ modifiers: ['Shift'] });
  await expect(page.locator(REC)).toContainText('Rifai le frasi');
  await page.locator(REC).click();
  await myTurn(page);
  await expect(page.locator('#hsRecNext')).toHaveCount(0);
  await page.evaluate(() => window.__say(900, 1.5, 0.2));
  await page.locator(REC).click();
  await tries(page, 1);
  await expect(status(page)).toHaveText('Tenendole nasce la Take 2. La Take 1 resta com’è.');
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  const made = (await takes(page))[1], now = await notes(page, made);
  expect(pitches(now)).toEqual([300, 900, 600]);
  expect(made.redone[0].sentences).toEqual([2, 3]);
  expect(now[1][3] / now[0][3]).toBeGreaterThan(0.85);
  expect(now[1][3] / now[0][3]).toBeLessThan(1.15);
});

test('se non si sente nessuno lo si dice, e si può riprovare; annullando, o senza il permesso, la frase resta scelta', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await page.locator(REC).click();
  await expect(page.locator(REC)).toContainText('Annulla');
  await page.locator(REC).click();
  await expect(page.locator(REC)).toContainText('Rifai la frase');
  await expect(status(page)).toHaveText('Rileggi solo questa: il resto della Take 1 resta com’è.');
  expect(await playing(page)).toBe(false);
  expect(await page.evaluate(() => window.__mic.getTracks().every(t => t.readyState === 'ended'))).toBe(true);
  // Muto.
  await page.locator(REC).click();
  await myTurn(page);
  await page.waitForTimeout(600);
  await page.locator(REC).click();
  await expect(status(page)).toHaveText('Non si è sentita la voce: riprova.');
  await expect(page.locator(REC)).toContainText('Rifai la frase');
  await expect(phrase(page, 3)).toHaveClass(/hs-sc-picked/);
  // Senza permesso.
  await page.evaluate(() => { window.__deny = true; });
  await page.locator(REC).click();
  await expect(status(page)).toContainText('microfono');
  await expect(page.locator(REC)).toContainText('Rifai la frase');
  await page.evaluate(() => { window.__deny = false; });
  await read(page, 900);
  // Con una prova già fatta, un'altra muta non la toglie.
  await page.locator(RETRY).click();
  await myTurn(page);
  await page.waitForTimeout(400);
  await page.locator(REC).click();
  await expect(status(page)).toHaveText('Non si è sentita la voce: riprova.');
  await expect(page.locator('#hsTry1')).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 2 è in uso.');
});

test('con la sola tastiera: F, le frecce, R, Maiusc+Spazio, Invio', async ({ page }) => {
  await start(page);
  await page.keyboard.press('f');
  await expect(phrase(page, 1)).toHaveClass(/hs-sc-picked/);
  for (const n of [2, 3]) { await page.keyboard.press('ArrowDown'); await expect(phrase(page, n)).toHaveClass(/hs-sc-picked/); }
  await page.keyboard.press('r');
  await myTurn(page);
  await page.keyboard.press('ArrowRight'); // brani di seguito: non qui
  await page.keyboard.press('r');
  await expect(page.locator('#hsRecNote')).not.toHaveText('');
  await page.evaluate(() => window.__say(900, 0.8));
  await page.keyboard.press('Shift+Space');
  await tries(page, 1);
  await page.keyboard.press('Escape'); // c'è da decidere: non si perde nulla
  await expect(page.locator('#hsRecNote')).toHaveText('Prima scegli se tenere la frase rifatta.');
  await tries(page, 1);
  await page.keyboard.press('r');
  await myTurn(page);
  await page.evaluate(() => window.__say(1000, 0.8));
  await page.keyboard.press('Shift+Space');
  await tries(page, 2);
  // Dalle prove con le frecce, come fra i pulsanti di una radio; Spazio la fa risentire, Invio la tiene.
  await page.locator('#hsTry2').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#hsTry1')).toBeChecked();
  await expect(page.locator('#hsTry1')).toBeFocused();
  await expect.poll(() => playing(page)).toBe(true);
  await page.keyboard.press('Space');
  await expect.poll(() => playing(page)).toBe(false);
  await page.keyboard.press('Space');
  await expect.poll(() => playing(page)).toBe(true);
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  expect(pitches(await notes(page, (await takes(page))[1]))).toEqual([300, 400, 900, 600]);
});

test('cambiata una frase del testo, si rilegge solo quella: la take nuova dice il testo di adesso', async ({ page }) => {
  await start(page);
  await view(page, 'scrittura');
  await retype(page, 'Mia nonna diceva', 'a quell\'ora', 'Mio nonno rideva, e');
  await view(page, 'registrazione');
  await expect(takeRow(page, 'Take 1')).toContainText('Testo cambiato dopo');
  await phrase(page, 3).click();
  await read(page, 900);
  await page.keyboard.press('Enter');
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  await expect(takeRow(page, 'Take 1')).toContainText('Testo cambiato dopo');
  await expect(takeRow(page, 'Take 2')).not.toContainText('Testo cambiato dopo');
  const { project, brani } = await studioState(page);
  expect(project.takes[1]).toMatchObject({ textHash: brani[0].hash, textSnapshot: brani[0].text });
  expect(pitches(await notes(page, project.takes[1]))).toEqual([300, 400, 900, 600]);
});

test('il secondo clic di un doppio clic non è per il comando che intanto è arrivato lì sotto', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await page.locator(REC).dblclick(); // comincia, e non si annulla
  await myTurn(page);
  await page.evaluate(() => window.__say(900, 1));
  await page.locator(REC).click();
  await tries(page, 1);
  // Che cosa c'è adesso lì sotto dipende dalla finestra, e da quanto è alta la barra: «Tieni», «Riprova», o il menu del microfono.
  for (const command of [KEEP, RETRY, '#hsDevRow summary']) {
    const box = await page.locator(command).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
  }
  await expect(page.locator(KEEP)).toBeEnabled();
  await expect(page.locator('#hsDevRow details[open]')).toHaveCount(0);
  expect(await recording(page)).toBe(false);
  expect(await takes(page)).toHaveLength(1);
  // Fermando in fretta due volte non se ne comincia un'altra.
  await page.locator(RETRY).click();
  await myTurn(page);
  await page.evaluate(() => window.__say(1000, 1));
  await page.locator(REC).dblclick();
  await tries(page, 2);
  expect(await recording(page)).toBe(false);
  // Lasciando com'era, lì sotto torna «Registra».
  await page.locator('#hsTry0').check();
  await page.locator(KEEP).dblclick();
  await expect(page.locator(REC)).toContainText('Registra');
  expect(await recording(page)).toBe(false);
});

test('lasciata la frase mentre il browser chiede il permesso, non si registra nulla', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { window.__hold = new Promise(done => { window.__allow = done; }); });
  await phrase(page, 3).click();
  await page.locator(REC).click();
  await expect.poll(() => recording(page)).toBe(true);
  await page.locator('#hsSentBack').click();
  await page.evaluate(() => window.__allow());
  await expect.poll(() => recording(page)).toBe(false);
  expect(await page.evaluate(() => window.__mic.getTracks().every(t => t.readyState === 'ended'))).toBe(true);
  await expect(page.locator(REC)).toContainText('Registra');
});

test('finché non si decide la barra in basso lo dice, e chiudendo la pagina si avvisa', async ({ page }) => {
  await start(page);
  const saved = state => expect(page.locator('#saveStatus')).toHaveAttribute('data-state', state);
  await phrase(page, 3).click();
  await saved('saved');
  await read(page, 900);
  await saved('dirty');
  const asked = page.waitForEvent('dialog');
  await page.close({ runBeforeUnload: true });
  const leaving = await asked;
  expect(leaving.type()).toBe('beforeunload');
  await leaving.dismiss(); // si resta, e la prova è ancora lì
  await page.locator(KEEP).click();
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  await saved('saved');
  page.on('dialog', d => d.dismiss()); // se il browser chiedesse, la pagina non si chiuderebbe
  const closed = page.waitForEvent('close', { timeout: 10_000 });
  await page.close({ runBeforeUnload: true });
  await closed;
});

test('se il documento cambia senza che si possa chiedere, l’ultima prova diventa una take; quella in uso resta', async ({ page }) => {
  await recordNotices(page);
  await start(page);
  const away = async (title, n) => {
    await page.evaluate(t => { window.HSW.core.addDocument(t, '<p>Un altro testo.</p>'); }, title);
    await expect.poll(async () => (await notices(page)).filter(x => x.includes('La frase rifatta è stata salvata in una take nuova, nel suo progetto. Quella in uso non cambia.')).length).toBe(n);
    await selectDocByTitle(page, PIAZZA);
    await view(page, 'registrazione');
    await page.locator('.hs-rec-item').first().click();
  };
  await phrase(page, 3).click();
  await read(page, 900);
  await away('Altro', 1);
  // Anche mentre la si sta leggendo.
  await phrase(page, 3).click();
  await page.locator(REC).click();
  await myTurn(page);
  await page.evaluate(() => window.__say(1000, 1));
  await away('Un altro ancora', 2);
  const list = await takes(page);
  expect(list).toHaveLength(3);
  expect(await inUse(page)).toBe(1);
  expect(pitches(await notes(page, list[1]))).toEqual([300, 400, 900, 600]);
  expect(pitches(await notes(page, list[2]))).toEqual([300, 400, 1000, 600]);
});

test('andandosene con una frase riletta si chiede: si resta, si salva, o si scarta', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await read(page, 900);
  // Un altro brano: prima si decide qui.
  await page.locator('.hs-rec-item').nth(1).click();
  await expect(page.locator('#hsRecNote')).toHaveText('Prima scegli se tenere la frase rifatta.');
  await expect(page.locator(KEEP)).toBeVisible();
  await page.locator('#hsNav [data-view=montaggio]').click();
  await expect(dialog(page)).toContainText('La frase 3 del brano A, rifatta, non è ancora salvata. Prima di passare a Montaggio, vuoi salvare una take nuova o scartare ciò che hai riletto?');
  await page.locator('#hsDraftCancel').click();
  await expect(page.locator(KEEP)).toBeVisible();
  // La scheda dove si è già non è un andarsene.
  await page.locator('#hsNav [data-view=registrazione]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(KEEP)).toBeVisible();
  await page.locator('#hsNav [data-view=montaggio]').click();
  await page.locator('#hsDraftSave').click();
  await expect(page.locator('#hsNav [data-view=montaggio]')).toHaveClass(/active/);
  expect(await inUse(page)).toBe(2);
  expect(pitches(await notes(page, (await takes(page))[1]))).toEqual([300, 400, 900, 600]);
  await view(page, 'registrazione');
  await phrase(page, 2).click();
  await read(page, 1000);
  await page.locator('#hsNav [data-view=scrittura]').click();
  await page.locator('#hsDraftDiscard').click();
  await expect(page.locator('#hsNav [data-view=scrittura]')).toHaveClass(/active/);
  expect(await takes(page)).toHaveLength(2);
  await view(page, 'registrazione');
  await expect(page.locator('.hs-sc-picked')).toHaveCount(0);
});

test('se nel browser non c’è più spazio la frase riletta non si perde: la si può scaricare, e riprovare', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (window.__full && this.name === 'audio') { Object.defineProperty(this.transaction, 'error', { value: new DOMException('', 'QuotaExceededError') }); this.transaction.abort(); }
      return request;
    };
    window.__full = true;
  });
  await phrase(page, 3).click();
  await read(page, 900);
  await page.locator(KEEP).click();
  const ask = page.locator('#hsAsk');
  await expect(ask).toContainText('La take NON è stata salvata');
  const file = await download(page, () => page.locator('#hsAskOk').click());
  const wav = readWav(file.buffer);
  expect(toneLevel(wav.left, wav.rate, 900, 5.1, 5.6)).toBeCloseTo(0.4, 1);
  expect(toneLevel(wav.left, wav.rate, 400, 2, 4)).toBeCloseTo(0.4, 1);
  expect(await takes(page)).toHaveLength(1);
  expect(await inUse(page)).toBe(1);
  await expect(page.locator(KEEP)).toBeEnabled();
  await page.evaluate(() => { window.__full = false; });
  await page.locator(KEEP).click();
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  expect(pitches(await notes(page, (await takes(page))[1]))).toEqual([300, 400, 900, 600]);
});

test('mentre la si rilegge si cambia documento: ci si ferma, e si chiede; ciò che si è letto finisce nel suo', async ({ page }) => {
  await recordNotices(page);
  await start(page, { another: true });
  await phrase(page, 3).click();
  await page.locator(REC).click();
  await myTurn(page);
  await page.evaluate(() => window.__say(900, 1));
  await page.locator('#hswDocSel').click();
  await page.locator('#hswDocMenu [data-doc]').filter({ hasNotText: PIAZZA }).first().click();
  await expect(dialog(page)).toContainText('La frase 3 del brano A, rifatta, non è ancora salvata');
  await page.locator('#hsDraftSave').click();
  await expect(page.locator('#hswTitle')).not.toHaveValue(/piazza/);
  await selectDocByTitle(page, PIAZZA);
  expect(await inUse(page)).toBe(2);
  expect(pitches(await notes(page, (await takes(page))[1]))).toEqual([300, 400, 900, 600]);
  expect((await notices(page)).filter(n => /^error/.test(n))).toEqual([]);
});

test('esportando il progetto con una frase riletta si chiede; il file ha la take nuova, con la sua origine', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await read(page, 900);
  await exportMenu(page, 'project');
  await expect(dialog(page)).toContainText('non è ancora salvata. Prima di esportare');
  const file = await download(page, () => page.locator('#hsDraftSave').click());
  expect(file.name).toMatch(/\.vove$/);
  const before = await takes(page);
  await page.locator('#hswOpenFile').setInputFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
  await expect(page.locator('#hswTitle')).toHaveValue(/piazza/);
  await expect.poll(async () => (await takes(page)).length).toBe(2);
  const [a, b] = await takes(page);
  expect(b.redone).toEqual([{ ...before[1].redone[0], from: a.id }]);
  expect(pitches(await notes(page, b))).toEqual([300, 400, 900, 600]);
});

test('la take di partenza si può eliminare anche con una prova in sospeso; quella nuova ricorda che cosa è cambiato', async ({ page }) => {
  await start(page);
  await phrase(page, 3).click();
  await read(page, 900);
  await (await takeItem(takeRow(page, 'Take 1'), 'Delete')).click();
  await page.locator('#confirmOk').click();
  await expect(page.locator('.hs-take')).toHaveCount(0);
  await expect(page.locator(KEEP)).toBeVisible();
  await page.locator(KEEP).click();
  await expect(status(page)).toHaveText('La Take 1 è in uso.');
  const list = await takes(page);
  expect(list).toHaveLength(1);
  expect(pitches(await notes(page, list[0]))).toEqual([300, 400, 900, 600]);
  await takeItem(takeRow(page, 'Take 1'), 'Context');
  await expect(takeRow(page, 'Take 1').locator('.hs-menu-note')).toContainText('frase 3 rifatta');
});

test('gli effetti messi sulla voce restano dov’erano: ciò che segue la frase rifatta si sposta con lei', async ({ page }) => {
  await start(page);
  const [old] = await takes(page);
  // Il volume nel tempo, i tagli ai bordi: come se li si fosse disegnati nel Montaggio.
  await page.evaluate(({ brano, id, audio }) => {
    window.HSW.studioApi.state.project.edits['v-' + brano] = { take: id, trimIn: 0.2, trimOut: 0.3, env: { src: 'audio:' + audio, points: [{ t: 0.5, g: 1 }, { t: 2, g: 0.5 }, { t: 7, g: 1 }] } };
  }, { brano: old.brano, id: old.id, audio: old.audio });
  await phrase(page, 3).click();
  await read(page, 900, 1.6);
  await page.locator(KEEP).click();
  await expect(status(page)).toContainText('La Take 2 è in uso.');
  const { project } = await studioState(page), made = project.takes[1], [{ was, now }] = made.redone, edit = project.edits['v-' + old.brano];
  expect(edit).toMatchObject({ take: made.id, trimIn: 0.2 });
  expect(edit.trimOut).toBeCloseTo(0.3, 3);
  expect(edit.env.points.map(p => p.t)).toEqual([0.5, 2, expect.closeTo(7 + now - was, 2)]);
  // Tornando alla take di prima tornano com'erano.
  await takeRow(page, 'Take 1').locator('input[type=radio]').check();
  const back = (await studioState(page)).project.edits['v-' + old.brano];
  expect(back).toMatchObject({ take: old.id, trimIn: 0.2, trimOut: 0.3 });
  expect(back.env).toEqual({ src: 'audio:' + old.audio, points: [{ t: 0.5, g: 1 }, { t: 2, g: 0.5 }, { t: 7, g: 1 }] });
});
