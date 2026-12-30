import { uiText } from './i18n.js';
// Hi-Storia Studio — motore audio (Web Audio API nativa, nessuna libreria).
//
// Un solo "programmatore" (scheduleTimeline) costruisce il grafo audio di una
// composizione: lo usano sia l'ascolto (AudioContext) sia l'esportazione
// (OfflineAudioContext). Anteprima ed export condividono quindi posizioni,
// volumi, ripetizioni e dissolvenze.

import { trackGain as mixTrackGain, envRamps, envValue } from './model.js';

export const EXPORT_RATE = 44100;

/** Fattori di qualità delle due sezioni del passa-alto Butterworth del 4° ordine. */
export const HIGHPASS_Q = [0.5412, 1.3066];

/**
 * Compressione leggera della voce: soglie e rapporti moderati. Nota: il
 * DynamicsCompressorNode del browser aggiunge un guadagno di compensazione automatico
 * (circa +5 dB con «Leggera», +11 dB con «Media» sotto la soglia).
 */
export const COMPRESSOR = {
  1: { threshold: -24, knee: 12, ratio: 2, attack: 0.01, release: 0.25 },
  2: { threshold: -30, knee: 10, ratio: 3.5, attack: 0.005, release: 0.2 }
};

/**
 * Abbassamento degli ambienti durante il parlato: calcolato dalla timeline
 * (intervalli delle voci), non dal segnale. Così è identico all'ascolto e
 * all'esportazione e non "pompa" con le pause brevi.
 */
export function duckIntervals(timeline) {
  const iv = timeline.clips.filter(c => c.kind === 'voce' && !c.muted && c.gain > 0).map(c => [c.start, c.start + c.duration]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [s, e] of iv) { const last = merged[merged.length - 1]; if (last && s <= last[1] + 0.8) last[1] = Math.max(last[1], e); else merged.push([s, e]); }
  return merged;
}
const DUCK_ATTACK = 0.35, DUCK_RELEASE = 0.7;
/**
 * Fattore di abbassamento all'istante s (tempo della composizione): per ogni intervallo
 * una discesa di DUCK_ATTACK prima della voce, il livello basso durante, una risalita di
 * DUCK_RELEASE dopo; fra intervalli vicini vale il più basso. Usato dal motore e dal disegno.
 */
export function duckFactor(s, intervals, db) {
  const low = Math.pow(10, -db / 20);
  let g = 1;
  for (const [a0, e0] of intervals) {
    let f = 1;
    if (s >= a0 - DUCK_ATTACK && s < a0) f = 1 + (low - 1) * (s - (a0 - DUCK_ATTACK)) / DUCK_ATTACK;
    else if (s >= a0 && s <= e0) f = low;
    else if (s > e0 && s < e0 + DUCK_RELEASE) f = low + (1 - low) * (s - e0) / DUCK_RELEASE;
    g = Math.min(g, f);
  }
  return g;
}
/**
 * Traiettoria dell'abbassamento come spezzata [[s, valore]]: i vertici di ogni intervallo
 * più l'incrocio fra la risalita di un intervallo e la discesa del successivo (pause fra
 * 0,8 e 1,05 s). Una sola sequenza di rampe, senza eventi sovrapposti: prima, con pause
 * di circa 1 s, l'ambiente restava basso e poi saliva di colpo di 8 dB.
 */
export function duckPoints(intervals, db) {
  const low = Math.pow(10, -db / 20), ts = [];
  intervals.forEach(([s, e], i) => {
    ts.push(s - DUCK_ATTACK, s, e, e + DUCK_RELEASE);
    const n = intervals[i + 1];
    if (n && n[0] - DUCK_ATTACK < e + DUCK_RELEASE) {
      // risalita: low + (1-low)(t-e)/R ; discesa: 1 + (low-1)(t-(n0-A))/A → incrocio
      const k = 1 - low, a = n[0] - DUCK_ATTACK;
      ts.push((k * e / DUCK_RELEASE + k * a / DUCK_ATTACK + 1 - low) / (k / DUCK_RELEASE + k / DUCK_ATTACK));
    }
  });
  const sorted = [...new Set(ts.map(t => +t.toFixed(6)))].sort((a, b) => a - b);
  return sorted.map(t => [t, duckFactor(t, intervals, db)]);
}
function duckAutomation(param, timeline, from, at, db) {
  const toCtx = s => at + (s - from), iv = duckIntervals(timeline);
  const t0 = Math.max(from, 0);
  param.setValueAtTime(duckFactor(t0, iv, db), Math.max(0, toCtx(t0)));
  for (const [t, v] of duckPoints(iv, db)) if (t > t0) param.linearRampToValueAtTime(v, toCtx(t));
}
let ctx = null;
export function audioContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // L'uscita scelta non c'è più: il browser ferma il contesto. Si riparte da quella del computer, una volta sola: se manca anche quella, basta.
    ctx.addEventListener('error', () => { if (!moved) return; moved = false; output = ''; route().then(() => ctx.resume()).catch(() => {}); });
    if (output) route();
  }
  return ctx;
}

