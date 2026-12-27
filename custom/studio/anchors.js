// Hi-Storia Studio — ancoraggi testuali (intervalli e punti).
//
// Un ancoraggio è una coppia di posizioni { s, e } nel TESTO LINEARE del
// documento (s = e per un punto). Gli ancoraggi stanno nel progetto, non
// nell'HTML: il documento dell'autore non viene mai modificato, le
// esportazioni non cambiano, copia, incolla, titoli, citazioni ed elenchi non
// possono duplicare né perdere riferimenti (vedi il diario di sviluppo per le
// prove sulle alternative: attributi, span, marcatori vuoti, sola citazione).
//
// Tre meccanismi:
//   1. testo lineare: le righe (blocchi «foglia»: paragrafi, titoli, voci di
//      elenco, celle) unite da «\n»; la formattazione non conta, un <br>
//      interno vale «\n», quello finale di una riga no. Trasformare un
//      paragrafo in titolo, citazione o voce di elenco NON cambia il testo
//      lineare, quindi non sposta gli ancoraggi;
//   2. a ogni modifica si confronta il testo prima/dopo (con la posizione del
//      cursore per risolvere le ambiguità) e gli ancoraggi seguono la
//      modifica, con regole esplicite ai confini (mapChange);
//   3. per ritrovarli dopo una modifica non osservata (altra versione, salvataggi
//      non allineati) ogni ancoraggio conserva una citazione: testo, contesto
//      prima e dopo (quoteOf / relocate). Un riferimento ambiguo NON viene
//      riassociato.

const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'TABLE', 'THEAD', 'TBODY', 'TFOOT', 'TR', 'TD', 'TH', 'HR', 'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ADDRESS', 'DL', 'DT', 'DD']);
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);
const isBlock = n => n.nodeType === 1 && BLOCK.has(n.nodeName);
const hasBlockChild = el => { for (const c of el.children) if (BLOCK.has(c.nodeName) || hasBlockChild(c)) return true; return false; };

/**
 * Testo lineare del documento.
 * Restituisce { text, lines, toks } e, se richiesto, la posizione di alcuni
 * punti DOM ({ node, offset }) nel testo.
 *   lines: [{ start, len, el }]   el = blocco della riga (null: testo «nudo»)
 *   toks:  [{ line, pos, len, node, br }] nodi di testo e <br> interni
 */
export function textModel(root, points = []) {
  const lines = [], toks = [];
  let cur = null, total = 0;
  const found = points.map(() => null);
  const startLine = el => {
    if (lines.length) total += 1; // separatore «\n»
    cur = { start: total, len: 0, el, toks: [] };
    lines.push(cur);
  };
  const here = () => (cur ? { line: cur, pos: cur.len } : { abs: total });
  const mark = (node, offset) => {
    for (let i = 0; i < points.length; i++) if (!found[i] && points[i].node === node && points[i].offset === offset) found[i] = here();
  };
  const visit = node => {
    if (node.nodeType === 3) {
      const d = node.data;
      // Spazi fra blocchi lasciati dall'HTML importato: non sono testo visibile.
      if (!cur && !/[^\s]| /.test(d)) { for (let i = 0; i < points.length; i++) if (!found[i] && points[i].node === node) found[i] = here(); return; }
      if (!cur) startLine(null);
      for (let i = 0; i < points.length; i++) if (!found[i] && points[i].node === node) found[i] = { line: cur, pos: cur.len + Math.min(points[i].offset, d.length) };
      const t = { line: cur, pos: cur.len, len: d.length, node };
      cur.toks.push(t); toks.push(t);
      cur.len += d.length; total += d.length;
      return;
    }
    if (node.nodeType !== 1 || SKIP.has(node.nodeName)) return;
    if (node.nodeName === 'BR') {
      if (!cur) startLine(null);
      const t = { line: cur, pos: cur.len, len: 1, node, br: true };
      cur.toks.push(t); toks.push(t);
      cur.len += 1; total += 1;
      return;
    }
    const block = isBlock(node);
    const leaf = block && !hasBlockChild(node);
    if (block) { closeLine(); if (leaf) startLine(node); }
    const kids = node.childNodes;
    for (let i = 0; i < kids.length; i++) { mark(node, i); visit(kids[i]); }
    mark(node, kids.length);
    if (block) closeLine();
  };
  // Un <br> in fondo a una riga non va a capo: non conta.
  const closeLine = () => {
    if (cur && cur.toks.length && cur.toks[cur.toks.length - 1].br) {
      const t = cur.toks.pop(); toks.splice(toks.indexOf(t), 1);
      cur.len -= 1; total -= 1; cur.trailingBr = t.node;
    }
    cur = null;
  };
  const kids = root.childNodes;
  for (let i = 0; i < kids.length; i++) { mark(root, i); visit(kids[i]); }
  mark(root, kids.length);
  closeLine();
  let text = '';
  for (const l of lines) {
    if (l !== lines[0]) text += '\n';
    for (const t of l.toks) text += t.br ? '\n' : t.node.data;
  }
  const offsets = found.map(f => (f == null ? null : f.line ? f.line.start + Math.min(f.pos, f.line.len) : Math.min(f.abs, text.length)));
  return { text, lines, toks, offsets };
}

