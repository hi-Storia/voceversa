import { uiText } from './i18n.js';
// Hi-Storia Studio — Volume nel tempo: editor della curva di volume di una clip.
//
// Modello (model.js): edits[id].env = { points: [{ t, v }], src }
//   t  secondi sull'asse del MATERIALE (u = offset + (s − start)): la curva segue la clip
//      quando si sposta e non si riscala quando la si taglia;
//   v  ampiezza 0..1 (100% = volume della clip invariato), interpolata linearmente;
//      prima del primo punto e dopo l'ultimo vale il punto estremo.
// La curva moltiplica il resto: volume della clip, volume della traccia, abbassamento
// automatico degli ambienti. Non sostituisce nessuno di questi controlli.
//
// Dissolvenze (dal 07/12/2026): sono forme della curva. «Entrata graduale», «Uscita
// graduale» & C. generano punti ordinari, visibili e modificabili; nessuna dissolvenza
// parametrica nuova. Una curva salvata da qui porta env.fades = 'curva' («la curva possiede
// le dissolvenze», model.js applyEdit): le durate fadeIn/fadeOut restano nei dati ma non
// attenuano più, salvo il micro-attacco tecnico contro i clic.
// Tre casi per clip (curveOf):
//   'curva'       la curva possiede le dissolvenze: si vedono solo i punti;
//   'nuovo'       nessun marcatore, ma ogni dissolvenza espressiva (> 0,05 s, generata o del
//                 sistema precedente) cade dove la curva è costante: si mostra come punti
//                 (virtuali) e diventa punti veri, a suono identico, alla prima modifica;
//   'precedente'  una dissolvenza del sistema precedente non è riproducibile con i punti:
//                 resta com'è, con un avviso; «Passa alla curva» è una scelta esplicita.
//
// Geometria verticale (dal 09/12/2026): una sola curva, nella metà superiore della forma d'onda.
// Il livello della curva coincide con la tela della forma d'onda; envScale (montage.js) dà l'asse
// (mid: ampiezza 0 e guadagno 0%) e l'unità (unit: px dal 0% al 100%):
//   y = mid − v × unit        v = clamp((mid − y) / unit, 0, 1)
// La stessa conversione per linea, punti, controlli dei bordi, aggiunta, trascinamento, selezione,
// anteprima del risultato e campi; la forma d'onda in modifica usa la stessa unità (fondo scala ×
// guadagno). L'asse orizzontale (tempo) non cambia.
//
// Un gesto = una voce di annulla/ripeti: durante il trascinamento si aggiornano solo
// la vista e l'ascolto in corso; al rilascio la curva entra nel progetto con change().

import { S, $, h, sicon, icon, fmtTime, M, A, loadBuffers, stopPlayback } from './shared.js';
import { change, renderMix, setEdit, editOf, drawWave, clipById, replay, setMixStatus, showGuide, voiceRefAvailable, envScale, startPlayback } from './montage.js';
import { voiceActivity, proposal as adaptCurve, sameShape, ADAPT_DB, ADAPT_DEFAULT_DB } from './adatta.js';
import { ask } from './library.js';

const GAP = M.ENV_MIN_GAP;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const r3 = x => Math.round(x * 1000) / 1000;
const pct = v => `${Math.round(v * 100)}%`;
const sComma = (s, d = 2) => s.toFixed(d).replace('.', uiText(','));

export const envActive = id => !!id && S.montage.envEdit === id;

/** Parte usata del materiale: [a, b] sull'asse della curva. */
const span = c => ({ a: c.offset || 0, b: (c.offset || 0) + c.duration });
/** Istante della composizione di un punto della curva. */
const compTime = (c, t) => c.start + (t - (c.offset || 0));

/** Fattore delle dissolvenze a s secondi dall'inizio della clip (come il motore audio). */
function fadeFactor(c, s) {
  let g = 1;
  if (c.fadeIn > 0 && s < c.fadeIn) g *= Math.max(0, s / c.fadeIn);
  if (c.fadeOut > 0 && s > c.duration - c.fadeOut) g *= Math.max(0, (c.duration - s) / c.fadeOut);
  return g;
}

/** Sotto questa durata una dissolvenza è solo l'attacco automatico contro i clic. */
export const FADE_SHOWN = M.FADE_TECH_MAX;
const NONE = { in: 0, out: 0 };
const fadeName = side => (side === 'in' ? uiText('dissolvenza in entrata') : uiText('dissolvenza in uscita'));

/** Durate delle dissolvenze prima del marcatore (generate o impostate a mano), come nel modello. */
function rawFades(c) {
  const e = editOf(c.id), g = c.gen || {}, half = c.duration / 2;
  return { in: Math.min(e.fadeIn ?? g.fadeIn ?? c.fadeIn ?? 0, half), out: Math.min(e.fadeOut ?? g.fadeOut ?? c.fadeOut ?? 0, half) };
}

/**
 * Una dissolvenza si rappresenta con due punti senza cambiare il suono solo se nel suo
 * tratto la curva è costante: il prodotto di due rampe lineari non è una linea.
 */
function rampFor(c, side, d) {
  const { a, b } = span(c);
  const [r0, r1] = side === 'in' ? [a, a + d] : [b - d, b];
  const pts = c.env || [];
  if (!pts.length) return { ok: true, v: 1, r0, r1, d };
  const v = M.envValue(pts, side === 'in' ? r1 : r0);
  const flat = Math.abs(M.envValue(pts, side === 'in' ? r0 : r1) - v) < 1e-6 && pts.every(p => p.t <= r0 + 1e-6 || p.t >= r1 - 1e-6 || Math.abs(p.v - v) < 1e-6);
  return { ok: flat, v, r0, r1, d };
}
/** Curva con le rampe delle dissolvenze (solo i lati esatti): i punti nel tratto erano tutti a v. */
function withRamps(env, k) {
  const inside = (p, r) => r && p.t >= r.r0 - 1e-6 && p.t <= r.r1 + 1e-6;
  const out = (env || []).filter(p => !inside(p, k.in) && !inside(p, k.out)).map(p => ({ ...p }));
  if (k.in) out.push({ t: k.in.r0, v: 0 }, { t: k.in.r1, v: k.in.v });
  if (k.out) out.push({ t: k.out.r0, v: k.out.v }, { t: k.out.r1, v: 0 });
  return M.cleanEnvelope(out);
}

/**
 * Curva da mostrare e modificare: { pts, mode, residual, fades, ramps }.
 * residual: dissolvenze che restano parametri (solo nel caso 'precedente').
 */
export function curveOf(c) {
  const env = c.env || [];
  if (c.envOwnsFades) return { pts: env, mode: 'curva', residual: NONE, fades: NONE };
  const exp = { in: c.fadeIn > FADE_SHOWN ? c.fadeIn : 0, out: c.fadeOut > FADE_SHOWN ? c.fadeOut : 0 };
  if (!exp.in && !exp.out) return { pts: env, mode: 'nuovo', residual: NONE, fades: NONE };
  const k = { in: exp.in ? rampFor(c, 'in', exp.in) : null, out: exp.out ? rampFor(c, 'out', exp.out) : null };
  if ((k.in && !k.in.ok) || (k.out && !k.out.ok)) return { pts: env, mode: 'precedente', residual: exp, fades: exp, ramps: k };
  return { pts: withRamps(env, k), mode: 'nuovo', residual: NONE, fades: exp, ramps: k };
}
/** Dissolvenze impostate a mano con il sistema precedente (non quelle generate). */
function legacyManual(c) {
  const e = editOf(c.id), g = c.gen || {};
  return ['in', 'out'].filter(sd => { const k = sd === 'in' ? 'fadeIn' : 'fadeOut'; return e[k] != null && e[k] > FADE_SHOWN && Math.abs(e[k] - (g[k] || 0)) > 1e-3; });
}

/** Punti fuori dalla parte usata (conservati, non visibili). */
export function hiddenPoints(c) {
  const { a, b } = span(c);
  return (c.env || []).filter(p => p.t < a - 1e-6 || p.t > b + 1e-6).length;
}

