// Microfono e ascolto nella barra di Registrazione (30/12/2026): quali sono, sceglierli, provarli, e che cosa si legge quando
// una cuffia si stacca o si ricollega. I dispositivi qui sono finti, con i nomi che danno Windows e Chrome (il predefinito con
// una parola davanti, un codice dopo i nomi USB); si collegano e si staccano quando lo dice il test. Il suono del microfono è
// quello sintetico di Chromium. Che cosa si sente davvero da un'uscita, e come cambia la voce con una cuffia Bluetooth, qui non si
// può provare: serve una persona. Una prova usa anche le uscite simulate da Chromium, senza finzioni di mezzo.
import { test, expect } from '@playwright/test';
import { openApp, projectLoaded, recordNotices, notices } from './helpers.mjs';
import { openDemo, view, studioState, importVoice, idbCount } from './studio-helpers.mjs';
import { faint, theme } from './contrasto.mjs';

const device = (kind, id, group, label) => ({ kind, deviceId: id, groupId: group, label });
const HEADSET = [device('audioinput', 'cuffie-mic', 'cuffie', 'Cuffia auricolare (JBL Tune 520BT)'), device('audiooutput', 'cuffie-out', 'cuffie', 'Cuffie (JBL Tune 520BT)')];
const LAPTOP = [device('audioinput', 'pc-mic', 'pc', 'Microfono (Realtek Audio)'), device('audiooutput', 'pc-out', 'pc', 'Altoparlanti (Realtek Audio)')];
const USB = [device('audioinput', 'usb-mic', 'usb', 'Microfono (Samson Q2U) (17a0:0310)')];
/** L'elenco come lo dà Chrome: di ogni tipo prima il predefinito, che è quello del primo gruppo. */
const plugged = (...groups) => ['audioinput', 'audiooutput'].flatMap(kind => {
  const all = groups.flat().filter(d => d.kind === kind);
  return all.length ? [{ ...all[0], deviceId: 'default', label: 'Predefinito - ' + all[0].label }, ...all] : [];
});
const MIC = '#hsMicMenu', OUT = '#hsOutMenu', TRY = '#hsTryVoice', NEWS = '#hsDevNews';

/** I dispositivi finti, da prima che la pagina parta. window.__audio: che cosa è aperto, e dove si è mandato il suono. */
const fake = (page, devices, options = {}) => page.addInitScript(({ devices, named = true }) => {
  const md = navigator.mediaDevices, open = md.getUserMedia.bind(md), live = [];
  const audio = window.__audio = { list: devices, named, denied: false, mute: false, wait: null, sent: [], opened: () => live.filter(x => x.track.readyState === 'live').map(x => x.id) };
  audio.plug = list => {
    audio.list = list;
    for (const x of live) if (x.track.readyState === 'live' && !list.some(d => d.kind === 'audioinput' && d.label.endsWith(x.name))) { x.track.stop(); x.track.dispatchEvent(new Event('ended')); }
    md.dispatchEvent(new Event('devicechange'));
  };
  // Prima del permesso il browser dice solo che un microfono c'è, senza nome.
  md.enumerateDevices = async () => (audio.named ? audio.list : audio.list.filter((d, i, all) => all.findIndex(x => x.kind === d.kind) === i).map(d => ({ ...d, deviceId: '', groupId: '', label: '' })));
  md.getUserMedia = async ({ audio: { deviceId, ...rest } }) => {
    if (audio.wait) await audio.wait;
    if (audio.denied) throw new DOMException('Permission denied', 'NotAllowedError');
    const mics = audio.list.filter(d => d.kind === 'audioinput'), d = deviceId ? mics.find(x => x.deviceId === deviceId.exact) : mics[0];
    if (!d) throw new DOMException('', deviceId ? 'OverconstrainedError' : 'NotFoundError');
    audio.named = true;
    const stream = await open({ audio: rest }), track = stream.getAudioTracks()[0];
    Object.defineProperty(track, 'label', { value: d.label });
    track.enabled = !audio.mute;
    live.push({ id: d.deviceId, name: d.label.replace('Predefinito - ', ''), track });
    return stream;
  };
  for (const [what, proto] of [['contesto', AudioContext.prototype], ['elemento', HTMLMediaElement.prototype]]) proto.setSinkId = async function (id) {
    await new Promise(go => setTimeout(go, 20)); // un cambio di uscita non è immediato
    if (id && !audio.list.some(d => d.kind === 'audiooutput' && d.deviceId === id)) throw new DOMException('', 'NotFoundError');
    this.__out = id;
    audio.sent.push(`${what} ${id || 'computer'}`);
  };
  const { play } = HTMLMediaElement.prototype;
  HTMLMediaElement.prototype.play = function () { audio.sent.push(`suona da ${this.__out || 'computer'}`); return play.call(this); };
}, { devices, ...options });

