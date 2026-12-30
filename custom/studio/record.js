import { uiText } from './i18n.js';
// Hi-Storia Studio — Registrazione.
// Al centro il testo da leggere; intorno: livello del microfono, take,
// ascolto isolato o nel contesto della composizione.
// Le registrazioni originali non vengono mai modificate: volume, tagli e
// dissolvenze si applicano nel montaggio.

import { S, HSW, $, h, core, sicon, icon, fmtTime, clock, fmtDb, M, A, store, persist, compose, loadBuffers, effectiveTrackGain, stopPlayback, keyboardAt, hooks, blankGuide, inTurn, writeProject, ready, here, tooLate, arriving, download } from './shared.js';
import { dropdown, menuItem, closeMenus, place } from './menu.js';
import { extOf } from './archive.js';
import { cueSummary } from './score.js';
import { notesOfBrano } from './notes.js';
import { measureBuffer } from './post.js';
import { ask } from './library.js';
import { HOT, classifyLevel, analyzeTake, trimProposal } from './levels.js';
import { deviceRow, deviceNews, testAsk, testing, endTest, readDevices, tellDevices, settleDevices, stopMonitor } from './devices.js';
import { redoable, sentenceBar, sentenceListen, sentenceKey, wireSentences, paintSentence, listenSentence, leadOf, playLead, closeSentence, undecidedTries, letGo, follow, forget } from './retake.js';

const STEP = 0.05;     // un valore di livello ogni 50 ms
const WAVE_SECONDS = 8;

// Preferenze del registratore: restano in questo browser (non sono contenuti).
// countdown, mic: come prima; out: uscita scelta per ascoltare ('' è quella
// del computer); side: elenco dei brani aperto; scale: dimensione
// del copione (indice in SCALES); keys: scorciatoie da tastiera attive;
// consecutive: registrazione consecutiva.
const PREFS_KEY = 'hs-studio-rec';
export const SCALES = [0.8, 0.9, 1, 1.12, 1.25, 1.4, 1.6];
const SCALE_DEFAULT = 2;
export function recPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') || {}; } catch (e) { p = {}; }
  const scale = Number.isInteger(p.scale) && p.scale >= 0 && p.scale < SCALES.length ? p.scale : SCALE_DEFAULT;
  return { countdown: !!p.countdown, mic: { ...A.MIC_DEFAULTS, ...(p.mic || {}) }, out: typeof p.out === 'string' ? p.out : '', side: p.side !== false, scale, keys: p.keys !== false, consecutive: !!p.consecutive, prep: p.prep !== false };
}
export function savePrefs(change) {
  const p = recPrefs();
  change(p);
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (e) { /* preferenza non essenziale */ }
}
const ACCEPT = /\.(wav|wave|mp3|ogg|oga|opus|webm|m4a|aac|flac)$/i;
const MIN_SEGMENT = 1; // secondi: «Registra il successivo» non chiude take più brevi (pressioni ripetute)

/** Tasto mostrato accanto al controllo, se le scorciatoie sono attive. */
const kbd = (keys, on) => (on ? `<kbd class="hs-kbd">${keys}</kbd>` : '');
const excerpt = (t, n) => (t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t);

/** Il prossimo brano senza take dopo b (poi dall'inizio), escluso b. */
function nextTodo(b) {
  const { brani } = S.resolved;
  const order = [...brani.slice(b.index + 1), ...brani.slice(0, b.index)];
  return order.find(x => !M.takesOf(S.project, x.id).length) || null;
}

// Sotto i 900 px l'elenco dei brani è una fila di lettere (studio.css): le take non ci stanno, e vanno sotto la barra.
const narrow = matchMedia('(max-width: 900px)');
narrow.addEventListener('change', () => { if (S.view === 'registrazione' && ready()) renderRecord(); });
// Qui chi usa la tastiera ritrova il fuoco dov'era, dopo un ridisegno. Non nella barra: su «Ferma e salva» Spazio concluderebbe la registrazione.
const KEEPS = ['.hs-rec-list', '.hs-takes-box', '.hs-rec-tools', '.hs-keys'].map(s => '#hsRecord ' + s).join();
/** Dà il fuoco a un controllo o, se l'id è quello di un menu, al suo pulsante. */
function focusOn(id) {
  const e = document.getElementById(id), to = e && e.matches('details') ? e.firstElementChild : e;
  if (to) to.focus({ preventScroll: true });
}
/** Fa scorrere l'elenco quanto basta a mostrarne una parte (dall'inizio, se non ci sta tutta); la pagina resta ferma. */
function reveal(list, part) {
  const box = list.getBoundingClientRect(), r = part.getBoundingClientRect();
  const by = (from, to, start, end) => Math.min(from - start, Math.max(0, to - end));
  list.scrollBy(by(r.left, r.right, box.left, box.right), by(r.top, r.bottom, box.top, box.bottom));
}

/** Dopo un clic la pagina si ridisegna, e sotto il puntatore può arrivare un altro comando: il secondo clic di un doppio clic non è per lui. */
function firstClick(e) {
  let begun = false;
  e.addEventListener('click', c => { if (c.detail < 2) begun = true; else if (!begun) { c.preventDefault(); c.stopPropagation(); } }, true);
  return e;
}