// ------------------------------------------------------------------ disegno
/**
 * Livello della curva sopra la forma d'onda: solo i controlli del volume nel tempo.
 * Dissolvenze e abbassamento automatico non hanno maniglie qui; si vedono solo
 * nell'anteprima facoltativa del risultato («Mostra il risultato»).
 */
export function envOverlay(c, pps, height, pts = curveOf(c).pts, sel = selIndex(c, pts)) {
  const ov = h('div', { class: 'hs-env', 'data-env': c.id, style: `height:${height}px` });
  ov.addEventListener('pointerdown', onEnvDown);
  paint(ov, c, pts, sel, pps, height);
  return ov;
}

function paint(ov, c, pts, sel, pps = S.montage.pps, height = ov.offsetHeight || parseFloat(ov.style.height) || 40) {
  ov.innerHTML = '';
  const W = Math.max(4, c.duration * pps), H = height;
  const { a, b } = span(c);
  const { mid, unit } = envScale(H);
  const y = v => mid - v * unit;
  const x = t => (t - a) * pps;
  const post = S.project.post || {};
  const preview = !!S.montage.envPreview;
  const duck = c.track === 'ambienti' && post.duck && S.timeline ? A.duckIntervals(S.timeline) : [];
  // Anteprima del risultato (facoltativa): tratti della voce appena accennati, mai maniglie.
  if (preview) {
    for (const [s0, e0] of duck) {
      const l = Math.max(0, (s0 - c.start) * pps), r = Math.min(W, (e0 - c.start) * pps);
      if (r > l) ov.append(h('span', { class: 'hs-env-duck', style: `left:${l}px;width:${r - l}px`, title: uiText`Anteprima: qui la voce abbassa automaticamente l'ambiente di ${post.duckDb || 8} dB (Mix e trattamenti)` }));
    }
  }
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'hs-env-svg');
  svg.setAttribute('width', W); svg.setAttribute('height', H);
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('aria-hidden', 'true');
  const line = (cls, points) => { const p = document.createElementNS(NS, 'polyline'); p.setAttribute('class', cls); p.setAttribute('points', points.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ')); svg.append(p); return p; };
  // Asse centrale (tratteggiato): ampiezza 0 della forma d'onda e guadagno 0% della curva.
  // Linea del 100% (punteggiata, più leggera): il guadagno massimo, non il contorno del suono.
  line('hs-env-axis', [[0, y(0)], [W, y(0)]]);
  line('hs-env-ref', [[0, y(1)], [W, y(1)]]);
  // Dissolvenze del sistema precedente non riproducibili con i punti: zone ai bordi con la
  // rampa sottile e il nome. Non si trascinano (vedi «Passa alla curva» nella scheda Clip).
  const residual = curveOf(c).residual;
  for (const side of ['in', 'out']) {
    const d = residual[side] || 0;
    if (d <= FADE_SHOWN || d * pps < 3) continue;
    const x0 = side === 'in' ? 0 : W, x1 = side === 'in' ? d * pps : W - d * pps;
    const zone = document.createElementNS(NS, 'polygon');
    zone.setAttribute('class', 'hs-env-fade');
    zone.setAttribute('points', [[x0, y(1)], [x1, y(1)], [x0, y(0)]].map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' '));
    svg.append(zone);
    line('hs-env-fade-ramp', [[x0, y(0)], [x1, y(1)]]);
    const label = `${side === 'in' ? uiText('Entrata') : uiText('Uscita')} ${sComma(d, 1)} s`;
    ov.append(h('span', { class: 'hs-env-fade-tag hs-env-fade-tag-' + side, 'data-fade': side, style: side === 'in' ? 'left:14px' : 'right:14px', title: uiText`Dissolvenza del sistema precedente, in ${side === 'in' ? uiText('entrata') : uiText('uscita')}: ${sComma(d)} s dal ${side === 'in' ? uiText('bordo iniziale') : uiText('bordo finale')}. Resta com'è; «Passa alla curva» (scheda Clip) la trasforma in punti` }, label));
  }
  const n = pts.length;
  // Tratti «mantenuti»: prima del primo punto e dopo l'ultimo la curva vale il punto estremo
  // fino al bordo della clip. Si disegnano tratteggiati, così non sembrano un pezzo di curva
  // senza controllo; i punti oltre il bordo (parte tagliata) fanno invece proseguire la curva.
  const startHeld = !n || pts[0].t > a + 1e-6, endHeld = !n || pts[n - 1].t < b - 1e-6;
  const sA = startHeld ? (n ? clamp(pts[0].t, a, b) : b) : a;
  const sB = endHeld ? (n ? clamp(pts[n - 1].t, a, b) : a) : b;
  if (!n) line('hs-env-held', [[0, y(1)], [W, y(1)]]);
  else {
    if (startHeld && sA > a) line('hs-env-held', [[x(a), y(pts[0].v)], [x(sA), y(pts[0].v)]]);
    if (sB > sA) line('hs-env-line', M.envRamps(pts, sA, sB).map(([t, v]) => [x(t), y(v)]));
    if (endHeld && sB < b) line('hs-env-held', [[x(sB), y(pts[n - 1].v)], [x(b), y(pts[n - 1].v)]]);
  }
  // Risultato complessivo (curva × dissolvenze precedenti × abbassamento automatico): solo in anteprima.
  if (preview && (residual.in > 0 || residual.out > 0 || duck.length)) {
    const base = n ? pts : [{ t: a, v: 1 }];
    const rc = { duration: c.duration, fadeIn: residual.in, fadeOut: residual.out };
    const val = px => M.envValue(base, a + px / pps) * fadeFactor(rc, px / pps) * (duck.length ? A.duckFactor(c.start + px / pps, duck, post.duckDb || 8) : 1);
    const comb = [];
    for (let px = 0; px < W; px += 2) comb.push([px, y(val(px))]);
    comb.push([W, y(val(W))]);
    line('hs-env-comb', comb);
  }
  // Guida temporale dentro la clip in modifica: prosegue quella che attraversa le tracce
  // (montage.js, showGuide) sotto i punti, che restano sopra e afferrabili.
  if (sel >= 0 && pts[sel] && pts[sel].t >= a - 1e-6 && pts[sel].t <= b + 1e-6) {
    const gl = document.createElementNS(NS, 'line');
    gl.setAttribute('class', 'hs-env-guide');
    gl.setAttribute('x1', x(pts[sel].t).toFixed(1)); gl.setAttribute('x2', x(pts[sel].t).toFixed(1));
    gl.setAttribute('y1', '-16'); gl.setAttribute('y2', String(H + 3));
    svg.append(gl);
  }
  ov.append(svg);
  // Anteprima di «Adatta alla voce»: la proposta tratteggiata (nessuna maniglia); la curva
  // attuale resta visibile, più leggera, oppure si nasconde nella vista «Proposta».
  const ad = adaptOf(c);
  if (ad) {
    svg.classList.add('hs-adapt-' + ad.view);
    if (ad.view !== 'attuale') line('hs-env-prop', visible(c, adaptPoints(c, ad)).map(p => [x(p.t), y(p.v)]));
    return;
  }
  const vis = pts.map((p, i) => [p, i]).filter(([p]) => p.t >= a - 1e-6 && p.t <= b + 1e-6);
  const atEdge = t => vis.find(([p]) => Math.abs(p.t - t) < GAP / 2);
  const handle = (cls, left, top, attrs) => h('span', { class: 'hs-env-pt ' + cls, style: `left:${left}px;top:${top}px`, tabindex: '0', role: 'slider', 'aria-valuemin': '0', 'aria-valuemax': '100', ...attrs });
  // Bordi della clip: due controlli speciali, sempre presenti, esattamente sui bordi, solo in
  // verticale. Pieni se c'è un punto sul bordo, vuoti se il valore è mantenuto (o la curva prosegue).
  for (const [edge, t] of [['start', a], ['end', b]]) {
    const real = atEdge(t);
    const v = real ? real[0].v : n ? M.envValue(pts, t) : 1;
    const name = edge === 'start' ? uiText('Inizio della clip') : uiText('Fine della clip');
    const held = edge === 'start' ? startHeld : endHeld;
    const how = real ? uiText('punto sul bordo') : !n ? uiText('volume costante') : held ? uiText`valore ${edge === 'start' ? uiText('del primo punto mantenuto dall\'inizio') : uiText('dell\'ultimo punto mantenuto fino alla fine')}` : uiText('la curva prosegue nella parte tagliata');
    ov.append(handle('hs-env-edge hs-env-edge-' + edge + (real ? ' hs-env-edge-set' : '') + (real && real[1] === sel ? ' selected' : ''), x(t), y(v), {
      'data-edge': edge, 'data-i': real ? String(real[1]) : null, 'aria-current': real && real[1] === sel ? 'true' : null,
      'aria-label': uiText`${name}, volume ${pct(v)} (${how})`, 'aria-valuenow': String(Math.round(v * 100)), 'aria-valuetext': `${pct(v)} a ${fmtTime(compTime(c, t))}`,
      title: uiText`${name}: ${pct(v)} — ${how}. Trascina in alto o in basso (oppure frecce su/giù)`
    }));
  }
  vis.filter(([p]) => !(Math.abs(p.t - a) < GAP / 2 || Math.abs(p.t - b) < GAP / 2)).forEach(([p, i], k, arr) => {
    ov.append(handle(i === sel ? 'selected' : '', x(p.t), y(p.v), {
      'data-i': String(i), 'aria-label': uiText`Punto ${k + 1} di ${arr.length}`, 'aria-valuenow': String(Math.round(p.v * 100)),
      'aria-valuetext': `${pct(p.v)} a ${fmtTime(compTime(c, p.t))}`, 'aria-current': i === sel ? 'true' : null,
      title: uiText`${pct(p.v)} a ${fmtTime(compTime(c, p.t))} — trascina; Canc elimina il punto`
    }));
  });
  // Valore del punto selezionato accanto al punto: resta dopo il clic, segue tastiera e campi
  // (ogni modifica ridisegna). Durante il trascinamento lo sostituisce .hs-drag-info.
  if (sel >= 0 && pts[sel] && pts[sel].t >= a - 1e-6 && pts[sel].t <= b + 1e-6) {
    const p = pts[sel], px = x(p.t), py = y(p.v);
    // Sopra il punto; sotto se il punto è vicino al bordo superiore (100%).
    const below = py < 30;
    ov.append(h('span', { class: 'hs-env-value' + (below ? ' below' : ''), id: 'hsEnvValue', 'aria-hidden': 'true',
      style: `left:${clamp(px, 34, Math.max(34, W - 34)).toFixed(1)}px;top:${(below ? py + 13 : py - 13).toFixed(1)}px` },
      `${fmtTime(compTime(c, p.t))} · ${pct(p.v)}`));
  }
}