async function start(page, devices = plugged(HEADSET, LAPTOP), options = {}) {
  await recordNotices(page);
  await fake(page, devices, options);
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
}
const plug = (page, ...groups) => page.evaluate(list => window.__audio.plug(list), plugged(...groups));
const opened = page => page.evaluate(() => window.__audio.opened());
/** Dove si è mandato il suono, in ordine, da quando si è detto di dimenticare. */
const sent = page => page.evaluate(() => window.__audio.sent);
const forget = page => page.evaluate(() => { window.__audio.sent = []; });
/** L'ultima uscita data al 'contesto' (la composizione) o a un 'elemento' (i lettori), o da dove 'suona' l'ultimo che è partito. */
const last = async (page, what) => (await sent(page)).filter(x => x.startsWith(what)).at(-1);
const streams = page => page.evaluate(() => window.HSW.studioApi.activeStreams());
const names = (page, mic, out) => Promise.all([expect(page.locator(MIC + ' b')).toHaveText(mic), expect(page.locator(OUT + ' b')).toHaveText(out)]);
const open = (page, menu) => page.locator(menu + ' > summary').click();
const AUTO = /^Segui il computer/, LOST = /^Microfono scelto in precedenza \(non trovato\)/;
const option = (page, name) => page.getByRole('radio', { name, exact: true }); // il nome intero: «Segui il computer» dice anche quale usa ora
const choose = (page, name) => option(page, name).check();
const status = page => page.locator('#hsRecStatus');
const inRecording = page => page.evaluate(() => document.body.dataset.hsStudioView);

test('si legge con che cosa si registra e da dove ci si riascolta: a riposo, in Concentrazione, registrando', async ({ page }) => {
  await start(page, plugged(HEADSET, LAPTOP, USB));
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
  expect(await opened(page)).toEqual([]); // per leggere i nomi il microfono non si apre
  await page.locator('#hsFocusBtn').click();
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
  await open(page, MIC);
  await choose(page, 'Microfono (Samson Q2U)'); // il codice che Windows aggiunge ai nomi USB non si mostra
  await page.keyboard.press('Escape');
  await page.locator('#hsRecBtn').click();
  await expect(status(page)).toContainText('in corso');
  await names(page, 'Microfono (Samson Q2U)', 'Cuffie (JBL Tune 520BT)');
  await expect(page.locator(MIC + ' summary, ' + OUT + ' summary, ' + TRY)).toHaveCount(0); // registrando si leggono, non si cambiano
  await page.waitForTimeout(700);
  await page.locator('#hsRecBtn').click();
  await expect(status(page)).toContainText('Take salvata');
  // I nomi si mostrano soltanto: nel progetto non ci sono, e nelle preferenze c'è l'identificativo.
  expect(JSON.stringify((await studioState(page)).project)).not.toMatch(/Samson|JBL|usb-mic/);
  const prefs = await page.evaluate(() => localStorage.getItem('hs-studio-rec'));
  expect(JSON.parse(prefs).mic.deviceId).toBe('usb-mic');
  expect(prefs).not.toMatch(/Samson|JBL/);
});