// ---------------------------------------------------------------- uscita
// Da dove esce ciò che si ascolta (composizione, take, diario, suoni): '' è l'uscita del computer, come da sempre, e in quel
// caso qui non si tocca nulla. Una scelta vale per il contesto audio (setSinkId: Chrome ed Edge) e per gli elementi <audio>.
// Dove il contesto non la conosce (Firefox, Safari) il suo suono passa da un elemento <audio>, che la conosce.
let output = '', capturing = false;
let sink = '', moving = null, moved = false; // l'uscita chiesta per ultima al contesto (sinkId cambia solo a cose fatte), l'attesa, e se ne ha avuta una scelta
let via = null, tap = null; // dove il contesto non la conosce: il punto da cui passa il suo suono, e l'elemento <audio> che lo porta fuori
const elements = new Set(); // riferimenti deboli agli elementi <audio>: se si cambia uscita la seguono, anche mentre suonano
export const canChooseOutput = () => 'setSinkId' in HTMLMediaElement.prototype;

/** Porta il contesto sull'uscita scelta. Mai durante una presa continua: il contesto si ferma per qualche istante, e la voce con lui. */
async function route() {
  if (!ctx) return;
  const id = capturing ? '' : output;
  if (ctx.setSinkId) {
    if (id !== sink) {
      sink = id;
      if (id) moved = true;
      moving = ctx.setSinkId(id).catch(() => { if (id && sink === id) { sink = ''; return ctx.setSinkId('').catch(() => {}); } });
    }
    return moving;
  }
  if (!via) return; // non si è ancora ascoltato nulla
  via.disconnect();
  if (!id) { via.connect(ctx.destination); if (tap) tap.el.pause(); return; }
  if (!tap) { tap = { node: ctx.createMediaStreamDestination(), el: new Audio() }; tap.el.srcObject = tap.node.stream; }
  via.connect(tap.node);
  try { await tap.el.setSinkId(id); await tap.el.play(); } catch (e) { if (id === output) { via.disconnect(); via.connect(ctx.destination); } }
}
export function setOutput(id) {
  output = id;
  for (const r of elements) { const el = r.deref(); if (el) el.setSinkId(id).catch(() => {}); else elements.delete(r); }
  return route();
}
/** Il punto a cui si collega ciò che si ascolta da un contesto. */
export function speaker(c) {
  if (c !== ctx || c.setSinkId || !canChooseOutput()) return c.destination;
  if (!via) { via = c.createGain(); via.connect(c.destination); if (output) route(); }
  return via;
}
const follow = el => {
  for (const r of elements) if (!r.deref()) elements.delete(r);
  elements.add(new WeakRef(el));
  return output ? el.setSinkId(output).catch(() => {}) : null;
};
/** Un elemento <audio> che esce dall'uscita scelta, ora e se cambia. */
export function through(el) { if (canChooseOutput()) follow(el); return el; }
/** Lo fa partire quando l'uscita è a posto (altrimenti l'inizio si sentirebbe da un'altra), se intanto lo si vuole ancora. */
export async function start(el, still) {
  if (canChooseOutput()) { await follow(el); if (!still()) return; }
  return el.play();
}

const decoded = new Map(); // chiave sorgente → Promise<AudioBuffer>
export function forgetBuffer(key) { decoded.delete(key); }

