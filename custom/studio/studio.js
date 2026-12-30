import { uiText } from './i18n.js';
// Hi-Storia Studio — guscio: ambienti, pannello Partitura, progetto, esempi.
//
// Usa solo l'adattatore window.HSW.core e gli eventi hsw:* esposti da
// custom/hi-storia.js: nessun accesso diretto alle classi di Typewriter.
// Moduli: shared (stato e dati) · score (partitura) · record (registrazione)
// · montage (montaggio) · library (biblioteca) · mp3 (esportazione MP3)
// · diary (diario di lavoro).

import { S, HSW, core, $, h, esc, sicon, fmtTime, M, store, A, hooks, persist, flushSaves, resolve, compose, allSamples, sampleById, fetchBytes, download, stopPlayback, stopPreview, debounce, trackOpen, trackStop, waiting, ready, unread, noBrani, whenReady, latest, materialsArriving, savesOf, projectOf, unsaved, syncUnsaved, arrived, trackInput, trackReset, attachAnchors, migrateLegacy, mirrorNew, dropMirror, inFront } from './shared.js';
import { renderScore, drawMargin, clearMargin, redrawMargin, followCaret, noticeNewOrphans, cueSummary, orphansWithMaterials, undoKey, closeScoreDialogs } from './score.js';
import { renderNotes, drawNotes, followNotes, asideTabs, initAside, guardDrafts, hasDrafts, askUnsaved, setAsideTab } from './notes.js';
import { renderRecord, stopRecording, stopTakeAudio, importTakeFile, buildScript, chooseTake } from './record.js';
import { leaveSentence } from './retake.js';
import { stopMonitor, startDevices } from './devices.js';
import { renderMix, onMontageKey, resetMontageHistory, zoomFit } from './montage.js';
import { openExportDialog, closeExportDialog, openCredits, notReady } from './export.js';
import { loadUserSamples, closeLibrary, ask } from './library.js';
import { exportProject, readProject, exportCollection, inspectArchive, EXTENSION } from './archive.js';
import { buildDiary, refreshDiary as renderDiary, leaveDiaryDoc, stopVoice, quiet as diaryQuiet, diaryLink, diaryInvite, diaryStory, diaryMoment, diaryCites, diaryBusy, diaryDirty, diaryUnsaved, diaryCount, diaryLabel, draftFiles } from './diary.js';

Object.assign(hooks, { renderNotes, drawNotes, followNotes, updateStatusInfo, refresh, reload: () => loadDocProject(), setView, renderScore, drawMargin, sampleById, allSamples, createDemo, openScore, exportProjectFile, audioReady, printScore, openCredits, onSamplesChanged,
  diaryLink, diaryInvite, diaryStory, diaryMoment, diaryCites, diaryBusy, diaryQuiet, renderDiary, chooseTake });
/** Titoli o informazioni dei materiali cambiati: si ridisegna la vista (i riferimenti non cambiano). */
function onSamplesChanged() {
  if (S.view === 'montaggio') renderMix();
  else if (S.view === 'scrittura' && document.body.classList.contains('hs-score-panel')) { renderScore(); drawMargin(); }
}

// ------------------------------------------------------------------ dati
async function loadCatalog() {
  try {
    const res = await fetch(new URL('./samples/catalog.json', import.meta.url));
    S.catalog = await res.json();
  } catch (e) {
    S.catalog = { samples: [] };
    console.warn('[Studio] catalogo non disponibile', e);
  }
}

/** Libera microfono, ascolti e anteprime (cambio di documento o di ambiente). staying: si resta dove si è, e la frase scelta anche. */
async function releaseAudio({ keepRecording = false, staying = false } = {}) {
  // La registrazione viene chiusa subito e salvata in background nel suo progetto.
  if (S.recorder && !keepRecording) stopRecording().catch(e => core.notify('error', uiText('Registrazione non salvata: ') + e.message));
  if (!staying) leaveSentence();
  stopMonitor();
  stopTakeAudio();
  stopPlayback();
  stopPreview();
  closeLibrary();
  diaryQuiet();
  if (diaryBusy()) stopVoice(); // la nota a voce resta nella sua bozza
}

/**
 * Cancella davvero l'audio delle eliminazioni in sospeso di un progetto (S.pendingAudioDelete): si
 * chiama quando non si possono più annullare. Decide il progetto salvato, quindi prima la coda dei
 * salvataggi; se qualcosa non riesce l'elenco resta, e si riprova alla prossima apertura. Nell'elenco restano
 * anche i file di una bozza del Diario: quando la si salva o la si butta via, si decide la volta dopo.
 */
function completeDeletions(p) {
  const inUse = p ? draftFiles(p.docId) : [];
  const ids = ((p && p.pendingAudioDelete) || []).filter(id => !inUse.includes(id));
  if (!ids.length) return;
  for (const id of ids) A.forgetBuffer('audio:' + id);
  store.whenClosed(p.docId, async () => {
    await flushSaves();
    if (unsaved.has(p.docId)) return; // l'eliminazione stessa non si è salvata: nell'archivio quelle registrazioni ci sono ancora
    await store.purgeAudio(p.docId, ids);
    p.pendingAudioDelete = p.pendingAudioDelete.filter(id => !ids.includes(id));
  }).catch(e => console.warn('[Studio]', e));
}

/**
 * Registrazioni eliminate con le versioni precedenti: fino al 26/12/2026, chiudendo la pagina prima di
 * lasciare il documento, il file restava nel browser senza essere in nessun elenco. Si cancellano
 * quelle che il loro progetto non cita più; chiuso il conto non si cercano mai più, perché un file che
 * perde il riferimento in seguito non è per forza una registrazione eliminata. Una scheda con la
 * versione precedente può essere ancora aperta e riportarle con «Annulla»: ciò che è stato toccato
 * nelle ultime 12 ore aspetta un'altra apertura.
 */
const OLD_AUDIO_KEY = 'hs-old-audio';
async function purgeOldAudio() {
  if (localStorage.getItem(OLD_AUDIO_KEY)) return;
  const recent = time => time > Date.now() - 12 * 3600e3;
  const [projects, audio] = await Promise.all([store.listProjects(), store.listAudio()]);
  for (const p of projects) {
    if (recent(p.modified)) continue;
    const known = new Set([...p.takes.map(t => t.audio), ...(p.pendingAudioDelete || [])]);
    const ids = audio.filter(a => a.kind === 'take' && a.docId === p.docId && !recent(a.created) && !known.has(a.id)).map(a => a.id);
    if (ids.length) await store.purgeAudio(p.docId, ids);
  }
  if (!projects.some(p => recent(p.modified))) localStorage.setItem(OLD_AUDIO_KEY, 'ok');
}

let started = false; // catalogo e suoni propri caricati: senza, il progetto non si può mostrare
async function loadDocProject() {
  trackOpen(); // da subito, prima di ogni attesa: il testo si può già scrivere
  syncUnsaved();
  if (S.opening) S.opening.unread = false; // non si era letto: si riprova
  leaveDiaryDoc(); renderDiary(); // e il Diario del documento lasciato non è più lì, né da leggere né da correggere
  closeExportDialog(); // il titolo era il suo, l'audio sarebbe dell'altro
  closeScoreDialogs(); // e queste domande erano sui suoi brani
  holdPanels();
  // Mentre Studio stesso crea un documento (archivio, esempio) il progetto
  // viene scritto prima di caricarlo: un caricamento anticipato troverebbe
  // un progetto vuoto e potrebbe salvarlo sopra quello vero.
  if (S.adopting || !started) {
    if (waiting()) return;
    refresh(); // si è tornati al documento di prima: le viste erano ferme, e ripartono da ciò che c'è nel suo progetto
    return openNextView();
  }
  const token = ++S.loadToken;
  const docId = core.docs.currentId;
  store.reopened(docId);
  await releaseAudio();
  // Lasciando un documento: l'audio delle registrazioni eliminate (finora
  // recuperabile con «Annulla») viene cancellato davvero.
  store.leaveDoc();
  completeDeletions(S.project);
  S.ops = { undo: [], redo: [] }; S.ghosts = {}; S.splitting = null; S.scoreFocus = null; S.caretBrano = null; S.followed = null; S.formGuard = null; S.editingBase = null; S.editingNote = null; S.noteFocus = null;
  trackStop();
  renderDiary(); holdPanels(); // riaprendo lo stesso documento: ciò che si facesse adesso andrebbe sul progetto che si sta lasciando
  let p = null, project = null, failed = false;
  // Tornando subito su un documento, la sua ultima modifica può essere ancora in coda: si rileggerebbe la versione di
  // prima, che al salvataggio seguente prenderebbe il posto di quella nuova.
  await savesOf(docId);
  // Anche quello di una versione più recente non si sa leggere (upgradeProject).
  try { p = await projectOf(docId); project = p && M.upgradeProject(p); } catch (e) { failed = true; console.warn('[Studio]', e); }
  // Un altro cambio di documento è arrivato nel frattempo: questa risposta è vecchia.
  if (token !== S.loadToken || core.docs.currentId !== docId) return;
  S.docId = docId;
  if (failed) { showUnread(); return; }
  // Scrittura, Registrazione e Montaggio sono sempre disponibili. Un documento
  // senza dati di Studio riceve un progetto vuoto, solo in memoria: viene
  // salvato quando contiene qualcosa (vedi saveProject). I progetti chiusi
  // con le versioni precedenti («enabled: false») tornano con tutti i dati.
  // Un documento delle versioni precedenti ha i marcatori d'inizio nell'HTML
  // anche senza progetto (es. un file .html esportato): si converte lo stesso.
  const legacy = p ? M.isLegacyProject(p) : !!(core.editorEl && core.editorEl.querySelector('[' + M.MARK + ']'));
  S.project = project || { ...M.emptyProject(docId), _virtual: true };
  if (p) store.pruneDiary(docId, draftFiles(docId)).catch(e => console.warn('[Studio]', e));
  if (legacy) {
    const r = migrateLegacy(S.project);
    if (r.brani || r.orphans.length) persist();
  } else {
    const r = attachAnchors(S.project);
    if (r.relocated.length || r.lost.length || r.lostCues.length || r.lostNotes.length) persist();
    if (r.lostNotes.length) core.notify('warning', uiText`${r.lostNotes.length === 1 ? uiText('Il testo di un appunto non è stato ritrovato') : uiText`Il testo di ${r.lostNotes.length} appunti non è stato ritrovato`} con certezza (documento modificato altrove): ${r.lostNotes.length === 1 ? uiText('l’appunto è conservato') : uiText('gli appunti sono conservati')}, da riposizionare nella scheda Appunti.`);
    if (r.lostCues.length) core.notify('warning', uiText`${r.lostCues.length === 1 ? uiText('Un’indicazione non è stata ritrovata') : r.lostCues.length + uiText(' indicazioni non sono state ritrovate')} con certezza nel testo (modificato altrove): restano nel loro brano, da riposizionare.`);
    // Formato 3 → 4: nessuna conversione dei dati (i campi nuovi sono facoltativi).
    if ((+S.project.format || 1) < M.FORMAT_VERSION) { S.project.format = M.FORMAT_VERSION; if (p) persist(); }
    if (r.lost.length) core.notify('warning', uiText`${r.lost.length === 1 ? uiText('Un brano non è stato ritrovato') : r.lost.length + uiText(' brani non sono stati ritrovati')} con certezza nel testo (modificato altrove): materiali conservati, ricollegali dalla Partitura.`);
  }
  trackReset();
  freshDoc();
  resolve();
  // Identificativi senza intervallo né materiali (nulla da recuperare): si
  // tolgono all'apertura. I brani non ritrovati (lost) restano, da ricollegare.
  const empty = S.resolved.orphans.filter(id => M.materialsOf(S.project, id).total === 0 && !(S.project.brani[id] || {}).lost);
  if (empty.length) { for (const id of empty) delete S.project.brani[id]; resolve(); persist(); }
  S.knownOrphans = new Set(orphansWithMaterials().map(o => o.id));
  if (unsaved.has(docId)) persist(); // si è tornati dove qualcosa non si era salvato: è ancora qui (projectOf), e si riprova
  // Eliminazioni rimaste in sospeso perché la pagina è stata chiusa: non si annullano più. La
  // richiesta viene prima del blocco di questa scheda, altrimenti aspetterebbe sé stessa.
  completeDeletions(S.project);
  store.holdDoc(docId);
  applyScorePanel();
  holdPanels();
  refresh();
  if (S.lastSel) followCaret(); // il cursore era già nel testo: il pannello va al suo brano
  await openNextView();
}

