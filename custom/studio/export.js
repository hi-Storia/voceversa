import { uiText } from './i18n.js';
// Hi-Storia Studio — esportazione del prodotto audio.
//
// Profili:
//   master     WAV PCM 16 bit, 44,1 kHz, stereo (formato di riferimento)
//   narrazione MP3 CBR 192 kbps, stereo
//   voce       MP3 CBR 96 kbps, mono (somma (S+D)/2: non può superare i canali)
// Metadati: solo titolo (modificabile prima di esportare), software e crediti
// dei suoni usati. Nessun nome di persona viene inserito automaticamente.
// I crediti accompagnano il file audio (metadati e file .txt), non solo il
// progetto: necessari per le licenze CC BY e CC BY-SA.

import { S, $, h, core, sicon, icon, fmtTime, fmtDb, M, A, compose, loadBuffers, download, allSamples, sampleById, HSW, ready, unread, keyboardAt, leaveDialog } from './shared.js';
import { measure } from './loudness.js';
import { NATURE, licenseText, missingInfo, PROVENANCE, openLibrary } from './library.js';
import { ensureNormalization, measureBuffer, fmtLufs, fmtTp } from './post.js';
import { undecidedTries } from './retake.js';

export const PROFILES = {
  master: { label: uiText('WAV master'), detail: uiText('PCM 16 bit · 44,1 kHz · stereo — qualità piena, per archiviare e rielaborare'), ext: 'wav' },
  narrazione: { label: uiText('MP3 narrazione'), detail: uiText('192 kbps CBR · stereo — per audioguide con ambienti e musica'), ext: 'mp3', kbps: 192, channels: 2 },
  voce: { label: uiText('MP3 voce'), detail: uiText('96 kbps CBR · mono — file leggeri per sola voce'), ext: 'mp3', kbps: 96, channels: 1 }
};

/**
 * Crediti dei suoni effettivamente presenti nella composizione (un materiale
 * usato più volte compare una volta sola). Per i suoni importati si riportano
 * le informazioni DICHIARATE da chi li ha importati; quelle mancanti sono
 * segnalate, mai completate dal programma.
 */
export function credits(tl, title) {
  const ids = [...new Set(tl.clips.filter(c => c.source && c.source.startsWith('sample:') && !c.muted).map(c => c.source.slice(7)))];
  const samples = ids.map(id => sampleById(id)).filter(Boolean);
  const bySa = samples.filter(s => /BY-SA/i.test(s.origin === 'tuo' ? licenseText(s) : (s.license || '')));
  const line = s => {
    if (s.origin !== 'tuo') return uiText`- «${s.title}» — ${s.author}, licenza ${s.license}${s.licenseUrl ? ' (' + s.licenseUrl + ')' : ''}${s.nature && s.nature !== 'propria' ? uiText('\n  tipo: ') + NATURE[s.nature] + (s.place || s.year ? ' — ' + [s.place, s.year].filter(Boolean).join(', ') : '') : ''}${s.source ? uiText('\n  originale: ') + s.source : ''}${s.modifications ? '\n  ' + s.modifications : ''}`;
    const prov = (PROVENANCE.find(([k]) => k === s.provenance) || [])[1];
    const src = [s.sourceName, s.source].filter(Boolean).join(', ');
    const miss = missingInfo(s);
    return [`- «${s.title}» — ${s.author ? s.author : uiText('autore non indicato')}`,
      src || (s.provenance && prov) ? uiText`  fonte: ${[s.provenance ? prov : '', src].filter(Boolean).join(' — ')}` : '',
      uiText`  licenza (dichiarata da chi ha importato il suono): ${licenseText(s) || uiText('non specificata')}${s.licenseUrl ? ' (' + s.licenseUrl + ')' : ''}`,
      s.attribution ? uiText`  attribuzione: ${s.attribution}` : '',
      miss.length ? uiText`  [informazioni da completare: ${miss.join(', ')}]` : ''].filter(Boolean).join('\n');
  };
  const lines = [
    uiText`Titolo: ${title}`,
    uiText('Realizzato con VoceVersa.'),
    uiText('Voci: verifica i crediti e le autorizzazioni delle registrazioni utilizzate.'),
    '',
    samples.length ? uiText('Suoni utilizzati:') : uiText('Nessun suono di biblioteca utilizzato.'),
    ...samples.map(line)
  ];
  if (bySa.length) lines.push('', uiText('ATTENZIONE — condizioni CC BY-SA. Se condividi un adattamento, conserva i crediti e applica la clausola Condividi allo stesso modo della licenza indicata per ciascun suono.'));
  const shortOf = s => s.origin === 'tuo' ? `${s.title}${s.author || licenseText(s) ? ` (${[s.author, licenseText(s)].filter(Boolean).join(', ')})` : ''}` : `${s.title} (${s.author}, ${s.license})`;
  return { text: lines.join('\n') + '\n', short: samples.length ? uiText('Suoni: ') + samples.map(shortOf).join('; ') : '', bySa: bySa.length > 0, samples, incomplete: samples.filter(s => missingInfo(s).length) };
}

