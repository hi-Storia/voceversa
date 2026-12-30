import { uiText } from './i18n.js';
// Hi-Storia Studio — Diario di lavoro.
//
// Il terzo posto in cui si scrive, dopo Appunti (che cosa vuol dire il testo) e
// Partitura (come dovrà suonare): che cosa abbiamo scelto, provato, capito.
// Parla di chi lavora, non del testo; sta nel tempo, con data e autori.
//
// Viene dal diario di Scholasticad (stessi nomi dei campi comuni: createdAt,
// authors, text; stesse immagini ridotte; stessa lettura in ordine di tempo).
// Al posto della «cattura dalla scena» si allega ciò che si ha davanti:
// l'appunto aperto, il testo scelto, le take di un brano, il racconto intero.
//
// project.diary = [{ id, createdAt, authors, text, image?, audio?, attachments?,
//   later?, modifiedAt? }], campo aggiunto al formato 4: un progetto senza diario
// resta com'era. Regole:
//   - si salva solo con «Salva nel diario»; una bozza resta, anche a cassetto chiuso;
//   - correggendo una traccia, la sua foto e la sua nota a voce vengono con la bozza: finché c'è lei non si
//     cancellano, nemmeno se la traccia si elimina (draftFiles), e non si salva una traccia senza i suoi file;
//   - gli allegati sono una COPIA di ciò che si vedeva: la traccia resta leggibile
//     se l'appunto cambia o la take viene eliminata. Le take sono citate con il
//     loro id (quello dell'audio cambia riaprendo un archivio);
//   - immagini e note a voce sono file accanto alle registrazioni (stesso archivio
//     locale, kind «diario-…»), non dentro il progetto;
//   - due versioni. Il foglio libero c'è sempre. «Con domande» si accende dalle Impostazioni
//     (preferenza del browser): al posto del foglio, una scheda di lavoro a passi numerati, diversa
//     per ogni soggetto; per una singola traccia si può sempre tornare al foglio libero. Spenta, nel
//     cassetto non ne resta segno: né selettore, né inviti, né domande;
//   - il cassetto è del documento che si vede. Aprendone un altro, finché non arriva il suo progetto
//     (shared.js, ready) non mostra tracce né campi: S.project è ancora quello di prima;
//   - ogni domanda si può ignorare; la risposta sta nell'allegato a cui si riferisce
//     (answers: [{ key, q, a, ref? }], con la domanda com'era scritta). Senza un soggetto preciso
//     l'allegato è kind «lavoro», che esiste solo se si è risposto;
//   - il diario non entra nel testo, nella Partitura, nella composizione né
//     nell'audio esportato.

import { S, HSW, $, h, core, sicon, icon, M, A, store, hooks, resolve, compose, fetchBytes, stopPlayback, stopPreview, ready, unread, unreadBox, inTurn, writeProject } from './shared.js';
import { selection, excerpt } from './score.js';
import { recPrefs, stopTakeAudio } from './record.js';
import { stopMonitor } from './devices.js';
import { ask } from './library.js';
import { optimizeImage } from './diary-image.js';

const SAVE = uiText('Diario');
const VOICE_LIMIT = 300;  // secondi: una nota a voce, non una seconda registrazione del brano
const WAVE_BINS = 220;    // valori per onda: si legge bene fino a tutto schermo e pesa meno di 1 KB
const MAX_TAKES = 4;
const PREFS = 'hs-diary-prefs'; // { mode, no: { documento: [inviti a cui si è detto «Non ora»] } }

const D = {
  open: false,
  early: null,         // documento per cui si è aperto il diario prima che arrivasse il progetto
  drafts: new Map(),   // bozze per documento: cambiare documento non le perde
  removed: null,       // ultima traccia eliminata: { docId, entry, index, files }; saving: la si sta rimettendo; asked: «Annulla» premuto
  later: new Map(),    // ripensamenti in corso, uno per traccia (laterKey): { docId, entry, text }
  message: null,       // esito dell'ultima operazione: { kind, text }
  fresh: null,         // traccia appena salvata (da portare in vista)
  top: false,          // il prossimo ridisegno parte dall'alto (si è aperto il diario su qualcosa)
  rec: null,           // nota a voce in corso
  player: null,
  urls: new Map(),     // id del file → indirizzo locale
  moments: new Set(),  // momenti in cui una domanda ha senso, accaduti in questa sessione
  done: new Set(),     // inviti già accolti o rimandati
  voiced: new Map()    // documento → tutti i brani hanno una voce?
};

function prefs() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PREFS)); } catch (e) { /* preferenza illeggibile: si riparte */ }
  return { mode: p && p.mode === 'domande' ? 'domande' : 'libero', no: p && p.no && typeof p.no === 'object' ? p.no : {} };
}
function setPrefs(fn) { const p = prefs(); fn(p); try { localStorage.setItem(PREFS, JSON.stringify(p)); } catch (e) { /* resta per questa sessione */ } }
const guided = () => prefs().mode === 'domande';
/** Questa bozza è una scheda? (accese le domande, e non scelto il foglio libero per questa volta) */
const asks = d => guided() && !d.free;

