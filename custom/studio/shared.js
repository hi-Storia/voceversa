import { uiText } from './i18n.js';
// Hi-Storia Studio — stato condiviso, utilità e accesso ai dati.
// Usato da tutti i moduli dell'interfaccia (score, record, montage, library).

import * as M from './model.js';
import * as AN from './anchors.js';
import * as store from './store.js';
import * as A from './audio.js';

export const HSW = window.HSW;
export const core = HSW && HSW.core;

/** Nessun brano: prima che il progetto arrivi, o quando non si legge. */
export const noBrani = () => ({ brani: [], orphans: [], free: [], freeWords: 0, text: '', marks: [], notes: [] });

export const S = {
  project: null,
  docId: null,
  resolved: noBrani(),
  // ancoraggi: testo di riferimento, ultima selezione, istantanee per annulla/ripeti
  track: { docId: null, base: '', hint: null, snaps: new Map() },
  opening: null,         // documento aperto che aspetta il suo progetto (vedi trackOpen)
  lastSel: null,         // ultima selezione nel foglio (posizioni nel testo lineare)
  panelUsed: false,      // da quando c'è il progetto, nel pannello si è già aperto qualcosa a mano
  view: 'scrittura',
  catalog: { samples: [] },
  userSamples: [],
  loadToken: 0,
  // partitura
  editingCue: null,
  // appunti (scheda alternativa alla Partitura nello stesso pannello)
  asideTab: 'partitura',  // 'partitura' | 'appunti'
  editingNote: null,     // bozza dell'appunto in modifica (sospesa come quella delle indicazioni)
  noteFocus: null,       // appunto scelto (testo evidenziato, scheda aperta)
  splitting: null,       // divisione di un brano in corso: { brano, para } (nulla cambia prima della conferma)
  scoreFocus: null,      // brano scelto (selezione condivisa fra testo, margine e pannello)
  knownOrphans: new Set(),
  ops: { undo: [], redo: [] }, // operazioni sulla segmentazione (annulla/ripeti, anche con Ctrl+Z)
  ghosts: {},            // intervalli delle operazioni annullabili, seguiti anch'essi durante la scrittura
  // Audio di registrazioni eliminate che «Annulla» può ancora recuperare: si cancella lasciando il
  // documento o, se la pagina si chiude prima, alla riapertura. L'elenco sta nel progetto, così si
  // salva insieme alla modifica che ha tolto le registrazioni (anche con Annulla e Ripeti).
  get pendingAudioDelete() { return S.project ? (S.project.pendingAudioDelete = S.project.pendingAudioDelete || []) : []; },
  set pendingAudioDelete(ids) { if (S.project) S.project.pendingAudioDelete = ids; },
  // registrazione
  selected: null,
  recorder: null,
  retake: null,          // la frase di una take che si sta rifacendo (retake.js)
  monitor: null,
  // ascolto
  player: null,
  starting: null,        // l'ascolto che si sta preparando (suoni da leggere, volume da misurare): se lo si ferma, o se ne chiede un altro, non è più lui
  preview: null,
  seek: 0,
  timeline: null,
  // montaggio
  montage: { selected: null, pps: 60, undo: [], redo: [], follow: true }
};

/** Collegamenti fra moduli, impostati da studio.js. */
export const hooks = { refresh() {}, reload() {}, setView() {}, renderScore() {}, drawMargin() {}, renderNotes() {}, drawNotes() {}, followNotes() {},
  // Diario (diary.js): accanto a ciò che si ha davanti, mai mentre si registra.
  diaryLink: () => null, diaryInvite: () => null, diaryStory: () => null, diaryMoment() {}, chooseTake() {}, diaryCites: () => false, diaryBusy: () => false, diaryQuiet() {}, renderDiary() {} };