let renders = 0;
export function renderRecord() {
  const el = $('#hsRecord');
  if (!el) return;
  const { brani } = S.resolved;
  const keepTop = el.scrollTop, wasBrano = el.dataset.brano;
  const at = keyboardAt(), back = at && at.closest(KEEPS) ? at.id || at.parentNode.id : ''; // il pulsante di un menu non ha un nome suo: vale quello del menu
  const old = $('#hsRecList'), listAt = old ? [old.scrollLeft, old.scrollTop] : [0, 0], rows = el.querySelectorAll('.hs-take').length;
  const typing = renaming, sel0 = typing && typing.field === at ? [at.selectionStart, at.selectionEnd] : null;
  renaming = null; // il campo che se ne va perde il fuoco, ma non si è finito di scrivere
  el.innerHTML = '';
  renaming = typing;
  if (!brani.length) {
    el.append(blankGuide({
      id: 'hsRecordBlank',
      title: uiText('Ancora nessun brano da registrare'),
      lead: uiText('Qui leggerai il testo ad alta voce, un brano alla volta. Prima decidi nella Partitura come dividerlo: i brani sono le parti da registrare una per volta.'),
      steps: [
        ['write', uiText('Il copione'), uiText('Il testo del brano, grande e leggibile, con le indicazioni di regia e i promemoria accanto.')],
        ['mic', uiText('La registrazione'), uiText('Registri con il microfono, o importi un file audio; il livello ti dice se la voce è troppo bassa o troppo forte.')],
        ['play', uiText('Le take'), uiText('Ogni registrazione è una take: le riascolti e scegli quella da tenere, che va nel Montaggio.')]
      ],
      actions: [
        h('button', { class: 'btn btn-primary', type: 'button', id: 'hsBlankOpenScore', onclick: () => hooks.openScore(), html: sicon('write') + uiText('<span>Apri la Partitura</span>') }),
        h('button', { class: 'hsw-linklike', type: 'button', id: 'hsBlankDemo', onclick: () => hooks.createDemo('semplice') }, uiText('oppure prova con un esempio già pronto'))
      ]
    }));
    return;
  }
  if (!S.selected || !brani.some(b => b.id === S.selected)) S.selected = (brani.find(b => !M.selectedTake(S.project, b.id)) || brani[0]).id;
  const b = brani.find(x => x.id === S.selected);
  const prefs = recPrefs();
  const rec = S.recorder && S.recorder.project === S.project ? S.recorder : null;
  const counting = !!(rec && rec.counting);
  const focus = !!S.recFocus;
  const sideOpen = focus ? !!S.focusSide : prefs.side;
  const keys = prefs.keys;
  const consecutive = rec ? rec.mode === 'consecutive' : prefs.consecutive;
  const takes = M.takesOf(S.project, b.id);
  const last = takes[takes.length - 1];
  const sel = S.project.selectedTakes[b.id];
  const part = sentenceBar(b, keys), redoing = !!(rec && rec.redo); // una frase scelta, o che si sta rileggendo (retake.js)
  const inList = sideOpen && !narrow.matches; // le take stanno sotto il loro brano, dove si riascoltano con il copione davanti
  const box = inList || !focus ? takesBox(b, takes, sel, rec, inList) : null;

  const list = h('ol', { class: 'hs-rec-list', id: 'hsRecList', 'aria-label': uiText('Brani') });
  firstClick(list); // cambiando brano le righe si spostano: altrimenti si aprirebbe un altro brano, o si sceglierebbe un'altra take
  for (const x of brani) {
    const take = M.selectedTake(S.project, x.id);
    const stale = take && take.textHash !== x.hash;
    list.append(h('li', {}, h('button', { type: 'button', id: 'hsRecItem-' + x.id, class: 'hs-rec-item' + (x.id === b.id ? ' active' : ''), 'aria-current': x.id === b.id ? 'true' : null, title: uiText`Brano ${x.letter}: ${excerpt(x.text, 80)}`, onclick: () => goBrano(x.id) },
      h('span', { class: 'hs-letter' }, x.letter),
      h('span', { class: 'hs-rec-item-text' }, x.text.slice(0, 60) + (x.text.length > 60 ? '…' : '')),
      h('span', { class: 'hs-rec-state' + (stale ? ' hs-warn' : take ? ' hs-ok' : ''), title: stale ? uiText('Testo cambiato dopo la registrazione') : take ? uiText('Registrato') : uiText('Da registrare') }, stale ? '⚠' : take ? '✓' : '○')), inList && x.id === b.id ? box : null));
  }

  // Intestazione: elenco dei brani, dimensione del copione, concentrazione.
  const scale = SCALES[prefs.scale];
  const head = h('div', { class: 'hs-rec-head' },
    h('button', { class: 'btn btn-secondary btn-sm hs-side-toggle', id: 'hsSideToggle', type: 'button', 'aria-expanded': String(sideOpen), 'aria-controls': 'hsRecList', title: sideOpen ? uiText("Nascondi l'elenco dei brani") : uiText("Mostra l'elenco dei brani"), onclick: toggleSide,
      html: `<span aria-hidden="true">${sideOpen ? '‹' : '☰'}</span><span>${sideOpen ? uiText('Nascondi i brani') : uiText('Brani')}</span>` }),
    h('span', { class: 'hs-rec-head-gap' }),
    h('div', { class: 'hs-textsize', role: 'group', 'aria-label': uiText('Dimensione del testo del copione') },
      h('button', { class: 'hs-textsize-btn', id: 'hsTextSmaller', type: 'button', disabled: prefs.scale === 0, title: uiText('Testo del copione più piccolo'), 'aria-label': uiText('Testo del copione più piccolo'), onclick: () => setScale(-1), html: '<span class="hs-a-small">A</span><span aria-hidden="true">−</span>' }),
      h('span', { class: 'hs-textsize-val', id: 'hsTextSize', 'aria-live': 'polite' }, `${Math.round(scale * 100)}%`),
      h('button', { class: 'hs-textsize-btn', id: 'hsTextLarger', type: 'button', disabled: prefs.scale === SCALES.length - 1, title: uiText('Testo del copione più grande'), 'aria-label': uiText('Testo del copione più grande'), onclick: () => setScale(1), html: '<span class="hs-a-big">A</span><span aria-hidden="true">+</span>' })),
    h('button', { class: 'btn btn-sm hs-focus-btn ' + (focus ? 'btn-primary' : 'btn-secondary'), id: 'hsFocusBtn', type: 'button', 'aria-pressed': String(focus), onclick: toggleFocus,
      title: focus ? uiText('Torna alla vista completa (Esc)') : uiText('Concentrazione: solo il copione e i controlli essenziali'),
      html: sicon('focus') + `<span>${focus ? uiText('Esci dalla concentrazione') : uiText('Concentrazione')}</span>` + (focus ? kbd('Esc', keys) : '') }));

  // Copione annotato: parole da pronunciare, segni da interpretare, note a
  // margine, regia sonora sotto il brano (vedi buildScript).
  const sc = buildScript(b);
  const reading = h('div', { class: 'hs-reading' + (sc.notes ? ' hs-has-margin' : ''), style: `--hs-scale:${scale};--hs-nscale:${Math.min(1.3, Math.max(0.9, scale))}` },
    h('p', { class: 'hsw-kicker' }, uiText`Brano ${b.letter} (${b.index + 1} di ${brani.length})`),
    focus ? null : prepSection(b, prefs, !!rec && !redoing),
    sc.general, sc.body, sc.sound, sc.legend, sc.lost);
  // L'inizio del brano successivo, piccolo: per preparare il passaggio.
  const nb = brani[b.index + 1];
  const upnext = nb ? h('p', { class: 'hs-rec-upnext', id: 'hsUpNext' }, h('span', {}, uiText`Poi · Brano ${nb.letter}`), ` ${excerpt(nb.text.replace(/\s+/g, ' '), 90)}`)
    : h('p', { class: 'hs-rec-upnext', id: 'hsUpNext' }, h('span', {}, uiText('Ultimo brano')), rec && consecutive ? uiText(' «Ferma e salva» conclude la sessione.') : '');

  // Zona di controllo stabile: resta visibile (in basso) anche nei brani lunghi.
  const prev = brani[b.index - 1];
  const todo = nextTodo(b);
  const paused = !!(rec && rec.paused);
  const recLabel = counting ? uiText('Annulla') : redoing ? uiText('Ferma e riascolta') : rec ? uiText('Ferma e salva') : (consecutive ? uiText('Registra<small> di seguito</small>') : uiText('Registra'));
  const navBtn = (id, x, dir) => h('button', { class: 'btn btn-secondary btn-sm hs-rec-navbtn', id, type: 'button', disabled: !x || !!rec, title: x ? uiText`Brano ${dir < 0 ? uiText('precedente') : uiText('successivo')}: ${x.letter} (${dir < 0 ? '←' : '→'})` : '', onclick: () => x && goBrano(x.id),
    html: dir < 0 ? `<span aria-hidden="true">←</span><span>${x ? x.letter : ''}</span>` : `<span>${x ? x.letter : ''}</span><span aria-hidden="true">→</span>`, 'aria-label': x ? uiText`Brano ${dir < 0 ? uiText('precedente') : uiText('successivo')}, ${x.letter}` : (dir < 0 ? uiText('Nessun brano precedente') : uiText('Nessun brano successivo')) });
  // A microfono chiuso il posto del livello è di ciò che si decide prima di registrare; aperto il microfono torna il livello.
  // Le parole con una classe hs-if-… ci sono finché c'è posto (studio.css).
  const inRow = uiText('Mentre registri, → salva e passa al successivo.');
  const option = (id, on, html, title, change) => h('label', { class: 'hs-rec-opt', title },
    h('input', { type: 'checkbox', id, checked: on, onchange: e => { change(e.target.checked); if (!keyboardAt()) e.target.blur(); } }), h('span', { html }));
  const tools = part ? part.tools : rec || focus ? null : h('div', { class: 'hs-rec-tools', role: 'group', 'aria-label': uiText('Come registri') },
    option('hsCountdown', prefs.countdown, uiText('<span class="hs-if-long">Conto alla rovescia</span><span class="hs-if-short">3, 2, 1</span>'), uiText('Conto alla rovescia: la registrazione parte dopo 3 secondi'), on => savePrefs(p => { p.countdown = on; })),
    option('hsConsecutive', prefs.consecutive, uiText('<span class="hs-if-wide">Brani </span>di seguito'), uiText('Con → (o «Registra il successivo») la take si salva e la registrazione continua nel brano successivo, senza fermarsi'), on => {
      savePrefs(p => { p.consecutive = on; });
      if (on || (S.lastStatus && S.lastStatus.msg === inRow)) setStatus(on ? inRow : '');
      renderRecord();
    }),
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsImportBtn', title: uiText('Un file audio diventa una take di questo brano'), onclick: () => { S.importFor = b.id; importHere = here(); $('#hsImportAudio').click(); },
      html: icon('open') + uiText('<span>Importa<span class="hs-if-mid"> un file</span></span>') }));
  // Tutti i brani hanno una voce: un momento per annotare (mai registrando o in concentrazione).
  const voiced = rec || part ? null : hooks.diaryStory(), story = focus ? null : voiced;
  const consoleBar = h('div', { class: 'hs-recorder hs-rec-console' + (rec ? ' recording' : '') + (counting ? ' counting' : '') + (paused ? ' paused' : '') + (consecutive ? ' consecutive' : '') + (testing() ? ' testing' : ''), id: 'hsRecConsole', role: 'group', 'aria-label': uiText('Registratore') },
    h('div', { class: 'hs-console-row' },
      navBtn('hsPrevBrano', prev, -1),
      h('span', { class: 'hs-console-where', id: 'hsRecWhere', title: uiText`Brano ${b.letter}, ${b.index + 1} di ${brani.length}` + (consecutive ? uiText(' · brani di seguito') : '') + (keys ? uiText(' · ← → per cambiare brano') : '') }, h('b', {}, b.letter), ` ${b.index + 1}/${brani.length}`),
      ...(part ? part.main.map(firstClick) : [firstClick(h('button', { class: 'hs-rec-btn', id: 'hsRecBtn', type: 'button', 'aria-pressed': String(!!rec), title: redoing ? uiText('Ferma, e riascolta ciò che hai letto al suo posto (Maiusc+Spazio)') : rec ? uiText('Ferma e salva la take (Maiusc+Spazio)') : consecutive ? uiText('Registra questo brano e, con →, i successivi senza fermarti (R)') : uiText('Registra una take di questo brano (R)'), onclick: () => (S.recorder ? stopRecording() : startRecording(b)),
        html: `<span class="hs-dot"></span><span>${recLabel}</span>` + (counting ? '' : kbd(rec ? uiText('Maiusc+Spazio') : 'R', keys)) }))]),
      rec && !counting ? h('button', { class: 'btn btn-secondary btn-sm hs-pause-btn', id: 'hsPauseBtn', type: 'button', 'aria-pressed': String(paused), onclick: togglePause, title: paused ? uiText('Riprendi la stessa take (Spazio)') : uiText('Pausa: la take resta aperta (Spazio)'), html: `<span aria-hidden="true">${paused ? '●' : '❚❚'}</span><span>${paused ? uiText('Riprendi') : uiText('Pausa')}</span>${kbd(uiText('Spazio'), keys)}` }) : null,
      rec && !counting && consecutive && nb ? h('button', { class: 'btn btn-primary btn-sm hs-recnext-btn', id: 'hsRecNext', type: 'button', onclick: recordNext, title: uiText`Salva questa take e continua a registrare nel brano ${nb.letter} (→)`, html: uiText`<span>Registra il successivo: ${nb.letter}</span><span aria-hidden="true">→</span>` }) : null,
      rec ? h('span', { class: 'hs-timer' + (counting ? ' hs-countdown' : ''), id: 'hsTimer', role: 'timer', 'aria-live': counting ? 'assertive' : 'off', title: consecutive ? uiText('Durata della take di questo brano') : null }, counting ? String(rec.counting) : fmtTime(rec.elapsed())) : null,
      h('div', { class: 'hs-console-end' }, tools,
        h('div', { class: 'hs-meter-wrap' },
          h('div', { class: 'hs-meter', 'aria-hidden': 'true' }, h('div', { class: 'hs-meter-fill', id: 'hsMeter' }), h('div', { class: 'hs-meter-hot' })),
          h('canvas', { class: 'hs-rec-wave', id: 'hsRecWave', 'aria-hidden': 'true', width: '480', height: '44' }),
          h('span', { class: 'hs-level-msg', id: 'hsLevelMsg', role: 'status', 'aria-live': 'polite' }, S.monitor ? uiText('Parla: controlla il livello') : '')),
        nb ? navBtn('hsNextBrano', nb, 1) : h('button', { class: 'btn btn-primary btn-sm', id: 'hsNextBrano', type: 'button', disabled: !!rec, onclick: () => hooks.setView('montaggio') }, uiText('Vai al montaggio →')))),
    firstClick(deviceRow()),
    deviceNews(),
    h('div', { class: 'hs-console-msgs' },
      !rec && last ? h('button', { class: 'btn btn-secondary btn-sm hs-playlast', id: 'hsPlayLast', type: 'button', onclick: () => playOrPause(b), html: `<span aria-hidden="true"></span><span><span></span><span class="hs-if-room"></span></span>${kbd(uiText('Spazio'), keys)}` }) : null, // il resto in paintListening
      part ? part.back : null,
      !rec && !part && last && last.id !== sel ? h('button', { class: 'btn btn-secondary btn-sm', id: 'hsUseLast', type: 'button', onclick: () => chooseTake(b.id, last.id), title: uiText("Usa l'ultima take di questo brano nel montaggio") }, uiText("Usa l'ultima")) : null,
      !rec && !part && todo && todo.id !== (nb && nb.id) ? h('button', { class: 'btn btn-secondary btn-sm hs-todo-btn', id: 'hsNextTodo', type: 'button', onclick: () => goBrano(todo.id), title: uiText`Il prossimo brano ancora senza take: ${todo.letter}` }, uiText`Da registrare: ${todo.letter}`) : null,
      !rec && !part && last ? h('button', { class: 'btn btn-secondary btn-sm', id: 'hsSentHeard', type: 'button', hidden: true, title: uiText('Scegli la frase che stai ascoltando, per rifare solo quella (F)') }, uiText('Rifai questa frase')) : null, // si vede ascoltando (paintSentence)
      h('p', { class: 'hs-status', id: 'hsRecStatus', role: 'status' }),
      h('p', { class: 'hs-sent-hint', id: 'hsSentHint' }),
      testAsk(),
      h('p', { class: 'hs-rec-note', id: 'hsRecNote', role: 'status', 'aria-live': 'polite' }),
      sessionLine(),
      story));

  const elsewhere = !focus || inList || !takes.length ? '' : narrow.matches ? uiText`${takes.length} take per questo brano: le trovi uscendo dalla concentrazione.` : uiText`${takes.length} take per questo brano: le trovi con «Brani».`;
  el.append(h('div', { class: 'hs-rec-layout' + (sideOpen ? '' : ' hs-side-closed') + (focus ? ' hs-focus' : '') + (rec ? ' hs-busy' : '') + (redoing ? ' hs-redoing' : '') },
    h('div', { class: 'hs-rec-side' }, h('h2', {}, uiText('Registrazione')), list),
    h('div', { class: 'hs-rec-main' }, head, reading, upnext, consoleBar, focus ? h('p', { class: 'hs-hint hs-focus-hint' }, elsewhere) : h('div', { class: 'hs-rec-extra' }, keysPanel(prefs), inList ? null : box))));
  // Altezza dell'intestazione fissa: la barra dei controlli si ferma subito sotto.
  const hd = el.querySelector('.hs-rec-head');
  if (hd) el.style.setProperty('--hs-rec-head', hd.offsetHeight + 'px');
  // La posizione resta quella di prima, salvo quando cambia il brano.
  el.dataset.brano = b.id;
  const want = wasBrano === b.id ? keepTop : 0, turn = ++renders;
  el.scrollTop = want;
  // Le note a margine si dispongono al fotogramma successivo: si riapplica allora.
  if (want) requestAnimationFrame(() => requestAnimationFrame(() => { if (turn === renders && el.scrollTop !== want) el.scrollTop = want; }));
  // L'elenco resta dov'era; se cambia il brano, o c'è una take in più, ci arriva quel che basta a mostrarli.
  list.scrollTo(...listAt);
  const row = list.querySelectorAll('.hs-take');
  if (wasBrano !== b.id) reveal(list, list.querySelector('.active').parentNode); else if (row.length > rows) reveal(list, row[row.length - 1]);
  paintListening();
  if (typing && !typing.field.isConnected) named(true); // la sua riga non c'è più: vale ciò che si è scritto
  else if (sel0) { typing.field.focus({ preventScroll: true }); typing.field.setSelectionRange(...sel0); }
  else if (back) focusOn(back);
  if (S.lastStatus && S.lastStatus.brano === b.id) setStatus(S.lastStatus.msg, S.lastStatus.kind);
  if (hooks.updateStatusInfo) hooks.updateStatusInfo();
  hooks.renderDiary();
}

const sessionFile = i => `take-${i.letter}-${i.created}.wav`;
/** Ultime take della registrazione consecutiva: salvate davvero, o no. */
function sessionLine() {
  const s = S.recSession;
  if (!s || s.project !== S.project || !s.items.length) return null;
  const items = s.items.slice(-4);
  return h('p', { class: 'hs-rec-session', id: 'hsRecSaved', 'aria-live': 'polite' },
    s.done && !s.items.every(i => i.ok) ? h('strong', {}, uiText('Sessione conclusa con errori: ')) : null,
    ...items.map(i => h('span', { class: 'hs-sess-item ' + (i.ok ? 'hs-ok' : i.pending ? 'hs-pending' : 'hs-warn'), 'data-brano': i.letter },
      i.pending ? uiText`Salvo ${i.letter}…` : i.ok ? uiText`✓ ${i.letter} salvato (${num(i.duration, 1)} s)` : uiText`⚠ ${i.letter} non salvato: ${i.error}`,
      i.url ? h('a', { class: 'hs-linkbtn', href: i.url, download: sessionFile(i) }, uiText(' Scarica la registrazione')) : null)),
    s.items.length > items.length ? h('span', { class: 'hs-hint' }, uiText` (${s.items.length} take in questa sessione)`) : null);
}

