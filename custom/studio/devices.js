import { uiText } from './i18n.js';
// Hi-Storia Studio — microfono e ascolto: quali sono, sceglierli, provarli.
//
// Una riga nella barra di Registrazione dice con quale microfono si registra e da dove ci si riascolta, con i nomi che dà il
// computer. Un clic su un nome apre l'elenco: in quello dei microfoni, parlando, si vede se quello scelto sente. «Prova voce»
// registra pochi secondi e li fa riascoltare, senza salvare nulla. Se un dispositivo si collega o si stacca, una riga lo dice.
// Il microfono si apre solo quando lo si chiede: con il suo elenco, con una prova, con una registrazione.
// I nomi si mostrano soltanto: non entrano nel progetto né nelle preferenze, che tengono l'identificativo dato dal browser.

import { S, $, h, esc, core, A, sicon, inFront, keyboardAt, stopPlayback, hooks } from './shared.js';
import { dropdown, closeMenus, place } from './menu.js';
import { recPrefs, savePrefs, renderRecord, setStatus, note, micError, inputSummary, showLevel, resetLevels, clearLevel, stopTakeAudio } from './record.js';
import { FLOOR } from './levels.js';

const KINDS = {
  mic: { menu: 'hsMicMenu', icon: 'mic', label: uiText('Microfono'), title: uiText('Con quale microfono registri'), lost: uiText('Microfono scelto in precedenza (non trovato)') },
  out: { menu: 'hsOutMenu', icon: 'headphones', label: uiText('Ascolto'), title: uiText('Da dove ti riascolti'), lost: uiText('Uscita scelta in precedenza (non trovata)') }
};

// ------------------------------------------------------------------ quali sono
let reading = 0, watching = false;
const listOf = kind => (S.devices ? S.devices[kind].list : []);
const wanted = kind => (kind === 'mic' ? recPrefs().mic.deviceId : recPrefs().out);
/** Quello scelto, se c'è ancora. */
const chosen = kind => listOf(kind).find(d => d.id === wanted(kind));
/** Il nome di quello che si usa adesso. Registrando è il microfono aperto, anche se intanto il computer ne preferisce un altro. */
function inUse(kind) {
  if (kind === 'mic' && S.recorder) return A.deviceName(S.recorder.device, listOf('mic'));
  const d = chosen(kind);
  return d ? d.name : S.devices ? S.devices[kind].auto : '';
}
/** Rilegge i dispositivi: la prima volta, quando il browser ne concede i nomi e ogni volta che uno si collega o si stacca. */
export async function readDevices() {
  const media = navigator.mediaDevices;
  if (!watching && media && media.addEventListener) { watching = true; media.addEventListener('devicechange', readDevices); }
  const turn = ++reading, mic = inUse('mic'), out = chosen('out');
  const found = await A.listDevices().catch(() => null);
  if (!found || turn !== reading) return; // intanto è cominciata un'altra lettura
  S.devices = found;
  const still = chosen('out');
  A.setOutput(still ? still.id : '');
  // Dove i nomi non si vedono, che l'uscita scelta si è staccata va detto con un avviso.
  if (out && !still && S.view !== 'registrazione') core.notify('warning', uiText`L'uscita scelta si è scollegata: ora ascolti da ${inUse('out') || uiText('quella del computer')}.`);
  if (S.monitor && mic && inUse('mic') !== mic) hear(); // con l'elenco aperto si ascolta sempre quello che si userebbe
  tellDevices();
}
/** L'uscita scelta vale da subito, in ogni ambiente. Se non se n'è scelta una non c'è nulla da leggere. */
export function startDevices() { if (wanted('out')) readDevices(); }