/**
 * Partitura, Appunti, Registrazione e Montaggio lavorano su S.project. Aprendo un altro documento, finché non arriva il suo
 * (un istante; di più se la lettura va ritentata o si sta aprendo un file) è ancora quello di prima: si vede, ma non si
 * tocca, perché i comandi dei pannelli non arrivano a nessuno (stopHeld). Restano attivi il foglio, le schede, le viste e i
 * pulsanti che si controllano da sé (FREE). Ciò che non passa dai pannelli (un tasto, un trascinamento già cominciato)
 * trova lo stesso controllo dove agisce: operate, undoOp, change, onRecordKey…
 * Il cambio non deve costare di più: niente «inert», che con molti brani fa rifare al browser lo stile di ogni elemento, e
 * che si sta aspettando (aria-busy, pannelli attenuati) lo si dice solo se dura.
 */
const PANELS = '#hsScore, #hsNotes, #hsRecord, #hsMix', FREE = '[data-diary], .hs-dy-invite, #hsExportAudio';
const held = () => !!S.project && !ready();
let holdTimer = 0;
function holdPanels() {
  const busy = () => { for (const el of document.querySelectorAll(PANELS)) if (held()) el.setAttribute('aria-busy', 'true'); else el.removeAttribute('aria-busy'); };
  clearTimeout(holdTimer);
  if (!held()) { busy(); return; }
  leaveField();
  clearMargin();
  holdTimer = setTimeout(busy, 400);
}
/** Sulla finestra, prima di ogni altro ascolto. Il fuoco si sposta come sempre: ciò che si scrivesse dopo non deve finire nel foglio. */
function stopHeld(e) {
  const { target } = e;
  if (!held() || !target.closest || !target.closest(PANELS) || target.closest(FREE)) return;
  if (e.type === 'click') e.preventDefault(); // una casella non cambia nemmeno alla vista
  e.stopImmediatePropagation();
}
/** Ciò che si scrive in un campo vale quando lo si lascia: lo si fa prima di cambiare documento, o finirebbe in quello dopo. */
function leaveField() {
  const a = document.activeElement;
  if (a && a.closest(PANELS)) a.blur();
}

/** Delle viste, ciò che valeva per il documento di prima. */
function freshDoc() {
  S.selected = null;
  S.editingCue = null;
  S.timeline = null;
  S.seek = 0;
  S.lastStatus = null;
  S.montage.fitted = false;
  S.montage.status = null;
  resetMontageHistory();
}
/**
 * Il progetto del documento aperto non si legge. Che cosa contenga non si sa: in memoria non ce n'è nessuno, così niente
 * viene scritto al suo posto. Il documento continua ad aspettarlo (gli intervalli seguono ciò che si scrive), il pannello
 * lo dice e lascia riprovare; chi aspettava, invece, smette (whenReady).
 */
function showUnread() {
  S.opening.unread = true;
  S.project = null;
  holdPanels(); // non c'è più niente da toccare, e «Riprova» deve funzionare
  S.resolved = noBrani();
  freshDoc();
  if (nextView) { const { done } = nextView; nextView = null; done(); }
  showScorePanel(true);
  refresh();
  core.notify('error', uiText('Il browser non riesce a leggere il progetto di questo documento: puoi scrivere il testo; brani, registrazioni e diario non cambiano.'));
  arrived();
}

let nextView = null; // vista scelta mentre si aspettava il progetto: { v, done }
/** Il progetto c'è: si apre la vista scelta mentre lo si aspettava. */
async function openNextView() {
  if (!nextView) return;
  const { v, done } = nextView;
  nextView = null;
  markViews();
  if (v !== S.view) await setView(v);
  done();
}
/** I pulsanti delle viste: quella aperta e quella già scelta, che si apre appena arriva il progetto. */
function markViews() {
  for (const b of document.querySelectorAll('#hsNav button')) {
    const v = b.dataset.view, cur = v === S.view;
    b.classList.toggle('active', cur);
    if (cur) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    if (nextView && nextView.v === v && !cur) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy');
  }
}
async function setView(v) {
  // Il progetto di questo documento non è ancora arrivato: la scelta vale appena c'è (l'ultima, se sono
  // più di una) e intanto il pulsante lo mostra. Chi aspetta setView riprende a vista cambiata.
  if (!S.project || waiting()) {
    if (unread()) { if (v === S.view) return; loadDocProject(); } // non si era letto: chiedere una vista vale come «Riprova»
    return new Promise(done => { nextView = { v, done }; markViews(); });
  }
  if (S.recorder) { core.notify('warning', uiText('Interrompi prima la registrazione')); return; }
  // Una modifica non salvata della Partitura: prima si decide (salvare o scartare).
  if (v !== S.view && hasDrafts()) { const name = { registrazione: uiText('Registrazione'), montaggio: uiText('Montaggio'), scrittura: uiText('Scrittura') }[v]; return guardDrafts(() => setView(v), uiText`passare a ${name}`); }
  await releaseAudio({ staying: v === S.view });
  if (v !== 'scrittura') S.splitting = null; // la scelta del punto di divisione si fa sul foglio
  S.view = v;
  document.body.dataset.hsStudioView = v;
  if (v !== 'scrittura') resolve();
  if (v === 'montaggio') compose();
  refresh();
  const target = v === 'registrazione' ? $('#hsRecord') : v === 'montaggio' ? $('#hsMix') : null;
  if (target) target.focus({ preventScroll: true });
}

/** Dagli ambienti ancora vuoti: in Scrittura, con il pannello aperto sulla Partitura. */
async function openScore() {
  await setView('scrittura');
  if (S.view !== 'scrittura') return; // passaggio rimandato (registrazione in corso, bozza da decidere)
  setAsideTab('partitura');
  setScorePanel(true);
}

