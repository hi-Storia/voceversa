import { uiText } from './i18n.js';
// Hi-Storia Studio — Partitura (pannello di Scrittura).
//
// La Partitura è uno strumento di progettazione collegato al testo:
//   - un brano è una porzione DELIMITATA del testo, con un inizio e una fine
//     propri: un paragrafo, una frase, parte di un paragrafo o più paragrafi;
//     prima, dopo e fra i brani può restare testo libero (non registrato);
//   - i brani si vedono sul margine del foglio (un elemento per brano e una
//     barra lunga quanto il brano, con i confini interni alla riga segnati)
//     e, in forma compatta, nel pannello;
//   - tre stati distinti: il brano del CURSORE (segnalato, non apre nulla),
//     la scheda APERTA nel pannello (si apre e chiude solo per scelta:
//     freccia, margine, «+») e l'indicazione IN MODIFICA (un solo modulo);
//   - un nuovo brano nasce dal paragrafo del cursore («+ Brano» sul margine,
//     il paragrafo viene evidenziato) oppure dalla selezione, se c'è: ciò che
//     viene evidenziato è esattamente ciò che diventa brano;
//   - ogni brano ha un menu (⋯, anche con il tasto destro sul margine):
//     estensione dalla selezione, divisione, unione, rimozione.
// Le indicazioni e gli intervalli stanno fuori dall'area modificabile: non
// entrano nel testo, nelle sue esportazioni né nella sua struttura.
// Ogni operazione sulla segmentazione si annulla dal pannello o con Ctrl+Z
// nel foglio (finché il testo non è cambiato dopo l'operazione).

import { S, HSW, $, h, core, sicon, icon, CUE_COLOR, M, AN, persist, resolve, previewSample, hooks, debounce, anchorsChanged, observeSelection, editorKey, textModel, ready, unread, unreadBox } from './shared.js';
import { openLibrary } from './library.js';

const POSITION_LABEL = { inizio: uiText('All\'inizio del brano'), fine: uiText('Alla fine del brano'), prima: uiText('Prima del brano'), dopo: uiText('Dopo il brano') };
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const excerpt = (t, n = 48) => { const s = M.normText(t); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };

/**
 * Sintesi di un'indicazione per il pannello, il copione e la partitura
 * stampabile: titolo, suono e dettagli (mai valori vuoti o «null»).
 */
export function cueSummary(c) {
  const s = c.sample && hooks.sampleById(c.sample);
  const T = M.CUE_TYPES[c.type] || { label: c.type || uiText('Indicazione') };
  const a = S.project && S.project.anchors[c.id];
  const where = a && a.kind && S.resolved && S.resolved.text != null ? anchorDescription(c, a) : '';
  const lost = M.cueAnchorKind(c) && !(a && a.kind) ? (c.type === 'interpretazione' ? uiText('testo da scegliere di nuovo') : uiText('punto da scegliere di nuovo')) : '';
  const bits = [];
  if (c.type === 'effetto') {
    bits.push(c.position === 'fine' ? uiText('alla fine') : c.position === 'punto' ? (where || lost) : uiText("all'inizio"));
    if (+c.offset) bits.push(`${c.offset > 0 ? '+' : ''}${String(c.offset).replace('.', uiText(','))} s`);
    if (M.cueRelation(c) === 'spazio') bits.push(uiText('lascia spazio al suono'));
  }
  if (c.type === 'ambiente') bits.push((+c.span || 1) > 1 ? uiText`per ${c.span} brani` : uiText('per il brano'), c.loop ? uiText('ripetuto') : '');
  if (c.type === 'pausa') bits.push(uiText`${String(+c.duration || 0).replace('.', uiText(','))} s ${c.position === 'prima' ? uiText('prima') : uiText('dopo')} (nel montaggio)`);
  if (c.type === 'respiro') bits.push(where || lost);
  if (c.type === 'interpretazione') bits.push(c.scope === 'enfasi' ? 'enfasi' : c.scope === 'testo' ? uiText('una parte') : uiText('tutto il brano'), c.scope && c.scope !== 'brano' ? (where || lost) : '');
  const fallback = c.type === 'respiro' ? (M.BREATH[c.level] || M.BREATH.breve).label : c.type === 'interpretazione' && c.scope === 'enfasi' ? uiText('Enfasi') : T.label;
  return { title: (c.note && String(c.note).trim()) || (s ? s.title : fallback), sample: s ? s.title : (T.sound ? uiText('suono da scegliere') : ''), detail: bits.filter(Boolean).join(' · '), lost: !!lost };
}

// ------------------------------------------------------------------ cursore, selezione e destinazione
// La selezione del foglio è ricordata in posizioni del testo lineare: resta
// valida quando il fuoco passa al pannello o al margine.
document.addEventListener('selectionchange', () => { if (observeSelection()) followCaret(); });
// Poco dopo l'apertura è il core a mettere il cursore, in fondo al testo. Se nel pannello si è già
// aperto qualcosa, quel cursore vale come già visto: ciò che è stato aperto resta aperto.
document.addEventListener('hsw:caret', () => { if (observeSelection() && S.panelUsed) syncFollowed(); });
// Mentre si trascina una selezione nel foglio il pannello non segue: si
// aspetta il rilascio (niente cambi di scheda continui).
let editorPointer = false;
document.addEventListener('pointerdown', e => { editorPointer = !!(core && core.editorEl && e.target && core.editorEl.contains(e.target)); }, true);
document.addEventListener('pointerup', () => { if (editorPointer) { editorPointer = false; followCaret(); } }, true);
export const followCaret = debounce(() => {
  if (!ready() || S.view !== 'scrittura' || !document.body.classList.contains('hs-score-panel')) return;
  // La risoluzione dopo la scrittura arriva con un breve ritardo: il cursore si confronta con il testo attuale.
  if (core.docs.currentId === S.project.docId && textModel().text !== S.resolved.text) resolve();
  // Scheda Appunti: il pannello segue gli appunti, non i brani.
  if (S.asideTab === 'appunti') { if (!editorPointer) hooks.followNotes(); drawMargin(); return; }
  const b = caretBrano();
  // undefined: selezione che attraversa più brani, il brano corrente non cambia.
  if (b !== undefined) S.caretBrano = b ? b.id : null;
  for (const el of document.querySelectorAll('.hs-brano, .hs-mgroup')) el.classList.toggle('current', el.dataset.brano === S.caretBrano);
  updateStartUI();
  updatePickUI();
  updateSplitUI();
  if (!editorPointer && b !== undefined && S.caretBrano !== S.followed) followBrano(S.caretBrano);
  drawMargin();
}, 120);

/**
 * Il brano corrente nel testo è cambiato: la Partitura lo segue (solo al
 * cambio di brano, mai a ogni tasto). La scheda precedente si chiude, quella
 * corrente si apre e il pannello scorre quanto basta per mostrarla. Un modulo
 * senza modifiche si chiude; uno con modifiche viene sospeso, senza domande.
 * Durante la scelta di un punto sul foglio il pannello resta sull'indicazione.
 */
/**
 * Un gesto esplicito nel pannello (aprire una scheda, un modulo) vale come
 * presa d'atto del brano del cursore: la Partitura seguirà solo uno
 * spostamento successivo del cursore, mai un ritardo dell'osservazione
 * (es. subito dopo il caricamento di un documento).
 */
