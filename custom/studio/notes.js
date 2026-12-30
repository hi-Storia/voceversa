import { uiText } from './i18n.js';
// Hi-Storia Studio — Appunti (scheda del pannello di Scrittura).
//
// La Partitura progetta l'interpretazione della voce e la regia sonora; gli
// Appunti servono a capire il testo e a prepararne la lettura: dubbi,
// verifiche, termini, pronuncia, fonti consultate. Per questo:
//   - un appunto appartiene al documento, non a un brano: si crea anche sul
//     testo libero e prima di qualsiasi Partitura, e un appunto che
//     attraversa due brani resta uno solo;
//   - il riferimento al testo è un intervallo come quelli dei brani
//     (project.anchors[id], kind 'note'): segue la scrittura, l'annulla e
//     ripeti, la riapertura del documento; se non si ritrova con certezza,
//     l'appunto resta, da riposizionare o eliminare a mano;
//   - nessun campo è obbligatorio e lo stato (appunto, da verificare,
//     verificato) lo sceglie chi scrive: una risposta o una fonte non
//     rendono «verificato» un appunto, e la domanda iniziale resta;
//   - nulla entra nel testo o nelle sue esportazioni. In Registrazione gli
//     appunti del brano stanno in «Prima di leggere»; nel copione compaiono
//     solo i promemoria brevi che l'autore ha scritto per la lettura.
// La modifica usa lo stesso meccanismo della Partitura: un solo modulo, che
// navigando altrove si sospende (mai perso) e prima delle operazioni
// incompatibili chiede di salvare o scartare; ogni operazione si annulla dal
// pannello o con Ctrl+Z nel foglio, nella stessa cronologia della Partitura.

import { S, $, h, core, icon, M, resolve, hooks, unread, unreadBox } from './shared.js';
import { excerpt, plural, revealText, selection, operate, setAnchor, undoStrip, draftDialog, guardDraft, formDirty, wordAt, rangeRects, leaveForm } from './score.js';
import { guardSentence, rereading, undecidedTries } from './retake.js';

const STATUS = M.NOTE_STATUS;
const hasWord = t => /[\p{L}\p{N}]/u.test(t || '');
const FIELDS = ['question', 'status', 'answer', 'source', 'reminder'];
const draftKey = n => JSON.stringify([...FIELDS.map(k => String(n[k] ?? '')), n._anchor ? [n._anchor.s, n._anchor.e] : null]);
let noteBase = null;   // stato della bozza all'apertura del modulo
let noteGuard = null;  // operazione in attesa di una decisione sulla bozza
let followed = null;   // appunto del cursore già seguito dal pannello

/** La bozza è cambiata rispetto a quando il modulo è stato aperto? */
export const noteDirty = () => !!(S.editingNote && noteBase !== draftKey(S.editingNote));
const noteById = id => (S.project.notes || []).find(n => n.id === id) || null;
const placedOf = id => (S.resolved.notes || []).find(p => p.note.id === id) || null;
/** Testo di riferimento: fa da titolo leggibile (non c'è un titolo separato). */
function refText(note) {
  const p = placedOf(note.id);
  return p ? S.resolved.text.slice(p.s, p.e) : (note.ref || '');
}
const refLabel = (t, n = 60) => (t ? `«${excerpt(t, n)}»` : uiText('testo non più presente'));
const statusOf = n => STATUS[M.noteStatus(n)];

// ------------------------------------------------------------------ scheda del pannello
/**
 * Pannello laterale: Partitura e Appunti sono due schede dello stesso
 * pannello (nessuna nuova barra). Si passa da una all'altra senza perdere
 * nulla: un modulo con modifiche si sospende, come navigando.
 */
const TAB_KEY = 'hs-aside-tab';
export function initAside() {
  let t = 'partitura';
  try { t = localStorage.getItem(TAB_KEY) === 'appunti' ? 'appunti' : 'partitura'; } catch (e) { /* preferenza non essenziale */ }
  S.asideTab = t;
  syncTabs();
}
export function setAsideTab(tab, { focus = false } = {}) {
  if (tab !== 'appunti') tab = 'partitura';
  if (tab === S.asideTab) return;
  if (S.asideTab === 'partitura') leaveForm(); else leaveNote();
  S.asideTab = tab;
  try { localStorage.setItem(TAB_KEY, tab); } catch (e) { /* preferenza non essenziale */ }
  syncTabs();
  // La scheda nascosta si svuota (si ridisegna quando torna): nessun controllo doppio.
  const hidden = $(tab === 'appunti' ? '#hsScore' : '#hsNotes');
  if (hidden) hidden.innerHTML = '';
  resolve();
  hooks.renderScore();
  hooks.drawMargin();
  const a = $('#hsAside'); if (a) a.scrollTop = 0;
  if (focus) { const b = $(tab === 'appunti' ? '#hsTabAppunti' : '#hsTabPartitura'); if (b) b.focus(); }
}
function syncTabs() {
  const notes = S.asideTab === 'appunti';
  for (const [id, on] of [['#hsTabPartitura', !notes], ['#hsTabAppunti', notes]]) {
    const b = $(id);
    if (b) { b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; b.classList.toggle('active', on); }
  }
  const score = $('#hsScore'), list = $('#hsNotes'), aside = $('#hsAside');
  if (score) score.hidden = notes;
  if (list) list.hidden = !notes;
  if (aside) { aside.dataset.tool = notes ? 'appunti' : 'partitura'; aside.setAttribute('aria-label', notes ? uiText('Appunti') : uiText('Partitura')); }
  const btn = $('#hsScoreBtn');
  if (btn) { const l = btn.querySelector('span:last-child'); if (l) l.textContent = notes ? uiText('Appunti') : uiText('Partitura'); }
  document.body.classList.toggle('hs-tab-appunti', notes);
}
/** Le due schede, da mettere in cima al pannello (tastiera: frecce sinistra e destra). */
export function asideTabs() {
  const tab = (id, key, label, title) => h('button', { type: 'button', role: 'tab', id, class: 'hs-aside-tab', 'aria-controls': key === 'appunti' ? 'hsNotes' : 'hsScore', title,
    onmousedown: e => e.preventDefault(), onclick: () => setAsideTab(key) }, label);
  const bar = h('div', { class: 'hs-aside-tabs', role: 'tablist', 'aria-label': uiText('Strumenti del pannello') },
    tab('hsTabPartitura', 'partitura', uiText('Partitura'), uiText('Brani, indicazioni di regia e suoni')),
    tab('hsTabAppunti', 'appunti', uiText('Appunti'), uiText('Dubbi, verifiche, termini e pronuncia: per preparare la lettura')));
  bar.addEventListener('keydown', e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    setAsideTab(S.asideTab === 'appunti' ? 'partitura' : 'appunti', { focus: true });
  });
  return bar;
}