function goBrano(id) {
  if (S.recorder || !letGo()) return;
  stopTakeAudio();
  // Il riepilogo di una sessione riuscita si chiude cambiando brano; con una
  // take non salvata resta (e con lui il collegamento per scaricarla).
  if (S.recSession && S.recSession.done && S.recSession.items.every(i => i.ok)) S.recSession = null;
  S.selected = id;
  renderRecord();
}
function toggleSide() {
  if (S.recFocus) S.focusSide = !S.focusSide;
  else savePrefs(p => { p.side = !p.side; });
  renderRecord();
  const t = $('#hsSideToggle'); if (t) t.focus({ preventScroll: true });
}
function toggleFocus() {
  S.recFocus = !S.recFocus;
  if (S.recFocus) S.focusSide = false;
  renderRecord();
  const t = $('#hsFocusBtn'); if (t) t.focus({ preventScroll: true });
}
function setScale(d) {
  savePrefs(p => { p.scale = Math.max(0, Math.min(SCALES.length - 1, p.scale + d)); });
  renderRecord();
  const t = $(d < 0 ? '#hsTextSmaller' : '#hsTextLarger'); if (t && !t.disabled) t.focus({ preventScroll: true });
}
let noteTimer = null;
/** Avviso breve accanto ai controlli (tasti non disponibili, ecc.). */
export function note(msg) {
  const n = $('#hsRecNote');
  if (!n) return;
  n.textContent = msg;
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { const m = $('#hsRecNote'); if (m && m.textContent === msg) m.textContent = ''; }, 5000);
}

// ------------------------------------------------------------------ ascolto di una take
// Una per volta. Righe e pulsanti si aggiornano dove sono, senza ridisegnare: un clic non va perso, il fuoco resta dov'è, e
// l'ascolto continua anche se intanto si sceglie un'altra take, se ne cambia il nome o se ne importa una.
let context = null; // che cosa si è scritto cominciando un ascolto nel contesto

/** Spazio, e il suo pulsante nella barra: ciò che si ascolta si ferma o riprende; se non c'è nulla, o è finito, parte l'ultima take (o la frase scelta). */
function playOrPause(b) {
  if (S.recorder) return;
  if (S.player) { stopPlayback(); paintListening(); return; }
  if (sentenceListen(b)) { listenSentence(); return; }
  const takes = M.takesOf(S.project, b.id), cur = S.takeAudio;
  const t = (cur && !cur.el.ended && takes.find(x => x.id === cur.take)) || takes[takes.length - 1];
  if (t) playTake(t); else note(uiText('Questo brano non ha ancora take da ascoltare.'));
}
async function playTake(t) {
  const cur = S.takeAudio;
  if (cur && cur.take === t.id && cur.el.src) {
    if (!cur.el.paused) { cur.el.pause(); return; }
    stopPlayback();
    hooks.diaryQuiet();
    await cur.el.play().catch(() => {});
    return;
  }
  if (S.retake && !undecidedTries()) { letGo(); renderRecord(); } // si ascolta la take intera: la frase scelta si lascia
  await listenTo(t.id, async () => ((await store.getAudio(t.audio)) || {}).blob);
}
/**
 * Fa partire un ascolto. take: la riga da seguire, '' se è solo un pezzo (retake.js); read dà il suono, in un file. Restituisce
 * l'elemento che suona, o null se non è partito.
 */
export async function listenTo(take, read) {
  stopPlayback();
  stopTakeAudio();
  hooks.diaryQuiet();
  const el = new Audio(), still = () => !!S.takeAudio && S.takeAudio.el === el;
  S.takeAudio = { take, el }; // da subito: se mentre si legge il file si cambia documento, o si ascolta altro, non parte più
  for (const e of ['play', 'pause', 'timeupdate', 'ended']) el.addEventListener(e, () => { if (still()) paintListening(); });
  paintListening();
  try {
    const sound = await read();
    if (!still()) return null;
    if (!sound) { stopTakeAudio(); note(uiText('Audio della take non trovato in questo browser.')); return null; }
    el.src = URL.createObjectURL(sound);
    await A.start(el, still);
    return still() ? el : null;
  } catch (e) {
    if (!still() || e.name === 'AbortError') return null; // fermata appena partita
    stopTakeAudio();
    note(uiText('Impossibile ascoltare la take: ') + (e.message || e));
    return null;
  }
}
export function stopTakeAudio() {
  endTest(); // anche ciò che si è detto per provare
  const cur = S.takeAudio;
  if (cur) {
    S.takeAudio = null;
    try { cur.el.pause(); } catch (e) { /* già fermo */ }
    URL.revokeObjectURL(cur.el.src);
  }
  paintListening();
}
/** Che cosa si sta ascoltando: nelle righe delle take, nel copione e nel pulsante della barra. */
export function paintListening() {
  const cur = S.takeAudio, live = !!cur && !!cur.el.src && !cur.el.ended, on = live && !cur.el.paused; // live: cominciata e non finita
  const write = (e, text) => { if (e.textContent !== text) e.textContent = text; };
  for (const row of document.querySelectorAll('#hsRecord .hs-take')) {
    const open = !!cur && row.dataset.take === cur.take, [seek, play] = ['.hs-take-seek', '.hs-take-play'].map(s => row.querySelector(s)), long = +seek.max;
    const at = open ? Math.min(cur.el.currentTime, long) : 0, does = !open || !live ? uiText('Ascolta') : on ? uiText('Pausa') : uiText('Riprendi');
    row.classList.toggle('open', open);
    row.classList.toggle('playing', open && on);
    write(row.querySelector('.hs-take-time'), clock(open ? at : long));
    seek.hidden = !open;
    if (!seek.matches(':active')) seek.value = at; // mentre lo si trascina segue la mano
    seek.setAttribute('aria-valuetext', uiText`${clock(at)} di ${clock(long)}`);
    play.title = does;
    play.setAttribute('aria-label', does);
  }
  if (context && !S.player) { if (S.lastStatus === context) setStatus(''); context = null; }
  paintSentence();
  const main = $('#hsPlayLast'), b = main && S.resolved.brani.find(x => x.id === S.selected), part = b && sentenceListen(b);
  if (!main) return;
  const [sign, text, title, more = ''] = S.player ? ['■', uiText('Ferma'), uiText("Ferma l'ascolto nel contesto (Spazio)")] : part ? (on ? ['■', uiText('Ferma'), uiText("Ferma l'ascolto (Spazio)")] : ['▶', ...part]) : on ? ['❚❚', uiText('Pausa'), uiText('Metti in pausa la take che stai ascoltando (Spazio)')]
    : live ? ['▶', uiText('Riprendi'), uiText('Riprendi la take che stavi ascoltando (Spazio)')] : ['▶', uiText("Ascolta l'ultima"), uiText("Ascolta l'ultima take di questo brano (Spazio)")];
  write(main.children[0], sign);
  [text, more].forEach((t, i) => write(main.children[1].children[i], t));
  main.title = title;
  main.setAttribute('aria-pressed', String(on || !!S.player));
}

/** Scorciatoie: elenco consultabile e disattivabile. */
function keysPanel(prefs) {
  const row = (k, t) => h('li', {}, h('span', { class: 'hs-keys-k', html: k }), h('span', {}, t));
  return h('details', { class: 'hs-keys', id: 'hsKeysHelp', open: S.keysOpen || null, ontoggle: e => { S.keysOpen = e.target.open; } },
    h('summary', {}, uiText('Scorciatoie da tastiera')),
    h('label', { class: 'hs-check' }, h('input', { type: 'checkbox', id: 'hsKeysOn', checked: prefs.keys, onchange: e => { savePrefs(p => { p.keys = e.target.checked; }); renderRecord(); } }), h('span', {}, uiText('Usa le scorciatoie in Registrazione'))),
    h('ul', { class: 'hs-keys-list' },
      row('<kbd>←</kbd> <kbd>→</kbd>', uiText('brano precedente / successivo')),
      row('<kbd>R</kbd>', uiText('registra; con una frase scelta, solo quella')),
      row('<kbd>F</kbd>', uiText('sceglie una frase da rifare: quella che ascolti, o la prima')),
      row('<kbd>↑</kbd> <kbd>↓</kbd>', uiText('con una frase scelta: quella prima, o quella dopo; con Maiusc ne aggiunge')),
      row(uiText('<kbd>Invio</kbd>'), uiText('tiene la frase rifatta')),
      row('<kbd>Spazio</kbd>', uiText("ascolta l'ultima take; mentre ascolti, pausa e ripresa; registrando, pausa e ripresa della stessa take")),
      row('<kbd>Maiusc</kbd>+<kbd>Spazio</kbd>', uiText('ferma e salva la take')),
      row(uiText('<kbd>→</kbd> registrando'), uiText('con «Brani di seguito»: salva la take e continua nel brano successivo')),
      row('<kbd>Esc</kbd>', uiText('lascia la frase scelta; esce dalla concentrazione (mai durante una registrazione)'))),
    h('p', { class: 'hs-hint' }, uiText('I tasti non agiscono mentre scrivi in un campo, usi un menu o una finestra di dialogo. Esc e Spazio non fermano mai una registrazione.')));
}

/**
 * Scorciatoie di Registrazione. Non intercettano nulla nei campi di testo,
 * nei controlli nativi (cursori, selettori), nei menu e nelle finestre
 * di dialogo; su un pulsante Spazio e Invio restano quelli del pulsante.
 */
function onRecordKey(e) {
  if (S.view !== 'registrazione' || !ready() || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!S.resolved || !S.resolved.brani.length || !recPrefs().keys) return;
  if (document.querySelector('.modal.open, dialog[open], #settingsPanel.open, [role="menu"]:not([hidden]), #hsRecord details.hs-menu[open]')) return;
  const a = document.activeElement;
  if (a && a.closest && a.closest('#hsDiary')) return; // nel diario i tasti sono del diario
  const k = e.key === ' ' || e.key === 'Spacebar' ? 'Space' : e.key;
  if (a && a.closest && a.closest('input, textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="listbox"], [role="slider"], dialog')) return;
  if (a && a.closest && a.closest('button, summary, a[href], label') && (k === 'Space' || k === 'Enter')) return;
  const rec = S.recorder;
  const b = S.resolved.brani.find(x => x.id === S.selected);
  if (!b) return;
  const take = fn => { e.preventDefault(); if (!e.repeat) fn(); };
  if (!rec && sentenceKey(k, e, b, take)) return;
  if (k === 'Escape') {
    if (rec) { e.preventDefault(); note(rec.redo ? uiText('La registrazione continua: per fermarla usa «Ferma e riascolta» (Maiusc+Spazio).') : uiText('La registrazione continua: per fermarla usa «Ferma e salva» (Maiusc+Spazio).')); return; }
    if (S.recFocus) take(toggleFocus);
    return;
  }
  if (k === 'Space') {
    if (e.shiftKey) { if (rec) take(() => stopRecording()); else e.preventDefault(); return; }
    if (rec) take(() => (rec.counting ? note(uiText('Conto alla rovescia: la registrazione parte allo zero.')) : togglePause()));
    else take(() => playOrPause(b));
    return;
  }
  if (e.shiftKey) return;
  if (k === 'ArrowRight' || k === 'ArrowLeft') {
    const d = k === 'ArrowRight' ? 1 : -1;
    take(() => {
      if (rec) {
        if (rec.redo) note(uiText('Stai rileggendo una frase: prima ferma la registrazione (Maiusc+Spazio).'));
        else if (d < 0) note(uiText('Durante la registrazione non si torna indietro: ferma e salva, poi scegli il brano.'));
        else if (rec.mode === 'consecutive') recordNext();
        else note(uiText('Per passare al brano successivo senza fermarti serve «Brani di seguito», da scegliere prima. Ora: Maiusc+Spazio ferma e salva.'));
        return;
      }
      const x = S.resolved.brani[b.index + d];
      if (x) goBrano(x.id); else note(d > 0 ? uiText('È l\'ultimo brano.') : uiText('È il primo brano.'));
    });
    return;
  }
  if (k === 'r' || k === 'R') take(() => { if (!rec) startRecording(b); });
}
document.addEventListener('keydown', onRecordKey);