const list = () => (S.project && S.project.diary) || [];
/** In ordine di tempo, dalla prima. */
const chronological = () => list().map((e, i) => ({ e, i, t: Date.parse(e.createdAt) || 0 })).sort((a, b) => a.t - b.t || a.i - b.i).map(x => x.e);
const num = (v, d = 1) => (+v || 0).toFixed(d).replace('.', uiText(','));
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const when = iso => { const d = new Date(iso); return isNaN(d) ? uiText('data non disponibile') : d.toLocaleString(uiText('it-IT'), { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const entriesLabel = n => (n === 1 ? uiText('1 traccia') : uiText`${n} tracce`);
export const diaryCount = p => ((p && p.diary) || []).length;
export const diaryLabel = n => entriesLabel(n);
/** La take è citata in una traccia? (chi la elimina deve saperlo) */
export const diaryCites = takeId => list().some(e => (e.attachments || []).some(a => a.kind === 'take' && (a.facts.takes || []).some(t => t.id === takeId)));

// ------------------------------------------------------------------ bozza
function newDraft() {
  const last = chronological().pop();
  // Chi scrive di solito è chi ha scritto l'ultima volta in questo documento: nomi già pronti, da cambiare.
  return { docId: S.docId, editing: null, text: '', authors: last ? [...(last.authors || [])] : [], authorInput: '', image: null, audio: null, attachments: [], pending: Promise.resolve(), coming: 0, base: '' };
}
const draftKey = d => JSON.stringify([d.text.trim(), d.image && (d.image.id || d.image.url), d.audio && (d.audio.id || d.audio.url), d.attachments.map(written).filter(x => x.length), d.editing ? [d.authors, d.attachments.map(a => a.kind + JSON.stringify(a.refs))] : null]);
/** Ciò che in un allegato viene da chi scrive: risposte e punti segnati sulle onde. */
const written = a => [(a.answers || []).filter(x => x.a.trim()).map(x => x.a), ((a.facts || {}).takes || []).map(t => t.marks || [])].filter(x => x.flat().length);
const answered = a => (a.answers || []).some(x => x.a.trim());
/** Contiene, o sta per contenere, qualcosa di scritto o registrato che andrebbe perso? (un allegato si rimette con un clic) */
const isDirty = d => !!d && (!!d.saving || d.coming > 0 || (!!D.rec && D.rec.d === d) || draftKey(d) !== d.base);
const currentDraft = () => D.drafts.get(core.docs.currentId) || null;
function ensureDraft() {
  if (!currentDraft()) { const d = newDraft(); d.base = draftKey(d); D.drafts.set(S.docId, d); }
  return currentDraft();
}
function dropDraft(d) {
  for (const m of [d.image, d.audio]) if (m && m.url && !m.id) URL.revokeObjectURL(m.url);
  if (D.drafts.get(d.docId) === d) D.drafts.delete(d.docId);
}
/**
 * Il documento di una bozza c'è ancora? Un backup che sostituisce tutto può averlo tolto. La bozza resta in memoria, se
 * il documento tornasse, ma non è più «da salvare»: non si potrebbe raggiungere.
 */
const reachable = x => core.docs.docs.some(d => d.id === x.docId);
/** Foto e nota a voce già scritte in questo browser che la bozza di un documento usa: chi fa pulizia le lascia stare. */
export const draftFiles = docId => { const d = D.drafts.get(docId); return d ? [d.image, d.audio].filter(m => m && m.id).map(m => m.id) : []; };
/** È ancora la bozza del suo documento? Mentre qualcosa si preparava può essere stata buttata via. */
const current = d => D.drafts.get(d.docId) === d;
/**
 * Qualcosa sta entrando nella bozza: una foto che si prepara, una nota a voce che si chiude. Vale già come parte della
 * bozza (isDirty) e il salvataggio la aspetta. job non si interrompe mai: dà l'errore da dire, o niente. Se intanto si sta
 * salvando, l'errore lo dice il salvataggio (save).
 */
function arriving(d, job) {
  d.coming++;
  syncDirty();
  const done = job.then(error => { d.coming--; if (error && d.saving) d.failed = error; syncDirty(); return error; });
  d.pending = Promise.all([d.pending, done]);
  return done;
}
const laterKey = (entry, docId = S.docId) => docId + '|' + entry;
const laterDirty = () => [...D.later.values()].some(l => l.text.trim() && reachable(l));
/** Nel Diario di questo documento c'è qualcosa di non salvato (traccia, correzione, ripensamento)? In un file esportato non c'è. */
export const diaryUnsaved = docId => isDirty(D.drafts.get(docId)) || [...D.later.values()].some(l => l.docId === docId && l.text.trim());
/** Bozze da salvare: valgono per l'avviso alla chiusura della pagina e per il cambio di lingua. */
export const diaryDirty = () => !!D.rec || laterDirty() || [...D.drafts.values()].some(d => isDirty(d) && reachable(d));
function syncDirty() {
  // Anche una traccia eliminata che «Annulla» non è riuscito a rimettere: è rimasta solo in memoria (restoreEntry).
  const dirty = diaryDirty() || (!!D.removed?.asked && reachable(D.removed));
  HSW.setDirty(SAVE, dirty ? uiText('Una traccia del diario non è ancora salvata') : false);
  if (!dirty) HSW.setFailed(SAVE, null); // ciò che non si era salvato si è buttato via, o era un'eliminazione: la traccia c'è ancora
  const b = $('#hsDiaryBtn'), fix = $('#hsDyFix');
  if (b) b.classList.toggle('hs-dy-has-draft', isDirty(currentDraft()));
  if (fix) syncFix(fix);
}
/**
 * «Correggi» mette l'ultima traccia nel foglio in cui si scrive: finché c'è una bozza appare spento, e premuto dice
 * perché (editEntry). Si aggiorna a ogni lettera: il cassetto, scrivendo, non si ridisegna.
 */
function syncFix(b) {
  const writing = isDirty(currentDraft());
  b.setAttribute('aria-disabled', String(writing));
  b.title = writing ? uiText('Prima salva o annulla la bozza in corso') : uiText('L’ultima traccia si può ancora correggere');
  return b;
}

// ------------------------------------------------------------------ allegati: ciò che si ha davanti
function noteAttachment(id) {
  const n = (S.project.notes || []).find(x => x.id === id);
  if (!n) return null;
  const p = (S.resolved.notes || []).find(x => x.note.id === id);
  return { kind: 'appunto', refs: { note: id }, facts: { ref: p ? S.resolved.text.slice(p.s, p.e) : (n.ref || ''), question: n.question || '', answer: n.answer || '', source: n.source || '', status: M.noteStatus(n) } };
}
function textAttachment() {
  const sel = selection();
  if (!sel || sel.collapsed) return null;
  const r = M.trimRange(S.resolved.text, sel.s, sel.e), text = S.resolved.text.slice(r.s, r.e);
  if (!/[\p{L}\p{N}]/u.test(text)) return null;
  const b = S.resolved.brani.find(x => x.s <= r.s && r.e <= x.e);
  return { kind: 'testo', refs: b ? { brano: b.id } : {}, facts: { text: excerpt(text, 1200), letter: b ? b.letter : '' } };
}
/** Take di un brano: quelle indicate, oppure quella in uso e le più recenti. */
function takeAttachment(d, branoId, ids = null) {
  const b = S.resolved.brani.find(x => x.id === branoId);
  const takes = b ? M.takesOf(S.project, b.id) : [];
  if (!takes.length) return null;
  const chosen = S.project.selectedTakes[b.id];
  if (!ids) {
    ids = takes.filter(t => t.id === chosen).map(t => t.id);
    for (const t of [...takes].reverse()) if (ids.length < 2 && !ids.includes(t.id)) ids.push(t.id);
  }
  const intent = S.project.cues.filter(c => c.brano === b.id && c.type === 'interpretazione' && (c.scope || 'brano') === 'brano' && String(c.note || '').trim()).map(c => c.note.trim());
  const att = { kind: 'take', refs: { brano: b.id }, facts: { letter: b.letter, text: excerpt(b.text.replace(/\s+/g, ' '), 160), intent,
    takes: takes.map((t, i) => ({ t, n: i + 1 })).filter(x => ids.includes(x.t.id)).map(({ t, n }) => ({ id: t.id, n, name: t.name || '', duration: +t.duration.toFixed(2), createdAt: new Date(t.created).toISOString(), chosen: t.id === chosen, wave: null })) } };
  // Le onde arrivano dopo (l'audio va letto): il salvataggio le aspetta.
  d.pending = Promise.all([d.pending, ...att.facts.takes.map(async f => {
    try { f.wave = await waveOf(takes.find(t => t.id === f.id)); } catch (e) { f.wave = null; }
    for (const w of document.querySelectorAll(`#hsDiary .hs-dy-composer .hs-dy-wave[data-take="${CSS.escape(f.id)}"] svg`)) w.outerHTML = waveSvg(f.wave);
  })]);
  return att;
}
function storyAttachment() {
  const { brani } = S.resolved;
  if (!brani.length) return null;
  const facts = { brani: brani.map(b => { const t = M.selectedTake(S.project, b.id); return { letter: b.letter, text: excerpt(b.text.replace(/\s+/g, ' '), 60), takes: M.takesOf(S.project, b.id).length, duration: t ? +t.duration.toFixed(2) : 0 }; }) };
  if (S.view === 'montaggio') {
    const tl = S.timeline || compose();
    facts.total = +tl.duration.toFixed(2);
    facts.sounds = tl.clips.filter(c => c.source && c.kind !== 'voce' && !c.muted).length;
  }
  return { kind: 'racconto', refs: {}, facts };
}
const attachmentKey = a => a.kind + ':' + (a.refs.note || (a.kind === 'take' ? a.refs.brano : ''));
/** Mette un allegato nella bozza (lo stesso soggetto si aggiorna, non si ripete). */
function attach(d, kind, id = null) {
  resolve();
  const a = kind === 'appunto' ? noteAttachment(id) : kind === 'testo' ? textAttachment() : kind === 'take' ? takeAttachment(d, id) : kind === 'racconto' ? storyAttachment() : null;
  if (!a) return null;
  const i = d.attachments.findIndex(x => attachmentKey(x) === attachmentKey(a));
  if (i >= 0) d.attachments[i] = carry(d.attachments[i], a); else d.attachments.push(a);
  return a;
}
/** L'allegato si aggiorna; risposte e segni già messi passano al nuovo, e così le take eliminate dopo: non si potrebbero copiare di nuovo. */
function carry(old, next) {
  const had = old.facts.takes || [];
  for (const t of next.facts.takes || []) { const o = had.find(x => x.id === t.id); if (o && o.marks) t.marks = o.marks; }
  if (next.facts.takes) next.facts.takes = [...had.filter(t => !takeNow(t.id)), ...next.facts.takes].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));
  const answers = (old.answers || []).filter(x => !x.ref || (next.facts.takes.length > 1 && next.facts.takes.some(t => t.id === x.ref)));
  if (answers.length) next.answers = answers;
  return next;
}

// ------------------------------------------------------------------ schede («Con domande»)
/**
 * Tutte le domande stanno qui. Una scheda è a passi, come quella di Bassorilievo AI in Scholasticad
 * (prima della prova, osserva, scegli e spiega); ogni passo si può saltare. Cambiando una domanda si
 * lascia la sua key: le tracce salvate conservano la domanda com'era scritta.
 *   pick: si risponde scegliendo una take      waves: qui stanno le onde da riascoltare
 *   use: accanto alla risposta si sceglie la take per il montaggio      mute: niente da scrivere
 */
function sheetOf({ kind, facts = {} }) {
  if (kind === 'appunto' && facts.status === 'verificato') return { title: uiText('Appunto verificato'), steps: [
    { key: 'prima', head: uiText('Prima'), q: uiText('Che cosa pensavi prima di controllare?') },
    { key: 'convinto', head: uiText('La verifica'), q: uiText('Che cosa ti ha convinto?') },
    { key: 'lettura', head: uiText('La voce'), q: uiText('Adesso come leggeresti queste parole?') }] };
  if (kind === 'appunto') return { title: facts.status === 'verificare' ? uiText('Appunto da verificare') : uiText('Un appunto'), steps: [
    { key: 'segnato', head: uiText('Il dubbio'), q: uiText('Perché hai segnato proprio queste parole?') },
    { key: 'cerca', head: uiText('La ricerca'), q: uiText('Che cosa devi ancora capire, e dove cercherai?') }] };
  if (kind === 'testo') return { title: uiText('Un punto del testo'), steps: [
    { key: 'senso', head: uiText('Il senso'), q: uiText('Che cosa vuoi far capire con queste parole?') },
    { key: 'dubbio', head: uiText('Il dubbio'), q: uiText('Che cosa non ti convince ancora?') }] };
  if (kind === 'take' && (facts.takes || []).length > 1) return { title: facts.takes.length === 2 ? uiText('Due letture a confronto') : uiText('Letture a confronto'), steps: [
    { key: 'scelta', head: uiText('A memoria'), q: uiText('Quale ti sembra riuscita meglio, prima di riascoltare?'), pick: true },
    { key: 'ascolto', head: uiText('All’ascolto'), q: uiText('Dove senti la differenza? Ascolta e lascia un segno sull’onda.'), waves: true, mute: true },
    { key: 'perche', head: uiText('Scegli e spiega'), q: uiText('Quale usi, e che cosa fa capire?'), use: true }] };
  if (kind === 'take') return { title: uiText('Una lettura'), steps: [
    { key: 'intenzione', head: uiText('L’intenzione'), q: uiText('Che cosa volevi far sentire?') },
    { key: 'sentito', head: uiText('All’ascolto'), q: uiText('Riascoltando, che cosa si sente davvero?'), waves: true },
    { key: 'prossima', head: uiText('La prossima'), q: uiText('Che cosa proveresti a cambiare?') }] };
  if (kind === 'racconto' && facts.total) return { title: uiText('La composizione'), steps: [
    { key: 'ascolta', head: uiText('Chi ascolta'), q: uiText('Che cosa capisce chi non ha letto il testo?') },
    { key: 'suoni', head: uiText('Oltre le parole'), q: uiText('Che cosa aggiungono suoni e pause?') },
    { key: 'togliere', head: uiText('L’ultima mano'), q: uiText('Che cosa toglieresti?') }] };
  if (kind === 'racconto') return { title: uiText('Il racconto a voce'), steps: [
    { key: 'cambiato', head: uiText('Dal testo alla voce'), q: uiText('Quale brano è cambiato di più, letto ad alta voce?') },
    { key: 'rifare', head: uiText('Da rifare'), q: uiText('Quale lettura rifaresti, e come?') }] };
  return { title: uiText('A che punto è il lavoro'), steps: [
    { key: 'fatto', head: uiText('Fatto'), q: uiText('Che cosa hai provato o deciso?') },
    { key: 'motivo', head: uiText('Perché'), q: uiText('Perché così, e non in un altro modo?') },
    { key: 'poi', head: uiText('E poi'), q: uiText('Qual è il prossimo passo?') }] };
}
const answerOf = (a, key) => (a.answers || []).find(x => x.key === key) || null;
function answer(a, key, q, text, ref) {
  const x = answerOf(a, key);
  if (x) { x.a = text; if (ref !== undefined) x.ref = ref; } else (a.answers = a.answers || []).push({ key, q, a: text, ...(ref !== undefined ? { ref } : {}) });
}
/**
 * I passi da mostrare: tutti; oppure, correggendo a domande spente una traccia che ne aveva, solo
 * quelli già risposti. Una risposta a una domanda che oggi non c'è più resta, con la sua domanda.
 */
function stepsOf(d, a) {
  const all = sheetOf(a).steps, known = new Set(all.map(s => s.key));
  return [...all.filter(s => asks(d) || s.waves || answerOf(a, s.key)), ...(a.answers || []).filter(x => !known.has(x.key)).map(x => ({ key: x.key, q: x.q }))];
}
const isSheet = (d, a) => asks(d) || !!(a.answers || []).length;
const fieldKey = (a, key) => `q-${attachmentKey(a)}-${key}`;
/** Una scheda c'è sempre: senza un soggetto è quella del lavoro, che lascia il posto alla prima più precisa. */
function settle(d) {
  const general = d.attachments.find(a => a.kind === 'lavoro'), others = d.attachments.some(a => a.kind !== 'lavoro');
  if (asks(d) && !general && !others) d.attachments.push({ kind: 'lavoro', refs: {}, facts: {} });
  else if (general && !(general.answers || []).length && (others || !asks(d))) d.attachments = d.attachments.filter(a => a !== general);
}
/** Dalla scheda al foglio libero: ciò che si era risposto non si perde e non resta nascosto, diventa testo. */
function toText(d) {
  const told = d.attachments.filter(answered).map(a => ({ key: attachmentKey(a), answers: a.answers.filter(x => x.a.trim()) }));
  for (const a of d.attachments) delete a.answers;
  if (!told.length) return;
  const block = told.flatMap(x => x.answers.map(y => `${y.q}\n${y.a.trim()}`)).join('\n\n');
  d.text = [d.text.trim(), block].filter(Boolean).join('\n\n');
  d.told = { block, told };
}
/** E ritorno: se quel testo non è stato toccato, le risposte tornano al loro posto. */
function toSheet(d) {
  const t = d.told; d.told = null;
  if (!t || !d.text.endsWith(t.block)) return;
  const at = key => d.attachments.find(a => attachmentKey(a) === key) || (key === 'lavoro:' ? { kind: 'lavoro', refs: {}, facts: {} } : null);
  const back = t.told.map(x => [at(x.key), x.answers]);
  if (back.some(([a]) => !a)) return;
  for (const [a, answers] of back) { a.answers = answers; if (!d.attachments.includes(a)) d.attachments.unshift(a); }
  d.text = d.text.slice(0, -t.block.length).trimEnd();
}
/** Foglio libero o scheda, solo per questa traccia. */
function setFree(d, free) {
  if (!!d.free === free) return;
  d.free = free; d.more = false;
  if (free) toText(d); else toSheet(d);
}
/** Impostazioni: accende o spegne le schede in tutto il diario. */
function setGuided(on) {
  if (guided() === on) return;
  setPrefs(p => { p.mode = on ? 'domande' : 'libero'; });
  for (const d of D.drafts.values()) {
    d.more = false;
    if (d.editing) continue; // una traccia salvata resta com'è fatta
    d.free = false;
    if (on) toSheet(d); else toText(d);
    settle(d);
  }
  syncDirty();
  hooks.refresh();
  render();
}
/** È successo ora ciò a cui una domanda si riferisce. */
export const diaryMoment = (kind, id = null) => { const k = `${kind}:${id || ''}`; if (!D.done.has(S.docId + '|' + k) && !(prefs().no[S.docId] || []).includes(k)) D.moments.add(S.docId + '|' + k); };
const asking = (kind, id = null) => guided() && D.moments.has(`${S.docId}|${kind}:${id || ''}`);
/** Invito con la domanda e «Non ora», che vale per sempre per quel soggetto. Null se non è il momento. */
export function diaryInvite(kind, id = null) {
  if (!asking(kind, id)) return null;
  const k = `${kind}:${id || ''}`, end = () => { D.moments.delete(S.docId + '|' + k); D.done.add(S.docId + '|' + k); box.remove(); };
  const box = h('div', { class: 'hs-dy-invite', role: 'group', 'aria-label': uiText('Invito del diario'), 'data-invite': kind },
    h('p', {}, sheetOf({ kind, facts: { status: 'verificato' } }).steps[0].q),
    h('div', { class: 'hs-row' }, btn(uiText('Rispondi nel diario'), () => { if (ready()) end(); openDiary(kind, id); }, { cls: 'btn btn-sm btn-primary hs-dy-primary' }),
      btn(uiText('Non ora'), () => { end(); setPrefs(p => { (p.no[S.docId] = p.no[S.docId] || []).push(k); }); }, { cls: 'hsw-linklike', title: uiText('Per questo non te lo chiederemo più: il diario resta nella barra in alto') })));
  return box;
}
/** Registrazione: quando ogni brano ha una voce, il racconto intero si può annotare. */
export function diaryStory() {
  const { brani } = S.resolved, all = brani.length > 0 && brani.every(b => M.takesOf(S.project, b.id).length), was = D.voiced.get(S.docId);
  D.voiced.set(S.docId, all);
  if (was === false && all) diaryMoment('racconto');
  return all ? diaryInvite('racconto') || diaryLink('racconto') : null;
}
/** Che cosa si può allegare adesso, secondo l'ambiente e ciò che è scelto. */
function available() {
  if (!S.project) return [];
  const out = [];
  if (S.view === 'scrittura') {
    const sel = textAttachment();
    if (sel) out.push({ kind: 'testo', label: uiText('Il testo selezionato') });
    const n = S.asideTab === 'appunti' && S.noteFocus && noteAttachment(S.noteFocus);
    if (n) out.push({ kind: 'appunto', id: S.noteFocus, label: uiText`L’appunto «${excerpt(n.facts.ref, 24)}»` });
  } else {
    const b = S.view === 'registrazione' && S.resolved.brani.find(x => x.id === S.selected);
    if (b && M.takesOf(S.project, b.id).length) out.push({ kind: 'take', id: b.id, label: uiText`Le take del brano ${b.letter}` });
    if (S.project.takes.length && S.resolved.brani.length) out.push({ kind: 'racconto', label: uiText('Il racconto intero') });
  }
  return out;
}

// ------------------------------------------------------------------ onde
/** Picchi della take, da 0 a 99: poche centinaia di numeri, non un'immagine. */
async function waveOf(take) {
  const buf = await A.loadBuffer('audio:' + take.audio, fetchBytes);
  const out = new Array(WAVE_BINS).fill(0), step = buf.length / WAVE_BINS;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const x = buf.getChannelData(c);
    for (let i = 0; i < WAVE_BINS; i++) {
      let p = 0;
      for (let j = Math.floor(i * step), z = Math.min(x.length, Math.floor((i + 1) * step)); j < z; j++) { const v = Math.abs(x[j]); if (v > p) p = v; }
      out[i] = Math.max(out[i], Math.round(Math.min(1, p) * 99));
    }
  }
  return out;
}
function waveSvg(wave) {
  const n = (wave && wave.length) || 2, bars = (wave || [0, 0]).map((v, i) => { const a = Math.max(0.6, Math.sqrt(Math.max(0, Math.min(99, +v || 0)) / 99) * 19); return `M${i + 0.5} ${(20 - a).toFixed(1)}V${(20 + a).toFixed(1)}`; }).join('');
  return `<svg viewBox="0 0 ${n} 40" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="${bars}" stroke="currentColor" stroke-width=".72" fill="none"/></svg>`;
}