// ------------------------------------------------------------------ dal foglio
/**
 * Testo del nuovo appunto: la selezione (senza spazi ai bordi), oppure la
 * parola del cursore. Restituisce { s, e, kind, text } oppure { reason }.
 */
export function noteTarget() {
  const sel = selection(), text = S.resolved.text;
  if (!sel) return { reason: uiText('Seleziona nel foglio una parola, una frase o una parte più ampia (oppure fai clic in una parola).') };
  if (!sel.collapsed) {
    const r = M.trimRange(text, sel.s, sel.e);
    if (r.e <= r.s || !hasWord(text.slice(r.s, r.e))) return { reason: uiText('La selezione non contiene testo.') };
    return { ...r, kind: 'selezione', text: text.slice(r.s, r.e) };
  }
  const w = wordAt(text, sel.s);
  if (!w || !hasWord(text.slice(w.s, w.e))) return { reason: uiText('Il cursore non è in una parola: seleziona il testo a cui si riferisce l’appunto.') };
  return { ...w, kind: 'parola', text: text.slice(w.s, w.e) };
}
const targetLabel = t => `${t.kind === 'selezione' ? uiText('Dalla selezione') : uiText('Dalla parola del cursore')} «${excerpt(t.text, 44)}»`;

/** Appunti che contengono il cursore (o che la selezione tocca): il più interno per primo. */
function caretNotes() {
  const sel = selection();
  if (!sel) return [];
  return (S.resolved.notes || []).filter(p => (sel.collapsed ? p.s <= sel.s && sel.s <= p.e : p.s < sel.e && sel.s < p.e))
    .sort((x, y) => (x.e - x.s) - (y.e - y.s));
}
/**
 * Il cursore entra nel testo di un appunto: la sua scheda si apre (solo al
 * cambio di appunto). Con un modulo aperto il pannello resta sul modulo
 * (si può scegliere il nuovo testo di riferimento nel foglio).
 */
export function followNotes() {
  const here = caretNotes();
  const ids = new Set(here.map(p => p.note.id));
  for (const el of document.querySelectorAll('.hs-note[data-note], .hs-nmark[data-note]')) el.classList.toggle('current', ids.has(el.dataset.note));
  updateStartUI();
  const id = here.length ? here[0].note.id : null;
  if (id === followed) return;
  followed = id;
  if (!id || (S.editingNote && !S.editingNote._suspended) || S.noteFocus === id) return;
  S.noteFocus = id;
  renderNotes();
  revealNoteCard(id);
}
function syncFollowed() { S.panelUsed = true; const here = caretNotes(); followed = here.length ? here[0].note.id : null; }
// Il cursore messo dal core poco dopo l'apertura non chiude un appunto aperto a mano (vedi score.js, che l'ha già osservato).
document.addEventListener('hsw:caret', () => { if (S.panelUsed) syncFollowed(); });