function syncFollowed() {
  if (!S.project || !S.resolved) return;
  S.panelUsed = true;
  const b = caretBrano();
  if (b !== undefined) S.followed = S.caretBrano = b ? b.id : null;
}
function followBrano(id) {
  S.followed = id;
  if (id == null) return; // testo libero: nessuna scheda cambia
  const ed = S.editingCue;
  if (ed && ed._picking) return;
  if (S.splitting) return; // si sceglie il punto di divisione: il pannello resta sul brano
  if (ed && !ed._suspended && ed.brano !== id) leaveForm();
  if (S.scoreFocus === id) return;
  S.scoreFocus = id;
  renderScore();
  revealCard(id);
}
/** Si lascia il modulo per navigare: senza modifiche si chiude, con modifiche si sospende. */
export function leaveForm() {
  const ed = S.editingCue;
  if (!ed || ed._suspended) return;
  if (formDirty()) { ed._suspended = true; ed._picking = false; }
  else S.editingCue = null;
  S.formGuard = null;
}
/** Porta in vista una scheda del pannello, scorrendo solo quanto serve. */
function revealCard(id) {
  const aside = $('#hsAside'), card = id && document.querySelector(`.hs-brano[data-brano="${CSS.escape(id)}"]`);
  if (!aside || !card) return;
  const a = aside.getBoundingClientRect(), r = card.getBoundingClientRect();
  const pending = $('#hsPending');
  const top = a.top + (pending ? pending.getBoundingClientRect().height + 10 : 8), bottom = a.bottom - 8;
  if (r.top < top) aside.scrollTop -= top - r.top;
  else if (r.bottom > bottom) aside.scrollTop += Math.min(r.bottom - bottom, r.top - top);
}
/** Porta in vista nel foglio un intervallo del testo (solo se è fuori dalla vista). */
export function revealText(s, e) {
  const model = textModel();
  const range = AN.domRange(model, s, Math.max(s, Math.min(e, s + 1)));
  const p = AN.offsetToPoint(model, s);
  const el = p && (p.node.nodeType === 1 ? p.node : p.node.parentElement);
  if (!range || !el) return;
  const r = range.getBoundingClientRect().height ? range.getBoundingClientRect() : el.getBoundingClientRect();
  if (r.top < 90 || r.top > innerHeight - 120) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
/** Dall'indicazione al testo: il punto o la parte si vedono e lampeggiano brevemente. */
function revealCue(c) {
  const a = S.project.anchors[c.id];
  const b = S.resolved.brani.find(x => x.id === c.brano);
  if (a && a.kind) revealText(a.s, a.e); else if (b) revealText(b.s, b.e);
  const marks = document.querySelectorAll(`.hs-margin [data-cue="${CSS.escape(c.id)}"]`);
  for (const m of marks) { m.classList.remove('hs-m-flash'); void m.offsetWidth; m.classList.add('hs-m-flash'); }
  if (!marks.length && b) for (const m of document.querySelectorAll('.hs-mrange')) { m.classList.remove('hs-m-flash'); void m.offsetWidth; m.classList.add('hs-m-flash'); }
}

/** Ultima selezione del foglio, limitata al testo attuale. */
export function selection() {
  const sel = S.lastSel, n = S.resolved.text.length;
  if (!sel) return null;
  return { s: Math.min(sel.s, n), e: Math.min(sel.e, n), collapsed: sel.collapsed };
}
/**
 * Brano che contiene il cursore (anche ai suoi estremi); null nel testo
 * libero. Una selezione vale se sta tutta in un brano (o tutta nel testo
 * libero); se attraversa più brani restituisce undefined: nessun cambio.
 */
function caretBrano() {
  const sel = selection();
  if (!sel) return null;
  const inB = x => S.resolved.brani.find(b => b.s <= x && x <= b.e);
  if (sel.collapsed) return inB(sel.s) || null;
  const a = inB(sel.s), z = inB(sel.e);
  if (a && z && a.id === z.id) return a;
  if (!a && !z && !M.overlapping(S.resolved.brani, sel.s, sel.e).length) return null;
  return undefined;
}
/** Riga (paragrafo, titolo, voce di elenco) che contiene una posizione. */
function lineAt(text, at) {
  const s = text.lastIndexOf('\n', at - 1) + 1;
  let e = text.indexOf('\n', at);
  if (e < 0) e = text.length;
  return { s, e };
}

/**
 * Che cosa diventerebbe un nuovo brano. Con una selezione: esattamente la
 * selezione (senza spazi ai bordi). Senza: il paragrafo del cursore, o la sua
 * parte libera se una parte appartiene già a un brano. Mai testo di un altro
 * brano. Restituisce { s, e, kind: 'selezione'|'paragrafo', text } oppure
 * { reason } (e, se il cursore è in un brano, existing).
 */
export function startTarget() {
  const sel = selection();
  const text = S.resolved.text, brani = S.resolved.brani;
  if (!sel) return { reason: uiText('Fai clic nel paragrafo del foglio da cui deve nascere il brano, oppure seleziona il testo.') };
  if (!sel.collapsed) {
    const r = M.trimRange(text, sel.s, sel.e);
    if (r.e <= r.s) return { reason: uiText('La selezione non contiene testo.') };
    const over = M.overlapping(brani, r.s, r.e);
    if (over.length) return { reason: uiText`La selezione comprende testo ${over.length === 1 ? uiText`del brano ${over[0].letter}` : uiText`dei brani ${over.map(b => b.letter).join(', ')}`}: un brano non può sovrapporsi a un altro. Seleziona solo testo libero, oppure cambia l'estensione dal menu ⋯ del brano.`, overlap: over };
    return { ...r, kind: 'selezione', text: text.slice(r.s, r.e) };
  }
  const c = sel.s;
  const inside = brani.find(b => (b.e > b.s ? b.s <= c && c <= b.e : b.s === c));
  if (inside) return { reason: uiText`Il cursore è nel brano ${inside.letter}. Per dividerlo: le forbici accanto al testo, oppure menu ⋯ → «Dividi il brano». Per un brano più piccolo seleziona il testo.`, existing: inside };
  const line = lineAt(text, c);
  let lo = line.s, hi = line.e;
  for (const b of brani) {
    if (b.e <= c && b.e > lo) lo = b.e;
    if (b.s >= c && b.s < hi) hi = b.s;
  }
  const r = M.trimRange(text, lo, hi);
  if (r.e <= r.s) return { reason: uiText('Paragrafo vuoto: scrivici qualcosa, poi potrai farne un brano.') };
  return { ...r, kind: lo > line.s || hi < line.e ? 'parte' : 'paragrafo', text: text.slice(r.s, r.e) };
}
const targetLabel = t => (t.kind === 'selezione' ? uiText('Dalla selezione') : t.kind === 'parte' ? uiText('Dalla parte libera del paragrafo') : uiText('Dal paragrafo'));

// ------------------------------------------------------------------ operazioni annullabili
// Ogni operazione conserva gli intervalli prima e dopo (S.ghosts, che seguono
// la scrittura come quelli veri) e le funzioni per i materiali. Si annulla
// dal pannello in qualsiasi momento; Ctrl+Z e Ctrl+Y nel foglio la annullano
// o ripetono solo se il testo è com'era subito dopo (ordine cronologico con
// l'annulla del testo).
let opSeq = 0;
const pickAnchors = ids => Object.fromEntries(ids.map(id => [id, S.project.anchors[id] ? { ...S.project.anchors[id] } : null]));
const nextVersion = () => { S.project.anchorSeq = (S.project.anchorSeq || 0) + 1; return S.project.anchorSeq; };
export function setAnchor(id, s, e, kind) { S.project.anchors[id] = kind ? { s, e, v: nextVersion(), kind } : { s, e, v: nextVersion() }; }
function applyAnchors(side) {
  for (const [id, a] of Object.entries(side)) { if (a) S.project.anchors[id] = { ...a }; else delete S.project.anchors[id]; }
}
function dropGhosts(list) { for (const o of list) delete S.ghosts[o.id]; }
/** Indicazioni e suoni aggiunti a mano che ci sono adesso. */
const soundsNow = () => ({ cues: [...S.project.cues], freeClips: [...S.project.freeClips] });
/**
 * Esegue un'operazione: ids = brani i cui intervalli cambiano; run() cambia
 * intervalli e materiali e restituisce { undo, redo } per i soli materiali.
 * held: i suoni di prima e di dopo, che Annulla e Ripeti possono riportare: la
 * Biblioteca non ne cancella il file (usageOf in library.js).
 * Aprendo un altro documento, finché non arriva il suo progetto non si cambia nulla: S.project è ancora
 * quello di prima (ready). Vale anche per Annulla e Ripeti.
 */
export function operate(label, ids, run, { focus, textKeys = null } = {}) {
  if (!ready()) return;
  resolve();
  const id = 'op' + (++opSeq);
  const before = pickAnchors(ids), held = [soundsNow()];
  const m = run() || {};
  const after = pickAnchors(ids);
  held.push(soundsNow());
  S.ghosts[id] = { before, after };
  dropGhosts(S.ops.redo);
  S.ops.redo = [];
  S.ops.undo.push({ id, label, key: editorKey(), undo: m.undo, redo: m.redo, focus, textKeys, held });
  if (S.ops.undo.length > 40) dropGhosts(S.ops.undo.splice(0, S.ops.undo.length - 40));
  afterChange(focus);
}
function afterChange(focus) {
  anchorsChanged();
  resolve();
  persist();
  if (focus !== undefined) S.scoreFocus = focus;
  hooks.refresh();
}
export function undoOp() {
  const op = ready() && S.ops.undo.pop();
  if (!op) return false;
  // Divisione con un nuovo paragrafo: il paragrafo si toglie insieme (un solo
  // passo), se il testo è ancora esattamente quello di subito dopo.
  op.textUndone = false;
  if (op.textKeys && editorKey() === op.key && core.ui && core.ui.undo) {
    core.ui.undo();
    if (editorKey() === op.textKeys.before) {
      op.textUndone = true;
      const sel = getSelection(); // in WebKit tornano scelti gli spazi tolti dalla divisione: la prima lettera scritta li cancellerebbe
      if (!sel.isCollapsed) sel.collapseToStart();
    } else if (core.ui.redo) core.ui.redo(); // cronologia del documento inattesa: il testo resta com'era
  }
  if (op.textKeys && !op.textUndone) core.notify('info', uiText('Il nuovo paragrafo resta nel testo: è stato modificato dopo la divisione.'));
  const g = S.ghosts[op.id];
  if (g) applyAnchors(g.before);
  if (op.undo) op.undo();
  if (S.editingCue && !S.project.cues.some(c => c.id === S.editingCue.id) && !S.editingCue.isNew) S.editingCue = null;
  op.key = editorKey();
  S.ops.redo.push(op);
  afterChange();
  return true;
}
export function redoOp() {
  const op = ready() && S.ops.redo.pop();
  if (!op) return false;
  if (op.textUndone && editorKey() === op.key && core.ui && core.ui.redo) {
    core.ui.redo();
    if (editorKey() !== op.textKeys.after && core.ui.undo) core.ui.undo();
  }
  const g = S.ghosts[op.id];
  if (g) applyAnchors(g.after);
  op.held = [soundsNow()]; // fra i suoni che si tolgono di nuovo può essercene uno aggiunto dopo
  if (op.redo) op.redo();
  op.held.push(soundsNow());
  op.key = editorKey();
  S.ops.undo.push(op);
  afterChange();
  return true;
}
/** Ctrl+Z / Ctrl+Y nel foglio: prima le operazioni del pannello fatte su questo stesso testo. */
export function undoKey(redo) {
  if (!S.project || S.view !== 'scrittura') return false;
  const list = redo ? S.ops.redo : S.ops.undo;
  const top = list[list.length - 1];
  if (!top || top.key !== editorKey()) return false;
  return redo ? redoOp() : undoOp();
}

// ------------------------------------------------------------------ operazioni sui brani
function newBrano(s, e, id = M.uid('b')) {
  setAnchor(id, s, e);
  const { detached, lost, ...info } = S.project.brani[id] || {};
  S.project.brani[id] = { ...info, created: info.created || Date.now() };
  return id;
}
/**
 * Toglie la scheda di un brano che non fa più parte della Partitura. Con dei materiali (una voce
 * registrata dopo averlo creato) resta: dice su quale testo sono stati fatti, e da lì si ricollegano.
 */
function dropBrano(id) { if (!M.materialsOf(S.project, id).total) delete S.project.brani[id]; }
/** Nuovo brano dal paragrafo del cursore o dalla selezione (mai sopra un brano). */
export function markHere() {
  resolve();
  const t = startTarget();
  if (t.reason) { core.notify('info', t.reason); return; }
  const id = M.uid('b');
  operate(uiText`Nuovo brano: «${excerpt(t.text, 34)}».`, [id], () => {
    newBrano(t.s, t.e, id);
    return { undo: () => dropBrano(id), redo: () => { S.project.brani[id] = S.project.brani[id] || { created: Date.now() }; } };
  }, { focus: id });
  // La selezione resta: si vede subito ciò che è diventato brano.
}
/** Un brano per ogni paragrafo (righe con testo fuori da ogni brano). */
export function markEachParagraph() {
  resolve();
  const text = S.resolved.text, brani = S.resolved.brani;
  const lines = [];
  let at = 0;
  for (const part of text.split('\n')) {
    const r = M.trimRange(text, at, at + part.length);
    if (r.e > r.s && !M.overlapping(brani, r.s, r.e).length) lines.push(r);
    at += part.length + 1;
  }
  if (!lines.length) { core.notify('info', uiText('Nessun paragrafo libero con del testo.')); return; }
  const ids = lines.map(() => M.uid('b'));
  operate(uiText`${plural(lines.length, uiText('brano creato'), uiText('brani creati'))}, uno per paragrafo.`, ids, () => {
    lines.forEach((r, i) => newBrano(r.s, r.e, ids[i]));
    return { undo: () => ids.forEach(dropBrano), redo: () => ids.forEach(id => { S.project.brani[id] = S.project.brani[id] || { created: Date.now() }; }) };
  });
}
// ------------------------------------------------------------------ divisione di un brano
// «Dividi il brano» (menu della scheda o forbici accanto al testo) apre una
// modalità di scelta sul foglio: il punto è sempre il cursore (clic, frecce,
// suggerimenti), esattamente dove si trova, anche nella prima frase o in un
// testo senza punteggiatura. Gli inizi di frase sono solo suggerimenti
// (segni discreti sul foglio e nel pannello). Nulla cambia — testo,
// brani, materiali — finché non si conferma; Esc o «Annulla» escono.
const wordsIn = t => M.normText(t).split(' ').filter(Boolean).length;
/** Il brano ha almeno un punto in cui si può dividere? */
const canSplit = b => !b.empty && M.sentenceStarts(S.resolved.text, b.s, b.e).concat(wordStarts(b)).some(p => M.splitParts(S.resolved.text, b, p));
function wordStarts(b) {
  const out = [], text = S.resolved.text, re = /\s+/g;
  re.lastIndex = b.s;
  let m;
  while ((m = re.exec(text)) && m.index < b.e) out.push(m.index + m[0].length);
  return out;
}
/** Che cosa avverrebbe ora: punto (dal cursore), parti, suggerimenti; oppure { reason }. */
function splitTarget() {
  const sp = S.splitting;
  const b = sp && S.resolved.brani.find(x => x.id === sp.brano);
  if (!b) return { reason: uiText('Il brano non è più nel testo.') };
  const text = S.resolved.text;
  const sugg = M.sentenceStarts(text, b.s, b.e).filter(p => M.splitParts(text, b, p));
  const base = { b, sugg };
  const sel = selection();
  if (!sel) return { ...base, reason: uiText`Fai clic nel testo del brano ${b.letter}, nel punto in cui deve cominciare il nuovo brano.` };
  if (!sel.collapsed) return { ...base, reason: uiText('Fai clic (senza selezionare) nel punto in cui dividere.') };
  const at = snapPoint(text, sel.s);
  if (at < b.s || at > b.e) return { ...base, reason: uiText`Il cursore è fuori dal brano ${b.letter}: fai clic nel suo testo.` };
  const parts = M.splitParts(text, b, at);
  if (!parts) {
    const head = !M.normText(text.slice(b.s, at)).replace(/[^\p{L}\p{N}]/gu, '');
    return { ...base, at, reason: head ? uiText`Qui il brano ${b.letter} resterebbe senza testo: scegli un punto più avanti.` : uiText('Qui il nuovo brano resterebbe senza testo: scegli un punto più indietro.') };
  }
  return { ...base, ...parts, label: pointLabel(text, at) };
}
/**
 * Effetti della divisione sui materiali del brano (calcolati sul testo
 * attuale, mostrati prima di confermare e poi applicati):
 *   punti e parti del testo   seguono il loro riferimento: nel nuovo brano
 *                             se sono nella seconda parte; una parte che
 *                             attraversa il punto resta al brano e viene
 *                             limitata a ciò che precede il punto;
 *   pausa o respiro           nel punto esatto della divisione: resta alla
 *                             fine della prima parte (una pausa non apre un brano);
 *   effetto all'inizio        resta al brano; effetto alla fine: va al nuovo;
 *   indicazione generale      resta al brano (vale per il testo che lo apre);
 *   ambiente                  continua anche nel nuovo brano (un brano in più
 *                             di durata), anche se comincia in un brano precedente;
 *   voce registrata           resta al brano, intera (mai tagliata in base al
 *                             testo): andrà riascoltata o rifatta.
 */
function splitPlan(t) {
  const { b, left, right } = t;
  const out = [];
  const idx = S.resolved.brani.findIndex(x => x.id === b.id);
  for (const c of S.project.cues) {
    if (c.type === 'ambiente') {
      const i = S.resolved.brani.findIndex(x => x.id === c.brano);
      const span = Math.max(1, +c.span || 1);
      if (i >= 0 && i <= idx && i + span - 1 >= idx) out.push({ cue: c, to: c.brano, span: span + 1, what: 'extend' });
      continue;
    }
    if (c.brano !== b.id) continue;
    const kind = M.cueAnchorKind(c), a = S.project.anchors[c.id];
    if (kind && a) {
      if (kind === 'point') {
        if (a.s > right.s || (a.s === right.s && c.type !== 'respiro')) out.push({ cue: c, to: 'new', what: 'move' });
        else out.push({ cue: c, to: b.id, what: 'stay', anchor: a.s > left.e ? { s: left.e, e: left.e, kind } : null });
      } else if (a.s >= left.e) out.push({ cue: c, to: 'new', what: 'move', anchor: a.s < right.s ? { s: right.s, e: Math.max(right.s, a.e), kind } : null });
      else if (a.e <= right.s) out.push({ cue: c, to: b.id, what: 'stay', anchor: a.e > left.e ? { s: a.s, e: left.e, kind } : null });
      else out.push({ cue: c, to: b.id, what: 'trim', anchor: { s: a.s, e: left.e, kind } });
      continue;
    }
    if ((c.type === 'effetto' && c.position === 'fine') || (c.type === 'pausa' && c.position === 'dopo')) out.push({ cue: c, to: 'new', what: 'move' });
    else out.push({ cue: c, to: b.id, what: kind ? 'lost' : 'stay' });
  }
  return out;
}
/** Righe della descrizione dei materiali, prima di confermare. */
function planLines(t, plan) {
  const text = S.resolved.text, b = t.b, lines = [];
  const name = c => `${c.type === 'interpretazione' && c.scope === 'enfasi' ? uiText('Enfasi') : (M.CUE_TYPES[c.type] || { label: uiText('Indicazione') }).label} «${excerpt(cueSummary(c).title, 30)}»`;
  const moved = plan.filter(p => p.to === 'new'), stay = plan.filter(p => p.what === 'stay' && p.cue.brano === b.id && p.to === b.id);
  // Durante l'anteprima il nuovo brano non ha ancora una lettera (quella seguente è di un brano visibile).
  if (moved.length) lines.push(['move', uiText`Passano al nuovo brano: ${moved.map(p => name(p.cue)).join(', ')}.`]);
  const general = stay.filter(p => !M.cueAnchorKind(p.cue) && p.cue.type === 'interpretazione');
  const others = stay.filter(p => !general.includes(p));
  if (others.length) lines.push(['stay', uiText`Restano al brano ${b.letter}: ${others.map(p => name(p.cue)).join(', ')}.`]);
  for (const p of general) lines.push(['stay', uiText`${name(p.cue)} vale per tutto il brano: resta al brano ${b.letter}; se serve anche al nuovo brano, aggiungila dopo.`]);
  for (const p of plan.filter(x => x.what === 'extend')) lines.push(['stay', uiText`L'ambiente «${excerpt(cueSummary(p.cue).title, 30)}» continua anche nel nuovo brano.`]);
  for (const p of plan.filter(x => x.what === 'lost')) lines.push(['stay', uiText`${name(p.cue)} (riferimento da riscegliere) resta al brano ${b.letter}.`]);
  // Conseguenze importanti: sempre visibili, anche con i dettagli chiusi.
  for (const p of plan.filter(x => x.what === 'trim')) lines.push(['warn', uiText`${name(p.cue)} attraversa il punto: resta al brano ${b.letter}, limitata a «${excerpt(text.slice(p.anchor.s, p.anchor.e), 30)}».`]);
  const takes = M.takesOf(S.project, b.id).length;
  if (takes) lines.push(['warn', uiText`La voce registrata resta al brano ${b.letter}, intera: comprende anche il testo del nuovo brano, quindi andrà riascoltata o rifatta.`]);
  return lines;
}

/** Entra nella modalità di divisione (dal menu o dalle forbici sul foglio). */
export function startSplit(b) {
  resolve();
  b = S.resolved.brani.find(x => x.id === b.id) || b;
  if (S.editingCue && formDirty()) { guardDraft(() => startSplit(b), uiText`dividere il brano ${b.letter}`); return; }
  S.editingCue = null; S.formGuard = null;
  S.splitting = { brano: b.id, para: true };
  S.scoreFocus = b.id;
  syncFollowed();
  renderScore(); drawMargin();
  revealCard(b.id);
  const sel = selection();
  if (!sel || sel.s < b.s || sel.s > b.e) revealText(b.s, b.e);
  // Il cursore resta nel foglio: si sceglie subito con un clic o con le frecce.
  if (core.editorEl) core.editorEl.focus({ preventScroll: true });
  const box = $('#hsSplit'); if (box && !core.editorEl) box.focus();
}
export function cancelSplit() {
  if (!S.splitting) return;
  S.splitting = null;
  renderScore(); drawMargin();
}
/** Porta il cursore del foglio in un punto (suggerimento scelto): il testo non cambia. */
function placeCaret(at) {
  const r = AN.domRange(textModel(), at, at);
  if (!r || !core.editorEl) return;
  core.editorEl.focus({ preventScroll: true });
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  S.lastSel = { s: at, e: at, collapsed: true };
  updateSplitUI(); drawMargin();
}
/**
 * Inserisce un nuovo paragrafo al posto degli spazi fra le due parti, come
 * farebbe Invio: un passo dell'annulla del documento (il core lo registra).
 */
function insertBreak(from, to) {
  const root = core.editorEl;
  const r = AN.domRange(textModel(), from, to);
  if (!root || !r) return false;
  core.docs.pushHistory(root.innerHTML); // lo stato di partenza è nella cronologia del documento
  root.focus({ preventScroll: true });
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  S.track.hint = { s: from, e: to, type: 'insertParagraph' };
  const before = textModel().text;
  document.execCommand('insertParagraph');
  core.commit();
  return textModel().text !== before;
}
/** Conferma: divide il brano nel punto scelto (con un nuovo paragrafo, se richiesto). */
function confirmSplit() {
  resolve();
  const t = splitTarget();
  if (t.reason) { core.notify('info', t.reason); return; }
  const b = t.b, para = S.splitting.para && !t.lineBreak;
  const plan = splitPlan(t);
  const id = M.uid('b');
  const head = excerpt(S.resolved.text.slice(t.right.s, t.right.e), 30);
  S.splitting = null;
  let conv = p => p;
  let textKeys = null;
  if (para) {
    const k0 = editorKey(), gap = t.right.s - t.left.e;
    if (!insertBreak(t.left.e, t.right.s)) { core.notify('warning', uiText('Non è stato possibile inserire il nuovo paragrafo: il brano non è stato diviso.')); renderScore(); drawMargin(); return; }
    resolve();
    conv = p => (p <= t.left.e ? p : p >= t.right.s ? p - gap + 1 : t.left.e + 1);
    textKeys = { before: k0, after: editorKey() };
  }
  const touched = plan.filter(p => p.anchor).map(p => p.cue.id);
  const prior = plan.map(p => ({ id: p.cue.id, brano: p.cue.brano, span: p.cue.span }));
  const apply = () => {
    for (const p of plan) {
      if (p.to === 'new') p.cue.brano = id;
      if (p.what === 'extend') p.cue.span = p.span;
    }
  };
  operate(uiText`Brano ${b.letter} diviso${para ? uiText(' (con un nuovo paragrafo)') : ''}: il nuovo brano comincia da «${head}».`, [b.id, id, ...touched], () => {
    setAnchor(b.id, t.left.s, t.left.e);
    newBrano(conv(t.right.s), conv(t.right.e), id);
    for (const p of plan) if (p.anchor) setAnchor(p.cue.id, conv(p.anchor.s), conv(p.anchor.e), p.anchor.kind);
    apply();
    const restore = () => {
      for (const o of prior) { const c = S.project.cues.find(x => x.id === o.id); if (!c) continue; c.brano = o.brano; if (o.span === undefined) delete c.span; else c.span = o.span; }
      dropBrano(id);
    };
    return { undo: restore, redo: () => { S.project.brani[id] = S.project.brani[id] || { created: Date.now() }; apply(); } };
  }, { focus: id, textKeys });
}
/** Aggiorna (senza ridisegnare il pannello) l'anteprima della divisione. */
function updateSplitUI() {
  const live = $('#hsSplitLive'), ok = $('#hsSplitOk');
  if (!S.splitting || !live) return;
  const t = splitTarget();
  if (ok) ok.disabled = !!t.reason;
  live.replaceChildren(...splitPreview(t));
}
/**
 * Contenuto del riquadro, essenziale: l'anteprima sul foglio mostra già il
 * punto e le due parti. Qui: le due parti con il numero di parole, l'a capo
 * (solo se pertinente), gli avvisi importanti e, a richiesta, la
 * distribuzione delle indicazioni. Il punto scelto è comunque annunciato
 * alle tecnologie assistive (#hsSplitNow).
 */
function splitPreview(t) {
  const text = S.resolved.text, b = t.b;
  if (!b) return [h('p', { class: 'hs-split-now hs-warn' }, t.reason)];
  if (t.reason) return [h('p', { class: 'hs-split-now hs-warn', id: 'hsSplitNow', 'aria-live': 'polite' }, t.reason)];
  const out = [h('p', { class: 'hs-sr', id: 'hsSplitNow', 'aria-live': 'polite' }, uiText`Punto: ${t.label}`)];
  const words = n => `${n} ${n === 1 ? uiText('parola') : uiText('parole')}`;
  out.push(h('div', { class: 'hs-split-parts', role: 'group', 'aria-label': uiText('Le due parti') },
    h('div', { class: 'hs-split-a' }, h('strong', {}, uiText`Brano ${b.letter}`), h('span', {}, words(wordsIn(text.slice(t.left.s, t.left.e))))),
    h('div', { class: 'hs-split-b' }, h('strong', {}, uiText('Nuovo brano')), h('span', {}, words(wordsIn(text.slice(t.right.s, t.right.e)))))));
  if (!t.lineBreak) out.push(h('label', { class: 'hs-check hs-split-para', id: 'hsSplitPara', title: uiText('Alla conferma viene inserito un nuovo paragrafo nel testo, nel punto scelto') },
    h('input', { type: 'checkbox', id: 'hsSplitParaBox', checked: S.splitting.para, onchange: e => { S.splitting.para = e.target.checked; updateSplitUI(); drawMargin(); } }),
    h('span', {}, uiText('Inizia il nuovo brano a capo'))));
  const lines = planLines(t, splitPlan(t));
  const warns = lines.filter(([k]) => k === 'warn'), rest = lines.filter(([k]) => k !== 'warn');
  if (warns.length) out.push(h('ul', { class: 'hs-split-warns', 'aria-label': uiText('Da sapere prima di confermare') }, ...warns.map(([, l]) => h('li', {}, l))));
  if (rest.length) {
    const det = h('details', { class: 'hs-split-details', open: !!S.splitting.details, ontoggle: e => { if (S.splitting) S.splitting.details = e.target.open; } },
      h('summary', {}, uiText('Come saranno distribuite le indicazioni')),
      h('ul', { class: 'hs-split-mat' }, ...rest.map(([k, l]) => h('li', { class: 'hs-split-' + k }, l))));
    out.push(det);
  }
  return out;
}
function splitBox(b) {
  const t = splitTarget();
  return h('section', { class: 'hs-split', id: 'hsSplit', tabindex: '-1', role: 'group', 'aria-labelledby': 'hsSplitTitle' },
    h('p', { class: 'hs-split-head', id: 'hsSplitTitle' }, h('span', { class: 'hs-split-icon', 'aria-hidden': 'true', html: icon('scissors') }), uiText`Dividi il brano ${b.letter}`),
    h('p', { class: 'hs-split-help' }, uiText('Scegli il punto nel foglio e conferma.'), t.sugg && t.sugg.length ? h('small', {}, uiText(' I cerchietti ambra sotto il testo sono inizi di frase.')) : null),
    h('div', { class: 'hs-split-live', id: 'hsSplitLive' }, ...splitPreview(t)),
    h('div', { class: 'hs-row' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsSplitOk', disabled: !!t.reason, onmousedown: e => e.preventDefault(), onclick: confirmSplit }, uiText('Dividi qui')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsSplitCancel', onmousedown: e => e.preventDefault(), onclick: cancelSplit }, uiText('Annulla'))));
}
// Esc nel foglio o nel pannello durante la scelta: si esce senza cambiare nulla.
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !S.splitting) return;
  if (document.querySelector('.modal.open')) return;
  if (!(core.editorEl && core.editorEl.contains(e.target)) && !(e.target.closest && e.target.closest('#hsScore, .hs-margin')) && e.target !== document.body) return;
  e.preventDefault(); e.stopPropagation();
  cancelSplit();
}, true);
/** Nuova estensione dalla selezione (senza invadere altri brani). */
function extendTo(b) {
  resolve();
  const t = extendTarget(b);
  if (t.reason) return;
  operate(uiText`Il brano ${b.letter} ora comprende «${excerpt(t.text, 34)}».`, [b.id], () => { setAnchor(b.id, t.s, t.e); }, { focus: b.id });
}
function extendTarget(b) {
  const sel = selection();
  if (!sel || sel.collapsed) return { reason: uiText('Seleziona prima nel foglio il testo che il brano deve comprendere') };
  const text = S.resolved.text;
  const r = M.trimRange(text, sel.s, sel.e);
  if (r.e <= r.s) return { reason: uiText('La selezione non contiene testo') };
  const over = M.overlapping(S.resolved.brani, r.s, r.e, b.id);
  if (over.length) return { reason: uiText`La selezione comprende testo ${over.length === 1 ? uiText`del brano ${over[0].letter}` : uiText('di altri brani')}` };
  if (r.s === b.s && r.e === b.e) return { reason: uiText('Il brano comprende già esattamente la selezione') };
  return { ...r, text: text.slice(r.s, r.e) };
}
/**
 * Unisci al brano precedente: il brano diventa un solo brano con il
 * precedente (dall'inizio del precedente alla sua fine, compreso l'eventuale
 * testo libero fra i due); indicazioni e registrazioni passano al precedente.
 */
