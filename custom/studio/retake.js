import { uiText } from './i18n.js';
// Hi-Storia Studio — rifare una frase sola di una take.
//
// Con un clic sul copione si sceglie una frase: si sente la fine di ciò che la precede, si rilegge solo quella, e la voce nuova si
// ascolta al suo posto, accanto a com'era. Tenendola nasce una take nuova; quella di partenza resta intera.
// Dove sta una frase nella registrazione lo si stima dalle pause (sentences.js). Se la stima sbaglia, l'inizio e la fine si spostano a
// mano, da una pausa all'altra. Le prove restano qui finché non si decide: prima di andarsene, o di esportare, lo si chiede.

import { S, HSW, $, h, core, sicon, M, A, store, ready, arriving, materialsArriving, stopPlayback } from './shared.js';
import { sentences, voiceMap, partsOf, partAt, reread, spanOf, splice, leadIn, leadOut } from './sentences.js';
import { renderRecord, recPrefs, startRecording, stopRecording, setStatus, note, listenTo, stopTakeAudio, paintListening, saveTake, offerTakes, numbered } from './record.js';
import { draftDialog, excerpt } from './score.js';

/**
 * S.retake è la scelta: di quale brano (brano, letter, text) e di quale take (base); quali frasi si sono chieste (asked) e quali si
 * rifanno (chosen): [prima, ultima]; anchor, da cui la scelta si allarga. Letta la take (open) ci sono i suoi campioni (sound), ciò che
 * se ne può rifare (parts, at: [prima, ultima]) e le pause che chiudono la scelta (range). tries: le prove { voice, sound }; shown:
 * quella che si ascolta, -1 com'era. busy: si sta preparando una prova, o salvandola.
 */
const passage = () => S.resolved.brani.find(x => x.id === S.selected);
const retakeOf = b => (b && S.retake && S.retake.brano === b.id ? S.retake : null);
/** Ci sono prove su cui decidere? */
export const undecidedTries = () => !!(S.retake && (S.retake.tries.length || S.retake.busy));
/** Lo stesso, o se ne sta registrando una: prima di andarsene si chiede (guardSentence). */
export const rereading = () => undecidedTries() || !!(S.recorder && S.recorder.redo);
const DECIDE = uiText('Prima scegli se tenere la frase rifatta.');
const one = R => R.chosen[0] === R.chosen[1];

// ------------------------------------------------------------------ le frasi, nel copione e nella take
/** Le frasi del copione che si possono rifare: serve una take, e più d'una frase (altrimenti si registra di nuovo il brano). */
export function redoable(b) {
  if ((S.recorder && !S.recorder.redo) || !M.takesOf(S.project, b.id).length) return [];
  const list = sentences(S.resolved.text.slice(b.s, b.e)); // le stesse di b.text, che di quel testo ha le righe
  return list.length > 1 ? list : [];
}

const known = new Map(); // audio di una take → { map, text, parts }: dove se ne sente la voce, e le sue parti per il testo di adesso
async function decode(blob) {
  const buffer = await A.audioContext().decodeAudioData(await blob.arrayBuffer());
  return { channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c)), rate: buffer.sampleRate };
}
/** I campioni di una take, e dove se ne sente la voce. */
async function read(t) {
  const r = await store.getAudio(t.audio);
  if (!r) throw new Error(uiText('Audio della take non trovato in questo browser.'));
  const sound = await decode(r.blob);
  if (!(known.get(t.audio) || {}).map) known.set(t.audio, { map: voiceMap(sound.channels, sound.rate) });
  return { ...sound, map: known.get(t.audio).map };
}
function partsIn(b, t) {
  const k = known.get(t.audio);
  if (k.text !== b.text) Object.assign(k, { text: b.text, parts: k.map ? partsOf(k.map, t.textSnapshot || b.text, b.text) : [] });
  return k;
}
let reading = '';
/** Le parti della take che si sta ascoltando. La prima volta va letta: finché non si sa, null. */
function whileHeard(b, t) {
  if (known.has(t.audio)) return partsIn(b, t);
  if (reading !== t.audio) {
    reading = t.audio;
    read(t).catch(() => { known.set(t.audio, { map: null }); }).then(() => { reading = ''; paintListening(); });
  }
  return null;
}