// ------------------------------------------------------------------ pannello
export function renderNotes() {
  const el = $('#hsNotes');
  if (el && unread()) { el.replaceChildren(unreadBox()); return; }
  if (!el || !S.project || S.asideTab !== 'appunti') return;
  if (S.editingNote && !S.editingNote.isNew && !noteById(S.editingNote.id)) { S.editingNote = null; noteGuard = null; } // eliminato (annulla)
  if (S.noteFocus && !noteById(S.noteFocus)) S.noteFocus = null;
  const aside = $('#hsAside'), scroll = aside ? aside.scrollTop : 0;
  // Il ridisegno sostituisce i pulsanti: il fuoco torna sul controllo equivalente.
  const fk = document.activeElement && el.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.fk : null;
  el.innerHTML = '';
  el.append(h('div', { class: 'hs-score-head hs-notes-head' },
    h('h2', {}, uiText('Appunti')),
    h('p', {}, uiText('Dubbi, verifiche, termini e pronuncia: per capire il testo e prepararne la lettura. Gli appunti non entrano nel testo né nelle sue esportazioni, e non fanno parte della Partitura.'))));
  const ed = S.editingNote;
  if (ed && ed._suspended) el.append(pendingBox(ed));
  el.append(h('div', { class: 'hs-start hs-note-start', id: 'hsNoteStart' },
    h('button', { class: 'btn btn-primary btn-sm hs-note-new', type: 'button', id: 'hsNoteNewBtn', onmousedown: e => e.preventDefault(), onclick: newNote,
      onmouseenter: () => showTarget(true), onmouseleave: () => showTarget(false), onfocus: () => showTarget(true), onblur: () => showTarget(false),
      html: icon('plus') + uiText('<span>Nuovo appunto</span>') }),
    h('p', { class: 'hs-start-target', id: 'hsNoteTarget', 'aria-live': 'polite' })));
  const notes = S.project.notes || [];
  const placed = S.resolved.notes || [];
  if (notes.length) {
    const todo = notes.filter(n => M.noteStatus(n) === 'verificare').length;
    const lost = notes.length - placed.length;
    el.append(h('p', { class: 'hs-note-counts', id: 'hsNoteCounts' }, plural(notes.length, uiText('appunto'), uiText('appunti')),
      todo ? h('span', { class: 'hs-note-todo' }, uiText` · ${todo} da verificare`) : null,
      lost ? h('span', { class: 'hs-warn' }, uiText` · ${lost} da riposizionare`) : null));
  }
  const list = h('ol', { class: 'hs-notes', 'aria-label': uiText('Appunti') });
  if (ed && ed.isNew && !ed._suspended) list.append(noteForm(ed));
  const ordered = [...placed.map(p => p.note), ...notes.filter(n => !placed.some(p => p.note.id === n.id))];
  const here = new Set(caretNotes().map(p => p.note.id));
  for (const n of ordered) list.append(ed && !ed._suspended && !ed.isNew && ed.id === n.id ? noteForm(ed) : noteCard(n, here.has(n.id)));
  if (!notes.length && !(ed && ed.isNew)) {
    el.append(h('div', { class: 'hs-empty' },
      h('p', {}, uiText('Nessun appunto. Seleziona nel foglio una parola (un termine da capire, una pronuncia da controllare), una frase o più paragrafi, poi «+ Appunto» accanto al testo oppure «Nuovo appunto».')),
      h('p', {}, uiText('Un appunto può restare una nota, oppure essere da verificare e poi verificato, con la risposta e la fonte che hai consultato.'))));
  }
  el.append(list);
  const strip = undoStrip();
  if (strip) el.append(strip);
  el.append(h('div', { class: 'hs-score-foot' },
    h('p', {}, uiText('In Registrazione, gli appunti sul testo del brano stanno in «Prima di leggere»; nel copione compare soltanto il promemoria breve, se lo scrivi.'))));
  if (aside) aside.scrollTop = scroll;
  if (fk) { const again = el.querySelector(`[data-fk="${CSS.escape(fk)}"]`); if (again) again.focus({ preventScroll: true }); }
  updateStartUI();
}
/** Aggiorna (senza ridisegnare il pannello) la descrizione del nuovo appunto. */
function updateStartUI() {
  const btn = $('#hsNoteNewBtn'), out = $('#hsNoteTarget');
  if (!btn || !out) return;
  const t = noteTarget();
  btn.disabled = !!t.reason;
  out.textContent = t.reason || targetLabel(t);
}
function showTarget(on) { document.querySelectorAll('.hs-nlayer-hl .hs-mhl').forEach(e => e.classList.toggle('visible', on)); }

