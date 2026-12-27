import { uiText } from './i18n.js';
// Hi-Storia Studio — postproduzione essenziale.
//
// Tre livelli, distinti anche nell'interfaccia:
//   registrazioni  uniformare il volume percepito delle take (guadagno statico
//                  per take, misurato in LUFS; nessuna modifica dell'audio);
//   traccia voce   filtro passa-alto, compressione leggera;
//   mix finale     ambienti più bassi durante il parlato, volume finale
//                  verso −18 LUFS con picco reale massimo −1 dBTP.
// Le regole stanno in model.js (uniformazione) e audio.js (grafo): ascolto
// ed esportazione le applicano allo stesso modo.

import { S, $, h, core, sicon, fmtDb, M, A, store, persist, compose, loadBuffers, fetchBytes, latest } from './shared.js';
import { measure, normalizationGain, NORM_MAX_GAIN_DB } from './loudness.js';

export const MEASURE_RATE = 48000; // la norma BS.1770 è definita a 48 kHz
const fmtLufs = v => (Number.isFinite(v) ? `${v.toFixed(1).replace('.', uiText(','))} LUFS` : '—');
const fmtTp = v => (Number.isFinite(v) ? `${v.toFixed(1).replace('.', uiText(','))} dBTP` : '—');

/** Misura (LUFS, true peak) di un AudioBuffer, ricampionato a 48 kHz. */
export async function measureBuffer(buffer) {
  let b = buffer;
  if (buffer.sampleRate !== MEASURE_RATE) {
    const off = new OfflineAudioContext(buffer.numberOfChannels, Math.ceil(buffer.duration * MEASURE_RATE), MEASURE_RATE);
    const s = off.createBufferSource(); s.buffer = buffer; s.connect(off.destination); s.start();
    b = await off.startRendering();
  }
  const ch = Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i));
  return measure(ch, MEASURE_RATE);
}

/**
 * Scrive una misura nel suo progetto. Misurando si può aver lasciato il documento, ed esserci tornati: il progetto di allora,
 * salvato adesso, cancellerebbe ciò che si è fatto dopo. Se non si legge, si misurerà di nuovo.
 */
async function keep(project, write) {
  const now = await latest(project).catch(() => null);
  if (!now) return;
  write(now);
  persist(now);
}

/** Loudness delle take che non l'hanno ancora (progetti delle iterazioni precedenti). */
export async function ensureTakeLoudness(project) {
  let changed = false;
  for (const t of project.takes) {
    if (Number.isFinite(t.lufs) || t.lufs === null) continue;
    try {
      const buf = await A.loadBuffer('audio:' + t.audio, fetchBytes);
      t.lufs = round((await measureBuffer(buf)).lufs);
    } catch (e) { t.lufs = null; }
    changed = true;
  }
  if (changed) await keep(project, now => { for (const t of now.takes) if (t.lufs === undefined) t.lufs = (project.takes.find(x => x.id === t.id) || t).lufs; });
  return changed;
}
const round = v => (Number.isFinite(v) ? +v.toFixed(2) : null);

/**
 * Normalizzazione del mix: misura la composizione senza normalizzazione e
 * memorizza il guadagno per QUESTA composizione (chiave). Qualsiasi modifica
 * successiva la rende da rimisurare: niente valori vecchi applicati in silenzio.
 */
export async function ensureNormalization(onStatus) {
  const project = S.project, tl = compose();
  if (!tl.post || !tl.post.normalize || !tl.normStale) return tl;
  onStatus && onStatus(uiText('Misuro il volume del mix…'));
  const base = { ...tl, mix: { ...tl.mix, normGainDb: 0 } };
  const buffers = await loadBuffers(base);
  const rendered = await A.render(base, buffers, MEASURE_RATE);
  const m = await measureBuffer(rendered);
  const n = normalizationGain(m, tl.post.target, tl.post.ceiling);
  const normCache = { key: tl.key, gainDb: +n.gainDb.toFixed(2), lufs: round(m.lufs), truePeakDb: round(m.truePeakDb), reached: round(n.reached), limitedByPeak: n.limitedByPeak, limitedByMax: !!n.limitedByMax, shortfall: round(n.shortfall), silent: !!n.silent, measuredAt: Date.now() };
  await keep(project, now => { now.post.normCache = normCache; });
  return compose();
}