// ------------------------------------------------------------------ copione annotato
// Grammatica del copione (Registrazione e partitura stampabile):
//   parole        il testo del brano, mai interrotto da descrizioni lunghe;
//   segni         «/» respiro o pausa breve, «//» pausa espressiva,
//                 sottolineatura spessa per l'enfasi;
//   note          interpretazione su una parte: porzione punteggiata con un
//                 numero, la nota sul margine destro (sotto il paragrafo se lo
//                 spazio non basta); la nota sul brano intero sta sopra il testo;
//   regia sonora  ogni effetto è un piccolo marcatore numerato nel punto in cui
//                 vale (inizio, punto del testo, fine): la descrizione è sotto il
//                 brano con lo stesso numero; «//» accanto al marcatore quando chi
//                 legge deve fermarsi per lasciare spazio al suono. Gli ambienti
//                 (riferiti al brano) sono solo nell'elenco.
// Nulla di questo entra nel documento né nelle sue esportazioni.
const EFFECT_WHEN = { inizio: uiText('all\'inizio del brano'), punto: uiText('in un punto del testo'), fine: uiText('alla fine del brano') };
function relationText(c) {
  if (M.cueRelation(c) !== 'spazio') return uiText('accompagna la voce');
  return c.position === 'punto' ? uiText('fermati e lascia sentire il suono') : c.position === 'fine' ? uiText('lascia spazio al suono: il brano successivo comincia dopo') : uiText('lascia spazio al suono: la voce comincia dopo (nel montaggio)');
}
const soundTitle = c => (c.note && String(c.note).trim()) || (c.sample && hooks.sampleById(c.sample) ? hooks.sampleById(c.sample).title : '') || M.CUE_TYPES[c.type].label;
/** Marcatore di un effetto: simbolo e numero (con «//» se chi legge deve fermarsi). */
function fxChip(c, n, where) {
  const stop = where === 'punto' && M.cueRelation(c) === 'spazio';
  return h('span', { class: 'hs-sc-fx' + (stop ? ' hs-sc-space' : ''), 'data-fx': String(n), title: uiText`Effetto ${n}: ${soundTitle(c)} — ${relationText(c)}`, 'aria-label': uiText`Effetto ${n}${stop ? uiText(', fermati') : ''}`, html: sicon('effetto') + `<b>${n}</b>` + (stop ? '<i class="hs-sc-stop" aria-hidden="true">//</i>' : '') });
}

/**
 * Costruisce il copione di un brano. Restituisce gli elementi da comporre:
 * general (note sul brano intero), body (testo con segni e note a margine),
 * sound (regia sonora), legend (segni presenti), lost (da riposizionare),
 * notes (quante note a margine), e used (segni presenti, per la stampa).
 */
export function buildScript(b, { print = false } = {}) {
  const text = S.resolved.text;
  const cues = S.project.cues.filter(c => c.brano === b.id);
  const marks = (S.resolved.marks || []).filter(m => m.brano && m.brano.id === b.id && !m.outside);
  const inline = new Set(marks.map(m => m.cue.id));
  const used = new Set();
  // Effetti in ordine di lettura: inizio, punti nel testo, fine.
  const fx = [
    ...cues.filter(c => c.type === 'effetto' && c.position !== 'fine' && c.position !== 'punto').map(c => ({ cue: c, s: b.s, kind: 'point', where: 'inizio' })),
    ...marks.filter(m => m.cue.type === 'effetto').map(m => ({ ...m, where: 'punto' })),
    ...cues.filter(c => c.type === 'effetto' && c.position === 'fine').map(c => ({ cue: c, s: b.e, kind: 'point', where: 'fine' }))
  ];
  const fxNum = new Map(fx.map((m, i) => [m.cue.id, i + 1]));
  // Note interpretative locali (parte del testo; enfasi o pausa con una nota): numerate nell'ordine del testo.
  const noted = marks.filter(m => (m.cue.type === 'interpretazione' && m.cue.scope === 'testo') || ((m.cue.type === 'respiro' || m.cue.scope === 'enfasi') && String(m.cue.note || '').trim()));
  const noteNum = new Map(noted.map((m, i) => [m.cue.id, i + 1]));
  const ref = n => h('sup', { class: 'hs-sc-ref', 'data-note': String(n), 'aria-label': uiText`nota ${n}` }, String(n));
  // Promemoria degli Appunti scritti per la lettura: segnati con una lettera
  // (le note interpretative hanno un numero), in verde salvia, a margine.
  const preps = notesOfBrano(b).filter(p => String(p.note.reminder || '').trim())
    .map((p, i) => ({ ...p, s: Math.max(b.s, p.s), e: Math.min(b.e, p.e), key: PREP_KEYS[i] || `a${i + 1}` }));
  const pref = k => h('sup', { class: 'hs-sc-ref hs-sc-pref', 'data-note': k, 'aria-label': uiText`promemoria ${k}` }, k);

  // Punti del testo in cui cambia qualcosa.
  const points = [...fx.filter(m => m.where !== 'punto'), ...marks.map(m => (m.cue.type === 'effetto' ? { ...m, where: 'punto' } : m))];
  // Le frasi che si possono rifare (retake.js): ognuna sta in un elemento suo, con i segni che ha dentro; quelli fra due frasi no.
  const phrases = (print ? [] : redoable(b)).map(({ s, e }) => ({ s: b.s + s, e: b.s + e })), phraseOf = new Map(); // nodo → la sua frase
  const cuts = new Set([b.s, b.e]);
  for (const m of points) { cuts.add(Math.max(b.s, Math.min(b.e, m.s))); if (m.kind === 'span') cuts.add(Math.max(b.s, Math.min(b.e, m.e))); }
  for (const p of [...preps, ...phrases]) { cuts.add(p.s); cuts.add(p.e); }
  const at = [...cuts].sort((x, y) => x - y);
  const paras = [{ nodes: [], notes: [] }];
  const cur = () => paras[paras.length - 1];
  const pointsAt = x => points.filter(m => m.kind === 'point' && Math.max(b.s, Math.min(b.e, m.s)) === x).sort((p, q) => (p.where === 'fine') - (q.where === 'fine'));
  const spansOver = (x, y) => marks.filter(m => m.kind === 'span' && m.s <= x && y <= m.e);
  const pointEl = m => {
    const c = m.cue;
    if (c.type === 'effetto') { used.add(M.cueRelation(c) === 'spazio' && m.where === 'punto' ? 'fx-stop' : 'fx'); return [fxChip(c, fxNum.get(c.id), m.where)]; }
    const br = M.BREATH[c.level] || M.BREATH.breve;
    used.add(br.mark);
    const out = [h('b', { class: 'hs-sc-breath' + (br.mark.length > 1 ? ' hs-sc-long' : ''), title: br.label, 'aria-label': br.label }, br.mark)];
    if (noteNum.has(c.id)) { out.push(ref(noteNum.get(c.id))); cur().notes.push(c); used.add('nota'); }
    return out;
  };
  const started = new Set();
  for (let i = 0; i < at.length; i++) {
    const x = at[i], within = phrases.findIndex(p => p.s < x && x < p.e);
    for (const m of pointsAt(x)) for (const node of pointEl(m)) { cur().nodes.push(node); phraseOf.set(node, within); }
    if (i === at.length - 1) break;
    const y = at[i + 1], phrase = phrases.findIndex(p => p.s <= x && y <= p.e);
    const spans = spansOver(x, y);
    const prepsHere = preps.filter(p => p.s <= x && y <= p.e);
    text.slice(x, y).split('\n').forEach((part, k) => {
      if (k > 0) paras.push({ nodes: [], notes: [] });
      if (!part) return;
      let node = document.createTextNode(part);
      for (const p of prepsHere) {
        const first = !started.has(p.note.id);
        started.add(p.note.id);
        used.add('prep');
        node = h('span', { class: 'hs-sc-prep', 'data-note': p.key }, node);
        if (first) { node = h('span', { class: 'hs-sc-anchor' }, pref(p.key), node); cur().notes.push({ prep: p }); }
      }
      for (const m of spans) {
        const c = m.cue, n = noteNum.get(c.id);
        const first = !started.has(c.id);
        started.add(c.id);
        if (c.scope === 'enfasi') { used.add('enfasi'); node = h('span', { class: 'hs-sc-emph', title: uiText('Enfasi') + (c.note ? ': ' + c.note : ''), 'data-note': n ? String(n) : null }, node); }
        else { used.add('nota'); node = h('span', { class: 'hs-sc-note', 'data-note': String(n), title: c.note }, node); }
        if (first && n) { node = h('span', { class: 'hs-sc-anchor' }, ref(n), node); cur().notes.push(c); }
      }
      cur().nodes.push(node);
      phraseOf.set(node, phrase);
    });
  }
  const byPhrase = nodes => {
    const out = [];
    for (const node of nodes) {
      const n = phraseOf.get(node), last = out[out.length - 1];
      if (n < 0) out.push(node); else if (last && last.of === n) last.append(node); else out.push(Object.assign(h('span', { class: 'hs-sc-s', 'data-s': String(n) }, node), { of: n }));
    }
    return out;
  };
  const noteEl = c => c.prep ? h(print ? 'div' : 'aside', { class: 'hs-sc-mnote hs-sc-mnote-prep', 'data-note': c.prep.key, 'aria-label': uiText('Promemoria dagli Appunti') },
    h('span', { class: 'hs-sc-ref hs-sc-pref' }, c.prep.key),
    h('span', { class: 'hs-sc-mnote-text' }, h('span', { class: 'hs-sc-prep-kind' }, uiText('Promemoria ')), c.prep.note.reminder)) : h(print ? 'div' : 'aside', { class: 'hs-sc-mnote', 'data-note': String(noteNum.get(c.id)) },
    h('span', { class: 'hs-sc-ref' }, String(noteNum.get(c.id))),
    h('span', { class: 'hs-sc-mnote-text' }, c.type === 'respiro' ? `${(M.BREATH[c.level] || M.BREATH.breve).mark} ${c.note}` : c.note || uiText('Enfasi')));
  const rows = [];
  for (const p of paras) {
    if (!p.nodes.some(n => n.nodeType !== 3 || n.data.trim())) continue;
    // In stampa le note precedono il paragrafo e vanno a margine (float).
    if (print) rows.push(h('div', { class: 'hs-sc-para' }, ...p.notes.map(noteEl), h('p', {}, ...p.nodes)));
    else { rows.push(h('p', {}, ...byPhrase(p.nodes))); for (const c of p.notes) rows.push(noteEl(c)); }
  }
  const body = h('div', { class: 'hs-reading-text hs-script', lang: HSW.writingLanguage }, ...rows);
  if (!print && (noted.length || preps.length)) wireMargin(body);
  if (phrases.length) wireSentences(body);

  const general = cues.filter(c => c.type === 'interpretazione' && !M.cueAnchorKind(c) && String(c.note || '').trim());
  const generalEl = general.length ? h('div', { class: 'hs-direction' }, h('span', {}, uiText('Come leggerlo')), ...general.map(c => h('p', {}, c.note))) : null;

  // Regia sonora: effetti (con il numero del marcatore), ambienti, pause di montaggio.
  const ambienti = cues.filter(c => c.type === 'ambiente');
  const pauses = cues.filter(c => c.type === 'pausa');
  const soundItems = [
    ...fx.map((m, i) => h('li', { class: 'hs-regia-fx', 'data-fx': String(i + 1) }, fxChip(m.cue, i + 1, m.where),
      h('span', {}, h('strong', {}, uiText`Effetto ${EFFECT_WHEN[m.where]}: `), soundTitle(m.cue), h('em', {}, ` — ${relationText(m.cue)}`)))),
    ...ambienti.map(c => h('li', { class: 'hs-regia-amb' }, h('span', { class: 'hs-sc-amb', html: sicon('ambiente'), 'aria-hidden': 'true' }),
      h('span', {}, h('strong', {}, uiText`Ambiente ${(+c.span || 1) > 1 ? uiText`per ${c.span} brani` : uiText('per tutto il brano')}: `), soundTitle(c)))),
    ...pauses.map(c => h('li', { class: 'hs-regia-pausa' }, h('span', { class: 'hs-sc-amb', html: sicon('pausa'), 'aria-hidden': 'true' }),
      h('span', {}, h('strong', {}, uiText('Pausa nel montaggio: ')), uiText`${String(+c.duration || 0).replace('.', uiText(','))} s ${c.position === 'prima' ? uiText('prima') : uiText('dopo')} il brano (la aggiunge il montaggio)`)))
  ];
  const sound = soundItems.length ? h(print ? 'div' : 'section', { class: 'hs-regia', 'aria-label': uiText('Regia sonora') }, h('h4', {}, uiText('Regia sonora')), h('ul', {}, ...soundItems)) : null;

  // Indicazioni il cui punto o la cui parte non è nel testo del brano.
  const lostCues = cues.filter(c => M.cueAnchorKind(c) && !inline.has(c.id));
  const lost = lostCues.length ? h('p', { class: 'hs-script-lost hs-warn' }, uiText`Da riposizionare nella Partitura: ${lostCues.map(c => cueSummary(c).title).join('; ')}.`) : null;

  const L = [
    used.has('/') ? h('span', {}, h('b', { class: 'hs-sc-breath' }, '/'), uiText(' respiro o pausa breve')) : null,
    used.has('//') ? h('span', {}, h('b', { class: 'hs-sc-breath' }, '//'), uiText(' pausa espressiva')) : null,
    used.has('enfasi') ? h('span', {}, h('span', { class: 'hs-sc-emph' }, uiText('parola')), uiText(' enfasi')) : null,
    used.has('nota') ? h('span', {}, h('span', { class: 'hs-sc-note' }, h('sup', { class: 'hs-sc-ref' }, '1'), uiText('parte')), uiText(' nota per la lettura')) : null,
    used.has('fx') ? h('span', {}, h('span', { class: 'hs-sc-fx', html: sicon('effetto') + '<b>1</b>' }), uiText(' effetto (descritto sotto)')) : null,
    used.has('fx-stop') ? h('span', {}, h('span', { class: 'hs-sc-fx hs-sc-space', html: sicon('effetto') + '<b>1</b><i class="hs-sc-stop">//</i>' }), uiText(' fermati: lascia spazio al suono')) : null,
    used.has('prep') ? h('span', {}, h('span', { class: 'hs-sc-prep' }, h('sup', { class: 'hs-sc-ref hs-sc-pref' }, 'a'), uiText('parte')), uiText(' promemoria dagli Appunti')) : null
  ].filter(Boolean);
  const legend = L.length ? h('p', { class: 'hs-script-legend', 'aria-label': uiText('Legenda dei segni') }, ...L,
    used.has('/') || used.has('//') || used.has('fx-stop') ? h('span', { class: 'hs-hint' }, uiText('Le pause le fai tu leggendo: nel montaggio non si aggiunge silenzio.')) : null) : null;
  return { general: generalEl, body, sound, legend, lost, notes: noted.length + preps.length, used };
}
const PREP_KEYS = 'abcdefghijklmnopqrstuvwxyz';