// ------------------------------------------------------------------ utilità DOM
export const $ = s => document.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
export const fmtTime = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
/** Minuti e secondi, senza decimi: 0:07. */
export const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const fmtDb = v => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1)} dB` : '−∞ dB');
/**
 * Dove si è, se ci si muove con la tastiera: chiusa una finestra si riparte da lì. Chi usa il mouse non lo cerca; e con il fuoco sul
 * pulsante Spazio lo premerebbe, invece di far partire l'ascolto o la registrazione.
 */
export function keyboardAt() {
  const e = document.activeElement;
  try { return e.matches(':focus-visible') ? e : null; } catch (x) { return null; } // un browser che non sa dirlo
}
/** Toglie una finestra. Se il fuoco era lì, o da nessuna parte, torna dov'era quando la si è aperta (dlg.back). */
export function leaveDialog(dlg) {
  const { back } = dlg, lost = dlg.contains(document.activeElement) || document.activeElement === document.body;
  dlg.remove();
  const at = back && (back.isConnected ? back : document.getElementById(back.id)); // un pannello, ridisegnandosi, rifà i suoi pulsanti
  if (lost && at) at.focus({ preventScroll: true });
}
/** La finestra o il menu aperti davanti a tutto (l'ultimo, se sono più d'uno). Finché c'è, i tasti sono suoi, ovunque sia il fuoco. */
export const inFront = () => [...document.querySelectorAll('.modal.open, dialog[open], .hsw-pop')].pop();
export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const icon = n => (HSW.icon ? HSW.icon(n) : '');

const ICONS = {
  studio: '<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 11v2"/>',
  write: '<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  mix: '<path d="M4 6h10M4 12h16M4 18h7"/><circle cx="17" cy="6" r="2"/><circle cx="14" cy="18" r="2"/>',
  play: '<path d="M7 5v14l12-7z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  effetto: '<path d="M13 3 5 13h6l-1 8 8-10h-6z"/>',
  ambiente: '<path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/>',
  pausa: '<path d="M9 6v12M15 6v12"/>',
  interpretazione: '<path d="M12 4v10M8 8v6M16 8v6M4 11v3M20 11v3"/><path d="M8 19h8"/>',
  respiro: '<path d="M10 4 6 20M18 4l-4 16"/>',
  punto: '<path d="M12 3v18"/><circle cx="12" cy="6" r="2.5"/>',
  zoomIn: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.5-4.5M8 11h6M11 8v6"/>',
  zoomOut: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.5-4.5M8 11h6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  library: '<path d="M4 4v16M9 4v16M14 4l5 16"/>',
  upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
  reset: '<path d="M4 12a8 8 0 1 0 3-6.2"/><path d="M4 4v5h5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  unlink: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7M3 3l18 18"/>',
  focus: '<path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4"/>',
  headphones: '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.2-2.4 3.7M12 17.2v.1"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevronUp: '<path d="m6 15 6-6 6 6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>',
  loop: '<path d="M17 3l3 3-3 3"/><path d="M4 11V9a3 3 0 0 1 3-3h13"/><path d="M7 21l-3-3 3-3"/><path d="M20 13v2a3 3 0 0 1-3 3H4"/>',
  abbassa: '<path d="M4 9.5h3L11 6v12l-4-3.5H4z"/><path d="M16 9v7M13.5 13.5 16 16l2.5-2.5"/>',
  curva: '<path d="M3 18 8.5 9l5.5 6L21 5"/><circle cx="8.5" cy="9" r="2" fill="currentColor"/><circle cx="14" cy="15" r="2" fill="currentColor"/>'
};
export const sicon = n => `<svg class="hsw-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
/**
 * Ambiente ancora vuoto (Registrazione, Montaggio senza brani): che cosa si
 * farà qui, in tre passi, e da dove si comincia. Le azioni sono pulsanti già
 * costruiti; nessuna scelta viene fatta al posto di chi scrive.
 */
export function blankGuide({ id, title, lead, steps, actions = [], extra = null }) {
  return h('div', { class: 'hs-blank hs-blank-guide', id },
    h('h2', {}, title),
    h('p', { class: 'hs-blank-lead' }, lead),
    h('ol', { class: 'hs-blank-steps' }, ...steps.map(([ic, name, text]) =>
      h('li', {}, h('span', { class: 'hs-blank-ic', html: sicon(ic) }), h('strong', {}, name), h('span', {}, text)))),
    actions.length ? h('div', { class: 'hs-blank-actions' }, ...actions) : null,
    extra);
}
/**
 * Il progetto del documento che si vede non si legge (unread): lo dicono il pannello di Scrittura e il Diario, al posto
 * di ciò che mostrerebbero. Nulla si perde da solo: si riprova, e intanto si scrive.
 */
export function unreadBox() {
  const retry = h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-fk': 'retry', onclick: async () => {
    const place = retry.closest('#hsAside, #hsDiary');
    retry.disabled = true;
    retry.textContent = uiText('Riprovo…');
    await hooks.reload();
    const again = unread() && place && place.querySelector('.hs-unread button');
    if (again) again.focus({ preventScroll: true });
  } }, uiText('Riprova'));
  return h('div', { class: 'hs-form-guard hs-unread', role: 'group', 'aria-label': uiText('Progetto non letto') },
    h('p', {}, uiText('Il browser non riesce a leggere il progetto di questo documento.')),
    h('p', { class: 'hs-hint' }, uiText('Il testo c’è, e puoi continuare a scriverlo. Partitura, registrazioni, montaggio e diario restano come sono: finché non si leggono, VoceVersa non scrive nulla al loro posto.')),
    h('p', { class: 'hs-hint' }, uiText('Se non basta riprovare, chiudi il browser e riaprilo. Per andare avanti intanto, copia il testo in un documento nuovo.')),
    h('div', { class: 'hs-row' }, retry));
}
export const CUE_COLOR = { effetto: '#D99A2B', ambiente: '#5BA8C2', pausa: '#6B8EA3', interpretazione: '#8B6FC0', respiro: '#8B6FC0' };
export const TRACK_LABEL = { voce: uiText('Voce'), effetti: uiText('Effetti'), ambienti: uiText('Ambienti') };