function mergeWithPrevious(branoId) {
  resolve();
  const i = S.resolved.brani.findIndex(b => b.id === branoId);
  if (i <= 0) return;
  const cur = S.resolved.brani[i], prev = S.resolved.brani[i - 1];
  operate(uiText`Brano ${cur.letter} unito al brano ${prev.letter}.`, [prev.id, cur.id], () => {
    setAnchor(prev.id, prev.s, Math.max(prev.e, cur.e));
    delete S.project.anchors[cur.id];
    const info = S.project.brani[cur.id];
    let moved = M.moveMaterials(S.project, cur.id, prev.id);
    delete S.project.brani[cur.id];
    if (S.scoreFocus === cur.id) S.scoreFocus = prev.id;
    // Una modifica in corso o sospesa segue i materiali del brano.
    if (S.editingCue && S.editingCue.brano === cur.id) S.editingCue.brano = prev.id;
    return {
      undo: () => { S.project.brani[cur.id] = info; M.restoreMaterials(S.project, cur.id, prev.id, moved); },
      redo: () => { moved = M.moveMaterials(S.project, cur.id, prev.id); delete S.project.brani[cur.id]; }
    };
  }, { focus: prev.id });
}
/** Materiali di un brano, eventualmente tolti dal progetto (eliminazione annullabile). */
function takeSnapshot(id, remove) {
  const m = M.materialsOf(S.project, id), chosen = S.project.selectedTakes[id];
  const snap = { cues: m.cues, takes: m.takes, edits: Object.fromEntries(m.edits.map(k => [k, S.project.edits[k]])), selectedTakes: chosen ? { [id]: chosen } : {} };
  if (remove) {
    // I punti e le parti del testo delle indicazioni eliminate vanno con loro (tornano se si annulla: operate).
    for (const c of m.cues) delete S.project.anchors[c.id];
    S.project.cues = S.project.cues.filter(c => c.brano !== id);
    S.project.takes = S.project.takes.filter(t => t.brano !== id);
    for (const k of m.edits) delete S.project.edits[k];
    delete S.project.selectedTakes[id];
    // L'audio resta nel browser fino all'uscita dal documento: l'eliminazione si può annullare.
    S.pendingAudioDelete = [...S.pendingAudioDelete, ...m.takes.map(t => t.audio)];
  }
  return snap;
}
/**
 * Annulla un'eliminazione (di un brano o di tutta la Partitura): rimette solo ciò che aveva tolto,
 * accanto a ciò che c'è adesso. Registrazioni, take scelte, montaggio e suoni aggiunti a mano non
 * passano da questa cronologia: possono essere cambiati dopo. Dove c'è un posto solo (la take
 * scelta di un brano, le modifiche di una clip) resta quello che c'è.
 */
function restoreSnapshot(snap) {
  const p = S.project;
  for (const k of ['cues', 'takes', 'freeClips']) for (const x of snap[k] || []) if (!p[k].some(y => y.id === x.id)) p[k].push(x);
  for (const k of ['selectedTakes', 'edits', 'brani']) for (const [id, x] of Object.entries(snap[k] || {})) if (!p[k][id]) p[k][id] = x;
  // L'audio di una registrazione tornata nel progetto non va più cancellato.
  S.pendingAudioDelete = S.pendingAudioDelete.filter(a => !p.takes.some(t => t.audio === a));
}

// ------------------------------------------------------------------ menu del brano
// Operazioni sulla segmentazione (distinte nel modello):
//   estensione   il brano comprende esattamente il testo selezionato;
//   dividi       due brani, nel punto scelto sul foglio (con o senza a capo);
//   unisci       un brano solo con il vicino: testo e materiali passano a esso;
//   rimuovi      il brano esce dalla Partitura: il suo testo torna libero e i
//                materiali vanno dove sceglie l'utente.
function branoOps(b) {
  const brani = S.resolved.brani, prev = brani[b.index - 1], next = brani[b.index + 1];
  const ext = extendTarget(b);
  const splitReason = b.empty ? uiText('Il brano non ha testo') : !canSplit(b) ? uiText('Il brano è troppo breve per essere diviso') : false;
  const gapText = (a, z) => (a && z ? M.normText(S.resolved.text.slice(a.e, z.s)) : '');
  return [
    { op: 'extend', label: uiText('Modifica l\'estensione dalla selezione'), hint: ext.reason ? '' : uiText`Comprenderà «${excerpt(ext.text, 34)}»`, icon: 'jump', disabled: ext.reason || false, run: () => extendTo(b) },
    { op: 'split', label: uiText('Dividi il brano…'), hint: uiText('Scegli sul foglio il punto esatto, poi conferma'), icon: 'scissors', disabled: splitReason, run: () => startSplit(b) },
    { op: 'merge-prev', label: prev ? uiText`Unisci al brano precedente (${prev.letter})` : uiText('Unisci al brano precedente'), hint: prev ? uiText`Testo, indicazioni e voce passano al brano ${prev.letter}${gapText(prev, b) ? uiText(', con il testo libero fra i due') : ''}` : '', icon: 'prev', disabled: !prev && uiText('È il primo brano'), run: () => mergeWithPrevious(b.id) },
    { op: 'merge-next', label: next ? uiText`Unisci il brano successivo (${next.letter})` : uiText('Unisci il brano successivo'), hint: next ? uiText`Testo, indicazioni e voce del brano ${next.letter} passano a questo${gapText(b, next) ? uiText(', con il testo libero fra i due') : ''}` : '', icon: 'next', disabled: !next && uiText('È l\'ultimo brano'), run: () => mergeWithPrevious(next.id) },
    null,
    { op: 'remove', label: uiText('Rimuovi il brano…'), hint: uiText('Il testo resta nel documento, libero'), icon: 'trash', run: () => askRemove(b) }
  ];
}
export function openBranoMenu(anchor, b) {
  if (!HSW.popover) return;
  resolve();
  b = S.resolved.brani.find(x => x.id === b.id) || b;
  HSW.popover(anchor, {
    id: 'hsBranoMenu', label: uiText`Brano ${b.letter}`, cls: 'hs-brano-menu', align: 'right',
    build(el, close) {
      el.append(h('p', { class: 'hsw-pop-intro' }, uiText`Brano ${b.letter} — «${excerpt(b.text || uiText('senza testo'), 36)}»`));
      for (const it of branoOps(b)) {
        if (!it) { el.append(h('div', { class: 'hsw-pop-sep', role: 'separator' })); continue; }
        el.append(HSW.menuItem({ ...it, attrs: { 'data-brano-op': it.op } }, close));
      }
    }
  });
}
/** Rimuovi il brano: senza materiali subito; con materiali si sceglie dove vanno. */
function askRemove(b) {
  // Una modifica non salvata di un'indicazione di questo brano: prima si decide che cosa farne.
  if (S.editingCue && S.editingCue.brano === b.id && formDirty()) { guardDraft(() => askRemove(b), uiText`rimuovere il brano ${b.letter}`); return; }
  const m = M.materialsOf(S.project, b.id);
  const brani = S.resolved.brani, prev = brani[b.index - 1], next = brani[b.index + 1];
  if (!m.total) { removeBrano(b, null); return; }
  closeRemoveDialog();
  const opts = [prev && ['prev', uiText`Spostali nel brano ${prev.letter} (precedente)`], next && ['next', uiText`Spostali nel brano ${next.letter} (successivo)`], ['delete', uiText`Eliminali: ${describeMaterials(m)}`]].filter(Boolean);
  const sounds = m.cues.filter(c => M.CUE_TYPES[c.type].sound && c.sample).length;
  const go = h('button', { class: 'btn btn-primary', type: 'button', id: 'hsRemoveGo' }, uiText('Rimuovi il brano'));
  const warn = h('p', { class: 'hs-status warn', id: 'hsRemoveWarn', hidden: true },
    [m.takes.length ? uiText`${plural(m.takes.length, uiText('registrazione'), uiText('registrazioni'))} verrà eliminata da questo browser` : '', sounds ? uiText`la composizione perde ${plural(sounds, uiText('suono'), uiText('suoni'))}` : ''].filter(Boolean).join('; ') + uiText('. Potrai annullare finché resti nel documento.'));
  const radios = opts.map(([v, l], i) => h('label', { class: 'hs-exp-profile' }, h('input', { type: 'radio', name: 'hs-remove-dest', value: v, checked: i === 0, onchange: () => { warn.hidden = v !== 'delete'; } }), h('span', {}, h('strong', {}, l))));
  const dlg = h('div', { class: 'modal open hs-export', id: 'hsRemoveDlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsRemoveTitle' },
    h('div', { class: 'modal-backdrop', onclick: closeRemoveDialog }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsRemoveTitle' }, uiText`Rimuovere il brano ${b.letter}?`), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeRemoveDialog }, '✕')),
      h('div', { class: 'modal-body' },
        h('p', {}, uiText`${b.empty ? uiText('Il brano non ha testo da leggere') : uiText('Il testo del brano resta nel documento, libero (non verrà registrato né composto finché non farà parte di un brano)')}. Il brano ha ${describeMaterials(m)}: dove devono andare?`),
        h('div', { class: 'hs-exp-profiles' }, ...radios), warn),
      h('div', { class: 'modal-footer' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: closeRemoveDialog }, uiText('Annulla')), go)));
  go.addEventListener('click', () => { const v = dlg.querySelector('input[name=hs-remove-dest]:checked').value; closeRemoveDialog(); removeBrano(b, v === 'prev' ? prev.id : v === 'next' ? next.id : 'delete'); });
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeRemoveDialog(); } });
  document.getElementById('app').append(dlg);
  setTimeout(() => go.focus(), 30);
}
function closeRemoveDialog() { const d = $('#hsRemoveDlg'); if (d) d.remove(); }
/**
 * Toglie il brano dalla Partitura (il testo non cambia e torna libero) e
 * manda i materiali nel brano indicato, oppure li elimina ('delete').
 */
function removeBrano(b, dest) {
  const cueIds = dest === 'delete' ? M.materialsOf(S.project, b.id).cues.map(c => c.id) : [];
  operate(uiText`Brano ${b.letter} rimosso dalla Partitura; il testo è rimasto.`, [b.id, ...cueIds], () => {
    delete S.project.anchors[b.id];
    const info = S.project.brani[b.id];
    if (S.scoreFocus === b.id) S.scoreFocus = null;
    if (S.editingCue && S.editingCue.brano === b.id) S.editingCue = null;
    if (dest && dest !== 'delete') {
      let moved = M.moveMaterials(S.project, b.id, dest);
      delete S.project.brani[b.id];
      return { undo: () => { S.project.brani[b.id] = info; M.restoreMaterials(S.project, b.id, dest, moved); }, redo: () => { moved = M.moveMaterials(S.project, b.id, dest); delete S.project.brani[b.id]; } };
    }
    let snap = takeSnapshot(b.id, dest === 'delete');
    delete S.project.brani[b.id];
    return {
      undo: () => { S.project.brani[b.id] = info; if (dest === 'delete') restoreSnapshot(snap); },
      redo: () => { if (dest === 'delete') snap = takeSnapshot(b.id, true); dropBrano(b.id); }
    };
  }, { focus: S.scoreFocus === b.id ? null : S.scoreFocus });
}