// ------------------------------------------------------------------ struttura
function buildShell() {
  const nav = h('nav', { class: 'hs-nav', id: 'hsNav', 'aria-label': uiText('Ambienti di lavoro') });
  ['scrittura', 'registrazione', 'montaggio'].forEach((v, i) => {
    const label = [uiText('Scrittura'), uiText('Registrazione'), uiText('Montaggio')][i];
    nav.append(h('button', { type: 'button', 'data-view': v, title: uiText`${label} (Alt+${i + 1})`, html: sicon(['write', 'mic', 'mix'][i]) + `<span>${label}</span>`, onclick: () => setView(v) }));
  });
  ($('#hswNavSlot') || $('.top-bar-left')).append(nav);
  const info = h('span', { id: 'hsStatusInfo', role: 'status' });
  $('.status-left').prepend(info);

  // Pannello laterale di Scrittura: due schede, Partitura e Appunti (vedi notes.js).
  const main = $('.main-content');
  main.append(h('aside', { class: 'hs-aside', id: 'hsAside', 'data-tool': 'partitura', 'aria-label': uiText('Partitura') },
    asideTabs(),
    h('button', { class: 'hs-mini hs-aside-close', id: 'hsScoreClose', type: 'button', title: uiText('Chiudi il pannello'), 'aria-label': uiText('Chiudi il pannello'), html: HSW.icon('prev'), onclick: () => setScorePanel(false) }),
    h('div', { class: 'hs-score', id: 'hsScore', role: 'tabpanel', 'aria-labelledby': 'hsTabPartitura' }),
    h('div', { class: 'hs-score hs-notes-panel', id: 'hsNotes', role: 'tabpanel', 'aria-labelledby': 'hsTabAppunti', hidden: true })));
  main.append(h('section', { class: 'hs-view hs-record', id: 'hsRecord', tabindex: '-1', 'aria-label': uiText('Registrazione') }));
  main.append(h('section', { class: 'hs-view hs-mix', id: 'hsMix', tabindex: '-1', 'aria-label': uiText('Montaggio') }));
  buildDiary();
  document.body.dataset.hsStudioView = 'scrittura';
    document.body.classList.add('hs-studio-on');
  const scoreBtn = h('button', { class: 'fmt-btn hs-score-btn', id: 'hsScoreBtn', type: 'button', 'aria-controls': 'hsAside', 'aria-pressed': 'false', title: uiText('Partitura: brani, indicazioni di regia e suoni'), html: sicon('studio') + uiText('<span>Partitura</span>') });
  scoreBtn.addEventListener('mousedown', e => e.preventDefault());
  scoreBtn.addEventListener('click', () => setScorePanel(!document.body.classList.contains('hs-score-panel')));
  ($('#hswViewTools') || $('#formatToolbar')).append(scoreBtn);

  const imp = h('input', { type: 'file', id: 'hsImportAudio', accept: 'audio/*,.wav,.mp3,.ogg,.oga,.opus,.webm,.m4a,.aac,.flac', hidden: true });
  imp.addEventListener('change', () => { const f = imp.files[0]; imp.value = ''; if (f) importTakeFile(f); });
  document.body.append(imp);
}

// ------------------------------------------------------------------ pannello Partitura
// Aprirlo non cambia modalità: è uno strumento di Scrittura. Lo stato è per
// documento e resta in questo browser. Se non è mai stato scelto, il
// pannello è aperto solo per i documenti che hanno già brani o indicazioni.
const PANEL_KEY = 'hs-score-panel';
const panelPrefs = () => { try { return JSON.parse(localStorage.getItem(PANEL_KEY) || '{}'); } catch (e) { return {}; } };
function applyScorePanel() {
  const pref = panelPrefs()[S.docId];
  const open = pref != null ? !!pref : !!(S.project && (S.project.cues.length || S.resolved.brani.length || (S.project.notes || []).length));
  showScorePanel(open);
}
function showScorePanel(open) {
  document.body.classList.toggle('hs-score-panel', open);
  const b = $('#hsScoreBtn');
  if (b) { b.setAttribute('aria-pressed', String(open)); b.classList.toggle('active', open); b.title = open ? uiText('Chiudi il pannello') : uiText('Pannello di Scrittura: Partitura (brani, regia, suoni) e Appunti'); }
  if (!open) clearMargin();
}
function setScorePanel(open, { remember = true } = {}) {
  if (remember && !unread()) { // aperto o chiuso sull'avviso: non è una scelta sulla Partitura
    const p = panelPrefs(); p[core.docs.currentId] = open; // non S.docId: finché il progetto non arriva è ancora il documento di prima
    try { localStorage.setItem(PANEL_KEY, JSON.stringify(p)); } catch (e) { /* preferenza non essenziale */ }
  }
  showScorePanel(open);
  if (open) { resolve(); renderScore(); drawMargin(); const f = $('#hsScore'); if (f) f.scrollTop = 0; }
  else if (!open && $('#hsScoreBtn') && $('#hsAside').contains(document.activeElement)) $('#hsScoreBtn').focus();
}
HSW.setScorePanel = open => setScorePanel(open);

/** Barra di stato: in Registrazione e Montaggio informazioni pertinenti invece di righe e parole. */
function updateStatusInfo() {
  const el = $('#hsStatusInfo');
  if (!el) return;
  if (!S.project) { el.textContent = ''; return; }
  const brani = S.resolved.brani;
  if (S.view === 'registrazione') {
    const done = brani.filter(b => M.selectedTake(S.project, b.id)).length;
    el.textContent = uiText`${done} brani registrati su ${brani.length} · ${S.project.takes.length} take`;
  } else if (S.view === 'montaggio' && S.timeline) {
    const edited = S.timeline.clips.filter(c => c.edited && !c.free).length;
    el.textContent = uiText`Durata ${fmtTime(S.timeline.duration)} · ${S.timeline.clips.filter(c => c.source).length} clip${edited ? uiText` · ${edited} modificate a mano` : ''}`;
  } else el.textContent = '';
}

function refresh() {
  const on = !!S.project;
  if (!on) S.view = 'scrittura';
  document.body.dataset.hsStudioView = S.view;
  markViews();
  if (!on) { clearMargin(); renderScore(); updateStatusInfo(); renderDiary(); return; }
  // Ogni ridisegno parte dallo stato attuale del testo e del progetto
  // (un'operazione del pannello non deve mostrare risultati vecchi).
  if (S.view === 'scrittura') resolve();
  noticeNewOrphans();
  if (S.view === 'scrittura' && document.body.classList.contains('hs-score-panel')) { renderScore(); drawMargin(); }
  if (S.view === 'registrazione') renderRecord();
  if (S.view === 'montaggio') { if (!S.montage.fitted) { S.montage.fitted = true; renderMix(); zoomFit(); } else renderMix(); }
  updateStatusInfo();
  renderDiary(); // in ogni vista, anche vuota: è del documento che si vede (si ridisegna solo se è cambiato qualcosa)
}

// ------------------------------------------------------------------ progetto portabile
// Due file, stessa estensione .vove: il progetto di un documento e la raccolta
// di più progetti (per esempio i lavori di un laboratorio). Vedi archive.js.

let asked = 0; // esportazioni chieste: se una aspetta ancora il progetto e se ne chiede un'altra, vale l'ultima
/**
 * Un file si prepara sul progetto del documento che si vede. Se deve ancora arrivare lo si aspetta, e il pulsante
 * Esporta lo mostra: quello in memoria è di un altro documento, e la domanda sul diario conterebbe le sue tracce.
 * Si aspettano anche le voci e i suoni che stanno entrando in docId (null: in ogni documento): senza, il file non li avrebbe.
 * ok: che cos'altro si aspetta. false se intanto si è chiesta un'altra esportazione. Se il progetto non si legge si
 * riprova, e se non riesce ancora finisce con un errore: un file con il solo testo sembrerebbe completo.
 */
async function exportReady(docId, ok = ready) {
  const mine = ++asked, b = $('#hswExportBtn'), materials = () => materialsArriving(docId);
  if (!ok() || materials().length) {
    b.setAttribute('aria-busy', 'true');
    if (!ok() && unread()) loadDocProject();
    try { while (!ok() || materials().length) { await whenReady(ok); await Promise.all(materials()); } } catch (e) { if (mine !== asked) return false; b.removeAttribute('aria-busy'); throw e; }
    if (mine !== asked) return false;
  }
  b.removeAttribute('aria-busy');
  return true;
}
/**
 * Il testo e il progetto di un documento qualsiasi di questo browser, com'erano nello stesso istante. Mentre il file si
 * prepara si può continuare a lavorare, e gli intervalli dei brani seguono il foglio: senza una copia, nel file ci
 * sarebbero gli intervalli di un testo e le parole di un altro.
 */
async function contentsOf({ id }) {
  resolve();
  await flushSaves();
  const project = await latest(M.emptyProject(id));
  const doc = core.docs.docs.find(d => d.id === id);
  if (!doc) throw new Error(uiText('il documento è stato eliminato')); // non un file con il solo testo
  resolve();
  return { doc: { id, title: doc.title, content: doc.content }, project: JSON.parse(JSON.stringify(project)) };
}
/** Esporta il progetto di un documento in un Blob .vove (non scarica). Il diario vi entra solo se chi esporta lo ha scelto (nel browser resta). */
async function projectBlob(which, { diary = false } = {}) {
  const { doc, project } = await contentsOf(which);
  if (!diary) project.diary = [];
  const extra = Object.entries(project.extraSamples || {}).map(([id, s]) => ({ ...s, id }));
  const seen = new Set();
  const samples = [...S.catalog.samples, ...S.userSamples, ...extra].filter(x => !seen.has(x.id) && seen.add(x.id));
  return exportProject({
    doc, project, getAudio: store.getAudio, catalog: { samples }, appVersion: HSW.version,
    fetchSample: async x => new Blob([await fetchBytes('sample:' + x.id)], { type: x.mime || 'audio/wav' })
  });
}
/**
 * Il diario contiene pensieri e nomi di chi lavora: chi esporta decide se il file lo porta con sé.
 * La casella c'è solo se il diario c'è.
 */
