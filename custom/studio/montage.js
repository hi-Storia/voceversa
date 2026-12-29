import { uiText } from './i18n.js';
// Hi-Storia Studio — Montaggio.
//
// Un solo modello autorevole: la composizione generata da model.js più gli
// override in project.edits / project.freeClips. Questa vista non tiene una
// propria copia della timeline: ogni gesto calcola un override provvisorio,
// lo applica con le stesse regole del modello (applyEdit) per l'anteprima e,
// al rilascio, lo salva e ricompone. Ascolto ed esportazione usano lo stesso
// programmatore audio (audio.js → scheduleTimeline).
//
// Forme d'onda: picchi min/max calcolati una volta per sorgente e disegnati
// su <canvas> (vedi docs/studio/SVILUPPO.md per il confronto con wavesurfer.js).

import { S, $, h, core, sicon, icon, fmtTime, fmtDb, M, A, persist, compose, loadBuffers, effectiveTrackGain, stopPlayback, hooks, download, TRACK_LABEL, CUE_COLOR, blankGuide, ready, here, tooLate, arriving, keyboardAt, inFront } from './shared.js';
import { openLibrary, importUserSample, FUNCTION_HINT, licenseText, missingInfo, ask, recoverCheck, storeRecovered } from './library.js';
import { openCredits } from './export.js';
import { postPanel, activeTreatments, ensureNormalization, ensureTakeLoudness, measureBuffer, fmtLufs, fmtTp } from './post.js';
import { openExportDialog } from './export.js';
import { pointContext, selectBrano } from './score.js';
import { envActive, envOverlay, envButton, envDoneButton, envNotes, envRows, envKey, exitEnv, enterEnv, adaptListenClip, hideInfo } from './envelope.js';
import { dropdown, menuItem, closeMenus } from './menu.js';

const MIN_PPS = 6, MAX_PPS = 400;
const SNAP_PX = 8;
// Altezza di una riga di clip: si adatta allo spazio verticale disponibile
// (solo la resa grafica: tempi, posizioni e zoom non dipendono da questo valore).
const ROW_MIN = 44, ROW_MAX = 76;
let ROW_H = 52;
// Riga allargata per la clip in modifica del volume nel tempo: { track, row, extra, ref } o null.
// ref: altezza della fascia «Voce · riferimento» sopra la riga (0 se non c'è): le clip della riga
// scendono di ref, le righe sotto di extra + ref. Nessuna sovrapposizione: lo spazio è del layout.
let envRow = null, envFix = null;
const rowShift = (track, row) => (envRow && envRow.track === track ? (row > envRow.row ? envRow.extra + envRow.ref : row === envRow.row ? envRow.ref : 0) : 0);
const rowTop = (track, row = 0) => 6 + row * ROW_H + rowShift(track, row);
const clipHeight = c => ROW_H - 6 + (envRow && envRow.track === c.track && envRow.row === (c.row || 0) ? envRow.extra : 0);
// Pannello inferiore: alto quanto il suo contenuto (misurato dopo il disegno, per scheda e
// stato), oppure quanto l'ha scelto l'utente con la maniglia (in px, per la sessione; doppio
// clic sulla maniglia torna all'altezza automatica).
const DOCK_MIN = 80, DOCK_STRIP = 40, TL_MIN = 170;
let dockFit = null; // { key, h }: altezza naturale misurata per lo stato attuale del pannello
const dockKey = () => { const t = S.montage.tab || 'clip'; return `${t}|${t === 'clip' ? `${S.montage.selected || ''}${S.montage.envEdit ? ':env' : ''}${S.montage.envSel != null ? ':pt' : ''}` : ''}|${window.innerWidth}`; };
const DOCK_GUESS = { clip: 200, mix: 250, comp: 130 };
/** Altezza disponibile per #hsMix (la vista non scorre: scorrono la timeline e il pannello). */
const mixHeight = () => { const mix = $('#hsMix'); return (mix && mix.clientHeight) || (window.innerHeight - 92); };
/** Altezza del pannello inferiore aperto: scelta con la maniglia o proporzionata alla finestra. */
function dockHeight() {
  const H = mixHeight();
  const tab = S.montage.tab || 'clip';
  const guess = tab === 'clip' && !S.montage.selected ? 84 : DOCK_GUESS[tab];
  const want = S.montage.dockH || (dockFit && dockFit.key === dockKey() ? dockFit.h : guess);
  return Math.max(DOCK_MIN, Math.min(want, H - 60 - TL_MIN));
}
/** Dopo il disegno: altezza naturale del pannello; se è diversa da quella usata per le righe, si ridisegna una volta. */
function fitDock(el) {
  if (S.montage.dockH || S.montage.dockOpen === false || renderMix.dockFitting) return false;
  const d = el.querySelector('#hsDock'), b = d && d.querySelector('.hs-dock-body'), strip = d && d.querySelector('.hs-dock-strip');
  if (!b || !b.firstElementChild || !strip) return false;
  const cs = getComputedStyle(b);
  const used = dockHeight();
  dockFit = { key: dockKey(), h: Math.ceil(strip.offsetHeight + b.firstElementChild.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 1) };
  if (Math.abs(dockHeight() - used) <= 4) return false;
  renderMix.dockFitting = true;
  try { renderMix(); } finally { renderMix.dockFitting = false; }
  return true;
}
// Volume nel tempo (dal 09/12/2026): la curva sta nella metà superiore della forma d'onda (0% sull'asse
// centrale, 100% ENV_TOP px sotto il bordo superiore della forma d'onda), quindi la clip in modifica
// è più alta. Altezza della clip in modifica: almeno ENV_CLIP_MIN (0–100% = 52 px; oltre, la timeline
// scorre), al più ENV_CLIP_MAX (0–100% = 90 px) se lo spazio c'è. Le altre righe non cambiano.
const ENV_CLIP_MIN = 136, ENV_CLIP_MAX = 212;
const envMinExtra = () => Math.max(56, ENV_CLIP_MIN - (ROW_H - 6));
const envMaxExtra = () => Math.max(envMinExtra(), ENV_CLIP_MAX - (ROW_H - 6));
/** Altezza della forma d'onda in una clip (sotto il titolo): la stessa per tela e livello della curva. */
export const waveHeight = c => clipHeight(c) - 16;
/**
 * Geometria verticale comune a forma d'onda e curva, in px CSS dall'alto della forma d'onda alta h:
 * asse (ampiezza 0 e guadagno 0%) al centro, guadagno 100% (e ampiezza di fondo scala con il volume
 * della clip al 100%) a ENV_TOP px dal bordo superiore. y = mid − v × unit, v = (mid − y) / unit.
 */
export const ENV_TOP = 8;
export function envScale(h) {
  const mid = h / 2;
  return { mid, unit: Math.max(4, mid - ENV_TOP) };
}
// Scala dei tempi e brani (50), bordi e margine del pannello: i messaggi non occupano più una riga sotto la timeline.
const HEAD_EXTRA = 64;
/** Altezza delle righe perché le tracce stiano nella timeline sopra il pannello inferiore. */
let rowFix = null;
function rowHeight(totalRows) {
  if (rowFix) return rowFix;
  const bar = $('#hsMixBar');
  const dock = S.montage.dockOpen === false ? DOCK_STRIP : dockHeight();
  // barra + scala e brani (50) + bordi e margine del pannello (HEAD_EXTRA) + pannello inferiore
  const avail = mixHeight() - ((bar && bar.offsetHeight) || 52) - HEAD_EXTRA - dock;
  const per = (avail - 8 * TRACKS.length) / Math.max(1, totalRows);
  return Math.round(Math.max(ROW_MIN, Math.min(ROW_MAX, per)));
}
const TRACKS = M.TRACKS;
// Le tracce si riconoscono anche senza colore: icona e nome.
const TRACK_ICON = { voce: 'mic', effetti: 'effetto', ambienti: 'ambiente' };
const TRACK_HINT = { voce: uiText('Voce: le registrazioni dei brani'), effetti: uiText('Effetti: eventi sonori inseriti in un momento della narrazione'), ambienti: uiText('Ambienti: suoni che accompagnano un tratto della narrazione') };

// ------------------------------------------------------------------ annulla / ripeti
// Annulla/ripeti del montaggio: modifiche alle clip, mix, postproduzione e
// scelte di uniformazione delle singole take.
// Anche il suono scelto per effetti e ambienti (completare un «da reperire» si annulla qui)
// e i materiali perduti da un archivio di allora con le loro clip (il recupero si annulla qui).
//
// Gli stessi dati cambiano anche altrove: la Partitura toglie e riporta suoni e modifiche, la
// Registrazione taglia i silenzi. Perciò un passo non rimette uno stato intero: tiene lo stato da cui
// parte e quello a cui porta ({ from, to }) e, su ciò che c'è adesso, cambia solo ciò che li distingue.
const snapshot = () => JSON.stringify({ edits: S.project.edits, freeClips: S.project.freeClips, mix: S.project.mix, post: S.project.post, keep: S.project.takes.map(t => [t.id, !!t.keepLevel]),
  lostClips: S.project.lostClips || null, missingMaterials: S.project.missingMaterials || null, brani: Object.keys(S.project.brani).map(id => [id]),
  samples: S.project.cues.filter(c => c.type === 'effetto' || c.type === 'ambiente').map(c => [c.id, c.sample || null]) });
function restore(s) {
  S.project.edits = s.edits; S.project.freeClips = s.freeClips; S.project.mix = s.mix; S.project.post = s.post;
  for (const k of ['lostClips', 'missingMaterials']) if (s[k]) S.project[k] = s[k]; else delete S.project[k];
  const keep = new Map(s.keep);
  for (const t of S.project.takes) if (keep.has(t.id)) t.keepLevel = keep.get(t.id) || undefined;
  const samples = new Map(s.samples);
  for (const c of S.project.cues) if (samples.has(c.id)) { if (samples.get(c.id)) c.sample = samples.get(c.id); else delete c.sample; }
}
const isObject = v => !!v && typeof v === 'object';
const isMap = v => isObject(v) && !Array.isArray(v);
/** Elenchi con elementi riconoscibili: oggetti con id (suoni, materiali) o righe [id, …] (take, brani, indicazioni). */
const keyOf = x => (Array.isArray(x) ? x[0] : isObject(x) ? x.id : undefined);
const isList = v => Array.isArray(v) && v.every(keyOf);
const same = (a, b) => a === b || (isObject(a) && isObject(b) && Array.isArray(a) === Array.isArray(b) &&
  Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => same(a[k], b[k])));
/**
 * Rifà su `now` il cambiamento da `from` a `to`, parte per parte: ogni suono, ogni clip, ogni valore.
 * Ciò che il cambiamento non riguarda resta com'è; ciò che lo riguarda, ma nel frattempo è stato tolto
 * o cambiato altrove, resta com'è adesso perché è più recente. undefined: non c'è.
 */
function merge(now, from, to) {
  if (same(from, to)) return now;
  if (same(now, from)) return to;
  const all = [now, from, to];
  if (all.every(isList)) {
    // Ogni elemento vale per intero. L'ordine è quello di `to`; in fondo ciò che è arrivato altrove.
    const [n, f, t] = all.map(l => new Map(l.map(x => [keyOf(x), x])));
    return [...new Set([...t.keys(), ...n.keys()])].map(k => (same(n.get(k), f.get(k)) ? t.get(k) : n.get(k))).filter(Boolean);
  }
  if (!isMap(now) || !all.every(x => x === undefined || isMap(x))) return now;
  const out = { ...now };
  for (const k of Object.keys({ ...from, ...to })) {
    const v = merge(now[k], (from || {})[k], (to || {})[k]);
    if (v === undefined) delete out[k]; else out[k] = v;
  }
  return to || Object.keys(out).length ? out : undefined;
}
/** Le clip di uno stato, ciascuna con il suo suono: voci dei brani, indicazioni sonore, suoni aggiunti a mano. */
const clipsIn = s => new Map([...s.brani.map(([id]) => ['v-' + id, 'voce']), ...s.samples.map(([id, sample]) => ['c-' + id, sample]), ...s.freeClips.map(f => [f.id, f.source])]);
/** next: lo stato a cui porta un passo, partendo da adesso. rest: `to` senza ciò che non è potuto tornare. */
function applyStep(now, from, to) {
  const copy = s => ({ ...s, edits: { ...s.edits } });
  const next = copy(merge(now, from, to)), rest = copy(to), then = clipsIn(to), clips = clipsIn(next);
  for (const [id, e] of Object.entries(next.edits)) {
    const was = now.edits[id];
    // Una modifica torna solo con la clip per cui era fatta: non se è stata tolta, o ha un altro suono.
    // Se era già rimasta senza clip torna com'era: vale di nuovo appena la clip c'è.
    if (!was && then.has(id) && clips.get(id) !== then.get(id)) { delete next.edits[id]; delete rest.edits[id]; }
    // I tagli della voce valgono per una take: quelli rifatti altrove restano con la loro.
    else if (was && was.take && !e.take && (e.trimIn || e.trimOut)) next.edits[id] = { ...e, take: was.take };
  }
  return { next, rest };
}
/**
 * Annulla o ripete la modifica più recente di `steps`; il passo contrario va in `back`. Un passo che
 * adesso non cambierebbe nulla (il suono non c'è più, il valore è stato cambiato altrove) si salta e
 * resta dov'è: tornerà a valere se la Partitura riporta ciò che riguarda. Se riguarda più clip e ne
 * manca qualcuna, si fa per quelle che ci sono e resta per le altre.
 */
function travel(steps, back) {
  if (!ready()) return;
  const now = JSON.parse(snapshot());
  let skipped = false;
  for (let i = steps.length - 1; i >= 0; i--) {
    const from = JSON.parse(steps[i].from), to = JSON.parse(steps[i].to), { normCache } = to.post;
    from.post.normCache = normCache; // la misura del volume finale non è una modifica
    const { next, rest } = applyStep(now, from, to), done = !same(next, now), partial = !same(rest, to);
    if (!done || partial) skipped = true;
    if (!done) continue;
    if (partial) steps[i].from = JSON.stringify(rest); else steps.splice(i, 1);
    next.post = { ...next.post, normCache }; // ma vale per una composizione sola: torna quella di allora
    back.push({ from: JSON.stringify(next), to: JSON.stringify(now) });
    restore(next);
    persist(); compose(); renderMix();
    break;
  }
  if (skipped) setMixStatus(uiText('Saltate alcune modifiche: ciò che riguardavano è stato tolto o cambiato in Scrittura o in Registrazione.'));
}
export const undo = () => travel(S.montage.undo, S.montage.redo);
export const redo = () => travel(S.montage.redo, S.montage.undo);
/** Esegue una modifica di montaggio registrandola per annulla/ripeti. Non mentre un altro documento aspetta il suo progetto (ready). */
export function change(fn, { redraw = true } = {}) {
  if (!ready()) return;
  const before = snapshot();
  fn();
  const after = snapshot();
  if (after === before) return;
  S.montage.undo.push({ from: after, to: before });
  if (S.montage.undo.length > 200) S.montage.undo.shift();
  S.montage.redo = [];
  applied = document.activeElement;
  persist();
  if (redraw) { compose(); if (holding) late = {}; else renderMix(); }
}

// ------------------------------------------------------------------ un numero appena scritto
// Un numero vale quando si lascia il campo, cioè quando si sta già premendo un altro comando. Ridisegnare in quel momento toglieva da sotto
// il puntatore ciò che si premeva, e il gesto andava perso; dove il gesto ridisegna per primo (una clip, la scala dei tempi), in Firefox e
// WebKit andava perso il numero. Perciò il numero vale appena si preme altrove e il disegno aspetta la fine del gesto: il clic e il fuoco
// passano allora ai comandi nuovi, perché quelli vecchi conoscono ancora la clip di prima.
let holding = false; // si sta lasciando il campo: change() non ridisegna
let late = null; // un disegno aspetta la fine del gesto; arrow: il campo di cui si è premuta la freccetta
let released = null; // la fine di un gesto senza clic (timer)
const NUMBER = '#hsMix input[type=number]';
const written = () => { const f = document.activeElement; return f && f.matches(NUMBER) && f.value !== f.defaultValue ? f : null; };
/**
 * Per ritrovare un comando dopo il ridisegno: lo stesso id, oppure lo stesso nome e lo stesso posto fra i comandi con quel nome. Nella scheda
 * Clip dev'essere ancora della stessa clip: se nel frattempo ne è stata scelta un'altra, ciò che si scrive o si preme cambierebbe quella.
 */
function twin(n) {
  const clip = x => { const i = x.closest('#hsInspector'); return i && i.dataset.of; }, of = clip(n);
  const mine = x => (x && clip(x) === of ? x : null);
  if (n.id) return () => mine(document.getElementById(n.id));
  const name = x => JSON.stringify([x.dataset, x.getAttribute('aria-label') || ((x.labels && x.labels[0]) || x).textContent]);
  const key = name(n), same = () => [...document.querySelectorAll(`#hsMix ${n.tagName}`)].filter(x => name(x) === key);
  const before = same(), i = before.indexOf(n);
  return () => { const now = same(); return now.length === before.length ? mine(now[i]) : null; };
}
/** Il fuoco a un comando; un numero è già selezionato, pronto da riscrivere. */
const enter = n => { n.focus({ preventScroll: true }); if (n.matches(NUMBER)) n.select(); };
/** Il disegno che aspettava: il fuoco resta dov'era. */
function drawLate() {
  if (!late) return;
  const { arrow } = late, a = arrow || document.activeElement;
  const find = a && a.closest('#hsMix *') && twin(a);
  draw();
  const n = find && find();
  if (!n) return;
  enter(n);
  if (!arrow) return;
  // Il passo della freccetta si aggiunge al valore di adesso, che il campo premuto non mostrava ancora.
  n.value = +(+n.value + (arrow.value - arrow.defaultValue)).toFixed(4);
  n.dispatchEvent(new Event('change', { bubbles: true }));
}
/** Con il dito forse si vuole solo scorrere: si aspetta il tocco (mousedown), tranne dove il gesto comincia appena si appoggia. */
function leaveNumber(e) {
  clearTimeout(released); // un gesto nuovo: il disegno rimasto dal precedente aspetta anche questo
  const f = written();
  if (!f || e.button || e.target === f || !e.target.closest('#hsMix')) return;
  if (e.pointerType && e.pointerType !== 'mouse' && !e.target.closest('.hs-clip, .hs-ruler, .hs-dock-handle, input[type=range]')) return;
  leave(f);
}
/** Il numero vale; il disegno lo fa chi fa uscire dal campo. */
function leave(f) {
  holding = true;
  f.blur();
  holding = false;
}
/** Esc e Ctrl+rotella ridisegnano senza far uscire dal campo: il numero scritto a metà vale prima. */
function settle() {
  const f = written();
  if (f) { leave(f); f.focus({ preventScroll: true }); }
}
for (const down of ['pointerdown', 'mousedown']) window.addEventListener(down, leaveNumber, true);
// Al clic si ridisegna subito: ciò che si scrive o si preme un attimo dopo, anche su un computer lento, trova già i comandi nuovi.
window.addEventListener('click', e => {
  const t = late && e.target.closest('#hsMix button, #hsMix summary, #hsMix label, #hsMix input'), c = t && (t.control || t);
  if (!c || c.matches('select')) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const find = c !== late.arrow && twin(c);
  drawLate();
  const n = find && find();
  if (n) { if (n.matches('button, summary, [type=checkbox]')) n.click(); else enter(n); }
}, true);
// Senza un clic (il pulsante lasciato altrove, o premuto dove non c'è un comando), appena il gesto è finito. Un elenco a discesa aperto si
// chiuderebbe: si aspetta la scelta, o il gesto dopo.
for (const up of ['pointerup', 'mouseup', 'pointercancel']) window.addEventListener(up, () => {
  if (!late) return;
  clearTimeout(released);
  released = setTimeout(() => { const a = document.activeElement; if (!a || !a.matches('#hsMix select')) drawLate(); });
}, true);
// La freccetta di un altro campo: anche lei a gesto finito. In WebKit vale già mentre la si preme, e ridisegnare lì faceva chiudere il browser.
window.addEventListener('change', e => {
  if (!late || holding || !e.target.matches(NUMBER)) return;
  e.stopImmediatePropagation();
  late.arrow = e.target;
}, true);
// Tab: nessun gesto da aspettare. Si ridisegna subito e si riparte dallo stesso campo, quello nuovo.
window.addEventListener('keydown', e => {
  const f = e.key === 'Tab' && (late ? document.activeElement : written());
  if (!f || !f.closest('#hsMix *')) return;
  const find = twin(f);
  f.blur();
  drawLate();
  const n = find();
  if (n) n.focus({ preventScroll: true });
}, true);