// ------------------------------------------------------------------ che cosa è cambiato
// Si confronta con l'ultima volta che si è fatto il punto. Una cuffia arriva o se ne va in più volte (il microfono, l'uscita, il
// predefinito): così l'avviso la racconta una volta sola, e se torna subito non resta nulla da dire.
let base = null, news = '';
const now = () => ({ mic: inUse('mic'), out: inUse('out'), all: [...listOf('mic'), ...listOf('out')] });
/** Si riparte da qui: l'avviso è letto, si è scelto un dispositivo, comincia una registrazione. */
export function settleDevices() { news = ''; base = listOf('mic').length ? now() : null; }
export function tellDevices() {
  const is = now();
  if (!base) { settleDevices(); paint(); return; } // i nomi si conoscono da adesso
  news = describe(base, is);
  if (!news) base = is;
  paint();
}
function describe(was, is) {
  const left = was.all.filter(d => !is.all.some(x => x.id === d.id) && (d.name === was.mic || d.name === was.out)); // gli altri non si usavano
  const came = is.all.filter(d => !was.all.some(x => x.id === d.id));
  // Il microfono e le cuffie di una stessa cuffia si nominano una volta sola.
  const names = list => [...new Map(list.map(d => [d.group || d.id, d.name])).values()].join(', ');
  const mic = is.mic !== was.mic && is.mic, out = is.out !== was.out && is.out;
  return [left.length ? uiText`Scollegato: ${names(left)}.` : '', came.length ? uiText`Collegato: ${names(came)}.` : '',
    mic && out ? uiText`Ora registri con ${mic} e ti riascolti da ${out}.` : mic ? uiText`Ora registri con ${mic}.` : out ? uiText`Ora ti riascolti da ${out}.` : '',
    S.recorder && (left.length || came.length) ? uiText('La registrazione continua con lo stesso microfono.') : came.length && !mic && !out ? uiText('Per usarlo, sceglilo dai nomi qui sopra.') : ''
  ].filter(Boolean).join(' ');
}