/**
 * «Crediti sonori» del progetto: i materiali usati nella composizione, una
 * volta sola, con autore, fonte, licenza e attribuzione. Si copiano o si
 * scaricano come testo. Non impediscono l'esportazione e non aggiungono nulla
 * al file audio. Le informazioni sono testo: nessun indirizzo viene aperto.
 */
export function openCredits() {
  closeCredits();
  const doc = core.docs.current;
  const tl = compose(); // S.timeline può essere quella dell'ultima visita del Montaggio
  const cr = credits(tl, doc.title);
  const status = h('p', { class: 'hs-status', role: 'status', id: 'hsCreditsStatus' });
  const cell = (v, miss) => h('td', { class: miss ? 'hs-cr-missing' : '' }, v || (miss ? uiText('da completare') : '—'));
  const rows = cr.samples.map(s => {
    const own = s.origin === 'tuo', miss = missingInfo(s);
    const prov = (PROVENANCE.find(([k]) => k === s.provenance) || [])[1];
    return h('tr', { 'data-sample': s.id },
      h('th', { scope: 'row' }, s.title, h('small', {}, own ? uiText('importato da te') : NATURE[s.nature] || '')),
      cell(s.author, own && miss.includes(uiText('autore'))),
      cell(own ? [s.provenance ? prov : '', s.sourceName, s.source].filter(Boolean).join(' — ') : s.source, own && miss.includes(uiText('fonte'))),
      cell(own ? (licenseText(s) ? licenseText(s) + uiText(' (dichiarata)') : '') : s.license, own && miss.includes(uiText('licenza'))),
      h('td', {}, s.attribution || (!own && /BY/.test(s.license || '') ? `${s.title} — ${s.author}, ${s.license}` : '—'),
        own ? h('button', { type: 'button', class: 'hsw-linklike hs-cr-edit', onclick: () => { closeCredits(); openLibrary({ mode: 'browse', info: s.id }); } }, miss.length ? uiText('Completa') : uiText('Modifica')) : null));
  });
  const dlg = h('div', { class: 'modal open hs-credits', id: 'hsCredits', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsCreditsTitle' },
    h('div', { class: 'modal-backdrop', onclick: closeCredits }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsCreditsTitle' }, uiText('Crediti sonori')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeCredits }, '✕')),
      h('div', { class: 'modal-body' },
        h('p', { class: 'hs-hint' }, uiText('I suoni usati in questa composizione, una volta ciascuno: da citare nella documentazione o nella pubblicazione dell\'audioguida. Le licenze dei suoni importati sono quelle dichiarate da chi li ha importati: il programma non le verifica.')),
        cr.samples.length ? h('div', { class: 'hs-cr-wrap' }, h('table', { class: 'hs-cr-table' },
          h('thead', {}, h('tr', {}, ...[uiText('Suono'), uiText('Autore'), uiText('Fonte'), uiText('Licenza'), uiText('Attribuzione')].map(t => h('th', { scope: 'col' }, t)))),
          h('tbody', {}, ...rows))) : h('p', {}, uiText('Nessun suono di biblioteca nella composizione.')),
        cr.incomplete.length ? h('p', { class: 'hs-status warn', id: 'hsCreditsMissing' }, uiText`${cr.incomplete.length === 1 ? uiText('1 suono ha') : cr.incomplete.length + uiText(' suoni hanno')} informazioni da completare. L'esportazione dell'audio resta possibile.`) : null,
        cr.bySa ? h('p', { class: 'hs-hint' }, uiText('Materiale CC BY-SA. Se condividi un adattamento, conserva i crediti e rispetta la clausola Condividi allo stesso modo.')) : null,
        status),
      h('div', { class: 'modal-footer' },
        h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsCreditsCopy', onclick: async () => {
          try { await navigator.clipboard.writeText(cr.text); status.textContent = uiText('Crediti copiati negli appunti.'); status.className = 'hs-status ok'; }
          catch (e) { status.textContent = uiText('Copia non riuscita: usa «Scarica come testo».'); status.className = 'hs-status error'; }
        } }, uiText('Copia il testo')),
        h('button', { class: 'btn btn-secondary', type: 'button', id: 'hsCreditsDownload', onclick: () => download(new Blob([cr.text], { type: 'text/plain;charset=utf-8' }), uiText`${core.slugify(doc.title)}-crediti.txt`), html: icon('download') + uiText('<span>Scarica come testo</span>') }),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: closeCredits }, uiText('Chiudi')))));
  dlg.back = keyboardAt();
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeCredits(); } });
  document.getElementById('app').append(dlg);
  $('#hsCreditsCopy').focus();
}
export function closeCredits() { const d = $('#hsCredits'); if (d) leaveDialog(d); }