// ------------------------------------------------------------------ il comando in uso
// Ogni ridisegno sostituisce i comandi, compreso quello che si sta usando. Perso il fuoco, i tasti erano della clip selezionata: dopo un clic
// sul volume ← la spostava, Canc la eliminava. Il fuoco passa perciò al comando nuovo (renderMix). Un ridisegno che arriva da solo, invece,
// aspetta (renderAround): a ogni giro di «Ripeti» interrompeva un trascinamento, o un numero scritto a metà.
const SLIDER = '#hsMix input[type=range]', LIST = '#hsMix select';
let held = null, letGo = null; // ciò che si tiene premuto, e la fine del gesto (timer): dopo pointerup arrivano ancora change e clic
let pointed = null, finger = false; // l'elenco che si usa con il mouse; se si è premuto con il dito
let applied = null; // da dove è stata fatta l'ultima modifica
let waiting = false; // un ridisegno arrivato da solo aspetta
let choosing = false; // un elenco sta ancora dando la sua scelta
const listOpen = () => { try { return document.activeElement.matches('#hsMix select:open'); } catch (x) { return false; } }; // un browser che non sa dirlo
const inHand = () => !!held || !!written() || listOpen();
window.addEventListener('pointerdown', e => {
  clearTimeout(letGo);
  finger = e.pointerType !== 'mouse';
  pointed = e.target.closest(LIST);
  held = !e.button && !pointed && e.target.closest('#hsMix') ? e.target : null; // aperto un elenco, non si sa quando si lascia il pulsante
}, true);
const free = () => { if (waiting && !late && !inHand() && S.view === 'montaggio') renderMix(); };
for (const up of ['pointerup', 'pointercancel']) window.addEventListener(up, () => { clearTimeout(letGo); letGo = setTimeout(() => { held = null; free(); }); }, true);
window.addEventListener('click', () => { held = null; }, true); // ciò che il clic fa partire non ha niente da aspettare
window.addEventListener('focusout', () => { if (waiting) setTimeout(free); }, true);
// Un elenco chiuso senza scegliere ha ancora il fuoco: lo dice il tasto che si lascia, o il mouse che torna sulla pagina.
for (const back of ['keyup', 'pointermove']) window.addEventListener(back, () => { if (waiting && document.activeElement.matches(LIST)) setTimeout(free); }, true);
window.addEventListener('focusin', e => { if (e.target !== pointed) pointed = null; }, true);
window.addEventListener('change', e => {
  const f = e.target;
  // In WebKit un elenco tolto mentre gestisce ancora il suo tasto può far chiudere la pagina: si ridisegna a evento finito. Se intanto lo si è
  // riaperto (un computer lento), quando lo si chiude.
  if (f.matches(LIST)) {
    const open = listOpen();
    choosing = true;
    setTimeout(() => { choosing = false; if (waiting && !held && (open || !listOpen()) && S.view === 'montaggio') renderMix(); });
  }
  if (!f.matches(`${NUMBER}, ${SLIDER}`)) return;
  // Un campo svuotato non è un numero, e torna quello di prima. Valeva zero: con Canc, sul numero selezionato, si toglieva quasi tutta la clip.
  if (!f.value) { f.value = f.defaultValue; e.stopImmediatePropagation(); return; }
  if (f.matches(NUMBER)) f.defaultValue = f.value; // vale: non è più scritto a metà
  if (f === held) f.focus({ preventScroll: true }); // Safari non dà il fuoco a un cursore premuto, né Firefox a un numero di cui si preme la freccetta
}, true);
// In Chromium la rotella cambia il numero che ha il fuoco: non quello rimasto lì dopo averlo applicato, se si vuole solo scorrere.
window.addEventListener('wheel', e => { if (e.target === applied && applied.matches(NUMBER) && !written()) applied.blur(); }, { capture: true, passive: true });
/**
 * Il tasto è del campo in cui lo si preme? Cursori, numeri, caselle ed elenchi non usano Esc, Ctrl+Z e Alt+frecce, i primi due nemmeno Spazio:
 * restano del Montaggio, e regolato un volume si ascolta e si annulla come sempre. Un numero che si sta scrivendo o un elenco aperto li usano tutti.
 */
function ofField(e) {
  const f = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
  if (!f || written() || listOpen() || !f.matches(`${NUMBER}, ${SLIDER}, ${LIST}, #hsMix [type=checkbox]`)) return !!f;
  if (e.ctrlKey || e.metaKey) return f.matches(NUMBER) && f !== applied; // un numero ancora da cambiare ha il suo Ctrl+Z
  if (e.key === ' ') return f !== pointed && !f.matches(`${NUMBER}, ${SLIDER}`); // scelto dall'elenco con il mouse, si vuole ascoltare
  return e.key !== 'Escape' && !(e.altKey && /^Arrow(Left|Right)$/.test(e.key));
}

/** Un altro documento: niente da annullare, e niente di ciò che il cambio ha interrotto. Un numero scritto aspettandolo era di una clip di prima. */
export function resetMontageHistory() {
  S.montage.undo = []; S.montage.redo = []; S.montage.selected = null;
  hideDragInfo(); hideInfo(); hideGuide();
  const f = written();
  if (f) f.value = f.defaultValue;
}

export const editOf = id => S.project.edits[id] || {};
export function setEdit(id, patch) {
  const e = { ...editOf(id), ...patch };
  for (const k of Object.keys(e)) if (e[k] === undefined || e[k] === null) delete e[k];
  if (Object.keys(e).filter(k => k !== 'take').length) S.project.edits[id] = e; else delete S.project.edits[id];
}

// ------------------------------------------------------------------ rendering
let buffers = new Map();
let buffersFor = null;

async function ensureBuffers(tl) {
  const key = tl.clips.map(c => c.source).filter(Boolean).sort().join('|');
  if (key === buffersFor) return buffers;
  buffers = await loadBuffers(tl);
  buffersFor = key;
  return buffers;
}

/**
 * Ridisegna tutto. Cursori, numeri ed elenchi restano in uso; pulsanti e caselle solo se li si usa con la tastiera: dopo un clic Spazio fa
 * ancora ascoltare. Chi sta scrivendo un numero non ha chiesto niente: si aspetta.
 */
export function renderMix() {
  if (choosing) { waiting = true; return; }
  if (written()) { renderAround(); return; }
  const a = document.activeElement, used = a && a.matches(`${NUMBER}, ${SLIDER}, ${LIST}`) ? a : keyboardAt();
  const find = used && used.closest('#hsMix *') && twin(used);
  draw();
  const n = find && find();
  if (!n) return;
  if (used === pointed) pointed = n;
  if (used === applied) applied = n;
  if (finger && n === applied && n.matches(NUMBER)) return; // confermato il numero, la tastiera sullo schermo si chiude
  enter(n);
}
/**
 * Un ridisegno che arriva da solo: l'ascolto parte o finisce, una misura è pronta, la finestra cambia. Se si ha qualcosa in mano aspetta che
 * si finisca, e intanto cambiano solo i comandi dell'ascolto.
 */
function renderAround() {
  waiting = inHand();
  if (!waiting) { renderMix(); return; }
  const now = h('div', {}, toolbar(S.timeline, !!S.player && !S.player.ended), dock(S.timeline));
  for (const q of ['.hs-transport', '#hsInspLoop', '#hsInspSolo', '#hsAdaptListen']) {
    const o = document.querySelector('#hsMix ' + q), n = now.querySelector(q);
    if (o && n && o.outerHTML !== n.outerHTML) o.replaceWith(n);
  }
  updateClock();
}
function draw() {
  late = null; waiting = false;
  const el = $('#hsMix');
  if (!el || !S.project) return;
  const tl = S.timeline || compose();
  const pps = S.montage.pps;
  const oldSc = el.querySelector('.hs-scroller');
  const scrollLeft = oldSc ? oldSc.scrollLeft : 0, scrollTop = oldSc ? oldSc.scrollTop : 0;
  const oldBody = el.querySelector('.hs-dock-body');
  const dockScroll = oldBody ? [oldBody.dataset.tab, oldBody.scrollTop] : null;
  el.innerHTML = '';
  const playing = S.player && !S.player.ended;

  el.append(toolbar(tl, playing));

  // Linea del tempo: un'area con scorrimento proprio. Scala dei tempi e brani
  // restano in alto (sticky), le intestazioni delle tracce a sinistra; lo
  // scorrimento orizzontale è uno solo per scala, brani e clip.
  const missing = tl.missing || [];
  const width = Math.ceil(Math.max(tl.duration * pps, ...missing.map(m => missingEnd(m, pps) * pps))) + 80;
  const lanes = h('div', { class: 'hs-lanes', style: `width:${width}px` });
  const ruler = h('div', { class: 'hs-ruler', id: 'hsRuler', title: uiText('Fai clic (o trascina) per spostare la testina: da qui parte l\'ascolto') });
  // Graduazioni: le stesse per la scala dei tempi e per la griglia (un solo calcolo, t × pps).
  const ticks = rulerTicks(tl.duration, pps);
  for (const s of ticks.major) ruler.append(h('span', { class: 'hs-tick-label', style: `left:${s * pps}px` }, ticks.step < 1 ? fmtTime(s) : fmtTime(s).replace(/\.\d$/, '')));
  for (const s of ticks.major) ruler.append(h('i', { class: 'hs-tick', 'data-t': String(s), style: `left:${s * pps}px`, 'aria-hidden': 'true' }));
  for (const s of ticks.minor) ruler.append(h('i', { class: 'hs-tick hs-tick-minor', 'data-t': String(s), style: `left:${s * pps}px`, 'aria-hidden': 'true' }));
  ruler.addEventListener('pointerdown', onRulerDown);
  // Intervallo dell'ascolto ripetuto, visibile sulla scala dei tempi.
  if (playing && S.montage.listen && S.montage.listen.kind === 'loop') ruler.append(h('div', { class: 'hs-loop-band', id: 'hsLoopBand', style: `left:${S.montage.listen.from * pps}px;width:${(S.montage.listen.until - S.montage.listen.from) * pps}px`, title: uiText('Intervallo ripetuto') }));
  const sec = h('div', { class: 'hs-sections' });
  for (const s of tl.sections) sec.append(h('span', { class: `hs-sec hs-sec-${s.kind}`, style: `left:${s.start * pps}px;width:${Math.max(2, (s.end - s.start) * pps)}px`, title: s.label }, s.kind === 'brano' ? s.label.replace(uiText('Brano '), '') : ''));
  lanes.append(h('div', { class: 'hs-tl-head' }, ruler, sec));
  // Griglia verticale discreta, dietro le clip (non tocca le forme d'onda): stesse graduazioni della scala.
  lanes.append(h('div', { class: 'hs-grid', id: 'hsGrid', 'aria-hidden': 'true' },
    ...ticks.major.map(s => h('i', { class: 'hs-grid-line', 'data-t': String(s), style: `left:${s * pps}px` })),
    ...ticks.minor.map(s => h('i', { class: 'hs-grid-line hs-grid-minor', 'data-t': String(s), style: `left:${s * pps}px` }))));
  // Clip sovrapposte nella stessa traccia: righe diverse, così restano visibili e selezionabili.
  // I segnaposto occupano solo lo spazio visivo (la scena per gli ambienti), mai tempo audio.
  const rows = {};
  for (const track of TRACKS) {
    const ends = [];
    const items = [...tl.clips.filter(x => x.track === track), ...missing.filter(m => m.track === track)].sort((a, b) => a.start - b.start);
    for (const c of items) {
      let r = ends.findIndex(e => e <= c.start + 0.001);
      if (r < 0) { r = ends.length; ends.push(0); }
      ends[r] = c.cue && c.id.startsWith('m-') ? missingEnd(c, pps) : c.start + c.duration;
      c.row = r;
    }
    rows[track] = Math.max(1, ends.length);
  }
  ROW_H = rowHeight(TRACKS.reduce((n, t) => n + rows[t], 0));
  // Volume nel tempo: la riga della clip in modifica si allarga temporaneamente.
  const envC = S.montage.envEdit && tl.clips.find(c => c.id === S.montage.envEdit && c.source);
  if (S.montage.envEdit && !envC) { S.montage.envEdit = null; S.montage.envSel = null; }
  // Quanto si allarga: lo spazio libero della timeline se c'è, fra ENV_CLIP_MIN ed ENV_CLIP_MAX di clip (poi la
  // timeline scorre: sugli schermi bassi la curva resta alta abbastanza da regolare il volume in verticale).
  if (envC) {
    const bar = $('#hsMixBar'), dockH = S.montage.dockOpen === false ? DOCK_STRIP : dockHeight();
    const ref = voiceRefShown(envC, tl) ? refHeight() : 0;
    const free = mixHeight() - ((bar && bar.offsetHeight) || 52) - HEAD_EXTRA - dockH - TRACKS.reduce((n, t) => n + rows[t] * ROW_H + 8, 0) - ref;
    envRow = { track: envC.track, row: envC.row || 0, ref, extra: envFix != null ? envFix : Math.max(envMinExtra(), Math.min(envMaxExtra(), Math.floor(free))) };
  } else envRow = null;
  const laneH = track => rows[track] * ROW_H + 8 + (envRow && envRow.track === track ? envRow.extra + envRow.ref : 0);
  for (const track of TRACKS) {
    const lane = h('div', { class: `hs-lane hs-lane-${track}` + (effectiveTrackGain(track) === 0 ? ' hs-lane-silent' : ''), 'data-track': track, style: `height:${laneH(track)}px` });
    for (const c of tl.clips.filter(x => x.track === track)) lane.append(clipEl(c, pps));
    for (const m of missing.filter(x => x.track === track)) lane.append(missingEl(m, pps));
    if (envRow && envRow.ref && envRow.track === track) lane.append(voiceRefEl(envC, tl, pps));
    lanes.append(lane);
  }
  lanes.append(h('div', { class: 'hs-playhead', id: 'hsPlayhead', style: `left:${S.seek * pps}px` }));
  lanes.addEventListener('pointerdown', onPointerDown);

  const headers = h('div', { class: 'hs-track-labels' }, h('div', { class: 'hs-tl-corner' }, h('div', { class: 'hs-ruler-spacer' }), h('div', { class: 'hs-sections-spacer' })),
    ...TRACKS.map(track => {
      const m = S.project.mix;
      // Nome della fascia del riferimento nella colonna dei nomi, alla sua altezza: non copre la forma d'onda.
      const refName = envRow && envRow.ref && envRow.track === track ? h('span', { class: 'hs-voice-ref-label', 'aria-hidden': 'true', title: uiText('Voce · riferimento: la forma d’onda della voce nello stesso tratto, solo da guardare'),
        style: `top:${rowTop(track, envRow.row) - envRow.ref}px;height:${envRow.ref - 6}px`, html: sicon('mic') + uiText('<span>Voce · riferimento</span>') }) : null;
      return h('div', { class: 'hs-track-label' + (refName ? ' hs-has-ref' : ''), 'data-track': track, style: `height:${laneH(track)}px` }, refName,
        h('div', { class: 'hs-row' }, h('span', { class: 'hs-track-name', title: TRACK_HINT[track], html: sicon(TRACK_ICON[track]) + `<span>${TRACK_LABEL[track]}</span>` }),
          h('button', { type: 'button', class: 'hs-ms' + (m.mute[track] ? ' on' : ''), title: uiText`Silenzia ${TRACK_LABEL[track]}`, 'aria-pressed': String(!!m.mute[track]), 'data-mute': track, onclick: () => change(() => { m.mute[track] = !m.mute[track]; }) }, 'M'),
          h('button', { type: 'button', class: 'hs-ms hs-solo' + (m.solo[track] ? ' on' : ''), title: uiText`Ascolta solo ${TRACK_LABEL[track]}`, 'aria-pressed': String(!!m.solo[track]), 'data-solo': track, onclick: () => change(() => { m.solo[track] = !m.solo[track]; }) }, 'S')),
        h('input', { type: 'range', min: '0', max: '1.5', step: '0.05', value: m[track], 'aria-label': uiText`Volume ${TRACK_LABEL[track]}`, title: fmtDb(m[track]),
          // Durante il trascinamento cambia solo l'ascolto; al rilascio la modifica entra nella cronologia.
          oninput: e => { e.target.title = fmtDb(+e.target.value); if (S.player && effectiveTrackGain(track) > 0) S.player.setTrackGain(track, +e.target.value); },
          onchange: e => change(() => { m[track] = +e.target.value; }, { redraw: false }) }));
    }));
  const scroller = h('div', { class: 'hs-scroller', id: 'hsScroller' }, h('div', { class: 'hs-tl-inner' }, headers, lanes));
  scroller.addEventListener('wheel', e => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.25 : 0.8, e.clientX); } }, { passive: false });
  // Niente da montare (nessun brano, nessun suono aggiunto): che cosa succederà qui e da dove si comincia.
  // La linea del tempo resta: si possono già aggiungere suoni liberi.
  if (!S.resolved.brani.length && !(S.project.freeClips || []).length) scroller.append(mixBlank());
  el.append(h('div', { class: 'hs-timeline', id: 'hsTimeline', style: `--hs-row:${ROW_H}px` }, scroller));
  scroller.scrollLeft = scrollLeft; scroller.scrollTop = scrollTop;
  scroller.addEventListener('scroll', placeGuideTag, { passive: true });
  // Guida persistente: il punto selezionato della curva, nel tempo della composizione.
  guideT = null;
  const gt = envC && S.montage.envSel != null ? envGuideTime(envC) : null;
  if (gt != null) showGuide(gt);
  showMixStatus();

  // Spazio di lavoro inferiore: una sola area con tre schede (Clip, Mix e trattamenti, Composizione).
  el.append(dock(tl));
  if (dockScroll) { const b = el.querySelector('.hs-dock-body'); if (b && b.dataset.tab === dockScroll[0]) b.scrollTop = dockScroll[1]; }
  if (fitDock(el)) return;
  // Righe ancora troppo alte per lo spazio reale (barra a capo, messaggi): si riducono, fino al minimo; oltre, la timeline scorre.
  const over = scroller.scrollHeight - scroller.clientHeight;
  const total = TRACKS.reduce((n, t) => n + rows[t], 0);
  // Riga allargata del volume nel tempo che non ci sta (stima superata dalla disposizione reale): si riduce lei per prima.
  if (over > 1 && envRow && envRow.extra > envMinExtra() && !renderMix.envFitting) {
    envFix = Math.max(envMinExtra(), Math.floor(envRow.extra - over));
    renderMix.envFitting = true;
    try { renderMix(); } finally { renderMix.envFitting = false; envFix = null; }
    return;
  }
  if (over > 1 && ROW_H > ROW_MIN && !renderMix.fitting) {
    rowFix = Math.max(ROW_MIN, ROW_H - Math.ceil(over / total));
    renderMix.fitting = true;
    try { renderMix(); } finally { renderMix.fitting = false; rowFix = null; }
    return;
  }
  if (S.project.post.levelVoices && S.project.takes.some(t => t.lufs === undefined)) {
    ensureTakeLoudness(S.project).then(ch => { if (ch && S.view === 'montaggio') { compose(); renderAround(); } });
  }

  // In modifica del volume nel tempo la clip resta in vista (in verticale) anche quando la disposizione cambia.
  // Lo stesso per la clip selezionata quando il pannello ha cambiato altezza (selezione, scheda, modalità).
  const sel = !envC && S.montage.selected && renderMix.lastKey !== dockKey() && scroller.querySelector(`.hs-clip[data-clip="${CSS.escape(S.montage.selected)}"]`);
  renderMix.lastKey = dockKey();
  if (sel) revealClip(sel);
  if (envRow && envC) {
    const n = scroller.querySelector(`.hs-clip[data-clip="${CSS.escape(envC.id)}"]`);
    const head = (scroller.querySelector('.hs-tl-head') || {}).offsetHeight || 0;
    if (n) {
      // Con il riferimento della voce resta in vista anche la fascia, sopra la clip.
      const r = n.getBoundingClientRect(), v = scroller.getBoundingClientRect();
      const top = r.top - envRow.ref;
      if (r.bottom > v.bottom) scroller.scrollTop += Math.min(r.bottom - v.bottom + 4, top - v.top - head);
      else if (top < v.top + head) scroller.scrollTop -= v.top + head - top + 4;
    }
  }
  if (hooks.updateStatusInfo) hooks.updateStatusInfo();
  ensureBuffers(tl).then(() => drawWaves(tl)).catch(e => setMixStatus(uiText('Forme d\'onda non disponibili: ') + e.message, 'error'));
}

/** Larghezza delle intestazioni delle tracce (bloccate a sinistra dentro l'area che scorre). */
const labelsWidth = () => { const l = document.querySelector('#hsScroller .hs-track-labels'); return l ? l.offsetWidth : 0; };
/** Larghezza visibile delle clip (area che scorre meno le intestazioni). */
const lanesView = sc => Math.max(40, sc.clientWidth - labelsWidth());

/** Scala dei tempi: clic o trascinamento spostano la testina (anche con la timeline scorsa in verticale). */
function onRulerDown(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const ruler = e.currentTarget;
  const at = ev => (ev.clientX - ruler.getBoundingClientRect().left) / S.montage.pps;
  const wasPlaying = !!(S.player && !S.player.ended);
  if (wasPlaying) stopPlayback();
  S.seek = Math.max(0, Math.min(S.timeline.duration, at(e)));
  updateClock();
  ruler.setPointerCapture(e.pointerId);
  const move = ev => { S.seek = Math.max(0, Math.min(S.timeline.duration, at(ev))); updateClock(); };
  const up = () => {
    ruler.removeEventListener('pointermove', move); ruler.removeEventListener('pointerup', up); ruler.removeEventListener('pointercancel', up);
    if (wasPlaying) startPlayback(S.seek); else renderMix();
  };
  ruler.addEventListener('pointermove', move); ruler.addEventListener('pointerup', up); ruler.addEventListener('pointercancel', up);
}

