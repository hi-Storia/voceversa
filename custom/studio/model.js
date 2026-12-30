import { uiText } from './i18n.js';
// Hi-Storia Studio — modello di progetto.
//
// Funzioni pure (nessun accesso a storage, audio o interfaccia):
//   - brani:        porzioni delimitate del testo, ciascuna con un inizio e
//                   una fine propri (intervalli nel testo lineare, vedi
//                   anchors.js); fra un brano e l'altro può esserci testo libero;
//   - progetto:     metadati separati dal testo (intervalli, indicazioni, take,
//                   mix), collegati ai brani tramite identificativo;
//   - composizione: dalla partitura e dalle take a una sequenza temporale.
//
// Il documento autoriale resta HTML del Writer e NON contiene tracce di
// Studio: gli intervalli dei brani stanno nel progetto (project.anchors).
// Fino al formato 2 l'inizio di un brano era un attributo sul primo blocco
// (data-hs-brano) e la fine era dedotta dal brano successivo: quei documenti
// vengono convertiti all'apertura (legacyResolveBrani), senza toccare l'HTML.

// 1: prima iterazione. 2: modifiche di montaggio (edits), clip libere,
//    volume generale, mute/solo, nomi delle take. I progetti 1 si aprono
//    senza conversioni: i campi nuovi assumono i valori predefiniti.
// 3: brani delimitati. project.anchors[id] = { s, e, v, q } (posizioni nel
//    testo lineare, versione, citazione); project.anchorText = { fp } impronta
//    del testo a cui si riferiscono. I progetti 1 e 2 vengono convertiti
//    all'apertura del documento ricostruendo l'estensione con le regole di
//    allora (dal marcatore d'inizio fino al brano successivo).
// 4: indicazioni ancorate al testo. Nello stesso project.anchors, con un
//    campo kind: 'point' (effetto in un punto, pausa e respiro) o 'span'
//    (interpretazione di una parte del testo, enfasi); i brani non hanno kind.
//    Nuovi tipi: «respiro» (pausa eseguita da chi legge: nessun silenzio
//    aggiunto) e campi facoltativi (position 'punto', relation, scope, level).
//    La sincronizzazione di un effetto in un punto sta nelle modifiche di
//    montaggio: edits['c-<id>'].sync = { take, t } (secondi nella take).
//    Nulla dei progetti precedenti cambia significato: le pause «pausa»
//    restano intervalli di montaggio, wait/offset/gain restano validi,
//    l'intervallo fra i brani resta quello salvato (0,6 s se mancava).
//    L'intervallo iniziale dei progetti nuovi è 1 s.
//    Eliminazioni in sospeso (stesso formato 4, campo aggiunto):
//    project.pendingAudioDelete = [id di file audio], da cancellare quando non
//    si può più annullare (vedi store.js). Non entra nei file .vove.
//    Appunti (stesso formato 4, campo aggiunto): project.notes = [{ id,
//    question, status, answer, source, reminder, created, modified,
//    anchorLost? }] e, per ciascuno, project.anchors[id] con kind 'note'.
//    Gli appunti appartengono al documento, non ai brani: esistono anche
//    senza Partitura. Una versione precedente che apre il progetto li ignora
//    e li conserva (i campi sconosciuti restano), perciò il formato non cambia.
//    Una take nata rifacendo una frase di un'altra (stesso formato 4, campi aggiunti): take.redone = [{ from, at, was, now, sentences }]
//    (vedi between) e, nelle modifiche di montaggio, env.take (vedi followTake). Una versione precedente li ignora: la take è un file intero.
//    Diario (stesso formato 4, campo aggiunto): project.diary (vedi diary.js).
//    Le versioni che ignorano manifest.diary conservano solo i testi;
//    se riesporta il progetto, però, immagini e note a voce non viaggiano.
export const FORMAT_VERSION = 4;
export const TRACKS = ['voce', 'effetti', 'ambienti'];
export const MARK = 'data-hs-brano';

/**
 * Indicazioni, in due famiglie: regia sonora (effetto, ambiente) e
 * interpretazione della voce (interpretazione, pausa e respiro). «pausa» è il
 * tipo dei progetti precedenti: un intervallo di montaggio prima o dopo un
 * brano; resta valido e modificabile ma non si crea più dalla Partitura.
 */
export const CUE_FAMILIES = { suono: uiText('Regia sonora'), voce: uiText('Interpretazione della voce') };
export const CUE_TYPES = {
  effetto: { label: uiText('Effetto'), family: 'suono', sound: true, positions: ['inizio', 'punto', 'fine'] },
  ambiente: { label: uiText('Ambiente'), family: 'suono', sound: true, positions: ['inizio'] },
  interpretazione: { label: uiText('Interpretazione'), family: 'voce', sound: false, positions: [] },
  respiro: { label: uiText('Pausa e respiro'), family: 'voce', sound: false, positions: ['punto'] },
  pausa: { label: uiText('Pausa nel montaggio'), family: 'montaggio', legacy: true, sound: false, positions: ['prima', 'dopo'] }
};
/** Pause eseguite da chi legge (copione): segno e nome. */
export const BREATH = { breve: { label: uiText('Respiro o pausa breve'), mark: '/' }, espressiva: { label: uiText('Pausa espressiva'), mark: '//' } };
/** A che cosa si riferisce un'indicazione interpretativa. */
export const INTERP_SCOPE = { brano: uiText('Tutto il brano'), testo: uiText('Una parte del testo'), enfasi: uiText('Enfasi su una parola o espressione') };
/** Tipo di ancoraggio nel testo richiesto da un'indicazione (null: riferita al brano). */
export function cueAnchorKind(c) {
  if (!c) return null;
  if (c.type === 'effetto' && c.position === 'punto') return 'point';
  if (c.type === 'respiro') return 'point';
  if (c.type === 'interpretazione' && (c.scope === 'testo' || c.scope === 'enfasi')) return 'span';
  return null;
}
/**
 * Relazione fra un effetto e la voce: quella scelta o, nei progetti
 * precedenti, dedotta da «la voce attende» (che valeva solo all'inizio).
 */
export const cueRelation = c => c.relation || (c.wait && c.position !== 'fine' ? 'spazio' : 'accompagna');

/**
 * Postproduzione (iterazione 3): impostazioni del progetto, tutte opzionali e
 * disattivate all'inizio. Nessun trattamento modifica le registrazioni: sono
 * regole applicate da scheduleTimeline sia all'ascolto sia all'esportazione.
 */
export const DEFAULT_POST = {
  levelVoices: false, voiceTarget: -20,   // uniformare il volume percepito delle take (LUFS)
  highpass: false, highpassHz: 80,        // togliere i rumori bassi della voce
  compress: 0,                            // ammorbidire i picchi della voce: 0 no, 1 leggera, 2 media
  duck: false, duckDb: 8,                 // abbassare gli ambienti mentre si parla
  normalize: false, target: -18, ceiling: -1, // volume finale (LUFS) e picco reale massimo (dBTP)
  normCache: null                         // ultima misura del mix (vale solo per la composizione misurata)
};
export const LEVEL_LIMIT_DB = 12;