const here = t => S.project.takes.some(x => x.id === t.id);
/** Come si chiama una take dentro una frase: «Take 2», o il nome che le si è dato. '' se intanto è stata eliminata. */
function named(t) {
  const i = M.takesOf(S.project, t.brano).findIndex(x => x.id === t.id);
  return i < 0 ? '' : t.name ? uiText`take «${excerpt(t.name, 22)}»` : numbered(i);
}

// ------------------------------------------------------------------ la scelta
/** Di quale take si rifà la frase: quella che si sta ascoltando, altrimenti quella in uso. */
function baseOf(b) {
  const takes = M.takesOf(S.project, b.id), cur = S.takeAudio;
  return (cur && !cur.el.ended && takes.find(t => t.id === cur.take)) || M.selectedTake(S.project, b.id) || takes[takes.length - 1];
}
/** Sceglie le frasi del copione da una all'altra. base: di quale take; anchor: quella da cui poi la scelta si allarga. */
function choose(a, z = a, { base, anchor = a } = {}) {
  if (S.recorder || S.recStarting) return;
  if (undecidedTries()) { note(DECIDE); return; }
  const b = passage(), old = retakeOf(b), asked = [Math.min(a, z), Math.max(a, z)];
  base = base || (old && here(old.base) ? old.base : baseOf(b));
  const same = old && old.base.id === base.id;
  const R = S.retake = { project: S.project, brano: b.id, letter: b.letter, text: b.text, base, anchor, asked, chosen: asked, tries: [], shown: -1, busy: false, open: same ? old.open : read(base), sound: same ? old.sound : null };
  if (S.recSession && S.recSession.done && S.recSession.items.every(i => i.ok)) S.recSession = null; // il riepilogo di prima, come cambiando brano
  stopPlayback();
  stopTakeAudio();
  if (R.sound) place(R, b);
  else R.open.then(sound => { R.sound = sound; if (S.retake === R) { place(R, b); settled(R); } }, e => { if (S.retake === R) drop(uiText('Impossibile ascoltare la take: ') + ((e && e.message) || e), 'error'); });
  shown(R);
}
/** Dove stanno le frasi scelte. Quelle lette senza una pausa in mezzo si rifanno insieme: la scelta si allarga. */
function place(R, b) {
  const { map, parts } = partsIn(b, R.base), [a, z] = R.asked;
  if (parts.length < 2) {
    S.retake = null;
    R.problem = map && map.empty ? uiText`Nella ${named(R.base)} non si sente la voce.` : uiText`Nella ${named(R.base)} non ci sono pause fra una frase e l’altra: per cambiarne una registra di nuovo il brano.`;
    return;
  }
  const at = [parts.findLastIndex(p => p.now[0] <= a), parts.findIndex(p => p.now[1] >= z)], [first, last] = at.map(i => parts[i]);
  Object.assign(R, { parts, at, chosen: [first.now[0], last.now[1]], range: { from: first.from, to: last.to } });
}
function shown(R) {
  if (S.retake === R) bringUp(R.chosen); // prima di ridisegnare, che conserva lo scorrimento
  renderRecord();
  if (S.retake === R) tell(); else setStatus(R.problem, 'warn');
}
/** La take è stata letta: adesso si sa dove sta la frase. Si aggiorna ciò che cambia lì dov'è: ridisegnando si perderebbe un clic già cominciato. */
function settled(R) {
  if (S.retake !== R) { shown(R); return; }
  const { main, tools } = sentenceBar(passage(), recPrefs().keys);
  $('.hs-sent').replaceWith(tools);
  $('#hsRecBtn').children[1].textContent = main[0].children[1].textContent;
  paintListening();
  bringUp(R.chosen);
  tell();
}
/** Le frasi scelte si vedono, fra l'intestazione e la barra: si scorre quanto basta. */
function bringUp([a, z]) {
  const view = $('#hsRecord'), [first, last] = [a, z].map(i => view.querySelector(`.hs-sc-s[data-s="${i}"]`)), head = view.querySelector('.hs-rec-head'), bar = $('#hsRecConsole');
  if (!first || !last) return;
  const over = head.getBoundingClientRect().bottom + 10 - first.getBoundingClientRect().top, under = last.getBoundingClientRect().bottom + 10 - bar.getBoundingClientRect().top;
  if (over > 0) view.scrollTop -= over; else if (under > 0) view.scrollTop += Math.min(under, -over);
}
/** Si lascia la frase: di nuovo tutto il brano. */
function drop(say = '', kind = '') {
  S.retake = null;
  tellUnsaved();
  stopTakeAudio();
  renderRecord();
  setStatus(say, kind);
}
/** Prima di cambiare brano, o di ascoltare una take intera: la scelta si lascia. Se c'è da decidere no, e lo si dice: false. */
export function letGo() {
  if (undecidedTries()) { note(DECIDE); return false; }
  if (S.retake) { S.retake = null; setStatus(''); }
  return true;
}
/** La take in uso è cambiata: la frase scelta è la stessa, in quella. Le prove, se ci sono, restano della loro. */
export function follow(branoId, t) {
  const R = S.retake;
  if (R && R.brano === branoId && R.base.id !== t.id && !undecidedTries()) choose(...R.asked, { base: t, anchor: R.anchor });
}
/** Una take si è eliminata. Senza prove la sua frase non si può più rifare; con delle prove sì: i campioni sono ancora qui. */
export function forget(t) { if (S.retake && S.retake.base.id === t.id && !undecidedTries()) S.retake = null; }