// ------------------------------------------------------------------ svuotare la Partitura
export function askClear() {
  if (S.editingCue && formDirty()) { guardDraft(() => askClear(), uiText('svuotare la Partitura')); return; }
  resolve();
  const p = S.project, brani = S.resolved.brani;
  const nEdits = Object.keys(p.edits).length + p.freeClips.length;
  const box = (id, label, n, checked = false, disabled = false) => h('label', { class: 'hs-check hs-clear-opt' }, h('input', { type: 'checkbox', id, checked, disabled: disabled || !n }), h('span', {}, label + (n ? ` (${n})` : uiText(' — nessuna'))));
  const warn = h('p', { class: 'hs-status warn', hidden: true }, uiText('Le registrazioni verranno eliminate da questo browser: se non le hai esportate (progetto .vove o audio), non si potranno recuperare dopo aver lasciato il documento.'));
  const takes = box('hsClearTakes', uiText('Elimina anche le registrazioni'), p.takes.length);
  takes.querySelector('input').addEventListener('change', e => { warn.hidden = !e.target.checked; });
  const go = h('button', { class: 'btn btn-danger', type: 'button', id: 'hsClearGo' }, uiText('Svuota la Partitura'));
  const dlg = h('div', { class: 'modal open hs-export', id: 'hsClearDlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsClearTitle' },
    h('div', { class: 'modal-backdrop', onclick: closeClear }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsClearTitle' }, uiText('Svuotare la Partitura?')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeClear }, '✕')),
      h('div', { class: 'modal-body' },
        h('p', {}, uiText('Il testo del documento resta com\'è. Scegli che cosa togliere:')),
        box('hsClearSplit', uiText('Togli tutti i brani (il testo torna libero)'), brani.length, true, true),
        box('hsClearCues', uiText('Elimina anche le indicazioni di regia'), p.cues.length),
        takes,
        box('hsClearEdits', uiText('Elimina anche le modifiche di montaggio e i suoni aggiunti a mano'), nEdits),
        h('p', { class: 'hs-hint' }, uiText('Ciò che non elimini resta conservato fra i materiali senza brano: torna al suo posto se annulli, oppure puoi ricollegarlo.')),
        (p.notes || []).length ? h('p', { class: 'hs-hint', id: 'hsClearNotes' }, uiText`Gli appunti (${p.notes.length}) non fanno parte della Partitura: restano.`) : null,
        warn),
      h('div', { class: 'modal-footer' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: closeClear }, uiText('Annulla')), go)));
  go.addEventListener('click', () => {
    const o = { cues: dlg.querySelector('#hsClearCues').checked, takes: dlg.querySelector('#hsClearTakes').checked, edits: dlg.querySelector('#hsClearEdits').checked };
    closeClear(); clearScore(o);
  });
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeClear(); } });
  document.getElementById('app').append(dlg);
  setTimeout(() => go.focus(), 30);
}
function closeClear() { const d = $('#hsClearDlg'); if (d) d.remove(); }
function clearScore(o) {
  resolve();
  const p = S.project;
  // Le indicazioni conservate tengono il loro punto nel testo; quelle eliminate lo perdono.
  // Gli appunti non fanno parte della Partitura: restano, con il loro riferimento.
  const ids = Object.keys(p.anchors).filter(id => p.anchors[id].kind !== 'note' && (!p.anchors[id].kind || o.cues));
  operate(uiText('Partitura svuotata; il testo è rimasto.'), ids, () => {
    let snap; // ciò che lo svuotamento toglie, e solo quello: il resto Annulla non lo tocca
    const apply = () => {
      snap = { cues: o.cues ? p.cues : [], takes: o.takes ? p.takes : [], selectedTakes: o.takes ? p.selectedTakes : {}, freeClips: o.edits ? p.freeClips : [], edits: {}, brani: {} };
      const drop = (k, id) => { snap[k][id] = p[k][id]; delete p[k][id]; };
      for (const id of ids) delete p.anchors[id];
      if (o.cues) p.cues = [];
      if (o.takes) { S.pendingAudioDelete = [...S.pendingAudioDelete, ...p.takes.map(t => t.audio)]; p.takes = []; p.selectedTakes = {}; }
      if (o.edits) p.freeClips = [];
      for (const k of Object.keys(p.edits)) if (o.edits || snap.cues.some(c => k === 'c-' + c.id)) drop('edits', k);
      // I brani con materiali conservati restano fra i materiali senza brano.
      for (const id of ids) if (p.brani[id] && !M.materialsOf(p, id).total) drop('brani', id);
    };
    apply();
    S.scoreFocus = null; S.editingCue = null;
    return {
      undo: () => restoreSnapshot(snap),
      // Ripeti svuota ciò che c'è adesso: fra le registrazioni può essercene una nuova.
      redo: apply
    };
  }, { focus: null });
}

// ------------------------------------------------------------------ materiali senza brano
/**
 * Brani senza intervallo che meritano attenzione: con materiali, oppure
 * non ritrovati con certezza all'apertura (lost), anche senza materiali.
 */
export function orphansWithMaterials() {
  return S.resolved.orphans.map(id => ({ id, info: S.project.brani[id] || {}, m: M.materialsOf(S.project, id) })).filter(o => o.m.total > 0 || o.info.lost);
}
/** Brano esistente con lo stesso inizio (probabile duplicato). */
function sameStart(o) {
  const head = M.normText(o.info.head || '');
  return head.length >= 8 ? S.resolved.brani.find(b => b.head && (b.head.startsWith(head.slice(0, 40)) || head.startsWith(b.head.slice(0, 40)))) : null;
}
/** Ricollega un brano senza intervallo alla selezione o al paragrafo del cursore. */
function relinkHere(id) {
  resolve();
  const t = startTarget();
  if (t.reason) { core.notify('info', t.existing ? uiText`Il cursore è nel brano ${t.existing.letter}: seleziona testo libero o un paragrafo libero, oppure usa «Sposta nel brano ${t.existing.letter}».` : t.reason); return; }
  operate(uiText`Brano ricollegato a «${excerpt(t.text, 30)}».`, [id], () => {
    const info = S.project.brani[id];
    newBrano(t.s, t.e, id);
    return { undo: () => { S.project.brani[id] = info; }, redo: () => { const { lost, detached, ...rest } = S.project.brani[id] || {}; S.project.brani[id] = rest; } };
  }, { focus: id });
}
function moveOrphanTo(id, to) {
  const target = S.resolved.brani.find(b => b.id === to);
  if (!target) return;
  operate(uiText`Materiali spostati nel brano ${target.letter}.`, [], () => {
    const info = S.project.brani[id];
    let moved = M.moveMaterials(S.project, id, to);
    delete S.project.brani[id];
    return { undo: () => { S.project.brani[id] = info; M.restoreMaterials(S.project, id, to, moved); }, redo: () => { moved = M.moveMaterials(S.project, id, to); delete S.project.brani[id]; } };
  }, { focus: to });
}
function describeMaterials(m) {
  return [m.cues.length ? plural(m.cues.length, uiText('indicazione'), uiText('indicazioni')) : '', m.takes.length ? plural(m.takes.length, uiText('registrazione'), uiText('registrazioni')) : '', m.edits.length ? plural(m.edits.length, uiText('modifica di montaggio'), uiText('modifiche di montaggio')) : ''].filter(Boolean).join(', ') || uiText('nessun materiale');
}
function deleteOrphanMaterials(id) {
  const m = M.materialsOf(S.project, id);
  const sounds = m.cues.filter(c => M.CUE_TYPES[c.type].sound && c.sample).length;
  const conseq = [sounds ? uiText`la composizione perde ${plural(sounds, uiText('suono'), uiText('suoni'))}` : '', m.takes.length ? uiText`${m.takes.length === 1 ? uiText('la registrazione viene eliminata') : uiText('le registrazioni vengono eliminate')} da questo browser` : ''].filter(Boolean).join('; ');
  const go = () => operate(m.total ? uiText`Materiali eliminati: ${describeMaterials(m)}.` : uiText('Brano eliminato.'), m.cues.map(c => c.id), () => {
    const info = S.project.brani[id];
    let snap = takeSnapshot(id, true);
    delete S.project.brani[id];
    return { undo: () => { S.project.brani[id] = info || {}; restoreSnapshot(snap); }, redo: () => { snap = takeSnapshot(id, true); delete S.project.brani[id]; } };
  });
  if (!m.total) { go(); return; }
  core.confirm(uiText('Eliminare i materiali scollegati?'), uiText`Verranno eliminati: ${describeMaterials(m)}.${conseq ? uiText(' Di conseguenza ') + conseq + '.' : ''} Il testo del documento non cambia. Potrai annullare finché resti in questo documento.`, go);
}

// ------------------------------------------------------------------ segnalazione dei brani senza intervallo
/** Avviso discreto (una volta per brano) quando un brano non è stato ritrovato nel testo. */
export function noticeNewOrphans() {
  const now = new Set(orphansWithMaterials().map(o => o.id));
  for (const id of now) {
    if (S.knownOrphans.has(id)) continue;
    const info = S.project.brani[id] || {};
    const m = M.materialsOf(S.project, id);
    core.notify('warning', uiText`Un brano${m.total ? uiText` con ${describeMaterials(m)}` : ''} non è più collegato al testo («${excerpt(info.lastText || info.head || '', 30)}»): ricollegalo dalla Partitura.`);
  }
  S.knownOrphans = now;
  const badge = $('#hsNav [data-view=scrittura]');
  if (badge) badge.dataset.alert = now.size ? String(now.size) : '';
}

// ------------------------------------------------------------------ pannello
// Un ridisegno non deve mai cadere tra la pressione e il rilascio di un
// pulsante (il clic andrebbe perso): si rimanda al rilascio.
let pointerInPanel = false, pendingRender = false;
document.addEventListener('pointerdown', e => { pointerInPanel = !!(e.target.closest && e.target.closest('#hsAside, .hs-margin')); }, true);
document.addEventListener('pointerup', () => { pointerInPanel = false; if (pendingRender) { pendingRender = false; setTimeout(renderScore, 0); } }, true);
const renderScoreSoon = () => { if (pointerInPanel) pendingRender = true; else renderScore(); };
export { renderScoreSoon };

export function renderScore() {
  if (S.asideTab === 'appunti') { if (pointerInPanel) { pendingRender = true; return; } hooks.renderNotes(); return; }
  const el = $('#hsScore');
  if (el && unread()) { el.replaceChildren(unreadBox()); return; }
  if (!el || !S.project) return;
  if (pointerInPanel) { pendingRender = true; return; }
  const { brani, free, freeWords } = S.resolved;
  if (S.scoreFocus && !brani.some(b => b.id === S.scoreFocus)) S.scoreFocus = null;
  const scroll = el.parentElement ? el.parentElement.scrollTop : 0;
  // Il ridisegno sostituisce i pulsanti: il fuoco torna sul controllo equivalente
  // (altrimenti da tastiera, dopo Invio su una freccia, il fuoco andrebbe perso).
  const fk = document.activeElement && el.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.fk : null;
  el.innerHTML = '';
  el.append(h('div', { class: 'hs-score-head' },
    h('h2', {}, uiText('Partitura')),
    h('p', {}, uiText('Brani da leggere e indicazioni di regia. Brani e indicazioni non entrano nel testo né nelle sue esportazioni.'))));
  if (S.editingCue && S.editingCue._suspended) el.append(pendingBox(S.editingCue));
  const lost = orphansWithMaterials();
  if (lost.length) el.append(orphanBox(lost));

  // Nuovo brano: ciò che diventerà brano è sempre dichiarato (ed evidenziato sul foglio).
  el.append(h('div', { class: 'hs-start', id: 'hsStart' },
    h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsMarkBtn', onmousedown: e => e.preventDefault(), onclick: markHere,
      onmouseenter: () => showTarget(true), onmouseleave: () => showTarget(false), onfocus: () => showTarget(true), onblur: () => showTarget(false),
      html: icon('plus') + uiText('<span>Nuovo brano</span>') }),
    h('p', { class: 'hs-start-target', id: 'hsStartTarget', 'aria-live': 'polite' })));
  if (!brani.length) {
    el.append(h('div', { class: 'hs-empty' },
      h('p', {}, uiText('Nessun brano. I brani sono le parti del testo da leggere e registrare una alla volta: fai clic in un paragrafo del foglio, oppure seleziona una frase o più paragrafi, poi «+ Brano» accanto al testo o «Nuovo brano».')),
      h('p', {}, h('button', { class: 'hsw-linklike', type: 'button', id: 'hsMarkAllBtn', onclick: markEachParagraph }, uiText('Un brano per ogni paragrafo'))),
      h('p', {}, h('button', { class: 'hsw-linklike', type: 'button', id: 'hsDemoBtn', onclick: () => hooks.createDemo('semplice') }, uiText('Apri un esempio con tre brani')), ' · ',
        h('button', { class: 'hsw-linklike', type: 'button', id: 'hsDemo2Btn', onclick: () => hooks.createDemo('articolato') }, uiText('un esempio più articolato')))));
  }
  if (free.length && brani.length) el.append(h('p', { class: 'hs-outside', id: 'hsFreeNote' }, uiText`Testo libero, fuori dai brani: ${plural(free.length, uiText('parte'), uiText('parti'))}, ${plural(freeWords, uiText('parola'), uiText('parole'))}. Non verrà registrato né composto (sul margine: tratto sottile).`));
  const list = h('ol', { class: 'hs-brani', 'aria-label': uiText('Brani') });
  for (const b of brani) list.append(branoCard(b));
  el.append(list);
  const strip = undoStrip();
  if (strip) el.append(strip);
  el.append(h('div', { class: 'hs-score-foot' },
    h('p', {}, uiText('Progetto completo e partitura stampabile: menu «Esporta», in alto a destra.')),
    brani.length || S.project.cues.length || S.project.takes.length ? h('p', {}, h('button', { class: 'hsw-linklike hs-danger-link', type: 'button', id: 'hsClearScore', onclick: askClear }, uiText('Svuota la Partitura…'))) : null));
  if (el.parentElement) el.parentElement.scrollTop = scroll;
  if (fk) { const again = el.querySelector(`[data-fk="${CSS.escape(fk)}"]`); if (again) again.focus({ preventScroll: true }); }
  updateStartUI();
}

/**
 * Ultima operazione annullabile del pannello (Partitura o Appunti: una sola
 * cronologia, anche con Ctrl+Z nel foglio), con Annulla e Ripeti.
 */
export function undoStrip() {
  const lastUndo = S.ops.undo[S.ops.undo.length - 1], lastRedo = S.ops.redo[S.ops.redo.length - 1];
  if (!lastUndo && !lastRedo) return null;
  return h('p', { class: 'hs-status ok hs-undo', id: 'hsPanelUndo', role: 'status' }, lastRedo ? uiText`Annullato: ${lastRedo.label} ` : lastUndo.label + ' ',
    lastRedo ? h('button', { class: 'hsw-linklike', type: 'button', id: 'hsPanelRedoBtn', onclick: redoOp }, uiText('Ripeti')) : null,
    lastRedo && lastUndo ? ' · ' : null,
    lastUndo ? h('button', { class: 'hsw-linklike', type: 'button', id: 'hsPanelUndoBtn', onclick: undoOp }, lastRedo ? uiText('Annulla anche l\'operazione precedente') : uiText('Annulla')) : null);
}

/** Aggiorna (senza ridisegnare il pannello) la descrizione del punto d'inizio. */
function updateStartUI() {
  const btn = $('#hsMarkBtn'), out = $('#hsStartTarget');
  if (!btn || !out) return;
  const t = startTarget();
  btn.disabled = !!t.reason;
  out.textContent = t.reason ? t.reason : `${targetLabel(t)} «${excerpt(t.text, 44)}»`;
}