function noteCard(n, current = false) {
  const p = placedOf(n.id);
  const st = M.noteStatus(n), T = STATUS[st];
  const open = S.noteFocus === n.id;
  const pending = !!(S.editingNote && S.editingNote._suspended && S.editingNote.id === n.id);
  const ref = refText(n);
  const li = h('li', { class: `hs-note hs-note-${st}` + (open ? ' expanded selected' : '') + (current ? ' current' : '') + (p ? '' : ' hs-note-lost') + (pending ? ' hs-has-pending' : ''), 'data-note': n.id });
  const label = uiText`Appunto ${p ? p.n : uiText('da riposizionare')}, ${T.label.toLowerCase()}: ${refLabel(ref, 40)}`;
  li.append(h('div', { class: 'hs-note-head' },
    h('button', { class: 'hs-note-sel', type: 'button', 'data-fk': 'sel-' + n.id, 'aria-expanded': String(open), 'aria-label': label, title: open ? uiText('Chiudi l’appunto') : uiText('Apri l’appunto e mostra il testo'),
      onmousedown: e => e.preventDefault(), onclick: () => toggleNote(n.id) },
      h('span', { class: 'hs-chev', 'aria-hidden': 'true', html: icon('chevron') }),
      h('span', { class: `hs-note-badge hs-note-badge-${st}`, 'aria-hidden': 'true' }, h('b', {}, p ? String(p.n) : '!'), h('i', {}, T.mark)),
      h('span', { class: 'hs-note-txt' },
        h('span', { class: 'hs-note-ref' + (ref ? '' : ' hs-warn') }, refLabel(ref)),
        n.question ? h('span', { class: 'hs-note-q' }, excerpt(n.question, 110)) : null,
        h('span', { class: 'hs-note-meta' }, h('span', { class: `hs-note-status hs-note-status-${st}` }, T.label),
          String(n.reminder || '').trim() ? h('span', { class: 'hs-note-hasrem', title: uiText('Ha un promemoria nel copione') }, uiText('promemoria nel copione')) : null,
          p ? null : h('span', { class: 'hs-warn' }, uiText('da riposizionare')),
          pending ? h('span', { class: 'hs-cue-pending-note' }, uiText('modifica in sospeso')) : null))),
    h('div', { class: 'hs-cue-actions' },
      h('button', { class: 'hs-mini', type: 'button', 'data-fk': 'edit-' + n.id, 'data-note-op': 'edit', title: uiText('Modifica'), 'aria-label': uiText`Modifica l’appunto ${refLabel(ref, 30)}`, html: icon('edit'), onmousedown: e => e.preventDefault(), onclick: () => editNote(n.id) }),
      h('button', { class: 'hs-mini hs-danger', type: 'button', 'data-note-op': 'delete', title: uiText('Elimina l’appunto'), 'aria-label': uiText`Elimina l’appunto ${refLabel(ref, 30)}`, html: icon('trash'), onclick: () => removeNote(n.id) }))));
  if (open) {
    const row = (k, v, cls = '') => (String(v || '').trim() ? h('div', { class: 'hs-note-row ' + cls }, h('dt', {}, k), h('dd', {}, v)) : null);
    const t = noteTarget();
    li.append(h('div', { class: 'hs-note-detail' },
      p ? null : h('p', { class: 'hs-warn hs-note-lostmsg' }, uiText('Il testo di riferimento non c’è più (cancellato, oppure non ritrovato con certezza dopo una modifica fatta altrove). L’appunto è conservato: seleziona il testo nel foglio e riposizionalo, oppure eliminalo.')),
      h('dl', {},
        row(uiText('Domanda o nota'), n.question), row(uiText('Risposta o approfondimento'), n.answer), row(uiText('Fonte'), n.source, 'hs-note-source'), row(uiText('Promemoria nel copione'), n.reminder, 'hs-note-rem')),
      !n.question && !n.answer && !n.source && !n.reminder ? h('p', { class: 'hs-hint' }, uiText('Ancora nulla di scritto.')) : null,
      h('div', { class: 'hs-row' },
        p ? h('button', { class: 'hsw-linklike', type: 'button', 'data-note-op': 'show', onmousedown: e => e.preventDefault(), onclick: () => showNoteText(n.id) }, uiText('Mostra nel testo')) : null,
        h('button', { class: 'hsw-linklike', type: 'button', 'data-note-op': 'repos', disabled: !!t.reason, title: t.reason || uiText`Il riferimento diventa ${targetLabel(t).replace(/^Dalla /, 'la ')}`, onmousedown: e => e.preventDefault(), onclick: () => repositionNote(n.id) }, uiText('Riposiziona sulla selezione')),
        hooks.diaryLink('appunto', n.id)),
      hooks.diaryInvite('appunto', n.id)));
  }
  return li;
}

/** Modulo dell'appunto: lavora sempre sulla bozza (Annulla lascia intatto l'appunto salvato). */
function noteForm(d) {
  const li = h('li', { class: 'hs-cue-form hs-note-form', 'data-note': d.id });
  const f = h('form', { 'aria-label': d.isNew ? uiText('Nuovo appunto') : uiText('Modifica dell’appunto') });
  const field = (label, input, hint) => h('label', { class: 'hs-field' }, h('span', {}, label), input, hint ? h('small', { class: 'hs-hint' }, hint) : null);
  const bind = (el, k) => { el.addEventListener('input', () => { d[k] = el.value; }); return el; };
  const question = bind(h('textarea', { name: 'question', rows: '3', maxlength: '1000', placeholder: uiText('Che cosa vuol dire? Come si pronuncia? È esatto?') }), 'question');
  question.value = d.question || '';
  const answer = bind(h('textarea', { name: 'answer', rows: '3', maxlength: '2000' }), 'answer');
  answer.value = d.answer || '';
  const source = bind(h('input', { name: 'source', type: 'text', maxlength: '400', value: d.source || '', placeholder: uiText('Un sito, un libro, un documento, una testimonianza…') }), 'source');
  const reminder = bind(h('input', { name: 'reminder', type: 'text', maxlength: '90', value: d.reminder || '', placeholder: uiText('es. «embrici»: accento su è') }), 'reminder');
  const st = M.noteStatus(d);
  const status = h('fieldset', { class: 'hs-radios hs-note-radios', 'data-name': 'status' }, h('legend', {}, uiText('Stato')),
    ...Object.entries(STATUS).map(([v, T]) => h('label', { class: 'hs-radio' },
      h('input', { type: 'radio', name: 'hs-note-status', value: v, checked: st === v, onchange: () => { d.status = v; } }),
      h('span', {}, h('i', { class: `hs-note-mark hs-note-mark-${v}`, 'aria-hidden': 'true' }, T.mark), ' ', T.label))));
  const a = d._anchor, text = S.resolved.text;
  const ok = a && a.e > a.s && hasWord(text.slice(a.s, a.e));
  const t = noteTarget();
  const children = [];
  if (noteGuard) children.push(h('div', { class: 'hs-form-guard', id: 'hsNoteGuard', role: 'alert' },
    h('p', {}, uiText('Questo appunto ha modifiche non salvate.')),
    h('div', { class: 'hs-row' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => { const go = noteGuard; noteGuard = null; if (commitNote()) go(); } }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { const go = noteGuard; noteGuard = null; S.editingNote = null; go(); } }, uiText('Scarta')),
      h('button', { class: 'hsw-linklike', type: 'button', onclick: () => { noteGuard = null; renderNotes(); } }, uiText('Continua a modificare')))));
  children.push(h('p', { class: 'hs-form-title' }, d.isNew ? uiText('Nuovo appunto') : uiText('Modifica dell’appunto')),
    h('div', { class: 'hs-note-refline' },
      h('span', { class: 'hs-note-reflabel' }, uiText('Testo')),
      h('span', { class: 'hs-note-ref' + (ok ? '' : ' hs-warn'), id: 'hsNoteRef' }, ok ? refLabel(text.slice(a.s, a.e), 80) : uiText('nessun testo: seleziona nel foglio il testo a cui si riferisce')),
      h('button', { class: 'hsw-linklike', type: 'button', id: 'hsNoteRepos', disabled: !!t.reason, title: t.reason || uiText`Il riferimento diventa ${targetLabel(t).replace(/^Dalla /, 'la ')}`,
        onmousedown: e => e.preventDefault(), onclick: () => { const x = noteTarget(); if (x.reason) return; d._anchor = { s: x.s, e: x.e }; renderNotes(); hooks.drawMargin(); } }, uiText('Usa la selezione'))),
    field(uiText('Domanda o nota'), question),
    status,
    field(uiText('Risposta o approfondimento'), answer),
    field(uiText('Fonte'), source, uiText('Testo libero: da dove viene la risposta.')),
    field(uiText('Promemoria per la lettura'), reminder, uiText('Facoltativo. Se lo scrivi, compare nel copione accanto a questo testo, anche in Concentrazione.')),
    h('div', { class: 'hs-row' },
      h('button', { class: 'btn btn-primary btn-sm', type: 'submit', id: 'hsNoteSave' }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsNoteCancel', onclick: cancelNote }, uiText('Annulla'))));
  f.append(...children);
  f.addEventListener('submit', e => { e.preventDefault(); commitNote(); });
  f.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelNote(); } });
  li.append(f);
  // Il fuoco va alla domanda solo all'apertura del modulo (non a ogni ridisegno).
  if (!noteGuard && !d._focused) { d._focused = true; setTimeout(() => question.focus({ preventScroll: true }), 0); }
  return li;
}