// ------------------------------------------------------------------ ascolto
const takeNow = id => (S.project.takes || []).find(t => t.id === id) || null;
/** blob: il file, se la bozza ce l'ha con sé (editEntry). */
async function fileUrl(id, blob = null) {
  if (!D.urls.has(id)) {
    const r = blob ? { blob } : await store.getAudio(id);
    if (!r || !r.blob) return null;
    if (!D.urls.has(id)) D.urls.set(id, URL.createObjectURL(r.blob));
  }
  return D.urls.get(id);
}
function paintPlayer() {
  const p = D.player, on = p && !p.el.paused;
  for (const b of document.querySelectorAll('.hs-dy-play')) {
    const mine = on && b.dataset.play === p.key;
    b.classList.toggle('playing', !!mine);
    b.innerHTML = sicon(mine ? 'stop' : 'play');
    b.setAttribute('aria-label', mine ? uiText`Ferma ${b.dataset.name}` : uiText`Ascolta ${b.dataset.name}`);
  }
  for (const w of document.querySelectorAll('.hs-dy-wave')) {
    const mine = on && w.dataset.take === p.key;
    w.style.setProperty('--at', mine && p.el.duration ? (p.el.currentTime / p.el.duration * 100).toFixed(2) + '%' : '0%');
    w.classList.toggle('playing', !!mine);
  }
  for (const b of document.querySelectorAll('.hs-dy-mark')) b.disabled = !(on && b.dataset.take === p.key);
  if (on) requestAnimationFrame(paintPlayer);
}
function stopPlayer() { const p = D.player; D.player = null; if (p) { p.el.pause(); paintPlayer(); } }
async function togglePlay(takeId) {
  const was = D.player && D.player.key === takeId && !D.player.el.paused;
  quiet();
  if (was) return;
  const t = takeNow(takeId), el = new Audio();
  D.player = { key: takeId, el }; // da subito: se mentre si legge il file si chiude il diario o si cambia documento, non parte più
  const url = t && await fileUrl(t.audio);
  if (!D.player || D.player.el !== el) return;
  if (!url) { D.player = null; say('error', uiText('L’audio di questa take non è più in questo browser: nel diario resta la sua onda.')); return; }
  stopPlayback(); stopPreview(); stopTakeAudio();
  el.src = url;
  el.onended = () => { if (D.player && D.player.el === el) stopPlayer(); };
  try { await A.start(el, () => D.player && D.player.el === el); } catch (e) { if (D.player && D.player.el === el) D.player = null; }
  paintPlayer();
}
/** Il diario tace: prima di una registrazione, di un ascolto o di un cambio di ambiente. */
export function quiet() {
  stopPlayer();
  for (const a of document.querySelectorAll('#hsDiary audio, #hsDiaryReader audio')) a.pause();
}

// ------------------------------------------------------------------ nota a voce
export const diaryBusy = () => !!D.rec;
async function startVoice(d) {
  if (D.rec || S.recorder || S.recStarting) return;
  quiet(); stopPlayback(); stopPreview(); stopTakeAudio(); stopMonitor();
  const mine = D.rec = { d, rec: null, timer: null };
  D.message = null;
  render();
  try {
    const rec = await A.startRecording({ mic: recPrefs().mic, onLevel: v => { const m = $('#hsDyLevel'); if (m) m.style.width = Math.min(100, Math.round(Math.sqrt(v) * 100)) + '%'; },
      onEnded: () => { if (D.rec === mine) { mine.lost = true; stopVoice(); } } });
    if (D.rec !== mine) { rec.cancel(); return; }
    mine.rec = rec;
    mine.timer = setInterval(() => {
      const t = $('#hsDyTimer'); if (t) t.textContent = clock(rec.elapsed());
      if (rec.elapsed() >= VOICE_LIMIT) stopVoice();
    }, 200);
    syncDirty();
    render('voice-stop');
  } catch (e) {
    if (D.rec !== mine) return; // intanto si è chiusa la nota o lasciato il documento
    D.rec = null;
    syncDirty();
    say('error', e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? uiText('Il browser non ha concesso il microfono: consentilo dall’icona nella barra degli indirizzi.')
      : e && e.name === 'NotFoundError' ? uiText('Nessun microfono trovato.') : uiText`Impossibile registrare: ${(e && e.message) || e}`);
  }
}
/** Ferma e tiene ciò che è stato registrato, nella bozza a cui appartiene. */
export async function stopVoice() {
  const mine = D.rec;
  if (!mine) return;
  D.rec = null;
  clearInterval(mine.timer);
  if (!mine.rec) { syncDirty(); render(); return; } // il microfono non era ancora aperto
  const { d, rec } = mine, elapsed = rec.elapsed();
  const error = await arriving(d, (async () => {
    try {
      const blob = await rec.stop();
      let duration = elapsed;
      try { duration = await A.decodeDuration(blob); } catch (e) { /* resta la durata misurata */ }
      if (d.audio && !d.audio.id) URL.revokeObjectURL(d.audio.url);
      d.audio = { blob, mime: (blob.type || 'audio/webm').split(';')[0], duration: +duration.toFixed(2), url: URL.createObjectURL(blob) };
      return '';
    } catch (e) { return uiText`Nota a voce non riuscita: ${e.message || e}`; }
  })());
  if (!d.saving) finish(d.docId, error, 'voice', mine.lost ? { kind: 'error', text: uiText('Il microfono si è interrotto (scollegato o permesso revocato). Ciò che era già registrato è nella bozza.') } : null);
}

// ------------------------------------------------------------------ salvataggio
/** La scheda del lavoro senza risposte non è una traccia; una copia di ciò che si ha davanti sì. */
const kept = a => a.kind !== 'lavoro' || answered(a);
const canSave = d => !!(d.text.trim() || d.image || d.audio || d.attachments.some(kept));
function addAuthor(d) {
  for (const raw of d.authorInput.split(/[,;]/)) {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (name && !d.authors.some(a => a.toLocaleLowerCase() === name.toLocaleLowerCase())) d.authors.push(name);
  }
  d.authorInput = '';
}
/**
 * Scrive il progetto con la modifica al diario, quando è il suo turno (inTurn): intanto si può aver lasciato il documento, ed
 * esserci tornati, quindi change riceve le tracce di quel momento. Riuscito solo a scrittura confermata: progetto e allegati sono
 * nella stessa transazione, anche quando si annulla. needs: file già scritti, che devono esserci. Restituisce il progetto scritto.
 */
