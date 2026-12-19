import { uiText } from './i18n.js';
// Hi-Storia Studio — Analisi dei livelli di registrazione (modulo puro, senza DOM).
//
// Durante la ripresa: distingue la voce troppo bassa, i picchi, le pause
// volute e i problemi del microfono (nessun segnale). Dopo la ripresa:
// misura i silenzi all'inizio e alla fine e propone un taglio NON
// distruttivo, con margini che conservano il respiro e la coda della voce.

export const LOW = 0.03;      // picco della voce sotto −30 dBFS: voce bassa
export const HOT = 0.97;      // picco oltre −0,3 dBFS: possibile saturazione
export const FLOOR = 0.002;   // sotto −54 dBFS: nessun segnale utile
export const WINDOW = 3;      // secondi di storia valutati
export const NO_SIGNAL_AFTER = 3; // secondi senza alcun segnale prima di segnalarlo

const percentile = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length * q)] : 0; };

/**
 * Valuta il livello a partire dalla storia dei picchi (un valore ogni
 * `step` secondi, dal più vecchio al più recente).
 * state: { hadSpeech, hadSignal } aggiornato qui; persistente per una ripresa.
 * Restituisce { kind, text }:
 *   hot       picchi troppo forti
 *   nosignal  nessun segnale dall'inizio: microfono spento, disattivato o sbagliato
 *   pause     silenzio o solo rumore di fondo dopo aver parlato (pausa voluta: nessun allarme)
 *   waiting   solo rumore costante, non si è ancora parlato
 *   low       si parla, ma troppo piano
 *   ok        livello buono
 */
export function classifyLevel(history, step, state, hotRecent = false) {
  const n = Math.max(1, Math.round(WINDOW / step));
  const w = history.slice(-n);
  const max = w.length ? Math.max(...w) : 0;
  if (max > FLOOR) state.hadSignal = true;
  if (hotRecent) return { kind: 'hot', text: uiText('Picchi troppo forti: allontanati un po\' dal microfono') };
  const elapsed = history.length * step;
  if (max <= FLOOR) {
    if (!state.hadSignal && elapsed >= NO_SIGNAL_AFTER) return { kind: 'nosignal', text: uiText('Nessun segnale dal microfono: controlla che sia collegato, acceso e non disattivato (o scegline un altro)') };
    return state.hadSpeech ? { kind: 'pause', text: uiText('Pausa') } : { kind: 'waiting', text: uiText('In ascolto: quando vuoi, inizia a leggere') };
  }
  // La voce varia molto in pochi decimi di secondo (sillabe e brevi stacchi);
  // il rumore di fondo no: si confronta il massimo con i momenti più quieti.
  const quiet = percentile(w, 0.2);
  const speechLike = max / Math.max(quiet, FLOOR / 4) >= 3;
  if (!speechLike) return state.hadSpeech ? { kind: 'pause', text: uiText('Pausa (solo rumore di fondo)') } : { kind: 'waiting', text: uiText('Si sente solo un rumore di fondo: inizia a leggere per controllare il livello') };
  if (max < LOW) return { kind: 'low', text: uiText('Livello basso: avvicinati al microfono o parla più forte') };
  state.hadSpeech = true;
  return { kind: 'ok', text: uiText('Livello buono') };
}

const FRAME = 0.02;
/**
 * Analisi di una registrazione (canali Float32Array, frequenza): silenzi ai
 * bordi, rumore di fondo, registrazione vuota.
 * La soglia si adatta al rumore di fondo della presa: 12 dB sopra il rumore,
 * ma almeno 30 dB sotto i momenti più forti della voce.
 */
export function analyzeTake(channels, rate) {
  const len = channels[0].length, step = Math.max(1, Math.round(FRAME * rate));
  const db = [];
  for (let a = 0; a < len; a += step) {
    const z = Math.min(len, a + step);
    let s = 0;
    for (const d of channels) for (let i = a; i < z; i++) s += d[i] * d[i];
    db.push(10 * Math.log10(s / ((z - a) * channels.length) + 1e-12));
  }
  const sorted = [...db].sort((x, y) => x - y);
  const maxDb = sorted[sorted.length - 1] ?? -120;
  const floorDb = sorted[Math.floor(sorted.length * 0.1)] ?? -120;
  const duration = len / rate;
  if (maxDb < -54) return { duration, maxDb, floorDb, empty: true, lead: 0, trail: 0, threshold: null };
  const threshold = Math.max(-60, Math.min(maxDb - 30, floorDb + 12));
  // Un suono isolato più corto di 60 ms (un clic) non conta come inizio della voce.
  const minRun = Math.max(1, Math.round(0.06 / FRAME));
  let first = -1, last = -1;
  for (let i = 0, run = 0; i < db.length; i++) { run = db[i] > threshold ? run + 1 : 0; if (run >= minRun) { first = i - minRun + 1; break; } }
  for (let i = db.length - 1, run = 0; i >= 0; i--) { run = db[i] > threshold ? run + 1 : 0; if (run >= minRun) { last = i + minRun - 1; break; } }
  if (first < 0) return { duration, maxDb, floorDb, empty: false, lead: 0, trail: 0, threshold };
  const lead = first * FRAME, trail = Math.max(0, duration - (last + 1) * FRAME);
  return { duration, maxDb: +maxDb.toFixed(1), floorDb: +floorDb.toFixed(1), empty: false, lead: +lead.toFixed(2), trail: +trail.toFixed(2), threshold: +threshold.toFixed(1) };
}

export const KEEP_BEFORE = 0.25; // margine prima della voce (respiro, attacco)
export const KEEP_AFTER = 0.4;   // margine dopo la voce (coda, riverbero)
export const MIN_TRIM = 0.3;     // sotto questo valore il taglio non vale la pena

/** Taglio proposto per i silenzi ai bordi, o null se non serve. */
export function trimProposal(an) {
  if (!an || an.empty) return null;
  const trimIn = Math.max(0, an.lead - KEEP_BEFORE), trimOut = Math.max(0, an.trail - KEEP_AFTER);
  const r = { trimIn: trimIn >= MIN_TRIM ? +trimIn.toFixed(2) : 0, trimOut: trimOut >= MIN_TRIM ? +trimOut.toFixed(2) : 0 };
  return r.trimIn || r.trimOut ? r : null;
}
