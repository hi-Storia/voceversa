// Hi-Storia Studio — Le frasi di una take (modulo puro, senza DOM).
//
// Serve a rifare una frase sola (vedi retake.js). Il testo si divide in frasi, la registrazione in tratti di voce separati da pause;
// accostando le due file ogni frase riceve l'inizio e la fine che ha nella take. È una stima: chi legge può sbagliare, fermarsi,
// ricominciare. Perciò l'inizio e la fine si spostano anche a mano, sempre da una pausa all'altra, e i tagli cadono nelle pause.

// ------------------------------------------------------------------ il testo
const LETTER = /[\p{L}\p{N}]/u;
// Un punto non chiude la frase se dopo c'è una minuscola («ecc. e poi», «“Vieni?” chiese»), né dopo un'abbreviazione («il sig. Rossi»,
// «n. 5», «G. Verdi») o il numero di un elenco («1. Il mare»).
const TITLE = /(?:^|[^\p{L}\p{N}])(?:sigg?|dott|dr|prof|ing|avv|arch|geom|mons|gen|st|mrs?|ms|es|cfr)$/iu;
const INITIAL = /(?:^|[^\p{L}\p{N}.])\p{Lu}$/u;
const NUMBER = /(?:^|[^\p{L}\p{N}])(?:artt?|nn?|nr|pagg?|pp?|figg?|tav|voll?|cap|v|no)$/iu;
const ITEM = /(?:^|\n)\s*\d{1,3}$/;
function closes(text, at, mark) {
  if (/^\n/.test(mark)) return true;
  if (!/^[.!?…]/.test(mark)) return false;
  const next = (/^(?:[^\S\n]|[«»"“”‘’'()[\]–—-])*([^\n])/.exec(text.slice(at + mark.length)) || [])[1] || '';
  if (/\p{Ll}/u.test(next)) return false;
  const before = (at > 12 ? '·' : '') + text.slice(Math.max(0, at - 12), at);
  return mark !== '.' || !(TITLE.test(before) || INITIAL.test(before) || ITEM.test(before) || (/\d/.test(next) && NUMBER.test(before)));
}
/** Quanto dura una parte del testo, all'incirca in sillabe: i gruppi di vocali; ogni cifra ne vale due («1348»). */
function weight(t) {
  const plain = t.normalize('NFD').replace(/\p{M}/gu, '');
  return (plain.match(/[aeiouy]+/gi) || []).length + 2 * (plain.match(/\d/g) || []).length || Math.max(1, (plain.match(/\p{L}/gu) || []).length / 2.5);
}
/** Le parti fra un segno e l'altro: dopo un punto (closes) una pausa c'è quasi sempre, dopo una virgola o un trattino spesso. */
function pieces(text) {
  const out = [], re = /[.!?…]+[»"”’')\]]*(?=\s|$)|[,;:]+(?=\s|$)|\s[–—-]+(?=\s)|\n+/g;
  let at = 0;
  const add = (to, closed, line) => {
    const t = text.slice(at, to);
    if (LETTER.test(t)) out.push({ from: at, to, weight: weight(t), closed });
    else {
      if (closed && out.length) out[out.length - 1].closed = true;
      if (!line) return; // segni senza parole (un trattino, i puntini): vanno con ciò che segue
    }
    at = to;
  };
  for (let m; (m = re.exec(text));) add(m.index + m[0].length, closes(text, m.index, m[0]), m[0].startsWith('\n'));
  add(text.length, true, true);
  if (out.length) out[out.length - 1].closed = true;
  return out;
}
/** Le frasi di un testo: [{ s, e }], posizioni senza gli spazi ai bordi. Anche un a capo chiude la frase. */
export function sentences(text) {
  const out = [];
  let from = null;
  for (const p of pieces(text)) {
    if (from == null) from = p.from;
    if (!p.closed) continue;
    const t = text.slice(from, p.to), s = from + t.search(/\S/);
    out.push({ s, e: s + t.trim().length });
    from = null;
  }
  return out;
}

// ------------------------------------------------------------------ la voce
const FRAME = 0.01;      // secondi: passo con cui si misura il livello
const MIN_PAUSE = 0.12;  // una pausa più breve è dentro una parola
const MIN_VOICE = 0.06;  // un suono isolato più breve è un clic (come in levels.js)
const EDGE_CLICK = 0.12; // ai bordi anche uno un po' più lungo: è il tasto con cui si è cominciato o finito
const MIN_BREATH = 0.1;  // un respiro è più lungo di così, ed è staccato di altrettanto da ciò che lo precede (altrimenti è la fine di una parola)

/** I tratti uguali a «what» in una fila di sì e no: [[da, a]], «a» escluso. */
function runs(flags, what) {
  const out = [];
  for (let i = 0; i < flags.length;) {
    let j = i;
    while (j < flags.length && flags[j] === flags[i]) j++;
    if (flags[i] === what) out.push([i, j]);
    i = j;
  }
  return out;
}

/**
 * In questo tratto (campioni) c'è almeno una vocale? Una vocale si ripete uguale 70-500 volte al secondo; un respiro, un fruscio, una
 * pagina che si gira no. Si guarda il suono sotto i 2 kHz, a finestre di 40 ms.
 */
function hasVowel(channels, rate, a, z) {
  const by = Math.max(1, Math.round(rate / 4000)), n = Math.floor((z - a) / by), x = new Float32Array(n), win = Math.round(0.04 * rate / by), low = Math.round(rate / by / 500), high = Math.round(rate / by / 70);
  for (let i = 0; i < n; i++) { let s = 0; for (const d of channels) for (let k = 0; k < by; k++) s += d[a + i * by + k]; x[i] = s; }
  let found = 0;
  for (let t = 0; t + win + high <= n; t += Math.round(win / 4)) {
    let best = 0;
    for (let lag = low; lag <= high; lag++) {
      let xy = 0, xx = 1e-12, yy = 1e-12;
      for (let i = t; i < t + win; i++) { xy += x[i] * x[i + lag]; xx += x[i] * x[i]; yy += x[i + lag] * x[i + lag]; }
      best = Math.max(best, xy / Math.sqrt(xx * yy));
    }
    found = best > 0.6 ? found + 1 : 0;
    if (found >= 2) return true;
  }
  return false;
}

/**
 * Dove si sente la voce in una registrazione (canali Float32Array, frequenza): start, end e pauses ([{ a, b }]) in secondi; before e after,
 * il silenzio che c'è davvero prima e dopo (fino al bordo, o al clic di un tasto); empty se non si sente nessuno.
 * La soglia è quella di analyzeTake (levels.js): 12 dB sopra il rumore di fondo, ma almeno 30 dB sotto i momenti più forti.
 */
export function voiceMap(channels, rate) {
  const step = Math.max(1, Math.round(FRAME * rate)), n = Math.floor(channels[0].length / step), dt = step / rate, duration = channels[0].length / rate;
  const db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const d of channels) for (let k = i * step; k < (i + 1) * step; k++) s += d[k] * d[k];
    db[i] = 10 * Math.log10(s / (step * channels.length) + 1e-12);
  }
  const sorted = Float32Array.from(db).sort(), max = n ? sorted[n - 1] : -120;
  const limit = Math.max(-60, Math.min(max - 30, sorted[Math.floor(n * 0.1)] + 12));
  const none = { duration, dt, db, limit, start: 0, end: duration, before: 0, after: 0, pauses: [], empty: true };
  if (max < -54) return none;
  // I respiri stanno fra una frase e l'altra, e fanno parte della pausa: più piano della voce, senza vocali.
  const quiet = sorted[Math.floor(n * 0.95)] - 6, breath = ([i, j], prev) => {
    if ((j - i) * dt < MIN_BREATH || (prev && (i - prev[1]) * dt < MIN_BREATH)) return false;
    for (let k = i; k < j; k++) if (db[k] > quiet) return false;
    return !hasVowel(channels, rate, i * step, j * step);
  };
  let parts = [], sound = null; // i tratti di voce: [da, a, quanto se ne sente]; un suono a ridosso di un altro sta con lui
  for (const run of runs(Array.from(db, v => v > limit), true)) {
    if (breath(run, sound)) continue;
    const [i, j] = sound = run, last = parts[parts.length - 1];
    if (last && (i - last[1]) * dt < MIN_PAUSE) { last[1] = j; last[2] += j - i; } else parts.push([i, j, j - i]);
  }
  const clicks = parts.filter(p => p[2] * dt < MIN_VOICE);
  parts = parts.filter(p => !clicks.includes(p));
  const key = ([i, j]) => (j - i) * dt < EDGE_CLICK && !hasVowel(channels, rate, i * step, j * step); // «fret-ta»: l'ultima sillaba è breve e staccata, ma ha la sua vocale
  while (parts.length > 1 && key(parts[0])) clicks.push(parts.shift());
  while (parts.length > 1 && key(parts[parts.length - 1])) clicks.push(parts.pop());
  if (!parts.length) return none;
  const first = parts[0][0], last = parts[parts.length - 1][1];
  const before = first - Math.max(0, ...clicks.filter(c => c[1] <= first).map(c => c[1])), after = Math.min(n, ...clicks.filter(c => c[0] >= last).map(c => c[0])) - last;
  const pauses = parts.slice(1).map((p, k) => ({ a: parts[k][1] * dt, b: p[0] * dt }));
  return { duration, dt, db, limit, start: first * dt, end: last * dt, before: before * dt, after: after * dt, pauses, empty: false };
}

// ------------------------------------------------------------------ dove cadono le frasi
// Si mettono in fila tutti i segni del testo e tutte le pause della voce. Una virgola può non avere una pausa, un punto l'ha quasi
// sempre; una pausa può non avere un segno (un'esitazione). Vince la fila più verosimile: per ogni passo quanto testo e quanta voce
// si consumano, e quanto è lunga la pausa. I valori vengono da letture simulate, dalla più sciolta alla più incerta (SVILUPPO).
const PAUSE = { closed: [Math.log(0.6), 0.55], open: [Math.log(0.28), 0.6], stray: [Math.log(0.35), 0.75] }; // durata: media e scarto (logaritmi)
const SKIP = { closed: 0.05, open: 0.3 }, STRAY = 0.12;   // quanto spesso un segno è senza pausa, e una pausa senza segno
const LOOK_SIGNS = 12, LOOK_PAUSES = 40;                   // quanto indietro si guarda: di più non serve, e nelle take lunghe costerebbe troppo
const surprise = (x, [mu, sd]) => { const z = (Math.log(x) - mu) / sd; return 0.5 * z * z + Math.log(sd); };
const sums = list => list.reduce((acc, x) => { acc.push(acc[acc.length - 1] + x); return acc; }, [0]);

/** La pausa che separa ogni frase dalla successiva: il suo posto in map.pauses, o null se le due sono state lette attaccate. */
export function sentencePauses(map, text) {
  const parts = pieces(text), signs = parts.length - 1, P = map.pauses, n = P.length;
  if (signs < 1) return [];
  const syll = sums(parts.map(p => p.weight)), all = syll[parts.length];
  const spoken = [0];                                      // voce, senza le pause, fino a ogni pausa
  P.forEach((p, j) => spoken.push(spoken[j] + p.a - (j ? P[j - 1].b : map.start)));
  spoken.push(spoken[n] + map.end - (n ? P[n - 1].b : map.start));
  const share = spoken.map((v, j) => spoken.slice(0, j).map(u => Math.log(Math.max(1e-4, (v - u) / spoken[n + 1])))), long = P.map(p => p.b - p.a);
  const stray = sums(long.map(l => surprise(l, PAUSE.stray) - Math.log(STRAY))), skipped = sums(parts.slice(0, signs).map(p => -Math.log(p.closed ? SKIP.closed : SKIP.open)));
  const at = (i, j) => { const k = parts[i - 1].closed ? 'closed' : 'open'; return surprise(long[j - 1], PAUSE[k]) - Math.log(1 - SKIP[k]); };
  const cost = Array.from({ length: signs + 2 }, () => new Float64Array(n + 2).fill(Infinity)), back = cost.map(() => new Int32Array(n + 2)); // back: il passo prima (segno e pausa, in un numero solo)
  cost[0][0] = 0;
  const lookI = Math.max(LOOK_SIGNS, 4 * Math.ceil((signs + 1) / (n + 1))), lookJ = Math.max(LOOK_PAUSES, 4 * Math.ceil((n + 1) / (signs + 1)));
  const reach = (i, j, own) => {
    const spent = share[j];
    let best = Infinity;
    for (let a = Math.max(0, i - lookI); a < i; a++) {
      const w = syll[i] - syll[a], sd = Math.sqrt(0.14 ** 2 + 0.55 ** 2 / (w + 1)), expected = Math.log(w / all), more = skipped[i - 1] - skipped[a] + Math.log(sd) + own + stray[j - 1], before = cost[a];
      for (let b = Math.max(a ? 1 : 0, j - lookJ), end = a ? j : Math.min(1, j); b < end; b++) { // dall'inizio (0, 0) si parte insieme
        const z = (spent[b] - expected) / sd, c = before[b] + 0.5 * Math.min(z * z, 40) - stray[b] + more;
        if (c < best) { best = c; back[i][j] = a * (n + 2) + b; }
      }
    }
    cost[i][j] = best;
  };
  for (let i = 1; i <= signs; i++) for (let j = 1; j <= n; j++) reach(i, j, at(i, j));
  reach(signs + 1, n + 1, 0);
  const found = new Map();
  for (let p = back[signs + 1][n + 1]; p; p = back[Math.floor(p / (n + 2))][p % (n + 2)]) found.set(Math.floor(p / (n + 2)), p % (n + 2) - 1);
  return parts.slice(0, signs).flatMap((p, i) => (p.closed ? [found.get(i + 1) ?? null] : []));
}

// ------------------------------------------------------------------ ciò che si sceglie
const plain = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Accosta le frasi lette a quelle di adesso: [{ read: [prima, ultima], now: [prima, ultima], same }]. same: le parole sono le stesse. */
function pairs(read, now) {
  const A = read.map(plain), B = now.map(plain), n = A.length, m = B.length;
  const best = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) best[i][j] = A[i] === B[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const out = [];
  // Fra due frasi rimaste uguali: se sono tante quante prima si corrispondono a una a una, altrimenti sono una cosa sola. Una frase
  // tolta, o aggiunta, va con quella che la precede (con la prima che c'è, se è in testa).
  const add = (i0, i1, j0, j1, same = false) => out.push({ read: [i0, i1], now: [j0, j1], same });
  const between = (i0, i1, j0, j1) => {
    const x = i1 - i0, y = j1 - j0, last = out[out.length - 1];
    if (x && x === y) for (let k = 0; k < x; k++) add(i0 + k, i0 + k, j0 + k, j0 + k);
    else if (x && y) add(i0, i1 - 1, j0, j1 - 1);
    else if (last && (x || y)) { last.read[1] = i1 - 1; last.now[1] = j1 - 1; last.same = false; }
  };
  let i0 = 0, j0 = 0;
  for (let i = 0, j = 0; i <= n && j <= m;) {
    if (i < n && j < m && A[i] === B[j]) {
      between(i0, i, j0, j);
      if (out.length) add(i, i, j, j, true); else add(i0, i, j0, j, i0 === i && j0 === j);
      i0 = ++i; j0 = ++j;
    } else if (i < n && (j === m || best[i + 1][j] >= best[i][j + 1])) i++;
    else if (j < m) j++;
    else break;
  }
  between(i0, n, j0, m);
  return out;
}

/**
 * Ciò che di una take si può rifare: in fila, ogni parte con le frasi del testo di adesso (now: [prima, ultima]), quelle lette allora
 * (read), le pause che la chiudono (from e to: il loro posto in map.pauses; -1 e map.pauses.length sono i bordi della take), e se le
 * parole sono ancora quelle (same). Di solito una parte è una frase; frasi lette attaccate, o che non si corrispondono più, stanno insieme.
 */
export function partsOf(map, read, now) {
  const text = [read, now].map(t => sentences(t).map(({ s, e }) => t.slice(s, e))), pauses = sentencePauses(map, read), out = [];
  if (map.empty || !text[0].length || !text[1].length) return out;
  const edge = i => (i < 0 ? -1 : i >= pauses.length ? map.pauses.length : pauses[i]);
  for (const p of pairs(...text)) {
    const last = out[out.length - 1], from = edge(p.read[0] - 1), to = edge(p.read[1]);
    if (last && from === null) Object.assign(last, { now: [last.now[0], p.now[1]], read: [last.read[0], p.read[1]], same: last.same && p.same, to }); else out.push({ ...p, from, to });
  }
  return out;
}
/** Il testo letto in una take dopo averne rifatto le parti da first a last: quello di allora, con lì le frasi di adesso. */
export function reread(parts, read, now, first, last) {
  if (parts.every((p, i) => p.same || (i >= first && i <= last))) return now;
  const A = sentences(read), B = sentences(now), a = parts[first], z = parts[last];
  return read.slice(0, A[a.read[0]].s) + now.slice(B[a.now[0]].s, B[z.now[1]].e) + read.slice(A[z.read[1]].e);
}
/** La parte che si sente a un certo istante della take (nella pausa fra due, quella appena finita). */
export const partAt = (parts, map, t) => Math.max(0, parts.findLastIndex(p => t >= spanOf(map, p).a - 0.15));
/** L'inizio e la fine, in secondi, di ciò che sta fra due pause. */
export const spanOf = (map, { from, to }) => ({ a: from < 0 ? map.start : map.pauses[from].b, b: to >= map.pauses.length ? map.end : map.pauses[to].a });

// ------------------------------------------------------------------ la voce nuova al posto di quella di prima
const KEEP = { before: 0.25, after: 0.4 }; // quanto silenzio si porta con sé la voce nuova: i margini di trimProposal (levels.js)
const FADE = 0.04;       // le due parti si sovrappongono per tanto: abbastanza da non sentire uno scatto, troppo poco per sentire due voci
const RANGE = 4, MOST = 9, PEAK = 0.97;    // dB, dB, ampiezza (vedi volume)

/** Livello della voce (senza le pause) fra due istanti, o fuori da loro: dB, o null se se ne sente troppo poca. */
function loudness(map, a, b, outside = false) {
  let s = 0, n = 0;
  for (let i = 0; i < map.db.length; i++) { const t = (i + 0.5) * map.dt; if (map.db[i] > map.limit && t > map.start && t < map.end && (t > a && t < b) !== outside) { s += 10 ** (map.db[i] / 10); n++; } }
  return n * map.dt >= (outside ? 1 : 0.05) ? 10 * Math.log10(s / n) : null;
}
/** Di quanto alzare o abbassare la voce nuova: verso il livello di ciò che sostituisce, ma senza ripeterlo se stonava con il resto. */
function volume(map, a, b, voice, peak) {
  const was = loudness(map, a, b), rest = loudness(map, a, b, true), is = loudness(voice, voice.start, voice.end);
  if (was == null || is == null) return 1;
  const want = rest == null ? was : Math.max(rest - RANGE, Math.min(rest + RANGE, was));
  return Math.min(10 ** (Math.max(-MOST, Math.min(MOST, want - is)) / 20), PEAK / Math.max(peak, 1e-6));
}
/** A quanto dalla voce tagliare (secondi): nel punto più quieto delle due registrazioni, vicino a «keep» se ce n'è più d'uno. */
function cutAt(keep, most, sides) {
  const top = Math.max(0, most);
  let best = Math.min(keep, top), least = Infinity;
  for (let k = Math.min(0.03, top); k <= top + 1e-9; k += FRAME) {
    const c = sides.reduce((s, [map, t, by]) => { let m = -120; for (let d = 0; d < FADE; d += FRAME) m = Math.max(m, map.db[Math.floor((t + by * (k - d)) / map.dt)] ?? -120); return s + Math.max(m, map.limit - 12); }, 12 * Math.abs(k - keep));
    if (c < least) { least = c; best = k; }
  }
  return best;
}

/**
 * Mette una voce nuova al posto di ciò che sta fra due pause. take: { channels, rate, map }; voice: { channels, rate, map }, alla stessa
 * frequenza. Le pause restano lunghe com'erano, perché ognuna delle due parti ne porta un pezzo. Restituisce la take intera, con tanti
 * canali quanti ne aveva: la voce nuova va da «at» a «now», e ciò che nella take di prima veniva dopo «was» ora viene dopo «now».
 * cuts: dove sono le due giunte.
 */
export function splice(take, { from, to }, voice) {
  const { channels, rate, map } = take, y = voice.channels[0], v = voice.map, { a, b } = spanOf(map, { from, to }), S = t => Math.round(t * rate);
  const before = from < 0 ? a : a - map.pauses[from].a, after = to >= map.pauses.length ? map.duration - b : map.pauses[to].b - b;
  const k0 = cutAt(KEEP.before, Math.min(0.7 * before, v.before), [[map, a, -1], [v, v.start, -1]]);
  const k1 = cutAt(KEEP.after, Math.min(0.7 * after, v.after), [[map, b, 1], [v, v.end, 1]]);
  const x0 = S(a - k0), x1 = Math.min(channels[0].length, S(b + k1)), y0 = Math.max(0, S(v.start - k0)), y1 = Math.min(y.length, S(v.end + k1)), N = y1 - y0;
  let peak = 0;
  for (let i = y0; i < y1; i++) peak = Math.max(peak, Math.abs(y[i]));
  const gain = volume(map, a, b, v, peak), fade = k => Math.min(S(Math.max(0.005, Math.min(FADE, k))), N >> 1);
  const f0 = Math.min(fade(k0), channels[0].length - x0), f1 = Math.min(fade(k1), x1);
  // La voce sta nei canali della take come ci stava: tutta da una parte, se era tutta da una parte.
  const share = channels.map(c => { let s = 1e-12; for (let i = S(a); i < S(b); i++) s += c[i] * c[i]; return s; }), mean = share.reduce((s, e) => s + e, 0) / share.length;
  const out = channels.map((x, c) => {
    const g = gain * Math.sqrt(share[c] / mean), z = new Float32Array(x0 + N + x.length - x1);
    z.set(x.subarray(0, x0));
    for (let i = 0; i < N; i++) z[x0 + i] = y[y0 + i] * g;
    z.set(x.subarray(x1), x0 + N);
    for (let i = 0; i < f0; i++) { const t = (i + 0.5) / f0 * Math.PI / 2; z[x0 + i] = x[x0 + i] * Math.cos(t) + z[x0 + i] * Math.sin(t); }
    for (let i = 0; i < f1; i++) { const t = (i + 0.5) / f1 * Math.PI / 2, q = x0 + N - f1 + i; z[q] = z[q] * Math.cos(t) + x[x1 - f1 + i] * Math.sin(t); }
    return z;
  });
  return { channels: out, rate, at: a, was: b, now: b + (out[0].length - channels[0].length) / rate, gain, cuts: [x0 / rate, (x0 + N) / rate] };
}

// ------------------------------------------------------------------ che cosa far sentire intorno
/** Il punto più vicino a «want» fra quelli che vanno bene; se non ce n'è, «want». */
const nearest = (list, want, ok) => list.filter(ok).sort((x, y) => Math.abs(x - want) - Math.abs(y - want))[0] ?? want;
/** La fine di ciò che precede: circa 2,5 s, cominciando dove la voce riprende dopo una pausa. Null se non c'è nulla prima. */
export function leadIn(map, from) {
  if (from < 0) return null;
  const end = map.pauses[from].a, a = nearest([map.start, ...map.pauses.slice(0, from).map(p => p.b)], end - 2.5, t => end - t >= 1.5 && end - t <= 4);
  return { a: Math.max(0, Math.max(map.start, a) - 0.05), b: Math.min(map.pauses[from].b, end + 0.3) };
}
/** L'inizio di ciò che segue: circa 2 s, fino a una pausa. Null se non c'è nulla dopo. */
export function leadOut(map, to) {
  if (to >= map.pauses.length) return null;
  const start = map.pauses[to].b, b = nearest([map.end, ...map.pauses.slice(to + 1).map(p => p.a)], start + 2, t => t - start >= 1.2 && t - start <= 3.5);
  return { a: start, b: Math.min(map.duration, Math.min(map.end, b) + 0.15) };
}
