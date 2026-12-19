// Hi-Storia Studio — misura del volume percepito (ITU-R BS.1770-4 / EBU R 128)
// e del picco reale (true peak). Funzioni pure su array di campioni.
//
// - Loudness integrato (LUFS): filtro di ponderazione K (due biquad), blocchi
//   di 400 ms con sovrapposizione del 75 %, soglia assoluta −70 LUFS, soglia
//   relativa −10 LU. A 48 kHz si usano i coefficienti pubblicati nella norma;
//   ad altre frequenze i filtri sono ricavati dagli stessi parametri analogici.
// - True peak (dBTP): sovracampionamento ×4 con filtro FIR polifase
//   (sinc con finestra di Kaiser, 64 coefficienti) come nell'Allegato 2 della
//   norma. Il picco dei campioni ("sample peak") è un'altra misura e viene
//   riportato separatamente.
// Verificato con i segnali di prova EBU Tech 3341 (tests/loudness.spec.mjs).

const LOG10 = Math.log10;

/** Coefficienti dei due stadi del filtro K per una frequenza di campionamento. */
export function kWeighting(rate) {
  if (rate === 48000) {
    return [
      { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [1, -1.69065929318241, 0.73248077421585] },
      { b: [1, -2, 1], a: [1, -1.99004745483398, 0.99007225036621] }
    ];
  }
  // Stesso progetto ad altre frequenze (parametri del filtro di riferimento).
  const shelf = (() => {
    const G = 3.999843853973347, Q = 0.7071752369554196, fc = 1681.974450955533;
    const K = Math.tan(Math.PI * fc / rate), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    return { b: [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0], a: [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
  })();
  const hp = (() => {
    const Q = 0.5003270373238773, fc = 38.13547087602444;
    const K = Math.tan(Math.PI * fc / rate), a0 = 1 + K / Q + K * K;
    return { b: [1, -2, 1], a: [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0] };
  })();
  return [shelf, hp];
}

function biquad(x, { b, a }) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/**
 * Loudness integrato e intervallo dei blocchi.
 * @param channels array di Float32Array (1 o 2 canali; un canale mono conta una volta)
 * @returns { integrated (LUFS, −Infinity se silenzio), blocks, gatedBlocks, momentaryMax }
 */
export function integratedLoudness(channels, rate) {
  const filters = kWeighting(rate);
  const weighted = channels.map(ch => filters.reduce((s, f) => biquad(s, f), ch));
  const block = Math.round(0.4 * rate), step = Math.round(0.1 * rate);
  const n = weighted[0].length;
  const z = []; // energia media per blocco (somma dei canali)
  for (let start = 0; start + block <= n; start += step) {
    let sum = 0;
    for (const w of weighted) { let e = 0; for (let i = start; i < start + block; i++) e += w[i] * w[i]; sum += e / block; }
    z.push(sum);
  }
  const L = e => -0.691 + 10 * LOG10(e);
  const abs = z.filter(e => L(e) > -70);
  if (!abs.length) return { integrated: -Infinity, blocks: z.length, gatedBlocks: 0, momentaryMax: -Infinity };
  const mean = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
  const rel = L(mean(abs)) - 10;
  const gated = abs.filter(e => L(e) > rel);
  return { integrated: L(mean(gated)), blocks: z.length, gatedBlocks: gated.length, momentaryMax: Math.max(...z.map(L)) };
}

// Filtro di interpolazione ×4 (sinc con finestra di Kaiser).
const OS = 4, TAPS = 64;
const FIR = (() => {
  const bessel0 = x => { let s = 1, t = 1; for (let k = 1; k < 25; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
  const beta = 7, h = new Float64Array(TAPS), M = TAPS - 1;
  for (let i = 0; i < TAPS; i++) {
    const m = i - M / 2, x = m / OS;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    h[i] = sinc * bessel0(beta * Math.sqrt(1 - (2 * i / M - 1) ** 2)) / bessel0(beta);
  }
  // Ogni fase con guadagno unitario.
  const phases = [];
  for (let p = 0; p < OS; p++) {
    const c = []; for (let j = p; j < TAPS; j += OS) c.push(h[j]);
    const g = c.reduce((s, v) => s + v, 0);
    phases.push(c.map(v => v / g));
  }
  return phases;
})();

/** Picco reale (lineare) di un canale, con sovracampionamento ×4. */
export function truePeakLinear(x) {
  let peak = 0;
  const L = FIR[0].length;
  for (let n = 0; n < x.length + L; n++) {
    for (let p = 0; p < OS; p++) {
      const c = FIR[p];
      let v = 0;
      for (let j = 0; j < L; j++) { const k = n - j; if (k >= 0 && k < x.length) v += c[j] * x[k]; }
      const a = Math.abs(v);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

export function samplePeakLinear(x) { let p = 0; for (const v of x) { const a = Math.abs(v); if (a > p) p = a; } return p; }

export const toDb = v => (v > 0 ? 20 * LOG10(v) : -Infinity);

/** Misura completa di un segnale (canali alla stessa frequenza). */
export function measure(channels, rate) {
  const li = integratedLoudness(channels, rate);
  const tp = Math.max(...channels.map(truePeakLinear));
  const sp = Math.max(...channels.map(samplePeakLinear));
  return { lufs: li.integrated, truePeakDb: toDb(tp), samplePeakDb: toDb(sp), gatedBlocks: li.gatedBlocks };
}

/**
 * Guadagno di normalizzazione verso un obiettivo di loudness con un limite di
 * picco reale. Se l'obiettivo farebbe superare il limite, il guadagno viene
 * ridotto e il compromesso è dichiarato (nessuna compressione nascosta).
 * Il guadagno non supera maxGainDb: un mix quasi silenzioso non viene portato
 * all'obiettivo alzando il rumore di 40 dB (anche questo compromesso è dichiarato).
 */
export const NORM_MAX_GAIN_DB = 12;
export function normalizationGain({ lufs, truePeakDb }, target = -18, ceiling = -1, maxGainDb = NORM_MAX_GAIN_DB) {
  if (!isFinite(lufs)) return { gainDb: 0, reached: lufs, limitedByPeak: false, silent: true };
  const want = target - lufs;
  const room = ceiling - truePeakDb;
  const gainDb = Math.min(want, room, maxGainDb);
  const limitedByPeak = room < want - 0.05 && room <= maxGainDb;
  const limitedByMax = !limitedByPeak && maxGainDb < want - 0.05;
  return { gainDb, reached: lufs + gainDb, truePeakAfter: truePeakDb + gainDb, limitedByPeak, limitedByMax, shortfall: Math.max(0, want - gainDb) };
}