const fits = (R, { from, to }) => from >= -1 && to <= R.sound.map.pauses.length && from < to;
/** Sposta l'inizio (from) o la fine (to) alla pausa accanto, e fa sentire quel capo. */
function move(side, by) {
  const R = S.retake, range = { ...R.range, [side]: R.range[side] + by };
  if (!fits(R, range)) return;
  R.range = range;
  renderRecord();
  const { a, b } = edges(R);
  listenTo('', () => (side === 'from' ? cut(R.sound, a, Math.min(b, a + 2.5)) : cut(R.sound, Math.max(a, b - 2.5), b)));
}
/** La take della scelta è stata letta, e la scelta c'è ancora? */
async function opened(R) {
  try { await R.open; } catch (e) { return false; } // non si legge: lo si è già detto (choose)
  return S.retake === R;
}

// ------------------------------------------------------------------ ascoltare
const wav = (channels, rate) => A.encodeWav({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: rate, getChannelData: c => channels[c] });
/** Un pezzo di registrazione, da ascoltare. Ai due capi sfuma in un attimo: nel mezzo di una parola si sentirebbe uno scatto. */
function cut({ channels, rate }, a, b) {
  const x = Math.max(0, Math.round(a * rate)), z = Math.min(channels[0].length, Math.round(b * rate)), f = Math.min(Math.round(0.01 * rate), (z - x) >> 1);
  return wav(channels.map(c => {
    const d = c.slice(x, z);
    for (let i = 0; i < f; i++) { d[i] *= i / f; d[d.length - 1 - i] *= i / f; }
    return d;
  }), rate);
}
/** Da dove a dove far sentire la parte scelta: tutta, con un po' delle pause che la chiudono. */
function edges({ sound: { map }, range: { from, to } }) {
  const { a, b } = spanOf(map, { from, to });
  return { a: from < 0 ? a - 0.3 : Math.max(map.pauses[from].a, a - 0.1), b: to >= map.pauses.length ? b + 0.4 : Math.min(map.pauses[to].b, b + 0.15) };
}
/** Una prova (made, dalla splice), o com'era, con ciò che la precede e la segue. */
function inPlace(R, made) {
  const { map } = R.sound, before = leadIn(map, R.range.from), after = leadOut(map, R.range.to), { a, b } = edges(R);
  return cut(made || R.sound, before ? before.a : a, (after ? after.b : b) + (made ? made.now - made.was : 0));
}
/** Spazio, o il pulsante sotto la barra: ferma ciò che si sente, o fa sentire la frase. Se la si è rifatta, al suo posto. */
export async function listenSentence() {
  const R = S.retake, cur = S.takeAudio;
  if (cur && !cur.el.ended && !(cur.el.src && cur.el.paused)) { stopTakeAudio(); return; }
  if (R.busy || !await opened(R)) return;
  if (R.tries.length) { await listenTo('', () => (R.shown < 0 ? inPlace(R) : R.tries[R.shown].sound)); return; }
  const { a, b } = edges(R), el = await listenTo('', () => cut(R.sound, a, b));
  if (el && S.retake === R && !R.tries.length) setStatus(uiText('Se non comincia o non finisce dove serve, sposta l’inizio o la fine.'));
}
/** Il pulsante sotto la barra, quando non si sente nulla: [testo, spiegazione, ciò che si aggiunge se c'è posto]. Null se non si è scelta una frase. */
export function sentenceListen(b) {
  const R = retakeOf(b);
  if (!R) return null;
  if (R.tries.length) return [uiText('Riascolta'), ...(one(R) ? [uiText('Riascolta la frase al suo posto (Spazio)'), uiText(' con ciò che la precede e la segue')] : [uiText('Riascolta le frasi al loro posto (Spazio)'), uiText(' con ciò che le precede e le segue')])];
  return one(R) ? [uiText('Ascolta la frase'), uiText('Ascolta solo la frase scelta (Spazio)')] : [uiText('Ascolta le frasi'), uiText('Ascolta solo le frasi scelte (Spazio)')];
}