export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ------------------------------------------------------------------ campioni
export const sampleUrl = s => new URL('./samples/' + s.file, import.meta.url).href;
// Traduci solo la presentazione del catalogo incluso. L'archivio usa sempre S.catalog.
export function catalogEntries() {
  if (!HSW.sampleLabels) return S.catalog.samples;
  return S.catalog.samples.map(s => {
    const labels = HSW.sampleLabels[s.id];
    if (!labels) return s;
    return { ...s, title: labels.title, tags: labels.tags, place: labels.place ?? s.place,
      modifications: labels.modifications ?? s.modifications,
      context: labels.context ?? uiText("Suono generato al computer: evoca l'atmosfera, non documenta un luogo o un'epoca."),
      author: s.origin === 'sintetico' ? uiText('Hi-Storia (generato da scripts/make-samples.mjs)') : s.author,
      license: s.license === 'Pubblico dominio' ? uiText('Pubblico dominio') : s.license };
  });
}
export function allSamples() {
  const extra = Object.entries((S.project && S.project.extraSamples) || {}).map(([id, s]) => ({ ...s, id }));
  const seen = new Set();
  return [...catalogEntries(), ...S.userSamples, ...extra].filter(s => !seen.has(s.id) && seen.add(s.id));
}
export const sampleById = id => allSamples().find(s => s.id === id);

export async function fetchBytes(key) {
  const [kind, id] = key.split(/:(.+)/);
  if (kind === 'audio') {
    const rec = await store.getAudio(id);
    if (!rec) throw new Error(uiText('registrazione non trovata'));
    return rec.blob.arrayBuffer();
  }
  const s = S.catalog.samples.find(x => x.id === id);
  if (s) {
    const r = await fetch(sampleUrl(s));
    if (r.ok) return r.arrayBuffer();
  }
  const local = await store.getAudio('smp-' + id); // campioni propri o arrivati con un progetto
  if (local) return local.blob.arrayBuffer();
  throw new Error(uiText`campione «${id}» non disponibile`);
}

export function durations() {
  const d = {};
  for (const s of allSamples()) d['sample:' + s.id] = s.duration;
  if (S.project) for (const t of S.project.takes) d['audio:' + t.audio] = t.duration;
  return d;
}

export async function loadBuffers(tl) {
  const map = new Map();
  const keys = [...new Set(tl.clips.map(c => c.source).filter(Boolean))];
  await Promise.all(keys.map(async k => map.set(k, await A.loadBuffer(k, fetchBytes))));
  return map;
}

// ------------------------------------------------------------------ salvataggio
// Salvataggi immediati e in coda. Ogni salvataggio porta con sé il progetto
// per cui è stato chiesto: se nel frattempo si cambia documento, non si
// salva il progetto sbagliato e non si perde la modifica.
let saveQueue = Promise.resolve();
const lastSave = new Map(); // docId → l'ultimo salvataggio chiesto per quel documento
export function persist(project = S.project) {
  if (!project) return saveQueue;
  const job = saveQueue.then(() => saveProject(project));
  lastSave.set(project.docId, job);
  // L'indicatore "Salvato nel browser" aspetta la conferma di IndexedDB. Sa solo dell'ultimo salvataggio: il resto lo dice syncUnsaved.
  HSW.trackSave(uiText('Partitura e montaggio'), job).catch(() => {}).then(syncUnsaved);
  saveQueue = job.catch(() => {});
  return saveQueue;
}
async function saveProject(project) {
  if (window.__hsSaveDelay) await new Promise(r => setTimeout(r, window.__hsSaveDelay)); // solo per i test
  return alone(project.docId, () => saveNow(project));
}
async function saveNow(project) {
  if (store.isDeleted(project.docId)) return; // eliminato mentre il salvataggio era in coda: non c'è più nulla da salvare
  // Un documento usato solo per scrivere non crea dati di Studio: il
  // progetto resta in memoria finché non contiene qualcosa.
  if (project._virtual) {
    if (M.isBlankProject(project)) return;
    delete project._virtual;
  }
  try {
    await writeProject(project);
  } catch (e) {
    if (store.isDeleted(project.docId)) return; // eliminato mentre lo si scriveva
    const left = { project, error: e };
    unsaved.set(project.docId, left);
    core.notify('error', uiText('Partitura NON salvata: ') + why(left));
    throw e;
  }
}
/**
 * Progetti che non si è riusciti a salvare: docId → { project, error }. Finché uno è qui il progetto di quel documento è questo, e
 * nell'archivio ce n'è uno più vecchio (projectOf): lo si ritrova tornando nel documento, quando si riprova a salvarlo, e su questo
 * scrive chi finisce tardi. Ne esce quando è salvo, o se il suo documento non c'è più (syncUnsaved).
 */
export const unsaved = new Map();
/** Perché non si è salvato, e di quale documento, se non è quello che si vede. */
function why({ project: { docId }, error }) {
  const doc = docId !== core.docs.currentId && core.docs.docs.find(d => d.id === docId);
  return doc ? error.message.replace(/\.?$/, '. ') + uiText`Documento «${doc.title || uiText('Senza titolo')}».` : error.message;
}
/** La barra in basso dice che cosa è rimasto da salvare. Di un documento che non c'è più, eliminato o sostituito da un backup, nulla. */
export function syncUnsaved() {
  for (const docId of unsaved.keys()) if (!core.docs.docs.some(d => d.id === docId)) unsaved.delete(docId);
  const [first] = unsaved.values();
  HSW.setFailed(uiText('Partitura e montaggio'), first ? new Error(why(first)) : null);
}
/** Scrive il progetto nell'archivio. Riuscito, è salvo tutto ciò che contiene, anche ciò che prima non si era riusciti a salvare. */
export async function writeProject(project, files, needs) {
  await store.putProject(project, files, needs);
  if (unsaved.delete(project.docId)) syncUnsaved();
}
/**
 * Il progetto di un documento com'è adesso, nell'archivio o ancora solo qui (unsaved). Quello che è solo qui si dà in copia, come
 * se lo si leggesse: ciò che vi si aggiunge e poi non si riesce a scrivere non deve restarci. E si dà dopo che ha finito chi lo
 * sta scrivendo: se ci è riuscito, l'ultima versione è nell'archivio.
 */