/** Decodifica (con cache) una sorgente: "sample:<id>" o "audio:<id>". */
export function loadBuffer(key, fetchBytes) {
  if (!decoded.has(key)) {
    const p = fetchBytes(key).then(bytes => audioContext().decodeAudioData(bytes));
    p.catch(() => decoded.delete(key));
    decoded.set(key, p);
  }
  return decoded.get(key);
}

export async function decodeDuration(blob) {
  const buf = await audioContext().decodeAudioData(await blob.arrayBuffer());
  return buf.duration;
}

const TRACKS = ['voce', 'effetti', 'ambienti'];

/**
 * Programma le clip di una composizione su un contesto audio.
 * @param from   istante della composizione da cui partire (secondi)
 * @param at     istante del contesto in cui far iniziare la riproduzione
 */
/**
 * Volume nel tempo di una clip (vedi envValue in model.js): rampe lineari su un nodo
 * di guadagno dedicato, nel tempo della composizione. La curva è letta sull'asse del
 * materiale non avvolto, quindi un ambiente ripetuto non la ripete a ogni ciclo, e
 * partendo da un punto interno il valore iniziale è quello della curva in quel punto.
 */
function envAutomation(param, clip, from, at, live = null) {
  const toCtx = s => at + (s - from);
  const end = clip.start + clip.duration;
  const off = clip.offset || 0;
  const u = s => off + (s - clip.start);
  let s0 = Math.max(clip.start, from);
  if (live) {
    // Aggiornamento durante l'ascolto: dal valore della curva precedente a quello della
    // nuova in 30 ms (nessun salto udibile), poi la nuova curva.
    s0 = Math.max(s0, live.now);
    param.cancelScheduledValues(toCtx(s0));
    param.setValueAtTime(envValue(live.prev, u(s0)), toCtx(s0));
    s0 = Math.min(end, s0 + 0.03);
    param.linearRampToValueAtTime(clip.env ? envValue(clip.env, u(s0)) : 1, toCtx(s0));
    if (!clip.env) return;
    for (const [uu, v] of envRamps(clip.env, u(s0), u(end)).slice(1)) param.linearRampToValueAtTime(v, toCtx(clip.start + (uu - off)));
    return;
  }
  if (!clip.env) { param.setValueAtTime(1, toCtx(s0)); return; }
  const ramps = envRamps(clip.env, u(s0), u(end));
  param.setValueAtTime(ramps[0][1], toCtx(s0));
  for (const [uu, v] of ramps.slice(1)) param.linearRampToValueAtTime(v, toCtx(clip.start + (uu - off)));
}