function selIndex(c, pts) {
  const t = S.montage.envSel;
  if (t == null) return -1;
  let best = -1, d = 0.002;
  pts.forEach((p, i) => { if (Math.abs(p.t - t) < d) { best = i; d = Math.abs(p.t - t); } });
  return best;
}

// ------------------------------------------------------------------ gesti
function geom(c, ov) {
  const r = ov.getBoundingClientRect();
  const pps = S.montage.pps, { a, b } = span(c);
  const H = r.height, { mid, unit } = envScale(H);
  return {
    a, b, pps, H,
    uAt: cx => clamp(a + (cx - r.left) / pps, a, b),
    vAt: cy => clamp((mid - (cy - r.top)) / unit, 0, 1),
    perV: unit
  };
}

/** Inserisce un punto (o seleziona quello già lì); una curva vuota parte dal 100% ai due bordi. */
function insertPoint(pts, t, v, a, b) {
  let out = pts.length ? pts.map(p => ({ ...p })) : [{ t: r3(a), v: 1 }, { t: r3(b), v: 1 }];
  const j = out.findIndex(p => Math.abs(p.t - t) < GAP);
  if (j >= 0) return { pts: out, i: j, added: !pts.length };
  out.push({ t: r3(t), v: r3(v) });
  out.sort((p, q) => p.t - q.t);
  return { pts: out, i: out.findIndex(p => p.t === r3(t)), added: true };
}

let info = null, liveAt = 0;
function showInfo(ov, c, p) {
  if (!info) { info = h('div', { class: 'hs-drag-info', role: 'status' }); document.body.append(info); }
  const r = ov.getBoundingClientRect();
  info.style.left = r.left + (p.t - span(c).a) * S.montage.pps - 30 + 'px';
  info.style.top = r.top - 26 + 'px';
  info.textContent = `${fmtTime(compTime(c, p.t))} · ${pct(p.v)}`;
}
export function hideInfo() { if (info) { info.remove(); info = null; } }

/** Ascolto in corso: la curva nuova vale da subito (stesso motore, 30 ms di raccordo). */
function live(c, pts, force = false) {
  if (!S.player || S.player.ended) return;
  const now = performance.now();
  if (!force && now - liveAt < 60) return;
  liveAt = now;
  S.player.setEnvelope({ ...c, env: pts.length ? M.cleanEnvelope(pts) : [{ t: 0, v: 1 }] });
}

function onEnvDown(e) {
  if (e.button !== 0) return;
  // Anteprima della proposta: niente maniglie, niente punti nuovi.
  if (S.montage.adapt && S.montage.adapt.id === e.currentTarget.dataset.env) { e.stopPropagation(); e.preventDefault(); return; }
  e.stopPropagation(); e.preventDefault();
  const ov = e.currentTarget, c = clipById(ov.dataset.env);
  if (!c) return;
  const g = geom(c, ov);
  let pts = curveOf(c).pts.map(p => ({ t: p.t, v: p.v }));
  const ptEl = e.target.closest('.hs-env-pt');
  let i, added = false;
  const lockT = !!(ptEl && ptEl.dataset.edge);
  if (ptEl && ptEl.dataset.i != null) i = +ptEl.dataset.i;
  else {
    const t = lockT ? (ptEl.dataset.edge === 'start' ? g.a : g.b) : g.uAt(e.clientX);
    const v = lockT ? (pts.length ? M.envValue(pts, t) : 1) : g.vAt(e.clientY);
    ({ pts, i, added } = insertPoint(pts, t, v, g.a, g.b));
  }
  const t0 = pts[i].t, v0 = pts[i].v, x0 = e.clientX, y0 = e.clientY;
  let moved = false;
  ov.setPointerCapture(e.pointerId);
  const clipNode = ov.closest('.hs-clip');
  const redraw = () => { paint(ov, c, pts, i); if (clipNode) drawWave(clipNode, waveClip(c, pts)); showGuide(compTime(c, pts[i].t)); };
  if (added) { redraw(); showInfo(ov, c, pts[i]); live(c, pts, true); }
  else { paint(ov, c, pts, i); showGuide(compTime(c, pts[i].t)); }
  const move = ev => {
    if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
    moved = true;
    const lo = Math.max(g.a, i > 0 ? pts[i - 1].t + GAP : -Infinity), hi = Math.min(g.b, i < pts.length - 1 ? pts[i + 1].t - GAP : Infinity);
    // Maiusc: solo in verticale. Un punto sul bordo resta sul bordo.
    const t = lockT || ev.shiftKey || lo > hi ? t0 : clamp(t0 + (ev.clientX - x0) / g.pps, lo, hi);
    pts[i] = { t: r3(t), v: r3(clamp(v0 - (ev.clientY - y0) / g.perV, 0, 1)) };
    redraw(); showInfo(ov, c, pts[i]); live(c, pts);
  };
  const up = () => {
    ov.removeEventListener('pointermove', move); ov.removeEventListener('pointerup', up); ov.removeEventListener('pointercancel', up);
    hideInfo();
    S.montage.envSel = pts[i].t;
    if (moved || added) commit(c, pts);
    else { renderMix(); focusPoint(); }
  };
  ov.addEventListener('pointermove', move); ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
}