const diaryBox = () => h('input', { type: 'checkbox', id: 'hsExpDiary', checked: true });
const diaryRow = (box, n) => h('label', { class: 'hs-check hs-exp-diary' }, box, h('span', {}, uiText`Includi il diario (${diaryLabel(n)})`, h('small', { class: 'hs-hint' }, uiText('Chi apre il file potrà leggerlo, con i nomi di chi ha scritto.'))));
/** Ciò che resta fuori dal file: lo si dice prima, e si dice come includerlo. */
const leftOut = text => h('p', { class: 'hs-status warn hs-exp-draft' }, text);
/** Il documento in cui si sta registrando: la voce in corso non è ancora nel suo progetto. */
const recordingIn = () => S.recorder && S.recorder.project.docId;
async function exportProjectFile() {
  const { id, title } = core.docs.current;
  try { if (!await exportReady(id)) return; } catch (e) { core.notify('error', uiText('Progetto NON esportato: ') + e.message); return; }
  const doc = core.docs.current; // la domanda, il contenuto e il nome del file sono di questo, anche se poi se ne apre un altro
  if (doc.id !== id) { core.notify('warning', uiText`Progetto NON esportato: hai lasciato «${title || uiText('Senza titolo')}» prima che fosse pronto.`); return; }
  if (askUnsaved(() => exportProjectFile(), uiText('esportare il progetto'))) return;
  let diary = false;
  const n = diaryCount(S.project), draft = diaryUnsaved(doc.id), live = recordingIn() === doc.id; // la prima traccia può essere ancora una bozza: lo si dice lo stesso
  if (n || draft || live) {
    const box = diaryBox();
    const text = [h('p', {}, uiText('Il file contiene testo, partitura, registrazioni, suoni e montaggio di questo documento.')), n && diaryRow(box, n),
      live && leftOut(S.recorder.redo ? uiText('Stai rileggendo una frase: nel file la voce resta com’era. Per includerla scegli «Annulla», poi «Ferma e riascolta» e «Tieni».') : uiText('C’è una registrazione in corso: non entra nel file. Per includerla scegli «Annulla», poi «Ferma e salva».')),
      draft && leftOut(uiText('Nel diario c’è una bozza non ancora salvata: non entra nel file. Per includerla scegli «Annulla» e salvala nel diario.'))].filter(Boolean);
    if (!await ask({ title: uiText('Esporta il progetto'), text, ok: uiText('Esporta') })) return;
    diary = !!n && box.checked;
  }
  try {
    const blob = await projectBlob(doc, { diary });
    download(blob, `${core.slugify(doc.title)}${EXTENSION}`);
    core.notify('success', uiText`Progetto salvato in un file ${EXTENSION}`);
  } catch (e) {
    core.notify('error', uiText('Progetto NON esportato: ') + e.message);
  }
}

