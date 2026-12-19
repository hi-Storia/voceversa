// Copia del modello di Studio al formato 3 (commit 15245fb), usata solo dai test:
// la composizione dei progetti precedenti non deve cambiare con il formato 4.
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
export const FORMAT_VERSION = 3;
export const TRACKS = ['voce', 'effetti', 'ambienti'];
export const MARK = 'data-hs-brano';

export const CUE_TYPES = {
  effetto: { label: 'Effetto', sound: true, positions: ['inizio', 'fine'] },
  ambiente: { label: 'Ambiente', sound: true, positions: ['inizio'] },
  pausa: { label: 'Pausa', sound: false, positions: ['prima', 'dopo'] },
  interpretazione: { label: 'Interpretazione', sound: false, positions: [] }
};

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

export const DEFAULT_MIX = { voce: 1, effetti: 0.8, ambienti: 0.35, master: 0.9, gap: 0.6, leadIn: 0.5, tail: 1.5, mute: {}, solo: {} };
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
  return { format: FORMAT_VERSION, docId, created: now, modified: now, brani: {}, anchors: {}, anchorText: null, cues: [], takes: [], selectedTakes: {}, edits: {}, freeClips: [], mix: { ...DEFAULT_MIX, mute: {}, solo: {} }, post: { ...DEFAULT_POST } };
}

/**
 * Progetto senza contenuti di Studio (nessun brano, indicazione, take,
 * modifica o impostazione diversa da quella iniziale). Un documento usato
 * solo per scrivere ha un progetto così, che non viene salvato.
 */
export function isBlankProject(p) {
  const e = emptyProject(p.docId);
  return !(p.cues || []).length && !(p.takes || []).length && !Object.keys(p.edits || {}).length && !(p.freeClips || []).length &&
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
  if (!p || typeof p !== 'object') throw new Error('progetto non valido');
  if (p.format > FORMAT_VERSION) throw new Error(`il progetto usa un formato più recente (${p.format})`);
  return {
    // Il formato originale resta finché la conversione all'apertura non è fatta.
    ...emptyProject(p.docId), ...p, format: Math.min(+p.format || 1, FORMAT_VERSION),
    brani: p.brani || {}, anchors: p.anchors || {}, anchorText: p.anchorText || null, cues: p.cues || [], takes: p.takes || [], selectedTakes: p.selectedTakes || {},
    edits: p.edits || {}, freeClips: p.freeClips || [], post: { ...DEFAULT_POST, ...(p.post || {}) },
    mix: { ...DEFAULT_MIX, ...(p.mix || {}), mute: { ...((p.mix && p.mix.mute) || {}) }, solo: { ...((p.mix && p.mix.solo) || {}) } }
  };
}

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
    .filter(([, a]) => a && a.kind !== 'point' && Number.isFinite(+a.s) && Number.isFinite(+a.e))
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
 * Punto in cui dividere un brano a partire dal cursore: l'inizio della frase
 * che contiene il cursore (dopo «.», «!», «?», «…» e uno spazio), oppure
 * l'inizio della sua riga. Null se il risultato lascerebbe vuota una parte.
 */