function orphanBox(lost) {
  const box = h('section', { class: 'hs-orphans', 'aria-label': uiText('Materiali senza brano') },
    h('h3', {}, lost.length === 1 ? uiText('Un brano non più collegato al testo') : uiText`${lost.length} brani non più collegati al testo`),
    h('p', {}, uiText('Questi brani non hanno più un intervallo nel testo (tolti dalla Partitura con i materiali conservati, oppure non ritrovati con certezza dopo una modifica fatta altrove). Nulla è stato perso: ricollega il brano alla selezione o al paragrafo del cursore, sposta i materiali in un brano esistente oppure eliminali.')));
  for (const o of lost) {
    const dup = sameStart(o);
    const options = S.resolved.brani.map(b => h('option', { value: b.id, selected: dup && dup.id === b.id }, uiText`Brano ${b.letter} — ${excerpt(b.text, 28)}`));
    const sel = h('select', { class: 'hs-orphan-to', 'aria-label': uiText('Brano in cui spostare i materiali') }, ...options);
    // La scheda del brano può mancare nei progetti già salvati: il testo lo ricorda la registrazione.
    const text = o.info.lastText || o.info.head || (o.m.takes.find(t => t.textSnapshot) || {}).textSnapshot || uiText('(inizio sconosciuto)');
    box.append(h('div', { class: 'hs-orphan', 'data-brano': o.id },
      h('p', { class: 'hs-excerpt' }, '«' + excerpt(text, 70) + '»'),
      h('p', { class: 'hs-meta' }, describeMaterials(o.m) + (dup ? uiText` · stesso inizio del brano ${dup.letter}` : '')),
      h('div', { class: 'hs-row' },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-orphan': 'relink', title: uiText('Il brano comprenderà il testo selezionato, oppure il paragrafo del cursore'), onmousedown: e => e.preventDefault(), onclick: () => relinkHere(o.id) }, uiText('Ricollega alla selezione o al paragrafo'))),
      S.resolved.brani.length ? h('div', { class: 'hs-row' }, sel,
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-orphan': 'move', onclick: () => moveOrphanTo(o.id, sel.value) }, uiText('Sposta nel brano'))) : null,
      h('div', { class: 'hs-row' },
        h('button', { class: 'btn btn-danger btn-sm', type: 'button', 'data-orphan': 'delete', onclick: () => deleteOrphanMaterials(o.id) }, o.m.total ? uiText('Elimina i materiali') : uiText('Elimina il brano')))));
  }
  return box;
}

/**
 * Riquadro della modifica sospesa: resta in cima al pannello (anche
 * scorrendo) finché non si riprende o si annulla. Se un'operazione
 * incompatibile chiede una decisione, la chiede qui.
 */
function pendingBox(c) {
  const b = S.resolved.brani.find(x => x.id === c.brano);
  const T = M.CUE_TYPES[c.type] || { label: c.type || uiText('Indicazione') };
  const what = `${c.type === 'interpretazione' && c.scope === 'enfasi' ? uiText('Enfasi') : T.label}: ${cueSummary(c).title}`;
  const guard = S.formGuard;
  return h('section', { class: 'hs-pending' + (guard ? ' hs-pending-ask' : ''), id: 'hsPending', role: guard ? 'alert' : 'status', 'aria-label': uiText('Modifica in sospeso') },
    h('p', { class: 'hs-pending-head' }, h('span', { class: 'hs-pending-icon', 'aria-hidden': 'true', html: icon('edit') }), uiText`Modifica in sospeso · ${b ? uiText`Brano ${b.letter}` : uiText('brano non più nel testo')}`),
    h('p', { class: 'hs-pending-what' }, what),
    guard ? h('p', { class: 'hs-pending-q' }, uiText('Non è salvata: che cosa ne facciamo prima di continuare?')) : null,
    h('div', { class: 'hs-row' }, ...(guard ? [
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsPendingSave', onclick: () => { const go = S.formGuard; S.formGuard = null; if (commitDraft()) go(); } }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsPendingDiscard', onclick: () => { const go = S.formGuard; S.formGuard = null; S.editingCue = null; go(); } }, uiText('Scarta')),
      h('button', { class: 'hsw-linklike', type: 'button', id: 'hsPendingResume', onclick: () => { S.formGuard = null; resumeDraft(); } }, uiText('Riprendi la modifica'))
    ] : [
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsPendingResume', disabled: !b, title: b ? '' : uiText('Il brano non è più nel testo'), onclick: resumeDraft }, uiText('Riprendi')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsPendingDiscard', onclick: discardDraft }, uiText('Annulla'))
    ])));
}
/** Riprende la modifica sospesa: la scheda si riapre con il modulo com'era (nulla viene confermato). */
function resumeDraft() {
  const c = S.editingCue;
  if (!c) return;
  if (!S.resolved.brani.some(x => x.id === c.brano)) { core.notify('warning', uiText('Il brano di questa modifica non è più nel testo: puoi solo annullarla.')); return; }
  c._suspended = false; c._focused = false;
  S.formGuard = null;
  S.scoreFocus = c.brano;
  renderScore(); drawMargin();
  revealCard(c.brano);
}
function discardDraft() {
  S.editingCue = null; S.formGuard = null;
  renderScore(); drawMargin();
}

function cueRow(b, c) {
  const sum = cueSummary(c);
  const T = M.CUE_TYPES[c.type] || { label: c.type };
  const mark = c.type === 'respiro' ? (M.BREATH[c.level] || M.BREATH.breve).mark : null;
  const pending = S.editingCue && S.editingCue._suspended && S.editingCue.id === c.id;
  return h('li', { class: `hs-cue hs-cue-${c.type}` + (sum.lost ? ' hs-cue-lost' : '') + (pending ? ' hs-cue-pending' : ''), 'data-cue': c.id },
    h('span', { class: 'hs-cue-type', style: `color:${CUE_COLOR[c.type] || '#6B8EA3'}`, title: T.label, html: mark ? `<b class="hs-breath-mark">${mark}</b>` : sicon(c.type) }),
    h('button', { class: 'hs-cue-body', type: 'button', title: uiText('Mostra nel testo'), 'data-fk': 'locate-' + c.id, onmousedown: e => e.preventDefault(), onclick: () => revealCue(c) },
      h('span', { class: 'hs-cue-title' }, sum.title),
      h('span', { class: 'hs-cue-detail' + (!c.sample && T.sound ? ' hs-intent' : '') + (sum.lost ? ' hs-warn' : '') }, [T.label, sum.sample, sum.detail].filter(Boolean).join(' · ')),
      pending ? h('span', { class: 'hs-cue-pending-note' }, uiText('modifica in sospeso')) : null),
    h('div', { class: 'hs-cue-actions' },
      c.sample ? h('button', { class: 'hs-mini', type: 'button', title: uiText('Ascolta il suono'), 'aria-label': uiText`Ascolta il suono di «${sum.title}»`, html: sicon('play'), onclick: () => previewSample(c.sample) }) : null,
      h('button', { class: 'hs-mini', type: 'button', 'data-fk': 'edit-' + c.id, title: uiText('Modifica'), 'aria-label': uiText`Modifica l'indicazione «${sum.title}»`, html: icon('edit'), onclick: () => editCue(b, c) }),
      h('button', { class: 'hs-mini hs-danger', type: 'button', title: uiText('Elimina l\'indicazione'), 'aria-label': uiText`Elimina l'indicazione «${sum.title}» del brano ${b.letter}`, html: icon('trash'), onclick: () => removeCue(c.id) })));
}

function branoCard(b) {
  const cues = S.project.cues.filter(c => c.brano === b.id);
  const take = M.selectedTake(S.project, b.id);
  const takes = M.takesOf(S.project, b.id).length;
  const stale = take && take.textHash !== b.hash;
  const open = S.scoreFocus === b.id;
  const suspendedHere = !!(S.editingCue && S.editingCue._suspended && S.editingCue.brano === b.id);
  const li = h('li', { class: 'hs-brano' + (open ? ' expanded selected' : '') + (S.caretBrano === b.id ? ' current' : '') + (b.empty ? ' hs-empty-brano' : '') + (suspendedHere ? ' hs-has-pending' : ''), 'data-brano': b.id });
  const voice = stale ? uiText('⚠ voce da rifare') : take ? uiText`voce ${take.duration.toFixed(1).replace('.', uiText(','))} s` : takes ? uiText`${takes} take, nessuna scelta` : uiText('voce da registrare');
  const menuBtn = h('button', { class: 'hs-mini hs-brano-menu-btn', type: 'button', 'data-fk': 'menu-' + b.id, 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: uiText`Operazioni sul brano ${b.letter}`, 'aria-label': uiText`Operazioni sul brano ${b.letter}`, onmousedown: e => e.preventDefault(), html: HSW.icon('more') });
  menuBtn.addEventListener('click', () => openBranoMenu(menuBtn, b));
  li.append(h('div', { class: 'hs-brano-head' },
    h('button', { class: 'hs-brano-sel', type: 'button', 'data-fk': 'toggle-' + b.id, 'aria-expanded': String(open), 'aria-controls': 'hs-cues-' + b.id, title: open ? uiText('Chiudi la scheda') : uiText`Apri la scheda del brano ${b.letter}`,
      onmousedown: e => e.preventDefault(), onclick: () => toggleCard(b.id) },
      h('span', { class: 'hs-chev', 'aria-hidden': 'true', html: HSW.icon('chevron') }),
      h('span', { class: 'hs-letter', 'aria-hidden': 'true' }, b.letter),
      h('span', { class: 'hs-brano-txt' },
        h('span', { class: 'hs-brano-line' }, h('strong', {}, uiText`Brano ${b.letter}`), h('span', { class: 'hs-brano-count' }, cues.length ? plural(cues.length, uiText('indicazione'), uiText('indicazioni')) : uiText('nessuna indicazione')), h('span', { class: 'hs-caret-tag' }, uiText('cursore')),
          suspendedHere ? h('span', { class: 'hs-pending-tag', title: uiText('Modifica in sospeso in questo brano'), html: icon('edit') }) : null),
        h('span', { class: 'hs-excerpt hs-oneline' }, b.empty ? uiText('senza testo: il suo testo è stato cancellato') : excerpt(b.text, 60)),
        h('span', { class: 'hs-take-state' + (stale ? ' hs-warn' : take ? ' hs-ok' : ''), title: stale ? uiText('Registrato su una versione precedente del testo') : take ? uiText`Voce registrata (${take.duration.toFixed(1)} s)` : takes ? uiText`${takes} take, nessuna scelta` : uiText('Voce da registrare') }, voice))),
    h('button', { class: 'hs-mini hs-add', type: 'button', 'data-add-cue': b.id, 'data-fk': 'add-' + b.id, title: uiText`Aggiungi un'indicazione al brano ${b.letter}`, 'aria-label': uiText`Aggiungi un'indicazione al brano ${b.letter}`, onmousedown: e => e.preventDefault(), onclick: () => newCue(b.id), html: icon('plus') }),
    menuBtn));
  if (S.splitting && S.splitting.brano === b.id) { li.classList.add('hs-splitting'); li.append(splitBox(b)); }
  if (open) {
    const ul = h('ul', { class: 'hs-cues', id: 'hs-cues-' + b.id, 'aria-label': uiText`Indicazioni del brano ${b.letter}` });
    if (b.empty) ul.append(h('li', { class: 'hs-warn hs-empty-note' }, uiText('Il testo di questo brano è stato cancellato: i suoi materiali sono conservati. Seleziona il testo da leggere e scegli ⋯ → «Modifica l\'estensione dalla selezione», oppure '),
      h('button', { class: 'hsw-linklike', type: 'button', 'data-brano-op': 'remove-empty', onclick: () => askRemove(b) }, uiText('rimuovi il brano')), '.'));
    // Il modulo lavora sempre sulla bozza: «Annulla» ed Esc lasciano intatta l'indicazione salvata.
    const ed = S.editingCue && S.editingCue.brano === b.id && !S.editingCue._suspended ? S.editingCue : null;
    for (const c of cues) ul.append(ed && ed.id === c.id ? cueForm(b, ed) : cueRow(b, c));
    if (ed && ed.isNew) ul.append(cueForm(b, ed));
    if (!cues.length && !ed) ul.append(h('li', { class: 'hs-hint hs-cues-empty' }, uiText('Nessuna indicazione.')));
    li.append(ul);
  }
  return li;
}

// ------------------------------------------------------------------ schede e modulo
/** La bozza è cambiata rispetto a quando il modulo è stato aperto? */
const draftKey = c => JSON.stringify([...['type', 'note', 'sample', 'position', 'relation', 'scope', 'level', 'duration', 'span', 'loop'].map(k => c[k] ?? null), c._anchor ? [c._anchor.s, c._anchor.e] : null]);
export function formDirty() { return !!(S.editingCue && S.editingBase !== draftKey(S.editingCue)); }
/**
 * Prima di un'operazione incompatibile con la modifica (iniziarne un'altra,
 * crearne una nuova): un modulo senza modifiche si chiude da solo; con
 * modifiche si chiede di salvarle o scartarle (nel modulo, oppure nel
 * riquadro della modifica sospesa) e poi si prosegue.
 */
function guardForm(next) {
  if (!S.editingCue) return next();
  if (!formDirty()) { S.editingCue = null; S.formGuard = null; return next(); }
  S.formGuard = next;
  renderScore();
  const g = $('#hsFormGuard') || $('#hsPending'); if (g) { const btn = g.querySelector('button'); if (btn) btn.focus(); }
  if (S.editingCue._suspended) { const a = $('#hsAside'); if (a) a.scrollTop = 0; }
}
/**
 * La stessa decisione per le operazioni fuori dal pannello (cambiare
 * documento o ambiente, rimuovere il brano, svuotare la Partitura), in una
 * finestra: Salva e continua, Scarta e continua, Annulla.
 */
export function guardDraft(next, what = uiText('continuare'), stay = null) {
  const c = S.editingCue;
  if (!c) { next(); return; }
  if (!formDirty()) { S.editingCue = null; S.formGuard = null; next(); return; }
  const b = S.resolved.brani.find(x => x.id === c.brano);
  const T = M.CUE_TYPES[c.type] || { label: uiText('Indicazione') };
  draftDialog(uiText`C'è una modifica non salvata${b ? uiText` nel brano ${b.letter}` : ''}: ${T.label.toLowerCase()} «${cueSummary(c).title}». Prima di ${what}, vuoi salvarla o scartarla?`,
    commitDraft, () => { S.editingCue = null; S.formGuard = null; }, next, stay);
}
/**
 * Finestra «Modifica non salvata» (la stessa per indicazioni e appunti):
 * Salva e continua, Scarta e continua, Annulla. save() restituisce true se ha salvato.
 * Con stay compare da sola, mentre si sta scrivendo (si è finito di leggere un file): si chiude solo con i suoi pulsanti,
 * e nessuno è già scelto, perché uno Spazio o un Invio battuto in quel momento deciderebbe. Se non si continua, comunque
 * si sia chiusa, si chiama stay.
 */
export function draftDialog(message, save, discard, next, stay = null) {
  closeDraftDialog();
  const decided = () => { dlg.undecided = null; closeDraftDialog(); };
  const go = h('button', { class: 'btn btn-primary', type: 'button', id: 'hsDraftSave' }, uiText('Salva e continua'));
  const dlg = h('div', { class: 'modal open hs-export', id: 'hsDraftDlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsDraftTitle', 'aria-describedby': 'hsDraftText' },
    h('div', { class: 'modal-backdrop', onclick: () => { if (!stay) closeDraftDialog(); } }),
    h('div', { class: 'modal-content', tabindex: stay ? '-1' : null },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsDraftTitle' }, uiText('Modifica non salvata')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeDraftDialog }, '✕')),
      h('div', { class: 'modal-body' },
        h('p', { id: 'hsDraftText' }, message)),
      h('div', { class: 'modal-footer' },
        h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsDraftCancel', onclick: closeDraftDialog }, uiText('Annulla')),
        h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsDraftDiscard', onclick: () => { decided(); discard(); hooks.refresh(); next(); } }, uiText('Scarta e continua')),
        go)));
  dlg.undecided = stay;
  go.addEventListener('click', () => { decided(); if (save()) next(); else if (stay) stay(); });
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); if (!stay) closeDraftDialog(); } });
  document.getElementById('app').append(dlg);
  setTimeout(() => (stay ? dlg.querySelector('.modal-content') : go).focus(), 30);
}
function closeDraftDialog() { const d = $('#hsDraftDlg'); if (!d) return; d.remove(); if (d.undecided) d.undecided(); }
/**
 * Cambiando documento: le finestre aperte chiedono ancora che cosa fare dei brani di quello di prima, e un pulsante tenuto
 * premuto era suo. Il pannello nuovo non aspetta che lo si lasci: il clic varrebbe per l'altro documento.
 */
export function closeScoreDialogs() { closeRemoveDialog(); closeClear(); closeDraftDialog(); pointerInPanel = false; }

/** Apre o chiude una scheda dal pannello: è navigazione, nessuna domanda. */
function toggleCard(id) {
  syncFollowed();
  const closing = S.scoreFocus === id;
  if (S.editingCue && !S.editingCue._suspended && (closing || S.editingCue.brano !== id)) leaveForm();
  S.scoreFocus = closing ? null : id;
  renderScore(); drawMargin();
  if (!closing) {
    // Dalla Partitura al foglio: il testo del brano in vista (il cursore resta dov'è).
    const b = S.resolved.brani.find(x => x.id === id);
    if (b) revealText(b.s, b.e);
    revealCard(id);
  }
}
/** Apre la scheda di un brano scelto dal margine: il pannello la porta in vista, il cursore resta dov'è. */
export function selectBrano(id) {
  syncFollowed();
  if (S.editingCue && !S.editingCue._suspended && S.editingCue.brano !== id) leaveForm();
  S.scoreFocus = id;
  renderScore(); drawMargin();
  const b = S.resolved.brani.find(x => x.id === id);
  if (b) revealText(b.s, b.e);
  revealCard(id);
}
export const focusBrano = selectBrano;

function newCue(branoId, type = 'effetto') {
  syncFollowed();
  guardForm(() => {
    S.scoreFocus = branoId;
    S.editingCue = { id: M.uid('c'), brano: branoId, type, position: M.CUE_TYPES[type].positions[0] || 'inizio', isNew: true };
    S.editingBase = draftKey(S.editingCue);
    renderScore(); drawMargin();
    revealCard(branoId);
  });
}
function editCue(b, c) {
  syncFollowed();
  // La stessa indicazione già in modifica (anche sospesa): si riprende la bozza.
  if (S.editingCue && S.editingCue.id === c.id) { if (S.editingCue._suspended) resumeDraft(); return; }
  guardForm(() => {
    S.scoreFocus = b.id;
    const a = S.project.anchors[c.id];
    S.editingCue = { ...c, _anchor: a && a.kind ? { s: a.s, e: a.e, kind: a.kind } : null };
    S.editingBase = draftKey(S.editingCue);
    renderScore(); drawMargin();
    revealCard(b.id);
    if (a && a.kind) revealText(a.s, a.e);
  });
}

/**
 * Salva la bozza (dal modulo, dal riquadro della modifica sospesa o da una
 * decisione). Prima verifica che i riferimenti valgano ancora sul testo
 * attuale: un punto o una parte usciti dal brano non vengono riassegnati,
 * si chiede di sceglierli di nuovo. Restituisce true se ha salvato.
 */