/**
 * «Prima di leggere»: gli appunti sul testo del brano (anche quelli che
 * proseguono in un altro brano), con risposta e fonte; quelli ancora da
 * verificare sono segnati, senza bloccare nulla. Richiudibile (la scelta
 * resta); durante una registrazione è chiusa, per non spostare il copione;
 * in Concentrazione non c'è. Nessun avviso, nessuna domanda.
 */
function prepSection(b, prefs, recording) {
  const list = notesOfBrano(b);
  if (!list.length) return null;
  const todo = list.filter(p => M.noteStatus(p.note) === 'verificare').length;
  const text = S.resolved.text;
  const sec = h('details', { class: 'hs-prep', id: 'hsPrep', open: prefs.prep && !recording },
    h('summary', {}, h('span', { class: 'hs-prep-title' }, uiText('Prima di leggere')),
      h('span', { class: 'hs-prep-count' }, `${list.length === 1 ? uiText('1 appunto') : list.length + ' appunti'}`),
      todo ? h('span', { class: 'hs-prep-todo' }, h('i', { 'aria-hidden': 'true' }, '?'), uiText` ${todo} da verificare`) : null),
    h('ul', { class: 'hs-prep-list' }, ...list.map(p => {
      const n = p.note, st = M.noteStatus(n), T = M.NOTE_STATUS[st];
      const ref = text.slice(p.s, p.e).replace(/\s+/g, ' ').trim();
      const beyond = p.s < b.s || p.e > b.e;
      return h('li', { class: `hs-prep-item hs-prep-${st}`, 'data-note': n.id },
        h('p', { class: 'hs-prep-head' },
          h('span', { class: `hs-note-badge hs-note-badge-${st}`, 'aria-hidden': 'true' }, h('b', {}, String(p.n)), h('i', {}, T.mark)),
          h('span', { class: 'hs-prep-ref' }, `«${ref.length > 70 ? ref.slice(0, 69).trimEnd() + '…' : ref}»`),
          h('span', { class: `hs-note-status hs-note-status-${st}` }, T.label),
          beyond ? h('span', { class: 'hs-prep-beyond' }, uiText('prosegue in un altro brano')) : null),
        n.question ? h('p', { class: 'hs-prep-q' }, n.question) : null,
        n.answer ? h('p', { class: 'hs-prep-a' }, h('strong', {}, uiText('Risposta: ')), n.answer) : null,
        n.source ? h('p', { class: 'hs-prep-src' }, h('strong', {}, uiText('Fonte: ')), n.source) : null,
        n.reminder ? h('p', { class: 'hs-prep-rem' }, h('strong', {}, uiText('Nel copione: ')), n.reminder) : null);
    })));
  sec.addEventListener('toggle', () => { if (!recording) savePrefs(p => { p.prep = sec.open; }); });
  return sec;
}

/**
 * Note a margine: con spazio sufficiente stanno a destra del testo, allineate
 * al loro passaggio e senza sovrapporsi; altrimenti restano sotto il
 * paragrafo. Passando sulla nota (o sul passaggio) si evidenziano entrambi.
 */
const MARGIN_MIN = 700; // larghezza minima del copione per le note a margine
function wireMargin(body) {
  const layout = () => {
    if (!body.isConnected) return;
    // Il margine serve solo se accanto resta una colonna di testo comoda
    // (anche con il copione ingrandito: altrimenti le note vanno sotto).
    const cs = getComputedStyle(body);
    const fs = parseFloat(cs.fontSize) || 24, ns = parseFloat(cs.getPropertyValue('--hs-nscale')) || 1;
    const wide = body.clientWidth - 262 * ns >= Math.max(MARGIN_MIN - 262, 17 * fs);
    body.classList.toggle('hs-margin-on', wide);
    const notes = [...body.querySelectorAll('.hs-sc-mnote')];
    if (!wide) { for (const n of notes) n.style.top = ''; body.style.minHeight = ''; return; }
    const top0 = body.getBoundingClientRect().top;
    let bottom = -Infinity;
    for (const n of notes) {
      const r = body.querySelector(`.hs-sc-anchor .hs-sc-ref[data-note="${n.dataset.note}"], .hs-sc-ref[data-note="${n.dataset.note}"]`);
      const want = r ? r.getBoundingClientRect().top - top0 - 4 : 0;
      const y = Math.max(want, bottom + 8);
      n.style.top = y + 'px';
      n.classList.toggle('hs-sc-shifted', y > want + 2);
      bottom = y + n.offsetHeight;
    }
    body.style.minHeight = Math.max(0, bottom) + 'px';
  };
  const ro = new ResizeObserver(() => layout());
  ro.observe(body);
  requestAnimationFrame(layout);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(layout);
  const hi = (n, on) => body.querySelectorAll(`[data-note="${n}"]`).forEach(e => e.classList.toggle('hs-sc-hi', on));
  body.addEventListener('mouseover', e => { const t = e.target.closest('[data-note]'); if (t) hi(t.dataset.note, true); });
  body.addEventListener('mouseout', e => { const t = e.target.closest('[data-note]'); if (t) hi(t.dataset.note, false); });
}

// ------------------------------------------------------------------ le take di un brano
/** Le take del brano: sotto di lui nell'elenco (inList) o, dove non ci stanno, sotto la barra. */
function takesBox(b, takes, sel, rec, inList) {
  const hint = () => h('p', { class: 'hs-hint' }, uiText('Le registrazioni restano tutte finché non le elimini tu: potrai scegliere quella da usare.'));
  if (!takes.length) return !inList || !S.project.takes.length ? h('div', { class: 'hs-takes-box' }, hint()) : null; // nell'elenco lo si dice una volta sola
  const rows = h('ol', { class: 'hs-takes', 'aria-label': uiText('Take registrate') }, ...takes.map((t, i) => takeRow(b, t, i, t.id === sel, !!rec)));
  const link = rec ? null : hooks.diaryLink('take', b.id);
  return h('div', { class: 'hs-takes-box' }, inList ? null : h('div', { class: 'hs-takes-head' }, h('h3', {}, 'Take'), link), rows, inList ? link : null);
}
export const numbered = i => uiText`Take ${i + 1}`;
/** Da dove viene una take in cui si è rifatta una frase: «Da Take 2: frase 3 rifatta». */
function madeFrom(b, { redone: [{ from, sentences: [a, z] }] }) {
  const takes = M.takesOf(S.project, b.id), i = takes.findIndex(t => t.id === from), base = i < 0 ? '' : takes[i].name || numbered(i);
  const what = a === z ? uiText`frase ${a} rifatta` : uiText`frasi ${a}–${z} rifatte`;
  return base ? uiText`Da ${base}: ${what}` : what;
}
const takeName = (t, i) => h('span', { class: 'hs-take-name', id: 'hsTakeName-' + t.id, title: t.name || null }, t.name || numbered(i));

/** Una take: la si sceglie per il Montaggio, la si ascolta; il resto è nel suo menu. Sotto, solo ciò che di lei conviene sapere. */
function takeRow(b, t, i, chosen, recording) {
  const id = part => `hsTake${part}-${t.id}`, called = part => `${id(part)} ${id('Name')}`; // «Ascolta Take 2»: il nome si legge dov'è scritto, anche appena cambiato
  const peak = t.level ? t.level.peak : NaN, trimmed = voiceEdit(b, t), tp = trimmed ? null : trimProposal(t.analysis);
  const told = (cls, text, title) => h('span', { class: cls, title }, text);
  const notes = [
    t.textHash !== b.hash ? told('hs-warn', uiText('⚠ Testo cambiato dopo'), uiText('Il testo del brano è cambiato dopo questa registrazione: potrebbe non corrispondere più.')) : null,
    t.analysis && t.analysis.empty ? told('hs-warn', uiText('⚠ Nessun segnale'), uiText('La registrazione sembra vuota.')) : null,
    peak >= 0.999 ? told('hs-badge hs-badge-hot', uiText('satura'), uiText`Picco ${fmtDb(peak)}`) : peak < 0.1 ? told('hs-badge hs-badge-low', uiText('volume basso'), uiText`Picco ${fmtDb(peak)}`) : null,
    trimmed ? told('hs-take-trim', uiText('Silenzi tolti nel montaggio'), silences(trimmed)) : null
  ].filter(Boolean);
  // Il menu si chiude prima di agire: chi usa la tastiera torna sul suo pulsante, e lì ritorna anche da una conferma.
  const item = (part, pic, text, act, more) => menuItem(id(part), pic, text, () => { const keys = !!keyboardAt(); closeMenus(); if (keys) focusOn(id('Menu')); act(keys); }, more);
  const more = uiText('Altre operazioni sulla take');
  const menu = dropdown({ id: id('Menu'), cls: 'hs-more-menu hs-take-menu', end: true, label: more, title: more, html: sicon('more') },
    item('Context', sicon('mix'), uiText('Nel contesto'), () => playInContext(b, t), { desc: uiText('Con effetti, ambienti e brani vicini'), disabled: recording }),
    trimmed ? item('Trim', sicon('undo'), uiText('Ripristina i silenzi'), () => restoreTrim(b), { desc: silences(trimmed), 'data-trim': 'restore' })
      : tp ? item('Trim', icon('scissors'), uiText('Togli i silenzi'), () => applyTrim(b, t, tp), { desc: uiText`${silenceText(tp, t.analysis)}. La registrazione resta intera`, 'data-trim': 'apply' }) : null,
    item('Rename', icon('edit'), uiText('Rinomina'), keys => rename(t, i, keys)),
    item('Save', icon('download'), uiText('Scarica'), () => saveFile(b, t, i)),
    item('Delete', icon('trash'), uiText('Elimina'), () => deleteTake(b, t, i)),
    h('p', { class: 'hs-menu-note' },
      h('span', {}, `${num(t.duration, 1)} s` + (Number.isFinite(t.lufs) ? ` · ${num(t.lufs, 0)} LUFS` : '')),
      h('span', {}, `${t.source === 'file' ? uiText('file importato') : uiText('microfono')} · ${new Date(t.created).toLocaleString(uiText('it-IT'), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`),
      t.redone ? h('span', {}, madeFrom(b, t)) : null,
      t.input ? h('span', {}, uiText('Presa: ') + inputSummary(t.input)) : null));
  menu.firstElementChild.id = id('More');
  menu.firstElementChild.setAttribute('aria-labelledby', called('More'));
  return h('li', { class: 'hs-take' + (chosen ? ' chosen' : ''), 'data-take': t.id },
    h('label', { class: 'hs-take-pick', title: uiText('Usa questa take nel Montaggio') },
      h('input', { type: 'radio', name: 'hs-take', id: id('Use'), value: t.id, checked: chosen, 'aria-label': uiText('Usa nel Montaggio'), 'aria-labelledby': called('Use'), onchange: () => chooseTake(b.id, t.id) }),
      renaming && renaming.take === t.id ? renaming.field : takeName(t, i),
      chosen ? h('em', { class: 'hs-take-used' }, uiText('in uso')) : null),
    h('span', { class: 'hs-take-time' }),
    h('button', { class: 'hs-take-play', type: 'button', id: id('Play'), 'aria-labelledby': called('Play'), disabled: recording, onclick: () => playTake(t), html: sicon('play') + sicon('pausa') }),
    h('input', { class: 'hs-take-seek', type: 'range', id: id('Seek'), min: '0', max: String(t.duration), step: 'any', hidden: true, 'aria-label': uiText('Punto dell’ascolto'),
      oninput: e => { if (S.takeAudio) S.takeAudio.el.currentTime = +e.target.value; paintListening(); }, onchange: e => { if (!keyboardAt()) e.target.blur(); }, // lasciato il cursore, Spazio torna a ferma e riprendi
      onkeydown: e => { if (e.key === ' ') { e.preventDefault(); playTake(t); } } }),
    menu,
    notes.length ? h('p', { class: 'hs-take-notes' }, ...notes) : null);
}
const silences = e => uiText`${num(+e.trimIn || 0, 2)} s all'inizio, ${num(+e.trimOut || 0, 2)} s alla fine`;
// Scorrendo, il menu aperto resta accanto alla sua take.
document.addEventListener('scroll', () => { const d = document.querySelector('.hs-take-menu[open]'); if (d) place(d); }, true);