/**
 * Controlli principali, in una sola barra che resta in vista scorrendo:
 * annulla/ripeti, ascolto e posizione, zoom, aggiungi un suono, volume
 * generale, materiali da controllare, aiuto, esportazione.
 */
function toolbar(tl, playing) {
  const master = S.project.mix.master;
  const sep = () => h('span', { class: 'hs-tool-sep', 'aria-hidden': 'true' });
  return h('div', { class: 'hs-mix-bar', id: 'hsMixBar' },
    h('h2', { class: 'hs-sr' }, uiText('Montaggio')),
    h('div', { class: 'hs-mix-tools', role: 'toolbar', 'aria-label': uiText('Controlli del montaggio') },
      h('button', { class: 'hs-tool', type: 'button', id: 'hsUndoMix', disabled: !S.montage.undo.length, title: uiText`Annulla la modifica di montaggio (Ctrl+Z)${S.montage.undo.length ? ' — ' + S.montage.undo.length + uiText(' disponibili') : ''}`, 'aria-label': uiText('Annulla la modifica di montaggio'), html: sicon('undo'), onclick: undo }),
      h('button', { class: 'hs-tool', type: 'button', id: 'hsRedoMix', disabled: !S.montage.redo.length, title: uiText`Ripeti (Ctrl+Y)${S.montage.redo.length ? ' — ' + S.montage.redo.length + uiText(' disponibili') : ''}`, 'aria-label': uiText('Ripeti la modifica di montaggio'), html: sicon('redo'), onclick: redo }),
      sep(),
      h('div', { class: 'hs-transport', role: 'group', 'aria-label': uiText('Ascolto') },
        h('button', { class: 'btn btn-primary btn-sm hs-play', id: 'hsPlayBtn', type: 'button', title: uiText('Ascolta dalla testina (Spazio)'), onclick: togglePlay, html: (playing ? sicon('stop') : sicon('play')) + `<span>${playing ? uiText('Ferma') : uiText('Ascolta')}</span>` }),
        h('span', { class: 'hs-clock', id: 'hsClock', title: uiText('Posizione della testina / durata della composizione') }, `${fmtTime(S.seek)} / ${fmtTime(tl.duration)}`),
        h('div', { class: 'hs-master-meter', title: uiText('Picco del mix durante l\'ascolto'), 'aria-hidden': 'true' }, h('div', { id: 'hsMasterFill' }), h('span', { id: 'hsClipLed' })),
        h('span', { class: 'hs-peak-label', id: 'hsPeakLabel', role: 'status' }),
        playing && S.montage.listen ? listenFlag(S.montage.listen) : null),
      sep(),
      h('button', { class: 'hs-tool', type: 'button', id: 'hsZoomOut', title: uiText('Riduci lo zoom (Ctrl+rotella)'), 'aria-label': uiText('Riduci lo zoom'), html: sicon('zoomOut'), onclick: () => zoom(1 / 1.5) }),
      h('button', { class: 'hs-tool', type: 'button', id: 'hsZoomFit', title: uiText('Adatta alla finestra'), onclick: zoomFit }, uiText('Adatta')),
      h('button', { class: 'hs-tool', type: 'button', id: 'hsZoomIn', title: uiText('Aumenta lo zoom'), 'aria-label': uiText('Aumenta lo zoom'), html: sicon('zoomIn'), onclick: () => zoom(1.5) }),
      sep(),
      h('button', { class: 'hs-tool hs-tool-text', type: 'button', id: 'hsAddSound', 'aria-label': uiText('Aggiungi un suono'), title: uiText('Aggiungi un suono dalla biblioteca nel punto della testina'), onclick: addFreeSound, html: sicon('library') + uiText('<span>Aggiungi un suono</span>') }),
      h('span', { class: 'hs-tool-grow' }),
      checksButton(tl),
      masterControl(master),
      h('button', { class: 'hs-tool' + (S.montage.popover === 'help' ? ' on' : ''), type: 'button', id: 'hsHelpBtn', title: uiText('Aiuto: come si monta, segni della timeline, scorciatoie'), 'aria-label': uiText('Aiuto del Montaggio'), 'aria-expanded': String(S.montage.popover === 'help'), 'aria-controls': 'hsHelp', html: sicon('help'), onclick: () => togglePopover('help') }),
      h('button', { class: 'btn btn-primary btn-sm', id: 'hsExportAudio', type: 'button', 'aria-label': uiText('Esporta l\'audio'), title: uiText('Esporta la composizione: WAV master, MP3 narrazione, MP3 voce'), onclick: async () => { const from = keyboardAt(); stopPlayback(); if (await hooks.audioReady()) openExportDialog({ change, setStatus: setMixStatus, from }); }, html: icon('download') + uiText('<span>Esporta l\'audio…</span>') })),
    S.montage.popover === 'help' ? helpPopover() : S.montage.popover === 'checks' && tl.warnings.length ? checksPopover(tl) : null);
}
// ------------------------------------------------------------------ spazio di lavoro inferiore
// Una sola area con tre schede che condividono lo stesso spazio (come Appunti
// e Partitura nella Scrittura): Clip, Mix e trattamenti, Composizione.
// Richiudibile; l'altezza si regola con la maniglia (o con le frecce).
// Selezionare una clip non cambia scheda: se si sta lavorando su Mix o
// Composizione, la scheda Clip mostra il nome della clip selezionata e basta
// un clic per aprirla. Nessuno scorrimento automatico della vista.
const DOCK_TABS = [['clip', 'Clip', 'hsTabClip'], ['mix', uiText('Mix e trattamenti'), 'hsTabMix'], ['comp', uiText('Composizione'), 'hsTabComp']];
const nComma = v => String(+(+v).toFixed(2)).replace('.', uiText(','));
function selectedName(tl) {
  const id = S.montage.selected;
  if (!id) return '';
  const m = (tl.missing || []).find(x => x.id === id);
  if (m) return m.label + uiText(' (da reperire)');
  const c = tl.clips.find(x => x.id === id);
  return c ? c.label : '';
}
function compSummary(tl) {
  const mix = S.project.mix;
  const orphans = (tl.unusedEdits || []).length;
  const lost = M.missingMaterials(S.project).length;
  return uiText`intervallo ${nComma(mix.gap)} s · attesa ${nComma(mix.leadIn)} s${orphans ? uiText` · ${orphans} ${orphans === 1 ? uiText('modifica') : uiText('modifiche')} senza clip` : ''}${lost ? ` · ${lost} ${lost === 1 ? uiText('materiale mancante') : uiText('materiali mancanti')}` : ''}`;
}
function dock(tl) {
  const open = S.montage.dockOpen !== false;
  const tab = S.montage.tab || 'clip';
  const sel = selectedName(tl);
  const n = activeTreatments(S.project.post);
  const sub = { clip: sel || uiText('nessuna selezione'), mix: n ? `${n} ${n === 1 ? uiText('attivo') : uiText('attivi')}` : uiText('nessuno attivo'), comp: compSummary(tl) };
  const subId = { clip: 'hsClipSum', mix: 'hsPostCount', comp: 'hsCompSum' };
  const strip = h('div', { class: 'hs-dock-strip' },
    h('div', { class: 'hs-dock-tabs', role: 'tablist', 'aria-label': uiText('Spazio di lavoro del montaggio') },
      ...DOCK_TABS.map(([k, label, id]) => {
        const on = open && tab === k;
        return h('button', {
          type: 'button', role: 'tab', id, 'data-tab': k, class: 'hs-dock-tab' + (on ? ' active' : '') + (k === 'clip' && sel && !on ? ' hs-dock-pending' : ''),
          'aria-selected': String(on), 'aria-controls': 'hsDockBody', tabindex: k === tab ? '0' : '-1',
          title: k === 'clip' && sel && !on ? uiText`Proprietà della clip selezionata: ${sel}` : null,
          onclick: () => showTab(k), onkeydown: tabKeys
        }, h('span', { class: 'hs-dock-tab-name' }, label), h('span', { class: 'hs-dock-tab-sub', id: subId[k] }, sub[k]));
      })),
    h('span', { class: 'hs-panel-flag hs-dock-flag', hidden: !S.montage.bypass }, uiText('Ascolto senza trattamenti')),
    S.montage.noDuck ? h('span', { class: 'hs-panel-flag hs-dock-flag', id: 'hsNoDuckFlag' }, uiText('Ascolto senza abbassamento automatico')) : null,
    h('button', { type: 'button', class: 'hs-tool hs-dock-toggle', id: 'hsDockToggle', 'aria-expanded': String(open), 'aria-controls': 'hsDockBody',
      title: open ? uiText('Chiudi il pannello: più spazio per la timeline') : uiText('Apri il pannello'), 'aria-label': open ? uiText('Chiudi il pannello inferiore') : uiText('Apri il pannello inferiore'),
      html: sicon(open ? 'chevronDown' : 'chevronUp'), onclick: () => { S.montage.dockOpen = !open; renderMix(); const b = $('#hsDockToggle'); if (b) b.focus({ preventScroll: true }); } }));
  if (!open) return h('section', { class: 'hs-dock closed', id: 'hsDock', 'aria-label': uiText('Proprietà e impostazioni del montaggio') }, strip);
  const dh = dockHeight();
  const tabId = DOCK_TABS.find(t => t[0] === tab)[2];
  const body = h('div', { class: 'hs-dock-body', id: 'hsDockBody', role: 'tabpanel', 'aria-labelledby': tabId, 'data-tab': tab },
    tab === 'clip' ? inspector(tl) : tab === 'mix' ? postPanel({ change, measureNow, dropdown }) : compPanel(tl));
  const handle = h('div', { class: 'hs-dock-handle', id: 'hsDockResize', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': uiText('Altezza del pannello inferiore'),
    'aria-valuemin': String(DOCK_MIN), 'aria-valuemax': String(Math.max(DOCK_MIN, mixHeight() - 60 - TL_MIN)), 'aria-valuenow': String(dh),
    title: uiText('Trascina per dare più spazio al pannello o alla timeline (oppure frecce su e giù); doppio clic: altezza automatica'), onpointerdown: onDockResize,
    ondblclick: () => { S.montage.dockH = null; renderMix(); },
    onkeydown: e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); S.montage.dockH = dockHeight() + (e.key === 'ArrowUp' ? 24 : -24); S.montage.dockH = dockHeight(); renderMix(); const hd = $('#hsDockResize'); if (hd) hd.focus({ preventScroll: true }); } } });
  return h('section', { class: 'hs-dock', id: 'hsDock', style: `--hs-dock-h:${dh}px`, 'aria-label': uiText('Proprietà e impostazioni del montaggio') }, handle, strip, body);
}
function showTab(k) {
  S.montage.tab = k;
  S.montage.dockOpen = true;
  renderMix();
  const b = document.querySelector(`.hs-dock-tab[data-tab="${k}"]`);
  if (b) b.focus({ preventScroll: true });
}
function tabKeys(e) {
  const keys = DOCK_TABS.map(t => t[0]);
  const i = keys.indexOf(e.currentTarget.dataset.tab);
  const to = e.key === 'ArrowRight' ? keys[(i + 1) % keys.length] : e.key === 'ArrowLeft' ? keys[(i + keys.length - 1) % keys.length] : e.key === 'Home' ? keys[0] : e.key === 'End' ? keys[keys.length - 1] : null;
  if (!to) return;
  e.preventDefault();
  showTab(to);
}
/** Maniglia: trascinando cambia solo l'altezza del pannello; al rilascio le righe si riadattano. */
function onDockResize(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  const handle = e.currentTarget, dockEl = $('#hsDock');
  const y0 = e.clientY, h0 = dockEl.offsetHeight;
  const max = Math.max(DOCK_MIN, mixHeight() - 60 - TL_MIN);
  let hNow = h0;
  handle.setPointerCapture(e.pointerId);
  document.body.classList.add('hs-resizing');
  const move = ev => { hNow = Math.max(DOCK_MIN, Math.min(max, h0 - (ev.clientY - y0))); dockEl.style.setProperty('--hs-dock-h', hNow + 'px'); };
  const up = () => {
    handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
    document.body.classList.remove('hs-resizing');
    if (Math.abs(hNow - h0) > 2) { S.montage.dockH = Math.round(hNow); renderMix(); }
  };
  handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
}