// ------------------------------------------------------------------ rileggere
/** Rifà la frase scelta: la prima volta, o con un'altra prova. */
async function redo() {
  const R = S.retake;
  if (!R.busy && !S.recorder && !S.recStarting && await opened(R)) startRecording(passage(), R);
}
/**
 * Che cosa si sente prima di leggere: la fine di ciò che precede. Null se la frase è la prima. seconds: quando tocca a chi legge, a
 * metà della pausa con cui finisce. Così chi attacca subito non perde la prima sillaba.
 */
export function leadOf(R) {
  const { map } = R.sound, part = leadIn(map, R.range.from);
  return part && { seconds: (map.pauses[R.range.from].a + part.b) / 2 - part.a, sound: () => cut(R.sound, part.a, part.b) };
}
/** Fa sentire ciò che precede; intanto, al posto del tempo, c'è quanto manca. Finisce quando tocca a chi legge, o se si annulla. */
export async function playLead(rec, { seconds, sound }) {
  const el = await listenTo('', sound);
  while (el && S.recorder === rec && !el.paused && !el.ended && el.currentTime < seconds) {
    const left = Math.max(1, Math.ceil(seconds - el.currentTime)), t = $('#hsTimer');
    if (left < rec.counting) { rec.counting = left; if (t) t.textContent = String(left); }
    await new Promise(go => setTimeout(go, Math.min(100, 1000 * (seconds - el.currentTime) + 5)));
  }
  if (S.recorder === rec) stopTakeAudio();
}
/** Una voce appena registrata, in un canale solo. Null se non si è sentito nessuno. */
async function voiceOf(blob) {
  const { channels, rate } = await decode(blob), mono = channels.length < 2 ? channels[0] : channels[0].map((_, i) => channels.reduce((s, c) => s + c[i], 0) / channels.length);
  const map = voiceMap([mono], rate);
  return map.empty || map.end - map.start < 0.2 ? null : { channels: [mono], rate, map };
}
/**
 * La rilettura è finita (closeRecording): si mette al posto di com'era, e la si fa sentire. Se non si è sentito nessuno lo si dice, e
 * le prove di prima restano. Se intanto si è lasciato il documento, ciò che si è letto diventa una take.
 */