export function projectOf(docId) {
  if (!unsaved.has(docId)) return store.getProject(docId);
  return alone(docId, () => (unsaved.has(docId) ? JSON.parse(JSON.stringify(unsaved.get(docId).project)) : store.getProject(docId)));
}
/** I progetti di tutti i documenti, come li dà projectOf. */
export const allProjects = async () => [...(await store.listProjects()).filter(p => !unsaved.has(p.docId)), ...[...unsaved.values()].map(u => u.project)];
const writes = new Map(); // docId → chi sta scrivendo il suo progetto adesso
/**
 * Il progetto di un documento lo scrive uno alla volta: chi vi aggiunge una take o una traccia, e la toglie se non ci riesce, e
 * persist, che lo salva com'è in quel momento. Nel mezzo citerebbe un file che poi non c'è. Dentro write non si aspetta un salvataggio.
 */
function alone(docId, write) {
  const job = Promise.resolve(writes.get(docId)).then(write);
  writes.set(docId, job.then(() => {}, () => {}));
  return job;
}
export const flushSaves = () => saveQueue;
/** I salvataggi di un documento chiesti fin qui sono finiti, riusciti o no (quelli degli altri possono essere ancora in coda). */
export const savesOf = async docId => { try { await lastSave.get(docId); } catch (e) { /* già detto da saveProject */ } };

// ------------------------------------------------------------------ ancoraggi
// Gli intervalli dei brani (project.anchors) sono posizioni nel testo lineare
// del documento. A ogni modifica del foglio (digitazione, incolla, formato,
// annulla e ripeti del core) si confronta il testo prima e dopo e gli
// intervalli seguono la modifica (anchors.js). Il documento non contiene
// alcun marcatore.
const ANCHOR_MIRROR = 'hs-anchors:';
const SNAP_LIMIT = 240;
const htmlKey = html => AN.fingerprint(html || '');
const cloneAnchors = a => JSON.parse(JSON.stringify(a || {}));
export const textModel = () => AN.textModel(core.editorEl);
export const editorKey = () => htmlKey(core.editorEl ? core.editorEl.innerHTML : '');

/**
 * Copia sincrona degli intervalli in questo browser, scritta insieme al testo:
 * se la pagina si chiude prima che il progetto sia salvato (IndexedDB è
 * asincrono), all'apertura le posizioni corrispondono comunque al testo.
 */
function mirrorAnchors() {
  if (!S.project || !S.track.docId || S.project.docId !== S.track.docId) return;
  writeMirror(S.track.docId, S.track.base, S.project.anchors);
}
function writeMirror(docId, text, anchors) {
  try {
    const a = {};
    for (const [id, x] of Object.entries(anchors || {})) a[id] = [x.s, x.e, x.v || 0, x.kind || 0];
    if (!Object.keys(a).length && !localStorage.getItem(ANCHOR_MIRROR + docId)) return;
    localStorage.setItem(ANCHOR_MIRROR + docId, JSON.stringify({ fp: AN.fingerprint(text), a }));
  } catch (e) { /* solo una protezione in più */ }
}
/**
 * Progetto appena creato per il documento aperto (un esempio, un file .vove): la copia c'è da subito,
 * così segue anche ciò che si scrive prima che il progetto sia salvato e caricato.
 */
export function mirrorNew(project) {
  const { text } = textModel();
  if (!project.anchorText || project.anchorText.fp === AN.fingerprint(text)) writeMirror(project.docId, text, project.anchors);
}
export function readMirror(docId) {
  try { return JSON.parse(localStorage.getItem(ANCHOR_MIRROR + docId) || 'null'); } catch (e) { return null; }
}
export function dropMirror(docId) { try { localStorage.removeItem(ANCHOR_MIRROR + docId); } catch (e) { /* niente */ } }

function snapshot(snaps = S.track.snaps, k = editorKey(), anchors = S.project && S.project.anchors) {
  snaps.delete(k);
  snaps.set(k, cloneAnchors(anchors));
  if (snaps.size > SNAP_LIMIT) snaps.delete(snaps.keys().next().value);
}

// ---- dal testo che compare al progetto che arriva
// Il testo di un documento si vede, e si può scrivere, prima che il suo progetto arrivi da IndexedDB:
// su un computer lento passa anche un secondo. Gli intervalli del progetto valgono per il testo
// dell'apertura: lo si tiene, si annota ogni modifica e all'arrivo gli intervalli la ripercorrono
// (attachAnchors), come se il progetto ci fosse sempre stato. Fino ad allora S.project manca, o è
// ancora quello del documento di prima, e non segue questo testo.

/**
 * Un documento si è aperto. L'avviso può arrivare due volte per la stessa apertura: la seconda non riparte da
 * capo. Se il progetto in memoria è ancora il suo e segue il testo non si aspetta nulla: succede a chi, mentre
 * si apre un file .vove, torna al documento di prima.
 */