/** Composizione, in una riga: struttura generata dalla partitura, modifiche manuali e ripristino, crediti; sotto, solo se ci sono, materiali mancanti e modifiche senza clip. */
function compPanel(tl) {
  const mix = S.project.mix;
  const edited = tl ? tl.clips.filter(c => c.edited && !c.free).length : 0;
  const free = S.project.freeClips.length;
  const anyEdit = Object.keys(S.project.edits).length > 0 || free > 0;
  // Anche le curve contano come modifiche (prima, con la sola curva, il riepilogo diceva «non più presenti»).
  const curves = tl ? tl.clips.filter(c => !c.free && (c.env || []).length).length : 0;
  const manual = [edited ? uiText`${edited} ${edited === 1 ? uiText('clip modificata') : uiText('clip modificate')} a mano` : '', curves ? `${curves} ${curves === 1 ? uiText('curva del volume') : uiText('curve del volume')}` : '', free ? uiText`${free} ${free === 1 ? uiText('suono aggiunto') : uiText('suoni aggiunti')} a mano` : ''].filter(Boolean).join(', ');
  const field = (label, value, apply, id, title) => h('label', { class: 'hs-field hs-pfield', title }, h('span', {}, label),
    h('span', { class: 'hs-pfield-in' }, h('input', { type: 'number', id, min: '0', max: '20', step: '0.1', value, onchange: e => change(() => apply(+e.target.value || 0)) }), h('span', { class: 'hs-unit' }, 's')));
  const follow = uiText('Valgono per la composizione generata dalla partitura. Le clip modificate a mano le seguono se sono legate a un brano; quelle in posizione autonoma restano dove sono.');
  return h('div', { class: 'hs-comp', id: 'hsCompPanel' },
    h('div', { class: 'hs-insp-row hs-insp-props hs-comp-row' },
      h('div', { class: 'hs-pgroup', role: 'group', 'aria-label': uiText('Struttura') },
        field(uiText('Intervallo fra le registrazioni'), mix.gap, v => { mix.gap = Math.max(0, v); }, 'hsCompGap', follow),
        field(uiText('Attesa iniziale'), mix.leadIn, v => { mix.leadIn = Math.max(0, v); }, 'hsCompLeadIn', follow)),
      h('div', { class: 'hs-pgroup hs-comp-reset', role: 'group', 'aria-label': uiText('Modifiche manuali') },
        h('p', { class: 'hs-hint' }, anyEdit ? manual || uiText('Regolazioni di clip non più presenti') : uiText('Nessuna modifica manuale: è la composizione generata dalla partitura')),
        anyEdit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsResetAll', title: uiText('Toglie spostamenti, tagli, volumi delle clip, curve, sincronizzazioni e suoni aggiunti a mano, e torna alla composizione generata. La conferma elenca che cosa si toglie e che cosa resta; si può annullare.'), onclick: resetAll, html: sicon('reset') + uiText('<span>Ripristina la composizione…</span>') }) : null),
      h('div', { class: 'hs-pgroup hs-comp-credits', role: 'group', 'aria-label': uiText('Crediti sonori') },
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsCreditsBtn', title: uiText('Autori, fonti e licenze dei suoni usati, da citare nella documentazione o nella pubblicazione'), onclick: openCredits, html: sicon('library') + uiText('<span>Crediti sonori…</span>') }))),
    missingPanel(),
    tl && tl.unusedEdits && tl.unusedEdits.length ? orphanEdits(tl.unusedEdits) : null);
}

/** Gruppi delle segnalazioni: riusa le segnalazioni della composizione (tl.warnings). */
const CHECK_GROUPS = [
  ['reperire', uiText('Suoni da reperire'), w => w.type === 'senza-campione'],
  ['mancanti', uiText('Materiali mancanti da un archivio'), w => w.type === 'materiale-mancante'],
  ['sincronizzare', uiText('Suoni da sincronizzare'), w => w.type === 'da-sincronizzare'],
  ['altro', uiText('Altre segnalazioni'), () => true]
];
function checksButton(tl) {
  const n = tl.warnings.length;
  if (!n) return h('span', { class: 'hs-checks-ok', id: 'hsChecksBtn', title: uiText('Nessuna segnalazione'), html: sicon('check') + uiText('<span>Nulla da controllare</span>') });
  const open = S.montage.popover === 'checks';
  return h('button', { class: 'hs-tool hs-tool-text hs-checks-btn' + (open ? ' on' : ''), type: 'button', id: 'hsChecksBtn', 'aria-expanded': String(open), 'aria-controls': 'hsChecks', title: uiText('Materiali e situazioni da controllare prima di esportare'), onclick: () => togglePopover('checks'), html: sicon('alert') + uiText`<span>${n} da controllare</span>` });
}
/** Clip (o segnaposto) a cui porta una segnalazione, se c'è. */
function checkTarget(w, tl) {
  const has = id => tl.clips.some(c => c.id === id) || (tl.missing || []).some(m => m.id === id);
  if (w.type === 'senza-campione' && w.cue && has('m-' + w.cue)) return 'm-' + w.cue;
  for (const id of [w.clip, w.cue && 'c-' + w.cue, w.cue && 'm-' + w.cue, w.brano && 'v-' + w.brano]) if (id && has(id)) return id;
  return null;
}
function checksPopover(tl) {
  const left = [...tl.warnings];
  const groups = CHECK_GROUPS.map(([key, title, test]) => { const items = left.filter(test); for (const w of items) left.splice(left.indexOf(w), 1); return [key, title, items]; }).filter(g => g[2].length);
  return h('div', { class: 'hs-popover hs-checks', id: 'hsChecks', role: 'dialog', 'aria-label': uiText('Da controllare') },
    h('div', { class: 'hs-popover-head' }, h('h3', {}, uiText`Da controllare (${tl.warnings.length})`),
      h('button', { class: 'hs-tool', type: 'button', 'aria-label': uiText('Chiudi'), title: uiText('Chiudi (Esc)'), html: sicon('close'), onclick: () => togglePopover(null) })),
    h('p', { class: 'hs-hint' }, uiText('Scegli una voce per trovarla nella timeline. L\'esportazione resta possibile: prima di esportare un avviso riepiloga i materiali mancanti.')),
    ...groups.map(([key, title, items]) => h('section', { class: 'hs-check-group hs-check-' + key },
      h('h4', {}, `${title} (${items.length})`),
      h('ul', {}, ...items.map(w => {
        if (w.type === 'materiale-mancante') return h('li', { class: 'hs-w-' + w.type },
          h('button', { type: 'button', class: 'hs-check-item', 'data-material': w.material, onclick: () => showMissing(w.material) }, w.text));
        const target = checkTarget(w, tl);
        return h('li', { class: 'hs-w-' + w.type }, target
          ? h('button', { type: 'button', class: 'hs-check-item', 'data-target': target, onclick: () => goToClip(target) }, w.text)
          : h('span', { class: 'hs-check-item' }, w.text));
      })))));
}
/** Seleziona una clip o un segnaposto e lo porta in vista nella timeline (scorrimento interno, solo se serve). */
function goToClip(id) {
  S.montage.popover = null;
  S.montage.selected = id;
  renderMix();
  const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(id)}"]`) || document.querySelector(`.hs-missing[data-missing="${CSS.escape(id.replace(/^m-/, ''))}"]`);
  const sc = $('#hsScroller');
  if (n && sc) {
    const x = n.offsetLeft, vw = lanesView(sc);
    if (x < sc.scrollLeft || x > sc.scrollLeft + vw - 60) sc.scrollLeft = Math.max(0, x - 80);
    const head = (sc.querySelector('.hs-tl-head') || {}).offsetHeight || 0;
    const r = n.getBoundingClientRect(), v = sc.getBoundingClientRect();
    if (r.top < v.top + head) sc.scrollTop -= v.top + head - r.top + 4;
    else if (r.bottom > v.bottom) sc.scrollTop += r.bottom - v.bottom + 4;
    n.focus({ preventScroll: true });
  }
}

function helpPopover() {
  const sec = (title, ...items) => h('section', {}, h('h4', {}, title), h('ul', {}, ...items.map(i => h('li', {}, i))));
  const lg = (cls, text) => h('li', { class: 'hs-lg ' + cls }, h('span', { class: 'hs-lg-mark', 'aria-hidden': 'true' }), h('span', {}, text));
  return h('div', { class: 'hs-popover hs-help', id: 'hsHelp', role: 'dialog', 'aria-label': uiText('Aiuto del Montaggio') },
    h('div', { class: 'hs-popover-head' }, h('h3', {}, uiText('Come si monta')),
      h('button', { class: 'hs-tool', type: 'button', 'aria-label': uiText('Chiudi'), title: uiText('Chiudi (Esc)'), html: sicon('close'), onclick: () => togglePopover(null) })),
    h('div', { class: 'hs-help-cols' },
      sec(uiText('Selezione'), uiText('Clic su una clip (o Tab) per selezionarla: sotto la timeline compaiono i suoi controlli, anche numerici.'), uiText('Esc toglie la selezione; un secondo Esc torna alla Scrittura.'), uiText('Clic sulla scala dei tempi: sposta la testina, da dove parte l\'ascolto.')),
      sec(uiText('Spostare e tagliare'), uiText('Trascina una clip per spostarla; vicino ai bordi delle altre clip e alla testina si aggancia (Alt durante il trascinamento: nessun aggancio).'), uiText('Trascina i bordi sinistro e destro per tagliare l\'inizio e la fine: il taglio non cancella nulla della registrazione.'), uiText('Doppio clic su una clip: Volume nel tempo: curva e punti; le dissolvenze (entrate e uscite graduali) sono forme della curva. Esc torna al montaggio con la clip ancora selezionata.')),
      sec(uiText('Tastiera'), uiText('Spazio: ascolta / ferma.'), uiText('Frecce: sposta la clip di 0,1 s (Maiusc: 1 s).'), uiText('Alt+frecce: accorcia o allunga la fine.'), uiText('Canc: elimina un suono aggiunto a mano (in Volume nel tempo: il punto selezionato).'), uiText('Ctrl+Z / Ctrl+Y: annulla / ripeti le modifiche di montaggio.'), uiText('Ctrl+rotella: zoom.')),
      sec(uiText('Clip modificate e posizioni'), uiText('Una clip modificata a mano (✎) segue ancora il suo brano: se cambiano testo, take o intervalli si sposta con lui e mantiene le modifiche.'), uiText('Una clip in posizione autonoma (⛓, bordo tratteggiato) resta dov\'è: si scollega o si ricollega dal menu ⋯ della clip.'), uiText('«Ripristina la clip» (menu ⋯ della clip) torna alla clip generata e tiene la curva; «Ripristina il volume» (Volume nel tempo, «Altre») toglie solo la curva; «Ripristina la composizione» (scheda Composizione) toglie tutte le modifiche e i suoni aggiunti a mano. Ognuno dice che cosa toglie; tutti si annullano con Ctrl+Z.')),
      sec(uiText('Volume nel tempo'), uiText('Doppio clic sulla clip, oppure «Volume nel tempo» nella scheda Clip: una linea sulla forma d’onda; clic per aggiungere un punto, trascina per spostarlo (Maiusc: solo in verticale). I bordi della clip hanno due controlli propri (tratteggiati = valore mantenuto).'), uiText('Dissolvenze nello stesso editor: «Entrata graduale», «Uscita graduale» e i secondi di ciascuna. Sono legate ai bordi: tagliando la clip, l’entrata resta un’entrata sul nuovo inizio. I punti della curva invece seguono il materiale: tagliando, la curva non si riscala.'), uiText('Frecce su/giù: volume del punto; sinistra/destra: posizione; Canc: elimina il punto; Esc: fine.'), uiText('L’abbassamento automatico degli ambienti è un trattamento a parte (Mix e trattamenti): «Mostra il risultato» dà un’anteprima di tutto insieme.')),
      sec(uiText('Effetti e ambienti'), uiText('Effetto: un evento sonoro inserito in un momento della narrazione (può durare anche a lungo). Ambiente: un suono che accompagna un tratto.'), uiText('Lo stesso suono può fare da effetto o da ambiente: lo decidi tu. La categoria della biblioteca è solo un consiglio.'), uiText('Un suono aggiunto a mano cambia funzione dalla scheda Clip; quello di un’indicazione, dalla Partitura.')),
      sec(uiText('Suoni mancanti e sincronizzazione'), uiText('Un suono da reperire è un segnaposto: non si sente e non cambia la durata. Selezionalo per importare un file o sceglierlo dalla biblioteca.'), uiText('Un effetto in un punto del testo parte da una posizione stimata (contorno tratteggiato): ascolta la voce, ferma la testina sulla parola e usa «Sincronizza alla testina». Una nuova take richiede una nuova sincronizzazione.'), uiText('Il pulsante «da controllare» elenca ciò che manca.')),
      h('section', {}, h('h4', {}, uiText('Segni nella timeline')),
        h('ul', { class: 'hs-legend-list' },
          lg('lg-edited', uiText('✎ modificata a mano: angolo chiaro in alto a sinistra')),
          lg('lg-detached', uiText('⛓ posizione autonoma: bordo tratteggiato')),
          lg('lg-provisional', uiText('posizione stimata, da sincronizzare: contorno ambra tratteggiato')),
          lg('lg-overlap', uiText('voci sovrapposte: righe rosse e bordo rosso')),
          lg('lg-handles', uiText('bordi della clip selezionata: taglio')),
          lg('lg-env', uiText('segni in basso a destra (non maniglie): volume nel tempo, cioè una curva o una dissolvenza del sistema precedente (con «!»: da rivedere)…')),
          lg('lg-duck', uiText('…abbassamento automatico durante la voce (ambienti)')),
          lg('lg-missing', uiText('effetto da reperire (un istante): linea tratteggiata sul momento esatto, con un\'etichetta «Da reperire» di larghezza fissa')),
          lg('lg-missing lg-missing-span', uiText('ambiente da reperire (un tratto): banda rossastra tratteggiata, lunga quanto il tratto a ogni zoom')),
          lg('lg-muted', uiText('traccia o clip silenziata: più chiara (M = silenzia, S = ascolta solo)'))))));
}
function togglePopover(which) {
  S.montage.popover = which && S.montage.popover !== which ? which : null;
  renderMix();
  const target = S.montage.popover === 'help' ? $('#hsHelp') : S.montage.popover === 'checks' ? $('#hsChecks') : null;
  if (target) { target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
  else if (which === null || which) { const b = $(which === 'checks' ? '#hsChecksBtn' : '#hsHelpBtn'); if (b && document.activeElement === document.body) b.focus({ preventScroll: true }); }
}
// Clic fuori da una finestra della barra: si chiude.
document.addEventListener('pointerdown', e => {
  if (!S.montage || !S.montage.popover || S.view !== 'montaggio') return;
  if (e.target.closest('.hs-popover, #hsHelpBtn, #hsChecksBtn, .modal, .hs-library')) return;
  S.montage.popover = null;
  const p = document.querySelector('.hs-popover'); if (p) p.remove();
  for (const b of document.querySelectorAll('#hsHelpBtn, #hsChecksBtn')) { b.classList.remove('on'); b.setAttribute('aria-expanded', 'false'); }
}, true);

/**
 * Volume generale: il guadagno finale della composizione (mix.master). Vale
 * per l'ascolto E per il file esportato: non è un volume di ascolto.
 */
function masterControl(master) {
  return h('label', { class: 'hs-master', title: uiText('Volume generale della composizione: vale per l\'ascolto e per l\'audio esportato') },
    h('span', { class: 'hs-master-icon', html: sicon('volume') }),
    h('span', { class: 'hs-master-name' }, uiText('Volume generale')),
    h('input', { type: 'range', id: 'hsMasterGain', min: '0.1', max: '1.5', step: '0.01', value: master, 'aria-describedby': 'hsMasterHelp',
      oninput: e => { $('#hsMasterValue').textContent = fmtDb(+e.target.value); if (S.player) S.player.setMasterGain(+e.target.value); },
      onchange: e => change(() => { S.project.mix.master = +e.target.value; }) }),
    h('span', { class: 'hs-master-value', id: 'hsMasterValue' }, fmtDb(master)),
    h('span', { class: 'hs-sr', id: 'hsMasterHelp' }, uiText('Livello di tutta la composizione: vale per l\'ascolto e per l\'audio esportato.')));
}

function numField(label, value, apply, id) {
  return h('label', { class: 'hs-field hs-half' }, h('span', {}, label),
    h('input', { type: 'number', id, min: '0', max: '20', step: '0.1', value, onchange: e => change(() => apply(+e.target.value || 0)) }));
}
const niceStep = pps => [0.5, 1, 2, 5, 10, 15, 30, 60].find(s => s * pps >= 70) || 120;
/**
 * Graduazioni della scala dei tempi, usate anche dalla griglia: principali ogni niceStep
 * (almeno 70 px), secondarie a metà solo quando le principali distano almeno 140 px (mai
 * più fitte di 70 px). Posizione = t × pps, come clip, testina e punti della curva.
 */
export function rulerTicks(duration, pps) {
  const step = niceStep(pps), half = step * pps >= 140;
  const major = [], minor = [];
  for (let i = 0; i * step <= duration + step; i++) { major.push(i * step); if (half) minor.push(i * step + step / 2); }
  return { step, major, minor };
}

// ------------------------------------------------------------------ guida temporale
// Linea verticale temporanea che attraversa tutte le tracce all'istante esatto di ciò che si sta
// modificando: il punto selezionato o trascinato della curva (tempo della composizione), il bordo
// iniziale di una clip trascinata, il bordo tagliato. Segue la posizione risultante (aggancio
// compreso). Non è la testina: non la sposta, non cambia l'ascolto, non riceve il puntatore.
// Tratteggiata e scura (la testina è rossa e continua), con l'istante al centesimo sulla riga dei
// brani, sotto la scala dei tempi.
let guideT = null;
const fmtFine = s => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`; };
export function showGuide(t) {
  const lanes = document.querySelector('#hsScroller .hs-lanes');
  if (!lanes || t == null || !Number.isFinite(t)) { hideGuide(); return; }
  guideT = t;
  const x = t * S.montage.pps;
  let g = document.getElementById('hsGuide');
  if (!g) { g = h('div', { class: 'hs-guide', id: 'hsGuide', 'aria-hidden': 'true' }); lanes.append(g); }
  g.style.left = x + 'px';
  g.dataset.t = t.toFixed(3);
  let tag = document.getElementById('hsGuideTag');
  const row = lanes.querySelector('.hs-sections');
  if (!tag && row) { tag = h('span', { class: 'hs-guide-tag', id: 'hsGuideTag', 'aria-hidden': 'true' }); row.append(tag); }
  if (tag) { tag.textContent = fmtFine(t); placeGuideTag(); }
}
export function hideGuide() {
  guideT = null;
  for (const id of ['hsGuide', 'hsGuideTag']) { const n = document.getElementById(id); if (n) n.remove(); }
}
/** L'etichetta resta dentro la parte visibile della timeline (anche vicino ai bordi e scorrendo). */
function placeGuideTag() {
  const tag = document.getElementById('hsGuideTag'), sc = $('#hsScroller');
  if (!tag || !sc || guideT == null) return;
  const x = guideT * S.montage.pps, w = tag.offsetWidth;
  const lo = sc.scrollLeft + 2, hi = sc.scrollLeft + lanesView(sc) - w - 2;
  tag.style.left = Math.max(lo, Math.min(hi, x - w / 2)) + 'px';
}
// ------------------------------------------------------------------ riferimento della voce
// Volume nel tempo di un effetto o di un ambiente: sopra la clip in modifica, una fascia bassa con la
// forma d'onda della voce che si trova davvero nello stesso tratto della composizione (clip della
// traccia Voce: take in uso, posizione, tagli, intervalli, sovrapposizioni), sulla stessa scala t × pps.
// È solo da guardare: non è una traccia, non si sente, non riceve il puntatore, non entra nel progetto.
// Mostra l'ampiezza del segnale come la traccia Voce (volume della clip × dissolvenze × curva della
// voce), prima del volume della traccia, di mute/solo, dell'uniformazione e dei trattamenti: non è il
// mix. Dove non c'è una registrazione non si disegna nulla (fondo neutro); una registrazione silenziosa
// ha il suo fondo tinto e una linea piatta. Le voci sovrapposte sono disegnate ciascuna con la sua
// forma, semitrasparenti (nessuna somma di picchi), con un segno ambra sul tratto in comune.
const REF_TRACKS = ['effetti', 'ambienti'];
const refHeight = () => (window.innerHeight <= 700 ? 28 : 36);
/** Registrazioni della traccia Voce (i brani da registrare non hanno materiale). */
const voiceClips = tl => tl.clips.filter(c => c.track === 'voce' && c.kind === 'voce' && c.source);
/** Il riferimento si può mostrare per questa clip (effetto o ambiente, e c'è almeno una voce registrata). */
export const voiceRefAvailable = (c, tl = S.timeline) => !!c && !!tl && REF_TRACKS.includes(c.track) && voiceClips(tl).length > 0;
/** Il riferimento è mostrato: in modifica del volume nel tempo, se disponibile e non nascosto (predefinito: mostrato). */
const voiceRefShown = (c, tl) => S.montage.voiceRef !== false && voiceRefAvailable(c, tl) && envActive(c.id);
/** Tratti di voce che cadono sulla clip: [{ id, label, from, to, muted }] in secondi della composizione. */
export function voiceSegments(c, tl = S.timeline) {
  const a = c.start, b = c.start + c.duration;
  return voiceClips(tl).filter(v => v.start < b && v.start + v.duration > a)
    .map(v => ({ id: v.id, label: v.label, from: +Math.max(a, v.start).toFixed(3), to: +Math.min(b, v.start + v.duration).toFixed(3), muted: !!v.muted }))
    .sort((p, q) => p.from - q.from);
}
function voiceRefEl(c, tl, pps) {
  const segs = voiceSegments(c, tl);
  const a = c.start, b = c.start + c.duration;
  // Descrizione per i lettori di schermo: dove c'è la voce e dove no (nessuna interpretazione del parlato).
  const parts = [], gaps = [];
  let at = a;
  for (const s of segs) { if (s.from > at + 0.05) gaps.push([at, s.from]); at = Math.max(at, s.to); parts.push(uiText`${s.label.split(' · ')[0]} da ${fmtTime(s.from)} a ${fmtTime(s.to)}`); }
  if (b > at + 0.05) gaps.push([at, b]);
  const desc = uiText`Riferimento della voce, solo da guardare, da ${fmtTime(a)} a ${fmtTime(b)}: ${parts.length ? parts.join('; ') : uiText('nessuna registrazione in questo tratto')}${parts.length && gaps.length ? uiText`; senza voce: ${gaps.map(([p, q]) => `${fmtTime(p)}–${fmtTime(q)}`).join(', ')}` : ''}.`;
  const H = envRow.ref - 6;
  return h('div', { class: 'hs-voice-ref' + (segs.length ? '' : ' hs-voice-ref-empty'), 'data-for': c.id, 'data-start': c.start.toFixed(3), 'data-duration': c.duration.toFixed(3), 'data-voices': JSON.stringify(segs),
    role: 'img', 'aria-label': desc, title: uiText('Voce · riferimento: la forma d\'onda della voce nello stesso tratto della composizione (ampiezza del segnale, non il mix). Solo da guardare.'),
    style: `left:${c.start * pps}px;width:${Math.max(4, c.duration * pps)}px;top:${rowTop(c.track, c.row || 0) - envRow.ref}px;height:${H}px` },
  h('canvas', { class: 'hs-voice-ref-wave' }),
  segs.length ? null : h('span', { class: 'hs-voice-ref-none', 'aria-hidden': 'true' }, uiText('Nessuna voce registrata in questo tratto')));
}
/** Disegna il riferimento: per ogni colonna, picchi di ciascuna voce nello stesso istante della composizione. */
function drawVoiceRef(tl) {
  const band = document.querySelector('.hs-voice-ref');
  const c = band && tl.clips.find(x => x.id === band.dataset.for);
  const canvas = band && band.querySelector('canvas');
  if (!c || !canvas) return;
  const pps = S.montage.pps, D = c.duration;
  const cssW = Math.max(4, D * pps), cssH = band.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.min(8000, Math.round(cssW * dpr)), H = Math.max(1, Math.round(cssH * dpr));
  canvas.width = W; canvas.height = H;
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const xOf = t => ((t - c.start) / D) * W; // stessa proporzione della clip: x = (t − inizio) × pps
  const segs = voiceSegments(c, tl), byId = new Map(voiceClips(tl).map(v => [v.id, v]));
  const style = getComputedStyle(band);
  const mid = H / 2, amp = mid * 0.92;
  // Fondo dei tratti registrati (anche se silenziosi); i tratti senza voce restano neutri.
  ctx.fillStyle = style.getPropertyValue('--ref-rec') || 'rgba(30, 96, 120, .08)';
  for (const sg of segs) ctx.fillRect(xOf(sg.from), 0, Math.max(1, xOf(sg.to) - xOf(sg.from)), H);
  const missingSrc = [];
  ctx.globalAlpha = 1;
  for (const sg of segs) {
    const v = byId.get(sg.id), buf = buffers.get(v.source);
    if (!buf) { missingSrc.push(sg); continue; }
    const peaks = A.peaksOf(v.source, buf);
    ctx.fillStyle = style.getPropertyValue(sg.muted ? '--ref-muted' : '--ref-wave') || 'rgba(30, 96, 120, .7)';
    const x0 = Math.max(0, Math.floor(xOf(sg.from))), x1 = Math.min(W, Math.ceil(xOf(sg.to)));
    for (let x = x0; x < x1; x++) {
      // Istanti della composizione coperti dalla colonna, e lo stesso tratto nella take (asse del materiale).
      const t0 = Math.max(sg.from, c.start + (x / W) * D), t1 = Math.min(sg.to, c.start + ((x + 1) / W) * D);
      if (t1 <= t0) continue;
      const u0 = v.offset + (t0 - v.start), u1 = v.offset + (t1 - v.start);
      if (u0 >= peaks.duration) continue;
      const i0 = Math.floor(u0 * peaks.perSecond), i1 = Math.max(i0 + 1, Math.ceil(Math.min(peaks.duration, u1) * peaks.perSecond));
      let lo = 0, hi = 0;
      for (let i = i0; i < i1 && i < peaks.max.length; i++) { if (peaks.min[i] < lo) lo = peaks.min[i]; if (peaks.max[i] > hi) hi = peaks.max[i]; }
      const g = waveGain(v, t0 - v.start) * amp;
      ctx.fillRect(x, mid - hi * g, 1, Math.max(1, (hi - lo) * g));
    }
  }
  // Voci sovrapposte: un segno sul tratto in comune (le forme restano distinte).
  ctx.fillStyle = style.getPropertyValue('--ref-overlap') || 'rgba(217, 154, 43, .9)';
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const p = Math.max(segs[i].from, segs[j].from), q = Math.min(segs[i].to, segs[j].to);
    if (q > p) ctx.fillRect(xOf(p), H - Math.round(3 * dpr), Math.max(1, xOf(q) - xOf(p)), Math.round(3 * dpr));
  }
  band.dataset.overlap = String(segs.some((s, i) => segs.some((o, j) => j > i && Math.min(s.to, o.to) > Math.max(s.from, o.from))));
  band.dataset.missing = String(missingSrc.length);
  band.dataset.drawn = '1';
}

/** Istante nella composizione del punto selezionato della curva (null se non è nella parte usata). */
function envGuideTime(c) {
  const t = S.montage.envSel, a = c.offset || 0;
  if (t == null || t < a - 1e-6 || t > a + c.duration + 1e-6) return null;
  return c.start + (t - a);
}

/** Stato di un effetto o ambiente della partitura: da reperire, da sincronizzare, pronto. */
export function soundState(c) {
  if (!c.source) return 'da-reperire';
  return isPointClip(c) && !c.detached && c.sync !== 'sincronizzato' ? 'da-sincronizzare' : 'pronto';
}
const STATE_LABEL = { 'da-reperire': uiText('Da reperire'), 'da-sincronizzare': uiText('Da sincronizzare'), pronto: uiText('Pronto') };

// ------------------------------------------------------------------ suoni da reperire
// Un segnaposto rappresenta un'indicazione della Partitura senza audio: non si
// sente e non occupa tempo nella composizione. Due categorie, decise dal tipo
// di indicazione e mai dallo zoom:
//   PUNTO      effetto all'inizio, in un punto del testo o alla fine: un istante.
//              Marcatore = linea tratteggiata sull'istante (left = t × pps) più
//              un'etichetta compatta di larghezza FISSA (CHIP_W px), che è solo
//              una didascalia: non è una durata.
//   INTERVALLO ambiente (la scena dei suoi brani): banda tratteggiata larga
//              (fine − inizio) × pps, PROPORZIONALE al tempo a ogni zoom
//              (almeno 2 px per restare visibile); il testo interno va in ellissi.
// Lo stato («da reperire») è scritto nel marcatore a ogni zoom.
const CHIP_W = 150;
/** Categoria grafica del segnaposto: dipende solo dal tipo di indicazione. */
export const missingCategory = m => (m.kind === 'ambiente' ? 'intervallo' : 'punto');
/** Spazio visivo occupato nella traccia (per assegnare le righe), in secondi alla scala attuale. */
const missingEnd = (m, pps) => (missingCategory(m) === 'intervallo' ? Math.max(m.end || m.start, m.start + 2 / pps) : m.start + CHIP_W / pps);
const WHERE = { inizio: uiText('all\'inizio del brano'), punto: uiText('in un punto del testo'), fine: uiText('alla fine del brano') };
function missingEl(m, pps) {
  const sel = S.montage.selected === m.id;
  const cat = missingCategory(m);
  const what = m.kind === 'ambiente' ? uiText('Ambiente') : uiText('Effetto');
  const w = cat === 'intervallo' ? Math.max(2, (m.end - m.start) * pps) : CHIP_W;
  const label = h('span', { class: 'hs-missing-text' }, h('b', { class: 'hs-missing-state' }, STATE_LABEL['da-reperire']), h('span', {}, m.label));
  return h('div', {
    class: `hs-missing hs-missing-${cat} hs-missing-${m.kind}${sel ? ' selected' : ''}`,
    'data-missing': m.cue, 'data-category': cat, 'data-state': 'da-reperire', 'data-start': m.start.toFixed(3), 'data-end': (cat === 'intervallo' ? m.end : m.start).toFixed(3),
    tabindex: '0', role: 'button', 'aria-pressed': String(sel),
    style: `left:${m.start * pps}px;width:${w}px;top:${rowTop(m.track, m.row || 0)}px;height:${ROW_H - 6}px`,
    title: uiText`${what} da reperire: ${m.label} · brano ${m.letter}${m.kind === 'effetto' ? ' · ' + WHERE[m.where] : ''}${cat === 'intervallo' ? uiText` · da ${fmtTime(m.start)} a ${fmtTime(m.end)}` : ` · a ${fmtTime(m.start)}`}. Non si sente e non cambia la durata. Fai clic per scegliere il suono.`,
    'aria-label': uiText`${what} da reperire: ${m.label}, brano ${m.letter}`,
    onclick: () => select(m.id),
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(m.id); } }
  }, cat === 'punto'
    ? [h('span', { class: 'hs-missing-anchor', 'aria-hidden': 'true' }), h('span', { class: 'hs-missing-chip' }, h('span', { class: 'hs-missing-icon', html: sicon('upload') }), label)]
    : [h('span', { class: 'hs-missing-icon', html: sicon('upload') }), label]);
}
/** Assegna il suono all'indicazione originale (stesso id, brano, punto, descrizione e rapporto con la voce). */
function completeCue(cueId, sampleId, title) {
  const cue = S.project.cues.find(c => c.id === cueId);
  if (!cue) return;
  change(() => { cue.sample = sampleId; }, { redraw: false });
  S.montage.selected = 'c-' + cueId;
  compose(); renderMix();
  const c = clipById('c-' + cueId);
  setMixStatus(uiText`«${title}» assegnato a «${cue.note || title}»${c && soundState(c) === 'da-sincronizzare' ? uiText(': ora va sincronizzato con la voce') : ''}.`, 'ok');
}
function chooseSound(cueId, kind, how) {
  const cue = S.project.cues.find(c => c.id === cueId);
  if (!cue) return;
  const category = kind === 'ambiente' ? 'ambiente' : 'effetto';
  // La funzione è già decisa dall'indicazione: si può scegliere qualsiasi suono, anche consigliato per l'altra funzione.
  if (how === 'library') return openLibrary({ category, mode: 'pick', cueLabel: cue.note || '', pickLabel: uiText('Usa questo suono'), onPick: s => completeCue(cueId, s.id, s.title) });
  const input = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.oga,.flac,.m4a,.webm', hidden: true }), still = here(), { project } = S;
  input.addEventListener('change', () => arriving(project, async () => {
    const f = input.files[0]; input.remove();
    if (!f) return;
    if (!still()) { tooLate(f); return; }
    setMixStatus(uiText`Importazione di «${f.name}»…`, 'busy');
    try {
      const r = await importUserSample(f, category);
      if (!still()) return; // il suono è nella Biblioteca; l'indicazione era di un documento lasciato
      if (!r) { setMixStatus(uiText('Importazione annullata: il suono resta da reperire.')); return; }
      const s = hooks.sampleById(r.id);
      completeCue(cueId, r.id, s ? s.title : f.name);
      if (r.reused) setMixStatus(uiText`Questo suono era già nella tua Biblioteca («${s.title}»): assegnato senza crearne una copia.`, 'ok');
    } catch (e) { setMixStatus(uiText`Impossibile importare «${f.name}»: ${e.message}. Il suono resta da reperire.`, 'error'); }
  }));
  document.body.append(input);
  input.click();
}
function missingInspector(m) {
  const cue = S.project.cues.find(c => c.id === m.cue);
  const brano = S.resolved.brani.find(b => b.id === m.brano);
  const where = m.kind === 'ambiente' ? uiText`Ambiente ${m.span > 1 ? uiText`per ${m.span} brani, dal brano ${m.letter}` : uiText`per tutto il brano ${m.letter}`}` : m.where === 'punto' ? uiText`Effetto in un punto del testo del brano ${m.letter}` : uiText`Effetto ${WHERE[m.where]} ${m.letter}`;
  const a = m.where === 'punto' && S.project.anchors[m.cue];
  const ctx = a && S.resolved.text != null ? pointContext(S.resolved.text, a.s) : null;
  // Un segnaposto non ha audio: niente volume, tagli o curva; solo l'indicazione e come completarla.
  return h('section', { class: 'hs-inspector hs-insp-missing', id: 'hsInspector', role: 'region', 'aria-label': uiText`Suono da reperire: ${m.label}` },
    inspHead({ swatch: h('span', { class: 'hs-insp-swatch hs-swatch-missing', html: sicon('upload') }), title: m.label, sub: where, state: 'da-reperire' }),
    h('div', { class: 'hs-insp-row hs-insp-cue' },
      h('p', { class: 'hs-missing-desc' }, h('strong', {}, uiText('Indicazione: ')), (cue && cue.note) || uiText('nessuna descrizione'),
        m.kind === 'effetto' ? h('span', { class: 'hs-hint' }, ` · ${m.relation === 'spazio' ? uiText('lascia spazio al suono') : uiText('accompagna la voce')}`) : null),
      ctx ? h('p', { class: 'hs-sync-where' }, uiText('Nel testo: '), h('q', {}, `…${ctx.before} `, h('b', { 'aria-label': uiText('punto dell\'effetto') }, '‸'), ` ${ctx.after}…`)) : null,
      !m.recorded ? h('p', { class: 'hs-hint', id: 'hsMissNotRecorded' }, uiText`Il brano ${brano ? brano.letter : m.letter} non è ancora registrato: la posizione è stimata.`) : null),
    h('div', { class: 'hs-insp-row hs-insp-material', title: uiText('Finché manca il suono, il segnaposto non si sente e non cambia la durata della composizione.') },
      h('p', { class: 'hs-insp-mat', html: sicon('upload') }, h('strong', {}, uiText('Suono da reperire')), h('span', { class: 'hs-hint' }, uiText(' · finché manca non si sente e non cambia la durata'))),
      h('span', { class: 'hs-grow' }),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsMissImport', onclick: () => chooseSound(m.cue, m.kind, 'file'), html: sicon('upload') + uiText('<span>Importa un file audio</span>') }),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsMissLibrary', onclick: () => chooseSound(m.cue, m.kind, 'library'), html: sicon('library') + uiText('<span>Scegli dalla biblioteca</span>') })));
}
/**
 * Riga d'identità della scheda Clip: colore, nome, funzione (chip), stato eccezionale,
 * comandi d'ascolto e chiusura. Lo stato «Pronto» non si mostra (è il caso normale):
 * resta per i lettori di schermo.
 */
function inspHead({ swatch, title, sub, chips = [], state, mode = false, actions = [], done = null }) {
  return h('div', { class: 'hs-insp-head hs-insp-row' },
    swatch,
    h('div', { class: 'hs-insp-title' }, h('h3', {}, title), sub ? h('span', { class: 'hs-insp-sub' }, ...[].concat(sub)) : null),
    ...chips,
    mode ? h('span', { class: 'hs-ichip hs-ichip-mode', id: 'hsEnvMode', html: sicon('curva') + uiText('<span>Modifica del volume nel tempo</span>') }) : null,
    state ? h('span', { class: (state === 'pronto' ? 'hs-sr ' : '') + 'hs-state hs-state-' + state, id: 'hsSoundState' }, STATE_LABEL[state]) : null,
    h('span', { class: 'hs-grow' }),
    h('div', { class: 'hs-insp-quick' }, ...actions.filter(Boolean),
      // In modalità Volume nel tempo un solo comando d'uscita, «Fine», al posto di «Deseleziona».
      done || h('button', { class: 'hs-tool', type: 'button', id: 'hsInspClose', title: uiText('Deseleziona (Esc)'), 'aria-label': uiText('Deseleziona la clip'), html: sicon('close'), onclick: () => select(null) })));
}

function clipEl(c, pps) {
  const editable = !!c.source;
  const sel = S.montage.selected === c.id;
  const el = h('div', {
    class: `hs-clip hs-clip-${c.kind}${c.stale ? ' hs-stale' : ''}${sel ? ' selected' : ''}${c.edited ? ' edited' : ''}${c.detached ? ' detached' : ''}${c.muted ? ' muted' : ''}${editable ? '' : ' locked'}${isPointClip(c) && c.sync !== 'sincronizzato' && !c.detached ? ' hs-provisional' : ''}${envActive(c.id) ? ' hs-env-editing' : ''}`,
    style: `left:${c.start * pps}px;width:${Math.max(4, c.duration * pps)}px;top:${rowTop(c.track, c.row || 0)}px;height:${clipHeight(c)}px`,
    title: `${c.label} · ${fmtTime(c.start)} → ${fmtTime(c.start + c.duration)}${c.loop ? uiText(' · ripetuto') : ''}${c.edited ? uiText(' · modificata a mano') : ''}${c.detached ? uiText(' · posizione autonoma') : ''}${c.env ? (c.envStale ? uiText(' · volume nel tempo da rivedere') : uiText(' · volume nel tempo')) : ''}${isPointClip(c) && !c.detached ? (c.sync === 'sincronizzato' ? uiText(' · sincronizzato con la voce') : uiText(' · posizione stimata, da sincronizzare')) : ''}`,
    'data-clip': c.id, 'data-start': c.start.toFixed(3), 'data-duration': c.duration.toFixed(3),
    'data-category': c.kind === 'ambiente' ? 'intervallo' : c.cue ? 'punto' : null, 'data-state': c.cue ? soundState(c) : null, tabindex: editable ? '0' : null, role: editable ? 'button' : null,
    'aria-label': editable ? uiText`${c.label}, da ${fmtTime(c.start)}, durata ${c.duration.toFixed(1)} secondi` : null, 'aria-pressed': editable ? String(sel) : null
  });
  if (editable) el.append(h('canvas', { class: 'hs-wave' }));
  if (c.overlap) {
    el.classList.add('hs-overlap');
    el.append(h('span', { class: 'hs-ov', style: `width:${Math.min(c.duration, c.overlap) * pps}px`, title: uiText`Si sovrappone alla voce precedente per ${c.overlap.toFixed(2)} s` }));
  }
  el.append(h('span', { class: 'hs-clip-label' }, (c.detached ? '⛓ ' : c.edited ? '✎ ' : '') + c.label));
  if (editable) {
    // Due stati, mai insieme:
    //   montaggio        → bordi di taglio (spostare e tagliare) e segni passivi in basso a destra;
    //   volume nel tempo → curva e punti della clip, forme comprese (envelope.js), nient'altro.
    // Doppio clic sulla clip (o il pulsante nella scheda Clip) passa al secondo; Esc torna al primo.
    const env = envActive(c.id);
    if (!env) el.append(h('span', { class: 'hs-h hs-h-l', 'data-op': 'trim-l', title: uiText('Taglia l\'inizio') }), h('span', { class: 'hs-h hs-h-r', 'data-op': 'trim-r', title: uiText('Taglia la fine') }));
    if (env) el.append(envOverlay(c, pps, waveHeight(c)));
    else {
      const badges = clipBadges(c);
      if (badges.length) el.append(h('span', { class: 'hs-clip-badges' }, ...badges));
    }
  }
  return el;
}

/** La clip si sovrappone a un tratto della voce (per l'abbassamento automatico degli ambienti). */
const duckedClip = c => c.track === 'ambienti' && !!(S.project.post || {}).duck && S.timeline && A.duckIntervals(S.timeline).some(([s, e]) => e > c.start && s < c.start + c.duration);
const sec2 = v => v.toFixed(2).replace('.', uiText(','));
/** Dissolvenze regolate a mano (diverse da quelle generate con la clip). */
const manualFades = c => { const e = editOf(c.id), g = c.gen || {}; return ['fadeIn', 'fadeOut'].some(k => e[k] != null && Math.abs(e[k] - (g[k] || 0)) > 1e-3); };
/**
 * Segni passivi di una clip (non maniglie), con titolo e nome accessibile:
 *  - uno solo per le variazioni manuali del volume (curva e/o dissolvenze regolate a mano):
 *    i dettagli sono nel titolo e nella scheda Clip;
 *  - uno, distinto, per l'abbassamento automatico (trattamento, non scelta manuale).
 */
function clipBadges(c) {
  const out = [];
  if (c.env || c.envOwnsFades || manualFades(c)) {
    const parts = [c.env ? (c.envStale ? uiText`curva da rivedere (il materiale è cambiato)` : uiText`curva di ${c.env.length} ${c.env.length === 1 ? uiText('punto') : uiText('punti')}`) : '',
      c.fadeIn > 0.05 ? uiText`dissolvenza in entrata ${sec2(c.fadeIn)} s` : '', c.fadeOut > 0.05 ? uiText`dissolvenza in uscita ${sec2(c.fadeOut)} s` : ''].filter(Boolean);
    const text = uiText`Volume nel tempo: ${parts.join(', ') || (c.envOwnsFades ? uiText('volume costante') : uiText('dissolvenze tolte'))}${!c.envOwnsFades && manualFades(c) && (c.fadeIn > 0.05 || c.fadeOut > 0.05) ? uiText(' (sistema precedente)') : ''} (doppio clic per modificare)`;
    out.push(h('span', { class: 'hs-badge hs-env-mark' + (c.envStale ? ' hs-env-mark-stale' : ''), 'data-badge': 'volume', role: 'img', 'aria-label': text, title: text, html: sicon('curva') + (c.envStale ? '<b>!</b>' : '') }));
  }
  if (duckedClip(c)) out.push(h('span', { class: 'hs-badge hs-duck-mark', 'data-badge': 'abbassamento', role: 'img', 'aria-label': uiText('Abbassato durante la voce'), title: uiText`Abbassato automaticamente di ${S.project.post.duckDb || 8} dB mentre parla la voce (Mix e trattamenti)`, html: sicon('abbassa') }));
  return out;
}

/** Disegna le forme d'onda (la parte effettivamente usata della sorgente, con volume e dissolvenze). */
function drawWaves(tl) {
  for (const c of tl.clips) {
    const el = document.querySelector(`.hs-clip[data-clip="${CSS.escape(c.id)}"]`);
    if (el) drawWave(el, adaptListenClip(c));
  }
  drawVoiceRef(tl);
}
/**
 * Fattore con cui si disegna la forma d'onda di una clip a s secondi dal suo inizio: volume della
 * clip × dissolvenze × curva (sull'asse del materiale). Lo stesso per la traccia e per il riferimento.
 */
function waveGain(c, s) {
  let g = Math.min(1.6, c.gain || 0);
  if (c.fadeIn > 0 && s < c.fadeIn) g *= s / c.fadeIn;
  if (c.fadeOut > 0 && s > c.duration - c.fadeOut) g *= Math.max(0, (c.duration - s) / c.fadeOut);
  if (c.env) g *= M.envValue(c.env, c.offset + s); // volume nel tempo: sull'asse del materiale
  return g;
}
export function drawWave(el, c) {
  const canvas = el.querySelector('canvas');
  const buf = c.source && buffers.get(c.source);
  if (!canvas || !buf) return;
  const peaks = A.peaksOf(c.source, buf);
  const pps = S.montage.pps;
  const cssW = Math.max(1, c.duration * pps), cssH = waveHeight(c);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.min(8000, Math.round(cssW * dpr)), H = Math.round(cssH * dpr);
  canvas.width = W; canvas.height = H;
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  const src = peaks.duration, mid = H / 2;
  const style = getComputedStyle(el);
  ctx.fillStyle = style.getPropertyValue('--wave') || 'rgba(255,255,255,.85)';
  const env = s => waveGain(c, s);
  // Scala verticale: nel volume nel tempo è quella della curva (envScale: fondo scala × guadagno 100% sulla
  // linea del 100%, 0 sull'asse), così forma d'onda e curva hanno la stessa origine e la stessa unità.
  // Nella vista ordinaria resta quella di sempre (95% della mezza altezza).
  const unit = (envActive(c.id) ? envScale(cssH).unit * (H / cssH) : mid * 0.95);
  for (let x = 0; x < W; x++) {
    const t0 = (x / W) * c.duration, t1 = ((x + 1) / W) * c.duration;
    let a = c.offset + t0, b = c.offset + t1;
    if (c.loop) { a %= src; b = a + (t1 - t0); }
    if (a >= src) continue;
    const i0 = Math.floor(a * peaks.perSecond), i1 = Math.max(i0 + 1, Math.ceil(Math.min(src, b) * peaks.perSecond));
    let lo = 0, hi = 0;
    for (let i = i0; i < i1 && i < peaks.max.length; i++) { if (peaks.min[i] < lo) lo = peaks.min[i]; if (peaks.max[i] > hi) hi = peaks.max[i]; }
    const g = env(t0) * unit;
    ctx.fillRect(x, mid - hi * g, 1, Math.max(1, (hi - lo) * g));
  }
}

// ------------------------------------------------------------------ gesti con il puntatore
export function clipById(id) { return S.timeline && S.timeline.clips.find(c => c.id === id); }

/**
 * Doppio clic su una clip con audio: Volume nel tempo (come il pulsante della scheda Clip).
 * Riconosciuto qui, alla seconda pressione (stessa clip, entro 500 ms e 6 px), perché il
 * primo clic ridisegna la timeline e il «dblclick» del browser non arriverebbe. I due clic
 * selezionano soltanto: nessuno spostamento, nessun punto, testina, ascolto e zoom invariati.
 * Non agisce sui bordi di taglio, sui segnaposto senza audio, né sulla clip già in modifica
 * (lì i gesti sono della curva, che ferma la propagazione: il doppio clic non fa uscire).
 */
let lastDown = null;
const DOUBLE_MS = 500, DOUBLE_PX = 6;

function onPointerDown(e) {
  const clipNode = e.target.closest('.hs-clip');
  if (!clipNode || e.button !== 0) return;
  const c = clipById(clipNode.dataset.clip);
  if (!c) return;
  const double = !!lastDown && lastDown.id === c.id && e.timeStamp - lastDown.t < DOUBLE_MS && Math.hypot(e.clientX - lastDown.x, e.clientY - lastDown.y) < DOUBLE_PX;
  lastDown = double ? null : { id: c.id, t: e.timeStamp, x: e.clientX, y: e.clientY };
  const wasEnv = S.montage.envEdit;
  select(c.id, false);
  if (wasEnv && wasEnv !== c.id) return; // la vista è stata ridisegnata (fine della modifica della curva)
  if (!c.source) return; // segnaposto: si registra la voce, non si monta
  e.preventDefault();
  // In modifica del volume nel tempo la clip non si sposta né si taglia (i gesti sono della curva).
  if (envActive(c.id)) return;
  const op = e.target.dataset.op || 'move';
  if (double && op === 'move') { enterEnv(c); return; }
  clipNode.focus({ preventScroll: true });
  const x0 = e.clientX, pps = S.montage.pps;
  const e0 = { ...editOf(c.id) };
  const snaps = snapPoints(c);
  let tentative = null, moved = false;
  clipNode.setPointerCapture(e.pointerId);
  const onMove = ev => {
    let dt = (ev.clientX - x0) / pps;
    if (Math.abs(ev.clientX - x0) > 2) moved = true;
    if (!moved) return;
    tentative = computeEdit(c, e0, op, dt, ev.altKey ? null : snaps);
    // Effetto in un punto del testo: la posizione viene dalla sincronizzazione (come in compose),
    // così anteprima e guida mostrano dove finirà davvero la clip.
    const base = tentative.sync && c.voiceBase != null ? { ...baseOf(c), start: Math.max(0, c.voiceBase + (+tentative.sync.t || 0)) } : baseOf(c);
    const preview = M.applyEdit(base, tentative);
    clipNode.style.left = preview.start * pps + 'px';
    clipNode.style.width = Math.max(4, preview.duration * pps) + 'px';
    drawWave(clipNode, preview);
    showDragInfo(clipNode, op, preview);
    // Guida: il bordo iniziale per lo spostamento, il bordo effettivamente tagliato per i tagli.
    showGuide(op === 'trim-r' ? preview.start + preview.duration : preview.start);
  };
  const onUp = () => {
    clipNode.removeEventListener('pointermove', onMove);
    clipNode.removeEventListener('pointerup', onUp);
    clipNode.removeEventListener('pointercancel', onUp);
    hideDragInfo(); hideGuide();
    if (moved && tentative) change(() => { S.project.edits[c.id] = cleanEdit(tentative); if (!S.project.edits[c.id]) delete S.project.edits[c.id]; });
    else renderMix();
  };
  clipNode.addEventListener('pointermove', onMove);
  clipNode.addEventListener('pointerup', onUp);
  clipNode.addEventListener('pointercancel', onUp);
}

/** La clip come la genera la partitura, prima degli override. */
const baseOf = c => ({ ...c, ...(c.gen || {}) });

function cleanEdit(e) {
  const out = {};
  for (const [k, v] of Object.entries(e)) if (v !== undefined && v !== null && !(typeof v === 'number' && Math.abs(v) < 1e-6 && k !== 'absStart')) out[k] = typeof v === 'number' ? +v.toFixed(4) : v;
  if (out.take && Object.keys(out).length === 1) return null;
  return Object.keys(out).length ? out : null;
}

const isPointClip = c => c.kind === 'effetto' && c.cuePosition === 'punto';
/**
 * Sincronizzazione di un effetto in un punto: istante nella take della voce (tagli della voce esclusi)
 * in cui cade l'ORIGINE DEL MATERIALE dell'effetto, cioè lo 0 del suono prima del taglio iniziale.
 * compose colloca lì il materiale e applyEdit fa cominciare la clip dopo il taglio (come per ogni
 * effetto: tagliare non sposta il suono nel tempo). `at` è invece dove deve COMINCIARE la clip
 * (trascinamento, campo «Inizio», frecce, testina): il taglio iniziale si toglie qui, una volta sola.
 */
const syncAt = (c, at) => ({ take: c.voiceTake, t: +(at - ((c.offset || 0) - ((c.gen && c.gen.offset) || 0)) - c.voiceBase).toFixed(3) });
/** Calcola il nuovo override per un gesto (spostamento, taglio). */
function computeEdit(c, e0, op, dt, snaps) {
  const e = { ...e0 };
  const gen = c.gen || c;
  const trimIn = +e.trimIn || 0, trimOut = +e.trimOut || 0;
  const srcDur = c.sourceDuration || gen.duration;
  const snap = t => {
    if (!snaps) return t;
    if (snaps.strong != null && Math.abs(snaps.strong - t) < (SNAP_PX * 2.5) / S.montage.pps) return snaps.strong;
    let best = t, dist = SNAP_PX / S.montage.pps;
    for (const p of snaps) if (Math.abs(p - t) < dist) { best = p; dist = Math.abs(p - t); }
    return best;
  };
  if (op === 'move') {
    const newStart = snap(c.start + dt);
    const delta = newStart - c.start;
    // Effetto in un punto del testo: spostarlo significa sincronizzarlo con la voce (secondi nella take).
    if (isPointClip(c) && !c.detached) {
      if (c.voiceTake == null) return e0;
      return { ...e, dStart: undefined, sync: syncAt(c, Math.max(0, newStart)) };
    }
    if (c.detached) e.absStart = Math.max(0, (e.absStart ?? (gen.start + (+e.dStart || 0))) + delta);
    else e.dStart = (+e.dStart || 0) + delta;
  } else if (op === 'trim-l') {
    let t = c.track === 'voce' ? trimIn + dt : snap(c.start + dt) - (c.start - trimIn);
    t = Math.max(0, Math.min(t, gen.duration - trimOut - 0.05));
    if (!c.loop) t = Math.min(t, srcDur - 0.05);
    e.trimIn = t;
  } else if (op === 'trim-r') {
    const end = snap(c.start + c.duration + dt);
    let t = trimOut - (end - (c.start + c.duration));
    if (!c.loop) t = Math.max(0, t);
    t = Math.min(t, gen.duration - trimIn - 0.05);
    e.trimOut = t;
  }
  if (c.track === 'voce' && c.take && (op === 'trim-l' || op === 'trim-r')) e.take = c.take;
  return e;
}

function snapPoints(c) {
  const pts = [0, S.seek];
  for (const s of S.timeline.sections) pts.push(s.start, s.end);
  for (const o of S.timeline.clips) if (o.id !== c.id) pts.push(o.start, o.start + o.duration);
  // Per la voce, la fine della voce precedente "attira" di più: evita
  // sovrapposizioni involontarie senza vietarle.
  if (c.track === 'voce') {
    const prev = S.timeline.clips.filter(o => o.kind === 'voce' && o.id !== c.id && o.start < c.start).sort((a, b) => b.start - a.start)[0];
    if (prev) pts.strong = prev.start + prev.duration;
  }
  return pts;
}

let dragInfo = null;
function showDragInfo(node, op, p) {
  if (!dragInfo) { dragInfo = h('div', { class: 'hs-drag-info', role: 'status' }); document.body.append(dragInfo); }
  const r = node.getBoundingClientRect();
  dragInfo.style.left = r.left + 'px'; dragInfo.style.top = (r.top - 26) + 'px';
  dragInfo.textContent = op === 'move' ? `${fmtTime(p.start)}` : `${fmtTime(p.start)} → ${fmtTime(p.start + p.duration)} (${p.duration.toFixed(2)} s)`;
}
function hideDragInfo() { if (dragInfo) { dragInfo.remove(); dragInfo = null; } }

// ------------------------------------------------------------------ selezione e ispettore
export function select(id, rerender = true) {
  // Un'altra clip (o nessuna): la modifica del volume nel tempo finisce, la curva resta.
  if (S.montage.envEdit && S.montage.envEdit !== id) { S.montage.selected = id; exitEnv(false); return; }
  S.montage.selected = id;
  document.querySelectorAll('.hs-clip.selected').forEach(n => { n.classList.remove('selected'); n.setAttribute('aria-pressed', 'false'); });
  const n = id && document.querySelector(`.hs-clip[data-clip="${CSS.escape(id)}"]`);
  if (n) { n.classList.add('selected'); n.setAttribute('aria-pressed', 'true'); }
  // La scheda attiva non cambia: si aggiorna il pannello (o solo il nome della clip nella scheda Clip).
  const d = $('#hsDock');
  if (d && S.timeline) { d.replaceWith(dock(S.timeline)); fitDockInPlace(); }
  if (rerender && !n) renderMix();
  else if (n) revealClip(n);
}
/**
 * Dopo un cambio di selezione senza ridisegno (il doppio clic sulla clip deve restare
 * possibile): il pannello prende subito la sua altezza naturale.
 */
function fitDockInPlace() {
  const d = $('#hsDock');
  if (!d || S.montage.dockH || S.montage.dockOpen === false) return;
  const b = d.querySelector('.hs-dock-body'), strip = d.querySelector('.hs-dock-strip');
  if (!b || !b.firstElementChild || !strip) return;
  const cs = getComputedStyle(b);
  dockFit = { key: dockKey(), h: Math.ceil(strip.offsetHeight + b.firstElementChild.offsetHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 1) };
  d.style.setProperty('--hs-dock-h', dockHeight() + 'px');
}
/** La clip selezionata resta in vista quando il pannello cambia altezza (scorre solo la timeline, in verticale). */
function revealClip(n) {
  const sc = $('#hsScroller');
  if (!sc || !n.isConnected) return;
  const head = (sc.querySelector('.hs-tl-head') || {}).offsetHeight || 0;
  const r = n.getBoundingClientRect(), v = sc.getBoundingClientRect();
  if (r.bottom > v.bottom) sc.scrollTop += Math.min(r.bottom - v.bottom + 4, r.top - v.top - head - 4);
  else if (r.top < v.top + head) sc.scrollTop -= v.top + head - r.top + 4;
}

/** Segno compatto dell'ascolto in corso (la barra resta su una riga): icona e tempi, testo completo per i lettori di schermo. */
function listenFlag(l) {
  const full = l.kind === 'loop' ? uiText`Ascolto ripetuto da ${fmtTime(l.from)} a ${fmtTime(l.until)}` : uiText`Ascolto della sola clip «${(clipById(l.id) || {}).label || ''}»`;
  return h('span', { class: 'hs-panel-flag hs-listen-flag', id: 'hsListenFlag', role: 'status', title: full, 'aria-label': full,
    html: sicon(l.kind === 'loop' ? 'loop' : 'headphones') + `<span>${l.kind === 'loop' ? `${fmtTime(l.from)}–${fmtTime(l.until)}` : uiText('Solo clip')}</span>` });
}
const listening = (c, kind) => !!(S.player && !S.player.ended && S.montage.listen && S.montage.listen.kind === kind && S.montage.listen.id === c.id);
const listenBtn = (id, ic, label, on, title, onclick) => h('button', { class: 'btn btn-sm ' + (on ? 'btn-primary' : 'btn-secondary'), type: 'button', id, 'aria-pressed': String(on), 'aria-label': label, title, onclick, html: sicon(on ? 'stop' : ic) + `<span>${label}</span>` });
/** Gruppo con titolo (Composizione, materiali mancanti). */
const group = (title, cls, ...kids) => h('section', { class: 'hs-insp-group' + (cls ? ' ' + cls : '') }, h('h4', {}, title), ...kids.filter(Boolean));
/** Campo numerico della scheda Clip: etichetta sopra, unità accanto. */
const numIn = (label, unit, value, apply, attrs = {}) => h('label', { class: 'hs-field hs-pfield' }, h('span', {}, label),
  h('span', { class: 'hs-pfield-in' }, h('input', { type: 'number', step: '0.01', value: (+value).toFixed(2), ...attrs, onchange: ev => change(() => apply(+ev.target.value)) }), h('span', { class: 'hs-unit' }, unit)));

/**
 * Scheda Clip (riprogettazione del 07/12/2026, proposta A «righe compatte»). Tre stati:
 *   nessuna selezione   una riga di suggerimento;
 *   clip selezionata    identità e ascolto · posizione, durata, tagli, volume, volume nel tempo · materiale;
 *   volume nel tempo    identità e ascolto · righe della curva, che sostituiscono le proprietà.
 * Le operazioni occasionali (scollega, ripristina, sostituisci il suono) sono nei menu.
 */
function inspector(tl) {
  const m = S.montage.selected && (tl.missing || []).find(x => x.id === S.montage.selected);
  if (m) return missingInspector(m);
  const c = S.montage.selected && tl.clips.find(x => x.id === S.montage.selected);
  if (!c) return h('div', { class: 'hs-inspector hs-inspector-empty', id: 'hsInspector' }, h('p', { class: 'hs-hint' }, uiText('Seleziona una clip per modificarla · doppio clic: volume nel tempo · altro nell\''), h('button', { class: 'hsw-linklike', type: 'button', onclick: () => togglePopover('help') }, uiText('Aiuto')), '.'));
  const kind = c.track === 'voce' ? 'voce' : c.track === 'ambienti' ? 'ambiente' : 'effetto';
  const swatch = h('span', { class: 'hs-insp-swatch hs-swatch-' + kind + (c.free ? ' hs-swatch-free' : '') });
  if (!c.source) {
    // Voce non ancora registrata: nessun parametro audio da regolare.
    return h('section', { class: 'hs-inspector', id: 'hsInspector', role: 'region', 'aria-label': uiText`Clip selezionata: ${c.label}` },
      inspHead({ swatch, title: c.label, sub: uiText`${TRACK_LABEL[c.track]} · durata stimata ${c.duration.toFixed(1).replace('.', uiText(','))} s` }),
      h('div', { class: 'hs-insp-row' }, h('p', { class: 'hs-hint' }, uiText('Il brano non è ancora registrato: la sua durata è stimata dal testo. Registralo nell\'ambiente Registrazione; qui comparirà la voce, da montare.'))));
  }
  const e = editOf(c.id);
  const env = envActive(c.id);
  const brano = c.brano && S.resolved.brani.find(b => b.id === c.brano);
  const cue = c.cue && S.project.cues.find(x => x.id === c.cue);
  const relation = c.free ? uiText('Suono aggiunto a mano, in posizione autonoma')
    : c.detached ? uiText('Posizione autonoma: non segue più il brano')
      : brano ? uiText`Legata al brano ${brano.letter}` + (c.kind === 'voce' ? '' : isPointClip(c) ? uiText(' (in un punto del testo)') : c.cue ? uiText` (${(cue || {}).position === 'fine' ? uiText('fine') : uiText('inizio')} del brano)` : '') + (!isPointClip(c) && (e.dStart || 0) ? uiText`, spostata di ${(+e.dStart).toFixed(2)} s` : '') : '';
  const where = c.detached ? uiText('posizione autonoma') : brano ? uiText`brano ${brano.letter}` : '';
  // Funzione nell'identità della clip: voce; effetto o ambiente (dall'indicazione: si cambia nella Partitura); suono aggiunto (si sceglie qui).
  const fnName = { voce: uiText('Voce'), effetto: uiText('Effetto'), ambiente: uiText('Ambiente') }[kind];
  const fnChip = c.free
    ? h('div', { class: 'hs-seg hs-insp-fnseg', role: 'radiogroup', 'aria-label': uiText('Funzione del suono'), title: uiText('Suono aggiunto a mano: scegli se è un effetto o un ambiente') },
      ...[['effetto', uiText('Effetto'), 'hsFnEffetto'], ['ambiente', uiText('Ambiente'), 'hsFnAmbiente']].map(([v, l, id]) => h('button', { type: 'button', role: 'radio', id, class: 'hs-seg-btn hs-fn-' + v + (kind === v ? ' on' : ''), 'aria-checked': String(kind === v), title: FUNCTION_HINT[v], onclick: () => setFunction(c, v), html: sicon(v) + `<span>${l}</span>` })))
    : c.cue
      ? dropdown({ id: 'hsFnMenu', cls: 'hs-ichip-menu hs-fn-' + kind, title: relation, html: sicon(kind) + `<span>${fnName}${where ? ' · ' + where : ''}</span>` + sicon('chevronDown') },
        h('p', { class: 'hs-menu-note' }, uiText`${relation}. La funzione è decisa dall’indicazione della Partitura: per cambiarla modifica lì il tipo dell’indicazione.`),
        menuItem('hsFnScore', sicon('write'), uiText('Apri nella Partitura'), () => openCueInScore(c)))
      : h('span', { class: 'hs-ichip hs-fn-' + kind, title: relation, html: sicon(TRACK_ICON[c.track]) + `<span>${fnName}${where ? ' · ' + where : ''}</span>` });
  const sub = [c.free ? h('span', { class: 'hs-insp-sub' }, uiText('Suono aggiunto a mano')) : null,
    c.edited && !c.free ? h('span', { class: 'hs-insp-edited', title: uiText('Posizione, tagli o volume cambiati a mano: «Ripristina la clip» nel menu ⋯') }, uiText('✎ modificata a mano')) : null].filter(Boolean);
  const take = c.kind === 'voce' && S.project.takes.find(t => t.id === c.take);
  // Operazioni occasionali: nel menu ⋯.
  const menuItems = [
    c.edited && !c.free ? menuItem('hsInspReset', sicon('reset'), uiText('Ripristina la clip'), () => change(() => { const env = editOf(c.id).env; delete S.project.edits[c.id]; if (env) S.project.edits[c.id] = { env }; }),
      { desc: clipResetText(e), title: uiText('Torna alla clip generata dalla partitura; si può annullare con Ctrl+Z') }) : null,
    !c.free ? menuItem('hsInspDetach', sicon(c.detached ? 'link' : 'unlink'), c.detached ? uiText('Ricollega al brano') : uiText('Scollega dal brano'), () => toggleDetach(c),
      { title: c.detached ? uiText('Torna a seguire il brano quando cambiano testo, take o intervalli') : uiText('La clip resta dov\'è anche se il brano si sposta') }) : null,
    c.kind === 'voce' && S.project.post.levelVoices ? h('label', { class: 'hs-check hs-menu-check', title: uiText('Mantieni il volume originale di questa take (es. un sussurro voluto)') },
      h('input', { type: 'checkbox', id: 'hsInspKeepLevel', checked: !!(take || {}).keepLevel, onchange: ev => change(() => { const t = S.project.takes.find(x => x.id === c.take); if (t) t.keepLevel = ev.target.checked || undefined; }) }),
      h('span', {}, uiText`Escludi dall'uniformazione delle voci (${c.levelDb ? (c.levelDb > 0 ? '+' : '') + c.levelDb.toFixed(1).replace('.', uiText(',')) + ' dB' : uiText('nessuna correzione')})`)) : null
  ].filter(Boolean);
  const head = inspHead({ swatch, title: c.label, chips: [fnChip, ...sub], state: c.cue ? soundState(c) : null, mode: env, done: env ? envDoneButton() : null,
    actions: [
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsInspPlay', 'aria-label': uiText('Ascolta da qui'), title: uiText('Ascolta la composizione dall\'inizio di questa clip (tutte le tracce, fino alla fine)'), onclick: () => playClip(c), html: sicon('play') + uiText('<span>Ascolta da qui</span>') }),
      listenBtn('hsInspLoop', 'loop', uiText('Ripeti'), listening(c, 'loop'), uiText`Ascolta più volte solo l'intervallo di questa clip, con tutte le tracce (${fmtTime(c.start)} – ${fmtTime(c.start + c.duration)}); di nuovo per fermare`, () => loopClip(c)),
      listenBtn('hsInspSolo', 'headphones', uiText('Solo clip'), listening(c, 'solo'), uiText('Ascolta solo il materiale di questa clip, con volume, dissolvenze e curva, senza le altre tracce'), () => soloClip(c)),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsInspZoom', 'aria-label': uiText('Zoom sulla clip'), title: uiText('La clip occupa la larghezza della timeline («Adatta» torna alla vista intera)'), onclick: () => zoomToClip(c), html: sicon('focus') + uiText('<span>Zoom</span>') }),
      c.free ? h('button', { class: 'btn btn-danger btn-sm', type: 'button', id: 'hsInspDelete', 'aria-label': uiText('Elimina'), title: uiText('Elimina il suono aggiunto (Canc)'), onclick: () => deleteFree(c.id), html: icon('trash') + uiText('<span>Elimina</span>') }) : null,
      menuItems.length ? dropdown({ id: 'hsClipMenu', cls: 'hs-more-menu', end: true, label: uiText('Altre operazioni sulla clip'), title: uiText('Altre operazioni sulla clip'), html: sicon('more') }, ...menuItems) : null] });
  const region = (...kids) => h('section', { class: 'hs-inspector hs-insp-' + (c.free ? 'libero' : c.kind) + (env ? ' hs-insp-envmode' : ''), id: 'hsInspector', 'data-of': c.id, role: 'region', 'aria-label': uiText`Clip selezionata: ${c.label}` }, ...kids);
  // Volume nel tempo: le righe della curva sostituiscono le proprietà ordinarie; l'ascolto resta nell'intestazione.
  if (env) return region(head, ...envRows(c, { dropdown, menuItem }));

  const gainDb = c.gain > 0 ? 20 * Math.log10(c.gain) : -40;
  const setGainDb = v => change(() => setEdit(c.id, { gain: +Math.pow(10, Math.max(-30, Math.min(6, v)) / 20).toFixed(4) }));
  const keepTake = c.track === 'voce' ? c.take : e.take;
  const gen = c.gen || c;
  const trimOutMax = Math.max(0, gen.duration - (+e.trimIn || 0) - 0.05);
  const keep = uiText('I tagli non cancellano nulla: si possono sempre togliere.');
  const props = h('div', { class: 'hs-insp-row hs-insp-props' },
    h('div', { class: 'hs-pgroup hs-insp-time', role: 'group', 'aria-label': uiText('Posizione, durata e tagli') },
      numIn(uiText('Inizio'), 's', c.start, v => {
        const delta = Math.max(0, v) - c.start;
        if (isPointClip(c) && !c.detached) { if (c.voiceTake != null) setEdit(c.id, { dStart: undefined, sync: syncAt(c, Math.max(0, v)) }); return; }
        if (c.detached) setEdit(c.id, { absStart: (e.absStart ?? c.gen.start) + delta });
        else setEdit(c.id, { dStart: (+e.dStart || 0) + delta });
      }, { min: '0', id: 'hsInspStart', title: uiText`Inizio della clip nella composizione (da ${fmtTime(c.start)} a ${fmtTime(c.start + c.duration)})` }),
      numIn(uiText('Durata'), 's', c.duration, v => setEdit(c.id, { trimOut: (+e.trimOut || 0) + (c.duration - Math.max(0.05, v)), take: keepTake }), { min: '0.05', id: 'hsInspDur' }),
      numIn(uiText('Taglio iniziale'), 's', e.trimIn || 0, v => setEdit(c.id, { trimIn: Math.max(0, v), take: keepTake }), { min: '0', id: 'hsInspTrimIn', title: uiText('Secondi tolti all\'inizio della sorgente. ') + keep }),
      numIn(uiText('Taglio finale'), 's', e.trimOut || 0, v => setEdit(c.id, { trimOut: Math.min(trimOutMax, c.loop ? v : Math.max(0, v)), take: keepTake }), { ...(c.loop ? {} : { min: '0' }), id: 'hsInspTrimOut', title: (c.loop ? uiText('Suono ripetuto: un valore negativo allunga la clip. ') : uiText('Secondi tolti alla fine della sorgente. ')) + keep })),
    h('div', { class: 'hs-pgroup hs-insp-gain', role: 'group', 'aria-label': 'Volume' },
      h('div', { class: 'hs-field hs-pfield' }, h('span', { id: 'hsInspGainLbl' }, 'Volume'),
        h('span', { class: 'hs-pfield-in' },
          h('input', { type: 'range', id: 'hsInspGain', min: '-30', max: '6', step: '0.5', value: Math.max(-30, gainDb).toFixed(1), 'aria-label': uiText('Volume della clip'), 'aria-valuetext': gainDb > -40 ? `${gainDb.toFixed(1)} dB` : uiText('silenzio'), onchange: ev => setGainDb(+ev.target.value) }),
          h('input', { type: 'number', id: 'hsInspGainDb', class: 'hs-db', min: '-30', max: '6', step: '0.5', value: Math.max(-30, gainDb).toFixed(1), 'aria-label': uiText('Volume della clip in dB'), onchange: ev => setGainDb(+ev.target.value) }), h('span', { class: 'hs-unit' }, 'dB'))),
      h('label', { class: 'hs-check hs-insp-mute', title: uiText('La clip resta nella composizione ma non si sente') }, h('input', { type: 'checkbox', checked: !!c.muted, id: 'hsInspMute', onchange: ev => change(() => setEdit(c.id, { muted: ev.target.checked || undefined })) }), h('span', {}, uiText('Silenzia')))),
    h('div', { class: 'hs-pgroup hs-insp-env', role: 'group', 'aria-label': uiText('Volume nel tempo') },
      h('div', { class: 'hs-field hs-pfield' }, h('span', {}, uiText('Volume nel tempo')), envButton(c))));
  return region(head, isPointClip(c) && !c.detached ? syncBox(c) : null, props, envNotes(c), materialRow(c, take, gen));
}