/** La forma d'onda durante un gesto: come suonerà dopo il rilascio. */
function waveClip(c, pts) {
  if (curveOf(c).mode === 'precedente') return { ...c, env: pts };
  const { a, b } = span(c), raw = rawFades(c);
  return { ...c, env: pts, ...M.curveFades(pts, a, b, raw.in, raw.out) };
}

/**
 * Salva la curva nel progetto (una voce di annulla/ripeti). Fuori dal caso 'precedente' la
 * curva prende anche le dissolvenze (env.fades = 'curva'); le durate fadeIn/fadeOut restano
 * nei dati, neutralizzate. owns: forza il marcatore (passaggio esplicito alla curva).
 */
function commit(c, pts, { owns, status } = {}) {
  const cur = curveOf(c);
  owns = owns ?? cur.mode !== 'precedente';
  const raw = rawFades(c);
  const hadFades = raw.in > FADE_SHOWN || raw.out > FADE_SHOWN;
  const becomes = owns && !c.envOwnsFades && hadFades; // le dissolvenze diventano punti
  change(() => {
    const clean = M.cleanEnvelope(pts);
    const prev = editOf(c.id).env || null;
    const keep = clean.length || (owns && hadFades);
    setEdit(c.id, { env: keep ? { ...(prev || {}), points: clean, src: (prev && prev.src) || c.source, ...(owns ? { fades: 'curva' } : {}) } : undefined });
  });
  const now = clipById(c.id);
  // Le dissolvenze cambiano insieme alla curva: l'ascolto riparte, perché non resti doppia l'attenuazione.
  if (becomes) replay();
  else if (now) live(now, now.env || [], true);
  if (status) setMixStatus(status);
  else if (becomes && cur.mode === 'nuovo') setMixStatus(uiText('Le dissolvenze di questa clip ora sono punti della curva (stesso suono): restano sul materiale anche se tagli la clip. Annulla con Ctrl+Z.'));
  focusPoint();
}

function focusPoint() {
  const id = S.montage.envEdit;
  if (!id) return;
  const ov = document.querySelector(`.hs-env[data-env="${CSS.escape(id)}"]`);
  const p = ov && (ov.querySelector('.hs-env-pt.selected') || ov.querySelector('.hs-env-pt'));
  if (p) p.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ modalità
export function enterEnv(c) {
  S.montage.envEdit = c.id;
  S.montage.envSel = null;
  S.montage.selected = c.id;
  renderMix();
  revealEnvClip(c.id);
  focusPoint();
}
/** La clip in modifica (riga allargata) resta in vista, anche negli schermi bassi. */
function revealEnvClip(id) {
  const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(id)}"]`), sc = $('#hsScroller');
  if (n && sc) {
    const head = (sc.querySelector('.hs-tl-head') || {}).offsetHeight || 0;
    const r = n.getBoundingClientRect(), v = sc.getBoundingClientRect();
    if (r.top < v.top + head) sc.scrollTop -= v.top + head - r.top + 4;
    else if (r.bottom > v.bottom) sc.scrollTop += r.bottom - v.bottom + 4;
    const labels = (sc.querySelector('.hs-track-labels') || {}).offsetWidth || 0;
    if (n.offsetLeft < sc.scrollLeft || n.offsetLeft > sc.scrollLeft + sc.clientWidth - labels - 60) sc.scrollLeft = Math.max(0, n.offsetLeft - 80);
  }
}
/** Esce dalla modalità (la curva resta); il confronto senza abbassamento automatico finisce qui. */
export function exitEnv(focusClip = true) {
  const id = S.montage.envEdit;
  // Uscire dalla modalità chiude anche la proposta non applicata (la curva resta com'era).
  const heard = S.montage.adapt && S.montage.adapt.view === 'proposta' && S.player && !S.player.ended;
  S.montage.adapt = null;
  S.montage.envEdit = null; S.montage.envSel = null;
  const again = S.montage.noDuck && S.player && !S.player.ended;
  S.montage.noDuck = false;
  renderMix();
  if (again || heard) replay();
  if (focusClip && id) { const n = document.querySelector(`.hs-clip[data-clip="${CSS.escape(id)}"]`); if (n) n.focus({ preventScroll: true }); }
}

// ------------------------------------------------------------------ tastiera
const KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Delete', 'Backspace'];
/**
 * Tasti in modalità Volume nel tempo. Canc elimina il punto (mai la clip); frecce,
 * Pagina su/giù, Inizio/Fine regolano il punto: nessun tasto sposta o taglia la clip.
 */
export function envKey(e) {
  const id = S.montage.envEdit;
  if (!id) return false;
  const c = clipById(id);
  if (!c) { S.montage.envEdit = null; return false; }
  if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (!closeAdapt(false)) exitEnv(true); return true; }
  const inField = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
  if (inField || e.ctrlKey || e.metaKey) return false;
  if (e.target.closest && e.target.closest('#hsDock')) return false;
  if (!KEYS.includes(e.key)) return false;
  e.preventDefault(); e.stopImmediatePropagation();
  if (adaptOf(c)) { setMixStatus(uiText('Anteprima di «Adatta alla voce»: i punti si modificano dopo «Applica» o «Annulla».'), 'warn'); return true; }
  if (e.altKey) return true; // Alt+frecce taglierebbero la clip: qui no.
  const ptEl = e.target.closest && e.target.closest('.hs-env-pt');
  let pts = curveOf(c).pts.map(p => ({ ...p }));
  const { a, b } = span(c);
  let i = ptEl && ptEl.dataset.i != null ? +ptEl.dataset.i : selIndex(c, pts);
  const edge = ptEl && ptEl.dataset.edge;
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (i < 0 || (edge && !(ptEl && ptEl.dataset.i != null))) { setMixStatus(uiText('Volume nel tempo: nessun punto selezionato da eliminare (la clip non si elimina da qui).'), 'warn'); return true; }
    pts.splice(i, 1);
    S.montage.envSel = pts.length ? pts[Math.min(i, pts.length - 1)].t : null;
    commit(c, pts);
    return true;
  }
  if (edge) {
    const t = edge === 'start' ? a : b;
    ({ pts, i } = insertPoint(pts, t, pts.length ? M.envValue(pts, t) : 1, a, b));
  }
  if (i < 0) { setMixStatus(uiText('Volume nel tempo: seleziona un punto (clic o Tab) per regolarlo con la tastiera.'), 'warn'); return true; }
  const p = pts[i];
  const big = e.shiftKey;
  if (e.key === 'ArrowUp') p.v += big ? 0.1 : 0.01;
  else if (e.key === 'ArrowDown') p.v -= big ? 0.1 : 0.01;
  else if (e.key === 'PageUp') p.v += 0.1;
  else if (e.key === 'PageDown') p.v -= 0.1;
  else if (e.key === 'Home') p.v = 1;
  else if (e.key === 'End') p.v = 0;
  else if (!edge) {
    const lo = Math.max(a, i > 0 ? pts[i - 1].t + GAP : -Infinity), hi = Math.min(b, i < pts.length - 1 ? pts[i + 1].t - GAP : Infinity);
    if (lo <= hi) p.t = clamp(p.t + (e.key === 'ArrowLeft' ? -1 : 1) * (big ? 1 : 0.1), lo, hi);
  }
  p.v = r3(clamp(p.v, 0, 1)); p.t = r3(p.t);
  S.montage.envSel = p.t;
  commit(c, pts);
  return true;
}

// ------------------------------------------------------------------ modelli
export const PRESETS = [
  ['costante', uiText('Volume costante'), uiText('Due punti al 100% ai bordi, da modificare')],
  ['entrata', uiText('Entrata graduale'), uiText('Dal silenzio al volume pieno all\'inizio')],
  ['uscita', uiText('Uscita graduale'), uiText('Dal volume pieno al silenzio alla fine')],
  ['entrata-uscita', uiText('Entrata e uscita graduali'), uiText('Sale all\'inizio e scende alla fine')],
  ['voce', uiText('Adatta alla voce'), uiText('Più basso dove si sente la voce, pieno nelle pause: una proposta da vedere e ascoltare prima di applicarla')],
  ['crescendo', uiText('Crescendo'), uiText('Dal 30% al 100% lungo tutta la clip')]
];