const today = () => new Date().toLocaleDateString(uiText('it-IT'), { day: 'numeric', month: 'long', year: 'numeric' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** Riga di un elenco con casella: titolo e dettaglio. off: non si può scegliere. */
function pickRow(name, value, title, detail, off = false) {
  return h('label', { class: 'hs-pick-row' },
    h('input', { type: 'checkbox', name, value, checked: !off, disabled: off }),
    h('span', { class: 'hs-pick-text' }, h('strong', {}, title), detail ? h('span', { class: 'hs-hint' }, detail) : null));
}
/** Caselle con «Tutti / nessuno». changed: chiamata quando la scelta cambia. */
function pickList(name, rows, changed = () => {}) {
  const list = h('div', { class: 'hs-pick-list', role: 'group', onchange: changed }, ...rows);
  const all = on => { for (const c of list.querySelectorAll('input[type=checkbox]:enabled')) c.checked = on; changed(); };
  return h('div', { class: 'hs-pick' },
    h('p', { class: 'hs-pick-tools' }, h('button', { type: 'button', class: 'hsw-linklike', onclick: () => all(true) }, uiText('Tutti')), ' · ',
      h('button', { type: 'button', class: 'hsw-linklike', onclick: () => all(false) }, uiText('nessuno'))), list);
}
const picked = (root, name) => [...root.querySelectorAll(`input[name="${name}"]:checked`)].map(c => c.value);

/**
 * Raccolta: i progetti dei documenti scelti (all'inizio tutti), in un solo file.
 * Se un progetto non si può esportare completo, la raccolta non viene creata.
 */
async function exportCollectionFile() {
  // Anche ciò che si sta aggiungendo: il documento è già nell'elenco, il suo progetto e il suo diario non ancora.
  if (!await exportReady(null, () => (ready() || unread()) && !S.adopting)) return;
  if (askUnsaved(() => exportCollectionFile(), uiText('esportare una raccolta'))) return;
  const docs = core.docs.docs.slice();
  if (!docs.length) { core.notify('info', uiText('Non ci sono documenti in questo browser.')); return; }
  // Letti uno alla volta: se il browser non riesce con uno (null), si vede quale e gli altri si possono esportare.
  const projects = new Map(await Promise.all(docs.map(async d => [d.id, d.id === S.docId ? S.project : await projectOf(d.id).catch(() => null)])));
  const rows = docs.map(d => {
    const p = projects.get(d.id);
    if (p === null) return pickRow('hsCollDoc', d.id, d.title || uiText('Senza titolo'), uiText('il browser non riesce a leggere il suo progetto'), true);
    const brani = p ? Object.keys(p.brani || {}).length : 0, takes = p ? (p.takes || []).length : 0;
    return pickRow('hsCollDoc', d.id, d.title || uiText('Senza titolo'), brani ? `${plural(brani, uiText('brano'), uiText('brani'))} · ${plural(takes, 'take', 'take')}` : uiText('solo testo'));
  });
  // Il conto delle tracce e gli avvisi parlano dei documenti scelti: si rifanno a ogni scelta, e la casella resta com'è stata lasciata.
  const about = h('div', { class: 'hs-exp-about' }), box = diaryBox(), named = d => uiText`«${d.title || uiText('Senza titolo')}»`;
  let pages = 0;
  const tell = () => {
    const ids = picked(root, 'hsCollDoc'), chosen = docs.filter(d => ids.includes(d.id));
    pages = chosen.reduce((sum, d) => sum + diaryCount(projects.get(d.id)), 0);
    const drafts = chosen.filter(d => diaryUnsaved(d.id)).map(named), live = chosen.find(d => d.id === recordingIn());
    about.replaceChildren(...[pages && diaryRow(box, pages),
      live && leftOut(S.recorder.redo ? uiText`In ${named(live)} stai rileggendo una frase: nel file la voce resta com’era. Per includerla scegli «Annulla», poi «Ferma e riascolta» e «Tieni».` : uiText`In ${named(live)} c’è una registrazione in corso: non entra nel file. Per includerla scegli «Annulla», poi «Ferma e salva».`),
      drafts.length && leftOut(uiText`Bozze del diario non ancora salvate, che non entrano nel file: ${drafts.join(', ')}. Per includerle scegli «Annulla» e salvale nel diario.`)].filter(Boolean));
  };
  const name = h('input', { type: 'text', id: 'hsCollTitle', class: 'hs-input', value: uiText`Raccolta del ${today()}`, 'aria-label': uiText('Titolo della raccolta') });
  const root = h('div', {},
    h('p', {}, uiText('Un solo file con i progetti completi dei documenti scelti: testo, partitura, registrazioni, suoni e montaggio. Si riapre con «Apri», anche su un altro computer, scegliendo quali progetti aggiungere.')),
    h('label', { class: 'hs-pick-title' }, h('span', {}, uiText('Titolo')), name),
    pickList('hsCollDoc', rows, tell), about);
  tell();
  const answer = ask({ title: uiText('Esporta una raccolta'), text: [root], ok: uiText('Esporta la raccolta') });
  about.style.minHeight = about.offsetHeight + 'px'; // all'inizio c'è tutto: accorciandosi, la finestra sposterebbe l'elenco sotto il puntatore
  if (!await answer) return;
  const ids = picked(root, 'hsCollDoc');
  if (!ids.length) { core.notify('warning', uiText('Nessun documento scelto: la raccolta non è stata creata.')); return; }
  const title = name.value.trim() || uiText`Raccolta del ${today()}`;
  const items = [];
  for (const [i, id] of ids.entries()) {
    const doc = docs.find(d => d.id === id);
    core.notify('info', uiText`Preparo la raccolta: ${i + 1} di ${ids.length}, «${doc.title}»…`);
    try { items.push({ title: doc.title, blob: await projectBlob(doc, { diary: !!pages && box.checked }) }); } catch (e) {
      core.notify('error', uiText`Raccolta NON esportata: il progetto «${doc.title}» non si può esportare completo (${e.message}).`);
      return;
    }
  }
  try {
    const blob = await exportCollection({ title, items, appVersion: HSW.version });
    download(blob, `${core.slugify(title)}${EXTENSION}`);
    core.notify('success', uiText`Raccolta salvata: ${plural(items.length, uiText('progetto'), uiText('progetti'))} in un file ${EXTENSION}`);
  } catch (e) {
    core.notify('error', uiText('Raccolta NON esportata: ') + e.message);
  }
}

/**
 * Apre un file .vove (o un .hsproject.zip precedente): un progetto, oppure una
 * raccolta, di cui si scelgono i progetti da aggiungere. Se si è preferito restare
 * nel documento (HSW.mayOpen), restituisce i nomi di ciò che non si è aperto.
 */
async function openArchive(file) {
  let info;
  try { info = await inspectArchive(file); } catch (e) { core.notify('error', uiText`Impossibile aprire il progetto: ${e.message}`); return; }
  if (info.kind === 'raccolta') return openCollection(info);
  let data;
  try { data = await readProject(file); } catch (e) { core.notify('error', uiText`Impossibile aprire il progetto: ${e.message}`); return; }
  const r = await adoptProject(data, file.name);
  if (r.stayed) return [file.name];
  if (r.error) core.notify('error', uiText`Progetto NON aperto (${r.error}): nessun dato è stato aggiunto.`);
  else if (r.lost) reportLegacyGaps(data.title, r.lost);
  else core.notify('success', uiText`Progetto «${data.title}» aperto`);
}

async function openCollection(info) {
  if (!info.projects.length) { core.notify('warning', uiText`La raccolta «${info.title}» non contiene progetti.`); return; }
  const mb = n => n ? ` · ${(n / 1048576).toFixed(n < 1048576 ? 2 : 1)} MB` : '';
  const root = h('div', {},
    h('p', {}, uiText`${plural(info.projects.length, uiText('progetto'), uiText('progetti'))}${info.exported ? uiText`, esportata il ${new Date(info.exported).toLocaleDateString(uiText('it-IT'))}` : ''}. Ogni progetto scelto diventa un documento nuovo: nulla di ciò che è già in questo browser viene sostituito.`),
    pickList('hsCollItem', info.projects.map((p, i) => pickRow('hsCollItem', String(i), p.title, p.file.replace(/^progetti\//, '') + mb(p.size)))));
  if (!await ask({ title: uiText`Apri la raccolta «${info.title}»`, text: [root], ok: uiText('Aggiungi i progetti scelti') })) return;
  const chosen = picked(root, 'hsCollItem').map(i => info.projects[+i]);
  if (!chosen.length) { core.notify('info', uiText('Nessun progetto scelto: nulla è stato aggiunto.')); return; }
  const done = [], failed = [], gaps = [];
  let left = [];
  for (const [i, p] of chosen.entries()) {
    core.notify('info', uiText`Apro la raccolta: ${i + 1} di ${chosen.length}, «${p.title}»…`);
    try {
      const data = await readProject(await info.read(p));
      const r = await adoptProject(data, p.title);
      if (r.stayed) { left = chosen.slice(i); break; }
      if (r.error) failed.push(`«${p.title}» (${r.error})`);
      else { done.push(p.title); if (r.lost) gaps.push([data.title, r.lost]); }
    } catch (e) { failed.push(`«${p.title}» (${e.message})`); }
  }
  for (const [t, lost] of gaps) reportLegacyGaps(t, lost);
  if (failed.length) core.notify('error', uiText`Raccolta «${info.title}»: ${plural(done.length, uiText('progetto aperto'), uiText('progetti aperti'))}; NON aperti: ${failed.join('; ')}. Dei progetti non aperti non è stato aggiunto nulla.`);
  else if (done.length) core.notify('success', uiText`Raccolta «${info.title}»: ${plural(done.length, uiText('progetto aperto'), uiText('progetti aperti'))}`);
  return left.map(p => p.title);
}

/**
 * Aggiunge un progetto letto da un archivio. Tutto viene letto e verificato
 * prima di scrivere; se una scrittura fallisce, quanto già scritto viene
 * rimosso: nessun documento a metà. Restituisce { lost } oppure { error }, o
 * { stayed } se intanto si è cominciata una modifica e si preferisce restare.
 */
const adoptProject = (data, name) => HSW.addInTurn(() => adopt(data, name));
async function adopt(data, name) {
  let doc = null;
  try {
    if (!await HSW.mayOpen([name])) return { stayed: true };
    await releaseAudio();
    leaveField();
    S.adopting = true;
    doc = core.addDocument(data.title, data.html);
    const project = { ...data.project, docId: doc.id, enabled: true, extraSamples: { ...(data.project.extraSamples || {}) } };
    const lost = legacyGaps(project, data.missingSamples || []);
    mirrorNew(project);
    for (const a of data.audio) await store.putAudio({ ...a, docId: doc.id });
    for (const m of data.diary || []) await store.putAudio({ ...m, docId: doc.id });
    const sounds = [];
    for (const s of data.samples) {
      if (S.catalog.samples.some(x => x.id === s.id)) continue;
      const { blob, ...meta } = s;
      // Stesso id già in questo browser (ad esempio un suono tuo, o lo stesso progetto aperto due volte):
      // stesso contenuto → si riusa, senza sovrascrivere né duplicare; contenuto diverso → nuovo id, riferimenti aggiornati.
      const local = await store.getAudio('smp-' + s.id);
      let id = s.id;
      if (local && !(s.sha256 && local.blob && (local.sha256 || await sha256Hex(local.blob)) === s.sha256)) {
        id = M.uid('x');
        for (const c of project.cues) if (c.sample === s.id) c.sample = id;
        for (const f of project.freeClips || []) if (f.source === 'sample:' + s.id) f.source = 'sample:' + id;
        for (const e of Object.values(project.edits || {})) if (e && e.env && e.env.src === 'sample:' + s.id) e.env = { ...e.env, src: 'sample:' + id };
      }
      sounds.push({ id: 'smp-' + id, docId: doc.id, blob, mime: s.mime || 'audio/wav', duration: s.duration, name: s.title, kind: 'sample', sha256: s.sha256, created: Date.now() });
      project.extraSamples[id] = { ...meta, id, origin: meta.origin === 'tuo' ? 'tuo' : meta.origin };
    }
    // Eliminando tutti i documenti (clearAll) questo progetto non c'era ancora: non lo si scrive adesso.
    if (!core.docs.docs.some(d => d.id === doc.id)) throw new Error(uiText('il documento è stato eliminato'));
    // I suoni insieme al progetto: finché nessuno li cita, eliminando un altro documento potrebbero andarsene con lui.
    await store.putProject(project, sounds);
    S.adopting = false;
    // Chi intanto è tornato al documento di prima ha già il suo progetto: rileggerlo gli toglierebbe di mano ciò che fa.
    if (ready()) arrived(); else await loadDocProject();
    return { lost };
  } catch (e) {
    S.adopting = false;
    if (doc) { await store.deleteProject(doc.id).catch(() => {}); core.deleteDocument(doc.id); }
    return { error: e.message };
  }
}

/**
 * Archivio di allora con suoni importati sovrascritti (vedi readProject): le indicazioni che
 * li usavano tornano «da reperire» (testo, posizione e proprietà restano); i suoni aggiunti
 * a mano che li usavano non possono suonare e vengono conservati in project.lostClips (con
 * le loro modifiche), fuori dalla composizione. Ogni materiale perduto resta descritto in
 * project.missingMaterials — impronta del file originale, titolo, categoria, durata e le
 * indicazioni che lo usavano — così si può recuperare reimportando lo stesso file (Montaggio,
 * scheda Composizione). Nulla di tutto ciò avviene in silenzio: reportLegacyGaps lo elenca.
 */
function legacyGaps(project, missing) {
  if (!missing.length) return null;
  const ids = new Set(missing.map(m => m.id));
  const cues = [], clips = [];
  const materials = new Map(missing.map(m => [m.id, { id: m.id, title: m.title, sha256: m.sha256 || '', duration: m.duration, category: m.category || '', fileName: m.fileName || '', cues: [], since: new Date().toISOString() }]));
  for (const c of project.cues) if (ids.has(c.sample)) {
    cues.push({ note: c.note || (c.type === 'ambiente' ? 'ambiente' : 'effetto') });
    materials.get(c.sample).cues.push(c.id);
    c.sample = null;
  }
  const keep = [];
  for (const f of project.freeClips || []) {
    const sid = (f.source || '').replace(/^sample:/, '');
    if (!ids.has(sid)) { keep.push(f); continue; }
    clips.push({ ...f, edit: (project.edits || {})[f.id] || null, missingSound: materials.get(sid).title });
    if (project.edits) delete project.edits[f.id]; // spostata con la clip in lostClips, non persa
  }
  project.freeClips = keep;
  if (clips.length) project.lostClips = [...(project.lostClips || []), ...clips];
  const known = new Set((project.missingMaterials || []).map(m => m.id));
  project.missingMaterials = [...(project.missingMaterials || []), ...[...materials.values()].filter(m => !known.has(m.id))];
  for (const id of ids) delete project.extraSamples[id];
  return { missing, cues, clips };
}
function reportLegacyGaps(title, { missing, cues, clips }) {
  const li = t => h('li', {}, t);
  const text = [
    h('p', {}, uiText`Il progetto è aperto, ma l'archivio è stato esportato da una versione precedente che salvava i suoni importati tutti nello stesso file: ${missing.length === 1 ? uiText('un suono non è') : missing.length + uiText(' suoni non sono')} nell'archivio.`),
    h('ul', {}, ...missing.map(m => li(`«${m.title}»${m.fileName ? ` (${m.fileName})` : ''}`))),
    cues.length ? h('p', {}, uiText`${cues.length === 1 ? uiText("Un'indicazione della Partitura è") : cues.length + uiText(' indicazioni della Partitura sono')} di nuovo «da reperire» (testo, posizione e proprietà restano): ${cues.map(c => `«${c.note}»`).join(', ')}.`) : null,
    clips.length ? h('p', {}, uiText`${clips.length === 1 ? uiText('Un suono aggiunto a mano non può') : clips.length + uiText(' suoni aggiunti a mano non possono')} suonare e ${clips.length === 1 ? uiText('è stato tolto') : uiText('sono stati tolti')} dalla composizione (i dati restano nel progetto): ${clips.map(c => `«${c.label || c.missingSound}» a ${(+c.start || 0).toFixed(1).replace('.', uiText(','))} s`).join(', ')}.`) : null,
    h('p', {}, uiText('Se hai ancora i file originali puoi recuperarli: Montaggio → scheda Composizione → «Materiali mancanti» → «Recupera il materiale». Clip e indicazioni tornano come erano. Testo, registrazioni e suoni del catalogo sono completi.'))
  ].filter(Boolean);
  return ask({ title: uiText`«${title}» aperto con suoni mancanti`, text, ok: uiText('Ho capito'), cancel: null });
}

async function sha256Hex(blob) {
  const d = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ partitura stampabile
function printScore() {
  resolve();
  const doc = core.docs.current;
  const { brani, free } = S.resolved;
  const used = new Set();
  // Brani e testo libero nell'ordine del documento (il testo libero non si legge).
  const parts = [...brani.map(b => ({ at: b.s, b })), ...free.map(f => ({ at: f.s, f }))].sort((x, y) => x.at - y.at);
  const body = parts.map(({ b, f }) => {
    if (f) return `<div class="fuori">${f.text.split('\n').map(p => `<p>${esc(p)}</p>`).join('')}</div>`;
    const take = M.selectedTake(S.project, b.id);
    // Stessa grammatica del copione di Registrazione (buildScript).
    const sc = buildScript(b, { print: true });
    sc.used.forEach(u => used.add(u));
    const html = el => (el ? el.outerHTML : '');
    return uiText`<section><h2><span>${b.letter}</span> Brano ${b.letter} <small>(${b.index + 1} di ${brani.length})${take ? uiText` · voce: ${take.duration.toFixed(1)} s${take.name ? ' · ' + esc(take.name) : ''}` : ''}</small></h2>` +
      html(sc.general) + html(sc.body) + html(sc.sound) + html(sc.lost) + '</section>';
  }).join('');
  const L = [
    used.has('/') && uiText('<b class="hs-sc-breath">/</b> respiro o pausa breve'),
    used.has('//') && uiText('<b class="hs-sc-breath">//</b> pausa espressiva'),
    used.has('enfasi') && uiText('<span class="hs-sc-emph">parola</span> enfasi'),
    used.has('nota') && uiText('<sup class="hs-sc-ref">1</sup> nota per la lettura (a margine)'),
    (used.has('fx') || used.has('fx-stop')) && `<span class="hs-sc-fx">${sicon('effetto')}<b>1</b></span>`+uiText(' effetto, descritto nella regia sonora del brano'),
    used.has('fx-stop') && `<span class="hs-sc-fx">${sicon('effetto')}<b>1</b><i class="hs-sc-stop">//</i></span>`+uiText(' fermati: lascia spazio al suono'),
    used.has('prep') && uiText('<span class="hs-sc-prep"><sup class="hs-sc-ref hs-sc-pref">a</sup>parte</span> promemoria per la lettura, dagli Appunti (a margine, in verde)')
  ].filter(Boolean);
  const html = `<!doctype html><html lang="${HSW.config.lang}"><head><meta charset="utf-8"><title>${uiText('Partitura')} — ${esc(doc.title)}</title><style>
    body{font:12pt/1.55 Georgia,serif;color:#142F38;margin:18mm}
    h1{font:800 20pt/1.1 system-ui,sans-serif;letter-spacing:-.02em;color:#1E6078;margin:0 0 4mm}
    .meta{font:9pt system-ui,sans-serif;color:#48636D;margin-bottom:8mm}
    section{break-inside:avoid;margin:0 0 7mm;padding-left:12mm;position:relative}
    h2{font:800 11pt system-ui,sans-serif;color:#1E6078;margin:0 0 2mm}
    h2 span{position:absolute;left:0;top:-1mm;width:8mm;height:8mm;border-radius:50%;background:#1E6078;color:#fff;display:grid;place-items:center;font-size:10pt}
    h2 small{font-weight:500;color:#48636D}
    p{margin:0 0 2mm}
    .fuori{color:#6B8EA3;font-style:italic;margin:0 0 7mm 12mm}
    .hs-direction{margin:0 0 2.5mm;padding:1.5mm 3mm;border-left:2pt solid #8B6FC0;background:#F7F3FC;color:#4A3477;font:9.5pt/1.45 system-ui,sans-serif}
    .hs-direction span{display:block;font-weight:800;font-size:7.5pt;letter-spacing:.08em;text-transform:uppercase}
    .hs-direction p{margin:0;font-style:italic}
    .hs-script{padding-right:52mm}
    .hs-sc-para{display:flow-root}
    .hs-sc-mnote{float:right;clear:right;width:46mm;margin:0 -52mm 1.5mm 0;padding:1mm 2mm;border-left:1.5pt solid #8B6FC0;background:#F7F3FC;color:#4A3477;font:8.5pt/1.35 system-ui,sans-serif;break-inside:avoid}
    .hs-sc-mnote-text{font-style:italic}
    .hs-sc-ref{display:inline-block;min-width:3.6mm;padding:0 .6mm;border-radius:2mm;background:#8B6FC0;color:#fff;font:800 7pt/3.6mm system-ui,sans-serif;text-align:center;vertical-align:super;margin:0 .12em}
    .hs-sc-mnote .hs-sc-ref{vertical-align:baseline;margin-right:1.5mm}
    .hs-sc-breath{color:#6A4FA3;font-weight:800;margin:0 .12em}
    .hs-sc-emph{text-decoration:underline solid #8B6FC0;text-decoration-thickness:.17em;text-underline-offset:.18em}
    .hs-sc-note{text-decoration:underline dotted #8B6FC0;text-underline-offset:.22em}
    .hs-sc-fx{vertical-align:super;font:700 8pt system-ui,sans-serif;color:#8A5A08;border:.5pt solid #D99A2B;border-radius:3pt;padding:0 2pt;margin:0 .15em;white-space:nowrap}
    .hs-sc-fx svg,.hs-sc-amb svg{width:8pt;height:8pt;vertical-align:-1pt}
    .hs-sc-stop{font-style:normal;color:#6A4FA3;margin-left:1pt}
    .hs-regia{margin:1mm 0 0;padding:1.5mm 3mm;border-left:2pt solid #D99A2B;background:#FBF6EC;font:9pt/1.45 system-ui,sans-serif}
    .hs-regia h4{margin:0 0 1mm;font:800 7.5pt system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8A5A08}
    .hs-regia ul{list-style:none;margin:0;padding:0}
    .hs-regia li .hs-sc-fx{vertical-align:baseline}
    .hs-regia em{color:#48636D}
    .hs-sc-amb{color:#2E7E98;margin-right:1mm}
    .hs-script-lost{font:9pt system-ui,sans-serif;color:#9A4A1C}
    .hs-sc-prep{text-decoration:underline dashed #6F8F7A;text-decoration-thickness:.08em;text-underline-offset:.3em}
    .hs-sc-ref.hs-sc-pref{background:#FFFFFF;color:#3F5A48;border:.7pt solid #6F8F7A;line-height:3.2mm}
    .hs-sc-mnote-prep{border-left:1.5pt dashed #6F8F7A;background:#EEF3EF;color:#3F5A48}
    .hs-sc-mnote-prep .hs-sc-mnote-text{font-style:normal}
    .hs-sc-prep-kind{font-weight:800;font-size:7pt;letter-spacing:.06em;text-transform:uppercase}
    .legenda{font:9pt/1.6 system-ui,sans-serif;color:#48636D;margin:0 0 8mm;display:flex;flex-wrap:wrap;gap:1mm 6mm}
  </style></head><body><h1>${esc(doc.title)}</h1>
  <p class="meta">${uiText`Partitura per la produzione · ${brani.length} brani · i segni e le note in viola sono indicazioni per chi legge, i promemoria in verde vengono dagli Appunti: nessuno va letto ad alta voce`}${free.length && brani.length ? uiText(' · il testo in corsivo grigio è fuori dai brani e non viene registrato') : ''}.</p>
  ${L.length ? `<p class="legenda">${L.map(x => `<span>${x}</span>`).join('')}</p>` : ''}
  ${body}</body></html>`;
  let frame = $('#hsPrintFrame');
  if (frame) frame.remove();
  frame = h('iframe', { id: 'hsPrintFrame', title: uiText('Partitura da stampare'), 'aria-hidden': 'true', style: 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0' });
  frame.srcdoc = html;
  frame.addEventListener('load', () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { core.notify('error', uiText('Stampa non disponibile: ') + e.message); } }, { once: true });
  document.body.append(frame);
}

// ------------------------------------------------------------------ esempi
// Esempi dimostrativi. Come lavora chi legge per mestiere: un brano è un
// movimento della scena, letto tutto in una take (un paragrafo, 25-35 s);
// si taglia dove cambiano scena, tono o suono. Dentro il brano non si
// spezza il testo: respiri, pause ed enfasi si segnano nel copione, poche.
// Le indicazioni ancorate al testo dichiarano il frammento a cui si
// riferiscono: at = punto subito dopo il frammento, on = il frammento stesso.
const DEMOS = {
  semplice: {
    title: uiText('Una mattina in piazza (esempio)'),
    brani: [
      ['bdemoa', uiText('Era una mattina come tante altre. Le botteghe stavano aprendo e la piazza cominciava ad animarsi: il fornaio sistemava le ceste sul banco, due ragazzi trascinavano un carretto di cassette vuote, e dalla fontana arrivava il rumore dell\'acqua. Mia nonna diceva che a quell\'ora la città sembrava svegliarsi piano, senza fretta. Anche lei, quella mattina, era lì: aveva dodici anni e un cesto da riempire.')],
      ['bdemob', uiText('Nessuno poteva immaginare quello che sarebbe successo di lì a poche ore. Verso mezzogiorno, dal fondo della strada, arrivò un rumore di passi: tanti, pesanti, tutti allo stesso ritmo. Le voci si abbassarono. Il fornaio smise di gridare i suoi prezzi e qualcuno, senza dire niente, cominciò a chiudere le imposte.')],
      ['bdemoc', uiText('Quel giorno avrebbe cambiato la storia della città. Lei non capì subito che cosa stava accadendo; capì soltanto che la piazza, all\'improvviso, era diventata silenziosa. Molti anni dopo, quando me lo raccontava, si fermava sempre nello stesso punto: il momento in cui, dal campanile, arrivò il primo rintocco.')]
    ],
    cues: [
      { brano: 'bdemoa', type: 'ambiente', note: uiText('La piazza si anima'), sample: 'piazza', position: 'inizio', span: 2, loop: true, gain: 1 },
      { brano: 'bdemoa', type: 'interpretazione', note: uiText('Tono calmo, come un ricordo: senza fretta') },
      { brano: 'bdemoa', type: 'respiro', level: 'breve', note: '', at: uiText('senza fretta.') },
      { brano: 'bdemoa', type: 'interpretazione', scope: 'enfasi', note: uiText('È una bambina: deve sentirsi'), on: uiText('dodici anni') },
      { brano: 'bdemob', type: 'effetto', note: uiText('Passi lontani, prima della voce'), sample: 'passi-selciato', position: 'inizio', offset: 0, wait: true, gain: 1 },
      { brano: 'bdemob', type: 'interpretazione', note: uiText('Rallentare, abbassare la voce') },
      { brano: 'bdemob', type: 'interpretazione', scope: 'testo', note: uiText('Scandire, quasi a tempo con i passi'), on: uiText('tanti, pesanti, tutti allo stesso ritmo') },
      { brano: 'bdemob', type: 'respiro', level: 'espressiva', note: uiText('Il silenzio della piazza'), at: uiText('Le voci si abbassarono.') },
      { brano: 'bdemoc', type: 'pausa', position: 'prima', duration: 2 },
      { brano: 'bdemoc', type: 'interpretazione', note: uiText('Lento, a voce bassa; lasciare spazio al silenzio') },
      { brano: 'bdemoc', type: 'interpretazione', scope: 'enfasi', note: '', on: uiText('silenziosa') },
      { brano: 'bdemoc', type: 'respiro', level: 'espressiva', note: '', at: uiText('era diventata silenziosa.') },
      { brano: 'bdemoc', type: 'effetto', note: uiText('Rintocco finale'), sample: 'campana', position: 'fine', offset: 0.3, gain: 0.9 }
    ]
  },
  articolato: {
    title: uiText('Temporale sul porto (esempio)'),
    brani: [
      ['bporta', uiText('La sera scendeva sul porto. Le barche rientravano lente, una dietro l\'altra, e i pescatori si chiamavano da una banchina all\'altra per avere una mano con le cime. Dalle osterie arrivavano voci e risate; qualcuno, più in là, provava a cantare. Era la fine di una giornata buona, e tutti lo sapevano.')],
      ['bportb', uiText('Poi il vento cambiò. Arrivò dal mare, freddo, e fece sbattere le vele ancora aperte. In pochi minuti il cielo si fece scuro come se fosse già notte, e le prime gocce batterono sui tetti: prima rade, poi sempre più fitte.')],
      ['bportc', uiText('Qualcuno corse a chiudere le imposte; una porta sbatté più volte, lontano. I pescatori lasciarono le reti dove stavano e cercarono riparo sotto i portici. Nessuno parlava più: si sentivano soltanto la pioggia e il mare.')],
      ['bportd', uiText('Quando la campana suonò, la piazza era ormai vuota. Sulla banchina era rimasta solo una lanterna accesa, che oscillava nel vento. L\'avrebbero ritrovata così la mattina dopo: spenta, ma ancora al suo posto.')]
    ],
    cues: [
      { id: 'cportopiazza', brano: 'bporta', type: 'ambiente', note: uiText('Voci dalle osterie'), sample: 'piazza', position: 'inizio', span: 1, loop: true, gain: 0.9 },
      { brano: 'bporta', type: 'interpretazione', note: uiText('Disteso, quasi cantato') },
      { brano: 'bporta', type: 'respiro', level: 'breve', note: '', at: uiText('provava a cantare.') },
      { brano: 'bportb', type: 'ambiente', note: uiText('Il vento si alza'), sample: 'vento', position: 'inizio', span: 2, loop: true, gain: 1 },
      { brano: 'bportb', type: 'ambiente', note: uiText('Arriva la pioggia'), sample: 'pioggia', position: 'inizio', span: 3, loop: true, gain: 0.8 },
      { brano: 'bportb', type: 'interpretazione', note: uiText('Più veloce, cresce la tensione') },
      { brano: 'bportb', type: 'interpretazione', scope: 'enfasi', note: uiText('Il punto di svolta'), on: uiText('Poi il vento cambiò.') },
      { id: 'cportoporta', brano: 'bportc', type: 'effetto', note: uiText('Una porta sbatte'), sample: 'porta-legno', position: 'inizio', offset: 0.8, gain: 0.9 },
      { brano: 'bportc', type: 'effetto', note: uiText('Passi di corsa'), sample: 'passi-selciato', position: 'inizio', offset: 0, gain: 0.8 },
      { brano: 'bportc', type: 'interpretazione', scope: 'testo', note: uiText('Più piano, quasi sottovoce'), on: uiText('Nessuno parlava più: si sentivano soltanto la pioggia e il mare.') },
      { brano: 'bportc', type: 'pausa', position: 'dopo', duration: 1.5 },
      { brano: 'bportd', type: 'effetto', note: uiText('La campana'), sample: 'campana', position: 'inizio', offset: 0, wait: true, gain: 0.9 },
      { brano: 'bportd', type: 'interpretazione', note: uiText('Lento, a voce bassa') },
      { brano: 'bportd', type: 'respiro', level: 'espressiva', note: '', at: uiText('la mattina dopo:') }
    ],
    // Modifiche manuali di montaggio già presenti nell'esempio.
    edits: { 'c-cportoporta': { dStart: -0.4, gain: 0.7 }, 'c-cportopiazza': { fadeOut: 3 } }
  }
};

function createDemo(kind = 'semplice') {
  if (HSW.docChangeGuard(() => createDemo(kind))) return; // l'esempio è un altro documento: un appunto a metà si perderebbe
  return HSW.addInTurn(() => addDemo(kind));
}
async function addDemo(kind) {
  const d = DEMOS[kind];
  // Un paragrafo per brano: gli intervalli si calcolano dal testo lineare
  // (paragrafi uniti da «\n»), senza marcatori nell'HTML.
  const html = d.brani.map(([, t]) => `<p>${esc(t)}</p>`).join('');
  S.adopting = true;
  try {
    const doc = core.addDocument(d.title, html);
    const p = { ...M.emptyProject(doc.id), enabled: true };
    let at = 0;
    const starts = {};
    for (const [id, t] of d.brani) { starts[id] = at; p.anchors[id] = { s: at, e: at + t.length, v: 1 }; p.brani[id] = { created: Date.now() }; at += t.length + 1; }
    p.cues = d.cues.map(({ at: after, on, ...c }) => {
      const cue = { id: c.id || M.uid('c'), ...c };
      // Indicazioni ancorate al testo: punto dopo un frammento, oppure il frammento.
      const frag = after || on;
      if (frag) {
        const text = d.brani.find(([id]) => id === c.brano)[1], i = text.indexOf(frag);
        if (i < 0) throw new Error(uiText`Esempio: «${frag}» non è nel brano ${c.brano}`);
        const s = starts[c.brano] + i;
        p.anchors[cue.id] = after ? { s: s + frag.length, e: s + frag.length, v: 1, kind: 'point' } : { s, e: s + frag.length, v: 1, kind: 'span' };
      }
      return cue;
    });
    p.edits = JSON.parse(JSON.stringify(d.edits || {}));
    mirrorNew(p);
    await store.putProject(p);
  } finally { S.adopting = false; await loadDocProject(); } // anche se non si è potuto salvare: il documento c'è, e aspetta il suo progetto
  setScorePanel(true);
  core.notify('info', uiText('Esempio dimostrativo: testo inventato, non una ricostruzione storica.'));
}

// ------------------------------------------------------------------ menu Esporta
// Due sezioni accanto a «Documento»: il prodotto sonoro finito e il progetto
// da cui si continua a lavorare. Ogni voce dice perché non è disponibile.
/**
 * Si può preparare l'audio: ci sono anche le voci e i suoni che stanno entrando nel documento. Senza, nel file mancherebbero o ci
 * sarebbero ancora quelli di prima; e la finestra, che si apre dopo, elenca ciò che manca davvero. false se intanto si è lasciato
 * il documento, o si è chiesta un'altra esportazione.
 */
async function audioReady() {
  if (!ready()) return true; // non si può ancora: è la finestra a dire perché
  const { id } = core.docs.current, no = uiText('Esportazione non riuscita: ');
  try { if (!await exportReady(id)) return false; } catch (e) { core.notify('error', no + e.message); return false; }
  if (core.docs.current.id === id) return true;
  core.notify('warning', no + uiText('hai lasciato il documento prima che fosse pronta'));
  return false;
}
function registerExports() {
  Object.assign(HSW, { exportProject: exportProjectFile, exportCollection: exportCollectionFile }); // anche dal pannello «I tuoi dati»
  HSW.exportSections.push(() => {
    resolve();
    const late = notReady();
    const brani = late ? [] : S.resolved.brani;
    const recorded = () => S.resolved.brani.filter(b => M.selectedTake(S.project, b.id)).length, voices = late ? 0 : recorded();
    const noVoice = uiText('Serve almeno una voce: registrala o importala in Registrazione');
    const noAudio = late || (!brani.length ? uiText('Serve almeno un brano: aprilo dalla Partitura in Scrittura')
      : !voices && !materialsArriving(S.docId).length ? noVoice : false);
    const audio = profile => async () => {
      if (S.view !== 'montaggio') { S.montage.status = null; }
      if (!await audioReady()) return;
      if (ready() && !recorded()) { core.notify('warning', noVoice); return; } // la prima voce si aspettava, ma non si è salvata
      openExportDialog({ profile, change: fn => { fn(); persist(); }, setStatus: () => {} });
    };
    return {
      id: 'audio', title: uiText('Produzione sonora'), hint: voices ? uiText`${voices} ${voices === 1 ? uiText('brano registrato') : uiText('brani registrati')} su ${brani.length}: si esporta il montaggio com'è ora.` : uiText('Il racconto sonoro finito, da ascoltare o pubblicare.'),
      items: [
        { label: uiText('MP3 narrazione'), hint: uiText('192 kbps, stereo: voce con ambienti e suoni'), icon: 'download', attrs: { 'data-export': 'audio-narrazione' }, disabled: noAudio, run: audio('narrazione') },
        { label: uiText('MP3 voce'), hint: uiText('96 kbps, mono: file leggero di sola voce'), icon: 'download', attrs: { 'data-export': 'audio-voce' }, disabled: noAudio, run: audio('voce') },
        { label: uiText('WAV master'), hint: uiText('Qualità piena, per archiviare o rielaborare'), icon: 'download', attrs: { 'data-export': 'audio-master' }, disabled: noAudio, run: audio('master') },
        { label: uiText('Partitura narrativa stampabile'), hint: uiText('Testo e indicazioni di regia, per chi legge e registra'), icon: 'print', attrs: { 'data-export': 'score' }, disabled: late || (!brani.length && uiText('Serve almeno un brano: aprilo dalla Partitura in Scrittura')), run: () => printScore() }
      ]
    };
  }, () => ({
    id: 'progetto', title: uiText('Progetto modificabile'), hint: uiText('Per continuare a lavorarci, anche su un altro computer: si riapre con «Apri».'),
    items: [
      { label: uiText`Progetto (${EXTENSION})`, hint: ready() && M.isBlankProject(S.project) ? uiText('Questo documento: il testo; partitura e registrazioni quando ci saranno') : uiText('Questo documento: testo, partitura, registrazioni, suoni e montaggio'), icon: 'docs', attrs: { 'data-export': 'project' }, run: () => exportProjectFile() },
      { label: uiText`Raccolta di progetti (${EXTENSION})…`, hint: uiText('Più documenti in un solo file, per esempio i lavori di un laboratorio'), icon: 'docs', attrs: { 'data-export': 'collection' }, run: () => exportCollectionFile() }
    ]
  }));
}

// ------------------------------------------------------------------ avvio
const resolveSoon = debounce(() => {
  if (!ready()) return; // si sta aprendo un altro documento: si ridisegna quando arriva il suo progetto
  resolve();
  noticeNewOrphans();
  if (S.view === 'scrittura' && document.body.classList.contains('hs-score-panel')) { renderScoreIfIdle(); drawMargin(); }
}, 250);
function renderScoreIfIdle() {
  // Non ridisegnare la partitura mentre si compila un'indicazione.
  if (S.editingCue && document.activeElement && $('#hsScore').contains(document.activeElement)) return;
  if (S.editingNote && document.activeElement && $('#hsNotes').contains(document.activeElement)) return;
  if ($('#hsLibrary')) return;
  renderScore();
}

async function init() {
  if (!core) { console.warn('[Studio] adattatore del Writer non disponibile'); return; }
  // Il testo si può già scrivere, il progetto arriverà: si seguono da subito le modifiche e i cambi di
  // documento. Gli intervalli seguono ogni modifica subito (anche annulla/ripeti del core); la Partitura
  // si ridisegna poco dopo.
  trackOpen();
  for (const type of ['pointerdown', 'click', 'change']) window.addEventListener(type, stopHeld, true); // di qui passa tutto ciò che nei pannelli cambia il progetto
  document.addEventListener('hsw:input', e => { trackInput(!!(e.detail && e.detail.replaced)); if (S.project && !waiting()) resolveSoon(); });
  document.addEventListener('hsw:doc', () => loadDocProject());
  // Anche i documenti eliminati mentre Studio si carica: il loro progetto e le loro voci non devono restare nel browser.
  document.addEventListener('hsw:docdeleted', e => { dropMirror(e.detail.id); syncUnsaved(); store.deleteProject(e.detail.id).catch(err => console.warn('[Studio]', err)); });
  // Un documento che non si è mai riusciti a salvare clearAll non lo trova: una sua voce ancora in lettura resterebbe nel browser.
  document.addEventListener('hsw:alldeleted', () => { if (S.project) store.markDeleted(S.project.docId); for (const docId of unsaved.keys()) store.markDeleted(docId); store.clearAll().then(loadUserSamples).catch(err => core.notify('error', uiText('Registrazioni non eliminate: ') + err.message)); });
  buildShell();
  initAside();
  startDevices();
  // Esc è di ciò che è aperto davanti, anche se il fuoco non è lì: un clic su un punto vuoto l'ha tolto.
  let closing = false; // la base chiude le sue finestre e le Impostazioni prima che Esc arrivi all'ascoltatore qui sotto
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const front = inFront();
    closing = !!(front || $('#settingsPanel.open'));
    if (!front || front.contains(e.target)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    front.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }, true);
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented) return;
    if (e.altKey && !e.ctrlKey && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); if (!inFront()) setView(['scrittura', 'registrazione', 'montaggio'][+e.key - 1]); }
    if (e.key === 'Escape' && S.view !== 'scrittura' && !closing && !S.recorder && !S.montage.selected) setView('scrittura');
  });
  await Promise.all([loadCatalog(), loadUserSamples()]);
  started = true;
  HSW.openArchive = openArchive;
  HSW.languageChangeBlocked = () => hasDrafts() || diaryDirty() || !!(S.recorder || S.splitting || S.montage.adapt);
  // Cambio di documento con una modifica non salvata della Partitura: si
  // chiede prima (il core cambia documento solo dopo la decisione).
  // stay: la domanda compare da sola, e se si resta chi scriveva ritrova il suo cursore.
  HSW.docChangeGuard = (proceed, what = uiText('cambiare documento'), stay) => {
    const at = document.activeElement;
    leaveField();
    if (!ready() || !hasDrafts() || store.isDeleted(S.project.docId)) return false; // il modulo di un documento già lasciato, o eliminato, non si salva più
    guardDrafts(proceed, what, stay && (() => { if (document.activeElement === document.body && at.isConnected) at.focus({ preventScroll: true }); stay(); }));
    return true;
  };
  HSW.privacyExtra = async () => {
    const u = await store.usage();
    // Se un progetto non si legge non si legge nemmeno l'elenco: si conta su quelli che si leggono.
    const all = await store.listProjects().catch(() => Promise.all(core.docs.docs.map(d => store.getProject(d.id).catch(() => null))));
    const pages = all.reduce((sum, p) => sum + diaryCount(p), 0);
    const diary = pages ? uiText` Il diario contiene <strong>${diaryLabel(pages)}</strong>: anche questo resta nel browser e viene eliminato insieme ai documenti.` : '';
    if (!u.recordings) return diary;
    const mb = u.bytes / 1048576;
    return uiText`Le registrazioni e i suoni di Studio sono <strong>${u.recordings}</strong> (circa ${mb < 1 ? Math.max(1, Math.round(u.bytes / 1024)) + ' KB' : mb.toFixed(1) + ' MB'}) e vengono eliminati insieme ai documenti.` + diary;
  };
  // Accesso in sola lettura per i test e la diagnostica.
  HSW.studioApi = { state: S, compose, resolve, refresh, persist, activeStreams: A.activeStreams, flushSaves };
  HSW.studioReady = true;
  registerExports();
  // I tasti che cambiano il testo (Annulla, Ripeti, grassetto, titoli…) sono del foglio solo in Scrittura, con niente aperto davanti e
  // fuori dai campi, dal diario e dalle Impostazioni. La base li darebbe al suo testo da ovunque, anche quando non si vede.
  const ofSheet = () => {
    const a = document.activeElement;
    return S.view === 'scrittura' && !inFront() && !(a && a.closest('input, textarea, select, #hsDiary, #settingsPanel'));
  };
  // Ctrl+Z / Ctrl+Y (e i pulsanti annulla/ripeti) annullano prima le
  // operazioni del pannello fatte su questo stesso testo, poi il testo.
  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const redo = k === 'y' || (k === 'z' && e.shiftKey);
    if (k !== 'z' && k !== 'y') return;
    if (ofSheet() && undoKey(redo)) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // Altrove si fermano prima della base, che ascolta sul documento. Annulla e Ripeti li hanno anche il montaggio e il diario, e in un campo
  // li fa il browser. Gli altri non sono di nessuno: la base porterebbe pure il cursore nel foglio, e ciò che si scrive dopo finirebbe lì.
  document.documentElement.addEventListener('keydown', e => {
    const undo = /^[zy]$/i.test(e.key), text = undo || /^[biuk]$/i.test(e.key) || (e.altKey && /^[0-3]$/.test(e.key));
    if (!(e.ctrlKey || e.metaKey) || !text || ofSheet()) return;
    e.stopPropagation();
    if (!undo) e.preventDefault(); // il browser ne farebbe cose sue: Ctrl+U apre il codice della pagina
  });
  // Il browser però, finito ciò che si è scritto nel campo, passerebbe ad altro: al foglio, anche nascosto, o al campo di prima.
  window.addEventListener('beforeinput', e => {
    if (!/^history/.test(e.inputType) || (core.editorEl.contains(e.target) ? ofSheet() : e.target === document.activeElement)) return;
    e.preventDefault(); e.stopPropagation();
  }, true);
  for (const [id, redo] of [['undoBtn', false], ['redoBtn', true]]) {
    const b = document.getElementById(id);
    if (b) b.addEventListener('click', e => { if (undoKey(redo)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  }
  document.addEventListener('hsw:render', () => { if (S.project) setTimeout(() => { resolve(); drawMargin(); }, 0); });
  window.addEventListener('resize', redrawMargin);
  // Il montaggio ha un proprio annulla/ripeti: i tasti vengono intercettati prima del core.
  document.addEventListener('keydown', onMontageKey, true);
  window.addEventListener('pagehide', () => stopMonitor());
  // Legge i progetti prima che l'apertura possa risalvarli: conta quando ci ha lavorato la persona.
  purgeOldAudio().catch(e => console.warn('[Studio]', e));
  await loadDocProject();
  document.documentElement.classList.add('hs-studio-ready');
  // Lo stesso per gli altri documenti, che potrebbero non essere riaperti.
  store.listProjects().then(all => all.filter(p => p.docId !== S.docId).forEach(p => completeDeletions(p))).catch(e => console.warn('[Studio]', e));
}

// Il Writer può restare in attesa di un'altra scheda dopo DOMContentLoaded.
if (core && core.ui) init();
else document.addEventListener('hsw:ready', () => init(), { once: true });