/** Materiale della clip in una riga: che cosa suona, durata, licenza; sostituzione e provenienza a un clic. */
function materialRow(c, take, gen) {
  const sample = c.source && c.source.startsWith('sample:') ? hooks.sampleById(c.source.slice(7)) : null;
  if (c.kind === 'voce') return h('div', { class: 'hs-insp-row hs-insp-material' },
    h('p', { class: 'hs-insp-mat', html: sicon('mic') }, h('strong', {}, take && take.name ? uiText`Take «${take.name}»` : uiText('Registrazione della voce')), h('span', { class: 'hs-hint' }, uiText` · ${fmtTime(c.sourceDuration || gen.duration)} · originale non modificata`)));
  const lic = sample ? (sample.origin === 'tuo'
    ? [uiText` · Importato da te · ${licenseText(sample) ? uiText('licenza dichiarata: ') + licenseText(sample) : uiText('licenza non specificata')}`, missingInfo(sample).length ? h('em', { class: 'hs-lib-missing' }, uiText` · da completare: ${missingInfo(sample).join(', ')}`) : null]
    : [sample.license ? ` · ${sample.license}` : '']) : [];
  return h('div', { class: 'hs-insp-row hs-insp-material' },
    h('p', { class: 'hs-insp-mat', title: sample && sample.origin !== 'tuo' && sample.author ? `${sample.author}${sample.license ? ' · ' + sample.license : ''}` : null, html: sicon('library') },
      h('strong', {}, (sample || {}).title || c.label), sample ? h('span', { class: 'hs-hint' }, ` · ${fmtTime(sample.duration)}${c.loop ? uiText(' · ripetuto in ciclo') : ''}`, ...lic) : null),
    h('span', { class: 'hs-grow' }),
    c.cue ? dropdown({ id: 'hsSoundMenu', end: true, cls: 'hs-btn-menu', title: uiText('Sostituisci o togli il suono di questa indicazione'), html: sicon('swap') + uiText('<span>Sostituisci</span>') + sicon('chevronDown') },
      menuItem('hsSoundLibrary', sicon('library'), uiText('Dalla biblioteca…'), () => chooseSound(c.cue, c.kind, 'library')),
      menuItem('hsSoundImport', sicon('upload'), uiText('Importa un altro file…'), () => chooseSound(c.cue, c.kind, 'file')),
      menuItem('hsSoundRemove', sicon('close'), uiText('Togli il suono'), () => removeSound(c), { title: uiText('L\'indicazione resta nella Partitura, il suono torna da reperire') })) : null,
    sample ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsSoundInfo', title: uiText('Autore, fonte, licenza e dati del file'), onclick: () => openLibrary({ mode: 'browse', info: sample.id }), html: sicon('info') + uiText('<span>Provenienza</span>') }) : null);
}

/**
 * Effetto in un punto del testo: la posizione nel testo non dice quando la
 * parola viene pronunciata. Finché non è sincronizzato a orecchio, l'effetto
 * è collocato con una stima (proporzione del testo nella durata della voce).
 * Sincronizzazione assistita, manuale: si ascolta, ci si ferma sulla parola,
 * «Sincronizza qui». Una nuova take richiede una nuova sincronizzazione.
 */
function syncBox(c) {
  const cue = S.project.cues.find(x => x.id === c.cue);
  const a = S.project.anchors[c.cue];
  const ctx = a && S.resolved.text != null ? pointContext(S.resolved.text, a.s) : null;
  const e = editOf(c.id);
  const take = c.voiceTake && S.project.takes.find(t => t.id === c.voiceTake);
  const state = c.sync === 'sincronizzato' ? uiText`Sincronizzato a orecchio: ${(c.start - c.voiceBase).toFixed(2).replace('.', uiText(','))} s nella take${take && take.name ? ` «${take.name}»` : ''}.`
    : c.sync === 'nuova-take' ? uiText('La take della voce è cambiata: la sincronizzazione fatta prima non vale più. Posizione stimata dal testo, da sincronizzare di nuovo.')
      : c.voiceTake ? uiText('Posizione stimata dal testo (non è il momento in cui la parola viene detta): da sincronizzare ascoltando la voce.')
        : uiText('Posizione stimata: registra la voce del brano, poi sincronizza l\'effetto ascoltandola.');
  const canSync = c.voiceTake != null;
  const spazio = cue && cue.relation === 'spazio' ? uiText(' «Lascia spazio al suono»: la pausa per il suono la fa chi legge; il montaggio non interrompe la registrazione.') : '';
  // Una riga: dove sta nel testo, lo stato (per esteso nel suggerimento e per i lettori di schermo, breve a vista), i due comandi.
  return h('div', { class: 'hs-insp-row hs-sync' + (c.sync === 'sincronizzato' ? ' ok' : ' todo'), id: 'hsSync' },
    h('span', { class: 'hs-sync-icon', html: sicon('punto') }),
    ctx ? h('p', { class: 'hs-sync-where' }, uiText('Nel testo: '), h('q', {}, `…${ctx.before} `, h('b', { 'aria-label': uiText('punto dell\'effetto') }, '‸'), ` ${ctx.after}…`)) : h('p', { class: 'hs-warn' }, uiText('Il punto nel testo non è stato ritrovato: sceglilo di nuovo nella Partitura.')),
    h('p', { class: 'hs-sync-state', id: 'hsSyncState', title: state + spazio }, c.sync === 'sincronizzato' ? state : c.sync === 'nuova-take' ? uiText('Take cambiata: da sincronizzare di nuovo') : c.voiceTake ? uiText('Posizione stimata dal testo') : uiText('Registra prima la voce del brano'), h('span', { class: 'hs-sr' }, ' — ' + state + spazio)),
    h('span', { class: 'hs-grow' }),
    e.sync ? h('button', { class: 'hsw-linklike', type: 'button', id: 'hsSyncClear', onclick: () => change(() => setEdit(c.id, { sync: undefined })) }, uiText('Torna alla stima')) : null,
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsSyncListen', title: uiText('Ascolta la voce da qualche secondo prima dell\'effetto'), onclick: () => { const from = Math.max(0, c.start - 3); S.seek = from; startPlayback(from, c.start + 2.5); }, html: sicon('play') + uiText('<span>Ascolta intorno al punto</span>') }),
    h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsSyncHere', disabled: !canSync, title: canSync ? uiText('L\'effetto comincia dove si trova ora la testina di riproduzione') : uiText('Prima registra la voce del brano'), onclick: () => syncToPlayhead(c), html: sicon('punto') + uiText`<span>Sincronizza alla testina (${fmtTime(S.player ? S.player.position() : S.seek)})</span>` }));
}
/** Toglie il suono dall'indicazione: torna «da reperire» (il file importato resta nella biblioteca). */
function removeSound(c) {
  const cue = S.project.cues.find(x => x.id === c.cue);
  if (!cue) return;
  change(() => { delete cue.sample; }, { redraw: false });
  S.montage.selected = 'm-' + cue.id;
  compose(); renderMix();
  setMixStatus(uiText`«${cue.note || c.label}»: suono tolto, di nuovo da reperire.`, 'ok');
}
async function syncToPlayhead(c) {
  const at = S.player ? S.player.position() : S.seek;
  if (S.player) stopPlayback();
  S.seek = at;
  // La posizione è ammessa anche fuori dalla voce del brano (l'effetto resta legato al brano,
  // alla stessa distanza), ma di solito è una testina dimenticata altrove, per esempio a 0:00:
  // lo si dice prima, con la conseguenza; la posizione scelta non viene corretta.
  const tl = S.timeline || compose();
  const voice = tl.clips.find(x => x.kind === 'voce' && x.brano === c.brano && x.take === c.voiceTake) || tl.clips.find(x => x.kind === 'voce' && x.brano === c.brano);
  if (voice) {
    const end = voice.start + voice.duration;
    const off = at < voice.start - 0.05 ? voice.start - at : at > end + 0.05 ? at - end : 0;
    if (off) {
      const b = S.resolved.brani.find(x => x.id === c.brano);
      const letter = b ? b.letter : '';
      const before = at < voice.start;
      const ok = await ask({ title: uiText('Testina fuori dalla voce del brano'),
        text: [h('p', {}, uiText`La testina è a ${fmtTime(at)}, ${sComma(off)} s ${before ? uiText('prima dell’inizio') : uiText('dopo la fine')} della voce del brano ${letter} (${fmtTime(voice.start)} – ${fmtTime(end)}).`),
          h('p', {}, uiText`L'effetto «${c.label}» comincerebbe lì, fuori dalla voce. Resterebbe legato al brano ${letter}, alla stessa distanza, anche se il brano si sposta.`),
          h('p', {}, uiText('Per sincronizzarlo con una parola, ascolta il brano e fermati su quella parola.'))],
        ok: uiText('Sincronizza lì'), cancel: uiText('Annulla'), ofDoc: true });
      if (!ok) { setMixStatus(uiText('Sincronizzazione annullata: l’effetto resta dov’era.')); return; }
    }
  }
  change(() => setEdit(c.id, { dStart: undefined, sync: syncAt(c, at) }));
  setMixStatus(uiText`Effetto «${c.label}» sincronizzato a ${fmtTime(at)}.`, 'ok');
}
const sComma = (v, d = 1) => (+v).toFixed(d).replace('.', uiText(','));