export function trackOpen() {
  if (waiting() || !core.editorEl) return;
  const docId = core.docs.currentId, { text } = textModel(), old = S.track.base;
  if (S.project && S.project.docId === docId && S.track.docId === docId) {
    if (text === old) { S.opening = null; arrived(); return; }
    // Lo stesso documento con un altro testo: un backup ripristinato. La copia segue ciò di cui si sa con
    // certezza dove finisce; il resto si cerca dalla citazione (placeAnchors).
    const ch = AN.diffText(old, text);
    followMirror(docId, old, text, ch, AN.certain(old, text, ch));
  }
  S.opening = { docId, text, key: editorKey(), mirror: readMirror(docId), base: text, steps: [], snaps: new Map() };
}
/** Il progetto in memoria smette di seguire il foglio: da qui il documento aperto aspetta il suo. */
export function trackStop() {
  // Chi lascia il documento appena ha scritto non aspetta i timer: il progetto si salva con gli intervalli dell'ultima lettera.
  if (S.project && S.project.docId === S.track.docId && rememberAnchors(S.track.base)) persistSoon();
  persistNow();
  S.track = { docId: null, base: '', hint: null, snaps: new Map() };
  trackOpen();
}
/** Il documento aperto aspetta ancora il suo progetto? */
export const waiting = () => !!S.opening && S.opening.docId === core.docs.currentId;
/** Il progetto in memoria è del documento che si vede, e segue il suo testo? Aprendone un altro, finché non arriva il suo, è ancora quello di prima. */
export const ready = () => !!S.project && S.project.docId === core.docs.currentId && !waiting();

/**
 * Per ciò che finisce più tardi (un file da scegliere, una lettura): il progetto in cui si è cominciato è ancora quello su cui
 * si lavora? Cambiando documento no, nemmeno se poi ci si torna: il progetto è stato riletto.
 */
export const here = () => { const { project } = S; return () => S.project === project && ready(); };
/** Un file scelto quando non si è più lì (here): non entra nel documento che si vede, e lo si dice. */
export const tooLate = file => core.notify('warning', uiText`«${file.name}» non è stato importato: hai lasciato il documento per cui lo sceglievi.`);
/**
 * Voci e suoni che si stanno fermando, leggendo o scrivendo: per chi li ha registrati o scelti ci sono già, ma nel loro progetto
 * entrano solo alla fine, e flushSaves non li conosce. Chi esporta, un file .vove o l'audio, li aspetta (materialsArriving): una
 * promessa per ciascuno, di un documento o di tutti, che finisce anche se non si salvano, dopo le domande che ne seguono.
 */
const coming = new Set();
export async function arriving({ docId }, work) {
  let end;
  const material = { docId, done: new Promise(go => { end = go; }) };
  coming.add(material);
  try { return await work(); } finally { coming.delete(material); end(); }
}
export const materialsArriving = docId => [...coming].filter(m => !docId || m.docId === docId).map(m => m.done);

/**
 * Il progetto del documento che si vede c'è, forse, ma il browser non è riuscito a leggerlo (loadDocProject). Si continua
 * ad aspettarlo: uno vuoto al suo posto, al primo salvataggio, lo sostituirebbe.
 */
export const unread = () => waiting() && !!S.opening.unread;

const arrivals = []; // chi aspetta (whenReady)
export const arrived = () => { for (const go of arrivals.splice(0)) go(); };
/**
 * Aspetta che il documento che si vede abbia il suo progetto (e ciò che chiede ok). Se intanto se ne apre un altro, aspetta
 * quello; se non si legge finisce con un errore, perché potrebbe non arrivare mai.
 */
export async function whenReady(ok = ready) {
  while (!ok()) {
    if (unread()) throw new Error(uiText('il browser non riesce a leggere il progetto di questo documento'));
    await new Promise(go => arrivals.push(go));
  }
}
/**
 * Il progetto su cui scrivere ciò che si è preparato aspettando. Di solito è quello dato; ma se intanto si è lasciato il
 * documento, e magari ci si è tornati, il progetto è stato riletto: scritta sul primo, la modifica (o ciò che si è fatto
 * dopo) sparirebbe al salvataggio seguente. Chi scrive passa da inTurn.
 */
export async function latest(project) {
  const { docId } = project;
  for (;;) {
    if (docId === core.docs.currentId) await whenReady();
    if (S.project && S.project.docId === docId) return S.project;
    await flushSaves();
    const p = await projectOf(docId);
    if (docId !== core.docs.currentId) return p ? M.upgradeProject(p) : project; // riaperto proprio adesso: si ricomincia
  }
}
const turns = new Map(); // docId → l'ultima modifica chiesta per quel documento (inTurn)
/**
 * Scrive nel progetto (latest) ciò che si è preparato aspettando: una take, una traccia del Diario, una misura. Una modifica
 * alla volta per documento: di uno già lasciato ognuno legge una copia e la riscrive intera, e di due cominciate insieme
 * resterebbe solo l'ultima. write finisce quando ciò che ha scritto è confermato, o tolto perché non ci si è riusciti, o in
 * coda (persist): solo allora comincia la seguente. Chi cambia documento non aspetta. Dentro write non si chiede un altro turno.
 */