/** Riquadro della modifica sospesa (lo stesso della Partitura): Riprendi o Annulla, oppure la decisione chiesta. */
function pendingBox(d) {
  const guard = noteGuard;
  const ref = d._anchor && d._anchor.e > d._anchor.s ? S.resolved.text.slice(d._anchor.s, d._anchor.e) : (d.ref || '');
  return h('section', { class: 'hs-pending hs-note-pending' + (guard ? ' hs-pending-ask' : ''), id: 'hsNotePending', role: guard ? 'alert' : 'status', 'aria-label': uiText('Modifica in sospeso') },
    h('p', { class: 'hs-pending-head' }, h('span', { class: 'hs-pending-icon', 'aria-hidden': 'true', html: icon('edit') }), d.isNew ? uiText('Nuovo appunto in sospeso') : uiText('Modifica in sospeso')),
    h('p', { class: 'hs-pending-what' }, refLabel(ref, 50) + (d.question ? ` — ${excerpt(d.question, 50)}` : '')),
    guard ? h('p', { class: 'hs-pending-q' }, uiText('Non è salvato: che cosa ne facciamo prima di continuare?')) : null,
    h('div', { class: 'hs-row' }, ...(guard ? [
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsNotePendingSave', onclick: () => { const go = noteGuard; noteGuard = null; if (commitNote()) go(); } }, uiText('Salva')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsNotePendingDiscard', onclick: () => { const go = noteGuard; noteGuard = null; S.editingNote = null; go(); } }, uiText('Scarta')),
      h('button', { class: 'hsw-linklike', type: 'button', id: 'hsNotePendingResume', onclick: () => { noteGuard = null; resumeNote(); } }, uiText('Riprendi la modifica'))
    ] : [
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsNotePendingResume', onclick: resumeNote }, uiText('Riprendi')),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsNotePendingDiscard', onclick: () => { S.editingNote = null; noteGuard = null; renderNotes(); hooks.drawMargin(); } }, uiText('Annulla'))
    ])));
}