/** Modifiche di montaggio rimaste senza clip: visibili, eliminabili solo su richiesta. */
/** Porta alla scheda Composizione, sul materiale mancante. */
function showMissing(id) {
  S.montage.popover = null;
  S.montage.dockOpen = true;
  S.montage.tab = 'comp';
  renderMix();
  const li = document.querySelector(`#hsMissingMaterials [data-material="${CSS.escape(id)}"]`);
  if (li) { li.scrollIntoView({ block: 'nearest' }); const b = li.querySelector('button'); if (b) b.focus({ preventScroll: true }); }
}

/**
 * Materiali perduti in un archivio di allora: che cosa manca, chi lo usava, e il comando per
 * recuperarlo reimportando il file originale (riconosciuto solo dall'impronta).
 */
function missingPanel() {
  const list = M.missingMaterials(S.project);
  if (!list.length) return null;
  const at = f => { const e = f.edit || {}; return fmtTime(e.absStart ?? ((+f.start || 0) + (+e.dStart || 0))); };
  return h('section', { class: 'hs-insp-group hs-missing-materials', id: 'hsMissingMaterials' },
    h('h4', {}, uiText`${list.length === 1 ? uiText('1 materiale mancante') : list.length + uiText(' materiali mancanti')} da un archivio`),
    h('p', { class: 'hs-hint' }, uiText('Suoni importati che un archivio esportato da una versione precedente non conteneva. Se hai ancora il file originale, «Recupera il materiale» lo riconosce dal contenuto (non dal nome) e rimette clip e indicazioni come erano.')),
    h('ul', {}, ...list.map(m => h('li', { 'data-material': m.id },
      h('div', { class: 'hs-missing-what' },
        h('strong', {}, `«${m.title}»`),
        h('span', {}, [m.duration ? `${(+m.duration).toFixed(1).replace('.', uiText(','))} s` : '', m.clips.length ? uiText`${m.clips.length === 1 ? uiText('1 suono aggiunto') : m.clips.length + uiText(' suoni aggiunti')} a mano (${m.clips.map(f => `«${f.label || m.title}» a ${at(f)}`).join(', ')})` : '',
          m.cues.length ? uiText`${m.cues.length === 1 ? uiText('1 indicazione') : m.cues.length + uiText(' indicazioni')} della Partitura (${m.cues.map(id => `«${(S.project.cues.find(c => c.id === id) || {}).note || uiText('senza nome')}»`).join(', ')})` : ''].filter(Boolean).join(' · ')),
        m.sha256 ? null : h('span', { class: 'hs-missing-nohash' }, uiText('L\'impronta del file originale non è stata conservata: il recupero automatico non è possibile. Puoi reimportare il file e rifare le clip a mano.'))),
      m.sha256 ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => recoverMaterial(m), html: sicon('upload') + uiText('<span>Recupera il materiale…</span>') }) : null))));
}