/** Posizione nel testo lineare di un punto DOM (null se fuori dal documento). */
export function pointToOffset(root, node, offset) {
  if (!node || (node !== root && !root.contains(node))) return null;
  return textModel(root, [{ node, offset }]).offsets[0];
}

/** Posizioni nel testo lineare della selezione corrente, se è nel documento. */
export function selectionOffsets(root, sel = getSelection()) {
  if (!sel || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer) && r.startContainer !== root) return null;
  if (!root.contains(r.endContainer) && r.endContainer !== root) return null;
  const m = textModel(root, [{ node: r.startContainer, offset: r.startOffset }, { node: r.endContainer, offset: r.endOffset }]);
  const [s, e] = m.offsets;
  if (s == null || e == null) return null;
  return { s: Math.min(s, e), e: Math.max(s, e), collapsed: r.collapsed, text: m.text };
}

/** Punto DOM di una posizione del testo lineare. */
export function offsetToPoint(model, off) {
  const { lines } = model;
  if (!lines.length) return null;
  let line = lines[lines.length - 1];
  for (const l of lines) if (off <= l.start + l.len) { line = l; break; }
  const pos = Math.max(0, Math.min(line.len, off - line.start));
  for (const t of line.toks) {
    if (pos < t.pos + t.len || (pos === t.pos + t.len && !t.br && t === line.toks[line.toks.length - 1])) {
      if (t.br) return pos === t.pos ? before(t.node) : after(t.node);
      return { node: t.node, offset: pos - t.pos };
    }
    if (pos === t.pos + t.len && !t.br) {
      const nx = line.toks[line.toks.indexOf(t) + 1];
      // Fra due nodi di testo: si preferisce la fine del primo (il cursore resta nella parola).
      if (!nx || nx.br) return { node: t.node, offset: t.len };
    }
  }
  if (line.toks.length) { const t = line.toks[line.toks.length - 1]; return t.br ? after(t.node) : { node: t.node, offset: t.len }; }
  if (line.el) return { node: line.el, offset: 0 };
  return null;
}
const before = n => ({ node: n.parentNode, offset: [...n.parentNode.childNodes].indexOf(n) });
const after = n => ({ node: n.parentNode, offset: [...n.parentNode.childNodes].indexOf(n) + 1 });

/** Range DOM fra due posizioni del testo lineare (per evidenziare e misurare). */
export function domRange(model, s, e) {
  const a = offsetToPoint(model, s), b = offsetToPoint(model, e);
  if (!a || !b) return null;
  const r = document.createRange();
  try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch (err) { return null; }
  return r;
}

// ------------------------------------------------------------------ modifiche
/**
 * Differenza fra due versioni del testo: una sola zona sostituita
 * { at, del, ins }. hint = selezione prima della modifica ({ s, e }): fra le
 * zone equivalenti (es. «aa» → «aaa») si sceglie quella del cursore, e una
 * selezione sostituita viene considerata cancellata per intero.
 */