// ------------------------------------------------------------------ navigazione e modifica
/** Porta in vista una scheda del pannello, scorrendo solo quanto serve. */
function revealNoteCard(id) {
  const aside = $('#hsAside'), card = id && document.querySelector(`#hsNotes [data-note="${CSS.escape(id)}"]`);
  if (!aside || !card) return;
  const a = aside.getBoundingClientRect(), r = card.getBoundingClientRect();
  const pending = $('#hsNotePending');
  const top = a.top + (pending ? pending.getBoundingClientRect().height + 10 : 8), bottom = a.bottom - 8;
  if (r.top < top) aside.scrollTop -= top - r.top;
  else if (r.bottom > bottom) aside.scrollTop += Math.min(r.bottom - bottom, r.top - top);
}
/** Dall'appunto al testo: il testo in vista, con un breve lampeggio. */
function showNoteText(id) {
  const p = placedOf(id);
  if (!p) return;
  revealText(p.s, p.e);
  setTimeout(() => { for (const m of document.querySelectorAll(`.hs-nhl[data-note="${CSS.escape(id)}"], .hs-nmark[data-note="${CSS.escape(id)}"]`)) { m.classList.remove('hs-m-flash'); void m.offsetWidth; m.classList.add('hs-m-flash'); } }, 30);
}
/** Si lascia il modulo per navigare: senza modifiche si chiude, con modifiche si sospende. */
export function leaveNote() {
  const d = S.editingNote;
  if (!d || d._suspended) return;
  if (noteDirty()) d._suspended = true;
  else S.editingNote = null;
  noteGuard = null;
}
/** Apre o chiude un appunto (pannello o segno sul foglio): è navigazione, nessuna domanda. */
function toggleNote(id) {
  syncFollowed();
  const closing = S.noteFocus === id;
  if (S.editingNote && !S.editingNote._suspended && (closing || S.editingNote.id !== id)) leaveNote();
  S.noteFocus = closing ? null : id;
  renderNotes(); hooks.drawMargin();
  if (!closing) { showNoteText(id); revealNoteCard(id); }
}
export function selectNote(id) {
  syncFollowed();
  if (S.editingNote && !S.editingNote._suspended && S.editingNote.id !== id) leaveNote();
  S.noteFocus = id;
  if (S.asideTab !== 'appunti') setAsideTab('appunti');
  renderNotes(); hooks.drawMargin();
  showNoteText(id);
  revealNoteCard(id);
}
/** Prima di aprire un altro modulo: senza modifiche si chiude; con modifiche si chiede (nel pannello). */
function guardNoteForm(next) {
  if (!S.editingNote) return next();
  if (!noteDirty()) { S.editingNote = null; noteGuard = null; return next(); }
  noteGuard = next;
  renderNotes();
  const g = $('#hsNoteGuard') || $('#hsNotePending'); if (g) { const b = g.querySelector('button'); if (b) b.focus(); }
  if (S.editingNote._suspended) { const a = $('#hsAside'); if (a) a.scrollTop = 0; }
}
/** La stessa decisione per le operazioni fuori dal pannello, nella finestra condivisa con la Partitura. */
export function guardNoteDraft(next, what = uiText('continuare'), stay = null) {
  const d = S.editingNote;
  if (!d) { next(); return; }
  if (!noteDirty()) { S.editingNote = null; noteGuard = null; next(); return; }
  const ref = d._anchor && d._anchor.e > d._anchor.s ? S.resolved.text.slice(d._anchor.s, d._anchor.e) : '';
  draftDialog(uiText`C'è un appunto non salvato${ref ? uiText` su «${excerpt(ref, 40)}»` : ''}. Prima di ${what}, vuoi salvarlo o scartarlo?`,
    commitNote, () => { S.editingNote = null; noteGuard = null; }, next, stay);
}
/** Tutte le modifiche in corso (una frase riletta, un'indicazione, un appunto), una decisione alla volta. stay: vedi draftDialog. */
export function guardDrafts(next, what, stay) { guardSentence(() => guardDraft(() => guardNoteDraft(next, what, stay), what, stay), what, stay); }
export const hasDrafts = () => !!(S.editingCue || S.editingNote) || rereading();
/**
 * Prima di esportare: ciò che non è salvato resterebbe fuori dal file. Si chiede solo di ciò che è cambiato, una cosa alla
 * volta, e next ricomincia l'esportazione. Un modulo ancora senza modifiche resta aperto: ci si può continuare a scrivere.
 * true se si è chiesto.
 */
export function askUnsaved(next, what) {
  if (formDirty()) guardDraft(next, what);
  else if (noteDirty()) guardNoteDraft(next, what);
  else if (undecidedTries() && !S.recorder) guardSentence(next, what); // di ciò che si sta registrando lo dice la finestra
  else return false;
  return true;
}

function newNote() {
  const t = noteTarget();
  if (t.reason) { core.notify('info', t.reason); return; }
  syncFollowed();
  guardNoteForm(() => {
    S.editingNote = { id: M.uid('n'), status: 'nota', question: '', answer: '', source: '', reminder: '', _anchor: { s: t.s, e: t.e }, isNew: true };
    noteBase = draftKey(S.editingNote);
    S.noteFocus = null;
    if (S.asideTab !== 'appunti') setAsideTab('appunti');
    const a = $('#hsAside'); if (a) a.scrollTop = 0;
    renderNotes(); hooks.drawMargin();
  });
}
export const newNoteHere = newNote;
function editNote(id) {
  syncFollowed();
  const d0 = S.editingNote;
  if (d0 && d0.id === id) { if (d0._suspended) resumeNote(); return; }
  guardNoteForm(() => {
    const n = noteById(id);
    if (!n) return;
    const p = placedOf(id);
    S.editingNote = { ...n, status: M.noteStatus(n), _anchor: p ? { s: p.s, e: p.e } : null };
    noteBase = draftKey(S.editingNote);
    S.noteFocus = id;
    renderNotes(); hooks.drawMargin();
    revealNoteCard(id);
    if (p) revealText(p.s, p.e);
  });
}
/** Riprende la modifica sospesa: il modulo torna com'era (nulla viene confermato). */
function resumeNote() {
  const d = S.editingNote;
  if (!d) return;
  d._suspended = false; d._focused = false;
  noteGuard = null;
  if (!d.isNew) S.noteFocus = d.id;
  if (S.asideTab !== 'appunti') setAsideTab('appunti');
  renderNotes(); hooks.drawMargin();
  if (d.isNew) { const a = $('#hsAside'); if (a) a.scrollTop = 0; } else revealNoteCard(d.id);
}
function cancelNote() {
  const d = S.editingNote;
  S.editingNote = null; noteGuard = null;
  renderNotes(); hooks.drawMargin();
  if (d && !d.isNew) { const b = document.querySelector(`#hsNotes [data-fk="edit-${CSS.escape(d.id)}"]`); if (b) b.focus({ preventScroll: true }); }
}