let renaming = null; // { take, field }: il nome che si sta scrivendo. Il campo resta lo stesso anche se intanto la pagina si ridisegna
/** Il nome si cambia dov'è scritto: Invio, o uscire dal campo, lo conferma; Esc lascia quello di prima. */
function rename(t, i, keys) {
  const done = (e, save) => { e.preventDefault(); named(save); if (keys) focusOn('hsTakeMenu-' + t.id); };
  const field = h('input', { class: 'hs-take-field', id: 'hsTakeField', type: 'text', value: t.name || '', placeholder: numbered(i), 'aria-label': uiText('Nome della take'), maxlength: '60', autocomplete: 'off',
    onblur: () => named(true), onkeydown: e => { if (!e.isComposing && (e.key === 'Enter' || e.key === 'Escape')) done(e, e.key === 'Enter'); } });
  renaming = { take: t.id, field };
  $('#hsTakeName-' + t.id).replaceWith(field);
  field.focus({ preventScroll: true });
  field.select();
}
/** Torna il nome al posto del campo, e solo quello: ridisegnando si perderebbe il clic con cui lo si è lasciato. */
function named(save) {
  if (!renaming) return;
  const { take, field } = renaming, t = S.project.takes.find(x => x.id === take), name = field.value.trim();
  renaming = null;
  if (!t) return; // intanto è stata eliminata
  if (save && name !== (t.name || '')) { t.name = name; persist(); }
  field.replaceWith(takeName(t, M.takesOf(S.project, t.brano).indexOf(t)));
}
async function saveFile(b, t, i) {
  const { title } = core.docs.docs.find(d => d.id === S.project.docId) || {}, name = core.slugify(`${title || ''} ${b.letter} ${t.name || numbered(i)}`);
  const r = await store.getAudio(t.audio).catch(() => null);
  if (r) download(r.blob, `${name}.${extOf(r.mime || r.blob.type)}`); else note(uiText('Audio della take non trovato in questo browser.'));
}

export function setStatus(msg, kind = '', brano = S.selected) {
  S.lastStatus = { msg, kind, brano };
  const s = $('#hsRecStatus');
  if (s) { s.textContent = msg; s.className = 'hs-status ' + kind; }
  return s;
}

// ------------------------------------------------------------------ livello
// Storia dei picchi (20 al secondo): serve alla forma d'onda e a distinguere
// le pause volute dai problemi del microfono (vedi levels.js).
const levelState = { history: [], hot: 0, cls: { hadSpeech: false, hadSignal: false } };
export function resetLevels() { levelState.history = []; levelState.hot = 0; levelState.cls = { hadSpeech: false, hadSignal: false }; }
/** Il microfono si è chiuso: livello, onda e messaggio tornano a riposo. */
export function clearLevel() {
  resetLevels();
  drawWave();
  const m = $('#hsMeter'), msg = $('#hsLevelMsg');
  if (m) m.style.width = '0';
  if (msg) { msg.textContent = ''; msg.className = 'hs-level-msg'; }
}
/** Mostra il livello e restituisce che cosa se ne capisce (vedi classifyLevel). */
export function showLevel(v) {
  // Nella barra e, se è aperto, nell'elenco dei microfoni (devices.js).
  for (const m of document.querySelectorAll('#hsMeter, #hsHearMeter')) m.style.width = Math.min(100, Math.round(Math.sqrt(v) * 100)) + '%';
  const now = performance.now();
  if (v >= HOT) levelState.hot = now;
  const hist = levelState.history;
  hist.push(v);
  if (hist.length > WAVE_SECONDS / STEP * 4) hist.splice(0, hist.length - WAVE_SECONDS / STEP);
  drawWave();
  const msg = $('#hsLevelMsg'), r = classifyLevel(hist, STEP, levelState.cls, now - levelState.hot < 1500);
  if (msg && msg.textContent !== r.text) { msg.textContent = r.text; msg.className = 'hs-level-msg ' + r.kind; }
  return r;
}
/** Forma d'onda scorrevole degli ultimi secondi (inviluppo dei picchi). */
function drawWave() {
  const cv = $('#hsRecWave');
  if (!cv || !cv.getContext) return;
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, n = WAVE_SECONDS / STEP;
  const hist = levelState.history.slice(-n);
  g.clearRect(0, 0, W, H);
  const bw = W / n;
  hist.forEach((v, i) => {
    const a = Math.min(1, Math.sqrt(v)) * (H / 2 - 1);
    g.fillStyle = v >= HOT ? '#C8412B' : v < 0.03 ? '#9DB3BC' : '#1E6078';
    g.fillRect(W - (hist.length - i) * bw, H / 2 - a, Math.max(1, bw - 0.6), Math.max(1, a * 2));
  });
}