/** Descrizione comprensibile dell'esito della normalizzazione. */
export function normSummary(post) {
  const c = post && post.normCache;
  if (!c) return '';
  if (c.silent) return uiText('Il mix è silenzioso: niente da uniformare.');
  const base = uiText`Misurato ${fmtLufs(c.lufs)}, picco reale ${fmtTp(c.truePeakDb)} → correzione ${c.gainDb >= 0 ? '+' : ''}${c.gainDb.toFixed(1).replace('.', uiText(','))} dB.`;
  if (c.limitedByMax) return uiText`${base} Il mix è molto debole: la correzione si ferma a +${NORM_MAX_GAIN_DB} dB per non alzare anche il rumore, e il volume finale arriva a ${fmtLufs(c.reached)} invece di ${post.target} LUFS. Controlla il volume delle voci e delle tracce.`;
  return c.limitedByPeak
    ? uiText`${base} Per non superare ${post.ceiling} dBTP il volume finale arriva a ${fmtLufs(c.reached)} invece di ${post.target} LUFS (mancano ${c.shortfall.toFixed(1).replace('.', uiText(','))} dB). Per avvicinarsi all'obiettivo puoi attivare «Ammorbidisci i picchi della voce».`
    : uiText`${base} Volume finale ${fmtLufs(c.reached)}.`;
}

/** Numero di trattamenti attivi (per il riepilogo del pannello chiuso). */
export const activeTreatments = p => [p.levelVoices, p.highpass, p.compress > 0, p.duck, p.normalize].filter(Boolean).length;

/**
 * Scheda «Mix e trattamenti» del pannello inferiore. change(fn) registra la
 * modifica (annulla/ripeti). Tre gruppi riconoscibili: registrazioni e voce,
 * equilibrio fra la voce e gli altri suoni, uscita finale. Ogni trattamento ha
 * tre livelli: l'azione proposta, il risultato che si sente, l'approfondimento
 * tecnico (su richiesta). Stessi controlli, valori e parametri di prima; ordine
 * dei trattamenti invariato (anche nel motore audio).
 */