// gap: intervallo fra registrazioni consecutive. 1 s per i progetti nuovi; i
// progetti precedenti conservano il loro (0,6 s era il valore iniziale).
export const LEGACY_GAP = 0.6;
export const DEFAULT_MIX = { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 1, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} };
// Velocità di lettura usata per stimare i brani non ancora registrati.
export const WORDS_PER_SECOND = 2.4;

export const uid = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const normText = s => String(s || '').replace(/[\s ]+/g, ' ').trim();

/** Impronta breve e stabile di un testo (FNV-1a 32 bit). */
export function hashText(s) {
  let h = 0x811c9dc5;
  for (const c of normText(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

export function emptyProject(docId) {
  const now = Date.now();
  return { format: FORMAT_VERSION, docId, created: now, modified: now, brani: {}, anchors: {}, anchorText: null, cues: [], notes: [], diary: [], takes: [], selectedTakes: {}, edits: {}, freeClips: [], mix: { ...DEFAULT_MIX, mute: {}, solo: {} }, post: { ...DEFAULT_POST } };
}

/**
 * Progetto senza contenuti di Studio (nessun brano, indicazione, take,
 * modifica o impostazione diversa da quella iniziale). Un documento usato
 * solo per scrivere ha un progetto così, che non viene salvato.
 */
export function isBlankProject(p) {
  const e = emptyProject(p.docId);
  return !(p.cues || []).length && !(p.notes || []).length && !(p.diary || []).length && !(p.takes || []).length && !Object.keys(p.edits || {}).length && !(p.freeClips || []).length &&
    !Object.keys(p.brani || {}).length && !Object.keys(p.anchors || {}).length && !Object.keys(p.selectedTakes || {}).length &&
    JSON.stringify(p.mix) === JSON.stringify(e.mix) && JSON.stringify(p.post) === JSON.stringify(e.post);
}

/** Il progetto viene da una versione con i marcatori d'inizio nell'HTML (formati 1 e 2)? */
export const isLegacyProject = p => !!p && (+p.format || 1) < 3;

/**
 * Completa un progetto letto da archivio o da una versione precedente.
 * La conversione degli intervalli (formati 1 e 2) richiede il documento e
 * avviene all'apertura (studio.js): qui si completano solo i campi.
 */
export function upgradeProject(p) {
  if (!p || typeof p !== 'object') throw new Error(uiText('progetto non valido'));
  if (p.format > FORMAT_VERSION) throw new Error(uiText`il progetto usa un formato più recente (${p.format})`);
  // L'intervallo fra i brani di un progetto precedente resta quello con cui è stato composto.
  const legacyMix = (+p.format || 1) < 4 ? { gap: LEGACY_GAP } : {};
  return {
    // Il formato originale resta finché la conversione all'apertura non è fatta.
    ...emptyProject(p.docId), ...p, format: Math.min(+p.format || 1, FORMAT_VERSION),
    brani: p.brani || {}, anchors: p.anchors || {}, anchorText: p.anchorText || null, cues: p.cues || [], takes: p.takes || [], selectedTakes: p.selectedTakes || {},
    notes: Array.isArray(p.notes) ? p.notes : [], diary: Array.isArray(p.diary) ? p.diary : [],
    edits: p.edits || {}, freeClips: p.freeClips || [], post: { ...DEFAULT_POST, ...(p.post || {}) },
    mix: { ...DEFAULT_MIX, ...legacyMix, ...(p.mix || {}), mute: { ...((p.mix && p.mix.mute) || {}) }, solo: { ...((p.mix && p.mix.solo) || {}) } }
  };
}

// ------------------------------------------------------------------ appunti
/**
 * Stato di un appunto, scelto da chi scrive (mai dedotto dai campi compilati).
 * Il simbolo serve a non affidarsi al solo colore.
 */
export const NOTE_STATUS = {
  nota: { label: uiText('Appunto'), mark: '•' },
  verificare: { label: uiText('Da verificare'), mark: '?' },
  verificato: { label: uiText('Verificato'), mark: '✓' }
};
export const noteStatus = n => NOTE_STATUS[n && n.status] ? n.status : 'nota';
/**
 * Appunti con un riferimento valido nel testo, nell'ordine del testo:
 * [{ note, s, e }]. Un riferimento rimasto senza parole (testo cancellato)
 * non vale: l'appunto resta, da riposizionare.
 */
export function placedNotes(project, text) {
  const n = text.length, out = [];
  for (const note of project.notes || []) {
    const a = project.anchors && project.anchors[note.id];
    if (!a || a.kind !== 'note') continue;
    const s = Math.max(0, Math.min(n, +a.s)), e = Math.max(s, Math.min(n, +a.e));
    if (e <= s || !/[\p{L}\p{N}]/u.test(text.slice(s, e))) continue;
    out.push({ note, s, e });
  }
  return out.sort((x, y) => x.s - y.s || x.e - y.e);
}
/** Appunti il cui testo tocca un intervallo (un brano): anche quelli che proseguono in un altro brano. */
export const notesOver = (placed, s, e) => placed.filter(p => p.s < e && s < p.e);

const INLINE = new Set(['#text', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'STRIKE', 'DEL', 'A', 'SPAN', 'BR', 'CODE', 'SUB', 'SUP', 'IMG', 'FONT']);

/**
 * Blocchi di primo livello del documento. Le sequenze di nodi inline lasciate
 * dall'editor direttamente nella radice (es. la prima riga digitata) formano
 * un blocco "implicito" senza elemento.
 */
export function topBlocks(root) {
  const blocks = [];
  let run = null;
  for (const n of root.childNodes) {
    if (n.nodeType === 8) continue;
    const name = n.nodeType === 3 ? '#text' : n.nodeName;
    if (INLINE.has(name)) {
      if (!run) { run = { el: null, nodes: [], text: '' }; blocks.push(run); }
      run.nodes.push(n);
      run.text += n.nodeType === 3 ? n.data : (name === 'BR' ? '\n' : n.textContent);
    } else if (n.nodeType === 1) {
      run = null;
      blocks.push({ el: n, nodes: [n], text: n.innerText !== undefined && n.isConnected ? n.innerText : n.textContent });
    }
  }
  return blocks.filter(b => b.el || normText(b.text));
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const branoLetter = i => (i < 26 ? LETTERS[i] : LETTERS[Math.floor(i / 26) - 1] + LETTERS[i % 26]);

/** Restringe un intervallo escludendo gli spazi (e gli a capo) ai due estremi. */
export function trimRange(text, s, e) {
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { s, e };
}
const linesText = raw => raw.split('\n').map(normText).filter(Boolean).join('\n');

/**
 * Brani del documento dagli intervalli del progetto.
 * text: testo lineare del documento; anchors: project.anchors.
 * Ogni brano: { id, index, letter, s, e, text, head, hash, words, empty }.
 * free: le porzioni di testo libero (fuori da ogni brano), con il loro testo.
 * Il testo di un brano è quello delle sue righe, ripulito: l'impronta (hash)
 * è la stessa calcolata dal modello precedente sullo stesso testo, così le
 * registrazioni restano «aggiornate».
 */
export function braniFromAnchors(text, anchors) {
  const n = text.length;
  const list = Object.entries(anchors || {})
    // Gli ancoraggi con kind appartengono alle indicazioni, non ai brani.
    .filter(([, a]) => a && !a.kind && Number.isFinite(+a.s) && Number.isFinite(+a.e))
    .map(([id, a]) => { const s = Math.max(0, Math.min(n, +a.s)); return { id, s, e: Math.max(s, Math.min(n, +a.e)) }; })
    .sort((x, y) => x.s - y.s || x.e - y.e || (x.id < y.id ? -1 : 1));
  const brani = list.map((a, k) => {
    const raw = text.slice(a.s, a.e), t = linesText(raw);
    return { id: a.id, index: k, letter: branoLetter(k), s: a.s, e: a.e, text: t, head: normText(raw).slice(0, 60), hash: hashText(t), words: t ? t.split(/\s+/).length : 0, empty: !t };
  });
  const free = [];
  let at = 0;
  const gap = (from, to) => {
    if (to <= from) return;
    const r = trimRange(text, from, to);
    if (r.e > r.s) free.push({ s: r.s, e: r.e, text: linesText(text.slice(r.s, r.e)) });
  };
  for (const b of brani) { gap(at, b.s); at = Math.max(at, b.e); }
  gap(at, n);
  const words = free.reduce((w, f) => w + f.text.split(/\s+/).filter(Boolean).length, 0);
  return { brani, free, freeWords: words };
}

/** Brani che si sovrappongono a un intervallo (esclusi quelli in `except`). */
export function overlapping(brani, s, e, except = null) {
  return brani.filter(b => b.id !== except && (b.e > b.s ? b.s < e && s < b.e : s < b.s && b.s < e));
}

/**
 * Inizi di frase in un intervallo (dopo «.», «!», «?», «…» e gli spazi, e
 * all'inizio di ogni riga): punti di divisione SUGGERITI, mai imposti.
 */
export function sentenceStarts(text, s, e) {
  const out = new Set();
  const re = /[.!?…][»"”’)\]]*\s+/g;
  const chunk = text.slice(s, e);
  let m;
  while ((m = re.exec(chunk))) out.add(s + m.index + m[0].length);
  for (let i = text.indexOf('\n', s); i >= 0 && i < e; i = text.indexOf('\n', i + 1)) {
    let p = i + 1;
    while (p < e && /\s/.test(text[p])) p++;
    out.add(p);
  }
  return [...out].filter(p => p > s && p < e).sort((a, b) => a - b);
}

const hasWord = t => /[\p{L}\p{N}]/u.test(t);
/**
 * Divisione di un brano esattamente nel punto «at» (nessuno spostamento al
 * confine di frase): le due parti senza spazi ai bordi; lineBreak se fra le
 * due c'è già un a capo. Null se una parte resterebbe senza parole.
 */
export function splitParts(text, b, at) {
  if (at == null || at <= b.s || at >= b.e) return null;
  const left = trimRange(text, b.s, at), right = trimRange(text, at, b.e);
  if (left.e <= left.s || right.e <= right.s) return null;
  if (!hasWord(text.slice(left.s, left.e)) || !hasWord(text.slice(right.s, right.e))) return null;
  return { at, left, right, lineBreak: text.slice(left.e, right.s).includes('\n') };
}

/**
 * Brani secondo il modello dei formati 1 e 2 (solo per la conversione).
 * - Un brano inizia al primo blocco che porta un identificativo non ancora
 *   incontrato (l'editor duplica l'attributo quando si va a capo o si divide
 *   un blocco: le copie successive appartengono allo stesso brano).
 * - Se il marcatore di un brano noto è scomparso, lo si ricollega al blocco il
 *   cui testo inizia esattamente come l'ultimo inizio conosciuto (almeno 20
 *   caratteri), se ce n'è uno solo. Serve davvero: in Chromium trasformare un
 *   paragrafo in titolo, sottotitolo o citazione ricrea il blocco senza il
 *   marcatore (verificato con clic e tasti reali).
 * - I brani noti che non si ritrovano sono "scollegati": restano nel progetto.
 */
export function legacyResolveBrani(root, project, { noRelink = null, relink = true } = {}) {
  const blocks = topBlocks(root);
  // Inizio di un brano: la prima occorrenza NON VUOTA del suo identificativo.
  // Andando a capo all'inizio di un paragrafo il browser crea il paragrafo
  // vuoto sopra e vi copia il marcatore: senza questa regola il brano
  // inizierebbe sulla riga vuota (estratto vuoto, accanto al brano precedente).
  // Se tutte le occorrenze sono vuote il brano resta lì ed è segnalato vuoto.
  const occ = new Map(); // id → indici dei blocchi che portano il marcatore
  blocks.forEach((b, i) => {
    const id = b.el && b.el.getAttribute && b.el.getAttribute(MARK);
    if (id) { if (!occ.has(id)) occ.set(id, []); occ.get(id).push(i); }
  });
  const seen = new Map(); // id → indice del blocco d'inizio
  for (const [id, idx] of occ) seen.set(id, idx.find(i => normText(blocks[i].text)) ?? idx[0]);
  const starts = new Set(seen.values());
  const relinked = [];
  for (const [id, info] of Object.entries(project.brani || {})) {
    // Il riaggancio automatico vale solo per riferimenti affidabili: un inizio
    // di almeno 20 caratteri, ritrovato in un solo blocco che non è già
    // l'inizio di un altro brano. Con inizi brevi o ambigui il brano resta
    // scollegato e l'utente decide (nessuna associazione silenziosa).
    // Mai per un brano che l'utente ha appena unito al precedente (annulla/ripeti).
    // Né per un brano tolto dall'utente con i suoi materiali conservati (detached).
    if (!relink || seen.has(id) || !info.head || info.head.length < 20 || info.detached || (noRelink && noRelink.has(id))) continue;
    // Il blocco può essere stato allungato (testo aggiunto) oppure accorciato
    // in fondo; l'inizio deve restare quello noto, per almeno 20 caratteri.
    const fits = t => t.startsWith(info.head) || (t.length >= 20 && info.head.startsWith(t));
    const candidates = blocks.map((b, i) => [b, i]).filter(([b, i]) => !starts.has(i) && fits(normText(b.text)));
    if (candidates.length === 1) {
      const i = candidates[0][1];
      seen.set(id, i); starts.add(i); relinked.push({ id, block: blocks[i] });
    }
  }
  const order = [...seen.entries()].sort((a, b) => a[1] - b[1]);
  const brani = order.map(([id, start], k) => {
    const end = k + 1 < order.length ? order[k + 1][1] : blocks.length;
    const own = blocks.slice(start, end);
    const text = own.map(b => normText(b.text)).filter(Boolean).join('\n');
    return { id, index: k, letter: branoLetter(k), start, blocks: own, text, head: normText(own[0].text).slice(0, 60), hash: hashText(text), words: text ? text.split(/\s+/).length : 0, empty: !text };
  });
  const found = new Set(brani.map(b => b.id));
  const orphans = Object.keys(project.brani || {}).filter(id => !found.has(id));
  const firstStart = order.length ? order[0][1] : blocks.length;
  const outside = blocks.slice(0, firstStart).map(b => normText(b.text)).filter(Boolean).join('\n');
  return { brani, orphans, relinked, outside, blockCount: blocks.length };
}

/** Aggiorna nel progetto le informazioni di riconoscimento dei brani trovati. */
export function rememberBrani(project, resolved) {
  let changed = false;
  for (const b of resolved.brani) {
    const cur = project.brani[b.id] || {};
    if (cur.head !== b.head || cur.lastText !== b.text || cur.lost || cur.detached) {
      // Un brano di nuovo nel testo non è più «perso» né «staccato».
      const { lost, detached, ...rest } = cur;
      project.brani[b.id] = { ...rest, created: cur.created || Date.now(), head: b.head, lastText: b.text };
      changed = true;
    }
  }
  return changed;
}

/**
 * Materiali di un brano: indicazioni, registrazioni, modifiche di montaggio
 * (della voce e delle clip generate dalle sue indicazioni).
 */
export function materialsOf(project, id) {
  const cues = project.cues.filter(c => c.brano === id);
  const takes = project.takes.filter(t => t.brano === id);
  const edits = Object.keys(project.edits || {}).filter(k => k === 'v-' + id || cues.some(c => k === 'c-' + c.id));
  return { cues, takes, edits, total: cues.length + takes.length + edits.length };
}

/**
 * Sposta indicazioni e registrazioni da un brano a un altro. La take scelta
 * del brano di arrivo resta quella; le altre diventano take alternative.
 * Le modifiche di montaggio della voce di partenza non valgono per l'arrivo
 * e vengono tolte. Restituisce ciò che è stato spostato (per annullare).
 */
export function moveMaterials(project, from, to) {
  const chosen = id => (selectedTake(project, id) || {}).id || null;
  const moved = { cues: [], takes: [], selected: chosen(from), kept: chosen(to), voiceEdit: project.edits['v-' + from] || null };
  for (const c of project.cues) if (c.brano === from) { c.brano = to; moved.cues.push(c.id); }
  for (const t of project.takes) if (t.brano === from) { t.brano = to; moved.takes.push(t.id); }
  if (moved.selected && !moved.kept) project.selectedTakes[to] = moved.selected;
  delete project.selectedTakes[from];
  delete project.edits['v-' + from];
  return moved;
}

/**
 * Riporta i materiali spostati da moveMaterials (annulla). Nel frattempo una take può essere stata
 * scelta, registrata o eliminata per sempre: ognuno dei due brani tiene la scelta di adesso, se è una
 * sua take; altrimenti riprende quella che aveva; se non c'è più, vale l'ultima rimasta, come quando
 * si elimina la take scelta (deleteTake in record.js). Mai la scelta di una take che non ha.
 */
export function restoreMaterials(project, from, to, moved) {
  for (const c of project.cues) if (moved.cues.includes(c.id) && c.brano === to) c.brano = from;
  for (const t of project.takes) if (moved.takes.includes(t.id) && t.brano === to) t.brano = from;
  const now = project.selectedTakes[to];
  for (const [brano, had] of [[from, moved.selected], [to, moved.kept]]) {
    const own = takesOf(project, brano);
    const take = own.find(t => t.id === now) || own.find(t => t.id === had) || (had && own[own.length - 1]);
    if (take) project.selectedTakes[brano] = take.id; else delete project.selectedTakes[brano];
  }
  if (moved.voiceEdit) project.edits['v-' + from] = moved.voiceEdit;
}

export const takesOf = (project, branoId) => project.takes.filter(t => t.brano === branoId).sort((a, b) => a.created - b.created);
export function selectedTake(project, branoId) {
  const id = project.selectedTakes[branoId];
  return project.takes.find(t => t.id === id && t.brano === branoId) || null;
}

// ------------------------------------------------------------------ take con una parte rifatta
/**
 * Una take nata rifacendo una parte di un'altra (retake.js) ricorda da quale, e dove: redone = [{ from, at, was, now, sentences }], in
 * secondi dall'inizio della registrazione. Fino a «at» le due sono uguali; ciò che nella prima viene dopo «was» nella nuova viene dopo
 * «now». sentences: quali frasi del brano erano, [prima, ultima], contando da 1; serve solo a dirlo.
 * Dopo il suo passo ci sono quelli della take da cui viene: così la parentela resta anche se una di mezzo si elimina.
 * between: dai tempi di una take a quelli di un'altra con la stessa origine: t → [t, se cade in una parte rifatta]. Null se non sono parenti.
 */
function between(from, to) {
  const line = t => [t.id, ...(t.redone || []).map(r => r.from)], up = line(from), down = line(to), root = up.findIndex(id => down.includes(id));
  if (root < 0 || from.id === to.id) return null;
  const steps = [...(from.redone || []).slice(0, root).map(r => [r.at, r.now, r.was]), ...(to.redone || []).slice(0, down.indexOf(up[root])).reverse().map(r => [r.at, r.was, r.now])];
  return t => steps.reduce(([x, inside], [at, end, then]) => [x <= at ? x : x >= end ? x + then - end : at + (x - at) * (then - at) / (end - at), inside || (x > at && x < end)], [t, false]);
}
/**
 * La take in uso di un brano cambia, da from a to. Se una viene dall'altra, le modifiche di montaggio fatte sulla prima (i tagli della
 * voce, gli effetti sincronizzati, il volume nel tempo) valgono anche per la seconda, con i tempi spostati, e tornando indietro tornano
 * com'erano. Dentro la parte rifatta no: un effetto va sincronizzato di nuovo, a orecchio, e la curva resta segnalata «da rivedere»
 * (env.take dice allora di quale take sono i suoi tempi). Fra take senza parentela non cambia nulla.
 */
export function followTake(project, branoId, from, to) {
  const at = from && to && between(from, to), { edits } = project;
  if (!at) return;
  const near = (x, y) => (Math.abs(x - y) < 1e-4 ? x : +y.toFixed(4)), change = (id, more) => { edits[id] = { ...edits[id], ...more }; };
  const id = 'v-' + branoId, e = edits[id], env = e && e.env, own = 'audio:' + from.audio;
  if (e && e.take === from.id) change(id, { take: to.id, ...(e.trimIn ? { trimIn: near(+e.trimIn, at(+e.trimIn)[0]) } : {}), ...(e.trimOut ? { trimOut: near(+e.trimOut, to.duration - at(from.duration - e.trimOut)[0]) } : {}) });
  if (env && env.points && (env.take ? env.take === from.id : env.src === own)) {
    const { take, ...rest } = env, moved = env.points.map(p => [p, ...at(p.t)]);
    const free = env.src === own && !moved.some(([, , inside]) => inside);
    change(id, { env: { ...rest, points: moved.map(([p, t]) => ({ ...p, t: Math.max(0, +t.toFixed(3)) })), ...(free ? { src: 'audio:' + to.audio } : env.src === 'audio:' + to.audio ? {} : { take: to.id }) } });
  }
  for (const c of project.cues) {
    const s = c.brano === branoId && (edits['c-' + c.id] || {}).sync;
    if (!s || s.take !== from.id) continue;
    const [t, inside] = at(+s.t || 0);
    if (!inside) change('c-' + c.id, { sync: { ...s, take: to.id, t: near(+s.t || 0, t) } });
  }
}

/**
 * Modifiche di montaggio (override) — regole adottate:
 *
 * Ogni clip ha un identificativo persistente: "v-<brano>" per la voce,
 * "c-<indicazione>" per effetti e ambienti, "u-…" per le clip libere.
 * La composizione è sempre GENERATA dalla partitura; le modifiche manuali
 * sono override salvati in project.edits[id] e applicati sopra:
 *   dStart   spostamento relativo: la clip resta legata al suo riferimento
 *            narrativo (inizio/fine del brano) e lo segue se cambia;
 *   absStart posizione autonoma in secondi: la clip è "scollegata" e non
 *            si muove più con il testo;
 *   trimIn / trimOut  secondi tolti all'inizio / alla fine della sorgente
 *            (taglio non distruttivo; trimOut negativo allunga un ambiente
 *            ripetuto); per la voce valgono solo per la take su cui sono
 *            stati fatti (campo take);
 *   gain, fadeIn, fadeOut, muted.
 * Per effetti, ambienti e clip libere le posizioni si riferiscono
 * all'inizio NON tagliato della clip: tagliare a sinistra non sposta l'audio
 * nel tempo. Per la voce invece il taglio iniziale (es. il silenzio prima
 * della lettura) fa partire la lettura all'inizio del brano.
 * Rigenerare la composizione non tocca gli override; "Ripristina" li toglie.
 * Spostare o tagliare la voce sposta i brani successivi (che seguono la fine
 * effettiva della voce), salvo che la voce sia scollegata.
 */
// ------------------------------------------------------------------ volume nel tempo (inviluppo)
/**
 * «Volume nel tempo»: inviluppo del volume di una clip, proprietà del suo UTILIZZO
 * (edits[id].env), mai del materiale. env = { points: [{ t, v }], src }.
 *   t  posizione in secondi sull'ASSE DEL MATERIALE: 0 = inizio del file (o della take)
 *      prima dei tagli; per un ambiente ripetuto l'asse prosegue oltre la fine del file
 *      (non si avvolge), quindi la curva copre l'intervallo intero senza ripetersi a ogni ciclo.
 *      All'istante s della composizione corrisponde u = offset + (s − start).
 *   v  ampiezza relativa 0…1 (100% = nessuna attenuazione aggiuntiva rispetto al volume
 *      della clip; 50% = metà dell'ampiezza, circa −6 dB; 0 = silenzio).
 *   src sorgente per cui la curva è stata disegnata: se cambia (altro campione, altra take)
 *      la curva resta e viene segnalata «da rivedere».
 * Interpolazione lineare fra punti consecutivi; prima del primo punto e dopo l'ultimo vale
 * il valore del punto estremo. I punti fuori dalla porzione usata (dopo un taglio) restano
 * e contano per il valore al nuovo bordo, che è quello della curva in quel punto.
 */
export const ENV_MIN_GAP = 0.01; // due punti non stanno a meno di 10 ms
export function envValue(points, u) {
  if (!points || !points.length) return 1;
  if (u <= points[0].t) return points[0].v;
  const last = points[points.length - 1];
  if (u >= last.t) return last.v;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    if (u <= b.t) return b.t === a.t ? b.v : a.v + (b.v - a.v) * (u - a.t) / (b.t - a.t);
  }
  return last.v;
}
/** Punti (u, v) da programmare fra u0 e u1: i due bordi e i punti interni. */
export function envRamps(points, u0, u1) {
  const out = [[u0, envValue(points, u0)]];
  for (const p of points) if (p.t > u0 && p.t < u1) out.push([p.t, p.v]);
  if (u1 > u0) out.push([u1, envValue(points, u1)]);
  return out;
}
/** Punti ordinati, valori fra 0 e 1, tempi al millisecondo, nessun doppione nello stesso istante. */
export function cleanEnvelope(points) {
  const out = [];
  for (const p of [...(points || [])].filter(p => Number.isFinite(+p.t) && Number.isFinite(+p.v)).map(p => ({ t: Math.max(0, Math.round(+p.t * 1000) / 1000), v: Math.min(1, Math.max(0, Math.round(+p.v * 1000) / 1000)) })).sort((a, b) => a.t - b.t)) {
    // Tempi al millisecondo: confronto in millisecondi interi (9,5 − 9,49 non è «meno di 10 ms»).
    if (out.length && Math.round((p.t - out[out.length - 1].t) * 1000) < Math.round(ENV_MIN_GAP * 1000)) out[out.length - 1] = p; else out.push(p);
  }
  return out;
}

/**
 * Dissolvenze e curva (dal 07/12/2026). Le variazioni manuali del volume nel tempo sono punti
 * della curva: «Entrata graduale» & C. sono forme che generano punti. Una curva salvata con
 * env.fades === 'curva' «possiede le dissolvenze»: le durate fadeIn/fadeOut (generate o
 * impostate a mano nelle versioni precedenti) restano nei dati ma non attenuano più, e su
 * ciascun bordo resta solo il micro-attacco tecnico contro i clic:
 *   - un lato con dissolvenza breve (≤ FADE_TECH_MAX, l'attacco automatico) resta com'è;
 *   - un lato con dissolvenza espressiva vale 0 se la curva al bordo è 0 (la curva parte o
 *     arriva al silenzio da sola: conversione esatta), altrimenti FADE_TECH.in/out.
 * Senza marcatore (progetti precedenti) le dissolvenze suonano esattamente come prima.
 */
export const FADE_TECH_MAX = 0.05;
export const FADE_TECH = { in: 0.01, out: 0.05 };
export function curveFades(points, a, b, fIn, fOut) {
  const side = (f, u, tech) => !(f > FADE_TECH_MAX) ? f : envValue(points, u) <= 1e-6 ? 0 : Math.min(f, tech);
  return { fadeIn: side(fIn, a, FADE_TECH.in), fadeOut: side(fOut, b, FADE_TECH.out) };
}

export function applyEdit(clip, e) {
  const gen = { start: clip.start, duration: clip.duration, offset: clip.offset || 0, gain: clip.gain, fadeIn: clip.fadeIn || 0, fadeOut: clip.fadeOut || 0 };
  if (!e) return { ...clip, gen, edited: false, detached: !!clip.free };
  const trimIn = Math.max(0, +e.trimIn || 0);
  const trimOut = clip.loop ? (+e.trimOut || 0) : Math.max(0, +e.trimOut || 0);
  const base = e.absStart != null ? +e.absStart : gen.start + (+e.dStart || 0);
  let duration = gen.duration - trimIn - trimOut;
  if (!clip.loop && clip.sourceDuration) duration = Math.min(duration, clip.sourceDuration - gen.offset - trimIn);
  duration = Math.max(0.05, duration);
  const offset = gen.offset + trimIn;
  let fadeIn = Math.min(e.fadeIn ?? gen.fadeIn, duration / 2), fadeOut = Math.min(e.fadeOut ?? gen.fadeOut, duration / 2);
  const owns = !!(e.env && e.env.fades === 'curva');
  if (owns) ({ fadeIn, fadeOut } = curveFades(e.env.points || [], offset, offset + duration, fadeIn, fadeOut));
  return {
    ...clip, gen, start: Math.max(0, base + (clip.track === 'voce' ? 0 : trimIn)), duration, offset,
    gain: e.gain ?? gen.gain, fadeIn, fadeOut, ...(owns ? { envOwnsFades: true } : {}),
    muted: !!e.muted, edited: Object.keys(e).some(k => k !== 'env' && k !== 'take'), detached: e.absStart != null || !!clip.free,
    ...(e.env && e.env.points && e.env.points.length ? { env: e.env.points, envStale: !!(e.env.src && clip.source && e.env.src !== clip.source) } : {})
  };
}

/** Guadagno effettivo di una traccia tenendo conto di mute e solo. */
export function trackGain(mix, track) {
  const solo = mix.solo || {}, mute = mix.mute || {};
  const anySolo = TRACKS.some(t => solo[t]);
  if (mute[track] || (anySolo && !solo[track])) return 0;
  return mix[track] ?? 1;
}

/**
 * Composizione: trasforma brani, take scelte, indicazioni e override in clip
 * collocate nel tempo (secondi). Regole generate (prima degli override):
 * - i brani si susseguono nell'ordine del testo; ciascuno dura quanto la take
 *   scelta (tagliata), oppure una stima dal numero di parole (segnaposto);
 * - fra due brani c'è l'intervallo predefinito (mix.gap); le pause esplicite
 *   ("dopo" un brano o "prima" del successivo) lo sostituiscono e si sommano;
 * - un effetto si colloca all'inizio o alla fine del brano, più uno
 *   scostamento; con "attendi" (o «Lascia spazio al suono» all'inizio) la
 *   voce parte dopo l'effetto; «Lascia spazio al suono» alla fine: il brano
 *   successivo comincia dopo l'effetto;
 * - un effetto in un PUNTO del testo non ha un istante noto nella voce: se è
 *   stato sincronizzato sulla take in uso (edits[c-id].sync) sta lì, altrimenti
 *   ha una posizione STIMATA (proporzione del testo) segnalata come provvisoria;
 *   una nuova take richiede una nuova sincronizzazione;
 * - pausa e respiro (tipo «respiro») sono eseguiti da chi legge: nessun
 *   silenzio aggiunto. Le pause dei progetti precedenti («pausa») restano
 *   intervalli di montaggio;
 * - un ambiente accompagna il brano (o N brani) con dissolvenze; si ripete
 *   solo se l'utente lo ha chiesto;
 * - le indicazioni interpretative non producono suono.
 *
 * @param durations  mappa sorgente → durata in secondi ("audio:<id>" o "sample:<id>")
 * @param opts.takes mappa brano → id della take da usare al posto di quella scelta
 */
/**
 * Materiali perduti in un archivio di allora (vedi legacyGaps in studio.js) e ancora da
 * recuperare: quelli descritti in project.missingMaterials (con l'impronta del file
 * originale) e quelli di clip conservate in project.lostClips senza descrizione (progetti
 * aperti prima che la descrizione venisse salvata: impronta non disponibile).
 * clips: clip conservate di quel materiale; cues: indicazioni che lo usavano e che sono
 * ancora da reperire (quelle completate nel frattempo con altro non si toccano).
 */
export function missingMaterials(project) {
  const lost = project.lostClips || [];
  const idOf = f => (f.source || '').replace(/^sample:/, '');
  const out = (project.missingMaterials || []).map(m => ({ ...m, clips: lost.filter(f => idOf(f) === m.id),
    cues: (m.cues || []).filter(id => { const c = project.cues.find(x => x.id === id); return c && !c.sample; }) }));
  for (const f of lost) {
    const id = idOf(f);
    if (out.some(m => m.id === id)) continue;
    out.push({ id, title: f.missingSound || f.label || id, sha256: '', cues: [], clips: lost.filter(g => idOf(g) === id) });
  }
  return out.filter(m => m.clips.length || m.cues.length);
}

export function composeTimeline(project, brani, durations, opts = {}) {
  const mix = { ...DEFAULT_MIX, ...(project.mix || {}) };
  // Con opts.bypassPost si ascolta la composizione senza trattamenti (confronto).
  const post = opts.bypassPost ? null : { ...DEFAULT_POST, ...(project.post || {}) };
  const edits = project.edits || {};
  const clips = [], sections = [], warnings = [];
  // Suoni da reperire: effetti e ambienti senza campione. Restano FUORI dalle
  // clip: non cambiano durata, silenzi, altre clip, livelli né l'audio.
  const missing = [];
  const cuesOf = id => project.cues.filter(c => c.brano === id);
  const dur = key => (durations && durations[key]) || 0;
  const takeFor = id => {
    const o = opts.takes && opts.takes[id];
    return (o && project.takes.find(t => t.id === o)) || selectedTake(project, id);
  };
  let t = mix.leadIn;
  const spans = [];

  brani.forEach((b, i) => {
    const cues = cuesOf(b.id);
    const pausePrima = cues.filter(c => c.type === 'pausa' && c.position === 'prima').reduce((s, c) => s + (+c.duration || 0), 0);
    if (i > 0) {
      const prev = cuesOf(brani[i - 1].id);
      const pauseDopo = prev.filter(c => c.type === 'pausa' && c.position !== 'prima').reduce((s, c) => s + (+c.duration || 0), 0);
      const explicit = pausePrima + pauseDopo;
      t += explicit > 0 ? explicit : mix.gap;
      if (explicit > 0) sections.push({ kind: 'pausa', start: t - explicit, end: t, label: uiText`Pausa ${explicit.toFixed(1)} s` });
    } else if (pausePrima > 0) {
      sections.push({ kind: 'pausa', start: t, end: t + pausePrima, label: uiText`Pausa ${pausePrima.toFixed(1)} s` });
      t += pausePrima;
    }
    const start = t;
    let voiceStart = start;
    for (const c of cues.filter(c => c.type === 'effetto' && c.position !== 'fine' && c.position !== 'punto' && (c.wait || c.relation === 'spazio') && c.sample)) {
      voiceStart = Math.max(voiceStart, start + (+c.offset || 0) + dur('sample:' + c.sample));
    }
    const take = takeFor(b.id);
    const vid = 'v-' + b.id;
    let end;
    if (take && take.duration > 0) {
      let e = edits[vid];
      if (e && e.take && e.take !== take.id && (e.trimIn || e.trimOut)) {
        e = { ...e, trimIn: 0, trimOut: 0 };
        warnings.push({ brano: b.id, clip: vid, type: 'tagli-altra-take', text: uiText`Brano ${b.letter}: i tagli erano stati fatti su un'altra take e non sono applicati a quella scelta` });
      }
      // Uniformazione: guadagno statico per take (non tocca la dinamica interna).
      let levelDb = 0;
      if (post && post.levelVoices && !take.keepLevel && Number.isFinite(take.lufs)) {
        levelDb = Math.max(-LEVEL_LIMIT_DB, Math.min(LEVEL_LIMIT_DB, post.voiceTarget - take.lufs));
      }
      const clip = applyEdit({ id: vid, track: 'voce', kind: 'voce', brano: b.id, take: take.id, levelDb, levelGain: Math.pow(10, levelDb / 20), label: uiText`Brano ${b.letter}` + (take.name ? ` · ${take.name}` : ''), source: 'audio:' + take.audio, start: voiceStart, duration: take.duration, sourceDuration: take.duration, offset: 0, gain: take.gain ?? 1, loop: false, fadeIn: 0.01, fadeOut: 0.02, stale: take.textHash !== b.hash }, e);
      clips.push(clip);
      if (take.textHash !== b.hash) warnings.push({ brano: b.id, type: 'testo-cambiato', text: uiText`Brano ${b.letter}: il testo è cambiato dopo la registrazione` });
      end = clip.detached ? voiceStart + clip.duration : clip.start + clip.duration;
    } else {
      const d = Math.max(1.5, b.words / WORDS_PER_SECOND);
      clips.push({ id: vid, track: 'voce', kind: 'segnaposto', brano: b.id, label: uiText`Brano ${b.letter} (da registrare)`, source: null, start: voiceStart, duration: d, offset: 0, gain: 0, loop: false, gen: null, edited: false });
      warnings.push({ brano: b.id, type: 'senza-take', text: uiText`Brano ${b.letter}: nessuna registrazione, durata stimata ${d.toFixed(1)} s` });
      end = voiceStart + d;
    }
    spans.push({ brano: b.id, letter: b.letter, start, end, recorded: !!(take && take.duration > 0) });
    sections.push({ kind: 'brano', brano: b.id, start, end, label: uiText`Brano ${b.letter}` });

    const voice = clips[clips.length - 1];
    // Origine della take nel tempo (la sincronizzazione è in secondi della take, tagli esclusi).
    const voiceBase = voice.kind === 'voce' ? voice.start - (voice.offset || 0) : null;
    let after = end;
    for (const c of cues.filter(c => c.type === 'effetto')) {
      if (!c.sample) {
        warnings.push({ brano: b.id, cue: c.id, type: 'senza-campione', text: uiText`Brano ${b.letter}: effetto «${c.note || uiText('senza nome')}» — suono da reperire` });
        // Dove andrebbe: inizio o fine del brano, oppure la stessa stima delle clip in un punto del testo.
        let at = c.position === 'fine' ? end : start;
        if (c.position === 'punto') {
          const a = project.anchors && project.anchors[c.id];
          const f = a && b.e > b.s ? Math.max(0, Math.min(1, (a.s - b.s) / (b.e - b.s))) : 0;
          at = voice.start + f * voice.duration;
        }
        missing.push({ id: 'm-' + c.id, cue: c.id, brano: b.id, letter: b.letter, kind: 'effetto', track: 'effetti', where: c.position || 'inizio', relation: cueRelation(c), label: c.note || uiText('Effetto'), start: Math.max(0, at), recorded: voice.kind === 'voce' });
        continue;
      }
      const d = dur('sample:' + c.sample);
      const e = edits['c-' + c.id];
      let at, sync = null;
      if (c.position === 'punto') {
        const a = project.anchors && project.anchors[c.id];
        const s0 = e && e.sync;
        if (s0 && voiceBase != null && s0.take === voice.take) { at = voiceBase + (+s0.t || 0); sync = 'sincronizzato'; }
        else {
          // Stima provvisoria: la stessa proporzione del testo nella durata della voce.
          const f = a && b.e > b.s ? Math.max(0, Math.min(1, (a.s - b.s) / (b.e - b.s))) : 0;
          at = voice.start + f * voice.duration;
          sync = s0 && voice.kind === 'voce' ? 'nuova-take' : 'stimato';
          const why = sync === 'nuova-take' ? uiText('la take è cambiata: va sincronizzato di nuovo') : voice.kind === 'voce' ? uiText('posizione stimata, da sincronizzare ascoltando la voce') : uiText('posizione stimata (voce da registrare)');
          warnings.push({ brano: b.id, cue: c.id, clip: 'c-' + c.id, type: 'da-sincronizzare', text: uiText`Brano ${b.letter}: effetto «${c.note || c.sample}» in un punto del testo — ${why}` });
        }
        if (!a) warnings.push({ brano: b.id, cue: c.id, type: 'punto-perso', text: uiText`Brano ${b.letter}: il punto dell'effetto «${c.note || c.sample}» non è stato ritrovato nel testo` });
      } else at = (c.position === 'fine' ? end : start) + (+c.offset || 0);
      const clip = applyEdit({ id: 'c-' + c.id, track: 'effetti', kind: 'effetto', brano: b.id, cue: c.id, cuePosition: c.position || 'inizio', sync, voiceTake: voice.kind === 'voce' ? voice.take : null, voiceBase, relation: cueRelation(c), label: c.note || c.sample, source: 'sample:' + c.sample, start: Math.max(0, at), duration: d, sourceDuration: d, offset: 0, gain: c.gain ?? 1, loop: false, fadeIn: 0.005, fadeOut: 0.05 }, c.position === 'punto' && e ? { ...e, dStart: undefined } : e);
      clips.push(clip);
      // «Lascia spazio al suono» alla fine del brano: il successivo attende l'effetto.
      if (c.position === 'fine' && c.relation === 'spazio' && !clip.detached) after = Math.max(after, clip.start + clip.duration);
    }
    t = after;
  });

  brani.forEach((b, i) => {
    for (const c of cuesOf(b.id).filter(c => c.type === 'ambiente')) {
      const last = spans[Math.min(spans.length - 1, i + Math.max(1, +c.span || 1) - 1)];
      if (!c.sample) {
        warnings.push({ brano: b.id, cue: c.id, type: 'senza-campione', text: uiText`Brano ${b.letter}: ambiente «${c.note || uiText('senza nome')}» — suono da reperire` });
        // Un ambiente vale per la scena: occupa i brani che copre, senza una durata inventata.
        missing.push({ id: 'm-' + c.id, cue: c.id, brano: b.id, letter: b.letter, kind: 'ambiente', track: 'ambienti', where: 'scena', label: c.note || uiText('Ambiente'), start: spans[i].start, end: last.end, span: Math.max(1, +c.span || 1), recorded: !!spans[i].recorded });
        continue;
      }
      const fade = c.fade != null ? Math.max(0, +c.fade) : 1.5;
      const from = Math.max(0, spans[i].start - Math.min(fade, 1.0));
      const want = last.end + fade - from;
      const sd = dur('sample:' + c.sample);
      const length = c.loop ? want : Math.min(want, sd);
      if (!c.loop && sd < want - 0.01) warnings.push({ brano: b.id, cue: c.id, type: 'ambiente-breve', text: uiText`Brano ${b.letter}: l'ambiente dura ${sd.toFixed(1)} s, la scena ${want.toFixed(1)} s (attiva «ripeti» per estenderlo)` });
      clips.push(applyEdit({ id: 'c-' + c.id, track: 'ambienti', kind: 'ambiente', brano: b.id, cue: c.id, label: c.note || c.sample, source: 'sample:' + c.sample, start: from, duration: length, sourceDuration: sd, offset: 0, gain: c.gain ?? 1, loop: !!c.loop, fadeIn: Math.min(fade, length / 3), fadeOut: Math.min(fade, length / 3) }, edits['c-' + c.id]));
    }
  });

  // Clip libere: suoni collocati direttamente nella linea del tempo.
  for (const f of project.freeClips || []) {
    const d = f.duration || dur(f.source);
    clips.push(applyEdit({ id: f.id, track: f.track, kind: 'libero', free: true, label: f.label || uiText('Suono'), source: f.source, start: f.start, duration: d, sourceDuration: dur(f.source) || d, offset: 0, gain: f.gain ?? 1, loop: !!f.loop, fadeIn: 0.01, fadeOut: 0.05 }, edits[f.id]));
  }

  // Voci sovrapposte: consentite (scelta espressiva), ma sempre segnalate.
  const voices = clips.filter(c => c.kind === 'voce').sort((x, y) => x.start - y.start);
  for (let i = 1; i < voices.length; i++) {
    for (let j = 0; j < i; j++) {
      const ov = voices[j].start + voices[j].duration - voices[i].start;
      if (ov > 0.02) {
        voices[i].overlap = (voices[i].overlap || 0) + ov;
        voices[j].overlapNext = true;
        warnings.push({ type: 'voci-sovrapposte', clip: voices[i].id, text: uiText`${voices[i].label.split(' · ')[0]} si sovrappone a ${voices[j].label.split(' · ')[0]} per ${ov.toFixed(2)} s` });
      }
    }
  }
  const ids = new Set(clips.map(c => c.id));
  // Le regolazioni di un suono tornato «da reperire» restano per quando lo si ritrova.
  const waiting = new Set(missing.map(m => 'c-' + m.cue));
  const unusedEdits = Object.keys(edits).filter(id => !ids.has(id) && !waiting.has(id));
  const end = clips.reduce((m, c) => Math.max(m, c.start + c.duration), t);
  const orphanCues = project.cues.filter(c => !brani.some(b => b.id === c.brano));
  if (orphanCues.length) warnings.push({ type: 'scollegate', text: uiText`${orphanCues.length} indicazioni appartengono a brani non più presenti nel testo` });
  for (const c of clips) if (c.env && c.envStale) warnings.push({ type: 'volume-da-rivedere', clip: c.id, text: uiText`«${c.label}»: il materiale è cambiato, il volume nel tempo va riascoltato e rivisto` });
  for (const m of missingMaterials(project)) {
    const uses = [m.clips.length ? uiText`${m.clips.length} ${m.clips.length === 1 ? uiText('suono aggiunto') : uiText('suoni aggiunti')} a mano` : '', m.cues.length ? `${m.cues.length} ${m.cues.length === 1 ? uiText('indicazione') : uiText('indicazioni')}` : ''].filter(Boolean).join(uiText(' e '));
    warnings.push({ type: 'materiale-mancante', material: m.id, text: uiText`Materiale mancante «${m.title}»${uses ? ` (${uses})` : ''}: si recupera reimportando il file originale` });
  }
  const tl = { duration: end + mix.tail, clips: clips.sort((a, b) => a.start - b.start), missing, sections, spans, warnings, mix: { ...mix, normGainDb: 0 }, post, unusedEdits };
  // Normalizzazione del mix: vale la misura fatta su QUESTA composizione.
  if (post && post.normalize) {
    tl.key = compositionKey(tl);
    const c = post.normCache;
    // Le misure precedenti al tetto di +12 dB (loudness.js, NORM_MAX_GAIN_DB) vanno rifatte.
    if (c && c.key === tl.key && !(c.gainDb > 12.005)) tl.mix.normGainDb = c.gainDb;
    else tl.normStale = true;
  }
  return tl;
}

/** Impronta di ciò che determina il suono del mix (esclusa la normalizzazione). */
export function compositionKey(tl) {
  const p = tl.post ? { ...tl.post, normCache: null, normalize: null } : null;
  // Passa-alto e abbassamento degli ambienti suonano diversi dal motore 2 (Q in dB,
  // rampe senza salti): le misure fatte prima con uno dei due attivo non valgono più.
  if (p && (p.highpass || p.duck)) p.motore = 2;
  const m = { ...tl.mix, normGainDb: null };
  // Le clip senza volume nel tempo hanno la stessa impronta di prima (misure già fatte valide).
  const clips = tl.clips.filter(c => c.source).map(c => [c.id, c.source, +c.start.toFixed(4), +c.duration.toFixed(4), +(c.offset || 0).toFixed(4), +(c.gain || 0).toFixed(4), +(c.levelGain || 1).toFixed(4), +(c.fadeIn || 0).toFixed(3), +(c.fadeOut || 0).toFixed(3), c.loop ? 1 : 0, c.muted ? 1 : 0, c.track, ...(c.env ? [c.env.map(p => [p.t, p.v])] : [])]);
  return hashText(JSON.stringify([clips, m, p, +tl.duration.toFixed(3)]));
}