export const micError = e => (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError'))
  ? uiText('Il browser non ha concesso il microfono. Consenti l\'accesso dall\'icona nella barra degli indirizzi, oppure importa un file audio.')
  : (e && e.name === 'NotFoundError') ? uiText('Nessun microfono trovato. Collegane uno oppure importa un file audio.')
    : uiText('Impossibile usare il microfono: ') + ((e && e.message) || e);

// ------------------------------------------------------------------ registrazione
// Due modi: una take alla volta (MediaRecorder, come sempre) oppure
// consecutiva (presa continua in PCM con tagli esatti, vedi audio.js
// startCapture): → chiude la take del brano, la salva e prosegue nel
// successivo senza fermare il microfono.
// Una frase da rifare (redo, vedi retake.js) è sempre una cosa sola: prima si
// sente la fine di ciò che la precede, e la ripresa parte lì.
const micRefused = e => !!e && /NotAllowed|Security|NotFound|NotReadable|Overconstrained/.test(e.name);
export async function startRecording(b, redo = null) {
  if (S.recorder || S.recStarting) return; // pressioni ripetute
  if (hooks.diaryBusy()) { note(uiText('È in corso una nota a voce nel diario: fermala, poi registra il brano.')); return; }
  hooks.diaryQuiet();
  stopMonitor();
  stopPlayback();
  stopTakeAudio();
  const prefs = recPrefs();
  const consecutive = !redo && prefs.consecutive, project = S.project, lead = redo && leadOf(redo);
  S.recStarting = true;
  let mine = null;
  try {
    resetLevels();
    const opts = { onLevel: showLevel, mic: prefs.mic, deferStart: prefs.countdown || !!lead, onEnded: () => micLost(mine) };
    let rec;
    if (consecutive) {
      try { rec = await A.startCapture(opts); } catch (e) {
        if (micRefused(e)) throw e;
        throw Object.assign(new Error(uiText('la registrazione consecutiva non è disponibile in questo browser (') + (e.message || e) + uiText('): togli «Brani di seguito» per registrare una take alla volta')), { name: 'CaptureError' });
      }
    } else if (redo && A.captureSupported()) { // la presa continua comincia esatta: la prima parola non si perde
      try { rec = await A.startCapture(opts); } catch (e) { if (micRefused(e)) throw e; rec = await A.startRecording(opts); }
    } else rec = await A.startRecording(opts);
    // Il microfono si apre dopo un po' (il browser può chiedere il permesso): se intanto il documento è cambiato, o
    // è stato eliminato, questo brano non è di quello che si vede. E una frase da rifare si può aver lasciata.
    if (S.project !== project || !ready() || (redo && S.retake !== redo)) { rec.cancel(); return; }
    // La take appartiene a questo progetto e a questo brano anche se nel
    // frattempo si cambia documento.
    mine = S.recorder = { ...rec, pause: rec.pause, resume: rec.resume, get paused() { return rec.paused; }, mode: consecutive ? 'consecutive' : 'single', redo, brano: b.id, letter: b.letter, hash: b.hash, text: b.text, project: S.project, counting: lead ? Math.ceil(lead.seconds) : prefs.countdown ? 3 : 0, queue: Promise.resolve(), switching: false };
    S.recStarting = false; // da qui vale S.recorder
    if (consecutive) S.recSession = mine.session = { project: S.project, items: [], done: false };
    S.lastInput = rec.settings;
    settleDevices();
    HSW.setDirty(uiText('Registrazione'), uiText('Registrazione in corso: non ancora salvata'));
    if (lead) {
      renderRecord();
      setStatus(uiText('Prima senti la fine della frase precedente, poi leggi la parte accesa.'), 'live');
      await playLead(mine, lead);
      if (S.recorder !== mine) return; // annullato
      mine.counting = 0;
      rec.begin();
    } else if (prefs.countdown) {
      // Il microfono è già aperto (il livello si vede); la ripresa parte allo zero.
      renderRecord();
      setStatus(uiText('Pronti…'), 'live');
      for (let n = 3; n > 0; n--) {
        mine.counting = n;
        const t = $('#hsTimer'); if (t && S.recorder === mine) t.textContent = String(n);
        await new Promise(r => setTimeout(r, 1000));
        if (S.recorder !== mine) return; // annullato
      }
      mine.counting = 0;
      rec.begin();
    }
    S.recTimer = setInterval(() => { const t = $('#hsTimer'); if (t && S.recorder && !S.recorder.counting) t.textContent = fmtTime(S.recorder.elapsed()); }, 100);
    renderRecord();
    liveStatus(mine);
    readDevices(); // se il permesso al microfono è di adesso, i nomi ci sono solo ora
  } catch (e) {
    if (mine && S.recorder === mine) { S.recorder = null; mine.cancel(); renderRecord(); } // il microfono si è staccato durante il conto alla rovescia
    HSW.setDirty(uiText('Registrazione'), false);
    setStatus(micError(e), 'error');
  } finally { S.recStarting = false; }
}

/** Stato della registrazione in corso: a quale brano appartiene l'audio. */
function liveStatus(rec) {
  if (S.recorder !== rec) return;
  const fb = rec.settings && rec.settings.fallback;
  const who = rec.mode === 'consecutive' ? uiText` del brano ${rec.letter}` : '';
  const what = rec.paused ? uiText`In pausa: la take${who} resta aperta. Spazio o «Riprendi» per continuare.` : rec.redo ? uiText('Leggi la parte accesa, poi ferma.') + (fb ? uiText(' Microfono predefinito: quello scelto non è disponibile.') : '') : uiText`Registrazione in corso${who}${fb ? uiText(' con il microfono predefinito (quello scelto non è disponibile)') : ''}…`;
  setStatus(rec.paused && fb ? what + uiText(' Microfono predefinito: quello scelto non è disponibile.') : what, fb || rec.paused ? 'warn' : 'live', rec.brano);
}

function togglePause() {
  const rec = S.recorder;
  if (!rec || rec.counting || !rec.pause) return;
  if (rec.paused) rec.resume(); else rec.pause();
  renderRecord();
  liveStatus(rec);
}

/**
 * Registrazione consecutiva: chiude la take del brano corrente (il taglio è
 * esatto, la presa non si ferma), mostra subito il copione del successivo e
 * salva la take in coda. La conferma arriva solo a salvataggio avvenuto.
 */
function recordNext() {
  const rec = S.recorder;
  if (!rec || rec.mode !== 'consecutive' || rec.counting) return;
  if (rec.project !== S.project) return;
  const brani = S.resolved.brani;
  const cur = brani.find(x => x.id === rec.brano);
  const nb = cur && brani[cur.index + 1];
  if (!nb) { note(uiText('È l\'ultimo brano: «Ferma e salva» (Maiusc+Spazio) conclude la sessione.')); return; }
  if (rec.switching || rec.elapsed() < MIN_SEGMENT) { note(uiText`Un attimo: la take del brano ${rec.letter} è appena cominciata.`); return; }
  const seg = { brano: rec.brano, letter: rec.letter, hash: rec.hash, text: rec.text };
  rec.switching = true;
  const cut = rec.cut();
  Object.assign(rec, { brano: nb.id, letter: nb.letter, hash: nb.hash, text: nb.text });
  S.selected = nb.id;
  renderRecord();
  liveStatus(rec);
  const prev = M.takesOf(S.project, nb.id).length;
  if (prev) note(uiText`Il brano ${nb.letter} ha già ${prev === 1 ? uiText('una take') : prev + ' take'}: questa si aggiunge, le altre restano.`);
  arriving(rec.project, () => queueSegment(rec, seg, cut.then(s => { rec.switching = false; return s; })));
}

/** Salvataggi della sessione in ordine; un errore non tocca le take già salvate. */
function queueSegment(rec, seg, segPromise) {
  const item = { letter: seg.letter, brano: seg.brano, pending: true, ok: false, created: Date.now() };
  rec.session.items.push(item);
  refreshSession();
  rec.queue = rec.queue.then(async () => {
    let s;
    try { s = await segPromise; } catch (e) { s = null; }
    if (!s || !s.frames) { item.pending = false; item.error = uiText('nessun audio'); refreshSession(); return; }
    const r = await saveTake(s.blob, { brano: seg.brano, hash: seg.hash, text: seg.text, source: 'microfono', mime: 'audio/wav', name: '', project: rec.project, input: rec.settings, quiet: true });
    item.pending = false;
    if (r && r.take) { item.ok = true; item.duration = r.duration; }
    else { item.error = (r && r.error) || uiText('errore'); if (r && r.blob) { item.blob = r.blob; item.url = URL.createObjectURL(r.blob); } }
    refreshSession();
    if (rec.project === S.project && S.view === 'registrazione' && !(S.recorder === rec && S.recorder.switching)) refreshAfterSave();
  });
  return rec.queue;
}
function refreshSession() {
  const old = $('#hsRecSaved'), line = sessionLine();
  if (old && line) old.replaceWith(line);
  else if (old) old.remove();
  else if (line) { const m = $('.hs-console-msgs'); if (m) m.append(line); }
}
/** Dopo un salvataggio: aggiorna elenco e take senza disturbare la lettura. */
function refreshAfterSave() {
  if (S.view !== 'registrazione') return;
  if (S.recorder) {
    // Solo l'elenco dei brani (✓); il copione e i controlli restano.
    const list = $('#hsRecList');
    if (list) for (const btn of list.querySelectorAll('.hs-rec-item')) {
      const i = [...list.querySelectorAll('.hs-rec-item')].indexOf(btn), x = S.resolved.brani[i];
      const st = btn.querySelector('.hs-rec-state');
      if (x && st && M.selectedTake(S.project, x.id) && st.textContent === '○') { st.textContent = '✓'; st.className = 'hs-rec-state hs-ok'; st.title = uiText('Registrato'); }
    }
  } else renderRecord();
}

/** Il microfono si è interrotto durante la registrazione: si salva ciò che c'è. */
function micLost(rec) {
  if (!rec || S.recorder !== rec) return;
  const what = rec.mode === 'consecutive' ? uiText`del brano ${rec.letter}` : '';
  stopRecording().then(r => {
    if (rec.redo && S.retake === rec.redo) { setStatus(uiText('Il microfono si è interrotto (scollegato o permesso revocato): riprova, o scegline un altro.'), 'error'); return; }
    if ((r && r.error) || !own(rec.project)) return; // se non si è salvata lo si è già detto
    setStatus(uiText`Il microfono si è interrotto (scollegato o permesso revocato). La parte registrata ${what} è stata salvata se abbastanza lunga; le take precedenti restano.`.replace('  ', ' '), 'error');
  });
}

/**
 * Ferma e salva. Quando si cambia documento la registrazione viene staccata
 * subito dall'interfaccia (il microfono si chiude) e salvata nel suo progetto
 * in background: il cambio di documento non deve aspettarla. Restituisce { error }
 * se l'ultima voce non si è salvata.
 */
export async function stopRecording() {
  const rec = S.recorder;
  if (rec) return arriving(rec.project, () => closeRecording(rec));
}
async function closeRecording(rec) {
  clearInterval(S.recTimer);
  S.recorder = null;
  tellDevices(); // il microfono da usare adesso può non essere più quello con cui si registrava
  HSW.setDirty(uiText('Registrazione'), false);
  // Documento eliminato: la registrazione se ne va con lui, e il microfono si chiude.
  if (store.isDeleted(rec.project.docId)) { rec.cancel(); syncUndecided(); return; }
  if (rec.redo) return closeSentence(rec);
  if (rec.counting) { rec.cancel(); if (S.recSession && S.recSession.project === rec.project && !S.recSession.items.length) S.recSession = null; renderIfVisible(rec.project); setStatus(uiText('Registrazione annullata durante il conto alla rovescia.'), '', rec.brano); return; }
  if (rec.mode === 'consecutive') {
    // L'ultima take va in coda alle altre; poi il riepilogo della sessione.
    HSW.setDirty(uiText('Registrazione'), uiText('Ultima take da salvare'));
    const done = queueSegment(rec, { brano: rec.brano, letter: rec.letter, hash: rec.hash, text: rec.text }, rec.stop());
    renderIfVisible(rec.project);
    setStatus(uiText('Salvo l\'ultima take…'), '', rec.brano);
    await done;
    // Mentre l'ultima take si salvava può essere cominciata un'altra sessione: questa è chiusa, quella continua.
    if (!S.recorder) HSW.setDirty(uiText('Registrazione'), false);
    const s = rec.session;
    s.done = true;
    renderIfVisible(rec.project);
    if (!store.isDeleted(rec.project.docId)) {
      const ok = s.items.filter(i => i.ok), bad = s.items.filter(i => !i.ok), lost = bad.filter(i => i.blob);
      const msg = uiText`Sessione conclusa: ${ok.length ? (ok.length === 1 ? uiText('una take salvata') : uiText`${ok.length} take salvate`) + ` (${ok.map(i => i.letter).join(', ')})` : uiText('nessuna take salvata')}` + (bad.length ? uiText`; non salvate: ${bad.map(i => `${i.letter} (${i.error})`).join(', ')}.` : '.');
      if (lost.length) offerTakes(rec.project, msg, lost.map(i => [i.blob, sessionFile(i)]));
      if (own(rec.project) && !S.recorder) setStatus(msg, bad.length ? 'warn' : 'ok', S.selected);
      else if (!lost.length) core.notify(bad.length ? 'warning' : 'success', msg);
    }
    return s.items[s.items.length - 1];
  }
  let blob;
  try { blob = await rec.stop(); } catch (e) {
    const error = uiText('Registrazione non riuscita: ') + e.message;
    renderIfVisible(rec.project);
    if (own(rec.project)) setStatus(error, 'error', rec.brano); else core.notify('error', error);
    return { error };
  }
  renderIfVisible(rec.project);
  return saveTake(blob, { brano: rec.brano, hash: rec.hash, text: rec.text, source: 'microfono', mime: rec.mime, name: '', project: rec.project, input: rec.settings });
}
/**
 * Il documento che si vede è quello di questo progetto, e il suo progetto c'è? Solo allora un messaggio va accanto al copione:
 * altrove parlerebbe di un altro brano, o sparirebbe con la vista che si sta lasciando.
 */
const own = project => ready() && S.project.docId === project.docId;
/** Ridisegna solo se la vista mostra ancora il progetto a cui si riferisce l'operazione (anche se intanto è stato riletto). */
const renderIfVisible = (project = S.project) => { if (S.view === 'registrazione' && S.project && S.project.docId === project.docId) renderRecord(); };
/**
 * Voci che non si sono salvate e di cui non si è ancora deciso: audio → { docId, error }. Finché ce n'è una la barra in basso lo
 * dice, qualunque altra si salvi, e chiudendo la pagina si avvisa. Un documento eliminato si porta via le sue.
 */
const undecided = new Map();
function syncUndecided() {
  for (const [blob, { docId }] of undecided) if (store.isDeleted(docId)) undecided.delete(blob);
  const [first] = undecided.values();
  HSW.setFailed(uiText('Registrazioni'), first ? first.error : null);
}
/**
 * Registrazioni che non si è riusciti a salvare: una finestra le fa scaricare, dovunque si sia. Un avviso accanto al copione
 * non basta: sparisce cambiando brano, vista o documento, e con lui l'unico modo di riavere la voce. files: [[contenuto, nome]].
 * Chi sta esportando aspetta anche la risposta: la sua finestra coprirebbe questa.
 */
export async function offerTakes(project, text, files) {
  const { title } = core.docs.docs.find(d => d.id === project.docId) || {};
  if (await arriving(project, () => ask({ firm: true, title: files.length === 1 ? uiText('Registrazione non salvata') : uiText('Registrazioni non salvate'), text: [title ? h('p', {}, uiText`Documento «${title}».`) : null, h('p', {}, text)].filter(Boolean),
    ok: files.length === 1 ? uiText('Scarica la registrazione') : uiText('Scarica le registrazioni'), cancel: uiText('Chiudi') }))) for (const [blob, name] of files) download(blob, name);
  for (const [blob] of files) undecided.delete(blob); // scaricata o no, si è deciso: non c'è più nulla da salvare
  syncUndecided();
}

let importHere = ready; // il progetto per cui si sta scegliendo un file: intanto se ne può essere aperto un altro
export async function importTakeFile(file) {
  const still = importHere;
  importHere = ready;
  if (!still()) { tooLate(file); return; }
  const b = S.resolved.brani.find(x => x.id === S.importFor) || S.resolved.brani.find(x => x.id === S.selected);
  if (!b) return;
  if (!ACCEPT.test(file.name) && !/^audio\//.test(file.type)) { setStatus(uiText`«${file.name}» non sembra un file audio (formati: WAV, MP3, OGG, WebM, M4A, FLAC).`, 'error'); return; }
  if (file.size > 200 * 1024 * 1024) { setStatus(uiText`«${file.name}» è troppo grande (massimo 200 MB).`, 'error'); return; }
  if (file.size < 64) { setStatus(uiText`«${file.name}» è vuoto o incompleto.`, 'error'); return; }
  await arriving(S.project, () => saveTake(file, { brano: b.id, hash: b.hash, text: b.text, source: 'file', mime: file.type || mimeFromName(file.name), name: file.name.replace(/\.[^.]+$/, '') }));
}
const mimeFromName = n => ({ wav: 'audio/wav', wave: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac' }[(n.split('.').pop() || '').toLowerCase()] || 'application/octet-stream');

/**
 * Salva una take: conferma solo a scrittura avvenuta; se non riesce offre il
 * file. Con quiet (registrazione consecutiva) non dice nulla: restituisce
 * { take, duration } oppure { error, blob } e lo dice chi chiama, alla fine.
 * Se intanto il documento è stato eliminato non salva e non dice nulla: la voce andava eliminata con lui.
 * Finché la si legge e la si scrive la barra in basso dice che si sta salvando; se non riesce, che c'è una voce su cui decidere.
 * use: da subito è quella in uso, anche se il brano ne ha già una; more: altri dati della take (retake.js).
 */
export const saveTake = (blob, take) => HSW.trackSave(uiText('Registrazioni'), writeTake(blob, take)).finally(syncUndecided);
async function writeTake(blob, { brano, hash, text, source, mime, name, project = S.project, input = null, quiet = false, use = false, more = {} }) {
  const gone = () => store.isDeleted(project.docId), dropped = { error: uiText('il documento è stato eliminato'), blob: null };
  // Niente da conservare (un file che non è audio, una pressione per sbaglio): basta dirlo, accanto al copione se è ancora il suo.
  const fail = msg => {
    if (gone()) return dropped;
    if (!quiet) { if (own(project)) setStatus(msg, 'error', brano); else core.notify('error', msg); }
    return { error: msg, blob: null };
  };
  const unsaved = error => {
    if (gone()) return dropped;
    undecided.set(blob, { docId: project.docId, error });
    if (!quiet) {
      const msg = uiText('La take NON è stata salvata (') + error;
      renderIfVisible(project);
      if (own(project)) setStatus(msg + ').', 'error', brano);
      offerTakes(project, msg + uiText('). Scaricala per non perderla.'), [[blob, `take-${Date.now()}.${/ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : /mp4|m4a/.test(mime) ? 'm4a' : 'webm'}`]]);
    }
    return { error, blob };
  };
  if (!quiet && own(project)) setStatus(uiText('Salvataggio della take…'), '', brano);
  let buffer;
  try { buffer = await A.audioContext().decodeAudioData(await blob.arrayBuffer()); } catch (e) {
    return source === 'file' ? fail(uiText`Il file non è un audio leggibile da questo browser (${mime || uiText('formato sconosciuto')}).`) : unsaved(uiText('audio non leggibile'));
  }
  if (buffer.duration < 0.2) return fail(quiet ? uiText('troppo breve') : uiText('La registrazione è troppo breve (meno di 0,2 s): riprova.'));
  const lv = A.analyzeBuffer(buffer);
  const an = analyzeTake(Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), buffer.sampleRate);
  let lufs = null;
  try { lufs = +(await measureBuffer(buffer)).lufs.toFixed(2); if (!Number.isFinite(lufs)) lufs = null; } catch (e) { lufs = null; }
  if (gone()) return dropped;
  const audioId = M.uid('a');
  const take = { id: M.uid('t'), brano, audio: audioId, duration: buffer.duration, created: Date.now(), textHash: hash, textSnapshot: text, source, gain: 1, name: source === 'file' ? name : '', level: { peak: +lv.peak.toFixed(4), rms: +lv.rms.toFixed(4) }, lufs,
    analysis: { lead: an.lead, trail: an.trail, floorDb: an.floorDb, empty: an.empty }, ...(input ? { input } : {}), ...more };
  try {
    await store.putAudio({ id: audioId, docId: project.docId, blob, mime: (blob.type || mime || '').split(';')[0] || mime, duration: buffer.duration, name, kind: 'take', created: take.created });
    await inTurn(project, async now => { // leggendo il file si può aver lasciato il documento, ed esserci tornati
      const was = M.selectedTake(now, brano);
      now.takes.push(take);
      if (use || !now.selectedTakes[brano]) useTake(now, brano, take);
      try { if (!gone()) await writeProject(now); } catch (e) { // si toglie subito: la modifica seguente la salverebbe senza il suo file
        now.takes = now.takes.filter(t => t.id !== take.id);
        if (now.selectedTakes[brano] === take.id) { if (was) useTake(now, brano, was, take); else delete now.selectedTakes[brano]; } // altrimenti la prossima non si sceglierebbe da sé
        throw e;
      }
    });
    if (gone()) return dropped;
    store.requestPersistence();
  } catch (e) {
    store.deleteAudio(audioId).catch(() => {}); // senza la sua take non lo citerebbe nessuno
    const why = e.message || e.name;
    return unsaved(quiet ? uiText('scrittura non riuscita (') + why + ')' : why);
  }
  if (quiet) return { take, duration: buffer.duration };
  if (own(project)) { renderIfVisible(project); setStatus(feedback(take, buffer.duration, lv), takeKind(take, lv), brano); }
  else core.notify('success', uiText('La registrazione in corso è stata salvata nel suo progetto.'));
  return { take, duration: buffer.duration };
}

const num = (v, d = 1) => (+v).toFixed(d).replace('.', uiText(','));
/** Riscontro dopo la ripresa: durata, volume, picchi, silenzi, consigli. */
function feedback(t, duration, lv) {
  const parts = [`${num(duration, 1)} s`];
  if (Number.isFinite(t.lufs)) parts.push(uiText`volume ${num(t.lufs, 0)} LUFS`);
  parts.push(uiText`picco ${fmtDb(lv.peak)}`);
  let msg = uiText`Take salvata (${parts.join(' · ')}).`;
  const a = t.analysis || {};
  if (a.empty) return msg + uiText(' La registrazione sembra vuota: nessun segnale dal microfono. Controlla che sia collegato e non disattivato, poi riprova.');
  if (lv.peak >= 0.999) msg += uiText(' Attenzione: ci sono picchi saturi, valuta una nuova take più lontano dal microfono.');
  else if (lv.peak < 0.1) msg += uiText(' Il volume è basso: si può uniformare nel montaggio, ma una take più vicino al microfono suonerà meglio.');
  const tp = trimProposal(a);
  if (tp) msg += uiText` ${silenceText(tp, a)}: puoi toglierlo dal menu «⋯» della take.`;
  return msg;
}
const takeKind = (t, lv) => ((t.analysis && t.analysis.empty) ? 'error' : (lv.peak >= 0.999 || lv.peak < 0.1) ? 'warn' : 'ok');
const silenceText = (tp, a) => uiText('Silenzio ') + [tp.trimIn ? uiText`di ${num(a.lead, 1)} s all'inizio` : '', tp.trimOut ? uiText`di ${num(a.trail, 1)} s alla fine` : ''].filter(Boolean).join(uiText(' e '));

// ------------------------------------------------------------------ silenzi ai bordi
// Il taglio è un override della voce nel montaggio, legato a questa take:
// l'originale resta intatto e si ripristina con un clic.
const voiceEdit = (b, t) => { const e = S.project.edits['v-' + b.id]; return e && e.take === t.id && (e.trimIn || e.trimOut) ? e : null; };
function applyTrim(b, t, tp) {
  const id = 'v-' + b.id;
  S.project.edits[id] = { ...(S.project.edits[id] || {}), take: t.id, trimIn: tp.trimIn, trimOut: tp.trimOut };
  persist();
  renderRecord();
  setStatus(uiText`Silenzi tolti: ${num(tp.trimIn, 2)} s all'inizio, ${num(tp.trimOut, 2)} s alla fine. La registrazione originale è intatta: ascolta «Nel contesto» o ripristina.`, 'ok', b.id);
}
function restoreTrim(b) {
  const id = 'v-' + b.id;
  const e = { ...(S.project.edits[id] || {}) };
  delete e.trimIn; delete e.trimOut; delete e.take;
  if (Object.keys(e).length) S.project.edits[id] = e; else delete S.project.edits[id];
  persist();
  renderRecord();
  setStatus(uiText('Silenzi ripristinati: la take torna intera.'), 'ok', b.id);
}

// ------------------------------------------------------------------ impostazioni della presa (la scelta è in devices.js)
const yes = v => (v === undefined ? uiText('non dichiarata') : v ? uiText('sì') : 'no');
export function inputSummary(i) {
  return [uiText`riduzione del rumore ${yes(i.noiseSuppression)}`, uiText`volume automatico ${yes(i.autoGainControl)}`, uiText`cancellazione dell'eco ${yes(i.echoCancellation)}`,
    i.sampleRate ? `${(i.sampleRate / 1000).toLocaleString(uiText('it-IT'))} kHz` : null, i.channelCount ? (i.channelCount === 1 ? 'mono' : uiText`${i.channelCount} canali`) : null,
    i.fallback ? uiText('microfono predefinito al posto di quello scelto') : null].filter(Boolean).join(', ');
}

/** Una take diventa quella in uso. Le modifiche di montaggio fatte su quella di prima (was) la seguono, se una viene dall'altra. */
function useTake(project, branoId, take, was = M.selectedTake(project, branoId)) {
  M.followTake(project, branoId, was, take);
  project.selectedTakes[branoId] = take.id;
}
export function chooseTake(branoId, takeId) {
  const take = M.takesOf(S.project, branoId).find(t => t.id === takeId);
  if (!take) return; // chiesta da una scheda del Diario, dove una take eliminata resta
  useTake(S.project, branoId, take);
  persist();
  renderRecord();
  follow(branoId, take);
}

function deleteTake(b, t, i) {
  const keys = !!keyboardAt();
  core.confirm(uiText('Eliminare la take?'), uiText`«${t.name || numbered(i)}» (${num(t.duration, 1)} s) verrà eliminata definitivamente da questo browser. Le altre take restano.` + (hooks.diaryCites(t.id) ? uiText(' È citata nel diario: lì resterà la sua onda, non il suono.') : ''), async () => {
    const project = S.project;
    try {
      await inTurn(project, async now => { // un'altra take che si sta salvando può non riuscire: scritta da qui resterebbe senza il suo file
        const old = now.takes.find(x => x.id === t.id), at = now.takes.indexOf(old), chosen = now.selectedTakes[b.id] === t.id;
        if (!old) return; // eliminata due volte
        now.takes = now.takes.filter(x => x !== old);
        if (chosen) { // torna in uso quella da cui viene, se c'è; altrimenti l'ultima
          const rest = M.takesOf(now, b.id), from = (old.redone || []).map(r => rest.find(x => x.id === r.from)).find(Boolean);
          if (rest.length) useTake(now, b.id, from || rest[rest.length - 1], old); else delete now.selectedTakes[b.id];
        }
        const next = now.selectedTakes[b.id];
        // Se la cancellazione del file non riesce, si completa lasciando il documento o alla riapertura.
        now.pendingAudioDelete = [...(now.pendingAudioDelete || []), t.audio];
        try { await writeProject(now); } catch (e) { // torna dov'era: il salvataggio seguente la eliminerebbe, dopo aver detto di no
          now.takes.splice(at, 0, old);
          if (chosen && now.selectedTakes[b.id] === next) useTake(now, b.id, old);
          now.pendingAudioDelete = now.pendingAudioDelete.filter(id => id !== t.audio);
          throw e;
        }
      });
      await store.deleteAudio(t.audio);
      A.forgetBuffer('audio:' + t.audio);
      if (S.takeAudio && S.takeAudio.take === t.id) stopTakeAudio();
      forget(t);
      renderIfVisible(project);
      if (own(project)) setStatus(uiText('Take eliminata.'), 'ok');
      const left = [...document.querySelectorAll('#hsRecord .hs-take-menu')];
      if (keys && document.activeElement === document.body) focusOn((left[Math.min(i, left.length - 1)] || { id: 'hsRecItem-' + b.id }).id);
    } catch (e) {
      if (store.isDeleted(project.docId)) return; // con il documento se n'è andata anche lei
      const msg = uiText('Eliminazione non riuscita: ') + e.message;
      renderIfVisible(project);
      if (own(project)) setStatus(msg, 'error'); else core.notify('error', msg);
    }
  });
}

/** Ascolta la take insieme al resto della composizione, dal brano precedente al successivo. */
async function playInContext(b, t) {
  stopPlayback();
  stopTakeAudio();
  const mine = S.starting = {};
  hooks.diaryQuiet();
  const tl = compose({ takes: { [b.id]: t.id } });
  const i = tl.spans.findIndex(s => s.brano === b.id);
  const from = Math.max(0, (i > 0 ? tl.spans[i - 1].end - 1.5 : tl.spans[i].start - 1));
  const until = (i < tl.spans.length - 1 ? tl.spans[i + 1].start + 1.5 : tl.spans[i].end + 2);
  try {
    setStatus(uiText('Preparo l\'ascolto nel contesto…'));
    const busy = S.lastStatus;
    const buffers = await loadBuffers(tl);
    if (S.starting !== mine) { if (S.lastStatus === busy) setStatus(''); return; } // come in startPlayback
    S.player = A.play(tl, buffers, from, tr => effectiveTrackGain(tr), until);
    setStatus(uiText`Ascolto nel contesto: da ${fmtTime(from)} a ${fmtTime(until)}.`);
    context = S.lastStatus;
    paintListening();
    const tick = () => { if (!S.player) return; if (S.player.ended) { stopPlayback(); paintListening(); return; } S.raf = requestAnimationFrame(tick); };
    S.raf = requestAnimationFrame(tick);
  } catch (e) { if (S.starting === mine) setStatus(uiText('Impossibile ascoltare: ') + e.message, 'error'); }
}