test('dove c’è poco posto resta il nome: la parola «Microfono», che il segno dice già, gli lascia il suo', async ({ page }) => {
  await start(page, plugged(LAPTOP));
  await page.setViewportSize({ width: 1366, height: 768 });
  /** Di ognuno: se si legge la parola, e quanta parte del nome. */
  const read = () => page.evaluate(ids => ids.map(id => {
    const d = document.querySelector(id), [all, word, name] = ['.hs-dev-name', '.hs-dev-kind', 'b'].map(s => d.querySelector(s)), end = all.getBoundingClientRect().bottom;
    return { word: word.getBoundingClientRect().top < end, name: name.getBoundingClientRect().top < end ? name.clientWidth / name.scrollWidth : 0 };
  }), [MIC, OUT]);
  const whole = [{ word: true, name: 1 }, { word: true, name: 1 }];
  await expect.poll(read).toEqual(whole);
  await page.locator('#hsDiaryBtn').click(); // il Diario accanto: la barra si stringe
  await expect.poll(async () => (await read()).some(d => d.word)).toBe(false);
  for (const d of await read()) expect(d.name).toBeGreaterThan(0.85);
  await expect(page.locator(MIC + ' > summary')).toHaveAccessibleName(/^Microfono/);
  await page.locator('#hsDiaryBtn').click();
  await expect.poll(read).toEqual(whole);
});

test('elenco dei microfoni: sente solo quello scelto, finché è aperto; Esc lo chiude e non lascia la Registrazione', async ({ page }) => {
  await start(page);
  await page.locator(MIC + ' > summary').focus();
  await page.keyboard.press('Enter');
  await expect(option(page, AUTO)).toBeChecked();
  await expect(page.locator(MIC)).toContainText('Ora è Cuffia auricolare (JBL Tune 520BT)');
  await expect.poll(() => opened(page)).toEqual(['default']);
  await expect(page.locator('#hsHearText')).toHaveText('Ti sento');
  // Con le frecce, come in ogni elenco: si apre l'uno e si chiude l'altro.
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  await expect(option(page, 'Microfono (Realtek Audio)')).toBeChecked();
  await expect(option(page, 'Microfono (Realtek Audio)')).toBeFocused();
  await expect.poll(() => opened(page)).toEqual(['pc-mic']);
  // Con l'elenco aperto R non registra e → non cambia brano, nemmeno se si è cliccato su un suo punto vuoto.
  await page.locator('#hsMicMenuTitle').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('r');
  await page.waitForTimeout(300);
  await expect(page.locator('#hsRecWhere')).toContainText('1/3');
  await expect(page.locator('#hsRecBtn')).not.toContainText('Ferma');
  expect(await opened(page)).toEqual(['pc-mic']);
  await page.keyboard.press('Escape');
  await expect(page.locator(MIC)).not.toHaveAttribute('open');
  await expect(page.locator(MIC + ' > summary')).toBeFocused();
  expect(await inRecording(page)).toBe('registrazione');
  expect(await opened(page)).toEqual([]);
  await expect(page.locator('#hsLevelMsg')).toHaveText('');
  // Anche con le scorciatoie spente; e lo chiude anche un clic fuori.
  await page.evaluate(() => localStorage.setItem('hs-studio-rec', JSON.stringify({ keys: false })));
  for (const close of [() => page.keyboard.press('Escape'), () => page.locator('.hs-reading .hsw-kicker').click()]) {
    await open(page, MIC);
    await expect.poll(() => opened(page)).toEqual(['default']);
    await close();
    await expect(page.locator(MIC)).not.toHaveAttribute('open');
    await expect.poll(() => opened(page)).toEqual([]);
    expect(await inRecording(page)).toBe('registrazione');
  }
});