export function scheduleTimeline(context, timeline, buffers, { from = 0, at = context.currentTime, trackGain, analyser = false, liveEnvelopes = false } = {}) {
  const master = context.createGain();
  // Volume generale, più l'eventuale normalizzazione del mix (misurata).
  master.gain.value = (timeline.mix.master ?? 0.9) * Math.pow(10, (timeline.mix.normGainDb || 0) / 20);
  master.connect(speaker(context));
  const post = timeline.post;
  let meter = null;
  if (analyser) { meter = context.createAnalyser(); meter.fftSize = 2048; master.connect(meter); }
  const buses = {};
  for (const tr of TRACKS) {
    const g = context.createGain();
    // Mute, solo e volumi di traccia: stessa regola per ascolto ed esportazione.
    g.gain.value = trackGain ? trackGain(tr) : mixTrackGain(timeline.mix, tr);
    let out = g;
    if (tr === 'voce' && post) {
      if (post.highpass) {
        // Butterworth del 4° ordine (24 dB/ottava): due biquad in cascata.
        // Con un solo biquad (12 dB/ottava) il ronzio a 50 Hz calava di soli ~6 dB.
        // Nei biquad passa-alto di Web Audio il Q è espresso in dB: i fattori di qualità
        // Butterworth (0,5412 e 1,3066) vanno convertiti, altrimenti le due sezioni
        // risuonano (+3,8 dB a 100 Hz misurati con i valori lineari).
        for (const q of HIGHPASS_Q) {
          const hp = context.createBiquadFilter();
          hp.type = 'highpass'; hp.frequency.value = post.highpassHz || 80; hp.Q.value = 20 * Math.log10(q);
          out.connect(hp); out = hp;
        }
      }
      if (post.compress > 0) {
        const c = context.createDynamicsCompressor();
        const pr = COMPRESSOR[post.compress] || COMPRESSOR[1];
        for (const k of Object.keys(pr)) c[k].value = pr[k];
        out.connect(c); out = c;
      }
    }
    if (tr === 'ambienti' && post && post.duck) {
      const d = context.createGain();
      duckAutomation(d.gain, timeline, from, at, post.duckDb || 8);
      out.connect(d); out = d;
    }
    out.connect(master);
    buses[tr] = g;
  }
  const nodes = [];
  const envs = new Map(); // id della clip → nodo del volume nel tempo (ascolto: aggiornabile)
  for (const clip of timeline.clips) {
    const buffer = clip.source && buffers.get(clip.source);
    if (!buffer || clip.gain <= 0 || clip.muted) continue;
    const end = clip.start + clip.duration;
    if (end <= from) continue;
    const src = context.createBufferSource();
    src.buffer = buffer;
    src.loop = !!clip.loop;
    const g = context.createGain();
    // Ordine: sorgente → volume nel tempo → volume della clip e dissolvenze → traccia → generale.
    // Senza curva il nodo vale 1 (moltiplicazione esatta): solo l'ascolto lo crea sempre, per
    // poter applicare una curva disegnata mentre si ascolta.
    if (clip.env || liveEnvelopes) {
      const eg = context.createGain();
      envAutomation(eg.gain, clip, from, at);
      envs.set(clip.id, { param: eg.gain, clip });
      src.connect(eg).connect(g);
    } else src.connect(g);
    g.connect(buses[clip.track] || master);
    const lg = clip.levelGain ?? 1; // uniformazione della take (guadagno statico)
    // Inviluppo: dissolvenze calcolate sul tempo della composizione.
    const toCtx = s => at + (s - from);
    const fi = clip.fadeIn || 0, fo = clip.fadeOut || 0;
    const startAt = Math.max(clip.start, from);
    const gainAt = s => {
      let v = clip.gain * lg;
      if (fi > 0 && s < clip.start + fi) v *= Math.max(0, (s - clip.start) / fi);
      if (fo > 0 && s > end - fo) v *= Math.max(0, (end - s) / fo);
      return v;
    };
    g.gain.setValueAtTime(gainAt(startAt), toCtx(startAt));
    if (fi > 0 && startAt < clip.start + fi) g.gain.linearRampToValueAtTime(clip.gain * lg, toCtx(clip.start + fi));
    if (fo > 0) {
      const foStart = Math.max(startAt, end - fo);
      g.gain.setValueAtTime(gainAt(foStart), toCtx(foStart));
      g.gain.linearRampToValueAtTime(0, toCtx(end));
    }
    let offset = (clip.offset || 0) + (startAt - clip.start);
    if (src.loop) offset %= buffer.duration;
    else if (offset >= buffer.duration) continue;
    src.start(toCtx(startAt), offset);
    src.stop(toCtx(end));
    nodes.push(src);
  }
  return { master, buses, nodes, meter, envs };
}
export { envAutomation, envValue };