async function commit(change, files = [], project = S.project, needs = []) {
  const written = await HSW.trackSave(SAVE, inTurn(project, async now => {
    const before = (now.diary || []).slice(), virtual = now._virtual;
    try {
      now.diary = change(before.slice());
      delete now._virtual; // un documento con il solo diario ha qualcosa da conservare
      await writeProject(now, files, needs);
    } catch (e) {
      now.diary = before;
      if (virtual) now._virtual = true;
      if (!store.isDeleted(now.docId)) throw e; // con il documento se ne sono andate le tracce, e la bozza: non c'è nulla da salvare
    }
    return now;
  }));
  store.requestPersistence();
  return written;
}
const strip = m => { const { blob, url, ...rest } = m; return rest; };
async function save() {
  const d = currentDraft();
  if (!d || d.saving || D.rec || !ready()) return;
  addAuthor(d);
  const nothing = asks(d) ? uiText('Rispondi ad almeno una domanda, oppure aggiungi un testo, un’immagine o una nota a voce.') : uiText('Scrivi qualcosa, oppure aggiungi un’immagine, una nota a voce o ciò che hai davanti.');
  if (!canSave(d) && !d.coming) { say('error', nothing, 'text'); return; }
  d.saving = true; d.failed = ''; d.error = null; D.message = null;
  render();
  const mine = S.project, now = new Date().toISOString(), files = [], needs = [], media = {};
  const unsaved = text => { d.error = { text, image: d.image, audio: d.audio }; return text; };
  let id = null, error = '';
  try {
    await d.pending;
    if (d.failed || !canSave(d)) { // la foto o la nota che si aspettava non c'è: se salvare senza lo decide chi scrive
      d.saving = false;
      const why = d.failed ? d.failed.replace(/\.?$/, '.') : nothing;
      finish(d.docId, canSave(d) ? unsaved(uiText`${why} La traccia non è ancora salvata: salvala così com’è, oppure riprova.`) : why, 'text');
      return;
    }
    for (const [k, kind] of [['image', 'diario-immagine'], ['audio', 'diario-audio']]) {
      const m = d[k];
      if (!m) continue;
      const fid = m.id || M.uid('d');
      // Anche quello di una traccia corretta: di solito c'è già, e non si riscrive; se intanto è stato cancellato torna.
      if (m.blob) files.push({ id: fid, docId: mine.docId, blob: m.blob, mime: m.mime, duration: m.duration || 0, name: '', kind, created: Date.now() });
      else needs.push(fid);
      media[k] = strip({ ...m, id: fid });
    }
    const copies = JSON.parse(JSON.stringify(d.attachments.filter(kept)));
    for (const a of copies) { // nell'ordine della scheda, non in quello in cui si è risposto
      const order = sheetOf(a).steps.map(s => s.key), at = x => (order.includes(x.key) ? order.indexOf(x.key) : order.length);
      a.answers = (a.answers || []).filter(x => x.a.trim()).map(x => ({ ...x, a: x.a.trim() })).sort((x, y) => at(x) - at(y));
      if (!a.answers.length) delete a.answers;
    }
    let old;
    const project = await commit(entries => {
      old = d.editing && entries.find(e => e.id === d.editing);
      id = old ? old.id : M.uid('d');
      const { image, audio, attachments, ...keep } = old || {};
      const entry = { ...keep, id, createdAt: old ? old.createdAt : now, ...(old ? { modifiedAt: now } : {}), authors: [...d.authors], text: d.text.trim(), ...media,
        ...(copies.length ? { attachments: copies } : {}) };
      return old ? entries.map(e => (e.id === id ? entry : e)) : [...entries, entry];
    }, files, mine, needs);
    // I file sostituiti si cancellano lasciando il documento; se lo si è già lasciato, alla prossima apertura (pruneDiary).
    if (old) for (const k of ['image', 'audio']) if (old[k] && (!media[k] || media[k].id !== old[k].id)) (project.pendingAudioDelete = project.pendingAudioDelete || []).push(old[k].id);
    dropDraft(d);
    D.fresh = id;
  } catch (e) {
    error = unsaved(!e.missing ? uiText`La traccia NON è stata salvata (${e.message || e.name}). È ancora qui: riprova.`
      : media.image && media.image.id === e.missing ? uiText('La traccia NON è stata salvata: l’immagine non è più in questo browser. Toglila o cambiala, poi salva di nuovo.')
        : uiText('La traccia NON è stata salvata: la nota a voce non è più in questo browser. Toglila, poi salva di nuovo.'));
  }
  d.saving = false;
  finish(d.docId, error, error ? 'text' : 'entry-' + id, { kind: 'ok', text: uiText('Traccia salvata nel diario.') });
}
function editEntry(e) {
  const cur = currentDraft();
  if (isDirty(cur)) { say('', uiText('Prima salva o annulla la bozza in corso') + '.', D.rec ? 'voice-stop' : 'text'); return; }
  const d = { ...newDraft(), editing: e.id, free: !(e.attachments || []).some(answered), text: e.text || '', authors: [...(e.authors || [])], image: e.image ? { ...e.image } : null, audio: e.audio ? { ...e.audio } : null, attachments: JSON.parse(JSON.stringify(e.attachments || [])) };
  d.base = draftKey(d);
  // Con la bozza vengono anche i file, non solo il loro nome: mentre la si corregge la traccia può essere eliminata, pure in un'altra scheda.
  d.pending = Promise.all([d.image, d.audio].filter(Boolean).map(m => store.getAudio(m.id).then(r => { if (r) m.blob = r.blob; }).catch(() => {})));
  if (cur) dropDraft(cur);
  D.drafts.set(S.docId, d);
  D.message = null;
  render('text');
}
async function cancelDraft() {
  const d = currentDraft();
  if (!d) return;
  if (isDirty(d) && !await ask({ title: d.editing ? uiText('Lasciare la traccia com’era?') : uiText('Buttare via la bozza?'), text: d.editing ? uiText('Le correzioni non salvate andranno perse.') : uiText('Ciò che hai scritto o registrato in questa bozza andrà perso. Le tracce già salvate restano.'), ok: d.editing ? uiText('Lascia com’era') : uiText('Butta via'), cancel: uiText('Continua a scrivere'), danger: true })) return;
  dropDraft(d);
  finish(d.docId, '', list().length ? 'new' : 'text');
}
/** Eliminare si può sempre, e si può annullare finché si resta nel documento. */
async function removeEntry(e) {
  const project = S.project;
  let error = '', index, entry;
  try {
    // Anche senza Web Locks (HTTP) un'altra scheda può fare pulizia. Teniamo
    // i Blob della sola traccia annullabile finché si resta nel documento.
    const files = await Promise.all([e.image, e.audio].filter(m => m?.id).map(m => store.getAudio(m.id)));
    if (S.project !== project) return;
    // Prima di scrivere, così l'elenco si salva con la traccia tolta: se una bozza usa ancora i file, si cancellano dopo di lei.
    for (const m of [e.image, e.audio]) if (m && m.id) S.pendingAudioDelete.push(m.id);
    await commit(entries => { index = entries.findIndex(x => x.id === e.id); entry = entries[index]; return entries.filter(x => x !== entry); });
    if (entry && S.project === project) { // con il cestino premuto due volte la seconda non trova più nulla, e si annulla la prima
      D.removed = { docId: S.docId, entry, index, files: files.filter(f => f && f.docId === project.docId) };
      D.later.delete(laterKey(e.id));
    }
  } catch (err) { error = uiText`Eliminazione non riuscita: ${err.message || err}`; }
  finish(project.docId, error, 'undo');
}
/**
 * Premuto due volte ne vale una: finché la traccia non è riscritta la seconda la rimetterebbe di nuovo. Se non riesce si
 * riprova, anche dopo essere usciti dal documento: di solito manca spazio, e lo si libera altrove (leaveDiaryDoc).
 */
async function restoreEntry() {
  const r = D.removed;
  if (!r || r.docId !== S.docId || r.saving) return;
  let error = '';
  r.saving = r.asked = true;
  try {
    await commit(entries => {
      if (!entries.some(e => e.id === r.entry.id)) entries.splice(Math.min(r.index, entries.length), 0, r.entry);
      return entries;
    }, r.files);
    for (const m of [r.entry.image, r.entry.audio]) if (m) S.pendingAudioDelete = S.pendingAudioDelete.filter(id => id !== m.id);
    if (D.removed === r) D.removed = null;
    D.fresh = r.entry.id;
  } catch (err) { error = uiText`Ripristino non riuscito: ${err.message || err}`; }
  r.saving = false;
  finish(r.docId, error, error ? 'undo' : 'entry-' + r.entry.id);
}
/**
 * Ripensamento: una riga con la sua data, sotto la traccia. Ciò che si pensava allora resta. Se ne possono scrivere
 * insieme su più tracce: aprirne uno non tocca gli altri, chiude solo quelli rimasti vuoti.
 */
function openLater(entry) {
  for (const [k, l] of D.later) if (!l.text.trim()) D.later.delete(k);
  D.later.set(laterKey(entry), { docId: S.docId, entry, text: '' });
  render('later-' + entry);
}
async function saveLater(l) {
  if (l.saving || !l.text.trim()) return;
  const add = { createdAt: new Date().toISOString(), text: l.text.trim() };
  let error = '';
  l.saving = true; l.error = ''; D.message = null;
  render();
  try {
    await commit(entries => entries.map(e => (e.id === l.entry ? { ...e, later: [...(e.later || []), add] } : e)));
    D.later.delete(laterKey(l.entry, l.docId));
  } catch (err) { error = uiText`Il ripensamento NON è stato salvato (${err.message || err}). È ancora qui: riprova.`; }
  l.saving = false; l.error = error;
  finish(l.docId, error, 'entry-' + l.entry);
}
/** Vale l'ultima foto scelta: di una scelta prima, o di una bozza buttata via, non resta nulla anche se è pronta dopo. */
async function setImage(d, file) {
  if (!file) return;
  const mine = d.photo = {}, wanted = () => d.photo === mine && current(d);
  const job = arriving(d, optimizeImage(file).then(m => {
    if (!wanted()) return '';
    if (d.image && !d.image.id) URL.revokeObjectURL(d.image.url);
    d.image = { ...m, url: URL.createObjectURL(m.blob) };
    return '';
  }).catch(e => (wanted() ? uiText`Immagine non aggiunta: ${e.message || e}.` : '')));
  if (d.docId === core.docs.currentId) D.message = { kind: '', text: uiText('Preparo l’immagine…') }; // mentre si sceglieva può essersi aperto un altro documento
  render();
  const error = await job;
  if (wanted() && !d.saving) finish(d.docId, error, 'image');
}

// ------------------------------------------------------------------ come si mostra
const button = (label, onclick, o = {}) => h('button', { type: 'button', class: o.cls || 'btn btn-secondary btn-sm', id: o.id, 'data-fk': o.fk, disabled: o.disabled, title: o.title, 'aria-label': o.aria, onclick, html: (o.icon ? sicon(o.icon) : o.ui ? icon(o.ui) : '') + '<span></span>' });
/** Pulsante con icona e testo (il testo è sempre testo, mai markup). */
function btn(label, onclick, o) { const b = button(label, onclick, o); b.querySelector('span').textContent = label; return b; }