test('un clic su un nome mentre l’elenco si aggiorna non va perso', async ({ page }) => {
  await start(page);
  await open(page, MIC);
  await expect(page.locator('#hsHearText')).toHaveText('Ti sento');
  const box = await option(page, 'Microfono (Realtek Audio)').boundingBox();
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await plug(page, HEADSET, LAPTOP, USB); // intanto si collega un altro microfono
  await page.waitForTimeout(150);
  await page.mouse.up();
  await expect(option(page, 'Microfono (Realtek Audio)')).toBeChecked();
  await expect(option(page, 'Microfono (Samson Q2U)')).toBeVisible();
  await expect.poll(() => opened(page)).toEqual(['pc-mic']);
});

test('uscita scelta: vale per take, composizione e suoni, e riaprendo la pagina resta', async ({ page }) => {
  await start(page);
  await importVoice(page, 0, 440, 1.5);
  await open(page, OUT);
  await choose(page, 'Altoparlanti (Realtek Audio)');
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Altoparlanti (Realtek Audio)');
  await page.keyboard.press('Escape');
  await forget(page);
  await page.locator('#hsPlayLast').click();
  await expect.poll(() => last(page, 'suona')).toBe('suona da pc-out');
  await page.reload();
  await projectLoaded(page);
  await view(page, 'montaggio'); // senza passare dalla Registrazione
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => sent(page)).toContain('contesto pc-out');
  await page.locator('#hsPlayBtn').click();
  // «Segui il computer» torna a quella del computer, anche per ciò che è già pronto a suonare.
  await view(page, 'registrazione');
  await page.locator('.hs-rec-item').first().click(); // il brano che ha una take, con il suo lettore
  await page.locator('.hs-take-play').click(); // il lettore c'è finché si ascolta
  await expect.poll(() => last(page, 'suona')).toBe('suona da pc-out');
  await forget(page);
  await open(page, OUT);
  await choose(page, AUTO);
  for (const what of ['contesto', 'elemento']) await expect.poll(() => last(page, what)).toBe(what + ' computer');
});

test('uscite cambiate in fretta con le frecce: il suono va dove dice l’elenco', async ({ page }) => {
  await start(page);
  await importVoice(page, 0, 440, 1.5);
  await view(page, 'montaggio'); await page.locator('#hsPlayBtn').click(); await page.locator('#hsPlayBtn').click(); // il contesto audio c'è
  await view(page, 'registrazione');
  await open(page, OUT);
  await page.evaluate(() => { // tre scelte prima che la prima abbia effetto
    for (const id of ['hsOutMenu-cuffie-out', 'hsOutMenu-pc-out', 'hsOutMenu-auto']) document.getElementById(id).click();
  });
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
  await expect.poll(() => last(page, 'contesto')).toBe('contesto computer'); // l'ultima richiesta, e dopo non ce ne sono altre
  await page.waitForTimeout(200);
  expect(await last(page, 'contesto')).toBe('contesto computer');
});