/** Sceglie un file e, se è lo stesso del materiale perduto, propone di rimettere clip e indicazioni. */
function recoverMaterial(m) {
  const input = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.oga,.flac,.m4a,.webm', hidden: true }), still = here(), { project } = S;
  input.addEventListener('change', () => arriving(project, async () => {
    const file = input.files[0]; input.remove();
    if (!file) return;
    if (!still()) { tooLate(file); return; }
    setMixStatus(uiText`Verifica di «${file.name}»…`, 'busy');
    let res;
    try { res = await recoverCheck(file, m); } catch (e) { setMixStatus(uiText`Impossibile leggere «${file.name}»: ${e.message}`, 'error'); return; }
    if (!still()) return;
    if (!res.match) {
      setMixStatus(uiText`«${file.name}» non è il file originale di «${m.title}»: il contenuto è diverso (impronta). Nessuna associazione è stata fatta.`, 'error');
      return;
    }
    const cur = M.missingMaterials(S.project).find(x => x.id === m.id) || m;
    const clips = cur.clips, cues = cur.cues;
    // Indicazioni che nel frattempo hanno ricevuto un altro suono: restano come sono.
    const taken = ((S.project.missingMaterials || []).find(x => x.id === m.id) || { cues: [] }).cues.filter(id => { const c = S.project.cues.find(x => x.id === id); return c && c.sample; });
    const what = [clips.length ? uiText`${clips.length === 1 ? uiText('il suono aggiunto a mano') : uiText`i ${clips.length} suoni aggiunti a mano`} (posizione, durata, tagli, volume, volume nel tempo e dissolvenze di allora)` : '',
      cues.length ? uiText`${cues.length === 1 ? uiText("l'indicazione della Partitura") : uiText`le ${cues.length} indicazioni della Partitura`} ${cues.length === 1 ? uiText('che lo usava') : uiText('che lo usavano')}` : ''].filter(Boolean).join(uiText(' e '));
    const ok = await ask({ title: uiText`È il file di «${m.title}»`, text: [
      h('p', {}, uiText`Il contenuto di «${file.name}» è identico a quello del file originale. Vuoi ripristinare ${what}?`),
      taken.length ? h('p', {}, uiText`${taken.length === 1 ? uiText("Un'indicazione è già stata completata") : taken.length + uiText(' indicazioni sono già state completate')} con un altro suono: ${taken.length === 1 ? uiText('resta') : uiText('restano')} com'è.`) : null,
      h('p', {}, res.existing ? uiText`Questo suono è già nella tua Biblioteca come «${res.existing.title}»: verrà usato quello, senza copie.` : uiText('Il file verrà aggiunto ai tuoi suoni nella Biblioteca.'))
    ].filter(Boolean), ok: uiText('Ripristina'), cancel: uiText('Annulla'), ofDoc: true });
    if (!ok) { setMixStatus(uiText('Recupero annullato: nulla è stato cambiato.')); return; }
    let id;
    try { id = res.existing ? res.existing.id : await storeRecovered(file, m, res.sha); } catch (e) { setMixStatus(uiText`Impossibile recuperare «${m.title}»: ${e.message}`, 'error'); return; }
    if (!still()) return;
    const src = 'sample:' + id;
    const back = [];
    change(() => {
      const p = S.project;
      const mine = (p.lostClips || []).filter(f => (f.source || '').replace(/^sample:/, '') === m.id);
      for (const f of mine) {
        const { edit, missingSound, ...clip } = f;
        p.freeClips.push({ ...clip, source: src });
        if (edit && !p.edits[f.id]) p.edits[f.id] = edit;
        back.push(f.id);
      }
      p.lostClips = (p.lostClips || []).filter(f => !mine.includes(f));
      if (!p.lostClips.length) delete p.lostClips;
      for (const cid of cues) { const c = p.cues.find(x => x.id === cid); if (c && !c.sample) c.sample = id; }
      // Volume nel tempo disegnato su questo materiale: stesso contenuto (stessa impronta), quindi la curva
      // ritrova il suo materiale e non va segnalata da rivedere.
      for (const e of Object.values(p.edits)) if (e && e.env && e.env.src === 'sample:' + m.id) e.env = { ...e.env, src };
      p.missingMaterials = (p.missingMaterials || []).filter(x => x.id !== m.id);
      if (!p.missingMaterials.length) delete p.missingMaterials;
    });
    setMixStatus(uiText`«${m.title}» recuperato: ${[back.length ? uiText`${back.length} ${back.length === 1 ? uiText('suono') : uiText('suoni')} di nuovo nella composizione` : '', cues.length ? `${cues.length} ${cues.length === 1 ? uiText('indicazione completata') : uiText('indicazioni completate')}` : ''].filter(Boolean).join(', ')}.`, 'ok');
  }));
  document.getElementById('app').append(input);
  input.click();
}

function orphanEdits(ids) {
  const describe = id => {
    const e = S.project.edits[id] || {};
    const what = [e.dStart ? uiText`spostamento ${e.dStart > 0 ? '+' : ''}${(+e.dStart).toFixed(2)} s` : '', e.absStart != null ? uiText`posizione autonoma a ${fmtTime(e.absStart)}` : '',
      e.trimIn || e.trimOut ? uiText('tagli') : '', e.gain != null ? uiText`volume ${fmtDb(e.gain)}` : '', e.fadeIn || e.fadeOut ? uiText('dissolvenze') : '', e.muted ? uiText('silenziata') : ''].filter(Boolean).join(', ');
    let origin = uiText('clip non più presente');
    if (id.startsWith('v-')) { const b = id.slice(2); origin = S.project.brani[b] ? uiText`voce del brano «${(S.project.brani[b].head || '').slice(0, 30)}…», non più collegato al testo` : uiText('voce di un brano eliminato'); }
    if (id.startsWith('c-')) { const cue = S.project.cues.find(x => x.id === id.slice(2)); origin = cue ? uiText`«${cue.note || cue.sample || uiText('indicazione')}», il cui brano non è più nel testo` : uiText('indicazione eliminata'); }
    return { origin, what: what || uiText('nessun dettaglio') };
  };
  return h('section', { class: 'hs-orphan-edits', id: 'hsOrphanEdits' },
    h('h4', {}, uiText`${ids.length === 1 ? uiText('1 modifica') : ids.length + uiText(' modifiche')} di montaggio senza clip`),
    h('p', { class: 'hs-hint' }, uiText('Sono state fatte su clip che ora non compaiono (brano scollegato o indicazione rimossa). Restano salvate: se il brano viene ricollegato tornano attive. Puoi eliminarle se non servono più.')),
    h('ul', {}, ...ids.map(id => { const d = describe(id); return h('li', { 'data-edit': id }, h('span', {}, h('strong', {}, d.origin), ' — ', d.what),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => change(() => { delete S.project.edits[id]; }) }, uiText('Elimina'))); })),
    ids.length > 1 ? h('button', { class: 'btn btn-danger btn-sm', type: 'button', onclick: () => change(() => { for (const id of ids) delete S.project.edits[id]; }) }, uiText('Elimina tutte')) : null);
}

function toggleDetach(c) {
  const e = editOf(c.id);
  const base = e.absStart ?? (c.gen.start + (+e.dStart || 0));
  change(() => {
    if (c.detached) setEdit(c.id, { absStart: undefined, dStart: base - c.gen.start });
    else setEdit(c.id, { absStart: base, dStart: undefined });
  });
}

function deleteFree(id) {
  change(() => { S.project.freeClips = S.project.freeClips.filter(f => f.id !== id); delete S.project.edits[id]; });
  S.montage.selected = null;
  renderMix();
}

function mixBlank() {
  return h('div', { class: 'hs-mix-blank' }, blankGuide({
    id: 'hsMixBlank',
    title: uiText('Ancora niente da montare'),
    lead: uiText('Il montaggio si compone dalla Partitura: ogni brano diventa una voce sulla linea del tempo, nell\'ordine del testo.'),
    steps: [
      ['mic', uiText('Voci'), uiText('Le take scelte in Registrazione, una dopo l\'altra, con le pause che hai indicato.')],
      ['ambiente', uiText('Effetti e ambienti'), uiText('I suoni delle indicazioni di regia, già al loro posto: puoi spostarli e regolarne volume e dissolvenze.')],
      ['download', uiText('Ascolto ed esportazione'), uiText('Ascolti l\'insieme, curi volumi e dissolvenze, poi esporti in MP3 o WAV.')]
    ],
    actions: [
      h('button', { class: 'btn btn-primary', type: 'button', id: 'hsMixBlankScore', onclick: () => hooks.openScore(), html: sicon('write') + uiText('<span>Apri la Partitura</span>') }),
      h('button', { class: 'hsw-linklike', type: 'button', id: 'hsMixBlankDemo', onclick: () => hooks.createDemo('semplice') }, uiText('oppure prova con un esempio già pronto'))
    ],
    extra: h('p', { class: 'hs-hint' }, uiText('Solo suoni, senza voce? Comincia da «Aggiungi un suono», qui sopra.'))
  }));
}