const takeName = t => t.name || uiText`Take ${t.n}`;
const fact = (k, v) => (v ? h('p', { class: 'hs-dy-fact' }, h('span', {}, k), ' ', v) : null);
/** Di che cosa parla un allegato: tipo e soggetto. */
function headOf({ kind, facts: f = {} }) {
  if (kind === 'appunto') return [uiText('Appunto'), f.ref ? uiText`«${excerpt(f.ref, 90)}»` : ''];
  if (kind === 'testo') return [uiText('Dal testo'), f.letter ? uiText`brano ${f.letter}` : ''];
  if (kind === 'take') return [uiText`Brano ${f.letter}`, uiText`«${f.text}»`];
  if (kind === 'racconto') return [uiText('Il racconto'), ''];
  return [uiText('A che punto è il lavoro'), ''];
}
/** I fatti copiati, uguali nel foglio, nella scheda, nell'elenco e in stampa. Le onde stanno a parte. */
function factsOf({ kind, facts: f = {} }) {
  if (kind === 'appunto') return [fact(uiText('Domanda o nota'), f.question), fact(uiText('Risposta'), f.answer), fact(uiText('Fonte'), f.source)].filter(Boolean);
  if (kind === 'testo') return [h('blockquote', {}, f.text || '')];
  if (kind === 'take') return f.intent && f.intent.length ? [fact(uiText('In Partitura:'), f.intent.join(' · '))] : [];
  if (kind !== 'racconto') return [];
  const voiced = f.brani.filter(b => b.duration), sum = voiced.reduce((s, b) => s + b.duration, 0);
  return [h('div', { class: 'hs-dy-story', 'aria-hidden': 'true' }, ...f.brani.map(b => h('span', { class: b.duration ? '' : 'todo', style: `flex-grow:${Math.max(sum * 0.06 || 1, b.duration).toFixed(2)}`, title: b.text }, b.letter))),
    h('p', { class: 'hs-dy-fact' }, [f.brani.length === 1 ? uiText('1 brano') : uiText`${f.brani.length} brani`, uiText`${voiced.length} con la voce`, uiText`${num(sum)} s di voce`, f.total ? uiText`durata ${clock(f.total)}` : '', f.sounds ? (f.sounds === 1 ? uiText('1 suono') : uiText`${f.sounds} suoni`) : ''].filter(Boolean).join(' · '))];
}
/** Le take con le loro onde; con mark, mentre si ascolta si può lasciare un segno. */
function takeRows({ kind, facts: f }, { print = false, mark = false } = {}) {
  if (kind !== 'take') return [];
  const longest = Math.max(0.1, ...f.takes.map(t => t.duration));
  return f.takes.map(t => {
    const there = !print && takeNow(t.id);
    return h('div', { class: 'hs-dy-take' + (t.chosen ? ' chosen' : '') },
      there ? h('button', { type: 'button', class: 'hs-dy-play', 'data-play': t.id, 'data-name': takeName(t), 'aria-label': uiText`Ascolta ${takeName(t)}`, html: sicon('play'), onclick: () => togglePlay(t.id) }) : null,
      h('div', { class: 'hs-dy-take-main' },
        h('p', { class: 'hs-dy-take-name' }, h('b', {}, takeName(t)), ` ${num(t.duration)} s`, t.chosen ? h('em', {}, uiText('in uso')) : null, !there && !print ? h('span', { class: 'hs-dy-gone' }, uiText('eliminata dopo')) : null),
        // Larghezza proporzionale alla durata: due letture si confrontano sulla stessa scala dei tempi.
        h('div', { class: 'hs-dy-wave', 'data-take': t.id, style: `width:${(t.duration / longest * 100).toFixed(1)}%`, role: 'img', 'aria-label': uiText`Onda di ${takeName(t)}, ${num(t.duration)} secondi`, html: waveSvg(t.wave) + marksHtml(t) }),
        mark && there ? markTools(t) : t.marks && t.marks.length ? h('p', { class: 'hs-dy-marks' }, uiText`segnato a ${t.marks.map(m => num(m)).join(' · ')} s`) : null));
  });
}
const removeBtn = (label, onclick) => h('button', { type: 'button', class: 'hs-mini', title: uiText('Togli dalla traccia'), 'aria-label': uiText`Togli dalla traccia: ${label}`, html: sicon('close'), onclick });
/** Un allegato nel foglio libero (draft: la bozza) o in una traccia salvata. */
function attachmentView(a, { onRemove = null, draft = null, print = false } = {}) {
  const [kind, subject] = headOf(a);
  return h('section', { class: 'hs-dy-att hs-dy-att-' + a.kind },
    h('p', { class: 'hs-dy-att-head' }, h('b', {}, kind), subject ? h('span', {}, subject) : null, onRemove ? removeBtn(kind, onRemove) : null),
    ...factsOf(a), draft && a.kind === 'take' ? takePicker(draft, a) : null, ...takeRows(a, { print }),
    ...(a.answers || []).flatMap(x => [h('p', { class: 'hs-dy-q' }, x.q), h('p', { class: 'hs-dy-text' }, x.a)]));
}
/** La scheda: intestazione piena, ciò di cui si parla, passi numerati con le righe su cui rispondere. */
function sheetView(d, a, onRemove) {
  const { title } = sheetOf(a), [kind, subject] = headOf(a), general = a.kind === 'lavoro';
  const about = [subject ? h('p', { class: 'hs-dy-att-head' }, a.kind === 'appunto' ? null : h('b', {}, kind), h('span', {}, subject)) : null, ...factsOf(a), a.kind === 'take' ? takePicker(d, a) : null].filter(Boolean);
  return h('section', { class: 'hs-dy-sheet hs-dy-sheet-' + a.kind, 'aria-label': uiText`Scheda di lavoro: ${title}` },
    h('header', { class: 'hs-dy-sheet-head' }, h('div', {}, h('p', {}, uiText('Scheda di lavoro · rispondi a ciò che vuoi')), h('h3', {}, title)), general ? null : removeBtn(title, onRemove)),
    general ? (asks(d) && !d.editing ? fromRow(d) : null) : about.length ? h('div', { class: 'hs-dy-sheet-facts' }, ...about) : null,
    h('ol', { class: 'hs-dy-steps', role: 'list' }, ...stepsOf(d, a).map(s => stepView(d, a, s))));
}
function stepView(d, a, s) {
  const old = answerOf(a, s.key), q = (old && old.q) || s.q, fk = fieldKey(a, s.key), id = 'hsDy-' + fk.replace(/[^\w-]/g, '-');
  // Nella scheda resta anche una take che il brano non ha più, e il suo pulsante lo dice: è un ricordo, il montaggio non saprebbe che cosa suonare.
  const gone = t => (M.takesOf(S.project, a.refs.brano).some(x => x.id === t.id) ? '' : takeNow(t.id) ? uiText('ora in un altro brano') : uiText('eliminata dopo'));
  const chips = (cls, label, on, choose) => h('div', { class: 'hs-dy-picker ' + cls, role: 'group', 'aria-label': label }, cls === 'use' ? h('span', { 'aria-hidden': 'true' }, label) : null, ...a.facts.takes.map((t, i) => {
    const key = `${fk}${cls}${i || ''}`, no = gone(t);
    return h('button', { type: 'button', 'aria-pressed': String(on(t)), 'data-fk': cls === 'pick' && !i ? fk : key, disabled: cls === 'use' && !!no, onclick: () => { choose(t); render(cls === 'pick' && !i ? fk : key); } }, takeName(t) + (no && ` · ${no}`));
  }));
  const pick = t => { if (old && old.ref === t.id) a.answers = a.answers.filter(x => x !== old); else answer(a, s.key, q, takeName(t), t.id); syncDirty(); };
  const field = area(fk, old ? old.a : '', v => { answer(a, s.key, q, v); syncDirty(); }, 2);
  field.id = id;
  return h('li', { class: 'hs-dy-step', 'data-step': s.key },
    h('p', { class: 'hs-dy-step-head' }, s.head || ''),
    s.pick || s.mute ? h('p', { class: 'hs-dy-step-q' }, q) : h('label', { class: 'hs-dy-step-q', for: id }, q),
    s.pick ? chips('pick', q, t => !!old && old.ref === t.id, pick) : null,
    ...(s.waves ? takeRows(a, { mark: asks(d) }) : []),
    // Scegliere la take per il montaggio è la risposta, non un'altra cosa da fare altrove.
    s.use && !d.editing ? chips('use', uiText('Nel montaggio:'), t => t.chosen, t => { if (!t.chosen) hooks.chooseTake(a.refs.brano, t.id); }) : null,
    s.pick || s.mute ? null : field);
}
const marksHtml = t => (t.marks || []).map(m => `<i class="hs-dy-tick" style="left:${(Math.min(1, m / (t.duration || 1)) * 100).toFixed(2)}%"></i>`).join('');
/** Sotto l'onda, nella scheda: segnare un punto mentre si ascolta, e toglierlo. */
function markTools(t) {
  const mark = btn(uiText('Segna questo punto'), () => { const p = D.player; if (!p || p.key !== t.id) return; t.marks = [...(t.marks || []), +p.el.currentTime.toFixed(1)].filter((v, i, all) => all.indexOf(v) === i).sort((x, y) => x - y); syncDirty(); render('mark-' + t.id); }, { cls: 'hsw-linklike hs-dy-mark', fk: 'mark-' + t.id, disabled: true, title: uiText('Mentre ascolti, lascia un segno sull’onda') });
  mark.dataset.take = t.id;
  return h('div', { class: 'hs-dy-take-tools' }, mark,
    ...(t.marks || []).map((m, i) => h('button', { type: 'button', class: 'hs-dy-markchip', 'aria-label': uiText`Togli il segno a ${num(m)} secondi`, onclick: () => { t.marks.splice(i, 1); syncDirty(); render('mark-' + t.id); } }, `${num(m)} s ×`)));
}
/** Quali take tenere. Nella scheda serve solo se ce ne sono altre oltre a quelle già a confronto. */
function takePicker(d, a) {
  const takes = M.takesOf(S.project, a.refs.brano), on = a.facts.takes.map(t => t.id);
  if (takes.length < 2 || (asks(d) && takes.length === 2 && takes.every(t => on.includes(t.id)))) return null; // fra due sole take non c'è da scegliere
  return h('div', { class: 'hs-dy-picker', role: 'group', 'aria-label': uiText('Take da tenere nella traccia') }, ...takes.map((t, i) => {
    const has = on.includes(t.id);
    return h('button', { type: 'button', 'aria-pressed': String(has), 'data-fk': 'pick-' + t.id, disabled: (has && on.length === 1) || (!has && on.length >= MAX_TAKES), onclick: () => { pickTakes(d, a, has ? on.filter(x => x !== t.id) : [...on, t.id]); render('pick-' + t.id); } }, t.name || uiText`Take ${i + 1}`);
  }));
}
function mediaView(e) {
  const out = [];
  if (e.image) {
    const img = h('img', { class: 'hs-dy-img', alt: uiText('Immagine della traccia'), width: e.image.width, height: e.image.height });
    out.push(img);
    if (e.image.url) img.src = e.image.url;
    else fileUrl(e.image.id, e.image.blob).then(u => { if (u) img.src = u; else img.replaceWith(h('p', { class: 'hs-hint' }, uiText('L’immagine non è in questo browser.'))); }).catch(() => {});
  }
  if (e.audio) {
    const au = A.through(h('audio', { controls: true, preload: 'none', 'aria-label': uiText`Nota a voce, ${clock(e.audio.duration)}` }));
    au.addEventListener('play', () => { stopPlayer(); for (const x of document.querySelectorAll('#hsDiary audio, #hsDiaryReader audio')) if (x !== au) x.pause(); });
    out.push(h('div', { class: 'hs-dy-voice' }, au, h('span', {}, clock(e.audio.duration))));
    if (e.audio.url) au.src = e.audio.url;
    else fileUrl(e.audio.id, e.audio.blob).then(u => { if (u) au.src = u; else au.replaceWith(h('p', { class: 'hs-hint' }, uiText('La nota a voce non è in questo browser.'))); }).catch(() => {});
  }
  return out;
}
/** Contenuto di una traccia, uguale nell'elenco e nella lettura. */
function entryBody(e) {
  return [
    e.text ? h('p', { class: 'hs-dy-text' }, e.text) : null,
    ...(e.attachments || []).map(a => attachmentView(a)),
    ...mediaView(e),
    ...(e.later || []).map(l => h('div', { class: 'hs-dy-later' }, h('p', { class: 'hs-dy-date' }, uiText`Ripensamento · ${when(l.createdAt)}`), h('p', { class: 'hs-dy-text' }, l.text)))
  ].filter(Boolean);
}
const authorsOf = e => (e.authors || []).join(', ');