export async function closeSentence(rec) {
  const R = rec.redo, button = $('#hsRecBtn');
  if (rec.counting) { // annullata prima di leggere
    rec.cancel();
    stopTakeAudio();
    if (S.retake === R) { renderRecord(); tell(); }
    return null;
  }
  if (button) button.disabled = true; // un secondo clic, prima che la prova sia pronta, comincerebbe un'altra registrazione
  let problem = '';
  R.busy = true;
  tellUnsaved();
  try {
    const out = await rec.stop(), voice = out.frames === 0 ? null : await voiceOf(out.blob || out);
    if (voice) R.shown = R.tries.push({ voice, sound: inPlace(R, splice(R.sound, R.range, voice)) }) - 1; else problem = uiText('Non si è sentita la voce: riprova.');
  } catch (e) { problem = uiText('Registrazione non riuscita: ') + ((e && e.message) || e); }
  R.busy = false;
  tellUnsaved();
  if (S.retake !== R) {
    if (problem) core.notify('error', problem);
    return R.tries.length ? saveAside(R) : null;
  }
  renderRecord();
  if (problem) { setStatus(problem, 'error'); return { error: problem }; }
  tell();
  listenSentence();
  return null;
}

// ------------------------------------------------------------------ decidere
/** Finché c'è da decidere la barra in basso lo dice, e chiudendo la pagina si avvisa. */
const tellUnsaved = () => HSW.setDirty(uiText('Frase rifatta'), undecidedTries() && uiText('Una frase rifatta non è ancora salvata'));
/** Sceglie una prova, o com'era, e la fa sentire. */
function show(i) {
  S.retake.shown = i;
  stopTakeAudio();
  renderRecord();
  tell();
  listenSentence();
}
/** La take intera, con una prova al suo posto, diventa una take nuova. use: è quella in uso da adesso. */
function save(R, i, use) {
  const { base, text } = R, made = splice(R.sound, R.range, R.tries[i].voice), words = reread(R.parts, base.textSnapshot || text, text, ...R.at), [at, was, now] = [made.at, made.was, made.now].map(v => +v.toFixed(4));
  return saveTake(wav(made.channels, made.rate), { brano: R.brano, hash: M.hashText(words), text: words, source: base.source, mime: 'audio/wav', name: '', project: R.project, input: base.input || null, quiet: true, use,
    more: { gain: base.gain ?? 1, ...(base.keepLevel ? { keepLevel: true } : {}), redone: [{ from: base.id, at, was, now, sentences: R.chosen.map(k => k + 1) }, ...(base.redone || [])] } });
}
const unsavedText = r => uiText('La take NON è stata salvata (') + r.error;
/** Una prova che non si è riusciti a salvare: la si può scaricare, dovunque si sia. */
const offer = (R, r) => r.blob && offerTakes(R.project, unsavedText(r) + uiText('). Scaricala per non perderla.'), [[r.blob, `take-${R.letter}-${Date.now()}.wav`]]);
/** «Tieni», o «Lascia com'era». Restituisce se è fatta: se non si riesce a salvare le prove restano, e si può riprovare. */
function keep() {
  const R = S.retake;
  if (!R || !R.tries.length || R.busy || S.recorder) return false;
  if (R.shown >= 0) return arriving(R.project, () => keepNew(R));
  const base = named(R.base);
  drop(base && uiText`La ${base} resta com’era.`);
  return true;
}
async function keepNew(R) {
  R.busy = true;
  stopTakeAudio();
  renderRecord();
  setStatus(uiText('Salvataggio della take…'));
  const r = await save(R, R.shown, true), still = S.retake === R;
  R.busy = false;
  if (!r.take) {
    if (still) { renderRecord(); setStatus(unsavedText(r) + ').', 'error'); }
    await offer(R, r);
    return false;
  }
  const base = still && named(R.base);
  if (still) drop(uiText`La ${named(r.take)} è in uso.` + (base ? uiText` La ${base} resta com’è.` : ''), 'ok');
  else core.notify('success', uiText('La frase rifatta è stata salvata nel suo progetto.'));
  return true;
}
/** Si è lasciato il documento senza che si potesse chiedere: l'ultima prova resta, in una take sua; quella in uso non cambia. */
async function saveAside(R) {
  if (store.isDeleted(R.project.docId)) return null;
  const r = await save(R, R.tries.length - 1, false);
  if (r.take) core.notify('success', uiText('La frase rifatta è stata salvata in una take nuova, nel suo progetto. Quella in uso non cambia.')); else await offer(R, r);
  return r;
}
/** Si lascia la Registrazione, o il documento (releaseAudio). Ciò che è ancora in corso si conclude da sé: closeSentence, keepNew. */
export function leaveSentence() {
  const R = S.retake;
  if (!R) return;
  S.retake = null;
  tellUnsaved();
  setStatus('');
  if (R.tries.length && !R.busy) arriving(R.project, () => saveAside(R));
}
/**
 * Prima di andarsene, o di esportare: di una frase riletta e non ancora tenuta si chiede che cosa fare, come per le altre modifiche non
 * salvate (draftDialog). Se la si sta ancora leggendo ci si ferma; se si sta preparando o salvando, si aspetta che sia fatto.
 */