// ---------------------------------------------------------------- metadati
function id3Frame(id, data) {
  const out = new Uint8Array(10 + data.length);
  out.set([...id].map(c => c.charCodeAt(0)), 0);
  new DataView(out.buffer).setUint32(4, data.length);
  out.set(data, 10);
  return out;
}
const utf16 = s => { const b = new Uint8Array(2 + s.length * 2); b[0] = 0xff; b[1] = 0xfe; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); b[2 + i * 2] = c & 255; b[3 + i * 2] = c >> 8; } return b; };
const textFrame = (id, s) => id3Frame(id, new Uint8Array([1, ...utf16(s)]));
/** Intestazione ID3v2.3 (testo UTF-16 con BOM, leggibile dai player comuni). */
export function id3Tag({ title, comment }) {
  const frames = [textFrame('TIT2', title), textFrame('TSSE', 'VoceVersa')];
  if (comment) frames.push(id3Frame('COMM', new Uint8Array([1, ...[...'ita'].map(c => c.charCodeAt(0)), 0xff, 0xfe, 0, 0, ...utf16(comment).subarray(2)])));
  const body = frames.reduce((n, f) => n + f.length, 0);
  const head = new Uint8Array(10);
  head.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
  for (let i = 0; i < 4; i++) head[6 + i] = (body >> (21 - 7 * i)) & 0x7f; // dimensione "synchsafe"
  const out = new Uint8Array(10 + body);
  out.set(head, 0); let o = 10;
  for (const f of frames) { out.set(f, o); o += f.length; }
  return out;
}
/** Blocco LIST/INFO per il WAV (titolo, software, commento). */
export function wavInfoChunk({ title, comment }) {
  const enc = new TextEncoder();
  const sub = (id, s) => { const d = enc.encode(s + '\0'); const pad = d.length % 2; const b = new Uint8Array(8 + d.length + pad); b.set([...id].map(c => c.charCodeAt(0)), 0); new DataView(b.buffer).setUint32(4, d.length, true); b.set(d, 8); return b; };
  const parts = [sub('INAM', title), sub('ISFT', 'VoceVersa'), ...(comment ? [sub('ICMT', comment)] : [])];
  const size = 4 + parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(8 + size);
  out.set([...'LIST'].map(c => c.charCodeAt(0)), 0); new DataView(out.buffer).setUint32(4, size, true);
  out.set([...'INFO'].map(c => c.charCodeAt(0)), 8);
  let o = 12; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function withWavInfo(wavBlob, info) {
  const wav = new Uint8Array(await wavBlob.arrayBuffer());
  const chunk = wavInfoChunk(info);
  const out = new Uint8Array(wav.length + chunk.length);
  out.set(wav.subarray(0, 36), 0); out.set(chunk, 36); out.set(wav.subarray(36), 36 + chunk.length);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return new Blob([out], { type: 'audio/wav' });
}

/** Somma mono (S+D)/2: il livello non può superare quello dei canali originali. */
export function downmix(buffer) {
  if (buffer.numberOfChannels === 1) return buffer;
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: 1, sampleRate: buffer.sampleRate });
  const m = out.getChannelData(0);
  for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
  return out;
}