/**
 * Punti del modello adattati alla durata della clip (sull'asse del materiale).
 * fadeAs: { in, out } durate delle dissolvenze da trasformare nella curva.
 */
export function presetPoints(kind, c, fadeAs = {}) {
  const { a, b } = span(c), D = c.duration;
  const ramp = (f, frac) => Math.min(f > 0 ? f : Math.min(2, D * frac), D / 2);
  switch (kind) {
    case 'costante': return [{ t: a, v: 1 }, { t: b, v: 1 }];
    case 'entrata': { const r = ramp(fadeAs.in, 0.25); return [{ t: a, v: 0 }, { t: a + r, v: 1 }, { t: b, v: 1 }]; }
    case 'uscita': { const r = ramp(fadeAs.out, 0.25); return [{ t: a, v: 1 }, { t: b - r, v: 1 }, { t: b, v: 0 }]; }
    case 'entrata-uscita': { const ri = ramp(fadeAs.in, 0.2), ro = ramp(fadeAs.out, 0.2); return [{ t: a, v: 0 }, { t: a + ri, v: 1 }, { t: b - ro, v: 1 }, { t: b, v: 0 }]; }
    case 'crescendo': return [{ t: a, v: 0.3 }, { t: b, v: 1 }];
  }
  return null;
}

const sameCurve = (p, q) => p.length === q.length && p.every((x, i) => Math.abs(x.t - q[i].t) < 5e-4 && Math.abs(x.v - q[i].v) < 5e-4);
const visible = (c, pts) => { const { a, b } = span(c); return pts.filter(p => p.t >= a - 1e-6 && p.t <= b + 1e-6); };

/**
 * Applica una forma: sostituisce i punti visibili (i punti nella parte tagliata restano),
 * prende le dissolvenze (nessuna attenuazione doppia: le durate precedenti restano nei dati ma
 * non agiscono più), è annullabile. Chiede conferma prima di sostituire una curva
 * personalizzata o una dissolvenza impostata a mano; le dissolvenze generate dalla partitura
 * (ambienti) si sostituiscono senza domande, con un messaggio.
 */
export async function applyPreset(c, kind) {
  const label = (PRESETS.find(p => p[0] === kind) || [])[1] || kind;
  const raw = rawFades(c);
  const fadeAs = { in: /entrata/.test(kind) && raw.in > FADE_SHOWN ? raw.in : 0, out: /uscita/.test(kind) && raw.out > FADE_SHOWN ? raw.out : 0 };
  const shape = presetPoints(kind, c, fadeAs);
  if (!shape) { setMixStatus(uiText`«${label}»: nessuna voce si sente durante questa clip, la forma non avrebbe effetto.`, 'warn'); return false; }
  const { a, b } = span(c);
  const hidden = (c.env || []).filter(p => p.t < a - GAP || p.t > b + GAP);
  const clean = M.cleanEnvelope([...hidden, ...shape]);
  const cur = curveOf(c);
  const notes = [];
  const custom = (c.env || []).length && !sameCurve(visible(c, c.env), visible(c, clean));
  if (custom) notes.push(h('p', {}, uiText`La curva personalizzata di questa clip viene sostituita dalla forma «${label}». Potrai tornare indietro con Annulla (Ctrl+Z).`));
  const manual = legacyManual(c);
  if (manual.length) notes.push(h('p', {}, uiText`La clip ha ${manual.map(sd => uiText`una ${fadeName(sd)} di ${sComma(raw[sd])} s`).join(uiText(' e '))} impostata con il sistema precedente: la forma la sostituisce (il volume non si abbassa due volte).`));
  if (notes.length && hidden.length) notes.push(h('p', {}, hidden.length === 1 ? uiText('Il punto nella parte tagliata della clip resta.') : uiText`I ${hidden.length} punti nella parte tagliata della clip restano.`));
  if (notes.length && !(await ask({ title: uiText`Applicare «${label}»?`, text: notes, ok: uiText('Applica'), cancel: uiText('Annulla'), ofDoc: true }))) return false;
  S.montage.envSel = null;
  const genFades = cur.mode === 'nuovo' && !c.env && !manual.length && (cur.fades.in || cur.fades.out);
  commit(c, clean, { owns: true, status: uiText`«${label}» applicata: ${clean.length} punti, modificabili${genFades ? uiText('; sostituisce le dissolvenze generate per questo ambiente') : ''}. Annulla con Ctrl+Z.` });
  return true;
}