function entryCard(e, last) {
  const later = D.later.get(laterKey(e.id));
  return h('li', { class: 'hs-dy-entry' + (D.fresh === e.id ? ' fresh' : ''), 'data-entry': e.id, 'data-fk': 'entry-' + e.id, tabindex: '-1' },
    h('p', { class: 'hs-dy-date' }, h('time', { datetime: e.createdAt }, when(e.createdAt)), e.modifiedAt ? uiText(' · corretta') : ''),
    authorsOf(e) ? h('p', { class: 'hs-dy-authors' }, authorsOf(e)) : null,
    ...entryBody(e),
    later ? h('form', { class: 'hs-dy-later-form', inert: !!later.saving, onsubmit: ev => { ev.preventDefault(); saveLater(later); } },
      h('label', { class: 'hs-field' }, h('span', {}, uiText('Che cosa ne pensi adesso?')), area('later-' + e.id, later.text, v => { later.text = v; syncDirty(); }, 3)),
      notSaid(later.error) ? h('p', { class: 'hs-dy-msg error' }, later.error) : null,
      h('div', { class: 'hs-row' }, h('button', { type: 'submit', class: 'btn btn-primary btn-sm hs-dy-primary' }, uiText('Aggiungi')),
        btn(uiText('Annulla'), () => { D.later.delete(laterKey(e.id)); syncDirty(); render('entry-' + e.id); })))
      : h('div', { class: 'hs-dy-actions' },
        last ? syncFix(btn(uiText('Correggi'), () => editEntry(e), { cls: 'hsw-linklike', id: 'hsDyFix' })) : null,
        btn(uiText('Aggiungi un ripensamento'), () => openLater(e.id), { cls: 'hsw-linklike' }),
        h('button', { type: 'button', class: 'hs-mini hs-danger', title: uiText('Elimina la traccia'), 'aria-label': uiText`Elimina la traccia del ${when(e.createdAt)}`, html: icon('trash'), onclick: () => removeEntry(e) })));
}
function area(fk, value, oninput, rows = 6, placeholder = null) {
  const t = h('textarea', { rows: String(rows), 'data-fk': fk, placeholder });
  t.value = value;
  t.addEventListener('input', () => oninput(t.value));
  return t;
}

function composer(d) {
  settle(d);
  const set = fn => v => { fn(v); syncDirty(); };
  // Nella scheda il testo libero è un'aggiunta: compare se c'è già qualcosa, o se lo si chiede.
  const sheet = asks(d), text = (d.more = d.more || !sheet || !!d.text.trim())
    ? area('text', d.text, set(v => { d.text = v; }), sheet ? 3 : 7, sheet ? uiText('Vuoi aggiungere altro?') : uiText('Che cosa vuoi lasciare come traccia di questo momento?')) : null;
  if (text) { text.id = 'hsDyText'; text.setAttribute('aria-label', uiText('Testo della traccia')); }
  const file = h('input', { type: 'file', accept: 'image/*', id: 'hsDyFile', hidden: true, onchange: e => { const f = e.target.files[0]; e.target.value = ''; setImage(d, f); } });
  const chips = h('div', { class: 'hs-dy-chips' }, ...d.authors.map((a, i) => h('span', { class: 'hs-dy-chip' }, a, h('button', { type: 'button', 'aria-label': uiText`Togli ${a}`, onclick: () => { d.authors.splice(i, 1); syncDirty(); render('author'); } }, '×'))));
  const author = h('input', { type: 'text', id: 'hsDyAuthor', 'data-fk': 'author', maxlength: '80', value: d.authorInput, placeholder: d.authors.length ? uiText('Un altro nome') : uiText('Scrivi un nome e premi Invio'),
    oninput: e => { d.authorInput = e.target.value; }, onkeydown: e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addAuthor(d); syncDirty(); render('author'); } } });
  // Finché la traccia non è salvata, «in uso» segue la scelta fatta in Registrazione.
  if (!d.editing) for (const a of d.attachments) if (a.kind === 'take') for (const t of a.facts.takes) t.chosen = S.project.selectedTakes[a.refs.brano] === t.id;
  const remove = (a, i) => {
    // Togliere l'allegato non butta via ciò che si era risposto: passa nel testo.
    const said = (a.answers || []).filter(x => x.a.trim()).map(x => `${x.q}\n${x.a.trim()}`);
    if (said.length) d.text = [d.text.trim(), ...said].filter(Boolean).join('\n\n');
    d.attachments.splice(i, 1); syncDirty(); render('text');
  };
  // Salvando può essere da aspettare una foto: ciò che si scrivesse intanto resterebbe fuori (inert).
  return h('form', { class: 'hs-dy-composer' + (d.attachments.some(a => isSheet(d, a)) ? ' sheet' : ''), id: 'hsDyComposer', inert: !!d.saving, 'aria-label': d.editing ? uiText('Correggi la traccia') : uiText('Nuova traccia'), onsubmit: e => { e.preventDefault(); if (!d.saving) d.saved = save(); } },
    d.editing ? h('p', { class: 'hs-dy-kicker' }, uiText('Correggi l’ultima traccia')) : null,
    ...d.attachments.map((a, i) => (isSheet(d, a) ? sheetView(d, a, () => remove(a, i)) : attachmentView(a, { draft: d, onRemove: () => remove(a, i) }))),
    text,
    d.image ? h('div', { class: 'hs-dy-media' }, ...mediaView({ image: d.image }), h('div', { class: 'hs-row' }, btn(uiText('Cambia immagine'), () => file.click(), { cls: 'hsw-linklike' }), btn(uiText('Togli l’immagine'), () => { if (!d.image.id) URL.revokeObjectURL(d.image.url); d.image = null; d.photo = null; D.message = null; syncDirty(); render('image'); }, { cls: 'hsw-linklike' }))) : null,
    d.audio && !D.rec ? h('div', { class: 'hs-dy-media' }, ...mediaView({ audio: d.audio }), btn(uiText('Togli la nota a voce'), () => { if (!d.audio.id) URL.revokeObjectURL(d.audio.url); d.audio = null; syncDirty(); render('voice'); }, { cls: 'hsw-linklike' })) : null,
    file, toolRow(d, file),
    h('div', { class: 'hs-dy-who' }, h('label', { for: 'hsDyAuthor' }, uiText('Chi scrive')), chips, author, h('p', { class: 'hs-hint' }, uiText('Facoltativo: bastano il nome di battesimo, le iniziali o il nome del gruppo.'))),
    h('div', { class: 'hs-row hs-dy-save' },
      h('button', { type: 'submit', class: 'btn btn-primary btn-sm hs-dy-primary', id: 'hsDySave', disabled: d.saving || !!D.rec }, d.saving ? uiText('Salvo…') : d.editing ? uiText('Salva la correzione') : uiText('Salva nel diario')),
      list().length || isDirty(d) || d.attachments.some(kept) ? btn(uiText('Annulla'), cancelDraft, { id: 'hsDyCancel', disabled: d.saving || !!D.rec }) : null));
}
/** Strumenti della bozza: immagine, nota a voce e ciò che si ha davanti in questo ambiente. */
function toolRow(d, file) {
  if (D.rec) return h('div', { class: 'hs-dy-tools hs-dy-recording', role: 'group', 'aria-label': uiText('Nota a voce in corso') },
    h('span', { class: 'hs-dy-dot', 'aria-hidden': 'true' }), h('span', { id: 'hsDyTimer', role: 'timer' }, D.rec.rec ? clock(D.rec.rec.elapsed()) : '0:00'),
    h('span', { class: 'hs-dy-level', 'aria-hidden': 'true' }, h('i', { id: 'hsDyLevel' })),
    btn(uiText('Ferma'), stopVoice, { id: 'hsDyVoiceStop', fk: 'voice-stop', icon: 'stop' }));
  // Una scheda parla di un soggetto solo: ciò che si ha davanti si sceglie all'inizio (fromRow).
  return h('div', { class: 'hs-dy-tools', id: 'hsDyTools' },
    d.more ? null : btn(uiText('Testo libero'), () => { d.more = true; render('text'); }, { id: 'hsDyMore', fk: 'more', ui: 'edit' }),
    d.image ? null : btn(uiText('Immagine'), () => file.click(), { id: 'hsDyImage', fk: 'image', ui: 'image' }),
    d.audio ? null : btn(uiText('Nota a voce'), () => startVoice(d), { id: 'hsDyVoice', fk: 'voice', icon: 'mic' }),
    ...(asks(d) ? [] : available()).filter(o => !d.attachments.some(a => attachmentKey(a) === o.kind + ':' + (o.id || '')))
      .map(o => btn(o.label, () => { attach(d, o.kind, o.id); syncDirty(); render('text'); }, { icon: 'link', title: uiText('Allega una copia di ciò che hai davanti') })));
}
/** Scheda del lavoro: ciò che si ha davanti, per partire da qualcosa di più preciso. */
function fromRow(d) {
  const items = available();
  return h('div', { class: 'hs-dy-sheet-facts hs-dy-from', id: 'hsDyFrom', hidden: !items.length }, h('p', {}, uiText('Oppure parti da ciò che hai davanti:')),
    ...items.map(o => btn(o.label, () => { const a = attach(d, o.kind, o.id); syncDirty(); render(a ? fieldKey(a, sheetOf(a).steps[0].key) : 'text'); }, { icon: 'link' })));
}
/** Solo a domande accese, e solo per la traccia che si sta scrivendo. */
function modeRow(d) {
  return h('div', { class: 'hs-dy-mode', role: 'group', 'aria-label': uiText('Come scrivere questa traccia') }, ...[['libero', uiText('Libero'), uiText('Un foglio bianco: scrivi ciò che vuoi')], ['domande', uiText('Con domande'), uiText('Una scheda a passi: rispondi a ciò che vuoi')]]
    .map(([m, label, title]) => h('button', { type: 'button', 'data-mode': m, 'data-fk': 'mode-' + m, title, 'aria-pressed': String(!!d.free === (m === 'libero')), onclick: () => { setFree(d, m === 'libero'); syncDirty(); render('mode-' + m); } }, label)));
}
function pickTakes(d, a, ids) {
  const next = takeAttachment(d, a.refs.brano, ids);
  if (!next) return;
  d.attachments[d.attachments.indexOf(a)] = carry(a, next);
  syncDirty();
}

function say(kind, text, focus = null) { D.message = { kind, text }; render(focus); }
/**
 * D.message dice com'è andata l'ultima cosa fatta, e la seguente la sostituisce. Che una traccia non si è salvata, invece, resta
 * con la sua bozza (d.error) finché non si riprova o la si butta via. Cambiando la foto o la nota a voce il motivo può non
 * valere più: allora si dice solo il fatto. Lo stesso per un ripensamento (l.error, nel suo modulo).
 */