/**
 * Esporta la composizione con un profilo. Restituisce un rapporto con le
 * misure del file prodotto. Se il mix supera 0 dBTP (senza normalizzazione)
 * l'esportazione si ferma con { needsDecision } e una proposta.
 */
export async function exportComposition(profile, { title, withCredits = true, force = false, onStatus } = {}) {
  const P = PROFILES[profile], project = S.project;
  let tl = await ensureNormalization(onStatus);
  onStatus && onStatus(uiText`Preparo ${P.label}…`);
  const buffers = await loadBuffers(tl);
  let rendered = await A.render(tl, buffers);
  if (P.channels === 1) rendered = downmix(rendered);
  const m = await measureBuffer(rendered);
  if (S.project !== project) throw new Error(uiText('hai lasciato il documento prima che fosse pronta')); // l'audio può essere dell'altro
  if (m.truePeakDb > 0 && !force) {
    const reduce = Math.ceil((m.truePeakDb + 1) * 10) / 10;
    return { needsDecision: true, truePeakDb: m.truePeakDb, reduce };
  }
  const cr = credits(tl, title);
  const info = { title, comment: withCredits ? cr.short : '' };
  let blob;
  if (P.ext === 'wav') blob = await withWavInfo(A.encodeWav(rendered), info);
  else {
    const { encodeMp3 } = await import('./mp3.js');
    const mp3 = await encodeMp3(rendered, P.kbps, p => onStatus && onStatus(uiText`Codifica ${P.label}… ${Math.round(p * 100)}%`));
    blob = new Blob([id3Tag(info), mp3], { type: 'audio/mpeg' });
  }
  const base = `${core.slugify(title || 'composizione')}-${profile}`;
  download(blob, `${base}.${P.ext}`);
  if (withCredits) download(new Blob([cr.text], { type: 'text/plain;charset=utf-8' }), uiText`${base}-crediti.txt`);
  return { profile, size: blob.size, duration: rendered.duration, channels: rendered.numberOfChannels, rate: rendered.sampleRate, lufs: m.lufs, truePeakDb: m.truePeakDb, samplePeakDb: m.samplePeakDb, bySa: cr.bySa };
}

// ---------------------------------------------------------------- finestra
/**
 * Avviso non bloccante: suoni ancora da reperire ed effetti da sincronizzare.
 * Si può esportare comunque una bozza (i segnaposto non entrano nel file).
 */