export function inTurn(project, write) {
  const { docId } = project, job = Promise.resolve(turns.get(docId)).then(async () => { const now = await latest(project); return alone(docId, () => write(now)); });
  turns.set(docId, job.then(() => {}, () => {}));
  return job;
}

/** Una modifica del testo mentre si aspetta il progetto. */
function noteEarly(replaced) {
  const o = S.opening, { text } = textModel(), hint = replaced ? null : S.track.hint;
  S.track.hint = null;
  const ch = AN.diffText(o.base, text, hint);
  if (ch) followMirror(o.docId, o.base, text, ch);
  o.base = text;
  o.steps.push({ ch, key: editorKey(), replaced });
}
/**
 * La copia sincrona segue la modifica anche senza il progetto: chi cambia documento o chiude la pagina
 * prima che arrivi ritrova tutto alla prossima apertura. Solo se la copia valeva per il testo di prima;
 * quelle delle versioni precedenti non dicono il tipo degli intervalli e restano come sono. sure: quali
 * intervalli si possono spostare; gli altri escono dalla copia.
 */
function followMirror(docId, old, text, ch, sure = () => true) {
  const m = readMirror(docId);
  if (!m || !m.a || m.fp !== AN.fingerprint(old) || Object.values(m.a).some(x => x.length < 4)) return;
  const kept = Object.entries(m.a).filter(([, [s, e]]) => sure(s, e));
  writeMirror(docId, text, AN.mapAll(Object.fromEntries(kept.map(([id, [s, e, v, kind]]) => [id, { s, e, v, kind }])), ch));
}

/** Il progetto è arrivato (o è stato convertito): da qui segue il testo attuale. */
export function trackReset() {
  S.track = { docId: core.docs.currentId, base: core.editorEl ? textModel().text : '', hint: null, snaps: waiting() ? S.opening.snaps : new Map() };
  S.opening = null;
  S.lastSel = null;
  S.panelUsed = false;
  if (document.activeElement === core.editorEl) observeSelection(); // il cursore può essere già nel testo
  if (S.project && S.project.docId === S.track.docId) { snapshot(); mirrorAnchors(); }
  arrived();
}
/** Ricorda la selezione del foglio (S.lastSel), in posizioni del testo lineare; false se non è nel foglio o il progetto non lo segue. */
export function observeSelection() {
  const root = core && core.editorEl, sel = getSelection();
  if (!root || S.track.docId !== core.docs.currentId || !sel.rangeCount || !root.contains(sel.anchorNode)) return false;
  const o = AN.selectionOffsets(root, sel);
  if (o) S.lastSel = { s: o.s, e: o.e, collapsed: o.collapsed || o.s === o.e };
  return true;
}

/** Un'operazione del pannello ha cambiato gli intervalli (il testo no). */
export function anchorsChanged() {
  if (!S.project) return;
  snapshot();
  mirrorAnchors();
}

/**
 * Prima di ogni modifica del foglio: la selezione serve a interpretare la
 * differenza (dove si è scritto, che cosa è stato sostituito).
 */
document.addEventListener('beforeinput', e => {
  const root = core && core.editorEl;
  if (!root || !(root === e.target || root.contains(e.target))) return;
  const sel = AN.selectionOffsets(root);
  S.track.hint = sel ? { s: sel.s, e: sel.e, type: e.inputType } : null;
}, true);

/**
 * Dopo ogni modifica del foglio (evento hsw:input, sincrono). replaced:
 * contenuto sostituito per intero (annulla/ripeti, cambio di documento).
 */
export function trackInput(replaced) {
  const root = core && core.editorEl;
  if (!root) return;
  if (waiting()) return noteEarly(replaced);
  const docId = core.docs.currentId;
  if (S.track.docId !== docId) return; // cambio di documento: ci pensa l'apertura
  const text = textModel().text;
  const hint = replaced ? null : S.track.hint;
  S.track.hint = null;
  const old = S.track.base;
  S.track.base = text;
  const project = S.project && S.project.docId === docId ? S.project : null;
  if (!replaced) S.ops.redo = []; // si scrive: le operazioni annullate non si ripetono più
  if (text === old) { if (project) snapshot(); return; }
  const ch = AN.diffText(old, text, hint);
  // Intervalli conservati dalle operazioni annullabili: seguono anch'essi il testo.
  for (const g of Object.values(S.ghosts)) for (const side of ['before', 'after']) for (const [id, a] of Object.entries(g[side] || {})) if (a) g[side][id] = AN.mapChange(a, ch, a.kind);
  // Punto o parte scelti in un modulo non ancora salvato: seguono anch'essi il testo.
  if (S.editingCue && S.editingCue._anchor) S.editingCue._anchor = AN.mapChange(S.editingCue._anchor, ch, S.editingCue._anchor.kind);
  if (S.editingNote && S.editingNote._anchor) S.editingNote._anchor = AN.mapChange(S.editingNote._anchor, ch, 'note');
  if (!project) return;
  project.anchors = moved(project.anchors, ch, replaced ? S.track.snaps.get(editorKey()) : null);
  snapshot();
  mirrorAnchors();
}
/**
 * Gli intervalli dopo una modifica del testo. Annulla/ripeti (snap: gli intervalli di quello stesso stato
 * del testo): ognuno torna esattamente dov'era, se nel frattempo non è stato cambiato dal pannello (versione).
 */