/** Riproduzione della composizione. */
export function play(timeline, buffers, from = 0, trackGain, until = Infinity) {
  const c = audioContext();
  if (c.state === 'suspended') c.resume();
  const at = c.currentTime + 0.05;
  const graph = scheduleTimeline(c, timeline, buffers, { from, at, trackGain, analyser: true, liveEnvelopes: true });
  const stopAt = Math.min(timeline.duration, until);
  const meterData = new Float32Array(2048);
  let stopped = false;
  return {
    position: () => Math.min(stopAt, from + Math.max(0, c.currentTime - at)),
    get ended() { return stopped || from + (c.currentTime - at) >= stopAt; },
    /** Picco del mix negli ultimi ~45 ms (lineare, 1 = 0 dBFS). */
    peak() { graph.meter.getFloatTimeDomainData(meterData); let p = 0; for (const v of meterData) p = Math.max(p, Math.abs(v)); return p; },
    setMasterGain(v) { graph.master.gain.setTargetAtTime(v, c.currentTime, 0.02); },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const n of graph.nodes) { try { n.stop(); } catch (e) { /* già fermo */ } }
      graph.master.disconnect();
    },
    setTrackGain(track, v) { if (graph.buses[track]) graph.buses[track].gain.setTargetAtTime(v, c.currentTime, 0.02); },
    /**
     * Applica subito la nuova curva di una clip in ascolto (stessa posizione, tagli e
     * durata: altrimenti serve riavviare). Dal momento attuale + 30 ms la curva è quella
     * nuova; nessun salto: il valore riparte da quello della curva in quell'istante.
     * Restituisce false se la clip non è in questo ascolto o ne sono cambiati i tempi.
     */
    setEnvelope(clip) {
      const e = graph.envs.get(clip.id);
      if (!e || stopped) return false;
      const o = e.clip;
      if (Math.abs(o.start - clip.start) > 1e-6 || Math.abs(o.duration - clip.duration) > 1e-6 || Math.abs((o.offset || 0) - (clip.offset || 0)) > 1e-6) return false;
      const now = from + Math.max(0, c.currentTime + 0.03 - at);
      if (now >= clip.start + clip.duration) return true;
      envAutomation(e.param, { ...o, env: clip.env }, from, at, { now, prev: o.env });
      e.clip = { ...o, env: clip.env };
      return true;
    }
  };
}

/** Rendering non in tempo reale, identico all'ascolto. */
export async function render(timeline, buffers, rate = EXPORT_RATE) {
  const length = Math.max(1, Math.ceil(timeline.duration * rate));
  const off = new OfflineAudioContext(2, length, rate);
  scheduleTimeline(off, timeline, buffers, { from: 0, at: 0 });
  return off.startRendering();
}