// ------------------------------------------------------------------ «Adatta alla voce»
// Proposta di curva (adatta.js): si vede e si ascolta prima di applicarla; finché non si
// applica, il progetto non cambia. Durante l'anteprima i punti non si trascinano.
const adaptOf = c => { const ad = S.montage.adapt; return ad && c && ad.id === c.id ? ad : null; };
/** Curva completa proposta (con i punti nella parte tagliata, che restano). */
function adaptPoints(c, ad = adaptOf(c)) {
  const { a, b } = span(c);
  const vis = adaptCurve(c, visible(c, curveOf(c).pts), ad.iv, ad.db);
  const hidden = (c.env || []).filter(p => p.t < a - GAP || p.t > b + GAP);
  return M.cleanEnvelope([...hidden, ...vis]);
}
/** La clip come suonerebbe con la proposta applicata: per l'ascolto «Proposta» e la forma d'onda. */
export function adaptListenClip(c) {
  const ad = adaptOf(c);
  if (!ad || ad.view !== 'proposta') return c;
  const env = adaptPoints(c, ad), raw = rawFades(c), { a, b } = span(c);
  return { ...c, env, envOwnsFades: true, ...M.curveFades(env, a, b, raw.in, raw.out) };
}
/** Apre l'anteprima: ascolta la traccia Voce nel tratto della clip e calcola la proposta. */
export async function openAdapt(c) {
  if (curveOf(c).mode === 'precedente') { setMixStatus(uiText('«Adatta alla voce»: questa clip usa una dissolvenza del sistema precedente. Prima «Passa alla curva», poi adatta.'), 'warn'); return false; }
  setMixStatus(uiText('Ascolto la voce nel tratto della clip…'), 'busy');
  let r;
  try { r = await voiceActivity(S.timeline, c, { render: A.render, buffersOf: loadBuffers }); }
  catch (e) { setMixStatus(uiText`«Adatta alla voce»: ascolto della voce non riuscito (${e.message}).`, 'error'); return false; }
  const now = clipById(c.id);
  if (!now || S.montage.envEdit !== c.id) { setMixStatus(''); return false; }
  if (!r.iv.some(([s, e]) => e > now.start && s < now.start + now.duration)) {
    setMixStatus(r.voices ? uiText('«Adatta alla voce»: durante questa clip la voce non si sente (registrazioni mute o traccia Voce silenziata). Nessuna proposta.') : uiText('«Adatta alla voce»: durante questa clip non c\'è nessuna voce registrata. Nessuna proposta.'), 'warn');
    return false;
  }
  S.montage.adapt = { id: c.id, iv: r.iv, db: S.montage.adaptDb || ADAPT_DEFAULT_DB, view: 'entrambe' };
  S.montage.envSel = null;
  setMixStatus('');
  renderMix();
  const n = document.getElementById('hsAdaptApply'); if (n) n.focus({ preventScroll: true });
  return true;
}
/** Cambia la vista (attuale, entrambe, proposta) o l'attenuazione; l'ascolto in corso segue subito. */
function setAdapt(patch) {
  const ad = S.montage.adapt;
  if (!ad) return;
  const heardBefore = ad.view === 'proposta';
  Object.assign(ad, patch);
  if (patch.db) S.montage.adaptDb = patch.db;
  renderMix();
  if (heardBefore || ad.view === 'proposta') replay();
}
/** Chiude l'anteprima: applica (una voce di annulla) oppure lascia la curva com'era. */
export function closeAdapt(apply) {
  const ad = S.montage.adapt;
  if (!ad) return false;
  S.montage.adapt = null;
  const c = clipById(ad.id);
  if (apply && c) {
    const next = adaptPoints(c, ad);
    commit(c, next, { owns: true, status: uiText`«Adatta alla voce» applicata: ${visible(c, next).length} punti, −${ad.db} dB dove si sente la voce. Sono punti normali, modificabili. Annulla con Ctrl+Z.` });
    if (ad.view === 'proposta') replay();
  } else {
    renderMix();
    if (ad.view === 'proposta') replay();
    setMixStatus(uiText('Proposta chiusa: la curva non è cambiata.'));
    focusPoint();
  }
  return true;
}
/** Ascolto ripetuto del tratto della clip (tutte le tracce): per il confronto fra attuale e proposta. */
function adaptListen(c) {
  const l = S.montage.listen;
  if (S.player && !S.player.ended && l && l.kind === 'loop' && l.id === c.id) { stopPlayback(); S.montage.listen = null; renderMix(); return; }
  S.seek = c.start;
  startPlayback(c.start, c.start + c.duration, { kind: 'loop', id: c.id, from: c.start, until: c.start + c.duration });
}
/** Righe della scheda Clip durante l'anteprima: al posto delle forme e del punto. */
function adaptRows(c, ad) {
  const next = adaptPoints(c, ad);
  const { a, b } = span(c);
  const same = sameShape(visible(c, curveOf(c).pts), visible(c, next), a, b);
  const view = (v, label, title) => h('button', { type: 'button', class: 'hs-adapt-view' + (ad.view === v ? ' on' : ''), 'data-view': v, 'aria-pressed': String(ad.view === v), title, onclick: () => setAdapt({ view: v }) }, label);
  const l = S.montage.listen, looping = !!(S.player && !S.player.ended && l && l.kind === 'loop' && l.id === c.id);
  const post = S.project.post || {};
  const bar = h('div', { class: 'hs-insp-row hs-env-bar hs-adapt-bar', id: 'hsAdaptBar', role: 'group', 'aria-label': uiText('Anteprima di «Adatta alla voce»') },
    h('span', { class: 'hs-adapt-badge' }, uiText('Anteprima')),
    h('strong', { class: 'hs-adapt-title' }, uiText('Adatta alla voce')),
    h('span', { class: 'hs-adapt-views', role: 'group', 'aria-label': uiText('Che cosa vedere e ascoltare') },
      view('attuale', uiText('Attuale'), uiText('La curva com\'è ora (si vede e si ascolta)')),
      view('entrambe', uiText('Entrambe'), uiText('La curva attuale e la proposta tratteggiata; si ascolta l\'attuale')),
      view('proposta', uiText('Proposta'), uiText('Solo la proposta (si vede e si ascolta)'))),
    h('label', { class: 'hs-adapt-db', title: uiText('Quanto si abbassa questa clip dove si sente la voce') }, h('span', {}, uiText('Sotto la voce')),
      h('select', { id: 'hsAdaptDb', onchange: ev => setAdapt({ db: +ev.target.value }) }, ...ADAPT_DB.map(d => h('option', { value: String(d), ...(d === ad.db ? { selected: '' } : {}) }, `−${d} dB`)))),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm' + (looping ? ' on' : ''), id: 'hsAdaptListen', 'aria-pressed': String(looping), title: uiText('Ascolta il tratto della clip, ripetuto; passa fra Attuale e Proposta mentre suona'), onclick: () => adaptListen(c), html: sicon(looping ? 'stop' : 'play') + `<span>${looping ? uiText('Ferma') : uiText('Ascolta')}</span>` }),
    h('span', { class: 'hs-grow' }),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'hsAdaptCancel', title: uiText('Chiudi la proposta: la curva resta com\'è (Esc)'), onclick: () => closeAdapt(false) }, uiText('Annulla')),
    h('button', { type: 'button', class: 'btn btn-primary btn-sm', id: 'hsAdaptApply', disabled: same || null, title: same ? uiText('La curva segue già la voce: niente da cambiare') : uiText('Scrive la proposta come punti della curva (annullabile)'), onclick: () => closeAdapt(true) }, same ? uiText('Già adattata') : uiText('Applica')));
  const info = h('div', { class: 'hs-insp-row hs-env-point hs-adapt-info', id: 'hsAdaptInfo' },
    h('p', { class: 'hs-hint' }, same
      ? uiText('La curva è già più bassa della proposta dove si sente la voce: applicarla non cambierebbe nulla.')
      : uiText`Tratteggiata, la proposta (${visible(c, next).length} punti): 100% nelle pause, −${ad.db} dB dove si sente la voce. Dove la curva è già più bassa resta com'è. Niente cambia finché non applichi.`),
    c.track === 'ambienti' && post.duck ? h('p', { class: 'hs-env-context' }, uiText`Si aggiunge all'abbassamento automatico (${post.duckDb || 8} dB) attivo in Mix e trattamenti.`) : null);
  return [bar, info];
}

// ------------------------------------------------------------------ sistema precedente
/**
 * «Passa alla curva» per una clip con una dissolvenza del sistema precedente: esplicito, con
 * conferma, annullabile. I lati riproducibili diventano punti (stesso suono); un lato non
 * riproducibile si toglie, dichiarandolo (nessuna approssimazione).
 */
export async function switchToCurve(c) {
  const cur = curveOf(c);
  if (cur.mode !== 'precedente') return false;
  const k = cur.ramps;
  const exact = ['in', 'out'].filter(sd => k[sd] && k[sd].ok), lost = ['in', 'out'].filter(sd => k[sd] && !k[sd].ok);
  const text = [];
  if (exact.length) text.push(h('p', {}, uiText`${exact.map(sd => uiText`La ${fadeName(sd)} (${sComma(k[sd].d)} s)`).join(uiText(' e '))} ${exact.length > 1 ? uiText('diventano') : uiText('diventa')} punti della curva: stesso suono.`));
  text.push(h('p', {}, uiText`${lost.map(sd => uiText`La ${fadeName(sd)} (${sComma(k[sd].d)} s)`).join(uiText(' e '))} non si ${lost.length > 1 ? uiText('possono') : uiText('può')} riprodurre con i punti, perché in quel tratto la curva cambia: ${lost.length > 1 ? uiText('vengono tolte') : uiText('viene tolta')} e in quel tratto la clip suonerà diversamente. Puoi ricrearla trascinando i punti, o annullare con Ctrl+Z.`));
  text.push(h('p', {}, uiText('Da qui in poi i punti restano sul materiale: tagliando la clip non si spostano sul nuovo bordo.')));
  if (!(await ask({ title: uiText('Passare alla curva?'), text, ok: uiText('Passa alla curva'), cancel: uiText('Mantieni la dissolvenza'), ofDoc: true }))) return false;
  S.montage.envSel = null;
  commit(c, withRamps(c.env, { in: k.in && k.in.ok ? k.in : null, out: k.out && k.out.ok ? k.out : null }), { owns: true, status: uiText('La clip ora usa solo la curva: le dissolvenze del sistema precedente non agiscono più. Annulla con Ctrl+Z.') });
  return true;
}

// ------------------------------------------------------------------ altre operazioni
/** Aggiunge un punto all'istante della testina, sul valore attuale della curva (il suono non cambia). */
function addAtPlayhead(c) {
  const { a, b } = span(c);
  if (!(S.seek >= c.start - 1e-6 && S.seek <= c.start + c.duration + 1e-6)) { setMixStatus(uiText('Aggiungi punto alla testina: porta la testina dentro la clip.'), 'warn'); return; }
  const pts = curveOf(c).pts;
  const t = clamp(a + (S.seek - c.start), a, b);
  const r = insertPoint(pts, t, pts.length ? M.envValue(pts, t) : 1, a, b);
  S.montage.envSel = r.pts[r.i].t;
  if (!r.added) { setMixStatus(uiText`C'è già un punto a ${fmtTime(compTime(c, r.pts[r.i].t))}: selezionato.`); renderMix(); focusPoint(); return; }
  commit(c, r.pts);
}
/** Torna al volume di partenza: toglie la curva (anche il marcatore). */
function resetVolume(c) {
  S.montage.envSel = null;
  change(() => setEdit(c.id, { env: undefined }));
  replay();
  setMixStatus(uiText('Volume ripristinato: nessuna curva. Annulla con Ctrl+Z.'));
  focusPoint();
}