export async function guardSentence(next, what = uiText('continuare'), stay = null) {
  if (S.recorder && S.recorder.redo) await stopRecording();
  else if (S.retake && S.retake.busy) await Promise.all(materialsArriving(S.retake.project.docId));
  const R = S.retake;
  if (!undecidedTries()) { next(); return; }
  const i = R.shown < 0 ? R.tries.length - 1 : R.shown, which = one(R) ? uiText`La frase ${R.chosen[0] + 1} del brano ${R.letter}, rifatta, non è ancora salvata` : uiText`Le frasi ${R.chosen[0] + 1}–${R.chosen[1] + 1} del brano ${R.letter}, rifatte, non sono ancora salvate`;
  stopTakeAudio();
  draftDialog(which + (R.tries.length > 1 ? uiText` (Prova ${i + 1})` : '') + uiText`. Prima di ${what}, vuoi salvare una take nuova o scartare ciò che hai riletto?`,
    () => { R.shown = i; return keep(); }, () => { S.retake = null; tellUnsaved(); setStatus(''); }, next, stay);
}

// ------------------------------------------------------------------ che cosa si vede
/** Che cosa si può fare adesso. */
function guide(R) {
  const base = named(R.base);
  if (R.shown >= 0) return (one(R) ? uiText`Tenendola nasce la ${numbered(M.takesOf(S.project, R.brano).length)}.` : uiText`Tenendole nasce la ${numbered(M.takesOf(S.project, R.brano).length)}.`) + (base ? uiText` La ${base} resta com’è.` : '');
  if (R.tries.length) return base && uiText`La ${base} resta com’era.`;
  if (R.chosen[0] < R.asked[0] || R.chosen[1] > R.asked[1]) return uiText('Nella take queste frasi stanno insieme, senza pausa: si rifanno in una volta sola.');
  return one(R) ? uiText`Rileggi solo questa: il resto della ${base} resta com’è.` : uiText`Rileggi solo queste: il resto della ${base} resta com’è.`;
}
const tell = () => setStatus(guide(S.retake));