function materialsNotice(tl) {
  const missing = tl.missing || [];
  const unsynced = tl.clips.filter(c => c.kind === 'effetto' && c.cuePosition === 'punto' && !c.detached && c.sync !== 'sincronizzato');
  const lostClips = M.missingMaterials(S.project).flatMap(m => m.clips);
  if (!missing.length && !unsynced.length && !lostClips.length) return null;
  const list = (items, f) => items.slice(0, 4).map(f).join('; ') + (items.length > 4 ? uiText` e altri ${items.length - 4}` : '');
  return h('div', { class: 'hs-status warn hs-exp-materials', id: 'hsExpMaterials' },
    h('strong', {}, uiText('Composizione non ancora completa: puoi esportarla come bozza.')),
    h('ul', {},
      missing.length ? h('li', {}, uiText`${missing.length === 1 ? uiText('1 suono da reperire') : missing.length + uiText(' suoni da reperire')} (non si sentiranno): ${list(missing, m => uiText`«${m.label}», brano ${m.letter}`)}.`) : null,
      unsynced.length ? h('li', {}, uiText`${unsynced.length === 1 ? uiText('1 effetto da sincronizzare') : unsynced.length + uiText(' effetti da sincronizzare')} (posizione stimata dal testo): ${list(unsynced, c => `«${c.label}»`)}.`) : null,
      lostClips.length ? h('li', {}, uiText`${lostClips.length === 1 ? uiText('1 suono aggiunto a mano') : lostClips.length + uiText(' suoni aggiunti a mano')} senza materiale (da un archivio di allora, non si sentiranno; si recuperano dalla scheda Composizione): ${list(lostClips, f => `«${f.label || f.missingSound}»`)}.`) : null));
}

/** La voce che si sta registrando, o una frase riletta e non ancora tenuta, non è nel file. Se il brano ne ha già una nel file c'è quella, e la nuova andrà anche scelta. */
function recordingNotice() {
  const rec = S.recorder && S.recorder.project.docId === S.project.docId && S.recorder;
  if (!rec && !undecidedTries()) return null;
  return h('p', { class: 'hs-status warn', id: 'hsExpLive' }, !rec ? uiText('Una frase rifatta non è ancora salvata: nel file la voce resta com’era. Per includerla scegli «Annulla», poi «Tieni».')
    : rec.redo ? uiText('Stai rileggendo una frase: nel file la voce resta com’era. Per includerla scegli «Annulla», poi «Ferma e riascolta» e «Tieni».')
    : M.selectedTake(S.project, rec.brano) ? uiText('C’è una registrazione in corso: non entra nel file, che usa la voce già scelta per quel brano. Per includerla scegli «Annulla», poi «Ferma e salva» e «Usa l’ultima».')
    : uiText('C’è una registrazione in corso: non entra nel file. Per includerla scegli «Annulla», poi «Ferma e salva».'));
}

/**
 * Perché non si può ancora esportare, o niente. Finché il progetto non arriva, brani e voci in memoria sono del documento
 * di prima: il file ne avrebbe l'audio, con il titolo di quello che si vede. Se non si legge, non ce ne sono.
 */