/**
 * Salva la bozza in una sola operazione annullabile. Il riferimento vale se
 * contiene ancora parole; altrimenti l'appunto resta, da riposizionare.
 * Restituisce true se ha salvato.
 */
export function commitNote() {
  const d = S.editingNote;
  if (!d) return true;
  resolve();
  const text = S.resolved.text, a = d._anchor;
  const valid = !!(a && a.e > a.s && hasWord(text.slice(a.s, a.e)));
  const prev = noteById(d.id);
  const now = Date.now();
  const out = { id: d.id, status: M.noteStatus(d), question: String(d.question || '').trim(), answer: String(d.answer || '').trim(), source: String(d.source || '').trim(), reminder: String(d.reminder || '').trim(),
    ref: valid ? text.slice(a.s, a.e) : (prev && prev.ref) || '', created: (prev && prev.created) || now, modified: now };
  if (!valid) out.anchorLost = (prev && prev.anchorLost) || now;
  const label = uiText`Appunto ${prev ? uiText('modificato') : uiText('aggiunto')}: ${refLabel(out.ref, 40)}.`;
  S.editingNote = null; noteGuard = null;
  operate(label, [out.id], () => {
    const put = () => { const j = S.project.notes.findIndex(x => x.id === out.id); if (j >= 0) S.project.notes[j] = out; else S.project.notes.push(out); };
    put();
    if (valid) setAnchor(out.id, a.s, a.e, 'note'); else delete S.project.anchors[out.id];
    return {
      undo: () => { const j = S.project.notes.findIndex(x => x.id === out.id); if (prev) { if (j >= 0) S.project.notes[j] = prev; } else if (j >= 0) S.project.notes.splice(j, 1); },
      redo: put
    };
  });
  if (out.status === 'verificato' && !(prev && M.noteStatus(prev) === 'verificato')) hooks.diaryMoment('appunto', out.id);
  S.noteFocus = out.id;
  renderNotes(); hooks.drawMargin();
  const b = document.querySelector(`#hsNotes [data-fk="edit-${CSS.escape(out.id)}"]`);
  if (b) b.focus({ preventScroll: true });
  revealNoteCard(out.id);
  return true;
}
/** Nuovo riferimento per un appunto salvato: la selezione o la parola del cursore. */
function repositionNote(id) {
  const t = noteTarget(), n = noteById(id);
  if (t.reason || !n) { if (t.reason) core.notify('info', t.reason); return; }
  const prev = { ...n };
  const out = { ...n, ref: t.text, modified: Date.now() };
  delete out.anchorLost;
  operate(uiText`Appunto riposizionato: «${excerpt(t.text, 40)}».`, [id], () => {
    const put = v => { const j = S.project.notes.findIndex(x => x.id === id); if (j >= 0) S.project.notes[j] = v; };
    put(out);
    setAnchor(id, t.s, t.e, 'note');
    return { undo: () => put(prev), redo: () => put(out) };
  });
  S.noteFocus = id;
  renderNotes(); hooks.drawMargin();
  showNoteText(id);
}
/** Elimina un appunto (esplicitamente): si annulla dal pannello o con Ctrl+Z. Il testo non cambia. */
export function removeNote(id) {
  const n = noteById(id);
  if (!n) return;
  const i = S.project.notes.indexOf(n);
  const ref = refText(n);
  operate(uiText`Appunto ${refLabel(ref, 40)} eliminato.`, [id], () => {
    const apply = () => {
      S.project.notes = S.project.notes.filter(x => x.id !== id);
      delete S.project.anchors[id];
      if (S.editingNote && S.editingNote.id === id) { S.editingNote = null; noteGuard = null; }
      if (S.noteFocus === id) S.noteFocus = null;
    };
    apply();
    return { undo: () => { if (!S.project.notes.some(x => x.id === id)) S.project.notes.splice(Math.min(i, S.project.notes.length), 0, n); }, redo: apply };
  });
}

// ------------------------------------------------------------------ sul foglio
/**
 * Appunti sul foglio (solo con la scheda Appunti aperta, in strati
 * sovrapposti: il testo e l'impaginazione non cambiano):
 *   - il testo di ogni appunto appena evidenziato in verde salvia (più
 *     marcato per l'appunto scelto, tratteggiato per la bozza);
 *   - sul margine sinistro, all'altezza della prima riga, un segno con il
 *     numero e il simbolo dello stato (•, ?, ✓): non si affida al colore;
 *   - «+ Appunto» accanto alla selezione o alla parola del cursore.
 * Come per i brani, i segni vicini non si sovrappongono: il secondo scende
 * e una linea lo collega al suo testo. Nulla sta sopra le parole.
 */