/** «Aggiungi un suono»: la biblioteca chiede con quale funzione (effetto o ambiente), partendo da quella consigliata. */
function addFreeSound() {
  openLibrary({
    mode: 'add', pickLabel: uiText('Aggiungi'),
    onPick: (s, fn) => {
      const id = M.uid('u');
      document.activeElement.blur(); // si torna a montare: dal pulsante che l'ha aperta, Spazio riaprirebbe la Biblioteca invece di far ascoltare
      change(() => { S.project.freeClips.push({ id, track: fn === 'ambiente' ? 'ambienti' : 'effetti', source: 'sample:' + s.id, start: +S.seek.toFixed(3), label: s.title, loop: false }); });
      select(id);
      setMixStatus(uiText`«${s.title}» aggiunto come ${fn === 'ambiente' ? uiText('ambiente') : uiText('effetto')} a ${fmtTime(S.seek)}.`, 'ok');
    }
  });
}
/**
 * Cambia la funzione di un suono aggiunto a mano: passa fra Effetti e Ambienti.
 * Restano materiale, posizione, durata, tagli, volume, dissolvenze e le altre
 * modifiche (stesso id: la modifica di montaggio lo segue). Nessuna ripetizione
 * aggiunta. Cambia solo il trattamento della traccia (volume della traccia, e
 * per gli ambienti l'abbassamento durante il parlato, se attivo).
 */
function setFunction(c, fn) {
  const f = S.project.freeClips.find(x => x.id === c.id);
  if (!f) return;
  const track = fn === 'ambiente' ? 'ambienti' : 'effetti';
  if (f.track === track) return;
  change(() => { f.track = track; });
  setMixStatus(uiText`«${c.label}» ora è usato come ${fn === 'ambiente' ? uiText('ambiente') : uiText('effetto')}: posizione, durata, tagli, volume e dissolvenze restano uguali.`, 'ok');
}
/** Porta all'indicazione nella Partitura (la funzione di un suono della partitura si cambia lì). */
function openCueInScore(c) {
  if (!hooks.setView) return;
  Promise.resolve(hooks.setView('scrittura')).then(() => {
    const btn = $('#hsScoreBtn');
    if (btn && btn.getAttribute('aria-pressed') !== 'true') btn.click();
    if (c.brano) selectBrano(c.brano);
  });
}
/** Che cosa toglie «Ripristina la clip», dalle modifiche che la clip ha davvero (la curva resta). */
function clipResetText(e) {
  const what = [
    e.dStart || e.absStart != null ? uiText('spostamento') : '', e.absStart != null ? uiText('scollegamento dal brano') : '',
    e.trimIn || e.trimOut ? uiText('tagli') : '', e.gain != null ? 'volume' : '', e.muted ? uiText('silenziamento') : '',
    e.sync ? uiText('sincronizzazione') : '', e.fadeIn != null || e.fadeOut != null ? uiText('dissolvenze del sistema precedente') : ''].filter(Boolean);
  return uiText`Toglie: ${what.join(', ') || uiText('le modifiche')}.${e.env ? uiText(' La curva del volume resta.') : ''}`;
}
/**
 * «Ripristina la composizione»: toglie tutte le modifiche di montaggio e i suoni aggiunti a mano.
 * La conferma elenca che cosa si toglie (con i numeri di questo progetto) e che cosa resta.
 */
function resetAll() {
  const edits = Object.values(S.project.edits || {});
  const n = k => edits.filter(k).length;
  const pl = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  const gone = [
    [n(e => e.dStart || e.absStart != null || e.trimIn || e.trimOut || e.gain != null || e.muted || e.fadeIn != null || e.fadeOut != null), uiText('clip con spostamenti, tagli o volumi cambiati'), uiText('clip con spostamenti, tagli o volumi cambiati')],
    [n(e => e.env), uiText('curva del volume nel tempo'), uiText('curve del volume nel tempo')],
    [n(e => e.sync), uiText('sincronizzazione degli effetti'), uiText('sincronizzazioni degli effetti')],
    [n(e => e.absStart != null), uiText('clip scollegata dal brano (torna a seguirlo)'), uiText('clip scollegate dal brano (tornano a seguirlo)')],
    [S.project.freeClips.length, uiText('suono aggiunto a mano (tolto dalla composizione, resta nella Biblioteca)'), uiText('suoni aggiunti a mano (tolti dalla composizione, restano nella Biblioteca)')]
  ].filter(([k]) => k).map(([k, one, many]) => pl(k, one, many));
  const msg = uiText`Si tolgono: ${gone.join('; ') || uiText('regolazioni di clip non più presenti')}. `
    + uiText('Restano: testo e indicazioni, take registrate, suoni assegnati alle indicazioni, intervallo e attesa, volumi delle tracce e generale, trattamenti del Mix. ')
    + uiText('Puoi annullare con Ctrl+Z.');
  core.confirm(uiText('Ripristinare la composizione generata?'), msg, () => {
    change(() => { S.project.edits = {}; S.project.freeClips = []; });
    setMixStatus(uiText('Composizione ripristinata. Annulla con Ctrl+Z.'), 'ok');
  });
}

// ------------------------------------------------------------------ zoom e navigazione
function zoom(f, clientX) {
  const sc = $('#hsScroller');
  const old = S.montage.pps;
  const pps = Math.max(MIN_PPS, Math.min(MAX_PPS, old * f));
  if (pps === old) return;
  settle();
  const anchor = sc ? (clientX != null ? Math.max(0, clientX - sc.getBoundingClientRect().left - labelsWidth()) : lanesView(sc) / 2) : 0;
  const t = sc ? (sc.scrollLeft + anchor) / old : 0;
  S.montage.pps = pps;
  renderMix();
  const sc2 = $('#hsScroller');
  if (sc2) sc2.scrollLeft = Math.max(0, t * pps - anchor);
}
export function zoomFit() {
  const sc = $('#hsScroller');
  const tl = S.timeline || compose();
  const w = sc ? lanesView(sc) - 40 : 900;
  S.montage.pps = Math.max(MIN_PPS, Math.min(MAX_PPS, w / Math.max(5, tl.duration)));
  renderMix();
}

function updateClock() {
  const pos = S.player ? S.player.position() : S.seek;
  const c = $('#hsClock'); if (c && S.timeline) c.textContent = `${fmtTime(pos)} / ${fmtTime(S.timeline.duration)}`;
  const ph = $('#hsPlayhead'); if (ph) ph.style.left = pos * S.montage.pps + 'px';
  const sy = $('#hsSyncHere span'); if (sy) sy.textContent = uiText`Sincronizza alla testina (${fmtTime(pos)})`;
  if (S.player) {
    const sc = $('#hsScroller');
    const x = pos * S.montage.pps;
    if (sc && S.montage.follow && (x < sc.scrollLeft || x > sc.scrollLeft + lanesView(sc) - 40)) sc.scrollLeft = Math.max(0, x - 60);
    const p = S.player.peak();
    S.montage.peakHold = Math.max(S.montage.peakHold || 0, p);
    const fill = $('#hsMasterFill');
    if (fill) fill.style.width = Math.min(100, Math.max(0, (20 * Math.log10(Math.max(p, 1e-4)) + 48) / 48 * 100)) + '%';
    if (p >= 0.999) { S.montage.clipped = true; const led = $('#hsClipLed'); if (led) led.classList.add('on'); }
    const lbl = $('#hsPeakLabel'); if (lbl) lbl.textContent = uiText`picco campioni ${fmtDb(S.montage.peakHold)}`;
  }
}

/** Misura del mix su richiesta (o riascolto dopo il confronto). */
async function measureNow(kind) {
  if (kind === 'replay') { replay(); return; }
  try {
    if (S.project.post.normalize) {
      S.project.post.normCache = null;
      await ensureNormalization(m => setMixStatus(m, 'busy'));
      setMixStatus('');
    } else {
      setMixStatus(uiText('Misuro il volume del mix…'), 'busy');
      const tl = compose();
      const rendered = await A.render(tl, await ensureBuffers(tl), 48000);
      S.montage.lastMeasure = await measureBuffer(rendered);
      setMixStatus('');
    }
    compose(); renderAround();
  } catch (e) { setMixStatus(uiText('Misura non riuscita: ') + e.message, 'error'); }
}

function togglePlay() { if (S.player && !S.player.ended) { stopPlayback(); S.montage.listen = null; renderMix(); } else startPlayback(S.seek >= (S.timeline || {}).duration - 0.05 ? 0 : S.seek); }

/**
 * Ascolto. listen (facoltativo) distingue i modi d'ascolto di una clip:
 *   { kind: 'loop', id, from, until }  la composizione (tutte le tracce) nell'intervallo
 *                                      della clip, ripetuta finché non si ferma;
 *   { kind: 'solo', id, track }        solo il materiale della clip, con il suo volume,
 *                                      le dissolvenze e la curva, senza le altre clip.
 * Sono modi dell'ascolto: non cambiano il progetto né l'esportazione.
 * Preparandolo si può averlo fermato, averne chiesto un altro, aver cambiato vista o documento: allora non parte.
 */
export async function startPlayback(from = 0, until, listen = null) {
  const again = !!listen && listen === S.montage.listen, measured = S.project.post.normCache;
  stopPlayback();
  const mine = S.starting = {};
  let busy = null;
  const say = m => { setMixStatus(m, 'busy'); busy = S.montage.status; };
  const dropped = () => {
    if (S.starting === mine) return false;
    if (busy && S.montage.status === busy) setMixStatus('');
    return true;
  };
  S.montage.listen = listen;
  // Confronto: la stessa composizione senza alcun trattamento.
  let tl = S.montage.bypass ? compose({ bypassPost: true }) : await ensureNormalization(say);
  if (dropped()) return;
  // Confronto mentre si disegna la curva di un ambiente: solo l'ascolto, mai il progetto o l'esportazione.
  if (S.montage.noDuck && tl.post && tl.post.duck) tl = { ...tl, post: { ...tl.post, duck: false } };
  // Anteprima di «Adatta alla voce» nella vista «Proposta»: si ascolta la curva proposta (solo l'ascolto).
  if (S.montage.adapt) tl = { ...tl, clips: tl.clips.map(adaptListenClip) };
  const solo = listen && listen.kind === 'solo';
  if (solo) tl = { ...tl, clips: tl.clips.filter(x => x.id === listen.id) };
  // Solo la clip: il volume della sua traccia, anche se la traccia è silenziata o un'altra è in «solo».
  const gainOf = solo ? (t => (t === listen.track ? S.project.mix[t] : 0)) : effectiveTrackGain;
  try {
    say(uiText('Preparo l\'ascolto…'));
    const bufs = await ensureBuffers(tl);
    if (dropped()) return;
    S.montage.peakHold = 0; S.montage.clipped = false;
    S.player = A.play(tl, bufs, from, gainOf, until);
    setMixStatus('');
    // Un altro giro di «Ripeti»: si vede già tutto (la fascia sulla scala dei tempi), niente da ridisegnare.
    if (again && $('#hsLoopBand') && S.project.post.normCache === measured) { const led = $('#hsClipLed'); if (led) led.classList.remove('on'); }
    else renderAround();
    const tick = () => {
      if (!S.player) return;
      updateClock();
      if (S.player.ended) {
        // Fine dell'intervallo (until): le sorgenti già programmate oltre quel punto si fermano davvero.
        S.player.stop();
        // Ascolto ripetuto: si riparte dall'inizio dell'intervallo (con le modifiche fatte nel frattempo).
        if (listen && listen.kind === 'loop' && S.montage.listen === listen) { S.player = null; startPlayback(listen.from, listen.until, listen); return; }
        S.seek = until ? from : 0;
        S.player = null;
        S.montage.listen = null;
        renderAround();
        if (S.montage.clipped) setMixStatus(uiText('Durante l\'ascolto il mix ha superato 0 dBFS: abbassa il volume generale o delle tracce più forti.'), 'warn', { keep: true });
        return;
      }
      S.raf = requestAnimationFrame(tick);
    };
    S.raf = requestAnimationFrame(tick);
  } catch (e) { if (!dropped()) setMixStatus(uiText('Impossibile ascoltare: ') + e.message, 'error'); }
}
/** «Ascolta da qui»: la composizione dall'inizio della clip, fino alla fine. */
function playClip(c) { S.seek = c.start; startPlayback(c.start); }
/** Ascolto ripetuto dell'intervallo della clip, con tutte le tracce; di nuovo per fermarlo. */
function loopClip(c) {
  if (S.montage.listen && S.montage.listen.kind === 'loop' && S.montage.listen.id === c.id) { stopPlayback(); S.montage.listen = null; renderMix(); return; }
  S.seek = c.start;
  startPlayback(c.start, c.start + c.duration, { kind: 'loop', id: c.id, from: c.start, until: c.start + c.duration });
}
/** Solo il materiale della clip (una volta). */
function soloClip(c) {
  if (S.montage.listen && S.montage.listen.kind === 'solo' && S.montage.listen.id === c.id) { stopPlayback(); S.montage.listen = null; renderMix(); return; }
  S.seek = c.start;
  startPlayback(c.start, c.start + c.duration, { kind: 'solo', id: c.id, track: c.track });
}
/** Riprende l'ascolto in corso dalla posizione attuale, nello stesso modo (dopo un confronto). */
export function replay() {
  if (!S.player || S.player.ended) return;
  const l = S.montage.listen;
  startPlayback(S.player.position(), l ? l.until : undefined, l);
}
/** Zoom sulla clip: la clip occupa la larghezza visibile («Adatta» torna alla vista intera). */
function zoomToClip(c) {
  const sc = $('#hsScroller');
  const w = sc ? lanesView(sc) - 80 : 800;
  S.montage.pps = Math.max(MIN_PPS, Math.min(MAX_PPS, w / Math.max(0.2, c.duration)));
  renderMix();
  const sc2 = $('#hsScroller');
  if (sc2) sc2.scrollLeft = Math.max(0, c.start * S.montage.pps - 40);
  const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(c.id)}"]`); if (n) n.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ messaggi
// Tre categorie (vedi STATO-ATTUALE, «Messaggi del Montaggio»):
// - conferme ('ok', ''): spariscono da sole dopo qualche secondo;
// - avvisi d'uso ('warn'): un'operazione non fatta e perché; restano un po' di più;
// - problemi ('error', oppure { keep: true }): restano finché non si chiudono o non arriva
//   un altro messaggio; i materiali mancanti e da sincronizzare restano comunque nella clip
//   e in «Da controllare»;
// - avanzamento ('busy'): resta finché l'operazione non lo sostituisce.
// Il messaggio sta nella barra di stato in basso, al posto del riepilogo della durata:
// non copre clip né comandi e non cambia l'altezza della timeline.
const STATUS_MS = { ok: 4500, '': 4500, warn: 7000 };
let statusTimer = 0;
function ensureStatusEl() {
  let st = $('#hsMixStatus');
  if (st) return st;
  const slot = $('.status-left') || $('#hsMix');
  if (!slot) return null;
  st = h('div', { class: 'hs-mix-status', id: 'hsMixStatus', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'hs-mix-status-text' }),
    h('button', { type: 'button', class: 'hs-mix-status-close', id: 'hsMixStatusClose', 'aria-label': uiText('Chiudi il messaggio'), title: uiText('Chiudi il messaggio'), html: sicon('close'), onclick: () => setMixStatus('') }));
  // In pausa mentre il puntatore o il fuoco sono sul messaggio.
  st.addEventListener('pointerenter', () => { st.dataset.hold = '1'; });
  st.addEventListener('pointerleave', () => { delete st.dataset.hold; armStatus(); });
  st.addEventListener('focusin', () => { st.dataset.hold = '1'; });
  st.addEventListener('focusout', () => { delete st.dataset.hold; armStatus(); });
  slot.prepend(st);
  return st;
}
function armStatus() {
  clearTimeout(statusTimer);
  const cur = S.montage.status;
  if (!cur || cur.keep || cur.kind === 'error' || cur.kind === 'busy') return;
  const left = Math.max(1200, cur.until - Date.now());
  statusTimer = setTimeout(() => {
    const st = $('#hsMixStatus');
    if (st && st.dataset.hold) { cur.until = Date.now() + 1500; armStatus(); return; }
    if (S.montage.status === cur) setMixStatus('');
  }, left);
}
/** Allinea il messaggio visibile allo stato (dopo un ridisegno, un cambio di progetto o di ambiente). */
export function showMixStatus() {
  const st = ensureStatusEl();
  if (!st) return null;
  const cur = S.montage.status;
  st.querySelector('.hs-mix-status-text').textContent = cur ? cur.msg : '';
  st.title = cur ? cur.msg : '';
  st.className = 'hs-mix-status' + (cur ? ' on ' + (cur.kind || 'info') + (cur.keep || cur.kind === 'error' ? ' keep' : '') : '');
  document.body.classList.toggle('hs-mix-msg', !!cur);
  return st;
}
export function setMixStatus(msg, kind = '', opts = {}) {
  S.montage.status = msg ? { msg, kind, keep: !!opts.keep, until: Date.now() + (STATUS_MS[kind] || 4500) } : null;
  const st = showMixStatus();
  armStatus();
  return st;
}

// ------------------------------------------------------------------ tastiera
export function onMontageKey(e) {
  if (S.view !== 'montaggio' || !S.project) return false;
  // I tasti sono di ciò che è aperto davanti, ovunque sia il fuoco: basta un clic su un punto vuoto perché non sia più lì. Le
  // Impostazioni stanno accanto, e mentre si monta possono restare aperte: i tasti sono loro solo se il fuoco è lì.
  if (inFront() || (e.target.closest && e.target.closest('#settingsPanel'))) return false;
  if (e.target.closest && e.target.closest('#hsDiary')) return false; // nel diario i tasti sono del diario
  const openMenu = e.key === 'Escape' && document.querySelector('details.hs-menu[open]');
  if (e.key === 'Escape' && (openMenu || S.montage.popover || S.montage.envEdit)) settle();
  if (openMenu) {
    e.preventDefault(); e.stopImmediatePropagation();
    closeMenus();
    const b = openMenu.querySelector(':scope > summary'); if (b) b.focus({ preventScroll: true });
    drawLate();
    return true;
  }
  if (e.key === 'Escape' && S.montage.popover) {
    e.preventDefault(); e.stopImmediatePropagation();
    const was = S.montage.popover;
    togglePopover(null);
    const b = $(was === 'checks' ? '#hsChecksBtn' : '#hsHelpBtn'); if (b) b.focus({ preventScroll: true });
    return true;
  }
  const inField = ofField(e);
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !inField && (k === 'z' || k === 'y')) {
    e.preventDefault(); e.stopImmediatePropagation();
    if (k === 'y' || (k === 'z' && e.shiftKey)) redo(); else undo();
    return true;
  }
  if (!ready()) return false; // le clip sono ancora quelle del documento di prima
  // Volume nel tempo: Esc esce dalla modalità, Canc elimina il punto (mai la clip), le frecce regolano il punto.
  if (envKey(e, inField)) return true;
  if (inField || e.ctrlKey || e.metaKey) return false;
  // Nel pannello inferiore (schede, maniglia, pulsanti) frecce e Canc non agiscono sulla clip selezionata. Alt+frecce sì: il browser, se no,
  // tornerebbe alla pagina di prima.
  if (e.target.closest && e.target.closest('#hsDock') && e.key !== 'Escape' && e.key !== ' ' && !e.altKey) return false;
  const sc = S.montage.selected && clipById(S.montage.selected);
  if (e.altKey && sc && sc.source && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    // Alt+frecce: accorcia o allunga la fine della clip (taglio non distruttivo).
    e.preventDefault();
    const dt = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1);
    change(() => { S.project.edits[sc.id] = cleanEdit(computeEdit(sc, editOf(sc.id), 'trim-r', dt, null)); });
    setTimeout(() => { const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(sc.id)}"]`); if (n) n.focus(); }, 0);
    return true;
  }
  if (e.altKey) return false;
  if (e.key === ' ' && !e.target.closest('button, .hs-missing')) { e.preventDefault(); togglePlay(); return true; }
  const c = S.montage.selected && clipById(S.montage.selected);
  if (e.key === 'Escape' && S.montage.selected && !c) { e.preventDefault(); e.stopImmediatePropagation(); select(null); return true; }
  if (!c || !c.source) return false;
  if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.altKey === false && e.ctrlKey === false && e.metaKey === false) {
    e.preventDefault();
    const dt = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1);
    change(() => { S.project.edits[c.id] = cleanEdit(computeEdit(c, editOf(c.id), 'move', dt, null)); });
    setTimeout(() => { const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(c.id)}"]`); if (n) n.focus(); }, 0);
    return true;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && c.free) { e.preventDefault(); deleteFree(c.id); return true; }
  // Il primo Esc toglie solo la selezione; il secondo torna alla scrittura.
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); select(null); return true; }
  return false;
}


// Cambiando la finestra cambia lo spazio per le tracce: si ridisegna (le grandezze temporali non cambiano).
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (S.view !== 'montaggio' || !S.project || document.querySelector('.hs-drag-info')) return;
    const total = [...document.querySelectorAll(".hs-lane")].reduce((n, l) => n + Math.round((l.offsetHeight - 8 - (envRow && envRow.track === l.dataset.track ? envRow.extra + envRow.ref : 0)) / ROW_H), 0);
    if (total && rowHeight(total) !== ROW_H) renderAround();
  }, 200);
});