export const notReady = () => (ready() ? '' : unread() ? uiText('Il browser non riesce a leggere il progetto di questo documento') : uiText('Il progetto di questo documento sta arrivando: riprova fra un momento'));
/** from: dov'era la tastiera quando si è chiesta la finestra, se la si è dovuta aspettare. */
export function openExportDialog({ change, setStatus, profile: initial = null, from = null }) {
  if (!ready()) { core.notify('info', notReady()); return; }
  closeExportDialog();
  const doc = core.docs.current;
  const muted = M.TRACKS.filter(t => M.trackGain(S.project.mix, t) === 0);
  const tl = compose(); // S.timeline può essere quella dell'ultima visita del Montaggio
  const cr = credits(tl, doc.title);
  let profile = initial || S.montage.profile || 'narrazione';
  const title = h('input', { type: 'text', id: 'hsExpTitle', value: doc.title, maxlength: '120' });
  const withCredits = h('input', { type: 'checkbox', id: 'hsExpCredits', checked: true });
  const status = h('p', { class: 'hs-status', id: 'hsExpStatus', role: 'status' });
  const go = h('button', { class: 'btn btn-primary', type: 'button', id: 'hsExpGo', html: icon('download') + uiText('<span>Esporta</span>') });
  const radios = h('div', { class: 'hs-exp-profiles', role: 'radiogroup', 'aria-label': uiText('Formato') },
    ...Object.entries(PROFILES).map(([k, p]) => h('label', { class: 'hs-exp-profile' },
      h('input', { type: 'radio', name: 'hs-exp-profile', value: k, checked: k === profile, onchange: () => { profile = k; S.montage.profile = k; } }),
      h('span', {}, h('strong', {}, p.label), h('small', {}, p.detail)))));
  const dlg = h('div', { class: 'modal open hs-export', id: 'hsExport', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'hsExpTitleH' },
    h('div', { class: 'modal-backdrop', onclick: closeExportDialog }),
    h('div', { class: 'modal-content' },
      h('div', { class: 'modal-header' }, h('h3', { id: 'hsExpTitleH' }, uiText('Esporta la composizione')), h('button', { class: 'icon-btn', type: 'button', 'aria-label': uiText('Chiudi'), onclick: closeExportDialog }, '✕')),
      h('div', { class: 'modal-body' }, radios,
        h('label', { class: 'hs-field' }, h('span', {}, uiText('Titolo nei metadati del file')), title),
        h('label', { class: 'hs-check' }, withCredits, h('span', {}, uiText('Includi i crediti dei suoni (nei metadati e in un file .txt)'))),
        S.project.post.normalize ? h('p', { class: 'hs-hint' }, uiText`Il volume finale verrà portato a ${S.project.post.target} LUFS (picco reale ≤ ${S.project.post.ceiling} dBTP).`) : h('p', { class: 'hs-hint' }, uiText('Volume finale non uniformato: puoi attivarlo in «Mix e trattamenti».')),
        muted.length ? h('p', { class: 'hs-status warn' }, uiText`Attenzione: tracce escluse dall'ascolto (mute/solo) e quindi anche dal file: ${muted.map(t => t).join(', ')}.`) : null,
        recordingNotice(),
        materialsNotice(tl),
        cr.bySa ? h('p', { class: 'hs-status warn' }, uiText('Suoni CC BY-SA. Se condividi un adattamento, rispetta la clausola Condividi allo stesso modo e conserva i crediti. Puoi scegliere un suono CC0 in alternativa.')) : null,
        status),
      h('div', { class: 'modal-footer' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: closeExportDialog }, uiText('Annulla')), go)));
  const run = async (force = false) => {
    go.disabled = true;
    try {
      const r = await exportComposition(profile, { title: title.value.trim() || doc.title, withCredits: withCredits.checked, force, onStatus: m => { status.textContent = m; status.className = 'hs-status'; } });
      if (r.needsDecision) {
        status.className = 'hs-status warn';
        status.textContent = uiText`Il mix supera 0 dBTP (picco reale ${fmtTp(r.truePeakDb)}): il file distorcerebbe.`;
        status.append(' ',
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', id: 'hsFixPeaks', onclick: () => { change(() => { S.project.mix.master = +(S.project.mix.master * Math.pow(10, -r.reduce / 20)).toFixed(4); }); run(); } }, uiText`Abbassa il volume generale di ${r.reduce.toFixed(1).replace('.', uiText(','))} dB ed esporta`), ' ',
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => run(true) }, uiText('Esporta comunque')));
        return;
      }
      const msg = uiText`${PROFILES[r.profile].label} creato: ${fmtTime(r.duration)}, ${r.channels === 1 ? 'mono' : 'stereo'}, ${fmtLufs(r.lufs)}, picco reale ${fmtTp(r.truePeakDb)}, ${(r.size / 1048576).toFixed(1).replace('.', uiText(','))} MB.`;
      setStatus(msg, r.truePeakDb > 0 ? 'warn' : 'ok', { keep: r.truePeakDb > 0 });
      closeExportDialog();
    } catch (e) {
      status.className = 'hs-status error';
      status.textContent = uiText('Esportazione non riuscita: ') + e.message;
      if (!dlg.isConnected) core.notify('error', status.textContent); // la finestra si è già chiusa
    } finally { go.disabled = false; }
  };
  go.addEventListener('click', () => run());
  dlg.back = keyboardAt() || from;
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closeExportDialog(); } });
  document.getElementById('app').append(dlg);
  const r = dlg.querySelector('input[type=radio]:checked'); if (r) r.focus();
}
export function closeExportDialog() { const d = $('#hsExport'); if (d) leaveDialog(d); }