export function diffText(old, neu, hint = null) {
  if (old === neu) return null;
  const max = Math.min(old.length, neu.length);
  const pre = lim => { let p = 0; while (p < lim && old.charCodeAt(p) === neu.charCodeAt(p)) p++; return p; };
  const suf = lim => { let q = 0; while (q < lim && old.charCodeAt(old.length - 1 - q) === neu.charCodeAt(neu.length - 1 - q)) q++; return q; };
  const make = (p, q) => ({ at: p, del: old.length - q - p, ins: neu.slice(p, neu.length - q) });
  const valid = (p, q) => p >= 0 && q >= 0 && p + q <= max && old.slice(0, p) === neu.slice(0, p) && old.slice(old.length - q) === neu.slice(neu.length - q);
  const p0 = pre(max), best = make(p0, suf(max - p0));
  const size = c => c.del + c.ins.length;
  if (!hint || hint.s == null || hint.s > old.length) return best;
  // Selezione sostituita: la zona cancellata è esattamente la selezione.
  if (hint.e > hint.s && hint.e <= old.length) {
    const q = old.length - hint.e;
    if (valid(hint.s, q) && neu.length - q >= hint.s) return make(hint.s, q);
    return best;
  }
  // Cursore: inserimento o Canc nel punto del cursore, oppure Backspace che
  // finisce nel punto del cursore. L'indizio vale solo se non allarga la zona
  // (una modifica lontana dal cursore, es. una correzione automatica, resta
  // quella minima).
  const c = hint.s;
  const startAt = () => { if (c > p0) return null; const q = suf(max - c); return valid(c, q) ? make(c, q) : null; };
  const endAt = () => { const q = old.length - c; if (q < 0 || q > max) return null; const p = pre(max - q); return valid(p, q) ? make(p, q) : null; };
  const order = /Backward/.test(hint.type || '') ? [endAt, startAt] : [startAt, endAt];
  for (const f of order) { const r = f(); if (r && size(r) === size(best)) return r; }
  return best;
}

/**
 * Sposta un ancoraggio secondo una modifica. Regole ai confini (inserimento
 * esattamente all'inizio o alla fine di un intervallo):
 *   - il testo scritto all'inizio o alla fine di un brano ne fa parte
 *     (si continua la frase, si corregge la prima parola);
 *   - un nuovo paragrafo creato alla fine (Invio in fondo al brano) o
 *     all'inizio (Invio in testa) resta FUORI: è testo libero;
 *   - un intervallo svuotato (tutto il testo cancellato o sostituito) accoglie
 *     il testo inserito al suo posto;
 *   - un punto (s = e) resta prima del testo inserito nella sua posizione.
 * La cancellazione restringe l'intervallo; se lo cancella del tutto, resta un
 * intervallo vuoto in quella posizione (il brano «senza testo»).
 */
export function mapChange(a, ch, kind = 'range') {
  if (!ch) return a;
  const end = ch.at + ch.del, L = ch.ins.length;
  const md = o => (o <= ch.at ? o : o >= end ? o - ch.del : ch.at);
  let s = md(a.s), e = md(a.e);
  if (!L) return { ...a, s, e };
  const at = ch.at;
  const wasEmpty = a.s === a.e;
  if (kind === 'point') {
    if (s > at) s += L;
    return { ...a, s, e: s };
  }
  if (s === at && e === at) {
    // Intervallo vuoto (o appena svuotato) nel punto d'inserimento.
    const emptied = !wasEmpty && ch.del > 0;
    if (emptied || wasEmpty) return { ...a, s, e: e + L };
  }
  const startsLine = ch.ins.charCodeAt(0) === 10, endsLine = ch.ins.charCodeAt(L - 1) === 10;
  if (s > at) s += L;
  else if (s === at && endsLine && e > at) s += L;
  if (e > at) e += L;
  else if (e === at && !(startsLine && s < at)) e += L;
  if (e < s) e = s;
  return { ...a, s, e };
}

/**
 * Applica una modifica a un insieme di intervalli (brani) evitando
 * sovrapposizioni: due brani che si toccano non possono prendere entrambi il
 * testo inserito nel punto comune (lo prende il primo).
 */
export function mapAll(anchors, ch) {
  const out = {};
  const items = Object.entries(anchors).map(([id, a]) => [id, a, mapChange(a, ch, a.kind)]);
  const ranges = items.filter(([, a]) => !a.kind).sort((x, y) => x[1].s - y[1].s || x[1].e - y[1].e);
  let prevEnd = -1;
  for (const it of ranges) {
    const m = it[2];
    if (m.s < prevEnd) { m.s = prevEnd; if (m.e < m.s) m.e = m.s; }
    prevEnd = Math.max(prevEnd, m.e);
  }
  for (const [id, , m] of items) out[id] = m;
  return out;
}