function moved(anchors, ch, snap) {
  const mapped = AN.mapAll(anchors || {}, ch);
  if (snap) for (const [id, a] of Object.entries(mapped)) if (snap[id] && (snap[id].v || 0) === (a.v || 0)) mapped[id] = { ...a, s: snap[id].s, e: snap[id].e };
  return mapped;
}

// ------------------------------------------------------------------ brani e composizione
/**
 * Risolve i brani dagli intervalli del progetto e dal testo attuale.
 * Brani «senza brano»: identificativi noti al progetto (con materiali o
 * ritrovati senza certezza) che non hanno un intervallo.
 */
export function resolve() {
  const root = core.editorEl;
  if (!S.project || !root) return;
  // Durante un cambio di documento il foglio mostra già il nuovo testo mentre
  // il progetto è ancora il precedente: non confrontarli.
  if (core.docs.currentId !== S.project.docId || waiting()) return;
  const model = textModel();
  const r = M.braniFromAnchors(model.text, S.project.anchors);
  const linked = new Set(r.brani.map(b => b.id));
  const known = new Set([...Object.keys(S.project.brani || {}), ...S.project.cues.map(c => c.brano), ...S.project.takes.map(t => t.brano)]);
  r.orphans = [...known].filter(id => !linked.has(id));
  r.text = model.text;
  // Indicazioni ancorate al testo (punti e parti): posizione e brano che le contiene.
  r.marks = [];
  for (const c of S.project.cues) {
    const a = S.project.anchors[c.id];
    if (!a || !a.kind) continue;
    const b = r.brani.find(x => x.id === c.brano);
    const n = model.text.length, s = Math.max(0, Math.min(n, a.s)), e = Math.max(s, Math.min(n, a.e));
    r.marks.push({ cue: c, s, e, kind: a.kind, brano: b || null, outside: !b || s < b.s || e > b.e || (a.kind === 'span' && e <= s) });
  }
  r.marks.sort((x, y) => x.s - y.s || x.e - y.e);
  // Appunti con un riferimento valido, nell'ordine del testo (numerati da 1).
  r.notes = M.placedNotes(S.project, model.text).map((p, i) => ({ ...p, n: i + 1 }));
  S.resolved = r;
  if (rememberAnchors(model.text) | M.rememberBrani(S.project, r)) persistSoon();
}
/** Citazioni e impronta del testo: servono a ritrovare gli intervalli se il testo cambia altrove. */
function rememberAnchors(text) {
  const p = S.project;
  let changed = false;
  for (const a of Object.values(p.anchors || {})) {
    const q = AN.quoteOf(text, a.s, a.e);
    if (!a.q || a.q.x !== q.x || a.q.p !== q.p || a.q.f !== q.f) { a.q = q; changed = true; }
  }
  const fp = AN.fingerprint(text);
  if (!p.anchorText || p.anchorText.fp !== fp) { p.anchorText = { fp }; changed = true; }
  return changed;
}
let persistTimer = null;
export function persistSoon() {
  const project = S.project;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => { persistTimer = null; if (project === S.project) persist(project); }, 400);
}
/** Ciò che aspetta il timer si salva subito: si lascia il documento, o si chiude la pagina. */
function persistNow() {
  if (!S.project || !persistTimer) return;
  clearTimeout(persistTimer); persistTimer = null;
  persist(S.project);
}
window.addEventListener('pagehide', persistNow);

/**
 * All'arrivo del progetto: prima i suoi intervalli trovano posto nel testo
 * dell'apertura, poi seguono le modifiche fatte mentre lo si aspettava. Le
 * istantanee di quegli stati servono ad annulla e ripeti, come sempre.
 */
export function attachAnchors(project) {
  noteEarly(false); // ciò che fosse cambiato senza avviso (es. una lettera accentata in composizione)
  const o = S.opening, out = placeAnchors(project, o.text, o.mirror);
  snapshot(o.snaps, o.key, project.anchors);
  for (const { ch, key, replaced } of o.steps) {
    if (ch) project.anchors = moved(project.anchors, ch, replaced ? o.snaps.get(key) : null);
    snapshot(o.snaps, key, project.anchors);
  }
  return out;
}

/**
 * Gli intervalli del progetto valgono per questo testo? (impronta). Altrimenti
 * si usa la copia sincrona, se corrisponde; altrimenti ogni intervallo viene
 * cercato con la sua citazione.
 * Un intervallo non ritrovato con certezza NON viene riassociato: il brano
 * resta fra quelli senza intervallo, con i suoi materiali, e si ricollega a mano.
 * Restituisce { relocated: [...], lost: [...] }.
 */