export function splitPoint(text, b, caret) {
  if (caret == null || caret <= b.s || caret > b.e) return null;
  const ls = text.lastIndexOf('\n', caret - 1) + 1;
  let p = null;
  const re = /[.!?…][»"”’)\]]*\s+/g;
  const from = Math.max(ls, b.s);
  const chunk = text.slice(from, caret);
  let m;
  while ((m = re.exec(chunk))) p = from + m.index + m[0].length;
  if (p == null || p <= b.s) p = ls > b.s ? ls : null;
  if (p == null) return null;
  const left = trimRange(text, b.s, p), right = trimRange(text, p, b.e);
  if (left.e <= left.s || right.e <= right.s) return null;
  return { cut: p, left, right };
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
  const moved = { cues: [], takes: [], selected: project.selectedTakes[from] || null, voiceEdit: project.edits['v-' + from] || null };
  for (const c of project.cues) if (c.brano === from) { c.brano = to; moved.cues.push(c.id); }
  for (const t of project.takes) if (t.brano === from) { t.brano = to; moved.takes.push(t.id); }
  if (moved.selected && !project.selectedTakes[to]) project.selectedTakes[to] = moved.selected;
  delete project.selectedTakes[from];
  delete project.edits['v-' + from];
  return moved;
}

/** Riporta i materiali spostati da moveMaterials (annulla). */
export function restoreMaterials(project, from, to, moved) {
  for (const c of project.cues) if (moved.cues.includes(c.id) && c.brano === to) c.brano = from;
  for (const t of project.takes) if (moved.takes.includes(t.id) && t.brano === to) t.brano = from;
  if (moved.selected) { project.selectedTakes[from] = moved.selected; if (project.selectedTakes[to] === moved.selected) delete project.selectedTakes[to]; }
  if (moved.voiceEdit) project.edits['v-' + from] = moved.voiceEdit;
}

export const takesOf = (project, branoId) => project.takes.filter(t => t.brano === branoId).sort((a, b) => a.created - b.created);
export function selectedTake(project, branoId) {
  const id = project.selectedTakes[branoId];
  return project.takes.find(t => t.id === id && t.brano === branoId) || null;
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
export function applyEdit(clip, e) {
  const gen = { start: clip.start, duration: clip.duration, offset: clip.offset || 0, gain: clip.gain, fadeIn: clip.fadeIn || 0, fadeOut: clip.fadeOut || 0 };
  if (!e) return { ...clip, gen, edited: false, detached: !!clip.free };
  const trimIn = Math.max(0, +e.trimIn || 0);
  const trimOut = clip.loop ? (+e.trimOut || 0) : Math.max(0, +e.trimOut || 0);
  const base = e.absStart != null ? +e.absStart : gen.start + (+e.dStart || 0);
  let duration = gen.duration - trimIn - trimOut;
  if (!clip.loop && clip.sourceDuration) duration = Math.min(duration, clip.sourceDuration - gen.offset - trimIn);
  duration = Math.max(0.05, duration);
  return {
    ...clip, gen, start: Math.max(0, base + (clip.track === 'voce' ? 0 : trimIn)), duration, offset: gen.offset + trimIn,
    gain: e.gain ?? gen.gain, fadeIn: Math.min(e.fadeIn ?? gen.fadeIn, duration / 2), fadeOut: Math.min(e.fadeOut ?? gen.fadeOut, duration / 2),
    muted: !!e.muted, edited: true, detached: e.absStart != null || !!clip.free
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
 *   scostamento; con "attendi" la voce parte dopo l'effetto;
 * - un ambiente accompagna il brano (o N brani) con dissolvenze; si ripete
 *   solo se l'utente lo ha chiesto;
 * - le indicazioni interpretative non producono suono.
 *
 * @param durations  mappa sorgente → durata in secondi ("audio:<id>" o "sample:<id>")
 * @param opts.takes mappa brano → id della take da usare al posto di quella scelta
 */
export function composeTimeline(project, brani, durations, opts = {}) {
  const mix = { ...DEFAULT_MIX, ...(project.mix || {}) };
  // Con opts.bypassPost si ascolta la composizione senza trattamenti (confronto).
  const post = opts.bypassPost ? null : { ...DEFAULT_POST, ...(project.post || {}) };
  const edits = project.edits || {};
  const clips = [], sections = [], warnings = [];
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
      if (explicit > 0) sections.push({ kind: 'pausa', start: t - explicit, end: t, label: `Pausa ${explicit.toFixed(1)} s` });
    } else if (pausePrima > 0) {
      sections.push({ kind: 'pausa', start: t, end: t + pausePrima, label: `Pausa ${pausePrima.toFixed(1)} s` });
      t += pausePrima;
    }
    const start = t;
    let voiceStart = start;
    for (const c of cues.filter(c => c.type === 'effetto' && c.position !== 'fine' && c.wait && c.sample)) {
      voiceStart = Math.max(voiceStart, start + (+c.offset || 0) + dur('sample:' + c.sample));
    }
    const take = takeFor(b.id);
    const vid = 'v-' + b.id;
    let end;
    if (take && take.duration > 0) {
      let e = edits[vid];
      if (e && e.take && e.take !== take.id && (e.trimIn || e.trimOut)) {
        e = { ...e, trimIn: 0, trimOut: 0 };
        warnings.push({ brano: b.id, clip: vid, type: 'tagli-altra-take', text: `Brano ${b.letter}: i tagli erano stati fatti su un'altra take e non sono applicati a quella scelta` });
      }
      // Uniformazione: guadagno statico per take (non tocca la dinamica interna).
      let levelDb = 0;
      if (post && post.levelVoices && !take.keepLevel && Number.isFinite(take.lufs)) {
        levelDb = Math.max(-LEVEL_LIMIT_DB, Math.min(LEVEL_LIMIT_DB, post.voiceTarget - take.lufs));
      }
      const clip = applyEdit({ id: vid, track: 'voce', kind: 'voce', brano: b.id, take: take.id, levelDb, levelGain: Math.pow(10, levelDb / 20), label: `Brano ${b.letter}` + (take.name ? ` · ${take.name}` : ''), source: 'audio:' + take.audio, start: voiceStart, duration: take.duration, sourceDuration: take.duration, offset: 0, gain: take.gain ?? 1, loop: false, fadeIn: 0.01, fadeOut: 0.02, stale: take.textHash !== b.hash }, e);
      clips.push(clip);
      if (take.textHash !== b.hash) warnings.push({ brano: b.id, type: 'testo-cambiato', text: `Brano ${b.letter}: il testo è cambiato dopo la registrazione` });
      end = clip.detached ? voiceStart + clip.duration : clip.start + clip.duration;
    } else {
      const d = Math.max(1.5, b.words / WORDS_PER_SECOND);
      clips.push({ id: vid, track: 'voce', kind: 'segnaposto', brano: b.id, label: `Brano ${b.letter} (da registrare)`, source: null, start: voiceStart, duration: d, offset: 0, gain: 0, loop: false, gen: null, edited: false });
      warnings.push({ brano: b.id, type: 'senza-take', text: `Brano ${b.letter}: nessuna registrazione, durata stimata ${d.toFixed(1)} s` });
      end = voiceStart + d;
    }
    spans.push({ brano: b.id, letter: b.letter, start, end });
    sections.push({ kind: 'brano', brano: b.id, start, end, label: `Brano ${b.letter}` });

    for (const c of cues.filter(c => c.type === 'effetto')) {
      if (!c.sample) { warnings.push({ brano: b.id, cue: c.id, type: 'senza-campione', text: `Brano ${b.letter}: effetto «${c.note || 'senza nome'}» senza campione` }); continue; }
      const at = (c.position === 'fine' ? end : start) + (+c.offset || 0);
      const d = dur('sample:' + c.sample);
      clips.push(applyEdit({ id: 'c-' + c.id, track: 'effetti', kind: 'effetto', brano: b.id, cue: c.id, label: c.note || c.sample, source: 'sample:' + c.sample, start: Math.max(0, at), duration: d, sourceDuration: d, offset: 0, gain: c.gain ?? 1, loop: false, fadeIn: 0.005, fadeOut: 0.05 }, edits['c-' + c.id]));
    }
    t = end;
  });

  brani.forEach((b, i) => {
    for (const c of cuesOf(b.id).filter(c => c.type === 'ambiente')) {
      if (!c.sample) { warnings.push({ brano: b.id, cue: c.id, type: 'senza-campione', text: `Brano ${b.letter}: ambiente «${c.note || 'senza nome'}» senza campione` }); continue; }
      const last = spans[Math.min(spans.length - 1, i + Math.max(1, +c.span || 1) - 1)];
      const fade = c.fade != null ? Math.max(0, +c.fade) : 1.5;
      const from = Math.max(0, spans[i].start - Math.min(fade, 1.0));
      const want = last.end + fade - from;
      const sd = dur('sample:' + c.sample);
      const length = c.loop ? want : Math.min(want, sd);
      if (!c.loop && sd < want - 0.01) warnings.push({ brano: b.id, cue: c.id, type: 'ambiente-breve', text: `Brano ${b.letter}: l'ambiente dura ${sd.toFixed(1)} s, la scena ${want.toFixed(1)} s (attiva «ripeti» per estenderlo)` });
      clips.push(applyEdit({ id: 'c-' + c.id, track: 'ambienti', kind: 'ambiente', brano: b.id, cue: c.id, label: c.note || c.sample, source: 'sample:' + c.sample, start: from, duration: length, sourceDuration: sd, offset: 0, gain: c.gain ?? 1, loop: !!c.loop, fadeIn: Math.min(fade, length / 3), fadeOut: Math.min(fade, length / 3) }, edits['c-' + c.id]));
    }
  });

  // Clip libere: suoni collocati direttamente nella linea del tempo.
  for (const f of project.freeClips || []) {
    const d = f.duration || dur(f.source);
    clips.push(applyEdit({ id: f.id, track: f.track, kind: 'libero', free: true, label: f.label || 'Suono', source: f.source, start: f.start, duration: d, sourceDuration: dur(f.source) || d, offset: 0, gain: f.gain ?? 1, loop: !!f.loop, fadeIn: 0.01, fadeOut: 0.05 }, edits[f.id]));
  }

  // Voci sovrapposte: consentite (scelta espressiva), ma sempre segnalate.
  const voices = clips.filter(c => c.kind === 'voce').sort((x, y) => x.start - y.start);
  for (let i = 1; i < voices.length; i++) {
    for (let j = 0; j < i; j++) {
      const ov = voices[j].start + voices[j].duration - voices[i].start;
      if (ov > 0.02) {
        voices[i].overlap = (voices[i].overlap || 0) + ov;
        voices[j].overlapNext = true;
        warnings.push({ type: 'voci-sovrapposte', clip: voices[i].id, text: `${voices[i].label.split(' · ')[0]} si sovrappone a ${voices[j].label.split(' · ')[0]} per ${ov.toFixed(2)} s` });
      }
    }
  }
  const ids = new Set(clips.map(c => c.id));
  const unusedEdits = Object.keys(edits).filter(id => !ids.has(id));
  const end = clips.reduce((m, c) => Math.max(m, c.start + c.duration), t);
  const orphanCues = project.cues.filter(c => !brani.some(b => b.id === c.brano));
  if (orphanCues.length) warnings.push({ type: 'scollegate', text: `${orphanCues.length} indicazioni appartengono a brani non più presenti nel testo` });
  const tl = { duration: end + mix.tail, clips: clips.sort((a, b) => a.start - b.start), sections, spans, warnings, mix: { ...mix, normGainDb: 0 }, post, unusedEdits };
  // Normalizzazione del mix: vale la misura fatta su QUESTA composizione.
  if (post && post.normalize) {
    tl.key = compositionKey(tl);
    const c = post.normCache;
    if (c && c.key === tl.key) tl.mix.normGainDb = c.gainDb;
    else tl.normStale = true;
  }
  return tl;
}

/** Impronta di ciò che determina il suono del mix (esclusa la normalizzazione). */
export function compositionKey(tl) {
  const p = tl.post ? { ...tl.post, normCache: null, normalize: null } : null;
  const m = { ...tl.mix, normGainDb: null };
  const clips = tl.clips.filter(c => c.source).map(c => [c.id, c.source, +c.start.toFixed(4), +c.duration.toFixed(4), +(c.offset || 0).toFixed(4), +(c.gain || 0).toFixed(4), +(c.levelGain || 1).toFixed(4), +(c.fadeIn || 0).toFixed(3), +(c.fadeOut || 0).toFixed(3), c.loop ? 1 : 0, c.muted ? 1 : 0, c.track]);
  return hashText(JSON.stringify([clips, m, p, +tl.duration.toFixed(3)]));
}