// ------------------------------------------------------------------ scheda Clip
/** Schizzi delle forme (40 × 20). */
const SKETCH = {
  costante: [[2, 4], [38, 4]],
  entrata: [[2, 18], [12, 4], [38, 4]],
  uscita: [[2, 4], [28, 4], [38, 18]],
  'entrata-uscita': [[2, 18], [10, 4], [30, 4], [38, 18]],
  voce: [[2, 4], [7, 4], [10, 11], [17, 11], [20, 4], [24, 4], [27, 11], [33, 11], [36, 4], [38, 4]],
  crescendo: [[2, 13.8], [38, 4]]
};
const sketch = k => `<svg class="hs-env-form-svg" viewBox="0 0 40 20" width="40" height="20" aria-hidden="true"><line x1="2" y1="4" x2="38" y2="4" class="hs-env-form-ref"/><polyline points="${SKETCH[k].map(p => p.join(',')).join(' ')}"/></svg>`;

/** Miniatura della curva della clip (stesso andamento, senza scala): si vede se c'è una curva e com'è. */
function miniCurve(c, cur) {
  const { a, b } = span(c);
  const pts = cur.pts.length ? cur.pts : [{ t: a, v: 1 }, { t: b, v: 1 }];
  const x = t => (2 + 36 * clamp((t - a) / Math.max(1e-6, b - a), 0, 1)).toFixed(1), y = v => (18 - 14 * v).toFixed(1);
  const line = [...(pts[0].t > a ? [{ t: a, v: pts[0].v }] : []), ...pts.filter(p => p.t >= a - 1e-6 && p.t <= b + 1e-6), ...(pts[pts.length - 1].t < b ? [{ t: b, v: pts[pts.length - 1].v }] : [])];
  return `<svg class="hs-env-form-svg hs-env-mini" viewBox="0 0 40 20" width="40" height="20" aria-hidden="true"><line x1="2" y1="4" x2="38" y2="4" class="hs-env-form-ref"/><polyline points="${line.map(p => `${x(p.t)},${y(p.v)}`).join(' ')}"/></svg>`;
}
/** Stato della curva in una riga (#hsEnvState). */
function stateText(c, cur) {
  const fadesText = f => f.in && f.out && Math.abs(f.in - f.out) < 0.05 ? uiText`entrata e uscita ${sComma(f.in, 1)} s`
    : [f.in ? uiText`entrata ${sComma(f.in, 1)} s` : '', f.out ? uiText`uscita ${sComma(f.out, 1)} s` : ''].filter(Boolean).join(' · ');
  const hidden = hiddenPoints(c);
  // Breve e visibile (non solo nel suggerimento): quanti punti e quanti restano nelle parti tagliate.
  return (c.env || []).length
    ? uiText`Curva personalizzata · ${c.env.length} ${c.env.length === 1 ? uiText('punto') : uiText('punti')}${hidden ? uiText`, ${hidden} nelle parti tagliate` : ''}`
    : cur.mode === 'nuovo' && (cur.fades.in || cur.fades.out) ? `${fadesText(cur.fades).replace(/^./, m => m.toUpperCase())}`
    : uiText('Volume costante');
}

/**
 * Scheda Clip, stato ordinario: il pulsante che apre il volume nel tempo, con la miniatura
 * della curva e il suo stato (anche: doppio clic sulla clip).
 */
export function envButton(c) {
  const cur = curveOf(c);
  const st = stateText(c, cur);
  // È un accesso all'editor, non una forma da applicare: «Modifica» con la matita, dopo la miniatura e lo stato.
  return h('button', { type: 'button', class: 'btn btn-secondary btn-sm hs-env-open', id: 'hsEnvEdit', 'aria-pressed': 'false',
    'aria-label': uiText`Modifica il volume nel tempo (ora: ${st})`, title: uiText`${st}. Modifica la curva del volume di questa clip (anche: doppio clic sulla clip)`, onclick: () => enterEnv(c) },
    h('span', { html: miniCurve(c, cur) }), h('span', { class: 'hs-env-open-text', id: 'hsEnvState' }, st),
    h('span', { class: 'hs-env-open-edit', 'aria-hidden': 'true', html: sicon('write') + uiText('<span>Modifica</span>') }));
}

/** Volume nel tempo: l'unico comando per uscire dalla modalità (nell'intestazione, al posto di «Deseleziona»). */
export function envDoneButton() {
  return h('button', { type: 'button', class: 'btn btn-primary btn-sm hs-env-done', id: 'hsEnvEdit', 'aria-pressed': 'true',
    title: uiText('Termina la modifica del volume nel tempo (Esc); la curva resta'), onclick: () => exitEnv(true), html: sicon('check') + uiText('<span>Fine</span>') });
}

/** Avvisi della curva, nei due stati: materiale cambiato, dissolvenza del sistema precedente. Solo quando servono. */
export function envNotes(c) {
  const cur = curveOf(c);
  const fadesText = f => [f.in ? uiText`entrata graduale ${sComma(f.in, 1)} s` : '', f.out ? uiText`uscita graduale ${sComma(f.out, 1)} s` : ''].filter(Boolean).join(', ');
  const stale = c.envStale ? h('p', { class: 'hs-env-stale-note', id: 'hsEnvStale', role: 'note' },
    h('span', { html: sicon('alert') }), uiText(' Il materiale è cambiato: riascolta e rivedi la curva. '),
    h('button', { type: 'button', class: 'hsw-linklike', id: 'hsEnvReviewed', onclick: () => change(() => setEdit(c.id, { env: { ...editOf(c.id).env, src: c.source } })) }, uiText('Curva rivista'))) : null;
  const legacy = cur.mode === 'precedente' ? h('div', { class: 'hs-env-legacy', id: 'hsEnvLegacy', role: 'note' },
    h('p', {}, uiText('Questa clip utilizza una dissolvenza del sistema precedente.')),
    h('p', { class: 'hs-insp-note' }, uiText`${fadesText(cur.residual).replace(/^./, m => m.toUpperCase())}, dai bordi della clip. Resta com'è finché non scegli di passare alla curva.`),
    h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'hsEnvSwitch', title: uiText('Trasforma la dissolvenza in punti della curva (chiede conferma; annullabile)'), onclick: () => switchToCurve(clipById(c.id) || c) }, uiText('Passa alla curva'))) : null;
  return stale || legacy ? h('div', { class: 'hs-insp-row hs-env-notes' }, stale, legacy) : null;
}

/**
 * Scheda Clip in modalità Volume nel tempo: queste righe sostituiscono le proprietà ordinarie
 * (posizione, tagli, volume, materiale). Prima riga: Fine, stato della curva, le sei forme,
 * Altre operazioni. Seconda riga: il punto selezionato (posizione, volume, elimina), oppure
 * come si aggiungono i punti; l'abbassamento automatico, se agisce, è dichiarato qui.
 */