// ------------------------------------------------------------------ la riga
/** Icona e nome. Senza un nome, per il microfono si può solo chiedere il permesso; per l'uscita vale quella del computer. */
function head(kind) {
  const { icon, label } = KINDS[kind], name = inUse(kind), known = S.devices && S.devices[kind];
  const ask = kind === 'mic' && !name && known && !S.recorder;
  const text = name || (kind === 'out' ? uiText('Uscita del computer') : !ask ? '…' : known.some ? uiText('Attiva il microfono') : uiText('Nessun microfono'));
  return sicon(icon) + (ask ? '' : `<span class="hs-dev-kind">${label}</span>`) + `<b>${esc(text)}</b>` + (S.recorder ? '' : sicon('chevronDown'));
}
function menu(kind) {
  const d = dropdown({ id: KINDS[kind].menu, cls: 'hs-dev', title: inUse(kind), html: head(kind) }, ...panel(kind));
  d.addEventListener('toggle', () => { if (d.isConnected) (d.open ? opened : closed)(kind); }); // se no è già stato sostituito da un ridisegno
  return d;
}
/** Sempre la stessa riga: registrando i nomi restano, ma non si cambiano. */
export function deviceRow() {
  if (!listOf('mic').length) readDevices(); // il permesso può essere arrivato da un altro ambiente
  const rec = !!S.recorder;
  return h('div', { class: 'hs-dev-row', id: 'hsDevRow', role: 'group', 'aria-label': uiText('Microfono e ascolto') },
    ...Object.keys(KINDS).map(kind => (rec ? h('span', { class: 'hs-dev', id: KINDS[kind].menu, title: inUse(kind), html: head(kind) }) : menu(kind))),
    rec ? null : h('button', { class: 'btn btn-secondary btn-sm', id: 'hsTryVoice', type: 'button', onclick: tryVoice, title: uiText('Parla qualche secondo e riascoltati: la prova non si salva') }, tryLabel()));
}
export function deviceNews() {
  return h('div', { class: 'hs-dev-news' }, h('span', { id: 'hsDevNews', role: 'status' }, news),
    h('button', { class: 'btn btn-secondary btn-sm', id: 'hsDevNewsOk', type: 'button', hidden: !news, onclick: () => { if (keyboardAt()) $('#hsRecBtn').focus({ preventScroll: true }); settleDevices(); paint(); } }, uiText('Va bene')));
}
// Mentre si preme su un nome o su una risposta non si ridisegna: il clic cadrebbe nel vuoto. Si aggiorna appena lo si lascia.
let pressed = false, late = false;
window.addEventListener('pointerdown', e => { pressed = !!e.target.closest('#hsRecConsole'); }, true);
for (const up of ['pointerup', 'pointercancel']) window.addEventListener(up, () => setTimeout(() => { pressed = false; if (late) paint(); }), true);
/** Aggiorna nomi, elenchi, avviso e prova dove sono: l'elenco aperto resta aperto, e il fuoco dov'era. */
function paint() {
  const bar = $('#hsRecConsole');
  late = !!bar && pressed;
  if (!bar || pressed) return;
  const at = document.activeElement.id;
  for (const kind of Object.keys(KINDS)) {
    const d = $('#' + KINDS[kind].menu), pop = d.querySelector('.hs-menu-pop'), top = pop ? d.querySelector('summary') : d;
    top.innerHTML = head(kind);
    top.title = inUse(kind);
    if (pop) pop.replaceChildren(...panel(kind));
    if (d.open) place(d);
  }
  const told = $('#hsDevNews');
  if (told.textContent !== news) told.textContent = news;
  $('#hsDevNewsOk').hidden = !news;
  bar.classList.toggle('testing', testing());
  $('#hsDevAsk').replaceWith(testAsk());
  const go = $('#hsTryVoice'), again = at && document.getElementById(at);
  if (go) go.textContent = tryLabel();
  if (again && document.activeElement === document.body) again.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ gli elenchi
const FLAG = {
  noiseSuppression: [uiText('Riduzione del rumore del browser'), uiText('attenua ventole e brusio; su alcune voci può rendere il suono metallico.')],
  autoGainControl: [uiText('Volume automatico del browser'), uiText('alza le voci deboli; nelle pause può far salire il rumore di fondo.')],
  echoCancellation: [uiText("Cancellazione dell'eco"), uiText('serve nelle chiamate con altoparlanti; per leggere di solito non serve.')]
};
const HEARD = { nosignal: uiText('Non arriva nessun suono'), waiting: uiText('Parla: vediamo se ti sente'), ok: uiText('Ti sento') };
let problem = '', heard = 'waiting'; // perché l'elenco dei microfoni non sente, o usa un altro microfono; che cosa sente

function panel(kind) {
  const { menu: id, title, lost } = KINDS[kind], list = listOf(kind), want = wanted(kind), auto = S.devices ? S.devices[kind].auto : '';
  const option = (value, name, small) => h('label', { class: 'hs-dev-opt' },
    h('input', { type: 'radio', name: id, id: `${id}-${value || 'auto'}`, value, checked: want === value, onchange: () => choose(kind, value) }),
    h('span', {}, name), small ? h('small', {}, small) : null,
    kind === 'mic' && want === value && S.monitor ? h('span', { class: 'hs-dev-hear' + (heard === 'ok' ? ' hs-dev-ok' : ''), 'aria-hidden': 'true' }, h('span', { class: 'hs-meter' }, h('span', { class: 'hs-meter-fill', id: 'hsHearMeter' })), h('span', { id: 'hsHearText' }, HEARD[heard])) : null);
  const options = () => h('div', { role: 'radiogroup', 'aria-labelledby': id + 'Title' },
    option('', uiText('Segui il computer'), auto && uiText`Ora è ${auto}`), ...list.map(d => option(d.id, d.name)),
    want && !chosen(kind) ? option(want, lost, auto && uiText`Al suo posto: ${auto}`) : null);
  const say = text => h('p', { class: 'hs-menu-note' }, text);
  const heading = h('p', { class: 'hs-dev-title', id: id + 'Title' }, title);
  if (kind === 'mic') return [heading, problem ? h('p', { class: 'hs-menu-note hs-warn', role: 'alert' }, problem) : null,
    list.length ? options() : problem ? null : say(uiText('Rispondi alla domanda del browser: con il permesso compaiono i nomi.')), settings()].filter(Boolean);
  if (!A.canChooseOutput()) return [heading, say(auto ? uiText`Ora è ${auto}` : uiText('Uscita del computer')), say(uiText('Questo browser non permette di scegliere l’uscita: si cambia dalle impostazioni audio del computer.'))];
  return [heading, options(),
    // Firefox mostra solo le uscite che hanno anche un microfono: le altre le concede una per volta, con una sua finestra.
    navigator.mediaDevices && navigator.mediaDevices.selectAudioOutput ? h('button', { class: 'hs-menu-item', type: 'button', id: 'hsOutMore', onclick: askOutput }, uiText('Scegli un’altra uscita…')) : null,
    !list.length && !listOf('mic').length ? h('button', { class: 'hs-menu-item hs-menu-item-desc', type: 'button', id: 'hsOutAsk', onclick: () => openMenu('mic'), html: `<span class="hs-menu-text"><span>${uiText('Attiva il microfono')}</span><small>${uiText('I nomi delle uscite compaiono dopo il permesso al microfono.')}</small></span>` }) : null,
    say(uiText('Vale anche nel Montaggio e nel Diario.'))].filter(Boolean);
}
/** Le elaborazioni del browser sulla voce: accanto alla scelta del microfono, perché si sente la differenza. */
function settings() {
  const prefs = recPrefs(), sup = A.micSupport(), eff = S.lastInput;
  return h('details', { class: 'hs-mic-adv', open: S.micOpen || null, ontoggle: e => { S.micOpen = e.target.open; const d = $('#hsMicMenu'); if (d && d.open) place(d); } },
    h('summary', { id: 'hsMicMore' }, uiText('Rumore, volume ed eco')),
    ...A.MIC_FLAGS.map(k => h('label', { class: 'hs-check hs-mic-flag' },
      h('input', { type: 'checkbox', id: 'hsMic-' + k, checked: !!prefs.mic[k], disabled: !sup[k], onchange: e => { savePrefs(p => { p.mic[k] = e.target.checked; }); if (hearing) hear(); } }),
      h('span', {}, h('strong', {}, FLAG[k][0]), ': ', FLAG[k][1], !sup[k] ? uiText(' (non regolabile in questo browser)') : '',
        eff && eff[k] !== undefined && eff[k] !== !!prefs.mic[k] ? h('em', { class: 'hs-warn' }, uiText` Il browser l'ha lasciata ${eff[k] ? uiText('attiva') : uiText('spenta')}.`) : null))),
    eff ? h('p', { class: 'hs-hint', id: 'hsMicEffective' }, uiText("Impostazioni effettive dell'ultima presa: ") + inputSummary(eff) + '.') : null,
    h('p', { class: 'hs-hint' }, uiText('Le impostazioni restano in questo browser. Ogni take conserva quelle effettivamente usate (senza il nome del dispositivo).')));
}
function choose(kind, id) {
  savePrefs(p => { if (kind === 'mic') p.mic.deviceId = id; else p.out = id; });
  if (kind === 'out') A.setOutput(chosen('out') ? id : '');
  settleDevices();
  paint();
  if (kind === 'mic') { if (hearing) hear(); } else if (test && test.url) listen(test); // ci si riascolta subito da lì
}
async function askOutput() {
  let d;
  try { d = await navigator.mediaDevices.selectAudioOutput(); } catch (e) { return; } // chiusa senza scegliere
  await readDevices();
  choose('out', d.deviceId);
}
function openMenu(kind) {
  const d = $('#' + KINDS[kind].menu);
  d.open = true;
  (d.querySelector('[type=radio]:checked') || d.querySelector('summary')).focus({ preventScroll: true });
}
function opened(kind) {
  if (kind === 'out') { readDevices(); if (test && test.url) phase(test, 'search'); else endTest(); } else { endTest(); if (!hearing) hear(); }
}
function closed(kind) {
  if (kind === 'mic') stopHearing(); else if (test && test.phase === 'search') endTest();
}

// ------------------------------------------------------------------ l'elenco dei microfoni ascolta
let hearing = null; // il microfono aperto dall'elenco, o che si sta aprendo: se intanto si chiude, o se ne sceglie un altro, non è più lui
async function hear() {
  stopHearing();
  if (S.recorder || S.recStarting || hooks.diaryBusy()) { readDevices(); return; } // il microfono è già di una registrazione
  const mine = hearing = {};
  try {
    const m = await A.startMonitor(level, recPrefs().mic);
    if (hearing !== mine) { m.stop(); return; }
    S.monitor = m;
    S.lastInput = m.settings;
    if (m.settings.fallback) problem = uiText('Il microfono scelto non è disponibile: uso quello predefinito del sistema.');
    await readDevices(); // se il permesso è di adesso, i nomi ci sono solo ora
  } catch (e) {
    if (hearing !== mine) return;
    problem = micError(e);
  }
  paint();
}
function stopHearing() {
  if (!hearing) return;
  hearing = null; problem = ''; heard = 'waiting';
  if (S.monitor) { S.monitor.stop(); S.monitor = null; }
  clearLevel();
}
function level(v) {
  const { kind } = showLevel(v), el = $('#hsHearText');
  heard = HEARD[kind] ? kind : 'ok'; // anche piano, troppo forte o in pausa: ti sente
  if (el && el.textContent !== HEARD[heard]) { el.textContent = HEARD[heard]; el.parentNode.classList.toggle('hs-dev-ok', heard === 'ok'); }
}
/** Chiude il microfono aperto per provare: si cambia ambiente o documento, si registra, si detta una nota a voce. */
export function stopMonitor() {
  endTest();
  stopHearing();
  if (document.querySelector('#hsRecord details.hs-menu[open]')) closeMenus(); // riaprendosi da sé riaprirebbe il microfono
}

// ------------------------------------------------------------------ prova della voce
// Si registra come una take, con le stesse impostazioni, e ci si riascolta dall'uscita scelta: se non va si vede subito che cosa
// cambiare. Ciò che si è detto resta in memoria finché la prova è aperta, poi non c'è più.
const SECONDS = 4;
let test = null; // { phase, rec, peak, url, el, said }
export const testing = () => !!test;
const running = () => !!test && /open|talk|play/.test(test.phase);
const tryLabel = () => (!test ? uiText('Prova voce') : running() ? uiText('Interrompi') : uiText('Riprova'));

function phase(mine, name) {
  mine.phase = name;
  const out = inUse('out');
  const [text, kind = ''] = {
    open: [uiText('Apro il microfono…')],
    talk: [uiText('Parla adesso:'), 'live'],
    play: [out ? uiText`Ora ti riascolti da ${out}…` : uiText('Ora ti riascolti…')],
    ask: [uiText('Si sente bene?')],
    search: [A.canChooseOutput() ? uiText('Controlla il volume del computer, o scegli un’altra uscita: ti riascolti subito.') : uiText('Controlla il volume e l’uscita audio del computer, poi riprova.')],
    silent: [uiText('Dal microfono non è arrivato nessun suono: riprova parlando, o cambia microfono.'), 'warn']
  }[name];
  const el = setStatus(text, kind);
  mine.said = S.lastStatus;
  if (name === 'talk' && el) el.append(h('span', { id: 'hsTestLeft', 'aria-hidden': 'true' })); // il conto si vede; letto ad alta voce coprirebbe chi parla
  paint();
}
/** Le risposte, accanto alla domanda. */
export function testAsk() {
  const b = (id, text, onclick, cls = 'btn-secondary') => h('button', { class: 'btn btn-sm ' + cls, type: 'button', id, onclick }, text);
  const name = test && test.phase;
  return h('span', { class: 'hs-dev-ask', id: 'hsDevAsk' },
    ...(name === 'ask' ? [b('hsTestYes', uiText('Sì'), heardWell, 'btn-primary'), b('hsTestNo', uiText('Non sento niente'), heardNothing), b('hsTestOdd', uiText('La voce è strana'), () => otherMic())]
      : name === 'silent' ? [b('hsTestMic', uiText('Cambia microfono'), () => otherMic())] : []));
}
function heardWell() {
  const at = keyboardAt();
  endTest();
  setStatus(uiText('Tutto a posto: puoi registrare.'), 'ok');
  if (at) $('#hsRecBtn').focus({ preventScroll: true });
}
function heardNothing() { if (A.canChooseOutput()) openMenu('out'); else phase(test, 'search'); }
function otherMic() {
  endTest();
  setStatus(uiText('Scegli un altro microfono, o cambia rumore, volume ed eco; poi riprova.'));
  openMenu('mic');
}
async function tryVoice() {
  if (running()) { endTest(); return; }
  if (S.recorder || S.recStarting) return;
  if (hooks.diaryBusy()) { note(uiText('È in corso una nota a voce nel diario: fermala, poi prova la voce.')); return; }
  const take = S.takeAudio, at = keyboardAt();
  hooks.diaryQuiet(); stopMonitor(); stopPlayback(); stopTakeAudio();
  if (take) { renderRecord(); if (at) $('#hsTryVoice').focus({ preventScroll: true }); } // la take che si ascoltava si è fermata
  resetLevels();
  const mine = test = { peak: 0 };
  phase(mine, 'open');
  try {
    const rec = await A.startRecording({ mic: recPrefs().mic,
      onLevel: v => { if (test === mine) { mine.peak = Math.max(mine.peak, v); showLevel(v); } },
      onEnded: () => { if (test === mine && mine.rec) { endTest(); setStatus(uiText('Il microfono si è staccato: la prova si è fermata.'), 'error'); } } });
    if (test !== mine) { rec.cancel(); return; }
    mine.rec = rec;
    S.lastInput = rec.settings;
    readDevices(); // se il permesso è di adesso, i nomi ci sono solo ora
    phase(mine, 'talk');
    for (let left = SECONDS; left; left--) {
      const n = $('#hsTestLeft');
      if (n) n.textContent = ` ${left}…`;
      await new Promise(go => setTimeout(go, 1000));
      if (test !== mine) return;
    }
    mine.rec = null; // da qui si chiude da sé
    const blob = await rec.stop();
    if (test !== mine) return;
    clearLevel();
    if (mine.peak <= FLOOR) { phase(mine, 'silent'); return; }
    mine.url = URL.createObjectURL(blob);
    listen(mine);
  } catch (e) { if (test === mine) { endTest(); setStatus(micError(e), 'error'); } }
}
async function listen(mine) {
  if (mine.el) mine.el.pause();
  const el = mine.el = new Audio(mine.url), still = () => test === mine && mine.el === el;
  phase(mine, 'play');
  try {
    const over = new Promise((done, fail) => { el.onended = done; el.onerror = () => fail(el.error); });
    await A.start(el, still);
    await over;
    if (!still()) return;
    phase(mine, 'ask');
    const at = keyboardAt(), yes = $('#hsTestYes');
    if (at && at === $('#hsTryVoice') && yes) yes.focus({ preventScroll: true });
  } catch (e) { if (still()) { endTest(); setStatus(uiText('Impossibile ascoltare la prova: ') + ((e && e.message) || e), 'error'); } }
}
/** La prova finisce, a qualunque punto sia: il microfono si chiude e di ciò che si è detto non resta nulla. */
export function endTest() {
  const t = test;
  if (!t) return;
  test = null;
  if (t.rec) { t.rec.cancel(); clearLevel(); }
  if (t.el) t.el.pause();
  if (t.url) URL.revokeObjectURL(t.url);
  if (S.lastStatus === t.said) setStatus('');
  paint();
}

// Esc chiude l'elenco aperto, o interrompe la prova, e non lascia la Registrazione. Vale anche con le scorciatoie spente.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || S.view !== 'registrazione' || inFront() || (e.target.closest && e.target.closest('#hsDiary')) || $('#settingsPanel.open')) return;
  const open = document.querySelector('#hsRecord details.hs-menu[open]');
  if (!open && !test) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (!open) { endTest(); return; }
  closeMenus();
  open.querySelector(':scope > summary').focus({ preventScroll: true });
}, true);