function placeAnchors(project, text, mirror) {
  const fp = AN.fingerprint(text);
  const out = { relocated: [], lost: [], lostCues: [], lostNotes: [] };
  const anchors = project.anchors || {};
  if (!Object.keys(anchors).length || (project.anchorText && project.anchorText.fp === fp)) return out;
  for (const [id, a] of Object.entries(anchors)) {
    const m = mirror && mirror.fp === fp && mirror.a && mirror.a[id];
    if (m) { anchors[id] = { ...a, s: m[0], e: m[1], v: m[2] ?? a.v }; continue; }
    // Senza impronta (progetto appena creato da Studio, es. un esempio) le posizioni valgono come sono.
    if (!project.anchorText) continue;
    const r = AN.relocate(text, a.q, a.s);
    if (r) { anchors[id] = { ...a, s: r.s, e: r.e }; out.relocated.push(id); continue; }
    delete anchors[id];
    if (a.kind === 'note') {
      // Appunto: resta, senza riferimento nel testo (da riposizionare o eliminare a mano).
      const n = (project.notes || []).find(x => x.id === id);
      if (n) { n.anchorLost = Date.now(); if (a.q && a.q.x) n.ref = a.q.x; }
      out.lostNotes.push(id);
      continue;
    }
    if (a.kind) {
      // Indicazione: resta nel suo brano, senza posizione nel testo (da riposizionare).
      const c = project.cues.find(x => x.id === id);
      if (c) c.anchorLost = Date.now();
      out.lostCues.push(id);
      continue;
    }
    project.brani[id] = { ...(project.brani[id] || {}), lost: Date.now() };
    out.lost.push(id);
  }
  return out;
}

/**
 * Conversione dai formati 1 e 2: l'estensione di ogni brano è ricostruita con
 * le regole di allora (dal blocco con il marcatore d'inizio fino al brano
 * successivo o alla fine del documento; vale la prima occorrenza non vuota;
 * riaggancio dei marcatori persi con le regole prudenti di allora). I brani
 * NON vengono ristretti al primo paragrafo. L'HTML non viene modificato: i
 * vecchi marcatori restano nel documento e da qui in poi sono ignorati.
 * Le registrazioni fatte sul testo di un brano restano valide (impronta).
 */
export function migrateLegacy(project) {
  const from = +project.format || 1;
  const root = core.editorEl;
  const legacy = M.legacyResolveBrani(root, project, { relink: true });
  const model = AN.textModel(root, legacy.brani.flatMap(b => {
    const first = b.blocks[0], last = b.blocks[b.blocks.length - 1];
    const startOf = blk => (blk.el ? { node: blk.el, offset: 0 } : { node: root, offset: [...root.childNodes].indexOf(blk.nodes[0]) });
    const endOf = blk => (blk.el ? { node: blk.el, offset: blk.el.childNodes.length } : { node: root, offset: [...root.childNodes].indexOf(blk.nodes[blk.nodes.length - 1]) + 1 });
    return [startOf(first), endOf(last)];
  }));
  const text = model.text;
  project.anchors = {};
  const seq = { v: 1 };
  legacy.brani.forEach((b, i) => {
    const s0 = model.offsets[2 * i] ?? 0, e0 = model.offsets[2 * i + 1] ?? s0;
    const t = M.trimRange(text, s0, Math.max(s0, e0));
    project.anchors[b.id] = t.e > t.s ? { s: t.s, e: t.e, v: seq.v } : { s: s0, e: s0, v: seq.v };
    project.brani[b.id] = { ...(project.brani[b.id] || {}), created: (project.brani[b.id] || {}).created || Date.now() };
  });
  const now = M.braniFromAnchors(text, project.anchors);
  let takesKept = 0;
  for (const nb of now.brani) {
    const old = legacy.brani.find(b => b.id === nb.id);
    if (!old) continue;
    for (const t of project.takes) if (t.brano === nb.id && t.textHash === old.hash && t.textHash !== nb.hash) { t.textHash = nb.hash; takesKept++; }
  }
  project.format = M.FORMAT_VERSION;
  project.migrated = { from: from < M.FORMAT_VERSION ? from : 2, at: Date.now(), brani: legacy.brani.length, orphans: legacy.orphans.length };
  return { brani: legacy.brani.length, orphans: legacy.orphans, takesKept };
}

export function compose(opts) {
  resolve();
  const tl = M.composeTimeline(S.project, S.resolved.brani, durations(), opts);
  if (!opts) S.timeline = tl;
  return tl;
}

export const effectiveTrackGain = tr => M.trackGain(S.project.mix, tr);

export function stopPlayback() {
  S.starting = S.montage.listen = null; // «Solo clip» e «Ripeti» compresi: il prossimo clic li fa ripartire, non fermare
  if (S.raf) cancelAnimationFrame(S.raf);
  if (S.player) { S.seek = S.player.position(); S.player.stop(); S.player = null; }
}
export function stopPreview() {
  if (S.preview) { try { S.preview.stop(); } catch (e) { /* fermo */ } S.preview = null; }
}

export async function previewSample(id) {
  let src = null;
  try {
    stopPreview();
    const c = A.audioContext();
    src = S.preview = c.createBufferSource(); // da subito: se mentre si legge si chiude la Biblioteca, o se ne ascolta un altro, non parte più
    const buf = await A.loadBuffer('sample:' + id, fetchBytes);
    if (c.state === 'suspended') await c.resume();
    if (S.preview !== src) return;
    src.buffer = buf;
    const g = c.createGain(); g.gain.value = 0.8;
    src.connect(g).connect(A.speaker(c));
    src.start();
    src.stop(c.currentTime + Math.min(buf.duration, 8));
  } catch (e) { if (S.preview === src) core.notify('error', uiText('Impossibile ascoltare il campione: ') + e.message); }
}

export { M, AN, store, A };