export function envRows(c, { dropdown, menuItem }) {
  const ad = adaptOf(c);
  if (ad) return adaptRows(c, ad);
  const cur = curveOf(c);
  const pts = cur.pts;
  const post = S.project.post || {};
  const sel = selIndex(c, pts);
  const p = sel >= 0 ? pts[sel] : null;
  const { a, b } = span(c);
  const setPoint = patch => {
    const next = pts.map(x => ({ ...x }));
    const lo = Math.max(a, sel > 0 ? next[sel - 1].t + GAP : -Infinity), hi = Math.min(b, sel < next.length - 1 ? next[sel + 1].t - GAP : Infinity);
    if (patch.t != null && lo <= hi) next[sel].t = r3(clamp(patch.t, lo, hi));
    if (patch.v != null) next[sel].v = r3(clamp(patch.v, 0, 1));
    S.montage.envSel = next[sel].t;
    commit(c, next);
  };
  const inClip = S.seek >= c.start - 1e-6 && S.seek <= c.start + c.duration + 1e-6;
  const onEdge = p && (Math.abs(p.t - a) < GAP / 2 || Math.abs(p.t - b) < GAP / 2);
  const SHORT = { costante: uiText('Costante'), entrata: uiText('Entrata'), uscita: uiText('Uscita'), 'entrata-uscita': uiText('Entrata e uscita'), voce: uiText('Adatta alla voce'), crescendo: uiText('Crescendo') };
  const forms = h('div', { class: 'hs-env-forms', id: 'hsEnvForms', role: 'group', 'aria-label': uiText('Forme: sostituiscono i punti') },
    ...PRESETS.map(([k, l, t]) => h('button', { type: 'button', class: 'hs-env-form', 'data-preset': k, 'aria-label': l, title: uiText`${l}: ${t.charAt(0).toLowerCase() + t.slice(1)}. Sostituisce i punti (annullabile)`,
      onclick: () => (k === 'voce' ? openAdapt(clipById(c.id) || c) : applyPreset(clipById(c.id) || c, k)), html: sketch(k) + `<span>${SHORT[k]}</span>` })));
  const ducked = c.track === 'ambienti' && post.duck;
  const more = dropdown({ id: 'hsEnvMore', cls: 'hs-env-more', end: true, title: uiText('Altre operazioni sulla curva'), html: uiText('<span>Altre</span>') + sicon('chevronDown') },
    menuItem('hsEnvAdd', sicon('punto'), uiText('Aggiungi punto alla testina'), () => addAtPlayhead(clipById(c.id) || c), { disabled: !inClip, 'aria-describedby': inClip ? null : 'hsEnvAddWhy',
      title: inClip ? uiText('Aggiunge un punto nel punto della testina, sul valore attuale della curva (il suono non cambia)') : uiText('La testina è fuori dalla clip') }),
    inClip ? null : h('p', { class: 'hs-menu-note', id: 'hsEnvAddWhy' }, uiText('La testina è fuori dalla clip: portala dentro la clip per aggiungere un punto lì.')),
    menuItem('hsEnvReset', sicon('reset'), uiText('Ripristina il volume'), () => resetVolume(clipById(c.id) || c), { disabled: !editOf(c.id).env,
      desc: uiText`Toglie la curva${(c.gen || c).fadeIn > FADE_SHOWN || (c.gen || c).fadeOut > FADE_SHOWN ? uiText(' e tornano l’entrata e l’uscita generate') : ''}. Restano posizione, tagli e volume della clip.`, title: uiText('Annullabile con Ctrl+Z') }),
    cur.residual.in || cur.residual.out || ducked ? h('label', { class: 'hs-check hs-menu-check', title: uiText('Linea tratteggiata del volume risultante; non si modifica') },
      h('input', { type: 'checkbox', id: 'hsEnvPreview', checked: !!S.montage.envPreview, onchange: ev => { S.montage.envPreview = ev.target.checked; renderMix(); } }),
      h('span', {}, uiText`Mostra il risultato (curva${cur.residual.in || cur.residual.out ? uiText(' × dissolvenza precedente') : ''}${ducked ? uiText(' × abbassamento') : ''}; anteprima)`)) : null,
    ducked ? h('label', { class: 'hs-check hs-menu-check', id: 'hsEnvDuckNote', title: uiText('Solo per l’ascolto: non cambia il progetto né l’audio esportato') },
      h('input', { type: 'checkbox', id: 'hsEnvNoDuck', checked: !!S.montage.noDuck, onchange: ev => { S.montage.noDuck = ev.target.checked; renderMix(); replay(); } }),
      h('span', {}, uiText('Ascolta senza abbassamento automatico (confronto)'))) : null);
  // Riferimento della voce (effetti e ambienti, se c'è una voce registrata): mostrato all'inizio, si
  // nasconde qui. È una scelta di vista per la sessione: non entra nel progetto né nell'annulla.
  const refOn = S.montage.voiceRef !== false;
  const vref = voiceRefAvailable(c) ? h('button', { type: 'button', role: 'switch', class: 'hs-env-vref' + (refOn ? ' on' : ''), id: 'hsVoiceRef', 'aria-checked': String(refOn), 'aria-label': uiText('Riferimento voce'),
    title: refOn ? uiText('Nascondi la forma d’onda della voce sopra la clip') : uiText('Mostra sopra la clip la forma d’onda della voce nello stesso tratto (solo da guardare)'),
    onclick: () => { S.montage.voiceRef = !refOn; renderMix(); const n = document.getElementById('hsVoiceRef'); if (n) n.focus({ preventScroll: true }); },
    html: uiText`<span class="hs-switch-dot" aria-hidden="true"></span>${sicon('mic')}<span class="hs-env-vref-text">Riferimento voce</span>` }) : null;
  const bar = h('div', { class: 'hs-insp-row hs-env-bar' },
    h('span', { class: 'hs-env-state', id: 'hsEnvState' }, stateText(c, cur)),
    h('span', { class: 'hs-row-sep', 'aria-hidden': 'true' }), forms, h('span', { class: 'hs-grow' }), vref, more);
  const field = (label, unit, attrs) => h('label', { class: 'hs-field hs-field-inline' }, h('span', {}, label), h('input', { type: 'number', ...attrs }), h('span', { class: 'hs-unit' }, unit));
  const point = p
    ? [h('strong', { class: 'hs-env-pt-name' }, uiText`Punto ${sel + 1} di ${pts.length}`),
      // Il campo mostra l'istante nella composizione; il punto però è legato al materiale e segue la clip.
      field(uiText('Posizione nella composizione'), 's', { id: 'hsEnvPos', 'aria-describedby': 'hsEnvPosWhy', step: '0.01', min: c.start.toFixed(2), max: (c.start + c.duration).toFixed(2), value: compTime(c, p.t).toFixed(2),
        // Un punto sul bordo è il controllo del bordo: resta lì (si regola solo il volume).
        disabled: onEdge, title: onEdge ? uiText('Punto sul bordo della clip: resta sul bordo, si regola solo il volume') : null,
        onchange: ev => setPoint({ t: a + (+ev.target.value - c.start) }) }),
      h('span', { class: 'hs-sr', id: 'hsEnvPosWhy' }, uiText('Il punto resta legato al materiale: se sposti o tagli la clip, si sposta con lei.')),
      field('Volume', '%', { id: 'hsEnvVal', title: uiText('Rispetto al volume della clip (100% = invariato)'), step: '1', min: '0', max: '100', value: String(Math.round(p.v * 100)), onchange: ev => setPoint({ v: +ev.target.value / 100 }) }),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', id: 'hsEnvDel', title: uiText('Elimina il punto selezionato (Canc)'), html: icon('trash') + uiText('<span>Elimina punto</span>'), onclick: () => { const next = pts.filter((_, i) => i !== sel); S.montage.envSel = null; commit(c, next); } })]
    : [h('p', { class: 'hs-hint', id: 'hsEnvHint', title: uiText('Trascina con Maiusc: solo in verticale. Tab raggiunge i punti; frecce su/giù: volume, sinistra/destra: posizione; Canc elimina il punto.') },
      uiText('Clic sulla linea: nuovo punto · trascina un punto per spostarlo · Canc lo elimina'))];
  const context = ducked ? h('p', { class: 'hs-env-context', id: 'hsEnvContext' }, uiText`Durante la voce si aggiunge l'abbassamento automatico (${post.duckDb || 8} dB, Mix e trattamenti).`) : null;
  return [bar, h('div', { class: 'hs-insp-row hs-env-point', id: 'hsEnvPoint' }, ...point, h('span', { class: 'hs-grow' }), context), envNotes(c)];
}