function commitDraft() {
  const c = S.editingCue;
  if (!c) return true;
  resolve();
  const b = S.resolved.brani.find(x => x.id === c.brano);
  const fail = (msg, sel) => {
    if (!document.body.classList.contains('hs-score-panel') && HSW.setScorePanel) HSW.setScorePanel(true);
    if (c._suspended) resumeDraft(); else renderScore();
    core.notify('warning', msg);
    const el = sel && $(sel); if (el) el.focus();
    return false;
  };
  if (!b) return fail(uiText('Il brano di questa indicazione non è più nel testo: la modifica non si può salvare. Scartala, oppure ricollega prima il brano.'));
  if (c._picking) return fail(uiText('Conferma o annulla prima la scelta sul foglio.'), '#hsPickOk');
  if (c.type === 'interpretazione' && c.scope !== 'enfasi' && !String(c.note || '').trim()) return fail(uiText('Scrivi l\'indicazione per la voce'), '.hs-cue-form input[name=note]');
  const k = M.cueAnchorKind(c);
  if (k && !c._anchor) return fail(k === 'point' ? uiText('Scegli prima il punto sul foglio.') : uiText('Scegli prima il testo sul foglio.'), '#hsPickBtn');
  if (k) {
    const a = c._anchor;
    // Una parte rimasta senza parole (testo cancellato) non vale più.
    const gone = k === 'span' && (a.e <= a.s || !/[\p{L}\p{N}]/u.test(S.resolved.text.slice(a.s, a.e)));
    if (a.s < b.s || a.e > b.e || gone) return fail(uiText`Dopo le modifiche del testo ${k === 'point' ? uiText('il punto scelto non è più nel brano ') + b.letter : gone ? uiText('il testo scelto non c’è più') : uiText('il testo scelto non è più nel brano ') + b.letter}: sceglilo di nuovo sul foglio.`, '#hsPickBtn');
  }
  saveCue(b, c, S.project.cues.find(x => x.id === c.id) || null, k);
  return true;
}

// ------------------------------------------------------------------ punto o parte del testo scelti sul foglio
const isWordChar = ch => !!ch && /[\p{L}\p{N}’']/u.test(ch);
/** Parola che contiene una posizione (per l'enfasi senza selezione e per gli appunti). */
export function wordAt(text, at) {
  let s = at, e = at;
  while (s > 0 && isWordChar(text[s - 1])) s--;
  while (e < text.length && isWordChar(text[e])) e++;
  return e > s ? { s, e } : null;
}
/** Un punto a metà di una parola va al confine più vicino (inizio o fine della parola). */
function snapPoint(text, at) {
  if (!(isWordChar(text[at - 1]) && isWordChar(text[at]))) return at;
  const w = wordAt(text, at);
  return at - w.s <= w.e - at ? w.s : w.e;
}
/** Contesto di un punto: «…ultime parole ‸ parole seguenti…». */
export function pointContext(text, at, n = 3) {
  const before = text.slice(Math.max(0, at - 60), at).replace(/\s+/g, ' ').split(' ').filter(Boolean).slice(-n).join(' ');
  const after = text.slice(at, at + 60).replace(/\s+/g, ' ').split(' ').filter(Boolean).slice(0, n).join(' ');
  return { before, after };
}
const pointLabel = (text, at) => { const p = pointContext(text, at); return `«…${p.before} ‸ ${p.after}…»`; };
/** Che cosa verrebbe scelto ora sul foglio per la bozza c (punto o parte). */
function pickTarget(c, b) {
  const kind = M.cueAnchorKind(c);
  const sel = selection();
  const text = S.resolved.text;
  const inside = uiText`${kind === 'point' ? uiText('Fai clic') : uiText('Seleziona il testo')} nel brano ${b.letter}`;
  if (!sel) return { reason: kind === 'point' ? uiText`Fai clic nel testo del brano ${b.letter}, nel punto scelto.` : uiText`Seleziona nel foglio il testo del brano ${b.letter}.` };
  if (kind === 'point') {
    const at = snapPoint(text, sel.s);
    if (at < b.s || at > b.e) return { reason: uiText`Il cursore è fuori dal brano ${b.letter}. ${inside}.` };
    return { s: at, e: at, kind, label: pointLabel(text, at) };
  }
  let r = sel.collapsed ? (c.scope === 'enfasi' ? wordAt(text, sel.s) : null) : M.trimRange(text, sel.s, sel.e);
  if (!r || r.e <= r.s) return { reason: c.scope === 'enfasi' ? uiText('Fai clic in una parola o seleziona l\'espressione da mettere in rilievo.') : uiText`Seleziona nel foglio la parte del brano ${b.letter} a cui si riferisce la nota.` };
  if (r.s < b.s || r.e > b.e) return { reason: uiText`La selezione esce dal brano ${b.letter}. ${inside}.` };
  return { s: r.s, e: r.e, kind, label: `«${excerpt(text.slice(r.s, r.e), 40)}»` };
}
function startPick() {
  const c = S.editingCue;
  if (!c) return;
  c._picking = true;
  renderScore(); drawMargin();
  // Il cursore resta nel foglio: chi scrive può fare clic o selezionare subito.
  if (core.editorEl) core.editorEl.focus({ preventScroll: true });
}
function cancelPick() {
  const c = S.editingCue;
  if (!c || !c._picking) return;
  c._picking = false;
  renderScore(); drawMargin();
  const btn = $('#hsPickBtn'); if (btn) btn.focus({ preventScroll: true });
}
function confirmPick() {
  const c = S.editingCue;
  const b = c && S.resolved.brani.find(x => x.id === c.brano);
  if (!b) return;
  const t = pickTarget(c, b);
  if (t.reason) { core.notify('info', t.reason); return; }
  c._anchor = { s: t.s, e: t.e, kind: t.kind };
  c._picking = false;
  renderScore(); drawMargin();
  const btn = $('#hsPickBtn'); if (btn) btn.focus({ preventScroll: true });
}
/** Aggiorna (senza ridisegnare il pannello) l'anteprima della scelta sul foglio. */
function updatePickUI() {
  const c = S.editingCue, out = $('#hsPickNow'), ok = $('#hsPickOk');
  if (!c || !c._picking || !out) return;
  const b = S.resolved.brani.find(x => x.id === c.brano);
  const t = b ? pickTarget(c, b) : { reason: uiText('Brano non trovato') };
  out.textContent = t.reason || (M.cueAnchorKind(c) === 'point' ? uiText`Punto: ${t.label}` : uiText`Testo: ${t.label}`);
  out.classList.toggle('hs-warn', !!t.reason);
  if (ok) ok.disabled = !!t.reason;
}
// Esc nel foglio mentre si sceglie un punto: si annulla la scelta (nessuna indicazione creata).
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !S.editingCue || !S.editingCue._picking) return;
  if (!(core.editorEl && core.editorEl.contains(e.target)) && !e.target.closest('#hsScore')) return;
  e.preventDefault(); e.stopPropagation();
  cancelPick();
}, true);

/** Descrizione del riferimento nel testo di un'indicazione (salvata o in bozza). */
function anchorDescription(c, a) {
  const text = S.resolved.text;
  if (!a) return '';
  return a.kind === 'point' ? pointLabel(text, a.s) : `«${excerpt(text.slice(a.s, a.e), 40)}»`;
}

/**
 * Scheda di un'indicazione. Lavora su una bozza (S.editingCue) che conserva
 * ogni scelta: se il pannello viene ridisegnato, nulla va perso. Contiene solo
 * intenzioni (Partitura): scostamenti e volumi stanno nel Montaggio.
 */
export function cueForm(b, cue) {
  const c = cue;
  const old = S.project.cues.find(x => x.id === c.id) || null;
  const form = h('li', { class: 'hs-cue-form' });
  const f = h('form', { 'aria-label': uiText`${cue.isNew ? uiText('Nuova indicazione') : uiText('Modifica dell\'indicazione')} del brano ${b.letter}` });
  const field = (label, input, cls = '') => h('label', { class: 'hs-field ' + cls }, h('span', {}, label), input);
  const radios = (name, opts, value, legend) => h('fieldset', { class: 'hs-radios', 'data-name': name }, h('legend', {}, legend),
    ...opts.map(([v, l, hint]) => h('label', { class: 'hs-radio' }, h('input', { type: 'radio', name: 'hs-' + name, value: v, checked: value === v }), h('span', {}, l, hint ? h('small', {}, hint) : null))));
  const radioValue = name => { const r = f.querySelector(`input[name="hs-${name}"]:checked`); return r ? r.value : null; };
  // Tipi per famiglia; «Pausa nel montaggio» solo per le indicazioni dei progetti precedenti.
  const groups = Object.entries(M.CUE_FAMILIES).map(([fam, label]) => h('optgroup', { label }, ...Object.entries(M.CUE_TYPES).filter(([, v]) => v.family === fam).map(([k, v]) => h('option', { value: k, selected: c.type === k }, v.label))));
  if (c.type === 'pausa') groups.push(h('optgroup', { label: uiText('Montaggio (progetti precedenti)') }, h('option', { value: 'pausa', selected: true }, M.CUE_TYPES.pausa.label)));
  const type = h('select', { name: 'type' }, ...groups);
  const note = h('input', { name: 'note', type: 'text', value: c.note || '', maxlength: '160' });
  // Pause e respiri nuovi non hanno descrizione: il segno basta. Quella dei
  // progetti precedenti resta, come nota interpretativa (vedi copione).
  const legacyNote = (c.type === 'respiro' || c.type === 'pausa') && String(c.note || '').trim() !== '';
  const sample = h('select', { name: 'sample' });
  const preview = h('button', { type: 'button', class: 'hs-mini', title: uiText('Ascolta'), 'aria-label': uiText('Ascolta il suono scelto'), html: sicon('play'), onclick: () => sample.value && previewSample(sample.value) });
  const browse = h('button', { type: 'button', class: 'btn btn-secondary btn-sm hs-browse', html: sicon('library') + uiText('<span>Biblioteca…</span>'), onclick: () => openLibrary({ category: type.value === 'ambiente' ? 'ambiente' : 'effetto', onPick: s => { c.sample = s.id; fill(); sample.value = s.id; } }) });
  const duration = h('input', { name: 'duration', type: 'number', min: '0.1', max: '30', step: '0.1', value: c.duration ?? 2 });
  const legacyPos = h('select', { name: 'legacyPos' }, ...['prima', 'dopo'].map(p => h('option', { value: p, selected: c.position === p }, POSITION_LABEL[p])));
  const span = h('input', { name: 'span', type: 'number', min: '1', max: String(Math.max(1, S.resolved.brani.length - b.index)), step: '1', value: c.span ?? 1 });
  const loop = h('input', { name: 'loop', type: 'checkbox', checked: c.loop ?? true });
  const body = h('div', { class: 'hs-form-body' });
  const kind = () => M.cueAnchorKind(c);
  const shape = () => [c.type, c.position, c.scope].join('|');
  let shown = '';
  const fill = () => {
    const t = c.type;
    shown = shape();
    body.innerHTML = '';
    note.placeholder = t === 'interpretazione' ? (c.scope === 'enfasi' ? uiText('Facoltativo, es. «calda, sorridente»') : uiText('Come leggere, es. «lento, quasi sottovoce»')) : t === 'respiro' || t === 'pausa' ? uiText('Facoltativo') : t === 'ambiente' ? uiText('Intenzione, es. «vento in cima alla torre»') : uiText('Intenzione, es. «onde e gabbiani»');
    if (t === 'effetto' || t === 'ambiente') {
      const cat = t === 'effetto' ? 'effetto' : 'ambiente';
      sample.innerHTML = '';
      sample.append(h('option', { value: '' }, uiText('— nessuno: solo l\'intenzione —')));
      // Prima i suoni consigliati per questa funzione, poi gli altri: la categoria è un suggerimento, non un vincolo.
      const opt = s => h('option', { value: s.id, selected: c.sample === s.id }, `${s.title} (${s.duration.toFixed(1)} s)${s.origin === 'tuo' ? uiText(' · tuo') : ''}`);
      const pool = hooks.allSamples().filter(s => !s.hidden || s.id === c.sample);
      const fit = pool.filter(s => s.category === cat), other = pool.filter(s => s.category !== cat);
      for (const s of fit) sample.append(opt(s));
      if (other.length) sample.append(h('optgroup', { label: cat === 'ambiente' ? uiText('Altri suoni (consigliati come effetto o senza categoria)') : uiText('Altri suoni (consigliati come ambiente o senza categoria)') }, ...other.map(opt)));
    }
    if (t === 'respiro' || t === 'pausa') { if (legacyNote) body.append(field(uiText('Nota interpretativa'), note)); }
    else body.append(field(t === 'interpretazione' ? uiText('Indicazione per la voce') : uiText('Descrizione'), note));
    if (t === 'effetto') {
      body.append(radios('position', [['inizio', uiText('All\'inizio del brano')], ['punto', uiText('In un punto del testo')], ['fine', uiText('Alla fine del brano')]], c.position || 'inizio', uiText('Quando')));
      if (c.position === 'punto') body.append(pickRow());
      body.append(h('div', { class: 'hs-field' }, h('span', {}, uiText('Suono')), h('span', { class: 'hs-inline' }, sample, preview), browse));
      const rel = M.cueRelation(c);
      const spaceHint = c.position === 'fine' ? uiText('il brano successivo comincia dopo l\'effetto') : c.position === 'punto' ? uiText('nel copione: chi legge si ferma e lascia sentire il suono') : uiText('la voce comincia dopo l\'effetto');
      body.append(radios('relation', [['accompagna', uiText('Accompagna la voce'), uiText('il suono si sente mentre si legge')], ['spazio', uiText('Lascia spazio al suono'), spaceHint]], rel, uiText('Con la voce')));
    }
    if (t === 'ambiente') {
      body.append(h('div', { class: 'hs-field' }, h('span', {}, uiText('Suono')), h('span', { class: 'hs-inline' }, sample, preview), browse));
      body.append(h('div', { class: 'hs-grid2' }, field(uiText('Per quanti brani'), span, 'hs-half')), h('label', { class: 'hs-check' }, loop, h('span', {}, uiText('Ripeti il suono per coprire la scena'))));
    }
    if (t === 'interpretazione') {
      body.append(radios('scope', Object.entries(M.INTERP_SCOPE).map(([k, l]) => [k, l]), c.scope || 'brano', uiText('Si riferisce a')));
      if (c.scope === 'testo' || c.scope === 'enfasi') body.append(pickRow());
    }
    if (t === 'respiro') {
      body.append(radios('level', Object.entries(M.BREATH).map(([k, v]) => [k, `${v.label} (${v.mark})`, k === 'breve' ? uiText('si riprende fiato') : uiText('un silenzio voluto, più lungo')]), c.level || 'breve', uiText('Che pausa')));
      body.append(pickRow());
      body.append(h('p', { class: 'hs-hint' }, uiText('La pausa la fa chi legge: nel montaggio non si aggiunge silenzio.')));
    }
    if (t === 'pausa') {
      body.append(h('p', { class: 'hs-hint' }, uiText('Pausa di un progetto precedente: un silenzio aggiunto nel montaggio, prima o dopo il brano. Per una pausa di chi legge usa «Pausa e respiro».')));
      body.append(h('div', { class: 'hs-grid2' }, field(uiText('Posizione'), legacyPos, 'hs-half'), field(uiText('Durata (s)'), duration, 'hs-half')));
    }
    if (old && ((+old.offset || 0) !== 0 || (old.gain != null && +old.gain !== 1))) body.append(h('p', { class: 'hs-hint', id: 'hsLegacyMix' }, uiText`Scostamento e volume (${[(+old.offset || 0) ? `${old.offset > 0 ? '+' : ''}${String(old.offset).replace('.', uiText(','))} s` : '', old.gain != null && +old.gain !== 1 ? uiText`volume ${Math.round(old.gain * 100)}%` : ''].filter(Boolean).join(', ')}) restano come prima: si regolano nel Montaggio.`));
  };
  // Riga del punto o della parte del testo: scelta sul foglio, mostrata, confermata.
  function pickRow() {
    const k = kind();
    const what = k === 'point' ? uiText('il punto') : c.scope === 'enfasi' ? uiText('la parola') : uiText('la parte del testo');
    if (c._picking) {
      return h('div', { class: 'hs-pick active', role: 'group', 'aria-label': uiText`Scelta di ${what} sul foglio` },
        h('p', { class: 'hs-pick-help' }, k === 'point' ? uiText`Fai clic nel foglio, nel testo del brano ${b.letter}, dove va ${c.type === 'respiro' ? uiText('la pausa') : uiText("l'effetto")}. Poi «Conferma».` : c.scope === 'enfasi' ? uiText`Fai clic nella parola (o seleziona l'espressione) da mettere in rilievo. Poi «Conferma».` : uiText`Seleziona nel foglio la parte del brano ${b.letter}. Poi «Conferma».`),
        h('p', { class: 'hs-pick-now', id: 'hsPickNow', 'aria-live': 'polite' }),
        h('div', { class: 'hs-row' },
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsPickOk', onmousedown: e => e.preventDefault(), onclick: confirmPick }, uiText('Conferma')),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsPickCancel', onmousedown: e => e.preventDefault(), onclick: cancelPick }, uiText('Annulla la scelta'))));
    }
    const a = c._anchor;
    return h('div', { class: 'hs-pick' + (a ? '' : ' hs-pick-missing') },
      h('p', { class: 'hs-pick-now', id: 'hsPickNow' }, a ? `${k === 'point' ? uiText('Punto') : uiText('Testo')}: ${anchorDescription(c, a)}` : c.anchorLost && !c.isNew ? uiText('⚠ Non ritrovato dopo una modifica del testo fatta altrove: scegli di nuovo sul foglio.') : uiText('Ancora da scegliere sul foglio.')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsPickBtn', onmousedown: e => e.preventDefault(), onclick: startPick }, a ? (k === 'point' ? uiText('Cambia il punto') : uiText('Cambia il testo')) : (k === 'point' ? uiText('Scegli il punto sul foglio') : c.scope === 'enfasi' ? uiText('Scegli la parola sul foglio') : uiText('Scegli il testo sul foglio'))));
  }
  // Ogni modifica entra subito nella bozza; i cambi di tipo, posizione e riferimento ridisegnano il modulo.
  const read = () => {
    c.note = (c.type === 'respiro' || c.type === 'pausa') && !legacyNote ? '' : note.value;
    if (c.type === 'effetto' || c.type === 'ambiente') c.sample = sample.value;
    c.span = +span.value || 1; c.loop = loop.checked; c.duration = +duration.value || 0;
    if (c.type === 'pausa') c.position = legacyPos.value;
    for (const n of ['position', 'relation', 'scope', 'level']) { const v = radioValue(n); if (v) c[n] = v; }
  };
  f.addEventListener('input', read);
  f.addEventListener('change', e => {
    if (e.target === type) {
      c.type = type.value; c.sample = ''; c.position = M.CUE_TYPES[c.type].positions[0] || 'inizio';
      if (c.type === 'interpretazione' && !c.scope) c.scope = 'brano';
      if (c.type === 'respiro' && !c.level) c.level = 'breve';
    } else read();
    if (shape() !== shown) {
      // Il riferimento nel testo vale solo se il nuovo tipo ne richiede uno dello stesso genere.
      if (c._anchor && c._anchor.kind !== kind()) c._anchor = null;
      if (!kind()) c._picking = false;
      fill(); drawMargin();
      const first = f.querySelector(`[name="${e.target.name}"]:checked`) || e.target; if (first && first.focus) first.focus({ preventScroll: true });
    }
  });
  f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (c._picking) { cancelPick(); return; } S.editingCue = null; S.formGuard = null; renderScore(); drawMargin(); } });
  const children = [];
  if (S.formGuard) children.push(h('div', { class: 'hs-form-guard', id: 'hsFormGuard', role: 'alert' },
    h('p', {}, uiText('Questa indicazione ha modifiche non salvate.')),
    h('div', { class: 'hs-row' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => { const go = S.formGuard; S.formGuard = null; read(); if (commitDraft()) go(); } }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { const go = S.formGuard; S.formGuard = null; S.editingCue = null; go(); } }, uiText('Scarta')),
      h('button', { class: 'hsw-linklike', type: 'button', onclick: () => { S.formGuard = null; renderScore(); } }, uiText('Continua a modificare')))));
  children.push(h('p', { class: 'hs-form-title' }, cue.isNew ? uiText`Nuova indicazione · brano ${b.letter}` : uiText`Modifica · brano ${b.letter}`),
    field(uiText('Tipo'), type), body,
    h('div', { class: 'hs-row' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { S.editingCue = null; S.formGuard = null; renderScore(); drawMargin(); } }, uiText('Annulla')),
      !cue.isNew ? h('button', { class: 'hsw-linklike hs-merge hs-danger-link', type: 'button', onclick: () => removeCue(c.id) }, uiText('Elimina l\'indicazione')) : null));
  f.append(...children);
  f.addEventListener('submit', e => {
    e.preventDefault();
    read();
    commitDraft();
  });
  form.append(f);
  fill();
  // Il fuoco va alla descrizione solo all'apertura del modulo (non a ogni ridisegno).
  if (!S.formGuard && !c._focused) { c._focused = true; setTimeout(() => note.focus({ preventScroll: true }), 0); }
  if (c._picking) setTimeout(updatePickUI, 0);
  return form;
}