export function postPanel({ change, measureNow, dropdown }) {
  const p = S.project.post;
  const tl = S.timeline;
  // Approfondimento tecnico: su richiesta (ⓘ), sotto la riga.
  const tech = (id, text) => h('details', { class: 'hs-tech', id: id + 'Tech' }, h('summary', { 'aria-label': uiText('Approfondimento tecnico'), title: uiText('Approfondimento tecnico'), html: sicon('info') }), h('p', {}, text));
  const row = (id, label, hint, control, more) => h('div', { class: 'hs-post-row' }, control, h('div', { class: 'hs-post-text' }, h('label', { for: id }, h('strong', {}, label), hint ? h('span', {}, hint) : null)), more);
  const toggle = (id, key, onChange) => h('input', { type: 'checkbox', role: 'switch', class: 'hs-switch', id, checked: !!p[key], onchange: e => change(() => { p[key] = e.target.checked; if (onChange) onChange(e.target.checked); }) });
  const missing = S.project.takes.filter(t => !Number.isFinite(t.lufs)).length;
  const levels = S.project.takes.filter(t => Number.isFinite(t.lufs)).map(t => t.lufs);
  const spread = levels.length > 1 ? Math.max(...levels) - Math.min(...levels) : 0;
  const result = p.normalize ? (tl && tl.normStale ? uiText('Da misurare: il volume finale verrà calcolato prima di ascoltare o esportare.') : normSummary(p)) : (S.montage.lastMeasure ? uiText`Mix attuale: ${fmtLufs(S.montage.lastMeasure.lufs)}, picco reale ${fmtTp(S.montage.lastMeasure.truePeakDb)}.` : '');
  return h('div', { class: 'hs-post', id: 'hsPost' },
    h('div', { class: 'hs-post-head' },
      h('p', { class: 'hs-hint', title: uiText('Ascolto ed esportazione usano le stesse impostazioni.') }, uiText('Facoltativi e reversibili: le registrazioni originali non cambiano.')),
      h('span', { class: 'hs-grow' }),
      h('span', { class: 'hs-panel-flag', hidden: !S.montage.bypass }, uiText('Ascolto senza trattamenti')),
      dropdown({ id: 'hsPostAdv', end: true, cls: 'hs-post-adv hs-btn-menu', title: uiText('Obiettivi e soglie dei trattamenti'), html: uiText('<span>Parametri avanzati</span>') + sicon('chevronDown') },
        h('div', { class: 'hs-insp-grid' },
          num(uiText('Volume delle voci (LUFS)'), p.voiceTarget, v => { p.voiceTarget = clamp(v, -30, -12); }, change),
          num(uiText('Passa-alto (Hz)'), p.highpassHz, v => { p.highpassHz = clamp(v, 40, 200); }, change),
          num(uiText('Ambienti durante il parlato (−dB)'), p.duckDb, v => { p.duckDb = clamp(v, 2, 24); }, change),
          num(uiText('Volume finale (LUFS)'), p.target, v => { p.target = clamp(v, -30, -12); }, change),
          num(uiText('Picco reale massimo (dBTP)'), p.ceiling, v => { p.ceiling = clamp(v, -6, 0); }, change))),
      h('label', { class: 'hs-check hs-bypass', title: uiText('Ascolta la composizione senza alcun trattamento, per confrontare') },
        h('input', { type: 'checkbox', id: 'hsBypass', checked: !!S.montage.bypass, onchange: e => { S.montage.bypass = e.target.checked; for (const f of document.querySelectorAll('#hsMix .hs-panel-flag')) f.hidden = !e.target.checked; if (S.player) measureNow('replay'); } }),
        h('span', {}, uiText('Confronta senza trattamenti')))),
    h('div', { class: 'hs-post-groups' },
      h('section', { class: 'hs-post-group hs-post-voice' }, h('h4', {}, uiText('Registrazioni e voce')),
        row('hsPostLevel', uiText('Uniforma il volume delle voci'), levels.length > 1 ? uiText`Oggi le take differiscono di ${spread.toFixed(1).replace('.', uiText(','))} dB` : uiText('Riduce le differenze fra le registrazioni'),
          toggle('hsPostLevel', 'levelVoices'),
          tech('hsPostLevel', uiText`Normalizzazione del volume percepito di ogni take a ${p.voiceTarget} LUFS (misura ITU-R BS.1770): un guadagno fisso per take, le variazioni dentro ogni take restano. Una take si può escludere dal menu ⋯ della sua clip.`)),
        missing ? h('p', { class: 'hs-hint' }, uiText`Volume ancora da misurare per ${missing} take.`) : null,
        row('hsPostHp', uiText('Attenua i rumori bassi'), uiText('Rimbombi e vibrazioni a bassa frequenza'), toggle('hsPostHp', 'highpass'),
          tech('hsPostHp', uiText`Filtro passa-alto a ${p.highpassHz} Hz sulla traccia voce: attenua rimbombi, colpi sul tavolo e ronzii, senza cambiare il timbro della voce.`)),
        row('hsPostComp', uiText('Ammorbidisci i picchi della voce'), uiText('Avvicina i passaggi forti e quelli deboli'),
          h('select', { id: 'hsPostComp', onchange: e => change(() => { p.compress = +e.target.value; }) },
            ...[[0, 'No'], [1, uiText('Leggera')], [2, uiText('Media')]].map(([v, l]) => h('option', { value: v, selected: p.compress === v }, l))),
          tech('hsPostComp', uiText('Compressione dinamica sulla traccia voce: avvicina le parti forti e quelle deboli. «Leggera» è adatta alla narrazione; «Media» si sente di più.')))),
      h('section', { class: 'hs-post-group hs-post-balance' }, h('h4', {}, uiText('Voce e altri suoni')),
        row('hsPostDuck', uiText('Abbassa gli ambienti mentre si parla'), uiText`Di ${p.duckDb} dB durante la voce`, toggle('hsPostDuck', 'duck'),
          tech('hsPostDuck', uiText`Ducking: durante la voce gli ambienti scendono di ${p.duckDb} dB e risalgono nelle pause più lunghe. Il volume di ogni traccia si regola nella sua intestazione, a sinistra della timeline.`))),
      h('section', { class: 'hs-post-group hs-post-out' }, h('h4', {}, uiText('Uscita finale')),
        row('hsPostNorm', uiText('Uniforma il volume finale'), uiText`Obiettivo ${p.target} LUFS`, toggle('hsPostNorm', 'normalize'),
          tech('hsPostNorm', uiText`Obiettivo di loudness ${p.target} LUFS con picco reale massimo ${p.ceiling} dBTP (misura ITU-R BS.1770). Il guadagno vale per la composizione misurata: dopo ogni modifica si rimisura prima di ascoltare o esportare.`)),
        h('div', { class: 'hs-row hs-post-measure' },
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', id: 'hsMeasureBtn', onclick: () => measureNow('measure'), html: sicon('mix') + uiText('<span>Misura il volume</span>') }),
          h('span', { class: 'hs-post-result', id: 'hsPostResult', role: 'status' }, result)))));
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function num(label, value, apply, change) {
  return h('label', { class: 'hs-field' }, h('span', {}, label), h('input', { type: 'number', step: '0.5', value, onchange: e => change(() => apply(+e.target.value)) }));
}

export { fmtLufs, fmtTp };