/**
 * WAV PCM 16 bit. Nessuna compressione nascosta: i campioni oltre 0 dBFS
 * vengono limitati (clamp) e il problema è segnalato PRIMA dell'esportazione
 * con analyzeBuffer, che propone di abbassare il volume generale.
 */
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, n = buffer.length, rate = buffer.sampleRate;
  const out = new ArrayBuffer(44 + n * ch * 2);
  const v = new DataView(out);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      v.setInt16(o, Math.max(-32767, Math.min(32767, Math.round(s * 32767))), true);
      o += 2;
    }
  }
  return new Blob([out], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- registrazione
export const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
export function recordingMime() {
  if (!('MediaRecorder' in window)) return null;
  return RECORDING_TYPES.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// ---------------------------------------------------------------- microfono
/**
 * Elaborazioni del browser sulla presa (getUserMedia). Valori predefiniti
 * invariati dalla prima versione: riduzione del rumore e controllo
 * automatico del volume attivi, cancellazione dell'eco spenta (non serve per
 * leggere, e su alcuni browser attenua la voce). Il browser può ignorare una
 * richiesta: quello che ha davvero applicato si legge con getSettings() e
 * viene salvato con ogni take.
 */
export const MIC_DEFAULTS = { deviceId: '', echoCancellation: false, noiseSuppression: true, autoGainControl: true };
export const MIC_FLAGS = ['noiseSuppression', 'autoGainControl', 'echoCancellation'];

export function micConstraints(mic = {}) {
  const m = { ...MIC_DEFAULTS, ...mic };
  const audio = {};
  for (const k of MIC_FLAGS) audio[k] = !!m[k];
  if (m.deviceId) audio.deviceId = { exact: m.deviceId };
  return { audio };
}

/** Quali elaborazioni questo browser permette di regolare. */
export function micSupport() {
  const s = (navigator.mediaDevices && navigator.mediaDevices.getSupportedConstraints) ? navigator.mediaDevices.getSupportedConstraints() : {};
  return { deviceId: !!s.deviceId, noiseSuppression: !!s.noiseSuppression, autoGainControl: !!s.autoGainControl, echoCancellation: !!s.echoCancellation };
}

/**
 * Il nome di un dispositivo dalla sua etichetta. Chrome chiama quello predefinito «Predefinito - nome», e ai dispositivi USB
 * aggiunge un codice: il nome è quello, nell'elenco, con cui l'etichetta finisce.
 */
const tidy = label => label.replace(/\s*\([\da-f]{4}:[\da-f]{4}\)$/i, '');
export const deviceName = (label, list) => list.map(d => d.name).filter(n => tidy(label).endsWith(n)).sort((a, b) => b.length - a.length)[0] || tidy(label);
/**
 * Microfoni e uscite: { mic, out }, ciascuno con list ([{ id, name, group }]: group è lo stesso per il microfono e le cuffie di
 * una stessa cuffia), auto (il nome di quello che si usa se non se ne sceglie uno: nell'elenco è sempre il primo) e some (ce n'è
 * almeno uno). I nomi il browser li dà solo dopo il permesso al microfono: prima l'elenco è vuoto.
 */
export async function listDevices() {
  const media = navigator.mediaDevices, all = media && media.enumerateDevices ? await media.enumerateDevices() : [];
  const kind = k => {
    const found = all.filter(d => d.kind === k), first = found[0];
    const list = found.filter(d => d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map(d => ({ id: d.deviceId, name: tidy(d.label), group: d.groupId }));
    return { list, auto: first && first.deviceId && first.label ? deviceName(first.label, list) : '', some: !!first };
  };
  return { mic: kind('audioinput'), out: kind('audiooutput') };
}

/** Apre il microfono; se quello scelto non c'è più usa il predefinito e lo segnala. */
async function openMic(mic = {}) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(uiText('questo browser non permette di usare il microfono (serve HTTPS o localhost)'));
  try { return { stream: track(await navigator.mediaDevices.getUserMedia(micConstraints(mic))), fallback: false }; } catch (e) {
    if (!mic.deviceId || !(e.name === 'OverconstrainedError' || e.name === 'NotFoundError' || e.name === 'NotReadableError')) throw e;
    return { stream: track(await navigator.mediaDevices.getUserMedia(micConstraints({ ...mic, deviceId: '' }))), fallback: true };
  }
}

/** L'etichetta del microfono aperto: si mostra soltanto, non entra nelle impostazioni salvate con la take. */
const openedDevice = stream => (stream.getAudioTracks()[0] || {}).label || '';
/** Impostazioni effettive della presa (solo valori tecnici: nessun nome del dispositivo). */
export function inputSettings(stream, fallback = false) {
  const t = stream.getAudioTracks()[0];
  const g = t && t.getSettings ? t.getSettings() : {};
  const out = { fallback };
  for (const k of [...MIC_FLAGS, 'sampleRate', 'channelCount']) if (g[k] !== undefined) out[k] = g[k];
  out.deviceId = g.deviceId || '';
  return out;
}

/** Misuratore: picco ogni 50 ms. */
function meter(stream, onLevel) {
  const c = audioContext();
  const srcNode = c.createMediaStreamSource(stream);
  const analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  srcNode.connect(analyser);
  const data = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    let peak = 0; for (const s of data) peak = Math.max(peak, Math.abs(s));
    onLevel && onLevel(peak);
  }, 50);
  return () => { clearInterval(timer); srcNode.disconnect(); };
}

/**
 * Registratore dal microfono, con misura del livello.
 * onLevel riceve il picco (0..1) 20 volte al secondo, anche prima di begin().
 * Con deferStart il registratore si apre (e il livello è visibile) ma la
 * registrazione parte solo con begin(): serve al conto alla rovescia.
 * onEnded: si è fermato, anche da sé (microfono scollegato, permesso revocato,
 * errore del browser). Ciò che aveva registrato resta, e lo dà stop().
 */