/**
 * Un testo sostituito per intero (un backup ripristinato): che cosa sia successo in mezzo non si sa. Di un intervallo si
 * sa con certezza dove finisce se non tocca la zona cambiata o la contiene tutta. La zona può valere in più punti:
 * «Qualcuno…» che torna prima di «Quando…» può cominciare anche dopo «Qua». Contano tutti.
 */
export function certain(old, neu, ch) {
  const n = ch.del || ch.ins.length, z = ch.del ? old : neu, to = ch.at + ch.del;
  let from = ch.at;
  if (!ch.del || !ch.ins) while (from > 0 && z[from - 1] === z[from + n - 1]) from--;
  return (s, e) => e < from || s > to || (ch.del ? s <= from && e >= to : s < from && e > to);
}

// ------------------------------------------------------------------ citazioni
export const QUOTE_CONTEXT = 32;
/** Citazione di un intervallo: testo e contesto prima e dopo. */
export function quoteOf(text, s, e) {
  return { x: text.slice(s, e), p: text.slice(Math.max(0, s - QUOTE_CONTEXT), s), f: text.slice(e, e + QUOTE_CONTEXT) };
}
const allIndexes = (text, needle) => {
  const out = [];
  if (!needle) return out;
  for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) out.push(i);
  return out;
};
const commonSuffix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++; return n; };
const commonPrefix = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };

/**
 * Ritrova un intervallo dalla sua citazione in un testo cambiato.
 * - testo identico in un solo punto: ritrovato;
 * - in più punti: vale il contesto (prima e dopo) se ne distingue UNO solo;
 * - testo cambiato: lo si cerca fra il contesto prima e quello dopo, se
 *   entrambi sono unici e nell'ordine giusto.
 * Altrimenti null: nessuna associazione arbitraria.
 */
export function relocate(text, q, hint = null) {
  if (!q) return null;
  // Punto (estensione nulla): il contesto prima e dopo, contiguo e unico.
  // Se fra i due è cambiato qualcosa il punto è ambiguo: non si ritrova.
  if (!q.x) {
    const needle = (q.p || '') + (q.f || '');
    if (needle.length < 12) return null;
    const hits = allIndexes(text, needle);
    if (hits.length === 1) { const at = hits[0] + q.p.length; return { s: at, e: at, how: 'contesto' }; }
    if (hits.length > 1 && hint != null) { const near = hits.filter(i => i + q.p.length === hint); if (near.length === 1) return { s: hint, e: hint, how: 'posizione' }; }
    return null;
  }
  if (q.x) {
    const hits = allIndexes(text, q.x);
    if (hits.length === 1) return { s: hits[0], e: hits[0] + q.x.length, how: 'testo' };
    if (hits.length > 1) {
      const scored = hits.map(i => [i, commonSuffix(text.slice(Math.max(0, i - q.p.length), i), q.p) + commonPrefix(text.slice(i + q.x.length, i + q.x.length + q.f.length), q.f)]);
      scored.sort((a, b) => b[1] - a[1]);
      if (scored[0][1] > scored[1][1] && scored[0][1] >= 8) return { s: scored[0][0], e: scored[0][0] + q.x.length, how: 'contesto' };
      if (hint != null) { const near = hits.filter(i => i === hint); if (near.length === 1) return { s: near[0], e: near[0] + q.x.length, how: 'posizione' }; }
      return null;
    }
  }
  // Testo cambiato (o punto): fra il contesto prima e quello dopo.
  if (q.p.length >= 12 && q.f.length >= 12) {
    const ps = allIndexes(text, q.p), fs = allIndexes(text, q.f);
    if (ps.length === 1 && fs.length === 1) {
      const s = ps[0] + q.p.length, e = fs[0];
      if (e >= s && e - s <= Math.max(400, q.x.length * 3)) return { s, e, how: 'contesto' };
    }
  }
  return null;
}

/** Impronta del testo lineare (per riconoscere un testo non cambiato). */
export function fingerprint(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return text.length + ':' + h.toString(16);
}