/** Nel copione, la frase scelta o quella che si sta ascoltando; sotto la barra, che cosa se ne può fare. */
export function paintSentence() {
  const b = ready() && S.view === 'registrazione' && passage(), msgs = $('.hs-console-msgs');
  if (!b || !msgs) return;
  const n = redoable(b).length, R = retakeOf(b), cur = S.takeAudio, t = !R && n && cur && cur.take && cur.el.src && !cur.el.ended && M.takesOf(S.project, b.id).find(x => x.id === cur.take);
  const k = t ? whileHeard(b, t) : null, heard = k && k.parts.length > 1 ? k.parts[partAt(k.parts, k.map, cur.el.currentTime)].now : null, on = R ? R.chosen : heard;
  for (const e of document.querySelectorAll('#hsRecord .hs-sc-s')) {
    const lit = !!on && +e.dataset.s >= on[0] && +e.dataset.s <= on[1];
    e.classList.toggle('hs-sc-picked', lit && !!R);
    e.classList.toggle('hs-sc-heard', lit && !R);
  }
  msgs.classList.toggle('hs-following', !!heard);
  const hint = $('#hsSentHint'), button = $('#hsSentHeard');
  if (button) { button.hidden = !heard; button.onclick = () => choose(...heard, { base: t }); }
  const text = S.recorder ? '' : R ? guide(R) : heard ? (heard[0] === heard[1] ? uiText`Stai ascoltando la frase ${heard[0] + 1} di ${n}.` : uiText`Stai ascoltando le frasi ${heard[0] + 1}–${heard[1] + 1} di ${n}.`) : n ? uiText('Fai clic su una frase per rifare solo quella.') : '';
  if (hint.textContent !== text) hint.textContent = text;
}

const command = (id, cls, html, title, onclick, more) => h('button', { type: 'button', id, class: cls, html, title, onclick, ...more });
/** «‹ Inizio ›»: sposta un capo della parte scelta. */
function stepper(R, side, id, name, before, after) {
  const arrow = (by, sign, title) => command(id + (by < 0 ? 'Back' : 'On'), '', `<span aria-hidden="true">${sign}</span>`, title, () => move(side, by), { 'aria-label': title, disabled: !R.range || !fits(R, { ...R.range, [side]: R.range[side] + by }) });
  return h('span', { class: 'hs-sent-step', role: 'group', 'aria-label': name }, arrow(-1, '‹', before), h('span', { 'aria-hidden': 'true' }, name), arrow(1, '›', after));
}
/** I comandi della frase scelta, al posto di quelli per registrare: { main, tools, back }. Null se non se n'è scelta una. */
export function sentenceBar(b, keys) {
  const R = retakeOf(b);
  if (!R || S.recorder) return null;
  const key = k => (keys ? `<kbd class="hs-kbd">${k}</kbd>` : ''), [a, z] = R.chosen, which = one(R) ? uiText`Frase ${a + 1}` : uiText`Frasi ${a + 1}–${z + 1}`, disabled = R.busy;
  const tools = (label, ...kids) => h('div', { class: 'hs-rec-tools hs-sent', role: 'group', 'aria-label': label }, ...kids);
  if (R.tries.length) {
    const chip = (i, text, label) => h('label', { class: 'hs-rec-opt', title: label }, h('input', { type: 'radio', name: 'hs-try', id: 'hsTry' + (i + 1), checked: R.shown === i, disabled, 'aria-label': label, onchange: () => show(i) }), h('span', {}, text));
    const chips = tools(uiText('Quale tenere'), h('p', { class: 'hs-sent-what' }, h('b', {}, which)), chip(-1, uiText('Com’era'), uiText('Ascolta com’era')), ...R.tries.map((t, i) => chip(i, i ? String(i + 1) : uiText('Prova 1'), uiText`Ascolta la prova ${i + 1}`)));
    // Con la tastiera il fuoco è su una scelta: lì Invio la tiene, e Spazio la fa risentire.
    chips.addEventListener('keydown', e => { const act = { Enter: keep, ' ': listenSentence }[e.key]; if (act) { e.preventDefault(); if (!e.repeat) act(); } });
    const [html, title] = R.shown < 0 ? [`<span>${uiText('Lascia com’era')}</span>`, uiText('Scarta le prove: la take resta com’era (Invio)')] : [sicon('check') + `<span>${uiText('Tieni')}</span>`, uiText('Salva una take nuova con questa prova (Invio)')];
    return {
      main: [command('hsSentKeep', 'hs-rec-btn hs-sent-keep', html + key(uiText('Invio')), title, keep, { disabled }),
        command('hsSentRetry', 'btn btn-secondary btn-sm hs-sent-retry', sicon('undo') + `<span>${uiText('Riprova')}</span>` + key('R'), uiText('Rileggi ancora: le prove di prima restano (R)'), redo, { disabled })],
      tools: chips
    };
  }
  const span = R.range && spanOf(R.sound.map, R.range);
  return {
    main: [command('hsRecBtn', 'hs-rec-btn', `<span class="hs-dot"></span><span>${one(R) ? uiText('Rifai la frase') : uiText('Rifai le frasi')}</span>` + key('R'), uiText('Registra di nuovo solo questa parte: il resto della take non cambia (R)'), redo, { disabled })],
    tools: tools(uiText('La parte scelta'),
      h('p', { class: 'hs-sent-what' }, h('b', {}, which, h('span', { class: 'hs-sent-of' }, uiText` di ${redoable(b).length}`)), h('span', { class: 'hs-sent-more' }, ` · ${named(R.base)}` + (span ? ` · ${Math.max(1, Math.round(span.b - span.a))} s` : ''))),
      stepper(R, 'from', 'hsSentStart', uiText('Inizio'), uiText('Comincia dalla pausa prima'), uiText('Comincia dalla pausa dopo')),
      stepper(R, 'to', 'hsSentEnd', uiText('Fine'), uiText('Finisci alla pausa prima'), uiText('Finisci alla pausa dopo'))),
    back: command('hsSentBack', 'btn btn-secondary btn-sm', `<span>${uiText('Tutto il brano')}</span>` + key('Esc'), uiText('Lascia la frase, e torna a tutto il brano (Esc)'), () => drop())
  };
}