/**
 * Salva la bozza: indicazione e (se serve) ancoraggio nel testo, in una sola
 * operazione annullabile. Le grandezze di montaggio delle indicazioni dei
 * progetti precedenti (scostamento, volume, «la voce attende») si conservano.
 */
function saveCue(b, c, old, k) {
  const t = c.type;
  const out = { id: c.id, brano: b.id, type: t, note: (c.note || '').trim() };
  if (old) for (const key of ['offset', 'gain', 'fade', 'anchorLost']) if (old[key] != null && old.type === t) out[key] = old[key];
  if (M.CUE_TYPES[t].sound) out.sample = c.sample || '';
  if (t === 'effetto') {
    out.position = c.position || 'inizio';
    const rel = c.relation || M.cueRelation(c);
    // Una vecchia «la voce attende» non toccata resta com'era (stessa composizione).
    if (old && old.type === 'effetto' && !old.relation && old.wait != null && rel === M.cueRelation(old) && out.position === old.position) out.wait = old.wait;
    else out.relation = rel;
  }
  if (t === 'ambiente') Object.assign(out, { position: 'inizio', span: Math.max(1, Math.round(+c.span || 1)), loop: c.loop ?? true });
  if (t === 'interpretazione') out.scope = c.scope || 'brano';
  if (t === 'respiro') { out.level = c.level || 'breve'; out.position = 'punto'; }
  if (t === 'pausa') Object.assign(out, { position: c.position === 'prima' ? 'prima' : 'dopo', duration: Math.max(0.1, +c.duration || 1) });
  if (k) delete out.anchorLost;
  const anchor = k ? { s: c._anchor.s, e: c._anchor.e, kind: k } : null;
  const prevCue = S.project.cues.find(x => x.id === out.id) || null;
  const clip = 'c-' + out.id, soundOf = x => x.sample || ''; // «nessun suono»: vuoto dal modulo, assente dal Montaggio
  const sameSound = prevCue && soundOf(prevCue) === soundOf(out);
  // Se cambia il suono, il tipo o la posizione, il vecchio taglio (o la sincronizzazione) non ha più senso: ognuna delle
  // due versioni ha il suo montaggio, anche se la prima non ne aveva ancora (quello dato alla seconda resterebbe alla prima).
  const dropEdit = prevCue && (!sameSound || prevCue.type !== out.type || (prevCue.position || 'inizio') !== (out.position || 'inizio'));
  // Una modifica che non cambia il suono non lo riguarda: Annulla e Ripeti lasciano quello di adesso, anche scelto o tolto dopo nel Montaggio.
  const keepSound = sameSound && M.CUE_TYPES[t].sound && (M.CUE_TYPES[prevCue.type] || {}).sound;
  const verb = prevCue ? uiText('modificata') : uiText('aggiunta');
  const label = anchor && !out.note ? `${cue0(out)} ${verb}: ${anchor.kind === 'point' ? pointLabel(S.resolved.text, anchor.s) : `«${excerpt(S.resolved.text.slice(anchor.s, anchor.e), 40)}»`}.` : `${cue0(out)} ${verb}: «${cueSummary(out).title}».`;
  S.editingCue = null; S.formGuard = null; // la domanda in attesa era su ciò che ora è salvato
  operate(label, [out.id], () => {
    let aside; // le modifiche di montaggio della versione che ora non c'è
    /** Mette una versione al posto dell'altra, partendo da ciò che c'è adesso; senza versione, toglie l'indicazione aggiunta. */
    const put = next => {
      const cues = S.project.cues, j = cues.findIndex(x => x.id === out.id), now = cues[j];
      if (keepSound && now && soundOf(now) !== soundOf(next)) next.sample = soundOf(now);
      cues.splice(now ? j : cues.length, 1, ...(next ? [next] : []));
      if (!dropEdit) return;
      const edit = S.project.edits[clip];
      if (aside) S.project.edits[clip] = aside; else delete S.project.edits[clip];
      aside = edit;
    };
    put(out);
    if (anchor) setAnchor(out.id, anchor.s, anchor.e, anchor.kind); else delete S.project.anchors[out.id];
    return { undo: () => put(prevCue), redo: () => put(out) };
  }, { focus: b.id });
  renderScore(); drawMargin();
  const btn = document.querySelector(`.hs-cue[data-cue="${out.id}"] button[title=Modifica]`);
  if (btn) btn.focus({ preventScroll: true });
}
const cue0 = c => (c.type === 'respiro' ? uiText('Pausa') : c.type === 'interpretazione' && c.scope === 'enfasi' ? uiText('Enfasi') : uiText('Indicazione'));

/** Elimina un'indicazione: tocca solo il progetto, mai il testo né i brani. */
export function removeCue(id) {
  const c = S.project.cues.find(x => x.id === id);
  if (!c) return;
  const i = S.project.cues.indexOf(c);
  operate(uiText`Indicazione «${cueSummary(c).title}» eliminata.`, [id], () => {
    let edit; // si prende ogni volta che l'indicazione se ne va: dopo un Annulla può essere cambiato
    const apply = () => {
      edit = S.project.edits['c-' + id];
      S.project.cues = S.project.cues.filter(x => x.id !== id);
      delete S.project.anchors[id]; // il punto nel testo va con lei (torna se si annulla)
      delete S.project.edits['c-' + id]; // l'eventuale montaggio di quella clip va con lei
      if (S.editingCue && S.editingCue.id === id) S.editingCue = null;
    };
    apply();
    return {
      undo: () => { if (!S.project.cues.some(x => x.id === id)) S.project.cues.splice(Math.min(i, S.project.cues.length), 0, c); if (edit) S.project.edits['c-' + id] = edit; },
      redo: apply
    };
  });
}

// ------------------------------------------------------------------ margine del foglio
export function clearMargin() { document.querySelectorAll('.hs-margin').forEach(e => e.remove()); removeTip(); }
/** Evidenzia sul foglio il testo che diventerebbe il nuovo brano. */
function showTarget(on) {
  document.querySelectorAll('.hs-mhl').forEach(e => e.classList.toggle('visible', on));
}
/**
 * Margine del foglio:
 *   - per ogni brano un elemento (lettera, numero e distribuzione delle
 *     indicazioni) e una barra lunga esattamente quanto il brano;
 *   - se un brano comincia o finisce a metà di una riga, un segno nel testo
 *     indica il confine (┌ all'inizio, ┘ alla fine);
 *   - il brano scelto ha il testo leggermente evidenziato;
 *   - il testo libero fra i brani ha un tratto sottile, discreto;
 *   - «+ Brano» accanto al paragrafo del cursore (o alla selezione): passando
 *     sul pulsante si evidenzia esattamente il testo che diventerà brano.
 * Gli elementi non si sovrappongono: se due sono troppo vicini, il secondo
 * scende e una linea lo collega al suo testo.
 */
export function drawMargin() {
  clearMargin();
  const root = core.editorEl;
  // Il margine fa parte della Partitura: con il pannello chiuso il foglio resta pulito.
  if (!S.project || S.view !== 'scrittura' || !root || !document.body.classList.contains('hs-score-panel')) return;
  if (!ready()) return; // il testo è già quello nuovo, i brani sono ancora quelli di prima
  const page = root.closest('.paper-page');
  if (!page) return;
  const model = textModel();
  // Il margine si disegna sul testo attuale (anche se la risoluzione è di qualche istante fa).
  if (model.text !== S.resolved.text) resolve();
  // Scheda Appunti: sul foglio solo gli appunti (i segni della Partitura tornano con la sua scheda).
  if (S.asideTab === 'appunti') { hooks.drawNotes(page, model); return; }
  const layer = h('div', { class: 'hs-margin hs-margin-interactive', role: 'group', 'aria-label': uiText('Brani e indicazioni di regia') });
  // I clic sul margine non devono portare il fuoco nel foglio (lo farebbe il core) né togliere la selezione.
  layer.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
  const pr = page.getBoundingClientRect();
  const rectsOf = (s, e) => {
    const r = AN.domRange(model, s, e);
    if (!r) return [];
    const list = [...r.getClientRects()].filter(x => x.width > 0.5 || x.height > 0.5);
    if (list.length) return list;
    const b = r.getBoundingClientRect();
    if (b.height) return [b];
    // Punto o riga vuota: il blocco della riga.
    const p = AN.offsetToPoint(model, s);
    const el = p && (p.node.nodeType === 1 ? p.node : p.node.parentElement);
    return el ? [el.getBoundingClientRect()] : [];
  };
  const box = list => ({ top: Math.min(...list.map(r => r.top)) - pr.top, bottom: Math.max(...list.map(r => r.bottom)) - pr.top });
  const GROUP_H = 26, GAP = 4;
  const items = [];
  const text = model.text;
  const lineStart = at => text.lastIndexOf('\n', at - 1) + 1;
  const lineEnd = at => { const i = text.indexOf('\n', at); return i < 0 ? text.length : i; };
  for (const b of S.resolved.brani) {
    const rects = rectsOf(b.s, b.e);
    if (!rects.length) continue;
    items.push({ kind: 'brano', b, ...box(rects) });
    if (S.scoreFocus === b.id && !b.empty && !(S.splitting && S.splitting.brano === b.id)) for (const r of rects) layer.append(h('div', { class: 'hs-mrange', style: `top:${r.top - pr.top}px;left:${r.left - pr.left}px;width:${r.width}px;height:${r.height}px`, 'aria-hidden': 'true' }));
    // Confini a metà riga.
    if (!b.empty && M.normText(text.slice(lineStart(b.s), b.s))) {
      const r = rectsOf(b.s, Math.min(b.e, b.s + 1))[0];
      if (r) layer.append(h('div', { class: 'hs-mtick hs-mtick-start', 'data-brano': b.id, style: `top:${r.top - pr.top}px;left:${r.left - pr.left - 3}px;height:${r.height}px`, title: uiText`Inizio del brano ${b.letter}`, 'aria-hidden': 'true' }));
    }
    if (!b.empty && M.normText(text.slice(b.e, lineEnd(b.e)))) {
      const list = rectsOf(Math.max(b.s, b.e - 1), b.e), r = list[list.length - 1];
      if (r) layer.append(h('div', { class: 'hs-mtick hs-mtick-end', 'data-brano': b.id, style: `top:${r.top - pr.top}px;left:${r.right - pr.left - 4}px;height:${r.height}px`, title: uiText`Fine del brano ${b.letter}`, 'aria-hidden': 'true' }));
    }
  }
  // Testo libero (solo se ci sono brani: altrimenti tutto il testo è libero).
  if (S.resolved.brani.length) {
    for (const f of S.resolved.free) {
      const rects = rectsOf(f.s, f.e);
      if (!rects.length) continue;
      const bx = box(rects);
      layer.append(h('div', { class: 'hs-mfree', style: `top:${bx.top}px;height:${Math.max(10, bx.bottom - bx.top)}px`, title: uiText('Testo libero: non fa parte di nessun brano'), 'aria-hidden': 'true' }));
    }
  }
  const t = S.splitting ? { reason: 'divisione' } : startTarget();
  // Forbici accanto alla riga del cursore, in un brano: la stessa divisione del menu, con il cursore come punto proposto.
  const cut = S.splitting ? null : cutHere();
  const cutRect = cut && pointRect(model, cut.at, rectsOf);
  if (S.splitting) drawSplit(page, model, pr, rectsOf);
  const groupBoxes = []; // etichette larghe dei brani (con indicazioni): le forbici non ci vanno sotto
  if (!t.reason) {
    const rects = rectsOf(t.s, t.e);
    if (rects.length) {
      for (const r of rects) layer.append(h('div', { class: 'hs-mhl', style: `top:${r.top - pr.top - 1}px;left:${r.left - pr.left - 1}px;width:${r.width + 2}px;height:${r.height + 2}px`, 'aria-hidden': 'true' }));
      items.push({ kind: 'start', t, ...box(rects) });
    }
  }
  // Segni delle indicazioni: in uno strato sopra il testo (cliccabili solo i segni).
  const marks = h('div', { class: 'hs-margin hs-margin-interactive hs-mmarks', role: 'group', 'aria-label': uiText('Indicazioni nel testo') });
  marks.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
  drawCueMarks(marks, model, pr, rectsOf);
  if (marks.childNodes.length) page.append(marks);
  items.sort((a, b) => a.top - b.top);
  // Due brani sulla stessa riga: le barre si affiancano invece di fondersi.
  let barBottom = -Infinity, alt = false;
  for (const it of items) if (it.kind === 'brano') { alt = it.top < barBottom - 2 ? !alt : false; it.alt = alt; barBottom = Math.max(barBottom, it.bottom); }
  let prevBottom = -Infinity;
  for (const it of items) {
    const y = Math.max(it.top, prevBottom + GAP);
    prevBottom = y + GROUP_H;
    if (y > it.top + 1) layer.append(h('div', { class: 'hs-mlink', style: `top:${it.top + 6}px;height:${y - it.top}px`, 'aria-hidden': 'true' }));
    if (it.kind === 'start') {
      const what = it.t.kind === 'selezione' ? uiText('dalla selezione') : it.t.kind === 'parte' ? uiText('dalla parte libera del paragrafo') : uiText('da questo paragrafo');
      layer.append(h('button', { type: 'button', class: 'hs-mstart' + (it.t.kind === 'selezione' ? ' hs-msel' : ''), id: 'hsMarkMargin', style: `top:${y}px`,
        title: uiText`Nuovo brano ${what}: «${excerpt(it.t.text, 40)}»`, 'aria-label': uiText`Nuovo brano ${what}`, 'data-kind': it.t.kind,
        onmouseenter: () => showTarget(true), onmouseleave: () => showTarget(false), onfocus: () => showTarget(true), onblur: () => showTarget(false),
        onclick: markHere, html: icon('plus') + uiText('<span>Brano</span>') }));
      continue;
    }
    const b = it.b;
    const cues = S.project.cues.filter(c => c.brano === b.id);
    const take = M.selectedTake(S.project, b.id);
    const stale = take && take.textHash !== b.hash;
    const focus = S.scoreFocus === b.id, here = S.caretBrano === b.id;
    layer.append(h('div', { class: 'hs-mbar' + (it.alt ? ' hs-mbar-alt' : '') + (stale ? ' hs-stale' : '') + (here || focus ? ' selected' : '') + (b.empty ? ' hs-empty' : ''), 'data-brano': b.id, style: `top:${it.top}px;height:${Math.max(b.empty ? 12 : 8, it.bottom - it.top)}px`, 'aria-hidden': 'true' }));
    const counts = Object.keys(M.CUE_TYPES).map(t => [t, cues.filter(c => c.type === t).length]).filter(([, n]) => n);
    const desc = cues.length ? counts.map(([t, n]) => `${n} ${M.CUE_TYPES[t].label.toLowerCase()}`).join(', ') : uiText('nessuna indicazione');
    layer.append(h('button', {
      type: 'button', class: 'hs-mgroup' + (focus ? ' selected' : '') + (here ? ' current' : '') + (stale ? ' hs-stale' : '') + (b.empty ? ' hs-empty' : ''), style: `top:${y}px`, 'data-brano': b.id,
      'aria-pressed': String(focus), 'aria-label': uiText`Brano ${b.letter}: ${desc}${b.empty ? uiText(', senza testo') : ''}`, title: uiText`Brano ${b.letter} — ${desc}${stale ? uiText(' — testo cambiato dopo la registrazione') : ''}${b.empty ? uiText(' — senza testo') : ''} (tasto destro: operazioni sul brano)`,
      onclick: () => selectBrano(b.id),
      oncontextmenu: e => { e.preventDefault(); openBranoMenu(e.currentTarget, b); },
      onkeydown: e => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); openBranoMenu(e.currentTarget, b); } }
    },
      h('span', { class: 'hs-mg-letter' }, b.letter),
      cues.length ? h('span', { class: 'hs-mg-dist', 'aria-hidden': 'true' }, ...counts.map(([t, n]) => h('i', { style: `background:${CUE_COLOR[t]};flex:${n}` }))) : null,
      cues.length ? h('span', { class: 'hs-mg-count' }, String(cues.length)) : null));
    if (cues.length) groupBoxes.push({ top: y, bottom: y + GROUP_H });
  }
  if (cutRect) {
    // Solo il simbolo, nello spazio fra la barra del brano e il testo, all'altezza della riga del cursore:
    // non copre parole né riceve i clic del testo. Se l'etichetta del brano occupa quel posto, subito sotto.
    let top = cutRect.top - pr.top + (cutRect.bottom - cutRect.top - 20) / 2;
    for (const g of groupBoxes) if (top < g.bottom && g.top < top + 20) top = g.bottom + 2;
    layer.append(h('button', { type: 'button', class: 'hs-mcut', id: 'hsCutMargin', style: `left:${gutterX(root, pr)}px;top:${top}px`,
      title: uiText`Dividi il brano ${cut.b.letter}: il punto proposto è il cursore, potrai cambiarlo prima di confermare`, 'aria-label': uiText('Dividi il brano'),
      onclick: () => startSplit(cut.b), html: icon('scissors') }));
  }
  page.append(layer);
}
export const redrawMargin = debounce(drawMargin, 120);

