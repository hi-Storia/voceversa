// Hi-Storia Studio — «Adatta alla voce»: proposta di curva per un ambiente o un effetto.
//
// Ricerca: docs/studio/trattamenti/05-adatta-alla-voce.md. La proposta:
//   1. si ascolta la traccia Voce com'è nel montaggio (tagli, volumi, curve, M della traccia;
//      il «solo» è un aiuto d'ascolto e non conta) nel tratto della clip;
//   2. si cercano i tratti in cui il segnale è attivo: blocchi di 20 ms sopra una soglia che si
//      adatta al materiale. È energia del segnale, non riconoscimento del parlato: anche un colpo
//      forte sulla traccia Voce conta;
//   3. da quei tratti nasce un tetto (100% nelle pause, −N dB sotto la voce, rampe di 0,4 s prima
//      e 0,6 s dopo); la curva proposta è il minimo fra la curva attuale e il tetto (strategia C):
//      dove l'ambiente era già più basso resta com'è, le dissolvenze e i silenzi voluti restano,
//      applicarla due volte non cambia nulla. È fatta di punti ordinari, modificabili.

const FRAME = 0.02;            // s
const MERGE = 1.2;             // pause più brevi non fanno risalire l'ambiente
const MIN_RUN = 0.15;          // tratti attivi più brevi si ignorano (clic, schiocchi)
export const ATTACK = 0.4, RELEASE = 0.6;
export const ADAPT_DB = [6, 8, 12];
export const ADAPT_DEFAULT_DB = 8;
const ANALYSIS_RATE = 16000;

const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))]; };

/**
 * Tratti in cui il segnale x (campioni a rate Hz) è attivo, in secondi dall'inizio di x.
 * Soglia: max(−50, min(P95 − 30, P10 + 10)) dBFS sui blocchi di 20 ms non silenziosi.
 */
export function signalIntervals(x, rate, { merge = MERGE, minRun = MIN_RUN } = {}) {
  const n = Math.round(FRAME * rate), f = [];
  for (let i = 0; i + n <= x.length; i += n) { let s = 0; for (let j = i; j < i + n; j++) s += x[j] * x[j]; f.push(s > 0 ? 10 * Math.log10(s / n) : -200); }
  const live = f.filter(v => v > -100);
  if (!live.length) return { iv: [], threshold: null };
  const th = Math.max(-50, Math.min(pct(live, 0.95) - 30, pct(live, 0.10) + 10));
  let iv = [], s = -1;
  f.forEach((v, i) => { if (v > th && s < 0) s = i; if ((v <= th || i === f.length - 1) && s >= 0) { iv.push([s * FRAME, (i + (v > th ? 1 : 0)) * FRAME]); s = -1; } });
  iv = iv.filter(([a, b]) => b - a >= minRun);
  const out = [];
  for (const [a, b] of iv) { const l = out[out.length - 1]; if (l && a - l[1] < merge) l[1] = b; else out.push([a, b]); }
  return { iv: out, threshold: th };
}

const val = (pts, t) => {
  if (!pts.length) return 1;
  if (t <= pts[0].t) return pts[0].v;
  for (let i = 1; i < pts.length; i++) if (t <= pts[i].t) { const a = pts[i - 1], b = pts[i]; return b.t === a.t ? b.v : a.v + (b.v - a.v) * (t - a.t) / (b.t - a.t); }
  return pts[pts.length - 1].v;
};
const dropCollinear = pts => pts.filter((p, i) => { if (i === 0 || i === pts.length - 1) return true; const a = pts[i - 1], b = pts[i + 1]; return Math.abs(val([a, b], p.t) - p.v) > 1e-4; });
// Stessa precisione dei punti salvati (model.js, cleanEnvelope: millisecondi, millesimi, punti
// distanti almeno 10 ms): la proposta si salva com'è, e riproposta sulla curva salvata non cambia.
const MIN_GAP = 0.01;
const tidy = pts => {
  const o = [];
  for (const p of pts) {
    const q = { t: Math.round(p.t * 1000) / 1000, v: Math.round(Math.min(1, Math.max(0, p.v)) * 1000) / 1000 };
    const l = o[o.length - 1];
    if (l && Math.round((q.t - l.t) * 1000) < MIN_GAP * 1000) { if (q.v < l.v) l.v = q.v; } else o.push(q);
  }
  return dropCollinear(o);
};