test('«Prova voce»: ci si riascolta dall’uscita scelta, si cambia ciò che non va, e non resta nulla', async ({ page }) => {
  test.setTimeout(75_000);
  await start(page);
  const before = await idbCount(page);
  await page.locator(TRY).focus();
  await page.keyboard.press('Enter');
  await expect(status(page)).toHaveText(/^Parla adesso: [1-4]…$/);
  await expect(page.locator(TRY)).toHaveText('Interrompi');
  await expect.poll(() => page.locator('#hsMeter').evaluate(n => parseFloat(n.style.width) || 0), { intervals: [70] }).toBeGreaterThan(0); // il microfono finto suona a colpi di un secondo
  await expect(status(page)).toHaveText('Ora ti riascolti da Cuffie (JBL Tune 520BT)…', { timeout: 9_000 });
  expect(await streams(page)).toBe(0); // il microfono si chiude prima di riascoltarsi
  await expect(status(page)).toHaveText('Si sente bene?', { timeout: 9_000 });
  await expect(page.locator('#hsTestYes')).toBeFocused();
  // Non si sente: le uscite. Sceglierne un'altra fa risentire la stessa prova da lì.
  await forget(page);
  await page.locator('#hsTestNo').click();
  await expect(page.locator(OUT)).toHaveAttribute('open');
  await expect(status(page)).toContainText('Controlla il volume del computer');
  await choose(page, 'Altoparlanti (Realtek Audio)');
  await expect(status(page)).toHaveText('Ora ti riascolti da Altoparlanti (Realtek Audio)…');
  await expect.poll(() => last(page, 'suona')).toBe('suona da pc-out');
  await expect(status(page)).toHaveText('Si sente bene?', { timeout: 9_000 });
  await page.locator('#hsTestYes').click();
  await expect(status(page)).toHaveText('Tutto a posto: puoi registrare.');
  await expect(page.locator(TRY)).toHaveText('Prova voce');
  await expect(page.locator('#hsDevAsk')).toHaveText('');
  // Un microfono che non dà suono: non c'è niente da riascoltare, si cambia.
  await page.evaluate(() => { window.__audio.mute = true; });
  await page.locator(TRY).click();
  await expect(status(page)).toContainText('non è arrivato nessun suono', { timeout: 9_000 });
  await page.evaluate(() => { window.__audio.mute = false; });
  await page.locator('#hsTestMic').click();
  await expect(page.locator(MIC)).toHaveAttribute('open');
  await expect.poll(() => opened(page)).toEqual(['default']);
  await page.keyboard.press('Escape');
  // Ciò che si è detto non è una take, e non è nel browser.
  expect((await studioState(page)).project.takes).toHaveLength(0);
  expect(await idbCount(page)).toEqual(before);
});

test('la prova si interrompe: con il suo pulsante, con Esc, registrando, cambiando ambiente o staccando il microfono', async ({ page }) => {
  await start(page);
  const talking = async () => { await page.locator(TRY).click(); await expect(status(page)).toContainText('Parla adesso'); expect(await streams(page)).toBe(1); };
  const over = async () => { await expect.poll(() => streams(page)).toBe(0); await expect(page.locator('#hsRecConsole')).not.toHaveClass(/testing/); };
  await talking();
  await page.locator(TRY).click();
  await over();
  await expect(status(page)).toHaveText('');
  await talking();
  await page.keyboard.press('Escape');
  await over();
  expect(await inRecording(page)).toBe('registrazione');
  await talking();
  await plug(page, LAPTOP);
  await over();
  await expect(status(page)).toHaveText('Il microfono si è staccato: la prova si è fermata.');
  await talking();
  await view(page, 'montaggio');
  await over();
  await view(page, 'registrazione');
  await expect(status(page)).toHaveText('');
  await talking();
  await page.locator('#hsRecBtn').click();
  await expect(status(page)).toContainText('in corso');
  expect(await streams(page)).toBe(1); // solo quello della registrazione
  await page.waitForTimeout(700);
  await page.locator('#hsRecBtn').click();
  await expect(status(page)).toContainText('Take salvata');
  expect((await studioState(page)).project.takes).toHaveLength(1);
});