// ------------------------------------------------------------------ con il mouse e con i tasti
/** Un clic sul copione sceglie la frase; con Maiusc allarga la scelta fino a lì. Chi sta selezionando del testo non sceglie nulla. */
export function wireSentences(body) {
  const at = e => e.target.closest('.hs-sc-s');
  body.classList.toggle('hs-sc-can', !S.recorder && !undecidedTries());
  body.addEventListener('mousedown', e => { if (e.shiftKey && at(e)) e.preventDefault(); }); // altrimenti si selezionerebbe il testo fin lì
  body.addEventListener('click', e => {
    const s = at(e), R = S.retake;
    if (!s || e.detail > 1 || S.recorder || e.target.closest('.hs-sc-ref') || !getSelection().isCollapsed) return;
    if (e.shiftKey && R) choose(R.anchor, +s.dataset.s, { anchor: R.anchor }); else choose(+s.dataset.s);
  });
}
/** I tasti della frase scelta (onRecordKey, a microfono chiuso). act: fa una cosa sola per pressione. Restituisce se il tasto era suo. */
export function sentenceKey(k, e, b, act) {
  const R = retakeOf(b), key = k.length === 1 ? k.toLowerCase() : k, arrow = { ArrowDown: 1, ArrowUp: -1 }[key], does = fn => { act(fn); return true; };
  if (e.shiftKey && !arrow) return false;
  if (key === 'r') return !!R && does(redo);
  if (R && undecidedTries()) return key === 'Enter' ? does(keep) : ['Escape', 'f', 'ArrowLeft', 'ArrowRight'].includes(key) && does(() => note(DECIDE));
  if (key === 'f') return does(() => {
    const heard = $('#hsSentHeard');
    if (!redoable(b).length) note(M.takesOf(S.project, b.id).length ? uiText('Questo brano ha una frase sola: per rifarla registralo di nuovo.') : uiText('Prima registra il brano: poi potrai rifarne una frase.'));
    else if (heard && !heard.hidden) heard.onclick();
    else choose(R ? R.chosen[0] : 0);
  });
  if (!R || !(arrow || key === 'Escape')) return false;
  return does(() => {
    const [a, z] = e.shiftKey ? R.asked : R.chosen, last = redoable(b).length - 1, to = i => Math.max(0, Math.min(last, i));
    if (!arrow) drop();
    else if (!e.shiftKey) choose(to(arrow > 0 ? z + 1 : a - 1));
    else choose(R.anchor, to((R.anchor - a <= z - R.anchor ? z : a) + arrow), { anchor: R.anchor }); // si muove l'altro capo della scelta
  });
}