const stillUnsaved = d => (!d || !d.error || !isDirty(d) ? '' : d.error.image === d.image && d.error.audio === d.audio ? d.error.text : uiText('La traccia non è ancora salvata.'));
const notSaid = text => (text && !(D.message && D.message.text === text) ? text : '');
/**
 * Fine di un'operazione sul diario di un documento. Se intanto se ne è aperto un altro, il cassetto che si vede non
 * la riguarda: né messaggi né cursore; solo un errore si dice, con un avviso. Chi intanto si è messo a scrivere, nel
 * cassetto o nel testo, tiene il suo cursore: le lettere seguenti andrebbero altrove.
 */
function finish(docId, error, focus, ok = null) {
  const doc = core.docs.docs.find(d => d.id === docId), at = document.activeElement;
  syncDirty();
  if (docId !== core.docs.currentId) { if (error && doc) core.notify('error', uiText`Diario di «${doc.title || uiText('Senza titolo')}»: ${error}`); return; }
  D.message = error ? { kind: 'error', text: error } : ok;
  render(at && (at.matches('input, textarea') || core.editorEl.contains(at)) ? null : focus);
}

/** Ridisegna il cassetto; focus: chiave (data-fk) del controllo su cui tornare. */
export function render(focus = null) {
  const el = $('#hsDiary');
  if (!el) return;
  // Mentre si registra una take il diario si fa da parte: la bozza resta, e torna dopo.
  const show = D.open && !S.recorder;
  const was = !el.hidden;
  el.hidden = !show;
  document.body.classList.toggle('hs-diary-open', show);
  const b = $('#hsDiaryBtn');
  if (b) {
    b.setAttribute('aria-expanded', String(show));
    b.classList.toggle('active', show);
    b.disabled = !!S.recorder;
    b.title = S.recorder ? uiText('Il diario torna disponibile a registrazione conclusa') : show ? uiText('Chiudi il diario') : uiText('Diario: che cosa state provando, scegliendo, capendo');
  }
  syncDirty();
  if (was !== show && S.view === 'scrittura') hooks.drawMargin();
  if (!show) { if (was) quiet(); return; }
  const arrived = ready(), entries = arrived ? chronological().reverse() : [], n = entries.length;
  const head = h('header', { class: 'hs-dy-head' },
    h('h2', { id: 'hsDyTitle' }, uiText('Diario')),
    h('div', { class: 'hs-dy-head-tools' },
      n ? btn(uiText('Leggi'), openReader, { id: 'hsDyRead', ui: 'docs', title: uiText('Rileggi le tracce dalla prima, una alla volta') }) : null,
      n ? h('button', { type: 'button', class: 'hs-mini', id: 'hsDyPrint', title: uiText('Stampa o salva in PDF'), 'aria-label': uiText('Stampa o salva in PDF'), html: sicon('print'), onclick: printDiary }) : null,
      h('button', { type: 'button', class: 'hs-mini', id: 'hsDyClose', title: uiText('Chiudi il diario'), 'aria-label': uiText('Chiudi il diario'), html: sicon('close'), onclick: () => closeDiary() })),
    h('p', {}, uiText('Lascia una traccia di questo momento.')));
  el.setAttribute('aria-busy', String(!arrived && !unread()));
  if (!arrived) { // il documento è cambiato, il suo diario sta arrivando (o non si legge): di quello di prima non resta nulla
    const writing = el.contains(document.activeElement);
    el.replaceChildren(head, h('div', { class: 'hs-dy-body' }, unread() ? unreadBox() : h('p', { class: 'hs-dy-empty hs-dy-wait', role: 'status' }, uiText('Apro il diario di questo documento…'))));
    if (writing) el.focus({ preventScroll: true }); // chi stava scrivendo qui: le lettere seguenti non devono finire nel foglio, né valere come scorciatoie
    return;
  }
  const scroll = el.scrollTop, active = document.activeElement;
  if (!focus && active && el.contains(active)) focus = active.dataset.fk || null;
  // Aperto mentre il progetto arrivava: il cursore va dove si scrive, se intanto la persona non si è messa a fare altro.
  if (!focus && D.early === core.docs.currentId && (!active || active === document.body || active === b || el.contains(active))) focus = landing();
  D.early = null;
  const caret = active && active.dataset.fk === focus && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
  if (!n) ensureDraft();
  const d = currentDraft(), gone = D.removed && D.removed.docId === S.docId;
  el.replaceChildren(head,
    h('div', { class: 'hs-dy-body' },
      h('p', { class: 'hs-dy-msg ' + ((D.message && D.message.kind) || ''), id: 'hsDyMsg', role: D.message && D.message.kind === 'error' ? 'alert' : 'status' }, D.message ? D.message.text : ''),
      notSaid(stillUnsaved(d)) ? h('p', { class: 'hs-dy-msg error', id: 'hsDyUnsaved' }, stillUnsaved(d)) : null,
      d && guided() && !d.editing ? modeRow(d) : null,
      d ? composer(d) : btn(uiText('Scrivi una nuova traccia'), () => { ensureDraft(); D.message = null; render('text'); }, { cls: 'btn btn-primary hs-dy-primary hs-dy-new', id: 'hsDyNew', fk: 'new', ui: 'plus' }),
      gone ? h('p', { class: 'hs-dy-undo', role: 'status' }, uiText('Traccia eliminata. '), btn(uiText('Annulla'), restoreEntry, { cls: 'hsw-linklike', id: 'hsDyUndo', fk: 'undo' })) : null,
      n ? h('ol', { class: 'hs-dy-list', 'aria-label': uiText`${entriesLabel(n)}, dalla più recente` }, ...entries.map((e, i) => entryCard(e, i === 0))) : h('p', { class: 'hs-dy-empty' }, uiText('Il diario è ancora vuoto: la prima traccia apparirà qui sotto.')),
      h('p', { class: 'hs-hint hs-dy-foot' }, uiText('Il diario resta in questo browser, con il documento. Non entra nel testo né nell’audio; quando esporti il progetto puoi scegliere se includerlo.'))));
  el.scrollTop = D.top ? 0 : scroll;
  D.top = false;
  if (focus) {
    // «text» è il posto in cui si scrive: il foglio, oppure il primo passo della scheda.
    const t = el.querySelector(`[data-fk="${CSS.escape(focus)}"]`) || (focus === 'text' && el.querySelector('.hs-dy-step :is(textarea, button)'));
    if (t) {
      t.focus({ preventScroll: true });
      if (caret) try { t.setSelectionRange(...caret); } catch (e) { /* controllo senza testo */ }
      if (!caret) t.scrollIntoView({ block: 'nearest' });
    }
  }
  D.fresh = null;
  paintPlayer();
}
/**
 * Aggiornamento chiesto dagli ambienti, anche a ogni parola scritta nel foglio: si ridisegna solo
 * se è cambiato qualcosa che il cassetto mostra, per non interrompere un ascolto o un clic.
 */
let shown = '';
export function refreshDiary() {
  const p = S.project;
  // Il progetto di un altro documento, o lo stesso riletto, arriva sempre dopo un'attesa: allora si ridisegna comunque.
  const now = JSON.stringify([D.open, !!S.recorder, unread()].concat(ready() ? [S.docId, S.view, S.asideTab, S.noteFocus, S.selected, S.resolved.brani.length, p.selectedTakes, p.takes.map(t => [t.id, t.name]), p.diary.map(e => [e.id, e.modifiedAt, (e.later || []).length])] : []));
  if (now === shown) { refreshTools(); return; }
  shown = now;
  render();
}
/** In Scrittura la selezione cambia mentre il diario è aperto: si aggiornano solo gli strumenti. */
function refreshTools() {
  const d = currentDraft(), quietly = (el, next) => { if (el && !el.contains(document.activeElement)) el.replaceWith(next()); };
  if (!d || D.rec) return;
  quietly($('#hsDyTools'), () => toolRow(d, $('#hsDyFile')));
  quietly($('#hsDyFrom'), () => fromRow(d));
}

/** Aprendo il diario il cursore va nel foglio, o sul pulsante che ne apre uno nuovo. */
const landing = () => (currentDraft() || !list().length ? 'text' : 'new');
/** Apre il diario; con un soggetto, la bozza lo porta con sé (e nulla si salva da solo). */
export function openDiary(kind = null, id = null) {
  if (S.recorder) return;
  D.open = true;
  // Il cassetto si apre e aspetta il progetto. Senza il soggetto: la vista può mostrare ancora il documento di prima.
  if (!ready()) { D.early = core.docs.currentId; render(); return; }
  // La traccia di prima si sta ancora salvando (aspetta una foto): questo soggetto apre quella dopo. Se non si salva, resta lei.
  const before = kind && currentDraft();
  if (before && before.saving) { before.saved.then(() => { if (ready() && S.docId === before.docId && currentDraft() !== before) openDiary(kind, id); }); render(); return; }
  let at = null;
  if (kind) {
    D.message = null;
    let d = ensureDraft();
    if (guided()) {
      // Chi accetta una domanda trova la sua scheda: un foglio mai toccato le lascia il posto.
      if (d.editing && !isDirty(d)) { dropDraft(d); d = ensureDraft(); }
      setFree(d, false);
      if (!isDirty(d)) d.attachments = [];
    }
    D.top = true;
    const a = attach(d, kind, id);
    if (a && asks(d)) at = fieldKey(a, sheetOf(a).steps[0].key);
  }
  render(at || landing());
}
export function closeDiary({ focusBack = true } = {}) {
  if (D.rec) stopVoice();
  D.open = false; D.early = null;
  render();
  const b = $('#hsDiaryBtn'); if (focusBack && b) b.focus();
}

/** Accanto a ciò che si ha davanti: «Annota nel diario» apre il foglio; a domande accese si apre la scheda, e lo si dice. */
export function diaryLink(kind, id = null) {
  if (asking(kind, id)) return null;
  const b = h('button', { type: 'button', class: 'hsw-linklike hs-dy-link', 'data-diary': kind, onmousedown: e => e.preventDefault(), onclick: () => openDiary(kind, id), html: JOURNAL + '<span></span>',
    title: guided() ? uiText('Apre una scheda a passi su ciò che hai davanti') : uiText('Apre il diario con una copia di ciò che hai davanti') });
  b.querySelector('span').textContent = !guided() ? uiText('Annota nel diario') : kind === 'take' && M.takesOf(S.project, id).length > 1 ? uiText('Confronta due letture') : uiText('Domande per il diario');
  return b;
}

// ------------------------------------------------------------------ lettura
/** Una traccia alla volta, dalla prima: per rileggersi o per raccontare il lavoro alla classe. */
function openReader() {
  const entries = chronological();
  if (!entries.length) return;
  quiet();
  let i = 0;
  const back = document.activeElement;
  const close = () => { quiet(); dlg.remove(); if (back && back.isConnected) back.focus(); else { const b = $('#hsDyRead'); if (b) b.focus(); } };
  const page = h('div', { class: 'modal-body hs-dy-page', tabindex: '-1', 'aria-live': 'polite' });
  const count = h('span', { class: 'hs-dy-count' });
  const go = k => { i = Math.max(0, Math.min(entries.length - 1, k)); show(); };
  const nav = (label, to, sym) => h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': label, title: label, onclick: () => go(to()) }, sym);
  const prev = nav(uiText('Traccia precedente'), () => i - 1, '←'), next = nav(uiText('Traccia successiva'), () => i + 1, '→');
  const first = nav(uiText('Prima traccia'), () => 0, '⇤'), last = nav(uiText('Ultima traccia'), () => entries.length - 1, '⇥');
  function show() {
    quiet();
    const e = entries[i];
    page.replaceChildren(h('p', { class: 'hs-dy-date' }, when(e.createdAt)), h('h4', {}, authorsOf(e) || uiText('Senza nome')), ...entryBody(e));
    page.scrollTop = 0;
    count.textContent = uiText`${i + 1} di ${entries.length}`;
    first.disabled = prev.disabled = i === 0;
    last.disabled = next.disabled = i === entries.length - 1;
  }
  const dlg = h('div', { class: 'modal open hs-dy-reader', id: 'hsDiaryReader', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsDyReaderT' },
    h('div', { class: 'modal-backdrop', onclick: close }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsDyReaderT' }, uiText`Diario di «${core.docs.current.title || uiText('Senza titolo')}»`), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: close }, '✕')),
      page, h('div', { class: 'modal-footer hs-dy-nav' }, first, prev, count, next, last)));
  dlg.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target.closest('audio')) return;
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: entries.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); go(to); }
  });
  document.getElementById('app').append(dlg);
  show();
  page.focus(); // subito: una freccia premuta appena aperta la lettura deve già valere
}