test('cuffie staccate e ricollegate: si legge che cosa è cambiato, e ciò che si è scelto resta', async ({ page }) => {
  await start(page);
  await expect(page.locator(NEWS)).toHaveText(''); // aprendo la pagina non c'è nulla di nuovo
  await plug(page, LAPTOP);
  await expect(page.locator(NEWS)).toHaveText('Scollegato: Cuffie (JBL Tune 520BT). Ora registri con Microfono (Realtek Audio) e ti riascolti da Altoparlanti (Realtek Audio).');
  await names(page, 'Microfono (Realtek Audio)', 'Altoparlanti (Realtek Audio)');
  // Tornate com'erano: non c'è più nulla da dire.
  await plug(page, HEADSET, LAPTOP);
  await expect(page.locator(NEWS)).toHaveText('');
  await expect(page.locator('#hsDevNewsOk')).toBeHidden();
  // Scelto a mano, il microfono non cambia: cambia solo da dove ci si riascolta.
  await open(page, MIC);
  await choose(page, 'Microfono (Realtek Audio)');
  await page.keyboard.press('Escape');
  await plug(page, LAPTOP);
  await expect(page.locator(NEWS)).toHaveText('Scollegato: Cuffie (JBL Tune 520BT). Ora ti riascolti da Altoparlanti (Realtek Audio).');
  await page.locator('#hsDevNewsOk').click();
  await expect(page.locator(NEWS)).toHaveText('');
  // Un dispositivo in più che non si usa: si dice come usarlo. Se si stacca, non riguarda chi registra.
  await plug(page, LAPTOP, USB);
  await expect(page.locator(NEWS)).toHaveText('Collegato: Microfono (Samson Q2U). Per usarlo, sceglilo dai nomi qui sopra.');
  await page.locator('#hsDevNewsOk').click();
  await plug(page, LAPTOP);
  await expect(page.locator(NEWS)).toHaveText('');
  // Il microfono scelto se ne va: si continua con quello del computer. L'elenco lo ricorda, e se torna si usa di nuovo lui.
  await plug(page, HEADSET);
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
  await open(page, MIC);
  await expect(option(page, LOST)).toBeChecked();
  await expect(page.locator(MIC)).toContainText('Al suo posto: Cuffia auricolare (JBL Tune 520BT)');
  await page.keyboard.press('Escape');
  await plug(page, HEADSET, LAPTOP);
  await names(page, 'Microfono (Realtek Audio)', 'Cuffie (JBL Tune 520BT)');
});

for (const [mode, onward] of [['una take alla volta', false], ['di seguito', true]]) {
  test(`cuffie staccate mentre si registra con un altro microfono, ${mode}: la registrazione continua`, async ({ page }) => {
    await start(page);
    await page.locator('#hsConsecutive').setChecked(onward);
    await open(page, MIC);
    await choose(page, 'Microfono (Realtek Audio)');
    await page.keyboard.press('Escape');
    await open(page, OUT);
    await choose(page, 'Cuffie (JBL Tune 520BT)');
    await page.keyboard.press('Escape');
    await page.locator('#hsRecBtn').click();
    await expect(status(page)).toContainText('in corso');
    await page.waitForTimeout(600);
    await forget(page);
    await plug(page, LAPTOP);
    await expect(page.locator(NEWS)).toHaveText('Scollegato: Cuffie (JBL Tune 520BT). Ora ti riascolti da Altoparlanti (Realtek Audio). La registrazione continua con lo stesso microfono.');
    await names(page, 'Microfono (Realtek Audio)', 'Altoparlanti (Realtek Audio)');
    await page.waitForTimeout(600);
    if (onward) expect((await sent(page)).filter(x => x.startsWith('contesto'))).toEqual([]); // la presa continua passa dal contesto: non si tocca
    await page.locator('#hsRecBtn').click();
    await expect.poll(async () => (await studioState(page)).project.takes.length).toBe(1);
    const [take] = (await studioState(page)).project.takes;
    expect(take.duration).toBeGreaterThan(1);
    // L'avviso resta finché non lo si è letto, senza parlare più di una registrazione che è finita.
    await expect(page.locator(NEWS)).toHaveText('Scollegato: Cuffie (JBL Tune 520BT). Ora ti riascolti da Altoparlanti (Realtek Audio).');
  });
}

test('l’uscita scelta si stacca mentre si è in un altro ambiente: un avviso lo dice, e si ascolta dal computer', async ({ page }) => {
  await start(page);
  await open(page, OUT);
  await choose(page, 'Altoparlanti (Realtek Audio)');
  await page.keyboard.press('Escape');
  await view(page, 'scrittura');
  await plug(page, HEADSET);
  await expect.poll(() => notices(page).then(all => all.join('\n'))).toContain('L\'uscita scelta si è scollegata: ora ascolti da Cuffie (JBL Tune 520BT).');
  await view(page, 'registrazione');
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
});