export function drawNotes(page, model) {
  const pr = page.getBoundingClientRect();
  const hl = h('div', { class: 'hs-margin hs-nlayer-hl', 'aria-hidden': 'true' });
  const layer = h('div', { class: 'hs-margin hs-margin-interactive hs-nlayer', role: 'group', 'aria-label': uiText('Appunti nel testo') });
  // I clic sul margine non devono portare il fuoco nel foglio né togliere la selezione.
  layer.addEventListener('mousedown', e => { e.stopPropagation(); e.preventDefault(); });
  const ed = S.editingNote && !S.editingNote._suspended ? S.editingNote : null;
  const n = model.text.length;
  const list = (S.resolved.notes || []).filter(p => !(ed && p.note.id === ed.id)).map(p => ({ ...p, state: '' }));
  if (ed && ed._anchor && ed._anchor.e > ed._anchor.s) {
    const s = Math.max(0, Math.min(n, ed._anchor.s)), e = Math.max(s, Math.min(n, ed._anchor.e));
    const was = placedOf(ed.id);
    list.push({ note: ed, s, e, n: was ? was.n : null, state: 'draft' });
  }
  const items = [];
  const here = new Set(caretNotes().map(p => p.note.id));
  const box = rects => ({ top: Math.min(...rects.map(r => r.top)) - pr.top, bottom: Math.max(...rects.map(r => r.bottom)) - pr.top });
  for (const p of list) {
    const rects = rangeRects(model, p.s, p.e);
    if (!rects.length) continue;
    const on = p.state === 'draft' || S.noteFocus === p.note.id;
    for (const r of rects) hl.append(h('div', { class: 'hs-nhl' + (on ? ' hs-nhl-on' : '') + (p.state ? ' hs-nhl-' + p.state : ''), 'data-note': p.note.id, style: `top:${r.top - pr.top}px;left:${r.left - pr.left}px;width:${r.width}px;height:${r.height}px` }));
    items.push({ kind: 'note', p, ...box(rects) });
  }
  const t = ed ? { reason: uiText('modulo aperto') } : noteTarget();
  if (!t.reason) {
    const rects = rangeRects(model, t.s, t.e);
    if (rects.length) {
      for (const r of rects) hl.append(h('div', { class: 'hs-mhl', style: `top:${r.top - pr.top - 1}px;left:${r.left - pr.left - 1}px;width:${r.width + 2}px;height:${r.height + 2}px` }));
      items.push({ kind: 'start', t, ...box(rects) });
    }
  }
  // Stessa disposizione dei brani: in ordine, senza sovrapposizioni, con una linea al testo se un segno scende.
  const H = 24, START_H = 32, GAP = 4;
  items.sort((a, b) => a.top - b.top || (a.kind === 'start') - (b.kind === 'start'));
  let prevBottom = -Infinity;
  for (const it of items) {
    const y = Math.max(it.top, prevBottom + GAP);
    prevBottom = y + (it.kind === 'start' ? START_H : H);
    if (y > it.top + 1) layer.append(h('div', { class: 'hs-mlink hs-nlink', style: `top:${it.top + 6}px;height:${y - it.top}px`, 'aria-hidden': 'true' }));
    if (it.kind === 'start') {
      layer.append(h('button', { type: 'button', class: 'hs-mstart hs-nstart' + (it.t.kind === 'selezione' ? ' hs-msel' : ''), id: 'hsNoteMargin', style: `top:${y}px`, 'data-kind': it.t.kind,
        title: uiText`Nuovo appunto ${it.t.kind === 'selezione' ? uiText('sulla selezione') : uiText('sulla parola')}: «${excerpt(it.t.text, 40)}»`, 'aria-label': uiText`Nuovo appunto ${it.t.kind === 'selezione' ? uiText('sulla selezione') : uiText('sulla parola del cursore')}`,
        onmouseenter: () => showTarget(true), onmouseleave: () => showTarget(false), onfocus: () => showTarget(true), onblur: () => showTarget(false),
        onclick: newNote, html: icon('plus') + uiText('<span>Appunto</span>') }));
      continue;
    }
    const p = it.p, st = M.noteStatus(p.note), T = STATUS[st];
    const draft = p.state === 'draft';
    const ref = S.resolved.text.slice(p.s, p.e);
    const label = draft ? uiText`Appunto in modifica: «${excerpt(ref, 40)}»` : uiText`Appunto ${p.n}, ${T.label.toLowerCase()}: «${excerpt(ref, 40)}»${p.note.question ? ' — ' + excerpt(p.note.question, 80) : ''}`;
    layer.append(h(draft ? 'span' : 'button', {
      type: draft ? null : 'button', class: `hs-nmark hs-nmark-${st}` + (S.noteFocus === p.note.id ? ' selected' : '') + (here.has(p.note.id) ? ' current' : '') + (draft ? ' hs-nmark-draft' : ''), 'data-note': p.note.id,
      style: `top:${y}px`, 'aria-label': label, title: label, 'aria-pressed': draft ? null : String(S.noteFocus === p.note.id),
      onclick: draft ? null : () => selectNote(p.note.id)
    }, h('b', {}, p.n ? String(p.n) : '+'), h('i', { 'aria-hidden': 'true' }, T.mark)));
  }
  page.append(hl);
  page.append(layer);
}

// ------------------------------------------------------------------ Registrazione
/**
 * Appunti sul testo di un brano (anche quelli che proseguono in un altro
 * brano: restano uno solo, visibili in entrambi).
 */
export function notesOfBrano(b) {
  return M.notesOver(S.resolved.notes || [], b.s, b.e);
}