// ------------------------------------------------------------------ stampa
async function printDiary() {
  const entries = chronological();
  if (!entries.length) return;
  const title = core.docs.current.title || uiText('Senza titolo');
  const out = h('div', {});
  for (const e of entries) {
    const art = h('article', {}, h('p', { class: 'hs-dy-date' }, when(e.createdAt)), authorsOf(e) ? h('h2', {}, authorsOf(e)) : null, e.text ? h('p', { class: 'hs-dy-text' }, e.text) : null, ...(e.attachments || []).map(a => attachmentView(a, { print: true })));
    const src = e.image && await fileUrl(e.image.id).catch(() => null);
    if (src) art.append(h('img', { src, alt: '' }));
    if (e.audio) art.append(h('p', { class: 'hs-dy-fact' }, uiText`Nota a voce di ${clock(e.audio.duration)}: si ascolta aprendo il progetto.`));
    for (const l of e.later || []) art.append(h('div', { class: 'hs-dy-later' }, h('p', { class: 'hs-dy-date' }, uiText`Ripensamento · ${when(l.createdAt)}`), h('p', { class: 'hs-dy-text' }, l.text)));
    out.append(art);
  }
  const old = $('#hsDiaryPrint'); if (old) old.remove();
  const frame = h('iframe', { id: 'hsDiaryPrint', title: uiText('Diario da stampare'), 'aria-hidden': 'true', style: 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0' });
  const t = h('span', {}, title).innerHTML; // titolo come testo
  frame.srcdoc = `<!doctype html><html lang="${HSW.config.lang}"><head><meta charset="utf-8"><title>${uiText('Diario')} — ${t}</title><style>
    body{font:11pt/1.5 system-ui,sans-serif;color:#142F38;margin:16mm}
    h1{font-size:20pt;line-height:1.1;color:#9C1F57;margin:0 0 8mm}
    article{break-inside:avoid;margin:0 0 8mm;padding:0 0 0 5mm;border-left:1.5pt solid #F1C4D6}
    h2{font-size:11pt;margin:0 0 2mm}p{margin:0 0 2mm}
    .hs-dy-date{font-size:8.5pt;color:#48636D;margin:0}
    .hs-dy-text{white-space:pre-wrap;font:12pt/1.55 Georgia,serif}
    .hs-dy-att{margin:2mm 0 3mm;padding:2.5mm 3mm;border:.5pt solid #C9D6DC;border-radius:2mm;font-size:9.5pt}
    .hs-dy-att blockquote{margin:0;font-family:Georgia,serif;font-style:italic;white-space:pre-wrap}
    .hs-dy-att-head b{margin-right:2mm}.hs-dy-fact span{color:#48636D}
    .hs-dy-q{margin:2mm 0 0;font-weight:700;color:#9C1F57}
    .hs-dy-take-name{margin:0;font-size:9pt}.hs-dy-take-name em{margin-left:2mm;color:#9C1F57;font-style:normal}
    .hs-dy-wave{color:#1E6078}.hs-dy-wave svg{display:block;width:100%;height:9mm}
    .hs-dy-story{display:flex;gap:1mm;margin:0 0 2mm}.hs-dy-story span{border:.5pt solid #1E6078;border-radius:1mm;text-align:center;font-weight:700}
    .hs-dy-story .todo{border-style:dashed;color:#48636D}
    .hs-dy-later{margin:2mm 0 0 4mm;padding-left:3mm;border-left:1pt dashed #9C1F57}
    img{max-width:100%;max-height:110mm;border-radius:2mm}
  </style></head><body><h1>${uiText('Diario')} — ${t}</h1>${out.innerHTML}</body></html>`;
  frame.addEventListener('load', () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { core.notify('error', uiText('Stampa non disponibile: ') + e.message); } }, { once: true });
  document.body.append(frame);
}

// ------------------------------------------------------------------ avvio
// Quaderno con il cuore: l'icona del diario di Scholasticad (Schola Fabra).
const JOURNAL = '<svg class="hsw-icon hs-dy-icon" viewBox="0 0 18.63 19.3" aria-hidden="true" fill="currentColor"><path d="M16.26,0c.82.15,1.47.8,1.47,1.66v6.52h.35c.31,0,.56.25.56.56v3.02c0,.34-.28.57-.6.57h-.31v5.31c-.03.89-.68,1.56-1.55,1.66H2.43c-.88-.12-1.52-.82-1.52-1.69v-1.35h-.34C.24,16.25,0,15.98,0,15.67c0-.29.25-.55.56-.55h.34v-1.89h-.38c-.32-.02-.54-.3-.52-.58s.25-.55.56-.55h.34v-1.89h-.3c-.33,0-.59-.23-.6-.55s.23-.58.56-.58h.34v-1.89l-.42-.02c-.32,0-.52-.32-.49-.61s.25-.51.56-.52h.34v-1.89h-.34c-.32,0-.57-.27-.56-.58,0-.29.25-.55.56-.55h.34v-1.4C.9.79,1.56.15,2.38,0h13.88ZM2.03,10.23v1.88h.38c.32.02.54.3.52.58s-.25.55-.56.55h-.34v1.89h.3c.33,0,.59.23.6.55s-.23.58-.56.58h-.34v1.32c0,.35.26.61.6.61h1.29V1.14h-1.35c-.32,0-.54.3-.53.6v1.32h.3c.33,0,.59.24.6.55s-.23.58-.56.58h-.34v1.89h.34c.33,0,.57.28.56.58,0,.29-.25.55-.56.55h-.34v1.89h.38c.32.02.54.3.52.58,0,.3-.25.54-.56.55h-.34ZM15.36,12.33c-1.19,0-2.09-.95-2.09-2.09s.92-2.05,2.07-2.05h1.25V1.69c-.02-.32-.24-.57-.57-.57H5.06v17.05h10.93c.35,0,.59-.22.61-.57v-5.28h-1.23ZM17.5,11.2v-1.89h-2.15c-.54,0-.95.44-.94.96s.41.92.94.92h2.15Z"/><path d="M13.78,5.95c-.58,1.08-1.49,1.86-2.57,2.39-.28.14-.48.14-.76,0-1.09-.52-1.99-1.31-2.56-2.37-.22-.4-.36-.82-.33-1.29.05-.77.46-1.39,1.15-1.74.71-.32,1.52-.22,2.11.25.65-.48,1.47-.59,2.2-.22.65.33,1.1,1.03,1.09,1.82,0,.42-.12.78-.33,1.16ZM11.63,4.02c-.15.1-.28.22-.4.33-.23.21-.55.22-.78.02-.14-.12-.28-.25-.43-.35-.32-.22-.75-.16-1.03.08-.26.22-.4.62-.25.99.38.95,1.16,1.71,2.09,2.15.93-.45,1.7-1.19,2.09-2.13.15-.37.03-.78-.25-1.02s-.71-.3-1.04-.07h0Z"/><path d="M13.56,14.45h-5.45c-.32,0-.55-.26-.57-.55,0-.31.23-.58.57-.58h5.43c.32,0,.55.25.57.55,0,.28-.2.58-.55.58h0Z"/><path d="M13.56,16.85h-5.45c-.32,0-.55-.26-.57-.55,0-.31.23-.58.57-.58h5.43c.32,0,.55.25.57.55,0,.28-.2.58-.55.58h0Z"/></svg>';

/** Impostazioni → Diario: l'unico posto in cui le domande si vedono quando sono spente. */
function settingsSection() {
  const goal = $('#goalInput'), near = goal && goal.closest('.settings-section');
  if (!near) return;
  const box = h('input', { type: 'checkbox', id: 'hsDiaryAsk', role: 'switch', 'aria-describedby': 'hsDiaryAskHint', onchange: () => setGuided(box.checked) });
  box.checked = guided();
  near.after(h('div', { class: 'settings-section', id: 'hsDiarySettings' }, h('h4', {}, uiText('Diario')),
    h('div', { class: 'setting-row' }, h('label', { for: 'hsDiaryAsk' }, uiText('Schede con domande')), h('label', { class: 'switch' }, box, h('span', { class: 'switch-slider' })),
      h('p', { class: 'hs-hint', id: 'hsDiaryAskHint' }, uiText('Il diario propone una scheda a passi quando verifichi un appunto, confronti due letture o completi le voci. Il foglio libero resta sempre a disposizione.')))));
  document.addEventListener('hsw:settingsreset', () => { box.checked = false; setGuided(false); });
}
export function buildDiary() {
  const b = h('button', { type: 'button', class: 'icon-btn hs-diary-btn', id: 'hsDiaryBtn', 'aria-label': uiText('Diario'), 'aria-controls': 'hsDiary', 'aria-expanded': 'false', html: JOURNAL, onclick: () => (D.open ? closeDiary() : openDiary()) });
  const at = $('#hswOpenBtn');
  if (at) at.before(b);
  const el = h('aside', { class: 'hs-diary', id: 'hsDiary', tabindex: '-1', 'aria-labelledby': 'hsDyTitle', hidden: true });
  el.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeDiary(); return; }
    // Annulla, fuori dai campi: riguarda il diario (la traccia appena eliminata), non il testo del foglio.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.matches('input, textarea')) { e.preventDefault(); e.stopPropagation(); restoreEntry(); }
  });
  $('.main-content').append(el);
  settingsSection();
  let timer = null;
  document.addEventListener('selectionchange', () => { if (!D.open || S.view !== 'scrittura') return; clearTimeout(timer); timer = setTimeout(refreshTools, 200); });
  // Documenti eliminati: con il documento se ne vanno anche la bozza e le immagini in memoria.
  document.addEventListener('hsw:docdeleted', e => { const d = D.drafts.get(e.detail.id); if (d) dropDraft(d); if (D.removed?.docId === e.detail.id) D.removed = null; for (const [k, l] of D.later) if (l.docId === e.detail.id) D.later.delete(k); if (prefs().no[e.detail.id]) setPrefs(p => { delete p.no[e.detail.id]; }); syncDirty(); });
  document.addEventListener('hsw:alldeleted', () => { for (const d of [...D.drafts.values()]) dropDraft(d); D.removed = null; D.later.clear(); if (Object.keys(prefs().no).length) setPrefs(p => { p.no = {}; }); syncDirty(); });
}
/** Si lascia un documento: gli ascolti e gli indirizzi locali erano suoi (le bozze restano). */
export function leaveDiaryDoc() {
  quiet();
  if (D.rec) stopVoice();
  const r = $('#hsDiaryReader'); if (r) r.remove();
  for (const u of D.urls.values()) URL.revokeObjectURL(u);
  D.urls.clear();
  if (!D.removed?.asked) D.removed = null;
  D.message = null; D.fresh = null;
}