/** Tetto fra t0 e t1 dai tratti attivi iv (stesso asse). Due tratti più vicini di ATTACK + RELEASE non fanno risalire. */
export function capPoints(iv, t0, t1, db) {
  const low = Math.pow(10, -db / 20), merged = [];
  for (const [s, e] of iv) { const l = merged[merged.length - 1]; if (l && s - ATTACK <= l[1] + RELEASE) l[1] = Math.max(l[1], e); else merged.push([s, e]); }
  const all = [];
  for (const [s, e] of merged) all.push({ t: s - ATTACK, v: 1 }, { t: s, v: low }, { t: e, v: low }, { t: e + RELEASE, v: 1 });
  const at = t => (all.length ? val(all, t) : 1);
  const pts = [{ t: t0, v: at(t0) }, ...all.filter(p => p.t > t0 + 1e-9 && p.t < t1 - 1e-9), { t: t1, v: at(t1) }];
  return tidy(pts);
}

/**
 * Strategia C: minimo di due spezzate fra t0 e t1 (vertici di entrambe più gli incroci). Dove la
 * curva supera il tetto di meno di TOL (arrotondamenti dei punti salvati) resta com'è: così
 * riapplicare la proposta a una curva già adattata non aggiunge punti.
 */
const TOL = 0.003;
export function minCurve(E, K, t0, t1) {
  const E1 = E.length ? E : [{ t: t0, v: 1 }, { t: t1, v: 1 }];
  const ts = [...new Set([t0, t1, ...E1.map(p => p.t), ...K.map(p => p.t)].filter(t => t >= t0 - 1e-9 && t <= t1 + 1e-9))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    out.push({ t, v: val(E1, t) <= val(K, t) + TOL ? val(E1, t) : val(K, t) });
    if (i < ts.length - 1) {
      const u = ts[i + 1], d0 = val(E1, t) - val(K, t), d1 = val(E1, u) - val(K, u);
      if ((d0 > TOL && d1 < 0) || (d0 < 0 && d1 > TOL)) { const x = t + (u - t) * d0 / (d0 - d1); out.push({ t: x, v: val(E1, x) }); }
    }
  }
  return tidy(out);
}

/**
 * Tratti attivi della voce durante la clip c, in secondi della composizione.
 * render: (timeline, buffers, rate) → AudioBuffer (il motore dell'app); buffersOf: timeline → Map.
 */
export async function voiceActivity(timeline, c, { render, buffersOf }) {
  const t0 = Math.max(0, c.start - 2), t1 = c.start + c.duration + 2;
  const mute = (timeline.mix && timeline.mix.mute) || {};
  const voices = mute.voce ? [] : timeline.clips.filter(x => x.track === 'voce' && x.source && !x.missing && x.start < t1 && x.start + x.duration > t0);
  if (!voices.length) return { iv: [], threshold: null, voices: 0 };
  const tl = {
    duration: t1 - t0,
    clips: voices.map(x => ({ ...x, start: x.start - t0 })),
    mix: { ...timeline.mix, solo: {}, mute: {}, effetti: 0, ambienti: 0, master: 1, normGainDb: 0 },
    post: null
  };
  const out = await render(tl, await buffersOf(tl), ANALYSIS_RATE);
  const r = signalIntervals(out.getChannelData(0), ANALYSIS_RATE);
  return { iv: r.iv.map(([a, b]) => [a + t0, b + t0]), threshold: r.threshold, voices: voices.length };
}

/**
 * Curva proposta sull'asse del materiale della clip (punti visibili; quelli nella parte tagliata
 * restano a parte). E: punti attuali visibili; iv: tratti attivi (composizione); db: attenuazione.
 */
export function proposal(c, E, iv, db) {
  const a = c.offset || 0, b = a + c.duration, toU = s => a + (s - c.start);
  const K = capPoints(iv.map(([s, e]) => [toU(s), toU(e)]), a, b, db);
  return minCurve(E, K, a, b);
}

/** Le due curve sono praticamente uguali fra t0 e t1 (scarto massimo sotto 0,3 punti percentuali). */
export function sameShape(E, P, t0, t1) {
  const E1 = E.length ? E : [{ t: t0, v: 1 }], P1 = P.length ? P : [{ t: t0, v: 1 }];
  for (let t = t0; t <= t1 + 1e-9; t += 0.01) if (Math.abs(val(E1, t) - val(P1, t)) > TOL) return false;
  return true;
}