test('prima del permesso: «Attiva il microfono», poi i nomi; se il permesso si nega si dice che cosa fare', async ({ page }) => {
  await start(page, plugged(HEADSET, LAPTOP), { named: false });
  await expect(page.locator(MIC + ' > summary')).toHaveText('Attiva il microfono');
  await expect(page.locator(OUT + ' b')).toHaveText('Uscita del computer');
  await page.evaluate(() => { window.__audio.denied = true; });
  await open(page, MIC);
  await expect(page.locator(MIC + ' [role=alert]')).toContainText('Il browser non ha concesso il microfono');
  await page.keyboard.press('Escape');
  // Dalle uscite: i nomi arrivano con lo stesso permesso.
  await page.evaluate(() => { window.__audio.denied = false; window.__audio.wait = new Promise(go => { window.__allow = go; }); });
  await open(page, OUT);
  await page.locator('#hsOutAsk').click();
  await expect(page.locator(MIC)).toContainText('Rispondi alla domanda del browser');
  await page.evaluate(() => window.__allow());
  await names(page, 'Cuffia auricolare (JBL Tune 520BT)', 'Cuffie (JBL Tune 520BT)');
  await expect(page.locator('#hsHearText')).toHaveText('Ti sento');
  await expect(page.locator(NEWS)).toHaveText(''); // sapere i nomi non è una novità da raccontare
  // Chiuso prima di avere risposto, il microfono non resta aperto.
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.__audio.wait = new Promise(go => { window.__allow = go; }); });
  await open(page, MIC);
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.__allow());
  await expect.poll(() => opened(page)).toEqual([]);
  expect(await streams(page)).toBe(0);
});

test('nomi, elenchi, domande e pulsanti si leggono anche dove il foglio ha altri colori', async ({ page }) => {
  await start(page);
  await importVoice(page, 0, 440, 1.5); // compare anche «Ascolta l'ultima»
  const bar = page.locator('#hsRecConsole');
  // La pagina resta chiara in ogni tema, ma alcuni cambiano i colori del testo: uno chiaro, uno scuro di Hi-Storia, uno di Typewriter.
  for (const name of ['hi-storia', 'sepia', 'hi-storia-notte', 'cyberpunk']) {
    await theme(page, name);
    expect(await faint(bar), name).toEqual([]);
    expect(await faint(page.locator('.hs-rec-tools')), name).toEqual([]);
    for (const menu of [MIC, OUT]) {
      await open(page, menu);
      expect(await faint(page.locator(menu)), name + menu).toEqual([]);
      await page.keyboard.press('Escape');
    }
    await plug(page, LAPTOP);
    await expect(page.locator(NEWS)).toContainText('Scollegato');
    expect(await faint(bar), name).toEqual([]);
    await plug(page, HEADSET, LAPTOP);
  }
});

test('con le uscite simulate da Chromium: il suono ci va davvero, senza errori', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    const { setSinkId } = AudioContext.prototype;
    AudioContext.prototype.setSinkId = function (id) { window.__ctx = this; return setSinkId.call(this, id); };
  });
  await openApp(page);
  await openDemo(page);
  await view(page, 'registrazione');
  await importVoice(page, 0, 440, 3);
  await names(page, 'Fake Default Audio Input', 'Fake Default Audio Output');
  await open(page, OUT);
  await choose(page, 'Fake Audio Output 2');
  const id = await option(page, 'Fake Audio Output 2').getAttribute('value');
  await page.keyboard.press('Escape');
  await page.locator('.hs-take-play').click();
  await expect.poll(() => page.evaluate(() => { const { el } = window.HSW.studioApi.state.takeAudio; return [el.sinkId, el.currentTime > 0]; })).toEqual([id, true]);
  await view(page, 'montaggio');
  await page.locator('#hsPlayBtn').click();
  await expect.poll(() => page.evaluate(() => window.__ctx && [window.__ctx.sinkId, window.__ctx.state])).toEqual([id, 'running']);
  await expect.poll(() => page.evaluate(() => window.HSW.studioApi.state.player && !window.HSW.studioApi.state.player.ended)).toBe(true);
  expect(errors).toEqual([]);
});