export async function startRecording({ onLevel, mic, deferStart = false, onEnded } = {}) {
  const mime = recordingMime();
  if (mime === null) throw new Error(uiText('MediaRecorder non disponibile'));
  const { stream, fallback } = await openMic(mic);
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const c = audioContext();
  if (c.state === 'suspended') await c.resume();
  const stopMeter = meter(stream, onLevel);
  // Da subito, non quando gli si chiede di fermarsi: se l'ha già fatto da sé, l'avviso non arriverebbe più.
  const over = new Promise(done => { rec.onstop = done; });
  over.then(onEnded);
  let started = null, pausedAt = null, pausedTotal = 0;
  const begin = () => { if (started == null) { started = performance.now(); rec.start(250); } };
  if (!deferStart) begin();
  const close = () => { stopMeter(); release(stream); };
  const now = () => performance.now();
  return {
    mime: rec.mimeType || mime || 'audio/webm',
    settings: inputSettings(stream, fallback),
    device: openedDevice(stream),
    begin,
    elapsed: () => (started == null ? 0 : ((pausedAt ?? now()) - started - pausedTotal) / 1000),
    /** Pausa e ripresa della stessa take (MediaRecorder.pause/resume). */
    get paused() { return pausedAt != null; },
    pause() { if (started != null && pausedAt == null && rec.state === 'recording') { rec.pause(); pausedAt = now(); } },
    resume() { if (pausedAt != null && rec.state === 'paused') { rec.resume(); pausedTotal += now() - pausedAt; pausedAt = null; } },
    async stop() {
      if (started == null) { close(); throw new Error(uiText('registrazione annullata')); }
      if (rec.state !== 'inactive') rec.stop();
      await over;
      close();
      if (!chunks.length) throw new Error(uiText('nessun audio'));
      return new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
    },
    cancel() { try { if (started != null) rec.stop(); } catch (e) { /* già fermo */ } close(); }
  };
}

// ---------------------------------------------------------------- presa continua (registrazione consecutiva)
/**
 * Registrazione consecutiva: un solo flusso del microfono per tutta la
 * sessione; i campioni arrivano in PCM da un AudioWorklet (capture-worklet.js)
 * e ogni taglio cade fra due blocchi consecutivi, senza campioni persi o
 * ripetuti al confine fra due take. Fermare e riavviare un MediaRecorder sullo
 * stesso flusso perde invece 25–50 ms a ogni cambio (misurato: vedi
 * docs/studio/SVILUPPO.md). Ogni segmento diventa un WAV mono a 16 bit.
 */
export const captureSupported = () => typeof AudioWorkletNode === 'function' && !!audioContext().audioWorklet;
const workletLoads = new WeakMap();
function loadCaptureWorklet(c) {
  if (!workletLoads.has(c)) {
    const p = c.audioWorklet.addModule(new URL('./capture-worklet.js', import.meta.url).href);
    p.catch(() => workletLoads.delete(c));
    workletLoads.set(c, p);
  }
  return workletLoads.get(c);
}

/** WAV mono 16 bit da blocchi Int16Array (nessuna copia dei campioni). */
export function wavFromChunks(chunks, rate) {
  const n = chunks.reduce((a, c) => a + c.length, 0);
  const head = new ArrayBuffer(44), v = new DataView(head);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * 2, true);
  return new Blob([head, ...chunks], { type: 'audio/wav' });
}

/**
 * Presa continua con tagli esatti. cut() chiude il segmento in corso e ne
 * restituisce il WAV ({ blob, frames, duration }); la presa prosegue senza
 * interruzioni nel segmento successivo. pause()/resume() sospendono la presa
 * (il tempo in pausa non entra nella take). onEnded: il microfono si è
 * interrotto (scollegato o permesso revocato).
 */