/** Rettangoli (righe) di un intervallo del testo sul foglio. */
export function rangeRects(model, s, e) {
  const r = AN.domRange(model, s, e);
  if (!r) return [];
  const list = [...r.getClientRects()].filter(x => x.width > 0.5 || x.height > 0.5);
  if (list.length) return list;
  const b = r.getBoundingClientRect();
  if (b.height) return [b];
  const p = AN.offsetToPoint(model, s);
  const el = p && (p.node.nodeType === 1 ? p.node : p.node.parentElement);
  return el ? [el.getBoundingClientRect()] : [];
}
/** Posizione delle forbici nel margine: 20 px che finiscono 3 px prima del testo. */
const gutterX = (root, pr) => root.getBoundingClientRect().left - pr.left - 23;
/** Il cursore (senza selezione) è in un brano, in un punto in cui si può dividere? */
function cutHere() {
  if (S.editingCue && S.editingCue._picking) return null;
  const sel = selection();
  if (!sel || !sel.collapsed) return null;
  const text = S.resolved.text, at = snapPoint(text, sel.s);
  const b = S.resolved.brani.find(x => x.s < at && at < x.e);
  return b && M.splitParts(text, b, at) ? { b, at } : null;
}
/**
 * Anteprima della divisione sul foglio, in uno strato sopra il testo:
 *   segno ambra nel punto esatto (con le forbici);
 *   le due porzioni riconoscibili (quella che resta, quella nuova tratteggiata);
 *   inizi di frase del brano come piccoli segni discreti (un clic porta lì il punto).
 */
function drawSplit(page, model, pr, rectsOf) {
  const t = splitTarget();
  if (!t.b) return;
  const layer = h('div', { class: 'hs-margin hs-margin-interactive hs-msplit-layer', role: 'group', 'aria-label': uiText`Divisione del brano ${t.b.letter}` });
  layer.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
  const text = model.text;
  if (!t.reason) {
    for (const r of rectsOf(t.left.s, t.left.e)) layer.append(h('div', { class: 'hs-msplit-a', style: `top:${r.top - pr.top}px;left:${r.left - pr.left}px;width:${r.width}px;height:${r.height}px`, 'aria-hidden': 'true' }));
    for (const r of rectsOf(t.right.s, t.right.e)) layer.append(h('div', { class: 'hs-msplit-b', style: `top:${r.top - pr.top}px;left:${r.left - pr.left}px;width:${r.width}px;height:${r.height}px`, 'aria-hidden': 'true' }));
  } else {
    for (const r of rectsOf(t.b.s, t.b.e)) layer.append(h('div', { class: 'hs-msplit-a', style: `top:${r.top - pr.top}px;left:${r.left - pr.left}px;width:${r.width}px;height:${r.height}px`, 'aria-hidden': 'true' }));
  }
  for (const p of t.sugg) {
    if (!t.reason && (p === t.at || p === t.right.s)) continue;
    const r = pointRect(model, p, rectsOf);
    if (!r) continue;
    const band = bandBelow(model, p, r);
    layer.append(h('button', { type: 'button', class: 'hs-msugg', 'data-at': String(p), style: `left:${r.x - pr.left - 4}px;top:${band.top - pr.top}px;height:${band.h}px`,
      title: uiText`Inizio di frase: dividi prima di «${excerpt(text.slice(p, p + 30), 24)}»`, 'aria-label': uiText`Sposta il punto prima di «${excerpt(text.slice(p, p + 30), 24)}»`, onclick: () => placeCaret(p) }));
  }
  if (!t.reason) {
    const r = pointRect(model, t.at, rectsOf);
    if (r) {
      const x = r.x - pr.left, top = r.top - pr.top;
      layer.append(h('span', { class: 'hs-msplit', id: 'hsSplitMark', style: `left:${x - 1}px;top:${top - 3}px;height:${r.bottom - r.top + 6}px`, 'aria-hidden': 'true' }));
      // Le forbici nel margine, all'altezza della riga del punto (sopra il segno coprirebbero il testo).
      layer.append(h('span', { class: 'hs-msplit-icon', style: `left:${gutterX(core.editorEl, pr)}px;top:${top + (r.bottom - r.top - 20) / 2}px`, 'aria-hidden': 'true', html: icon('scissors') }));
    }
  }
  page.append(layer);
}
/** Rettangolo di un punto del testo: bordo sinistro del carattere che segue (o destro di quello che precede). */
function pointRect(model, at, rectsOf) {
  const text = model.text;
  if (at < text.length && text[at] !== '\n') { const r = rectsOf(at, at + 1)[0]; if (r) return { x: r.left, top: r.top, bottom: r.bottom }; }
  if (at > 0 && text[at - 1] !== '\n') { const l = rectsOf(at - 1, at); const r = l[l.length - 1]; if (r) return { x: r.right, top: r.top, bottom: r.bottom }; }
  const r = rectsOf(at, at)[0];
  return r ? { x: r.left, top: r.top, bottom: r.bottom } : null;
}
/**
 * Indicazioni ancorate sul foglio (solo con la Partitura aperta, in uno
 * strato sovrapposto: il testo, l'interlinea e l'impaginazione non cambiano).
 * Nulla sta sopra le parole: ogni indicazione ha un piccolo segno ALLA BASE
 * della riga, nello spazio fra una riga e la successiva, esattamente sotto il
 * punto (o all'inizio della parte):
 *   effetto in un punto   triangolo ambra;
 *   respiro / pausa       «/» o «//» piccoli, viola;
 *   nota su una parte     triangolo viola all'inizio e sottolineatura punteggiata;
 *   enfasi                triangolo viola e sottolineatura spessa.
 * Il simbolo completo e la descrizione compaiono al passaggio del mouse o al
 * focus, fuori dal testo (a destra del foglio); l'indicazione nel pannello si
 * evidenzia. Un clic (o Invio) apre l'indicazione. Bozza e anteprima della
 * scelta sul foglio si distinguono.
 */
const MARK_W = 10;
/** Fascia libera sotto una riga di testo (fra il suo contenuto e quello della riga seguente). */
function bandBelow(model, at, r) {
  const p = AN.offsetToPoint(model, at);
  const el = p && (p.node.nodeType === 1 ? p.node : p.node.parentElement);
  const cs = el ? getComputedStyle(el) : null;
  let lh = cs ? parseFloat(cs.lineHeight) : NaN;
  if (!Number.isFinite(lh) && cs) lh = parseFloat(cs.fontSize) * 1.2;
  const gap = Math.max(0, (lh || 0) - (r.bottom - r.top));
  const hgt = Math.max(3, Math.min(6, gap - 1));
  // Interlinea molto stretta: il segno entra appena nella parte bassa della riga.
  return { top: gap - 1 >= 3 ? r.bottom + Math.min(1, (gap - hgt) / 2) : r.bottom - 3 + Math.max(0, gap - 1), h: hgt };
}
function drawCueMarks(layer, model, pr, rectsOf) {
  const ed = S.editingCue;
  const list = S.resolved.marks.filter(m => !(ed && m.cue.id === ed.id)).map(m => ({ ...m, state: m.outside ? 'warn' : '' }));
  if (ed && ed._anchor && !ed._picking) list.push({ cue: ed, s: ed._anchor.s, e: ed._anchor.e, kind: ed._anchor.kind, state: 'draft' });
  if (ed && ed._picking) {
    const b = S.resolved.brani.find(x => x.id === ed.brano);
    const t = b ? pickTarget(ed, b) : { reason: true };
    if (!t.reason) list.push({ cue: ed, s: t.s, e: t.e, kind: t.kind, state: 'pick' });
  }
  const n = model.text.length;
  const placed = []; // segni già disposti: due segni vicini sulla stessa riga si affiancano
  for (const m of list) {
    const c = m.cue, s = Math.max(0, Math.min(n, m.s)), e = Math.max(s, Math.min(n, m.e));
    const sum = cueSummary(c);
    const cls = (m.state ? ' hs-m-' + m.state : '');
    const emph = c.scope === 'enfasi';
    const T = M.CUE_TYPES[c.type] || { label: uiText('Indicazione') };
    const label = m.state === 'pick' ? uiText('Anteprima: conferma nel pannello') : `${emph ? uiText('Enfasi') : T.label}: ${sum.title}${m.state === 'warn' ? uiText(' — fuori dal suo brano: da riposizionare') : ''}`;
    const open = m.state ? null : () => { const b = S.resolved.brani.find(x => x.id === c.brano); if (b) editCue(b, S.project.cues.find(x => x.id === c.id) || c); };
    let r0;
    if (m.kind === 'point') r0 = pointRect(model, s, rectsOf);
    else {
      const rects = rectsOf(s, e);
      // Sottolineature: sotto le parole, come prima.
      rects.forEach(r => layer.append(h('span', { class: (emph ? 'hs-memph' : 'hs-mspan') + cls, 'data-cue': c.id, style: `left:${r.left - pr.left}px;top:${r.bottom - pr.top - (emph ? 3 : 2)}px;width:${r.width}px`, 'aria-hidden': 'true' })));
      r0 = rects[0] && { x: rects[0].left, top: rects[0].top, bottom: rects[0].bottom };
    }
    if (!r0) continue;
    const band = bandBelow(model, s, r0);
    let x = r0.x - pr.left;
    const y = band.top - pr.top;
    for (const q of placed) if (Math.abs(q.y - y) < 2 && Math.abs(q.x - x) < MARK_W) x = q.x + MARK_W;
    placed.push({ x, y });
    const kind = c.type === 'respiro' ? 'respiro' : c.type === 'effetto' ? 'effetto' : emph ? 'enfasi' : 'nota';
    const mark = c.type === 'respiro' ? (M.BREATH[c.level] || M.BREATH.breve).mark : '';
    const el = h(open ? 'button' : 'span', {
      type: open ? 'button' : null, class: `hs-mmark hs-mmark-${kind}` + (mark.length > 1 ? ' hs-mmark-long' : '') + cls, 'data-cue': c.id,
      style: `left:${x - MARK_W / 2}px;top:${y}px;height:${band.h}px`, 'aria-label': label, tabindex: open ? null : '-1',
      onclick: open
    }, mark ? h('span', { class: 'hs-mmark-glyph', 'data-mark': mark }, ...[...mark].map(() => h('i', { 'aria-hidden': 'true' }))) : null);
    const show = () => showTip(el, c, label, kind, mark);
    el.addEventListener('mouseenter', show); el.addEventListener('focus', show);
    el.addEventListener('mouseleave', hideTip); el.addEventListener('blur', hideTip);
    layer.append(el);
  }
  // Ridisegno durante il passaggio del mouse o con il fuoco su un segno: il dettaglio resta.
  if (tipCue) {
    const again = [...layer.querySelectorAll('.hs-mmark')].find(x => x.dataset.cue === tipCue);
    if (again) setTimeout(() => { if (again.isConnected && (again.matches(':hover') || document.activeElement === again)) again.dispatchEvent(new Event('mouseenter')); else hideTip(); }, 0);
    else hideTip();
  }
}
let tipCue = null;
/** Dettaglio di un segno (simbolo completo e descrizione), a destra del foglio: mai sopra il testo. */
function showTip(el, c, label, kind, mark) {
  hideTip();
  tipCue = c.id;
  const ed = core.editorEl;
  if (!ed) return;
  const e = ed.getBoundingClientRect(), m = el.getBoundingClientRect();
  // A destra del testo; se serve passa sopra il pannello (che non è testo) fino al bordo della finestra.
  let left = e.right + 8, width = Math.min(230, innerWidth - 8 - left);
  if (width < 120) { width = Math.min(230, Math.max(120, e.left - 14)); left = Math.max(4, e.left - 8 - width); }
  const sicn = kind === 'respiro' ? `<b class="hs-breath-mark">${mark}</b>` : sicon(kind === 'effetto' ? 'effetto' : 'interpretazione');
  const tip = h('div', { class: `hs-mtip hs-mtip-${kind}`, role: 'tooltip', style: `left:${left}px;top:${Math.max(4, m.top - 18)}px;width:${width}px` },
    h('span', { class: 'hs-mtip-icon', 'aria-hidden': 'true', html: sicn }),
    h('span', { class: 'hs-mtip-txt' }, label));
  document.body.append(tip);
  for (const row of document.querySelectorAll(`.hs-cue[data-cue="${CSS.escape(c.id)}"]`)) row.classList.add('hs-cue-hot');
}
function removeTip() { document.querySelectorAll('.hs-mtip').forEach(t => t.remove()); }
function hideTip() {
  tipCue = null;
  removeTip();
  document.querySelectorAll('.hs-cue-hot').forEach(r => r.classList.remove('hs-cue-hot'));
}
window.addEventListener('scroll', hideTip, true);

export { resolve };