export async function startCapture({ onLevel, mic, deferStart = false, onEnded } = {}) {
  if (!captureSupported()) throw new Error(uiText('questo browser non permette la registrazione consecutiva'));
  const c = audioContext();
  // Il modulo si carica prima di aprire il microfono: se manca, nessun flusso resta aperto.
  await loadCaptureWorklet(c);
  const { stream, fallback } = await openMic(mic);
  let src, node;
  try {
    capturing = true;
    await route(); // sull'uscita del computer: se quella scelta si staccasse, il contesto si fermerebbe
    if (c.state === 'suspended') await c.resume();
    src = c.createMediaStreamSource(stream);
    node = new AudioWorkletNode(c, 'hs-capture', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit', processorOptions: { recording: !deferStart } });
    src.connect(node);
    node.connect(c.destination); // esce solo silenzio: serve perché il nodo venga elaborato
  } catch (e) { release(stream); capturing = false; route(); throw e; }
  const stopMeter = meter(stream, onLevel);
  const rate = c.sampleRate;
  let chunks = [], frames = 0, started = !deferStart, paused = false, closed = false;
  const waiting = [];
  const finish = () => { const seg = { blob: wavFromChunks(chunks, rate), frames, duration: frames / rate }; chunks = []; frames = 0; return seg; };
  node.port.onmessage = e => {
    const d = e.data;
    if (d.pcm) { chunks.push(d.pcm); frames += d.pcm.length; }
    else if (d.cut) { const w = waiting.shift(); if (w) { clearTimeout(w.timer); w.resolve(finish()); } }
  };
  const t = stream.getAudioTracks()[0];
  if (t) t.addEventListener('ended', () => { if (!closed && onEnded) onEnded(); });
  const close = () => {
    if (closed) return;
    closed = true;
    stopMeter();
    try { node.port.postMessage({ type: 'close' }); src.disconnect(); node.disconnect(); } catch (e) { /* già scollegato */ }
    release(stream);
    capturing = false;
    route();
  };
  // Se il thread audio non risponde (contesto sospeso), il segmento si chiude con ciò che è arrivato.
  const cut = () => new Promise(resolve => {
    const w = { resolve, timer: setTimeout(() => { const i = waiting.indexOf(w); if (i >= 0) { waiting.splice(i, 1); resolve({ ...finish(), late: true }); } }, 2000) };
    waiting.push(w);
    node.port.postMessage({ type: 'cut' });
  });
  return {
    mime: 'audio/wav',
    settings: inputSettings(stream, fallback),
    device: openedDevice(stream),
    sampleRate: rate,
    begin() { if (!started) { started = true; node.port.postMessage({ type: 'record' }); } },
    /** Secondi di audio del segmento in corso (le pause non contano). */
    elapsed: () => frames / rate,
    get paused() { return paused; },
    pause() { if (started && !paused && !closed) { paused = true; node.port.postMessage({ type: 'pause' }); } },
    resume() { if (paused && !closed) { paused = false; node.port.postMessage({ type: 'record' }); } },
    cut,
    async stop() {
      if (!started) { close(); throw new Error(uiText('registrazione annullata')); }
      if (closed) return finish();
      const seg = await cut();
      close();
      return seg;
    },
    cancel() { close(); }
  };
}

// ---------------------------------------------------------------- analisi
export const dB = v => (v > 0 ? 20 * Math.log10(v) : -Infinity);

/** Picco, valore efficace e campioni saturi di un AudioBuffer. */
export function analyzeBuffer(buffer) {
  let peak = 0, sum = 0, over = 0, n = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
      if (a >= 0.999) over++;
      sum += d[i] * d[i]; n++;
    }
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, n)), over, peakDb: dB(peak), rmsDb: dB(Math.sqrt(sum / Math.max(1, n))) };
}

const peaksCache = new Map();
/**
 * Picchi (min/max) per il disegno delle forme d'onda: 400 coppie al secondo,
 * calcolati una volta per sorgente e riusati a ogni zoom.
 */
export function peaksOf(key, buffer, perSecond = 400) {
  if (peaksCache.has(key)) return peaksCache.get(key);
  const step = Math.max(1, Math.floor(buffer.sampleRate / perSecond));
  const n = Math.ceil(buffer.length / step);
  const min = new Float32Array(n), max = new Float32Array(n);
  const chans = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  for (let i = 0; i < n; i++) {
    let lo = 1, hi = -1;
    const a = i * step, z = Math.min(buffer.length, a + step);
    for (const d of chans) for (let j = a; j < z; j++) { const v = d[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
    min[i] = lo; max[i] = hi;
  }
  const p = { min, max, perSecond: buffer.sampleRate / step, duration: buffer.duration };
  peaksCache.set(key, p);
  return p;
}

// ---------------------------------------------------------------- microfono
const openStreams = new Set();
/** Numero di flussi del microfono ancora aperti (usato dai test). */
export const activeStreams = () => [...openStreams].filter(s => s.getTracks().some(t => t.readyState === 'live')).length;
function track(stream) { openStreams.add(stream); return stream; }
function release(stream) { stream.getTracks().forEach(t => t.stop()); openStreams.delete(stream); }

/** Ascolto del livello del microfono senza registrare. */
export async function startMonitor(onLevel, mic) {
  const { stream, fallback } = await openMic(mic);
  const c = audioContext();
  if (c.state === 'suspended') await c.resume();
  const stopMeter = meter(stream, onLevel);
  return { settings: inputSettings(stream, fallback), device: openedDevice(stream), stop() { stopMeter(); release(stream); } };
}
